import prisma from "../config/database.js";
import { AppError } from "../lib/errors.js";
import {
  HIRING_REQUEST_REF_TYPE,
  generateReferenceNumber,
} from "../lib/numberGenerator.js";
import {
  isPending,
  openRequest,
  settleSubject,
} from "./approvalRequest.service.js";
import { resolveModuleApprovers } from "./moduleApproval.service.js";
import { createNotification } from "./notification.service.js";
import { sanitizeRichText } from "../lib/sanitizeHtml.js";
import { MODEL_USER } from "../rbac/effective.js";

/**
 * Hiring request lifecycle. Position/grade/JD are snapshotted before an
 * opening is published, so later master-data edits cannot silently change a
 * live job posting. Publication is gated server-side on the approval ledger.
 */
export interface CreateHiringRequestInput {
  positionId?: number | null;
  jobTitleId?: number | null;
  title?: string;
  division: string;
  justification: string;
  headcount?: number;
  salaryMin?: number | null;
  salaryMax?: number | null;
  closingDate?: Date | null;
}

export async function assertActiveDivision(division: string): Promise<void> {
  const row = await prisma.referenceData.findFirst({
    where: { group: "division", value: division, isActive: true },
    select: { id: true },
  });
  if (!row) throw new AppError(400, `Unknown or inactive division "${division}"`);
}

function salaryForPolicy(input: { salaryMin?: number | null; salaryMax?: number | null }): number | null {
  const amount = input.salaryMax ?? input.salaryMin;
  return amount == null ? null : Number(amount);
}

export async function createHiringRequest(
  requesterId: number,
  input: CreateHiringRequestInput
) {
  await assertActiveDivision(input.division);
  if (input.jobTitleId) {
    const jobTitle = await prisma.jobTitle.findFirst({
      where: { id: input.jobTitleId, deletedAt: null, isActive: true },
      select: { id: true },
    });
    if (!jobTitle) throw new AppError(400, "Unknown or inactive job title");
  }
  const position = input.positionId
    ? await prisma.position.findFirst({
        where: { id: input.positionId, deletedAt: null },
        select: { id: true, name: true, gradeCode: true, gradeLevel: true, jobDescriptionHtml: true },
      })
    : null;
  if (input.positionId && !position) throw new AppError(400, "Position not found");
  if (input.salaryMin != null && input.salaryMax != null && Number(input.salaryMax) < Number(input.salaryMin)) {
    throw new AppError(400, "salaryMax must be greater than or equal to salaryMin");
  }

  const requestNumber = await generateReferenceNumber(HIRING_REQUEST_REF_TYPE);
  return prisma.hiringRequest.create({
    data: {
      requestNumber,
      requesterId,
      positionId: position?.id ?? null,
      jobTitleId: input.jobTitleId ?? null,
      division: input.division,
      title: position?.name ?? input.title ?? "Hiring request",
      justification: input.justification,
      headcount: input.headcount ?? 1,
      salaryMin: input.salaryMin ?? null,
      salaryMax: input.salaryMax ?? null,
      gradeCode: position?.gradeCode ?? null,
      gradeLevel: position?.gradeLevel ?? null,
      publishedDescriptionHtml: position?.jobDescriptionHtml ?? null,
      closingDate: input.closingDate ?? null,
    },
  });
}

export async function submitHiringRequest(id: number, requesterId: number) {
  const request = await prisma.hiringRequest.findFirst({
    where: { id, deletedAt: null },
    select: {
      id: true, status: true, title: true, requesterId: true, division: true,
      salaryMin: true, salaryMax: true, positionId: true,
    },
  });
  if (!request) throw new AppError(404, "Hiring request not found");
  if (request.status !== "draft") {
    throw new AppError(409, "Only draft requests can be submitted");
  }

  const position = request.positionId
    ? await prisma.position.findFirst({
        where: { id: request.positionId, deletedAt: null },
        select: { name: true, gradeCode: true, gradeLevel: true, jobDescriptionHtml: true },
      })
    : null;

  const approvers = await resolveModuleApprovers({
    module: "hiring",
    division: request.division,
    amount: salaryForPolicy({
      salaryMin: request.salaryMin == null ? null : Number(request.salaryMin),
      salaryMax: request.salaryMax == null ? null : Number(request.salaryMax),
    }),
    requesterId: request.requesterId,
  });
  if (!approvers || approvers.length === 0) {
    throw new AppError(409, "No approver is configured for this hiring request");
  }

  const updated = await prisma.hiringRequest.update({
    where: { id },
    data: {
      status: "under_review",
      title: position?.name ?? request.title,
      gradeCode: position?.gradeCode ?? null,
      gradeLevel: position?.gradeLevel ?? null,
      publishedDescriptionHtml: position?.jobDescriptionHtml ?? null,
      metadata: { chain: approvers, step: 0, submittedAt: new Date().toISOString() },
    },
  });

  openRequest({
    module: "hiring",
    subjectType: "HiringRequest",
    subjectId: id,
    title: `Hiring request: ${updated.title}`,
    requesterId: request.requesterId,
    approverId: approvers[0],
    link: `/hr/hiring?open=${id}`,
    metadata: { chain: approvers, step: 0 },
  }).catch((error: unknown) => console.error("[Hiring] failed to open approval:", error));

  await createNotification(
    requesterId,
    "approval_submitted",
    "Hiring request submitted",
    `${updated.title} is awaiting approval`,
    `/hr/hiring?open=${id}`
  );
  return updated;
}

export async function withdrawHiringRequest(id: number, requesterId: number) {
  const request = await prisma.hiringRequest.findFirst({
    where: { id, deletedAt: null },
    select: { status: true, requesterId: true },
  });
  if (!request) throw new AppError(404, "Hiring request not found");
  if (!["draft", "under_review", "approved", "preparing"].includes(request.status)) {
    throw new AppError(409, "This request can no longer be withdrawn");
  }
  await settleSubject({ subjectType: "HiringRequest", subjectId: id, status: "cancelled" });
  return prisma.hiringRequest.update({
    where: { id },
    data: { status: "cancelled", metadata: { withdrawnAt: new Date().toISOString(), by: requesterId } },
  });
}

export async function prepareHiringRequest(
  id: number,
  input: {
    title?: string;
    descriptionHtml?: string | null;
    closingDate?: Date | null;
    headcount?: number;
    division?: string;
  }
) {
  const request = await prisma.hiringRequest.findFirst({ where: { id, deletedAt: null } });
  if (!request) throw new AppError(404, "Hiring request not found");
  if (request.status !== "approved") {
    throw new AppError(409, "Only an approved request can be prepared for publication");
  }
  if (input.division && input.division !== request.division) {
    throw new AppError(409, "Changing the division after approval requires a new request");
  }
  return prisma.hiringRequest.update({
    where: { id },
    data: {
      status: "preparing",
      ...(input.title ? { title: input.title } : {}),
      ...(input.headcount != null ? { headcount: input.headcount } : {}),
      ...(input.descriptionHtml !== undefined
        ? { publishedDescriptionHtml: sanitizeRichText(input.descriptionHtml) }
        : {}),
      ...(input.closingDate !== undefined ? { closingDate: input.closingDate } : {}),
    },
  });
}

export async function publishHiringRequest(id: number) {
  const request = await prisma.hiringRequest.findFirst({ where: { id, deletedAt: null } });
  if (!request) throw new AppError(404, "Hiring request not found");
  if (request.status !== "preparing") {
    throw new AppError(409, "Only a prepared request can be published");
  }
  if (!request.approvedAt || (await isPending("HiringRequest", id))) {
    throw new AppError(409, "This request must be fully approved before publication");
  }
  if (!request.publishedDescriptionHtml || !request.closingDate) {
    throw new AppError(400, "A job description and closing date are required before publication");
  }
  return prisma.hiringRequest.update({
    where: { id },
    data: { status: "published", publishedAt: new Date() },
  });
}

export async function closeHiringRequest(id: number) {
  const request = await prisma.hiringRequest.findFirst({ where: { id, deletedAt: null }, select: { status: true } });
  if (!request) throw new AppError(404, "Hiring request not found");
  if (request.status !== "published") throw new AppError(409, "Only a published opening can be closed");
  return prisma.hiringRequest.update({
    where: { id },
    data: { status: "closed", closedAt: new Date() },
  });
}

/** Notify the HR team about a new application or a lifecycle change. */
export async function notifyHiringTeam(title: string, message: string, link: string) {
  const roles = await prisma.role.findMany({
    where: { name: { in: ["hr-manager", "super-admin"] } },
    select: { id: true },
  });
  const grants = await prisma.modelHasRole.findMany({
    where: { modelType: MODEL_USER, roleId: { in: roles.map((role) => role.id) } },
    select: { modelId: true },
  });
  const recipients = await prisma.user.findMany({
    where: { isActive: true, id: { in: grants.map((grant) => grant.modelId) } },
    select: { id: true },
  });
  await Promise.all(
    recipients.map((user) => createNotification(user.id, "hiring", title, message, link))
  );
}

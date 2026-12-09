import crypto from "crypto";
import bcrypt from "bcryptjs";
import prisma from "../config/database.js";
import { AppError } from "../lib/errors.js";
import { EMPLOYEE_REF_TYPE, generateReferenceNumber } from "../lib/numberGenerator.js";
import { MODEL_USER } from "../rbac/effective.js";
import { sendEmail, hiringOnboardingEmail } from "./email.service.js";
import { createNotification } from "./notification.service.js";

/**
 * Convert an OTP-verified applicant into a staff account.
 *
 * The password is random, bcrypt-hashed and never returned or logged. The
 * emailed setup link is a single-use password-reset token, and the account is
 * created with must_change_password = true so ProtectedRoute forces a choice
 * of password on first login.
 */
export async function hireApplicant(applicationId: number, actorId: number) {
  const application = await prisma.hiringApplication.findFirst({
    where: { id: applicationId, deletedAt: null },
    include: { hiringRequest: { select: { id: true, title: true, division: true, positionId: true, jobTitleId: true } } },
  });
  if (!application) throw new AppError(404, "Application not found");
  if (application.status === "hired") throw new AppError(409, "Applicant has already been hired");
  if (!["shortlisted", "under_review", "submitted"].includes(application.status)) {
    throw new AppError(409, "Only a reviewable application can be hired");
  }
  if (await prisma.user.findUnique({ where: { email: application.email }, select: { id: true } })) {
    throw new AppError(409, "A staff account already exists with this email");
  }

  const role = await prisma.role.findUnique({ where: { name: "employee" }, select: { id: true } });
  if (!role) throw new AppError(409, "The employee role is missing — seed RBAC before onboarding");

  const department = await prisma.department.findFirst({
    where: { code: application.hiringRequest.division },
    select: { id: true },
  });
  const employeeId = await generateReferenceNumber(EMPLOYEE_REF_TYPE);
  const temporaryPassword = crypto.randomBytes(24).toString("hex");
  const resetToken = crypto.randomBytes(24).toString("hex");
  const now = new Date();

  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        name: application.contactName,
        email: application.email,
        password: await bcrypt.hash(temporaryPassword, 12),
        mustChangePassword: true,
        emailVerifiedAt: application.emailVerifiedAt ?? now,
        employeeId,
        departmentId: department?.id ?? null,
        positionId: application.hiringRequest.positionId,
        jobTitleId: application.hiringRequest.jobTitleId,
        joinDate: now,
      },
    });
    await tx.modelHasRole.create({
      data: { roleId: role.id, modelType: MODEL_USER, modelId: created.id },
    });
    await tx.notificationPreference.create({
      data: { userId: created.id, email: true, inApp: true, sound: true },
    });
    await tx.passwordResetToken.upsert({
      where: { email: application.email },
      update: { token: resetToken, createdAt: now },
      create: { email: application.email, token: resetToken, createdAt: now },
    });
    await tx.hiringApplication.update({
      where: { id: applicationId },
      data: { status: "hired", userId: created.id, hiredAt: now },
    });
    return created;
  });

  const baseUrl = process.env.APP_URL || "http://localhost:3000";
  await sendEmail({
    to: application.email,
    ...hiringOnboardingEmail(
      user.name,
      employeeId,
      `${baseUrl}/setup-password/${resetToken}?email=${encodeURIComponent(application.email)}`,
      application.email
    ),
  });
  await createNotification(
    actorId,
    "hiring",
    "Applicant hired",
    `${user.name} was onboarded as ${employeeId}`,
    `/hr/hiring/applications?open=${applicationId}`
  );

  return { userId: user.id, employeeId, mustChangePassword: true };
}

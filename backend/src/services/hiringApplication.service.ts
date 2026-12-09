import crypto from "crypto";
import fs from "fs";
import path from "path";
import prisma from "../config/database.js";
import { AppError } from "../lib/errors.js";
import {
  HIRING_APPLICATION_REF_TYPE,
  generateReferenceNumber,
} from "../lib/numberGenerator.js";
import { sendEmail, careersApplicationAckEmail } from "./email.service.js";
import { notifyHiringTeam } from "./hiring.service.js";

export interface PublicApplicationInput {
  contactName: string;
  contactPhone?: string | null;
  expectedSalary: number;
  earliestStartDate: Date;
  resume: Express.Multer.File;
}

/**
 * Store a résumé with a random name. Callers validate MIME/extension and size;
 * this function additionally rejects anything that tries to escape the folder.
 */
function storeResume(requestId: number, file: Express.Multer.File): string {
  const extension = path.extname(file.originalname).toLowerCase();
  const folder = path.resolve(process.cwd(), "uploads", "careers", String(requestId));
  fs.mkdirSync(folder, { recursive: true });
  const filename = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${extension}`;
  const absolute = path.join(folder, filename);
  if (!absolute.startsWith(folder + path.sep)) throw new AppError(400, "Invalid résumé path");
  fs.writeFileSync(absolute, file.buffer);
  return path.relative(process.cwd(), absolute);
}

export async function createHiringApplication(
  publicId: string,
  normalizedEmail: string,
  sessionId: number,
  input: PublicApplicationInput
) {
  const opening = await prisma.hiringRequest.findFirst({
    where: { publicId, deletedAt: null, status: "published" },
    select: { id: true, title: true, closingDate: true, closedAt: true },
  });
  if (!opening || opening.closedAt) throw new AppError(404, "This opening is not accepting applications");
  if (opening.closingDate && opening.closingDate.getTime() < Date.now()) {
    throw new AppError(400, "The closing date for this opening has passed");
  }

  const duplicate = await prisma.hiringApplication.findFirst({
    where: { hiringRequestId: opening.id, email: normalizedEmail },
    select: { id: true },
  });
  if (duplicate) throw new AppError(409, "An application from this email already exists for this opening");

  const resumePath = storeResume(opening.id, input.resume);
  const applicationNumber = await generateReferenceNumber(HIRING_APPLICATION_REF_TYPE);
  const application = await prisma.hiringApplication.create({
    data: {
      applicationNumber,
      hiringRequestId: opening.id,
      careerSessionId: sessionId,
      email: normalizedEmail,
      contactName: input.contactName,
      contactPhone: input.contactPhone ?? null,
      resumePath,
      resumeOriginalName: path.basename(input.resume.originalname).slice(0, 255),
      resumeMimeType: input.resume.mimetype,
      resumeSize: input.resume.size,
      expectedSalary: input.expectedSalary,
      earliestStartDate: input.earliestStartDate,
      emailVerifiedAt: new Date(),
    },
  });

  await sendEmail({
    to: normalizedEmail,
    ...careersApplicationAckEmail(input.contactName, application.applicationNumber, opening.title),
  });
  await notifyHiringTeam(
    "New job application",
    `${input.contactName} applied for ${opening.title} (${application.applicationNumber})`,
    `/hr/hiring/applications?open=${application.id}`
  );
  return application;
}

export async function updateApplicationStatus(id: number, status: string) {
  const allowed = ["under_review", "shortlisted", "rejected"];
  if (!allowed.includes(status)) throw new AppError(400, "Unsupported application status");
  const application = await prisma.hiringApplication.findFirst({ where: { id, deletedAt: null } });
  if (!application) throw new AppError(404, "Application not found");
  if (application.status === "hired") throw new AppError(409, "A hired application cannot be reclassified");
  return prisma.hiringApplication.update({ where: { id }, data: { status } });
}

/** Absolute path for the staff-only résumé download, with traversal guard. */
export function resumeAbsolutePath(storedPath: string): string {
  const absolute = path.resolve(process.cwd(), storedPath);
  const root = path.resolve(process.cwd(), "uploads", "careers");
  if (!absolute.startsWith(root + path.sep)) throw new AppError(400, "Invalid résumé path");
  if (!fs.existsSync(absolute)) throw new AppError(404, "Résumé not found");
  return absolute;
}

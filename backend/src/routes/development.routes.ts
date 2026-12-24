import { Router, Response, NextFunction } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/auth.js";
import { authorize } from "../rbac/authorize.js";
import { validate } from "../middleware/validate.js";
import { RequestWithUser } from "../types/index.js";
import { AppError, ForbiddenError, NotFoundError } from "../lib/errors.js";
import { logActivity } from "../middleware/activity.js";
import prisma from "../config/database.js";

/**
 * Professional development — training and certifications.
 *
 * Two audiences share this router:
 *
 *   Digital Me (`/development/mine`) — a person declares their own courses and
 *   credentials. Every write is scoped to `req.user.id`, so no request can
 *   touch somebody else's row even though the URL carries no user.
 *
 *   The employee record (`/development/users/:userId`) — HR reads a person's
 *   development history and confirms or rejects what they declared. Reads are
 *   covered by `hr.user.view` because development is part of the digital
 *   employee record, not a separate resource; verify is its own grant.
 *
 * Rows are never hard-deleted by the person once verified: a confirmed claim
 * is an HR record, so editing it locks until HR reopens it. Deleting a pending
 * claim is allowed — it is the person's own draft.
 */

const router = Router();

/** A person's claim starts pending; only HR moves it out of that state. */
const STATUS = ["pending", "verified", "rejected"] as const;

/**
 * `YYYY-MM-DD` → a `@db.Date` value.
 *
 * The columns are calendar dates with no time, and the schema comment on
 * `TimeEntry.workDate` spells out why this matters: parsing with
 * `new Date("2026-03-01")` yields UTC midnight, which is the correct instant
 * for a date-only column, so no local-timezone shifting is wanted here.
 */
const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected a YYYY-MM-DD date");

const trainingSchema = z.object({
  title: z.string().trim().min(2).max(255),
  provider: z.string().trim().max(255).nullable().optional(),
  category: z.string().trim().max(80).nullable().optional(),
  completedAt: dateOnly,
  hours: z.number().min(0).max(2000).nullable().optional(),
  evidenceUrl: z.string().trim().max(500).nullable().optional(),
  evidenceName: z.string().trim().max(255).nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
});

const certificationSchema = z.object({
  name: z.string().trim().min(2).max(255),
  issuer: z.string().trim().min(2).max(255),
  kind: z.string().trim().max(80).nullable().optional(),
  credentialId: z.string().trim().max(120).nullable().optional(),
  issuedAt: dateOnly,
  expiresAt: dateOnly.nullable().optional(),
  verifyUrl: z.string().trim().max(500).nullable().optional(),
  evidenceUrl: z.string().trim().max(500).nullable().optional(),
  evidenceName: z.string().trim().max(255).nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
});

/** Only `YYYY-MM-DD` strings arrive from `dateOnly`; convert at the edge. */
function toDate(value: string | null | undefined): Date | null {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

/** Prisma returns `@db.Date` as midnight UTC; read it back the same way. */
function toDateString(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

const trainingSelect = {
  id: true,
  userId: true,
  title: true,
  provider: true,
  category: true,
  completedAt: true,
  hours: true,
  evidenceUrl: true,
  evidenceName: true,
  notes: true,
  status: true,
  verifiedAt: true,
  reviewNote: true,
  createdAt: true,
  updatedAt: true,
  verifiedBy: { select: { id: true, name: true } },
} as const;

const certificationSelect = {
  id: true,
  userId: true,
  name: true,
  issuer: true,
  kind: true,
  credentialId: true,
  issuedAt: true,
  expiresAt: true,
  verifyUrl: true,
  evidenceUrl: true,
  evidenceName: true,
  notes: true,
  status: true,
  verifiedAt: true,
  reviewNote: true,
  createdAt: true,
  updatedAt: true,
  verifiedBy: { select: { id: true, name: true } },
} as const;

type TrainingRow = {
  completedAt: Date;
  hours: unknown;
  createdAt: Date;
  updatedAt: Date;
  verifiedAt: Date | null;
};
type CertificationRow = {
  issuedAt: Date;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  verifiedAt: Date | null;
};

/**
 * Dates leave as calendar strings and `Decimal` leaves as a number, so the
 * frontend never has to parse Prisma's JSON shape. A `Decimal` object
 * serialises as a string, and comparing "2.50" to 2.5 in a form is exactly
 * the kind of silent mismatch this avoids.
 */
function serialiseTraining<T extends TrainingRow>(row: T) {
  return {
    ...row,
    completedAt: toDateString(row.completedAt),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    verifiedAt: row.verifiedAt,
    hours: row.hours == null ? null : Number(row.hours),
  };
}

function serialiseCertification<T extends CertificationRow>(row: T) {
  return {
    ...row,
    issuedAt: toDateString(row.issuedAt),
    expiresAt: toDateString(row.expiresAt),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    verifiedAt: row.verifiedAt,
  };
}

type TrainingPayload = z.infer<typeof trainingSchema>;
type CertificationPayload = z.infer<typeof certificationSchema>;

function trainingData(payload: TrainingPayload) {
  return {
    title: payload.title,
    provider: payload.provider ?? null,
    category: payload.category ?? null,
    completedAt: toDate(payload.completedAt)!,
    hours: payload.hours ?? null,
    evidenceUrl: payload.evidenceUrl ?? null,
    evidenceName: payload.evidenceName ?? null,
    notes: payload.notes ?? null,
  };
}

function certificationData(payload: CertificationPayload) {
  return {
    name: payload.name,
    issuer: payload.issuer,
    kind: payload.kind ?? null,
    credentialId: payload.credentialId ?? null,
    issuedAt: toDate(payload.issuedAt)!,
    expiresAt: toDate(payload.expiresAt ?? null),
    verifyUrl: payload.verifyUrl ?? null,
    evidenceUrl: payload.evidenceUrl ?? null,
    evidenceName: payload.evidenceName ?? null,
    notes: payload.notes ?? null,
  };
}

// ── Shared guards ────────────────────────────────────────────────────────────

/**
 * Resolve `:userId` for the HR surface.
 *
 * Accepts a publicId uuid or a legacy numeric id, matching every other
 * employee-record route. The resolved **numeric** id is what all writes use —
 * the URL token is an identifier, never a foreign key.
 */
async function resolveUserId(raw: string): Promise<number | null> {
  const user = await prisma.user.findFirst({
    where: /^\d+$/.test(raw) ? { id: Number(raw) } : { publicId: raw },
    select: { id: true },
  });
  return user?.id ?? null;
}

/**
 * The status a claim may be edited in.
 *
 * A verified or rejected claim is HR's record; letting the owner quietly
 * rewrite the title after confirmation would make the confirmation meaningless.
 * They can delete a rejected claim and re-declare it.
 */
function assertEditable(status: string) {
  if (status === "verified") {
    throw new AppError(
      409,
      "This entry has been verified by HR — ask them to reopen it before editing"
    );
  }
}

async function loadOwnTraining(id: number, userId: number) {
  const row = await prisma.userTraining.findUnique({ where: { id } });
  if (!row || row.userId !== userId) throw new NotFoundError("Training entry not found");
  return row;
}

async function loadOwnCertification(id: number, userId: number) {
  const row = await prisma.userCertification.findUnique({ where: { id } });
  if (!row || row.userId !== userId) throw new NotFoundError("Certification not found");
  return row;
}

// ══ Digital Me — my own record ══════════════════════════════════════════════

/** GET /api/development/mine — the caller's training and certifications. */
router.get(
  "/mine",
  authenticate,
  authorize({ permission: "hr.development.own" }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const userId = req.user!.id;
      const [trainings, certifications] = await Promise.all([
        prisma.userTraining.findMany({
          where: { userId },
          orderBy: [{ completedAt: "desc" }, { id: "desc" }],
          select: trainingSelect,
        }),
        prisma.userCertification.findMany({
          where: { userId },
          orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
          select: certificationSelect,
        }),
      ]);

      res.status(200).json({
        success: true,
        data: {
          trainings: trainings.map(serialiseTraining),
          certifications: certifications.map(serialiseCertification),
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

/** POST /api/development/mine/trainings */
router.post(
  "/mine/trainings",
  authenticate,
  authorize({ permission: "hr.development.own" }),
  validate(trainingSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const row = await prisma.userTraining.create({
        data: { userId: req.user!.id, ...trainingData(req.body as TrainingPayload) },
        select: trainingSelect,
      });

      await logActivity({
        description: `Training declared: "${row.title}"`,
        subjectType: "App\\Models\\UserTraining",
        subjectId: row.id,
        event: "created",
        causerId: req.user!.id,
        properties: { attributes: { title: row.title, completedAt: toDateString(row.completedAt) } },
      });

      res.status(201).json({ success: true, data: serialiseTraining(row) });
    } catch (error) {
      next(error);
    }
  }
);

/** PUT /api/development/mine/trainings/:id */
router.put(
  "/mine/trainings/:id",
  authenticate,
  authorize({ permission: "hr.development.own" }),
  validate(trainingSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const existing = await loadOwnTraining(Number(req.params.id), req.user!.id);
      assertEditable(existing.status);

      const row = await prisma.userTraining.update({
        where: { id: existing.id },
        // Editing a rejected claim puts it back in the queue: the change is a
        // fresh statement and HR has not looked at this version.
        data: {
          ...trainingData(req.body as TrainingPayload),
          status: existing.status === "rejected" ? "pending" : existing.status,
          reviewNote: existing.status === "rejected" ? null : existing.reviewNote,
          verifiedById: null,
          verifiedAt: null,
        },
        select: trainingSelect,
      });

      await logActivity({
        description: `Training updated: "${row.title}"`,
        subjectType: "App\\Models\\UserTraining",
        subjectId: row.id,
        event: "updated",
        causerId: req.user!.id,
      });

      res.status(200).json({ success: true, data: serialiseTraining(row) });
    } catch (error) {
      next(error);
    }
  }
);

/** DELETE /api/development/mine/trainings/:id */
router.delete(
  "/mine/trainings/:id",
  authenticate,
  authorize({ permission: "hr.development.own" }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const existing = await loadOwnTraining(Number(req.params.id), req.user!.id);
      assertEditable(existing.status);
      await prisma.userTraining.delete({ where: { id: existing.id } });
      await logActivity({
        description: `Training removed: "${existing.title}"`,
        subjectType: "App\\Models\\UserTraining",
        subjectId: existing.id,
        event: "deleted",
        causerId: req.user!.id,
      });
      res.status(200).json({ success: true, data: { id: existing.id } });
    } catch (error) {
      next(error);
    }
  }
);

/** POST /api/development/mine/certifications */
router.post(
  "/mine/certifications",
  authenticate,
  authorize({ permission: "hr.development.own" }),
  validate(certificationSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const payload = req.body as CertificationPayload;
      if (payload.expiresAt && payload.expiresAt < payload.issuedAt) {
        throw new AppError(400, "The expiry date cannot be before the issue date");
      }

      const row = await prisma.userCertification.create({
        data: { userId: req.user!.id, ...certificationData(payload) },
        select: certificationSelect,
      });

      await logActivity({
        description: `Certification declared: "${row.name}"`,
        subjectType: "App\\Models\\UserCertification",
        subjectId: row.id,
        event: "created",
        causerId: req.user!.id,
        properties: { attributes: { name: row.name, issuer: row.issuer } },
      });

      res.status(201).json({ success: true, data: serialiseCertification(row) });
    } catch (error) {
      next(error);
    }
  }
);

/** PUT /api/development/mine/certifications/:id */
router.put(
  "/mine/certifications/:id",
  authenticate,
  authorize({ permission: "hr.development.own" }),
  validate(certificationSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const existing = await loadOwnCertification(Number(req.params.id), req.user!.id);
      assertEditable(existing.status);
      const payload = req.body as CertificationPayload;
      if (payload.expiresAt && payload.expiresAt < payload.issuedAt) {
        throw new AppError(400, "The expiry date cannot be before the issue date");
      }

      const row = await prisma.userCertification.update({
        where: { id: existing.id },
        data: {
          ...certificationData(payload),
          status: existing.status === "rejected" ? "pending" : existing.status,
          reviewNote: existing.status === "rejected" ? null : existing.reviewNote,
          verifiedById: null,
          verifiedAt: null,
        },
        select: certificationSelect,
      });

      await logActivity({
        description: `Certification updated: "${row.name}"`,
        subjectType: "App\\Models\\UserCertification",
        subjectId: row.id,
        event: "updated",
        causerId: req.user!.id,
      });

      res.status(200).json({ success: true, data: serialiseCertification(row) });
    } catch (error) {
      next(error);
    }
  }
);

/** DELETE /api/development/mine/certifications/:id */
router.delete(
  "/mine/certifications/:id",
  authenticate,
  authorize({ permission: "hr.development.own" }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const existing = await loadOwnCertification(Number(req.params.id), req.user!.id);
      assertEditable(existing.status);
      await prisma.userCertification.delete({ where: { id: existing.id } });
      await logActivity({
        description: `Certification removed: "${existing.name}"`,
        subjectType: "App\\Models\\UserCertification",
        subjectId: existing.id,
        event: "deleted",
        causerId: req.user!.id,
      });
      res.status(200).json({ success: true, data: { id: existing.id } });
    } catch (error) {
      next(error);
    }
  }
);

// ══ HR — somebody else's record ═════════════════════════════════════════════

/** GET /api/development/users/:userId — view, verify and add on their behalf. */
router.get(
  "/users/:userId",
  authenticate,
  authorize({ anyOf: ["hr.user.view", "hr.development.verify", "hr.development.manage"] }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const userId = await resolveUserId(req.params.userId as string);
      if (userId === null) throw new NotFoundError("User not found");

      const [trainings, certifications] = await Promise.all([
        prisma.userTraining.findMany({
          where: { userId },
          orderBy: [{ completedAt: "desc" }, { id: "desc" }],
          select: trainingSelect,
        }),
        prisma.userCertification.findMany({
          where: { userId },
          orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
          select: certificationSelect,
        }),
      ]);

      res.status(200).json({
        success: true,
        data: {
          trainings: trainings.map(serialiseTraining),
          certifications: certifications.map(serialiseCertification),
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/development/users/:userId/trainings
 *
 * HR recording something on someone's behalf. It lands already verified —
 * whoever entered it is the HR reviewer, so leaving it pending would have
 * them confirm their own entry in a second step.
 */
router.post(
  "/users/:userId/trainings",
  authenticate,
  authorize({ permission: "hr.development.manage" }),
  validate(trainingSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const userId = await resolveUserId(req.params.userId as string);
      if (userId === null) throw new NotFoundError("User not found");

      const row = await prisma.userTraining.create({
        data: {
          userId,
          ...trainingData(req.body as TrainingPayload),
          status: "verified",
          verifiedById: req.user!.id,
          verifiedAt: new Date(),
        },
        select: trainingSelect,
      });

      await logActivity({
        description: `Training recorded for user ${userId}: "${row.title}"`,
        subjectType: "App\\Models\\UserTraining",
        subjectId: row.id,
        event: "created",
        causerId: req.user!.id,
      });

      res.status(201).json({ success: true, data: serialiseTraining(row) });
    } catch (error) {
      next(error);
    }
  }
);

/** POST /api/development/users/:userId/certifications */
router.post(
  "/users/:userId/certifications",
  authenticate,
  authorize({ permission: "hr.development.manage" }),
  validate(certificationSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const userId = await resolveUserId(req.params.userId as string);
      if (userId === null) throw new NotFoundError("User not found");
      const payload = req.body as CertificationPayload;
      if (payload.expiresAt && payload.expiresAt < payload.issuedAt) {
        throw new AppError(400, "The expiry date cannot be before the issue date");
      }

      const row = await prisma.userCertification.create({
        data: {
          userId,
          ...certificationData(payload),
          status: "verified",
          verifiedById: req.user!.id,
          verifiedAt: new Date(),
        },
        select: certificationSelect,
      });

      await logActivity({
        description: `Certification recorded for user ${userId}: "${row.name}"`,
        subjectType: "App\\Models\\UserCertification",
        subjectId: row.id,
        event: "created",
        causerId: req.user!.id,
      });

      res.status(201).json({ success: true, data: serialiseCertification(row) });
    } catch (error) {
      next(error);
    }
  }
);

const reviewSchema = z.object({
  status: z.enum(STATUS),
  reviewNote: z.string().max(2000).nullable().optional(),
});

/** PATCH /api/development/trainings/:id/review — confirm or reject a claim. */
router.patch(
  "/trainings/:id/review",
  authenticate,
  authorize({ permission: "hr.development.verify" }),
  validate(reviewSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const { status, reviewNote } = req.body as z.infer<typeof reviewSchema>;
      if (status === "rejected" && !reviewNote?.trim()) {
        throw new AppError(400, "Say why the claim was rejected");
      }

      const existing = await prisma.userTraining.findUnique({ where: { id: Number(req.params.id) } });
      if (!existing) throw new NotFoundError("Training entry not found");

      const row = await prisma.userTraining.update({
        where: { id: existing.id },
        data: {
          status,
          reviewNote: reviewNote?.trim() || null,
          verifiedById: status === "verified" ? req.user!.id : null,
          verifiedAt: status === "verified" ? new Date() : null,
        },
        select: trainingSelect,
      });

      await logActivity({
        description: `Training "${row.title}" ${status} by reviewer`,
        subjectType: "App\\Models\\UserTraining",
        subjectId: row.id,
        event: "updated",
        causerId: req.user!.id,
        properties: { attributes: { status, reviewNote } },
      });

      res.status(200).json({ success: true, data: serialiseTraining(row) });
    } catch (error) {
      next(error);
    }
  }
);

/** PATCH /api/development/certifications/:id/review */
router.patch(
  "/certifications/:id/review",
  authenticate,
  authorize({ permission: "hr.development.verify" }),
  validate(reviewSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const { status, reviewNote } = req.body as z.infer<typeof reviewSchema>;
      if (status === "rejected" && !reviewNote?.trim()) {
        throw new AppError(400, "Say why the claim was rejected");
      }

      const existing = await prisma.userCertification.findUnique({ where: { id: Number(req.params.id) } });
      if (!existing) throw new NotFoundError("Certification not found");

      const row = await prisma.userCertification.update({
        where: { id: existing.id },
        data: {
          status,
          reviewNote: reviewNote?.trim() || null,
          verifiedById: status === "verified" ? req.user!.id : null,
          verifiedAt: status === "verified" ? new Date() : null,
        },
        select: certificationSelect,
      });

      await logActivity({
        description: `Certification "${row.name}" ${status} by reviewer`,
        subjectType: "App\\Models\\UserCertification",
        subjectId: row.id,
        event: "updated",
        causerId: req.user!.id,
        properties: { attributes: { status, reviewNote } },
      });

      res.status(200).json({ success: true, data: serialiseCertification(row) });
    } catch (error) {
      next(error);
    }
  }
);

/** DELETE /api/development/trainings/:id — HR removing a record. */
router.delete(
  "/trainings/:id",
  authenticate,
  authorize({ permission: "hr.development.manage" }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const existing = await prisma.userTraining.findUnique({ where: { id: Number(req.params.id) } });
      if (!existing) throw new NotFoundError("Training entry not found");
      await prisma.userTraining.delete({ where: { id: existing.id } });
      await logActivity({
        description: `Training "${existing.title}" removed by HR`,
        subjectType: "App\\Models\\UserTraining",
        subjectId: existing.id,
        event: "deleted",
        causerId: req.user!.id,
      });
      res.status(200).json({ success: true, data: { id: existing.id } });
    } catch (error) {
      next(error);
    }
  }
);

/** DELETE /api/development/certifications/:id */
router.delete(
  "/certifications/:id",
  authenticate,
  authorize({ permission: "hr.development.manage" }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const existing = await prisma.userCertification.findUnique({ where: { id: Number(req.params.id) } });
      if (!existing) throw new NotFoundError("Certification not found");
      await prisma.userCertification.delete({ where: { id: existing.id } });
      await logActivity({
        description: `Certification "${existing.name}" removed by HR`,
        subjectType: "App\\Models\\UserCertification",
        subjectId: existing.id,
        event: "deleted",
        causerId: req.user!.id,
      });
      res.status(200).json({ success: true, data: { id: existing.id } });
    } catch (error) {
      next(error);
    }
  }
);

export default router;

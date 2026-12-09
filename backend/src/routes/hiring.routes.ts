import { Router, Response, NextFunction } from "express";
import { z } from "zod";
import fs from "fs";
import path from "path";
import { authenticate } from "../middleware/auth.js";
import { authorize } from "../rbac/authorize.js";
import { can } from "../rbac/effective.js";
import { validate } from "../middleware/validate.js";
import { AppError, NotFoundError } from "../lib/errors.js";
import { RequestWithUser } from "../types/index.js";
import prisma from "../config/database.js";
import {
  closeHiringRequest,
  createHiringRequest,
  prepareHiringRequest,
  publishHiringRequest,
  submitHiringRequest,
  withdrawHiringRequest,
} from "../services/hiring.service.js";
import {
  resumeAbsolutePath,
  updateApplicationStatus,
} from "../services/hiringApplication.service.js";
import { hireApplicant } from "../services/hiringOnboarding.service.js";

const router = Router();
router.use(authenticate);

const dateSchema = z
  .string()
  .datetime({ offset: true })
  .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
  .nullable()
  .optional();

const toDate = (value: string | null | undefined): Date | null | undefined =>
  value === undefined ? undefined : value === null ? null : new Date(value);

const createSchema = z.object({
  positionId: z.number().int().positive().nullable().optional(),
  jobTitleId: z.number().int().positive().nullable().optional(),
  title: z.string().trim().min(2).max(200).optional(),
  division: z.string().trim().min(1).max(50),
  justification: z.string().trim().min(10).max(2000),
  headcount: z.number().int().min(1).max(100).optional(),
  salaryMin: z.number().min(0).nullable().optional(),
  salaryMax: z.number().min(0).nullable().optional(),
  closingDate: dateSchema,
});

const editSchema = createSchema.partial().omit({ division: true });

const prepareSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  descriptionHtml: z.string().max(100_000).nullable().optional(),
  closingDate: dateSchema,
  headcount: z.number().int().min(1).max(100).optional(),
});

const idParam = (value: unknown): number => {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(400, "Invalid id");
  return id;
};

const canManageHiring = (req: RequestWithUser): boolean =>
  !!req.access && can(req.access, "hr.hiring.manage", "all");

// ── Requests ─────────────────────────────────────────────────────────────────

router.get(
  "/requests",
  authorize({ anyOf: ["hr.hiring.request.view", "hr.hiring.request.create", "hr.hiring.manage"] }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const { status, division } = req.query;
      const where: Record<string, unknown> = { deletedAt: null };
      if (typeof status === "string") where.status = status;
      if (typeof division === "string") where.division = division;
      // A requester without the HR management grant sees only their own
      // requests; the shared view is an explicit capability.
      if (!canManageHiring(req)) where.requesterId = req.user!.id;

      const requests = await prisma.hiringRequest.findMany({
        where,
        orderBy: { createdAt: "desc" },
        include: {
          requester: { select: { id: true, name: true } },
          position: { select: { id: true, name: true, gradeCode: true } },
          jobTitle: { select: { id: true, name: true } },
          _count: { select: { applications: true } },
        },
      });
      res.json({ success: true, data: requests });
    } catch (error) {
      next(error);
    }
  }
);

router.get(
  "/requests/:id",
  authorize({ anyOf: ["hr.hiring.request.view", "hr.hiring.request.create", "hr.hiring.manage"] }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const id = idParam(req.params.id);
      const request = await prisma.hiringRequest.findFirst({
        where: { id, deletedAt: null },
        include: {
          requester: { select: { id: true, name: true } },
          position: { select: { id: true, name: true, gradeCode: true, jobDescriptionHtml: true } },
        },
      });
      if (!request) throw new NotFoundError("Hiring request not found");
      if (!canManageHiring(req) && request.requesterId !== req.user!.id) {
        throw new AppError(403, "You can only view your own hiring requests");
      }
      res.json({ success: true, data: request });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/requests",
  authorize({ permission: "hr.hiring.request.create" }),
  validate(createSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof createSchema>;
      if (!body.positionId && !body.title) {
        throw new AppError(400, "A position or a title is required");
      }
      const request = await createHiringRequest(req.user!.id, {
        ...body,
        closingDate: toDate(body.closingDate),
      });
      res.status(201).json({ success: true, data: request });
    } catch (error) {
      next(error);
    }
  }
);

router.put(
  "/requests/:id",
  authorize({ permission: "hr.hiring.request.create" }),
  validate(editSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const id = idParam(req.params.id);
      const body = req.body as z.infer<typeof editSchema>;
      const existing = await prisma.hiringRequest.findFirst({ where: { id, deletedAt: null } });
      if (!existing) throw new NotFoundError("Hiring request not found");
      if (existing.status !== "draft" && !canManageHiring(req)) {
        throw new AppError(409, "Only draft requests can be edited");
      }
      if (!canManageHiring(req) && existing.requesterId !== req.user!.id) {
        throw new AppError(403, "You can only edit your own hiring requests");
      }
      const updated = await prisma.hiringRequest.update({
        where: { id },
        data: {
          ...(body.title ? { title: body.title } : {}),
          ...(body.justification ? { justification: body.justification } : {}),
          ...(body.headcount != null ? { headcount: body.headcount } : {}),
          ...(body.salaryMin !== undefined ? { salaryMin: body.salaryMin } : {}),
          ...(body.salaryMax !== undefined ? { salaryMax: body.salaryMax } : {}),
          ...(body.closingDate !== undefined ? { closingDate: toDate(body.closingDate) } : {}),
        },
      });
      res.json({ success: true, data: updated });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/requests/:id/submit",
  authorize({ permission: "hr.hiring.request.create" }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const id = idParam(req.params.id);
      const existing = await prisma.hiringRequest.findFirst({ where: { id, deletedAt: null } });
      if (!existing) throw new NotFoundError("Hiring request not found");
      if (!canManageHiring(req) && existing.requesterId !== req.user!.id) {
        throw new AppError(403, "You can only submit your own hiring requests");
      }
      res.json({ success: true, data: await submitHiringRequest(id, req.user!.id) });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/requests/:id/withdraw",
  authorize({ anyOf: ["hr.hiring.request.create", "hr.hiring.manage"] }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const id = idParam(req.params.id);
      const existing = await prisma.hiringRequest.findFirst({ where: { id, deletedAt: null } });
      if (!existing) throw new NotFoundError("Hiring request not found");
      if (!canManageHiring(req) && existing.requesterId !== req.user!.id) {
        throw new AppError(403, "You can only withdraw your own hiring requests");
      }
      res.json({ success: true, data: await withdrawHiringRequest(id, req.user!.id) });
    } catch (error) {
      next(error);
    }
  }
);

router.put(
  "/requests/:id/prepare",
  authorize({ permission: "hr.hiring.manage" }),
  validate(prepareSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof prepareSchema>;
      res.json({
        success: true,
        data: await prepareHiringRequest(idParam(req.params.id), {
          ...body,
          closingDate: toDate(body.closingDate),
        }),
      });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/requests/:id/publish",
  authorize({ permission: "hr.hiring.manage" }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      res.json({ success: true, data: await publishHiringRequest(idParam(req.params.id)) });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/requests/:id/close",
  authorize({ permission: "hr.hiring.manage" }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      res.json({ success: true, data: await closeHiringRequest(idParam(req.params.id)) });
    } catch (error) {
      next(error);
    }
  }
);

// ── Applications ─────────────────────────────────────────────────────────────

router.get(
  "/applications",
  authorize({ anyOf: ["hr.applicant.view", "hr.hiring.manage"] }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const { status, hiringRequestId } = req.query;
      const where: Record<string, unknown> = { deletedAt: null };
      if (typeof status === "string") where.status = status;
      if (typeof hiringRequestId === "string") where.hiringRequestId = Number(hiringRequestId);
      const applications = await prisma.hiringApplication.findMany({
        where,
        orderBy: { createdAt: "desc" },
        include: {
          hiringRequest: { select: { id: true, title: true, requestNumber: true } },
          user: { select: { id: true, name: true } },
        },
      });
      res.json({ success: true, data: applications });
    } catch (error) {
      next(error);
    }
  }
);

router.get(
  "/applications/:id",
  authorize({ anyOf: ["hr.applicant.view", "hr.hiring.manage"] }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const application = await prisma.hiringApplication.findFirst({
        where: { id: idParam(req.params.id), deletedAt: null },
        include: {
          hiringRequest: {
            select: { id: true, title: true, requestNumber: true, positionId: true, division: true },
          },
        },
      });
      if (!application) throw new NotFoundError("Application not found");
      res.json({ success: true, data: application });
    } catch (error) {
      next(error);
    }
  }
);

router.get(
  "/applications/:id/resume",
  authorize({ anyOf: ["hr.applicant.view", "hr.hiring.manage"] }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const application = await prisma.hiringApplication.findFirst({
        where: { id: idParam(req.params.id), deletedAt: null },
        select: { resumePath: true, resumeOriginalName: true, resumeMimeType: true },
      });
      if (!application) throw new NotFoundError("Application not found");
      const absolute = resumeAbsolutePath(application.resumePath);
      res.setHeader("Content-Type", application.resumeMimeType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${path.basename(application.resumeOriginalName).replace(/["\r\n]/g, "")}"`
      );
      fs.createReadStream(absolute).pipe(res);
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/applications/:id/status",
  authorize({ permission: "hr.hiring.manage" }),
  validate(z.object({ status: z.enum(["under_review", "shortlisted", "rejected"]) })),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      res.json({
        success: true,
        data: await updateApplicationStatus(idParam(req.params.id), req.body.status),
      });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/applications/:id/hire",
  authorize({ permission: "hr.hiring.manage" }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      if (!req.access || !can(req.access, "hr.user.create", "all")) {
        throw new AppError(403, "Creating employee accounts requires hr.user.create");
      }
      res.json({ success: true, data: await hireApplicant(idParam(req.params.id), req.user!.id) });
    } catch (error) {
      next(error);
    }
  }
);

export default router;

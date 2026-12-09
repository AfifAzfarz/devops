import { Router, Response, NextFunction } from "express";
import multer from "multer";
import path from "path";
import { z } from "zod";
import { AppError } from "../lib/errors.js";
import { validate } from "../middleware/validate.js";
import { requireCareersAuth } from "../middleware/careerPortalAuth.js";
import {
  careerApplyLimiter,
  careerOtpConfirmLimiter,
  careerOtpRequestLimiter,
  careerReadLimiter,
} from "../middleware/rateLimit.js";
import { verifyTurnstile } from "../lib/turnstile.js";
import { RequestWithUser } from "../types/index.js";
import prisma from "../config/database.js";
import {
  getCareersConfig,
  getPublicCareersConfig,
} from "../services/careerPortalSettings.service.js";
import {
  confirmCareersOtp,
  requestCareersOtp,
} from "../services/careersPortal.service.js";
import { createHiringApplication } from "../services/hiringApplication.service.js";

const router = Router();
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);
const ALLOWED_EXT = new Set([".pdf", ".doc", ".docx"]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: 1 },
  fileFilter: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_MIME.has(file.mimetype) || !ALLOWED_EXT.has(extension)) {
      callback(new AppError(400, "Only PDF or Word documents are allowed"));
      return;
    }
    callback(null, true);
  },
});

async function ensureEnabled(_req: RequestWithUser, _res: Response, next: NextFunction) {
  try {
    const config = await getCareersConfig();
    if (!config.enabled) throw new AppError(403, "The careers portal is currently unavailable");
    next();
  } catch (error) {
    next(error);
  }
}

const clientIp = (req: RequestWithUser): string | undefined =>
  typeof req.ip === "string" ? req.ip : undefined;

// Anonymous configuration — no secrets, no internal data.
router.get("/config", careerReadLimiter, async (_req, res, next) => {
  try {
    res.json({ success: true, data: await getPublicCareersConfig() });
  } catch (error) {
    next(error);
  }
});

// Only published, open jobs reach the public site. The whitelist stops a
// future schema change from leaking internal estimates or approval metadata.
const publicJob = (request: {
  publicId: string;
  title: string;
  gradeCode: string | null;
  gradeLevel: number | null;
  division: string;
  headcount: number;
  publishedDescriptionHtml: string | null;
  closingDate: Date | null;
  publishedAt: Date | null;
}) => ({
  publicId: request.publicId,
  title: request.title,
  gradeCode: request.gradeCode,
  gradeLevel: request.gradeLevel,
  division: request.division,
  headcount: request.headcount,
  descriptionHtml: request.publishedDescriptionHtml,
  closingDate: request.closingDate,
  publishedAt: request.publishedAt,
});

const openJobWhere = {
  status: "published",
  closedAt: null,
  deletedAt: null,
};

router.get("/jobs", careerReadLimiter, ensureEnabled, async (_req, res, next) => {
  try {
    const jobs = await prisma.hiringRequest.findMany({
      where: openJobWhere,
      orderBy: { publishedAt: "desc" },
      select: {
        publicId: true, title: true, gradeCode: true, gradeLevel: true,
        division: true, headcount: true, publishedDescriptionHtml: true,
        closingDate: true, publishedAt: true,
      },
    });
    res.json({ success: true, data: jobs.map(publicJob) });
  } catch (error) {
    next(error);
  }
});

router.get("/jobs/:publicId", careerReadLimiter, ensureEnabled, async (req, res, next) => {
  try {
    const job = await prisma.hiringRequest.findFirst({
      where: { ...openJobWhere, publicId: String(req.params.publicId) },
      select: {
        publicId: true, title: true, gradeCode: true, gradeLevel: true,
        division: true, headcount: true, publishedDescriptionHtml: true,
        closingDate: true, publishedAt: true,
      },
    });
    if (!job) throw new AppError(404, "This opening is not available");
    res.json({ success: true, data: publicJob(job) });
  } catch (error) {
    next(error);
  }
});

router.post(
  "/verify/request",
  careerOtpRequestLimiter,
  ensureEnabled,
  validate(z.object({ email: z.string().email(), turnstileToken: z.string().min(1) })),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const config = await getCareersConfig();
      const valid = await verifyTurnstile(
        req.body.turnstileToken,
        clientIp(req),
        config.turnstileSecretKey
      );
      if (!valid) throw new AppError(403, "Captcha verification failed");
      // Same-shaped response whether or not the address is already known.
      await requestCareersOtp(req.body.email, clientIp(req));
      res.json({ success: true, data: { sent: true } });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/verify/confirm",
  careerOtpConfirmLimiter,
  ensureEnabled,
  validate(z.object({ email: z.string().email(), code: z.string().min(4).max(10) })),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      res.json({ success: true, data: await confirmCareersOtp(req.body.email, req.body.code) });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/jobs/:publicId/apply",
  careerApplyLimiter,
  ensureEnabled,
  requireCareersAuth,
  upload.single("resume"),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const schema = z.object({
        contactEmail: z.string().email(),
        contactName: z.string().trim().min(2).max(120),
        contactPhone: z.string().trim().max(30).optional(),
        expectedSalary: z.coerce.number().min(0).max(9_999_999),
        earliestStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        turnstileToken: z.string().min(1),
      });
      const body = schema.parse(req.body);
      const email = body.contactEmail.trim().toLowerCase();
      if (email !== req.portal?.email) {
        throw new AppError(403, "Use the email address you verified");
      }
      if (!req.file) throw new AppError(400, "A résumé is required");
      const config = await getCareersConfig();
      if (
        !(await verifyTurnstile(body.turnstileToken, clientIp(req), config.turnstileSecretKey))
      ) {
        throw new AppError(403, "Captcha verification failed");
      }

      const application = await createHiringApplication(String(req.params.publicId), email, req.portal!.sessionId, {
        contactName: body.contactName,
        contactPhone: body.contactPhone ?? null,
        expectedSalary: body.expectedSalary,
        earliestStartDate: new Date(`${body.earliestStartDate}T00:00:00.000Z`),
        resume: req.file,
      });
      // Do not expose storage paths or internal request ids.
      res.status(201).json({
        success: true,
        data: { applicationNumber: application.applicationNumber, status: application.status },
      });
    } catch (error) {
      next(error);
    }
  }
);

export default router;

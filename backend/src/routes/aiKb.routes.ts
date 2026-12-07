import { Router, Response, NextFunction } from "express";
import path from "path";
import fs from "fs";
import multer from "multer";
import { z } from "zod";
import { authenticate } from "../middleware/auth.js";
import { authorize } from "../rbac/authorize.js";
import { validate } from "../middleware/validate.js";
import { RequestWithUser } from "../types/index.js";
import { logActivity } from "../middleware/activity.js";
import { AppError, NotFoundError } from "../lib/errors.js";
import prisma from "../config/database.js";
import { extractText, ingestDocument, reindexDocument } from "../services/kbIngest.service.js";
import { retrieve } from "../services/rag.service.js";

/**
 * AI Assistant — Knowledgebase administration, prompt curation and cross-user
 * usage. Every route here is permission-gated; reading and chatting live in
 * ai.routes.ts.
 */

const router = Router();

// ── Uploads ──────────────────────────────────────────────────────────────────

const kbUploadsDir = path.resolve(process.cwd(), "uploads", "kb");
if (!fs.existsSync(kbUploadsDir)) fs.mkdirSync(kbUploadsDir, { recursive: true });

const KB_MIME = new Set([
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/octet-stream",
]);

const KB_EXT = new Set([
  ".pdf", ".txt", ".md", ".csv", ".json", ".log", ".doc", ".docx",
  ".js", ".mjs", ".ts", ".tsx", ".jsx", ".py", ".sql", ".sh",
  ".yml", ".yaml", ".html", ".css", ".java", ".go", ".rb", ".php",
]);

const kbUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, kbUploadsDir),
    filename: (_req, file, cb) => {
      const extension = path.extname(file.originalname).toLowerCase();
      cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${extension}`);
    },
  }),
  fileFilter: (_req, file, cb) => {
    const extension = path.extname(file.originalname).toLowerCase();
    if (!KB_MIME.has(file.mimetype) || !KB_EXT.has(extension)) {
      cb(new AppError(400, "Only documents and text/code files can be indexed."));
      return;
    }
    cb(null, true);
  },
  limits: { fileSize: 20 * 1024 * 1024, files: 5 },
});

// ── Schemas ──────────────────────────────────────────────────────────────────

const promptSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).optional().nullable(),
  systemPrompt: z.string().min(1).max(20_000),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

const limitsSchema = z.object({
  /** null = fall back to the platform default. */
  hourlyLimit: z.number().int().positive().nullable(),
  dailyTokenLimit: z.number().int().positive().nullable(),
});

// ── Documents ────────────────────────────────────────────────────────────────

router.get(
  "/documents",
  authenticate,
  authorize({ anyOf: ["ai.knowledgebase.view", "ai.knowledgebase.manage"] }),
  async (_req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const documents = await prisma.kbDocument.findMany({
        where: { deletedAt: null },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          title: true,
          sourceType: true,
          mimeType: true,
          status: true,
          errorMessage: true,
          chunkCount: true,
          uploadedBy: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          uploadedByUser: { select: { id: true, name: true } },
        },
      });
      res.json({ data: documents });
    } catch (error) {
      next(error);
    }
  }
);

router.get(
  "/documents/:id/chunks",
  authenticate,
  authorize({ anyOf: ["ai.knowledgebase.view", "ai.knowledgebase.manage"] }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const documentId = parseInt(req.params.id as string, 10);
      const document = await prisma.kbDocument.findFirst({
        where: { id: documentId, deletedAt: null },
      });
      if (!document) throw new NotFoundError("Document not found");

      // Selected columns only: the raw embedding would be a 1024-number array
      // and has no meaning to the UI — existence is what the chunk viewer
      // cares about.
      const chunks = await prisma.$queryRaw<
        { id: number; chunk_index: number; content: string; token_estimate: number; has_embedding: boolean }[]
      >`
        SELECT id, chunk_index, content, token_estimate, (embedding IS NOT NULL) AS has_embedding
        FROM kb_chunks
        WHERE document_id = ${documentId}
        ORDER BY chunk_index ASC
      `;
      res.json({ data: { document, chunks } });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Upload + index. Accepts any of: a file, pasted text, or both. The document
 * row is created `pending` and the response carries the row while indexing
 * runs — the page refreshes to see `ready`.
 */
router.post(
  "/documents",
  authenticate,
  authorize({ permission: "ai.knowledgebase.manage" }),
  kbUpload.array("files", 5),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const files = (req.files as Express.Multer.File[]) ?? [];
      const pastedText = typeof req.body.text === "string" ? req.body.text.trim() : "";
      const title = typeof req.body.title === "string" ? req.body.title.trim() : "";

      if (files.length === 0 && !pastedText) {
        throw new AppError(400, "Provide a file or paste some text to add a document");
      }

      const created: { id: number; title: string }[] = [];

      if (pastedText) {
        const document = await prisma.kbDocument.create({
          data: {
            title: title || "Pasted note",
            sourceType: "upload",
            mimeType: "text/plain",
            contentText: pastedText,
            status: "pending",
            uploadedBy: req.user!.id,
          },
        });
        created.push({ id: document.id, title: document.title });
        await logActivity({
          description: `Added knowledgebase document: ${document.title}`,
          subjectType: "App\\Models\\KbDocument",
          subjectId: document.id,
          event: "created",
          causerId: req.user!.id,
        });
        await ingestDocument(document.id);
      }

      for (const file of files) {
        const contentText = await extractText(file.path, file.mimetype).catch(() => "");
        if (!contentText.trim()) {
          // Nothing to index — drop the file rather than leave an unsearchable
          // document that looks legitimate.
          await fs.promises.unlink(file.path).catch(() => {});
          continue;
        }
        const document = await prisma.kbDocument.create({
          data: {
            title: title || file.originalname,
            sourceType: "upload",
            filePath: file.path,
            mimeType: file.mimetype,
            contentText,
            status: "pending",
            uploadedBy: req.user!.id,
          },
        });
        created.push({ id: document.id, title: document.title });
        await logActivity({
          description: `Added knowledgebase document: ${document.title}`,
          subjectType: "App\\Models\\KbDocument",
          subjectId: document.id,
          event: "created",
          causerId: req.user!.id,
        });
        await ingestDocument(document.id);
      }

      const documents = await prisma.kbDocument.findMany({
        where: { id: { in: created.map((c) => c.id) } },
        orderBy: { createdAt: "desc" },
      });
      res.status(201).json({ data: documents });
    } catch (error) {
      // Clean up files multer wrote before the failure.
      const files = (req.files as Express.Multer.File[]) ?? [];
      for (const file of files) fs.promises.unlink(file.path).catch(() => {});
      next(error);
    }
  }
);

router.post(
  "/documents/:id/reindex",
  authenticate,
  authorize({ permission: "ai.knowledgebase.manage" }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const documentId = parseInt(req.params.id as string, 10);
      const document = await prisma.kbDocument.findFirst({
        where: { id: documentId, deletedAt: null },
      });
      if (!document) throw new NotFoundError("Document not found");

      await reindexDocument(documentId);
      res.json({
        data: await prisma.kbDocument.findUnique({ where: { id: documentId } }),
        message: "Document reindexed",
      });
    } catch (error) {
      next(error);
    }
  }
);

router.patch(
  "/documents/:id",
  authenticate,
  authorize({ permission: "ai.knowledgebase.manage" }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const documentId = parseInt(req.params.id as string, 10);
      const document = await prisma.kbDocument.findFirst({
        where: { id: documentId, deletedAt: null },
      });
      if (!document) throw new NotFoundError("Document not found");

      const updated = await prisma.kbDocument.update({
        where: { id: documentId },
        data: {
          ...(typeof req.body.title === "string" && { title: req.body.title.trim() }),
          ...(typeof req.body.isActive === "boolean" && { isActive: req.body.isActive }),
        },
      });
      res.json({ data: updated });
    } catch (error) {
      next(error);
    }
  }
);

router.delete(
  "/documents/:id",
  authenticate,
  authorize({ permission: "ai.knowledgebase.manage" }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const documentId = parseInt(req.params.id as string, 10);
      const document = await prisma.kbDocument.findFirst({
        where: { id: documentId, deletedAt: null },
      });
      if (!document) throw new NotFoundError("Document not found");

      // Soft delete: chunks stay until the row is hard-deleted so an accidental
      // removal is recoverable, but retrieval filters on deletedAt.
      await prisma.kbDocument.update({
        where: { id: documentId },
        data: { deletedAt: new Date(), isActive: false },
      });

      await logActivity({
        description: `Removed knowledgebase document: ${document.title}`,
        subjectType: "App\\Models\\KbDocument",
        subjectId: documentId,
        event: "deleted",
        causerId: req.user!.id,
      });
      res.json({ success: true, message: "Document removed" });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Test retrieval from the KB page: the same search chat uses, so an editor can
 * see exactly what a question would surface before trusting the index.
 */
router.post(
  "/search",
  authenticate,
  authorize({ anyOf: ["ai.knowledgebase.view", "ai.knowledgebase.manage"] }),
  validate(z.object({ query: z.string().min(1).max(2000), k: z.number().int().min(1).max(20).optional() })),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const chunks = await retrieve(req.body.query, { k: req.body.k ?? 8 });
      res.json({ data: chunks });
    } catch (error) {
      next(error);
    }
  }
);

// ── Prompts ──────────────────────────────────────────────────────────────────

router.get(
  "/prompts",
  authenticate,
  authorize({ permission: "ai.knowledgebase.manage" }),
  async (_req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const prompts = await prisma.kbPrompt.findMany({ orderBy: [{ isDefault: "desc" }, { name: "asc" }] });
      res.json({ data: prompts });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/prompts",
  authenticate,
  authorize({ permission: "ai.knowledgebase.manage" }),
  validate(promptSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const body = req.body as z.infer<typeof promptSchema>;
      const clash = await prisma.kbPrompt.findUnique({ where: { name: body.name } });
      if (clash) throw new AppError(409, `A prompt named "${body.name}" already exists`);

      const prompt = await prisma.$transaction(async (tx) => {
        // Only one default — the new one demotes the old rather than leaving
        // two rows flagged default (which would make retrieval ambiguous).
        if (body.isDefault) {
          await tx.kbPrompt.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
        }
        return tx.kbPrompt.create({
          data: {
            name: body.name,
            description: body.description ?? null,
            systemPrompt: body.systemPrompt,
            isDefault: body.isDefault ?? false,
            isActive: body.isActive ?? true,
          },
        });
      });

      await logActivity({
        description: `Created AI prompt: ${prompt.name}`,
        subjectType: "App\\Models\\KbPrompt",
        subjectId: prompt.id,
        event: "created",
        causerId: req.user!.id,
      });
      res.status(201).json({ data: prompt });
    } catch (error) {
      next(error);
    }
  }
);

router.put(
  "/prompts/:id",
  authenticate,
  authorize({ permission: "ai.knowledgebase.manage" }),
  validate(promptSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      const existing = await prisma.kbPrompt.findUnique({ where: { id } });
      if (!existing) throw new NotFoundError("Prompt not found");

      const body = req.body as z.infer<typeof promptSchema>;
      const clash = await prisma.kbPrompt.findFirst({
        where: { name: body.name, id: { not: id } },
      });
      if (clash) throw new AppError(409, `A prompt named "${body.name}" already exists`);

      const prompt = await prisma.$transaction(async (tx) => {
        if (body.isDefault) {
          await tx.kbPrompt.updateMany({
            where: { isDefault: true, id: { not: id } },
            data: { isDefault: false },
          });
        }
        return tx.kbPrompt.update({
          where: { id },
          data: {
            name: body.name,
            description: body.description ?? null,
            systemPrompt: body.systemPrompt,
            isDefault: body.isDefault ?? false,
            isActive: body.isActive ?? true,
          },
        });
      });

      await logActivity({
        description: `Updated AI prompt: ${prompt.name}`,
        subjectType: "App\\Models\\KbPrompt",
        subjectId: prompt.id,
        event: "updated",
        causerId: req.user!.id,
      });
      res.json({ data: prompt });
    } catch (error) {
      next(error);
    }
  }
);

router.delete(
  "/prompts/:id",
  authenticate,
  authorize({ permission: "ai.knowledgebase.manage" }),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      const prompt = await prisma.kbPrompt.findUnique({ where: { id } });
      if (!prompt) throw new NotFoundError("Prompt not found");
      if (prompt.isDefault) {
        throw new AppError(409, "The default prompt cannot be removed — set another prompt as default first");
      }

      // Conversations keep their promptId (SET NULL) — their history is intact.
      await prisma.kbPrompt.delete({ where: { id } });
      await logActivity({
        description: `Deleted AI prompt: ${prompt.name}`,
        subjectType: "App\\Models\\KbPrompt",
        subjectId: id,
        event: "deleted",
        causerId: req.user!.id,
      });
      res.json({ success: true, message: "Prompt removed" });
    } catch (error) {
      next(error);
    }
  }
);

// ── Usage (all users) + limits ───────────────────────────────────────────────

router.get(
  "/usage",
  authenticate,
  authorize({ permission: "ai.usage.view" }),
  async (_req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);

      const [users, hourly, daily] = await Promise.all([
        prisma.user.findMany({
          where: { isActive: true },
          select: { id: true, name: true, email: true, aiHourlyLimit: true, aiDailyTokenLimit: true },
          orderBy: { name: "asc" },
        }),
        prisma.aiUsageLog.groupBy({
          by: ["userId"],
          where: { route: "chat", createdAt: { gte: hourAgo } },
          _count: { _all: true },
        }),
        prisma.aiUsageLog.groupBy({
          by: ["userId"],
          where: { createdAt: { gte: startOfToday } },
          _sum: { totalTokens: true },
        }),
      ]);

      const hourlyMap = new Map(hourly.map((row) => [row.userId, row._count._all]));
      const dailyMap = new Map(daily.map((row) => [row.userId, row._sum.totalTokens ?? 0]));

      res.json({
        data: users.map((user) => ({
          ...user,
          requestsLastHour: hourlyMap.get(user.id) ?? 0,
          tokensToday: dailyMap.get(user.id) ?? 0,
        })),
      });
    } catch (error) {
      next(error);
    }
  }
);

router.put(
  "/usage/limits/:userId",
  authenticate,
  authorize({ permission: "ai.access.manage" }),
  validate(limitsSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const userId = parseInt(req.params.userId as string, 10);
      const target = await prisma.user.findUnique({ where: { id: userId } });
      if (!target) throw new NotFoundError("User not found");

      const updated = await prisma.user.update({
        where: { id: userId },
        data: {
          aiHourlyLimit: req.body.hourlyLimit ?? null,
          aiDailyTokenLimit: req.body.dailyTokenLimit ?? null,
        },
        select: { id: true, name: true, aiHourlyLimit: true, aiDailyTokenLimit: true },
      });

      await logActivity({
        description: `Changed AI limits for ${updated.name}`,
        subjectType: "App\\Models\\User",
        subjectId: userId,
        event: "updated",
        causerId: req.user!.id,
        properties: {
          hourlyLimit: req.body.hourlyLimit,
          dailyTokenLimit: req.body.dailyTokenLimit,
        },
      });
      res.json({ data: updated });
    } catch (error) {
      next(error);
    }
  }
);

export default router;

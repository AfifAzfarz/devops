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
import { checkAiQuota, getAiQuotaStatus } from "../services/aiQuota.service.js";
import { getAiConfig, listAiModels } from "../services/aiGateway.service.js";
import { runChatTurn } from "../services/aiChat.service.js";

/**
 * AI Assistant — the chat surface.
 *
 * Every signed-in user may chat (no permission: the same reasoning as the
 * helpdesk ticket form). The owner boundary is `AiConversation.userId`; every
 * read and delete filters on the authenticated user, so a guessed id cannot
 * reach someone else's conversation. The Knowledgebase and gateway-config
 * routes live in aiKb.routes.ts and settings.routes.ts respectively.
 */

const router = Router();

// ── Uploads ──────────────────────────────────────────────────────────────────
// Chat attachments stay private to their conversation. The allowlist is the
// same MIME+extension double check the quotation uploader uses, widened to
// text/code because this chatbot accepts code as context.

const aiUploadsDir = path.resolve(process.cwd(), "uploads", "ai");
if (!fs.existsSync(aiUploadsDir)) fs.mkdirSync(aiUploadsDir, { recursive: true });

const AI_MIME = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/octet-stream", // code files often arrive untyped
]);

const AI_EXT = new Set([
  ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif",
  ".txt", ".md", ".csv", ".json", ".log", ".doc", ".docx",
  ".js", ".mjs", ".ts", ".tsx", ".jsx", ".py", ".sql", ".sh",
  ".yml", ".yaml", ".html", ".css", ".java", ".go", ".rb", ".php",
]);

const aiUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, aiUploadsDir),
    filename: (_req, file, cb) => {
      const extension = path.extname(file.originalname).toLowerCase();
      cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${extension}`);
    },
  }),
  fileFilter: (_req, file, cb) => {
    const extension = path.extname(file.originalname).toLowerCase();
    if (!AI_MIME.has(file.mimetype) || !AI_EXT.has(extension)) {
      cb(new AppError(400, "That file type is not supported in chat."));
      return;
    }
    cb(null, true);
  },
  limits: { fileSize: 15 * 1024 * 1024, files: 5 },
});

/** Extension → MIME for serving stored files back (nosniff means it matters). */
const MIME_BY_EXT: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

// ── Schemas ──────────────────────────────────────────────────────────────────

const createConversationSchema = z.object({
  title: z.string().max(200).optional(),
  model: z.string().max(200).optional().nullable(),
  promptId: z.number().int().positive().optional().nullable(),
});

const renameConversationSchema = z.object({
  title: z.string().min(1, "Title is required").max(200),
});

const chatSchema = z.object({
  conversationId: z.number().int().positive().optional(),
  message: z.string().min(1, "Message is required").max(20_000),
  model: z.string().max(200).optional().nullable(),
  promptId: z.number().int().positive().optional().nullable(),
  attachmentIds: z.array(z.number().int().positive()).max(5).optional(),
});

const promoteSchema = z.object({
  title: z.string().min(1).max(200).optional(),
});

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Load a conversation that belongs to the caller, or 404. */
async function ownConversation(userId: number, id: number) {
  const conversation = await prisma.aiConversation.findFirst({
    where: { id, userId, deletedAt: null },
  });
  if (!conversation) throw new NotFoundError("Conversation not found");
  return conversation;
}

// ── Conversations ────────────────────────────────────────────────────────────

router.get(
  "/conversations",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const conversations = await prisma.aiConversation.findMany({
        where: { userId: req.user!.id, deletedAt: null },
        orderBy: [{ lastMessageAt: "desc" }, { createdAt: "desc" }],
        select: {
          id: true,
          publicId: true,
          title: true,
          model: true,
          promptId: true,
          lastMessageAt: true,
          createdAt: true,
          _count: { select: { messages: true } },
        },
      });
      res.json({ data: conversations });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/conversations",
  authenticate,
  validate(createConversationSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const config = await getAiConfig();
      const conversation = await prisma.aiConversation.create({
        data: {
          userId: req.user!.id,
          title: req.body.title?.trim() || "New chat",
          model: req.body.model || config.chatModel,
          promptId: req.body.promptId ?? null,
        },
      });
      res.status(201).json({ data: conversation });
    } catch (error) {
      next(error);
    }
  }
);

router.get(
  "/conversations/:id",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const conversation = await ownConversation(req.user!.id, parseInt(req.params.id as string, 10));
      const [messages, attachments] = await Promise.all([
        prisma.aiMessage.findMany({
          where: { conversationId: conversation.id },
          orderBy: { createdAt: "asc" },
        }),
        prisma.aiAttachment.findMany({
          where: { conversationId: conversation.id },
          orderBy: { createdAt: "asc" },
        }),
      ]);
      res.json({ data: { ...conversation, messages, attachments } });
    } catch (error) {
      next(error);
    }
  }
);

/** Rename — owner only, same boundary as reads and deletes. */
router.patch(
  "/conversations/:id",
  authenticate,
  validate(renameConversationSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const conversation = await ownConversation(req.user!.id, parseInt(req.params.id as string, 10));
      const updated = await prisma.aiConversation.update({
        where: { id: conversation.id },
        data: { title: (req.body as z.infer<typeof renameConversationSchema>).title.trim() },
      });
      res.json({ data: updated });
    } catch (error) {
      next(error);
    }
  }
);

router.delete(
  "/conversations/:id",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const conversation = await ownConversation(req.user!.id, parseInt(req.params.id as string, 10));
      // Soft delete keeps usage logs and their conversation link intact.
      await prisma.aiConversation.update({
        where: { id: conversation.id },
        data: { deletedAt: new Date(), isActive: false },
      });
      res.json({ success: true, message: "Conversation deleted" });
    } catch (error) {
      next(error);
    }
  }
);

// ── Chat (streaming) ─────────────────────────────────────────────────────────

/**
 * POST /api/ai/chat
 *
 * Streams the answer as newline-delimited JSON frames the browser reads with
 * a fetch ReadableStream (an SSE-style stream cannot be consumed by axios):
 *
 *   {"type":"start","conversationId":N,"model":"..."}\n
 *   {"type":"delta","text":"…"}\n
 *   {"type":"sources","sources":[…],"durationMs":N}\n
 *   {"type":"done"}   or   {"type":"error","message":"…"}\n
 *
 * Quota is checked before the upstream call; the response then owns the
 * stream and never throws after headers are sent — errors become a final
 * `error` frame.
 */
router.post(
  "/chat",
  authenticate,
  validate(chatSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    let conversationId: number | null = null;
    try {
      const user = req.user!;
      const body = req.body as z.infer<typeof chatSchema>;

      // Per-user limits resolve from the user row (the JWT does not carry
      // them). Checked before the gateway call so an exhausted user costs no
      // GPU time.
      const quotaUser = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { aiHourlyLimit: true, aiDailyTokenLimit: true },
      });
      await checkAiQuota({ id: user.id, ...quotaUser });

      const config = await getAiConfig();

      // Resolve or create the conversation. A new one is titled from the
      // first message, which is what every chat product does.
      let conversation;
      if (body.conversationId) {
        conversation = await ownConversation(user.id, body.conversationId);
      } else {
        conversation = await prisma.aiConversation.create({
          data: {
            userId: user.id,
            title: body.message.slice(0, 80),
            model: body.model || config.chatModel,
            promptId: body.promptId ?? null,
            lastMessageAt: new Date(),
          },
        });
      }
      conversationId = conversation.id;

      // Attachments resolve to the conversation only — an id from another
      // conversation does not exist in this request's scope.
      let imageDataUrls: string[] = [];
      if (body.attachmentIds?.length) {
        const attachments = await prisma.aiAttachment.findMany({
          where: { id: { in: body.attachmentIds }, conversationId: conversation.id },
        });
        imageDataUrls = await readImagesAsDataUrls(attachments);
      }

      // Streaming headers.
      res.status(200);
      res.set("Content-Type", "application/x-ndjson; charset=utf-8");
      res.set("Cache-Control", "no-cache, no-transform");
      res.set("X-Accel-Buffering", "no");
      res.flushHeaders?.();

      const write = (frame: Record<string, unknown>) => {
        if (!res.writableEnded) res.write(`${JSON.stringify(frame)}\n`);
      };

      write({ type: "start", conversationId: conversation.id, model: body.model || config.chatModel });

      try {
        const result = await runChatTurn(
          {
            userId: user.id,
            conversationId: conversation.id,
            message: body.message,
            model: body.model || conversation.model || config.chatModel,
            imageDataUrls,
          },
          (delta) => write({ type: "delta", text: delta })
        );
        write({ type: "sources", sources: result.sources, durationMs: result.durationMs });

        // The reply may have consumed tokens — send the post-call quota so the
        // UI can show "12/30 this hour" without a second request.
        write({ type: "quota", ...(await getAiQuotaStatus({ id: user.id, ...quotaUser })) });
        write({ type: "done" });
      } catch (err) {
        const message = err instanceof Error ? err.message : "The AI gateway failed";
        const status = (err as { status?: number }).status ?? 502;
        write({ type: "error", status, message });
      } finally {
        res.end();
      }
    } catch (error) {
      // Headers may already be sent — if so the stream owns the error and the
      // express handler must not try to respond again.
      if (res.headersSent) {
        if (!res.writableEnded) {
          res.write(`${JSON.stringify({ type: "error", message: "Chat failed" })}\n`);
          res.end();
        }
        return;
      }
      next(error);
    }
  }
);

/** Read image attachments off disk as data URLs for the vision model. */
async function readImagesAsDataUrls(
  attachments: { path: string; mimeType: string }[]
): Promise<string[]> {
  const urls: string[] = [];
  for (const attachment of attachments) {
    if (!attachment.mimeType.startsWith("image/")) continue;
    try {
      const buffer = await fs.promises.readFile(attachment.path);
      urls.push(`data:${attachment.mimeType};base64,${buffer.toString("base64")}`);
    } catch {
      // A missing file is not fatal — the text turn continues without it.
    }
  }
  return urls;
}

// ── Attachments ──────────────────────────────────────────────────────────────

router.post(
  "/conversations/:id/attachments",
  authenticate,
  aiUpload.array("files", 5),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const conversation = await ownConversation(req.user!.id, parseInt(req.params.id as string, 10));
      const files = (req.files as Express.Multer.File[]) ?? [];
      if (files.length === 0) throw new AppError(400, "No files uploaded");

      const created = await prisma.$transaction(
        files.map((file) =>
          prisma.aiAttachment.create({
            data: {
              conversationId: conversation.id,
              filename: file.filename,
              originalName: file.originalname,
              mimeType: file.mimetype,
              size: file.size,
              path: file.path,
              uploadedBy: req.user!.id,
            },
          })
        )
      );

      res.status(201).json({ data: created });
    } catch (error) {
      // Multer may have written files before a later failure — clean up.
      const files = (req.files as Express.Multer.File[]) ?? [];
      for (const file of files) fs.promises.unlink(file.path).catch(() => {});
      next(error);
    }
  }
);

router.get(
  "/attachments/:id/download",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const attachment = await prisma.aiAttachment.findFirst({
        where: {
          id: parseInt(req.params.id as string, 10),
          // Ownership rides through the conversation — the same check the
          // list route applies, so a guessed attachment id is a 404.
          conversation: { userId: req.user!.id, deletedAt: null },
        },
      });
      if (!attachment) throw new NotFoundError("Attachment not found");

      const extension = path.extname(attachment.filename).toLowerCase();
      const mimeType = MIME_BY_EXT[extension] ?? attachment.mimeType;

      res.set("Content-Type", mimeType);
      res.set("X-Content-Type-Options", "nosniff");
      res.set("Content-Security-Policy", "sandbox");
      res.set(
        "Content-Disposition",
        `inline; filename*=UTF-8''${encodeURIComponent(attachment.originalName)}`
      );
      res.sendFile(path.resolve(attachment.path));
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Promote a private attachment into the Knowledgebase. Gated on
 * `ai.knowledgebase.manage` — this is the act that turns a private file into
 * something every chat can retrieve.
 */
router.post(
  "/attachments/:id/promote",
  authenticate,
  authorize({ permission: "ai.knowledgebase.manage" }),
  validate(promoteSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const attachment = await prisma.aiAttachment.findFirst({
        where: {
          id: parseInt(req.params.id as string, 10),
          conversation: { deletedAt: null },
        },
      });
      if (!attachment) throw new NotFoundError("Attachment not found");
      if (attachment.promotedDocId) {
        throw new AppError(409, "This attachment is already in the Knowledgebase");
      }

      // Imported lazily: the ingest service pulls in the PDF/DOCX extractors,
      // which only the promote and KB-upload paths need.
      const { extractText, ingestDocument } = await import("../services/kbIngest.service.js");
      const contentText = await extractText(attachment.path, attachment.mimeType);
      if (!contentText.trim()) {
        throw new AppError(400, "No extractable text in this file — it cannot be added to the Knowledgebase");
      }

      const document = await prisma.kbDocument.create({
        data: {
          title: req.body.title?.trim() || attachment.originalName,
          sourceType: "ai_attachment",
          filePath: attachment.path,
          mimeType: attachment.mimeType,
          contentText,
          status: "pending",
          uploadedBy: req.user!.id,
        },
      });

      await prisma.aiAttachment.update({
        where: { id: attachment.id },
        data: { promotedDocId: document.id },
      });

      await logActivity({
        description: `Promoted a chat attachment to the Knowledgebase: ${document.title}`,
        subjectType: "App\\Models\\KbDocument",
        subjectId: document.id,
        event: "created",
        causerId: req.user!.id,
      });

      // Index inline; the KB page polls/refreshes for the status.
      await ingestDocument(document.id);

      res.status(201).json({ data: await prisma.kbDocument.findUnique({ where: { id: document.id } }) });
    } catch (error) {
      next(error);
    }
  }
);

// ── Models + prompts (read) + own usage ──────────────────────────────────────

router.get(
  "/models",
  authenticate,
  async (_req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      res.json({ data: await listAiModels() });
    } catch (error) {
      next(error);
    }
  }
);

router.get(
  "/prompts",
  authenticate,
  async (_req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const prompts = await prisma.kbPrompt.findMany({
        where: { isActive: true },
        orderBy: [{ isDefault: "desc" }, { name: "asc" }],
        select: { id: true, name: true, description: true, isDefault: true },
      });
      res.json({ data: prompts });
    } catch (error) {
      next(error);
    }
  }
);

router.get(
  "/usage/mine",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: req.user!.id },
        select: { id: true, aiHourlyLimit: true, aiDailyTokenLimit: true },
      });
      const status = await getAiQuotaStatus(user);
      const recent = await prisma.aiUsageLog.groupBy({
        by: ["route"],
        where: { userId: user.id },
        _count: { _all: true },
        _sum: { totalTokens: true },
      });
      res.json({ data: { quota: status, totals: recent } });
    } catch (error) {
      next(error);
    }
  }
);

export default router;

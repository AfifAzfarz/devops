import { Router, Request, Response, NextFunction } from "express";
import { z } from "zod";
import crypto from "crypto";
import multer from "multer";
import path from "path";
import fs from "fs";
import prisma from "../config/database.js";
import { AppError } from "../lib/errors.js";
import { logActivity } from "../middleware/activity.js";
import { validate } from "../middleware/validate.js";
import {
  vendorQuoteReadLimiter,
  vendorQuoteSubmitLimiter,
  vendorQuoteUploadLimiter,
} from "../middleware/rateLimit.js";

/**
 * Public vendor quotation portal.
 *
 * The only credential is the per-invitation token in the emailed link. It is
 * sent as `Authorization: Bearer <token>`; the database stores only its
 * SHA-256 hash. There is no staff JWT on these routes, and every response is
 * scoped to the invitation's vendor — no other quotes, internal notes or
 * competitor pricing ever leave the server.
 *
 * No `authenticate` middleware anywhere in this file.
 */

const router = Router();

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 3;
const ALLOWED_MIME = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);
const ALLOWED_EXT = new Set([".pdf", ".png", ".jpg", ".jpeg", ".webp", ".doc", ".docx"]);

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

interface VendorInvitation {
  id: number;
  rfqId: number;
  vendorId: number;
  email: string;
  status: string;
  expiresAt: Date;
  vendor: { id: number; name: string; contactPerson: string | null; email: string | null };
  rfq: {
    id: number;
    rfqNumber: string;
    title: string;
    description: string | null;
    type: string;
    status: string;
    closingDate: Date | null;
    items: {
      id: number;
      description: string;
      specification: string | null;
      qty: number;
      uom: string | null;
    }[];
  };
}

async function loadInvitation(token: string): Promise<VendorInvitation> {
  const invitation = await prisma.rfqInvitation.findFirst({
    where: { tokenHash: sha256(token) },
    include: {
      vendor: { select: { id: true, name: true, contactPerson: true, email: true } },
      rfq: {
        include: {
          items: { where: { isActive: true }, orderBy: { id: "asc" } },
        },
      },
    },
  });

  if (!invitation) {
    throw new AppError(401, "This quotation link is invalid.");
  }
  if (invitation.expiresAt.getTime() <= Date.now()) {
    await prisma.rfqInvitation
      .update({ where: { id: invitation.id }, data: { status: "expired" } })
      .catch(() => undefined);
    throw new AppError(410, "This quotation link has expired.");
  }
  if (["awarded", "cancelled"].includes(invitation.rfq.status)) {
    throw new AppError(409, "This RFQ is closed.");
  }

  const closingPassed =
    invitation.rfq.closingDate != null &&
    invitation.rfq.closingDate.getTime() < Date.now();
  // A vendor who already submitted may still reopen the page, but late edits
  // are refused in the mutation handlers.
  if (closingPassed && invitation.status !== "submitted") {
    throw new AppError(410, "The quotation closing date has passed.");
  }

  return invitation as VendorInvitation;
}

/** Resolve the invitation from the Bearer token and attach it to the request. */
async function requireVendorToken(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw new AppError(401, "A quotation token is required.");
    }
    const token = header.slice(7).trim();
    if (!token) throw new AppError(401, "A quotation token is required.");

    (req as any).vendorInvitation = await loadInvitation(token);
    next();
  } catch (error) {
    next(error);
  }
}

function ensureOpenForEditing(req: Request) {
  const invitation = (req as any).vendorInvitation as VendorInvitation;
  if (invitation.rfq.closingDate && invitation.rfq.closingDate.getTime() < Date.now()) {
    throw new AppError(410, "The quotation closing date has passed.");
  }
  return invitation;
}

// ── GET /api/vendor-portal/rfq ──────────────────────────────────────────────

router.get(
  "/rfq",
  vendorQuoteReadLimiter,
  requireVendorToken,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const invitation = (req as any).vendorInvitation as VendorInvitation;

      if (invitation.status === "sent") {
        await prisma.rfqInvitation.update({
          where: { id: invitation.id },
          data: { status: "viewed", viewedAt: new Date() },
        });
        invitation.status = "viewed";
      }

      const quote = await prisma.quotation.findFirst({
        where: {
          rfqId: invitation.rfqId,
          vendorId: invitation.vendorId,
          isActive: true,
          deletedAt: null,
        },
        include: { items: { orderBy: { rfqItemId: "asc" } } },
        orderBy: { createdAt: "desc" },
      });

      res.status(200).json({
        success: true,
        data: {
          rfq: {
            rfqNumber: invitation.rfq.rfqNumber,
            title: invitation.rfq.title,
            description: invitation.rfq.description,
            type: invitation.rfq.type,
            closingDate: invitation.rfq.closingDate,
            items: invitation.rfq.items.map((item) => ({
              id: item.id,
              description: item.description,
              specification: item.specification,
              qty: item.qty,
              uom: item.uom,
            })),
          },
          vendor: {
            name: invitation.vendor.name,
            contactPerson: invitation.vendor.contactPerson,
          },
          invitation: {
            status: invitation.status,
            expiresAt: invitation.expiresAt,
          },
          existingQuote: quote
            ? {
                id: quote.id,
                quotedAmount: Number(quote.quotedAmount),
                currency: quote.currency,
                validityDays: quote.validityDays,
                deliveryDays: quote.deliveryDays,
                paymentTerms: quote.paymentTerms,
                remarks: quote.remarks,
                status: quote.status,
                isAwarded: quote.isAwarded,
                items: quote.items.map((item) => ({
                  rfqItemId: item.rfqItemId,
                  unitPrice: Number(item.unitPrice),
                  totalAmount: Number(item.totalAmount),
                })),
                attachments: ((quote.metadata as any)?.attachments ?? []) as unknown[],
              }
            : null,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

// ── POST /api/vendor-portal/rfq/quote ───────────────────────────────────────

const quoteSchema = z.object({
  items: z
    .array(
      z.object({
        rfqItemId: z.number().int().positive(),
        unitPrice: z.number().min(0),
      })
    )
    .min(1, "Price at least one item"),
  validityDays: z.number().int().positive().optional().nullable(),
  deliveryDays: z.number().int().positive().optional().nullable(),
  paymentTerms: z.string().max(500).optional().nullable(),
  remarks: z.string().max(2000).optional().nullable(),
  attachments: z
    .array(
      z.object({
        url: z.string().min(1),
        name: z.string().min(1),
        size: z.number().optional(),
        mimeType: z.string().optional(),
        path: z.string().optional(),
      })
    )
    .max(MAX_FILES)
    .optional(),
});

router.post(
  "/rfq/quote",
  vendorQuoteSubmitLimiter,
  requireVendorToken,
  validate(quoteSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const invitation = ensureOpenForEditing(req);
      const body = req.body as z.infer<typeof quoteSchema>;

      const rfqItems = new Map(invitation.rfq.items.map((item) => [item.id, item]));
      const seen = new Set<number>();
      const quoteItems = body.items.map((line) => {
        const rfqItem = rfqItems.get(line.rfqItemId);
        if (!rfqItem) {
          throw new AppError(400, "A quoted item does not belong to this RFQ.");
        }
        if (seen.has(line.rfqItemId)) {
          throw new AppError(400, "Each RFQ item can only be priced once.");
        }
        seen.add(line.rfqItemId);

        const unitPrice = Number(line.unitPrice) || 0;
        return {
          rfqItemId: rfqItem.id,
          description: rfqItem.description,
          qty: rfqItem.qty,
          unitPrice,
          uom: rfqItem.uom,
          totalAmount: Number((rfqItem.qty * unitPrice).toFixed(2)),
        };
      });

      if (quoteItems.length !== invitation.rfq.items.length) {
        throw new AppError(400, "Price every item on the RFQ before submitting.");
      }

      const quotedAmount = Number(
        quoteItems.reduce((sum, item) => sum + item.totalAmount, 0).toFixed(2)
      );

      const existing = await prisma.quotation.findFirst({
        where: {
          rfqId: invitation.rfqId,
          vendorId: invitation.vendorId,
          isActive: true,
          deletedAt: null,
        },
        select: { id: true, isAwarded: true, metadata: true },
      });
      if (existing?.isAwarded) {
        throw new AppError(409, "This quotation has already been awarded.");
      }

      const attachments = body.attachments ?? [];
      const metadata = {
        ...((existing?.metadata as any) ?? {}),
        source: "vendor_portal",
        invitationId: invitation.id,
        attachments,
      };

      const quotation = await prisma.$transaction(async (tx) => {
        let saved;
        if (existing) {
          saved = await tx.quotation.update({
            where: { id: existing.id },
            data: {
              quotedAmount,
              currency: "MYR",
              validityDays: body.validityDays ?? null,
              deliveryDays: body.deliveryDays ?? null,
              paymentTerms: body.paymentTerms ?? null,
              remarks: body.remarks ?? null,
              status: "submitted",
              metadata,
            },
          });
          await tx.quotationItem.deleteMany({ where: { quotationId: existing.id } });
          await tx.quotationItem.createMany({
            data: quoteItems.map((item) => ({ ...item, quotationId: existing.id })),
          });
        } else {
          saved = await tx.quotation.create({
            data: {
              rfqId: invitation.rfqId,
              vendorId: invitation.vendorId,
              quotedAmount,
              currency: "MYR",
              validityDays: body.validityDays ?? null,
              deliveryDays: body.deliveryDays ?? null,
              paymentTerms: body.paymentTerms ?? null,
              remarks: body.remarks ?? null,
              status: "submitted",
              metadata,
              items: { create: quoteItems },
            },
          });
        }

        await tx.rfqInvitation.update({
          where: { id: invitation.id },
          data: { status: "submitted", submittedAt: new Date() },
        });

        if (["draft", "sent"].includes(invitation.rfq.status)) {
          await tx.requestForQuotation.update({
            where: { id: invitation.rfqId },
            data: { status: "receiving" },
          });
        }

        return saved;
      });

      await logActivity({
        description: `Quotation from ${invitation.vendor.name} for RFQ ${invitation.rfq.rfqNumber}`,
        subjectType: "Quotation",
        subjectId: quotation.id,
        event: existing ? "updated" : "created",
        properties: {
          rfqId: invitation.rfqId,
          vendorId: invitation.vendorId,
          source: "vendor_portal",
        },
      });

      res.status(200).json({
        success: true,
        data: {
          id: quotation.id,
          quotedAmount,
          currency: "MYR",
          status: "submitted",
        },
        message: "Quotation submitted",
      });
    } catch (error) {
      next(error);
    }
  }
);

// ── POST /api/vendor-portal/rfq/upload ──────────────────────────────────────

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES },
  fileFilter: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_MIME.has(file.mimetype) || !ALLOWED_EXT.has(extension)) {
      callback(new AppError(400, "Only PDF, image or Word documents are allowed."));
      return;
    }
    callback(null, true);
  },
});

router.post(
  "/rfq/upload",
  vendorQuoteUploadLimiter,
  requireVendorToken,
  upload.array("files", MAX_FILES),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const invitation = ensureOpenForEditing(req);
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) {
        throw new AppError(400, "No files uploaded.");
      }

      const folderName = `vendor-portal-${invitation.rfqId}`;
      const targetDir = path.resolve(process.cwd(), "uploads", folderName);
      if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });

      const uploaded = files.map((file) => {
        const extension = path.extname(file.originalname).toLowerCase();
        const filename = `${Date.now()}-${crypto.randomBytes(8).toString("hex")}${extension}`;
        const absolutePath = path.join(targetDir, filename);
        fs.writeFileSync(absolutePath, file.buffer);

        return {
          name: file.originalname,
          size: file.size,
          mimeType: file.mimetype,
          path: absolutePath,
          url: `/api/upload/file/${folderName}/${filename}`,
        };
      });

      res.status(201).json({ success: true, data: uploaded });
    } catch (error) {
      next(error);
    }
  }
);

export default router;

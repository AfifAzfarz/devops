import { Router, Response, NextFunction } from "express";
import { z } from "zod";
import crypto from "crypto";
import { authenticate } from "../middleware/auth.js";
import { requirePermission } from "../middleware/rbac.js";
import { validate } from "../middleware/validate.js";
import { RequestWithUser } from "../types/index.js";
import { AppError, NotFoundError } from "../lib/errors.js";
import { logActivity } from "../middleware/activity.js";
import prisma from "../config/database.js";
import { generateReferenceNumber } from "../lib/numberGenerator.js";
import { sendEmail, rfqInvitationEmail } from "../services/email.service.js";

const router = Router();

const rfqItemSchema = z.object({
  description: z.string().min(1),
  specification: z.string().optional().nullable(),
  qty: z.number().int().positive(),
  uom: z.string().optional().nullable(),
});

const createRfqSchema = z.object({
  requisitionId: z.number().int().positive().optional().nullable(),
  title: z.string().min(1).max(255),
  description: z.string().optional().nullable(),
  type: z.enum(["material", "service"]).optional(),
  closingDate: z.string().datetime().optional().nullable(),
  evaluationCriteria: z.any().optional().nullable(),
  items: z.array(rfqItemSchema).min(1, "At least one item is required"),
});

const updateRfqSchema = createRfqSchema.partial().extend({
  items: z.array(rfqItemSchema).optional(),
});

const quotationItemSchema = z.object({
  description: z.string().min(1),
  qty: z.number().int().positive(),
  unitPrice: z.number().min(0),
  uom: z.string().optional().nullable(),
});

const submitQuotationSchema = z.object({
  vendorId: z.number().int().positive(),
  quotedAmount: z.number().min(0),
  currency: z.string().optional(),
  validityDays: z.number().int().positive().optional().nullable(),
  deliveryDays: z.number().int().positive().optional().nullable(),
  paymentTerms: z.string().optional().nullable(),
  remarks: z.string().optional().nullable(),
  items: z.array(quotationItemSchema).optional(),
});

const sendRfqSchema = z.object({
  vendorIds: z.array(z.number().int().positive()).min(1, "Select at least one vendor"),
});

const INVITATION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function generateToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

// GET /api/rfq - List RFQs
router.get(
  "/",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const { status, search, type, page = "1", limit = "50" } = req.query;
      const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
      const limitNum = Math.min(100, Math.max(1, parseInt(limit as string, 10) || 50));
      const skip = (pageNum - 1) * limitNum;

      const where: any = { isActive: true, deletedAt: null };
      if (status) where.status = status;
      if (type) where.type = type;
      if (search) {
        where.OR = [
          { title: { contains: search as string, mode: "insensitive" } },
          { rfqNumber: { contains: search as string, mode: "insensitive" } },
          { description: { contains: search as string, mode: "insensitive" } },
        ];
      }

      const [rfqs, total] = await Promise.all([
        prisma.requestForQuotation.findMany({
          where,
          include: {
            requisition: { select: { id: true, division: true, totalEstimatedCost: true } },
            items: { where: { isActive: true } },
            quotations: { where: { isActive: true, deletedAt: null }, select: { id: true, vendorId: true, quotedAmount: true, status: true, isAwarded: true } },
          },
          orderBy: { createdAt: "desc" },
          skip,
          take: limitNum,
        }),
        prisma.requestForQuotation.count({ where }),
      ]);

      res.status(200).json({
        success: true,
        data: rfqs,
        meta: { currentPage: pageNum, lastPage: Math.ceil(total / limitNum), perPage: limitNum, total },
      });
    } catch (error) {
      next(error);
    }
  }
);

// GET /api/rfq/:id - Get single RFQ
router.get(
  "/:id",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const rfq = await prisma.requestForQuotation.findFirst({
        where: { id: parseInt(id, 10), deletedAt: null },
        include: {
          requisition: {
            include: {
              items: { where: { deletedAt: null, isActive: true } },
              budgetItem: { select: { id: true, description: true, allocatedBudget: true, utilizedBudget: true } },
            },
          },
          items: { where: { isActive: true }, orderBy: { id: "asc" } },
          quotations: {
            where: { isActive: true, deletedAt: null },
            include: {
              vendor: { select: { id: true, name: true, contactPerson: true, email: true } },
              items: true,
            },
          },
          invitations: {
            select: {
              id: true,
              vendorId: true,
              email: true,
              status: true,
              expiresAt: true,
              sentAt: true,
              viewedAt: true,
              submittedAt: true,
              vendor: { select: { id: true, name: true, contactPerson: true, email: true } },
            },
            orderBy: { createdAt: "asc" },
          },
        },
      });

      if (!rfq) throw new NotFoundError("RFQ not found");

      res.status(200).json({ success: true, data: rfq });
    } catch (error) {
      next(error);
    }
  }
);

// POST /api/rfq - Create RFQ
router.post(
  "/",
  authenticate,
  requirePermission("procurement.rfq.manage"),
  validate(createRfqSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const { items, ...data } = req.body;
      const rfqNumber = await generateReferenceNumber("rfq");

      const rfq = await prisma.requestForQuotation.create({
        data: {
          rfqNumber,
          requisitionId: data.requisitionId || null,
          title: data.title,
          description: data.description || null,
          type: data.type || "material",
          closingDate: data.closingDate ? new Date(data.closingDate) : null,
          evaluationCriteria: data.evaluationCriteria || null,
          items: {
            create: items.map((item: any) => ({
              description: item.description,
              specification: item.specification || null,
              qty: item.qty,
              uom: item.uom || null,
            })),
          },
        },
        include: { items: true },
      });

      await logActivity({
        description: `RFQ ${rfq.rfqNumber} created`,
        subjectType: "App\\Models\\RequestForQuotation",
        subjectId: rfq.id,
        event: "created",
        causerId: req.user!.id,
        properties: { attributes: rfq },
      });

      res.status(201).json({ success: true, data: rfq, message: "RFQ created" });
    } catch (error) {
      next(error);
    }
  }
);

// PUT /api/rfq/:id - Update RFQ
router.put(
  "/:id",
  authenticate,
  requirePermission("procurement.rfq.manage"),
  validate(updateRfqSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const existing = await prisma.requestForQuotation.findFirst({
        where: { id: parseInt(id, 10), deletedAt: null },
      });
      if (!existing) throw new NotFoundError("RFQ not found");

      const { items, ...formData } = req.body;

      const rfq = await prisma.$transaction(async (tx) => {
        const updated = await tx.requestForQuotation.update({
          where: { id: existing.id },
          data: {
            ...(formData.title !== undefined && { title: formData.title }),
            ...(formData.description !== undefined && { description: formData.description }),
            ...(formData.type !== undefined && { type: formData.type }),
            ...(formData.closingDate !== undefined && {
              closingDate: formData.closingDate ? new Date(formData.closingDate) : null,
            }),
            ...(formData.evaluationCriteria !== undefined && { evaluationCriteria: formData.evaluationCriteria }),
          },
        });

        if (items) {
          await tx.rfqItem.updateMany({
            where: { rfqId: existing.id },
            data: { isActive: false },
          });
          if (items.length > 0) {
            await tx.rfqItem.createMany({
              data: items.map((item: any) => ({
                rfqId: existing.id,
                description: item.description,
                specification: item.specification || null,
                qty: item.qty,
                uom: item.uom || null,
              })),
            });
          }
        }

        return tx.requestForQuotation.findUnique({
          where: { id: existing.id },
          include: { items: { where: { isActive: true } } },
        });
      });

      res.status(200).json({ success: true, data: rfq, message: "RFQ updated" });
    } catch (error) {
      next(error);
    }
  }
);

// PUT /api/rfq/:id/send - Send the RFQ to selected registered vendors
router.put(
  "/:id/send",
  authenticate,
  requirePermission("procurement.rfq.manage"),
  validate(sendRfqSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const id = parseInt(req.params.id as string, 10);
      const rfq = await prisma.requestForQuotation.findFirst({
        where: { id, isActive: true, deletedAt: null },
        include: { items: { where: { isActive: true } } },
      });
      if (!rfq) throw new NotFoundError("RFQ not found");
      if (!["draft", "sent", "receiving"].includes(rfq.status)) {
        throw new AppError(409, `Cannot send an RFQ with status "${rfq.status}"`);
      }

      const vendorIds = [...new Set<number>(req.body.vendorIds)];
      const vendors = await prisma.vendor.findMany({
        where: { id: { in: vendorIds }, isActive: true, deletedAt: null },
        select: { id: true, name: true, email: true, contactPerson: true },
      });
      const vendorsById = new Map(vendors.map((vendor) => [vendor.id, vendor]));
      const skipped: { vendorId: number; reason: string }[] = [];
      for (const vendorId of vendorIds) {
        if (!vendorsById.has(vendorId)) {
          skipped.push({ vendorId, reason: "Vendor not found or inactive" });
        }
      }

      // The link stays valid until the RFQ closes, or 14 days if no closing
      // date was set. Re-sending rotates the token (old links stop working).
      const expiresAt =
        rfq.closingDate && new Date(rfq.closingDate) > new Date()
          ? new Date(rfq.closingDate)
          : new Date(Date.now() + INVITATION_TTL_MS);
      // The link must open the SPA, not the API. Set FRONTEND_URL to the public
      // site (production) or the Vite origin (development). Deliberately not
      // derived from the request Host/Origin: the link goes out in an email
      // under the company's name, so it must come from trusted config, not a
      // client-supplied header.
      const base =
        process.env.FRONTEND_URL ||
        process.env.APP_URL ||
        "http://localhost:5173";

      const invitations: {
        invitationId: number;
        vendorId: number;
        vendorName: string;
        email: string;
        link: string;
        delivered: boolean;
      }[] = [];

      for (const vendor of vendors) {
        if (!vendor.email) {
          skipped.push({ vendorId: vendor.id, reason: "Vendor has no email address" });
          continue;
        }

        const token = generateToken();
        const tokenHash = hashToken(token);
        const existing = await prisma.rfqInvitation.findUnique({
          where: { rfqId_vendorId: { rfqId: rfq.id, vendorId: vendor.id } },
          select: { id: true, status: true },
        });
        // A vendor who already submitted keeps that status when re-invited.
        const status = existing?.status === "submitted" ? "submitted" : "sent";

        const invitation = existing
          ? await prisma.rfqInvitation.update({
              where: { id: existing.id },
              data: { tokenHash, email: vendor.email, status, expiresAt, sentAt: new Date() },
            })
          : await prisma.rfqInvitation.create({
              data: {
                rfqId: rfq.id,
                vendorId: vendor.id,
                tokenHash,
                email: vendor.email,
                status,
                expiresAt,
                sentAt: new Date(),
              },
            });

        const link = `${base}/portal/rfq/${token}`;
        const mail = rfqInvitationEmail({
          vendorName: vendor.contactPerson || vendor.name,
          rfqNumber: rfq.rfqNumber,
          title: rfq.title,
          closingDate: rfq.closingDate,
          link,
        });
        const delivered = await sendEmail({
          to: vendor.email,
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
        });

        invitations.push({
          invitationId: invitation.id,
          vendorId: vendor.id,
          vendorName: vendor.name,
          email: vendor.email,
          link,
          delivered,
        });
      }

      const updated = await prisma.requestForQuotation.update({
        where: { id: rfq.id },
        data: {
          status: rfq.status === "draft" ? "sent" : rfq.status,
          issueDate: rfq.issueDate ?? new Date(),
        },
      });

      await logActivity({
        description: `RFQ ${rfq.rfqNumber} sent to ${invitations.length} vendor(s)`,
        subjectType: "RequestForQuotation",
        subjectId: rfq.id,
        event: "updated",
        causerId: req.user!.id,
        properties: { vendorIds },
      });

      res.json({
        success: true,
        data: { rfq: updated, invitations, skipped },
        message: `RFQ sent to ${invitations.length} vendor(s)`,
      });
    } catch (error) {
      next(error);
    }
  }
);

// POST /api/rfq/:id/quotations - Submit a vendor quotation
router.post(
  "/:id/quotations",
  authenticate,
  requirePermission("procurement.rfq.manage"),
  validate(submitQuotationSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const rfq = await prisma.requestForQuotation.findFirst({
        where: { id: parseInt(id, 10), isActive: true, deletedAt: null },
      });
      if (!rfq) throw new NotFoundError("RFQ not found");

      const { items, ...quotationData } = req.body;

      const quotation = await prisma.quotation.create({
        data: {
          rfqId: rfq.id,
          vendorId: quotationData.vendorId,
          quotedAmount: quotationData.quotedAmount,
          currency: quotationData.currency || "MYR",
          validityDays: quotationData.validityDays || null,
          deliveryDays: quotationData.deliveryDays || null,
          paymentTerms: quotationData.paymentTerms || null,
          remarks: quotationData.remarks || null,
          items: items
            ? {
                create: items.map((item: any) => ({
                  description: item.description,
                  qty: item.qty,
                  unitPrice: item.unitPrice,
                  uom: item.uom || null,
                  totalAmount: item.qty * item.unitPrice,
                })),
              }
            : undefined,
        },
        include: { items: true, vendor: { select: { id: true, name: true } } },
      });

      res.status(201).json({ success: true, data: quotation, message: "Quotation submitted" });
    } catch (error) {
      next(error);
    }
  }
);

// PUT /api/rfq/:rfqId/quotations/:quoteId/award - Award a quotation
router.put(
  "/:rfqId/quotations/:quoteId/award",
  authenticate,
  requirePermission("procurement.rfq.manage"),
  async (req: RequestWithUser, res: Response) => {
    try {
      const rfqId = String(req.params.rfqId);
      const quoteId = String(req.params.quoteId);

      const quotation = await prisma.quotation.findFirst({
        where: { id: parseInt(quoteId, 10), rfqId: parseInt(rfqId, 10), isActive: true, deletedAt: null },
      });
      if (!quotation) return res.status(404).json({ error: "Quotation not found" });

      await prisma.$transaction(async (tx) => {
        // Reset all quotations for this RFQ
        await tx.quotation.updateMany({
          where: { rfqId: parseInt(rfqId, 10), isActive: true, deletedAt: null },
          data: { isAwarded: false, status: "submitted" },
        });

        // Award the selected quotation
        await tx.quotation.update({
          where: { id: quotation.id },
          data: { isAwarded: true, status: "awarded" },
        });

        // Update RFQ status
        await tx.requestForQuotation.update({
          where: { id: parseInt(rfqId, 10) },
          data: { status: "awarded" },
        });
      });

      res.json({ success: true, message: "Quotation awarded" });
    } catch (error) {
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

// DELETE /api/rfq/:id - Cancel RFQ
router.delete(
  "/:id",
  authenticate,
  requirePermission("procurement.rfq.manage"),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const existing = await prisma.requestForQuotation.findFirst({
        where: { id: parseInt(id, 10), deletedAt: null },
      });
      if (!existing) throw new NotFoundError("RFQ not found");

      await prisma.requestForQuotation.update({
        where: { id: existing.id },
        data: { deletedAt: new Date(), isActive: false, status: "cancelled" },
      });

      res.status(200).json({ success: true, message: "RFQ cancelled" });
    } catch (error) {
      next(error);
    }
  }
);

export default router;

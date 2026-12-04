import { Router, Response, NextFunction } from "express";
import { z } from "zod";
import { authenticate } from "../middleware/auth.js";
import { requirePermission } from "../middleware/rbac.js";
import { validate } from "../middleware/validate.js";
import { RequestWithUser } from "../types/index.js";
import { NotFoundError } from "../lib/errors.js";
import { logActivity } from "../middleware/activity.js";
import prisma from "../config/database.js";
import { generateReferenceNumber } from "../lib/numberGenerator.js";
import { openRequest, settleSubject } from "../services/approvalRequest.service.js";
import { resolveModuleApprovers } from "../services/moduleApproval.service.js";

const router = Router();

const paymentBaseSchema = z.object({
  purchaseOrderId: z.number().int().positive().optional().nullable(),
  directPurchaseId: z.number().int().positive().optional().nullable(),
  amount: z.number().min(0.01),
  taxAmount: z.number().min(0).optional(),
  totalPaid: z.number().min(0).optional(),
  currency: z.string().optional(),
  paymentMethod: z.string().optional().nullable(),
  paymentDate: z.string().optional(),
  referenceNumber: z.string().optional().nullable(),
  invoiceNumber: z.string().max(100).optional().nullable(),
  notes: z.string().optional().nullable(),
  invoiceUrl: z.string().optional().nullable(),
  // Method-specific details: bank/account/transaction ref, cheque no., etc.
  paymentDetails: z.record(z.string().max(200)).optional(),
});

// A payment must settle something: a PO or a direct purchase.
const createPaymentSchema = paymentBaseSchema.refine(
  (value) => Boolean(value.purchaseOrderId || value.directPurchaseId),
  { message: "Select a purchase order or a direct purchase", path: ["directPurchaseId"] }
);

const updatePaymentSchema = paymentBaseSchema.partial();

// GET /api/payments - List payments
router.get(
  "/",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const { status, search, page = "1", limit = "50" } = req.query;
      const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
      const limitNum = Math.min(100, Math.max(1, parseInt(limit as string, 10) || 50));
      const skip = (pageNum - 1) * limitNum;

      const where: any = { isActive: true, deletedAt: null };
      if (status) where.status = status;
      if (search) {
        where.OR = [
          { referenceNumber: { contains: search as string, mode: "insensitive" } },
          { notes: { contains: search as string, mode: "insensitive" } },
        ];
      }

      const [payments, total] = await Promise.all([
        prisma.payment.findMany({
          where,
          include: {
            purchaseOrder: { select: { id: true, poNumber: true } },
            directPurchase: { select: { id: true, referenceNumber: true } },
            vendor: { select: { id: true, name: true } },
            paidBy: { select: { id: true, name: true } },
            attachments: { where: { isActive: true } },
          },
          orderBy: { createdAt: "desc" },
          skip,
          take: limitNum,
        }),
        prisma.payment.count({ where }),
      ]);

      res.status(200).json({
        success: true,
        data: payments,
        meta: { currentPage: pageNum, lastPage: Math.ceil(total / limitNum), perPage: limitNum, total },
      });
    } catch (error) {
      next(error);
    }
  }
);

// GET /api/payments/:id - Get single payment
router.get(
  "/:id",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const payment = await prisma.payment.findFirst({
        where: { id: parseInt(id, 10), deletedAt: null },
        include: {
          purchaseOrder: {
            include: {
              vendor: { select: { id: true, name: true } },
              items: { where: { isActive: true } },
            },
          },
          directPurchase: true,
          paidBy: { select: { id: true, name: true } },
          approvedBy: { select: { id: true, name: true } },
          attachments: { where: { isActive: true }, orderBy: { createdAt: "desc" } },
        },
      });

      if (!payment) throw new NotFoundError("Payment not found");

      res.status(200).json({ success: true, data: payment });
    } catch (error) {
      next(error);
    }
  }
);

// POST /api/payments - Create payment
router.post(
  "/",
  authenticate,
  requirePermission("procurement.payment.manage"),
  validate(createPaymentSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      // The vendor comes from whichever document is being settled. A direct
      // purchase may have no registered vendor (one-off buy), which is why
      // Payment.vendorId is optional.
      let vendorId: number | null = null;
      if (req.body.purchaseOrderId) {
        const purchaseOrder = await prisma.purchaseOrder.findFirst({
          where: { id: req.body.purchaseOrderId, deletedAt: null },
          select: { vendorId: true },
        });
        if (!purchaseOrder) throw new NotFoundError("Purchase order not found");
        vendorId = purchaseOrder.vendorId;
      } else if (req.body.directPurchaseId) {
        const directPurchase = await prisma.directPurchase.findFirst({
          where: { id: req.body.directPurchaseId, deletedAt: null },
          select: { vendorId: true },
        });
        if (!directPurchase) throw new NotFoundError("Direct purchase not found");
        vendorId = directPurchase.vendorId ?? null;
      }

      const referenceNumber = await generateReferenceNumber("pay");

      const payment = await prisma.payment.create({
        data: {
          referenceNumber,
          purchaseOrderId: req.body.purchaseOrderId || null,
          directPurchaseId: req.body.directPurchaseId || null,
          vendorId,
          amount: req.body.amount,
          taxAmount: req.body.taxAmount || 0,
          totalPaid: req.body.totalPaid || req.body.amount,
          currency: req.body.currency || "MYR",
          paymentMethod: req.body.paymentMethod || null,
          paymentDate: req.body.paymentDate ? new Date(req.body.paymentDate) : new Date(),
          invoiceNumber: req.body.invoiceNumber || null,
          notes: req.body.notes || null,
          invoiceUrl: req.body.invoiceUrl || null,
          metadata: req.body.paymentDetails && Object.keys(req.body.paymentDetails).length > 0
            ? { paymentDetails: req.body.paymentDetails }
            : undefined,
          paidById: req.user!.id,
        },
        include: {
          purchaseOrder: { select: { id: true, poNumber: true } },
          directPurchase: { select: { id: true, referenceNumber: true } },
          paidBy: { select: { id: true, name: true } },
        },
      });

      await logActivity({
        description: `Payment ${payment.referenceNumber} created`,
        subjectType: "App\\Models\\Payment",
        subjectId: payment.id,
        event: "created",
        causerId: req.user!.id,
        properties: { attributes: payment },
      });

      res.status(201).json({ success: true, data: payment, message: "Payment created" });
    } catch (error) {
      next(error);
    }
  }
);

// PUT /api/payments/:id - Update payment (draft only)
router.put(
  "/:id",
  authenticate,
  requirePermission("procurement.payment.manage"),
  validate(updatePaymentSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const existing = await prisma.payment.findFirst({
        where: { id: parseInt(id, 10), deletedAt: null },
      });
      if (!existing) throw new NotFoundError("Payment not found");

      if (existing.status !== "draft") {
        return res.status(400).json({ error: `Cannot edit payment with status "${existing.status}"` });
      }

      const payment = await prisma.payment.update({
        where: { id: existing.id },
        data: {
          ...(req.body.amount !== undefined && { amount: req.body.amount }),
          ...(req.body.taxAmount !== undefined && { taxAmount: req.body.taxAmount }),
          ...(req.body.totalPaid !== undefined && { totalPaid: req.body.totalPaid }),
          ...(req.body.paymentMethod !== undefined && { paymentMethod: req.body.paymentMethod }),
          ...(req.body.paymentDate !== undefined && { paymentDate: req.body.paymentDate ? new Date(req.body.paymentDate) : null }),
          ...(req.body.notes !== undefined && { notes: req.body.notes }),
          ...(req.body.invoiceUrl !== undefined && { invoiceUrl: req.body.invoiceUrl }),
        },
      });

      res.status(200).json({ success: true, data: payment, message: "Payment updated" });
    } catch (error) {
      next(error);
    }
  }
);

// PUT /api/payments/:id/submit - Submit for approval
router.put(
  "/:id/submit",
  authenticate,
  requirePermission("procurement.payment.manage"),
  async (req: RequestWithUser, res: Response) => {
    try {
      const id = parseInt(String(req.params.id), 10);
      const existing = await prisma.payment.findFirst({
        where: { id, isActive: true, deletedAt: null },
        include: {
          purchaseOrder: { select: { requisition: { select: { division: true } } } },
          directPurchase: { select: { division: true } },
        },
      });
      if (!existing) return res.status(404).json({ error: "Payment not found" });

      if (existing.status !== "draft") {
        return res.status(400).json({ error: `Cannot submit with status "${existing.status}"` });
      }

      const requesterId = existing.paidById ?? req.user!.id;
      const division =
        existing.purchaseOrder?.requisition?.division ??
        existing.directPurchase?.division ??
        null;

      // A configured payment pipeline wins. Without one, the first holder of
      // the approval capability is used, as before.
      const chain = await resolveModuleApprovers({
        module: "payment",
        division,
        amount: Number(existing.totalPaid),
        requesterId,
      });

      // Open the ledger row BEFORE flipping status: if no approver exists the
      // payment must not sit in "submitted" with an empty queue, where nobody
      // can see or act on it.
      const opened = await openRequest({
        module: "payment",
        subjectType: "Payment",
        subjectId: id,
        title: `Payment ${existing.referenceNumber} — ${existing.currency} ${Number(
          existing.totalPaid
        ).toFixed(2)}`,
        // `paidById` is whoever recorded the payment, which is the natural
        // requester for the ledger — payments have no createdBy column.
        requesterId,
        ...(chain && chain.length > 0
          ? { approverId: chain[0], metadata: { chain, step: 0 } }
          : {
              approvalPermission: "procurement.payment.approve",
              metadata: {
                vendorId: existing.vendorId,
                purchaseOrderId: existing.purchaseOrderId,
              },
            }),
        link: `/procurement/payments?open=${id}`,
      });

      if (!opened) {
        return res.status(409).json({
          error:
            "No approver is available for payments. Ask an administrator to grant procurement.payment.approve to another user.",
        });
      }

      const updated = await prisma.payment.update({
        where: { id },
        data: { status: "submitted" },
      });

      res.json({ success: true, data: updated });
    } catch (error) {
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

// PUT /api/payments/:id/approve - Approve and mark as paid
router.put(
  "/:id/approve",
  authenticate,
  // Same separation as POs: recording a payment and approving it are different
  // capabilities, or one person can both spend and authorise the spend.
  requirePermission("procurement.payment.approve"),
  async (req: RequestWithUser, res: Response) => {
    try {
      const id = parseInt(String(req.params.id), 10);
      const user = (req as any).user;

      const existing = await prisma.payment.findFirst({
        where: { id, isActive: true, deletedAt: null },
      });
      if (!existing) return res.status(404).json({ error: "Payment not found" });

      if (existing.status !== "submitted") {
        return res.status(400).json({ error: `Cannot approve with status "${existing.status}"` });
      }

      const pendingApproval = await prisma.approvalRequest.findFirst({
        where: { subjectType: "Payment", subjectId: id, status: "pending" },
        select: { approverId: true, metadata: true },
      });
      if (pendingApproval) {
        const meta = (pendingApproval.metadata ?? {}) as { chain?: unknown; step?: unknown };
        const chain = Array.isArray(meta.chain) ? meta.chain : [];
        const step = Number(meta.step ?? 0);
        if (chain.length > step + 1) {
          return res.status(409).json({
            error: "This document has a multi-step approval pipeline — approve it from Approvals.",
          });
        }
        if (pendingApproval.approverId !== user.id) {
          return res.status(403).json({ error: "This is waiting on another approver." });
        }
      }

      const updated = await prisma.payment.update({
        where: { id },
        data: {
          status: "paid",
          approvedById: user.id,
          approvedAt: new Date(),
          paidAt: new Date(),
        },
      });

      await settleSubject({ subjectType: "Payment", subjectId: id, status: "approved" });

      res.json({ success: true, data: updated });
    } catch (error) {
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

// DELETE /api/payments/:id - Cancel payment
router.delete(
  "/:id",
  authenticate,
  requirePermission("procurement.payment.manage"),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const id = String(req.params.id);
      const existing = await prisma.payment.findFirst({
        where: { id: parseInt(id, 10), deletedAt: null },
      });
      if (!existing) throw new NotFoundError("Payment not found");

      if (existing.status === "paid") {
        return res.status(400).json({ error: "Cannot cancel a paid payment" });
      }

      await prisma.payment.update({
        where: { id: existing.id },
        data: { deletedAt: new Date(), isActive: false, status: "cancelled" },
      });

      res.status(200).json({ success: true, message: "Payment cancelled" });
    } catch (error) {
      next(error);
    }
  }
);

export default router;

import { Router, Response, NextFunction } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { authenticate } from "../middleware/auth.js";
import { requirePermission } from "../middleware/rbac.js";
import { validate } from "../middleware/validate.js";
import { RequestWithUser } from "../types/index.js";
import { AppError, NotFoundError } from "../lib/errors.js";
import { logActivity } from "../middleware/activity.js";
import prisma from "../config/database.js";
import {
  allocatedOf,
  money,
  rollupCategories,
  rollupDivisions,
  toDecimal,
} from "../lib/budgetMath.js";
import {
  approveBudget,
  createBudget,
  deleteBudget,
  getBudgetDetail,
  getFiscalYears,
  POST_APPROVAL_REQUISITION_STATUSES,
  POST_APPROVAL_STATUSES,
  rejectBudget,
  requestAmendment,
  submitBudget,
  updateBudget,
} from "../services/budget.service.js";

const router = Router();

// ── Validation ──────────────────────────────────────────────────────────────

const lineSchema = z.object({
  id: z.number().int().positive().optional(),
  // A budget line is a category allocation. `description` is optional now —
  // the service falls back to the category label — and `unitPrice` is the
  // lump-sum amount. `qty` is accepted for old callers and folded into the
  // amount (qty × unitPrice), then stored as 1.
  description: z.string().max(500).optional(),
  category: z.string().min(1).max(100),
  qty: z.number().int().positive().optional(),
  unitPrice: z.number().nonnegative(),
  uom: z.string().max(50).optional().nullable(),
  remark: z.string().max(500).optional().nullable(),
  sortOrder: z.number().int().optional(),
});

/**
 * Scope is a request-level choice (`division` | `programme`), not a column.
 * `internalProjectId` is the discriminator the service persists; a division
 * budget may not name a programme and vice versa.
 */
const budgetBaseSchema = z.object({
  scope: z.enum(["division", "programme"]),
  division: z.string().max(255).optional().nullable(),
  internalProjectId: z.number().int().positive().optional().nullable(),
  fiscalYear: z.string().min(4).max(10),
  currency: z.string().max(10).optional(),
  description: z.string().min(1).max(500),
  details: z.string().optional().nullable(),
  // Legacy callers may send only `allocatedBudget`; the service synthesises a
  // single line so old integrations and pre-line budgets keep working.
  lines: z.array(lineSchema).optional(),
  allocatedBudget: z.number().nonnegative().optional(),
  category: z.string().max(255).optional(),
});

const budgetSchema = budgetBaseSchema.superRefine((value, ctx) => {
  if (value.scope === "division") {
    if (!value.division?.trim()) {
      ctx.addIssue({ code: "custom", path: ["division"], message: "Division is required" });
    }
    if (value.internalProjectId != null) {
      ctx.addIssue({
        code: "custom",
        path: ["internalProjectId"],
        message: "A division budget cannot name a programme",
      });
    }
  }
  if (value.scope === "programme" && !value.internalProjectId) {
    ctx.addIssue({
      code: "custom",
      path: ["internalProjectId"],
      message: "Choose the internal project / programme",
    });
  }
  const hasLines = (value.lines?.length ?? 0) > 0;
  const hasLegacyTotal = (value.allocatedBudget ?? 0) > 0;
  if (!hasLines && !hasLegacyTotal) {
    ctx.addIssue({
      code: "custom",
      path: ["lines"],
      message: "Add at least one line item",
    });
  }
});

const decisionSchema = z.object({
  comment: z.string().max(2000).optional().nullable(),
});

const commentRequiredSchema = z.object({
  comment: z.string().trim().min(3).max(2000),
});

const createExpenditureSchema = z.object({
  amount: z.number().positive(),
  description: z.string().min(1).max(500),
  category: z.string().max(100).optional().nullable(),
  vendor: z.string().optional().nullable(),
  invoiceNumber: z.string().optional().nullable(),
  poNumber: z.string().optional().nullable(),
  expenditureDate: z.string().optional().nullable(),
});

function idOf(value: string | string[]): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const id = parseInt(raw, 10);
  if (!Number.isFinite(id)) throw new AppError(400, "Invalid budget id");
  return id;
}

function statusFilter(value: unknown): string[] | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const statuses = value
    .split(",")
    .map((status) => status.trim())
    .filter(Boolean);
  return statuses.length > 0 ? statuses : null;
}

/**
 * Attribute a requisition's committed spend to one category. The largest
 * requisition line wins; if the raiser did not categorise any line, fall back
 * to the budget's primary category.
 */
function requisitionSpendCategory(
  requisition: {
    budgetLineItem?: { category: string } | null;
    items: { category: string | null; qty: number; unitPrice: Prisma.Decimal }[];
  },
  fallback: string
): string {
  // The requisition explicitly taps a budget line: that line's category is
  // authoritative. Only fall back to the requisition's own item categories
  // for older requests saved before the sub-budget link existed.
  if (requisition.budgetLineItem?.category) {
    return requisition.budgetLineItem.category;
  }
  const rows = requisition.items.filter((item) => item.category);
  if (rows.length === 0) return fallback || "Uncategorized";
  const [largest] = [...rows].sort(
    (a, b) =>
      Number(b.qty) * Number(b.unitPrice) - Number(a.qty) * Number(a.unitPrice)
  );
  return largest.category || fallback || "Uncategorized";
}

// ── GET /api/budget/summary ─────────────────────────────────────────────────
// Approved/active/closed only: a draft request is not allocated money yet.

router.get(
  "/summary",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const { division, fiscalYear, scope, internalProjectId } = req.query;

      // Shared filters. `status` is deliberately absent: totals use only
      // post-approval statuses, while the pipeline/status breakdown covers
      // every request in the same slice.
      const baseWhere: any = { deletedAt: null, isActive: true };
      if (division) baseWhere.division = division as string;
      if (fiscalYear) baseWhere.fiscalYear = fiscalYear as string;
      if (scope === "division") baseWhere.internalProjectId = null;
      if (scope === "programme") baseWhere.internalProjectId = { not: null };
      if (internalProjectId) baseWhere.internalProjectId = Number(internalProjectId);

      const [approvedItems, allItems] = await Promise.all([
        prisma.budgetItem.findMany({
          where: { ...baseWhere, status: { in: POST_APPROVAL_STATUSES } },
          include: {
            lines: { where: { deletedAt: null, isActive: true } },
            expenditures: { where: { deletedAt: null, isActive: true } },
            requisitions: {
              where: {
                deletedAt: null,
                status: { in: POST_APPROVAL_REQUISITION_STATUSES },
              },
              select: {
                totalEstimatedCost: true,
                budgetLineItem: { select: { category: true } },
                items: {
                  where: { deletedAt: null, isActive: true },
                  select: { category: true, qty: true, unitPrice: true },
                },
              },
            },
          },
        }),
        prisma.budgetItem.findMany({
          where: baseWhere,
          include: { lines: { where: { deletedAt: null, isActive: true } } },
        }),
      ]);

      const totalAllocated = money(
        approvedItems.reduce((sum, item) => sum.add(allocatedOf(item)), new Prisma.Decimal(0))
      );
      const totalUtilized = money(
        approvedItems.reduce(
          (sum, item) => sum.add(toDecimal(item.utilizedBudget)),
          new Prisma.Decimal(0)
        )
      );
      const totalBalance = money(totalAllocated - totalUtilized);
      const utilizationPercent =
        totalAllocated > 0
          ? Math.round((totalUtilized / totalAllocated) * 10000) / 100
          : 0;

      // Roll up category spend from both legacy expenditure rows and the
      // approved requisitions charged to each budget. Requisition spend is the
      // primary source; the category is the largest requisition line's category.
      const rollupItems = approvedItems.map((item) => ({
        ...item,
        expenditures: [
          ...item.expenditures,
          ...item.requisitions.map((requisition) => ({
            amount: requisition.totalEstimatedCost,
            category: requisitionSpendCategory(requisition, item.category),
          })),
        ],
      }));

      // ── Status pipeline (all requests in the slice) ─────────────────────
      const statusMap = new Map<
        string,
        { status: string; count: number; allocated: number; utilized: number }
      >();
      for (const item of allItems) {
        const entry = statusMap.get(item.status) ?? {
          status: item.status,
          count: 0,
          allocated: 0,
          utilized: 0,
        };
        entry.count += 1;
        entry.allocated = money(entry.allocated + money(allocatedOf(item)));
        entry.utilized = money(entry.utilized + money(item.utilizedBudget));
        statusMap.set(item.status, entry);
      }
      const STATUS_ORDER = [
        "draft",
        "submitted",
        "request",
        "amendment_requested",
        "approved",
        "active",
        "closed",
        "rejected",
      ];
      const statuses = [...statusMap.values()].sort(
        (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)
      );

      // ── Division vs programme mix (post-approval) ───────────────────────
      const scopeMap = new Map<
        "division" | "programme",
        { scope: "division" | "programme"; count: number; allocated: number; utilized: number }
      >();
      for (const item of approvedItems) {
        const key = item.internalProjectId != null ? "programme" : "division";
        const entry = scopeMap.get(key) ?? {
          scope: key,
          count: 0,
          allocated: 0,
          utilized: 0,
        };
        entry.count += 1;
        entry.allocated = money(entry.allocated + money(allocatedOf(item)));
        entry.utilized = money(entry.utilized + money(item.utilizedBudget));
        scopeMap.set(key, entry);
      }

      // ── Pending approvals + ageing ──────────────────────────────────────
      const pendingItems = allItems.filter(
        (item) => item.status === "submitted" || item.status === "request"
      );
      const now = Date.now();
      const agingBuckets = [
        { bucket: "0–7 days", min: 0, max: 7 },
        { bucket: "8–14 days", min: 8, max: 14 },
        { bucket: "15–30 days", min: 15, max: 30 },
        { bucket: "31+ days", min: 31, max: Number.POSITIVE_INFINITY },
      ].map((bucket) => ({ ...bucket, count: 0, allocated: 0 }));

      let oldestDays = 0;
      let pendingAllocated = 0;
      for (const item of pendingItems) {
        const since = item.submittedAt ?? item.createdAt;
        const ageDays = Math.max(
          0,
          Math.floor((now - new Date(since).getTime()) / 86_400_000)
        );
        oldestDays = Math.max(oldestDays, ageDays);
        const amount = money(allocatedOf(item));
        pendingAllocated = money(pendingAllocated + amount);
        const bucket =
          agingBuckets.find((entry) => ageDays >= entry.min && ageDays <= entry.max) ??
          agingBuckets[agingBuckets.length - 1];
        bucket.count += 1;
        bucket.allocated = money(bucket.allocated + amount);
      }

      res.status(200).json({
        success: true,
        data: {
          totalAllocated,
          totalUtilized,
          totalBalance,
          utilizationPercent,
          budgetCount: approvedItems.length,
          categories: rollupCategories(rollupItems),
          divisions: rollupDivisions(rollupItems),
          statuses,
          scopes: [...scopeMap.values()],
          pending: {
            count: pendingItems.length,
            allocated: pendingAllocated,
            oldestDays,
            aging: agingBuckets.map(({ bucket, count, allocated }) => ({
              bucket,
              count,
              allocated,
            })),
          },
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

// ── GET /api/budget/fiscal-years ────────────────────────────────────────────
// Must stay above `GET /:id` or Express treats "fiscal-years" as an id.

router.get(
  "/fiscal-years",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const data = await getFiscalYears();
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }
);

// ── GET /api/budget/options ─────────────────────────────────────────────────
// Lightweight picker feed for requisitions. Defaults to budgets that can
// actually be spent against; drafts and submitted requests never appear.

router.get(
  "/options",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const statuses = statusFilter(req.query.status) ?? ["approved", "active"];
      const items = await prisma.budgetItem.findMany({
        where: {
          deletedAt: null,
          isActive: true,
          status: { in: statuses },
        },
        select: {
          id: true,
          description: true,
          category: true,
          division: true,
          budgetType: true,
          allocatedBudget: true,
          utilizedBudget: true,
          currency: true,
          fiscalYear: true,
          internalProject: { select: { id: true, name: true } },
        },
        orderBy: { description: "asc" },
        take: 100,
      });

      res.status(200).json({ success: true, data: items });
    } catch (error) {
      next(error);
    }
  }
);

// ── GET /api/budget ─────────────────────────────────────────────────────────

router.get(
  "/",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const {
        search,
        category,
        division,
        status,
        fiscalYear,
        scope,
        internalProjectId,
        page = "1",
        limit = "50",
      } = req.query;

      const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
      const limitNum = Math.min(100, Math.max(1, parseInt(limit as string, 10) || 50));
      const skip = (pageNum - 1) * limitNum;

      const where: any = { isActive: true, deletedAt: null };
      const and: any[] = [];

      if (search) {
        and.push({
          OR: [
            { description: { contains: search as string, mode: "insensitive" } },
            { details: { contains: search as string, mode: "insensitive" } },
            { requestor: { contains: search as string, mode: "insensitive" } },
            { poNumber: { contains: search as string, mode: "insensitive" } },
            { internalProject: { name: { contains: search as string, mode: "insensitive" } } },
          ],
        });
      }
      if (category) {
        // A budget's primary category may differ from a secondary line's
        // category, so match the header OR any live line.
        and.push({
          OR: [
            { category: category as string },
            {
              lines: {
                some: {
                  category: category as string,
                  deletedAt: null,
                  isActive: true,
                },
              },
            },
          ],
        });
      }
      if (division) where.division = division as string;
      if (fiscalYear) where.fiscalYear = fiscalYear as string;
      if (scope === "division") where.internalProjectId = null;
      if (scope === "programme") where.internalProjectId = { not: null };
      if (internalProjectId) where.internalProjectId = Number(internalProjectId);

      const statuses = statusFilter(status);
      if (statuses) where.status = { in: statuses };

      if (and.length > 0) where.AND = and;

      const [items, total] = await Promise.all([
        prisma.budgetItem.findMany({
          where,
          include: {
            lines: {
              where: { deletedAt: null, isActive: true },
              orderBy: { sortOrder: "asc" },
            },
            internalProject: { select: { id: true, name: true, slug: true } },
            project: { select: { id: true, name: true } },
          },
          orderBy: [{ fiscalYear: "desc" }, { createdAt: "desc" }],
          skip,
          take: limitNum,
        }),
        prisma.budgetItem.count({ where }),
      ]);

      res.status(200).json({
        success: true,
        data: items,
        meta: {
          currentPage: pageNum,
          lastPage: Math.ceil(total / limitNum),
          perPage: limitNum,
          total,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

// ── POST /api/budget ────────────────────────────────────────────────────────

router.post(
  "/",
  authenticate,
  requirePermission("budget.manage"),
  validate(budgetSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const item = await createBudget(req.body, req.user!.id);
      res.status(201).json({ success: true, data: item, message: "Budget request created" });
    } catch (error) {
      next(error);
    }
  }
);

// ── GET /api/budget/:id ─────────────────────────────────────────────────────

router.get(
  "/:id",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const item = await getBudgetDetail(idOf(req.params.id));
      res.status(200).json({ success: true, data: item });
    } catch (error) {
      next(error);
    }
  }
);

// ── PUT /api/budget/:id ─────────────────────────────────────────────────────

router.put(
  "/:id",
  authenticate,
  requirePermission("budget.manage"),
  validate(budgetSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const item = await updateBudget(idOf(req.params.id), req.body, req.user!.id);
      res.status(200).json({ success: true, data: item, message: "Budget request updated" });
    } catch (error) {
      next(error);
    }
  }
);

// ── DELETE /api/budget/:id ──────────────────────────────────────────────────

router.delete(
  "/:id",
  authenticate,
  requirePermission("budget.manage"),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const id = idOf(req.params.id);
      const existing = await prisma.budgetItem.findFirst({
        where: { id, deletedAt: null },
        select: { description: true },
      });
      if (!existing) throw new NotFoundError("Budget item not found");

      await deleteBudget(id);

      await logActivity({
        description: `Budget request "${existing.description}" deleted`,
        subjectType: "BudgetItem",
        subjectId: id,
        event: "deleted",
        causerId: req.user!.id,
      });

      res.status(200).json({ success: true, message: "Budget item deleted" });
    } catch (error) {
      next(error);
    }
  }
);

// ── Lifecycle transitions ───────────────────────────────────────────────────

router.post(
  "/:id/submit",
  authenticate,
  requirePermission("budget.manage"),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const item = await submitBudget(idOf(req.params.id), req.user!.id);
      res.status(200).json({ success: true, data: item, message: "Budget submitted for approval" });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/:id/approve",
  authenticate,
  requirePermission("budget.approve"),
  validate(decisionSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const item = await approveBudget(
        idOf(req.params.id),
        req.user!.id,
        req.body.comment ?? null,
        Boolean(req.access?.isSuperAdmin)
      );
      res.status(200).json({ success: true, data: item, message: "Budget approved" });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/:id/reject",
  authenticate,
  requirePermission("budget.approve"),
  validate(commentRequiredSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const item = await rejectBudget(
        idOf(req.params.id),
        req.user!.id,
        req.body.comment,
        Boolean(req.access?.isSuperAdmin)
      );
      res.status(200).json({ success: true, data: item, message: "Budget rejected" });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  "/:id/request-amendment",
  authenticate,
  requirePermission("budget.approve"),
  validate(commentRequiredSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const item = await requestAmendment(
        idOf(req.params.id),
        req.user!.id,
        req.body.comment,
        Boolean(req.access?.isSuperAdmin)
      );
      res.status(200).json({
        success: true,
        data: item,
        message: "Amendment requested — the requester can now edit and resubmit",
      });
    } catch (error) {
      next(error);
    }
  }
);

// ── Expenditures ────────────────────────────────────────────────────────────

router.post(
  "/:id/expenditures",
  authenticate,
  requirePermission("budget.manage"),
  validate(createExpenditureSchema),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const budgetItemId = idOf(req.params.id);
      const budgetItem = await prisma.budgetItem.findFirst({
        where: { id: budgetItemId, deletedAt: null },
      });
      if (!budgetItem) throw new NotFoundError("Budget item not found");
      if (!["approved", "active"].includes(budgetItem.status)) {
        throw new AppError(
          409,
          "Expenditures can only be recorded against an approved or active budget"
        );
      }

      const expenditure = await prisma.$transaction(async (tx) => {
        const created = await tx.budgetExpenditure.create({
          data: {
            budgetItemId,
            amount: toDecimal(req.body.amount),
            description: req.body.description,
            category: req.body.category?.trim() || null,
            vendor: req.body.vendor || null,
            invoiceNumber: req.body.invoiceNumber || null,
            poNumber: req.body.poNumber || null,
            expenditureDate: req.body.expenditureDate
              ? new Date(req.body.expenditureDate)
              : null,
          },
        });

        await tx.budgetItem.update({
          where: { id: budgetItemId },
          data: { utilizedBudget: { increment: toDecimal(req.body.amount) } },
        });

        return created;
      });

      await logActivity({
        description: `Expenditure of ${budgetItem.currency} ${req.body.amount} added to "${budgetItem.description}"`,
        subjectType: "BudgetExpenditure",
        subjectId: expenditure.id,
        event: "created",
        causerId: req.user!.id,
        properties: { attributes: expenditure },
      });

      res
        .status(201)
        .json({ success: true, data: expenditure, message: "Expenditure added" });
    } catch (error) {
      next(error);
    }
  }
);

router.get(
  "/:id/expenditures",
  authenticate,
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const budgetItemId = idOf(req.params.id);
      const budgetItem = await prisma.budgetItem.findFirst({
        where: { id: budgetItemId, deletedAt: null },
        select: { id: true },
      });
      if (!budgetItem) throw new NotFoundError("Budget item not found");

      const expenditures = await prisma.budgetExpenditure.findMany({
        where: { budgetItemId, isActive: true, deletedAt: null },
        orderBy: { createdAt: "desc" },
      });

      res.status(200).json({ success: true, data: expenditures });
    } catch (error) {
      next(error);
    }
  }
);

router.delete(
  "/:id/expenditures/:expId",
  authenticate,
  requirePermission("budget.manage"),
  async (req: RequestWithUser, res: Response, next: NextFunction) => {
    try {
      const budgetItemId = idOf(req.params.id);
      const expenditureId = idOf(req.params.expId);
      const budgetItem = await prisma.budgetItem.findFirst({
        where: { id: budgetItemId, deletedAt: null },
      });
      if (!budgetItem) throw new NotFoundError("Budget item not found");

      const expenditure = await prisma.budgetExpenditure.findFirst({
        where: { id: expenditureId, budgetItemId, deletedAt: null },
      });
      if (!expenditure) throw new NotFoundError("Expenditure not found");

      await prisma.$transaction(async (tx) => {
        await tx.budgetExpenditure.update({
          where: { id: expenditure.id },
          data: { deletedAt: new Date(), isActive: false },
        });

        const next = toDecimal(budgetItem.utilizedBudget).sub(expenditure.amount);
        await tx.budgetItem.update({
          where: { id: budgetItemId },
          data: { utilizedBudget: next.isNegative() ? toDecimal(0) : next },
        });
      });

      await logActivity({
        description: `Expenditure "${expenditure.description}" deleted from "${budgetItem.description}"`,
        subjectType: "BudgetExpenditure",
        subjectId: expenditure.id,
        event: "deleted",
        causerId: req.user!.id,
        properties: { attributes: expenditure },
      });

      res.status(200).json({ success: true, message: "Expenditure deleted" });
    } catch (error) {
      next(error);
    }
  }
);

export default router;

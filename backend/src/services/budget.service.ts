import { Prisma } from "@prisma/client";
import prisma from "../config/database.js";
import { AppError, NotFoundError } from "../lib/errors.js";
import { logActivity } from "../middleware/activity.js";
import { createNotification } from "./notification.service.js";
import { openRequest, settleSubject } from "./approvalRequest.service.js";
import { MODEL_USER } from "../rbac/effective.js";
import {
  allocatedOf,
  diffSnapshots,
  money,
  primaryCategory,
  snapshotBudget,
  sumLines,
  toDecimal,
  type BudgetSnapshot,
} from "../lib/budgetMath.js";

/**
 * Budget request lifecycle.
 *
 * The router owns HTTP concerns; this service owns the rules: who may move a
 * budget from one state to the next, when the stored total is recomputed, and
 * how each change is snapshotted into `budget_revisions`. Every write runs in
 * a transaction so a status flip and its revision row cannot disagree.
 */

export const BUDGET_STATUS = {
  DRAFT: "draft",
  SUBMITTED: "submitted",
  AMENDMENT: "amendment_requested",
  APPROVED: "approved",
  REJECTED: "rejected",
  ACTIVE: "active",
  CLOSED: "closed",
  /** Legacy pre-lifecycle rows that were already awaiting approval. */
  REQUEST: "request",
} as const;

/**
 * Requisition states that represent committed spend. The budget's utilized
 * total is incremented when a requisition finishes its approval chain; these
 * are the rows the budget detail shows as its expenditure.
 */
export const POST_APPROVAL_REQUISITION_STATUSES = [
  "approved",
  "in_procurement",
  "completed",
];

/** Statuses that count as approved spend in summaries and fiscal-year views. */
export const POST_APPROVAL_STATUSES = [
  BUDGET_STATUS.APPROVED,
  BUDGET_STATUS.ACTIVE,
  BUDGET_STATUS.CLOSED,
];

/**
 * Editable while the budget is still the requester's to change. Legacy
 * `request`/`active`/`closed` rows stay editable so pre-existing budgets do
 * not become stranded after the new flow ships.
 */
const EDITABLE_STATUSES = new Set<string>([
  BUDGET_STATUS.DRAFT,
  BUDGET_STATUS.AMENDMENT,
  BUDGET_STATUS.REQUEST,
  BUDGET_STATUS.ACTIVE,
  BUDGET_STATUS.CLOSED,
]);

const DELETABLE_STATUSES = new Set<string>([
  BUDGET_STATUS.DRAFT,
  BUDGET_STATUS.AMENDMENT,
  BUDGET_STATUS.REJECTED,
  BUDGET_STATUS.REQUEST,
]);

const SUBMITTABLE_STATUSES = new Set<string>([
  BUDGET_STATUS.DRAFT,
  BUDGET_STATUS.AMENDMENT,
]);

/** `request` is the legacy pre-lifecycle equivalent of `submitted`. */
const DECIDABLE_STATUSES = new Set<string>([
  BUDGET_STATUS.SUBMITTED,
  BUDGET_STATUS.REQUEST,
]);

export interface BudgetLineInput {
  id?: number;
  description: string;
  category: string;
  qty: number;
  unitPrice: number;
  uom?: string | null;
  remark?: string | null;
  sortOrder?: number;
}

export interface BudgetInput {
  scope?: "division" | "programme";
  division?: string | null;
  internalProjectId?: number | null;
  fiscalYear: string;
  currency?: string;
  description: string;
  details?: string | null;
  lines?: BudgetLineInput[];
  /** Legacy callers only: total when no line items are supplied. */
  allocatedBudget?: number;
  /** Legacy callers only: header category when no line items are supplied. */
  category?: string;
}

type Tx = Prisma.TransactionClient;

const ACTIVE_LINES = { where: { deletedAt: null, isActive: true }, orderBy: { sortOrder: "asc" as const } };

function assertEditable(status: string) {
  if (!EDITABLE_STATUSES.has(status)) {
    throw new AppError(409, `A budget with status "${status}" cannot be edited`);
  }
}

function normaliseLines(lines: BudgetLineInput[], fallbackCategory: string): BudgetLineInput[] {
  const cleaned = lines
    .filter((line) => (line.category ?? "").trim() || (line.description ?? "").trim())
    .map((line, index) => {
      const category = (line.category?.trim() || fallbackCategory || "Other").slice(0, 100);
      // A budget line is a lump-sum category allocation. Old callers may still
      // send qty × unitPrice; fold that into the amount and store qty 1 so the
      // line reads as "Hardware — 100,000", not "1 × 100,000".
      const qty = Math.max(1, Math.round(Number(line.qty) || 1));
      const amount = Math.max(0, Number(line.unitPrice) || 0) * qty;

      return {
        ...(line.id ? { id: line.id } : {}),
        description: (line.description?.trim() || category).slice(0, 500),
        category,
        qty: 1,
        unitPrice: amount,
        uom: null,
        remark: line.remark?.trim() || null,
        sortOrder: Number.isFinite(Number(line.sortOrder)) ? Number(line.sortOrder) : index,
      };
    });

  if (cleaned.length === 0) {
    throw new AppError(400, "At least one category allocation is required");
  }
  return cleaned as BudgetLineInput[];
}

function lineData(line: BudgetLineInput) {
  return {
    description: line.description,
    category: line.category,
    qty: line.qty,
    unitPrice: toDecimal(line.unitPrice),
    uom: line.uom ?? null,
    remark: line.remark ?? null,
    sortOrder: line.sortOrder ?? 0,
  };
}

async function resolveRequestor(requestedById: number) {
  const user = await prisma.user.findFirst({
    where: { id: requestedById, isActive: true },
    select: { id: true, name: true, department: { select: { code: true } } },
  });
  if (!user) throw new NotFoundError("Requestor not found");
  return user;
}

async function resolveInternalProject(internalProjectId: number) {
  const project = await prisma.internalProject.findFirst({
    where: { id: internalProjectId, deletedAt: null },
    select: { id: true, name: true, slug: true },
  });
  if (!project) throw new NotFoundError("Internal project / programme not found");
  return project;
}

/**
 * Everyone who can decide a budget, for the consolidated approvals ledger.
 *
 * The budget flow is a single shared gate rather than an assigned chain, so
 * every active holder of `budget.approve` receives a ledger row. Super admins
 * are included because their wildcard grant bypasses the permission table;
 * direct denies are removed. The caller filters the requester out unless they
 * are a super admin (who may approve their own request).
 */
async function resolveBudgetApprovers(): Promise<number[]> {
  const permission = await prisma.permission.findUnique({
    where: { name: "budget.approve" },
    include: {
      roleHasPermissions: {
        include: { role: { include: { modelHasRoles: true } } },
      },
      modelHasPermissions: true,
    },
  });

  const ids = new Set<number>();

  for (const link of permission?.roleHasPermissions ?? []) {
    for (const row of link.role.modelHasRoles) {
      if (row.modelType === MODEL_USER) ids.add(row.modelId);
    }
  }

  for (const row of permission?.modelHasPermissions ?? []) {
    if (row.modelType !== MODEL_USER) continue;
    if (row.effect === "deny") ids.delete(row.modelId);
    else ids.add(row.modelId);
  }

  const superRole = await prisma.role.findFirst({
    where: { name: "super-admin" },
    include: { modelHasRoles: true },
  });
  for (const row of superRole?.modelHasRoles ?? []) {
    if (row.modelType === MODEL_USER) ids.add(row.modelId);
  }

  if (ids.size === 0) return [];
  const users = await prisma.user.findMany({
    where: { id: { in: [...ids] }, isActive: true },
    select: { id: true },
  });
  return users.map((user) => user.id);
}

/**
 * Open one pending ledger row per budget approver. The unified inbox reads
 * these rows, so a budget submission appears in `/approvals` exactly like a
 * requisition or timesheet.
 */
async function openBudgetLedger(id: number, actorId: number) {
  const budget = await prisma.budgetItem.findFirst({
    where: { id, deletedAt: null },
    include: { lines: ACTIVE_LINES },
  });
  if (!budget) return;

  const requesterId = budget.requestedById ?? actorId;

  // A super admin is the platform owner and may approve their own request
  // (`assertCanDecide` explicitly allows that), so keep them in their own
  // queue. Everyone else is removed: a non-super-admin requester who happens
  // to hold budget.approve must not be handed a row they cannot decide.
  const superRole = await prisma.role.findFirst({
    where: { name: "super-admin" },
    select: { id: true },
  });
  const requesterIsSuperAdmin = superRole
    ? Boolean(
        await prisma.modelHasRole.findFirst({
          where: {
            roleId: superRole.id,
            modelType: MODEL_USER,
            modelId: requesterId,
          },
        })
      )
    : false;

  const approvers = (await resolveBudgetApprovers()).filter(
    (userId) => requesterIsSuperAdmin || userId !== requesterId
  );
  if (approvers.length === 0) return;

  // A resubmission replaces the previous round: close any rows that were still
  // pending before opening the current approver set.
  await settleSubject({
    subjectType: "BudgetItem",
    subjectId: id,
    status: "cancelled",
  });

  const amount = money(allocatedOf(budget));
  const title = `Budget${budget.fiscalYear ? ` FY${budget.fiscalYear}` : ""} — ${budget.description} (${budget.currency} ${amount.toLocaleString()})`;

  await Promise.all(
    approvers.map((approverId) =>
      openRequest({
        module: "budget",
        subjectType: "BudgetItem",
        subjectId: id,
        title,
        requesterId,
        approverId,
        link: `/procurement/budget?open=${id}`,
        metadata: {
          budgetType: budget.budgetType,
          division: budget.division,
          fiscalYear: budget.fiscalYear,
          amount,
        },
      })
    )
  );
}

/**
 * Resolve the scope fields shared by create and update.
 *
 * Division budgets use the chosen division. Programme budgets derive a
 * reporting division from the requester's department (falling back to "IT")
 * so every existing consumer that reads `budget_items.division` keeps working.
 */
async function resolveScope(
  input: Pick<BudgetInput, "scope" | "division" | "internalProjectId">,
  requestorId: number,
  current?: { division: string; internalProjectId: number | null }
) {
  const scope =
    input.scope ??
    (input.internalProjectId != null
      ? "programme"
      : input.division
        ? "division"
        : current
          ? current.internalProjectId != null
            ? "programme"
            : "division"
          : undefined);

  if (!scope) throw new AppError(400, "Choose whether this budget is for a division or a programme");

  if (scope === "programme") {
    const internalProjectId = input.internalProjectId ?? current?.internalProjectId ?? null;
    if (!internalProjectId) throw new AppError(400, "Choose the internal project / programme for this budget");

    const project = await resolveInternalProject(internalProjectId);
    const requestor = await resolveRequestor(requestorId);

    return {
      scope: "programme" as const,
      division: requestor.department?.code || current?.division || "IT",
      internalProjectId: project.id,
      budgetType: "programme",
      programmeName: project.name,
      programmeCode: project.slug,
    };
  }

  const division = (input.division ?? current?.division ?? "").trim();
  if (!division) throw new AppError(400, "Choose the division this budget belongs to");

  return {
    scope: "division" as const,
    division,
    internalProjectId: null,
    budgetType: "department",
    programmeName: null,
    programmeCode: null,
  };
}

/**
 * Append a revision row and bump the item's version counter.
 *
 * `beforeSnapshot` is the record immediately before this change; when omitted
 * (create) the revision has no diff. The snapshot is always the post-change
 * record, so the timeline can reconstruct every state without replaying diffs.
 */
async function appendRevision(
  tx: Tx,
  budgetItemId: number,
  event: string,
  actorId: number,
  comment?: string | null,
  beforeSnapshot?: BudgetSnapshot | null
) {
  const updated = await tx.budgetItem.update({
    where: { id: budgetItemId },
    data: { revision: { increment: 1 } },
    select: { revision: true },
  });

  const item = await tx.budgetItem.findUnique({
    where: { id: budgetItemId },
    include: { lines: ACTIVE_LINES },
  });
  if (!item) throw new NotFoundError("Budget item not found");

  const snapshot = snapshotBudget(item);
  const changes = beforeSnapshot ? diffSnapshots(beforeSnapshot, snapshot) : null;

  await tx.budgetRevision.create({
    data: {
      budgetItemId,
      version: updated.revision,
      event,
      actorId,
      comment: comment ?? null,
      snapshot: snapshot as unknown as Prisma.InputJsonValue,
      ...(changes ? { changes: changes as unknown as Prisma.InputJsonValue } : {}),
    },
  });

  return { version: updated.revision, snapshot };
}

/** Load the detail payload the page needs, with legacy rows made displayable. */
export async function getBudgetDetail(id: number) {
  const item = await prisma.budgetItem.findFirst({
    where: { id, deletedAt: null },
    include: {
      lines: ACTIVE_LINES,
      revisions: {
        orderBy: { version: "asc" },
        include: { actor: { select: { id: true, name: true } } },
      },
      expenditures: {
        where: { deletedAt: null, isActive: true },
        orderBy: { createdAt: "desc" },
      },
      // A budget's spend is the approved requisitions charged to it. The
      // manual BudgetExpenditure rows remain in the payload for legacy data,
      // but the page presents requisitions as the source of truth.
      requisitions: {
        where: {
          deletedAt: null,
          status: { in: POST_APPROVAL_REQUISITION_STATUSES },
        },
        select: {
          id: true,
          referenceNumber: true,
          purpose: true,
          totalEstimatedCost: true,
          status: true,
          approvedByDate: true,
          createdAt: true,
          budgetLineItemId: true,
          budgetLineItem: {
            select: { id: true, category: true, description: true },
          },
          items: {
            where: { deletedAt: null, isActive: true },
            select: {
              id: true,
              description: true,
              category: true,
              qty: true,
              unitPrice: true,
            },
          },
          createdByUser: { select: { id: true, name: true } },
        },
        orderBy: [{ approvedByDate: "desc" }, { createdAt: "desc" }],
      },
      internalProject: { select: { id: true, name: true, slug: true } },
      requestedBy: { select: { id: true, name: true, email: true } },
      submittedBy: { select: { id: true, name: true, email: true } },
      approvedBy: { select: { id: true, name: true, email: true } },
      project: { select: { id: true, name: true } },
    },
  });
  if (!item) throw new NotFoundError("Budget item not found");

  // Legacy budgets predate line items. Expose a synthetic line so the UI can
  // show and edit the amount without a data migration; nothing is persisted
  // until the user saves.
  const lines =
    item.lines.length > 0 || Number(item.allocatedBudget) <= 0
      ? item.lines
      : [
          {
            id: 0,
            budgetItemId: item.id,
            description: item.description,
            category: item.category,
            qty: 1,
            unitPrice: item.allocatedBudget,
            uom: null,
            remark: null,
            sortOrder: 0,
            isActive: true,
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
            deletedAt: null,
            legacy: true,
          },
        ];

  return { ...item, lines };
}

export async function createBudget(input: BudgetInput, actorId: number) {
  // The requester is the authenticated actor — never a client-supplied id.
  const requestor = await resolveRequestor(actorId);
  const scope = await resolveScope(input, actorId);
  const rawLines =
    input.lines && input.lines.length > 0
      ? input.lines
      : [
          {
            description: input.description,
            category: input.category ?? "Other",
            qty: 1,
            unitPrice: input.allocatedBudget ?? 0,
          },
        ];
  const lines = normaliseLines(rawLines, input.category ?? "Other");
  const allocated = sumLines(lines);
  if (allocated.lte(0)) {
    throw new AppError(400, "The budget must allocate more than zero");
  }
  const primary = primaryCategory(
    lines.map((line, index) => ({
      id: line.id ?? -(index + 1),
      description: line.description,
      category: line.category,
      qty: line.qty,
      unitPrice: line.unitPrice,
      sortOrder: line.sortOrder ?? index,
    })),
    input.category ?? "Other"
  );

  const created = await prisma.$transaction(async (tx) => {
    const item = await tx.budgetItem.create({
      data: {
        budgetType: scope.budgetType,
        division: scope.division,
        internalProjectId: scope.internalProjectId,
        projectId: null,
        category: primary,
        description: input.description.trim(),
        details: input.details?.trim() || null,
        requestor: requestor.name,
        requestedById: requestor.id,
        allocatedBudget: allocated,
        currency: input.currency || "MYR",
        status: BUDGET_STATUS.DRAFT,
        fiscalYear: input.fiscalYear.trim(),
        programmeName: scope.programmeName,
        programmeCode: scope.programmeCode,
        // 0 so appendRevision can write version 1.
        revision: 0,
        lines: {
          create: lines.map((line) => lineData(line)),
        },
      },
    });

    await appendRevision(tx, item.id, "created", actorId, null, null);
    return item;
  });

  await logActivity({
    description: `Budget request "${created.description}" created`,
    subjectType: "BudgetItem",
    subjectId: created.id,
    event: "created",
    causerId: actorId,
    properties: { attributes: { id: created.id, fiscalYear: created.fiscalYear } },
  });

  return getBudgetDetail(created.id);
}

export async function updateBudget(id: number, input: BudgetInput, actorId: number) {
  const existing = await prisma.budgetItem.findFirst({
    where: { id, deletedAt: null },
    include: { lines: ACTIVE_LINES },
  });
  if (!existing) throw new NotFoundError("Budget item not found");
  assertEditable(existing.status);

  const beforeSnapshot = snapshotBudget(existing);
  // The requestor is fixed at creation. An edit by someone else must not
  // reassign the request; legacy rows keep their original display name.
  const requestorId = existing.requestedById ?? actorId;
  const requestor = await resolveRequestor(requestorId);
  const scope = await resolveScope(input, requestorId, {
    division: existing.division,
    internalProjectId: existing.internalProjectId,
  });

  // Lines: explicit list → sync; absent/empty → keep existing rows, but honour
  // a legacy `allocatedBudget` when the budget has no lines yet.
  let incoming = input.lines;
  if ((!incoming || incoming.length === 0) && input.allocatedBudget !== undefined) {
    if (existing.lines.length === 0) {
      incoming = [
        {
          description: existing.description,
          category: existing.category,
          qty: 1,
          unitPrice: input.allocatedBudget,
        },
      ];
    }
  }

  const syncLines = incoming && incoming.length > 0
    ? normaliseLines(incoming, input.category ?? existing.category)
    : null;

  const updated = await prisma.$transaction(async (tx) => {
    await tx.budgetItem.update({
      where: { id },
      data: {
        budgetType: scope.budgetType,
        division: scope.division,
        internalProjectId: scope.internalProjectId,
        projectId: null,
        description: input.description.trim(),
        details: input.details?.trim() || null,
        requestor: existing.requestedById ? requestor.name : existing.requestor,
        requestedById: existing.requestedById ?? null,
        currency: input.currency || existing.currency,
        fiscalYear: input.fiscalYear.trim(),
        programmeName: scope.programmeName,
        programmeCode: scope.programmeCode,
      },
    });

    if (syncLines) {
      const seen = new Set<number>();
      for (const line of syncLines) {
        if (line.id) {
          const owned = existing.lines.some((row) => row.id === line.id);
          if (!owned) throw new AppError(400, "A line item does not belong to this budget");
          seen.add(line.id);
          await tx.budgetLineItem.update({ where: { id: line.id }, data: lineData(line) });
        } else {
          await tx.budgetLineItem.create({
            data: { budgetItemId: id, ...lineData(line) },
          });
        }
      }
      const removed = existing.lines.filter((line) => !seen.has(line.id));
      if (removed.length > 0) {
        await tx.budgetLineItem.updateMany({
          where: { id: { in: removed.map((line) => line.id) } },
          data: { isActive: false, deletedAt: new Date() },
        });
      }
    }

    const live = await tx.budgetLineItem.findMany({
      where: { budgetItemId: id, deletedAt: null, isActive: true },
      orderBy: { sortOrder: "asc" },
    });
    const total = live.length > 0 ? sumLines(live) : toDecimal(existing.allocatedBudget);
    if (total.lte(0)) {
      throw new AppError(400, "The budget must allocate more than zero");
    }
    const primary = primaryCategory(live, input.category ?? existing.category);

    await tx.budgetItem.update({
      where: { id },
      data: { allocatedBudget: total, category: primary },
    });

    await appendRevision(tx, id, "updated", actorId, null, beforeSnapshot);
    return id;
  });

  await logActivity({
    description: `Budget request "${existing.description}" updated`,
    subjectType: "BudgetItem",
    subjectId: id,
    event: "updated",
    causerId: actorId,
    properties: { attributes: { id } },
  });

  return getBudgetDetail(updated);
}

async function assertCanDecide(
  item: { requestedById: number | null },
  actorId: number,
  isSuperAdmin: boolean
) {
  if (!isSuperAdmin && item.requestedById != null && item.requestedById === actorId) {
    throw new AppError(403, "You cannot approve a budget you requested");
  }
}

export async function submitBudget(id: number, actorId: number) {
  const existing = await prisma.budgetItem.findFirst({
    where: { id, deletedAt: null },
    include: { lines: ACTIVE_LINES },
  });
  if (!existing) throw new NotFoundError("Budget item not found");
  if (!SUBMITTABLE_STATUSES.has(existing.status)) {
    throw new AppError(409, `A budget with status "${existing.status}" cannot be submitted`);
  }
  if (Number(existing.allocatedBudget) <= 0) {
    throw new AppError(400, "Add at least one category allocation before submitting");
  }

  const event = existing.status === BUDGET_STATUS.AMENDMENT ? "resubmitted" : "submitted";
  const beforeSnapshot = snapshotBudget(existing);

  await prisma.$transaction(async (tx) => {
    const guard = await tx.budgetItem.updateMany({
      where: {
        id,
        deletedAt: null,
        status: { in: [BUDGET_STATUS.DRAFT, BUDGET_STATUS.AMENDMENT] },
      },
      data: {
        status: BUDGET_STATUS.SUBMITTED,
        submittedAt: new Date(),
        submittedById: actorId,
        reviewComment: null,
      },
    });
    if (guard.count !== 1) {
      throw new AppError(409, "Budget status changed; refresh and try again");
    }
    await appendRevision(tx, id, event, actorId, null, beforeSnapshot);
  });

  await logActivity({
    description: `Budget request "${existing.description}" ${event}`,
    subjectType: "BudgetItem",
    subjectId: id,
    event: event === "resubmitted" ? "updated" : "submitted",
    causerId: actorId,
    properties: { attributes: { id, status: BUDGET_STATUS.SUBMITTED } },
  });

  // Mirror the submission into the unified approvals inbox. A ledger failure
  // must not undo a valid submission — the budget page can still decide it.
  try {
    await openBudgetLedger(id, actorId);
  } catch (error) {
    console.error("[budget] could not open approval ledger", error);
  }

  return getBudgetDetail(id);
}

export async function approveBudget(
  id: number,
  actorId: number,
  comment: string | null,
  isSuperAdmin: boolean
) {
  const existing = await prisma.budgetItem.findFirst({
    where: { id, deletedAt: null },
    include: { lines: ACTIVE_LINES },
  });
  if (!existing) throw new NotFoundError("Budget item not found");
  if (!DECIDABLE_STATUSES.has(existing.status)) {
    throw new AppError(409, `A budget with status "${existing.status}" cannot be approved`);
  }
  await assertCanDecide(existing, actorId, isSuperAdmin);

  const beforeSnapshot = snapshotBudget(existing);

  await prisma.$transaction(async (tx) => {
    const guard = await tx.budgetItem.updateMany({
      where: {
        id,
        deletedAt: null,
        status: { in: [BUDGET_STATUS.SUBMITTED, BUDGET_STATUS.REQUEST] },
      },
      data: {
        status: BUDGET_STATUS.APPROVED,
        approvedById: actorId,
        approvedAt: new Date(),
        reviewComment: comment ?? null,
      },
    });
    if (guard.count !== 1) {
      throw new AppError(409, "Budget status changed; refresh and try again");
    }
    await appendRevision(tx, id, "approved", actorId, comment, beforeSnapshot);
  });

  await settleSubject({
    subjectType: "BudgetItem",
    subjectId: id,
    status: "approved",
    comment: comment ?? null,
  });
  await notifyRequester(existing.requestedById, "approval_approved", "Budget approved", existing.description);
  await logActivity({
    description: `Budget request "${existing.description}" approved`,
    subjectType: "BudgetItem",
    subjectId: id,
    event: "approved",
    causerId: actorId,
    properties: { attributes: { id, status: BUDGET_STATUS.APPROVED } },
  });

  return getBudgetDetail(id);
}

export async function rejectBudget(
  id: number,
  actorId: number,
  comment: string,
  isSuperAdmin: boolean
) {
  const existing = await prisma.budgetItem.findFirst({
    where: { id, deletedAt: null },
    include: { lines: ACTIVE_LINES },
  });
  if (!existing) throw new NotFoundError("Budget item not found");
  if (!DECIDABLE_STATUSES.has(existing.status)) {
    throw new AppError(409, `A budget with status "${existing.status}" cannot be rejected`);
  }
  await assertCanDecide(existing, actorId, isSuperAdmin);

  const beforeSnapshot = snapshotBudget(existing);

  await prisma.$transaction(async (tx) => {
    const guard = await tx.budgetItem.updateMany({
      where: {
        id,
        deletedAt: null,
        status: { in: [BUDGET_STATUS.SUBMITTED, BUDGET_STATUS.REQUEST] },
      },
      data: { status: BUDGET_STATUS.REJECTED, reviewComment: comment },
    });
    if (guard.count !== 1) {
      throw new AppError(409, "Budget status changed; refresh and try again");
    }
    await appendRevision(tx, id, "rejected", actorId, comment, beforeSnapshot);
  });

  await settleSubject({
    subjectType: "BudgetItem",
    subjectId: id,
    status: "rejected",
    comment,
  });
  await notifyRequester(existing.requestedById, "approval_rejected", "Budget rejected", existing.description);
  await logActivity({
    description: `Budget request "${existing.description}" rejected`,
    subjectType: "BudgetItem",
    subjectId: id,
    event: "rejected",
    causerId: actorId,
    properties: { attributes: { id, status: BUDGET_STATUS.REJECTED } },
  });

  return getBudgetDetail(id);
}

export async function requestAmendment(
  id: number,
  actorId: number,
  comment: string,
  isSuperAdmin: boolean
) {
  const existing = await prisma.budgetItem.findFirst({
    where: { id, deletedAt: null },
    include: { lines: ACTIVE_LINES },
  });
  if (!existing) throw new NotFoundError("Budget item not found");
  if (!DECIDABLE_STATUSES.has(existing.status)) {
    throw new AppError(409, `A budget with status "${existing.status}" cannot be returned for amendment`);
  }
  await assertCanDecide(existing, actorId, isSuperAdmin);

  const beforeSnapshot = snapshotBudget(existing);

  await prisma.$transaction(async (tx) => {
    const guard = await tx.budgetItem.updateMany({
      where: {
        id,
        deletedAt: null,
        status: { in: [BUDGET_STATUS.SUBMITTED, BUDGET_STATUS.REQUEST] },
      },
      data: { status: BUDGET_STATUS.AMENDMENT, reviewComment: comment },
    });
    if (guard.count !== 1) {
      throw new AppError(409, "Budget status changed; refresh and try again");
    }
    await appendRevision(tx, id, "amendment_requested", actorId, comment, beforeSnapshot);
  });

  await settleSubject({
    subjectType: "BudgetItem",
    subjectId: id,
    status: "cancelled",
    comment,
  });
  await notifyRequester(
    existing.requestedById,
    "approval_requested",
    "Budget amendment requested",
    existing.description
  );
  await logActivity({
    description: `Amendment requested for budget "${existing.description}"`,
    subjectType: "BudgetItem",
    subjectId: id,
    event: "amendment_requested",
    causerId: actorId,
    properties: { attributes: { id, comment } },
  });

  return getBudgetDetail(id);
}

async function notifyRequester(
  requestedById: number | null,
  type: string,
  title: string,
  description: string
) {
  if (!requestedById) return;
  await createNotification(
    requestedById,
    type,
    title,
    description,
    "/procurement/budget"
  );
}

export async function deleteBudget(id: number) {
  const existing = await prisma.budgetItem.findFirst({ where: { id, deletedAt: null } });
  if (!existing) throw new NotFoundError("Budget item not found");
  if (!DELETABLE_STATUSES.has(existing.status)) {
    throw new AppError(409, `A budget with status "${existing.status}" cannot be deleted`);
  }
  await prisma.budgetItem.update({
    where: { id },
    data: { deletedAt: new Date(), isActive: false },
  });

  await settleSubject({
    subjectType: "BudgetItem",
    subjectId: id,
    status: "cancelled",
    comment: "Budget deleted",
  });
}

/** Approved/active/closed budgets grouped by fiscal year. */
export async function getFiscalYears() {
  const items = await prisma.budgetItem.findMany({
    where: {
      deletedAt: null,
      isActive: true,
      status: { in: POST_APPROVAL_STATUSES },
    },
    include: {
      lines: { where: { deletedAt: null, isActive: true } },
      internalProject: { select: { id: true, name: true } },
    },
    orderBy: [{ fiscalYear: "desc" }, { createdAt: "desc" }],
  });

  const byYear = new Map<
    string,
    {
      fiscalYear: string;
      budgetCount: number;
      totalAllocated: number;
      totalUtilized: number;
      totalBalance: number;
      utilizationPercent: number;
      budgets: ReturnType<typeof fiscalBudget>[];
    }
  >();

  for (const item of items) {
    const year = item.fiscalYear || "Unassigned";
    const entry = byYear.get(year) ?? {
      fiscalYear: year,
      budgetCount: 0,
      totalAllocated: 0,
      totalUtilized: 0,
      totalBalance: 0,
      utilizationPercent: 0,
      budgets: [],
    };

    const allocated = money(allocatedOf(item));
    const utilized = money(item.utilizedBudget);
    entry.budgetCount += 1;
    entry.totalAllocated = money(entry.totalAllocated + allocated);
    entry.totalUtilized = money(entry.totalUtilized + utilized);
    entry.budgets.push(fiscalBudget(item));
    byYear.set(year, entry);
  }

  return [...byYear.values()]
    .map((entry) => ({
      ...entry,
      totalBalance: money(entry.totalAllocated - entry.totalUtilized),
      utilizationPercent:
        entry.totalAllocated > 0
          ? Math.round((entry.totalUtilized / entry.totalAllocated) * 10000) / 100
          : 0,
    }))
    .sort((a, b) => {
      if (a.fiscalYear === "Unassigned") return 1;
      if (b.fiscalYear === "Unassigned") return -1;
      return b.fiscalYear.localeCompare(a.fiscalYear);
    });
}

function fiscalBudget(item: {
  id: number;
  description: string;
  status: string;
  division: string;
  internalProjectId: number | null;
  internalProject?: { id: number; name: string } | null;
  allocatedBudget: Prisma.Decimal;
  utilizedBudget: Prisma.Decimal;
  approvedAt: Date | null;
  submittedAt: Date | null;
}) {
  const allocated = money(item.allocatedBudget);
  const utilized = money(item.utilizedBudget);
  return {
    id: item.id,
    description: item.description,
    status: item.status,
    division: item.division,
    internalProjectId: item.internalProjectId,
    internalProject: item.internalProject ?? null,
    allocated: allocated,
    utilized: utilized,
    balance: money(allocated - utilized),
    utilizationPercent:
      allocated > 0 ? Math.round((utilized / allocated) * 10000) / 100 : 0,
    approvedAt: item.approvedAt,
    submittedAt: item.submittedAt,
  };
}

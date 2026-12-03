import { Prisma } from "@prisma/client";

/**
 * Budget money math and snapshot/diff helpers.
 *
 * Everything here is pure: no Prisma client, no Express. The router and the
 * service use these so the same rounding and diff rules apply to the summary,
 * the revision timeline and the create/edit paths.
 *
 * Money is always handled as `Prisma.Decimal`. A line total is
 * `qty * unitPrice` rounded to 2 dp; a budget total is the sum of its active
 * lines, so the stored `allocatedBudget` can never drift from the item list.
 */

export type DecimalValue = Prisma.Decimal.Value;

export function toDecimal(value: DecimalValue | null | undefined): Prisma.Decimal {
  if (value === null || value === undefined || value === "") return new Prisma.Decimal(0);
  return new Prisma.Decimal(value as Prisma.Decimal.Value);
}

export function money(value: DecimalValue | null | undefined): number {
  return Number(toDecimal(value).toDecimalPlaces(2).toFixed(2));
}

export function lineTotal(line: { qty: number; unitPrice: DecimalValue }): Prisma.Decimal {
  return toDecimal(line.unitPrice)
    .mul(Math.max(0, Number(line.qty) || 0))
    .toDecimalPlaces(2);
}

export function sumLines(
  lines: { qty: number; unitPrice: DecimalValue }[]
): Prisma.Decimal {
  return lines
    .reduce((sum, line) => sum.add(lineTotal(line)), new Prisma.Decimal(0))
    .toDecimalPlaces(2);
}

/** A line counts only while it has not been soft-deleted. */
export function isLiveLine(line: { isActive?: boolean; deletedAt?: Date | null }): boolean {
  return line.isActive !== false && !line.deletedAt;
}

export interface LineLike {
  id: number;
  description: string;
  category: string;
  qty: number;
  unitPrice: DecimalValue;
  uom?: string | null;
  remark?: string | null;
  sortOrder?: number;
  isActive?: boolean;
  deletedAt?: Date | null;
}

/**
 * The budget's primary category is the category of its largest line.
 * Ties fall to the lowest sortOrder, then id, so the result is deterministic.
 * Legacy budgets with no lines keep their header category.
 */
export function primaryCategory(lines: LineLike[], fallback: string): string {
  const live = lines.filter(isLiveLine);
  if (live.length === 0) return fallback;

  const sorted = [...live].sort((a, b) => {
    const diff = lineTotal(b).comparedTo(lineTotal(a));
    if (diff !== 0) return diff;
    const order = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (order !== 0) return order;
    return a.id - b.id;
  });

  return sorted[0].category || fallback;
}

export function normaliseCategory(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim();
  return trimmed || "Uncategorized";
}

export interface BudgetSnapshot {
  header: {
    description: string;
    details: string | null;
    fiscalYear: string | null;
    division: string;
    internalProjectId: number | null;
    budgetType: string;
    category: string;
    requestor: string;
    requestedById: number | null;
    currency: string;
    status: string;
    allocatedBudget: number;
    utilizedBudget: number;
    revision: number;
  };
  lines: {
    id: number;
    description: string;
    category: string;
    qty: number;
    unitPrice: number;
    uom: string | null;
    remark: string | null;
    sortOrder: number;
  }[];
}

export function snapshotBudget(item: {
  description: string;
  details?: string | null;
  fiscalYear?: string | null;
  division: string;
  internalProjectId?: number | null;
  budgetType: string;
  category: string;
  requestor: string;
  requestedById?: number | null;
  currency: string;
  status: string;
  allocatedBudget: DecimalValue;
  utilizedBudget: DecimalValue;
  revision: number;
  lines: LineLike[];
}): BudgetSnapshot {
  return {
    header: {
      description: item.description,
      details: item.details ?? null,
      fiscalYear: item.fiscalYear ?? null,
      division: item.division,
      internalProjectId: item.internalProjectId ?? null,
      budgetType: item.budgetType,
      category: item.category,
      requestor: item.requestor,
      requestedById: item.requestedById ?? null,
      currency: item.currency,
      status: item.status,
      allocatedBudget: money(item.allocatedBudget),
      utilizedBudget: money(item.utilizedBudget),
      revision: item.revision,
    },
    lines: item.lines
      .filter(isLiveLine)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id)
      .map((line) => ({
        id: line.id,
        description: line.description,
        category: line.category,
        qty: line.qty,
        unitPrice: money(line.unitPrice),
        uom: line.uom ?? null,
        remark: line.remark ?? null,
        sortOrder: line.sortOrder ?? 0,
      })),
  };
}

export interface SnapshotFieldChange {
  field: string;
  label: string;
  from: unknown;
  to: unknown;
}

export interface SnapshotLine {
  id: number;
  description: string;
  category: string;
  qty: number;
  unitPrice: number;
  uom: string | null;
  remark: string | null;
  sortOrder: number;
}

export interface SnapshotChanges {
  fields: SnapshotFieldChange[];
  lines: {
    added: SnapshotLine[];
    removed: SnapshotLine[];
    updated: {
      id: number;
      description: string;
      fields: SnapshotFieldChange[];
    }[];
  };
  total: { from: number; to: number; delta: number } | null;
}

const HEADER_LABELS: Record<string, string> = {
  description: "Description",
  details: "Details",
  fiscalYear: "Fiscal year",
  division: "Division",
  budgetType: "Budget type",
  requestor: "Requestor",
  currency: "Currency",
  status: "Status",
};

const LINE_LABELS: Record<string, string> = {
  description: "Item",
  category: "Category",
  unitPrice: "Requested amount",
  remark: "Remark",
  sortOrder: "Order",
};

function valuesEqual(a: unknown, b: unknown): boolean {
  if (typeof a === "number" || typeof b === "number") {
    return Number(a) === Number(b);
  }
  return (a ?? null) === (b ?? null);
}

/**
 * Compare two snapshots. Lines are matched by id so an edit reads as an edit,
 * not a removal plus an addition. The result is stored as `changes` on the
 * revision row and rendered directly by the timeline.
 */
export function diffSnapshots(before: BudgetSnapshot, after: BudgetSnapshot): SnapshotChanges {
  const fields: SnapshotFieldChange[] = [];
  for (const key of Object.keys(HEADER_LABELS)) {
    const a = (before.header as Record<string, unknown>)[key];
    const b = (after.header as Record<string, unknown>)[key];
    if (!valuesEqual(a, b)) {
      fields.push({ field: key, label: HEADER_LABELS[key], from: a, to: b });
    }
  }

  const beforeById = new Map(before.lines.map((line) => [line.id, line]));
  const afterById = new Map(after.lines.map((line) => [line.id, line]));

  const added = after.lines.filter((line) => !beforeById.has(line.id));
  const removed = before.lines.filter((line) => !afterById.has(line.id));
  const updated: SnapshotChanges["lines"]["updated"] = [];

  for (const next of after.lines) {
    const prev = beforeById.get(next.id);
    if (!prev) continue;
    const changes: SnapshotFieldChange[] = [];
    for (const key of Object.keys(LINE_LABELS)) {
      const a = (prev as Record<string, unknown>)[key];
      const b = (next as Record<string, unknown>)[key];
      if (!valuesEqual(a, b)) {
        changes.push({ field: key, label: LINE_LABELS[key], from: a, to: b });
      }
    }
    if (changes.length > 0) {
      updated.push({ id: next.id, description: next.description, fields: changes });
    }
  }

  const fromTotal = before.header.allocatedBudget;
  const toTotal = after.header.allocatedBudget;

  return {
    fields,
    lines: { added, removed, updated },
    total:
      fromTotal === toTotal
        ? null
        : { from: fromTotal, to: toTotal, delta: money(toTotal - fromTotal) },
  };
}

export interface RollupItem {
  category: string;
  division: string;
  internalProjectId?: number | null;
  allocatedBudget: DecimalValue;
  utilizedBudget: DecimalValue;
  lines: LineLike[];
  expenditures: { amount: DecimalValue; category?: string | null }[];
}

export function allocatedOf(item: {
  allocatedBudget: DecimalValue;
  lines: LineLike[];
}): Prisma.Decimal {
  const live = item.lines.filter(isLiveLine);
  return live.length > 0 ? sumLines(live) : toDecimal(item.allocatedBudget);
}

export function effectiveAllocated(item: RollupItem): Prisma.Decimal {
  return allocatedOf(item);
}

/**
 * Allocated and utilized per category.
 *
 * - Allocation comes from line categories (legacy items fall back to the
 *   header category).
 * - Utilization comes from expenditure categories; anything left over is the
 *   requisition/PO-driven spend that has no expenditure row, and is placed in
 *   "Unattributed" rather than being assigned to a category nobody chose.
 */
export function rollupCategories(items: RollupItem[]) {
  const map = new Map<string, { allocated: number; utilized: number }>();
  const bucket = (name: string) => {
    const key = normaliseCategory(name);
    if (!map.has(key)) map.set(key, { allocated: 0, utilized: 0 });
    return map.get(key)!;
  };

  for (const item of items) {
    const live = item.lines.filter(isLiveLine);
    const primary = primaryCategory(live, item.category || "Other");

    if (live.length > 0) {
      for (const line of live) {
        bucket(line.category).allocated += money(lineTotal(line));
      }
    } else {
      bucket(item.category || "Other").allocated += money(item.allocatedBudget);
    }

    let attributed = 0;
    for (const expenditure of item.expenditures) {
      const amount = money(expenditure.amount);
      attributed += amount;
      bucket(expenditure.category || primary).utilized += amount;
    }

    const residual = money(item.utilizedBudget) - attributed;
    if (Math.abs(residual) >= 0.005) {
      bucket("Unattributed").utilized += residual;
    }
  }

  return [...map.entries()]
    .map(([name, value]) => ({
      name,
      allocated: money(value.allocated),
      utilized: money(value.utilized),
      balance: money(value.allocated - value.utilized),
      utilizationPercent:
        value.allocated > 0
          ? Math.round((value.utilized / value.allocated) * 10000) / 100
          : 0,
    }))
    .sort((a, b) => b.allocated - a.allocated || a.name.localeCompare(b.name));
}

/** Division breakdown; programme budgets are reported as their own bucket. */
export function rollupDivisions(items: RollupItem[]) {
  const map = new Map<string, { allocated: number; utilized: number }>();
  for (const item of items) {
    const key = item.internalProjectId != null ? "Programme" : item.division || "Unassigned";
    const entry = map.get(key) ?? { allocated: 0, utilized: 0 };
    entry.allocated += money(effectiveAllocated(item));
    entry.utilized += money(item.utilizedBudget);
    map.set(key, entry);
  }

  return [...map.entries()]
    .map(([name, value]) => ({
      name,
      allocated: money(value.allocated),
      utilized: money(value.utilized),
      balance: money(value.allocated - value.utilized),
    }))
    .sort((a, b) => b.allocated - a.allocated || a.name.localeCompare(b.name));
}

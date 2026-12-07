import prisma from "../config/database.js";
import { AppError } from "../lib/errors.js";

/**
 * Helpdesk SLA targets — the promise made per ticket priority.
 *
 * Targets are stored as `Setting` rows under the `helpdesk_sla` group:
 *
 *   helpdesk_sla.<priority>.responseHours   → hours until first response is due
 *   helpdesk_sla.<priority>.resolutionHours → hours until resolution is due
 *
 * One row per field rather than one JSON blob keeps the generic bulk
 * `PUT /api/settings` route usable (it stores scalars) and means a missing
 * key falls back per-field, so a database that predates this page still reads
 * the historical defaults instead of a blank form.
 *
 * The priority list itself is master data (`ticket_priority` reference group),
 * not a constant here: a new priority added under Admin → Reference data gets
 * default targets until someone edits them, rather than silently having no
 * SLA at all.
 */

export interface SlaTargets {
  responseHours: number;
  resolutionHours: number;
}

export interface SlaMatrix {
  /** priority value → targets, in reference-data sort order. */
  priorities: { value: string; label: string; responseHours: number; resolutionHours: number }[];
  /** True when at least one row exists — false means the defaults are in use. */
  configured: boolean;
}

/** The historical built-in targets, kept as the fallback for unconfigured priorities. */
export const SLA_DEFAULTS: Record<string, SlaTargets> = {
  urgent: { responseHours: 1, resolutionHours: 4 },
  high: { responseHours: 2, resolutionHours: 8 },
  medium: { responseHours: 4, resolutionHours: 24 },
  low: { responseHours: 8, resolutionHours: 48 },
};

export const SLA_SETTING_PREFIX = "helpdesk_sla.";
export const SLA_SETTING_GROUP = "helpdesk_sla";

/** Every priority the helpdesk currently accepts, from master data. */
async function priorityOptions(): Promise<{ value: string; label: string }[]> {
  const rows = await prisma.referenceData.findMany({
    where: { group: "ticket_priority", isActive: true },
    orderBy: { sortOrder: "asc" },
    select: { value: true, label: true },
  });

  if (rows.length > 0) return rows;

  // A database that predates the reference group still has tickets, and their
  // priorities still need targets — fall back to the four the API validates.
  return Object.keys(SLA_DEFAULTS).map((value) => ({ value, label: value }));
}

function clampHours(value: unknown, fallback: number): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  // A week is already an extreme promise; anything past it is a typo, and a
  // huge value would overflow the deadline arithmetic without saying so.
  return Math.min(Math.round(number), 24 * 14);
}

function key(priority: string, field: "responseHours" | "resolutionHours"): string {
  return `${SLA_SETTING_PREFIX}${priority}.${field}`;
}

/**
 * Read the whole matrix, resolved against master data and the defaults.
 * Used by both the settings page and the ticket-create paths.
 */
export async function getSlaMatrix(): Promise<SlaMatrix> {
  const [priorities, rows] = await Promise.all([
    priorityOptions(),
    prisma.setting.findMany({ where: { key: { startsWith: SLA_SETTING_PREFIX } } }),
  ]);

  const map = new Map(rows.map((row) => [row.key, row.value]));

  return {
    priorities: priorities.map((priority) => {
      const defaults = SLA_DEFAULTS[priority.value] ?? SLA_DEFAULTS.medium;
      return {
        value: priority.value,
        label: priority.label,
        responseHours: clampHours(
          map.get(key(priority.value, "responseHours")),
          defaults.responseHours
        ),
        resolutionHours: clampHours(
          map.get(key(priority.value, "resolutionHours")),
          defaults.resolutionHours
        ),
      };
    }),
    configured: rows.length > 0,
  };
}

/** The targets for one priority, falling back when a stored value is unusable. */
export async function slaTargetsFor(priority: string): Promise<SlaTargets> {
  const matrix = await getSlaMatrix();
  const row =
    matrix.priorities.find((p) => p.value === priority) ??
    matrix.priorities.find((p) => p.value === "medium") ??
    matrix.priorities[0];

  if (row) {
    return { responseHours: row.responseHours, resolutionHours: row.resolutionHours };
  }

  return SLA_DEFAULTS[priority] ?? SLA_DEFAULTS.medium;
}

/**
 * Replace the matrix. Every priority master data offers must be present —
 * a partial payload would otherwise leave half the board on old defaults
 * while the page claims the new numbers are saved.
 */
export async function saveSlaMatrix(
  targets: Record<string, Partial<SlaTargets>>
): Promise<SlaMatrix> {
  const priorities = await priorityOptions();
  const allowed = new Set(priorities.map((p) => p.value));

  // Reject unknown priorities *before* writing anything: an earlier version
  // threw mid-loop after the first upserts had landed, so the caller saw a 500
  // and half the matrix was already saved.
  const unknown = Object.keys(targets).filter((priority) => !allowed.has(priority));
  if (unknown.length > 0) {
    throw new AppError(
      400,
      `Unknown ticket priorit${unknown.length === 1 ? "y" : "ies"}: ${unknown.join(", ")}`
    );
  }

  const upserts = priorities.flatMap((priority) => {
    const input = targets[priority.value] ?? {};
    const defaults = SLA_DEFAULTS[priority.value] ?? SLA_DEFAULTS.medium;
    const responseHours = clampHours(input.responseHours, defaults.responseHours);
    const resolutionHours = clampHours(input.resolutionHours, defaults.resolutionHours);

    return [
      prisma.setting.upsert({
        where: { key: key(priority.value, "responseHours") },
        update: { value: responseHours, group: SLA_SETTING_GROUP },
        create: { key: key(priority.value, "responseHours"), value: responseHours, group: SLA_SETTING_GROUP },
      }),
      prisma.setting.upsert({
        where: { key: key(priority.value, "resolutionHours") },
        update: { value: resolutionHours, group: SLA_SETTING_GROUP },
        create: { key: key(priority.value, "resolutionHours"), value: resolutionHours, group: SLA_SETTING_GROUP },
      }),
    ];
  });

  await prisma.$transaction(upserts);
  return getSlaMatrix();
}

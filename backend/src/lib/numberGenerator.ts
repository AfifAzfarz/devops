import prisma from "../config/database.js";

/** The reference type that issues employee numbers. */
export const EMPLOYEE_REF_TYPE = "employee";

/**
 * The reference types that issue helpdesk ticket numbers.
 *
 * Internal (staff) tickets and external (portal) tickets are separate running
 * series, so each channel can carry its own readable prefix — an `EXT-` number
 * tells a support lead at a glance which queue the ticket belongs to. Both
 * configs are self-seeding, so a database that predates the split gets its
 * external series on first use rather than failing the first portal
 * submission.
 */
export const TICKET_REF_TYPE = "ticket";
export const TICKET_EXTERNAL_REF_TYPE = "ticket_external";

/** Hiring request (HRR) and public application (HIR) series. */
export const HIRING_REQUEST_REF_TYPE = "hiring_request";
export const HIRING_APPLICATION_REF_TYPE = "hiring_application";

/**
 * Defaults for types the app cannot run without but that a database may predate.
 * Only these are created on demand — a missing procurement config stays a hard
 * error, because guessing a prefix for a purchase order would be worse than
 * failing loudly.
 */
const SELF_SEEDING_CONFIGS: Record<
  string,
  { prefix: string; separator: string; yearFormat: string; digitPadding: number }
> = {
  // Matches the shape of the numbers already in the directory (EMP-001,
  // EMP-007): no year segment, three digits. A new hire should not appear in a
  // visibly different series from the staff hired before them.
  employee: { prefix: "EMP", separator: "-", yearFormat: "NONE", digitPadding: 3 },
  // Helpdesk tickets read as "HD-0001" today; this config makes that series a
  // real, editable number rather than a display convention bolted onto the id.
  ticket: { prefix: "HD", separator: "-", yearFormat: "NONE", digitPadding: 4 },
  // External (portal) tickets get their own series so the two channels are
  // distinguishable by reference alone. Minted with a different prefix than
  // the internal series — a fresh deployment otherwise has to guess which of
  // "HD-0001" and "HD-0001" was the portal. Year segment off, matching the
  // internal series whose numbers read the same way year to year.
  ticket_external: { prefix: "EXT", separator: "-", yearFormat: "NONE", digitPadding: 4 },
  hiring_request: { prefix: "HRR", separator: "-", yearFormat: "YYYY", digitPadding: 4 },
  hiring_application: { prefix: "HIR", separator: "-", yearFormat: "YYYY", digitPadding: 4 },
};

/**
 * Create the default config for a self-seeding type if the row is missing.
 * Idempotent, so it is safe to call on every read of the numbering settings.
 */
export async function ensureReferenceConfig(refType: string): Promise<void> {
  const defaults = SELF_SEEDING_CONFIGS[refType];
  if (!defaults) return;

  await prisma.referenceNumberConfig.upsert({
    where: { refType },
    update: {},
    create: { refType, ...defaults, currentCounter: 1 },
  });
}

/**
 * Generate an atomic reference number using the reference_number_configs table.
 * Uses a Prisma transaction with atomic increment to prevent race conditions.
 *
 * Format: {prefix}{separator}{year}{separator}{counter padded to digitPadding}
 * Example: RFQ-2026-0001, PO-2026-00001
 */
export async function generateReferenceNumber(refType: string): Promise<string> {
  const config = await prisma.referenceNumberConfig.findUnique({
    where: { refType },
  });

  if (!config) {
    if (!SELF_SEEDING_CONFIGS[refType]) {
      throw new Error(`No reference number config found for type: ${refType}`);
    }
    await ensureReferenceConfig(refType);
    return generateReferenceNumber(refType);
  }

  // Use a transaction to atomically increment the counter
  const updated = await prisma.$transaction(async (tx) => {
    const current = await tx.referenceNumberConfig.findUnique({
      where: { refType },
    });

    if (!current) {
      throw new Error(`Reference config not found during transaction: ${refType}`);
    }

    const counter = current.currentCounter;
    const newCounter = counter + 1;

    await tx.referenceNumberConfig.update({
      where: { refType },
      data: { currentCounter: newCounter },
    });

    return { ...current, currentCounter: counter };
  });

  return formatReferenceNumber(updated);
}

/**
 * Preview what the next reference number would look like without incrementing.
 */
export async function previewNextReferenceNumber(refType: string): Promise<string> {
  const config = await prisma.referenceNumberConfig.findUnique({
    where: { refType },
  });

  if (!config) {
    if (!SELF_SEEDING_CONFIGS[refType]) {
      throw new Error(`No reference number config found for type: ${refType}`);
    }
    await ensureReferenceConfig(refType);
    return previewNextReferenceNumber(refType);
  }

  return formatReferenceNumber(config);
}

export function formatReferenceNumber(
  config: {
    prefix: string;
    separator: string;
    yearFormat: string;
    digitPadding: number;
    currentCounter: number;
  },
  year = new Date().getFullYear()
): string {
  const counterStr = String(config.currentCounter).padStart(config.digitPadding, "0");

  // `NONE` omits the year segment *and* its separator. Employee numbers are
  // the case for it: a staff number is for life, so dating it by hiring year
  // both changes the format annually and makes the counter restart, which
  // reads as a different series to anyone looking at a list.
  if (config.yearFormat === "NONE") {
    return `${config.prefix}${config.separator}${counterStr}`;
  }

  const yearStr =
    config.yearFormat === "YY" ? String(year).slice(-2) : String(year);

  return `${config.prefix}${config.separator}${yearStr}${config.separator}${counterStr}`;
}

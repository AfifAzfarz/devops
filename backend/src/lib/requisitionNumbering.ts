import prisma from "../config/database.js";
import { formatReferenceNumber } from "./numberGenerator.js";

/**
 * Renumber the active requisition register from the `req` numbering config.
 *
 * A handful of rows predate reference numbers entirely and the UI used to fall
 * back to "RF-####" for them, which made the register look like it used two
 * different series. This assigns every live requisition a number in creation
 * order and advances the config counter, so project-mode and departmental
 * requests share one running number.
 *
 * It is safe to re-run: all reference numbers are cleared first (the unique
 * index permits multiple NULLs) and then rebuilt, avoiding collisions while
 * rows are updated one by one.
 */
export async function renumberRequisitions(): Promise<{
  count: number;
  next: number;
}> {
  const config = await prisma.referenceNumberConfig.findUnique({
    where: { refType: "req" },
  });
  if (!config) return { count: 0, next: 0 };

  const rows = await prisma.requisitionForm.findMany({
    where: { deletedAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, createdAt: true },
  });
  if (rows.length === 0) return { count: 0, next: config.currentCounter };

  let counter = 1;
  await prisma.$transaction(async (tx) => {
    // Soft-deleted rows are cleared too: they keep no number and cannot hold a
    // value that the active renumber would collide with.
    await tx.requisitionForm.updateMany({ data: { referenceNumber: null } });

    for (const row of rows) {
      await tx.requisitionForm.update({
        where: { id: row.id },
        data: {
          referenceNumber: formatReferenceNumber(
            { ...config, currentCounter: counter },
            row.createdAt.getFullYear()
          ),
        },
      });
      counter += 1;
    }

    await tx.referenceNumberConfig.update({
      where: { refType: "req" },
      data: { currentCounter: counter },
    });
  });

  return { count: rows.length, next: counter };
}

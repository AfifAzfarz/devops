import prisma from "../src/config/database.js";
import { renumberRequisitions } from "../src/lib/requisitionNumbering.js";

/**
 * One-time/utility backfill: give every active requisition a reference number
 * from the `req` numbering config (REQ-YYYY-####), in creation order.
 *
 * Run:
 *   node --import tsx scripts/backfill-requisition-numbers.ts
 */
async function main() {
  const result = await renumberRequisitions();
  console.log(
    result.count === 0
      ? "No requisitions to renumber (or no `req` numbering config)."
      : `Renumbered ${result.count} requisition(s); next number starts at ${result.next}.`
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

import { randomUUID } from "crypto";
import prisma from "../src/config/database.js";

/**
 * One-time backfill: give every project missing a publicId a UUID.
 * New rows get one automatically via @default(uuid()).
 *
 * Run: npx tsx scripts/backfill-project-public-ids.ts
 */
async function main() {
  const rows = await prisma.project.findMany({
    where: { publicId: null },
    select: { id: true },
  });

  let done = 0;
  for (const row of rows) {
    await prisma.project.update({
      where: { id: row.id },
      data: { publicId: randomUUID() },
    });
    done += 1;
  }

  console.log(`Backfilled ${done} project(s) with a publicId.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

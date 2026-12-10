import { Client } from "pg";
import prisma from "../src/config/database.js";

/**
 * One-time migration: Portal2u legacy dump → MyWork Portal.
 *
 * Reads from a scratch PostgreSQL database loaded with portal2u.sql and
 * writes into the live target via Prisma. Existing users are never created
 * or replaced — matched by email and updated in place only.
 *
 * Usage:
 *   SOURCE_DATABASE_URL=postgresql://... npx tsx scripts/migrate-portal2u.ts --dry-run
 *   SOURCE_DATABASE_URL=postgresql://... npx tsx scripts/migrate-portal2u.ts
 *
 * Safety:
 *   --dry-run   prints planned writes without committing
 *   --strict    abort on first error instead of skipping the row
 *   No DELETE/TRUNCATE/UPDATE on users.password, users.email, or RBAC tables.
 */

const DRY_RUN = process.argv.includes("--dry-run");
const STRICT = process.argv.includes("--strict");
const SOURCE_URL = process.env.SOURCE_DATABASE_URL;
const MAP2U_COMPANY_ID = 6;

// ── helpers ──────────────────────────────────────────────────────────────────

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function deptCode(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 20);
}

function calcHours(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  if ([sh, sm, eh, em].some((v) => Number.isNaN(v))) return null;
  let mins = eh * 60 + em - (sh * 60 + sm);
  if (mins < 0) mins += 24 * 60; // overnight
  return Math.round((mins / 60) * 100) / 100;
}

const PROJECT_STATUS: Record<number, string> = {
  1: "active",
  2: "completed",
  3: "on_hold",
  4: "cancelled",
};

function approvalStatus(v: number): string {
  if (v === 1) return "approved";
  if (v === 2) return "rejected";
  return "draft";
}

// ── counters ─────────────────────────────────────────────────────────────────

interface Summary {
  [step: string]: { read: number; written: number; skipped: number; failed: number };
}

function blank(): { read: number; written: number; skipped: number; failed: number } {
  return { read: 0, written: 0, skipped: 0, failed: 0 };
}

// ── main ─────────────────────────────────────────────────────────────────────

async function main() {
  if (!SOURCE_URL) {
    console.error("SOURCE_DATABASE_URL is required.");
    console.error("Example: SOURCE_DATABASE_URL=postgresql://user:pass@localhost:5432/portal2u_source npx tsx scripts/migrate-portal2u.ts");
    process.exit(1);
  }

  const src = new Client({ connectionString: SOURCE_URL });
  await src.connect();

  const summary: Summary = {};
  const track = (step: string) => (summary[step] ??= blank());

  // ID maps — source id → target id, built step by step.
  const deptMap = new Map<number, number>();
  const posMap = new Map<number, number>();
  const userMap = new Map<number, number>(); // source user id → target user id
  const projMap = new Map<number, number>();

  try {
    console.log(`Mode: ${DRY_RUN ? "DRY RUN (no writes)" : "LIVE"}${STRICT ? " [strict]" : ""}`);

    // ── 1. Departments ──────────────────────────────────────────────────────
    console.log("\n[1/8] Departments");
    {
      const s = track("departments");
      const rows = await src.query(
        `SELECT id, upper_department_id, name, department_head_id
           FROM departments WHERE company_id = $1 ORDER BY id`,
        [MAP2U_COMPANY_ID]
      );
      s.read = rows.rowCount ?? 0;

      // First pass: insert all departments (no parent/manager yet).
      for (const row of rows.rows) {
        try {
          const existing = await prisma.department.findFirst({
            where: { name: { equals: row.name, mode: "insensitive" } },
            select: { id: true },
          });
          if (existing) {
            deptMap.set(row.id, existing.id);
            s.skipped++;
            continue;
          }
          if (DRY_RUN) {
            console.log(`  [dry] would create department "${row.name}"`);
            s.written++;
            continue;
          }
          const created = await prisma.department.create({
            data: { code: deptCode(row.name), name: row.name },
            select: { id: true },
          });
          deptMap.set(row.id, created.id);
          s.written++;
        } catch (err: any) {
          s.failed++;
          if (STRICT) throw err;
          console.error(`  [fail] department "${row.name}": ${err.message}`);
        }
      }

      // Second pass: wire parent + manager.
      for (const row of rows.rows) {
        const targetId = deptMap.get(row.id);
        if (!targetId) continue;
        const parentId = row.upper_department_id ? deptMap.get(row.upper_department_id) ?? null : null;
        // department_head_id references employees.id → users.id in source.
        let managerId: number | null = null;
        if (row.department_head_id) {
          const emp = await src.query(`SELECT user_id FROM employees WHERE id = $1`, [row.department_head_id]);
          if (emp.rowCount > 0) managerId = userMap.get(emp.rows[0].user_id) ?? null;
        }
        if (DRY_RUN) continue;
        await prisma.department.update({
          where: { id: targetId },
          data: {
            ...(parentId !== null && { parentId }),
            ...(managerId !== null && { managerId }),
          },
        });
      }
      console.log(`  read=${s.read} written=${s.written} skipped=${s.skipped} failed=${s.failed}`);
    }

    // ── 2. Positions ────────────────────────────────────────────────────────
    console.log("\n[2/8] Positions");
    {
      const s = track("positions");
      const rows = await src.query(
        `SELECT id, name FROM positions WHERE company_id = $1 ORDER BY id`,
        [MAP2U_COMPANY_ID]
      );
      s.read = rows.rowCount ?? 0;
      for (const row of rows.rows) {
        try {
          const existing = await prisma.position.findFirst({
            where: { name: { equals: row.name, mode: "insensitive" }, deletedAt: null },
            select: { id: true },
          });
          if (existing) {
            posMap.set(row.id, existing.id);
            s.skipped++;
            continue;
          }
          if (DRY_RUN) {
            console.log(`  [dry] would create position "${row.name}"`);
            s.written++;
            continue;
          }
          const created = await prisma.position.create({
            data: { name: row.name },
            select: { id: true },
          });
          posMap.set(row.id, created.id);
          s.written++;
        } catch (err: any) {
          s.failed++;
          if (STRICT) throw err;
          console.error(`  [fail] position "${row.name}": ${err.message}`);
        }
      }
      console.log(`  read=${s.read} written=${s.written} skipped=${s.skipped} failed=${s.failed}`);
    }

    // ── 3. Users (in-place only) ───────────────────────────────────────────
    console.log("\n[3/8] Users (in-place updates only — never create)");
    {
      const s = track("users");
      // Join employees→users to get email, then match against target.
      const rows = await src.query(
        `SELECT e.id AS emp_id, e.user_id, e.department_id, e.position_id,
                e.employment_date, e.termination_date, u.email, u.name
           FROM employees e
           JOIN users u ON u.id = e.user_id
          WHERE e.company_id = $1
          ORDER BY e.id`,
        [MAP2U_COMPANY_ID]
      );
      s.read = rows.rowCount ?? 0;

      for (const row of rows.rows) {
        try {
          const target = await prisma.user.findUnique({
            where: { email: row.email },
            select: { id: true },
          });
          if (!target) {
            s.skipped++; // email not in target — never create
            continue;
          }
          userMap.set(row.user_id, target.id);

          const departmentId = row.department_id ? deptMap.get(row.department_id) ?? null : null;
          const positionId = row.position_id ? posMap.get(row.position_id) ?? null : null;
          const terminated =
            row.termination_date &&
            !String(row.termination_date).startsWith("1970");

          if (DRY_RUN) {
            console.log(`  [dry] would update user ${row.email} (dept=${departmentId} pos=${positionId})`);
            s.written++;
            continue;
          }

          await prisma.user.update({
            where: { id: target.id },
            data: {
              name: row.name || undefined,
              joinDate: row.employment_date ? new Date(row.employment_date) : undefined,
              ...(departmentId !== null && { departmentId }),
              ...(positionId !== null && { positionId }),
              ...(terminated && { isActive: false }),
            },
          });
          s.written++;
        } catch (err: any) {
          s.failed++;
          if (STRICT) throw err;
          console.error(`  [fail] user ${row.email}: ${err.message}`);
        }
      }
      console.log(`  read=${s.read} updated=${s.written} skipped(no email match)=${s.skipped} failed=${s.failed}`);
    }

    // ── 4. Projects ────────────────────────────────────────────────────────
    console.log("\n[4/8] Projects");
    {
      const s = track("projects");
      const rows = await src.query(
        `SELECT id, name, title, cost, status, start_date, completion_date,
                project_manager_id
           FROM projects WHERE company_id = $1 ORDER BY id`,
        [MAP2U_COMPANY_ID]
      );
      s.read = rows.rowCount ?? 0;

      const usedSlugs = new Set<string>(
        (await prisma.project.findMany({ select: { slug: true } })).map((p) => p.slug)
      );

      for (const row of rows.rows) {
        try {
          const existing = await prisma.project.findFirst({
            where: { name: { equals: row.name, mode: "insensitive" }, deletedAt: null },
            select: { id: true },
          });
          if (existing) {
            projMap.set(row.id, existing.id);
            s.skipped++;
            continue;
          }

          let slugVal = slug(row.name) || `project-${row.id}`;
          while (usedSlugs.has(slugVal)) slugVal = `${slugVal}-${row.id}`;
          usedSlugs.add(slugVal);

          // project_manager_id → employees.id → users.id
          let ownerId: number | null = null;
          if (row.project_manager_id) {
            const emp = await src.query(`SELECT user_id FROM employees WHERE id = $1`, [row.project_manager_id]);
            if (emp.rowCount > 0) ownerId = userMap.get(emp.rows[0].user_id) ?? null;
          }

          const status = PROJECT_STATUS[Number(row.status)] ?? "active";

          if (DRY_RUN) {
            console.log(`  [dry] would create project "${row.name}" (owner=${ownerId} status=${status})`);
            s.written++;
            continue;
          }

          const created = await prisma.project.create({
            data: {
              name: row.name,
              slug: slugVal,
              description: row.title || null,
              status,
              ownerId,
              startDate: row.start_date ? new Date(row.start_date) : null,
              expectedEndDate: row.completion_date ? new Date(row.completion_date) : null,
              actualEndDate: row.completion_date ? new Date(row.completion_date) : null,
              valueWithoutTax: row.cost ? Number(row.cost) : null,
            },
            select: { id: true },
          });
          projMap.set(row.id, created.id);
          s.written++;
        } catch (err: any) {
          s.failed++;
          if (STRICT) throw err;
          console.error(`  [fail] project "${row.name}": ${err.message}`);
        }
      }
      console.log(`  read=${s.read} written=${s.written} skipped=${s.skipped} failed=${s.failed}`);
    }

    // ── 5. Project roles + team assignments ─────────────────────────────────
    console.log("\n[5/8] Project members → team_assignments");
    {
      const s = track("team_assignments");

      // Ensure roles exist.
      let leadRole = await prisma.projectRole.findFirst({ where: { name: "Lead" } });
      let memberRole = await prisma.projectRole.findFirst({ where: { name: "Member" } });
      if (!DRY_RUN) {
        if (!leadRole) leadRole = await prisma.projectRole.create({ data: { name: "Lead" } });
        if (!memberRole) memberRole = await prisma.projectRole.create({ data: { name: "Member" } });
      }
      const roleMap = new Map<number, number>([
        [1, leadRole?.id ?? 0],
        [2, memberRole?.id ?? 0],
      ]);

      const rows = await src.query(
        `SELECT id, user_id, project_id, role FROM project_members ORDER BY id`
      );
      s.read = rows.rowCount ?? 0;

      for (const row of rows.rows) {
        try {
          const targetUserId = userMap.get(row.user_id);
          const targetProjId = projMap.get(row.project_id);
          if (!targetUserId || !targetProjId) {
            s.skipped++;
            continue;
          }
          const projectRoleId = roleMap.get(Number(row.role)) ?? memberRole?.id;
          if (!projectRoleId) {
            s.skipped++;
            continue;
          }

          const existing = await prisma.teamAssignment.findUnique({
            where: { projectId_userId: { projectId: targetProjId, userId: targetUserId } },
            select: { id: true },
          });
          if (existing) {
            s.skipped++;
            continue;
          }

          if (DRY_RUN) {
            console.log(`  [dry] would add member user=${targetUserId} project=${targetProjId}`);
            s.written++;
            continue;
          }

          await prisma.teamAssignment.create({
            data: {
              projectId: targetProjId,
              userId: targetUserId,
              projectRoleId,
              isActive: true,
            },
          });
          s.written++;
        } catch (err: any) {
          s.failed++;
          if (STRICT) throw err;
          console.error(`  [fail] team_member id=${row.id}: ${err.message}`);
        }
      }
      console.log(`  read=${s.read} written=${s.written} skipped=${s.skipped} failed=${s.failed}`);
    }

    // ── 6. Timesheet categories ─────────────────────────────────────────────
    console.log("\n[6/8] Timesheet categories → reference_data[timesheet_category]");
    const catMap = new Map<number, string>(); // source timesheet_type_id → value
    {
      const s = track("timesheet_categories");
      const rows = await src.query(
        `SELECT DISTINCT id, name FROM timesheet_types WHERE company_id = $1 ORDER BY id`,
        [MAP2U_COMPANY_ID]
      );
      s.read = rows.rowCount ?? 0;

      for (const row of rows.rows) {
        try {
          const value = slug(row.name) || `cat-${row.id}`;
          catMap.set(row.id, value);

          const existing = await prisma.referenceData.findUnique({
            where: { group_value: { group: "timesheet_category", value } },
            select: { id: true },
          });
          if (existing) {
            s.skipped++;
            continue;
          }
          if (DRY_RUN) {
            console.log(`  [dry] would add category "${row.name}" → "${value}"`);
            s.written++;
            continue;
          }
          await prisma.referenceData.create({
            data: { group: "timesheet_category", value, label: row.name, sortOrder: 99 },
          });
          s.written++;
        } catch (err: any) {
          s.failed++;
          if (STRICT) throw err;
          console.error(`  [fail] category "${row.name}": ${err.message}`);
        }
      }
      console.log(`  read=${s.read} written=${s.written} skipped=${s.skipped} failed=${s.failed}`);
    }

    // ── 7. Project time sheets → time_entries ───────────────────────────────
    console.log("\n[7/8] Project time sheets → time_entries");
    {
      const s = track("project_time_sheets");
      const rows = await src.query(
        `SELECT pts.id, pts.sheet_date, pts.start_time, pts.end_time,
                pts.description, pts.approval_status,
                pm.user_id, pm.project_id
           FROM project_time_sheets pts
           JOIN project_members pm ON pm.id = pts.project_member_id
           JOIN projects p ON p.id = pts.project_id
          WHERE p.company_id = $1
          ORDER BY pts.id`,
        [MAP2U_COMPANY_ID]
      );
      s.read = rows.rowCount ?? 0;

      for (const row of rows.rows) {
        try {
          const targetUserId = userMap.get(row.user_id);
          const targetProjId = projMap.get(row.project_id);
          if (!targetUserId || !targetProjId) {
            s.skipped++;
            continue;
          }
          const hours = calcHours(row.start_time, row.end_time);
          if (hours === null || hours <= 0) {
            s.skipped++;
            continue;
          }
          const status = approvalStatus(Number(row.approval_status));
          const workDate = new Date(row.sheet_date);

          // Idempotency: same user + date + hours + description.
          const existing = await prisma.timeEntry.findFirst({
            where: {
              userId: targetUserId,
              workDate,
              hours,
              description: row.description || "",
              projectId: targetProjId,
            },
            select: { id: true },
          });
          if (existing) {
            s.skipped++;
            continue;
          }

          if (DRY_RUN) {
            s.written++;
            continue;
          }

          await prisma.timeEntry.create({
            data: {
              userId: targetUserId,
              workDate,
              hours,
              description: row.description || "",
              projectId: targetProjId,
              categoryValue: "project",
              status,
              ...(status === "approved" && { decidedAt: new Date() }),
            },
          });
          s.written++;
        } catch (err: any) {
          s.failed++;
          if (STRICT) throw err;
          if (s.failed <= 5) console.error(`  [fail] pts id=${row.id}: ${err.message}`);
        }
      }
      console.log(`  read=${s.read} written=${s.written} skipped=${s.skipped} failed=${s.failed}`);
    }

    // ── 8. Timesheets → time_entries ────────────────────────────────────────
    console.log("\n[8/8] Timesheets → time_entries");
    {
      const s = track("timesheets");
      // employee_id → employees.user_id → target user; timesheet_type_id → category.
      const rows = await src.query(
        `SELECT t.id, t.sheet_date, t.start_time, t.end_time, t.description,
                t.approval_status, t.timesheet_type_id, t.timesheet_id, t.timesheet_type,
                e.user_id
           FROM timesheets t
           JOIN employees e ON e.id = t.employee_id
          WHERE e.company_id = $1
          ORDER BY t.id`,
        [MAP2U_COMPANY_ID]
      );
      s.read = rows.rowCount ?? 0;

      let processed = 0;
      for (const row of rows.rows) {
        processed++;
        if (processed % 20000 === 0) console.log(`  … ${processed}/${s.read}`);
        try {
          const targetUserId = userMap.get(row.user_id);
          if (!targetUserId) {
            s.skipped++;
            continue;
          }
          const hours = calcHours(row.start_time, row.end_time);
          if (hours === null || hours <= 0) {
            s.skipped++;
            continue;
          }
          const status = approvalStatus(Number(row.approval_status));
          const workDate = new Date(row.sheet_date);

          // Resolve project when polymorphic type is Project.
          let targetProjId: number | null = null;
          if (row.timesheet_type === "App\\Models\\Project" && row.timesheet_id) {
            targetProjId = projMap.get(row.timesheet_id) ?? null;
          }

          const categoryValue = row.timesheet_type_id
            ? catMap.get(row.timesheet_type_id) ?? "others"
            : "others";

          const existing = await prisma.timeEntry.findFirst({
            where: {
              userId: targetUserId,
              workDate,
              hours,
              description: row.description || "",
              ...(targetProjId !== null && { projectId: targetProjId }),
            },
            select: { id: true },
          });
          if (existing) {
            s.skipped++;
            continue;
          }

          if (DRY_RUN) {
            s.written++;
            continue;
          }

          await prisma.timeEntry.create({
            data: {
              userId: targetUserId,
              workDate,
              hours,
              description: row.description || "",
              projectId: targetProjId,
              categoryValue,
              status,
              ...(status === "approved" && { decidedAt: new Date() }),
            },
          });
          s.written++;
        } catch (err: any) {
          s.failed++;
          if (STRICT) throw err;
          if (s.failed <= 5) console.error(`  [fail] timesheet id=${row.id}: ${err.message}`);
        }
      }
      console.log(`  read=${s.read} written=${s.written} skipped=${s.skipped} failed=${s.failed}`);
    }
  } finally {
    await src.end();
  }

  // ── Summary ────────────────────────────────────────────────────────────────
  console.log("\n════════ Migration Summary ════════");
  console.log("Step                  Read      Written   Skipped   Failed");
  console.log("─────────────────────────────────────────────────────────────");
  for (const [step, s] of Object.entries(summary)) {
    console.log(
      `${step.padEnd(20)} ${String(s.read).padStart(8)} ${String(s.written).padStart(9)} ${String(s.skipped).padStart(9)} ${String(s.failed).padStart(8)}`
    );
  }
  console.log("─────────────────────────────────────────────────────────────");
  if (DRY_RUN) console.log("\nDRY RUN — no data was written.");
}

main()
  .catch((err) => {
    console.error("Migration failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

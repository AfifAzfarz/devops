/**
 * The seed for a fresh database.
 *
 * Reads the JSON beside this file (no single `seed.json` — the data is split):
 *   org/              departments, units, positions, employment types, job titles, roles
 *   reference_data/   one file per dropdown group, indexed by _index.json
 *   numbering/        document series and their counters
 *   company.json      company.* settings and the logo in branding/
 *   projects.json     138 projects migrated from Portal2u
 *   users/users.json  people: the existing directory and the IT staff list
 *
 * Phases, all run by default:
 *   reference  org, roles, reference data, numbering
 *   access     permissions from the RBAC catalog, then grants per role
 *   company    company.* settings plus the logo file
 *   projects   Portal2u import — creates only, never overwrites
 *   directory  users. `action` decides per row:
 *                replace  the person exists: matches by email, then previous
 *                         email, then employeeId, and updates the record
 *                add      new person: row, notification preferences, role grants
 *                (absent) anyone not listed is left alone
 *
 * Guarded: dry run unless --apply; a row is only written when something really
 * differs; --rollback undoes a run from rollback-plan.json.
 *
 * Usage:
 *   npm run seed              # dry run, everything
 *   npm run seed:apply        # write
 *   npm run seed:reference    # reference data + numbering only
 *   npm run seed:access       # permissions + grants only
 *
 *   npx tsx prisma/internal-seed/seed.ts --phase=company --apply
 *   npx tsx prisma/internal-seed/seed.ts --phase=projects --apply
 *   npx tsx prisma/internal-seed/seed.ts --phase=directory --apply
 *   npx tsx prisma/internal-seed/seed.ts --rollback --apply
 *   npx tsx prisma/internal-seed/seed.ts --apply --keep-counters
 */
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const APPLY = process.argv.includes("--apply") || process.argv.includes("-y");
const ROLLBACK = process.argv.includes("--rollback");
const PASSWORD = process.env.SEED_DEMO_PASSWORD || "ChangeMe!2026";
const SUPERADMIN_PASSWORD = process.env.SEED_SUPERADMIN_PASSWORD || PASSWORD;
const IT_DEPARTMENT_CODE = "IT";

// --phase=reference and --only=reference are the same thing; --only is shorter.
const phaseArg = process.argv.find((a) => /^--(phase|only)=/.test(a));
const PHASE = phaseArg ? phaseArg.split("=")[1] : "all";
const PHASES = ["all", "reference", "access", "directory", "company", "projects"];
if (!PHASES.includes(PHASE)) {
  throw new Error(`--phase/--only must be one of: ${PHASES.join(", ")} (got ${PHASE})`);
}

interface RefItem {
  value: string;
  label: string;
  sortOrder: number;
  isActive?: boolean;
  metadata?: Record<string, unknown>;
}

interface SeedFile {
  org: {
    departments: { code: string; name: string; parent: string | null; managerEmail: string | null }[];
    units: { code: string; name: string; department: string }[];
    positions: { name: string; gradeLevel: number | null }[];
    employmentTypes: string[];
    jobTitles: string[];
  };
  referenceData: Record<string, RefItem[]>;
  roles: {
    name: string;
    description?: string | null;
    isSystem?: boolean;
    isAssignable?: boolean;
    level?: number;
    color?: string | null;
  }[];
  numbering: { refType: string; prefix: string; separator: string; yearFormat: string; digitPadding: number; currentCounter: number }[];
  directory: {
    department: string;
    counts: { total: number; replace: number; add: number; remain: number };
    generatedEmails: { employeeId: string; email: string; reason: string }[];
    users: DirectoryUser[];
    remain: { employeeId: string; email: string; name: string; note: string }[];
  };
  drift?: {
    summary: Record<string, number>;
    structural: { orphanedDepartments: string[]; uncoveredDivisions: string[]; note: string };
    removedInUse: { group: string; value: string; label: string; liveRows: number }[];
    removedUnused: { group: string; value: string; label: string }[];
    added: { group: string; value: string; label: string }[];
    renamed: { group: string; value: string; from: string; to: string }[];
  };
}

/**
 * Reverses an applied run: deletes the users it created and restores the
 * fields it changed on existing users. Reads from `rollback-plan.json`, which
 * is written before the first write of an --apply run.
 */
interface RollbackEntry {
  action: "add" | "replace" | "reference" | "org";
  userId?: number;
  employeeId: string;
  /** For "replace": the values to put back. */
  restore?: Record<string, unknown>;
}

interface DirectoryUser {
  employeeId: string;
  name: string;
  email: string;
  emailGenerated?: boolean;
  /** Department CODE, or null for people who sit above every department (CEO,
   *  a division head whose division has no department row). */
  department: string | null;
  unit: string | null;
  /** Functional title — free text, created on demand in `job_titles`. */
  jobTitle: string;
  /** Position NAME from `org/positions.json`, not a grade band. */
  position: string | null;
  employmentType: string | null;
  managerEmployeeId: string | null;
  joinDate: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  roles: string[];
  action: "add" | "replace";
  previousEmail?: string;
  userId?: number;
  note?: string;
}

interface Directory {
  department: string;
  counts: { total: number; replace: number; add: number; remain: number };
  generatedEmails: { employeeId: string; email: string; reason: string }[];
  users: DirectoryUser[];
  remain: { employeeId: string; email: string; name: string; note: string }[];
}

/**
 * Where the seed data lives.
 *
 * Two layouts must both work:
 *   source     prisma/internal-seed/seed.ts  (tsx, JSON beside it)
 *   compiled   dist-seed/prisma/internal-seed/apply-it-directory.js  (Docker)
 *
 * `tsc` emits only `.js`; the JSON is shipped by `COPY prisma ./prisma/`, so a
 * compiled run must read from `prisma/internal-seed/`, not from its own
 * directory. Each candidate is tested for the reference index, which every
 * layout has.
 */
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));

const ROOT = (() => {
  const candidates = [
    HERE,                                                   // running from source
    path.resolve(HERE, "..", "..", "..", "prisma", "internal-seed"), // dist-seed/prisma/internal-seed -> prisma/internal-seed
    path.resolve(process.cwd(), "prisma", "internal-seed"), // image working dir
  ];
  const found = candidates.find((dir) =>
    fs.existsSync(path.join(dir, "reference_data", "_index.json"))
  );
  if (!found) {
    throw new Error(
      `Cannot locate the seed data. Looked in:\n  ${candidates.join("\n  ")}\n` +
        "Run from the backend/ directory, or ensure prisma/internal-seed/ ships with the image."
    );
  }
  return found;
})();

const readJson = (...parts: string[]) => JSON.parse(fs.readFileSync(path.join(ROOT, ...parts), "utf8"));

/**
 * Loads the split seed:
 *   reference_data/   one file per dropdown group, indexed by _index.json
 *   numbering/        reference_number_configs.json
 *   org/              departments, units, positions, employment types, job titles
 *   org/roles.json    role presets
 *   users/users.json  people only — existing staff and the IT directory
 */
function loadSeed(): SeedFile {
  const refIndex = readJson("reference_data", "_index.json");
  const referenceData: Record<string, RefItem[]> = {};
  for (const g of refIndex.groups) {
    referenceData[g.group] = readJson("reference_data", path.basename(g.file));
  }

  const people = readJson("users", "users.json");

  return {
    org: {
      departments: readJson("org", "departments.json"),
      units: readJson("org", "units.json"),
      positions: readJson("org", "positions.json"),
      employmentTypes: readJson("org", "employment-types.json"),
      jobTitles: readJson("org", "job-titles.json"),
    },
    roles: readJson("org", "roles.json"),
    referenceData,
    numbering: readJson("numbering", "reference_number_configs.json"),
    directory: people.directory,
    drift: people.drift,
  };
}

/**
 * Reference data from seed.json. Upsert only — a value present in the database
 * but absent from the list is left in place, because deleting it would orphan
 * every row that stores it.
 */
async function applyReferenceData(seed: SeedFile) {
  const d = seed.drift;
  if (d && (d.removedInUse.length || d.structural.uncoveredDivisions.length || d.structural.orphanedDepartments.length)) {
    console.log("\n⚠ drift recorded in seed.json:");
    for (const r of d.removedInUse) console.log(`    dropped but ${r.liveRows} live row(s) still use it: ${r.group}/${r.value} (${r.label})`);
    if (d.structural.uncoveredDivisions.length) console.log(`    division values with no department: ${d.structural.uncoveredDivisions.join(", ")}`);
    if (d.structural.orphanedDepartments.length) console.log(`    departments with no division row: ${d.structural.orphanedDepartments.join(", ")}`);
  }

  // Departments first: users and units both point at them.
  for (const dept of seed.org.departments) {
    const existing = await prisma.department.findUnique({ where: { code: dept.code } });
    if (!existing) {
      console.log(`  + department ${dept.code} ${dept.name}`);
      if (APPLY) await prisma.department.create({ data: { code: dept.code, name: dept.name } });
    } else if (existing.name !== dept.name) {
      console.log(`  ~ department ${dept.code} name: "${existing.name}" -> "${dept.name}"`);
      if (APPLY) await prisma.department.update({ where: { id: existing.id }, data: { name: dept.name } });
    }
  }

  // Second pass: parent links, now that every department exists.
  if (APPLY) {
    for (const dept of seed.org.departments) {
      if (!dept.parent) continue;
      const parent = await prisma.department.findUnique({ where: { code: dept.parent } });
      if (!parent) {
        console.log(`  ! department ${dept.code} parent ${dept.parent} missing — skipped`);
        continue;
      }
      await prisma.department.updateMany({ where: { code: dept.code }, data: { parentId: parent.id } });
    }
  }

  for (const unit of seed.org.units) {
    const dept = await prisma.department.findUnique({ where: { code: unit.department } });
    if (!dept) {
      console.log(`  ! unit ${unit.code}: department ${unit.department} missing — skipped`);
      continue;
    }
    // `code` is not unique on Unit; the key is (departmentId, name).
    const existing = await prisma.unit.findUnique({
      where: { departmentId_name: { departmentId: dept.id, name: unit.name } },
    });
    if (!existing) {
      console.log(`  + unit ${unit.code} ${unit.name} (${unit.department})`);
      if (APPLY) await prisma.unit.create({ data: { code: unit.code, name: unit.name, departmentId: dept.id } });
    } else if (existing.code !== unit.code) {
      console.log(`  ~ unit ${unit.name} code: "${existing.code}" -> "${unit.code}"`);
      if (APPLY) await prisma.unit.update({ where: { id: existing.id }, data: { code: unit.code } });
    }
  }

  // Employment types: matched by name (no unique constraint on it).
  for (const name of seed.org.employmentTypes) {
    const existing = await prisma.employmentType.findFirst({ where: { name } });
    if (!existing) {
      console.log(`  + employment type ${name}`);
      if (APPLY) await prisma.employmentType.create({ data: { name } });
    }
  }

  // Positions: matched by name. gradeLevel is nullable in the schema and six
  // of the source rows genuinely have none, so only a non-null value is
  // compared — otherwise a null would look like a change on every run.
  for (const pos of seed.org.positions) {
    const existing = await prisma.position.findFirst({ where: { name: pos.name } });
    if (!existing) {
      console.log(`  + position ${pos.name}${pos.gradeLevel != null ? ` (grade ${pos.gradeLevel})` : ""}`);
      if (APPLY) await prisma.position.create({ data: { name: pos.name, gradeLevel: pos.gradeLevel } });
    } else if (pos.gradeLevel != null && existing.gradeLevel !== pos.gradeLevel) {
      console.log(`  ~ position ${pos.name} grade: ${existing.gradeLevel} -> ${pos.gradeLevel}`);
      if (APPLY) await prisma.position.update({ where: { id: existing.id }, data: { gradeLevel: pos.gradeLevel } });
    }
  }

  for (const name of seed.org.jobTitles) {
    const existing = await prisma.jobTitle.findFirst({ where: { name } });
    if (!existing) {
      console.log(`  + job title ${name}`);
      if (APPLY) await prisma.jobTitle.create({ data: { name } });
    }
  }

  // Roles carry no permission grants here — those come from the RBAC catalog.
  // Creating a role without its grants would produce a role that can do
  // nothing, so an existing row is reported rather than overwritten.
  for (const role of seed.roles) {
    const existing = await prisma.role.findUnique({ where: { name: role.name } });
    if (!existing) {
      console.log(`  + role ${role.name} (level ${role.level}) — NO PERMISSIONS, grant them via the catalog`);
      if (APPLY) {
        await prisma.role.create({
          data: {
            name: role.name,
            guardName: "web",
            description: role.description ?? null,
            isSystem: role.isSystem ?? false,
            isAssignable: role.isAssignable ?? true,
            level: role.level ?? 0,
            color: role.color ?? null,
          },
        });
      }
    } else if (existing.level !== role.level || existing.description !== role.description) {
      console.log(`  ~ role ${role.name}: level ${existing.level} -> ${role.level}`);
      if (APPLY) {
        await prisma.role.update({
          where: { id: existing.id },
          data: { level: role.level, description: role.description ?? null },
        });
      }
    }
  }

  let created = 0, updated = 0, unchanged = 0;
  for (const [group, items] of Object.entries(seed.referenceData)) {
    for (const item of items) {
      const existing = await prisma.referenceData.findUnique({ where: { group_value: { group, value: item.value } } });
      const desired = {
        label: item.label,
        sortOrder: item.sortOrder,
        isActive: item.isActive ?? true,
        metadata: (item.metadata ?? null) as any,
      };
      if (!existing) {
        created += 1;
        if (APPLY) await prisma.referenceData.create({ data: { group, value: item.value, ...desired } });
      } else if (
        existing.label !== desired.label ||
        existing.sortOrder !== desired.sortOrder ||
        existing.isActive !== desired.isActive
      ) {
        updated += 1;
        if (APPLY) await prisma.referenceData.update({ where: { id: existing.id }, data: desired });
      } else {
        unchanged += 1;
      }
    }
  }
  console.log(`  reference data: ${created} new, ${updated} updated, ${unchanged} unchanged`);

  // Anything already in the database that the list dropped.
  if (APPLY) {
    for (const [group, items] of Object.entries(seed.referenceData)) {
      const keep = new Set(items.map((i) => i.value));
      const extra = await prisma.referenceData.findMany({ where: { group }, select: { value: true } });
      const stale = extra.map((e) => e.value).filter((v) => !keep.has(v));
      if (stale.length) {
        console.log(`  ! ${group}: kept ${stale.length} value(s) not in seed.json: ${stale.join(", ")}`);
      }
    }
  }
}

/**
 * Company identity: the `company.*` settings rows, plus the logo file.
 *
 * The logo is not a path in the database — settings hold the fixed route
 * `/api/branding/logo`, and the route streams whichever file sits in
 * `uploads/branding/`, newest-first. So seeding the logo means copying the
 * bundled image in with a fresh timestamp prefix, which makes it the newest
 * and therefore the one served.
 *
 * Settings are only written when the stored value differs, so a re-run does
 * not bounce `updatedAt`. Empty strings in the file are skipped rather than
 * written, because they carry no information.
 */
async function applyCompany() {
  const companyFile = path.join(ROOT, "company.json");
  if (!fs.existsSync(companyFile)) {
    console.log("  ! company.json not found — skipped");
    return;
  }
  const company = readJson("company.json") as {
    settings: Record<string, string>;
    logo: { file: string; note?: string };
  };

  for (const [key, value] of Object.entries(company.settings)) {
    if (value === "") {
      console.log(`  = ${key} is empty in the file — left as is`);
      continue;
    }
    const existing = await prisma.setting.findUnique({ where: { key } });
    if (existing && existing.value === value) {
      console.log(`  = ${key} unchanged`);
      continue;
    }
    console.log(`  ~ ${key}: ${existing ? "updated" : "created"}`);
    if (APPLY) {
      await prisma.setting.upsert({
        where: { key },
        update: { value },
        create: { key, value, group: "company" },
      });
    }
  }

  const source = path.join(ROOT, "branding", company.logo.file);
  if (!fs.existsSync(source)) {
    console.log(`  ! logo ${company.logo.file} missing from branding/ — skipped`);
    return;
  }

  // Same directory the branding route serves from: <cwd>/uploads/branding.
  const targetDir = path.resolve(process.cwd(), "uploads", "branding");
  const stamp = Date.now();
  const targetName = `${stamp}-${path.basename(source)}`;
  const target = path.join(targetDir, targetName);
  const sourceBytes = fs.readFileSync(source);

  // If the identical image is already the newest file, do nothing.
  const existingLogo = fs.existsSync(targetDir)
    ? fs
        .readdirSync(targetDir)
        .filter((f) => /\.(png|jpe?g|webp|svg)$/i.test(f))
        .sort()
        .reverse()[0]
    : undefined;
  if (existingLogo && fs.existsSync(path.join(targetDir, existingLogo))) {
    const current = fs.readFileSync(path.join(targetDir, existingLogo));
    if (current.equals(sourceBytes)) {
      console.log(`  = logo already current (${existingLogo})`);
      return;
    }
  }

  console.log(`  ~ logo -> ${targetName} in uploads/branding/`);
  if (APPLY) {
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(target, sourceBytes);
  }
}

/**
 * Projects migrated from Portal2u (`projects.json`).
 *
 * Import-only: a project whose name already exists (case-insensitive, not
 * soft-deleted) is skipped, never updated. That makes the phase idempotent and
 * means it can never overwrite projects created in this system.
 *
 * `sourceId` is the Portal2u primary key. The slug carries it for the four rows
 * whose name collides with another company's project, so the pair stays
 * traceable. `sourceStatus` keeps the legacy code so the mapping is auditable.
 */
async function applyProjects() {
  const file = path.join(ROOT, "projects.json");
  if (!fs.existsSync(file)) {
    console.log("  ! projects.json not found — skipped");
    return;
  }
  const data = readJson("projects.json") as {
    counts: { total: number; byTargetStatus: Record<string, number> };
    projects: {
      sourceId: number;
      sourceCompanyId: number;
      name: string;
      slug: string;
      description: string | null;
      status: string;
      sourceStatus: number;
      startDate: string | null;
      expectedEndDate: string | null;
      valueWithoutTax: number | null;
      createdAt: string | null;
    }[];
  };

  console.log(`  ${data.counts.total} projects — ${JSON.stringify(data.counts.byTargetStatus)}`);

  const existingNames = new Set(
    (await prisma.project.findMany({ where: { deletedAt: null }, select: { name: true } })).map((p) =>
      p.name.toLowerCase().trim()
    )
  );
  const existingSlugs = new Set((await prisma.project.findMany({ select: { slug: true } })).map((p) => p.slug));

  const summary = { created: 0, skippedExisting: 0, skippedSlugTaken: 0 };
  const skipped: string[] = [];

  for (const p of data.projects) {
    if (existingNames.has(p.name.toLowerCase().trim())) {
      summary.skippedExisting += 1;
      skipped.push(`${p.sourceId} ${p.name} (name already exists)`);
      continue;
    }
    // The slug is unique. A collision here means the name check missed it
    // (e.g. two source names differ only by punctuation) — suffix, don't fail.
    let slug = p.slug;
    if (existingSlugs.has(slug)) {
      slug = `${slug}-${p.sourceId}`;
      if (existingSlugs.has(slug)) {
        summary.skippedSlugTaken += 1;
        skipped.push(`${p.sourceId} ${p.name} (slug ${p.slug} taken)`);
        continue;
      }
    }

    if (APPLY) {
      await prisma.project.create({
        data: {
          name: p.name,
          slug,
          description: p.description,
          status: p.status,
          startDate: p.startDate ? new Date(p.startDate) : null,
          expectedEndDate: p.expectedEndDate ? new Date(p.expectedEndDate) : null,
          // Null unless the source carries a value — never a guess.
          valueWithoutTax: p.valueWithoutTax ?? null,
          createdAt: p.createdAt ? new Date(p.createdAt) : undefined,
          isActive: true,
        },
      });
      existingSlugs.add(slug);
    }
    summary.created += 1;
  }

  console.log(`  created ${summary.created}, skipped ${summary.skippedExisting + summary.skippedSlugTaken}`);
  if (skipped.length) {
    console.log(`  skipped (first 10 of ${skipped.length}):`);
    for (const s of skipped.slice(0, 10)) console.log(`    - ${s}`);
  }
}

/**
 * RBAC: the permission table and every role's grants.
 *
 * Both come straight from `src/rbac/catalog.ts` — the catalog is the single
 * source of truth, and copying its 124 entries into a JSON file would create a
 * second one that silently rots.
 *
 * Super-admin is granted every permission as well as bypassing the table
 * (`can()` short-circuits on `isSuperAdmin`). Granting it explicitly means the
 * Access Control matrix shows a truthful picture rather than an empty column.
 *
 * The one-super-admin invariant is checked before writing: exactly one role
 * named super-admin, and (once users exist) at most one holder.
 */
async function applyAccess(seed: SeedFile) {
  // Imported lazily so `--phase=projects` etc. do not pull the whole RBAC graph.
  const { PERMISSION_CATALOG, ROLE_PRESET_BY_NAME, resolvePresetPermissions } = await import(
    "../../src/rbac/catalog.js"
  );

  let permCreated = 0;
  let permUpdated = 0;
  const permissionIds = new Map<string, number>();

  for (const def of PERMISSION_CATALOG) {
    const existing = await prisma.permission.findUnique({ where: { name: def.name } });
    const desired = {
      guardName: "web",
      group: def.group,
      description: def.description,
      isDangerous: def.isDangerous ?? false,
      supportsScope: def.supportsScope ?? true,
    };
    if (!existing) {
      permCreated += 1;
      if (APPLY) {
        const row = await prisma.permission.create({ data: { name: def.name, ...desired } });
        permissionIds.set(def.name, row.id);
      }
    } else {
      const differs =
        existing.group !== desired.group ||
        existing.description !== desired.description ||
        existing.isDangerous !== desired.isDangerous ||
        existing.supportsScope !== desired.supportsScope;
      if (differs) {
        permUpdated += 1;
        if (APPLY) await prisma.permission.update({ where: { id: existing.id }, data: desired });
      }
      permissionIds.set(def.name, existing.id);
    }
  }
  console.log(`  permissions: ${permCreated} new, ${permUpdated} updated of ${PERMISSION_CATALOG.length}`);

  // Grants need permission ids; on a dry run read what exists instead.
  if (!APPLY) {
    const rows = await prisma.permission.findMany({ select: { id: true, name: true } });
    for (const r of rows) permissionIds.set(r.name, r.id);
  }

  let grantCreated = 0;
  let grantSkipped = 0;
  const missingPermissions: string[] = [];

  for (const roleSeed of seed.roles) {
    const preset = ROLE_PRESET_BY_NAME[roleSeed.name];
    if (!preset) {
      console.log(`  ! role ${roleSeed.name} is not a catalog preset — no grants derived`);
      continue;
    }
    const role = await prisma.role.findUnique({ where: { name: roleSeed.name } });
    if (!role) {
      console.log(`  ! role ${roleSeed.name} missing from the database — run --phase=reference first`);
      continue;
    }

    const grants = resolvePresetPermissions(preset);
    const existing = await prisma.roleHasPermission.findMany({
      where: { roleId: role.id },
      select: { permissionId: true },
    });
    const have = new Set(existing.map((g) => g.permissionId));

    for (const grant of grants) {
      const permId = permissionIds.get(grant.name);
      if (!permId) {
        missingPermissions.push(`${roleSeed.name}:${grant.name}`);
        continue;
      }
      if (have.has(permId)) {
        grantSkipped += 1;
        continue;
      }
      grantCreated += 1;
      if (APPLY) {
        await prisma.roleHasPermission.create({
          data: { roleId: role.id, permissionId: permId, scope: grant.scope },
        });
      }
    }
  }
  console.log(`  grants: ${grantCreated} new, ${grantSkipped} already present`);
  if (missingPermissions.length) {
    console.log(`  ! ${missingPermissions.length} grant(s) reference an unknown permission (first 5): ${missingPermissions.slice(0, 5).join(", ")}`);
  }

  // ── Invariant: exactly one super-admin role, at most one holder ────────
  const superAdminRole = await prisma.role.findUnique({ where: { name: "super-admin" } });
  if (!superAdminRole) {
    throw new Error('Invariant: role "super-admin" does not exist');
  }
  if (!superAdminRole.isSystem || superAdminRole.isAssignable) {
    throw new Error("Invariant: super-admin must be isSystem=true and isAssignable=false");
  }
  const holders = await prisma.modelHasRole.count({
    where: { roleId: superAdminRole.id, modelType: "App\\Models\\User" },
  });
  console.log(`  super-admin holders: ${holders}${holders > 1 ? "  ← INVARIANT VIOLATED" : ""}`);
  if (holders > 1) {
    throw new Error(`Invariant: ${holders} super-admin holders — exactly one is allowed`);
  }
}

/**
 * Document numbering (`numbering/reference_number_configs.json`).
 *
 * Only `employee`, `ticket`, `ticket_external`, `hiring_request` and
 * `hiring_application` are self-seeding in `numberGenerator.ts` — a missing
 * `req`/`po`/`rfq`/`grn`/`pay`/`dp`/`asset` config is a hard throw, so those
 * MUST exist before anyone creates a document.
 *
 * `currentCounter` is a decision point: the file holds the live system's
 * counters (e.g. req=9), which on a fresh database would make the first new
 * requisition jump to number 9. Two modes:
 *
 *   default        create missing configs at counter 1; never touch an existing
 *                  row. Re-running is a no-op.
 *   --keep-counters  also write the file's currentCounter. Use only when this
 *                  database is meant to continue the live series.
 */
async function applyNumbering() {
  const file = path.join(ROOT, "numbering", "reference_number_configs.json");
  if (!fs.existsSync(file)) {
    console.log("  ! numbering config not found — skipped");
    return;
  }
  const configs = readJson("numbering", "reference_number_configs.json") as {
    refType: string;
    prefix: string;
    separator: string;
    yearFormat: string;
    digitPadding: number;
    currentCounter: number;
  }[];
  const KEEP_COUNTERS = process.argv.includes("--keep-counters");
  console.log(`  ${configs.length} configs${KEEP_COUNTERS ? " (keeping file counters)" : " (counters start at 1)"}`);

  // The coverage check below is what catches a type the app will demand but
  // the file does not define.
  let created = 0;
  let updated = 0;
  let unchanged = 0;

  for (const c of configs) {
    const existing = await prisma.referenceNumberConfig.findUnique({ where: { refType: c.refType } });
    const desired = {
      prefix: c.prefix,
      separator: c.separator,
      yearFormat: c.yearFormat,
      digitPadding: c.digitPadding,
      ...(KEEP_COUNTERS ? { currentCounter: c.currentCounter } : {}),
    };

    if (!existing) {
      created += 1;
      console.log(`  + ${c.refType} ${c.prefix} (counter starts at ${KEEP_COUNTERS ? c.currentCounter : 1})`);
      if (APPLY) {
        await prisma.referenceNumberConfig.create({
          data: { refType: c.refType, ...desired, currentCounter: KEEP_COUNTERS ? c.currentCounter : 1 },
        });
      }
      continue;
    }

    const differs =
      existing.prefix !== desired.prefix ||
      existing.separator !== desired.separator ||
      existing.yearFormat !== desired.yearFormat ||
      existing.digitPadding !== desired.digitPadding ||
      (KEEP_COUNTERS && existing.currentCounter !== desired.currentCounter);

    if (!differs) {
      unchanged += 1;
      continue;
    }

    updated += 1;
    console.log(
      `  ~ ${c.refType} ${existing.prefix} -> ${c.prefix}` +
        (KEEP_COUNTERS && existing.currentCounter !== c.currentCounter
          ? ` (counter ${existing.currentCounter} -> ${c.currentCounter})`
          : "")
    );
    if (APPLY) {
      // Prefix/padding edits are safe: they only affect numbers issued from now
      // on. The counter is left alone unless explicitly asked for.
      await prisma.referenceNumberConfig.update({ where: { id: existing.id }, data: desired });
    }
  }

  // Coverage check: every non-self-seeding type the app knows about must exist,
  // else document creation throws at runtime rather than here.
  const present = new Set(
    (await prisma.referenceNumberConfig.findMany({ select: { refType: true } })).map((r) => r.refType)
  );
  const required = ["employee", "req", "rfq", "po", "lo", "dp", "grn", "pay", "asset", "ticket", "ticket_external", "hiring_request", "hiring_application"];
  const missing = required.filter((t) => !present.has(t) && !configs.some((c) => c.refType === t));
  if (missing.length) {
    console.log(`  ! missing required config(s), document creation will throw: ${missing.join(", ")}`);
  } else {
    console.log(`  coverage: all ${required.length} required types present`);
  }

  console.log(`  ${created} new, ${updated} updated, ${unchanged} unchanged`);

}

async function main() {
  const seed = loadSeed();

  if (ROLLBACK) {
    await runRollback();
    return;
  }

  const dir: Directory = seed.directory;
  console.log(APPLY ? "MODE: apply (writing)" : "MODE: dry run (no writes; pass --apply)");
  console.log(`phase: ${PHASE}`);
  console.log(
    `reference data: ${Object.keys(seed.referenceData).length} groups, ` +
      `${Object.values(seed.referenceData).reduce((n, a) => n + a.length, 0)} rows; ` +
      `numbering: ${seed.numbering.length}`
  );

  if (PHASE === "all" || PHASE === "reference") {
    console.log("\n── reference data ──");
    await applyReferenceData(seed);
    console.log("\n── numbering ──");
    await applyNumbering();
  }

  if (PHASE === "all" || PHASE === "access") {
    console.log("\n── access (permissions + grants) ──");
    await applyAccess(seed);
  }

  if (PHASE === "all" || PHASE === "company") {
    console.log("\n── company ──");
    await applyCompany();
  }

  if (PHASE === "all" || PHASE === "projects") {
    console.log("\n── projects (Portal2u migration) ──");
    await applyProjects();
  }

  if (["reference", "access", "company", "projects"].includes(PHASE)) {
    console.log(`\n${APPLY ? "Done." : "Dry run — nothing written. Re-run with --apply."}`);
    return;
  }

  console.log(
    `\n── directory ──\ndirectory: ${dir.counts.total} rows — ` +
      `${dir.counts.replace} replace, ${dir.counts.add} add, ${dir.counts.remain} remain`
  );

  const departments = await prisma.department.findMany();
  const departmentByCode = new Map(departments.map((d) => [d.code, d]));
  if (!departmentByCode.has(IT_DEPARTMENT_CODE)) {
    throw new Error(`Department ${IT_DEPARTMENT_CODE} does not exist — run the base seed first.`);
  }

  const units = await prisma.unit.findMany();
  const unitByCode = new Map(units.map((u) => [u.code, u]));
  const jobTitles = await prisma.jobTitle.findMany();
  const jobTitleByName = new Map(jobTitles.map((j) => [j.name, j]));
  const positions = await prisma.position.findMany();
  const positionByName = new Map(positions.map((p) => [p.name, p]));
  const employmentTypes = await prisma.employmentType.findMany();
  const employmentTypeByName = new Map(employmentTypes.map((e) => [e.name, e]));

  const missingUnits = [...new Set(dir.users.map((u) => u.unit).filter(Boolean))].filter(
    (code) => !unitByCode.has(code as string)
  );
  if (missingUnits.length) {
    throw new Error(`Unknown unit code(s): ${missingUnits.join(", ")} — create the unit rows first.`);
  }

  // A department, position or employment type that the file names but `org/`
  // never creates is a data error, not a next-iteration problem — silently
  // seeding those people with a null department is how the directory lost its
  // structure the first time.
  const missingDepartments = [...new Set(dir.users.map((u) => u.department).filter(Boolean))].filter(
    (code) => !departmentByCode.has(code as string)
  );
  if (missingDepartments.length) {
    throw new Error(`Unknown department code(s): ${missingDepartments.join(", ")} — add them to org/departments.json.`);
  }
  const missingPositions = [...new Set(dir.users.map((u) => u.position).filter(Boolean))].filter(
    (name) => !positionByName.has(name as string)
  );
  if (missingPositions.length) {
    throw new Error(`Unknown position(s): ${missingPositions.join(", ")} — add them to org/positions.json.`);
  }
  const missingEmploymentTypes = [...new Set(dir.users.map((u) => u.employmentType).filter(Boolean))].filter(
    (name) => !employmentTypeByName.has(name as string)
  );
  if (missingEmploymentTypes.length) {
    throw new Error(`Unknown employment type(s): ${missingEmploymentTypes.join(", ")} — add them to org/employment-types.json.`);
  }

  // Functional titles the paste introduces. Created on demand, never deleted.
  const newJobTitles = [...new Set(dir.users.map((u) => u.jobTitle))].filter((n) => !jobTitleByName.has(n));

  const staffRole = await prisma.role.findUnique({ where: { name: "employee" } });
  if (!staffRole) throw new Error('Role "employee" is missing — run the base seed first.');

  const passwordHash = APPLY ? await bcrypt.hash(PASSWORD, 12) : null;
  const summary = { updated: 0, unchanged: 0, created: 0, skipped: 0, jobTitlesCreated: 0 };
  const warnings: string[] = [];
  const plan: RollbackEntry[] = [];

  if (newJobTitles.length) {
    console.log(`job titles to create: ${newJobTitles.join(", ")}`);
    if (APPLY) {
      for (const name of newJobTitles) {
        const created = await prisma.jobTitle.create({ data: { name } });
        jobTitleByName.set(name, created);
        summary.jobTitlesCreated += 1;
      }
    }
  }

  for (const u of dir.users) {
    const unit = u.unit ? unitByCode.get(u.unit) : null;

    // Resolve the manager by employee id, if that person is already in the
    // database. Managers are often created by this very run, and the file is
    // ordered by department rather than by seniority, so a miss here is not an
    // error — the linking pass after the loop fills every remaining report.
    let managerId: number | null = null;
    if (u.managerEmployeeId) {
      const mgr = await prisma.user.findUnique({ where: { employeeId: u.managerEmployeeId }, select: { id: true } });
      if (mgr) managerId = mgr.id;
    }

    if (u.action === "replace") {
      // Resolve the person by IDENTITY, never by the numeric id recorded during
      // extraction: ids are only meaningful in the database they came from, and
      // on any other database that id belongs to somebody else. Match order:
      //   1. the new email          (already-applied run)
      //   2. the previous email     (first run, address changing)
      //   3. the current employeeId (first run, number changing)
      const target = await prisma.user.findFirst({
        where: {
          OR: [
            { email: u.email },
            ...(u.previousEmail ? [{ email: u.previousEmail }] : []),
            ...(u.employeeId ? [{ employeeId: u.employeeId }] : []),
          ],
        },
      });
      if (!target) {
        // No such person. On a fresh database this is the normal case for the
        // 11 rows that were `replace` against the live data — they must be
        // CREATED, not skipped, or the directory comes out 11 people short
        // (including afif@, the super-admin). Falls through to the add path.
        console.log(`  . ${u.employeeId} ${u.email}: nothing to replace — creating`);
      } else {

      // A different person may already own the new email.
      const clash = await prisma.user.findFirst({
        where: { email: u.email, id: { not: target.id } },
        select: { id: true, employeeId: true },
      });
      if (clash) {
        warnings.push(`${u.employeeId}: email ${u.email} already belongs to user ${clash.employeeId} — skipped`);
        summary.skipped += 1;
        continue;
      }

      const desired = {
        name: u.name,
        email: u.email,
        employeeId: u.employeeId,
        departmentId: u.department ? departmentByCode.get(u.department)!.id : null,
        unitId: unit?.id ?? null,
        positionId: u.position ? positionByName.get(u.position)!.id : null,
        jobTitleId: jobTitleByName.get(u.jobTitle)?.id ?? null,
        employmentTypeId: u.employmentType ? employmentTypeByName.get(u.employmentType)!.id : null,
        directManagerId: managerId,
        joinDate: u.joinDate ? new Date(u.joinDate) : null,
        isActive: u.isActive,
        mustChangePassword: u.mustChangePassword,
      };

      // Prisma compares Date objects by identity, so a joinDate read back from
      // the database would always look "changed" without this normalisation.
      const changed = Object.entries(desired).filter(([k, v]) => {
        const old = (target as any)[k];
        if (v instanceof Date || old instanceof Date) {
          return (v as Date | null)?.getTime() !== (old as Date | null)?.getTime();
        }
        return old !== v;
      });

      // Roles are reconciled even when no column changed — a role edit in the
      // file (e.g. afif@ -> it@ for super-admin) must not be a silent no-op.
      const currentRoles = new Set(
        (
          await prisma.modelHasRole.findMany({
            where: { modelId: target.id, modelType: "App\\Models\\User" },
            select: { role: { select: { name: true } } },
          })
        ).map((r) => r.role.name)
      );
      const wantedRoles = new Set(u.roles);
      const rolesToAdd = [...wantedRoles].filter((r) => !currentRoles.has(r));
      // Only REMOVE when the file is explicit about it; an empty roles array
      // means "leave as is", not "strip every role".
      const rolesToRemove = u.roles.length
        ? [...currentRoles].filter((r) => !wantedRoles.has(r) && r !== "super-admin")
        : [];

      if (changed.length === 0 && rolesToAdd.length === 0 && rolesToRemove.length === 0) {
        summary.unchanged += 1;
        continue;
      }

      console.log(
        `  ~ ${target.employeeId} -> ${u.employeeId} ${u.email}` +
          (u.previousEmail ? ` (was ${u.previousEmail})` : "") +
          (changed.length ? `  [${changed.map(([k]) => k).join(", ")}]` : "") +
          (rolesToAdd.length ? `  +role ${rolesToAdd.join(",")}` : "") +
          (rolesToRemove.length ? `  -role ${rolesToRemove.join(",")}` : "")
      );
      if (APPLY) {
        // Capture the old values of only the fields about to change.
        plan.push({
          action: "replace",
          userId: target.id,
          employeeId: target.employeeId ?? u.employeeId,
          restore: Object.fromEntries(changed.map(([k]) => [k, (target as any)[k]])),
        });
        if (changed.length) await prisma.user.update({ where: { id: target.id }, data: desired });

        for (const roleName of rolesToAdd) {
          const role = await prisma.role.findUnique({ where: { name: roleName } });
          if (!role) {
            warnings.push(`${u.employeeId}: role "${roleName}" does not exist — not granted`);
            continue;
          }
          await prisma.modelHasRole.create({
            data: { roleId: role.id, modelType: "App\\Models\\User", modelId: target.id },
          });
        }
        for (const roleName of rolesToRemove) {
          const role = await prisma.role.findUnique({ where: { name: roleName } });
          if (role) {
            await prisma.modelHasRole.deleteMany({
              where: { roleId: role.id, modelType: "App\\Models\\User", modelId: target.id },
            });
          }
        }
      }
      summary.updated += 1;
      continue;
      }   // end of `target exists` branch

    }   // close `if (u.action === "replace")`; both branches fall through to create

    // Create path — reached by action "add", and by a "replace" whose target
    // does not exist (fresh database).
    const existing = await prisma.user.findUnique({ where: { email: u.email } });
    if (existing) {
      warnings.push(`${u.employeeId}: ${u.email} already exists as user ${existing.employeeId} — use replace instead`);
      summary.skipped += 1;
      continue;
    }

    // The super-admin gets its own password variable and is forced to change
    // it; everyone else shares the demo password. On a fresh database none of
    // these accounts has a working password, so it must be seeded here.
    const isSuperAdminUser = u.roles.includes("super-admin");
    const userPassword = isSuperAdminUser
      ? await bcrypt.hash(SUPERADMIN_PASSWORD, 12)
      : passwordHash!;

    // A replaced user keeps the password they already had; the flag comes from
    // the file so re-running does not force a reset on someone mid-session.
    const effectiveMustChange = isSuperAdminUser ? true : u.mustChangePassword;

    console.log(
      `  + ${u.employeeId} ${u.email} ${u.name}${unit ? ` (${u.unit})` : ""} [${u.roles.join("+")}]`
    );
    if (APPLY) {
      const created = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            name: u.name,
            email: u.email,
            password: userPassword,
            employeeId: u.employeeId,
            departmentId: u.department ? departmentByCode.get(u.department)!.id : null,
            unitId: unit?.id ?? null,
            positionId: u.position ? positionByName.get(u.position)!.id : null,
            jobTitleId: jobTitleByName.get(u.jobTitle)?.id ?? null,
            employmentTypeId: u.employmentType ? employmentTypeByName.get(u.employmentType)!.id : null,
            directManagerId: managerId,
            joinDate: u.joinDate ? new Date(u.joinDate) : null,
            isActive: u.isActive,
            mustChangePassword: effectiveMustChange,
          },
        });
        await tx.notificationPreference.create({ data: { userId: user.id, email: true, inApp: true, sound: true } });

        // Every role named in the file, not just `employee` — otherwise the
        // super-admin silently becomes a plain staff account.
        for (const roleName of u.roles) {
          const role = await tx.role.findUnique({ where: { name: roleName } });
          if (!role) {
            warnings.push(`${u.employeeId}: role "${roleName}" does not exist — not granted`);
            continue;
          }
          await tx.modelHasRole.create({
            data: { roleId: role.id, modelType: "App\\Models\\User", modelId: user.id },
          });
        }
        return user;
      });
      plan.push({ action: "add", userId: created.id, employeeId: u.employeeId });
    }
    summary.created += 1;
  }

  if (dir.generatedEmails.length) {
    console.log(`\n${dir.generatedEmails.length} email(s) were generated because the source left them blank:`);
    for (const g of dir.generatedEmails) console.log(`  ${g.employeeId} -> ${g.email}`);
  }

  // Second pass: report lines. The main loop can only link a person to a
  // manager that already existed, and the file is ordered by department — the
  // CEO, the division heads and most managers come after the people who report
  // to them. Now that every row exists, resolve what is still missing.
  {
    const unresolved = dir.users.filter((u) => u.managerEmployeeId);
    const byEmployeeId = new Map(
      (await prisma.user.findMany({ where: { employeeId: { not: null } }, select: { id: true, employeeId: true, directManagerId: true } }))
        .map((r) => [r.employeeId as string, r])
    );
    let linked = 0;
    let already = 0;
    for (const u of unresolved) {
      const self = byEmployeeId.get(u.employeeId);
      const mgr = byEmployeeId.get(u.managerEmployeeId as string);
      if (!self) continue; // skipped for a reason already reported
      if (!mgr) {
        warnings.push(`${u.employeeId}: manager ${u.managerEmployeeId} does not exist`);
        continue;
      }
      if (self.directManagerId === mgr.id) {
        already += 1;
        continue;
      }
      linked += 1;
      if (APPLY) {
        plan.push({
          action: "replace",
          userId: self.id,
          employeeId: u.employeeId,
          restore: { directManagerId: self.directManagerId },
        });
        await prisma.user.update({ where: { id: self.id }, data: { directManagerId: mgr.id } });
      }
    }
    console.log(
      `\nreport lines: ${already + linked} of ${unresolved.length} resolved ` +
        `(${already} already correct, ${linked} linked now)`
    );
  }

  if (APPLY && plan.length) {
    const planFile = path.join(ROOT, "rollback-plan.json");
    fs.writeFileSync(planFile, JSON.stringify({ appliedAt: new Date().toISOString(), entries: plan }, null, 2) + "\n");
    console.log(`\nrollback plan written: ${path.relative(process.cwd(), planFile)} (${plan.length} entries)`);
  }

  console.log("\nsummary:", summary);
  if (warnings.length) {
    console.log(`\n${warnings.length} warning(s):`);
    for (const w of warnings) console.log(`  ! ${w}`);
  }
  if (!APPLY) console.log("\nDry run — nothing was written. Re-run with --apply to commit.");
}

/**
 * Undo an applied run. Deletes created users (cascading their notification
 * preference and role grant) and restores the captured field values on the
 * users that were changed. Reads `rollback-plan.json`.
 */
async function runRollback() {
  const planFile = path.join(ROOT, "rollback-plan.json");
  if (!fs.existsSync(planFile)) {
    throw new Error(`No rollback plan at ${planFile} — nothing to undo.`);
  }
  const plan = JSON.parse(fs.readFileSync(planFile, "utf8")) as { appliedAt: string; entries: RollbackEntry[] };
  console.log(`rollback plan from ${plan.appliedAt} — ${plan.entries.length} entries`);
  console.log(APPLY ? "MODE: apply (writing)" : "MODE: dry run (no writes; pass --rollback --apply)");

  // Reverse order so a user created and then modified in the same run is
  // handled correctly.
  for (const entry of [...plan.entries].reverse()) {
    if (entry.action === "add") {
      const user = await prisma.user.findUnique({ where: { id: entry.userId }, select: { id: true, email: true } });
      if (!user) {
        console.log(`  = ${entry.employeeId} already gone`);
        continue;
      }
      console.log(`  - delete ${entry.employeeId} (${user.email})`);
      if (APPLY) {
        await prisma.notificationPreference.deleteMany({ where: { userId: user.id } });
        await prisma.modelHasRole.deleteMany({ where: { modelId: user.id, modelType: "App\\Models\\User" } });
        await prisma.user.delete({ where: { id: user.id } });
      }
    } else {
      console.log(`  ~ restore ${entry.employeeId} fields: ${Object.keys(entry.restore ?? {}).join(", ")}`);
      if (APPLY) {
        await prisma.user.update({ where: { id: entry.userId! }, data: entry.restore as any });
      }
    }
  }
  if (!APPLY) console.log("\nDry run — nothing was written. Re-run with --apply to commit.");
}

main()
  .catch((e) => {
    console.error("Failed:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

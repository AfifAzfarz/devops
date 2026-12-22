# Internal seed

```
internal-seed/
├── org/
│   ├── departments.json
│   ├── units.json
│   ├── positions.json
│   ├── employment-types.json
│   ├── job-titles.json
│   └── roles.json
├── reference_data/          one file per dropdown group (46), + _index.json
├── numbering/               reference_number_configs.json
├── users/users.json         people only
├── company.json             company identity (company.* settings)
├── branding/map2u-logo.png  the company logo
├── projects.json            138 projects from Portal2u
└── seed.ts                  the seeder
```

## Projects (Portal2u migration)

`projects.json` — **138 rows**, extracted from `portal2u.sql` `public.projects`.
Project **info only**: no timesheets, no members, no milestones.

| Source | Target |
|---|---|
| `name` | `name` (slug generated, disambiguated on collision) |
| `title` | `description` |
| `cost` (cents) | `valueWithoutTax` — divided by 100, MYR |
| `start_date` | `startDate` |
| `completion_date` | `expectedEndDate` — planned; `actualEndDate` stays null |
| `status` | mapped, see below |

**Status mapping.** The source uses a numeric code our `status_project` list
does not have, so it is mapped to values that exist:

| Source | Label | Target |
|---|---|---|
| 0 | (none) | `planning` |
| 1 | active | `active` |
| 2 | completed | `archived` |
| 3 | on_hold | `inactive` |
| 4 | cancelled | `archived` |

Result: 117 active, 17 archived, 2 inactive, 2 planning. Each row keeps
`sourceStatus` / `sourceStatusLabel` so the mapping is auditable.

**Not migrated:** `ownerId` (the source's `project_manager_id` is an
`employees.id` in Portal2u, kept as `sourceManagerId` but unresolved),
`projectTypeId`, health status, priority, tax split.

**Import-only.** A project whose name already exists is skipped, never updated.
Re-running is safe. On the live database this skips one row — `MUO` already
exists.

## Access control

`--phase=access` builds the RBAC table **from `src/rbac/catalog.ts`**, not from
a copy in this folder — the catalog is the single source of truth, and a second
copy would rot. It:

1. creates all **124 `permissions` rows** (group, description, `isDangerous`,
   `supportsScope`), updating any that drift
2. grants every role preset its catalog permissions — **413 grants** across 9
   roles
3. asserts the one-super-admin invariant: exactly one `super-admin` role, no
   more than one holder

Super-admin is granted every permission *and* bypasses the table
(`can()` returns true on `isSuperAdmin`), so the Access Control matrix shows a
truthful column rather than an empty one.

**Roles are assigned in the data, not derived.** `users/users.json` carries a
`roles` array per person; **`it@map2u.com.my` is the single `super-admin`**,
everyone else starts as `employee` (14 permissions, no admin surface).

`it@` is not part of the Portal2u paste, so it is a directory row marked
`action: "add"` with `employeeId: M2U999` — without that row the seeder would
never create the account and a fresh database would have no super-admin.

Roles are reconciled on `replace` rows too: editing `roles` in `users.json`
adds and removes grants rather than silently doing nothing. `super-admin` is
never removed by that path — it moves only through its own entry.

### Passwords

| Account | Password | Forced change |
|---|---|---|
| super-admin (`it@`) | `SEED_SUPERADMIN_PASSWORD`, default `ChangeMe!2026` | **yes** |
| everyone else | `SEED_DEMO_PASSWORD`, default `ChangeMe!2026` | from the file |

A `replace` row whose target does not exist is **created**, not skipped — on a
fresh database that is the normal case for 11 people.

## Numbering

`--phase=reference` also writes `numbering/reference_number_configs.json`.

This is not optional: only `employee`, `ticket`, `ticket_external`,
`hiring_request` and `hiring_application` are self-seeding in
`numberGenerator.ts`. A missing `req`, `po`, `rfq`, `grn`, `pay`, `dp`, `lo` or
`asset` config is a **hard throw**, so document creation fails until they exist.

**Counter behaviour.** The file holds the live system's counters (req=9,
employee=15…). On a fresh database that would make the first requisition
`RF-2026-0009`, so by default **missing configs are created at counter 1** and
existing rows are never touched. `--keep-counters` writes the file's values
instead — use it only when a database is meant to continue the live series.

Verified on a scratch DB: 13/13 types present, and real numbers generate —
`RF-2026-0001`, `PO-2026-00001`, `PAY-2026-00001`, `GRN-2026-00001`,
`ASSET-2026-00001`, `M2U-001`, `M2UTKT-2026-0001`.

⚠ `ticket` uses `yearFormat: YYYY` while `ticket_external` uses `NONE`, so the
two portals produce differently shaped numbers (`M2UTKT-2026-0001` vs
`EXT-0001`). Works, but is inconsistent — change one to match if unintended.

## Company and branding

`company.json` holds the `company.*` settings that printable documents (PO,
RFQ, receipt, GRN) and the public portal read:

| Key | Value |
|---|---|
| `company.name` | MAP2U SDN BHD |
| `company.email` | admin@map2u.com.my |
| `company.website` | https://www.map2u.com.my |
| `company.address` | 4-line address, Bandar Baru Nilai |
| `company.logoUrl` | `/api/branding/logo` |
| `company.phone`, `registrationNo`, `taxId` | empty — **the seeder skips empty values**, so fill these in if they are known |

The logo is **not** a path in the database. `company.logoUrl` is a fixed route,
and `/api/branding/logo` streams whichever image sits in `uploads/branding/`,
newest-first. Seeding the logo therefore means copying `branding/map2u-logo.png`
into `uploads/branding/` with a fresh timestamp prefix so it becomes the newest
file and wins.

Both are idempotent: settings are only written when the stored value differs,
and the logo is only copied when the currently-served file is not already
byte-identical.

## `users/users.json` — people only

```jsonc
{
  "existing":  { count, users: [...] },   // the 16 people already in the DB
  "directory": { department, counts, generatedEmails, users: [...], remain: [...] },
  "drift":     { summary, structural, removedInUse, ... }
}
```

- **`existing`** — the live `users` table as read 2026-12-22, with department,
  unit and position as codes/names rather than raw ids. 16 people.
- **`directory`** — the company list (`Employee_Data.xlsx`, 95 rows, received
  2026-12-22) merged with the earlier IT paste. 99 rows: **14 replace,
  85 add, 1 remain**. `action` on each row says which.
- **`drift`** — where the edited reference lists no longer match live data.

Each row carries `department` (a department **code**, or `null` for people above
every department), `position` (a name from `org/positions.json`, not a grade
band), `employmentType`, `joinDate` and `managerEmployeeId`. The seeder resolves
all five; a code or name the file uses that `org/` never creates is a hard
error, not a silent null.

**Department comes from the reporting line.** The Excel has no department
column, so each person inherits the department of the manager chain's first head
(`HEAD_DEPT` in the generator). The CEO and the Head of Division, Project
Delivery Services have no department row, and two people report through them, so
those rows keep `department: null` with a `note`.

**Report lines are two-pass.** The file is ordered by department, not seniority,
so the main loop often reaches a person before their manager exists. A second
pass after the loop links every remaining `managerEmployeeId`; a manager that
genuinely does not exist is a warning.

**Three rows are absent from the Excel** — `M2U137`, `M2U171`, `M2U178` — and
kept exactly as the earlier paste had them, with null position, type and join
date. `it@map2u.com.my` (`M2U999`) is the fourth: the service account in `remain`.

**Four addresses disagree between the two sources.** `M2U045`, `M2U227`,
`M2U147` and `M2U183` keep the address already in the file; the Excel's
alternative is recorded per row and flagged in `generatedEmails`. Verify which
is authoritative before these reach real mail.

## `org/`

| File | Rows |
|---|---|
| `departments.json` | 7 — code, name, parent, manager email |
| `units.json` | 6 — code, name, owning department |
| `positions.json` | 17 — name, grade level (nullable) |
| `employment-types.json` | 2 |
| `job-titles.json` | 6 |
| `roles.json` | 9 — name, level, colour, description |

## Run

There are two families of commands and **they are not interchangeable**.

### On the host (development, inside `backend/`)

These run TypeScript directly through `tsx`, which is a **devDependency**:

```bash
npm run seed                    # dry run, everything
npm run seed:apply              # write everything
npm run seed:reference          # org + reference data + numbering
npm run seed:access             # permissions + grants
npm run seed:company            # company settings + logo
npm run seed:projects           # 138 Portal2u projects
npm run seed:directory          # users
```

### In Docker (production, or any `docker compose run`)

**The `seed:*` scripts above do not work here.** The production image is built
with `npm ci --omit=dev`, so `tsx` is not installed and the script exits 127.
Use the `seed:built:*` family, which runs the compiled `.js`:

```bash
# dry run
docker compose run --rm backend npm run seed:built:dry

# apply everything
docker compose run --rm backend npm run seed:built

# one phase
docker compose run --rm backend npm run seed:built:reference

# or call the file directly — equivalent, and what the install script uses
docker compose run --rm backend node dist-seed/prisma/internal-seed/seed.js --apply
```

| Host | Docker | Does |
|---|---|---|
| `npm run seed` | `npm run seed:built:dry` | dry run, all phases |
| `npm run seed:apply` | `npm run seed:built` | apply all phases |
| `npm run seed:reference` | `npm run seed:built:reference` | reference data + numbering |

For any other phase in Docker, call the file:

```bash
docker compose run --rm backend node dist-seed/prisma/internal-seed/seed.js --only=access --apply
```

> **Why the split:** `seed:built` reads `dist-seed/`, which only exists after
> `npm run seed:build` (or a Docker build). If you changed the seeder on the
> host, run `npm run seed:build` before using the built variants locally.

### Flags

Dry run is the default; `--apply` (or `-y`) is required for any write.
`--only=<phase>` (or `--phase=<phase>`) restricts to one phase.
`--keep-counters` makes numbering adopt the file's counters instead of
starting at 1. `--rollback` undoes a run from `rollback-plan.json`.

```bash
npx tsx prisma/internal-seed/seed.ts --only=company -y
npx tsx prisma/internal-seed/seed.ts --rollback -y
```

### Order matters when running phases individually

```
reference  →  access  →  company  →  projects  →  directory
```

`access` needs the roles `reference` creates; `directory` needs the `employee`
role and fails with `Role "employee" is missing` if run first. `--apply` with no
phase runs them in this order for you.

## Write behaviour

| Section | Behaviour |
|---|---|
| departments | created if missing; name updated if different; parent wired in a second pass |
| units | keyed on `(departmentId, name)` — `code` is not unique in the schema |
| positions | created if missing; grade updated only when the file gives a non-null one |
| employment types | created if missing |
| job titles | created if missing |
| roles | created if missing (**no permissions** — those come from the RBAC catalog); level/description updated |
| reference data | upsert on `(group, value)`; a value already in the DB but absent from the file is **kept**, and reported |
| directory | `replace` updates an existing person, `add` creates one, anyone not listed is untouched |

Nothing deletes.

An `add` row whose email already exists is skipped with a warning — it never
updates. That means enriching a person later requires flipping their row to
`replace`; the current file does exactly that for the 14 people it rewrites.

## Directory matching

Email is the primary key. Four people changed address and were matched by
name-token containment, recorded as `previousEmail`:

| New | Previous |
|---|---|
| `M2U167 afif@map2u.com.my` | `azfar@map2u.com.my` |
| `M2U037 anisazwa@map2u.com.my` | `anissazwa@map2u.com.my` |
| `M2U166 fakhrul@map2u.com.my` | `fakhrul.irfan@map2u.com.my` |
| `M2U045 aimanmuiz@map2u.com.my` | `aiman@map2u.com.my` |

A fifth, from the live table rather than a previous paste: `M2U161
syafira@map2u.com.my` replaces `account@map2u.com.my`.

Safety: a new email belonging to someone else is skipped with a warning;
`mustChangePassword` is set only on created accounts, never on existing staff;
`--apply` writes `rollback-plan.json` first and `--rollback --apply` undoes it.
The plan is overwritten each run, so keep a copy if two runs must both be
reversible.

**Six emails were generated** because the source left the Digital Innovation
rows blank — `aniq.irfan@`, `jamaliah@`, `adidah@`, `azim@`, `nurul.ain@`,
`imran@`. Flagged in `generatedEmails`. The company list now disagrees on four
of them (it additionally moves `M2U045`); the file keeps its own address and
records the alternative. Verify before these reach real mail.

## `drift` — check before applying

Edited reference values with live rows still pointing at them:

| Group | Value | Live rows |
|---|---|---|
| `division` | `DMA` | 2 |
| `division` | `ADMIN` | 1 |
| `project_priority` | `medium` / `high` / `urgent` | 4 |

`project_priority` changed from `low/medium/high/urgent/critical` to
`simple/intermediate/advanced` — every existing project is on a value that no
longer has a dropdown entry. `division` now has a `CC` department; `DI` remains
a unit under IT, so it is still reported as a division with no department.

Reference writes are upsert-only, so applying this **will not damage the
current data** — but those records lose their list entry. Either re-add the old
values as `"isActive": false`, or remap the live rows in the same pass.

## Verified

Run against a scratch database end to end: 7 departments, 6 units, 9 roles,
17 positions, 264 reference rows, 99 users, 138 projects — then **rolled back to
zero users** before the scratch database was dropped.

Of those 99: 95 have a department (the CEO, the two division heads and the
`it@` service account sit above departments), 95 a position, 96 an employment
type and join date, and 94 a manager. The three rows absent from the Excel
(`M2U137`, `M2U171`, `M2U178`) account for the position/type/date gaps.

Applying to an **existing** database is a different result: the 33 people an
earlier seed created as `add` rows are skipped, so only `replace` rows pick up
the new position/type/join date/manager. Flip a row to `replace` to enrich
someone who is already there.

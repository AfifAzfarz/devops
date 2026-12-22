#!/usr/bin/env bash
# Fresh production install into an EMPTY database. DESTRUCTIVE.
#
# Why two `db push` calls: `--force-reset` drops and recreates the schema, which
# also discards any extension. pgvector must be created AFTER the reset and
# BEFORE the tables that use `vector(1024)` can be pushed.
set -euo pipefail

cd "$(dirname "$0")/.."

# ── Config from .env ──────────────────────────────────────────────────────
set -a; source .env; set +a
DB_NAME="${POSTGRES_DB:?POSTGRES_DB missing from .env}"
DB_USER="${POSTGRES_USER:?POSTGRES_USER missing from .env}"
echo "Target database: ${DB_NAME} (user ${DB_USER})"

DC="sudo docker compose"

PSQL=($DC exec -T database psql -U "$DB_USER" -d "$DB_NAME")
q() { "${PSQL[@]}" -tAc "$1" | tr -d '[:space:]'; }

# ── 0. Refuse to run against a populated database ────────────────────────
echo "==> Checking the database is safe to reset"
TABLES="$(q "select count(*) from information_schema.tables where table_schema='public'")"
if [[ "$TABLES" -gt 0 ]]; then
  ROWS="$(q "select coalesce((select count(*) from users),0)")"
  echo "    ${TABLES} existing tables, ${ROWS} users"
  if [[ "${CONFIRM_DESTROY:-}" != "1" ]]; then
    echo "This will DROP every table in ${DB_NAME}." >&2
    echo "Re-run with CONFIRM_DESTROY=1 if that is intended." >&2
    exit 1
  fi
fi

# ── 1. Build ─────────────────────────────────────────────────────────────
echo "==> Building images"
$DC build backend frontend

# ── 2. Data layer up ─────────────────────────────────────────────────────
echo "==> Starting database and redis"
$DC up -d database redis
for i in $(seq 1 60); do
  $DC exec -T database pg_isready -U "$DB_USER" -d "$DB_NAME" >/dev/null 2>&1 && break
  [[ $i -eq 60 ]] && { echo "Postgres never became ready" >&2; exit 1; }
  sleep 1
done

# ── 3. Reset. Drops the schema, including any extension. ─────────────────
echo "==> Resetting schema"
$DC run --rm backend npx prisma db push --force-reset --accept-data-loss --skip-generate

# ── 4. pgvector AFTER the reset ──────────────────────────────────────────
echo "==> Enabling pgvector"
"${PSQL[@]}" -c "CREATE EXTENSION IF NOT EXISTS vector;"

# ── 5. Second push ───────────────────────────────────────────────────────
# `--force-reset` aborts part-way through the first table that uses vector(),
# so the schema is left half-built. This second push finishes it.
# --accept-data-loss is needed again because those partial tables now exist;
# the database is empty of rows at this point, so nothing can be lost.
echo "==> Creating tables"
$DC run --rm backend npx prisma db push --skip-generate --accept-data-loss

# ── 6. Verify the schema before touching data ────────────────────────────
echo "==> Verifying schema"
fail() { echo "FAIL: $1" >&2; exit 1; }

[[ "$(q "select count(*) from information_schema.tables where table_schema='public'")" -ge 80 ]] \
  || fail "expected 80+ tables, found $(q "select count(*) from information_schema.tables where table_schema='public'")"
[[ "$(q "select count(*) from pg_indexes where tablename='settings' and indexdef ilike '%unique%'")" -ge 1 ]] \
  || fail "settings.key has no unique index"
[[ "$(q "select count(*) from information_schema.columns where table_name='projects' and column_name='public_id'")" == "1" ]] \
  || fail "projects.public_id missing"
[[ "$(q "select count(*) from information_schema.columns where table_name='kb_chunks' and column_name='embedding'")" == "1" ]] \
  || fail "kb_chunks.embedding missing (pgvector)"
echo "    schema ok"

# ── 7. Seed ──────────────────────────────────────────────────────────────
echo "==> Dry run"
$DC run --rm backend node dist-seed/prisma/internal-seed/seed.js

echo "==> Applying seed"
$DC run --rm \
  -e SEED_SUPERADMIN_PASSWORD="${SEED_SUPERADMIN_PASSWORD:?set SEED_SUPERADMIN_PASSWORD}" \
  -e SEED_DEMO_PASSWORD="${SEED_DEMO_PASSWORD:?set SEED_DEMO_PASSWORD}" \
  backend node dist-seed/prisma/internal-seed/seed.js --apply

# ── 8. Verify the seed before starting the app ───────────────────────────
echo "==> Verifying seed"
check() { [[ "$(q "$2")" == "$3" ]] || fail "$1: expected $3, got $(q "$2")"; echo "    ok: $1"; }

check "exactly one super-admin"      "select count(*) from model_has_roles m join roles r on r.id=m.role_id where r.name='super-admin'" 1
check "super-admin is it@map2u.com.my" "select count(*) from users u join model_has_roles m on m.model_id=u.id join roles r on r.id=m.role_id where r.name='super-admin' and u.email='it@map2u.com.my'" 1
check "permissions"                  "select count(*) from permissions" 124
check "role grants"                  "select count(*) from role_has_permissions" 413
check "company settings"             "select count(*) from settings where key like 'company.%'" 5
check "numbering configs"            "select count(*) from reference_number_configs" 13
check "projects"                     "select count(*) from projects" 138
check "users"                        "select count(*) from users" 99
# The directory is the company list (99 rows, users/users.json). 95 carry a
# department — the CEO, the two division heads and the it@ service account sit
# above departments. Three people are absent from the source sheet and keep
# null position/type/join date, hence pos/emp/jd = 95/96/96.
check "users with a department"      "select count(*) from users where department_id is not null" 95
check "users with a report line"     "select count(*) from users where direct_manager_id is not null" 94

# ── 9. Start ─────────────────────────────────────────────────────────────
echo "==> Starting application"
$DC up -d
for i in $(seq 1 60); do
  curl -fsS http://127.0.0.1/health >/dev/null 2>&1 && { echo "    healthy after ${i}s"; break; }
  [[ $i -eq 60 ]] && { $DC logs --tail=60 backend >&2; fail "backend never became healthy"; }
  sleep 2
done

echo
echo "Install complete. Login: it@map2u.com.my (password change forced)."

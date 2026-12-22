#!/usr/bin/env bash
# Update a live server after `git pull`.
#
# Applies the Prisma schema and additive reference-data/permission upserts
# BEFORE the new API container starts, so a new column cannot break login.
# It never runs the snapshot seed and never resets the database.
#
# Usage (from the repo root, after git pull):
#   bash scripts/deploy-update.sh
#
# Optional:
#   SKIP_ENSURE=1 bash scripts/deploy-update.sh
#     Skip the additive upserts if they fail and you only need the schema swap.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! command -v docker >/dev/null 2>&1; then
  echo "docker is not installed or not on PATH" >&2
  exit 1
fi

echo "==> Keeping the current API running while images build"
docker compose up -d database redis
docker compose build backend frontend

echo "==> Applying schema to the live database (no reset, no seed)"
# CI=1 stops Prisma from waiting on a confirmation prompt.
# --skip-generate: the client is already generated inside the image.
# Data-loss changes fail here on purpose. Do not add --accept-data-loss
# or --force-reset; those can wipe production.
docker compose run --rm -e CI=1 backend npx prisma db push --skip-generate

if [[ "${SKIP_ENSURE:-}" != "1" ]]; then
  echo "==> Upserting new permissions and reference rows (existing data is kept)"
  if ! docker compose run --rm -e SEED_MODE=ensure backend node dist-seed/prisma/seed.js; then
    echo "Additive ensure failed. The schema is already applied." >&2
    echo "Fix the error, or rerun with SKIP_ENSURE=1 to swap containers anyway." >&2
    exit 1
  fi
fi

echo "==> Swapping to the new images"
docker compose up -d
# nginx.conf is bind-mounted; a restart picks up host-block changes without a rebuild.
docker compose restart nginx

echo "==> Waiting for the API health check"
healthy=0
for _ in $(seq 1 30); do
  if docker compose exec -T backend node -e "require('http').get('http://127.0.0.1:8080/health', (r) => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"; then
    healthy=1
    break
  fi
  sleep 2
done

if [[ "$healthy" != "1" ]]; then
  echo "Backend did not become healthy. Check: docker compose logs --tail=80 backend" >&2
  exit 1
fi

echo "Update complete. Live data was not reseeded."
echo "If login still fails, the schema push above did not apply — do not run prisma/seed.ts."

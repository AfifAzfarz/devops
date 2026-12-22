# Fresh Production Install — Linux Server

Step-by-step for a **brand-new** Linux server with an **empty** database.
For updating an existing server, use `scripts/deploy-update.sh` instead — see
`DEPLOYMENT.md`.

The guide assumes Ubuntu 22.04/24.04 or Debian 12. Commands are `sudo`-ready;
run them as a user in the `docker` group where possible.

---

## 0. What you are building

| Container | Image | Exposed |
|---|---|---|
| `devops-nginx` | `nginx:alpine` | **80** (TLS terminates at the WAF upstream) |
| `devops-frontend` | built from `frontend/` | 3000 (internal) |
| `devops-backend` | built from `backend/` | 8080 (internal) |
| `devops-db` | `pgvector/pgvector:pg15` | 5432 (see warning below) |
| `devops-redis` | `redis:7-alpine` | internal |
| `devops-embeddings` | built from `embeddings/` | internal |

---

## 1. Server prerequisites

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y git curl ca-certificates
```

### Docker Engine + Compose v2

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
newgrp docker          # or log out and back in

docker --version        # 24+ expected
docker compose version  # v2.x required (the scripts use `docker compose`, not `docker-compose`)
```

### Resources

| | Minimum | Recommended |
|---|---|---|
| RAM | 8 GB | 16 GB |
| Disk | 40 GB | 80 GB |
| CPU | 4 | 8 |

The `embeddings` container loads a model at boot and needs ~2 GB on its own
(first start downloads it into the `hf_cache` volume and can take 10+ minutes).

---

## 2. Get the code

```bash
sudo mkdir -p /opt/devops && sudo chown "$USER" /opt/devops
git clone <your-repo-url> /opt/devops
cd /opt/devops
```

Check what you have:

```bash
git log -1 --oneline
ls docker-compose.yml scripts/deploy-update.sh backend/prisma/internal-seed/
```

You should see `backend/prisma/internal-seed/` — that folder is the whole seed.

---

## 3. Create `.env`

`.env` is **not** in git. Start from the example:

```bash
cp .env.example .env
nano .env
```

Fill in **at minimum** these. Everything else has a working default.

```dotenv
# ── Database ───────────────────────────────────────────────
POSTGRES_DB=devops
POSTGRES_USER=devops
POSTGRES_PASSWORD=<a long random string>
DATABASE_URL=postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@database:5432/${POSTGRES_DB}?schema=public

# ── Auth ───────────────────────────────────────────────────
JWT_SECRET=<openssl rand -hex 48>
JWT_EXPIRES_IN=7d

# ── URLs ───────────────────────────────────────────────────
NODE_ENV=production
APP_URL=https://portal.your-domain.com
FRONTEND_URL=https://portal.your-domain.com

# The frontend is COMPILED with these — changing them needs a rebuild.
VITE_API_URL=https://portal.your-domain.com/api
VITE_SOCKET_URL=https://portal.your-domain.com

# ── SMTP (optional but needed for invitations, portal OTP, resets) ──
SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USERNAME=
SMTP_PASSWORD=
SMTP_FROM_ADDRESS=noreply@your-domain.com
SMTP_FROM_NAME=MyWork Portal
```

Generate secrets:

```bash
openssl rand -hex 48   # JWT_SECRET
openssl rand -base64 24 # POSTGRES_PASSWORD
```

> **`VITE_API_URL` and `VITE_SOCKET_URL` are baked into the frontend image at
> build time.** If you set them wrong you must rebuild the frontend, not just
> restart it.

> **Do not put the AI gateway API key in `.env`.** It lives in the database and
> is entered in Admin → Settings → AI after first boot.

---

## 4. Close the database port (important)

`docker-compose.yml` publishes Postgres on **`5432:5432` to the host**, which
on a public server exposes the database to the internet.

Recommended fix — bind it to loopback only:

```bash
cp docker-compose.yml docker-compose.yml.bak
sed -i 's/      - "5432:5432"/      - "127.0.0.1:5432:5432"/' docker-compose.yml
grep -A1 'container_name: devops-db' -n docker-compose.yml
docker compose config | grep -A3 'published'
```

Add a host firewall as a second layer:

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw enable
sudo ufw status
```

Only **22** and **80** should be open. TLS is terminated at the WAF, so the
origin never listens on 443 — do not add it.

---

## 5. Build the images

```bash
cd /opt/devops
docker compose build
```

First build takes 5–15 minutes (backend TypeScript, frontend Vite build,
embeddings image).

---

## 6. Start the data layer

Start only the database and Redis first, so the schema can be pushed before
anything tries to connect.

```bash
docker compose up -d database redis
docker compose ps
```

Wait until `devops-db` shows **healthy**:

```bash
docker compose ps database
# STATUS should read: Up (healthy)
```

If it says `starting`, wait and re-check. If it says `unhealthy`, look at:

```bash
docker compose logs database | tail -40
```

### 6a. Enable pgvector

The schema has a `vector(1024)` column. `prisma db push` cannot create the
extension, so it must exist first or the push fails with
`type "vector" does not exist`.

```bash
docker compose exec -T database psql -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" \
  -c "CREATE EXTENSION IF NOT EXISTS vector;"
```

Verify:

```bash
docker compose exec -T database psql -U devops -d devops -c "\dx" | grep vector
```

> **If you ever run `prisma db push --force-reset`, this order does not work.**
> `--force-reset` drops the schema, which drops the extension, and then the push
> aborts part-way through on the first `vector()` table. The reset path needs:
>
> ```bash
> docker compose run --rm backend npx prisma db push --force-reset --accept-data-loss --skip-generate
> docker compose exec -T database psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "CREATE EXTENSION IF NOT EXISTS vector;"
> docker compose run --rm backend npx prisma db push --skip-generate --accept-data-loss
> ```
>
> Two pushes, with the extension created in between. `scripts/install-fresh.sh`
> does exactly this.

> The image is `pgvector/pgvector:pg15`, so the extension is installed — this
> only turns it on for the `devops` database. This is the step most likely to
> be forgotten, and it fails later with a confusing Prisma error.

---

## 7. Push the schema

```bash
docker compose run --rm -e CI=1 backend npx prisma db push --skip-generate --accept-data-loss
```

Expect `Your database is now in sync with your Prisma schema.`

This creates every table on the empty database. It does **not** insert data.

> **Why `--accept-data-loss` is required even on an empty database:** Prisma
> inspects the database, finds it has no unique constraints yet, and warns that
> adding them *could* drop data. There is nothing to lose on a fresh install.
>
> **On any database that already has data, do not use this flag.** If you are
> unsure which you have, run the command without it — if it reports data-loss
> warnings against populated tables, stop and check your `.env`. The update
> script (`scripts/deploy-update.sh`) deliberately omits this flag for exactly
> that reason.

---

## 8. Seed the database

This is the step that turns tables into a working platform.

```bash
# Dry run first — prints every planned write, changes nothing
docker compose run --rm backend node dist-seed/prisma/internal-seed/seed.js

# Apply
docker compose run --rm backend node dist-seed/prisma/internal-seed/seed.js --apply
```

Expected output, in order:

```
MODE: apply (writing)
phase: all
reference data: 46 groups, 264 rows; numbering: 13

── reference data ──    6 departments, 6 units, 14 positions, 264 reference rows, 9 roles
── numbering ──         13 configs, all required types present
── access ──            124 permissions, ~413 grants, super-admin holders: 1
── company ──           5 settings + logo
── projects ──          138 created
── directory ──         45 users created
```

### Set the passwords

The seed uses these environment variables, defaulting to `ChangeMe!2026`:

```bash
docker compose run --rm \
  -e SEED_SUPERADMIN_PASSWORD='<strong-password-for-it@>' \
  -e SEED_DEMO_PASSWORD='<shared-initial-password-for-staff>' \
  backend node dist-seed/prisma/internal-seed/seed.js --apply
```

> Run this **before** the first apply if you want custom passwords from the
> start; afterwards the accounts exist and a re-run will not reset them.
> `mustChangePassword` is forced true on `it@` and on every new account, so
> everyone is prompted to change it at first login.

### What the seed creates

| | |
|---|---|
| Departments / units / positions | 6 / 6 / 14 |
| Reference data | 46 groups, 264 rows |
| Document numbering | 13 configs, counters starting at 1 |
| Permissions / grants | 124 from the RBAC catalog, 9 roles |
| Projects | 138 migrated from Portal2u |
| Users | 45, `it@map2u.com.my` is the **sole super-admin** |

### First login

| | |
|---|---|
| Email | `it@map2u.com.my` |
| Password | `SEED_SUPERADMIN_PASSWORD`, default `ChangeMe!2026` |

You will be forced to `/change-password` before reaching anything else.

---

## 9. Start the application

```bash
docker compose up -d
docker compose ps
```

All six services should be `Up`; `database`, `redis`, `backend` and
`embeddings` also report `(healthy)`.

Watch the backend come up:

```bash
docker compose logs -f backend
```

Wait for the API to answer:

```bash
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1/health   # expect 200
```

---

## 10. Verify

```bash
# through nginx
curl -sS http://127.0.0.1/health

# login as the super-admin
curl -sS -X POST http://127.0.0.1/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"it@map2u.com.my","password":"<your password>"}' | head -c 200
```

A `"success":true` with an `accessToken` means the whole stack is wired: nginx
→ backend → database.

Then in a browser, open `http://<server-ip>/` and check:

- [ ] Login works, forced password change appears
- [ ] Left sidebar renders with the modules your role can see
- [ ] **Admin → Settings → Reference data** lists the 46 groups
- [ ] **Admin → Settings → Numbering** lists 13 series
- [ ] **Projects** lists 138 projects
- [ ] **Admin → Access Control** shows 124 permissions, `super-admin` holding all
- [ ] Company logo appears in Settings → Company
- [ ] Create a test requisition — a `RF-YYYY-0001` number is issued

Delete the test requisition afterwards so numbering does not stay advanced.

---

## 11. Go live behind the WAF

1. Point DNS at the WAF.
2. In the WAF, forward to this server on **port 80** (HTTP). TLS is handled at
   the WAF; the origin is HTTP-only on purpose — SSL at the origin crash-looped
   once already (`CLAUDE.md`).
3. Ensure `APP_URL`, `FRONTEND_URL`, `VITE_API_URL`, `VITE_SOCKET_URL` use the
   public `https://` hostname, then **rebuild the frontend**:
   ```bash
   docker compose build frontend && docker compose up -d frontend
   ```
4. Set the company details in **Admin → Settings → Company** if they differ
   from what the seed shipped.
5. Configure **Admin → Settings → AI** if you use the assistant — the API key is
   stored in the database, never in `.env`.

---

## 12. Backups before you call it done

```bash
# Database
docker compose exec -T database pg_dump -U devops devops | gzip > backup_$(date +%F).sql.gz

# Uploads (logos, attachments, quotations)
docker compose cp backend:/app/uploads ./uploads_backup
```

Schedule the database dump via cron. There is no automatic backup in the stack.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `type "vector" does not exist` | pgvector not enabled | Step 6a |
| `db push` demands `--accept-data-loss` | normal on an empty DB | Add the flag (Step 7) — but only if the DB really is empty |
| Seed: `Cannot locate the seed data` | run outside `backend/` | Run from `/opt/devops`, or use the `docker compose run` form in Step 8 |
| Seed: `super-admin holders: 2` | invariant — two super-admins | It aborts. Inspect `model_has_roles`; only `it@` should hold it |
| Login 401 for `it@` | seeded with a different password | Set `SEED_SUPERADMIN_PASSWORD` and re-run; existing accounts are not reset, so change the hash directly if needed |
| Document create throws `No reference number config` | numbering phase skipped | Re-run `--phase=reference` |
| Notifications never arrive | `/socket.io` not proxied | Vite dev only — in production nginx handles it; check `nginx/nginx.conf` |
| Frontend calls the wrong API host | `VITE_*` baked at build | Rebuild the frontend image |
| Backend restarts in a loop | DB not reachable | `docker compose logs backend`, confirm `devops-db` is healthy |

---

## Updating later (not part of a fresh install)

```bash
cd /opt/devops
git pull
bash scripts/deploy-update.sh
```

That script pushes the schema and runs the additive upserts only. It **never**
seeds and **never** resets. Never run the snapshot seeder (`prisma/seed.ts`) on
a live database — it clears every table.

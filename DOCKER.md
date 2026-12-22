# Docker Deployment Guide

How to run the DevOps Platform with Docker Compose.

## Prerequisites

- Docker Engine 20.10+
- Docker Compose 2.0+
- 4GB+ RAM available for Docker

## Quick Start

### 1. Clone and navigate to the project

```bash
git clone <repository-url>
cd devops
```

### 2. Create the environment file

```bash
cp .env.example .env
```

Fill in the database credentials — they are required, not defaulted:

```bash
POSTGRES_DB=devops
POSTGRES_USER=devops
POSTGRES_PASSWORD=<a password without @ # / % :>
JWT_SECRET=<openssl rand -base64 32>
```

`DATABASE_URL` is built by Compose from those three values
(`docker-compose.yml:74`), so it does not need to be set by hand. If the
password contains `@`, `#`, `/`, `%` or `:`, URL parsing breaks — use an
alphanumeric password or URL-encode it.

### 3. Build and start containers

```bash
docker compose up -d --build
```

### 4. Initialise the database

```bash
# Create the tables
docker compose run --rm backend npx prisma db push --skip-generate

# Seed (dry run first — it prints every planned write and changes nothing)
docker compose run --rm backend node dist-seed/prisma/internal-seed/seed.js
docker compose run --rm backend node dist-seed/prisma/internal-seed/seed.js --apply
```

> **Use `node dist-seed/...`, not `npm run seed:apply`.** The production image
> installs `npm ci --omit=dev` (`Dockerfile:40`), so `tsx` — a devDependency —
> is absent and the `seed:*` scripts exit with `tsx: not found`.
> `npm run seed:built` / `seed:built:dry` are equivalent and also work, because
> `docker compose run` replaces the image CMD with the arguments you pass.

For a fully scripted install, with the pgvector reset ordering handled and the
seed verified afterwards, use `bash scripts/install-fresh.sh` instead (it is
destructive — see [Fresh Install](#fresh-install)).

### 5. Access the application

- **Frontend**: http://localhost:3000
- **Backend API**: http://localhost:8080/api
- **Through nginx**: http://localhost
- **Database**: localhost:5432

## Services

| Service | Port | Description |
|---------|------|-------------|
| nginx | 80 | Reverse proxy (TLS terminates upstream — see [TLS](#tls)) |
| frontend | 3000 → 80 | React application |
| backend | 8080 | Node.js API server |
| database | 5432 | PostgreSQL 15 with pgvector |
| redis | 6379 | Redis cache |
| embeddings | — | Self-hosted FastEmbed, internal network only |

`embeddings` has no published port: it serves the AI knowledgebase's
`/v1/embeddings` to the backend over the Compose network.

## Common Commands

### Container Management

```bash
docker compose up -d                 # start
docker compose down                  # stop (keeps volumes)
docker compose ps                    # status
docker compose logs -f               # all logs
docker compose logs -f backend       # one service
```

### Database Operations

```bash
# Connect
docker compose exec database psql -U devops -d devops

# Re-seed (additive; never deletes)
docker compose run --rm backend node dist-seed/prisma/internal-seed/seed.js --apply

# Reset — DESTROYS ALL DATA, then re-seeds a fresh database
# Note: this does NOT recreate pgvector. See Fresh Install for the full sequence.
docker compose run --rm backend npx prisma db push --force-reset --skip-generate
```

There is no `prisma/migrations` directory — the project uses `db push`, not
migrations. `npx prisma migrate dev` therefore has nothing to apply.

### Backend Operations

```bash
docker compose exec backend npx prisma generate
docker compose exec backend npx prisma db push
```

## Environment Variables

### Database

| Variable | Default | Notes |
|---|---|---|
| `POSTGRES_DB` | `devops` | Must match what the seed expects |
| `POSTGRES_USER` | `devops` | |
| `POSTGRES_PASSWORD` | `devops123` | Change in production |
| `DATABASE_URL` | derived | Built by Compose from the three above |

`POSTGRES_*` are applied **only when Postgres initialises an empty data
directory**. Changing them later does nothing to an existing `postgres_data`
volume — see [Troubleshooting](#authentication-failed-p1000).

### Backend

| Variable | Default |
|---|---|
| `NODE_ENV` | `production` |
| `REDIS_URL` | `redis://redis:6379` |
| `JWT_SECRET` | change in production |
| `JWT_EXPIRES_IN` | `7d` |
| `PORT` | `8080` |
| `APP_URL` | `http://localhost:8080` |
| `FRONTEND_URL` | empty |
| `SMTP_*` | empty — email no-ops to the logs |

The AI gateway API key is **not** an environment variable; it lives in the
`Setting` table, entered in Admin → Settings → AI.

### Seed Passwords

| Account | Variable | Default |
|---|---|---|
| `it@map2u.com.my` (super-admin) | `SEED_SUPERADMIN_PASSWORD` | `ChangeMe!2026` |
| everyone else | `SEED_DEMO_PASSWORD` | `ChangeMe!2026` |

Both accounts are forced to change the password on first login.

## Fresh Install

`scripts/install-fresh.sh` does the whole sequence into an **empty** database:

```bash
CONFIRM_DESTROY=1 \
SEED_SUPERADMIN_PASSWORD=... \
SEED_DEMO_PASSWORD=... \
bash scripts/install-fresh.sh
```

It refuses to run against a populated database unless `CONFIRM_DESTROY=1`.

**The pgvector ordering trap.** `prisma db push --force-reset` drops the
schema — including the `vector` extension — but the schema needs
`vector(1024)` for `kb_chunks.embedding`. The script therefore runs:
reset → `CREATE EXTENSION vector` → a **second** `db push` to finish the
half-built tables. A plain `db push --force-reset` leaves you with a broken
schema.

After seeding it asserts the result before starting the app: exactly one
super-admin (`it@map2u.com.my`), 124 permissions, 413 role grants, 5 company
settings, 13 numbering configs, 138 projects and 99 users.

## Updating a Live Server

After `git pull`:

```bash
bash scripts/deploy-update.sh
```

It applies the schema and additive permission/reference upserts **before** the
new API container starts, so a new column cannot break login. It never runs the
snapshot seed and never resets the database.

> **The production image is built, not mounted.** `git pull` alone changes
> nothing until `docker compose up -d --build`. This matters for the seeder
> too: `seed.ts` is compiled into `dist-seed/` at **image build time**, so a
> server running an old image will run an old seeder even though
> `users/users.json` is read at runtime.

**`scripts/deploy-update.sh` does not create new user accounts.** It runs
`prisma/seed.js` (the base snapshot seeder), which is a different entrypoint
from `prisma/internal-seed/seed.js`. If `users/users.json` gained rows — as it
did when the company list was merged in — those accounts will not appear until
you run the directory phase yourself:

```bash
docker compose run --rm backend node dist-seed/prisma/internal-seed/seed.js --only=directory --apply
```

An `add` row whose email already exists is **skipped, never updated**. To
enrich someone already in the database, change their row to `"action":
"replace"`.

## TLS

Origin nginx listens on **port 80 only**; TLS terminates at the WAF in front of
it (`docker-compose.yml:127`). The container publishes only `80:80`.

Do not re-add `ssl` directives or an HTTP→HTTPS redirect block to
`nginx/nginx.conf`. There is no `nginx/certs/` directory, and doing this on the
origin has crash-looped the deployment before — the redirect target is not
reachable from the WAF's perspective.

Hostnames are separated inside one config: `helpdesk.*` serves the public
helpdesk portal and `careers.*` the careers site, both on port 80, with the
catch-all `_` block serving the main app.

## Backup Strategy

```bash
# Backup
docker compose exec database pg_dump -U devops devops > backup_$(date +%Y%m%d).sql

# Restore
cat backup_20240101.sql | docker compose exec -T database psql -U devops -d devops
```

## Monitoring

```bash
docker stats
docker inspect --format='{{.State.Health.Status}}' devops-backend
```

## Troubleshooting

### Authentication failed (P1000)

```
Error: P1000: Authentication failed ... credentials for `devops` are not valid
```

The server is reachable and the database name resolved — only the
user/password pair is wrong. A `Healthy` container does **not** rule this out:
`pg_isready` never checks a password.

**1. What credential is actually being used?**

```bash
docker compose config | grep DATABASE_URL
```

**2. Does that credential work against the real database?**

This uses the env the db container was started with, over the same TCP auth
path Prisma uses:

```bash
docker compose exec database sh -c \
  'psql "postgresql://$POSTGRES_USER:$POSTGRES_PASSWORD@127.0.0.1:5432/$POSTGRES_DB" -c "select current_user"'
```

- **Fails the same way** → the volume's password differs from `.env`. Postgres
  applies `POSTGRES_PASSWORD` only when it initialises an empty data directory,
  so editing `.env` after first start changes nothing. Fix the role in place:

  ```bash
  docker compose exec database psql -U devops -d postgres \
    -c "ALTER ROLE devops WITH PASSWORD '<the value in .env>';"
  ```

- **Succeeds** → the credential is right and a running container is holding a
  stale environment. Env vars are fixed at container creation, so recreate
  rather than restart: `docker compose up -d --build backend`.

**3. Does the role and database exist?**

```bash
docker compose exec database psql -U devops -d postgres -c '\du'
docker compose exec database psql -U devops -d postgres -c '\l'
```

If the database is missing, create it: `CREATE DATABASE devops OWNER devops;`

Only if the data is disposable: `docker compose down -v` wipes the volume so
Postgres re-initialises from the current `.env`.

### `tsx: not found` when seeding

The `seed:*` npm scripts need `tsx`, which the production image omits. Use the
compiled entrypoint:

```bash
docker compose run --rm backend node dist-seed/prisma/internal-seed/seed.js --apply
```

### `Unknown department code(s)` when seeding

The directory phase resolves department, position and employment type **by
name** and refuses to guess. If `users/users.json` names a code that
`org/departments.json` does not define, the run stops before writing anything.
Run the reference phase first — it creates them — or add the missing row.

Phase order when running individually:
`reference → access → company → projects → directory`.

### Port Conflicts

```yaml
ports:
  - "8081:8080"  # change the host port
```

### Memory Issues

- Docker Desktop: Settings → Resources → Memory (4GB+)
- Linux: edit `/etc/docker/daemon.json`

### Build Failures

```bash
docker compose build --no-cache
docker compose logs backend
```

The Dockerfile runs `npx tsc || true` — TypeScript errors do **not** fail the
build. A type error can therefore reach production silently; run
`npx tsc --noEmit` locally if you need it to be a hard gate.

## Development Mode

```bash
# Data layer only
docker compose up -d database redis

# Backend on the host (needs devDependencies, so tsx works here)
cd backend
npm install
npm run dev

# Frontend
cd frontend
npm install
npm run dev
```

## Container Architecture

```
                    ┌─────────────────────┐
   WAF (TLS) ──────▶│       Nginx         │
                    │      Port: 80       │
                    └───┬─────────────┬───┘
                        │             │
                        ▼             ▼
             ┌─────────────────┐  ┌─────────────────┐
             │    Frontend     │  │     Backend     │
             │   Port: 3000    │  │   Port: 8080    │
             └─────────────────┘  └───┬─────────┬───┘
                                      │         │
                             ┌────────┴──┐  ┌───┴────────┐
                             │PostgreSQL │  │   Redis    │
                             │ Port:5432 │  │ Port:6379  │
                             └───────────┘  └────────────┘
```

## License

See LICENSE file for details.

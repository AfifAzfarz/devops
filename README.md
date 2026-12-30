# DevOps Central Platform

A centralized internal DevOps operations platform built with Node.js, Express, and React.

## Technology Stack

- **Backend**: Node.js, Express, TypeScript, Prisma ORM
- **Database**: PostgreSQL 15 with pgvector
- **Cache/Queue**: Redis
- **Frontend**: React 18, Vite, TypeScript, Tailwind CSS, Radix UI, Zustand, React Query
- **Real-Time**: Socket.IO
- **Containerization**: Docker, Docker Compose

## Deployment

- **Docker usage, seeding, backups, troubleshooting**: [DOCKER.md](DOCKER.md)
- **Fresh production install**: [scripts/install-fresh.sh](scripts/install-fresh.sh)
- **Updating a live server after `git pull`**: [scripts/deploy-update.sh](scripts/deploy-update.sh)

## Development Environment Setup

### Prerequisites

- Docker Desktop
- Git
- Node.js (for local non-docker dev)

### Quick Start

1. Clone the repository

2. Copy the environment file and fill in the database credentials:

   ```bash
   cp .env.example .env
   ```

   `POSTGRES_DB`, `POSTGRES_USER` and `POSTGRES_PASSWORD` are required —
   Compose derives `DATABASE_URL` from them.

3. Start the containers:

   ```bash
   docker compose up -d --build
   ```

4. Create the schema and seed:

   ```bash
   docker compose run --rm backend npx prisma db push --skip-generate
   docker compose run --rm backend node dist-seed/prisma/internal-seed/seed.js --apply
   ```

5. Access the application:

   - Frontend: http://localhost:3000
   - API: http://localhost:8080/api
   - Through nginx: http://localhost

### Signing in

The platform has **no demo accounts**. The seeder creates one super-admin and
the staff directory:

| Account | Email | Password |
|---------|-------|----------|
| Super-admin | `it@map2u.com.my` | `SEED_SUPERADMIN_PASSWORD`, default `ChangeMe!2026` |
| Everyone else | from `users/users.json` | `SEED_DEMO_PASSWORD`, default `ChangeMe!2026` |

Both are forced to change the password on first login. Roles beyond `employee`
are assigned in Access Control — `it@` is the only `super-admin`.

## Architecture & Modules

### Implemented Features
- ✅ **RBAC & Auth:** User, Role, Permission, Notification, Session, ActivityLog.
- ✅ **Projects & Environments:** Project, Environment, TeamAssignment.
- ✅ **Infrastructure & Assets:** InfrastructureNode, Service, Application, Domain, SslCertificate, Credential.
- ✅ **Operations & Deployments:** Deployment, ChangeManagement, BackupJob, DisasterRecoveryPlan.
- ✅ **Incidents & Security:** Incident, SecurityFinding.
- ✅ **Documentation:** Internal document storage.
- ✅ **Helpdesk:** IT Ticketing System with Real-Time live comments (Socket.IO), plus an anonymous external portal.
- ✅ **Budget Management:** BudgetItem, BudgetExpenditure tracking.
- ✅ **Requisitions:** Hardware & Software Requisition approval flows.

### Security Considerations

- All passwords are hashed using bcrypt
- JWT authentication for API
- Strict Zod validation on all API endpoints
- Authorization enforced via custom RBAC middleware
- Activity logging for all important actions
- Parameterized database queries through Prisma ORM

### Development
Use ***Node v20*** to avoid any error when running project.

To run locally outside of docker:

**Backend:**

1. copy .env file to directory ./backend
2. run below command

```bash
cd backend
npm install
npx prisma generate 
npm run db:push
npm run seed          # dry run — prints planned writes, changes nothing
npm run seed:apply    # apply
npm run dev
```

**Frontend:**

1. copy .env file to directory ./frontend
2. run below command

```bash
cd frontend
npm install
npm run dev
```

### Seeding — read before you run it anywhere

All seed data lives in `backend/prisma/internal-seed/`, and the seeder is
`backend/prisma/internal-seed/seed.ts`. It creates organisations, roles,
permissions, reference data, document numbering, company branding, 138 migrated
projects and the staff directory.

**On the host** (TypeScript direct, needs `tsx`):

```bash
cd backend
npm run seed           # dry run
npm run seed:apply     # write
```

**In Docker** (`tsx` is not in the production image — the host commands fail
with `tsx: not found`):

```bash
docker compose run --rm backend node dist-seed/prisma/internal-seed/seed.js          # dry run
docker compose run --rm backend node dist-seed/prisma/internal-seed/seed.js --apply  # write
```

`npm run seed:built:dry` and `npm run seed:built` are equivalent.

> **The seeder is for a fresh, empty database.** It only creates and skips, so
> re-running is safe — but it does not update rows already present, and an
> `add` row whose email exists is skipped silently. To update a live server
> after `git pull`, use `bash scripts/deploy-update.sh`, which does **not**
> create new user accounts.

> **`seed.ts` is compiled into the image.** `users/users.json` is read at
> runtime, but the seeder code is not — a server on an old image runs the old
> seeder until `docker compose up -d --build`.

Full details, the phase list, ordering rules and the rollback procedure:
**`backend/prisma/internal-seed/README.md`**.

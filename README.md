# DevOps Central Platform

A centralized internal DevOps operations platform built with Node.js, Express, and React.

## Technology Stack

- **Backend**: Node.js, Express, TypeScript, Prisma ORM
- **Database**: PostgreSQL
- **Cache/Queue**: Redis
- **Frontend**: React 18, Vite, TypeScript, Tailwind CSS, Radix UI, Zustand, React Query
- **Real-Time**: Socket.IO
- **Containerization**: Docker, Docker Compose

## Deployment

For production deployment on a Linux server (Docker Compose, TLS, backups, troubleshooting), see [DEPLOYMENT.md](DEPLOYMENT.md). For general Docker usage, see [DOCKER.md](DOCKER.md).

## Development Environment Setup

### Prerequisites

- Docker Desktop
- Git
- Node.js (for local non-docker dev)

### Quick Start

1. Clone the repository
2. Copy environment file:
   ```bash
   cp .env.example .env
   ```
3. Start Docker services:
   ```bash
   docker compose up -d
   ```
4. Access the application:
   - URL: http://localhost:8080
   - Admin Email: admin@devops-platform.local
   - Password: password

## Default User Roles

| Role | Email | Password |
|------|-------|----------|
| Super Admin | admin@devops-platform.local | password |
| DevOps Admin | devops-admin@devops-platform.local | password |
| DevOps Engineer | engineer@devops-platform.local | password |
| Viewer | viewer@devops-platform.local | password |

## Architecture & Modules

### Implemented Features
- ✅ **RBAC & Auth:** User, Role, Permission, Notification, Session, ActivityLog.
- ✅ **Projects & Environments:** Project, Environment, TeamAssignment.
- ✅ **Infrastructure & Assets:** InfrastructureNode, Service, Application, Domain, SslCertificate, Credential.
- ✅ **Operations & Deployments:** Deployment, ChangeManagement, BackupJob, DisasterRecoveryPlan.
- ✅ **Incidents & Security:** Incident, SecurityFinding.
- ✅ **Documentation:** Internal document storage.
- ✅ **Helpdesk:** IT Ticketing System with Real-Time live comments (Socket.IO).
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

To run locally outside of docker:

**Backend:**
```bash
cd backend
npm install
npm run db:push
npm run seed          # dry run — prints planned writes, changes nothing
npm run seed:apply    # apply
npm run dev
```

**Frontend:**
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
with exit code 127):

```bash
docker compose run --rm backend npm run seed:built:dry   # dry run
docker compose run --rm backend npm run seed:built       # write
```

> **Do not** run the seeder against a live database. It is safe to re-run
> (it only creates and skips), but it is meant for a **fresh, empty** database.
> For updates after `git pull`, use `bash scripts/deploy-update.sh`.

Full details, the phase list, ordering rules and the rollback procedure:
**`backend/prisma/internal-seed/README.md`**.

Complete server install, including the pgvector ordering trap:
**`docs/FRESH_INSTALL_LINUX.md`**.
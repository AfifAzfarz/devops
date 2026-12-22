# CLAUDE.md — MyWork Portal (finance & procurement platform)

This file is the standing brief for any AI agent working in this repository.
Read it before acting on a request. It describes how the platform is wired so
changes fit the existing configuration surfaces instead of hard-coding around
them.

## What this is

An internal operations portal: Express 4 + Prisma 5 + PostgreSQL backend,
React 18 + Vite + TanStack Query frontend, served through Docker Compose
(frontend image → nginx → backend). Modules include Projects, Timesheets,
Helpdesk (with an external portal), DevOps operations, and a full
**finance & procurement** suite: Budget Control, Requisitions, RFQ/Tendering,
Vendors, Purchase Orders, Direct Purchases, Goods Receipts, Payments,
and a finance **Summary** dashboard.

## Non-negotiable platform rules

### 1. Master data drives dropdowns — never hard-code options

Reference data lives in `reference_data` and is edited at
**Admin → Settings → Reference data** (`frontend/src/features/admin/ProcurementSettingsPage.tsx`,
API `GET/POST/PUT/DELETE /api/settings/reference-data`). Groups are keyed by
`group` (`division`, `uom`, `payment_method`, `status_po`, `status_payment`,
`status_grn`, `budget_category`, `procurement_type`, `currency`, …).

- Any new select/filter should read `useReferenceData(group)` and
  `toSelectOptions(...)`, the way existing pages do.
- `division` doubles as the **department code**; it is the join key to the
  `department` table. Do not invent a second department list.
- Only `budget_category` allows editing the stored `value` (codes like
  `14001`); editing it cascades to budget headers, lines and expenditures.
  Other groups' values are join keys and stay locked.
- Status lifecycles (`status_po`, `status_payment`, …) are master data; new
  states must be added there, not in a frontend enum.

### 2. Access is role + permission based — guard everything

- Permission catalog: `backend/src/rbac/catalog.ts` (`PERMISSION_CATALOG`,
  role presets). Naming: `<module>.<resource>.<action>`, e.g.
  `procurement.po.approve`, `procurement.payment.manage`,
  `procurement.summary.view`.
- Backend guards use `authenticate` + `requirePermission("...")`; some
  routes use `authorize({ permission })` for scoped access.
- Frontend routes declare `meta.permission` / `meta.anyOf` in
  `frontend/src/app/routes.config.tsx`; the sidebar derives its nav from the
  same table. Buttons use `can("...")` or `<Can permission="...">`.
- Super-admin bypasses permission checks (`can()` returns true).
- Adding a permission requires: catalog entry → DB `permissions` row →
  role grant (`role_has_permissions`) → snapshot seed upsert (see
  `ensureProcurementSummaryPermission()` in `backend/prisma/seed.ts`).
- Never show an action a user cannot perform; also enforce it server-side.
  Known separation-of-duties: the requester cannot approve their own document.
- Accounts created by an administrator carry `users.must_change_password =
  true`. Login returns the flag; `ProtectedRoute` forces `/change-password`
  until `PUT /profile/password` clears it (self-registration and password
  resets clear it too). Any new user provisioning path must set this flag.

### 3. Approval pipelines are configured, not coded

- **Admin → Settings → Approval policies** (`/settings/approval-policies`)
  defines: **module** (`requisition`, `purchase-order`, `direct-purchase`,
  `payment`), optional department/budget type (requisition only), **amount
  tiers** (`requiredApprovals`), and an **ordered approver list**.
- Matching: exact department policy → module-global policy. The tier that
  contains the amount decides how many of the ordered approvers sign.
- Submission opens a ledger row via `openRequest()` in
  `backend/src/services/approvalRequest.service.ts`. Purchase orders,
  direct purchases and payments use
  `resolveModuleApprovers()` (`services/moduleApproval.service.ts`) and store
  `{ chain: number[], step }` in the request metadata.
- `decideRequest()` advances the chain: non-final approvals settle that row,
  open the next one and leave the document `submitted`; the final approval
  applies the module's status (`approved` / `paid`).
- A policy-less module falls back to “first holder of the approval
  capability”, so nothing auto-approves silently.
- Requisitions additionally have a step engine in
  `services/approvalEngine.ts` driven by the same policies.
- Approval decisions must go through `/approvals` when a document is on a
  multi-step chain; direct approve endpoints refuse that case (409).

### 4. Notifications

- `createNotification(userId, type, title, message, link)` writes the row and
  emits `notification:new` to that user's socket room.
- The frontend `NotificationProvider`
  (`shared/notifications/NotificationProvider.tsx`) updates the bell, plays a
  synthesized chime (Digital Me → Notifications: `email` / `inApp` / `sound`
  preferences), and shows bottom-right popups.
- **Notification links deep-link to records**:
  `?open=<id>` for requisitions, payments, direct purchases, budgets;
  `/procurement/purchase-orders/:id` for POs. `subjectLink()` in
  `approvalRequest.service.ts` builds these.
- The sidebar Approvals dot polls `/approvals/summary` and also listens for
  `notification:new` to increment immediately and refetch; reconnect
  refetches. Do not remove that socket listener.
- Socket auth uses the staff JWT handshake. In dev, Vite must proxy
  `/socket.io` (already configured in `vite.config.ts`) or notifications
  silently fail.

### 5. Procurement document flow (current)

```
Budget (division/programme, fiscal year, line items, revisions)
  → Requisition (approved; sourcingMethod rfq | direct_purchase)
     ├─ rfq: auto-draft RFQ → send ≥2 vendors (secure token links)
     │        → vendor portal quotes → award (winner/loser emails)
     │        → PO from awarded quotation (vendor + prices fixed)
     └─ direct_purchase: approved DirectPurchase (quote-backed)
Requisition → PO (blank / requisition / awarded RFQ)
PO → Goods Receipts (partial deliveries allowed; receivedQty accumulates)
   → optional: register accepted units as company Assets
PO / DP → Payments (multiple partial payments; method-specific details)
```

- RFQ invitations store only the SHA-256 hash of the link token. “Copy link”
  mints a fresh token and invalidates the previous one.
- Awarding blocks re-award; un-award is allowed until a PO exists for the
  winning quotation.
- RFQ **send** requires at least two vendors. GRN over-receipt is rejected;
  a zero-received line is skipped and the rest can still be received.
- Money is `Prisma.Decimal`; JSON serialises it as a **string**. Always
  `Number(...)` before formatting. Use `formatMYR` / local `money()` helpers —
  `.toLocaleString()` on the raw string does nothing.
- Printable documents (PO, RFQ, payment receipt, GRN) use
  `lib/printDocument.ts` + `features/procurement/printTemplates.ts`; company
  identity comes from Settings → Company. “Print” → browser Save as PDF.

## Architecture map

- `backend/src/routes/*` — one router per resource, mounted in `routes/index.ts`.
- `backend/src/services/*` — business rules (approvals, budget maths,
  numbering, notifications, module approval, procurement routing).
- `backend/prisma/schema.prisma` — source of truth; Decimal money, soft
  delete via `deletedAt` + `isActive`.
- `backend/src/lib/numberGenerator.ts` + `reference_number_configs` — every
  document number (REQ, RFQ, PO, DP, GRN, PAY, ASSET…). Never hard-code a
  prefix in a page; use the current row's reference.
- `frontend/src/app/routes.config.tsx` — route table + nav + permissions.
- `frontend/src/components/ui` — shared primitives (`FormDialog`,
  `RichListBox`, `Select`, `DatePicker`, `MultiSelect`, `Sheet`).
- `frontend/src/shared/notifications` — live notifications.
- `frontend/src/lib/printDocument.ts` — printable HTML documents.

## UI conventions

- Modals: fixed header/footer, only the body scrolls, no divider lines
  (`FormDialog` / `ConfirmDialog` / `Sheet` already do this). Do not add
  `dark:border-0` to DialogContent — it killed dark-mode borders once.
- Use `RichListBox` (searchable, description, icon) for record pickers
  (vendors, projects, people, documents) rather than raw IDs or plain
  `<Select>` where lists can grow. `SourcePickerDialog` handles paginated
  requisition/awarded-RFQ selection.
- Every form field gets a placeholder; icon-only buttons get a `title` hover
  helper.
- List rows should be information-dense: name/reference + a secondary line
  (contact, vendor, source) + status/progress indicators, like
  `features/hr/UsersPage.tsx`.
- Hide actions the user lacks permission for, and pass `title` hints.
- Dates use `DatePicker` / `DateTimePicker` components, not native inputs.

## Data, snapshot and deployment

- The default seed restores `backend/prisma/snapshot/data.json` (current live
  data captured for production) plus uploads in `backend/prisma/snapshot/uploads`.
  It clears all tables first — treat it as destructive.
- Export current DB:
  ```powershell
  cd backend
  $env:DATABASE_URL="postgresql://devops:devops123@localhost:5432/devops?schema=public"
  node scripts/export-snapshot.mjs
  ```
  Then copy uploads: `docker cp devops-backend:/app/uploads/. <repo>/backend/prisma/snapshot/uploads`.
  `scripts/export-snapshot.mjs` writes to `prisma/snapshot/data.json`; keep the
  `TABLES` list in sync with new models (and mirror it in
  `prisma/restore-snapshot.ts`).
- Production update after `git pull`: `bash scripts/deploy-update.sh`.
  That builds images, runs `prisma db push` before the new API starts, and
  upserts new grants. Never run the snapshot seeder (`prisma/seed.ts`) on a live
  database — it clears every table. Seeding is only for a brand-new database;
  local seed work lives in `backend/prisma/internal-seed/`.
- Local dev DB override:
  `DATABASE_URL="postgresql://devops:devops123@localhost:5432/devops?schema=public"`.
  Docker images are built, not volume-mounted: rebuilding is required after
  code changes.
- TLS terminates at the WAF; origin nginx is HTTP-only. Never re-add SSL or
  HTTP→HTTPS redirect blocks (it crash-looped once).

## Reference guides

- Public helpdesk portal go-live: `docs/HELPDESK_PUBLIC_PORTAL.md`
  (DNS/WAF, SMTP, Turnstile, Settings → Helpdesk Portal, verification, security).

## Constraints & decisions already made

- **No paid AI integrations.** Anthropic Claude quotation analysis was removed
  (SDK, endpoint, model, UI); do not reintroduce paid LLM APIs without explicit
  budget approval.
- Fees/UI text is English; money is MYR unless the row says otherwise.
- External vendor portal lives at `/portal/rfq/:token` with hashed tokens —
  no staff auth, no competitor data.
- Use `pnpm`-free npm scripts; backend `tsc` has some pre-existing Express 4
  typing errors (Docker builds use `tsc || true`), but new files must
  typecheck cleanly.
- Vite dev server proxies `/api` and `/socket.io` to `localhost:8080`.

## Before finishing a task

1. `npx tsc --noEmit` in `frontend` and a filtered `tsc` in `backend` for
   touched files.
2. `npm run build` in `frontend`; rebuild the affected Docker image(s).
3. Verify the API path you changed with a real request (login as
   `it@map2u.com.my` / `ChangeMe!2026` locally) and clean up any test rows and
   numbering counters you advanced.
4. Check permission guards and notification links for the new surface.

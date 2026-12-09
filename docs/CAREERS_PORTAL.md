# Careers Portal

Public hiring applications are served on a dedicated `careers.<domain>` hostname. TLS terminates at the WAF; origin nginx stays HTTP-only, as with the helpdesk portal.

## Flow

1. HR maintains positions, grades and rich-text job descriptions under **Human Resources → Positions**. Grades come from `job_grade` in Settings → Reference data.
2. A user with `hr.hiring.request.create` submits a personnel request under **Human Resources → Hiring**. Division comes from the existing `division` reference group; the estimated salary range is optional.
3. Approval follows the `hiring` policy in Settings → Approval Policies. Department-specific policies win over the global one. Amount tiers apply only when the request has a salary estimate; otherwise `defaultRequiredApprovals` sets the chain length.
4. After final approval, HR prepares the opening (title, snapshot description, closing date) and publishes it. Publication is refused while any approval row is pending.
5. Applicants visit `/careers`, verify their email with a 6-digit OTP (Turnstile on the request), and submit contact details, expected salary, earliest start date and one PDF/DOC/DOCX résumé (max 10 MB).
6. HR reviews applications, downloads résumés from a permission-guarded staff route, and may hire an applicant — creating a staff user with `must_change_password = true` and emailing a one-time setup link.

## Configuration

`Settings → Careers Portal` (superadmin only) stores `careers_portal.*` keys: `enabled`, `subdomain`, `turnstileSiteKey`, `turnstileSecretKey`, `staffNotifyEmail`. Only `enabled`, `subdomain` and the site key are exposed to anonymous visitors. In production, real Turnstile keys are required; the test secret is treated as unconfigured so captcha fails closed.

DNS and WAF must route `careers.<domain>` to the origin. `nginx/nginx.conf` has a `careers.*` server block with the `portal` rate-limit zone and a 12 MB body limit. Do not add SSL or an HTTP→HTTPS redirect to the origin.

## Security notes

- OTP codes and session tokens are stored only as SHA-256 hashes; a new code invalidates old tokens. Sessions last 12 hours and live in `sessionStorage`.
- Public endpoints return only published, open jobs with a strict field whitelist. Internal estimates, approval data and other applicants are never exposed.
- Résumés are stored with random filenames under `uploads/careers/<requestId>/` and served only through `GET /api/hr/hiring/applications/:id/resume` with `hr.applicant.view` or `hr.hiring.manage`.
- Job descriptions are sanitized on write (`backend/src/lib/sanitizeHtml.ts`) and render (`frontend/src/lib/sanitizeHtml.ts`).
- Onboarding emails a single-use password-reset link. The temporary password is random, bcrypt-hashed, never logged or returned.

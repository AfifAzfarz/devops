# Public Helpdesk Portal — setup & go-live guide

This guide takes a working MyWork Portal deployment and makes the **external
helpdesk portal** available to the public: anonymous users can submit a ticket,
receive an email acknowledgement, and track/reply with an emailed one-time code.
Everything runs on the existing application image; there is no separate service.

The portal routes are:

| Path | Purpose |
|---|---|
| `/portal` | Public submission form (no login) |
| `/portal/track` | “Email me a code” + ticket list |
| `/portal/tickets/:publicId` | One ticket with the external conversation |
| `/api/helpdesk/portal/*` | Public API used by those pages |

> Tickets submitted there land **Unassigned** in the normal internal helpdesk
> queue with `source = portal`. Staff triage them exactly like internal tickets.

---

## 0. Prerequisites

1. **A public hostname.** Either a subdomain — recommended:
   `helpdesk.example.com` — or the main site (`https://example.com/portal`).
2. **TLS at the WAF / load balancer.** The origin nginx is HTTP-only by design
   (TLS terminates upstream; never add SSL or HTTP→HTTPS redirects to
   `nginx/nginx.conf` — that has crash-looped this stack before).
3. **Working SMTP.** The portal relies on email for the tracking code and the
   acknowledgement. Without SMTP, submissions still succeed but the reporter
   gets nothing.
4. **Helpdesk configured internally.** At minimum:
   - a ticket category list (Settings → Reference data → *Helpdesk categories*),
   - the status list (`status_ticket`) and priorities (`ticket_priority`) left
     as seeded or adjusted,
   - staff who hold `helpdesk.ticket.view` / `helpdesk.ticket.manage`.
5. **Superadmin access** to configure the portal (the Settings → *Helpdesk
   Portal* tab is superadmin-only).

---

## 1. DNS and TLS

Create the DNS record for the chosen host and point it at your WAF/edge:

```
helpdesk.example.com  A      <WAF or server public IP>
# or
helpdesk.example.com  CNAME  <existing site hostname>
```

At the WAF:

- attach the TLS certificate for `helpdesk.example.com`,
- forward to the origin on **port 80** (the nginx container),
- keep the `Host` header intact.

### Nginx on the origin

`nginx/nginx.conf` already contains a dedicated `server_name helpdesk.*;`
block that:

- proxies `/api/` to the backend,
- gives `/api/helpdesk/portal/` the stricter `portal` rate-limit zone,
- serves the SPA for `/`, so `/portal`, `/portal/track` and ticket links work.

So a hostname beginning with `helpdesk.` works **without editing nginx**.
If you choose a different hostname, either rename the `server_name` line or use
the main site’s `/portal` path instead (no DNS change at all).

After changing nginx config: `docker compose restart nginx`.

---

## 2. Environment variables

On the production server, in the root `.env`:

```dotenv
# Public URL of the web app (used for links in email)
APP_URL=https://example.com
FRONTEND_URL=https://example.com

# SMTP — required for tracking codes and the auto-reply
SMTP_HOST=smtp.your-provider.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USERNAME=...
SMTP_PASSWORD=...
SMTP_FROM_ADDRESS=noreply@example.com
SMTP_FROM_NAME=Support Desk

# Existing values you should already have
JWT_SECRET=<long random secret>
DATABASE_URL=...
```

Notes:

- The helpdesk portal email links use the configured **portal subdomain** when
  one is set in Settings; otherwise they use `APP_URL`. Set `APP_URL` to the
  public site either way.
- `APP_URL` must be the URL the reporter can reach, not the API container name.
- Recreate the backend after env changes:
  ```bash
  docker compose up -d backend
  ```

---

## 3. Cloudflare Turnstile (captcha)

The portal is captcha-protected. It ships with Cloudflare’s **test keys**, which
always pass — fine for local testing, **not for production**.

1. In the Cloudflare dashboard → Turnstile → *Add widget*.
2. Add the hostname you will use (`helpdesk.example.com` or `example.com`).
3. Copy the **Site Key** and **Secret Key**.

You will paste both in step 4. The secret is write-only in the UI and is never
returned by the API.

> **Fail-closed:** in production the backend treats the test secret as “not
> configured” and rejects every portal mutation until a real secret is saved.
> If submissions return “Captcha verification failed”, the keys were not saved.

---

## 4. Configure the portal in the app

Sign in as the **superadmin**, then:

**Settings → Helpdesk Portal** (`/settings?tab=helpdesk-portal`)

| Field | What to enter |
|---|---|
| **Enable external portal** | On. While off, the public API returns 403 and the form shows “portal unavailable”. |
| **Portal subdomain** | `helpdesk.example.com` (host only — no `https://`, no path). Used to build links in emails and show the “Open portal” link. Leave empty if you serve the portal from the main site path. |
| **Turnstile site key** | The real Cloudflare site key from step 3. |
| **Turnstile secret key** | The real secret. Leaving it untouched on later saves keeps the stored value. |
| **Staff notification email** | Optional. Every new portal ticket also emails this address (in addition to the notification/bell entry). |
| **Auto-reply template** | Optional. Body of the acknowledgement email. Placeholders: `{name}` `{ticketNumber}` `{title}` `{email}` `{portalUrl}`. Empty = built-in wording. |

Click **Save**. The page shows the resolved public URL; open it to confirm it
loads the portal (the form should render, not “portal unavailable”).

---

## 5. Verify the public flow

### 5.1 Config endpoint

```bash
curl -s https://helpdesk.example.com/api/helpdesk/portal/config
```

Expected:

```json
{"data":{"enabled":true,"subdomain":"helpdesk.example.com","turnstileSiteKey":"..."}}
```

If `enabled` is false, the Settings toggle was not saved or the backend was not
recreated.

### 5.2 Submit a real test ticket

1. Open `https://helpdesk.example.com/portal`.
2. Fill name, email, title, description; complete the captcha; submit.
3. The page shows the ticket number and a tracking link.
4. The reporter address receives the **acknowledgement** email (and
   `staffNotifyEmail`, if set).
5. In the staff app → **Helpdesk Queue**, the ticket appears **Unassigned**
   with source `portal`. Assign and respond.

### 5.3 Tracking / OTP

1. Open `/portal/track`, enter the reporter email, complete the captcha.
2. A 6-digit code is emailed (valid for 10 minutes; five attempts per code).
   Confirming it issues a 12-hour portal session token for that email.
3. Enter the code → the ticket list for that email appears.
4. Open a ticket, add a public reply. Staff see it in the ticket conversation;
   staff replies are visible to the reporter.

### 5.4 Negative checks

- Portal disabled → submitting returns 403 and the form explains the portal is
  closed.
- Missing/invalid captcha → 403 “Captcha verification failed”.
- No SMTP → ticket succeeds but **no** email arrives; check
  `docker compose logs backend | grep "\[Email\]"`.

---

## 6. Security & operations checklist

- [ ] **Replace the Turnstile test keys** with real ones bound to your hostname.
      Production rejects submissions while the test secret is still in place.
- [ ] TLS only at the WAF; origin nginx remains HTTP (by design).
- [ ] SMTP credentials live in `.env`, never in the repo or database.
- [ ] Verify rate limits are active (both nginx and the API):
  - nginx: `/api/helpdesk/portal/` → 1 req/s, burst 10;
  - API: per-IP caps on submit, OTP request, OTP confirm, reads and comments.
- [ ] `app.set('trust proxy', 1)` is already configured, so client IPs through
      the WAF are real for rate limiting. Do not remove it.
- [ ] Public API responses never include the Turnstile secret, internal notes,
      assignee details or other reporters’ data.
- [ ] The portal accepts **no file attachments** (by design). If you need
      uploads, that is a new feature with its own malware/abuse review.
- [ ] Monitor `activity_log` and the helpdesk queue for abuse; the contact email
      is the identity key.
- [ ] The reporter can only see tickets that match their verified email.

---

## 7. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Page loads but says portal unavailable | `helpdesk_portal.enabled` is false | Settings → Helpdesk Portal → enable → Save |
| `404` / site shows the main app | DNS/WAF not routing the host, or `server_name` mismatch | Fix DNS/WAF; use a `helpdesk.` host or update `nginx.conf` |
| “Captcha verification failed” | Test secret replaced incorrectly, wrong hostname on the widget, or clock/network blocked | Re-copy both keys; add the exact hostname in Cloudflare; check backend can reach `challenges.cloudflare.com` |
| Ticket created but no email | SMTP missing/misconfigured | Check `docker compose logs backend \| grep "\[Email\]"`; fix `SMTP_*` and recreate backend |
| Tracking link in email points to the wrong host | `subdomain` not set and `APP_URL` wrong | Set the portal subdomain, or correct `APP_URL` |
| Reporter cannot see a ticket after OTP | Email differs (case/alias) or ticket belongs to another address | The email is the identity key; use the exact submission address |
| nginx rate-limits legitimate bursts | Portal zone is intentionally strict | Ask users to retry, or tune `limit_req zone=portal` in `nginx/nginx.conf` |

---

## 8. Local dry-run before production

1. Start the stack: `docker compose up -d` (or run Vite at `localhost:5173`
   with `/api` proxied to `localhost:8080`).
2. Leave the portal **enabled**. The **test** Turnstile keys always pass when
   the backend runs with `NODE_ENV=development` (Vite + `npm run dev`).
   Note: the Docker backend runs `NODE_ENV=production`, where the test secret is
   treated as unconfigured and portal mutations are rejected — for a Docker
   dry-run, paste real Cloudflare keys (or run the backend in dev mode).
3. Open `http://localhost:5173/portal` and submit; without SMTP the backend logs
   `[Email] Would send to …`, and the ticket appears in the queue with
   `source = portal`.
4. For OTP locally, check the backend log for the code (or configure MailHog and
   read it at `http://localhost:8025`).
5. When moving to production, repeat steps 3–5 with the **real** keys and SMTP.

---

## 9. One-page go-live order

1. DNS record + WAF TLS for the portal host.
2. `.env`: `APP_URL`, `FRONTEND_URL`, `SMTP_*`.
3. `docker compose up -d --build` (and `docker compose restart nginx` if nginx
   config changed).
4. Cloudflare Turnstile widget for the host.
5. Settings → Helpdesk Portal: enable, subdomain, real keys, notify email,
   template → Save.
6. `curl …/api/helpdesk/portal/config` → `enabled: true`.
7. Submit a real ticket, confirm the acknowledgement email and staff queue entry.
8. Run the tracking/OTP flow and reply from both sides.
9. Tick off the security checklist in section 6.

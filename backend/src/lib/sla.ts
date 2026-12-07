import crypto from "crypto";
import { slaTargetsFor } from "../services/helpdeskSlaSettings.service.js";

/**
 * Shared SLA deadlines for tickets.
 *
 * The targets live in Settings (Admin → Settings → Helpdesk SLA) and are read
 * through `slaTargetsFor`, so the external portal and the internal create
 * route issue the same promise — a priority means the same deadline whether
 * the ticket came from staff or from the public portal. The fallback constants
 * live with the settings service, next to the page that edits them, so there
 * is exactly one copy of the defaults.
 */

export async function computeSlaTimestamps(
  priority: string,
  now: Date
): Promise<{
  slaResponseAt: Date;
  slaResolutionAt: Date;
}> {
  const { responseHours, resolutionHours } = await slaTargetsFor(priority);
  return {
    slaResponseAt: new Date(now.getTime() + responseHours * 60 * 60 * 1000),
    slaResolutionAt: new Date(now.getTime() + resolutionHours * 60 * 60 * 1000),
  };
}

/** SHA-256 hex digest — how OTP codes and portal tokens are stored at rest. */
export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

/** Cryptographically strong 6-digit OTP. */
export function generateOtp(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/** 256 bits of entropy, URL-safe — the opaque portal session token. */
export function generatePortalToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

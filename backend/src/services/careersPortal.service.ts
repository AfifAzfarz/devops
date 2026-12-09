import prisma from "../config/database.js";
import { AppError } from "../lib/errors.js";
import { generateOtp, generatePortalToken, sha256 } from "../lib/sla.js";
import { sendEmail, careersOtpEmail } from "./email.service.js";

/**
 * OTP and opaque session handling for the anonymous careers portal.
 *
 * Same credential rules as the helpdesk portal: six-digit code hashed at rest,
 * 10-minute life, five guesses, one-minute resend throttle, 12-hour token that
 * is also stored only as a hash. Requesting a new code invalidates the old
 * token. The careers data is separate so neither portal can revoke the other.
 */
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_THROTTLE_MS = 60 * 1000;
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

export async function requestCareersOtp(
  email: string,
  ip?: string
): Promise<{ sent: boolean }> {
  const now = new Date();
  const normalized = email.trim().toLowerCase();
  if (!normalized) throw new AppError(400, "Email is required");

  const existing = await prisma.careerPortalSession.findUnique({ where: { email: normalized } });
  if (
    existing?.lastSentAt &&
    now.getTime() - existing.lastSentAt.getTime() < OTP_RESEND_THROTTLE_MS
  ) {
    throw new AppError(429, "A code was just sent — wait a minute before requesting another");
  }

  const code = generateOtp();
  await prisma.careerPortalSession.upsert({
    where: { email: normalized },
    create: {
      email: normalized,
      codeHash: sha256(code),
      codeExpiresAt: new Date(now.getTime() + OTP_TTL_MS),
      lastSentAt: now,
      requestIp: ip ?? null,
    },
    update: {
      codeHash: sha256(code),
      codeExpiresAt: new Date(now.getTime() + OTP_TTL_MS),
      attempts: 0,
      consumedAt: null,
      tokenHash: null,
      tokenExpiresAt: null,
      lastSentAt: now,
      requestIp: ip ?? existing?.requestIp ?? null,
    },
  });

  const sent = await sendEmail({ to: normalized, ...careersOtpEmail(code) });
  if (!process.env.SMTP_HOST) {
    console.log(`[Careers] Dev OTP for ${normalized}: ${code}`);
  }
  return { sent };
}

export async function confirmCareersOtp(
  email: string,
  code: string
): Promise<{ token: string; expiresIn: number }> {
  const normalized = email.trim().toLowerCase();
  const now = new Date();
  const session = await prisma.careerPortalSession.findUnique({ where: { email: normalized } });
  const codeHash = sha256(String(code ?? "").trim());

  const dead =
    !session ||
    session.consumedAt !== null ||
    session.attempts >= OTP_MAX_ATTEMPTS ||
    session.codeExpiresAt.getTime() <= now.getTime() ||
    session.codeHash !== codeHash;

  if (dead) {
    if (session && session.consumedAt === null && session.codeHash !== codeHash) {
      await prisma.careerPortalSession.update({
        where: { id: session.id },
        data: { attempts: { increment: 1 } },
      });
    }
    throw new AppError(400, "Invalid or expired code. Request a new one.");
  }

  const token = generatePortalToken();
  await prisma.careerPortalSession.update({
    where: { id: session.id },
    data: {
      consumedAt: now,
      tokenHash: sha256(token),
      tokenExpiresAt: new Date(now.getTime() + TOKEN_TTL_MS),
    },
  });
  return { token, expiresIn: Math.floor(TOKEN_TTL_MS / 1000) };
}

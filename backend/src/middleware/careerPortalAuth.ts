import { NextFunction, Response } from "express";
import prisma from "../config/database.js";
import { AppError } from "../lib/errors.js";
import { sha256 } from "../lib/sla.js";
import { getCareersConfig } from "../services/careerPortalSettings.service.js";
import { RequestWithUser } from "../types/index.js";

/**
 * Guard for authenticated careers-portal endpoints. The browser holds an
 * opaque token; only its hash is stored, so a new OTP request or disabling the
 * portal invalidates outstanding sessions immediately.
 */
export async function requireCareersAuth(
  req: RequestWithUser,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const header = req.headers.authorization;
    const [scheme, token] = header?.split(" ") ?? [];
    if (scheme !== "Bearer" || !token) throw new AppError(401, "Portal session required");

    const config = await getCareersConfig();
    if (!config.enabled) throw new AppError(403, "The careers portal is currently unavailable");

    const session = await prisma.careerPortalSession.findFirst({
      where: {
        tokenHash: sha256(token),
        consumedAt: { not: null },
        tokenExpiresAt: { gt: new Date() },
      },
    });
    if (!session) throw new AppError(401, "Portal session expired. Verify again.");

    req.portal = { email: session.email, sessionId: session.id };
    next();
  } catch (error) {
    next(error);
  }
}

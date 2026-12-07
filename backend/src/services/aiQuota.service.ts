import prisma from "../config/database.js";
import { getAiConfig } from "./aiGateway.service.js";
import { AppError } from "../lib/errors.js";

/**
 * Per-user AI rate limiting.
 *
 * Every platform user shares one gateway key, so this service is the only
 * per-person control: before a chat call, count this user's usage from
 * `ai_usage_logs` — chat requests over the last hour, tokens since local
 * midnight — and refuse with a 429 the moment either limit is hit. Counts
 * come from the database rather than an in-memory counter, so the limit
 * survives restarts and is visible (and editable) on the Usage page.
 *
 * Limits resolve per user first (`users.ai_hourly_limit` /
 * `ai_daily_token_limit`), falling back to the global defaults in the
 * `ai_gateway.*` settings. A user with no rows and no overrides simply gets
 * the platform default.
 */

export interface AiQuotaStatus {
  hourlyLimit: number;
  dailyTokenLimit: number;
  requestsLastHour: number;
  tokensToday: number;
  /** Seconds until the hourly window clears, when exhausted. */
  retryAfterSeconds: number | null;
}

interface QuotaUser {
  id: number;
  aiHourlyLimit: number | null;
  aiDailyTokenLimit: number | null;
}

/** Local midnight — tokens-per-day reads the same clock the user sees. */
function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export async function getAiQuotaStatus(user: QuotaUser): Promise<AiQuotaStatus> {
  const config = await getAiConfig();
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);

  const [requestsLastHour, tokensToday] = await Promise.all([
    prisma.aiUsageLog.count({
      where: { userId: user.id, route: "chat", createdAt: { gte: hourAgo } },
    }),
    prisma.aiUsageLog.aggregate({
      where: { userId: user.id, createdAt: { gte: startOfToday() } },
      _sum: { totalTokens: true },
    }),
  ]);

  const hourlyLimit = user.aiHourlyLimit ?? config.defaultHourlyLimit;
  const dailyTokenLimit = user.aiDailyTokenLimit ?? config.defaultDailyTokenLimit;

  // When the hourly bucket is full, the oldest request in it leaves the window
  // one second after its birthday — report that, not a guess.
  let retryAfterSeconds: number | null = null;
  if (requestsLastHour >= hourlyLimit) {
    const oldest = await prisma.aiUsageLog.findFirst({
      where: { userId: user.id, route: "chat", createdAt: { gte: hourAgo } },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    });
    if (oldest) {
      retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest.createdAt.getTime() + 60 * 60 * 1000 - Date.now()) / 1000)
      );
    }
  }

  return {
    hourlyLimit,
    dailyTokenLimit,
    requestsLastHour,
    tokensToday: tokensToday._sum.totalTokens ?? 0,
    retryAfterSeconds,
  };
}

/**
 * Refuse the request with 429 when either limit is spent. Called before the
 * upstream call in the chat route — after it, the tokens are already spent.
 */
export async function checkAiQuota(user: QuotaUser): Promise<AiQuotaStatus> {
  const status = await getAiQuotaStatus(user);

  if (status.requestsLastHour >= status.hourlyLimit) {
    const minutes = Math.max(1, Math.ceil((status.retryAfterSeconds ?? 60) / 60));
    throw new AppError(
      429,
      `Hourly AI limit reached (${status.hourlyLimit} messages/hour). Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`
    );
  }
  if (status.tokensToday >= status.dailyTokenLimit) {
    throw new AppError(
      429,
      `Daily AI token limit reached (${status.dailyTokenLimit.toLocaleString("en-MY")} today). Your allowance resets at midnight.`
    );
  }

  return status;
}

/** Set one user's personal limits. `null` clears back to the global default. */
export async function setUserAiLimits(
  userId: number,
  limits: { hourlyLimit: number | null; dailyTokenLimit: number | null }
): Promise<void> {
  const positive = (value: number | null): number | null =>
    value === null || (Number.isFinite(value) && value > 0) ? value : null;

  await prisma.user.update({
    where: { id: userId },
    data: {
      aiHourlyLimit: positive(limits.hourlyLimit),
      aiDailyTokenLimit: positive(limits.dailyTokenLimit),
    },
  });
}

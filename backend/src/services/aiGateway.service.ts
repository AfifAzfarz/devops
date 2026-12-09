import prisma from "../config/database.js";
import axios from "axios";
import { AppError } from "../lib/errors.js";

/**
 * AI gateway configuration — the OpenAI-compatible endpoint this platform
 * orchestrates (the GPU VM). Nothing here runs a model; the service only
 * knows where the endpoint is, which key opens it, and which models to ask
 * for, then exposes narrow helpers (test connection, model list, streaming
 * chat, embeddings) for the routes above it.
 *
 * Settings live in the generic `Setting` table under the `ai_gateway.` prefix,
 * edited at Admin → Settings → AI. Environment variables (`AI_GATEWAY_*`) are
 * only the fallback defaults, so a fresh deployment reads sensibly before
 * anyone opens the tab — the same precedence as the helpdesk portal settings.
 *
 * The API key is write-only from the API's point of view: reads return a
 * masked hint, and an empty value on save keeps whatever is stored (the
 * Turnstile-secret pattern).
 */

export const AI_SETTING_PREFIX = "ai_gateway.";
export const AI_SETTING_GROUP = "ai_gateway";

export interface AiGatewayConfig {
  /** OpenAI-compatible base URL, including /v1. */
  baseUrl: string;
  /**
   * Separate embeddings endpoint. The GPU VM's gateway does not serve
   * /v1/embeddings, so this points at the self-hosted FastEmbed container
   * by default. Falls back to `baseUrl` if one endpoint serves both.
   */
  embedBaseUrl: string;
  /** Bearer key for the gateway. Never leave the server. */
  apiKey: string;
  /** Default chat model id (general assistant). */
  chatModel: string;
  /** Vision model id for image attachments. */
  visionModel: string;
  /** Embedding model id for the knowledgebase. */
  embedModel: string;
  /** Vector dimension the kb_chunks column was created with. */
  embeddingDim: number;
  /**
   * Sampling temperature for chat. Lower = more deterministic wording;
   * a small model tends to produce clipped phrases at high temperatures.
   */
  temperature: number;
  /** Default per-user chat-requests-per-hour cap (user override can lower/raise). */
  defaultHourlyLimit: number;
  /** Default per-user tokens-per-day cap. */
  defaultDailyTokenLimit: number;
}

const DEFAULTS = {
  baseUrl: process.env.AI_GATEWAY_BASE_URL || "https://intelligent.map2u.com.my/v1",
  embedBaseUrl: process.env.AI_EMBED_BASE_URL || process.env.AI_GATEWAY_BASE_URL || "http://embeddings:8090/v1",
  apiKey: process.env.AI_GATEWAY_API_KEY || "",
  chatModel: process.env.AI_GATEWAY_CHAT_MODEL || "qwen2.5:7b-instruct",
  visionModel: process.env.AI_GATEWAY_VISION_MODEL || "qwen2.5vl:7b",
  embedModel: process.env.AI_GATEWAY_EMBED_MODEL || "bge-large-en-v1.5",
  embeddingDim: Number(process.env.AI_GATEWAY_EMBEDDING_DIM) || 1024,
  temperature: Number(process.env.AI_GATEWAY_TEMPERATURE) || 0.3,
  defaultHourlyLimit: Number(process.env.AI_GATEWAY_HOURLY_LIMIT) || 30,
  defaultDailyTokenLimit: Number(process.env.AI_GATEWAY_DAILY_TOKEN_LIMIT) || 200_000,
};

function coerceNumber(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
}

export async function getAiConfig(): Promise<AiGatewayConfig> {
  const rows = await prisma.setting.findMany({
    where: { key: { startsWith: AI_SETTING_PREFIX } },
  });
  const map = new Map(rows.map((row) => [row.key, row.value]));
  const read = (suffix: string): unknown => map.get(`${AI_SETTING_PREFIX}${suffix}`);

  return {
    baseUrl: String(read("baseUrl") ?? DEFAULTS.baseUrl).replace(/\/+$/, ""),
    embedBaseUrl: String(read("embedBaseUrl") ?? DEFAULTS.embedBaseUrl).replace(/\/+$/, ""),
    apiKey: String(read("apiKey") ?? DEFAULTS.apiKey),
    chatModel: String(read("chatModel") ?? DEFAULTS.chatModel),
    visionModel: String(read("visionModel") ?? DEFAULTS.visionModel),
    embedModel: String(read("embedModel") ?? DEFAULTS.embedModel),
    embeddingDim: coerceNumber(read("embeddingDim"), DEFAULTS.embeddingDim),
    temperature: (() => {
      const n = Number(read("temperature"));
      return Number.isFinite(n) && n >= 0 && n <= 2 ? n : DEFAULTS.temperature;
    })(),
    defaultHourlyLimit: coerceNumber(read("defaultHourlyLimit"), DEFAULTS.defaultHourlyLimit),
    defaultDailyTokenLimit: coerceNumber(
      read("defaultDailyTokenLimit"),
      DEFAULTS.defaultDailyTokenLimit
    ),
  };
}

/** The shape the settings API returns — the key is never included whole. */
export interface AiGatewayPublicConfig extends Omit<AiGatewayConfig, "apiKey"> {
  apiKeySet: boolean;
  /** Last 4 characters, so the operator can tell which key is stored. */
  apiKeyHint: string;
}

export function toPublicConfig(config: AiGatewayConfig): AiGatewayPublicConfig {
  return {
    baseUrl: config.baseUrl,
    embedBaseUrl: config.embedBaseUrl,
    chatModel: config.chatModel,
    visionModel: config.visionModel,
    embedModel: String(config.embedModel),
    embeddingDim: config.embeddingDim,
    temperature: config.temperature,
    defaultHourlyLimit: config.defaultHourlyLimit,
    defaultDailyTokenLimit: config.defaultDailyTokenLimit,
    apiKeySet: Boolean(config.apiKey),
    apiKeyHint: config.apiKey ? `••••${config.apiKey.slice(-4)}` : "",
  };
}

/**
 * Test the gateway: GET /models with the configured key. Returns the model id
 * list on success so the UI can show exactly what the endpoint serves.
 */
export async function testAiConnection(): Promise<
  { ok: true; models: string[] } | { ok: false; status: number; message: string }
> {
  const config = await getAiConfig();
  if (!config.baseUrl || !config.apiKey) {
    return { ok: false, status: 400, message: "Base URL and API key must be configured first" };
  }

  try {
    const upstream = await fetch(`${config.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${config.apiKey}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!upstream.ok) {
      const text = await upstream.text().catch(() => "");
      return {
        ok: false,
        status: upstream.status,
        message: `Gateway returned ${upstream.status}${text ? `: ${text.slice(0, 200)}` : ""}`,
      };
    }
    const body = (await jsonBody(upstream)) as { data?: { id?: string }[] };
    const models = Array.isArray(body?.data)
      ? body.data.map((m) => m?.id).filter((id): id is string => Boolean(id))
      : [];
    return { ok: true, models };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      message: `Cannot reach gateway: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

async function jsonBody(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

/**
 * Model ids to offer. The operators' curated list wins when set (a GPU box
 * serves exactly what was pulled on it — the model list endpoint of some
 * gateways also lists embed/vision models indistinguishably); otherwise the
 * gateway is asked. Never throws: an unreachable GPU must not break a page.
 */
export async function listAiModels(): Promise<{ models: string[]; source: "curated" | "upstream" | "none" }> {
  const config = await getAiConfig();

  const rows = await prisma.setting.findMany({
    where: { key: `${AI_SETTING_PREFIX}allowedModels` },
  });
  const curated = String(rows[0]?.value ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  if (curated.length > 0) return { models: curated, source: "curated" };

  if (config.baseUrl && config.apiKey) {
    const result = await testAiConnection();
    if (result.ok && result.models.length > 0) return { models: result.models, source: "upstream" };
  }

  return { models: [], source: "none" };
}

/**
 * Open the streaming chat-completions call.
 *
 * Returns the undecoded Node stream — the chat service pipes it to the client
 * byte-for-byte (SSE passthrough) and reads the tail for the usage chunk.
 * The caller owns aborting: `res.on('close')` there must destroy this request
 * or the GPU keeps generating for a client that has gone.
 */
export async function openChatCompletionStream(
  body: Record<string, unknown>
): Promise<{ ok: true; stream: NodeJS.ReadableStream; status: number; contentType: string } | { ok: false; status: number; message: string }> {
  const config = await getAiConfig();
  if (!config.baseUrl || !config.apiKey) {
    return { ok: false, status: 503, message: "AI gateway is not configured. Contact an administrator." };
  }

  try {
    // axios rather than fetch: the rest of the backend already speaks axios,
    // and `responseType: "stream"` yields the Node stream the relay pipes.
    const upstream = await axios.post(`${config.baseUrl}/chat/completions`, body, {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      responseType: "stream",
      timeout: 300_000,
      // Full 2xx handling is done below — non-2xx responses carry the error
      // body we want to relay verbatim, not throw on.
      validateStatus: () => true,
    });

    if (upstream.status >= 400) {
      const text = await streamToString(upstream.data);
      return { ok: false, status: upstream.status, message: text || `Gateway returned ${upstream.status}` };
    }

    return {
      ok: true,
      stream: upstream.data,
      status: upstream.status,
      contentType: String(upstream.headers["content-type"] ?? "text/event-stream"),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, status: 502, message: `Cannot reach AI gateway: ${message}` };
  }
}

/**
 * Embed a batch of texts. Returns one vector per input, in order.
 *
 * Ollama exposes embeddings under /v1/embeddings only from 0.3.4; older
 * builds answer /api/embeddings with a different shape. Both shapes are
 * accepted here so a slightly-stale VM keeps working: the OpenAI shape wins
 * when present.
 */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const config = await getAiConfig();
  if (!config.embedBaseUrl) {
    throw new AppError(503, "Embeddings endpoint is not configured");
  }
  if (String(config.embedModel).trim() === "") {
    throw new AppError(503, "No embedding model configured");
  }

  const { data } = await axios.post(
    `${config.embedBaseUrl}/embeddings`,
    { model: String(config.embedModel), input: texts },
    {
      // The self-hosted embeddings container is on the internal Docker
      // network and needs no key. If an operator points this at a keyed
      // endpoint, the same gateway key is sent.
      headers:
        config.embedBaseUrl === config.baseUrl && config.apiKey
          ? { Authorization: `Bearer ${config.apiKey}` }
          : {},
      timeout: 180_000,
    }
  );

  const vectors: number[][] = [];
  if (Array.isArray(data?.data)) {
    // OpenAI shape: { data: [{ embedding: [...] }, ...] }
    for (const item of data.data) {
      if (Array.isArray(item?.embedding)) vectors.push(item.embedding.map(Number));
    }
  } else if (Array.isArray(data?.embeddings)) {
    // Ollama native shape: { embeddings: [[...], ...] }
    for (const item of data.embeddings) {
      if (Array.isArray(item)) vectors.push(item.map(Number));
    }
  }

  if (vectors.length !== texts.length) {
    throw new AppError(502, `Embedding returned ${vectors.length} vectors for ${texts.length} inputs`);
  }

  const dim = (await getAiConfig()).embeddingDim;
  if (vectors[0].length !== dim) {
    throw new AppError(
      502,
      `Embedding dimension mismatch: model returns ${vectors[0].length}, database expects ${dim}. Re-configure the embedding model or re-create the knowledgebase.`
    );
  }

  return vectors;
}

async function streamToString(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

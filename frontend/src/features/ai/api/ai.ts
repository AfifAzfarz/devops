import apiClient from '@/api/client';

/**
 * AI Assistant API client.
 *
 * All calls except chat go through the shared axios instance (Bearer token,
 * 401 redirect). Chat is the one NDJSON stream in the app — axios buffers the
 * whole response, so it uses fetch with a ReadableStream reader instead. The
 * token comes from the same localStorage key the axios interceptor reads.
 */

export interface AiConversation {
  id: number;
  publicId: string | null;
  title: string;
  model: string | null;
  promptId: number | null;
  lastMessageAt: string | null;
  createdAt: string;
  _count?: { messages: number };
}

export interface AiMessage {
  id: number;
  conversationId: number;
  role: 'user' | 'assistant' | 'system';
  content: string;
  model: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  createdAt: string;
}

export interface AiAttachment {
  id: number;
  conversationId: number;
  filename: string;
  originalName: string;
  mimeType: string;
  size: number;
  promotedDocId: number | null;
  createdAt: string;
}

export interface AiConversationDetail extends AiConversation {
  messages: AiMessage[];
  attachments: AiAttachment[];
}

export interface AiModelList {
  models: string[];
  source: 'curated' | 'upstream' | 'none';
}

export interface AiPromptSummary {
  id: number;
  name: string;
  description: string | null;
  isDefault: boolean;
}

export interface AiQuota {
  hourlyLimit: number;
  dailyTokenLimit: number;
  requestsLastHour: number;
  tokensToday: number;
  retryAfterSeconds: number | null;
}

/** Frames emitted by POST /api/ai/chat, one JSON object per line. */
export type ChatFrame =
  | { type: 'start'; conversationId: number; model: string }
  | { type: 'delta'; text: string }
  | { type: 'sources'; sources: { documentTitle: string; chunkIndex: number; score: number }[]; durationMs: number }
  | { type: 'quota' } & AiQuota
  | { type: 'done' }
  | { type: 'error'; status: number; message: string };

export const aiApi = {
  conversations: () =>
    apiClient.get<{ data: AiConversation[] }>('/ai/conversations').then((r) => r.data.data),

  conversation: (id: number) =>
    apiClient.get<{ data: AiConversationDetail }>(`/ai/conversations/${id}`).then((r) => r.data.data),

  createConversation: (input: { title?: string; model?: string; promptId?: number | null }) =>
    apiClient.post<{ data: AiConversation }>('/ai/conversations', input).then((r) => r.data.data),

  deleteConversation: (id: number) => apiClient.delete(`/ai/conversations/${id}`),

  renameConversation: (id: number, title: string) =>
    apiClient
      .patch<{ data: AiConversation }>(`/ai/conversations/${id}`, { title })
      .then((r) => r.data.data),

  uploadAttachments: (conversationId: number, files: File[]) => {
    const form = new FormData();
    files.forEach((file) => form.append('files', file));
    // The shared client pins Content-Type to application/json — passing
    // undefined lets axios set the multipart boundary itself (multer gotcha).
    return apiClient
      .post<{ data: AiAttachment[] }>(`/ai/conversations/${conversationId}/attachments`, form, {
        headers: { 'Content-Type': undefined },
      })
      .then((r) => r.data.data);
  },

  attachmentUrl: (id: number) => `/api/ai/attachments/${id}/download`,

  promoteAttachment: (id: number, title?: string) =>
    apiClient.post(`/ai/attachments/${id}/promote`, { title }).then((r) => r.data.data),

  models: () => apiClient.get<{ data: AiModelList }>('/ai/models').then((r) => r.data.data),
  prompts: () => apiClient.get<{ data: AiPromptSummary[] }>('/ai/prompts').then((r) => r.data.data),
  myUsage: () =>
    apiClient
      .get<{ data: { quota: AiQuota; totals: { route: string; _count: { _all: number }; _sum: { totalTokens: number | null } }[] } }>(`/ai/usage/mine`)
      .then((r) => r.data.data),
};

/**
 * Stream one chat turn. Yields parsed frames; the caller owns the
 * AbortController for a Stop button. Errors from the transport surface here;
 * gateway errors arrive as an `error` frame inside the stream.
 */
export async function* streamChat(
  input: {
    conversationId?: number;
    message: string;
    model?: string | null;
    promptId?: number | null;
    attachmentIds?: number[];
  },
  signal?: AbortSignal
): AsyncGenerator<ChatFrame> {
  const token = localStorage.getItem('token');
  const response = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/x-ndjson',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(input),
    signal,
  });

  if (!response.ok || !response.body) {
    // A 429 carries a JSON error envelope before streaming starts.
    const text = await response.text().catch(() => '');
    let message = text || `Chat failed (${response.status})`;
    try {
      const json = JSON.parse(text);
      message = json.error || json.message || message;
    } catch {
      // Plain text error.
    }
    const error = new Error(message) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // One JSON object per newline — a chunk may carry several frames, or
      // only part of one, so split and keep the tail.
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          yield JSON.parse(line) as ChatFrame;
        } catch {
          // Ignore a malformed frame rather than killing the stream.
        }
      }
    }
    if (buffer.trim()) {
      try {
        yield JSON.parse(buffer) as ChatFrame;
      } catch {
        // Truncated final frame — the server closes cleanly with `done`.
      }
    }
  } finally {
    reader.releaseLock();
  }
}

// ── Knowledgebase admin ─────────────────────────────────────────────────────

export interface KbDocument {
  id: number;
  title: string;
  sourceType: string;
  mimeType: string | null;
  status: 'pending' | 'processing' | 'ready' | 'failed';
  errorMessage: string | null;
  chunkCount: number;
  isActive: boolean;
  createdAt: string;
  uploadedByUser?: { id: number; name: string } | null;
}

export interface KbChunk {
  id: number;
  chunk_index: number;
  content: string;
  token_estimate: number;
  has_embedding: boolean;
}

export interface KbPrompt {
  id: number;
  name: string;
  description: string | null;
  systemPrompt: string;
  isDefault: boolean;
  isActive: boolean;
}

export const aiKbApi = {
  documents: () => apiClient.get<{ data: KbDocument[] }>('/ai/kb/documents').then((r) => r.data.data),

  chunks: (id: number) =>
    apiClient
      .get<{ data: { document: KbDocument; chunks: KbChunk[] } }>(`/ai/kb/documents/${id}/chunks`)
      .then((r) => r.data.data),

  upload: (files: File[], text: string, title: string) => {
    const form = new FormData();
    files.forEach((file) => form.append('files', file));
    if (text.trim()) form.append('text', text.trim());
    if (title.trim()) form.append('title', title.trim());
    return apiClient
      .post<{ data: KbDocument[] }>('/ai/kb/documents', form, {
        headers: { 'Content-Type': undefined },
      })
      .then((r) => r.data.data);
  },

  reindex: (id: number) => apiClient.post(`/ai/kb/documents/${id}/reindex`),
  setActive: (id: number, isActive: boolean) =>
    apiClient.patch(`/ai/kb/documents/${id}`, { isActive }),
  remove: (id: number) => apiClient.delete(`/ai/kb/documents/${id}`),

  search: (query: string, k = 8) =>
    apiClient
      .post<{ data: { documentTitle: string; chunkIndex: number; content: string; score: number }[] }>(
        '/ai/kb/search',
        { query, k }
      )
      .then((r) => r.data.data),

  prompts: () => apiClient.get<{ data: KbPrompt[] }>('/ai/kb/prompts').then((r) => r.data.data),
  createPrompt: (input: Omit<KbPrompt, 'id'>) =>
    apiClient.post<{ data: KbPrompt }>('/ai/kb/prompts', input).then((r) => r.data.data),
  updatePrompt: (id: number, input: Omit<KbPrompt, 'id'>) =>
    apiClient.put<{ data: KbPrompt }>(`/ai/kb/prompts/${id}`, input).then((r) => r.data.data),
  deletePrompt: (id: number) => apiClient.delete(`/ai/kb/prompts/${id}`),

  usage: () =>
    apiClient
      .get<{
        data: {
          id: number;
          name: string;
          email: string;
          aiHourlyLimit: number | null;
          aiDailyTokenLimit: number | null;
          requestsLastHour: number;
          tokensToday: number;
        }[];
      }>('/ai/kb/usage')
      .then((r) => r.data.data),

  setLimits: (userId: number, hourlyLimit: number | null, dailyTokenLimit: number | null) =>
    apiClient.put(`/ai/kb/usage/limits/${userId}`, { hourlyLimit, dailyTokenLimit }),
};

// ── Admin settings tab ───────────────────────────────────────────────────────

export interface AiGatewayPublicConfig {
  baseUrl: string;
  embedBaseUrl: string;
  chatModel: string;
  visionModel: string;
  embedModel: string;
  embeddingDim: number;
  temperature: number;
  defaultHourlyLimit: number;
  defaultDailyTokenLimit: number;
  apiKeySet: boolean;
  apiKeyHint: string;
}

export const aiSettingsApi = {
  get: () =>
    apiClient.get<{ data: AiGatewayPublicConfig }>('/settings/ai').then((r) => r.data.data),
  save: (input: AiGatewayPublicConfig & { apiKey?: string }) =>
    apiClient.put<{ data: AiGatewayPublicConfig }>('/settings/ai', input).then((r) => r.data.data),
  test: () =>
    apiClient
      .post<{ success: boolean; data?: { models: string[] }; message?: string }>('/settings/ai/test')
      .then((r) => r.data),
};

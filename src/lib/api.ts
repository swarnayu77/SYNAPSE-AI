import type { ChatMessage, CitationItem } from './types';

let memoryBearerToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryBearerToken = token;
}

export function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'SynapseAI',
    ...extra,
  };
  if (memoryBearerToken) {
    headers['Authorization'] = `Bearer ${memoryBearerToken}`;
  }
  return headers;
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const isFormData = options.body instanceof FormData;
  const headers = getAuthHeaders(
    isFormData
      ? (options.headers as Record<string, string>)
      : { 'Content-Type': 'application/json', ...(options.headers as Record<string, string>) }
  );

  const res = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (!res.ok) {
    let errText = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) errText = data.error;
    } catch {
      // Keep default message
    }
    const err = new Error(errText) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  return res.json() as Promise<T>;
}

export interface StreamCallbacks {
  signal: AbortSignal;
  onMeta: (meta: {
    conversationId: string;
    userMessageId: string;
    citations: CitationItem[];
    retrievalMs: number;
    cacheHit: boolean;
    totalCandidates: number;
  }) => void;
  onDelta: (text: string) => void;
  onDone: (message: ChatMessage) => void;
  onError: (message: string) => void;
}

export async function streamChat(
  payload: {
    conversationId?: string;
    query: string;
    mode: 'chat' | 'search' | 'research';
    documentIds?: string[];
  },
  callbacks: StreamCallbacks
): Promise<void> {
  const res = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    credentials: 'include',
    body: JSON.stringify(payload),
    signal: callbacks.signal,
  });

  if (!res.ok) {
    let errMsg = `Stream request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) errMsg = data.error;
    } catch {
      // ignore
    }
    callbacks.onError(errMsg);
    return;
  }

  const reader = res.body?.getReader();
  if (!reader) {
    callbacks.onError('Streaming response body is unavailable.');
    return;
  }

  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx: number;
    while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
      const rawEvent = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);

      let eventType = 'message';
      let dataStr = '';
      for (const line of rawEvent.split('\n')) {
        if (line.startsWith('event:')) eventType = line.slice(6).trim();
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }

      if (!dataStr) continue;
      try {
        const parsed = JSON.parse(dataStr);
        if (eventType === 'meta') callbacks.onMeta(parsed);
        else if (eventType === 'delta') callbacks.onDelta(parsed.text || '');
        else if (eventType === 'done') callbacks.onDone(parsed.message);
        else if (eventType === 'error') callbacks.onError(parsed.error || 'Stream error');
      } catch {
        // Ignore malformed partial chunk
      }
    }
  }
}

export function sanitizeInternalNext(raw: string | null | undefined): string {
  const allowed = new Set([
    '/',
    '/?mode=search',
    '/?mode=research',
    '/library',
    '/compare',
    '/graph',
    '/research',
    '/reports',
    '/history',
    '/analytics',
    '/memory',
    '/settings',
  ]);
  if (!raw) return '/';
  return allowed.has(raw) ? raw : '/';
}

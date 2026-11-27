const TOKEN_KEY = 'prepzo_auth_token';
const OFFLINE_QUEUE_KEY = 'prepzo_offline_queue';

export function getStoredToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredToken(token: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage quota errors
  }
}

export interface QueuedMutation {
  id: string;
  url: string;
  method: string;
  body: unknown;
  queuedAt: string;
}

export function getOfflineQueue(): QueuedMutation[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedMutation[]) : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(items: QueuedMutation[]): void {
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items));
  } catch {
    // ignore
  }
}

export async function apiRequest<T = unknown>(
  url: string,
  options: { method?: string; body?: unknown; queueIfOffline?: boolean } = {}
): Promise<T> {
  const method = options.method || 'GET';
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(url, {
      method,
      headers,
      credentials: 'include',
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data && data.error) || `Request failed (${res.status})`);
    }
    return data as T;
  } catch (err) {
    if (
      options.queueIfOffline &&
      method !== 'GET' &&
      typeof navigator !== 'undefined' &&
      !navigator.onLine
    ) {
      const queue = getOfflineQueue();
      queue.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        url,
        method,
        body: options.body,
        queuedAt: new Date().toISOString(),
      });
      saveOfflineQueue(queue);
      throw new Error('OFFLINE_QUEUED');
    }
    throw err;
  }
}

export async function flushOfflineQueue(): Promise<number> {
  const queue = getOfflineQueue();
  if (queue.length === 0) return 0;

  const remaining: QueuedMutation[] = [];
  let flushed = 0;

  for (const item of queue) {
    try {
      await apiRequest(item.url, { method: item.method, body: item.body });
      flushed += 1;
    } catch {
      remaining.push(item);
    }
  }
  saveOfflineQueue(remaining);
  return flushed;
}

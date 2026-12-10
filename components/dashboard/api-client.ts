import type { ApiEnvelope } from '@telestore/shared';

export class DashboardApiError extends Error {
  public readonly code: string;
  public readonly retryable: boolean;

  constructor(message: string, code = 'API_ERROR', retryable = false) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}

export async function apiFetch<T>(
  path: string,
  token: string | null,
  options?: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  }
): Promise<T> {
  const headers: Record<string, string> = {
    ...options?.headers,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (options?.body !== undefined && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(path, {
    method: options?.method ?? 'GET',
    headers,
    body:
      options?.body instanceof FormData
        ? options.body
        : options?.body !== undefined
          ? JSON.stringify(options.body)
          : undefined,
  });

  const payload = (await res.json()) as ApiEnvelope<T>;
  if (!res.ok || !payload.success) {
    throw new DashboardApiError(
      payload.error?.message ?? `Request failed (${res.status})`,
      payload.error?.code ?? 'API_ERROR',
      Boolean(payload.error?.retryable)
    );
  }
  return payload.data as T;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

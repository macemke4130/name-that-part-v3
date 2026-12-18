import type { ApiErrorBody } from "../../shared/types.ts";

/** A non-2xx API response. `code` is the server's `error` field, e.g. "stale_quiz". */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`API ${status}: ${code}`);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(url: string, init: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { Accept: "application/json", ...init.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, (body as ApiErrorBody).error ?? "unknown");
  return body as T;
}

export const getJSON = <T>(url: string, headers: Record<string, string> = {}) => request<T>(url, { headers });

export const postJSON = <T>(url: string, body: unknown, init: { keepalive?: boolean; headers?: Record<string, string> } = {}) =>
  request<T>(url, {
    method: "POST",
    keepalive: init.keepalive,
    headers: { "Content-Type": "application/json", ...init.headers },
    body: JSON.stringify(body),
  });

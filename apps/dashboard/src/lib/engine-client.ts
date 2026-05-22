import { cookies, headers as nextHeaders } from "next/headers";

/**
 * Server-side fetcher. The operator's shared secret lives in an httpOnly
 * cookie set by the /login form. We forward it to the engine as
 * `x-operator-token`. The engine ALSO enforces an IP allowlist, so even if
 * the cookie is stolen, requests from disallowed sources are refused.
 */
export async function engineFetch<T>(
  path: string,
  opts: { method?: string; body?: unknown } = {},
): Promise<{ ok: boolean; status: number; data: T | null; error: string | null }> {
  const baseUrl = process.env.ENGINE_API_INTERNAL_URL ?? "http://127.0.0.1:4100";
  const cookieJar = await cookies();
  const token = cookieJar.get("op_token")?.value;
  if (!token) {
    return { ok: false, status: 401, data: null, error: "NO_TOKEN" };
  }
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      method: opts.method ?? "GET",
      headers: {
        "Content-Type": "application/json",
        "x-operator-token": token,
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      cache: "no-store",
    });
  } catch (err) {
    return { ok: false, status: 0, data: null, error: `fetch_failed: ${String(err)}` };
  }
  const text = await res.text();
  let parsed: T | null = null;
  try {
    parsed = text ? (JSON.parse(text) as T) : null;
  } catch {
    /* keep null */
  }
  return {
    ok: res.ok,
    status: res.status,
    data: parsed,
    error: res.ok ? null : (parsed as { error?: string } | null)?.error ?? text ?? null,
  };
}

export function getPublicEngineWsUrl(): string {
  return process.env.NEXT_PUBLIC_ENGINE_WS_URL ?? "ws://127.0.0.1:4100/api/v1/ws";
}

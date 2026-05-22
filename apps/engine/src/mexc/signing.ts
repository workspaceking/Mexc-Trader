import { createHmac } from "node:crypto";

/**
 * MEXC Futures signing.
 *
 * NOTE: The exact canonical-string format used by the live MEXC contract API
 * must be confirmed against https://www.mexc.com/api-docs/futures/ before going
 * live. The common scheme is:
 *
 *   sign_payload = api_key + timestamp_ms + canonical_params
 *
 * where canonical_params is the URL-encoded sorted query string for GET, or
 * the raw JSON body for POST. We implement that here; adjust the canonicalize()
 * function if the live docs specify a different ordering.
 */
export interface SignRequest {
  apiKey: string;
  apiSecret: string;
  timestampMs: number;
  method: "GET" | "POST" | "DELETE";
  query?: Record<string, string | number | boolean | undefined>;
  body?: Record<string, unknown>;
}

export type SignedHeaders = Record<string, string>;

export function signRequest(req: SignRequest): SignedHeaders {
  const canonical = canonicalize(req);
  const payload = `${req.apiKey}${req.timestampMs}${canonical}`;
  const signature = createHmac("sha256", req.apiSecret).update(payload).digest("hex");
  return {
    ApiKey: req.apiKey,
    "Request-Time": String(req.timestampMs),
    Signature: signature,
    "Content-Type": "application/json",
  };
}

function canonicalize(req: SignRequest): string {
  if (req.method === "POST") {
    return req.body ? JSON.stringify(req.body) : "";
  }
  const params = req.query ?? {};
  const keys = Object.keys(params)
    .filter((k) => params[k] !== undefined)
    .sort();
  return keys.map((k) => `${k}=${String(params[k])}`).join("&");
}

export interface ClockState {
  driftMs: number;
  lastSyncMs: number;
}

export const MAX_ALLOWED_DRIFT_MS = 1000;

export function clockDriftBlocking(clock: ClockState): boolean {
  return Math.abs(clock.driftMs) > MAX_ALLOWED_DRIFT_MS;
}

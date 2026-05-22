import { timingSafeEqual } from "node:crypto";
import { parse as parseIp, IPv4, IPv6 } from "ipaddr.js";
import type { FastifyReply, FastifyRequest } from "fastify";

export interface AuthConfig {
  sharedSecret: string;
  ipAllowlist: string[];
}

export function loadAuthConfig(): AuthConfig {
  const secret = process.env.OPERATOR_SHARED_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error("OPERATOR_SHARED_SECRET must be set and >= 16 chars");
  }
  const allow = (process.env.OPERATOR_IP_ALLOWLIST ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return { sharedSecret: secret, ipAllowlist: allow };
}

export function ipAllowed(ip: string, allowlist: string[]): boolean {
  if (allowlist.length === 0) return true; // no allowlist configured = allow all
  let parsed: IPv4 | IPv6;
  try {
    parsed = parseIp(ip);
  } catch {
    return false;
  }
  for (const entry of allowlist) {
    try {
      if (entry.includes("/")) {
        const [base, bitsStr] = entry.split("/");
        const range = parseIp(base!);
        const bits = Number(bitsStr);
        if (parsed.kind() !== range.kind()) continue;
        if (parsed.kind() === "ipv4" && (parsed as IPv4).match(range as IPv4, bits)) return true;
        if (parsed.kind() === "ipv6" && (parsed as IPv6).match(range as IPv6, bits)) return true;
      } else {
        const exact = parseIp(entry);
        if (parsed.toString() === exact.toString()) return true;
      }
    } catch {
      continue;
    }
  }
  return false;
}

export function tokenAllowed(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function createAuthHook(cfg: AuthConfig) {
  return async function authHook(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    const ip = req.ip;
    const token = req.headers["x-operator-token"];
    const tokStr = Array.isArray(token) ? token[0] : token;
    if (!ipAllowed(ip, cfg.ipAllowlist) || !tokenAllowed(tokStr, cfg.sharedSecret)) {
      reply.code(401).send();
    }
  };
}

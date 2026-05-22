import { randomUUID } from "node:crypto";

export function externalOid(prefix: string): string {
  return `${prefix}-${Date.now()}-${randomUUID().slice(0, 8)}`;
}

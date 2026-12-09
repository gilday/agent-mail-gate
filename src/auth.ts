import { timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import type { Config } from "./config.js";
import { readSecret } from "./config.js";

export type Authenticator = (headers: IncomingHttpHeaders) => string | undefined;

export function tokenAuth(token: string): Authenticator {
  const expected = Buffer.from(token);
  return ({ authorization }) => {
    if (!authorization) return "missing-header";
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    if (!match?.[1]) return "not-bearer";
    const given = Buffer.from(match[1].trim());
    if (given.length !== expected.length) return `length-mismatch given=${given.length} expected=${expected.length}`;
    return timingSafeEqual(given, expected) ? undefined : "value-mismatch";
  };
}

export function tailscaleAuth(capability: string): Authenticator {
  return ({ "tailscale-app-capabilities": header }) => {
    if (typeof header !== "string") return "missing-capabilities-header";
    let caps: unknown;
    try {
      caps = JSON.parse(header);
    } catch {
      return "malformed-capabilities-header";
    }
    const granted = typeof caps === "object" && caps !== null ? (caps as Record<string, unknown>)[capability] : undefined;
    return Array.isArray(granted) && granted.length > 0 ? undefined : "capability-not-granted";
  };
}

export function authenticatorFor(auth: Config["auth"]): Authenticator {
  return auth.mode === "tailscale" ? tailscaleAuth(auth.capability) : tokenAuth(readSecret(auth.token_file));
}

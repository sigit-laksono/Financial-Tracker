import { createHash, timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import { clientRateKey } from "../lib/auth";
import type { McpConfig } from "./config";

const FAILURE_WINDOW_MS = 60_000;
const MAX_FAILURES_PER_WINDOW = 10;
const BLOCK_MS = 15 * 60_000;
const MAX_TRACKED_CLIENTS = 1000;

interface FailureEntry {
  failures: number;
  windowEndsAt: number;
  blockedUntil: number;
}

/**
 * Per-IP throttle for wrong MCP tokens. Deliberately has no global lockout: a flood of bad
 * tokens from many IPs must not lock out the owner's agent.
 */
export class McpAuthLimiter {
  private entries = new Map<string, FailureEntry>();

  retryAfterSeconds(key: string, now = Date.now()): number {
    const entry = this.entries.get(key);
    if (!entry || now >= entry.blockedUntil) return 0;
    return Math.max(1, Math.ceil((entry.blockedUntil - now) / 1000));
  }

  recordFailure(key: string, now = Date.now()): void {
    let entry = this.entries.get(key);
    if (!entry || now >= entry.windowEndsAt) {
      if (!entry && this.entries.size >= MAX_TRACKED_CLIENTS) {
        const oldest = this.entries.keys().next().value;
        if (oldest !== undefined) this.entries.delete(oldest);
      }
      entry = { failures: 0, windowEndsAt: now + FAILURE_WINDOW_MS, blockedUntil: entry?.blockedUntil ?? 0 };
      this.entries.set(key, entry);
    }
    entry.failures += 1;
    if (entry.failures >= MAX_FAILURES_PER_WINDOW) {
      entry.blockedUntil = now + BLOCK_MS;
      entry.failures = 0;
    }
  }
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Constant-time comparison; hashing first keeps both buffers the same length. */
export function isValidMcpToken(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  return timingSafeEqual(sha256(provided), sha256(expected));
}

function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

/**
 * Guards /mcp: rejects disallowed browser origins (DNS-rebinding protection required by the MCP
 * spec), throttles repeated wrong tokens per IP, and accepts only `Authorization: Bearer <key>`.
 * The PIN session cookie is never consulted here.
 */
export function createMcpAuthMiddleware(
  config: McpConfig,
  limiter: McpAuthLimiter,
): MiddlewareHandler {
  const expected = config.apiKey ?? "";
  return async (c, next) => {
    const origin = c.req.header("origin");
    if (origin && !config.allowedOrigins.includes(origin)) {
      return c.json({ error: "Origin tidak diizinkan.", code: "ORIGIN_REJECTED" }, 403);
    }

    const key = clientRateKey(c);
    const retryAfter = limiter.retryAfterSeconds(key);
    if (retryAfter > 0) {
      c.header("Retry-After", String(retryAfter));
      return c.json({ error: "Terlalu banyak token salah. Coba lagi nanti.", code: "RATE_LIMITED" }, 429);
    }

    if (!expected || !isValidMcpToken(bearerToken(c.req.header("authorization")), expected)) {
      limiter.recordFailure(key);
      c.header("WWW-Authenticate", 'Bearer realm="financial-tracker-mcp"');
      return c.json({ error: "Token MCP tidak valid.", code: "UNAUTHORIZED" }, 401);
    }

    return next();
  };
}

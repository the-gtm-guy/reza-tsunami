/**
 * In-memory sliding-window rate limiter for /api/* (used by src/middleware.ts).
 *
 * Sliding-window log: each client key keeps the timestamps of its requests inside the window; a
 * request is allowed while fewer than `max` remain. Pure and dependency-free, with an injectable
 * clock so tests are deterministic.
 *
 * Scope (be honest about it): state lives in ONE server process. On a single Docker/Railway/
 * Fly/Render instance that is exactly the limit you configure; on serverless or multi-instance
 * deployments each instance counts separately, so put a platform firewall / shared store in front
 * for hard guarantees. Nothing about the request body is read or stored — only a client key
 * (IP-derived) and timestamps.
 *
 * Environment (all optional; safe defaults keep automated tests and smoke scripts well under):
 *   RATE_LIMIT_ENABLED       "false" or "0" disables limiting (default: enabled)
 *   RATE_LIMIT_WINDOW_MS     window length in ms            (default 60000, 1000–3600000)
 *   RATE_LIMIT_MAX_REQUESTS  requests per window per client (default 300, 1–100000)
 *   RATE_LIMIT_TRUST_PROXY   "false" ignores X-Forwarded-For / X-Real-IP (default: trusted, as
 *                            set by Vercel, Railway, Fly.io, Render and most reverse proxies)
 */

export interface RateLimitConfig {
  enabled: boolean;
  windowMs: number;
  max: number;
  trustProxy: boolean;
}

export const RATE_LIMIT_DEFAULTS: RateLimitConfig = { enabled: true, windowMs: 60_000, max: 300, trustProxy: true };

/** Routes that are never rate limited (load-balancer health probes). */
export const RATE_LIMIT_EXEMPT_PATHS: readonly string[] = ["/api/health"];

const intIn = (v: string | undefined, def: number, min: number, max: number) => {
  if (v === undefined || v.trim() === "") return def;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : def;
};
const off = (v: string | undefined) => v !== undefined && /^(?:false|0|off|no)$/i.test(v.trim());

export function rateLimitConfig(env: Readonly<Record<string, string | undefined>> = process.env): RateLimitConfig {
  return {
    enabled: !off(env.RATE_LIMIT_ENABLED),
    windowMs: intIn(env.RATE_LIMIT_WINDOW_MS, RATE_LIMIT_DEFAULTS.windowMs, 1_000, 3_600_000),
    max: intIn(env.RATE_LIMIT_MAX_REQUESTS, RATE_LIMIT_DEFAULTS.max, 1, 100_000),
    trustProxy: !off(env.RATE_LIMIT_TRUST_PROXY),
  };
}

export interface RateLimitDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until the oldest counted request leaves the window (≥ 1 when blocked). */
  resetSeconds: number;
}

/** Bounded so a flood of distinct keys cannot grow memory without limit. */
export const MAX_TRACKED_CLIENTS = 10_000;

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  readonly windowMs: number;
  readonly max: number;
  private readonly now: () => number;
  // Explicit fields (no parameter properties): Node's type stripping runs this file in tests.
  constructor(windowMs: number, max: number, now: () => number = () => Date.now()) {
    this.windowMs = windowMs;
    this.max = max;
    this.now = now;
  }

  hit(key: string): RateLimitDecision {
    const t = this.now();
    const from = t - this.windowMs;
    const log = (this.hits.get(key) ?? []).filter((ts) => ts > from);
    const allowed = log.length < this.max;
    if (allowed) log.push(t);
    // Re-insert so Map order tracks recency for eviction.
    this.hits.delete(key);
    this.hits.set(key, log);
    if (this.hits.size > MAX_TRACKED_CLIENTS) {
      const oldest = this.hits.keys().next().value;
      if (oldest !== undefined) this.hits.delete(oldest);
    }
    const resetMs = log.length ? log[0] + this.windowMs - t : this.windowMs;
    return {
      allowed,
      limit: this.max,
      remaining: Math.max(0, this.max - log.length),
      resetSeconds: Math.max(1, Math.ceil(resetMs / 1000)),
    };
  }

  /** Number of tracked client keys (for tests). */
  get size(): number {
    return this.hits.size;
  }
}

/**
 * Client key. With a trusted proxy the first X-Forwarded-For hop (or X-Real-IP) is the client;
 * otherwise every request without a socket address shares one bucket ("direct").
 */
export function clientKey(headers: Headers, trustProxy: boolean): string {
  if (trustProxy) {
    const xff = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    const ip = xff || headers.get("x-real-ip")?.trim();
    if (ip) return `ip:${ip.slice(0, 64)}`;
  }
  return "direct";
}

export function rateLimitHeaders(d: RateLimitDecision): Record<string, string> {
  return {
    "RateLimit-Limit": String(d.limit),
    "RateLimit-Remaining": String(d.remaining),
    "RateLimit-Reset": String(d.resetSeconds),
  };
}

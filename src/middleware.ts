/**
 * API guardrails for every /api/* request:
 *  - in-memory sliding-window rate limiting (see lib/security/rateLimit.ts; /api/health exempt)
 *  - `Cache-Control: no-store` so no proxy or CDN ever caches candidate data
 * Site-wide security headers (nosniff, DENY framing, no-referrer, Permissions-Policy, …) are set
 * in next.config.mjs. Request bodies are never read here.
 */
import { NextResponse, type NextRequest } from "next/server";
import {
  RATE_LIMIT_EXEMPT_PATHS,
  SlidingWindowRateLimiter,
  clientKey,
  rateLimitConfig,
  rateLimitHeaders,
  type RateLimitConfig,
} from "./lib/security/rateLimit";

let state: { config: RateLimitConfig; limiter: SlidingWindowRateLimiter } | null = null;
function limiterState() {
  if (!state) {
    const config = rateLimitConfig();
    state = { config, limiter: new SlidingWindowRateLimiter(config.windowMs, config.max) };
  }
  return state;
}

const NO_STORE = { "Cache-Control": "no-store", Pragma: "no-cache", "X-Content-Type-Options": "nosniff" } as const;

export function middleware(req: NextRequest) {
  const { config, limiter } = limiterState();
  let extra: Record<string, string> = {};
  if (config.enabled && !RATE_LIMIT_EXEMPT_PATHS.includes(req.nextUrl.pathname)) {
    const decision = limiter.hit(clientKey(req.headers, config.trustProxy));
    extra = rateLimitHeaders(decision);
    if (!decision.allowed) {
      return NextResponse.json(
        { error: "Too many requests", retryAfterSeconds: decision.resetSeconds },
        { status: 429, headers: { ...NO_STORE, ...extra, "Retry-After": String(decision.resetSeconds) } },
      );
    }
  }
  const res = NextResponse.next();
  for (const [k, v] of Object.entries({ ...NO_STORE, ...extra })) res.headers.set(k, v);
  return res;
}

export const config = {
  matcher: ["/api/:path*"],
  runtime: "nodejs",
};

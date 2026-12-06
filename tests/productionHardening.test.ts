/**
 * Production hardening: /api/health, the in-memory sliding-window rate limiter, HTTP security
 * headers, Cache-Control on PII routes, and the deployment artifacts (.env.example, vercel.json,
 * Dockerfile, .dockerignore, package.json engines/start).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MAX_TRACKED_CLIENTS,
  RATE_LIMIT_DEFAULTS,
  RATE_LIMIT_EXEMPT_PATHS,
  SlidingWindowRateLimiter,
  clientKey,
  rateLimitConfig,
  rateLimitHeaders,
} from "../src/lib/security/rateLimit.ts";
import { handleHealth, healthBody } from "../src/lib/security/health.ts";
import nextConfig, { API_HEADERS, SECURITY_HEADERS } from "../next.config.mjs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("/api/health: 200 JSON, no-store, and no secrets or environment values", async () => {
  const secret = "sk-test-SECRET-should-never-appear";
  const before = { ...process.env };
  process.env.TAILOR_OPENAI_API_KEY = secret;
  process.env.TAILOR_OPENAI_MODEL = "secret-model-name";
  process.env.RATE_LIMIT_MAX_REQUESTS = "7777";
  try {
    const res = handleHealth("GET");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.match(res.headers.get("content-type") ?? "", /application\/json/);
    const text = await res.text();
    for (const leak of [secret, "secret-model-name", "7777", "TAILOR_", "RATE_LIMIT", "env"]) assert.ok(!text.includes(leak), `health leaks ${leak}`);
    const body = JSON.parse(text);
    assert.equal(body.status, "ok");
    assert.equal(body.service, "reza-tsunami");
    assert.deepEqual(body.checks, { runtime: "ok", schema: "ok" });
    assert.ok(body.features.includes("tab6-star-interview-prep"));
    assert.ok(Number.isInteger(body.uptimeSeconds));
    const head = handleHealth("HEAD");
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
  } finally {
    process.env = before;
  }
  assert.deepEqual(Object.keys(healthBody()).sort(), ["checks", "features", "service", "status", "time", "uptimeSeconds"]);
});

test("rate-limit config: safe defaults, env overrides, clamps, and an off switch", () => {
  assert.deepEqual(rateLimitConfig({}), RATE_LIMIT_DEFAULTS);
  assert.deepEqual(RATE_LIMIT_DEFAULTS, { enabled: true, windowMs: 60_000, max: 300, trustProxy: true });
  assert.deepEqual(rateLimitConfig({ RATE_LIMIT_WINDOW_MS: "5000", RATE_LIMIT_MAX_REQUESTS: "3", RATE_LIMIT_TRUST_PROXY: "false" }), {
    enabled: true,
    windowMs: 5000,
    max: 3,
    trustProxy: false,
  });
  assert.equal(rateLimitConfig({ RATE_LIMIT_ENABLED: "false" }).enabled, false);
  assert.equal(rateLimitConfig({ RATE_LIMIT_ENABLED: "0" }).enabled, false);
  assert.equal(rateLimitConfig({ RATE_LIMIT_ENABLED: "true" }).enabled, true);
  assert.equal(rateLimitConfig({ RATE_LIMIT_MAX_REQUESTS: "0" }).max, 1, "clamped to ≥ 1");
  assert.equal(rateLimitConfig({ RATE_LIMIT_MAX_REQUESTS: "abc" }).max, 300, "garbage -> default");
  assert.equal(rateLimitConfig({ RATE_LIMIT_WINDOW_MS: "10" }).windowMs, 1000, "clamped to ≥ 1s");
  assert.deepEqual(RATE_LIMIT_EXEMPT_PATHS, ["/api/health"]);
});

test("sliding window: allows max, blocks max+1 with Retry-After, then slides", () => {
  let now = 1_000_000;
  const rl = new SlidingWindowRateLimiter(10_000, 3, () => now);
  const a = [rl.hit("ip:1"), rl.hit("ip:1"), rl.hit("ip:1")];
  assert.deepEqual(a.map((d) => [d.allowed, d.remaining]), [
    [true, 2],
    [true, 1],
    [true, 0],
  ]);
  now += 4_000;
  const blocked = rl.hit("ip:1");
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.equal(blocked.resetSeconds, 6, "until the oldest request leaves the window");
  assert.deepEqual(rateLimitHeaders(blocked), { "RateLimit-Limit": "3", "RateLimit-Remaining": "0", "RateLimit-Reset": "6" });
  assert.equal(rl.hit("ip:2").allowed, true, "other clients are independent");
  now += 6_001; // first three requests left the window
  assert.equal(rl.hit("ip:1").allowed, true);
  // A blocked request is not counted (no penalty spiral).
  const tight = new SlidingWindowRateLimiter(1000, 1, () => now);
  tight.hit("k");
  for (let i = 0; i < 5; i++) assert.equal(tight.hit("k").allowed, false);
  now += 1001;
  assert.equal(tight.hit("k").allowed, true);
});

test("sliding window memory is bounded", () => {
  let now = 0;
  const rl = new SlidingWindowRateLimiter(60_000, 5, () => now++);
  for (let i = 0; i < MAX_TRACKED_CLIENTS + 50; i++) rl.hit(`ip:${i}`);
  assert.equal(rl.size, MAX_TRACKED_CLIENTS);
});

test("client key: first X-Forwarded-For hop / X-Real-IP behind a trusted proxy; shared bucket otherwise", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  assert.equal(clientKey(h({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }), true), "ip:203.0.113.9");
  assert.equal(clientKey(h({ "x-real-ip": "198.51.100.4" }), true), "ip:198.51.100.4");
  assert.equal(clientKey(h({ "x-forwarded-for": "203.0.113.9" }), false), "direct");
  assert.equal(clientKey(h({}), true), "direct");
});

test("security headers: nosniff, DENY, no-referrer, Permissions-Policy site-wide; no-store on /api/*", async () => {
  const get = (list: Array<{ key: string; value: string }>, k: string) => list.find((h) => h.key === k)?.value;
  assert.equal(get(SECURITY_HEADERS, "X-Content-Type-Options"), "nosniff");
  assert.equal(get(SECURITY_HEADERS, "X-Frame-Options"), "DENY");
  assert.equal(get(SECURITY_HEADERS, "Referrer-Policy"), "no-referrer");
  assert.match(get(SECURITY_HEADERS, "Permissions-Policy") ?? "", /camera=\(\).*microphone=\(\).*geolocation=\(\)/);
  assert.match(get(SECURITY_HEADERS, "Content-Security-Policy") ?? "", /frame-ancestors 'none'/);
  assert.doesNotMatch(get(SECURITY_HEADERS, "Content-Security-Policy") ?? "", /script-src/, "no script policy that could break hydration");
  assert.equal(get(API_HEADERS, "Cache-Control"), "no-store");
  const routes = await nextConfig.headers!();
  assert.deepEqual(
    routes.map((r) => r.source),
    ["/:path*", "/api/:path*"],
  );
  assert.equal(nextConfig.poweredByHeader, false);
  assert.deepEqual(nextConfig.serverExternalPackages, ["docx", "pdf-lib", "mammoth", "pdf-parse", "jszip"]);
  // The middleware covers every API route and sets no-store + rate limiting.
  const mw = read("src/middleware.ts");
  assert.match(mw, /matcher: \["\/api\/:path\*"\]/);
  assert.match(mw, /"Cache-Control": "no-store"/);
  assert.match(mw, /status: 429/);
  assert.match(mw, /"Retry-After"/);
});

test("deployment artifacts: .env.example, vercel.json, Dockerfile, .dockerignore, package.json", () => {
  const env = read(".env.example");
  for (const k of ["TAILOR_OPENAI_API_KEY=", "TAILOR_OPENAI_MODEL=", "TAILOR_ZERO_RETENTION=", "RATE_LIMIT_ENABLED=", "RATE_LIMIT_WINDOW_MS=", "RATE_LIMIT_MAX_REQUESTS=", "RATE_LIMIT_TRUST_PROXY="]) {
    assert.ok(env.includes(k), k);
  }
  assert.match(env, /ZERO API keys/);
  assert.match(env, /exactly "confirmed"/);
  assert.match(env, /^TAILOR_OPENAI_API_KEY=$/m, "no real key committed");
  assert.match(env, /^TAILOR_ZERO_RETENTION=$/m, "provider stays off by default");

  const vercel = JSON.parse(read("vercel.json"));
  assert.equal(vercel.framework, "nextjs");
  assert.equal(vercel.installCommand, "npm ci");
  assert.ok(vercel.functions["src/app/api/**/route.ts"].maxDuration > 0);

  const docker = read("Dockerfile");
  assert.match(docker, /ARG NODE_VERSION=24/);
  assert.equal((docker.match(/^FROM node:\$\{NODE_VERSION\}-slim AS /gm) ?? []).length, 4, "multi-stage on Node 24 slim");
  assert.match(docker, /npm ci --omit=dev/);
  assert.match(docker, /^USER node$/m, "non-root runtime");
  assert.match(docker, /HEALTHCHECK[\s\S]*\/api\/health/);
  assert.doesNotMatch(docker, /TAILOR_OPENAI_API_KEY/, "no secrets baked into the image");

  const ignore = read(".dockerignore").split("\n");
  for (const k of [".env", ".env.*", "!.env.example", "node_modules", ".next", ".git"]) assert.ok(ignore.includes(k), k);
  assert.ok(read(".gitignore").split("\n").includes(".env"));

  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.engines.node, "24.x");
  assert.equal(pkg.scripts.start, "next start");
  assert.equal(pkg.scripts.test, "node --test tests/*.test.ts");
  assert.match(pkg.dependencies.zod, /^\^3\./, "zod stays on v3");
  assert.match(pkg.devDependencies.typescript, /^\^6\./, "TypeScript stays on ^6");
  const lock = JSON.parse(read("package-lock.json"));
  assert.deepEqual(lock.packages[""].engines, { node: "24.x" });
});

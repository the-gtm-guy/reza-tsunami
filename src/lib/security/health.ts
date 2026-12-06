/**
 * GET /api/health — lightweight readiness check for load balancers and uptime monitors.
 * Confirms the Node runtime is serving and the canonical schema module loads and validates.
 * It never reads or returns environment values, secrets, configuration or candidate data.
 */
import { ResumeDataSchema } from "../schema/resumeSchema.ts";

const startedAt = Date.now();

export const HEALTH_SERVICE = "reza-tsunami";
export const HEALTH_FEATURES = [
  "tab1-profile",
  "tab2-tailor",
  "tab4-ats-audit-export",
  "tab5-linkedin-sync",
  "tab6-star-interview-prep",
] as const;

export function healthBody(now = Date.now()) {
  let schema: "ok" | "error" = "ok";
  try {
    // Fictional, contact-free probe object; validated in memory and discarded.
    ResumeDataSchema.parse({ contact: { fullName: "Health Probe", email: "probe@health.invalid" } });
  } catch {
    schema = "error";
  }
  return {
    status: schema === "ok" ? "ok" : "degraded",
    service: HEALTH_SERVICE,
    time: new Date(now).toISOString(),
    uptimeSeconds: Math.max(0, Math.round((now - startedAt) / 1000)),
    checks: { runtime: "ok", schema },
    features: HEALTH_FEATURES,
  } as const;
}

export function handleHealth(method: "GET" | "HEAD" = "GET"): Response {
  const body = healthBody();
  const status = body.status === "ok" ? 200 : 503;
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
  return method === "HEAD" ? new Response(null, { status, headers }) : Response.json(body, { status, headers });
}

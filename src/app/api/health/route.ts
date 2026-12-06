import { handleHealth } from "../../../lib/security/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET/HEAD -> { status: "ok", service, time, uptimeSeconds, checks, features }. No secrets or env values. */
export async function GET() {
  return handleHealth("GET");
}

export async function HEAD() {
  return handleHealth("HEAD");
}

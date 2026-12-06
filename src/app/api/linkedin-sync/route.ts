import { handleLinkedInSync } from "../../../lib/linkedin/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { resume, target?, options?: { maskCurrentRoles?, resumeMaskCurrentRoles? }, existingLinkedinText? }
 * -> LinkedIn Companion copy (Headline, About, Experience, Pinned Skills, honest gaps) plus a
 * Workday/Greenhouse side-by-side parity audit. Deterministic with no API key; nothing is stored
 * or logged. See lib/linkedin/service.ts for the contract.
 */
export async function POST(req: Request) {
  return handleLinkedInSync(req);
}

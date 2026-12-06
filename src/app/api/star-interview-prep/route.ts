import { handleStarInterviewPrep } from "../../../lib/interview/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { resume, target?, format?: "json" | "md" | "pdf", generatedOn?, options? }
 * -> Tab 6 STAR interview cards (json) or the PRIVATE brag book download (.md / .pdf).
 * The private interview notes and unmasked scorecard are read here and nowhere else; contact
 * channels are discarded on arrival. Deterministic with no API key; nothing is stored or logged.
 * See lib/interview/service.ts for the contract.
 */
export async function POST(req: Request) {
  return handleStarInterviewPrep(req);
}

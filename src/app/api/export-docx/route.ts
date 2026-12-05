import { handleExport } from "../../../lib/export/handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { resume, options?: { maskCurrentRoles?, acceptPdfCharacterSubstitution? } } -> docx
 * Validated, minimized (no interview notes / raw drafts), preflighted, rendered in memory and
 * streamed back; nothing is written to disk or logged. See lib/export/handlers.ts for the contract.
 */
export async function POST(req: Request) {
  return handleExport("docx", req);
}

import { handleAtsAudit } from "../../../lib/audit/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST { resume, templateId?, options?: { maskCurrentRoles? }, target? } -> audit JSON
 * Generates the real .docx and .pdf in memory with the canonical exporters, reads them back
 * (mammoth + WordprocessingML XML, pdf-parse) and runs 8 deterministic checks. Nothing is
 * stored, logged or returned as a file. See lib/audit/service.ts for the contract.
 */
export async function POST(req: Request) {
  return handleAtsAudit(req);
}

import { z } from "zod";
import {
  RoleTrackSchema,
  StakeholderLensSchema,
  WorkExperienceEntrySchema,
} from "../../../../lib/schema/resumeSchema";
import {
  GuardrailFindingSchema,
  runCommercialGuardrailScan,
  sanitizeSubAgentFindings,
} from "../../../../lib/guardrails/commercialScanner";

const ScanRequestSchema = z.object({
  roleTrack: RoleTrackSchema,
  workExperience: z.array(WorkExperienceEntrySchema),
  activeStakeholders: z.array(StakeholderLensSchema).max(4).optional(),
});

/**
 * POST /api/guardrails/commercial-scan
 * Hybrid Fast-Pass + Sub-Agent Commercial Guardrail Endpoint.
 * Runs deterministic rules immediately and enforces `sanitizeSubAgentFindings`
 * so no LLM pass can ever inject unverified percentages or dollar figures.
 */
export async function POST(req: Request): Promise<Response> {
  const body = await req.json().catch(() => null);
  const parsed = ScanRequestSchema.safeParse(body);

  if (!parsed.success) {
    return Response.json(
      { error: "Invalid ResumeData payload", issues: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const fastPassResult = runCommercialGuardrailScan(parsed.data);

  // Sub-Agent hook point: any external LLM structured findings are validated via
  // GuardrailFindingSchema and scrubbed via sanitizeSubAgentFindings(entry, findings).
  const verifiedFindings = parsed.data.workExperience.flatMap((entry) => {
    const raw = fastPassResult.findingsByExperienceId[entry.id] ?? [];
    return sanitizeSubAgentFindings(
      entry,
      z.array(GuardrailFindingSchema).parse(raw)
    );
  });

  return Response.json({
    ...fastPassResult,
    findings: verifiedFindings,
  });
}

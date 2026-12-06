import { projectForDownload } from "./privacy.ts";
import { atsFileBase, fileBaseFor } from "./filename.ts";
import { ResumeDataSchema, type ResumeData } from "../schema/resumeSchema.ts";
import { applyEffectiveMasks } from "../resume/mask.ts";
import { buildResumeBlocks } from "./resumeBlocks.ts";
import { preflightResume, summarizePreflight, type PreflightIssue } from "./preflight.ts";

export interface ExportRequestBody {
  resume: unknown;
  options?: {
    /**
     * Global "Mask Raw Dollar Quotas" for every CURRENT role. It only ADDS masking: a role's own
     * `scopeHeader.confidentialityMode` is always honored, and `false`/omitted never unmasks it.
     */
    maskCurrentRoles?: boolean;
    /**
     * PDF only. The user has seen the list of characters the PDF base-14 fonts cannot encode and
     * chose to download a PDF where they print as "?" (the .docx keeps them).
     */
    acceptPdfCharacterSubstitution?: boolean;
    /**
     * "ats" names the download `FirstName-LastName-TargetRole-Resume.<ext>` (ASCII, hyphens).
     * Omitted = the legacy `First_Last_Resume` name.
     */
    filenameStyle?: "ats";
    /** Target role for the "ats" file name. Only used for naming; never rendered. */
    targetRole?: string;
  };
}

export type Prepared =
  | { ok: true; resume: ResumeData; warningCount: number; fileBase: string }
  | {
      ok: false;
      status: number;
      error: string;
      /** Zod schema issues (422 invalid resume). */
      issues?: unknown;
      /** Preflight blocks (422 content not releasable). */
      preflight?: PreflightIssue[];
    };

export { fileBaseFor };

/**
 * Validate, minimize, mask, and preflight. Nothing is stored; the request body lives only in
 * memory. The returned `resume` is a new object: the request body (the private source) is never
 * mutated and no bullet or free-text field is rewritten.
 */
export function prepareExport(body: ExportRequestBody | null): Prepared {
  if (!body || typeof body !== "object" || body.resume === undefined) {
    return { ok: false, status: 400, error: "Body must be JSON: { resume, options? }" };
  }
  const parsed = ResumeDataSchema.safeParse(body.resume);
  if (!parsed.success) {
    return {
      ok: false,
      status: 422,
      error: "Resume failed schema validation",
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    };
  }

  // Data minimization: exports never use private interview notes or raw drafts. The client
  // already strips them; drop them again here so they cannot be rendered even if one is sent.
  const minimized = projectForDownload(parsed.data);

  const maskCurrentRoles =
    typeof body.options?.maskCurrentRoles === "boolean" ? body.options.maskCurrentRoles : undefined;

  const gate = preflightResume(minimized, { purpose: "export", maskCurrentRoles });
  if (!gate.ok) {
    return {
      ok: false,
      status: 422,
      error: `Export blocked by content preflight (${summarizePreflight(gate.issues)})`,
      preflight: gate.issues,
    };
  }

  const resume = applyEffectiveMasks(minimized, maskCurrentRoles);
  return {
    ok: true,
    resume,
    warningCount: buildResumeBlocks(resume).warnings.filter((w) => w.severity === "warn").length,
    fileBase:
      body.options?.filenameStyle === "ats"
        ? atsFileBase(
            resume.contact.fullName,
            typeof body.options.targetRole === "string" ? body.options.targetRole.slice(0, 200) : ""
          )
        : `${fileBaseFor(resume.contact.fullName)}_Resume`,
  };
}

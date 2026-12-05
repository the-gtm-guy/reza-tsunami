import { withoutContactChannels } from "./privacy.ts";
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

/** ASCII file name from the candidate name: strips diacritics, maps ł/ø/đ/ß, drops the rest. */
export function fileBaseFor(fullName: string): string {
  const ascii = fullName
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[łŁ]/g, (c) => (c === "ł" ? "l" : "L"))
    .replace(/[øØ]/g, (c) => (c === "ø" ? "o" : "O"))
    .replace(/[đĐ]/g, (c) => (c === "đ" ? "d" : "D"))
    .replace(/ß/g, "ss")
    .replace(/[æÆ]/g, (c) => (c === "æ" ? "ae" : "AE"));
  return ascii.replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "Resume";
}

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
  const minimized: ResumeData = {
    ...parsed.data,
    workExperience: parsed.data.workExperience.map(({ interviewStarNotes: _notes, ...e }) => ({
      ...e,
      bullets: e.bullets.map(({ confirmedWin: _proof, ...b }) => ({ ...b, verifiedMetrics: [], rawText: "" })),
    })),
  };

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

  const resume = withoutContactChannels(applyEffectiveMasks(minimized, maskCurrentRoles));
  return {
    ok: true,
    resume,
    warningCount: buildResumeBlocks(resume).warnings.filter((w) => w.severity === "warn").length,
    fileBase: `${fileBaseFor(resume.contact.fullName)}_Resume`,
  };
}

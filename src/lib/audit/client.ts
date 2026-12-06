/**
 * Browser-side audit client. Pure (no DOM).
 *
 * Data minimisation (same rule as exports): the request carries only what the files render.
 * `interviewStarNotes`, `rawText`, `confirmedWin` and `verifiedMetrics` are removed here, before
 * transmission. Of the target profile only the keyword tiers, platform, recommended format and
 * job title are sent — never the job-description text or the company mission.
 */
import type { ResumeData, TemplateId } from "../schema/resumeSchema";
import type { TargetCompanyProfile } from "../target/schema";
import { projectForDownload } from "../export/privacy.ts";
import type { AuditResult, FixTarget } from "./types";

export interface AuditRequestOptions {
  maskCurrentRoles?: boolean;
  templateId?: TemplateId;
}

export function toAuditTarget(profile: TargetCompanyProfile | null | undefined) {
  if (!profile) return undefined;
  return {
    atsPlatform: profile.atsPlatform,
    recommendedFormat: profile.recommendedFormat,
    targetJobTitle: profile.targetJobTitle,
    tiers: profile.tiers,
  };
}

export function buildAuditRequestBody(
  resume: ResumeData,
  target: TargetCompanyProfile | null | undefined,
  options: AuditRequestOptions = {}
): string {
  return JSON.stringify({
    resume: projectForDownload(resume),
    templateId: options.templateId,
    options: { maskCurrentRoles: options.maskCurrentRoles || undefined },
    target: toAuditTarget(target),
  });
}

export type AuditOutcome =
  | { status: "result"; result: AuditResult }
  | { status: "invalid"; message: string }
  | { status: "error"; message: string };

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<Response>;

export async function requestAudit(
  body: string,
  fetchImpl: FetchLike = (url, init) => fetch(url, init)
): Promise<AuditOutcome> {
  const res = await fetchImpl("/api/ats-audit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  const j = (await res.json().catch(() => null)) as (AuditResult & { error?: string; issues?: Array<{ path: string; message: string }> }) | null;
  if (res.ok && j && (j.status === "ok" || j.status === "blocked")) return { status: "result", result: j };
  if (res.status === 422 && j?.issues?.length) {
    return { status: "invalid", message: `${j.error}: ${j.issues.map((i) => `${i.path} ${i.message}`).join("; ")}` };
  }
  return { status: "error", message: j?.error ?? `Audit failed (${res.status})` };
}

/** DOM id (in the editor) a Jump-to-Fix target should scroll to / focus; null = open the tab only. */
export function focusDomId(t: FixTarget): string | null {
  const f = t.field;
  const contact = /^contact\.(\w+)$/.exec(f);
  if (contact) return `contact-${contact[1]}`;
  if (f === "targetHeadline") return "contact-targetHeadline";
  if (t.roleId) {
    if (t.bulletIndex !== undefined || /\.bullets\[\d+\]/.test(f)) {
      const j = t.bulletIndex ?? Number(/\.bullets\[(\d+)\]/.exec(f)?.[1] ?? 0);
      return `bullet-final-${t.roleId}-${j}`;
    }
    if (f.endsWith("datesConfirmed")) return `dates-confirm-${t.roleId}`;
    if (f.endsWith(".startDate")) return `role-start-${t.roleId}`;
    if (f.endsWith(".endDate")) return `role-end-${t.roleId}`;
    if (f.endsWith(".roleTitle")) return `role-title-${t.roleId}`;
    if (f.endsWith(".company")) return `role-company-${t.roleId}`;
    if (f.includes("scopeHeader")) return `scope-segment-${t.roleId}`;
  }
  if (t.tab === "target") return "tab2-job-description";
  return null;
}

export const PANEL_ID: Record<FixTarget["tab"], string> = {
  profile: "tab-1-panel",
  target: "tab-2-panel",
  export: "tab-4-panel",
};

export interface DownloadPlan {
  /** Label for the .docx button. */
  docxLabel: string;
  docxPrimary: boolean;
  pdfLabel: string;
  pdfPrimary: boolean;
  /** True when the .DOCX is explicitly recommended (vendor guidance or PDF "?" substitutions). */
  docxRecommended: boolean;
}

/**
 * Which download to emphasise. `recommendedFormat` comes from the analyzed job's ATS vendor
 * (Workday/Taleo/iCIMS/SmartRecruiters/Unknown -> "DOCX"; Greenhouse/Lever -> "PDF_OR_DOCX");
 * any PDF "?" substitution overrides it, because a corrupted PDF is never the better upload.
 */
export function downloadPlan(
  recommendedFormat: "DOCX" | "PDF_OR_DOCX" | undefined,
  pdfSubstitutionCount = 0
): DownloadPlan {
  const docxRecommended = pdfSubstitutionCount > 0 || (recommendedFormat ?? "DOCX") === "DOCX";
  return docxRecommended
    ? { docxLabel: "Download .DOCX (Recommended)", docxPrimary: true, pdfLabel: "Download .pdf", pdfPrimary: false, docxRecommended }
    : { docxLabel: "Download .docx", docxPrimary: true, pdfLabel: "Download .pdf", pdfPrimary: true, docxRecommended };
}

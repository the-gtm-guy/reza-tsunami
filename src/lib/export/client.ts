/**
 * Browser-side export client. Pure (no DOM): the caller turns an "ok" blob into a download.
 *
 * Data minimization: the request carries only what an export renders. `interviewStarNotes`
 * (private Step 9 STAR vault) and `rawText` (brain-dump drafts) are removed here, before
 * transmission, so they never leave the browser for a resume export. The in-browser editor
 * state is not touched — this builds a separate request object.
 */
import type { ResumeData } from "../schema/resumeSchema";
import type { PreflightIssue } from "./preflight.ts";

export type ExportKind = "docx" | "pdf";

export interface ExportRequestOptions {
  maskCurrentRoles?: boolean;
  acceptPdfCharacterSubstitution?: boolean;
}

/** Returns a copy of `resume` with private/non-rendered fields removed. Never mutates. */
export function toExportRequestResume(resume: ResumeData): ResumeData {
  return {
    ...resume,
    // Full name renders; email preserves the canonical validation / legacy demo gate.
    // The other private contact channels serve no purpose in a download request.
    contact: { ...resume.contact, phone:'', cityState:'', linkedinUrl:'', portfolioUrl:'' },
    workExperience: resume.workExperience.map(({ interviewStarNotes: _notes, ...entry }) => ({
      ...entry,
      bullets: entry.bullets.map(({ confirmedWin: _proof, ...b }) => ({ ...b, verifiedMetrics: [], rawText: "" })),
    })),
  };
}

export function buildExportRequestBody(resume: ResumeData, options?: ExportRequestOptions): string {
  return JSON.stringify({ resume: toExportRequestResume(resume), options });
}

export type ExportOutcome =
  | { status: "ok"; blob: Blob; filename: string; warnings: number; substituted: number }
  | { status: "preflight_blocked"; issues: PreflightIssue[]; message: string }
  | { status: "pdf_unencodable"; characters: string[]; message: string }
  | { status: "invalid"; message: string }
  | { status: "error"; message: string };

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<Response>;

export async function requestExport(
  kind: ExportKind,
  resume: ResumeData,
  options?: ExportRequestOptions,
  fetchImpl: FetchLike = (url, init) => fetch(url, init)
): Promise<ExportOutcome> {
  const res = await fetchImpl(`/api/export-${kind}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: buildExportRequestBody(resume, options),
  });

  if (res.ok) {
    const cd = res.headers.get("Content-Disposition") ?? "";
    return {
      status: "ok",
      blob: await res.blob(),
      filename: /filename="([^"]+)"/.exec(cd)?.[1] ?? `Resume.${kind}`,
      warnings: Number(res.headers.get("X-Export-Warnings") ?? 0),
      substituted: Number(res.headers.get("X-Export-Substituted-Chars") ?? 0),
    };
  }

  const j = (await res.json().catch(() => null)) as {
    error?: string;
    message?: string;
    issues?: Array<{ path: string; message: string }>;
    preflight?: PreflightIssue[];
    characters?: string[];
  } | null;

  if (res.status === 409 && j?.error === "PDF_UNENCODABLE_CHARACTERS") {
    return {
      status: "pdf_unencodable",
      characters: j.characters ?? [],
      message: j.message ?? "Some characters cannot be encoded in the PDF.",
    };
  }
  if (res.status === 422 && j?.preflight?.length) {
    return { status: "preflight_blocked", issues: j.preflight, message: j.error ?? "Export blocked" };
  }
  if (res.status === 422 && j?.issues?.length) {
    return {
      status: "invalid",
      message: `${j.error}: ${j.issues.map((i) => `${i.path} ${i.message}`).join("; ")}`,
    };
  }
  return { status: "error", message: j?.error ?? `Export failed (${res.status})` };
}

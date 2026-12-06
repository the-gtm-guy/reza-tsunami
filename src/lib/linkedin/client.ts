/**
 * Browser-side LinkedIn sync client. Pure (no DOM).
 *
 * Data minimisation: the request carries no contact channel or name, no interview STAR notes, no
 * raw drafts and no private per-win evidence (`projectForLinkedIn`), and of the analyzed target
 * only the keyword tiers / platform / format / job title (`toAuditTarget`) — never the JD text or
 * company mission. Private interview notes are checked against the output HERE, in the browser,
 * so they never have to leave it.
 */
import type { ResumeData } from "../schema/resumeSchema";
import type { TargetCompanyProfile } from "../target/schema";
import { toAuditTarget } from "../audit/client.ts";
import { projectForLinkedIn } from "./privacy.ts";
import type { LinkedInSyncResult, LinkedInSyncOk, ParityFinding, ParityReport, ParityStatus } from "./types";

export interface LinkedInRequestOptions {
  /** LinkedIn Confidentiality Mode for current roles (default ON in the UI). */
  maskCurrentRoles: boolean;
  /** The workspace's resume mask toggle, so the Recruiter View shows the resume as exported. */
  resumeMaskCurrentRoles?: boolean;
  existingLinkedinText?: string;
}

export function buildLinkedInRequestBody(
  resume: ResumeData,
  target: TargetCompanyProfile | null | undefined,
  options: LinkedInRequestOptions
): string {
  const live = (options.existingLinkedinText ?? "").trim();
  return JSON.stringify({
    resume: projectForLinkedIn(resume),
    target: toAuditTarget(target),
    options: {
      maskCurrentRoles: options.maskCurrentRoles,
      resumeMaskCurrentRoles: options.resumeMaskCurrentRoles || undefined,
    },
    existingLinkedinText: live || undefined,
  });
}

export type LinkedInOutcome =
  | { status: "result"; result: LinkedInSyncResult }
  | { status: "invalid"; message: string }
  | { status: "error"; message: string };

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<Response>;

export async function requestLinkedInSync(body: string, fetchImpl: FetchLike = (url, init) => fetch(url, init)): Promise<LinkedInOutcome> {
  const res = await fetchImpl("/api/linkedin-sync", { method: "POST", headers: { "Content-Type": "application/json" }, body });
  const j = (await res.json().catch(() => null)) as (LinkedInSyncResult & { error?: string; issues?: Array<{ path: string; message: string }> }) | null;
  if (res.ok && j && (j.status === "ok" || j.status === "blocked")) return { status: "result", result: j };
  if (res.status === 422 && j?.issues?.length) {
    return { status: "invalid", message: `${j.error}: ${j.issues.map((i) => `${i.path} ${i.message}`).join("; ")}` };
  }
  return { status: "error", message: j?.error ?? `LinkedIn sync failed (${res.status})` };
}

const squash = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Part of parity check 5 that runs only in the browser: does any private Step 9 interview note
 * (STAR situation/task/action/result/lesson, ≥ 12 characters) appear in the generated copy or
 * the pasted live profile? The notes are never sent to the server.
 */
export function localPrivateNotesFindings(resume: ResumeData, publicText: string, where: string): ParityFinding[] {
  const hay = squash(publicText);
  if (!hay) return [];
  const out: ParityFinding[] = [];
  for (const e of resume.workExperience) {
    const notes = e.interviewStarNotes;
    if (!notes) continue;
    for (const [part, value] of Object.entries(notes)) {
      const v = squash(value);
      if (v.length >= 12 && hay.includes(v)) {
        out.push({
          severity: where === "generated" ? "fail" : "warn",
          roleId: e.id,
          message: `${where === "generated" ? "Generated copy" : "Your live LinkedIn"} contains your private interview note (${part}) for ${e.roleTitle} @ ${e.company}. STAR notes stay private for Step 9.`,
        });
      }
    }
  }
  return out;
}

const rank: Record<ParityStatus, number> = { na: 0, pass: 1, warn: 2, fail: 3 };

/** Folds browser-only findings into check 5 of a server report (status can only get worse). */
export function withLocalFindings(report: ParityReport, findings: ParityFinding[]): ParityReport {
  if (!findings.length) return report;
  const checks = report.checks.map((c) => {
    if (c.id !== "honest_gap") return c;
    const worst = findings.some((f) => f.severity === "fail") ? "fail" : "warn";
    const status = rank[worst] > rank[c.status] ? worst : c.status;
    return { ...c, status, findings: [...c.findings, ...findings], summary: `${c.summary} Private interview notes were found in public text (checked in your browser).` };
  });
  const counts: Record<ParityStatus, number> = { pass: 0, warn: 0, fail: 0, na: 0 };
  for (const c of checks) counts[c.status]++;
  return { ...report, checks, counts };
}

/** All public strings of a result, for the local notes check and copy-all. */
export function publicTextOf(result: LinkedInSyncOk): string {
  return [result.headline.text, result.about.text, result.pinnedSkills.map((s) => s.skill).join(" · "), ...result.experience.map((x) => x.copyText)].join("\n");
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  if (typeof document === "undefined") return false;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand?.("copy") ?? false;
  document.body.removeChild(ta);
  return ok;
}

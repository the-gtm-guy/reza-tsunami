/**
 * Browser-side Tab 6 client. Pure (no DOM) except `saveBlob`.
 *
 * Data minimisation: the request carries the private interview material this flow needs (STAR
 * notes, confirmed-win evidence, unmasked scorecard) but NO contact channel and no raw drafts
 * (`projectForInterview`), and of the analyzed target only title, company name, mission, values,
 * top business problems and keyword tiers (`toInterviewTarget`) — never the JD text.
 */
import type { ResumeData } from "../schema/resumeSchema";
import type { TargetCompanyProfile } from "../target/schema";
import { projectForInterview, toInterviewTarget } from "./privacy.ts";
import type { StarPrepResult } from "./types";

export interface StarPrepRequestOptions {
  format?: "json" | "md" | "pdf";
  generatedOn?: string;
  acceptPdfCharacterSubstitution?: boolean;
}

/** Local calendar date, YYYY-MM-DD. */
export function localDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function buildStarPrepRequestBody(resume: ResumeData, target: TargetCompanyProfile | null | undefined, options: StarPrepRequestOptions = {}): string {
  return JSON.stringify({
    resume: projectForInterview(resume),
    target: toInterviewTarget(target),
    format: options.format ?? "json",
    generatedOn: options.generatedOn ?? localDate(),
    options: options.acceptPdfCharacterSubstitution ? { acceptPdfCharacterSubstitution: true } : undefined,
  });
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; cache?: RequestCache }) => Promise<Response>;
const defaultFetch: FetchLike = (url, init) => fetch(url, init);

export type StarPrepOutcome =
  | { status: "result"; result: StarPrepResult }
  | { status: "invalid"; message: string }
  | { status: "error"; message: string };

export async function requestStarPrep(body: string, fetchImpl: FetchLike = defaultFetch): Promise<StarPrepOutcome> {
  const res = await fetchImpl("/api/star-interview-prep", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body });
  const j = (await res.json().catch(() => null)) as (StarPrepResult & { error?: string; issues?: Array<{ path: string; message: string }> }) | null;
  if (res.ok && j && (j.status === "ok" || j.status === "blocked")) return { status: "result", result: j };
  if (res.status === 422 && j?.issues?.length) return { status: "invalid", message: `${j.error}: ${j.issues.map((i) => `${i.path} ${i.message}`).join("; ")}` };
  if (res.status === 429) return { status: "error", message: "Too many requests — wait a moment and try again." };
  return { status: "error", message: j?.error ?? `Interview prep failed (${res.status})` };
}

export type BragBookDownload =
  | { status: "ok"; blob: Blob; filename: string }
  | { status: "pdf_unencodable"; characters: string[]; message: string }
  | { status: "blocked"; message: string }
  | { status: "error"; message: string };

const filenameFrom = (res: Response, fallback: string) => /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallback;

export async function downloadBragBook(body: string, fetchImpl: FetchLike = defaultFetch): Promise<BragBookDownload> {
  const res = await fetchImpl("/api/star-interview-prep", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body });
  const type = res.headers.get("content-type") ?? "";
  if (res.ok && !type.includes("application/json")) {
    const blob = await res.blob();
    return { status: "ok", blob, filename: filenameFrom(res, type.includes("pdf") ? "Private-Interview-Brag-Book.pdf" : "Private-Interview-Brag-Book.md") };
  }
  const j = (await res.json().catch(() => null)) as { error?: string; message?: string; characters?: string[]; status?: string } | null;
  if (res.status === 409 && j?.error === "PDF_UNENCODABLE_CHARACTERS") return { status: "pdf_unencodable", characters: j.characters ?? [], message: j.message ?? "" };
  if (j?.status === "blocked") return { status: "blocked", message: "Resolve the items listed above before downloading." };
  if (res.status === 429) return { status: "error", message: "Too many requests — wait a moment and try again." };
  return { status: "error", message: j?.error ?? `Download failed (${res.status})` };
}

/** Triggers a browser download of an in-memory blob (no storage). */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

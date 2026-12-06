"use client";

import React, { useMemo, useState } from "react";
import type { ResumeData } from "../../lib/schema/resumeSchema";
import type { TargetCompanyProfile } from "../../lib/target/schema";
import { buildStarPrepRequestBody, downloadBragBook, requestStarPrep, saveBlob } from "../../lib/interview/client";
import {
  SCRIPT_MAX_SECONDS,
  SCRIPT_MIN_SECONDS,
  type ScriptSection,
  type StarCard,
  type StarPrepOk,
  type StarPrepResult,
  type TimingStatus,
} from "../../lib/interview/types";
import { copyToClipboard } from "../../lib/linkedin/client";
import { jumpToFix } from "./Tab4AtsAuditExport";

type Props = {
  resume: ResumeData;
  targetProfile: TargetCompanyProfile | null;
};

const PART_LABEL: Record<ScriptSection["part"], string> = { situation: "Situation", task: "Task", action: "Action", result: "Result" };
const TIMING_STYLE: Record<TimingStatus, string> = {
  on_target: "bg-emerald-100 text-emerald-900 border-emerald-300",
  short: "bg-sky-100 text-sky-900 border-sky-300",
  long: "bg-amber-100 text-amber-900 border-amber-300",
  needs_context: "bg-amber-100 text-amber-900 border-amber-300",
};
const BLANK_SPLIT = /(\[Add your real context:[^\]]*\])/g;

/** Renders text with every "[Add your real context: …]" blank highlighted. */
function WithBlanks({ text }: { text: string }) {
  return (
    <>
      {text.split(BLANK_SPLIT).map((p, i) =>
        p.startsWith("[Add your real context:") ? (
          <mark key={i} data-context-blank="" className="rounded bg-amber-200 px-0.5 font-medium text-amber-950">
            {p}
          </mark>
        ) : (
          <React.Fragment key={i}>{p}</React.Fragment>
        ),
      )}
    </>
  );
}

function timingText(c: StarCard): string {
  if (c.timing === "needs_context") return `${c.prompts.length} blank${c.prompts.length === 1 ? "" : "s"} to fill`;
  if (c.timing === "short") return `Under ${SCRIPT_MIN_SECONDS}s — add real detail`;
  if (c.timing === "long") return `Over ${SCRIPT_MAX_SECONDS}s — trim`;
  return `On target (~${SCRIPT_MIN_SECONDS}–${SCRIPT_MAX_SECONDS}s)`;
}

function Card({ card, index, copied, onCopy }: { card: StarCard; index: number; copied: string; onCopy: (id: string, text: string) => void }) {
  return (
    <article data-star-card={card.id} data-question-kind={card.question.kind} className="rounded-xl border border-slate-200 p-3">
      <div className="flex flex-wrap items-start gap-2">
        <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">{index + 1}</span>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Resume headline ({card.resumeHeadline.framework}) — exactly what the recruiter read</p>
          <p data-testid="star-headline" className="text-xs font-semibold text-slate-900">
            {card.resumeHeadline.text}
          </p>
          <p className="mt-0.5 text-[10px] text-slate-500">
            {card.roleTitle} @ {card.company} · {card.dates}
          </p>
          {card.scorecardLine && <p className="mt-0.5 font-mono text-[10px] text-slate-600">Private scorecard: {card.scorecardLine}</p>}
        </div>
      </div>

      <div className="mt-2 rounded-md bg-indigo-50 p-2">
        <p className="text-[10px] font-semibold uppercase tracking-wide text-indigo-700">Likely behavioral question</p>
        <p data-testid="star-question" className="text-xs font-semibold text-indigo-950">
          “{card.question.text}”
        </p>
        <p className="mt-0.5 text-[10px] text-indigo-900/80">{card.question.why}</p>
        {card.question.targetAngle && <p className="mt-0.5 text-[10px] text-indigo-900/80">🎯 {card.question.targetAngle}</p>}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span data-testid="star-word-count" className="font-mono text-[11px] text-slate-700">
          {card.spokenWords} spoken words · ~{card.estimatedSeconds}s
        </span>
        <span data-timing={card.timing} className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${TIMING_STYLE[card.timing]}`}>
          {timingText(card)}
        </span>
        {card.notes === "unverified_match" && (
          <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900">Check notes match this line</span>
        )}
        <span className="ml-auto" />
        <button
          type="button"
          data-copy-script={card.id}
          onClick={() => onCopy(card.id, card.script)}
          className="rounded-md border border-slate-400 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-900 hover:bg-slate-100"
        >
          {copied === card.id ? "Copied ✓" : "Copy script"}
        </button>
      </div>

      <div className="mt-2 space-y-1.5">
        {card.sections.map((s) => (
          <div key={s.part} data-star-part={s.part} className="rounded border border-slate-100 bg-slate-50 p-2">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              {PART_LABEL[s.part]} · {s.pct}% <span className="font-normal normal-case">(aim {s.target[0] === s.target[1] ? s.target[0] : `${s.target[0]}–${s.target[1]}`}%)</span>
            </p>
            <p className="text-xs leading-relaxed">
              <WithBlanks text={s.text} />
            </p>
          </div>
        ))}
      </div>
      {card.followUp && (
        <p className="mt-2 text-[11px] text-slate-700">
          <strong>If they ask what you learned:</strong> {card.followUp}
        </p>
      )}
    </article>
  );
}

export function Tab6StarInterviewPrep({ resume, targetProfile }: Props) {
  const [result, setResult] = useState<{ key: string; result: StarPrepResult } | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [downloading, setDownloading] = useState<"" | "md" | "pdf">("");
  const [pdfIssue, setPdfIssue] = useState("");

  // Any change to the resume (including private STAR notes) or the analyzed target invalidates the scripts.
  const key = useMemo(() => JSON.stringify({ resume, targetProfile }), [resume, targetProfile]);
  const current = result && result.key === key ? result.result : null;
  const stale = result !== null && current === null;
  const ok: StarPrepOk | null = current?.status === "ok" ? current : null;

  async function generate() {
    const k = key;
    setRunning(true);
    setError("");
    setPdfIssue("");
    try {
      const out = await requestStarPrep(buildStarPrepRequestBody(resume, targetProfile));
      if (out.status === "result") setResult({ key: k, result: out.result });
      else setError(out.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Interview prep failed");
    } finally {
      setRunning(false);
    }
  }

  async function download(format: "md" | "pdf", accept = false) {
    setDownloading(format);
    setError("");
    if (format === "pdf") setPdfIssue("");
    try {
      const out = await downloadBragBook(buildStarPrepRequestBody(resume, targetProfile, { format, acceptPdfCharacterSubstitution: accept }));
      if (out.status === "ok") saveBlob(out.blob, out.filename);
      else if (out.status === "pdf_unencodable") setPdfIssue(out.message);
      else setError(out.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Download failed");
    } finally {
      setDownloading("");
    }
  }

  async function onCopy(id: string, text: string) {
    if (await copyToClipboard(text)) {
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? "" : c)), 1800);
    }
  }

  const primary = "rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50";
  const secondary = "rounded-lg border border-slate-400 bg-white px-3 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-50";

  return (
    <details id="tab-6-panel" data-testid="tab6" open className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-bold">Tab 6 — 60–90s STAR Interview Prep &amp; Private Brag Book</summary>

      <div className="mt-4 space-y-4">
        <div role="note" data-testid="star-private-banner" className="rounded-lg border-2 border-red-300 bg-red-50 p-3 text-[11px] text-red-950">
          <strong>Private.</strong> This tab is the only place that reads your interview STAR notes and your unmasked multi-year
          numbers. Nothing here is ever added to your resume, its .docx / .pdf downloads, LinkedIn copy or the tailoring model.
          Contact details are never sent for this tab, and nothing is stored.
        </div>

        <p className="text-[11px] text-slate-600">
          Turns your top 6–8 verified resume lines into spoken 60–90 second STAR answers (Situation ≈15–20%, Task ≈10%, Action ≈50%,
          Result ≈20–25%). Missing details become highlighted <mark className="rounded bg-amber-200 px-0.5">[Add your real context: …]</mark>{" "}
          blanks — no stories, customers or numbers are invented.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" data-testid="star-generate" onClick={() => void generate()} disabled={running} className={primary}>
            {running ? "Building…" : "Build My STAR Interview Cards"}
          </button>
          <button type="button" data-testid="brag-md" onClick={() => void download("md")} disabled={!ok || downloading !== ""} className={secondary}>
            {downloading === "md" ? "Preparing…" : "Download Private Brag Book (.md)"}
          </button>
          <button type="button" data-testid="brag-pdf" onClick={() => void download("pdf")} disabled={!ok || downloading !== ""} className={secondary}>
            {downloading === "pdf" ? "Preparing…" : "Download Private Brag Book (.pdf)"}
          </button>
        </div>
        <p className="text-[10px] text-slate-500">Deterministic; works with no API key. Downloads are labelled PRIVATE INTERVIEW BRAG BOOK (DO NOT UPLOAD TO ATS OR PUBLIC LINKEDIN).</p>

        {error && (
          <p role="alert" className="text-xs text-red-800">
            {error}
          </p>
        )}
        {pdfIssue && (
          <div role="alert" data-testid="brag-pdf-unencodable" className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-950">
            {pdfIssue}{" "}
            <button type="button" onClick={() => void download("md")} className="ml-1 underline">
              Download .md instead
            </button>
            <button type="button" onClick={() => void download("pdf", true)} className="ml-2 underline">
              Download PDF anyway
            </button>
          </div>
        )}
        {stale && (
          <p role="status" data-testid="star-stale" className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-950">
            Scripts cleared: your resume, STAR notes or target changed. Build again to see current scripts.
          </p>
        )}

        {current?.status === "blocked" && (
          <div data-testid="star-blocked" className="rounded-lg border border-red-200 bg-red-50 p-3">
            <p className="text-xs font-semibold text-red-900">{current.message}</p>
            <ul className="mt-2 space-y-1.5">
              {current.preflight.map((i, n) => (
                <li key={`${i.code}-${n}`} className="rounded bg-white px-2 py-1.5 text-[11px] text-red-950">
                  <span className="font-mono text-[10px] font-semibold">{i.code}</span> {i.message}
                  <button
                    type="button"
                    data-jump-to-fix=""
                    onClick={() => jumpToFix(i.fix)}
                    className="ml-2 rounded border border-slate-400 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-800 hover:bg-slate-100"
                  >
                    Jump to Fix
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {ok && (
          <div data-testid="star-results" className="space-y-4">
            {ok.notices.length > 0 && (
              <ul data-testid="star-notices" className="space-y-1">
                {ok.notices.map((n, i) => (
                  <li key={i} data-notice={n.code} className={`rounded px-2 py-1 text-[11px] ${n.severity === "warn" ? "bg-amber-50 text-amber-950" : "bg-sky-50 text-sky-950"}`}>
                    {n.message}
                  </li>
                ))}
              </ul>
            )}
            {ok.cards.length === 0 && <p className="text-xs text-slate-600">Add finished XYZ/CAR bullets in Tab 1 first.</p>}
            {ok.cards.map((c, i) => (
              <Card key={c.id} card={c} index={i} copied={copied} onCopy={onCopy} />
            ))}

            <details data-testid="star-scorecard" className="rounded-lg border border-slate-200 p-3">
              <summary className="cursor-pointer text-xs font-semibold">Private scorecard (unmasked, multi-year) — {ok.scorecard.length} rows</summary>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[560px] text-[11px]">
                  <thead>
                    <tr className="bg-slate-50 text-left">
                      <th className="px-2 py-1">Role</th>
                      <th className="px-2 py-1">Metric</th>
                      <th className="px-2 py-1">Period</th>
                      <th className="px-2 py-1">Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ok.scorecard.map((r, i) => (
                      <tr key={i} className="border-t border-slate-100">
                        <td className="px-2 py-1">
                          {r.role} @ {r.company}
                        </td>
                        <td className="px-2 py-1">{r.metric}</td>
                        <td className="px-2 py-1">{r.period || "—"}</td>
                        <td className="px-2 py-1 font-mono">{r.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>

            <div data-testid="star-gaps" className="rounded-lg border border-slate-300 bg-slate-50 p-3">
              <h3 className="text-xs font-bold">Honest gaps to prepare for</h3>
              <p className="mt-1 text-[11px] text-slate-700">
                {ok.honestGaps.length
                  ? `The target asks for ${ok.honestGaps.join(" · ")} — your resume shows no evidence. Prepare a truthful answer; never claim them.`
                  : "None — or no target analyzed yet (Tab 2)."}
              </p>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}

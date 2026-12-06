"use client";

import React, { useMemo, useState } from "react";
import type { ResumeData } from "../../lib/schema/resumeSchema";
import type { TargetCompanyProfile } from "../../lib/target/schema";
import {
  buildLinkedInRequestBody,
  copyToClipboard,
  localPrivateNotesFindings,
  publicTextOf,
  requestLinkedInSync,
  withLocalFindings,
} from "../../lib/linkedin/client";
import {
  ABOUT_FOLD_CHARS,
  HEADLINE_MAX_CHARS,
  MAX_LIVE_TEXT_CHARS,
  type LinkedInSyncOk,
  type LinkedInSyncResult,
  type ParityReport,
  type ParityStatus,
} from "../../lib/linkedin/types";
import { jumpToFix } from "./Tab4AtsAuditExport";

type Props = {
  resume: ResumeData;
  /** The workspace's resume "Mask Raw Dollar Quotas" toggle. When on, LinkedIn is masked too (additive). */
  maskCurrent: boolean;
  targetProfile: TargetCompanyProfile | null;
};

const STATUS_STYLE: Record<ParityStatus, string> = {
  pass: "bg-emerald-100 text-emerald-900 border-emerald-300",
  warn: "bg-amber-100 text-amber-900 border-amber-300",
  fail: "bg-red-100 text-red-900 border-red-300",
  na: "bg-slate-100 text-slate-700 border-slate-300",
};
const STATUS_LABEL: Record<ParityStatus, string> = { pass: "Pass", warn: "Warn", fail: "Fail", na: "N/A" };

function Badge({ status }: { status: ParityStatus | null }) {
  if (!status) return <span className="text-[10px] text-slate-400">—</span>;
  return (
    <span data-status={status} className={`inline-flex min-w-11 justify-center rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${STATUS_STYLE[status]}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

function CopyButton({ id, text, copied, onCopy }: { id: string; text: string; copied: string; onCopy: (id: string, text: string) => void }) {
  return (
    <button
      type="button"
      data-copy={id}
      disabled={!text}
      onClick={() => onCopy(id, text)}
      className="rounded-md border border-slate-400 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-40"
    >
      {copied === id ? "Copied ✓" : "Copy"}
    </button>
  );
}

function ParityList({ report, label }: { report: ParityReport; label: string }) {
  return (
    <div data-parity-surface={report.surface} className="rounded-lg border border-slate-200 p-3">
      <h4 className="text-xs font-bold">{label}</h4>
      <p className="mt-0.5 text-[10px] text-slate-500">
        {report.counts.pass} pass · {report.counts.warn} warn · {report.counts.fail} fail{report.counts.na ? ` · ${report.counts.na} n/a` : ""}
      </p>
      <ol className="mt-2 space-y-1.5">
        {report.checks.map((c) => (
          <li key={c.id} data-parity-check={c.id} data-parity-status={c.status} className="rounded border border-slate-100 bg-white p-2">
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] text-slate-500">{c.number}</span>
              <Badge status={c.status} />
              <span className="text-[11px] font-semibold">{c.title}</span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-700">{c.summary}</p>
            {c.findings.length > 0 && (
              <ul className="mt-1 space-y-0.5">
                {c.findings.map((f, i) => (
                  <li
                    key={i}
                    data-finding-severity={f.severity}
                    className={`rounded px-1.5 py-0.5 text-[11px] ${f.severity === "fail" ? "bg-red-50 text-red-950" : f.severity === "warn" ? "bg-amber-50 text-amber-950" : "bg-sky-50 text-sky-950"}`}
                  >
                    <span className="mr-1 font-mono text-[10px] font-semibold capitalize">{f.severity}</span>
                    {f.message}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function Tab5LinkedInSync({ resume, maskCurrent, targetProfile }: Props) {
  // "Currently Employed / Actively Prospecting" — ON by default for current roles. The resume's
  // own mask toggle only ADDS to it, and per-role flags are always honored on the server.
  const [linkedinMask, setLinkedinMask] = useState(true);
  const [liveText, setLiveText] = useState("");
  const [result, setResult] = useState<{ key: string; result: LinkedInSyncResult } | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");

  const maskOn = linkedinMask || maskCurrent;

  // Any change to the resume, either mask toggle, the analyzed target or the pasted profile
  // changes this key, which hides (invalidates) the previous LinkedIn result.
  const key = useMemo(
    () => JSON.stringify({ resume, maskOn, maskCurrent, targetProfile, liveText: liveText.trim() }),
    [resume, maskOn, maskCurrent, targetProfile, liveText],
  );
  const current = result && result.key === key ? result.result : null;
  const stale = result !== null && current === null;
  const ok: LinkedInSyncOk | null = current?.status === "ok" ? current : null;

  // Private interview notes are checked here, in the browser, and never sent anywhere.
  const generatedReport = useMemo(
    () => (ok ? withLocalFindings(ok.parity.generated, localPrivateNotesFindings(resume, publicTextOf(ok), "generated")) : null),
    [ok, resume],
  );
  const liveReport = useMemo(
    () => (ok?.parity.live ? withLocalFindings(ok.parity.live, localPrivateNotesFindings(resume, liveText, "live")) : null),
    [ok, resume, liveText],
  );

  async function generate() {
    const k = key;
    setRunning(true);
    setError("");
    try {
      const body = buildLinkedInRequestBody(resume, targetProfile, {
        maskCurrentRoles: maskOn,
        resumeMaskCurrentRoles: maskCurrent,
        existingLinkedinText: liveText,
      });
      const out = await requestLinkedInSync(body);
      if (out.status === "result") setResult({ key: k, result: out.result });
      else setError(out.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : "LinkedIn sync failed");
    } finally {
      setRunning(false);
    }
  }

  async function onCopy(id: string, text: string) {
    if (await copyToClipboard(text)) {
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? "" : c)), 1800);
    }
  }

  const primary = "shrink-0 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50";
  const headlineLen = ok?.headline.text.length ?? 0;
  const pinnedText = ok ? ok.pinnedSkills.map((s) => s.skill).join("\n") : "";

  return (
    <details id="tab-5-panel" data-testid="tab5" open className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-bold">Tab 5 — LinkedIn Sync &amp; Recruiter Parity</summary>

      <div className="mt-4 space-y-5">
        <p className="text-[11px] text-slate-600">
          Buyer-safe, search-weighted LinkedIn copy adapted from your verified resume — never your bullets copy-pasted — plus
          the side-by-side check Workday and Greenhouse reviewers effectively run. Your resume and its .docx / .pdf downloads
          are never changed by anything on this tab.
        </p>

        {/* Confidentiality Mode */}
        <label data-testid="linkedin-mask-toggle" className="flex cursor-pointer items-start gap-2 rounded-lg border-2 border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
          <input
            type="checkbox"
            checked={maskOn}
            disabled={maskCurrent}
            onChange={(e) => setLinkedinMask(e.target.checked)}
            className="mt-0.5 h-4 w-4"
          />
          <span>
            <strong>Currently Employed / Actively Prospecting — Mask Internal Dollar Quotas</strong>
            <span className="block text-amber-900/80">
              On by default for your current role. Public LinkedIn copy shows verified percentages, rankings and deal-size
              bands instead of raw quota, closed, pipeline, book and expansion dollars. Roles you masked individually stay
              masked. Any line that would still show a raw $ figure is withheld, never rewritten.
              {maskCurrent && " (Locked on because your resume mask toggle is on.)"}
            </span>
          </span>
        </label>

        {/* Live profile audit */}
        <details data-testid="linkedin-live-audit" className="rounded-lg border border-slate-200 p-3">
          <summary className="cursor-pointer text-xs font-semibold">Audit My Live LinkedIn Profile (optional)</summary>
          <p className="mt-1 text-[11px] text-slate-600">
            Paste the text of your current LinkedIn profile (headline, About and Experience). It is compared with your resume in
            memory only — never stored, logged, or sent to any AI provider.
          </p>
          <textarea
            data-testid="linkedin-live-text"
            value={liveText}
            maxLength={MAX_LIVE_TEXT_CHARS}
            onChange={(e) => setLiveText(e.target.value)}
            rows={8}
            placeholder={"Account Executive\nCompany · Full-time\nMar 2023 - Present · 1 yr 10 mos"}
            className="mt-2 w-full rounded-md border border-slate-300 p-2 font-mono text-[11px]"
          />
          <p className="text-right text-[10px] text-slate-500">
            {liveText.length}/{MAX_LIVE_TEXT_CHARS}
          </p>
        </details>

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" data-testid="linkedin-generate" onClick={() => void generate()} disabled={running} className={primary}>
            {running ? "Generating…" : "Generate LinkedIn Copy & Run Parity Audit"}
          </button>
          <span className="text-[11px] text-slate-600">Deterministic; works with no API key. Nothing is stored.</span>
        </div>
        {error && (
          <p role="alert" className="text-xs text-red-800">
            {error}
          </p>
        )}
        {stale && (
          <p role="status" data-testid="linkedin-stale" className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-950">
            Results cleared: your resume, masking, target or pasted profile changed. Generate again to see current copy.
          </p>
        )}

        {current?.status === "blocked" && (
          <div data-testid="linkedin-blocked" className="rounded-lg border border-red-200 bg-red-50 p-3">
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
          <div className="space-y-5" data-testid="linkedin-results">
            {ok.notices.length > 0 && (
              <ul data-testid="linkedin-notices" className="space-y-1">
                {ok.notices.map((n, i) => (
                  <li
                    key={i}
                    data-notice={n.code}
                    className={`rounded px-2 py-1 text-[11px] ${n.severity === "block" ? "bg-red-50 text-red-950" : n.severity === "warn" ? "bg-amber-50 text-amber-950" : "bg-sky-50 text-sky-950"}`}
                  >
                    {n.message}
                  </li>
                ))}
              </ul>
            )}

            {ok.pivot && (
              <div data-testid="linkedin-pivot" className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-950">
                <p className="font-semibold">Transferable Pivot Mode · {ok.pivot.targetLabel}</p>
                <p className="mt-1">
                  Headline and About are framed toward {ok.pivot.targetLabel} using only capabilities your resume verifies
                  {ok.pivot.themes.length ? ` (${ok.pivot.themes.join(" · ")})` : ""}. Every job title, company and date below
                  stays identical to your resume for Workday / Greenhouse parity.
                </p>
              </div>
            )}

            {/* Headline */}
            <section aria-label="Headline" className="rounded-xl border border-slate-200 p-3">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold">Headline</h3>
                <span
                  data-testid="headline-counter"
                  className={`ml-auto font-mono text-[11px] ${headlineLen > HEADLINE_MAX_CHARS ? "text-red-700" : "text-slate-600"}`}
                >
                  {headlineLen}/{HEADLINE_MAX_CHARS}
                </span>
                <CopyButton id="headline" text={ok.headline.text} copied={copied} onCopy={onCopy} />
              </div>
              <p data-testid="linkedin-headline" className="mt-2 rounded-md bg-slate-50 p-2 text-xs">
                {ok.headline.text || (ok.experience.length ? "— withheld (see notices) —" : "— add a role in Tab 1 first —")}
              </p>
            </section>

            {/* About */}
            <section aria-label="About" className="rounded-xl border border-slate-200 p-3">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold">About</h3>
                <span className="ml-auto font-mono text-[11px] text-slate-600">{ok.about.length} chars</span>
                <CopyButton id="about" text={ok.about.text} copied={copied} onCopy={onCopy} />
              </div>
              <div data-testid="linkedin-about" className="mt-2 whitespace-pre-wrap rounded-md bg-slate-50 p-2 text-xs leading-relaxed">
                <span data-testid="about-above-fold" className="bg-emerald-50">{ok.about.aboveFold}</span>
                <span
                  data-testid="about-fold-marker"
                  className="my-1 block border-t-2 border-dashed border-emerald-500 pt-0.5 text-[11px] font-semibold text-emerald-700"
                >
                  ▲ Above the fold (~{ABOUT_FOLD_CHARS} chars) · LinkedIn shows “…see more” here
                </span>
                <span className="text-slate-600">{ok.about.belowFold}</span>
              </div>
              <p className="mt-1 text-[10px] text-slate-500">
                Verified Tier-1 terms above the fold: {ok.about.tier1AboveFold.length ? ok.about.tier1AboveFold.join(", ") : "none (analyze a target in Tab 2)"}
              </p>
            </section>

            {/* Experience */}
            <section aria-label="Experience" className="space-y-3">
              <h3 className="text-sm font-bold">Experience</h3>
              {ok.experience.map((x) => (
                <article key={x.roleId} data-linkedin-role={x.roleId} className="rounded-xl border border-slate-200 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div>
                      <p className="text-xs font-bold">{x.roleTitle}</p>
                      <p className="text-[11px] text-slate-600">
                        {x.company} · {x.dateDisplay}
                      </p>
                    </div>
                    {x.masked && (
                      <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                        Masked
                      </span>
                    )}
                    <span className="ml-auto" />
                    <CopyButton id={`role-${x.roleId}`} text={x.copyText} copied={copied} onCopy={onCopy} />
                  </div>
                  <p className="mt-2 text-[11px] font-semibold text-slate-500">Buyer-safe opening</p>
                  <p className="text-xs">{x.opening}</p>
                  <p className="mt-2 text-[11px] font-semibold text-slate-500">Recruiter highlights</p>
                  <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-xs">
                    {x.highlights.map((h, i) => (
                      <li key={i} data-highlight-source={h.source}>
                        {h.text} <span className="font-mono text-[9px] text-slate-500">{h.framework}</span>
                      </li>
                    ))}
                  </ul>
                  {x.toolsLine && <p className="mt-2 text-[11px] text-slate-700">{x.toolsLine}</p>}
                </article>
              ))}
            </section>

            {/* Pinned skills + honest gaps */}
            <section aria-label="Top Pinned Skills" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 p-3">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold">Top Pinned Skills</h3>
                  <span className="ml-auto" />
                  <CopyButton id="skills" text={pinnedText} copied={copied} onCopy={onCopy} />
                </div>
                <ol data-testid="pinned-skills" className="mt-2 list-decimal space-y-0.5 pl-4 text-xs">
                  {ok.pinnedSkills.map((s) => (
                    <li key={s.skill} title={s.reason}>
                      {s.skill}
                      {s.targetTier && <span className="ml-1 rounded bg-slate-900 px-1 text-[9px] font-bold text-white">T{s.targetTier}</span>}
                    </li>
                  ))}
                </ol>
              </div>
              <div data-testid="honest-gaps" className="rounded-xl border border-slate-300 bg-slate-50 p-3">
                <h3 className="text-sm font-bold">Honest gaps — not pinned, not claimed</h3>
                <p className="mt-1 text-[11px] text-slate-600">
                  The target posting asks for these, but your resume has no evidence of them. They are never added to your
                  LinkedIn copy. Close the gap for real, then add the proof to your resume.
                </p>
                <p className="mt-2 text-xs">{ok.honestGaps.length ? ok.honestGaps.join(" · ") : "None — or no target analyzed yet."}</p>
              </div>
            </section>

            {/* Recruiter view */}
            <section aria-label="Recruiter View (Resume vs. LinkedIn)" data-testid="recruiter-view" className="rounded-xl border border-slate-200 p-3">
              <h3 className="text-sm font-bold">Recruiter View (Resume vs. LinkedIn)</h3>
              <p className="mt-0.5 text-[11px] text-slate-600">
                What a Workday / Greenhouse reviewer sees side by side: the exported resume, the generated LinkedIn entry and —
                if pasted — your live profile.
              </p>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[640px] text-[11px]">
                  <thead>
                    <tr className="bg-slate-50 text-left">
                      <th className="px-2 py-1">Resume (ATS)</th>
                      <th className="px-2 py-1">LinkedIn (generated)</th>
                      <th className="px-2 py-1">Live LinkedIn</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ok.recruiterView.map((r) => (
                      <tr key={r.roleId} data-recruiter-row={r.roleId} className="border-t border-slate-100 align-top">
                        <td className="px-2 py-1.5">
                          <p className="font-semibold">{r.resume.title}</p>
                          <p>{r.resume.company}</p>
                          <p className="font-mono">
                            {r.resume.startDate} – {r.resume.endDate}
                          </p>
                          {r.resume.scopeHeader && <p className="mt-0.5 text-slate-600">{r.resume.scopeHeader}</p>}
                        </td>
                        <td className="px-2 py-1.5">
                          <p className="font-semibold">
                            {r.linkedin.title} <Badge status={r.titleStatus} />
                          </p>
                          <p>{r.linkedin.company}</p>
                          <p className="font-mono">
                            {r.linkedin.startDate} – {r.linkedin.endDate} <Badge status={r.dateStatus} />
                          </p>
                        </td>
                        <td className="px-2 py-1.5">
                          {r.live ? (
                            <>
                              <p className="font-semibold">
                                {r.live.title} <Badge status={r.liveTitleStatus} />
                              </p>
                              <p>{r.live.company || "—"}</p>
                              <p className="font-mono">
                                {r.live.startDate} – {r.live.endDate} <Badge status={r.liveDateStatus} />
                              </p>
                            </>
                          ) : (
                            <span className="text-slate-400">{ok.parity.live ? "Not found in pasted text" : "Paste your profile above"}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
                {generatedReport && <ParityList report={generatedReport} label="Resume vs. generated LinkedIn" />}
                {liveReport ? (
                  <ParityList report={liveReport} label="Resume vs. your live LinkedIn" />
                ) : (
                  <p className="rounded-lg border border-dashed border-slate-300 p-3 text-[11px] text-slate-500">
                    Paste your live profile under “Audit My Live LinkedIn Profile” to check title inflation, date gaps, inflated
                    metrics and confidentiality leaks on what recruiters see today.
                  </p>
                )}
              </div>
              <p className="mt-2 text-[10px] text-slate-500">
                These are deterministic local checks of consistency between your own documents. They are not a Workday or
                Greenhouse product feature or certification.
              </p>
            </section>
          </div>
        )}
      </div>
    </details>
  );
}

"use client";

import React, { useMemo, useState, type ReactNode } from "react";
import type { ResumeData } from "../../lib/schema/resumeSchema";
import type { TargetCompanyProfile } from "../../lib/target/schema";
import type { PreflightIssue, PreflightResult } from "../../lib/export/preflight";
import { requestExport, type ExportKind } from "../../lib/export/client";
import { buildAuditRequestBody, downloadPlan, focusDomId, PANEL_ID, requestAudit } from "../../lib/audit/client";
import { showWorkspaceTab } from "./workspaceTabs";
import {
  COVERAGE_STATEMENT,
  type AuditCheck,
  type AuditOk,
  type AuditResult,
  type CheckStatus,
  type FixTarget,
} from "../../lib/audit/types";

type Props = {
  resume: ResumeData;
  maskCurrent: boolean;
  targetProfile: TargetCompanyProfile | null;
  /** The same hard gate the export routes enforce. */
  gate: PreflightResult;
};

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Opens the owning tab panel, then scrolls to and focuses the exact field when it has one. */
export function jumpToFix(t: FixTarget) {
  // The workspace keeps every tab mounted but shows one at a time: reveal the owner first.
  showWorkspaceTab(PANEL_ID[t.tab]);
  const panel = document.getElementById(PANEL_ID[t.tab]) as HTMLDetailsElement | null;
  if (panel && !panel.open) panel.open = true;
  const id = focusDomId(t);
  const el = id ? (document.getElementById(id) as HTMLElement | null) : null;
  (el ?? panel)?.scrollIntoView({ behavior: "smooth", block: "center" });
  el?.focus?.();
}

const STATUS_STYLE: Record<CheckStatus, string> = {
  pass: "bg-emerald-100 text-emerald-900 border-emerald-300",
  warn: "bg-amber-100 text-amber-900 border-amber-300",
  fail: "bg-red-100 text-red-900 border-red-300",
  na: "bg-slate-100 text-slate-700 border-slate-300",
};
const STATUS_LABEL: Record<CheckStatus, string> = { pass: "Pass", warn: "Warn", fail: "Fail", na: "N/A" };

function StatusBadge({ status }: { status: CheckStatus }) {
  return (
    <span
      data-status={status}
      className={`inline-flex min-w-12 justify-center rounded-full border px-2 py-0.5 text-[11px] font-bold ${STATUS_STYLE[status]}`}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Wraps Tier 1 matches in <mark>. Viewer only — exported files are never highlighted. */
function highlight(text: string, terms: string[]): ReactNode {
  const list = terms.filter(Boolean);
  if (!list.length) return text;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(${list.map(esc).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    out.push(
      <mark key={at} data-tier1="" className="rounded bg-yellow-200 px-0.5 text-slate-900">
        {m[0]}
      </mark>,
    );
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function FixButton({ fix }: { fix?: FixTarget }) {
  if (!fix) return null;
  return (
    <button
      type="button"
      data-jump-to-fix=""
      onClick={() => jumpToFix(fix)}
      className="ml-2 rounded border border-slate-400 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-800 hover:bg-slate-100"
    >
      Jump to Fix
    </button>
  );
}

function CheckRow({ check, result }: { check: AuditCheck; result: AuditOk }) {
  const k = result.keywords;
  return (
    <li data-check={check.id} data-check-status={check.status} className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[11px] text-slate-500">{check.number}</span>
        <StatusBadge status={check.status} />
        <span className="text-xs font-semibold text-slate-900">{check.title}</span>
        <span className="ml-auto font-mono text-[11px] text-slate-500">
          {check.status === "na" ? "excluded" : `${check.earned}/${check.weight} pts`}
        </span>
      </div>
      <p className="mt-1 text-[11px] text-slate-700">{check.summary}</p>
      {check.findings.length > 0 && (
        <ul className="mt-2 space-y-1">
          {check.findings.map((f, i) => (
            <li
              key={i}
              data-finding-severity={f.severity}
              className={`rounded px-2 py-1 text-[11px] ${
                f.severity === "fail"
                  ? "bg-red-50 text-red-950"
                  : f.severity === "warn"
                    ? "bg-amber-50 text-amber-950"
                    : "bg-sky-50 text-sky-950"
              }`}
            >
              <span className="mr-1 font-mono text-[10px] font-semibold">
                {f.severity}
                {f.format !== "both" ? ` · .${f.format}` : ""}
              </span>
              {f.message}
              <FixButton fix={f.fix} />
            </li>
          ))}
        </ul>
      )}
      {check.id === "keyword_coverage" && k.present && (
        <div className="mt-2 text-[11px] text-slate-700" data-testid="keyword-coverage">
          <div className="flex flex-wrap gap-3">
            {k.tiers.map((t) => (
              <span key={t.tier}>
                <strong>Tier {t.tier}</strong>: {t.matched + t.partial}/{t.total} ({t.coveragePct}%)
              </span>
            ))}
          </div>
          {k.missing.length > 0 && (
            <p className="mt-1">
              <strong>Not in your resume (skill gaps — never added automatically):</strong>{" "}
              {k.missing.slice(0, 20).map((m) => (m.acronym ? `${m.term} (${m.acronym})` : m.term)).join(", ")}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

export function Tab4AtsAuditExport({ resume, maskCurrent, targetProfile, gate }: Props) {
  const [audit, setAudit] = useState<{ key: string; result: AuditResult } | null>(null);
  const [running, setRunning] = useState(false);
  const [auditError, setAuditError] = useState("");
  const [view, setView] = useState<"docx" | "pdf">("docx");

  const [busy, setBusy] = useState<ExportKind | null>(null);
  const [status, setStatus] = useState("");
  const [pdfPrompt, setPdfPrompt] = useState<{ characters: string[]; message: string } | null>(null);
  const [serverIssues, setServerIssues] = useState<PreflightIssue[]>([]);

  // The exact bytes the audit would send. Any change to resume text, template, masking or the
  // analyzed target changes the key, which invalidates (hides) the previous result.
  const auditKey = useMemo(
    () => buildAuditRequestBody(resume, targetProfile, { maskCurrentRoles: maskCurrent }),
    [resume, targetProfile, maskCurrent],
  );
  const current = audit && audit.key === auditKey ? audit.result : null;
  const stale = audit !== null && current === null;
  const ok = current?.status === "ok" ? current : null;

  async function runAudit() {
    const key = auditKey;
    setRunning(true);
    setAuditError("");
    try {
      const out = await requestAudit(key);
      if (out.status === "result") setAudit({ key, result: out.result });
      else setAuditError(out.message);
    } catch (e) {
      setAuditError(e instanceof Error ? e.message : "Audit failed");
    } finally {
      setRunning(false);
    }
  }

  // --- downloads -------------------------------------------------------------------------------
  const atsPlatform = ok?.recommendation.atsPlatform ?? targetProfile?.atsPlatform ?? "Unknown";
  const pdfSubstitutions = ok?.recommendation.pdfSubstitutionCount ?? 0;
  const plan = downloadPlan(ok ? ok.recommendation.format : targetProfile?.recommendedFormat, pdfSubstitutions);

  async function onDownload(kind: ExportKind, acceptPdfCharacterSubstitution = false) {
    setBusy(kind);
    setStatus("");
    setServerIssues([]);
    if (!acceptPdfCharacterSubstitution) setPdfPrompt(null);
    try {
      const out = await requestExport(kind, resume, {
        maskCurrentRoles: maskCurrent || undefined,
        acceptPdfCharacterSubstitution: acceptPdfCharacterSubstitution || undefined,
        filenameStyle: "ats",
        targetRole: targetProfile?.targetJobTitle || undefined,
      });
      switch (out.status) {
        case "ok":
          triggerDownload(out.blob, out.filename);
          setPdfPrompt(null);
          setStatus(
            `Downloaded ${out.filename}` +
              (out.warnings ? ` — ${out.warnings} warning(s) to review` : "") +
              (out.substituted
                ? ` — ${out.substituted} character(s) were replaced with "?" in this PDF; the .docx keeps them`
                : ""),
          );
          break;
        case "pdf_unencodable":
          setPdfPrompt({ characters: out.characters, message: out.message });
          setStatus("PDF not downloaded: some characters cannot be encoded.");
          break;
        case "preflight_blocked":
          setServerIssues(out.issues);
          setStatus(`Export withheld. ${out.message}`);
          break;
        default:
          setStatus(out.message);
      }
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Export failed");
    } finally {
      setBusy(null);
    }
  }

  const primary = "shrink-0 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50";
  const secondary = "shrink-0 whitespace-nowrap rounded-lg border border-slate-400 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50";
  const lockedTitle = gate.ok ? undefined : "Resolve the items under “Fix before exporting” first";

  const viewText = ok ? (view === "docx" ? ok.extracted.docx : ok.extracted.pdf) : null;

  return (
    <details
      id="tab-4-panel"
      data-testid="tab4"
      open
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <summary className="cursor-pointer text-sm font-bold">Tab 4 — ATS Audit &amp; Export</summary>

      <div className="mt-4 space-y-5">
        {/* Honest coverage copy — always visible */}
        <p data-testid="coverage-statement" className="rounded-lg border border-slate-300 bg-slate-50 p-3 text-[11px] leading-snug text-slate-700">
          <strong>What this audit is — and is not. </strong>
          {COVERAGE_STATEMENT}
        </p>

        {/* Run */}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" data-testid="run-audit" onClick={() => void runAudit()} disabled={running} className={primary}>
            {running ? "Reading the real files…" : "Run Real-File ATS Audit"}
          </button>
          <span className="text-[11px] text-slate-600">
            Builds your actual .docx and .pdf in memory, reads them back, and discards them. Nothing is stored.
          </span>
        </div>
        {auditError && (
          <p role="alert" className="text-xs text-red-800">
            {auditError}
          </p>
        )}
        {stale && (
          <p role="status" data-testid="audit-stale" className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-950">
            Results cleared: your resume text, template, masking or target changed since the last audit. Run it again to see
            what an ATS would read now.
          </p>
        )}

        {/* Blocked */}
        {current?.status === "blocked" && (
          <div data-testid="audit-blocked" className="rounded-lg border border-red-200 bg-red-50 p-3">
            <p className="text-xs font-semibold text-red-900">Audit not run: {current.message}</p>
            <ul className="mt-2 space-y-1.5">
              {current.preflight.map((i, n) => (
                <li key={`${i.code}-${n}`} className="rounded bg-white px-2 py-1.5 text-[11px] text-red-950">
                  <span className="font-mono text-[10px] font-semibold">{i.code}</span> {i.message}
                  <FixButton fix={i.fix} />
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Score + checks */}
        {ok && (
          <div className="space-y-4" data-testid="audit-results">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
              <div className="rounded-xl border border-slate-300 bg-slate-50 p-4 text-center" data-testid="readiness-score">
                <div className="text-4xl font-black text-slate-900">{ok.score.value}</div>
                <div className="text-xs font-semibold text-slate-600">
                  ATS Structural Readiness Score
                </div>
                <div className="mt-1 text-[10px] text-slate-500">
                  {ok.score.earned}/{ok.score.possible} applicable pts
                </div>
              </div>
              <div className="overflow-hidden rounded-xl border border-slate-200">
                <table className="w-full text-[11px]">
                  <caption className="bg-slate-50 px-2 py-1 text-left text-[10px] text-slate-600">
                    Pass = full points · Warn = half · Fail = 0 · N/A checks are excluded from the score.
                  </caption>
                  <tbody>
                    {ok.score.breakdown.map((b) => (
                      <tr key={b.id} className="border-t border-slate-100">
                        <td className="px-2 py-1">{b.title}</td>
                        <td className="px-2 py-1">
                          <StatusBadge status={b.status} />
                        </td>
                        <td className="px-2 py-1 text-right font-mono">
                          {b.status === "na" ? "—" : `${b.earned}/${b.weight}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <ol className="space-y-2" data-testid="audit-checks">
              {ok.checks.map((c) => (
                <CheckRow key={c.id} check={c} result={ok} />
              ))}
            </ol>

            {/* What the ATS actually sees */}
            <section aria-label="What the ATS Actually Sees" data-testid="ats-viewer" className="rounded-xl border border-slate-200 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold">What the ATS Actually Sees</h3>
                <div role="tablist" className="ml-auto flex overflow-hidden rounded-md border border-slate-300 text-[11px]">
                  {(["docx", "pdf"] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      role="tab"
                      aria-selected={view === v}
                      data-view={v}
                      onClick={() => setView(v)}
                      className={`px-2.5 py-1 font-semibold ${view === v ? "bg-slate-900 text-white" : "bg-white text-slate-800"}`}
                    >
                      Extracted .{v} Text
                    </button>
                  ))}
                </div>
              </div>
              <p className="mt-1 text-[11px] text-slate-600">
                Plain text read back from the real file, one line per extracted line. Tier 1 keywords are highlighted here
                only — your downloads are never highlighted or changed.
              </p>
              <pre
                data-testid="ats-viewer-text"
                data-viewing={view}
                className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded-md bg-slate-950 p-3 font-mono text-[11px] leading-snug text-slate-100 [&_mark]:bg-yellow-300 [&_mark]:text-slate-950"
              >
                {viewText && highlight(viewText.lines.join("\n"), ok.keywords.highlightTier1)}
              </pre>
              {viewText && (
                <p className="mt-1 text-[10px] text-slate-500">
                  {viewText.filename} · {(viewText.bytes / 1024).toFixed(1)} KB
                  {view === "pdf" && "pages" in viewText ? ` · ${viewText.pages} page(s)` : ""}
                </p>
              )}
            </section>
          </div>
        )}

        {/* Export */}
        <section aria-label="Export" className="rounded-xl border border-slate-200 p-3">
          <h3 className="text-sm font-bold">Download</h3>
          <p data-testid="format-recommendation" className="mt-1 text-[11px] text-slate-700">
            {ok
              ? ok.recommendation.reason
              : targetProfile
                ? `${atsPlatform}: ${targetProfile.formatRationale}`
                : "No job posting analyzed (platform Unknown): the .docx is the safest default."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="download-docx"
              onClick={() => void onDownload("docx")}
              disabled={busy !== null || !gate.ok}
              title={lockedTitle}
              className={plan.docxPrimary ? primary : secondary}
            >
              {busy === "docx" ? "Building…" : plan.docxLabel}
            </button>
            <button
              type="button"
              data-testid="download-pdf"
              onClick={() => void onDownload("pdf")}
              disabled={busy !== null || !gate.ok}
              title={lockedTitle}
              className={plan.pdfPrimary ? primary : secondary}
            >
              {busy === "pdf" ? "Building…" : plan.pdfLabel}
            </button>
          </div>
          {pdfSubstitutions > 0 && !pdfPrompt && (
            <p data-testid="pdf-substitution-note" className="mt-2 text-[11px] text-red-900">
              Heads-up: the audit found {pdfSubstitutions} character(s) the PDF cannot encode. The .docx is recommended;
              the PDF download will ask you to confirm before replacing them with “?”.
            </p>
          )}
          <p className="mt-2 text-[11px] text-slate-600">
            Your contact details appear below your name in both downloads. They are not sent to the tailoring model.
          </p>
          {status && (
            <p role="status" className="mt-2 text-xs text-slate-600">
              {status}
            </p>
          )}
          {gate.ok && serverIssues.length > 0 && (
            <div className="mt-2 text-[11px] text-red-950">
              The server withheld the export: {serverIssues.map((i) => i.message).join(" ")}
            </div>
          )}
          {pdfPrompt && (
            <div role="alertdialog" data-testid="pdf-unicode-warning" className="mt-3 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-950">
              <p className="font-semibold">
                This PDF would print {pdfPrompt.characters.map((c) => `“${c}”`).join(" ")} as “?”
              </p>
              <p className="mt-1">{pdfPrompt.message}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPdfPrompt(null);
                    void onDownload("docx");
                  }}
                  className="rounded-md bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
                >
                  Download .docx instead (recommended)
                </button>
                <button
                  type="button"
                  onClick={() => void onDownload("pdf", true)}
                  className="rounded-md border border-red-400 bg-white px-3 py-1.5 font-semibold text-red-900 hover:bg-red-100"
                >
                  Download PDF with “?” replacements
                </button>
                <button type="button" onClick={() => setPdfPrompt(null)} className="rounded-md px-3 py-1.5 text-red-900 underline">
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </details>
  );
}

"use client";

import React from "react";
import type {
  GuardrailFinding,
  GuardrailScanResult,
} from "../../lib/guardrails/commercialScanner";

export interface CommercialGuardrailPanelProps {
  scanResult: GuardrailScanResult;
  isSubAgentRunning?: boolean;
  onAddAeFiscalYear: (experienceId: string) => void;
  onFocusField: (elementId: string) => void;
  onInsertBulletScaffold: (
    experienceId: string,
    bulletIndex: number,
    scaffold: string
  ) => void;
}

export function CommercialGuardrailPanel({
  scanResult,
  isSubAgentRunning = false,
  onAddAeFiscalYear,
  onFocusField,
  onInsertBulletScaffold,
}: CommercialGuardrailPanelProps) {
  const { scorecardReadinessPct, totalWarnings, totalTips, findings } =
    scanResult;

  const scoreBadgeColor =
    totalWarnings > 0
      ? "bg-amber-100 text-amber-900 border-amber-300"
      : totalTips > 0
        ? "bg-sky-100 text-sky-900 border-sky-300"
        : "bg-emerald-100 text-emerald-900 border-emerald-300";

  return (
    <aside
      aria-label="Real-Time Commercial Guardrail Scanner"
      className="rounded-xl border border-slate-200 bg-white shadow-sm"
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-500" />
            <h3 className="text-sm font-semibold tracking-tight text-slate-900">
              Commercial Guardrail Scanner
            </h3>
            <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
              {isSubAgentRunning ? "Sub-Agent Auditing…" : "Live Fast-Pass"}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Flags unanchored activity volume, missing retention/attainment pairs,
            and resume STAR leaks. Zero fabricated metrics.
          </p>
        </div>

        <div
          className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold ${scoreBadgeColor}`}
        >
          <span>Scorecard Readiness:</span>
          <span className="text-sm font-bold">{scorecardReadinessPct}%</span>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 divide-x divide-slate-100 border-b border-slate-100 bg-slate-50/70 text-center text-xs">
        <div className="py-2.5">
          <span className="font-semibold text-amber-700">{totalWarnings}</span>{" "}
          <span className="text-slate-600">
            Actionable {totalWarnings === 1 ? "Warning" : "Warnings"}
          </span>
        </div>
        <div className="py-2.5">
          <span className="font-semibold text-sky-700">{totalTips}</span>{" "}
          <span className="text-slate-600">
            Credibility {totalTips === 1 ? "Tip" : "Tips"}
          </span>
        </div>
      </div>

      {/* Findings List */}
      <div className="max-h-[540px] space-y-3 overflow-y-auto p-4">
        {findings.length === 0 ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-900">
            <p className="font-semibold">
              All Commercial Scorecard Guardrails Passing
            </p>
            <p className="mt-1 text-emerald-800">
              No unanchored dial/email vanity claims, single-year AE cherry-picks,
              or unpaired CS NRR claims detected.
            </p>
          </div>
        ) : (
          findings.map((finding) => (
            <FindingCard
              key={finding.id}
              finding={finding}
              onAddAeFiscalYear={onAddAeFiscalYear}
              onFocusField={onFocusField}
              onInsertBulletScaffold={onInsertBulletScaffold}
            />
          ))
        )}
      </div>
    </aside>
  );
}

function FindingCard({
  finding,
  onAddAeFiscalYear,
  onFocusField,
  onInsertBulletScaffold,
}: {
  finding: GuardrailFinding;
  onAddAeFiscalYear: (experienceId: string) => void;
  onFocusField: (elementId: string) => void;
  onInsertBulletScaffold: (
    experienceId: string,
    bulletIndex: number,
    scaffold: string
  ) => void;
}) {
  const isWarning = finding.severity === "WARNING";

  return (
    <div
      className={`rounded-lg border p-3.5 text-xs transition ${
        isWarning
          ? "border-amber-300 bg-amber-50/70 text-amber-950"
          : "border-sky-200 bg-sky-50/70 text-sky-950"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <span
          className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
            isWarning
              ? "bg-amber-200/80 text-amber-900"
              : "bg-sky-200/80 text-sky-900"
          }`}
        >
          {isWarning ? "Commercial Warning" : "Credibility Tip"}
        </span>
        {finding.matchedSnippet && (
          <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
            {finding.matchedSnippet}
          </code>
        )}
      </div>

      <p className="mt-2 font-semibold text-slate-900">{finding.title}</p>
      <p className="mt-1 leading-relaxed text-slate-700">{finding.message}</p>

      {finding.anchorPromptScaffold && (
        <div className="mt-2.5 rounded border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Outcome-Anchor Scaffold (Fill Your Own Verified Numbers):
          </p>
          <p className="mt-1 font-mono text-[11px] text-slate-800">
            {finding.anchorPromptScaffold}
          </p>
        </div>
      )}

      {/* Contextual Action Buttons — Never Pre-Fills Fake Numbers */}
      <div className="mt-3 flex flex-wrap gap-2">
        {finding.ruleCode === "AE_SINGLE_PEAK_YEAR_ON_MULTI_YEAR_ROLE" && (
          <button
            type="button"
            onClick={() => onAddAeFiscalYear(finding.experienceId)}
            className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
          >
            + Add Blank Fiscal Year Row
          </button>
        )}

        {finding.ruleCode === "CS_NRR_WITHOUT_GRR" && (
          <button
            type="button"
            onClick={() =>
              onFocusField(`grr-pct-input-${finding.experienceId}`)
            }
            className="rounded-md bg-amber-800 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-900"
          >
            Enter Verified GRR (%)
          </button>
        )}

        {finding.ruleCode === "SDR_MISSING_OUTCOME_SCORECARD" && (
          <button
            type="button"
            onClick={() =>
              onFocusField(`sdr-attainment-input-${finding.experienceId}`)
            }
            className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
          >
            Enter SQO / Pipeline Outcome
          </button>
        )}

        {typeof finding.bulletIndex === "number" && (
          <>
            <button
              type="button"
              onClick={() =>
                onFocusField(
                  `bullet-final-${finding.experienceId}-${finding.bulletIndex}`
                )
              }
              className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
            >
              Jump to Bullet #{finding.bulletIndex + 1}
            </button>
            {finding.anchorPromptScaffold && (
              <button
                type="button"
                onClick={() =>
                  onInsertBulletScaffold(
                    finding.experienceId,
                    finding.bulletIndex!,
                    finding.anchorPromptScaffold!
                  )
                }
                className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
              >
                Use Blank Bracket Scaffold
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

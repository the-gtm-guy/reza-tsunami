"use client";

import React, { useState } from "react";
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

/** 2026.2 tracks: where "missing impact" tips send focus (ids live in NewTrackScorecardFields). */
const NEW_TRACK_FOCUS: Partial<Record<GuardrailFinding["ruleCode"], { idPrefix: string; label: string }>> = {
  SDM_MISSING_TEAM_SCORECARD: { idPrefix: "sdm-team-attainment", label: "Enter Team Outcome" },
  ENABLEMENT_MISSING_IMPACT_SCORECARD: { idPrefix: "enablement-ramp", label: "Enter Enablement Impact" },
  REVOPS_MISSING_IMPACT_SCORECARD: { idPrefix: "revops-forecast", label: "Enter Systems Impact" },
  SALES_OPS_MISSING_IMPACT_SCORECARD: { idPrefix: "salesops-forecast", label: "Enter Ops Impact" },
};

export function CommercialGuardrailPanel({
  scanResult,
  isSubAgentRunning = false,
  onAddAeFiscalYear,
  onFocusField,
  onInsertBulletScaffold,
}: CommercialGuardrailPanelProps) {
  const { scorecardReadinessPct, totalWarnings, totalTips, findings } =
    scanResult;

  // Starts open only when there is something to act on; the user's own toggle wins afterwards.
  const [open, setOpen] = useState(findings.length > 0);

  const scoreBadgeColor =
    totalWarnings > 0
      ? "bg-amber-100 text-amber-900 border-amber-300"
      : totalTips > 0
        ? "bg-sky-100 text-sky-900 border-sky-300"
        : "bg-emerald-100 text-emerald-900 border-emerald-300";

  return (
    <aside
      aria-label="Real-Time Commercial Guardrail Scanner"
      data-testid="guardrail-bar"
      className="w-full min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm"
    >
      <details
        open={open}
        onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
      >
        {/* Summary bar: readiness, warnings and tips side by side on one compact strip */}
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 flex-1 basis-56 items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500"
            />
            <span className="text-sm font-semibold tracking-tight text-slate-900">
              Commercial Guardrail Scanner
            </span>
            <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
              {isSubAgentRunning ? "Sub-agent auditing…" : "Live fast-pass"}
            </span>
          </span>

          <span className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
            <span
              data-testid="guardrail-readiness"
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 font-semibold ${scoreBadgeColor}`}
            >
              Scorecard Readiness:
              <span className="text-sm font-bold">{scorecardReadinessPct}%</span>
            </span>
            <span
              data-testid="guardrail-warnings"
              className="whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1"
            >
              <span className="font-semibold text-amber-700">{totalWarnings}</span>{" "}
              <span className="text-slate-600">
                Actionable {totalWarnings === 1 ? "Warning" : "Warnings"}
              </span>
            </span>
            <span
              data-testid="guardrail-tips"
              className="whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1"
            >
              <span className="font-semibold text-sky-700">{totalTips}</span>{" "}
              <span className="text-slate-600">
                Credibility {totalTips === 1 ? "Tip" : "Tips"}
              </span>
            </span>
            <span className="shrink-0 whitespace-nowrap text-[11px] font-semibold text-slate-600 underline">
              {open ? "Hide details" : "Show details"}
            </span>
          </span>
        </summary>

        <div className="border-t border-slate-100">
          <p className="px-4 pt-3 text-xs text-slate-500">
            Flags unanchored activity volume, missing retention/attainment pairs,
            and resume STAR leaks. Zero fabricated metrics.
          </p>

          {/* Findings: two columns on wide workspaces, one on narrow */}
          <div className="max-h-[420px] overflow-y-auto p-4">
            {findings.length === 0 ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 text-xs text-emerald-900">
                <p className="font-semibold">
                  All commercial scorecard guardrails passing
                </p>
                <p className="mt-1 text-emerald-800">
                  No unanchored dial/email vanity claims, single-year AE
                  cherry-picks, or unpaired CS NRR claims detected.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {findings.map((finding) => (
                  <FindingCard
                    key={finding.id}
                    finding={finding}
                    onAddAeFiscalYear={onAddAeFiscalYear}
                    onFocusField={onFocusField}
                    onInsertBulletScaffold={onInsertBulletScaffold}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </details>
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
      className={`min-w-0 rounded-lg border p-3.5 text-xs transition ${
        isWarning
          ? "border-amber-300 bg-amber-50/70 text-amber-950"
          : "border-sky-200 bg-sky-50/70 text-sky-950"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <span
          className={`inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-bold ${
            isWarning
              ? "bg-amber-200/80 text-amber-900"
              : "bg-sky-200/80 text-sky-900"
          }`}
        >
          {isWarning ? "Commercial Warning" : "Credibility Tip"}
        </span>
        {finding.matchedSnippet && (
          <code className="min-w-0 max-w-full break-words rounded bg-white/80 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
            {finding.matchedSnippet}
          </code>
        )}
      </div>

      <p className="mt-2 font-semibold text-slate-900">{finding.title}</p>
      <p className="mt-1 leading-relaxed text-slate-700">{finding.message}</p>

      {finding.anchorPromptScaffold && (
        <div className="mt-2.5 rounded border border-slate-200 bg-white p-2.5">
          <p className="text-[11px] font-semibold text-slate-500">
            Outcome-anchor scaffold (fill in your own verified numbers):
          </p>
          <p className="mt-1 break-words font-mono text-[11px] text-slate-800">
            {finding.anchorPromptScaffold}
          </p>
        </div>
      )}

      {/* Contextual Action Buttons — Never Pre-Fills Fake Numbers */}
      <div className="mt-3 flex flex-wrap gap-2 [&_button]:shrink-0 [&_button]:whitespace-nowrap">
        {finding.ruleCode === "AE_SINGLE_PEAK_YEAR_ON_MULTI_YEAR_ROLE" && (
          <button
            type="button"
            onClick={() => onAddAeFiscalYear(finding.experienceId)}
            className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
          >
            + Add Blank Year / Quarter Row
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

        {finding.ruleCode === "SDR_ACTIVITY_WITHOUT_CONVERSION_PROOF" && (
          <button
            type="button"
            onClick={() =>
              onFocusField(`proof-show-rate-${finding.experienceId}`)
            }
            className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
          >
            Add Show / Acceptance Rate (%)
          </button>
        )}

        {NEW_TRACK_FOCUS[finding.ruleCode] && (
          <button
            type="button"
            onClick={() =>
              onFocusField(`${NEW_TRACK_FOCUS[finding.ruleCode]!.idPrefix}-${finding.experienceId}`)
            }
            className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
          >
            {NEW_TRACK_FOCUS[finding.ruleCode]!.label}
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

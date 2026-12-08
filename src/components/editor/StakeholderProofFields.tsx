"use client";

import React, { useEffect, useState } from "react";
import type {
  GtmMotion,
  RoleTrack,
  ScopeHeader,
} from "../../lib/schema/resumeSchema";
import {
  GTM_MOTIONS,
  GTM_MOTION_LABELS,
  proofMetricsOf,
  type StakeholderFieldHighlight,
  type StakeholderFieldKey,
} from "../../lib/resume/stakeholders";
import {
  StakeholderFieldBadge,
  stakeholderFieldWrapperClass,
} from "./StakeholderLensControls";

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

/**
 * Applies a partial patch to optional proof fields on `ScopeHeader`, deleting keys cleared to
 * `null` or `""` so untouched/cleared drafts stay free of empty keys.
 */
function patchProofField<K extends keyof ScopeHeader>(
  scope: ScopeHeader,
  key: K,
  value: ScopeHeader[K] | undefined
): ScopeHeader {
  const next: ScopeHeader = { ...scope };
  if (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value === "")
  ) {
    delete next[key];
    // Also clear any legacy SDR mirror if present so the reader sees the cleared state.
    if (key in next.sdr) {
      const sdrCopy = { ...next.sdr } as Record<string, unknown>;
      delete sdrCopy[key as string];
      next.sdr = sdrCopy as ScopeHeader["sdr"];
    }
    return next;
  }
  next[key] = value;
  return next;
}

export interface StakeholderProofFieldsProps {
  roleId: string;
  track: RoleTrack;
  scope: ScopeHeader;
  highlights: Partial<Record<StakeholderFieldKey, StakeholderFieldHighlight>>;
  hasActiveStakeholders: boolean;
  onPatch: (updater: (scope: ScopeHeader) => ScopeHeader) => void;
}

const inputClass =
  "mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900";

function hasAnyProofMetric(scope: ScopeHeader): boolean {
  const p = proofMetricsOf(scope);
  return (
    p.motion !== null ||
    p.teamRank !== "" ||
    p.avgAcvUsd !== null ||
    p.acvBand !== null ||
    p.qualifiedMeetingsPerMonth !== null ||
    p.closedWonArrInfluencedUsd !== null ||
    p.showRatePct !== null ||
    p.aeAcceptanceRatePct !== null ||
    p.oppToCloseRatePct !== null ||
    p.conversationToMeetingPct !== null ||
    p.coldEmailReplyRatePct !== null ||
    p.activityToMeetingRatio !== "" ||
    p.rampSpeed !== "" ||
    p.inboundSla !== "" ||
    p.progressionNote !== ""
  );
}

/**
 * Clean, scannable editor section for the optional GTM Commercial Proof & Conversion Metrics
 * (Motion, Team Rank, SDR/SDM ACV + Band, Meetings/Mo, Closed-Won ARR Influenced, Show Rate %,
 * AE Acceptance %, Opp-to-Close %, Conversation-to-Meeting %, Cold Email Reply %, Activity Ratio,
 * Ramp Speed, Inbound SLA, and Career Progression).
 */
export function StakeholderProofFields({
  roleId,
  track,
  scope,
  highlights,
  hasActiveStakeholders,
  onPatch,
}: StakeholderProofFieldsProps) {
  const [open, setOpen] = useState(
    () => hasActiveStakeholders || hasAnyProofMetric(scope) || track === "SDR_BDR"
  );

  // Automatically open when the user activates a stakeholder lens so highlighted fields are visible.
  useEffect(() => {
    if (hasActiveStakeholders) setOpen(true);
  }, [hasActiveStakeholders]);

  if (track === "GENERAL") return null;

  const p = proofMetricsOf(scope);
  const showNonAeAcv = track !== "ACCOUNT_EXECUTIVE";
  const showCustomBand = track === "SDR_BDR" || track === "SALES_DEVELOPMENT_MANAGER";
  const showNonAeRank = track !== "ACCOUNT_EXECUTIVE";

  const labelHeader = (text: string, key: StakeholderFieldKey) => (
    <span className="flex min-w-0 flex-wrap items-center justify-between gap-1">
      <span className="min-w-0 break-words">{text}</span>
      <StakeholderFieldBadge highlight={highlights[key]} />
    </span>
  );

  return (
    <details
      id={`commercial-proof-details-${roleId}`}
      data-testid={`commercial-proof-section-${roleId}`}
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
      className="mt-4 min-w-0 rounded-lg border border-slate-200 bg-white p-3.5"
    >
      <summary className="cursor-pointer text-xs font-bold text-slate-800">
        Commercial Proof &amp; Conversion Metrics (optional · Recruiter, Sales Leader &amp; SDR Manager signals)
      </summary>
      <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
        Every field is optional—enter only metrics you actually tracked. When Mask Raw Dollar Quotas
        is on, raw ARR/pipeline dollars are omitted, ACV converts to a deal-size band, and any $
        clauses in free-text fields are stripped automatically.
      </p>

      {/* Group 1: Motion, Ranking & Deal Scope */}
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className={`min-w-0 ${stakeholderFieldWrapperClass(highlights.motion)}`}>
          <label className="block min-w-0 text-xs font-medium text-slate-700">
            {labelHeader("Sales Motion", "motion")}
            <select
              id={`proof-motion-${roleId}`}
              value={p.motion ?? ""}
              onChange={(e) =>
                onPatch((s) =>
                  patchProofField(
                    s,
                    "motion",
                    e.target.value ? (e.target.value as GtmMotion) : undefined
                  )
                )
              }
              className={inputClass}
            >
              <option value="">Select motion (optional)</option>
              {GTM_MOTIONS.map((m) => (
                <option key={m} value={m}>
                  {GTM_MOTION_LABELS[m]}
                </option>
              ))}
            </select>
          </label>
        </div>

        {showNonAeRank && (
          <div className={`min-w-0 ${stakeholderFieldWrapperClass(highlights.teamRank)}`}>
            <label className="block min-w-0 text-xs font-medium text-slate-700">
              {labelHeader("Team Ranking / Standing", "teamRank")}
              <input
                id={`proof-team-rank-${roleId}`}
                type="text"
                maxLength={48}
                value={scope.teamRank ?? scope.sdr.teamRank ?? ""}
                onChange={(e) =>
                  onPatch((s) => patchProofField(s, "teamRank", e.target.value))
                }
                placeholder="e.g., #2 of 14 SDRs"
                className={inputClass}
              />
            </label>
          </div>
        )}

        {showNonAeAcv && (
          <div className={`min-w-0 ${stakeholderFieldWrapperClass(highlights.avgAcvUsd)}`}>
            <label className="block min-w-0 text-xs font-medium text-slate-700">
              {labelHeader("Average Deal Size / ACV ($ USD)", "avgAcvUsd")}
              <input
                id={`proof-avg-acv-${roleId}`}
                type="number"
                min={0}
                step="any"
                value={p.avgAcvUsd ?? ""}
                onChange={(e) =>
                  onPatch((s) =>
                    patchProofField(s, "avgAcvUsd", parseOptionalNumber(e.target.value) ?? undefined)
                  )
                }
                placeholder="Verified ACV $ (bands when masked)"
                className={inputClass}
              />
            </label>
          </div>
        )}
      </div>

      {showCustomBand && (
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block min-w-0 text-xs font-medium text-slate-700">
            Masked ACV Band: Min $ (optional · auto-derived from ACV if blank)
            <input
              id={`proof-acv-band-min-${roleId}`}
              type="number"
              min={0}
              step="any"
              value={p.acvBand?.minUsd ?? ""}
              onChange={(e) =>
                onPatch((s) => {
                  const min = parseOptionalNumber(e.target.value);
                  const max = proofMetricsOf(s).acvBand?.maxUsd ?? null;
                  return patchProofField(
                    s,
                    "acvBand",
                    min !== null && max !== null && max > min
                      ? { minUsd: min, maxUsd: max }
                      : undefined
                  );
                })
              }
              placeholder="Auto from ACV"
              className={inputClass}
            />
          </label>
          <label className="block min-w-0 text-xs font-medium text-slate-700">
            Masked ACV Band: Max $ (optional)
            <input
              id={`proof-acv-band-max-${roleId}`}
              type="number"
              min={0}
              step="any"
              value={p.acvBand?.maxUsd ?? ""}
              onChange={(e) =>
                onPatch((s) => {
                  const max = parseOptionalNumber(e.target.value);
                  const min = proofMetricsOf(s).acvBand?.minUsd ?? null;
                  return patchProofField(
                    s,
                    "acvBand",
                    min !== null && max !== null && max > min
                      ? { minUsd: min, maxUsd: max }
                      : undefined
                  );
                })
              }
              placeholder="Auto from ACV"
              className={inputClass}
            />
          </label>
        </div>
      )}

      {/* Group 2: Revenue ROI, Meetings Held & AE Handoff Quality */}
      <div className="mt-3 grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid-cols-3">
        <div
          className={`min-w-0 ${stakeholderFieldWrapperClass(highlights.closedWonArrInfluencedUsd)}`}
        >
          <label className="block min-w-0 text-xs font-medium text-slate-700">
            {labelHeader("Closed-Won ARR Influenced ($ USD)", "closedWonArrInfluencedUsd")}
            <input
              id={`proof-closed-arr-influenced-${roleId}`}
              type="number"
              min={0}
              step="any"
              value={p.closedWonArrInfluencedUsd ?? ""}
              onChange={(e) =>
                onPatch((s) =>
                  patchProofField(
                    s,
                    "closedWonArrInfluencedUsd",
                    parseOptionalNumber(e.target.value) ?? undefined
                  )
                )
              }
              placeholder="Verified $ (hidden when masked)"
              className={inputClass}
            />
          </label>
        </div>

        <div className={`min-w-0 ${stakeholderFieldWrapperClass(highlights.showRatePct)}`}>
          <label className="block min-w-0 text-xs font-medium text-slate-700">
            {labelHeader("Meetings Held / Show Rate (%)", "showRatePct")}
            <input
              id={`proof-show-rate-${roleId}`}
              type="number"
              min={0}
              max={100}
              step="any"
              value={p.showRatePct ?? ""}
              onChange={(e) =>
                onPatch((s) =>
                  patchProofField(s, "showRatePct", parseOptionalNumber(e.target.value) ?? undefined)
                )
              }
              placeholder="0–100%"
              className={inputClass}
            />
          </label>
        </div>

        <div className={`min-w-0 ${stakeholderFieldWrapperClass(highlights.aeAcceptanceRatePct)}`}>
          <label className="block min-w-0 text-xs font-medium text-slate-700">
            {labelHeader("AE Acceptance Rate / SAOs (%)", "aeAcceptanceRatePct")}
            <input
              id={`proof-ae-acceptance-${roleId}`}
              type="number"
              min={0}
              max={100}
              step="any"
              value={p.aeAcceptanceRatePct ?? ""}
              onChange={(e) =>
                onPatch((s) =>
                  patchProofField(
                    s,
                    "aeAcceptanceRatePct",
                    parseOptionalNumber(e.target.value) ?? undefined
                  )
                )
              }
              placeholder="0–100%"
              className={inputClass}
            />
          </label>
        </div>

        <div
          className={`min-w-0 ${stakeholderFieldWrapperClass(highlights.qualifiedMeetingsPerMonth)}`}
        >
          <label className="block min-w-0 text-xs font-medium text-slate-700">
            {labelHeader("Qualified Meetings / Month", "qualifiedMeetingsPerMonth")}
            <input
              id={`proof-meetings-month-${roleId}`}
              type="number"
              min={0}
              max={1000}
              step="any"
              value={p.qualifiedMeetingsPerMonth ?? ""}
              onChange={(e) =>
                onPatch((s) =>
                  patchProofField(
                    s,
                    "qualifiedMeetingsPerMonth",
                    parseOptionalNumber(e.target.value) ?? undefined
                  )
                )
              }
              placeholder="e.g., 24"
              className={inputClass}
            />
          </label>
        </div>

        <div className={`min-w-0 ${stakeholderFieldWrapperClass(highlights.oppToCloseRatePct)}`}>
          <label className="block min-w-0 text-xs font-medium text-slate-700">
            {labelHeader("Opportunity-to-Close Rate (%)", "oppToCloseRatePct")}
            <input
              id={`proof-opp-to-close-${roleId}`}
              type="number"
              min={0}
              max={100}
              step="any"
              value={p.oppToCloseRatePct ?? ""}
              onChange={(e) =>
                onPatch((s) =>
                  patchProofField(
                    s,
                    "oppToCloseRatePct",
                    parseOptionalNumber(e.target.value) ?? undefined
                  )
                )
              }
              placeholder="0–100%"
              className={inputClass}
            />
          </label>
        </div>
      </div>

      {/* Group 3: Conversion Efficiency, Ramp Speed, SLA & Progression */}
      <div className="mt-3 grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid-cols-3">
        <div
          className={`min-w-0 ${stakeholderFieldWrapperClass(highlights.conversationToMeetingPct)}`}
        >
          <label className="block min-w-0 text-xs font-medium text-slate-700">
            {labelHeader("Conversation-to-Meeting (%)", "conversationToMeetingPct")}
            <input
              id={`proof-conv-to-meeting-${roleId}`}
              type="number"
              min={0}
              max={100}
              step="any"
              value={p.conversationToMeetingPct ?? ""}
              onChange={(e) =>
                onPatch((s) =>
                  patchProofField(
                    s,
                    "conversationToMeetingPct",
                    parseOptionalNumber(e.target.value) ?? undefined
                  )
                )
              }
              placeholder="e.g., 16.7"
              className={inputClass}
            />
          </label>
        </div>

        <div
          className={`min-w-0 ${stakeholderFieldWrapperClass(highlights.coldEmailReplyRatePct)}`}
        >
          <label className="block min-w-0 text-xs font-medium text-slate-700">
            {labelHeader("Cold Email Reply Rate (%)", "coldEmailReplyRatePct")}
            <input
              id={`proof-reply-rate-${roleId}`}
              type="number"
              min={0}
              max={100}
              step="any"
              value={p.coldEmailReplyRatePct ?? ""}
              onChange={(e) =>
                onPatch((s) =>
                  patchProofField(
                    s,
                    "coldEmailReplyRatePct",
                    parseOptionalNumber(e.target.value) ?? undefined
                  )
                )
              }
              placeholder="e.g., 11.5"
              className={inputClass}
            />
          </label>
        </div>

        <div
          className={`min-w-0 ${stakeholderFieldWrapperClass(highlights.activityToMeetingRatio)}`}
        >
          <label className="block min-w-0 text-xs font-medium text-slate-700">
            {labelHeader("Activity-to-Meeting Ratio", "activityToMeetingRatio")}
            <input
              id={`proof-activity-ratio-${roleId}`}
              type="text"
              maxLength={32}
              value={scope.activityToMeetingRatio ?? scope.sdr.activityToMeetingRatio ?? ""}
              onChange={(e) =>
                onPatch((s) => patchProofField(s, "activityToMeetingRatio", e.target.value))
              }
              placeholder="e.g., 1 meeting per 6 convos"
              className={inputClass}
            />
          </label>
        </div>

        <div className={`min-w-0 ${stakeholderFieldWrapperClass(highlights.rampSpeed)}`}>
          <label className="block min-w-0 text-xs font-medium text-slate-700">
            {labelHeader("Ramp Speed", "rampSpeed")}
            <input
              id={`proof-ramp-speed-${roleId}`}
              type="text"
              maxLength={80}
              value={scope.rampSpeed ?? scope.sdr.rampSpeed ?? ""}
              onChange={(e) =>
                onPatch((s) => patchProofField(s, "rampSpeed", e.target.value))
              }
              placeholder="e.g., Hit 100% quota in 6 weeks vs. 3-mo benchmark"
              className={inputClass}
            />
          </label>
        </div>

        <div className={`min-w-0 ${stakeholderFieldWrapperClass(highlights.inboundSla)}`}>
          <label className="block min-w-0 text-xs font-medium text-slate-700">
            {labelHeader("Inbound Speed-to-Lead SLA", "inboundSla")}
            <input
              id={`proof-inbound-sla-${roleId}`}
              type="text"
              maxLength={48}
              value={scope.inboundSla ?? scope.sdr.inboundSla ?? ""}
              onChange={(e) =>
                onPatch((s) => patchProofField(s, "inboundSla", e.target.value))
              }
              placeholder="e.g., < 5 min speed-to-lead SLA"
              className={inputClass}
            />
          </label>
        </div>

        <div className={`min-w-0 ${stakeholderFieldWrapperClass(highlights.progressionNote)}`}>
          <label className="block min-w-0 text-xs font-medium text-slate-700">
            {labelHeader("Tenure & Career Progression", "progressionNote")}
            <input
              id={`proof-progression-${roleId}`}
              type="text"
              maxLength={80}
              value={scope.progressionNote ?? scope.sdr.progressionNote ?? ""}
              onChange={(e) =>
                onPatch((s) => patchProofField(s, "progressionNote", e.target.value))
              }
              placeholder="e.g., Promoted to Senior SDR in 11 months"
              className={inputClass}
            />
          </label>
        </div>
      </div>
    </details>
  );
}

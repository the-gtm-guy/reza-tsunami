/**
 * Single-column ATS-safe 2-Line Performance Snapshot builder.
 *
 * Rendered directly under the Professional Summary ONLY when `resume.includePerformanceSnapshot === true`
 * (absent / false = 0 lines, keeping legacy exports byte-identical).
 *
 * Honesty & Fail-Closed Confidentiality Contract:
 *  - Auto-built strictly from candidate-verified scorecard metrics across roles (never invents figures).
 *  - Never lists product/software names (those belong in Skills and bullet method clauses).
 *  - When `mask` is active (any role on the resume is masked), raw dollar amounts (`pipelineSourcedUsd`,
 *    `closedWonArrInfluencedUsd`, `closedAmount`, `quotaAmount`, `teamPipelineSourced`, `bookSizeArr`,
 *    `expansionArr`) are OMITTED, `avgAcvUsd` / `ae.acv` is converted to its standard deal-size band,
 *    and free-text proof fields (`teamRank`, `rampSpeed`, `inboundSla`, `activityToMeetingRatio`) pass
 *    through `stripMoneyClauses()`.
 */
import type { ResumeData, RoleTrack, WorkExperienceEntry } from "../schema/resumeSchema.ts";
import { sdmOf } from "../schema/resumeSchema.ts";
import { aeAttainmentRows, aeEffectivePct, aePeriodText } from "./aePeriods.ts";
import { isCurrentRole, isRoleMasked } from "./mask.ts";
import { stripMoneyClauses } from "./moneyFigures.ts";
import { attainmentPeriods, attainmentRows, cadenceWord, quotaPeriodText, quotaPeriodsOf } from "./quotaPeriods.ts";
import { GTM_MOTION_LABELS, proofMetricsOf } from "./stakeholders.ts";
import { MIDDOT, acvBandLabel, formatUsdCompact } from "./scopeHeader.ts";

export interface PerformanceSnapshotLine {
  label: "Performance Snapshot" | "Execution & Scope";
  value: string;
  /** Complete single-line string: "<label>: <value>". */
  text: string;
}

const parseStartMonth = (d: string): number => {
  const m = /^(\d{2})\/(\d{4})$/.exec(d.trim());
  return m ? Number(m[2]) * 12 + Number(m[1]) : -1;
};

function orderedRoles(roles: readonly WorkExperienceEntry[]): WorkExperienceEntry[] {
  return [...roles].sort(
    (a, b) =>
      Number(isCurrentRole(b)) - Number(isCurrentRole(a)) ||
      parseStartMonth(b.startDate) - parseStartMonth(a.startDate)
  );
}

function safeClause(raw: string, mask: boolean): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return mask ? stripMoneyClauses(trimmed).kept : trimmed;
}

function pctRangeText(pcts: number[]): string {
  const lo = Math.min(...pcts);
  const hi = Math.max(...pcts);
  return lo === hi ? `${hi}%` : `${lo}%\u2013${hi}%`;
}

function roleAttainmentSummary(entry: WorkExperienceEntry, track: RoleTrack): string {
  const h = entry.scopeHeader;
  if (track === "SDR_BDR") {
    const periods = attainmentPeriods(h.sdr);
    if (periods.length > 1) {
      const pcts = periods.map((p) => p.attainmentPct as number);
      const oldest = quotaPeriodText(periods[periods.length - 1]);
      const newest = quotaPeriodText(periods[0]);
      const span = oldest === newest ? newest : `${oldest}\u2013${newest}`;
      return `${pctRangeText(pcts)} Quota Attainment (${span}, ${cadenceWord(h.sdr.attainmentCadence)} quota)`;
    }
    if (periods.length === 1) {
      return `${quotaPeriodText(periods[0])}: ${periods[0].attainmentPct}% Quota Attainment (${cadenceWord(h.sdr.attainmentCadence)} quota)`;
    }
    if (h.sdr.sqoOrMeetingAttainmentPct !== null) {
      const period = h.sdr.attainmentPeriodLabel.trim() || cadenceWord(h.sdr.attainmentCadence);
      const metric = h.sdr.quotaMetric || "SQO/Meeting";
      return `${h.sdr.sqoOrMeetingAttainmentPct}% ${period} ${metric} Quota`;
    }
  } else if (track === "ACCOUNT_EXECUTIVE") {
    const rows = aeAttainmentRows(h.ae.multiYearAttainment);
    if (rows.length > 1) {
      return rows
        .slice(0, 3)
        .map((r) => `${aePeriodText(r)}: ${aeEffectivePct(r)}%`)
        .join(MIDDOT) + " Quota Attainment";
    }
    if (rows.length === 1) {
      return `${aePeriodText(rows[0])}: ${aeEffectivePct(rows[0])}% Quota Attainment`;
    }
  } else if (track === "SALES_DEVELOPMENT_MANAGER") {
    const sdm = sdmOf(h);
    const periods = attainmentRows(sdm.quotaPeriods);
    if (periods.length > 1) {
      const pcts = periods.map((p) => p.attainmentPct as number);
      return `${pctRangeText(pcts)} Team Quota Attainment (${periods.length} periods)`;
    }
    if (sdm.teamQuotaAttainmentPct !== null) {
      return `${sdm.teamQuotaAttainmentPct}% Team Quota Attainment`;
    }
  } else if (track === "CUSTOMER_SUCCESS") {
    const parts: string[] = [];
    if (h.cs.nrrPct !== null) parts.push(`${h.cs.nrrPct}% NRR`);
    if (h.cs.grrPct !== null) parts.push(`${h.cs.grrPct}% GRR`);
    return parts.join(MIDDOT);
  }
  return "";
}

export interface BuildSnapshotOptions {
  /** Global current-role mask toggle; combined with per-role `confidentialityMode`. */
  maskCurrentRoles?: boolean;
}

/**
 * Builds 0, 1, or 2 plain-text snapshot lines strictly from verified metrics on `resume`.
 * Returns `[]` unless `resume.includePerformanceSnapshot === true`.
 */
export function buildPerformanceSnapshot(
  resume: ResumeData,
  options: BuildSnapshotOptions = {}
): PerformanceSnapshotLine[] {
  if (resume.includePerformanceSnapshot !== true || resume.workExperience.length === 0) {
    return [];
  }

  // Document-level block rule: if ANY role on the resume is masked, the top-of-document snapshot
  // must be 100% dollar-free so neither preflight nor Tab 4 ATS Audit flags a document-level $ leak.
  const docMasked = resume.workExperience.some((e) =>
    isRoleMasked(e, options.maskCurrentRoles)
  );

  const roles = orderedRoles(resume.workExperience);
  const primary = roles[0];
  const primaryTrack: RoleTrack = primary.roleTrackOverride ?? resume.roleTrack;
  const primaryProof = proofMetricsOf(primary.scopeHeader);

  // --- Line 1: Quota Attainment, Team Rank, Sourced Pipeline $, Closed-Won ARR Influenced $ ---
  const line1Parts: string[] = [];
  const attainment = roleAttainmentSummary(primary, primaryTrack);
  if (attainment) line1Parts.push(attainment);

  const rankRaw =
    primaryProof.teamRank ||
    (primaryTrack === "ACCOUNT_EXECUTIVE" ? primary.scopeHeader.ae.rankOrClub : "");
  const safeRank = safeClause(rankRaw, docMasked);
  if (safeRank) line1Parts.push(safeRank);

  if (!docMasked) {
    // Unmasked mode only: verified sourced pipeline and closed-won ARR influenced.
    const sdrHistory = quotaPeriodsOf(primary.scopeHeader.sdr);
    const periodPipeTotal =
      sdrHistory.source === "periods"
        ? sdrHistory.periods.reduce((sum, p) => sum + (p.pipelineSourced ?? 0), 0)
        : 0;
    const pipelineUsd =
      primary.scopeHeader.sdr.pipelineSourcedUsd ??
      (periodPipeTotal > 0 ? periodPipeTotal : null) ??
      (primaryTrack === "SALES_DEVELOPMENT_MANAGER"
        ? sdmOf(primary.scopeHeader).teamPipelineSourced
        : null);
    if (pipelineUsd !== null && pipelineUsd > 0) {
      line1Parts.push(
        `${formatUsdCompact(pipelineUsd)} ${primaryTrack === "SALES_DEVELOPMENT_MANAGER" ? "Team Pipeline Sourced" : "Qualified Pipeline Sourced"}`
      );
    }

    if (primaryProof.closedWonArrInfluencedUsd !== null) {
      line1Parts.push(
        `${formatUsdCompact(primaryProof.closedWonArrInfluencedUsd)} Closed-Won ARR Influenced`
      );
    } else if (primaryTrack === "ACCOUNT_EXECUTIVE") {
      const latestClosed = aeAttainmentRows(primary.scopeHeader.ae.multiYearAttainment).find(
        (r) => r.closedAmount !== null
      );
      if (latestClosed && latestClosed.closedAmount !== null) {
        line1Parts.push(
          `${formatUsdCompact(latestClosed.closedAmount)} Closed (${aePeriodText(latestClosed)})`
        );
      }
    } else if (primaryTrack === "CUSTOMER_SUCCESS" && primary.scopeHeader.cs.expansionArr !== null) {
      line1Parts.push(`${formatUsdCompact(primary.scopeHeader.cs.expansionArr)} Expansion ARR`);
    }
  }

  // --- Line 2: Show Rate %, AE Acceptance %, Meetings/Mo, Motion/ACV/Band, Conversion %, Ramp ---
  const line2Parts: string[] = [];
  if (primaryProof.showRatePct !== null) {
    line2Parts.push(`${primaryProof.showRatePct}% Show Rate`);
  }
  if (primaryProof.aeAcceptanceRatePct !== null) {
    line2Parts.push(`${primaryProof.aeAcceptanceRatePct}% AE Acceptance`);
  }
  if (primaryProof.qualifiedMeetingsPerMonth !== null) {
    line2Parts.push(`${primaryProof.qualifiedMeetingsPerMonth} Qualified Meetings/Mo`);
  }

  // Scope/ACV/Motion anchor right beside top funnel quality metrics so ACV/band is always shown
  const acvUsd =
    primaryTrack === "ACCOUNT_EXECUTIVE"
      ? (primary.scopeHeader.ae.acv ?? primaryProof.avgAcvUsd)
      : primaryProof.avgAcvUsd;
  if (primaryProof.motion) {
    line2Parts.push(`${GTM_MOTION_LABELS[primaryProof.motion]} Motion`);
  }
  if (acvUsd !== null) {
    // At document level, masked mode uses standard ACV_BAND_EDGES_USD so preflight & audit recognize it universally.
    line2Parts.push(docMasked ? `${acvBandLabel(acvUsd)} ACV` : `${formatUsdCompact(acvUsd)} ACV`);
  }

  if (primaryProof.oppToCloseRatePct !== null) {
    line2Parts.push(`${primaryProof.oppToCloseRatePct}% Opp-to-Close`);
  } else if (primaryTrack === "ACCOUNT_EXECUTIVE" && primary.scopeHeader.ae.winRate !== null) {
    line2Parts.push(`${primary.scopeHeader.ae.winRate}% Win Rate`);
  }
  if (primaryProof.conversationToMeetingPct !== null && line2Parts.length < 6) {
    line2Parts.push(`${primaryProof.conversationToMeetingPct}% Conv-to-Meeting`);
  }
  if (primaryProof.coldEmailReplyRatePct !== null && line2Parts.length < 6) {
    line2Parts.push(`${primaryProof.coldEmailReplyRatePct}% Reply Rate`);
  }
  const safeRamp = safeClause(primaryProof.rampSpeed, docMasked);
  if (safeRamp && line2Parts.length < 6) {
    line2Parts.push(safeRamp);
  }
  const safeSla = safeClause(primaryProof.inboundSla, docMasked);
  if (safeSla && line2Parts.length < 6) {
    line2Parts.push(safeSla);
  }

  const out: PerformanceSnapshotLine[] = [];
  if (line1Parts.length > 0) {
    const value = line1Parts.join(MIDDOT);
    out.push({
      label: "Performance Snapshot",
      value,
      text: `Performance Snapshot: ${value}`,
    });
  }
  if (line2Parts.length > 0) {
    const label = out.length === 0 ? "Performance Snapshot" : "Execution & Scope";
    const value = line2Parts.slice(0, 6).join(MIDDOT);
    out.push({
      label,
      value,
      text: `${label}: ${value}`,
    });
  }

  return out.slice(0, 2);
}

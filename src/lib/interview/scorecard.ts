/**
 * PRIVATE, UNMASKED scorecard for the brag book and the STAR scripts. Every figure is the
 * candidate's own Tab 1 entry, with its KPI, unit and period kept together. Below-quota AE years
 * are always kept, and CS NRR is never shown without GRR (a missing partner is shown as "—").
 */
import type { ResumeData, WorkExperienceEntry, RoleTrack } from "../schema/resumeSchema.ts";
import { enablementOf, revopsOf, salesOpsOf, sdmOf } from "../schema/resumeSchema.ts";
import { buildScopeHeader, formatUsdCompact } from "../resume/scopeHeader.ts";
import { dateRange, roleTrackFor } from "../export/resumeBlocks.ts";
import { scorecardTagsFor } from "../resume/roleTracks.ts";
import { belowQuotaPeriods, belowQuotaRows, cadenceWord, isCompleteQuotaPeriod, periodOrder, quotaPeriodsOf, quotaPeriodText, sortQuotaPeriods } from "../resume/quotaPeriods.ts";
import { aePeriodOf, aePeriodText } from "../resume/aePeriods.ts";
import { GTM_MOTION_LABELS, proofMetricsOf } from "../resume/stakeholders.ts";
import type { ScorecardRow } from "./types.ts";

const pct = (n: number) => `${Number.isInteger(n) ? n : Number(n.toFixed(1))}%`;

/** Fiscal-year sort key: "FY25" -> 2025, "2024" -> 2024, "H2 2025" -> 2025; unknown -> -1. */
export function fiscalYearKey(label: string): number {
  const four = /(?:19|20)\d{2}/.exec(label);
  if (four) return Number(four[0]);
  const two = /\bFY\s?'?(\d{2})\b/i.exec(label);
  return two ? 2000 + Number(two[1]) : -1;
}

export interface AeYear {
  fiscalYear: string;
  /** Q1–Q4 / H1 / H2 for a part-year row; omitted or "FY" for a full year. */
  periodLabel?: "FY" | "Q1" | "Q2" | "Q3" | "Q4" | "H1" | "H2";
  attainmentPct: number | null;
  closedAmount: number | null;
  quotaAmount: number | null;
}

/** All AE years and quarters, most recent first (year, then FY > H2 > Q4 > Q3 > H1 > Q2 > Q1). Below-quota rows are kept. */
export function aeYears(e: WorkExperienceEntry): AeYear[] {
  return [...e.scopeHeader.ae.multiYearAttainment]
    .filter((y) => y.fiscalYear.trim())
    .sort((a, b) => fiscalYearKey(b.fiscalYear) - fiscalYearKey(a.fiscalYear) || periodOrder(aePeriodOf(b)) - periodOrder(aePeriodOf(a)));
}

/** "FY25" for a full year, "Q3 2026" for a quarter/half: the exact period a figure belongs to. */
export const aeYearLabel = (y: AeYear): string => aePeriodText(y);

/** "127% ($3.1M closed on a $2.45M quota)" — only the parts the candidate entered. */
export function aeYearPhrase(y: AeYear): string {
  const money =
    y.closedAmount !== null && y.quotaAmount !== null
      ? `${formatUsdCompact(y.closedAmount)} closed on a ${formatUsdCompact(y.quotaAmount)} quota`
      : y.closedAmount !== null
        ? `${formatUsdCompact(y.closedAmount)} closed`
        : y.quotaAmount !== null
          ? `on a ${formatUsdCompact(y.quotaAmount)} quota`
          : "";
  if (y.attainmentPct !== null) return money ? `${pct(y.attainmentPct)} (${money})` : pct(y.attainmentPct);
  return money;
}

/** Is the newest below-100% AE row a quarter/half ("quarter") or a full year ("year")? Drives the question wording. */
export function aeMissUnit(e: WorkExperienceEntry): "quarter" | "year" {
  const first = belowQuotaYears(e)[0];
  return first && (first.periodLabel ?? "FY") !== "FY" ? "quarter" : "year";
}

export function belowQuotaYears(e: WorkExperienceEntry): AeYear[] {
  return aeYears(e).filter((y) => y.attainmentPct !== null && y.attainmentPct < 100);
}

/** Paired CS rates: "112% NRR and 94% GRR". Null when neither was supplied. */
export function csRatesPhrase(e: WorkExperienceEntry): { text: string; paired: boolean } | null {
  const { nrrPct, grrPct } = e.scopeHeader.cs;
  if (nrrPct === null && grrPct === null) return null;
  if (nrrPct !== null && grrPct !== null) return { text: `${pct(nrrPct)} NRR and ${pct(grrPct)} GRR`, paired: true };
  return { text: nrrPct !== null ? `${pct(nrrPct)} NRR` : `${pct(grrPct as number)} GRR`, paired: false };
}

export function csBookPhrase(e: WorkExperienceEntry): string {
  const { bookSizeArr, accountCount } = e.scopeHeader.cs;
  if (bookSizeArr !== null && accountCount !== null) return `a ${formatUsdCompact(bookSizeArr)} ARR book across ${accountCount} accounts`;
  if (bookSizeArr !== null) return `a ${formatUsdCompact(bookSizeArr)} ARR book`;
  if (accountCount !== null) return `a book of ${accountCount} accounts`;
  return "";
}

export function sdrQuotaPhrase(e: WorkExperienceEntry): string {
  const s = e.scopeHeader.sdr;
  if (quotaPeriodsOf(s).source === "periods") return sdrPeriodsPhrase(e);
  if (s.sqoOrMeetingAttainmentPct === null) return "";
  const period = s.attainmentPeriodLabel || cadenceWord(s.attainmentCadence).toLowerCase();
  const metric = s.quotaMetric || "SQO/meeting";
  return `${pct(s.sqoOrMeetingAttainmentPct)} of my ${period} ${metric} quota`;
}

/**
 * Every logged SDR/BDR period, newest first and UNMASKED (private scripts only), each with its own
 * pipeline when entered: "134% in Q3 2025 ($1.4M pipeline), 97% in Q1 2025". Sub-100% periods stay.
 * Empty when the role has no period rows.
 */
export function sdrPeriodsPhrase(e: WorkExperienceEntry): string {
  const h = quotaPeriodsOf(e.scopeHeader.sdr);
  return h.periods
    .filter((p) => p.attainmentPct !== null || p.pipelineSourced !== null)
    .map((p) => {
      const pipe = p.pipelineSourced !== null ? `${formatUsdCompact(p.pipelineSourced)} pipeline` : "";
      if (p.attainmentPct !== null) return `${pct(p.attainmentPct)} in ${quotaPeriodText(p)}${pipe ? ` (${pipe})` : ""}`;
      return `${pipe} in ${quotaPeriodText(p)}`;
    })
    .join(", ");
}

/** Logged SDR/BDR periods below 100%, newest first (drives the missed-quarter recovery question). */
export function belowQuotaSdrPeriods(e: WorkExperienceEntry) {
  return belowQuotaPeriods(e.scopeHeader.sdr);
}

/** Logged SDM team attainment periods below 100%, newest first (drives the team missed-quarter recovery question). */
export function belowQuotaSdmPeriods(e: WorkExperienceEntry) {
  return belowQuotaRows(sdmOf(e.scopeHeader).quotaPeriods);
}

/**
 * Every logged SDM team attainment period, newest first and UNMASKED (private scripts only), each
 * with its own team pipeline when entered: "118% in Q3 2026 ($1.4M team pipeline), 96% in Q1 2026".
 */
export function sdmPeriodsPhrase(e: WorkExperienceEntry): string {
  return sortQuotaPeriods((sdmOf(e.scopeHeader).quotaPeriods ?? []).filter(isCompleteQuotaPeriod))
    .filter((p) => p.attainmentPct !== null || p.pipelineSourced !== null)
    .map((p) => {
      const pipe = p.pipelineSourced !== null ? `${formatUsdCompact(p.pipelineSourced)} team pipeline` : "";
      if (p.attainmentPct !== null) return `${pct(p.attainmentPct)} in ${quotaPeriodText(p)}${pipe ? ` (${pipe})` : ""}`;
      return `${pipe} in ${quotaPeriodText(p)}`;
    })
    .join(", ");
}

export function sdrPipelinePhrase(e: WorkExperienceEntry): string {
  const s = e.scopeHeader.sdr;
  if (s.pipelineSourcedUsd === null) return "";
  const window = s.pipelineWindowLabel ? ` (${s.pipelineWindowLabel.toLowerCase()})` : "";
  return `${formatUsdCompact(s.pipelineSourcedUsd)} in qualified pipeline sourced${window}`;
}

export function generalKpiPhrases(e: WorkExperienceEntry): string[] {
  return e.scopeHeader.general.kpis
    .filter((k) => k.label.trim() && k.value !== null)
    .map((k) => {
      const unit = k.unit.trim();
      const value = unit === "%" ? `${k.value}%` : unit === "USD" ? formatUsdCompact(k.value as number) : `${k.value}${unit ? ` ${unit}` : ""}`;
      return `${k.label.trim()}: ${value}${k.period.trim() ? ` (${k.period.trim()})` : ""}`;
    });
}

/** The role's Scope & Attainment line, UNMASKED (private brag book only). */
export function unmaskedScorecardLine(resume: ResumeData, e: WorkExperienceEntry): string {
  return buildScopeHeader(e.scopeHeader, roleTrackFor(resume, e), { mask: false }).text;
}

export function buildScorecard(resume: ResumeData): ScorecardRow[] {
  const rows: ScorecardRow[] = [];
  for (const e of resume.workExperience) {
    const track: RoleTrack = roleTrackFor(resume, e);
    const base = { roleId: e.id, role: e.roleTitle, company: e.company, dates: dateRange(e), track };
    const add = (metric: string, value: string, period = "") => {
      if (value) rows.push({ ...base, metric, period, value });
    };
    const h = e.scopeHeader;
    // Role-level tools = the track's typed array plus anything picked with the any-track tool picker.
    const roleTools = scorecardTagsFor(h, track).tools.join(", ");
    add("Segment / territory", h.segmentOrTerritory);
    add("Buyer persona", h.targetPersona);
    add("Deal size / book summary", h.dealSizeOrBookSummary);
    if (track === "ACCOUNT_EXECUTIVE") {
      for (const y of aeYears(e)) add("Quota attainment", aeYearPhrase(y), aeYearLabel(y));
      if (h.ae.acv !== null) add("Average ACV", formatUsdCompact(h.ae.acv));
      if (h.ae.winRate !== null) add("Win rate", pct(h.ae.winRate));
      add("Sales cycle", h.ae.salesCycleLength);
      add("Rank / Club", h.ae.rankOrClub);
      add("Methodologies (role-level)", h.ae.methodologies.join(", "));
      add("Tools (role-level)", roleTools);
    } else if (track === "SDR_BDR") {
      const s = h.sdr;
      const history = quotaPeriodsOf(s);
      const metricName = `${s.quotaMetric || "SQO/Meeting"} quota attainment`;
      // Every logged period is a private row, newest first, sub-100% periods included and unmasked.
      if (history.source === "periods") add("Quota cadence", cadenceWord(history.cadence));
      for (const p of history.periods) {
        const when = quotaPeriodText(p);
        if (p.attainmentPct !== null) add(metricName, pct(p.attainmentPct), when);
        if (p.pipelineSourced !== null) add("Qualified pipeline sourced", formatUsdCompact(p.pipelineSourced), when);
      }
      if (s.sqoOrMeetingAttainmentPct !== null) add(`${s.quotaMetric || "SQO/Meeting"} quota attainment`, pct(s.sqoOrMeetingAttainmentPct), s.attainmentPeriodLabel || s.attainmentCadence.toLowerCase());
      if (s.pipelineSourcedUsd !== null) add("Qualified pipeline sourced", formatUsdCompact(s.pipelineSourcedUsd), s.pipelineWindowLabel);
      add("Outbound stack (role-level)", roleTools);
    } else if (track === "CUSTOMER_SUCCESS") {
      const c = h.cs;
      if (c.bookSizeArr !== null) add("Book ARR", formatUsdCompact(c.bookSizeArr));
      if (c.accountCount !== null) add("Accounts", String(c.accountCount));
      if (c.nrrPct !== null || c.grrPct !== null) add("NRR / GRR (paired)", `${c.nrrPct !== null ? pct(c.nrrPct) : "—"} NRR / ${c.grrPct !== null ? pct(c.grrPct) : "—"} GRR`);
      if (c.logoChurnPct !== null) add("Logo churn", pct(c.logoChurnPct));
      if (c.expansionArr !== null) add("Expansion ARR", formatUsdCompact(c.expansionArr));
      add("Scalable systems (role-level)", c.scalableSystems.join(", "));
      add("Tools (role-level)", roleTools);
    } else if (track === "SALES_DEVELOPMENT_MANAGER") {
      const s = sdmOf(h);
      if (s.teamSize !== null) add("Reps managed", String(s.teamSize));
      if (s.teamQuotaAttainmentPct !== null) add("Team quota attainment", pct(s.teamQuotaAttainmentPct));
      // Every logged team attainment period is a private row, newest first, sub-100% periods included and unmasked.
      for (const p of sortQuotaPeriods((s.quotaPeriods ?? []).filter(isCompleteQuotaPeriod))) {
        const when = quotaPeriodText(p);
        if (p.attainmentPct !== null) add("Team quota attainment", pct(p.attainmentPct), when);
        if (p.pipelineSourced !== null) add("Team pipeline sourced", formatUsdCompact(p.pipelineSourced), when);
      }
      if (s.pctRepsAtQuota !== null) add("% of reps at quota", pct(s.pctRepsAtQuota));
      if (s.teamPipelineSourced !== null) add("Team pipeline sourced", formatUsdCompact(s.teamPipelineSourced));
      add("Average ramp time", s.avgRampTime);
      if (s.sqoConversionRate !== null) add("SQO conversion", pct(s.sqoConversionRate));
      add("Programs & coaching (role-level)", s.programsAndCoaching.join(", "));
      add("Tools (role-level)", roleTools);
    } else if (track === "SALES_ENABLEMENT") {
      const s = enablementOf(h);
      add("Org supported", s.supportedOrgSize);
      add("Ramp-time reduction", s.rampTimeReduction);
      if (s.adoptionOrCertificationPct !== null) add("Adoption / certification", pct(s.adoptionOrCertificationPct));
      add("Win-rate / quota lift", s.winRateOrQuotaLift);
      add("Programs built (role-level)", s.programsBuilt.join(", "));
      add("Tools (role-level)", roleTools);
    } else if (track === "REVOPS") {
      const s = revopsOf(h);
      add("Org / revenue scale", s.orgOrRevenueScale);
      if (s.forecastAccuracyPct !== null) add("Forecast accuracy", pct(s.forecastAccuracyPct));
      add("Funnel conversion lift", s.funnelConversionLift);
      add("Cycle / efficiency gain", s.cycleOrEfficiencyGain);
      add("Core remit (role-level)", s.coreRemit.join(", "));
      add("Tools (role-level)", roleTools);
    } else if (track === "SALES_OPS_MANAGEMENT") {
      const s = salesOpsOf(h);
      add("Team / org supported", s.teamOrOrgSupported);
      if (s.forecastAccuracyPct !== null) add("Forecast accuracy", pct(s.forecastAccuracyPct));
      add("Deal desk SLA", s.dealDeskSlaTurnaround);
      add("Territory & quota scope", s.territoryQuotaScope);
      add("Core remit (role-level)", s.coreRemit.join(", "));
      add("Tools (role-level)", roleTools);
    } else {
      add("Tools (role-level)", roleTools);
      for (const k of h.general.kpis) {
        if (!k.label.trim() || k.value === null) continue;
        const unit = k.unit.trim();
        add(k.label.trim(), unit === "%" ? `${k.value}%` : unit === "USD" ? formatUsdCompact(k.value) : `${k.value}${unit ? ` ${unit}` : ""}`, k.period.trim());
      }
    }

    // Expanded GTM Proof Metrics (PRIVATE brag book: always UNMASKED so candidate has real numbers for prep)
    if (track !== "GENERAL") {
      const p = proofMetricsOf(h);
      if (p.motion) add("Sales motion", GTM_MOTION_LABELS[p.motion]);
      if (p.teamRank && !(track === "ACCOUNT_EXECUTIVE" && h.ae.rankOrClub.trim())) {
        add("Team rank", p.teamRank);
      }
      if (p.avgAcvUsd !== null && !(track === "ACCOUNT_EXECUTIVE" && h.ae.acv !== null)) {
        add("Average ACV", formatUsdCompact(p.avgAcvUsd));
      }
      if (p.qualifiedMeetingsPerMonth !== null) {
        add("Qualified meetings / month", String(p.qualifiedMeetingsPerMonth));
      }
      if (p.closedWonArrInfluencedUsd !== null) {
        add("Closed-won ARR influenced", formatUsdCompact(p.closedWonArrInfluencedUsd));
      }
      if (p.showRatePct !== null) {
        add("Meetings held (show rate)", pct(p.showRatePct));
      }
      if (p.aeAcceptanceRatePct !== null) {
        add("AE acceptance rate (SAOs)", pct(p.aeAcceptanceRatePct));
      }
      if (p.oppToCloseRatePct !== null) {
        add("Opportunity-to-close rate", pct(p.oppToCloseRatePct));
      }
      if (p.conversationToMeetingPct !== null) {
        add("Conversation-to-meeting rate", pct(p.conversationToMeetingPct));
      }
      if (p.coldEmailReplyRatePct !== null) {
        add("Cold email reply rate", pct(p.coldEmailReplyRatePct));
      }
      add("Activity-to-meeting ratio", p.activityToMeetingRatio);
      add("Ramp speed", p.rampSpeed);
      add("Inbound speed-to-lead SLA", p.inboundSla);
      add("Career progression", p.progressionNote);
    }
  }
  return rows;
}

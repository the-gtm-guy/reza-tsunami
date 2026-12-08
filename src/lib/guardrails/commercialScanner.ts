import { z } from "zod";
import { MAX_BULLET_WORDS, countBulletWords } from "../resume/bulletLength.ts";
import { findStarNarrative } from "../resume/bulletChecks.ts";
import type {
  ResumeData,
  RoleTrack,
  StakeholderLens,
  WorkExperienceEntry,
} from "../schema/resumeSchema";
import { enablementOf, revopsOf, salesOpsOf, sdmOf } from "../schema/resumeSchema.ts";
import { scorecardTagsFor } from "../resume/roleTracks.ts";
import { findDuplicateQuotaPeriods, hasQuotaValue, isCompleteQuotaPeriod, quotaPeriodText, quotaPeriodsOf } from "../resume/quotaPeriods.ts";
import { aePeriodText, fiscalYearNumber, findDuplicateAePeriods, isSubYearAeRow } from "../resume/aePeriods.ts";
import { isCrossStakeholderActive, normalizeActiveStakeholders, proofMetricsOf } from "../resume/stakeholders.ts";

// ---------------------------------------------------------------------------
// 1. Guardrail Finding Schema & Types
// ---------------------------------------------------------------------------

export const GuardrailSeveritySchema = z.enum(["WARNING", "CREDIBILITY_TIP", "INFO"]);
export type GuardrailSeverity = z.infer<typeof GuardrailSeveritySchema>;

export const GuardrailRuleCodeSchema = z.enum([
  "UNANCHORED_ACTIVITY_CLAIM",
  "GENERIC_FLUFF_PHRASE",
  "AE_SINGLE_PEAK_YEAR_ON_MULTI_YEAR_ROLE",
  "AE_DUPLICATE_ATTAINMENT_PERIOD",
  "CS_NRR_WITHOUT_GRR",
  "SDR_MISSING_OUTCOME_SCORECARD",
  "SDR_SINGLE_QUOTA_PERIOD_ON_MULTI_YEAR_ROLE",
  "SDR_DUPLICATE_QUOTA_PERIOD",
  "SDR_LEGACY_QUOTA_SHADOWED",
  "SDR_ACTIVITY_WITHOUT_CONVERSION_PROOF",
  "BULLET_STAR_PROSE_OR_LENGTH",
  // 2026.2 tracks — each role is audited against ITS OWN scorecard (roleTrackOverride ?? roleTrack)
  "SDM_VAGUE_TEAM_CLAIM",
  "SDM_MISSING_TEAM_SCORECARD",
  "SDM_DUPLICATE_QUOTA_PERIOD",
  "ENABLEMENT_VAGUE_PROGRAM_CLAIM",
  "ENABLEMENT_MISSING_IMPACT_SCORECARD",
  "REVOPS_VAGUE_SYSTEMS_CLAIM",
  "REVOPS_MISSING_IMPACT_SCORECARD",
  "SALES_OPS_VAGUE_REPORTING_CLAIM",
  "SALES_OPS_MISSING_IMPACT_SCORECARD",
]);
export type GuardrailRuleCode = z.infer<typeof GuardrailRuleCodeSchema>;

export const GuardrailFindingSchema = z.object({
  id: z.string(),
  experienceId: z.string(),
  bulletIndex: z.number().int().min(0).optional(),
  fieldTarget: z.string(),
  ruleCode: GuardrailRuleCodeSchema,
  severity: GuardrailSeveritySchema,
  title: z.string(),
  message: z.string(),
  matchedSnippet: z.string().optional(),
  /** Placeholder-only scaffold — NEVER contains fabricated % or $ numbers. */
  anchorPromptScaffold: z.string().optional(),
  source: z.enum(["FAST_PASS", "SUB_AGENT"]).default("FAST_PASS"),
});
export type GuardrailFinding = z.infer<typeof GuardrailFindingSchema>;

export interface GuardrailScanResult {
  scorecardReadinessPct: number;
  totalWarnings: number;
  totalTips: number;
  findings: GuardrailFinding[];
  findingsByExperienceId: Record<string, GuardrailFinding[]>;
}

// ---------------------------------------------------------------------------
// 2. Outcome Anchor & Activity / Fluff Pattern Dictionaries
// ---------------------------------------------------------------------------

const COMMERCIAL_OUTCOME_ANCHOR_REGEX =
  /\b(pipeline|sqo|sqos|sql|sqls|sao|saos|arr|mrr|acv|tcv|revenue|closed[- ]won|bookings|quota|attainment|win rate|show rate|meetings[- ]held|ae acceptance|reply rate|conversation[- ]to[- ]meeting|connect[- ]to[- ]meeting|opp(?:ortunity)?[- ]to[- ]close|qualified meetings|ranked #\d+|#\d+ of \d+|conversion|converted|nrr|grr|net dollar retention|gross retention|churn|retention|retained|expansion|upsell|cross[- ]sell|sourced|arr influenced)\b/i;

const CONVERSION_OR_SHOW_ANCHOR_REGEX =
  /\b(show rate|meetings[- ]held|ae acceptance|sao acceptance|reply rate|conversation[- ]to[- ]meeting|connect[- ]to[- ]meeting|activity[- ]to[- ]meeting|per \d+ conversations|conversion rate)\b/i;

const RAW_DIAL_OR_TOUCH_VOLUME_REGEX =
  /\b(?:made|making|placed|placing|dialed|dialing|logged|logging|completed|completing|averaged|averaging|sent|sending|blasted|blasting|dispatched|dispatching|sequenced|sequencing)\s+\d+[\d,+]*\s*(?:cold\s+|outbound\s+)?(?:calls?|dials?|emails?|inmails?|messages?|touches?)(?:\s*(?:\/|per|a)\s*(?:day|week|month))?\b/i;

interface ActivityPatternRule {
  id: string;
  regex: RegExp;
  kind: "ACTIVITY_VOLUME" | "VAGUE_FLUFF";
  label: string;
}

const ACTIVITY_AND_FLUFF_PATTERNS: ActivityPatternRule[] = [
  {
    id: "cold-calls-volume",
    regex:
      /\b(?:made|placed|dialed|logged|completed|averaged)\s+\d+[\d,+]*\s*(?:cold\s+)?(?:calls?|dials?)(?:\s*(?:\/|per|a)\s*(?:day|week|month))?\b/i,
    kind: "ACTIVITY_VOLUME",
    label: "Raw call/dial volume claim",
  },
  {
    id: "email-blast-volume",
    regex:
      /\b(?:sent|blasted|dispatched|sequenced|wrote)\s+\d+[\d,+]*\s*(?:cold\s+|outbound\s+)?(?:emails?|inmails?|messages?|touches?)(?:\s*(?:\/|per|a)\s*(?:day|week|month))?\b/i,
    kind: "ACTIVITY_VOLUME",
    label: "Raw email/touch volume claim",
  },
  {
    id: "unanchored-demos-meetings",
    regex:
      /\b(?:conducted|ran|hosted|delivered|led)\s+(?:product\s+)?(?:demos?|presentations?|discovery\s+calls?)\b/i,
    kind: "ACTIVITY_VOLUME",
    label: "Activity-only demo/call description",
  },
  {
    id: "managed-key-accounts",
    regex: /\bmanaged\s+(?:key|strategic|enterprise|assigned|client|customer)\s+accounts?\b/i,
    kind: "VAGUE_FLUFF",
    label: "Generic 'managed key accounts' duty phrase",
  },
  {
    id: "relationship-builder",
    regex:
      /\b(?:relationship[- ]builder|built\s+(?:strong\s+|lasting\s+|trusted\s+)?relationships?|fostered\s+relationships?)\b/i,
    kind: "VAGUE_FLUFF",
    label: "Unquantified 'relationship builder' cliché",
  },
  {
    id: "responsible-for",
    regex: /\b(?:responsible\s+for|duties\s+included|served\s+as\s+(?:primary\s+)?point\s+of\s+contact)\b/i,
    kind: "VAGUE_FLUFF",
    label: "Job-description duty opener instead of outcome",
  },
];

/**
 * GENERAL (non-sales) roles anchor outcomes to their own domain measures instead of pipeline or
 * revenue words, so "ran discovery calls … cut order cycle time 18%" is not flagged as activity-only.
 */
const GENERAL_DOMAIN_ANCHOR_REGEX =
  /\b(?:cycle time|lead time|turnaround|latency|uptime|sla|throughput|defects?|error rate|incidents?|backlog|resolution time|on-time|accuracy|utilization|cost|savings?|hours|days|minutes|ms)\b/i;

/**
 * 2026.2 tracks: the outcome words that anchor a bullet for THAT role's own scorecard. A Sales
 * Development Manager is anchored by team attainment, reps at quota or ramp — never asked for an
 * individual SDR's SQO number — and ops roles by forecast accuracy, conversion, velocity or SLA.
 */
const TRACK_PROOF_ANCHOR: Partial<Record<RoleTrack, RegExp>> = {
  SALES_DEVELOPMENT_MANAGER:
    /\b(?:team (?:quota|attainment|pipeline)|attainment|quota|reps? (?:at|hitting|above|to) quota|% of (?:the )?(?:team|reps)|ramp(?:ed|ing| time)?|pipeline|sqos?|conversion|promot(?:ed|ions?))\b/i,
  SALES_ENABLEMENT:
    /\b(?:ramp(?:ed|ing| time)?|time[- ]to[- ](?:first|productivity)|certif(?:ied|ication)|adoption|adopted|win[- ]?rate|quota|attainment|pipeline|conversion|deal size|cycle)\b/i,
  REVOPS:
    /\b(?:conversion|forecast (?:accuracy|variance)|forecast(?:ing)? within|velocity|cycle (?:time|length)|sales cycle|hours? (?:saved|per week)|efficien(?:cy|t)|speed[- ]to[- ]lead|routing time|win[- ]?rate|pipeline|attribution accuracy|data (?:accuracy|completeness))\b/i,
  SALES_OPS_MANAGEMENT:
    /\b(?:forecast (?:accuracy|variance)|forecast(?:ing)? within|sla|turnaround|approval time|cycle time|quota (?:attainment|coverage)|attainment|comp(?:ensation)? (?:accuracy|disputes?|payout)|territory (?:coverage|balance)|capacity|hours? (?:saved|per week)|efficien(?:cy|t))\b/i,
};

/** Vague duty claims per new track (only flagged when the bullet carries no proof anchor). */
const TRACK_VAGUE_CLAIM: Partial<
  Record<RoleTrack, { regex: RegExp; code: GuardrailRuleCode; title: string; proof: string }>
> = {
  SALES_DEVELOPMENT_MANAGER: {
    regex:
      /\b(?:managed|led|oversaw|supervised|ran|coached|mentored|built|grew|hired)\s+(?:a\s+|the\s+)?(?:team\s+of\s+)?(?:\d+\s+)?(?:(?:high[- ]performing|outbound|inbound|global)\s+)?(?:sdrs?|bdrs?|xdrs?|sales development (?:reps?|representatives?|team)|business development reps?|reps?|team)\b/i,
    code: "SDM_VAGUE_TEAM_CLAIM",
    title: "Vague 'Managed SDRs' Claim Without Team Proof",
    proof: "team quota attainment %, team pipeline sourced, % of reps at quota, or ramp time",
  },
  SALES_ENABLEMENT: {
    regex:
      /\b(?:created|built|developed|designed|delivered|ran|led|launched|wrote|produced)\s+(?:new\s+|the\s+|a\s+)?(?:sales\s+)?(?:training|trainings|decks?|content|onboarding(?: program| curriculum)?|curricul(?:um|a)|playbooks?|enablement (?:program|content|materials?)|workshops?|sessions?|materials?)\b/i,
    code: "ENABLEMENT_VAGUE_PROGRAM_CLAIM",
    title: "Vague 'Created Training / Decks' Claim Without Impact",
    proof: "ramp-time reduction, certification/adoption %, or win-rate/pipeline impact",
  },
  REVOPS: {
    regex:
      /\b(?:administered|managed|maintained|supported|owned|configured|handled)\s+(?:the\s+)?(?:company'?s?\s+)?(?:salesforce|hubspot|crm|tech stack|gtm (?:systems|stack)|systems|tools|dashboards?|reports?)\b/i,
    code: "REVOPS_VAGUE_SYSTEMS_CLAIM",
    title: "Vague 'Administered Salesforce' Claim Without Impact",
    proof: "conversion lift, forecast accuracy, pipeline velocity, or efficiency impact",
  },
  SALES_OPS_MANAGEMENT: {
    regex:
      /\b(?:built|created|ran|produced|maintained|managed|handled|owned|supported)\s+(?:weekly\s+|monthly\s+|the\s+)?(?:sales\s+)?(?:reports?|reporting|dashboards?|ops|operations|deal desk|comp(?:ensation)? plans?|territor(?:y|ies)(?: plans?)?|forecasts?)\b/i,
    code: "SALES_OPS_VAGUE_REPORTING_CLAIM",
    title: "Vague 'Built Reports / Managed Ops' Claim Without Impact",
    proof: "forecast accuracy, Deal Desk SLA turnaround, or planning/comp impact",
  },
};

// ---------------------------------------------------------------------------
// 3. Date Tenure Helper (Strict MM/YYYY -> Months)
// ---------------------------------------------------------------------------

export function computeRoleTenureMonths(
  startDate: string,
  endDate: string,
  referenceNow: { month: number; year: number } = {
    month: new Date().getMonth() + 1,
    year: new Date().getFullYear(),
  }
): { months: number; spansMultipleYears: boolean } {
  const startMatch = /^(0[1-9]|1[0-2])\/(\d{4})$/.exec(startDate.trim());
  if (!startMatch) {
    return { months: 0, spansMultipleYears: false };
  }
  const startMonth = Number(startMatch[1]);
  const startYear = Number(startMatch[2]);

  let endMonth = referenceNow.month;
  let endYear = referenceNow.year;

  if (endDate.trim() !== "Present") {
    const endMatch = /^(0[1-9]|1[0-2])\/(\d{4})$/.exec(endDate.trim());
    if (!endMatch) {
      return { months: 0, spansMultipleYears: false };
    }
    endMonth = Number(endMatch[1]);
    endYear = Number(endMatch[2]);
  }

  const months = Math.max(0, (endYear - startYear) * 12 + (endMonth - startMonth) + 1);
  // Multi-year role if >= 18 months OR spans 2+ distinct fiscal/calendar year boundaries with >= 15 months
  const spansMultipleYears =
    months >= 18 || (endYear - startYear >= 1 && months >= 15);

  return { months, spansMultipleYears };
}

function buildTrackAnchorScaffold(track: RoleTrack): string {
  switch (track) {
    case "SDR_BDR":
      return "Generated [YOUR PIPELINE $] in qualified pipeline ([YOUR %] of SQO quota) by [SPECIFIC OUTBOUND MOTION / TRIGGER PLAY].";
    case "ACCOUNT_EXECUTIVE":
      return "Closed [YOUR CLOSED-WON $] in net-new ARR ([YOUR %] of quota) across [DEAL COUNT / SEGMENT] by [SPECIFIC SALES MOTION].";
    case "CUSTOMER_SUCCESS":
      return "Sustained [YOUR GRR %] GRR and [YOUR NRR %] NRR across a [YOUR BOOK ARR $] portfolio by [PLAYBOOK / INTERVENTION].";
    case "SALES_DEVELOPMENT_MANAGER":
      return "Led [TEAM SIZE] reps to [YOUR TEAM ATTAINMENT %] of team quota ([YOUR % OF REPS AT QUOTA] at quota) by [COACHING / PLAYBOOK / RAMP PROGRAM].";
    case "SALES_ENABLEMENT":
      return "Cut new-hire ramp from [YOUR BEFORE] to [YOUR AFTER] ([YOUR CERTIFICATION %] certified) by launching [SPECIFIC PROGRAM / PLAYBOOK].";
    case "REVOPS":
      return "Lifted [FUNNEL STAGE] conversion [YOUR LIFT %] and forecast accuracy to [YOUR ACCURACY %] by rebuilding [SPECIFIC SYSTEM / WORKFLOW].";
    case "SALES_OPS_MANAGEMENT":
      return "Held forecast accuracy at [YOUR ACCURACY %] and cut Deal Desk turnaround to [YOUR SLA] by redesigning [PLANNING / COMP / APPROVAL PROCESS].";
    case "GENERAL":
    default:
      return "Delivered [YOUR MEASURABLE BUSINESS OUTCOME] ([YOUR % OR $ IMPACT]) by executing [SPECIFIC SYSTEM OR ACTION].";
  }
}

/** New-track scorecard with role-level tags/size entered but no outcome figure at all. */
function missingImpactFinding(entry: WorkExperienceEntry, track: RoleTrack): GuardrailFinding | null {
  const h = entry.scopeHeader;
  const tip = (code: GuardrailRuleCode, field: string, title: string, message: string): GuardrailFinding => ({
    id: `${entry.id}-${code.toLowerCase()}`,
    experienceId: entry.id,
    fieldTarget: field,
    ruleCode: code,
    severity: "CREDIBILITY_TIP",
    title,
    message,
    source: "FAST_PASS",
  });
  if (track === "SALES_DEVELOPMENT_MANAGER") {
    const s = sdmOf(h);
    const context = s.teamSize !== null || s.programsAndCoaching.length > 0 || scorecardTagsFor(h, track).tools.length > 0;
    const outcome =
      s.teamQuotaAttainmentPct !== null || s.pctRepsAtQuota !== null || s.teamPipelineSourced !== null ||
      s.avgRampTime.trim() !== "" || s.sqoConversionRate !== null ||
      (s.quotaPeriods ?? []).some((p) => isCompleteQuotaPeriod(p) && hasQuotaValue(p));
    if (context && !outcome) {
      return tip(
        "SDM_MISSING_TEAM_SCORECARD",
        "scopeHeader.sdm.teamQuotaAttainmentPct",
        "Team Listed Without a Team Outcome",
        "Pair your team size, programs and stack with one verified team result: team quota attainment %, % of reps at quota, team pipeline sourced, ramp time or SQO conversion. Leave any you did not track blank."
      );
    }
  } else if (track === "SALES_ENABLEMENT") {
    const s = enablementOf(h);
    const context = s.supportedOrgSize.trim() !== "" || s.programsBuilt.length > 0 || scorecardTagsFor(h, track).tools.length > 0;
    const outcome = s.rampTimeReduction.trim() !== "" || s.adoptionOrCertificationPct !== null || s.winRateOrQuotaLift.trim() !== "";
    if (context && !outcome) {
      return tip(
        "ENABLEMENT_MISSING_IMPACT_SCORECARD",
        "scopeHeader.enablement.rampTimeReduction",
        "Programs Listed Without Ramp, Adoption or Win-Rate Impact",
        "Add one verified impact for the programs you built: ramp-time reduction, adoption/certification %, or win-rate/quota lift."
      );
    }
  } else if (track === "REVOPS") {
    const s = revopsOf(h);
    const context = s.orgOrRevenueScale.trim() !== "" || s.coreRemit.length > 0 || scorecardTagsFor(h, track).tools.length > 0;
    const outcome = s.forecastAccuracyPct !== null || s.funnelConversionLift.trim() !== "" || s.cycleOrEfficiencyGain.trim() !== "";
    if (context && !outcome) {
      return tip(
        "REVOPS_MISSING_IMPACT_SCORECARD",
        "scopeHeader.revops.forecastAccuracyPct",
        "Systems Listed Without Forecast, Conversion or Velocity Impact",
        "Add one verified result of the systems you owned: forecast accuracy %, funnel conversion lift, or a cycle/efficiency gain."
      );
    }
  } else if (track === "SALES_OPS_MANAGEMENT") {
    const s = salesOpsOf(h);
    const context = s.teamOrOrgSupported.trim() !== "" || s.territoryQuotaScope.trim() !== "" || s.coreRemit.length > 0 || scorecardTagsFor(h, track).tools.length > 0;
    const outcome = s.forecastAccuracyPct !== null || s.dealDeskSlaTurnaround.trim() !== "";
    if (context && !outcome) {
      return tip(
        "SALES_OPS_MISSING_IMPACT_SCORECARD",
        "scopeHeader.salesOps.forecastAccuracyPct",
        "Ops Remit Listed Without Forecast or Deal Desk Impact",
        "Add one verified result: forecast accuracy % or Deal Desk SLA turnaround. Planning scope alone shows remit, not impact."
      );
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 4. Deterministic Fast-Pass Scanner (<2ms Client Execution, Zero Fabrication)
// ---------------------------------------------------------------------------

export function scanWorkExperienceFastPass(
  entry: WorkExperienceEntry,
  globalTrack: RoleTrack,
  referenceNow?: { month: number; year: number },
  activeStakeholders?: readonly StakeholderLens[]
): GuardrailFinding[] {
  const findings: GuardrailFinding[] = [];
  const effectiveTrack = entry.roleTrackOverride ?? globalTrack;
  const proof = proofMetricsOf(entry.scopeHeader);
  const normStakeholders = normalizeActiveStakeholders(activeStakeholders);
  const sdrFloorLensActive =
    normStakeholders.includes("SDR_MANAGER") || isCrossStakeholderActive(normStakeholders);

  // Rule A: AE Single Peak Quota Year on a Multi-Year Role
  if (effectiveTrack === "ACCOUNT_EXECUTIVE") {
    const { months, spansMultipleYears } = computeRoleTenureMonths(
      entry.startDate,
      entry.endDate,
      referenceNow
    );
    const populatedYears = entry.scopeHeader.ae.multiYearAttainment.filter(
      (row) =>
        row.fiscalYear.trim().length > 0 ||
        row.attainmentPct !== null ||
        row.closedAmount !== null
    );

    // Logged quarters are honest attainment proof. `spansMultipleYears` needs 15+ months (or 18+), so a
    // role under 12 months with quarterly rows is never penalised for lacking 2+ full fiscal years, and
    // several quarters spread across years never trip the single-year tip. A multi-year role that lists
    // ONE isolated row (a lone quarter or a lone year), or quarters from one year only, still gets the
    // gentle tip.
    const subYear = populatedYears.filter((row) => isSubYearAeRow(row));
    const distinctYears = new Set(populatedYears.map((row) => fiscalYearNumber(row.fiscalYear) ?? row.fiscalYear.trim().toLowerCase()));
    const isolatedRow = populatedYears.length === 1;
    const oneYearOfQuarters = subYear.length > 1 && distinctYears.size === 1;

    if (spansMultipleYears && (isolatedRow || oneYearOfQuarters)) {
      const lone = populatedYears[0];
      const loneIsQuarter = isolatedRow && isSubYearAeRow(lone);
      findings.push({
        id: `${entry.id}-ae-single-year-tip`,
        experienceId: entry.id,
        fieldTarget: "scopeHeader.ae.multiYearAttainment",
        ruleCode: "AE_SINGLE_PEAK_YEAR_ON_MULTI_YEAR_ROLE",
        severity: "CREDIBILITY_TIP",
        title: loneIsQuarter
          ? `Single Quarter Listed for ${months}-Month AE Tenure`
          : oneYearOfQuarters
            ? `Quarters From One Year Only for ${months}-Month AE Tenure`
            : `Single Quota Year Listed for ${months}-Month AE Tenure`,
        message: loneIsQuarter
          ? "Credibility Tip: One isolated quarter on a multi-year role reads as a cherry-pick. Add the other quarters and years you carried a number—including any quarter below 100%."
          : oneYearOfQuarters
            ? "Credibility Tip: Every logged quarter is from one year. Add the other years you carried a number—including a 90% year—so attainment reads as sustained."
            : "Credibility Tip: Showing multi-year attainment—including a 90% year—builds more trust than cherry-picking a single peak year.",
        matchedSnippet: aePeriodText(lone) || "1 fiscal year entered",
        source: "FAST_PASS",
      });
    }

    for (const d of findDuplicateAePeriods(populatedYears.filter((row) => row.fiscalYear.trim()))) {
      findings.push({
        id: `${entry.id}-ae-duplicate-attainment-period-${d.key}`,
        experienceId: entry.id,
        fieldTarget: "scopeHeader.ae.multiYearAttainment",
        ruleCode: "AE_DUPLICATE_ATTAINMENT_PERIOD",
        severity: "WARNING",
        title: `Duplicate Attainment Period: ${d.text}`,
        message: `${d.text} is listed ${d.count} times on this role. Keep one row per (year, period) — duplicates are never verified as tailoring evidence.`,
        matchedSnippet: d.text,
        source: "FAST_PASS",
      });
    }
  }

  // Rule B: CS NRR Entered Without GRR
  if (effectiveTrack === "CUSTOMER_SUCCESS") {
    const { nrrPct, grrPct } = entry.scopeHeader.cs;
    if (nrrPct !== null && grrPct === null) {
      findings.push({
        id: `${entry.id}-cs-nrr-without-grr`,
        experienceId: entry.id,
        fieldTarget: "scopeHeader.cs.grrPct",
        ruleCode: "CS_NRR_WITHOUT_GRR",
        severity: "WARNING",
        title: "NRR Entered Without Paired GRR",
        message:
          "Add your Gross Revenue Retention (GRR %) alongside NRR so VP CS and RevOps leaders can verify logo/dollar churn control separately from expansion upsells.",
        matchedSnippet: `NRR: ${nrrPct}% (GRR missing)`,
        source: "FAST_PASS",
      });
    }
  }

  // Rule C: SDR Stack Entered Without Outcome Metric in Scope Header
  if (effectiveTrack === "SDR_BDR") {
    const { sdr } = entry.scopeHeader;
    const history = quotaPeriodsOf(sdr);
    const hasExpandedProof =
      proof.closedWonArrInfluencedUsd !== null ||
      proof.showRatePct !== null ||
      proof.aeAcceptanceRatePct !== null ||
      proof.oppToCloseRatePct !== null ||
      proof.qualifiedMeetingsPerMonth !== null ||
      proof.conversationToMeetingPct !== null ||
      proof.coldEmailReplyRatePct !== null ||
      proof.teamRank !== "";
    if (
      scorecardTagsFor(entry.scopeHeader, "SDR_BDR").tools.length > 0 &&
      sdr.sqoOrMeetingAttainmentPct === null &&
      sdr.pipelineSourcedUsd === null &&
      history.source !== "periods" &&
      !hasExpandedProof
    ) {
      findings.push({
        id: `${entry.id}-sdr-stack-no-outcome`,
        experienceId: entry.id,
        fieldTarget: "scopeHeader.sdr.sqoOrMeetingAttainmentPct",
        ruleCode: "SDR_MISSING_OUTCOME_SCORECARD",
        severity: "CREDIBILITY_TIP",
        title: "Outbound Stack Listed Without Quota or Pipeline Outcome",
        message:
          "Pair your outbound stack fluency with verified SQO/meeting quota attainment (%) or sourced pipeline ($) in the Scope Header.",
        source: "FAST_PASS",
      });
    }
  }

  // Rule C1: SDR/BDR multi-period quota rows are valid attainment proof. Gentle credibility tip when a
  // multi-year role lists a single isolated period; duplicate (year, period) rows are flagged.
  if (effectiveTrack === "SDR_BDR") {
    const history = quotaPeriodsOf(entry.scopeHeader.sdr);
    if (history.source === "periods") {
      const { months, spansMultipleYears } = computeRoleTenureMonths(entry.startDate, entry.endDate, referenceNow);
      if (spansMultipleYears && history.periods.filter(hasQuotaValue).length === 1) {
        const only = history.periods.find(hasQuotaValue)!;
        findings.push({
          id: `${entry.id}-sdr-single-quota-period-tip`,
          experienceId: entry.id,
          fieldTarget: "scopeHeader.sdr.quotaPeriods",
          ruleCode: "SDR_SINGLE_QUOTA_PERIOD_ON_MULTI_YEAR_ROLE",
          severity: "CREDIBILITY_TIP",
          title: `Single Quota Period Listed for ${months}-Month SDR/BDR Tenure`,
          message:
            "Credibility Tip: Showing sustained attainment across several periods—including a quarter below 100%—builds more trust than one isolated peak. Carried a monthly quota? Keep Cadence on Monthly and log Q1–Q4 plus the year.",
          matchedSnippet: quotaPeriodText(only),
          source: "FAST_PASS",
        });
      }
    }
    for (const d of history.duplicates) {
      findings.push({
        id: `${entry.id}-sdr-duplicate-quota-period-${d.key}`,
        experienceId: entry.id,
        fieldTarget: "scopeHeader.sdr.quotaPeriods",
        ruleCode: "SDR_DUPLICATE_QUOTA_PERIOD",
        severity: "WARNING",
        title: `Duplicate Quota Period: ${d.text}`,
        message: `${d.text} is listed ${d.ids.length} times on this role. Keep one row per (year, period) — duplicates are never verified as tailoring evidence.`,
        matchedSnippet: d.text,
        source: "FAST_PASS",
      });
    }
    if (history.legacyShadowed && history.legacy) {
      findings.push({
        id: `${entry.id}-sdr-legacy-quota-shadowed`,
        experienceId: entry.id,
        fieldTarget: "scopeHeader.sdr.sqoOrMeetingAttainmentPct",
        ruleCode: "SDR_LEGACY_QUOTA_SHADOWED",
        severity: "INFO",
        title: "Single-Period Quota Figure Is Not Shown",
        message: `The ${history.legacy.attainmentPct}%${history.legacy.periodLabel ? ` (${history.legacy.periodLabel})` : ""} single-period figure stays saved, but the header uses your Quota Periods. Move it into a period row with its year, or clear it.`,
        source: "FAST_PASS",
      });
    }
  }

  // Rule C2 (2026.2 tracks): role-level context entered without any outcome on THIS role's scorecard
  const missing = missingImpactFinding(entry, effectiveTrack);
  if (missing) findings.push(missing);

  // Rule C3: Sales Development Manager team attainment periods are valid attainment proof; a repeated
  // (year, period) is flagged because a duplicate is never verified as tailoring evidence.
  if (effectiveTrack === "SALES_DEVELOPMENT_MANAGER") {
    for (const d of findDuplicateQuotaPeriods(sdmOf(entry.scopeHeader).quotaPeriods?.filter(isCompleteQuotaPeriod) ?? [])) {
      findings.push({
        id: `${entry.id}-sdm-duplicate-quota-period-${d.key}`,
        experienceId: entry.id,
        fieldTarget: "scopeHeader.sdm.quotaPeriods",
        ruleCode: "SDM_DUPLICATE_QUOTA_PERIOD",
        severity: "WARNING",
        title: `Duplicate Team Attainment Period: ${d.text}`,
        message: `${d.text} is listed ${d.ids.length} times on this role. Keep one row per (year, period) — duplicates are never verified as tailoring evidence.`,
        matchedSnippet: d.text,
        source: "FAST_PASS",
      });
    }
  }

  // Rule D: Scan Scope Summary + Every Bullet for Unanchored Activity Claims, Fluff & STAR Leakage
  const trackAnchor = TRACK_PROOF_ANCHOR[effectiveTrack];
  const vagueRule = TRACK_VAGUE_CLAIM[effectiveTrack];
  entry.bullets.forEach((bullet, index) => {
    const textToInspect = (bullet.finalBullet || bullet.rawText).trim();
    if (!textToInspect) return;

    const hasCommercialOutcome =
      COMMERCIAL_OUTCOME_ANCHOR_REGEX.test(textToInspect) ||
      (effectiveTrack === "GENERAL" && GENERAL_DOMAIN_ANCHOR_REGEX.test(textToInspect)) ||
      (!!trackAnchor && trackAnchor.test(textToInspect));

    // Rule E (2026.2 tracks): vague duty claim with no proof for THIS role's own scorecard.
    if (vagueRule && !(trackAnchor && trackAnchor.test(textToInspect))) {
      const vague = vagueRule.regex.exec(textToInspect);
      if (vague) {
        findings.push({
          id: `${entry.id}-bullet-${index}-${vagueRule.code.toLowerCase()}`,
          experienceId: entry.id,
          bulletIndex: index,
          fieldTarget: `bullets.${index}.finalBullet`,
          ruleCode: vagueRule.code,
          severity: "WARNING",
          title: vagueRule.title,
          message: `"${vague[0]}" describes the remit, not the result. Anchor it to ${vagueRule.proof} — use only figures you actually tracked.`,
          matchedSnippet: vague[0],
          anchorPromptScaffold: buildTrackAnchorScaffold(effectiveTrack),
          source: "FAST_PASS",
        });
      }
    }

    for (const pattern of ACTIVITY_AND_FLUFF_PATTERNS) {
      const match = pattern.regex.exec(textToInspect);
      if (!match) continue;

      // Volume claims ("made 80 cold calls/day", "sent 500 emails") are flagged unless anchored to pipeline/revenue/retention;
      // Vague fluff ("managed key accounts", "relationship builder") is always flagged for replacement with concrete XYZ/CAR proof.
      if (pattern.kind === "VAGUE_FLUFF" || !hasCommercialOutcome) {
        findings.push({
          id: `${entry.id}-bullet-${index}-${pattern.id}`,
          experienceId: entry.id,
          bulletIndex: index,
          fieldTarget: `bullets.${index}.finalBullet`,
          ruleCode:
            pattern.kind === "ACTIVITY_VOLUME"
              ? "UNANCHORED_ACTIVITY_CLAIM"
              : "GENERIC_FLUFF_PHRASE",
          severity: "WARNING",
          title:
            pattern.kind === "ACTIVITY_VOLUME"
              ? "Vanity Activity Claim Without Commercial Outcome"
              : "Generic Duty / Cliché Phrase Detected",
          message:
            pattern.kind === "ACTIVITY_VOLUME"
              ? `"${match[0]}" measures input effort, not commercial impact. Anchor this activity directly to pipeline sourced, SQO conversion, closed revenue, or retention.`
              : `"${match[0]}" reads like a generic job description. Replace it with a front-loaded ${bullet.framework} outcome anchored to pipeline, revenue, or retention.`,
          matchedSnippet: match[0],
          anchorPromptScaffold: buildTrackAnchorScaffold(effectiveTrack),
          source: "FAST_PASS",
        });
      }
    }

    // SDR_MANAGER / CROSS_STAKEHOLDER tip: raw dial/touch volume anchored to pipeline still benefits from conversion/show/acceptance proof.
    if (
      sdrFloorLensActive &&
      hasCommercialOutcome &&
      !CONVERSION_OR_SHOW_ANCHOR_REGEX.test(textToInspect) &&
      proof.showRatePct === null &&
      proof.aeAcceptanceRatePct === null &&
      proof.conversationToMeetingPct === null &&
      proof.coldEmailReplyRatePct === null &&
      proof.activityToMeetingRatio === ""
    ) {
      const volMatch = RAW_DIAL_OR_TOUCH_VOLUME_REGEX.exec(textToInspect);
      if (volMatch) {
        findings.push({
          id: `${entry.id}-bullet-${index}-activity-no-conversion`,
          experienceId: entry.id,
          bulletIndex: index,
          fieldTarget: "scopeHeader.showRatePct",
          ruleCode: "SDR_ACTIVITY_WITHOUT_CONVERSION_PROOF",
          severity: "CREDIBILITY_TIP",
          title: "Activity Volume Without Show / Acceptance / Conversion Rate",
          message: `SDR Managers evaluate "${volMatch[0]}" by funnel efficiency, not raw dials alone. Pair your volume with verified Show Rate (%), AE Acceptance Rate (%), or Conversation-to-Meeting (%) on this role.`,
          matchedSnippet: volMatch[0],
          source: "FAST_PASS",
        });
      }
    }

    // Check the shared word ceiling or STAR narrative prose leaking into resume bullets
    const wordCount = countBulletWords(textToInspect);
    const starText = findStarNarrative(textToInspect);
    const starMatch = starText ? [starText] : null;
    if (starMatch || wordCount > MAX_BULLET_WORDS) {
      findings.push({
        id: `${entry.id}-bullet-${index}-star-or-length`,
        experienceId: entry.id,
        bulletIndex: index,
        fieldTarget: `bullets.${index}.finalBullet`,
        ruleCode: "BULLET_STAR_PROSE_OR_LENGTH",
        severity: "CREDIBILITY_TIP",
        title: starMatch
          ? "STAR Narrative Opener Detected in Resume Bullet"
          : `Bullet Length (${wordCount} words) Exceeds ${MAX_BULLET_WORDS}-Word Scorecard Target`,
        message: starMatch
          ? `"${starMatch[0]}" uses spoken STAR storytelling. Move situational context to Step 9 Interview STAR Notes and front-load the commercial result using XYZ or CAR.`
          : `Trim to ${MAX_BULLET_WORDS} words or fewer and move situational backstory into Step 9 Interview STAR Notes.`,
        matchedSnippet: starMatch ? starMatch[0] : `${wordCount} words`,
        source: "FAST_PASS",
      });
    }
  });

  return findings;
}

export function runCommercialGuardrailScan(
  resume: Pick<ResumeData, "roleTrack" | "workExperience"> & {
    activeStakeholders?: readonly StakeholderLens[];
  },
  referenceNow?: { month: number; year: number }
): GuardrailScanResult {
  const allFindings: GuardrailFinding[] = [];
  const findingsByExperienceId: Record<string, GuardrailFinding[]> = {};

  for (const exp of resume.workExperience) {
    const expFindings = scanWorkExperienceFastPass(
      exp,
      resume.roleTrack,
      referenceNow,
      resume.activeStakeholders
    );
    findingsByExperienceId[exp.id] = expFindings;
    allFindings.push(...expFindings);
  }

  const totalWarnings = allFindings.filter(
    (f) => f.severity === "WARNING"
  ).length;
  const totalTips = allFindings.filter(
    (f) => f.severity === "CREDIBILITY_TIP"
  ).length;

  const penalty = totalWarnings * 18 + totalTips * 8;
  const scorecardReadinessPct =
    resume.workExperience.length === 0
      ? 100
      : Math.max(0, Math.min(100, 100 - penalty));

  return {
    scorecardReadinessPct,
    totalWarnings,
    totalTips,
    findings: allFindings,
    findingsByExperienceId,
  };
}

// ---------------------------------------------------------------------------
// 5. Sub-Agent Zero-Hallucination Guardrail Merger
// ---------------------------------------------------------------------------

/**
 * Extracts all numeric tokens currently authored by the user in a WorkExperienceEntry.
 * Any Sub-Agent suggestion introducing numbers NOT in this set is stripped to guarantee
 * zero metric fabrication.
 */
export function extractVerifiedNumericTokens(entry: WorkExperienceEntry): Set<string> {
  const serialized = JSON.stringify({
    scopeHeader: entry.scopeHeader,
    bullets: entry.bullets,
  });
  const matches = serialized.match(/\d+(?:\.\d+)?/g) ?? [];
  return new Set(matches);
}

export function sanitizeSubAgentFindings(
  entry: WorkExperienceEntry,
  subAgentFindings: GuardrailFinding[]
): GuardrailFinding[] {
  const allowedNumbers = extractVerifiedNumericTokens(entry);
  // 90 is allowed ONLY inside the canonical AE credibility tip explanation copy, never in scaffolds
  return subAgentFindings.map((finding) => {
    if (!finding.anchorPromptScaffold) return finding;
    const scaffoldNumbers =
      finding.anchorPromptScaffold.match(/\d+(?:\.\d+)?/g) ?? [];
    const hasUnverifiedNumber = scaffoldNumbers.some(
      (num) => !allowedNumbers.has(num)
    );
    if (hasUnverifiedNumber) {
      return {
        ...finding,
        anchorPromptScaffold: finding.anchorPromptScaffold
          .replace(/\$?\d[\d,.]*[KMB]?%?/g, "[YOUR VERIFIED METRIC]"),
      };
    }
    return finding;
  });
}

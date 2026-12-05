import { z } from "zod";
import { MAX_BULLET_WORDS, countBulletWords } from "../resume/bulletLength.ts";
import { findStarNarrative } from "../resume/bulletChecks.ts";
import type {
  ResumeData,
  RoleTrack,
  WorkExperienceEntry,
} from "../schema/resumeSchema";

// ---------------------------------------------------------------------------
// 1. Guardrail Finding Schema & Types
// ---------------------------------------------------------------------------

export const GuardrailSeveritySchema = z.enum(["WARNING", "CREDIBILITY_TIP", "INFO"]);
export type GuardrailSeverity = z.infer<typeof GuardrailSeveritySchema>;

export const GuardrailRuleCodeSchema = z.enum([
  "UNANCHORED_ACTIVITY_CLAIM",
  "GENERIC_FLUFF_PHRASE",
  "AE_SINGLE_PEAK_YEAR_ON_MULTI_YEAR_ROLE",
  "CS_NRR_WITHOUT_GRR",
  "SDR_MISSING_OUTCOME_SCORECARD",
  "BULLET_STAR_PROSE_OR_LENGTH",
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
  /\b(pipeline|sqo|sqos|sql|sqls|arr|mrr|acv|tcv|revenue|closed[- ]won|bookings|quota|attainment|win rate|conversion|converted|nrr|grr|net dollar retention|gross retention|churn|retention|retained|expansion|upsell|cross[- ]sell|sourced)\b/i;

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
    case "GENERAL":
    default:
      return "Delivered [YOUR MEASURABLE BUSINESS OUTCOME] ([YOUR % OR $ IMPACT]) by executing [SPECIFIC SYSTEM OR ACTION].";
  }
}

// ---------------------------------------------------------------------------
// 4. Deterministic Fast-Pass Scanner (<2ms Client Execution, Zero Fabrication)
// ---------------------------------------------------------------------------

export function scanWorkExperienceFastPass(
  entry: WorkExperienceEntry,
  globalTrack: RoleTrack,
  referenceNow?: { month: number; year: number }
): GuardrailFinding[] {
  const findings: GuardrailFinding[] = [];
  const effectiveTrack = entry.roleTrackOverride ?? globalTrack;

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

    if (spansMultipleYears && populatedYears.length === 1) {
      findings.push({
        id: `${entry.id}-ae-single-year-tip`,
        experienceId: entry.id,
        fieldTarget: "scopeHeader.ae.multiYearAttainment",
        ruleCode: "AE_SINGLE_PEAK_YEAR_ON_MULTI_YEAR_ROLE",
        severity: "CREDIBILITY_TIP",
        title: `Single Quota Year Listed for ${months}-Month AE Tenure`,
        message:
          "Credibility Tip: Showing multi-year attainment—including a 90% year—builds more trust than cherry-picking a single peak year.",
        matchedSnippet: populatedYears[0]?.fiscalYear || "1 fiscal year entered",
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
    if (
      sdr.outboundMotionTags.length > 0 &&
      sdr.sqoOrMeetingAttainmentPct === null &&
      sdr.pipelineSourcedUsd === null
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

  // Rule D: Scan Scope Summary + Every Bullet for Unanchored Activity Claims, Fluff & STAR Leakage
  entry.bullets.forEach((bullet, index) => {
    const textToInspect = (bullet.finalBullet || bullet.rawText).trim();
    if (!textToInspect) return;

    const hasCommercialOutcome =
      COMMERCIAL_OUTCOME_ANCHOR_REGEX.test(textToInspect) ||
      (effectiveTrack === "GENERAL" && GENERAL_DOMAIN_ANCHOR_REGEX.test(textToInspect));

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
  resume: Pick<ResumeData, "roleTrack" | "workExperience">,
  referenceNow?: { month: number; year: number }
): GuardrailScanResult {
  const allFindings: GuardrailFinding[] = [];
  const findingsByExperienceId: Record<string, GuardrailFinding[]> = {};

  for (const exp of resume.workExperience) {
    const expFindings = scanWorkExperienceFastPass(
      exp,
      resume.roleTrack,
      referenceNow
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

/**
 * Scope & Attainment Header — the ONE formatter used by the live preview, all 4 templates,
 * the .docx exporter and the .pdf exporter. Because every surface renders from the same
 * `BuiltScopeHeader`, the text cannot drift between HTML, Word and PDF.
 *
 * Output shape (plain text, one paragraph that wraps to 1–2 lines, no icons/boxes/tables):
 *   Scope: <segment> (<buyers · deal facts>) | Attainment: <figures · honors>
 *   Scope: <book> | Metrics: <NRR · GRR · …>              (Customer Success)
 *
 * Honesty rules: this file never invents a value. Every figure comes from `ScopeHeader`.
 * Missing inputs drop their fragment; they are never replaced by a placeholder number.
 * The only derived numbers are (a) an attainment % computed from the user's own
 * closed/quota dollars when the % is blank, and (b) a coarse ACV band when masking —
 * both are surfaced as `info` warnings so the user can confirm them.
 */
import type { AcvBand, GeneralKpi, RoleTrack, ScopeHeader } from "../schema/resumeSchema";
import { enablementOf, revopsOf, salesOpsOf, sdmOf } from "../schema/resumeSchema.ts";
import { findMaskLeakFigures, stripMoneyClauses } from "./moneyFigures.ts";
import { cadenceWord, findDuplicateQuotaPeriods, hasQuotaValue, isCompleteQuotaPeriod, quotaPeriodText, quotaPeriodsOf, sortQuotaPeriods } from "./quotaPeriods.ts";
import { aePeriodText, findDuplicateAePeriods, fiscalYearNumber, hasAePeriodYear, sortAeRows } from "./aePeriods.ts";
import { GTM_MOTION_LABELS, proofMetricsOf } from "./stakeholders.ts";

export const MIDDOT = " · ";
export const SEGMENT_SEPARATOR = " | ";
const EN_DASH = "\u2013";

export type ScopeSegmentLabel = "Scope" | "Attainment" | "Metrics";

export interface ScopeHeaderSegment {
  label: ScopeSegmentLabel;
  /** Text after the bold label (no leading space). */
  value: string;
}

export type ScopeHeaderWarningCode =
  | "HEADER_LONG"
  | "PCT_COMPUTED"
  | "PCT_MISMATCH"
  | "ACV_BAND_DERIVED"
  | "MASKED_DOLLARS_HIDDEN"
  | "MASK_FREETEXT_DOLLARS"
  | "MASK_BULLET_DOLLARS"
  | "QUOTA_PERIOD_DUPLICATE"
  | "QUOTA_PERIOD_INCOMPLETE"
  | "QUOTA_LEGACY_NOT_SHOWN"
  | "GENERAL_KPI_INCOMPLETE";

export interface ScopeHeaderWarning {
  code: ScopeHeaderWarningCode;
  severity: "info" | "warn";
  message: string;
}

export interface BuiltScopeHeader {
  track: RoleTrack;
  masked: boolean;
  segments: ScopeHeaderSegment[];
  /** Full plain-text header, e.g. "Scope: … | Attainment: …". Empty string when nothing to show. */
  text: string;
  /** `[text]` or `[]` — the header is a single paragraph that wraps naturally. */
  lines: string[];
  /**
   * Fragments of `text` the formatter itself vetted as non-money while masking (GENERAL KPIs
   * with a plain unit such as "12,000 SKUs"). The export preflight does not re-flag them.
   */
  trusted: string[];
  warnings: ScopeHeaderWarning[];
}

/** Soft ceiling for "1–2 lines" at 10–11pt on a Letter page with 0.65in margins. */
export const HEADER_SOFT_MAX_CHARS = 240;

// ---------------------------------------------------------------------------
// Money helpers
// ---------------------------------------------------------------------------

function trimZeros(n: string): string {
  return n.includes(".") ? n.replace(/0+$/, "").replace(/\.$/, "") : n;
}

/** 85000 -> "$85K", 2_450_000 -> "$2.45M", 3_100_000 -> "$3.1M", 999_999 -> "$1M". */
export function formatUsdCompact(amount: number): string {
  if (amount < 0) return `-${formatUsdCompact(-amount)}`;
  if (amount >= 1_000_000_000) return `$${trimZeros((amount / 1e9).toFixed(2))}B`;
  if (amount >= 1_000_000) return `$${trimZeros((amount / 1e6).toFixed(2))}M`;
  if (amount >= 1_000) {
    const k = trimZeros((amount / 1e3).toFixed(1));
    // 999,999 rounds to 1000K: roll over to the next unit instead of printing "$1000K".
    return Number(k) >= 1000 ? `$${trimZeros((amount / 1e6).toFixed(2))}M` : `$${k}K`;
  }
  return `$${trimZeros(amount.toFixed(2))}`;
}

/** Standard deal-size bands used when masking and the user has not supplied their own band. */
export const ACV_BAND_EDGES_USD = [
  25_000, 75_000, 150_000, 300_000, 500_000, 1_000_000,
] as const;

export function formatUsdBand(minUsd: number, maxUsd: number): string {
  return `${formatUsdCompact(minUsd)}${EN_DASH}${formatUsdCompact(maxUsd)}`;
}

/** 85_000 -> "$75K–$150K". Below the first edge -> "Under $25K"; above the last -> "$1M+". */
export function acvBandLabel(acvUsd: number): string {
  const edges = ACV_BAND_EDGES_USD;
  if (acvUsd < edges[0]) return `Under ${formatUsdCompact(edges[0])}`;
  for (let i = 0; i < edges.length - 1; i++) {
    if (acvUsd < edges[i + 1]) return formatUsdBand(edges[i], edges[i + 1]);
  }
  return `${formatUsdCompact(edges[edges.length - 1])}+`;
}

const BAND_NUM = String.raw`\$\s?(\d+(?:\.\d+)?)\s?([KkMmBb])?`;

function bandUsd(n: string, suffix: string | undefined): number {
  const mult = { k: 1e3, m: 1e6, b: 1e9 }[(suffix ?? "").toLowerCase() as "k" | "m" | "b"] ?? 1;
  return Math.round(Number(n) * mult);
}

/**
 * Removes deal-size BANDS from `text` so the leak check does not mistake the masked form itself
 * ("$75K–$150K ACV", "Under $25K", "$1M+") for a raw figure. Only the exact forms the formatter
 * produces count: two ADJACENT standard edges, the role's own custom pair (exact min–max),
 * "Under <lowest edge>" and "<highest edge>+". Anything else ("$25K–$1M", "$3M+", "$2.45M–$3.1M")
 * stays visible to the leak check.
 */
export function stripDealSizeBands(
  text: string,
  customBand?: { minUsd: number; maxUsd: number } | null
): string {
  const edges: readonly number[] = ACV_BAND_EDGES_USD;
  const isAdjacentEdges = (lo: number, hi: number) => {
    const i = edges.indexOf(lo);
    return i >= 0 && edges[i + 1] === hi;
  };
  const isCustomPair = (lo: number, hi: number) =>
    !!customBand && Math.round(customBand.minUsd) === lo && Math.round(customBand.maxUsd) === hi;
  return text
    .replace(
      new RegExp(String.raw`${BAND_NUM}\s?[\u2013\u2014-]\s?${BAND_NUM}(?:\s+ACV)?`, "g"),
      (m, a, as, b, bs) => {
        const lo = bandUsd(a, as);
        const hi = bandUsd(b, bs);
        return isAdjacentEdges(lo, hi) || isCustomPair(lo, hi) ? "" : m;
      }
    )
    .replace(new RegExp(String.raw`\bUnder\s+${BAND_NUM}(?:\s+ACV)?`, "gi"), (m, a, as) =>
      bandUsd(a, as) === edges[0] ? "" : m
    )
    .replace(new RegExp(String.raw`${BAND_NUM}\+(?:\s+ACV)?`, "g"), (m, a, as) =>
      bandUsd(a, as) === edges[edges.length - 1] ? "" : m
    );
}

/** Raw figures left in `text` once allowed deal-size bands are set aside. */
export function findRawDollarFigures(
  text: string,
  customBand?: { minUsd: number; maxUsd: number } | null
): string[] {
  return findMaskLeakFigures(stripDealSizeBands(text, customBand));
}

/** True when `text` shows a raw money/quota figure ($3.1M, USD 4.2M, 2.45M quota, …). */
export function containsDollarFigure(text: string): boolean {
  return findMaskLeakFigures(text).length > 0;
}

/**
 * Custom deal-size band honored for `track` when masking. `ae.acvBand` is scoped strictly to
 * ACCOUNT_EXECUTIVE (so a leftover AE band on a CS role never launders raw $); SDR/BDR and
 * SALES_DEVELOPMENT_MANAGER honor `scope.acvBand` (or `scope.sdr.acvBand`).
 */
export function roleCustomAcvBand(scope: ScopeHeader, track: RoleTrack): AcvBand | null {
  if (track === "ACCOUNT_EXECUTIVE") return scope.ae.acvBand ?? scope.acvBand ?? null;
  if (track === "SDR_BDR" || track === "SALES_DEVELOPMENT_MANAGER") {
    return scope.acvBand ?? scope.sdr.acvBand ?? null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Per-track builders
// ---------------------------------------------------------------------------

interface Ctx {
  mask: boolean;
  warnings: ScopeHeaderWarning[];
  trusted: string[];
}

function warn(
  ctx: Ctx,
  code: ScopeHeaderWarningCode,
  severity: "info" | "warn",
  message: string
) {
  if (!ctx.warnings.some((w) => w.code === code && w.message === message)) {
    ctx.warnings.push({ code, severity, message });
  }
}

function hiddenDollar(ctx: Ctx, what: string) {
  warn(
    ctx,
    "MASKED_DOLLARS_HIDDEN",
    "info",
    `Mask Raw Dollar Quotas is on: ${what} is hidden in the resume header.`
  );
}

/** "Lead (parens)" — parens omitted when empty; lead omitted when empty. */
function leadWithParens(lead: string, inner: string[]): string {
  const parens = inner.filter(Boolean).join(MIDDOT);
  if (lead && parens) return `${lead} (${parens})`;
  return lead || parens;
}

function freeText(scope: ScopeHeader, ctx: Ctx) {
  const segment = scope.segmentOrTerritory.trim();
  const persona = scope.targetPersona.trim();
  let deal = scope.dealSizeOrBookSummary.trim();
  if (ctx.mask) {
    if (deal && containsDollarFigure(deal)) {
      hiddenDollar(ctx, "the free-text deal-size/book summary (it contained a $ figure)");
      deal = "";
    }
    for (const [name, value] of [
      ["Segment or Territory", segment],
      ["Target Persona", persona],
    ] as const) {
      if (value && containsDollarFigure(value)) {
        warn(
          ctx,
          "MASK_FREETEXT_DOLLARS",
          "warn",
          `"${name}" contains a $ figure that masking cannot safely remove. Edit it to keep the resume confidential.`
        );
      }
    }
  }
  return { segment, persona, deal };
}

/** Last 2- or 4-digit year in a label ("FY25" -> 2025, "2024" -> 2024), else null. */
const yearOf = fiscalYearNumber;

function buildAe(scope: ScopeHeader, ctx: Ctx): ScopeHeaderSegment[] {
  const { ae } = scope;
  const { segment, persona, deal } = freeText(scope, ctx);
  const proof = proofMetricsOf(scope);

  // --- Scope: segment (buyers · ACV · cycle · win rate)
  const facts: string[] = [];
  if (proof.motion) facts.push(GTM_MOTION_LABELS[proof.motion]);
  if (persona) facts.push(persona);
  if (ae.acv !== null || ae.acvBand) {
    if (ctx.mask) {
      if (ae.acvBand) {
        facts.push(`${formatUsdBand(ae.acvBand.minUsd, ae.acvBand.maxUsd)} ACV`);
      } else if (ae.acv !== null) {
        facts.push(`${acvBandLabel(ae.acv)} ACV`);
        warn(
          ctx,
          "ACV_BAND_DERIVED",
          "info",
          `Deal-size band ${acvBandLabel(ae.acv)} was derived from your ACV. Set a custom band if it does not fit.`
        );
      }
    } else if (ae.acv !== null) {
      facts.push(`${formatUsdCompact(ae.acv)} ACV`);
    } else if (ae.acvBand) {
      facts.push(`${formatUsdBand(ae.acvBand.minUsd, ae.acvBand.maxUsd)} ACV`);
    }
  }
  if (ae.salesCycleLength.trim()) facts.push(`${ae.salesCycleLength.trim()} cycle`);
  if (ae.winRate !== null) facts.push(`${ae.winRate}% win rate`);
  if (facts.length === 0 && deal) facts.push(deal);

  const segments: ScopeHeaderSegment[] = [];
  const scopeValue = leadWithParens(segment, facts);
  if (scopeValue) segments.push({ label: "Scope", value: scopeValue });

  // --- Attainment: newest first (year, then FY > H2 > Q4 > Q3 > H1 > Q2 > Q1) when every label has a
  // parseable year. A row without a quarter/half is a full year, read exactly as before.
  let years = ae.multiYearAttainment.filter((y) => y.fiscalYear.trim());
  const parsed = years.map((y) => yearOf(y.fiscalYear));
  if (years.length > 1 && parsed.every((p) => p !== null)) years = sortAeRows(years);

  // A quarter/half without a year has no period to be bound to: left out and flagged, never guessed.
  const yearless = years.filter((y) => !hasAePeriodYear(y));
  if (yearless.length) {
    warn(
      ctx,
      "QUOTA_PERIOD_INCOMPLETE",
      "warn",
      `${yearless.length} quarterly attainment row${yearless.length === 1 ? " has" : "s have"} no year and ${yearless.length === 1 ? "is" : "are"} left out of the header. Add the year (e.g., 2026) next to the quarter, or remove the row.`
    );
    years = years.filter((y) => hasAePeriodYear(y));
  }
  for (const d of findDuplicateAePeriods(years)) {
    warn(
      ctx,
      "QUOTA_PERIOD_DUPLICATE",
      "warn",
      `${d.text} is listed ${d.count} times on this role. Keep one row per year/quarter so a recruiter reads one figure for it.`
    );
  }

  const parts: string[] = [];
  for (const y of years) {
    const label = aePeriodText(y);
    let pct = y.attainmentPct;
    if (
      y.closedAmount !== null &&
      y.quotaAmount !== null &&
      y.quotaAmount > 0
    ) {
      const computed = (y.closedAmount / y.quotaAmount) * 100;
      if (pct === null) {
        pct = Math.round(computed);
        warn(
          ctx,
          "PCT_COMPUTED",
          "info",
          `${label} attainment ${pct}% was computed from your closed/quota amounts.`
        );
      } else if (Math.abs(computed - pct) > 1.5) {
        warn(
          ctx,
          "PCT_MISMATCH",
          "warn",
          `${label}: stated ${pct}% does not match closed/quota (${computed.toFixed(1)}%). Verify before sending.`
        );
      }
    }
    if (pct === null) continue;
    let item = `${label}: ${pct}%`;
    const hasDollars = y.closedAmount !== null;
    if (ctx.mask) {
      if (hasDollars || y.quotaAmount !== null) hiddenDollar(ctx, `${label} closed/quota dollars`);
    } else if (y.closedAmount !== null && y.quotaAmount !== null) {
      item += ` (${formatUsdCompact(y.closedAmount)}/${formatUsdCompact(y.quotaAmount)})`;
    } else if (y.closedAmount !== null) {
      item += ` (${formatUsdCompact(y.closedAmount)})`;
    }
    parts.push(item);
  }
  if (ae.rankOrClub.trim()) {
    if (ctx.mask && containsDollarFigure(ae.rankOrClub)) {
      hiddenDollar(ctx, "the rank/club text (it contained a $ figure)");
    } else {
      parts.push(ae.rankOrClub.trim());
    }
  }
  parts.push(...sharedProofParts(scope, "ACCOUNT_EXECUTIVE", ctx));
  const aeShown = parts.filter(Boolean);
  if (aeShown.length) segments.push({ label: "Attainment", value: aeShown.join(MIDDOT) });
  return segments;
}

/**
 * SDR/BDR attainment. Legacy single-period drafts keep their exact wording:
 *   Attainment: 134% Q3 SQO Quota · $4.2M Annual Qualified Pipeline Sourced
 * With `quotaPeriods` the rows are listed newest first, each as one atomic unit, and the quota
 * cadence follows as a qualifier (cadence is NOT a period label):
 *   Attainment: Q4 2025: 128% · Q3 2025: 134% ($1.4M pipeline) · Q2 2025: 112% (Monthly quota) · $4.2M Annual Qualified Pipeline Sourced
 * (the cadence qualifier closes the period list; a row without a valid year is left out and warned)
 * Masked: every per-period and role-level pipeline $ is omitted; cadence, years, period labels
 * and percentages stay. Sub-100% periods are printed exactly as entered.
 */
function buildSdr(scope: ScopeHeader, ctx: Ctx): ScopeHeaderSegment[] {
  const { sdr } = scope;
  const { segment, persona, deal } = freeText(scope, ctx);
  const proof = proofMetricsOf(scope);
  const customBand = roleCustomAcvBand(scope, "SDR_BDR");

  const scopeFacts: string[] = [];
  if (proof.motion) scopeFacts.push(GTM_MOTION_LABELS[proof.motion]);
  if (persona) scopeFacts.push(persona);
  const acvText = formatProofAcv(proof.avgAcvUsd, customBand, ctx);
  if (acvText) scopeFacts.push(acvText);
  if (scopeFacts.length === 0 && !segment && deal) scopeFacts.push(deal);

  const segments: ScopeHeaderSegment[] = [];
  const scopeValue = leadWithParens(segment, scopeFacts);
  if (scopeValue) segments.push({ label: "Scope", value: scopeValue });

  const history = quotaPeriodsOf(sdr);
  if (history.incomplete.length) {
    warn(
      ctx,
      "QUOTA_PERIOD_INCOMPLETE",
      "warn",
      `${history.incomplete.length} quota period row${history.incomplete.length === 1 ? " has" : "s have"} no valid year or period label and ${history.incomplete.length === 1 ? "is" : "are"} left out of the preview header; downloads ask you to fix ${history.incomplete.length === 1 ? "it" : "them"}. Add a 4-digit year (e.g., 2025) and pick a period, or remove the row.`
    );
  }
  const parts: string[] = [];
  if (history.source === "periods") {
    const items: string[] = [];
    let hiddenPipeline = false;
    for (const p of history.periods) {
      const label = quotaPeriodText(p);
      // A custom label such as "$1.4M" is not a period: fail closed instead of printing a figure.
      if (ctx.mask && containsDollarFigure(label)) {
        hiddenDollar(ctx, "a quota period label (it contained a $ figure)");
        continue;
      }
      let item = "";
      if (p.attainmentPct !== null) {
        item = `${label}: ${p.attainmentPct}%`;
        if (p.pipelineSourced !== null) {
          if (ctx.mask) hiddenPipeline = true;
          else item += ` (${formatUsdCompact(p.pipelineSourced)} pipeline)`;
        }
      } else if (p.pipelineSourced !== null) {
        if (ctx.mask) hiddenPipeline = true;
        else item = `${label}: ${formatUsdCompact(p.pipelineSourced)} Qualified Pipeline`;
      }
      if (item) items.push(item);
    }
    if (hiddenPipeline) hiddenDollar(ctx, "per-period pipeline sourced ($)");
    if (items.length) {
      const qualifier = `${cadenceWord(history.cadence)} quota${sdr.quotaMetric ? `, ${sdr.quotaMetric}` : ""}`;
      parts.push(`${items.join(MIDDOT)} (${qualifier})`);
    }
    for (const d of history.duplicates) {
      warn(
        ctx,
        "QUOTA_PERIOD_DUPLICATE",
        "warn",
        `${d.text} is listed ${d.ids.length} times on this role. Keep one row per period so a recruiter reads one figure for it.`
      );
    }
    if (history.legacyShadowed && history.legacy) {
      warn(
        ctx,
        "QUOTA_LEGACY_NOT_SHOWN",
        "warn",
        `The single-period figure (${history.legacy.attainmentPct}%${history.legacy.periodLabel ? ` ${history.legacy.periodLabel}` : ""}) is not shown while Quota Periods are listed. Move it into a period row with its year, or clear it.`
      );
    }
  } else if (sdr.sqoOrMeetingAttainmentPct !== null) {
    const period = sdr.attainmentPeriodLabel.trim() || cadenceWord(sdr.attainmentCadence);
    const metric = sdr.quotaMetric || "SQO/Meeting";
    parts.push(`${sdr.sqoOrMeetingAttainmentPct}% ${period} ${metric} Quota`);
  }
  if (sdr.pipelineSourcedUsd !== null) {
    if (ctx.mask) {
      hiddenDollar(ctx, "pipeline sourced ($)");
    } else {
      const win = sdr.pipelineWindowLabel.trim();
      parts.push(
        `${formatUsdCompact(sdr.pipelineSourcedUsd)} ${win ? `${win} ` : ""}Qualified Pipeline Sourced`
      );
    }
  }
  parts.push(...sharedProofParts(scope, "SDR_BDR", ctx));
  if (parts.length) segments.push({ label: "Attainment", value: parts.filter(Boolean).join(MIDDOT) });
  return segments;
}

function buildCs(scope: ScopeHeader, ctx: Ctx): ScopeHeaderSegment[] {
  const { cs } = scope;
  const { segment, persona, deal } = freeText(scope, ctx);

  // Scope: "$6M Mid-Market Book (45 Accounts)"
  const bookDollar =
    cs.bookSizeArr !== null && !ctx.mask ? formatUsdCompact(cs.bookSizeArr) : "";
  if (cs.bookSizeArr !== null && ctx.mask) hiddenDollar(ctx, "book size ($ ARR)");
  const accounts =
    cs.accountCount !== null
      ? `${cs.accountCount} ${cs.accountCount === 1 ? "Account" : "Accounts"}`
      : "";
  let scopeValue = "";
  if (bookDollar || segment) {
    const head = [bookDollar, segment, "Book"].filter(Boolean).join(" ");
    scopeValue = leadWithParens(head, [accounts, persona]);
  } else if (accounts) {
    scopeValue = leadWithParens(accounts, [persona]);
  } else {
    scopeValue = leadWithParens(deal, [persona]);
  }

  const segments: ScopeHeaderSegment[] = [];
  if (scopeValue) segments.push({ label: "Scope", value: scopeValue });

  const parts: string[] = [];
  if (cs.nrrPct !== null) parts.push(`${cs.nrrPct}% NRR`);
  if (cs.grrPct !== null) parts.push(`${cs.grrPct}% GRR`);
  if (cs.logoChurnPct !== null) parts.push(`${cs.logoChurnPct}% Logo Churn`);
  if (cs.expansionArr !== null) {
    if (ctx.mask) hiddenDollar(ctx, "expansion ARR ($)");
    else parts.push(`${formatUsdCompact(cs.expansionArr)} Expansion ARR`);
  }
  parts.push(...sharedProofParts(scope, "CUSTOMER_SUCCESS", ctx));
  const csShown = parts.filter(Boolean);
  if (csShown.length) segments.push({ label: "Metrics", value: csShown.join(MIDDOT) });
  return segments;
}

/** Dollar units and the factor to dollars: "USD" 1, "$K"/"k$" 1e3, "$M"/"M$"/"USD M" 1e6, … */
function dollarUnitFactor(unit: string): number | null {
  const u = unit.toLowerCase().replace(/[\s.]/g, "");
  if (["usd", "us$", "$", "dollar", "dollars"].includes(u)) return 1;
  if (["$k", "k$", "usdk", "kusd", "$thousand"].includes(u)) return 1e3;
  if (["$m", "m$", "usdm", "musd", "$mm", "mm$", "$mil", "$million", "usdmm"].includes(u)) return 1e6;
  if (["$b", "b$", "usdb", "busd", "$bn", "bn$", "$billion"].includes(u)) return 1e9;
  return null;
}

/** Any unit that is (or may be) a currency or a bare magnitude: hidden when masking. */
const CURRENCY_LIKE_UNIT =
  /[$€£¥₹₩]|^(?:k|m|b|mm|mn|mln|mio|mil|mrd|bn|bln|tsd|grand|lakhs?|crores?|millions?|millones?|billions?|thousands?)$|\b(?:usd|eur|gbp|cad|aud|nzd|chf|jpy|inr|cny|sek|nok|dkk|mxn|brl|sgd|hkd|zar|aed|kr|rs|dollars?|euros?|pounds?)\b/i;
const MONEY_LABEL =
  /\b(?:quota|revenue|arr|acv|tcv|mrr|bookings?|billings?|pipeline|sales|closed[- ]won|book of business|deal size|bonus)\b/i;
const SINGULAR_UNITS = new Set(["days", "hours", "minutes", "seconds", "defects", "incidents", "tickets", "units", "orders"]);

/** One typed domain KPI -> "Order cycle time: 11 days". Null when it cannot be read in context. */
function formatGeneralKpi(kpi: GeneralKpi, ctx: Ctx): string | null {
  const label = kpi.label.trim();
  const unit = kpi.unit.trim();
  const period = kpi.period.trim();
  if (!label || kpi.value === null || !Number.isFinite(kpi.value)) {
    if (label || kpi.value !== null) {
      warn(
        ctx,
        "GENERAL_KPI_INCOMPLETE",
        "info",
        `A domain KPI needs both a label and a value to appear in the header (${label || "no label"}).`
      );
    }
    return null;
  }
  const factor = dollarUnitFactor(unit);
  if (ctx.mask) {
    // Fail closed: a KPI that is, or may be, a money figure never prints while masked.
    const moneyish =
      factor !== null ||
      CURRENCY_LIKE_UNIT.test(unit) ||
      MONEY_LABEL.test(label) ||
      containsDollarFigure(label) ||
      containsDollarFigure(period) ||
      (unit === "" && Math.abs(kpi.value) >= 10_000);
    if (moneyish) {
      hiddenDollar(ctx, `the KPI "${label}" (it is or may be a $ figure)`);
      return null;
    }
  }
  let figure: string;
  if (factor !== null) figure = formatUsdCompact(kpi.value * factor);
  else {
    const n = Number(kpi.value.toPrecision(12)).toLocaleString("en-US", { maximumFractionDigits: 10 });
    const shownUnit = Math.abs(kpi.value) === 1 && SINGULAR_UNITS.has(unit.toLowerCase()) ? unit.slice(0, -1) : unit;
    if (unit === "%") figure = `${n}%`;
    else if (/^x$/i.test(unit)) figure = `${n}x`;
    else figure = unit ? `${n} ${shownUnit}` : n;
  }
  const out = `${label}: ${figure}${period ? ` (${period})` : ""}`;
  if (ctx.mask) ctx.trusted.push(out);
  return out;
}

/**
 * GENERAL track: the user's own scope (segment, stakeholders) and their own domain KPIs.
 * Never reads the SDR / AE / CS scorecards, so a leftover quota from another track cannot be
 * shown as evidence for a non-sales role. `dealSizeOrBookSummary` is the free-text KPI summary
 * ("Order cycle time down 18%") and is preserved next to the segment, not dropped.
 */
function buildGeneral(scope: ScopeHeader, ctx: Ctx): ScopeHeaderSegment[] {
  const { segment, persona, deal } = freeText(scope, ctx);
  const segments: ScopeHeaderSegment[] = [];
  const scopeValue = leadWithParens(segment, [persona]);
  if (scopeValue) segments.push({ label: "Scope", value: scopeValue });

  const metrics: string[] = [];
  if (deal) metrics.push(deal);
  for (const kpi of scope.general.kpis) {
    const text = formatGeneralKpi(kpi, ctx);
    if (text) metrics.push(text);
  }
  if (metrics.length) segments.push({ label: "Metrics", value: metrics.join(MIDDOT) });
  return segments;
}

// ---------------------------------------------------------------------------
// 2026.2 tracks: Sales Development Manager, Sales Enablement, RevOps, Sales Ops Management
// ---------------------------------------------------------------------------
//
// Same honesty rules as above: every figure is the candidate's own entry and blank fields drop
// out. Role-level programs / remits / tools are NOT printed in the header (they belong in
// Skills, like the SDR stack and AE methodologies). Free-text fields go through the fail-closed
// clause filter while masking, so a raw "$40M ARR" clause is withheld but "120 GTM headcount"
// next to it is kept.

/** Free-text scorecard value, with money-bearing clauses withheld while masking. */
function scorecardText(ctx: Ctx, value: string, what: string): string {
  const v = value.trim();
  if (!v) return "";
  if (!ctx.mask) return v;
  const { kept, removed } = stripMoneyClauses(v);
  if (removed.length) hiddenDollar(ctx, `${what} (it contained a $ figure)`);
  return kept;
}

function formatProofAcv(
  avgAcvUsd: number | null,
  customBand: AcvBand | null,
  ctx: Ctx
): string {
  if (avgAcvUsd === null && !customBand) return "";
  if (ctx.mask) {
    if (customBand) return `${formatUsdBand(customBand.minUsd, customBand.maxUsd)} ACV`;
    if (avgAcvUsd !== null) {
      const band = acvBandLabel(avgAcvUsd);
      warn(
        ctx,
        "ACV_BAND_DERIVED",
        "info",
        `Deal-size band ${band} was derived from your ACV. Set a custom band if it does not fit.`
      );
      return `${band} ACV`;
    }
    return "";
  }
  if (avgAcvUsd !== null) return `${formatUsdCompact(avgAcvUsd)} ACV`;
  if (customBand) return `${formatUsdBand(customBand.minUsd, customBand.maxUsd)} ACV`;
  return "";
}

/**
 * Shared additive GTM proof metrics (Stakeholder Lens fields) formatted with strict fail-closed
 * masking. Returns `[]` when none of the optional proof fields are set, preserving 100% legacy output.
 */
function sharedProofParts(scope: ScopeHeader, track: RoleTrack, ctx: Ctx): string[] {
  const p = proofMetricsOf(scope);
  const out: string[] = [];

  if (p.teamRank && !(track === "ACCOUNT_EXECUTIVE" && scope.ae.rankOrClub.trim())) {
    const rank = scorecardText(ctx, p.teamRank, "the team rank");
    if (rank) out.push(rank);
  }
  if (p.closedWonArrInfluencedUsd !== null) {
    if (ctx.mask) {
      hiddenDollar(ctx, "closed-won ARR influenced ($)");
    } else {
      out.push(`${formatUsdCompact(p.closedWonArrInfluencedUsd)} Closed-Won ARR Influenced`);
    }
  }
  if (p.qualifiedMeetingsPerMonth !== null) {
    out.push(`${p.qualifiedMeetingsPerMonth} Qualified Meetings/Mo`);
  }
  if (p.showRatePct !== null) {
    out.push(`${p.showRatePct}% Show Rate`);
  }
  if (p.aeAcceptanceRatePct !== null) {
    out.push(`${p.aeAcceptanceRatePct}% AE Acceptance`);
  }
  if (p.oppToCloseRatePct !== null) {
    out.push(`${p.oppToCloseRatePct}% Opp-to-Close`);
  }
  if (p.conversationToMeetingPct !== null) {
    out.push(`${p.conversationToMeetingPct}% Conv-to-Meeting`);
  }
  if (p.coldEmailReplyRatePct !== null) {
    out.push(`${p.coldEmailReplyRatePct}% Reply Rate`);
  }
  if (p.activityToMeetingRatio) {
    const ratio = scorecardText(ctx, p.activityToMeetingRatio, "the activity-to-meeting ratio");
    if (ratio) out.push(ratio);
  }
  if (p.rampSpeed) {
    const ramp = scorecardText(ctx, p.rampSpeed, "the ramp speed");
    if (ramp) out.push(labeled("Ramp", ramp, /\bramp/i));
  }
  if (p.inboundSla) {
    const sla = scorecardText(ctx, p.inboundSla, "the inbound SLA");
    if (sla) out.push(labeled("Inbound SLA", sla, /\bsla|speed[- ]to[- ]lead/i));
  }
  if (p.progressionNote) {
    const prog = scorecardText(ctx, p.progressionNote, "the progression note");
    if (prog) out.push(prog);
  }
  return out;
}

/** "Label: value" unless the candidate's own text already names the measure ("Ramp cut 30%"). */
function labeled(label: string, value: string, selfDescribing: RegExp): string {
  if (!value) return "";
  return selfDescribing.test(value) ? value : `${label}: ${value}`;
}

function pctPart(n: number | null, label: string): string {
  return n === null ? "" : `${n}% ${label}`;
}

/** Scope: segment (inner facts); the free-text summary only appears when nothing else does. */
function scopeWithFallback(segment: string, inner: string[], deal: string): string {
  const facts = inner.filter(Boolean);
  if (!segment && !facts.length && deal) facts.push(deal);
  return leadWithParens(segment, facts);
}

function segmentsOf(scopeValue: string, label: ScopeSegmentLabel, parts: string[]): ScopeHeaderSegment[] {
  const out: ScopeHeaderSegment[] = [];
  if (scopeValue) out.push({ label: "Scope", value: scopeValue });
  const shown = parts.filter(Boolean);
  if (shown.length) out.push({ label, value: shown.join(MIDDOT) });
  return out;
}

/**
 * Quarter-by-quarter team attainment for a Sales Development Manager, newest first, each row one
 * atomic unit (year + period + attainment % + team pipeline $):
 *   Q3 2026: 118% · Q2 2026: 105% · Q1 2026: 96% (Team quota)
 * It sits next to (never replaces) the single overall team attainment %. Masked: every per-period
 * pipeline $ is omitted; years, labels and percentages (sub-100% included) stay. A half-typed row
 * (no valid year or label) is left out and flagged; a repeated (year, period) is flagged.
 */
function sdmPeriodList(sdm: ReturnType<typeof sdmOf>, ctx: Ctx): string {
  const all = sdm.quotaPeriods ?? [];
  if (!all.length) return "";
  const incomplete = all.filter((p) => !isCompleteQuotaPeriod(p) && hasQuotaValue(p));
  if (incomplete.length) {
    warn(
      ctx,
      "QUOTA_PERIOD_INCOMPLETE",
      "warn",
      `${incomplete.length} team attainment period row${incomplete.length === 1 ? " has" : "s have"} no valid year or period label and ${incomplete.length === 1 ? "is" : "are"} left out of the preview header; downloads ask you to fix ${incomplete.length === 1 ? "it" : "them"}. Add a 4-digit year (e.g., 2026) and pick a period, or remove the row.`
    );
  }
  const complete = all.filter(isCompleteQuotaPeriod);
  const items: string[] = [];
  let hiddenPipeline = false;
  for (const p of sortQuotaPeriods(complete)) {
    const label = quotaPeriodText(p);
    if (ctx.mask && containsDollarFigure(label)) {
      hiddenDollar(ctx, "a team attainment period label (it contained a $ figure)");
      continue;
    }
    if (p.attainmentPct !== null) {
      let item = `${label}: ${p.attainmentPct}%`;
      if (p.pipelineSourced !== null) {
        if (ctx.mask) hiddenPipeline = true;
        else item += ` (${formatUsdCompact(p.pipelineSourced)} team pipeline)`;
      }
      items.push(item);
    } else if (p.pipelineSourced !== null) {
      if (ctx.mask) hiddenPipeline = true;
      else items.push(`${label}: ${formatUsdCompact(p.pipelineSourced)} Team Pipeline Sourced`);
    }
  }
  if (hiddenPipeline) hiddenDollar(ctx, "per-period team pipeline sourced ($)");
  for (const d of findDuplicateQuotaPeriods(complete)) {
    warn(
      ctx,
      "QUOTA_PERIOD_DUPLICATE",
      "warn",
      `${d.text} is listed ${d.ids.length} times on this role. Keep one row per period so a recruiter reads one figure for it.`
    );
  }
  return items.length ? `${items.join(MIDDOT)} (Team quota)` : "";
}

/**
 * SALES_DEVELOPMENT_MANAGER
 *   Scope: <segment> (<N> Reps Managed · <persona>) | Attainment: 112% Team Quota Attainment ·
 *   78% of Reps at Quota · $4.2M Team Pipeline Sourced · Avg Ramp: 45 days · 31% SQO Conversion
 * Masked: the team pipeline $ is omitted; team size, attainment %, % at quota, ramp and
 * conversion stay.
 */
function buildSdm(scope: ScopeHeader, ctx: Ctx): ScopeHeaderSegment[] {
  const sdm = sdmOf(scope);
  const { segment, persona, deal } = freeText(scope, ctx);
  const proof = proofMetricsOf(scope);
  const customBand = roleCustomAcvBand(scope, "SALES_DEVELOPMENT_MANAGER");
  const motion = proof.motion ? GTM_MOTION_LABELS[proof.motion] : "";
  const acvText = formatProofAcv(proof.avgAcvUsd, customBand, ctx);
  const team = sdm.teamSize !== null ? `${sdm.teamSize} ${sdm.teamSize === 1 ? "Rep" : "Reps"} Managed` : "";
  const parts: string[] = [
    sdmPeriodList(sdm, ctx),
    pctPart(sdm.teamQuotaAttainmentPct, "Team Quota Attainment"),
    pctPart(sdm.pctRepsAtQuota, "of Reps at Quota"),
  ];
  if (sdm.teamPipelineSourced !== null) {
    if (ctx.mask) hiddenDollar(ctx, "team pipeline sourced ($)");
    else parts.push(`${formatUsdCompact(sdm.teamPipelineSourced)} Team Pipeline Sourced`);
  }
  parts.push(labeled("Avg Ramp", scorecardText(ctx, sdm.avgRampTime, "the average ramp time"), /\bramp/i));
  parts.push(pctPart(sdm.sqoConversionRate, "SQO Conversion"));
  parts.push(...sharedProofParts(scope, "SALES_DEVELOPMENT_MANAGER", ctx));
  return segmentsOf(scopeWithFallback(segment, [motion, team, persona, acvText], deal), "Attainment", parts);
}

/**
 * SALES_ENABLEMENT
 *   Scope: <segment> (Supporting 65 AEs & 25 SDRs · <persona>) | Metrics: Ramp Time Cut: 33% ·
 *   92% Adoption/Certification · +6 pts win rate
 * Masked: any raw $ clause in the free-text fields is withheld.
 */
function buildEnablement(scope: ScopeHeader, ctx: Ctx): ScopeHeaderSegment[] {
  const en = enablementOf(scope);
  const { segment, persona, deal } = freeText(scope, ctx);
  const org = scorecardText(ctx, en.supportedOrgSize, "the supported org size");
  const supporting = org ? (/^support/i.test(org) ? org : `Supporting ${org}`) : "";
  const parts = [
    labeled("Ramp Time Cut", scorecardText(ctx, en.rampTimeReduction, "the ramp-time reduction"), /\bramp/i),
    pctPart(en.adoptionOrCertificationPct, "Adoption/Certification"),
    labeled(
      "Win-Rate/Quota Lift",
      scorecardText(ctx, en.winRateOrQuotaLift, "the win-rate/quota lift"),
      /\b(?:win[- ]?rate|quota|attainment)\b/i
    ),
    ...sharedProofParts(scope, "SALES_ENABLEMENT", ctx),
  ];
  return segmentsOf(scopeWithFallback(segment, [supporting, persona], deal), "Metrics", parts);
}

/**
 * REVOPS
 *   Scope: <segment> (<org / revenue scale> · <persona>) | Metrics: 95% Forecast Accuracy ·
 *   MQL-to-SQL conversion up 18% · Sales cycle 21 days shorter
 * Masked: raw ARR $ clauses in the org/revenue scale are withheld; GTM headcount stays.
 */
function buildRevOps(scope: ScopeHeader, ctx: Ctx): ScopeHeaderSegment[] {
  const ro = revopsOf(scope);
  const { segment, persona, deal } = freeText(scope, ctx);
  const scale = scorecardText(ctx, ro.orgOrRevenueScale, "the org/revenue scale");
  const parts = [
    pctPart(ro.forecastAccuracyPct, "Forecast Accuracy"),
    labeled("Funnel Conversion Lift", scorecardText(ctx, ro.funnelConversionLift, "the funnel conversion lift"), /\bconver/i),
    labeled(
      "Cycle/Efficiency Gain",
      scorecardText(ctx, ro.cycleOrEfficiencyGain, "the cycle/efficiency gain"),
      /\b(?:cycle|efficien|velocity)/i
    ),
    ...sharedProofParts(scope, "REVOPS", ctx),
  ];
  return segmentsOf(scopeWithFallback(segment, [scale, persona], deal), "Metrics", parts);
}

/**
 * SALES_OPS_MANAGEMENT
 *   Scope: <segment> (<team/org supported> · <territory & quota scope>) | Metrics:
 *   94% Forecast Accuracy · Deal Desk SLA: 24 hours
 * Masked: raw quota/ARR $ clauses are withheld; org supported, accuracy, SLA and planning
 * scope stay.
 */
function buildSalesOps(scope: ScopeHeader, ctx: Ctx): ScopeHeaderSegment[] {
  const so = salesOpsOf(scope);
  const { segment, persona, deal } = freeText(scope, ctx);
  const org = scorecardText(ctx, so.teamOrOrgSupported, "the team/org supported");
  const planning = scorecardText(ctx, so.territoryQuotaScope, "the territory & quota scope");
  const parts = [
    pctPart(so.forecastAccuracyPct, "Forecast Accuracy"),
    labeled("Deal Desk SLA", scorecardText(ctx, so.dealDeskSlaTurnaround, "the deal desk SLA"), /\b(?:deal desk|sla)\b/i),
    ...sharedProofParts(scope, "SALES_OPS_MANAGEMENT", ctx),
  ];
  return segmentsOf(scopeWithFallback(segment, [org, planning, persona], deal), "Metrics", parts);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface BuildScopeHeaderOptions {
  /**
   * Force masking on/off for this render. When omitted, the role's own
   * `confidentialityMode` ("Mask Raw Dollar Quotas") decides.
   */
  mask?: boolean;
}

export function buildScopeHeader(
  scope: ScopeHeader,
  track: RoleTrack,
  options: BuildScopeHeaderOptions = {}
): BuiltScopeHeader {
  const ctx: Ctx = {
    mask: options.mask ?? scope.confidentialityMode,
    warnings: [],
    trusted: [],
  };

  let segments: ScopeHeaderSegment[];
  switch (track) {
    case "ACCOUNT_EXECUTIVE":
      segments = buildAe(scope, ctx);
      break;
    case "SDR_BDR":
      segments = buildSdr(scope, ctx);
      break;
    case "CUSTOMER_SUCCESS":
      segments = buildCs(scope, ctx);
      break;
    case "SALES_DEVELOPMENT_MANAGER":
      segments = buildSdm(scope, ctx);
      break;
    case "SALES_ENABLEMENT":
      segments = buildEnablement(scope, ctx);
      break;
    case "REVOPS":
      segments = buildRevOps(scope, ctx);
      break;
    case "SALES_OPS_MANAGEMENT":
      segments = buildSalesOps(scope, ctx);
      break;
    default:
      segments = buildGeneral(scope, ctx);
  }

  const text = segments
    .map((s) => `${s.label}: ${s.value}`)
    .join(SEGMENT_SEPARATOR);

  if (text.length > HEADER_SOFT_MAX_CHARS) {
    warn(
      ctx,
      "HEADER_LONG",
      "warn",
      `Header is ${text.length} characters and may wrap past 2 lines. Trim to the figures a recruiter needs first.`
    );
  }

  return {
    track,
    masked: ctx.mask,
    segments,
    text,
    lines: text ? [text] : [],
    warnings: ctx.warnings,
    trusted: ctx.trusted,
  };
}

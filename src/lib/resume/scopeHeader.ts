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
import type { GeneralKpi, RoleTrack, ScopeHeader } from "../schema/resumeSchema";
import { findMaskLeakFigures } from "./moneyFigures.ts";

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
function yearOf(label: string): number | null {
  const m = [...label.matchAll(/(\d{4}|\d{2})(?!\d)/g)].pop();
  if (!m) return null;
  const n = Number(m[1]);
  return m[1].length === 2 ? 2000 + n : n;
}

function buildAe(scope: ScopeHeader, ctx: Ctx): ScopeHeaderSegment[] {
  const { ae } = scope;
  const { segment, persona, deal } = freeText(scope, ctx);

  // --- Scope: segment (buyers · ACV · cycle · win rate)
  const facts: string[] = [];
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

  // --- Attainment: newest year first when every label has a parseable year
  let years = ae.multiYearAttainment.filter((y) => y.fiscalYear.trim());
  const parsed = years.map((y) => yearOf(y.fiscalYear));
  if (years.length > 1 && parsed.every((p) => p !== null)) {
    years = years
      .map((y, i) => ({ y, yr: parsed[i] as number, i }))
      .sort((a, b) => b.yr - a.yr || a.i - b.i)
      .map((x) => x.y);
  }

  const parts: string[] = [];
  for (const y of years) {
    const label = y.fiscalYear.trim();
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
  if (parts.length) segments.push({ label: "Attainment", value: parts.join(MIDDOT) });
  return segments;
}

function buildSdr(scope: ScopeHeader, ctx: Ctx): ScopeHeaderSegment[] {
  const { sdr } = scope;
  const { segment, persona, deal } = freeText(scope, ctx);

  const segments: ScopeHeaderSegment[] = [];
  const scopeValue = leadWithParens(segment, [persona || (segment ? "" : deal)]);
  if (scopeValue) segments.push({ label: "Scope", value: scopeValue });

  const parts: string[] = [];
  if (sdr.sqoOrMeetingAttainmentPct !== null) {
    const period =
      sdr.attainmentPeriodLabel.trim() ||
      (sdr.attainmentCadence === "QUARTERLY" ? "Quarterly" : "Annual");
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
  if (parts.length) segments.push({ label: "Attainment", value: parts.join(MIDDOT) });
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
  if (parts.length) segments.push({ label: "Metrics", value: parts.join(MIDDOT) });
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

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
import type { RoleTrack, ScopeHeader } from "../schema/resumeSchema";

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
  | "MASK_BULLET_DOLLARS";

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

/** 85000 -> "$85K", 2_450_000 -> "$2.45M", 3_100_000 -> "$3.1M". */
export function formatUsdCompact(amount: number): string {
  if (amount >= 1_000_000_000) return `$${trimZeros((amount / 1e9).toFixed(2))}B`;
  if (amount >= 1_000_000) return `$${trimZeros((amount / 1e6).toFixed(2))}M`;
  if (amount >= 1_000) return `$${trimZeros((amount / 1e3).toFixed(1))}K`;
  return `$${Math.round(amount).toLocaleString("en-US")}`;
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

const DOLLAR_IN_TEXT = /\$\s?\d[\d,.]*\s?[KkMmBb]?\b/;

export function containsDollarFigure(text: string): boolean {
  return DOLLAR_IN_TEXT.test(text);
}

// ---------------------------------------------------------------------------
// Per-track builders
// ---------------------------------------------------------------------------

interface Ctx {
  mask: boolean;
  warnings: ScopeHeaderWarning[];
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

function buildGeneral(scope: ScopeHeader, ctx: Ctx): ScopeHeaderSegment[] {
  const { segment, persona, deal } = freeText(scope, ctx);
  const value = leadWithParens(segment, [persona, segment ? "" : deal].filter(Boolean));
  return value ? [{ label: "Scope", value }] : [];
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
  };
}

/**
 * Multi-period SDR/BDR quota history: the ONE place that sorts, de-duplicates and reads it.
 *
 * Every `quotaPeriods` row is an atomic unit — year + period label + attainment % + pipeline $ —
 * so the header, tailoring Gate 1, LinkedIn Sync and the private brag book all read the same
 * row and a figure can never move to another period or year. Quota CADENCE (Monthly / Quarterly /
 * Annual) is deliberately separate from the period LABEL: a Monthly quota can be reported as Q1–Q4,
 * H1/H2, FY or single months.
 *
 * Import note: this module reads only TYPES from the schema (the schema imports the header
 * formatter, which imports this file), so it must not use schema values at module load time.
 */
import type { QuotaPeriod, SdrQuotaCadence, SdrScopeFields } from "../schema/resumeSchema";

/** Last month a period covers, and how many months it spans (wider first on a tie). */
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"] as const;
const PERIOD_SHAPE: Record<string, { end: number; span: number }> = {
  fy: { end: 12, span: 12 },
  h2: { end: 12, span: 6 },
  h1: { end: 6, span: 6 },
  q4: { end: 12, span: 3 },
  q3: { end: 9, span: 3 },
  q2: { end: 6, span: 3 },
  q1: { end: 3, span: 3 },
};

/**
 * Chronological weight inside one year (higher = later). FY > H2 > Q4 > Dec > Nov > Oct > Q3 > … >
 * H1 > Q2 > … > Q1 > … > Jan. A custom label sorts after every standard period of its year.
 */
export function periodOrder(label: string): number {
  const key = label.trim().toLowerCase();
  const shape = PERIOD_SHAPE[key];
  if (shape) return shape.end * 100 + shape.span;
  const month = MONTHS.indexOf(key as (typeof MONTHS)[number]);
  if (month >= 0) return (month + 1) * 100 + 1;
  return -1;
}

/** Descending (most recent first): year, then period order. Stable for equal keys. */
export function sortQuotaPeriods<T extends Pick<QuotaPeriod, "year" | "periodLabel">>(periods: readonly T[]): T[] {
  return periods
    .map((p, i) => ({ p, i }))
    .sort(
      (a, b) =>
        Number(b.p.year) - Number(a.p.year) ||
        periodOrder(b.p.periodLabel) - periodOrder(a.p.periodLabel) ||
        a.i - b.i
    )
    .map((x) => x.p);
}

/**
 * A row is usable only with a 4-digit year (1990–2035) AND a period label. Half-typed rows stay in
 * the editor but never reach the header, Gate 1, LinkedIn or scripts: without both, a figure has no
 * period to be bound to.
 */
export function isCompleteQuotaPeriod(p: Pick<QuotaPeriod, "year" | "periodLabel">): boolean {
  const year = String(p.year ?? "").trim();
  return /^\d{4}$/.test(year) && Number(year) >= 1990 && Number(year) <= 2035 && String(p.periodLabel ?? "").trim().length > 0;
}

export const quotaPeriodKey = (p: Pick<QuotaPeriod, "year" | "periodLabel">): string =>
  `${p.year.trim()}|${p.periodLabel.trim().toLowerCase()}`;

/** "Q3 2025" — the exact period text used in the header, scripts and Gate 1 grammar. */
export const quotaPeriodText = (p: Pick<QuotaPeriod, "year" | "periodLabel">): string =>
  [p.periodLabel.trim(), p.year.trim()].filter(Boolean).join(" ");

export interface DuplicateQuotaPeriod {
  key: string;
  text: string;
  ids: string[];
}

/** Rows that repeat the same (year, period label) on one role, in first-seen order. */
export function findDuplicateQuotaPeriods(periods: readonly QuotaPeriod[]): DuplicateQuotaPeriod[] {
  const groups = new Map<string, DuplicateQuotaPeriod>();
  const seen = new Map<string, QuotaPeriod>();
  for (const p of periods) {
    const key = quotaPeriodKey(p);
    const first = seen.get(key);
    if (!first) {
      seen.set(key, p);
      continue;
    }
    const g = groups.get(key) ?? { key, text: quotaPeriodText(first), ids: [first.id] };
    g.ids.push(p.id);
    groups.set(key, g);
  }
  return [...groups.values()];
}

export const hasQuotaValue = (p: Pick<QuotaPeriod, "attainmentPct" | "pipelineSourced">): boolean =>
  p.attainmentPct !== null || p.pipelineSourced !== null;

export const cadenceWord = (c: SdrQuotaCadence): "Monthly" | "Quarterly" | "Annual" =>
  c === "MONTHLY" ? "Monthly" : c === "ANNUAL" ? "Annual" : "Quarterly";

export interface LegacyQuotaFigure {
  /** The user's own period label ("Q3"), or "" when none was entered. */
  periodLabel: string;
  attainmentPct: number | null;
  pipelineSourcedUsd: number | null;
}

export interface QuotaHistory {
  /** "periods" when `quotaPeriods` has rows, "legacy" when only the single-period fields hold a figure, else "none". */
  source: "periods" | "legacy" | "none";
  cadence: SdrQuotaCadence;
  /** COMPLETE rows (year + label), sorted most recent first. Empty unless source is "periods". */
  periods: QuotaPeriod[];
  /** Rows with a figure but no valid year/label: kept in the editor, ignored everywhere else. */
  incomplete: QuotaPeriod[];
  duplicates: DuplicateQuotaPeriod[];
  /** The legacy single-period figure (always read, so it is never lost), or null when blank. */
  legacy: LegacyQuotaFigure | null;
  /** True when BOTH structures hold a figure: the header uses the period rows and warns about the legacy one. */
  legacyShadowed: boolean;
}

/** Shared reader: `quotaPeriods` when present, else the legacy single-period fields. */
export function quotaPeriodsOf(sdr: SdrScopeFields): QuotaHistory {
  const all = sdr.quotaPeriods ?? [];
  const rows = all.filter(isCompleteQuotaPeriod);
  const legacy: LegacyQuotaFigure | null =
    sdr.sqoOrMeetingAttainmentPct !== null || sdr.pipelineSourcedUsd !== null || sdr.attainmentPeriodLabel.trim()
      ? {
          periodLabel: sdr.attainmentPeriodLabel.trim(),
          attainmentPct: sdr.sqoOrMeetingAttainmentPct,
          pipelineSourcedUsd: sdr.pipelineSourcedUsd,
        }
      : null;
  const populated = rows.filter(hasQuotaValue);
  const source = populated.length ? "periods" : legacy && (legacy.attainmentPct !== null || legacy.pipelineSourcedUsd !== null) ? "legacy" : "none";
  return {
    source,
    cadence: sdr.attainmentCadence,
    periods: source === "periods" ? sortQuotaPeriods(rows) : [],
    incomplete: all.filter((p) => !isCompleteQuotaPeriod(p) && hasQuotaValue(p)),
    duplicates: findDuplicateQuotaPeriods(rows),
    legacy,
    legacyShadowed: source === "periods" && !!legacy && legacy.attainmentPct !== null,
  };
}

/**
 * Row-level readers shared by SDR/BDR and Sales Development Manager period rows (the same atomic
 * year + label + attainment + pipeline row), so every layer counts them one way.
 */
export function belowQuotaRows(rows: readonly QuotaPeriod[] | undefined): QuotaPeriod[] {
  return sortQuotaPeriods((rows ?? []).filter(isCompleteQuotaPeriod)).filter((p) => p.attainmentPct !== null && p.attainmentPct < 100);
}

export function attainmentRows(rows: readonly QuotaPeriod[] | undefined): QuotaPeriod[] {
  return sortQuotaPeriods((rows ?? []).filter(isCompleteQuotaPeriod)).filter((p) => p.attainmentPct !== null);
}

/** Logged periods below 100% attainment, most recent first. Never dropped, rounded or hidden. */
export function belowQuotaPeriods(sdr: SdrScopeFields): QuotaPeriod[] {
  return belowQuotaRows(sdr.quotaPeriods);
}

/** Periods that carry an attainment %, most recent first. */
export function attainmentPeriods(sdr: SdrScopeFields): QuotaPeriod[] {
  return attainmentRows(sdr.quotaPeriods);
}

/** A multi-year SDR/BDR role that lists exactly one isolated period (credibility tip trigger). */
export function distinctQuotaYears(periods: readonly QuotaPeriod[]): number {
  return new Set(periods.filter(hasQuotaValue).map((p) => p.year)).size;
}

/**
 * Account Executive attainment rows with an OPTIONAL reporting period (Q1–Q4, H1, H2 or FY).
 *
 * A legacy row has only a fiscal/calendar year label ("FY25", "2025"). A row with `periodLabel`
 * Q1–Q4 / H1 / H2 reports part of that year, for candidates with under a year in the role. An
 * omitted period and an explicit "FY" are the same thing, and rows without a sub-year period
 * render, sort and verify exactly as before.
 *
 * Every row stays an atomic unit (year + period + attainment % + closed $ + quota $): the header,
 * tailoring Gate 1, LinkedIn Sync and the private brag book all read the same row, so a figure can
 * never move to another quarter or year.
 *
 * Import note: reads only TYPES from the schema (the schema imports the header formatter).
 */
import type { AeFiscalYearAttainment } from "../schema/resumeSchema";
import { periodOrder } from "./quotaPeriods.ts";

type AeRow = Pick<AeFiscalYearAttainment, "fiscalYear" | "periodLabel">;
type AeAmounts = Pick<AeFiscalYearAttainment, "attainmentPct" | "closedAmount" | "quotaAmount">;

/** Year of a free-text label: "FY25" -> 2025, "2024" -> 2024, "H2 FY24" -> 2024; null without digits. */
export function fiscalYearNumber(label: string): number | null {
  const m = [...label.matchAll(/(\d{4}|\d{2})(?!\d)/g)].pop();
  if (!m) return null;
  const n = Number(m[1]);
  return m[1].length === 2 ? 2000 + n : n;
}

/** The row's period; an omitted one is a full year. */
export const aePeriodOf = (row: Pick<AeRow, "periodLabel">): NonNullable<AeRow["periodLabel"]> => row.periodLabel ?? "FY";

/** True for a Q1–Q4 / H1 / H2 row (a part of a year). */
export const isSubYearAeRow = (row: Pick<AeRow, "periodLabel">): boolean => aePeriodOf(row) !== "FY";

/**
 * "Q3 2026" for a quarter/half row, the user's own year label ("FY25") for a full-year row. A year
 * box that already starts with the period ("Q3 2026") is not prefixed twice.
 */
export function aePeriodText(row: AeRow): string {
  const year = row.fiscalYear.trim();
  if (!isSubYearAeRow(row)) return year;
  const label = aePeriodOf(row);
  return new RegExp(`^${label}\\b`, "i").test(year) ? year : `${label} ${year}`;
}

/** A quarter/half needs a year it can be bound to; without one the figure has no period. */
export const hasAePeriodYear = (row: AeRow): boolean => !isSubYearAeRow(row) || fiscalYearNumber(row.fiscalYear) !== null;

/**
 * Identity of a row for duplicate detection. Full-year rows keep their historical identity (the
 * lower-cased year label); a quarter/half is identified by its numeric year + period, so "Q1 FY25"
 * and "Q1 2025" are the same period.
 */
export function aePeriodKey(row: AeRow): string {
  if (!isSubYearAeRow(row)) return `fy|${row.fiscalYear.trim().toLowerCase()}`;
  const year = fiscalYearNumber(row.fiscalYear);
  return `${year ?? row.fiscalYear.trim().toLowerCase()}|${aePeriodOf(row)}`;
}

/** Newest first: year, then FY > H2 > Q4 > Q3 > H1 > Q2 > Q1. Stable, so legacy rows keep their order. */
export function sortAeRows<T extends AeRow>(rows: readonly T[]): T[] {
  return rows
    .map((r, i) => ({ r, i }))
    .sort(
      (a, b) =>
        (fiscalYearNumber(b.r.fiscalYear) ?? -1) - (fiscalYearNumber(a.r.fiscalYear) ?? -1) ||
        periodOrder(aePeriodOf(b.r)) - periodOrder(aePeriodOf(a.r)) ||
        a.i - b.i
    )
    .map((x) => x.r);
}

export interface DuplicateAePeriod {
  key: string;
  text: string;
  count: number;
}

/**
 * Period identities listed more than once on one role, when at least one of the rows chose a
 * period. Duplicate legacy full-year labels (no period anywhere) are not reported here: they were
 * never flagged before and Gate 1 already refuses to verify them.
 */
export function findDuplicateAePeriods(rows: readonly AeRow[]): DuplicateAePeriod[] {
  const groups = new Map<string, { text: string; count: number; chosen: boolean }>();
  for (const r of rows) {
    if (!r.fiscalYear.trim()) continue;
    const key = aePeriodKey(r);
    const g = groups.get(key) ?? { text: aePeriodText(r), count: 0, chosen: false };
    g.count += 1;
    g.chosen = g.chosen || r.periodLabel !== undefined;
    groups.set(key, g);
  }
  return [...groups.entries()].filter(([, g]) => g.count > 1 && g.chosen).map(([key, g]) => ({ key, text: g.text, count: g.count }));
}

/** Stated attainment %, or the % the row's own closed/quota dollars imply (rounded as the header does). */
export function aeEffectivePct(row: AeAmounts): number | null {
  if (row.attainmentPct !== null) return row.attainmentPct;
  return row.closedAmount !== null && row.quotaAmount !== null && row.quotaAmount > 0 ? Math.round((row.closedAmount / row.quotaAmount) * 100) : null;
}

/** Usable rows (a year label; a quarter/half also needs a numeric year) with a figure, newest first. */
export function aeAttainmentRows<T extends AeRow & AeAmounts>(rows: readonly T[]): T[] {
  return sortAeRows(rows.filter((r) => r.fiscalYear.trim() && hasAePeriodYear(r) && aeEffectivePct(r) !== null));
}

"use client";

import React from "react";
import {
  QUOTA_PERIOD_PRESETS,
  emptySdmScope,
  type QuotaPeriod,
  type ScopeHeader,
} from "../../lib/schema/resumeSchema";
import { findDuplicateQuotaPeriods, isCompleteQuotaPeriod, quotaPeriodKey } from "../../lib/resume/quotaPeriods";

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

export interface SdmQuotaPeriodsProps {
  roleId: string;
  rows: QuotaPeriod[];
  /** Functional update of the role's scope header, so concurrent edits never overwrite each other. */
  onPatch: (patch: (scope: ScopeHeader) => ScopeHeader) => void;
}

const inputClass =
  "mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900";

/**
 * Repeatable Sales Development Manager team attainment history: period + year + team attainment +
 * per-period team pipeline. Optional, never pre-filled, and it sits beside the single overall Team
 * Quota Attainment field instead of replacing it (so a saved draft keeps every figure it had).
 */
export function SdmQuotaPeriods({ roleId, rows, onPatch }: SdmQuotaPeriodsProps) {
  const duplicateKeys = new Set(findDuplicateQuotaPeriods(rows.filter(isCompleteQuotaPeriod)).map((d) => d.key));

  const setRows = (next: (current: QuotaPeriod[]) => QuotaPeriod[]) =>
    onPatch((s) => ({ ...s, sdm: { ...(s.sdm ?? emptySdmScope()), quotaPeriods: next(s.sdm?.quotaPeriods ?? []) } }));
  const patchRow = (id: string, patch: Partial<QuotaPeriod>) => setRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const addRow = () =>
    setRows((cur) => [
      ...cur,
      { id: `sdmqp-${Date.now()}-${cur.length}`, year: "", periodLabel: "", attainmentPct: null, pipelineSourced: null },
    ]);

  return (
    <div
      id={`sdm-quota-periods-${roleId}`}
      data-testid={`sdm-quota-periods-${roleId}`}
      className="rounded-md border border-slate-200 bg-white p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <h5 className="text-xs font-bold text-slate-800">Team Attainment Periods (optional)</h5>
          <p className="text-[11px] text-slate-500">
            Under 1 year in this role, or showing the team ramp quarter over quarter? Log Q1–Q4 (or H1/H2, FY, individual months) + Year
            alongside or instead of one overall Team Quota Attainment.
          </p>
        </div>
        <button
          type="button"
          id={`add-sdm-quota-period-${roleId}`}
          data-testid={`add-sdm-quota-period-${roleId}`}
          onClick={addRow}
          className="shrink-0 whitespace-nowrap rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
        >
          + Add Quota Period
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="mt-2 rounded border border-dashed border-slate-300 bg-white p-2.5 text-xs text-slate-500">
          No team attainment periods yet. Click &ldquo;+ Add Quota Period&rdquo; to log a verified period with its year.
        </p>
      ) : (
        <div className="mt-2 space-y-2">
          {rows.map((row, i) => {
            const complete = isCompleteQuotaPeriod(row);
            const duplicate = complete && duplicateKeys.has(quotaPeriodKey(row));
            const labelIsPreset = (QUOTA_PERIOD_PRESETS as readonly string[]).includes(row.periodLabel);
            const yearInvalid = row.year.trim() !== "" && !/^\d{4}$/.test(row.year.trim());
            return (
              <div key={row.id} className="min-w-0">
                <div
                  data-testid={`sdm-quota-period-row-${roleId}-${i}`}
                  className="grid grid-cols-2 items-end gap-2 rounded border border-slate-200 bg-slate-50/60 p-2 sm:grid-cols-5"
                >
                  <label className="block min-w-0 text-[11px] font-medium text-slate-700">
                    Period Label
                    <select
                      id={`sdm-quota-period-label-${row.id}`}
                      value={row.periodLabel}
                      onChange={(e) => patchRow(row.id, { periodLabel: e.target.value })}
                      className={inputClass}
                    >
                      <option value="">Select period</option>
                      {QUOTA_PERIOD_PRESETS.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                      {row.periodLabel && !labelIsPreset && <option value={row.periodLabel}>{row.periodLabel}</option>}
                    </select>
                  </label>
                  <label className="block min-w-0 text-[11px] font-medium text-slate-700">
                    Year
                    <input
                      id={`sdm-quota-period-year-${row.id}`}
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      value={row.year}
                      onChange={(e) => patchRow(row.id, { year: e.target.value.replace(/[^\d]/g, "") })}
                      placeholder="YYYY"
                      className={inputClass}
                    />
                  </label>
                  <label className="block min-w-0 text-[11px] font-medium text-slate-700">
                    Team Attainment (%)
                    <input
                      id={`sdm-quota-period-pct-${row.id}`}
                      type="number"
                      min={0}
                      step="any"
                      value={row.attainmentPct ?? ""}
                      onChange={(e) => patchRow(row.id, { attainmentPct: parseOptionalNumber(e.target.value) })}
                      placeholder="Verified %"
                      className={inputClass}
                    />
                  </label>
                  <label className="block min-w-0 text-[11px] font-medium text-slate-700">
                    Team Pipeline ($)
                    <input
                      id={`sdm-quota-period-pipeline-${row.id}`}
                      type="number"
                      min={0}
                      step="any"
                      value={row.pipelineSourced ?? ""}
                      onChange={(e) => patchRow(row.id, { pipelineSourced: parseOptionalNumber(e.target.value) })}
                      placeholder="Verified $"
                      className={inputClass}
                    />
                  </label>
                  <div className="col-span-2 min-w-0 sm:col-span-1">
                    <button
                      type="button"
                      data-testid={`sdm-quota-period-remove-${roleId}-${i}`}
                      onClick={() => setRows((cur) => cur.filter((r) => r.id !== row.id))}
                      className="w-full whitespace-nowrap rounded border border-rose-300 bg-white px-2 py-1.5 text-[11px] font-medium text-rose-800 hover:bg-rose-50"
                    >
                      Remove
                    </button>
                  </div>
                </div>
                {yearInvalid && (
                  <p role="note" className="mt-1 text-[11px] text-amber-900">
                    Enter a 4-digit year between 1990 and 2035.
                  </p>
                )}
                {!complete && !yearInvalid && (row.attainmentPct !== null || row.pipelineSourced !== null) && (
                  <p role="note" data-testid={`sdm-quota-period-incomplete-${roleId}-${i}`} className="mt-1 text-[11px] text-amber-900">
                    Pick a period and enter its year: this row stays out of the preview header, and downloads ask you to fix it, until both are set.
                  </p>
                )}
                {duplicate && (
                  <p
                    role="note"
                    data-testid={`sdm-quota-period-duplicate-${roleId}-${i}`}
                    className="mt-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-950"
                  >
                    Duplicate period: {row.periodLabel} {row.year} is listed more than once on this role. Keep one row per period.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

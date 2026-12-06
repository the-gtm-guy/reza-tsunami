"use client";

import React from "react";
import {
  QUOTA_PERIOD_PRESETS,
  type QuotaPeriod,
  type SdrScopeFields,
} from "../../lib/schema/resumeSchema";
import { isCompleteQuotaPeriod, quotaPeriodKey, quotaPeriodsOf } from "../../lib/resume/quotaPeriods";

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

export interface SdrQuotaPeriodsProps {
  roleId: string;
  sdr: SdrScopeFields;
  /** Receives an updater for the role's SDR scorecard; the parent applies it to the resume. */
  onChange: (updater: (sdr: SdrScopeFields) => SdrScopeFields) => void;
}

const inputClass =
  "mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900";

/**
 * Repeatable SDR/BDR quota history: period label + year + attainment + per-period pipeline.
 * Nothing is pre-filled (a new row has no period, no year and no numbers). A saved single-period
 * draft stays visible and editable above; adding rows never deletes it.
 */
export function SdrQuotaPeriods({ roleId, sdr, onChange }: SdrQuotaPeriodsProps) {
  const rows = sdr.quotaPeriods ?? [];
  const history = quotaPeriodsOf(sdr);
  const duplicateKeys = new Set(history.duplicates.map((d) => d.key));
  const hasLegacyFigure = sdr.sqoOrMeetingAttainmentPct !== null;
  const legacyLabelIsPreset = (QUOTA_PERIOD_PRESETS as readonly string[]).includes(sdr.attainmentPeriodLabel.trim());

  const setRows = (next: QuotaPeriod[]) => onChange((curr) => ({ ...curr, quotaPeriods: next }));
  const patchRow = (id: string, patch: Partial<QuotaPeriod>) =>
    setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const addRow = () =>
    setRows([
      ...rows,
      { id: `qp-${Date.now()}-${rows.length}`, year: "", periodLabel: "", attainmentPct: null, pipelineSourced: null },
    ]);

  const moveLegacyIntoRow = () =>
    onChange((curr) => ({
      ...curr,
      quotaPeriods: [
        ...(curr.quotaPeriods ?? []),
        {
          id: `qp-${Date.now()}-legacy`,
          year: "",
          periodLabel: legacyLabelIsPreset ? curr.attainmentPeriodLabel.trim() : "",
          attainmentPct: curr.sqoOrMeetingAttainmentPct,
          pipelineSourced: null,
        },
      ],
      sqoOrMeetingAttainmentPct: null,
      attainmentPeriodLabel: legacyLabelIsPreset ? "" : curr.attainmentPeriodLabel,
    }));

  return (
    <div
      id={`sdr-quota-periods-${roleId}`}
      data-testid={`sdr-quota-periods-${roleId}`}
      className="rounded-md border border-slate-200 bg-white p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <h5 className="text-xs font-bold text-slate-800">Quota Periods (optional)</h5>
          <p className="text-[11px] text-slate-500">
            Carried a monthly quota? Keep Cadence on Monthly and log Q1–Q4 + Year (or individual months) to show
            sustained attainment.
          </p>
        </div>
        <button
          type="button"
          id={`add-quota-period-${roleId}`}
          data-testid={`add-quota-period-${roleId}`}
          onClick={addRow}
          className="shrink-0 whitespace-nowrap rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
        >
          + Add Quota Period
        </button>
      </div>

      {hasLegacyFigure && (
        <div
          data-testid={`quota-legacy-note-${roleId}`}
          className="mt-2 flex flex-wrap items-center gap-2 rounded border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] text-sky-950"
        >
          <span className="min-w-0 flex-1 basis-56">
            Your saved single-period figure ({sdr.sqoOrMeetingAttainmentPct}%
            {sdr.attainmentPeriodLabel.trim() ? `, ${sdr.attainmentPeriodLabel.trim()}` : ""}) is kept.
            {rows.length > 0
              ? " It is not shown in the header while period rows are listed."
              : " Adding a period row never removes it."}
          </span>
          <button
            type="button"
            data-testid={`quota-move-legacy-${roleId}`}
            onClick={moveLegacyIntoRow}
            className="shrink-0 whitespace-nowrap rounded border border-sky-300 bg-white px-2 py-1 text-[11px] font-medium text-sky-900 hover:bg-sky-100"
          >
            Move into a period row
          </button>
        </div>
      )}

      {rows.length === 0 ? (
        <p className="mt-2 rounded border border-dashed border-slate-300 bg-white p-2.5 text-xs text-slate-500">
          No quota periods yet. Click &ldquo;+ Add Quota Period&rdquo; to log a verified period with its year.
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
                  data-testid={`quota-period-row-${roleId}-${i}`}
                  className="grid grid-cols-2 items-end gap-2 rounded border border-slate-200 bg-slate-50/60 p-2 sm:grid-cols-5"
                >
                  <label className="block min-w-0 text-[11px] font-medium text-slate-700">
                    Period Label
                    <select
                      id={`quota-period-label-${row.id}`}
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
                      id={`quota-period-year-${row.id}`}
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
                    Attainment (%)
                    <input
                      id={`quota-period-pct-${row.id}`}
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
                    Pipeline Sourced ($)
                    <input
                      id={`quota-period-pipeline-${row.id}`}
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
                      data-testid={`quota-period-remove-${roleId}-${i}`}
                      onClick={() => setRows(rows.filter((r) => r.id !== row.id))}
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
                  <p role="note" data-testid={`quota-period-incomplete-${roleId}-${i}`} className="mt-1 text-[11px] text-amber-900">
                    Pick a period and enter its year: this row stays out of the preview header, and downloads ask you to fix it, until both are set.
                  </p>
                )}
                {duplicate && (
                  <p
                    role="note"
                    data-testid={`quota-period-duplicate-${roleId}-${i}`}
                    className="mt-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-950"
                  >
                    Duplicate period: {row.periodLabel} {row.year} is listed more than once on this role. Keep one row
                    per period.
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

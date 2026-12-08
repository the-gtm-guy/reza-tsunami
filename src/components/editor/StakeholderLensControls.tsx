"use client";

import React, { useState } from "react";
import type { ResumeData, StakeholderLens, WorkExperienceEntry } from "../../lib/schema/resumeSchema";
import {
  CROSS_STAKEHOLDER_PLACEMENT_MATRIX,
  STAKEHOLDER_DROPDOWN_ORDER,
  STAKEHOLDER_META,
  addStakeholderLens,
  evaluateStakeholderCoverage,
  isCrossStakeholderActive,
  normalizeActiveStakeholders,
  removeStakeholderLens,
  type StakeholderFieldHighlight,
} from "../../lib/resume/stakeholders";

/** Wrapper highlight tint around a field when an active stakeholder ranks it (#1 strongest). */
export function stakeholderFieldWrapperClass(highlight?: StakeholderFieldHighlight): string {
  if (!highlight) return "";
  if (highlight.highestRank === 1) {
    return "rounded-lg border border-indigo-300 bg-indigo-50/50 p-2.5 ring-1 ring-indigo-200/80";
  }
  if (highlight.highestRank <= 3) {
    return "rounded-lg border border-sky-200 bg-sky-50/40 p-2.5";
  }
  return "rounded-lg border border-slate-300 bg-slate-100/60 p-2.5";
}

/** Inline priority badge rendered right beside a highlighted field label. */
export function StakeholderFieldBadge({
  highlight,
}: {
  highlight?: StakeholderFieldHighlight;
}) {
  if (!highlight) return null;
  const tone =
    highlight.highestRank === 1
      ? "border-indigo-300 bg-indigo-100 text-indigo-950"
      : highlight.highestRank <= 3
        ? "border-sky-300 bg-sky-100 text-sky-950"
        : "border-slate-300 bg-white text-slate-800";
  return (
    <span
      data-stakeholder-badge={highlight.fieldKey}
      data-stakeholder-rank={String(highlight.highestRank)}
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${tone}`}
    >
      {highlight.primaryBadgeLabel}
    </span>
  );
}

/** Updates `resume.activeStakeholders` cleanly, omitting the key when empty for clean serialization. */
export function setResumeStakeholders(
  resume: ResumeData,
  nextLenses: StakeholderLens[]
): ResumeData {
  const clean = normalizeActiveStakeholders(nextLenses);
  if (clean.length === 0) {
    const { activeStakeholders: _removed, ...rest } = resume;
    void _removed;
    return rest;
  }
  return { ...resume, activeStakeholders: clean };
}

/** Updates `resume.includePerformanceSnapshot`, omitting the key when false. */
export function setResumePerformanceSnapshot(
  resume: ResumeData,
  enabled: boolean
): ResumeData {
  if (!enabled) {
    const { includePerformanceSnapshot: _removed, ...rest } = resume;
    void _removed;
    return rest;
  }
  return { ...resume, includePerformanceSnapshot: true };
}

function StakeholderOptionMenu({
  activeLenses,
  onSelect,
  testIdPrefix,
}: {
  activeLenses: StakeholderLens[];
  onSelect: (lens: StakeholderLens) => void;
  testIdPrefix: string;
}) {
  return (
    <div
      role="menu"
      aria-label="Select hiring stakeholder lens"
      data-testid={`${testIdPrefix}-menu`}
      className="mt-2.5 grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 sm:grid-cols-2"
    >
      {STAKEHOLDER_DROPDOWN_ORDER.map((lens) => {
        const meta = STAKEHOLDER_META[lens];
        const isSelected = activeLenses.includes(lens);
        return (
          <div
            key={lens}
            className={`flex min-w-0 flex-col justify-between gap-1.5 rounded-lg border p-2.5 ${
              isSelected
                ? "border-indigo-400 bg-indigo-50/70"
                : "border-slate-200 bg-white"
            }`}
          >
            <div className="min-w-0">
              <p className="min-w-0 break-words text-xs font-bold text-slate-900">
                {meta.label}
              </p>
              <p className="mt-0.5 min-w-0 break-words text-[11px] leading-snug text-slate-600">
                {meta.goal}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="min-w-0 break-words text-[10px] font-medium text-slate-500">
                #1: {meta.signals[0].title.slice(0, 44)}
                {meta.signals[0].title.length > 44 ? "…" : ""}
              </span>
              <button
                type="button"
                role="menuitem"
                data-testid={`${testIdPrefix}-option-${lens}`}
                onClick={() => onSelect(lens)}
                className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                  isSelected
                    ? "bg-indigo-900 text-white hover:bg-indigo-800"
                    : "border border-slate-300 bg-slate-900 text-white hover:bg-slate-800"
                }`}
              >
                {isSelected ? "Selected ✓" : "Select lens"}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export interface StakeholderLensBarProps {
  resume: ResumeData;
  onChange: (next: ResumeData) => void;
}

/**
 * Top-of-Tab-1 Stakeholder Lens selector, active removable chips, 2-line Performance Snapshot
 * toggle, and collapsible Resume vs. LinkedIn Placement Matrix guide.
 */
export function StakeholderLensBar({ resume, onChange }: StakeholderLensBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const active = normalizeActiveStakeholders(resume.activeStakeholders);
  const crossActive = isCrossStakeholderActive(active);
  const snapshotOn = resume.includePerformanceSnapshot === true;

  const handleSelect = (lens: StakeholderLens) => {
    const next = addStakeholderLens(active, lens);
    onChange(setResumeStakeholders(resume, next));
    setMenuOpen(false);
  };

  const handleRemove = (lens: StakeholderLens) => {
    onChange(setResumeStakeholders(resume, removeStakeholderLens(active, lens)));
  };

  return (
    <section
      aria-labelledby="stakeholder-lens-heading"
      data-testid="stakeholder-lens-bar"
      className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <span className="text-xs font-semibold text-indigo-700">
            Hiring Audience Proof Matrix (#1–#5 Signals)
          </span>
          <h3
            id="stakeholder-lens-heading"
            className="mt-0.5 text-base font-bold text-slate-900"
          >
            Stakeholder Lens &amp; Priority Signals
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">
            Highlight what Recruiters, VP Sales / CROs, and SDR Managers scan first—starting with
            every stakeholder&apos;s #1 proof signal—and jump straight to any missing metric.
          </p>
        </div>

        <button
          type="button"
          aria-expanded={menuOpen}
          data-testid="add-stakeholder-btn"
          onClick={() => setMenuOpen((v) => !v)}
          className="shrink-0 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-slate-800"
        >
          + Add Stakeholder
        </button>
      </div>

      {menuOpen && (
        <StakeholderOptionMenu
          activeLenses={active}
          onSelect={handleSelect}
          testIdPrefix="stakeholder"
        />
      )}

      {/* Active removable stakeholder chips */}
      <div
        data-testid="active-stakeholder-chips"
        className="mt-3 flex min-w-0 flex-wrap items-center gap-1.5"
      >
        {active.length === 0 ? (
          <span className="text-xs text-slate-500">
            No stakeholder lens active yet. Click &ldquo;+ Add Stakeholder&rdquo; to highlight #1–#5
            proof fields across your roles.
          </span>
        ) : (
          <>
            {active.map((lens) => {
              const meta = STAKEHOLDER_META[lens];
              return (
                <span
                  key={lens}
                  data-testid={`stakeholder-chip-${lens}`}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-indigo-300 bg-indigo-50 py-1 pl-3 pr-1.5 text-xs font-semibold text-indigo-950"
                >
                  {meta.chipLabel}
                  <button
                    type="button"
                    data-testid={`remove-stakeholder-${lens}`}
                    aria-label={`Remove ${meta.chipLabel}`}
                    onClick={() => handleRemove(lens)}
                    className="shrink-0 whitespace-nowrap rounded-full px-1.5 py-0.5 text-xs leading-none text-indigo-700 hover:bg-indigo-200 hover:text-indigo-950"
                  >
                    ×
                  </button>
                </span>
              );
            })}
            {crossActive && !active.includes("CROSS_STAKEHOLDER") && (
              <span
                data-testid="cross-stakeholder-unified-pill"
                className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-900"
              >
                Unified All-3 #1 Signals active
              </span>
            )}
            {active.length > 1 && (
              <button
                type="button"
                data-testid="clear-stakeholders-btn"
                onClick={() => onChange(setResumeStakeholders(resume, []))}
                className="shrink-0 whitespace-nowrap rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                Clear lenses
              </button>
            )}
          </>
        )}
      </div>

      {/* Optional 2-line ATS-safe Performance Snapshot toggle */}
      <label
        data-testid="performance-snapshot-toggle"
        className="mt-3 flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-800"
      >
        <input
          type="checkbox"
          checked={snapshotOn}
          onChange={(e) => onChange(setResumePerformanceSnapshot(resume, e.target.checked))}
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300"
        />
        <span className="min-w-0">
          <strong className="font-semibold text-slate-900">
            Include 2-line Performance Snapshot under Summary
          </strong>
          <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-600">
            Renders up to 2 single-column plain-text lines directly below your Summary across all 4
            templates, live preview, .docx, and .pdf—built strictly from verified attainment, rank,
            pipeline/ARR (masked automatically when Mask Raw Dollar Quotas is on), show rate, and AE
            acceptance.
          </span>
        </span>
      </label>

      {/* Collapsible Resume vs. LinkedIn Placement Guide */}
      {active.length > 0 && (
        <details
          data-testid="placement-matrix-drawer"
          className="mt-3 rounded-lg border border-indigo-200 bg-indigo-50/30 p-3"
        >
          <summary className="cursor-pointer text-xs font-semibold text-indigo-950">
            Resume vs. LinkedIn Placement Guide (Cross-Stakeholder Priority Matrix)
          </summary>
          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">
            How each verified proof point maps across your ATS resume and public LinkedIn copy
            without copy-pasting bullets or leaking masked dollar figures:
          </p>
          <div className="mt-2.5 grid grid-cols-1 gap-2.5 lg:grid-cols-2">
            {CROSS_STAKEHOLDER_PLACEMENT_MATRIX.map((row) => (
              <div
                key={row.id}
                data-testid={`placement-row-${row.id}`}
                className="min-w-0 rounded-lg border border-slate-200 bg-white p-2.5 text-xs"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="shrink-0 whitespace-nowrap rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-bold text-white">
                    #{row.priorityRank}
                  </span>
                  {row.stakeholderBadges.map((b) => (
                    <span
                      key={b}
                      className="shrink-0 whitespace-nowrap rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-900"
                    >
                      {b}
                    </span>
                  ))}
                </div>
                <p className="mt-1.5 min-w-0 break-words font-bold text-slate-900">
                  {row.proofPoint}
                </p>
                <p className="mt-1 min-w-0 break-words text-[11px] text-slate-700">
                  <strong className="text-slate-900">Resume:</strong> {row.resumePlacement}
                </p>
                <p className="mt-0.5 min-w-0 break-words text-[11px] text-slate-700">
                  <strong className="text-slate-900">LinkedIn:</strong> {row.linkedinPlacement}
                </p>
                <p className="mt-0.5 min-w-0 break-words text-[10px] text-slate-500">
                  Masking: {row.maskingRule}
                </p>
              </div>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}

export interface RoleStakeholderChecklistProps {
  resume: ResumeData;
  entry: WorkExperienceEntry;
  onChange: (next: ResumeData) => void;
  onJumpToField: (elementId: string) => void;
}

/**
 * Per-role mirrored quick status bar + collapsible `#1 -> #5` Stakeholder Priority Checklist
 * with 1-click jump buttons to focus missing or verified proof fields.
 */
export function RoleStakeholderChecklist({
  resume,
  entry,
  onChange,
  onJumpToField,
}: RoleStakeholderChecklistProps) {
  const [quickOpen, setQuickOpen] = useState(false);
  const active = normalizeActiveStakeholders(resume.activeStakeholders);
  const report = evaluateStakeholderCoverage(resume, entry.id, active);

  const handleSelect = (lens: StakeholderLens) => {
    onChange(setResumeStakeholders(resume, addStakeholderLens(active, lens)));
    setQuickOpen(false);
  };

  return (
    <div
      data-testid={`role-stakeholder-bar-${entry.id}`}
      className="mt-3 min-w-0 rounded-lg border border-slate-200 bg-slate-50/70 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-slate-700">Stakeholder Lens:</span>
          {active.length === 0 ? (
            <span className="text-[11px] text-slate-500">
              Add a stakeholder to check #1–#5 proof coverage on this role
            </span>
          ) : (
            <>
              {active.map((lens) => (
                <span
                  key={lens}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-indigo-300 bg-white py-0.5 pl-2.5 pr-1 text-[11px] font-semibold text-indigo-950"
                >
                  {STAKEHOLDER_META[lens].chipLabel}
                  <button
                    type="button"
                    aria-label={`Remove ${STAKEHOLDER_META[lens].chipLabel}`}
                    onClick={() =>
                      onChange(setResumeStakeholders(resume, removeStakeholderLens(active, lens)))
                    }
                    className="shrink-0 whitespace-nowrap rounded-full px-1 text-[11px] leading-none text-indigo-700 hover:bg-indigo-100"
                  >
                    ×
                  </button>
                </span>
              ))}
              <span
                data-testid={`stakeholder-coverage-summary-${entry.id}`}
                className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                  report.missingCount === 0
                    ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                    : "border-amber-300 bg-amber-50 text-amber-900"
                }`}
              >
                {report.filledCount}/{report.totalCount} Signals Verified
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          aria-expanded={quickOpen}
          data-testid={`role-add-stakeholder-${entry.id}`}
          onClick={() => setQuickOpen((v) => !v)}
          className="shrink-0 whitespace-nowrap rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
        >
          + Add Stakeholder
        </button>
      </div>

      {quickOpen && (
        <StakeholderOptionMenu
          activeLenses={active}
          onSelect={handleSelect}
          testIdPrefix={`role-stakeholder-${entry.id}`}
        />
      )}

      {report.items.length > 0 && (
        <details
          open
          data-testid={`stakeholder-checklist-${entry.id}`}
          className="mt-2.5 border-t border-slate-200 pt-2.5"
        >
          <summary className="cursor-pointer text-xs font-semibold text-slate-800">
            Stakeholder Priority Checklist (#1 → #5)
          </summary>
          <ol className="mt-2 space-y-1.5">
            {report.items.map((item) => (
              <li
                key={item.id}
                data-testid={`stakeholder-signal-${entry.id}-${item.id}`}
                data-signal-rank={String(item.rank)}
                data-signal-status={item.status}
                className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs"
              >
                <div className="min-w-0 flex-1 basis-52">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="shrink-0 whitespace-nowrap rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      #{item.rank}
                    </span>
                    <span className="shrink-0 whitespace-nowrap rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-900">
                      {item.audienceBadge}
                    </span>
                    <span
                      className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        item.filled
                          ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                          : "border-amber-300 bg-amber-50 text-amber-900"
                      }`}
                    >
                      {item.filled ? "Verified ✓" : "Add proof"}
                    </span>
                  </div>
                  <p className="mt-1 min-w-0 break-words font-semibold text-slate-900">
                    {item.title}
                  </p>
                  <p className="mt-0.5 min-w-0 break-words text-[11px] text-slate-600">
                    {item.detail}
                  </p>
                </div>

                <button
                  type="button"
                  data-testid={`stakeholder-jump-${entry.id}-${item.id}`}
                  onClick={() => onJumpToField(item.focusId)}
                  className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                    item.filled
                      ? "border border-slate-300 bg-white text-slate-800 hover:bg-slate-100"
                      : "bg-slate-900 text-white hover:bg-slate-800"
                  }`}
                >
                  {item.filled ? "Review field" : "Add proof →"}
                </button>
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

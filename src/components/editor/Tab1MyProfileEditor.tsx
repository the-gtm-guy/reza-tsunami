"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AE_METHODOLOGIES,
  AE_PERIOD_LABELS,
  CS_SCALABLE_SYSTEMS,
  GENERAL_KPI_UNIT_SUGGESTIONS,
  RESUME_BULLET_FRAMEWORKS,
  ROLE_TRACKS,
  createEmptyWorkExperience,
  formatScopeHeaderLines,
  type AeMethodology,
  type CsScalableSystem,
  type ResumeBullet,
  type ResumeBulletFramework,
  type ResumeData,
  type RoleTrack,
  type SdrStackTag,
  type WorkExperienceEntry,
} from "../../lib/schema/resumeSchema";
import { MAX_BULLET_WORDS, countBulletWords } from "../../lib/resume/bulletLength.ts";
import { buildScopeHeader } from "../../lib/resume/scopeHeader";
import { runCommercialGuardrailScan } from "../../lib/guardrails/commercialScanner";
import { preflightResume } from "../../lib/export/preflight";
import { confirmRoleDates, patchRoleDates } from "../../lib/resume/dates";
import type { ImportedDateWarning } from "../../lib/import/resumeParser";
import { CommercialGuardrailPanel } from "./CommercialGuardrailPanel";
import { ResumeImportCard } from "./ResumeImportCard";
import { NewTrackScorecardFields, isNewTrack } from "./NewTrackScorecardFields";
import { RoleToolPicker } from "./RoleToolPicker";
import { SdrQuotaPeriods } from "./SdrQuotaPeriods";
import { aePeriodKey, aePeriodText, findDuplicateAePeriods, hasAePeriodYear } from "../../lib/resume/aePeriods";
import { addRoleToResume } from "../../lib/resume/newRole";
import {
  LAST_ROLE_TITLE,
  canRemoveRole,
  isRoleUntouched,
  removeRole,
  restoreRole,
  splitRoleKeys,
  type RemovedRole,
} from "../../lib/resume/roleRemoval";
import { TargetToolSelector } from "./TargetToolSelector";
import type { TargetCompanyProfile } from "../../lib/target/schema";
import { addSkillEntry, removeSkillEntry } from "../../lib/resume/toolSync";
import {
  ROLE_TRACK_META,
  SDR_MOTION_TAGS,
  retargetResume,
  scorecardSuggestionFor,
  setRoleScorecard,
} from "../../lib/resume/roleTracks";
import { bridgeLabel } from "../../lib/resume/pivot";
import {
  getStakeholderFieldHighlights,
  normalizeActiveStakeholders,
} from "../../lib/resume/stakeholders";
import {
  RoleStakeholderChecklist,
  StakeholderFieldBadge,
  StakeholderLensBar,
  stakeholderFieldWrapperClass,
} from "./StakeholderLensControls";
import { StakeholderProofFields } from "./StakeholderProofFields";

// Role track labels, badges and descriptions live in lib/resume/roleTracks.ts (ROLE_TRACK_META)
// so the editor, tailoring, LinkedIn sync and STAR prep name all 8 tracks identically.

export interface Tab1MyProfileEditorProps {
  value: ResumeData;
  onChange: (updated: ResumeData) => void;
  /** Analyzed target (Tab 2): ranks the verified tools in the Skills section against the job. */
  targetProfile?: TargetCompanyProfile | null;
}

/**
 * Parses an optional numeric input strictly without fabricating fallback numbers.
 * Empty string always maps to `null`.
 */
function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

function toggleArrayItem<T extends string>(list: T[], item: T): T[] {
  return list.includes(item)
    ? list.filter((entry) => entry !== item)
    : [...list, item];
}

export function Tab1MyProfileEditor({
  value,
  onChange,
  targetProfile = null,
}: Tab1MyProfileEditorProps) {
  const [skillDraft, setSkillDraft] = useState("");
  const [skillError, setSkillError] = useState("");
  const [openStarVaultIds, setOpenStarVaultIds] = useState<
    Record<string, boolean>
  >({});
  const [metricDrafts, setMetricDrafts] = useState<Record<string, string>>({});
  const [importedDateWarnings, setImportedDateWarnings] = useState<
    Record<string, ImportedDateWarning>
  >({});
  // Title -> scorecard chips the user declined, keyed by role id + title + suggested track.
  const [dismissedSuggestions, setDismissedSuggestions] = useState<Record<string, boolean>>({});
  // Role removal: which populated role is awaiting "Confirm remove", and the last removal (kept
  // with the exact resume object it produced, so any later edit anywhere hides the Undo bar).
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [lastRemoval, setLastRemoval] = useState<{
    removed: RemovedRole;
    after: ResumeData;
    ui: {
      star: Record<string, boolean>;
      metrics: Record<string, string>;
      dates: Record<string, ImportedDateWarning>;
      dismissed: Record<string, boolean>;
    };
  } | null>(null);
  const removeButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const undoButtonRef = useRef<HTMLButtonElement | null>(null);

  const activeLenses = useMemo(
    () => normalizeActiveStakeholders(value.activeStakeholders),
    [value.activeStakeholders]
  );
  const fieldHighlights = useMemo(
    () => getStakeholderFieldHighlights(activeLenses),
    [activeLenses]
  );

  // Real-time deterministic Fast-Pass Guardrail Scan (<2ms)
  const scanResult = useMemo(
    () =>
      runCommercialGuardrailScan({
        roleTrack: value.roleTrack,
        workExperience: value.workExperience,
        activeStakeholders: value.activeStakeholders,
      }),
    [value.roleTrack, value.workExperience, value.activeStakeholders]
  );

  // Same gate the export routes enforce, run live so drafts stay editable but their blockers
  // (unresolved [..] scaffolds, STAR openers, mask leaks, unconfirmed dates) are visible inline.
  const preflight = useMemo(() => preflightResume(value), [value]);

  const updateExperience = (
    experienceId: string,
    updater: (exp: WorkExperienceEntry) => WorkExperienceEntry
  ) => {
    onChange({
      ...value,
      workExperience: value.workExperience.map((exp) =>
        exp.id === experienceId ? updater(exp) : exp
      ),
    });
  };

  const handleAddAeFiscalYear = (experienceId: string) => {
    updateExperience(experienceId, (exp) => ({
      ...exp,
      scopeHeader: {
        ...exp.scopeHeader,
        ae: {
          ...exp.scopeHeader.ae,
          multiYearAttainment: [
            ...exp.scopeHeader.ae.multiYearAttainment,
            {
              fiscalYear: "",
              attainmentPct: null,
              closedAmount: null,
              quotaAmount: null,
            },
          ],
        },
      },
    }));
  };

  const handleFocusField = (elementId: string) => {
    if (typeof document === "undefined") return;
    const el = document.getElementById(elementId);
    if (el) {
      let ancestor: HTMLElement | null = el.parentElement;
      while (ancestor) {
        if (ancestor.tagName === "DETAILS" && !(ancestor as HTMLDetailsElement).open) {
          (ancestor as HTMLDetailsElement).open = true;
        }
        ancestor = ancestor.parentElement;
      }
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.focus();
    }
  };

  const handleInsertBulletScaffold = (
    experienceId: string,
    bulletIndex: number,
    scaffold: string
  ) => {
    updateExperience(experienceId, (exp) => ({
      ...exp,
      bullets: exp.bullets.map((b, idx) =>
        idx === bulletIndex
          ? {
              ...b,
              rawText: b.rawText || b.finalBullet,
              finalBullet: scaffold,
            }
          : b
      ),
    }));
  };

  const handleAddExperience = () => {
    // A new role starts on the Target Role Track's scorecard, set EXPLICITLY so changing the target
    // later never changes it (the title chip suggests a better fit once a title is typed). The first
    // role defaults to current; every later role is a PAST role with an unlocked, empty end date.
    onChange(addRoleToResume(value, `exp-${Date.now()}`));
  };

  const rolesRemovable = canRemoveRole(value);

  // Removing a role also drops every piece of local UI state that belonged to it (STAR vault open
  // flag, metric drafts, imported-date warning, dismissed title chips). The pieces are kept in the
  // Undo record so Undo brings the card back exactly as it was. Tool drawers, custom-tool inputs and
  // stakeholder menus live inside the role card, so they unmount with it.
  const handleRemoveRole = (roleId: string) => {
    const result = removeRole(value, roleId);
    if (!result) {
      setConfirmRemoveId(null);
      return;
    }
    const star = splitRoleKeys(openStarVaultIds, roleId);
    const metrics = splitRoleKeys(metricDrafts, roleId);
    const dates = splitRoleKeys(importedDateWarnings, roleId);
    const dismissed = splitRoleKeys(dismissedSuggestions, roleId);
    setOpenStarVaultIds(star.kept);
    setMetricDrafts(metrics.kept);
    setImportedDateWarnings(dates.kept);
    setDismissedSuggestions(dismissed.kept);
    setConfirmRemoveId(null);
    setLastRemoval({
      removed: result.removed,
      after: result.resume,
      ui: { star: star.dropped, metrics: metrics.dropped, dates: dates.dropped, dismissed: dismissed.dropped },
    });
    onChange(result.resume);
  };

  const handleRemoveClick = (exp: WorkExperienceEntry) => {
    if (!rolesRemovable) return;
    if (isRoleUntouched(exp)) handleRemoveRole(exp.id);
    else setConfirmRemoveId(exp.id);
  };

  const handleUndoRemoval = () => {
    if (!lastRemoval) return;
    const { removed, ui } = lastRemoval;
    setOpenStarVaultIds((prev) => ({ ...prev, ...ui.star }));
    setMetricDrafts((prev) => ({ ...prev, ...ui.metrics }));
    setImportedDateWarnings((prev) => ({ ...prev, ...ui.dates }));
    setDismissedSuggestions((prev) => ({ ...prev, ...ui.dismissed }));
    setLastRemoval(null);
    onChange(restoreRole(value, removed));
  };

  // The Undo bar only lives until the resume changes again (any edit, in any tab) or it is dismissed.
  const undoVisible = !!lastRemoval && lastRemoval.after === value;
  useEffect(() => {
    if (lastRemoval && lastRemoval.after !== value) setLastRemoval(null);
  }, [value, lastRemoval]);
  // Keyboard users land on Undo right after a removal.
  useEffect(() => {
    if (undoVisible) undoButtonRef.current?.focus({ preventScroll: true });
  }, [undoVisible]);

  const renderUndoBar = () => (
    <div
      role="status"
      aria-live="polite"
      data-testid="role-removed-banner"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-800"
    >
      <span className="min-w-0 break-words">
        Role removed{" "}—{" "}
        <button
          ref={undoButtonRef}
          type="button"
          data-testid="role-removed-undo"
          onClick={handleUndoRemoval}
          className="whitespace-nowrap rounded font-semibold text-indigo-800 underline hover:text-indigo-950"
        >
          Undo
        </button>
      </span>
      <button
        type="button"
        data-testid="role-removed-dismiss"
        onClick={() => setLastRemoval(null)}
        className="shrink-0 whitespace-nowrap rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
      >
        Dismiss
      </button>
    </div>
  );

  return (
    <div className="w-full min-w-0 space-y-6">
      {/* 0. Import Existing Resume (.pdf, .docx, .txt) */}
      <ResumeImportCard
        currentResume={value}
        onImported={(nextResume, ambiguousDates) => {
          const byRole: Record<string, ImportedDateWarning> = {};
          for (const w of ambiguousDates) byRole[w.roleId] = w;
          setImportedDateWarnings(byRole);
          onChange(nextResume);
        }}
        onFocusRoleDates={(roleId) => handleFocusField(`dates-confirm-${roleId}`)}
      />

      {/* 1. Top-of-Tab-1 GTM Target Role Track Selector (the role being applied for) */}
      <section
        aria-labelledby="role-track-heading"
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <span className="text-xs font-semibold text-slate-500">
              Tab 1 · My Profile (2026–2027 scorecard-first standard)
            </span>
            <h2
              id="role-track-heading"
              className="mt-0.5 text-lg font-bold text-slate-900"
            >
              Target Role Track (The Role You Are Applying For)
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600" id="role-track-helper">
              Pick the role you want next—even if you haven&apos;t held that exact title yet. Each past
              job below keeps its own real scorecard so mixed career histories stay accurate.
            </p>
          </div>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
            100% Single-Column ATS Locked · Zero STAR on Resumes
          </span>
        </div>

        <div
          role="radiogroup"
          aria-labelledby="role-track-heading"
          aria-describedby="role-track-helper"
          data-testid="target-track-grid"
          className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
        >
          {ROLE_TRACKS.map((track) => {
            const meta = ROLE_TRACK_META[track];
            const isSelected = value.roleTrack === track;
            return (
              <button
                key={track}
                type="button"
                role="radio"
                aria-checked={isSelected}
                data-track={track}
                // Changing the target never changes a past job's scorecard (see retargetResume).
                onClick={() => onChange(retargetResume(value, track))}
                className={`flex min-w-0 flex-col rounded-lg border p-3.5 text-left transition ${
                  isSelected
                    ? "border-slate-900 bg-slate-900 text-white shadow-sm"
                    : "border-slate-200 bg-slate-50/60 text-slate-900 hover:border-slate-300 hover:bg-white"
                }`}
              >
                <span className="min-w-0 break-words text-sm font-bold">{meta.label}</span>
                <span
                  className={`mt-1 min-w-0 break-words text-[11px] font-semibold leading-snug ${
                    isSelected ? "text-slate-200" : "text-slate-600"
                  }`}
                >
                  {meta.badge}
                </span>
                <span
                  className={`mt-2 min-w-0 break-words text-xs leading-relaxed ${
                    isSelected ? "text-slate-300" : "text-slate-500"
                  }`}
                >
                  {meta.description}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Single full-width column: every card gets 100% of the workspace width (no nested side column). */}
      <div className="min-w-0 space-y-6">
        <div className="min-w-0 space-y-6">
          {/* Stakeholder Lens (+ Add Stakeholder), Active Chips, Snapshot Toggle & Placement Matrix */}
          <StakeholderLensBar resume={value} onChange={onChange} />

          {/* Contact & Target Headline Card */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="text-sm font-bold text-slate-800">
              ATS linear contact header (never placed in the document header or footer)
            </h3>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block min-w-0 text-xs font-medium text-slate-700">
                Full Name *
                <input
                  id="contact-fullName"
                  type="text"
                  value={value.contact.fullName}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      contact: { ...value.contact, fullName: e.target.value },
                    })
                  }
                  placeholder="Enter full name"
                  className="mt-1 w-full min-w-0 rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </label>
              <label className="block min-w-0 text-xs font-medium text-slate-700">
                Target Role Headline
                <input
                  id="contact-targetHeadline"
                  type="text"
                  value={value.targetHeadline}
                  onChange={(e) =>
                    onChange({ ...value, targetHeadline: e.target.value })
                  }
                  placeholder="Enter target role title"
                  className="mt-1 w-full min-w-0 rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </label>
              <label className="block min-w-0 text-xs font-medium text-slate-700">
                Email *
                <input
                  id="contact-email"
                  type="email"
                  value={value.contact.email}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      contact: { ...value.contact, email: e.target.value },
                    })
                  }
                  placeholder="name@domain.com"
                  className="mt-1 w-full min-w-0 rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </label>
              <label className="block min-w-0 text-xs font-medium text-slate-700">
                City, State
                <input
                  id="contact-cityState"
                  type="text"
                  value={value.contact.cityState}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      contact: { ...value.contact, cityState: e.target.value },
                    })
                  }
                  placeholder="San Francisco, CA"
                  className="mt-1 w-full min-w-0 rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </label>
              {([
                ["phone", "Phone", "tel"],
                ["linkedinUrl", "LinkedIn URL", "url"],
                ["portfolioUrl", "Portfolio URL (optional)", "url"],
              ] as const).map(([key, label, type]) => (
                <label
                  key={key}
                  className={`block min-w-0 text-xs font-medium text-slate-700 ${
                    key === "phone" ? "" : "sm:col-span-2"
                  }`}
                >
                  {label}
                  <input
                    id={`contact-${key}`}
                    type={type}
                    value={value.contact[key]}
                    onChange={(e) => onChange({ ...value, contact: { ...value.contact, [key]: e.target.value } })}
                    className="mt-1 w-full min-w-0 rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </label>
              ))}
            </div>
          </section>

          {/* Commercial Guardrail Scanner: full-width collapsible summary bar above Work Experience */}
          <CommercialGuardrailPanel
            scanResult={scanResult}
            onAddAeFiscalYear={handleAddAeFiscalYear}
            onFocusField={handleFocusField}
            onInsertBulletScaffold={handleInsertBulletScaffold}
          />

          {/* Work Experience Section */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-64">
              <h3 className="text-base font-bold text-slate-900">
                Work Experience &amp; Scope Headers
              </h3>
              <p className="text-xs text-slate-500">
                Each role renders a compact 1–2 line Scope & Attainment Header
                immediately under your title before XYZ/CAR bullets.
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddExperience}
              className="shrink-0 whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              + Add Role
            </button>
          </div>

          {value.workExperience.map((exp, expIdx) => {
            const showUndoHere = undoVisible && lastRemoval !== null && Math.min(lastRemoval.removed.index, value.workExperience.length) === expIdx;
            const confirmingRemove = confirmRemoveId === exp.id && rolesRemovable;
            const effectiveTrack = exp.roleTrackOverride ?? value.roleTrack;
            const isBridge = effectiveTrack !== value.roleTrack;
            const suggestion = scorecardSuggestionFor(value, exp);
            const suggestionKey = suggestion
              ? `${exp.id}::${exp.roleTitle.trim().toLowerCase()}::${suggestion.track}`
              : "";
            const showSuggestion = !!suggestion && !dismissedSuggestions[suggestionKey];
            const previewHeaderLines = formatScopeHeaderLines(
              exp.scopeHeader,
              effectiveTrack
            );
            const previewWarnings = buildScopeHeader(
              exp.scopeHeader,
              effectiveTrack
            ).warnings;
            const expFindings =
              scanResult.findingsByExperienceId[exp.id] ?? [];
            const isStarOpen = !!openStarVaultIds[exp.id];

            return (
              <React.Fragment key={exp.id}>
              {showUndoHere && renderUndoBar()}
              <article
                data-role-card={exp.id}
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
              >
                {/* Role Metadata Row: this job's OWN scorecard, independent of the Target Role Track */}
                <div className="border-b border-slate-100 pb-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    <span className="shrink-0 rounded bg-slate-900 px-2 py-0.5 text-xs font-bold text-white">
                      Role #{expIdx + 1}
                    </span>
                    <span className="text-xs font-medium text-slate-500">
                      Active Scorecard:{" "}
                      <strong className="text-slate-800">
                        {ROLE_TRACK_META[effectiveTrack].label}
                      </strong>
                    </span>
                    {isBridge && (
                      <span
                        data-testid={`pivot-badge-${exp.id}`}
                        title="Transferable Pivot Mode: this job's real scorecard differs from the role you are applying for. Tailoring, LinkedIn and STAR prep frame its verified wins as transferable proof — the title is never changed."
                        className="min-w-0 break-words rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-900"
                      >
                        Transferable Pivot Mode · {bridgeLabel(effectiveTrack, value.roleTrack)}
                      </span>
                    )}
                  </div>

                  {/* Remove role: top-right of the card header. Disabled on the last remaining role. */}
                  <button
                    type="button"
                    ref={(el) => {
                      removeButtonRefs.current[exp.id] = el;
                    }}
                    data-testid={`role-remove-${exp.id}`}
                    aria-label="Remove role"
                    title={rolesRemovable ? "Remove this role" : LAST_ROLE_TITLE}
                    disabled={!rolesRemovable}
                    aria-expanded={confirmingRemove}
                    onClick={() => handleRemoveClick(exp)}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-slate-300 bg-white text-base font-semibold leading-none text-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-slate-300 disabled:hover:bg-white disabled:hover:text-slate-700"
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                </div>

                {confirmingRemove && (
                  <div
                    role="group"
                    aria-label="Confirm role removal"
                    data-testid={`role-remove-confirm-${exp.id}`}
                    className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-950"
                  >
                    <span className="min-w-0 break-words font-semibold">Remove role?</span>
                    <button
                      type="button"
                      data-testid={`role-remove-confirm-yes-${exp.id}`}
                      onClick={() => handleRemoveRole(exp.id)}
                      className="shrink-0 whitespace-nowrap rounded-md bg-red-800 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-900"
                    >
                      Confirm remove
                    </button>
                    <button
                      type="button"
                      autoFocus
                      data-testid={`role-remove-confirm-cancel-${exp.id}`}
                      onClick={() => {
                        setConfirmRemoveId(null);
                        removeButtonRefs.current[exp.id]?.focus();
                      }}
                      className="shrink-0 whitespace-nowrap rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                  <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2">
                    <label
                      htmlFor={`role-scorecard-${exp.id}`}
                      className="text-[11px] font-medium text-slate-600"
                    >
                      This Role&apos;s Scorecard Type (What You Actually Did Here)
                    </label>
                    <select
                      id={`role-scorecard-${exp.id}`}
                      value={effectiveTrack}
                      onChange={(e) =>
                        updateExperience(exp.id, (curr) =>
                          setRoleScorecard(curr, e.target.value as RoleTrack)
                        )
                      }
                      className="min-w-0 max-w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
                    >
                      {ROLE_TRACKS.map((t) => (
                        <option key={t} value={t}>
                          {ROLE_TRACK_META[t].label}
                        </option>
                      ))}
                    </select>
                    {!exp.roleTrackOverride && (
                      <span className="text-[11px] text-slate-500">
                        (matches your Target Role Track until you pick one)
                      </span>
                    )}
                  </div>
                </div>

                {/* Per-Role Stakeholder Quick Status & Priority Checklist (#1 -> #5) */}
                <RoleStakeholderChecklist
                  resume={value}
                  entry={exp}
                  onChange={onChange}
                  onJumpToField={handleFocusField}
                />

                {/* Basic Role Fields (MM/YYYY Enforced) */}
                <div className="mt-4 space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block min-w-0 text-xs font-medium text-slate-700">
                    Role Title *
                    <input
                      id={`role-title-${exp.id}`}
                      type="text"
                      value={exp.roleTitle}
                      onChange={(e) =>
                        updateExperience(exp.id, (curr) => ({
                          ...curr,
                          roleTitle: e.target.value,
                        }))
                      }
                      placeholder="Account Executive"
                      className="mt-1 w-full min-w-0 rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
                    />
                  </label>

                  <label className="block min-w-0 text-xs font-medium text-slate-700">
                    Company *
                    <input
                      id={`role-company-${exp.id}`}
                      type="text"
                      value={exp.company}
                      onChange={(e) =>
                        updateExperience(exp.id, (curr) => ({
                          ...curr,
                          company: e.target.value,
                        }))
                      }
                      placeholder="Company Name"
                      className="mt-1 w-full min-w-0 rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
                    />
                  </label>
                </div>

                {showSuggestion && suggestion && (
                  <div
                    role="status"
                    data-testid={`scorecard-suggestion-${exp.id}`}
                    className="flex flex-wrap items-center gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-950"
                  >
                    <span className="min-w-0 flex-1 basis-56 break-words">
                      Title looks like <strong>{suggestion.label}</strong> — switch this role&apos;s scorecard?
                      <span className="block text-[11px] text-sky-900/80">
                        Currently: {ROLE_TRACK_META[effectiveTrack].label}. Nothing changes unless you click Switch;
                        figures you entered on other scorecards are kept.
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updateExperience(exp.id, (curr) => setRoleScorecard(curr, suggestion.track))
                      }
                      className="shrink-0 whitespace-nowrap rounded-md bg-sky-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-800"
                    >
                      Switch to {suggestion.label}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDismissedSuggestions((d) => ({ ...d, [suggestionKey]: true }))
                      }
                      className="shrink-0 whitespace-nowrap rounded-md border border-sky-300 bg-white px-2.5 py-1 text-[11px] font-medium text-sky-900 hover:bg-sky-100"
                    >
                      Keep current
                    </button>
                  </div>
                )}

                {fieldHighlights.dates && (
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <StakeholderFieldBadge highlight={fieldHighlights.dates} />
                  </div>
                )}

                {/* Dates & location: wide enough that MM/YYYY and "Present" never clip */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <label className="block min-w-0 text-xs font-medium text-slate-700">
                    Start Date (MM/YYYY) *
                    <input
                      id={`role-start-${exp.id}`}
                      type="text"
                      value={exp.startDate}
                      onChange={(e) =>
                        updateExperience(exp.id, (curr) =>
                          patchRoleDates(curr, { startDate: e.target.value })
                        )
                      }
                      placeholder="MM/YYYY"
                      className="mt-1 w-full min-w-0 rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
                    />
                  </label>

                  <label className="block min-w-0 text-xs font-medium text-slate-700">
                    End Date (MM/YYYY or Present) *
                    <input
                      id={`role-end-${exp.id}`}
                      type="text"
                      disabled={exp.isCurrentRole}
                      value={exp.isCurrentRole ? "Present" : exp.endDate}
                      onChange={(e) =>
                        updateExperience(exp.id, (curr) =>
                          patchRoleDates(curr, { endDate: e.target.value })
                        )
                      }
                      placeholder="MM/YYYY"
                      className="mt-1 w-full min-w-0 rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900 disabled:bg-slate-100"
                    />
                  </label>

                  <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-slate-700 sm:pt-5">
                    <input
                      type="checkbox"
                      checked={exp.isCurrentRole}
                      onChange={(e) =>
                        updateExperience(exp.id, (curr) =>
                          patchRoleDates(curr, {
                            isCurrentRole: e.target.checked,
                            endDate: e.target.checked ? "Present" : "",
                          })
                        )
                      }
                      className="h-4 w-4 rounded border-slate-300"
                    />
                    Current Role
                  </label>

                  <label className="block min-w-0 text-xs font-medium text-slate-700">
                    Location
                    <input
                      type="text"
                      value={exp.location}
                      onChange={(e) =>
                        updateExperience(exp.id, (curr) => ({
                          ...curr,
                          location: e.target.value,
                        }))
                      }
                      placeholder="City, ST or Remote"
                      className="mt-1 w-full min-w-0 rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
                    />
                  </label>
                </div>

                  <label
                    className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs font-medium ${
                      exp.datesConfirmed
                        ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                        : "border-amber-300 bg-amber-50 text-amber-950"
                    }`}
                  >
                    <input
                      id={`dates-confirm-${exp.id}`}
                      type="checkbox"
                      checked={exp.datesConfirmed}
                      onChange={(e) =>
                        updateExperience(exp.id, (curr) =>
                          confirmRoleDates(curr, e.target.checked)
                        )
                      }
                      className="mt-0.5 h-4 w-4 rounded border-slate-300"
                    />
                    <span>
                      {exp.datesConfirmed
                        ? "Dates confirmed"
                        : `Confirm these dates are accurate (${exp.startDate} – ${exp.isCurrentRole ? "Present" : exp.endDate || "?"}).`}
                      {!exp.datesConfirmed && (
                        <span className="block font-normal text-amber-900/80">
                          {importedDateWarnings[exp.id]
                            ? `Imported date "${importedDateWarnings[exp.id].rawDateText}" needs verification: ${importedDateWarnings[exp.id].reason} Export and AI tailoring stay blocked until you confirm.`
                            : "New roles start with placeholder dates. Export and AI tailoring stay blocked until you confirm them (editing a date asks you to confirm again)."}
                        </span>
                      )}
                    </span>
                  </label>
                </div>

                {/* 2. Structured Scope & Attainment Header (rendered before bullets) */}
                <div className="mt-5 rounded-lg border border-slate-200 bg-slate-50/80 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 basis-64">
                      <h4 className="text-sm font-bold text-slate-800">
                        Scope &amp; Attainment Header (rendered before bullets)
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Gives recruiters instant territory, buyer, and quota
                        context before reading a single bullet.
                      </p>
                    </div>

                    {/* Confidentiality Mode Toggle */}
                    <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={exp.scopeHeader.confidentialityMode}
                        onChange={(e) =>
                          updateExperience(exp.id, (curr) => ({
                            ...curr,
                            scopeHeader: {
                              ...curr.scopeHeader,
                              confidentialityMode: e.target.checked,
                            },
                          }))
                        }
                        className="h-3.5 w-3.5 rounded border-slate-300"
                      />
                      <span>Mask Raw Dollar Quotas</span>
                    </label>
                  </div>

                  {/* Common Scope Fields */}
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <label
                      className={`block min-w-0 text-xs font-medium text-slate-700 ${stakeholderFieldWrapperClass(fieldHighlights.segmentOrTerritory)}`}
                    >
                      <span className="flex min-w-0 flex-wrap items-center justify-between gap-1">
                        <span>Segment or Territory</span>
                        <StakeholderFieldBadge highlight={fieldHighlights.segmentOrTerritory} />
                      </span>
                      <input
                        id={`scope-segment-${exp.id}`}
                        type="text"
                        value={exp.scopeHeader.segmentOrTerritory}
                        onChange={(e) =>
                          updateExperience(exp.id, (curr) => ({
                            ...curr,
                            scopeHeader: {
                              ...curr.scopeHeader,
                              segmentOrTerritory: e.target.value,
                            },
                          }))
                        }
                        placeholder="e.g., Mid-Market · West Coast"
                        className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      />
                    </label>

                    <label
                      className={`block min-w-0 text-xs font-medium text-slate-700 ${stakeholderFieldWrapperClass(fieldHighlights.targetPersona)}`}
                    >
                      <span className="flex min-w-0 flex-wrap items-center justify-between gap-1">
                        <span>Target Persona</span>
                        <StakeholderFieldBadge highlight={fieldHighlights.targetPersona} />
                      </span>
                      <input
                        id={`scope-persona-${exp.id}`}
                        type="text"
                        value={exp.scopeHeader.targetPersona}
                        onChange={(e) =>
                          updateExperience(exp.id, (curr) => ({
                            ...curr,
                            scopeHeader: {
                              ...curr.scopeHeader,
                              targetPersona: e.target.value,
                            },
                          }))
                        }
                        placeholder="e.g., VP Sales, CRO, RevOps"
                        className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      />
                    </label>

                    <label className="block min-w-0 text-xs font-medium text-slate-700">
                      {effectiveTrack === "GENERAL"
                        ? "Key Results / KPI Summary"
                        : isNewTrack(effectiveTrack)
                          ? "Scope Summary (optional)"
                          : "Deal Size or Book Summary"}
                      <input
                        type="text"
                        value={exp.scopeHeader.dealSizeOrBookSummary}
                        onChange={(e) =>
                          updateExperience(exp.id, (curr) => ({
                            ...curr,
                            scopeHeader: {
                              ...curr.scopeHeader,
                              dealSizeOrBookSummary: e.target.value,
                            },
                          }))
                        }
                        placeholder={
                          effectiveTrack === "GENERAL"
                            ? "e.g., Order cycle time down 18%"
                            : isNewTrack(effectiveTrack)
                              ? "e.g., Outbound team · North America"
                              : "e.g., Full-Cycle Net-New SaaS"
                        }
                        className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      />
                    </label>
                  </div>

                  {preflight.issues
                    .filter(
                      (i) =>
                        i.roleId === exp.id &&
                        i.bulletIndex === undefined &&
                        i.field.includes(".scopeHeader")
                    )
                    .map((i, n) => (
                      <p
                        key={`${i.code}-${n}`}
                        role="note"
                        data-preflight-code={i.code}
                        className="mt-2 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-950"
                      >
                        <strong>Blocked from export:</strong> {i.message}
                      </p>
                    ))}

                  {/* Track-Specific Fields: SDR_BDR */}
                  {effectiveTrack === "SDR_BDR" && (
                    <div className="mt-4 space-y-3 border-t border-slate-200 pt-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        <label className="block min-w-0 text-xs font-medium text-slate-700">
                          Quota Cadence
                          <select
                            value={exp.scopeHeader.sdr.attainmentCadence}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  sdr: {
                                    ...curr.scopeHeader.sdr,
                                    attainmentCadence: e.target.value as
                                      | "MONTHLY"
                                      | "QUARTERLY"
                                      | "ANNUAL",
                                  },
                                },
                              }))
                            }
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                          >
                            <option value="MONTHLY">Monthly</option>
                            <option value="QUARTERLY">Quarterly</option>
                            <option value="ANNUAL">Annual</option>
                          </select>
                        </label>

                        <label
                          className={`block min-w-0 text-xs font-medium text-slate-700 ${stakeholderFieldWrapperClass(fieldHighlights.quotaAttainment)}`}
                        >
                          <span className="flex min-w-0 flex-wrap items-center justify-between gap-1">
                            <span>SQO / Meeting Attainment (%)</span>
                            <StakeholderFieldBadge highlight={fieldHighlights.quotaAttainment} />
                          </span>
                          <input
                            id={`sdr-attainment-input-${exp.id}`}
                            type="number"
                            min={0}
                            step="any"
                            value={
                              exp.scopeHeader.sdr.sqoOrMeetingAttainmentPct ?? ""
                            }
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  sdr: {
                                    ...curr.scopeHeader.sdr,
                                    sqoOrMeetingAttainmentPct:
                                      parseOptionalNumber(e.target.value),
                                  },
                                },
                              }))
                            }
                            placeholder="Enter verified %"
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </label>

                        <label
                          className={`block min-w-0 text-xs font-medium text-slate-700 ${stakeholderFieldWrapperClass(fieldHighlights.pipelineSourced)}`}
                        >
                          <span className="flex min-w-0 flex-wrap items-center justify-between gap-1">
                            <span>Pipeline Sourced ($ USD)</span>
                            <StakeholderFieldBadge highlight={fieldHighlights.pipelineSourced} />
                          </span>
                          <input
                            id={`sdr-pipeline-input-${exp.id}`}
                            type="number"
                            min={0}
                            step="any"
                            value={exp.scopeHeader.sdr.pipelineSourcedUsd ?? ""}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  sdr: {
                                    ...curr.scopeHeader.sdr,
                                    pipelineSourcedUsd: parseOptionalNumber(
                                      e.target.value
                                    ),
                                  },
                                },
                              }))
                            }
                            placeholder="Enter verified $"
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        <label className="block min-w-0 text-xs font-medium text-slate-700">
                          Quota Period Label (optional)
                          <input
                            type="text"
                            value={exp.scopeHeader.sdr.attainmentPeriodLabel}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  sdr: {
                                    ...curr.scopeHeader.sdr,
                                    attainmentPeriodLabel: e.target.value,
                                  },
                                },
                              }))
                            }
                            placeholder="e.g., Q3"
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </label>
                        <label className="block min-w-0 text-xs font-medium text-slate-700">
                          Quota Metric
                          <select
                            value={exp.scopeHeader.sdr.quotaMetric}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  sdr: {
                                    ...curr.scopeHeader.sdr,
                                    quotaMetric: e.target.value as
                                      | "SQO"
                                      | "Meeting"
                                      | "",
                                  },
                                },
                              }))
                            }
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                          >
                            <option value="">SQO/Meeting (neutral)</option>
                            <option value="SQO">SQO</option>
                            <option value="Meeting">Meeting</option>
                          </select>
                        </label>
                        <label className="block min-w-0 text-xs font-medium text-slate-700">
                          Pipeline Window (optional)
                          <input
                            type="text"
                            value={exp.scopeHeader.sdr.pipelineWindowLabel}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  sdr: {
                                    ...curr.scopeHeader.sdr,
                                    pipelineWindowLabel: e.target.value,
                                  },
                                },
                              }))
                            }
                            placeholder="e.g., Annual"
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </label>
                      </div>

                      <SdrQuotaPeriods
                        roleId={exp.id}
                        sdr={exp.scopeHeader.sdr}
                        onChange={(update) =>
                          updateExperience(exp.id, (curr) => ({
                            ...curr,
                            scopeHeader: {
                              ...curr.scopeHeader,
                              sdr: update(curr.scopeHeader.sdr),
                            },
                          }))
                        }
                      />

                      <div
                        id={`sdr-motion-tags-${exp.id}`}
                        tabIndex={-1}
                        className={stakeholderFieldWrapperClass(fieldHighlights.outboundMotionTags)}
                      >
                        <span className="flex min-w-0 flex-wrap items-center justify-between gap-1 text-xs font-medium text-slate-700">
                          <span>Outbound Motion Tags</span>
                          <StakeholderFieldBadge highlight={fieldHighlights.outboundMotionTags} />
                        </span>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {SDR_MOTION_TAGS.map((tag) => {
                            const active =
                              exp.scopeHeader.sdr.outboundMotionTags.includes(
                                tag
                              );
                            return (
                              <button
                                key={tag}
                                type="button"
                                aria-pressed={active}
                                onClick={() =>
                                  updateExperience(exp.id, (curr) => ({
                                    ...curr,
                                    scopeHeader: {
                                      ...curr.scopeHeader,
                                      sdr: {
                                        ...curr.scopeHeader.sdr,
                                        outboundMotionTags:
                                          toggleArrayItem<SdrStackTag>(
                                            curr.scopeHeader.sdr
                                              .outboundMotionTags,
                                            tag
                                          ),
                                      },
                                    },
                                  }))
                                }
                                className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                                  active
                                    ? "border-slate-900 bg-slate-900 text-white"
                                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                                }`}
                              >
                                {tag}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Track-Specific Fields: GENERAL (typed domain KPIs, any unit) */}
                  {effectiveTrack === "GENERAL" && (
                    <div className="mt-4 space-y-3 border-t border-slate-200 pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <span className="min-w-0 text-xs font-semibold text-slate-800">
                          Domain KPIs (your own verified measures — any unit)
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateExperience(exp.id, (curr) => ({
                              ...curr,
                              scopeHeader: {
                                ...curr.scopeHeader,
                                general: {
                                  kpis: [
                                    ...curr.scopeHeader.general.kpis,
                                    { label: "", value: null, unit: "", period: "" },
                                  ],
                                },
                              },
                            }))
                          }
                          className="shrink-0 whitespace-nowrap rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                        >
                          + Add KPI
                        </button>
                      </div>
                      {exp.scopeHeader.general.kpis.length === 0 && (
                        <p className="text-[11px] text-slate-500">
                          Optional. Examples: Order cycle time · 11 days, Defects · 38, SLA met · 99.9%,
                          Throughput · 1,200 units/day, Latency · 240 ms. Nothing is pre-filled.
                        </p>
                      )}
                      {exp.scopeHeader.general.kpis.map((kpi, kIdx) => {
                        const patch = (p: Partial<typeof kpi>) =>
                          updateExperience(exp.id, (curr) => ({
                            ...curr,
                            scopeHeader: {
                              ...curr.scopeHeader,
                              general: {
                                kpis: curr.scopeHeader.general.kpis.map((k, i) =>
                                  i === kIdx ? { ...k, ...p } : k
                                ),
                              },
                            },
                          }));
                        return (
                          <div
                            key={kIdx}
                            className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(3,minmax(0,1fr))_auto]"
                          >
                            <input
                              type="text"
                              aria-label={`KPI ${kIdx + 1} label`}
                              value={kpi.label}
                              onChange={(e) => patch({ label: e.target.value })}
                              placeholder="What you measured"
                              className="col-span-2 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 sm:col-span-4"
                            />
                            <input
                              type="number"
                              aria-label={`KPI ${kIdx + 1} value`}
                              value={kpi.value ?? ""}
                              onChange={(e) => patch({ value: parseOptionalNumber(e.target.value) })}
                              placeholder="Value"
                              className="w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                            />
                            <input
                              type="text"
                              list="general-kpi-units"
                              aria-label={`KPI ${kIdx + 1} unit`}
                              value={kpi.unit}
                              onChange={(e) => patch({ unit: e.target.value })}
                              placeholder="Unit (days, %, …)"
                              className="w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                            />
                            <input
                              type="text"
                              aria-label={`KPI ${kIdx + 1} period`}
                              value={kpi.period}
                              onChange={(e) => patch({ period: e.target.value })}
                              placeholder="Period (optional)"
                              className="w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                            />
                            <button
                              type="button"
                              aria-label={`Remove KPI ${kIdx + 1}`}
                              onClick={() =>
                                updateExperience(exp.id, (curr) => ({
                                  ...curr,
                                  scopeHeader: {
                                    ...curr.scopeHeader,
                                    general: {
                                      kpis: curr.scopeHeader.general.kpis.filter((_, i) => i !== kIdx),
                                    },
                                  },
                                }))
                              }
                              className="shrink-0 whitespace-nowrap rounded border border-slate-300 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100"
                            >
                              ×
                            </button>
                          </div>
                        );
                      })}
                      <datalist id="general-kpi-units">
                        {GENERAL_KPI_UNIT_SUGGESTIONS.map((u) => (
                          <option key={u} value={u} />
                        ))}
                      </datalist>
                    </div>
                  )}

                  {/* Track-Specific Fields: ACCOUNT_EXECUTIVE */}
                  {effectiveTrack === "ACCOUNT_EXECUTIVE" && (
                    <div className="mt-4 space-y-4 border-t border-slate-200 pt-3">
                      <div className={stakeholderFieldWrapperClass(fieldHighlights.quotaAttainment)}>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-800">
                            <span>Multi-Year Quota Attainment Ledger</span>
                            <StakeholderFieldBadge highlight={fieldHighlights.quotaAttainment} />
                          </span>
                          <button
                            id={`ae-add-year-${exp.id}`}
                            type="button"
                            onClick={() => handleAddAeFiscalYear(exp.id)}
                            className="shrink-0 whitespace-nowrap rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100"
                          >
                            + Add Year / Quarter
                          </button>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500">
                          Under 1 year in this role? Log Q1–Q4 + Year instead of a full fiscal year.
                        </p>

                        {exp.scopeHeader.ae.multiYearAttainment.length === 0 ? (
                          <p className="mt-2 rounded border border-dashed border-slate-300 bg-white p-2.5 text-xs text-slate-500">
                            No quota years added yet. Click &ldquo;+ Add Year /
                            Quarter&rdquo; to enter your verified annual,
                            quarterly or ramp attainment.
                          </p>
                        ) : (
                          <div className="mt-2 space-y-2">
                            {exp.scopeHeader.ae.multiYearAttainment.map(
                              (yr, yrIdx) => (
                                <div key={yrIdx} className="min-w-0">
                                <div
                                  data-testid={`ae-attainment-row-${exp.id}-${yrIdx}`}
                                  className="grid grid-cols-2 gap-2 rounded border border-slate-200 bg-white p-2.5 sm:grid-cols-5"
                                >
                                  <input
                                    id={`ae-year-${exp.id}-${yrIdx}`}
                                    type="text"
                                    value={yr.fiscalYear}
                                    onChange={(e) =>
                                      updateExperience(exp.id, (curr) => {
                                        const rows = [
                                          ...curr.scopeHeader.ae
                                            .multiYearAttainment,
                                        ];
                                        rows[yrIdx] = {
                                          ...rows[yrIdx],
                                          fiscalYear: e.target.value,
                                        };
                                        return {
                                          ...curr,
                                          scopeHeader: {
                                            ...curr.scopeHeader,
                                            ae: {
                                              ...curr.scopeHeader.ae,
                                              multiYearAttainment: rows,
                                            },
                                          },
                                        };
                                      })
                                    }
                                    placeholder="YYYY or FY25"
                                    className="w-full min-w-0 rounded border border-slate-300 px-2 py-1 text-xs"
                                  />
                                  <select
                                    id={`ae-period-${exp.id}-${yrIdx}`}
                                    aria-label="Reporting period"
                                    value={yr.periodLabel && yr.periodLabel !== "FY" ? yr.periodLabel : ""}
                                    onChange={(e) =>
                                      updateExperience(exp.id, (curr) => {
                                        const rows = [
                                          ...curr.scopeHeader.ae
                                            .multiYearAttainment,
                                        ];
                                        // Full Year stores no period at all, so a legacy row stays byte-identical.
                                        const { periodLabel: _unused, ...rest } = rows[yrIdx];
                                        void _unused;
                                        rows[yrIdx] = e.target.value
                                          ? ({ ...rest, periodLabel: e.target.value } as typeof rows[number])
                                          : rest;
                                        return {
                                          ...curr,
                                          scopeHeader: {
                                            ...curr.scopeHeader,
                                            ae: {
                                              ...curr.scopeHeader.ae,
                                              multiYearAttainment: rows,
                                            },
                                          },
                                        };
                                      })
                                    }
                                    className="w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                                  >
                                    <option value="">Full Year (FY)</option>
                                    {AE_PERIOD_LABELS.filter((p) => p !== "FY").map((p) => (
                                      <option key={p} value={p}>
                                        {p}
                                      </option>
                                    ))}
                                  </select>
                                  <input
                                    type="number"
                                    min={0}
                                    step="any"
                                    value={yr.attainmentPct ?? ""}
                                    onChange={(e) =>
                                      updateExperience(exp.id, (curr) => {
                                        const rows = [
                                          ...curr.scopeHeader.ae
                                            .multiYearAttainment,
                                        ];
                                        rows[yrIdx] = {
                                          ...rows[yrIdx],
                                          attainmentPct: parseOptionalNumber(
                                            e.target.value
                                          ),
                                        };
                                        return {
                                          ...curr,
                                          scopeHeader: {
                                            ...curr.scopeHeader,
                                            ae: {
                                              ...curr.scopeHeader.ae,
                                              multiYearAttainment: rows,
                                            },
                                          },
                                        };
                                      })
                                    }
                                    placeholder="Attainment %"
                                    className="w-full min-w-0 rounded border border-slate-300 px-2 py-1 text-xs"
                                  />
                                  <input
                                    type="number"
                                    min={0}
                                    step="any"
                                    value={yr.closedAmount ?? ""}
                                    onChange={(e) =>
                                      updateExperience(exp.id, (curr) => {
                                        const rows = [
                                          ...curr.scopeHeader.ae
                                            .multiYearAttainment,
                                        ];
                                        rows[yrIdx] = {
                                          ...rows[yrIdx],
                                          closedAmount: parseOptionalNumber(
                                            e.target.value
                                          ),
                                        };
                                        return {
                                          ...curr,
                                          scopeHeader: {
                                            ...curr.scopeHeader,
                                            ae: {
                                              ...curr.scopeHeader.ae,
                                              multiYearAttainment: rows,
                                            },
                                          },
                                        };
                                      })
                                    }
                                    placeholder="Closed ($)"
                                    className="w-full min-w-0 rounded border border-slate-300 px-2 py-1 text-xs"
                                  />
                                  <input
                                    type="number"
                                    min={0}
                                    step="any"
                                    value={yr.quotaAmount ?? ""}
                                    onChange={(e) =>
                                      updateExperience(exp.id, (curr) => {
                                        const rows = [
                                          ...curr.scopeHeader.ae
                                            .multiYearAttainment,
                                        ];
                                        rows[yrIdx] = {
                                          ...rows[yrIdx],
                                          quotaAmount: parseOptionalNumber(
                                            e.target.value
                                          ),
                                        };
                                        return {
                                          ...curr,
                                          scopeHeader: {
                                            ...curr.scopeHeader,
                                            ae: {
                                              ...curr.scopeHeader.ae,
                                              multiYearAttainment: rows,
                                            },
                                          },
                                        };
                                      })
                                    }
                                    placeholder="Quota ($)"
                                    className="w-full min-w-0 rounded border border-slate-300 px-2 py-1 text-xs"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateExperience(exp.id, (curr) => ({
                                        ...curr,
                                        scopeHeader: {
                                          ...curr.scopeHeader,
                                          ae: {
                                            ...curr.scopeHeader.ae,
                                            multiYearAttainment:
                                              curr.scopeHeader.ae.multiYearAttainment.filter(
                                                (_, i) => i !== yrIdx
                                              ),
                                          },
                                        },
                                      }))
                                    }
                                    className="col-span-2 shrink-0 justify-self-end whitespace-nowrap rounded border border-rose-200 px-2.5 py-1 text-xs text-rose-700 hover:bg-rose-50 sm:col-span-5"
                                  >
                                    Remove
                                  </button>
                                </div>
                                {!hasAePeriodYear(yr) && (
                                  <p
                                    role="note"
                                    data-testid={`ae-period-no-year-${exp.id}-${yrIdx}`}
                                    className="mt-1 text-[11px] text-amber-900"
                                  >
                                    Add the year (for example 2026 or FY26) next to {yr.periodLabel}: this row stays out of the preview header, and downloads ask you to fix it, until it has one.
                                  </p>
                                )}
                                {findDuplicateAePeriods(exp.scopeHeader.ae.multiYearAttainment).some((d) => d.key === aePeriodKey(yr)) && (
                                  <p
                                    role="note"
                                    data-testid={`ae-period-duplicate-${exp.id}-${yrIdx}`}
                                    className="mt-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-950"
                                  >
                                    Duplicate period: {aePeriodText(yr)} is listed more than once on this role. Keep one row per year or quarter.
                                  </p>
                                )}
                                </div>
                              )
                            )}
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="block min-w-0 text-xs font-medium text-slate-700">
                          Masked ACV Band: Min $ (optional)
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={exp.scopeHeader.ae.acvBand?.minUsd ?? ""}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => {
                                const min = parseOptionalNumber(e.target.value);
                                const max = curr.scopeHeader.ae.acvBand?.maxUsd ?? null;
                                return {
                                  ...curr,
                                  scopeHeader: {
                                    ...curr.scopeHeader,
                                    ae: {
                                      ...curr.scopeHeader.ae,
                                      acvBand:
                                        min !== null && max !== null && max > min
                                          ? { minUsd: min, maxUsd: max }
                                          : null,
                                    },
                                  },
                                };
                              })
                            }
                            placeholder="auto from ACV"
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </label>
                        <label className="block min-w-0 text-xs font-medium text-slate-700">
                          Masked ACV Band: Max $ (optional)
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={exp.scopeHeader.ae.acvBand?.maxUsd ?? ""}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => {
                                const max = parseOptionalNumber(e.target.value);
                                const min = curr.scopeHeader.ae.acvBand?.minUsd ?? null;
                                return {
                                  ...curr,
                                  scopeHeader: {
                                    ...curr.scopeHeader,
                                    ae: {
                                      ...curr.scopeHeader.ae,
                                      acvBand:
                                        min !== null && max !== null && max > min
                                          ? { minUsd: min, maxUsd: max }
                                          : null,
                                    },
                                  },
                                };
                              })
                            }
                            placeholder="auto from ACV"
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                        <label
                          className={`block min-w-0 text-xs font-medium text-slate-700 ${stakeholderFieldWrapperClass(fieldHighlights.avgAcvUsd)}`}
                        >
                          <span className="flex min-w-0 flex-wrap items-center justify-between gap-1">
                            <span>Avg ACV ($ USD)</span>
                            <StakeholderFieldBadge highlight={fieldHighlights.avgAcvUsd} />
                          </span>
                          <input
                            id={`ae-acv-${exp.id}`}
                            type="number"
                            min={0}
                            step="any"
                            value={exp.scopeHeader.ae.acv ?? ""}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  ae: {
                                    ...curr.scopeHeader.ae,
                                    acv: parseOptionalNumber(e.target.value),
                                  },
                                },
                              }))
                            }
                            placeholder="Verified ACV $"
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </label>

                        <label className="block min-w-0 text-xs font-medium text-slate-700">
                          Sales Cycle Length
                          <input
                            type="text"
                            value={exp.scopeHeader.ae.salesCycleLength}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  ae: {
                                    ...curr.scopeHeader.ae,
                                    salesCycleLength: e.target.value,
                                  },
                                },
                              }))
                            }
                            placeholder="e.g., 45–90 days"
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </label>

                        <label className="block min-w-0 text-xs font-medium text-slate-700">
                          Win Rate (%)
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step="any"
                            value={exp.scopeHeader.ae.winRate ?? ""}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  ae: {
                                    ...curr.scopeHeader.ae,
                                    winRate: parseOptionalNumber(e.target.value),
                                  },
                                },
                              }))
                            }
                            placeholder="Verified %"
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </label>

                        <label
                          className={`block min-w-0 text-xs font-medium text-slate-700 ${stakeholderFieldWrapperClass(fieldHighlights.teamRank)}`}
                        >
                          <span className="flex min-w-0 flex-wrap items-center justify-between gap-1">
                            <span>Stack Rank / Club</span>
                            <StakeholderFieldBadge highlight={fieldHighlights.teamRank} />
                          </span>
                          <input
                            id={`ae-rank-${exp.id}`}
                            type="text"
                            value={exp.scopeHeader.ae.rankOrClub}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  ae: {
                                    ...curr.scopeHeader.ae,
                                    rankOrClub: e.target.value,
                                  },
                                },
                              }))
                            }
                            placeholder="President's Club / Rank"
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                        <div
                          id={`ae-methodologies-${exp.id}`}
                          tabIndex={-1}
                          className={stakeholderFieldWrapperClass(fieldHighlights.methodologies)}
                        >
                          <span className="flex min-w-0 flex-wrap items-center justify-between gap-1 text-xs font-medium text-slate-700">
                            <span>Sales Methodologies</span>
                            <StakeholderFieldBadge highlight={fieldHighlights.methodologies} />
                          </span>
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {AE_METHODOLOGIES.map((m) => {
                              const active =
                                exp.scopeHeader.ae.methodologies.includes(m);
                              return (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() =>
                                    updateExperience(exp.id, (curr) => ({
                                      ...curr,
                                      scopeHeader: {
                                        ...curr.scopeHeader,
                                        ae: {
                                          ...curr.scopeHeader.ae,
                                          methodologies:
                                            toggleArrayItem<AeMethodology>(
                                              curr.scopeHeader.ae.methodologies,
                                              m
                                            ),
                                        },
                                      },
                                    }))
                                  }
                                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                                    active
                                      ? "border-slate-900 bg-slate-900 text-white"
                                      : "border-slate-300 bg-white text-slate-700"
                                  }`}
                                >
                                  {m}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Track-Specific Fields: CUSTOMER_SUCCESS */}
                  {/* Track-Specific Fields: 2026.2 tracks (SDM, Enablement, RevOps, Sales Ops) */}
                  {isNewTrack(effectiveTrack) && (
                    <NewTrackScorecardFields
                      track={effectiveTrack}
                      roleId={exp.id}
                      scope={exp.scopeHeader}
                      onPatch={(patch) =>
                        updateExperience(exp.id, (curr) => ({
                          ...curr,
                          scopeHeader: patch(curr.scopeHeader),
                        }))
                      }
                    />
                  )}

                  {effectiveTrack === "CUSTOMER_SUCCESS" && (
                    <div className="mt-4 space-y-3 border-t border-slate-200 pt-3">
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                        <label className="block min-w-0 text-xs font-medium text-slate-700">
                          Book Size ARR ($)
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={exp.scopeHeader.cs.bookSizeArr ?? ""}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  cs: {
                                    ...curr.scopeHeader.cs,
                                    bookSizeArr: parseOptionalNumber(
                                      e.target.value
                                    ),
                                  },
                                },
                              }))
                            }
                            placeholder="Verified $"
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
                          />
                        </label>

                        <label className="block min-w-0 text-xs font-medium text-slate-700">
                          Accounts
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={exp.scopeHeader.cs.accountCount ?? ""}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  cs: {
                                    ...curr.scopeHeader.cs,
                                    accountCount: parseOptionalNumber(
                                      e.target.value
                                    ),
                                  },
                                },
                              }))
                            }
                            placeholder="Count"
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
                          />
                        </label>

                        <label className="block min-w-0 text-xs font-medium text-slate-700">
                          NRR (%)
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={exp.scopeHeader.cs.nrrPct ?? ""}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  cs: {
                                    ...curr.scopeHeader.cs,
                                    nrrPct: parseOptionalNumber(e.target.value),
                                  },
                                },
                              }))
                            }
                            placeholder="Verified %"
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
                          />
                        </label>

                        <label className="block min-w-0 text-xs font-medium text-slate-700">
                          GRR (%)
                          <input
                            id={`grr-pct-input-${exp.id}`}
                            type="number"
                            min={0}
                            max={100}
                            step="any"
                            value={exp.scopeHeader.cs.grrPct ?? ""}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  cs: {
                                    ...curr.scopeHeader.cs,
                                    grrPct: parseOptionalNumber(e.target.value),
                                  },
                                },
                              }))
                            }
                            placeholder="Max 100%"
                            className={`mt-1 w-full rounded-md border bg-white px-2 py-1.5 text-xs ${
                              exp.scopeHeader.cs.nrrPct !== null &&
                              exp.scopeHeader.cs.grrPct === null
                                ? "border-amber-500 ring-1 ring-amber-400"
                                : "border-slate-300"
                            }`}
                          />
                        </label>

                        <label className="block min-w-0 text-xs font-medium text-slate-700">
                          Logo Churn (%)
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step="any"
                            value={exp.scopeHeader.cs.logoChurnPct ?? ""}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  cs: {
                                    ...curr.scopeHeader.cs,
                                    logoChurnPct: parseOptionalNumber(
                                      e.target.value
                                    ),
                                  },
                                },
                              }))
                            }
                            placeholder="Verified %"
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
                          />
                        </label>

                        <label className="block min-w-0 text-xs font-medium text-slate-700">
                          Expansion ARR ($)
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={exp.scopeHeader.cs.expansionArr ?? ""}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                scopeHeader: {
                                  ...curr.scopeHeader,
                                  cs: {
                                    ...curr.scopeHeader.cs,
                                    expansionArr: parseOptionalNumber(
                                      e.target.value
                                    ),
                                  },
                                },
                              }))
                            }
                            placeholder="Verified $"
                            className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                        <div>
                          <span className="block text-xs font-medium text-slate-700">
                            Scalable Systems Built
                          </span>
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {CS_SCALABLE_SYSTEMS.map((sys) => {
                              const active =
                                exp.scopeHeader.cs.scalableSystems.includes(
                                  sys
                                );
                              return (
                                <button
                                  key={sys}
                                  type="button"
                                  onClick={() =>
                                    updateExperience(exp.id, (curr) => ({
                                      ...curr,
                                      scopeHeader: {
                                        ...curr.scopeHeader,
                                        cs: {
                                          ...curr.scopeHeader.cs,
                                          scalableSystems:
                                            toggleArrayItem<CsScalableSystem>(
                                              curr.scopeHeader.cs
                                                .scalableSystems,
                                              sys
                                            ),
                                        },
                                      },
                                    }))
                                  }
                                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                                    active
                                      ? "border-slate-900 bg-slate-900 text-white"
                                      : "border-slate-300 bg-white text-slate-700"
                                  }`}
                                >
                                  {sys}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Expanded Commercial Proof & Conversion Metrics (Stakeholder Lens #1-#5 fields) */}
                  <StakeholderProofFields
                    roleId={exp.id}
                    track={effectiveTrack}
                    scope={exp.scopeHeader}
                    highlights={fieldHighlights}
                    hasActiveStakeholders={activeLenses.length > 0}
                    onPatch={(patch) =>
                      updateExperience(exp.id, (curr) => ({
                        ...curr,
                        scopeHeader: patch(curr.scopeHeader),
                      }))
                    }
                  />

                  {/* Tools used in this role: any track, recommended quick-picks, searchable catalog, custom tools */}
                  <div className={stakeholderFieldWrapperClass(fieldHighlights.roleTools)}>
                    {fieldHighlights.roleTools && (
                      <div className="mb-1 flex min-w-0 flex-wrap items-center gap-1.5">
                        <StakeholderFieldBadge highlight={fieldHighlights.roleTools} />
                      </div>
                    )}
                  <RoleToolPicker
                    entry={exp}
                    track={effectiveTrack}
                    onChange={(updater) => updateExperience(exp.id, updater)}
                  />
                  </div>

                  {/* Live ATS Plain-Text Preview of the Rendered Scope Header */}
                  <div className="mt-3 rounded border border-slate-200 bg-white px-3 py-2">
                    <span className="text-xs font-semibold text-slate-500">
                      Live ATS Scope Header Preview (prints above bullets):
                    </span>
                    {previewHeaderLines.length > 0 ? (
                      <div className="mt-1 space-y-0.5 font-serif text-xs italic text-slate-800">
                        {previewHeaderLines.map((line, i) => (
                          <p key={i}>{line}</p>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-1 text-xs text-slate-400">
                        Fill scope or attainment fields above to render your
                        1–2 line pre-bullet scorecard header.
                      </p>
                    )}
                    {previewWarnings.length > 0 && (
                      <ul className="mt-2 space-y-1">
                        {previewWarnings.map((w, i) => (
                          <li
                            key={`${w.code}-${i}`}
                            className={`rounded px-2 py-1 text-[11px] ${
                              w.severity === "warn"
                                ? "bg-amber-50 text-amber-900"
                                : "bg-sky-50 text-sky-900"
                            }`}
                          >
                            {w.message}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {/* Inline Guardrail Banner for This Role */}
                {expFindings.length > 0 && (
                  <div className="mt-4 space-y-1.5">
                    {expFindings.map((f) => (
                      <div
                        key={f.id}
                        className={`rounded-md border px-3 py-2 text-xs ${
                          f.severity === "WARNING"
                            ? "border-amber-300 bg-amber-50 text-amber-950"
                            : "border-sky-200 bg-sky-50 text-sky-950"
                        }`}
                      >
                        <strong className="font-semibold">{f.title}: </strong>
                        <span>{f.message}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* 3. Resume Bullets (Strictly XYZ | CAR — STAR Banned) */}
                <div
                  className={`mt-5 space-y-3 ${stakeholderFieldWrapperClass(fieldHighlights.bullets)}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 basis-64">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <h4 className="text-sm font-bold text-slate-800">
                          Resume Bullets (3–5 front-loaded outcomes · max {MAX_BULLET_WORDS} words)
                        </h4>
                        <StakeholderFieldBadge highlight={fieldHighlights.bullets} />
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Strictly locked to{" "}
                        <strong className="text-slate-700">XYZ</strong> (metric
                        wins) or <strong className="text-slate-700">CAR</strong>{" "}
                        (qualitative/playbook wins). STAR is banned from
                        resumes.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        updateExperience(exp.id, (curr) => ({
                          ...curr,
                          bullets: [
                            ...curr.bullets,
                            {
                              id: `${exp.id}-bullet-${curr.bullets.length + 1}`,
                              rawText: "",
                              framework: "XYZ",
                              finalBullet: "",
                              verifiedMetrics: [],
                            },
                          ],
                        }))
                      }
                      className="shrink-0 whitespace-nowrap rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      + Add XYZ / CAR Bullet
                    </button>
                  </div>

                  {exp.bullets.map((bullet: ResumeBullet, bIdx: number) => {
                    const textVal = bullet.finalBullet || bullet.rawText;
                    const wordCount = countBulletWords(textVal);
                    const metricKey = `${exp.id}-${bIdx}`;
                    const metricInput = metricDrafts[metricKey] ?? "";

                    return (
                      <div
                        key={bullet.id ?? bIdx}
                        className="rounded-lg border border-slate-200 bg-white p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span className="shrink-0 text-xs font-bold text-slate-700">
                              Bullet #{bIdx + 1}
                            </span>
                            <div
                              role="group"
                              aria-label="Resume Bullet Framework"
                              className="flex min-w-0 flex-wrap gap-1 rounded-md border border-slate-300 p-0.5"
                            >
                              {RESUME_BULLET_FRAMEWORKS.map((fw) => (
                                <button
                                  key={fw}
                                  type="button"
                                  onClick={() =>
                                    updateExperience(exp.id, (curr) => ({
                                      ...curr,
                                      bullets: curr.bullets.map((b, i) =>
                                        i === bIdx
                                          ? {
                                              ...b,
                                              framework:
                                                fw as ResumeBulletFramework,
                                            }
                                          : b
                                      ),
                                    }))
                                  }
                                  className={`min-w-0 rounded px-2 py-1 text-left text-[11px] font-semibold leading-snug ${
                                    bullet.framework === fw
                                      ? "bg-slate-900 text-white"
                                      : "text-slate-600 hover:bg-slate-100"
                                  }`}
                                >
                                  {fw === "XYZ"
                                    ? "XYZ (Accomplished X as measured by Y by doing Z)"
                                    : "CAR (Challenge → Action → Result)"}
                                </button>
                              ))}
                            </div>
                          </div>

                          <span
                            className={`shrink-0 whitespace-nowrap text-[11px] font-medium ${
                              wordCount > MAX_BULLET_WORDS
                                ? "font-bold text-amber-700"
                                : "text-slate-500"
                            }`}
                          >
                            {wordCount}/{MAX_BULLET_WORDS} words
                          </span>
                        </div>

                        <div className="mt-2.5 grid grid-cols-1 gap-4 lg:grid-cols-2">
                          <label className="block min-w-0 text-[11px] font-medium text-slate-600">
                            Raw Draft / Brain Dump (Not Exported)
                            <textarea
                              rows={3}
                              value={bullet.rawText}
                              onChange={(e) =>
                                updateExperience(exp.id, (curr) => ({
                                  ...curr,
                                  bullets: curr.bullets.map((b, i) =>
                                    i === bIdx
                                      ? { ...b, rawText: e.target.value }
                                      : b
                                  ),
                                }))
                              }
                              placeholder="Jot down what you did and your real outcome..."
                              className="mt-1 min-h-[88px] w-full min-w-0 rounded border border-slate-200 bg-slate-50 p-2 text-xs text-slate-800"
                            />
                          </label>

                          <label className="block min-w-0 text-[11px] font-medium text-slate-700">
                            Final ATS Resume Bullet ({bullet.framework})
                            <textarea
                              id={`bullet-final-${exp.id}-${bIdx}`}
                              rows={3}
                              value={bullet.finalBullet}
                              onChange={(e) =>
                                updateExperience(exp.id, (curr) => ({
                                  ...curr,
                                  bullets: curr.bullets.map((b, i) =>
                                    i === bIdx
                                      ? { ...b, finalBullet: e.target.value }
                                      : b
                                  ),
                                }))
                              }
                              placeholder={
                                bullet.framework === "XYZ"
                                  ? "Front-load outcome X, quantified by Y, achieved by executing Z..."
                                  : "Front-load playbook outcome resolving challenge C via action A..."
                              }
                              className="mt-1 min-h-[88px] w-full min-w-0 rounded border border-slate-300 bg-white p-2 text-xs text-slate-900"
                            />
                          </label>
                        </div>

                        {/* Draft blockers: editable now, but the export gate will refuse them */}
                        {preflight.issues
                          .filter((i) => i.roleId === exp.id && i.bulletIndex === bIdx)
                          .map((i, n) => (
                            <p
                              key={`${i.code}-${n}`}
                              role="note"
                              data-preflight-code={i.code}
                              className="mt-2 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] text-amber-950"
                            >
                              <strong>Draft — blocked from export:</strong> {i.message}
                            </p>
                          ))}

                        {/* Verified Metrics Tag Lock */}
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-semibold text-slate-600">
                            Verified Metrics:
                          </span>
                          {bullet.verifiedMetrics.map((metric, mIdx) => (
                            <span
                              key={mIdx}
                              className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 ring-1 ring-emerald-200"
                            >
                              {metric}
                              <button
                                type="button"
                                aria-label={`Remove verified metric ${metric}`}
                                onClick={() =>
                                  updateExperience(exp.id, (curr) => ({
                                    ...curr,
                                    bullets: curr.bullets.map((b, i) =>
                                      i === bIdx
                                        ? {
                                            ...b,
                                            verifiedMetrics:
                                              b.verifiedMetrics.filter(
                                                (_, idx) => idx !== mIdx
                                              ),
                                          }
                                        : b
                                    ),
                                  }))
                                }
                                className="text-emerald-600 hover:text-emerald-900"
                              >
                                ×
                              </button>
                            </span>
                          ))}

                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <input
                              type="text"
                              value={metricInput}
                              onChange={(e) =>
                                setMetricDrafts((prev) => ({
                                  ...prev,
                                  [metricKey]: e.target.value,
                                }))
                              }
                              placeholder="Add verified metric..."
                              className="w-48 min-w-0 max-w-full rounded border border-slate-300 px-2 py-1 text-[11px]"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const trimmed = metricInput.trim();
                                if (!trimmed) return;
                                updateExperience(exp.id, (curr) => ({
                                  ...curr,
                                  bullets: curr.bullets.map((b, i) =>
                                    i === bIdx
                                      ? {
                                          ...b,
                                          verifiedMetrics: [
                                            ...b.verifiedMetrics,
                                            trimmed,
                                          ],
                                        }
                                      : b
                                  ),
                                }));
                                setMetricDrafts((prev) => ({
                                  ...prev,
                                  [metricKey]: "",
                                }));
                              }}
                              className="shrink-0 whitespace-nowrap rounded bg-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-300"
                            >
                              + Lock Metric
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* 4. Isolated Step 9 Behavioral Interview STAR Vault (Never Exported to Resume) */}
                <div className="mt-5 rounded-lg border border-indigo-200 bg-indigo-50/40 p-3.5">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenStarVaultIds((prev) => ({
                        ...prev,
                        [exp.id]: !prev[exp.id],
                      }))
                    }
                    className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
                  >
                    <div className="min-w-0 flex-1 basis-64">
                      <span className="rounded bg-indigo-100 px-2 py-0.5 text-[11px] font-bold text-indigo-900">
                        Step 9 behavioral interview vault (optional)
                      </span>
                      <p className="mt-1 text-xs font-semibold text-slate-800">
                        Private STAR Story Notes — Strictly excluded from ATS
                        resumes &amp; LinkedIn sync
                      </p>
                    </div>
                    <span className="shrink-0 whitespace-nowrap text-xs font-semibold text-indigo-800">
                      {isStarOpen ? "Hide Vault ▲" : "Open Vault ▼"}
                    </span>
                  </button>

                  {isStarOpen && (
                    <div className="mt-3 grid grid-cols-1 gap-3 border-t border-indigo-100 pt-3 lg:grid-cols-2">
                      {(
                        [
                          ["situation", "Situation (Deal/Account Context)"],
                          ["task", "Task (Commercial Stakes / Obstacle)"],
                          ["action", "Action (Playbook / Execution)"],
                          ["result", "Spoken Result & Takeaway"],
                        ] as const
                      ).map(([fieldKey, label]) => (
                        <label
                          key={fieldKey}
                          className="block text-xs font-medium text-slate-700"
                        >
                          {label}
                          <textarea
                            rows={2}
                            value={exp.interviewStarNotes?.[fieldKey] ?? ""}
                            onChange={(e) =>
                              updateExperience(exp.id, (curr) => ({
                                ...curr,
                                interviewStarNotes: {
                                  situation:
                                    curr.interviewStarNotes?.situation ?? "",
                                  task: curr.interviewStarNotes?.task ?? "",
                                  action: curr.interviewStarNotes?.action ?? "",
                                  result: curr.interviewStarNotes?.result ?? "",
                                  objectionOrFailureLesson:
                                    curr.interviewStarNotes
                                      ?.objectionOrFailureLesson ?? "",
                                  [fieldKey]: e.target.value,
                                },
                              }))
                            }
                            placeholder="Saved exclusively for Step 9 60–90s spoken interview scripts..."
                            className="mt-1 w-full rounded border border-indigo-200 bg-white p-2 text-xs text-slate-900"
                          />
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              </article>
              </React.Fragment>
            );
          })}
          {undoVisible && lastRemoval !== null && lastRemoval.removed.index >= value.workExperience.length && renderUndoBar()}

          {/* Skills: plain list plus the target-job tool selector (verified tools only) */}
          <section
            id="skills-section"
            aria-labelledby="skills-heading"
            data-testid="skills-section"
            className={`rounded-xl border bg-white p-5 shadow-sm ${
              fieldHighlights.skills ? "border-indigo-300 ring-1 ring-indigo-200" : "border-slate-200"
            }`}
          >
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <h3 id="skills-heading" className="text-base font-bold text-slate-900">
                Skills
              </h3>
              <StakeholderFieldBadge highlight={fieldHighlights.skills} />
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Printed as one plain comma-separated line. Tools belong here and next to action verbs in your bullets,
              never in the Scope &amp; Attainment Header.
            </p>

            <div className="mt-3 flex min-w-0 flex-wrap gap-1.5" data-testid="skills-list">
              {value.skills.length === 0 ? (
                <span className="text-xs text-slate-500">No skills yet.</span>
              ) : (
                value.skills.map((skill) => (
                  <span
                    key={skill}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-slate-300 bg-slate-50 py-1 pl-2.5 pr-1.5 text-[11px] font-medium text-slate-800"
                  >
                    {skill}
                    <button
                      type="button"
                      aria-label={`Remove ${skill} from Skills`}
                      onClick={() => onChange(removeSkillEntry(value, skill))}
                      className="shrink-0 whitespace-nowrap rounded-full px-1 leading-none text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                    >
                      ×
                    </button>
                  </span>
                ))
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input
                id="skills-add-input"
                type="text"
                value={skillDraft}
                onChange={(e) => {
                  setSkillDraft(e.target.value);
                  setSkillError("");
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  const res = addSkillEntry(value, skillDraft);
                  if (res.ok) {
                    onChange(res.resume);
                    setSkillDraft("");
                    setSkillError("");
                  } else setSkillError(res.reason);
                }}
                aria-label="Add a skill"
                placeholder="Add a skill, method or certification keyword"
                className="min-w-0 flex-1 basis-56 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              />
              <button
                type="button"
                onClick={() => {
                  const res = addSkillEntry(value, skillDraft);
                  if (res.ok) {
                    onChange(res.resume);
                    setSkillDraft("");
                    setSkillError("");
                  } else setSkillError(res.reason);
                }}
                className="shrink-0 whitespace-nowrap rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                + Add skill
              </button>
            </div>
            {skillError && (
              <p role="alert" className="mt-1 text-[11px] font-medium text-rose-700">
                {skillError}
              </p>
            )}

            <div className="mt-4">
              <TargetToolSelector resume={value} onChange={onChange} targetProfile={targetProfile} />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

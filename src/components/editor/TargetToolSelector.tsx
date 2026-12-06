"use client";

import React, { useMemo, useState } from "react";
import type { ResumeData } from "../../lib/schema/resumeSchema";
import type { TargetCompanyProfile } from "../../lib/target/schema";
import {
  applyJobRelevantTools,
  buildToolSyncPlan,
  jdToolGaps,
  setSkillTool,
  type ToolBadge,
} from "../../lib/resume/toolSync";

/**
 * Target-Job Tool Selector. Lists every tool the candidate verified on a role, badges each against
 * the analyzed job ("Matches Target JD", "Matches Target Track", "Other Verified Tool") and syncs
 * the job-relevant ones into the resume's Skills list. Only verified tools are ever offered: a tool
 * that only the job description names is shown as a gap, never added.
 */

export interface TargetToolSelectorProps {
  resume: ResumeData;
  onChange: (next: ResumeData) => void;
  targetProfile?: TargetCompanyProfile | null;
  /** "compact" is the Tab 2 quick-sync: counts, gaps and the apply button, without the toggle list. */
  variant?: "full" | "compact";
}

const BADGE_STYLE: Record<ToolBadge, string> = {
  "Matches Target JD": "border-emerald-300 bg-emerald-50 text-emerald-900",
  "Matches Target Track": "border-sky-300 bg-sky-50 text-sky-900",
  "Other Verified Tool": "border-slate-300 bg-slate-50 text-slate-700",
};

export function TargetToolSelector({ resume, onChange, targetProfile = null, variant = "full" }: TargetToolSelectorProps) {
  const [message, setMessage] = useState("");
  const plan = useMemo(() => buildToolSyncPlan(resume, targetProfile), [resume, targetProfile]);
  const gaps = useMemo(() => jdToolGaps(resume, targetProfile), [resume, targetProfile]);
  const compact = variant === "compact";
  const jdMatches = plan.items.filter((i) => i.tier !== null);
  const nothingToDo = plan.wouldAdd.length === 0 && plan.wouldRemove.length === 0;

  const apply = () => {
    onChange(applyJobRelevantTools(resume, plan));
    const parts = [
      plan.wouldAdd.length ? `added ${plan.wouldAdd.join(", ")}` : "",
      plan.wouldRemove.length ? `removed ${plan.wouldRemove.join(", ")}` : "",
    ].filter(Boolean);
    setMessage(parts.length ? `Skills updated: ${parts.join("; ")}.` : "Skills already match the job-relevant tools.");
  };

  return (
    <section
      aria-label="Target-job tool selector"
      data-testid={compact ? "tool-sync-compact" : "target-tool-selector"}
      className="min-w-0 rounded-lg border border-slate-200 bg-white p-3 sm:p-4"
    >
      <h4 className="text-sm font-bold text-slate-800">
        {compact ? "Sync verified tools to Skills" : "Target-job tool selector"}
      </h4>
      <p className="mt-1 text-xs leading-relaxed text-slate-600">
        {plan.targetLoaded
          ? "Ranked against the job you analyzed in Tab 2. Only tools you selected on a role are listed."
          : "Only tools you selected on a role are listed. Analyze a job in Tab 2 to rank them against its description."}
      </p>

      {plan.items.length === 0 ? (
        <p className="mt-3 text-xs text-slate-500">
          No verified tools yet. Pick the tools you really used in each role above, then come back to choose
          which ones to show for this application.
        </p>
      ) : compact ? (
        <p className="mt-3 text-xs text-slate-700" data-testid="tool-sync-summary">
          {plan.items.length} verified tool{plan.items.length === 1 ? "" : "s"}
          {plan.targetLoaded ? ` · ${jdMatches.length} match${jdMatches.length === 1 ? "es" : ""} the job description` : ""}
          {` · ${plan.recommended.length} recommended for Skills`}
        </p>
      ) : (
        <ul className="mt-3 space-y-2" data-testid="tool-sync-list">
          {plan.items.map((item) => (
            <li key={item.tool} className="flex min-w-0 flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={item.onResume}
                onClick={() => {
                  setMessage("");
                  onChange(setSkillTool(resume, item.tool, !item.onResume));
                }}
                className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                  item.onResume
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-100"
                }`}
              >
                {item.onResume ? "✓ " : ""}
                {item.tool}
              </button>
              <span
                className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-medium ${BADGE_STYLE[item.badge]}`}
              >
                {item.badge}
                {item.tier ? ` · Tier ${item.tier}` : ""}
              </span>
              <span className="min-w-0 break-words text-[11px] text-slate-500">Used at {item.roles.join("; ")}</span>
            </li>
          ))}
        </ul>
      )}

      {gaps.length > 0 && (
        <p className="mt-3 text-xs leading-relaxed text-amber-900" data-testid="tool-sync-gaps">
          <strong>Named in the job but not verified on any role:</strong> {gaps.join(", ")}. They are not added to
          Skills. If you really used one, select it on that role first.
        </p>
      )}

      {plan.items.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={apply}
            disabled={nothingToDo && plan.recommended.length === 0}
            className="max-w-full shrink-0 whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-2 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300 sm:px-3.5 sm:text-xs"
          >
            Apply Job-Relevant Tools to Resume Skills
          </button>
          <span className="min-w-0 flex-1 basis-56 text-[11px] text-slate-500" data-testid="tool-sync-preview">
            {nothingToDo
              ? plan.recommended.length
                ? "Skills already match."
                : "Nothing is job-relevant yet."
              : [
                  plan.wouldAdd.length ? `Adds ${plan.wouldAdd.join(", ")}.` : "",
                  plan.wouldRemove.length ? `Removes ${plan.wouldRemove.join(", ")}.` : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
          </span>
        </div>
      )}
      {message && (
        <p role="status" className="mt-2 text-xs font-medium text-emerald-800">
          {message}
        </p>
      )}
    </section>
  );
}

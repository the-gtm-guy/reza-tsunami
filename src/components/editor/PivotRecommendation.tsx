"use client";

import React, { useMemo } from "react";
import type { ResumeData } from "../../lib/schema/resumeSchema";
import { detectPivot, verifiedTransferableThemes } from "../../lib/resume/pivot";
import { trackLabel } from "../../lib/resume/roleTracks";

export interface PivotRecommendationProps {
  resume: ResumeData;
  /** Where it is shown (used for the test id): "design" (Tab 3) or "tailor" (Tab 2). */
  context: "design" | "tailor";
  /** One-click switch to the HybridPivot template. Omit to show the recommendation only. */
  onUseHybridPivot?: () => void;
  className?: string;
}

/**
 * Transferable Pivot Mode hint: shown only when the Target Role Track differs from the most
 * recent role's own scorecard. Recommends HybridPivot (Summary + Skills above Work Experience)
 * and lists capabilities the candidate's own history verifiably shows. It never changes a past
 * job title or adds a claim.
 */
export function PivotRecommendation({ resume, context, onUseHybridPivot, className = "" }: PivotRecommendationProps) {
  const pivot = useMemo(() => detectPivot(resume), [resume]);
  const themes = useMemo(() => (pivot.isPivot ? verifiedTransferableThemes(resume) : []), [pivot.isPivot, resume]);
  if (!pivot.isPivot || !pivot.mostRecentTrack) return null;
  const from = trackLabel(pivot.mostRecentTrack);

  return (
    <aside
      data-testid={`pivot-recommendation-${context}`}
      className={`min-w-0 rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-950 ${className}`}
    >
      <p className="font-semibold">
        Transferable Pivot Mode: {from} → {pivot.targetLabel}
      </p>
      <p className="mt-1 leading-relaxed text-indigo-900/90">
        Your Target Role Track differs from your most recent role&apos;s scorecard. Consider the{" "}
        <strong>HybridPivot</strong> template: it places your Summary and Skills (core competencies) above
        Work Experience, so transferable strengths are read before non-matching past titles. Your past job
        titles and scorecards stay exactly as you entered them.
      </p>
      {themes.length > 0 ? (
        <p className="mt-1.5 break-words">
          <span className="font-medium">Verified transferable strengths:</span>{" "}
          {themes.map((t) => t.label).join(" · ")}
        </p>
      ) : (
        <p className="mt-1.5 text-indigo-900/80">
          No transferable strength is verified yet. Add finished XYZ / CAR wins (or scorecard tags) that show the
          work a {pivot.targetLabel} role does — nothing is inferred from the job description.
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {pivot.templateAlreadyHybrid ? (
          <span className="rounded bg-white/70 px-2 py-0.5 text-[11px] font-medium text-indigo-900" data-testid="pivot-hybrid-active">
            ✓ HybridPivot is already selected
          </span>
        ) : (
          onUseHybridPivot && (
            <button
              type="button"
              onClick={onUseHybridPivot}
              className="shrink-0 whitespace-nowrap rounded-md bg-indigo-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-indigo-800"
            >
              Use HybridPivot
            </button>
          )
        )}
        {pivot.noPriorRoleInTarget && (
          <span className="text-[11px] text-indigo-900/80">
            None of your roles used the {pivot.targetLabel} scorecard — that&apos;s fine; tailoring frames your verified
            wins and lists real gaps instead of inventing them.
          </span>
        )}
      </div>
    </aside>
  );
}

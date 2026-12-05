"use client";

import React from "react";
import type { TargetCompanyProfile } from "../../lib/target/schema";

export function TargetBreakdownCard({
  profile,
}: {
  profile: TargetCompanyProfile;
}) {
  const {
    atsPlatform,
    recommendedFormat,
    formatRationale,
    targetJobTitle,
    tiers,
    companyIndicators,
    fetchNotes,
  } = profile;

  const formatLabel =
    recommendedFormat === "PDF_OR_DOCX" ? "PDF or DOCX" : "DOCX (Default)";

  return (
    <section
      aria-label="Target Role and Company Breakdown"
      data-testid="target-breakdown-card"
      className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-800"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900">
            Target Role &amp; Company Breakdown
          </h4>
          {targetJobTitle && (
            <p className="mt-0.5 font-semibold text-slate-900">
              {targetJobTitle}
              {companyIndicators.companyName
                ? ` · ${companyIndicators.companyName}`
                : ""}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            data-testid="detected-ats-badge"
            className="rounded-full bg-slate-900 px-2.5 py-0.5 text-[11px] font-semibold text-white"
          >
            ATS: {atsPlatform}
          </span>
          <span
            data-testid="recommended-format-badge"
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              recommendedFormat === "PDF_OR_DOCX"
                ? "bg-emerald-100 text-emerald-900"
                : "bg-amber-100 text-amber-950"
            }`}
          >
            Format: {formatLabel}
          </span>
        </div>
      </div>

      <p className="text-[11px] text-slate-600">{formatRationale}</p>

      {/* 3-Tier Keyword Chips */}
      <div className="space-y-2">
        {(
          [
            [
              "Tier 1 · Must-Have Skills, Tools & Title",
              tiers.tier1,
              "bg-slate-900 text-white",
            ],
            [
              "Tier 2 · Core Competencies",
              tiers.tier2,
              "bg-sky-100 text-sky-950",
            ],
            [
              "Tier 3 · Domain & Company Terminology",
              tiers.tier3,
              "bg-slate-200 text-slate-800",
            ],
          ] as const
        ).map(
          ([label, list, chipClass]) =>
            list.length > 0 && (
              <div key={label}>
                <span className="block text-[11px] font-bold text-slate-700">
                  {label}
                </span>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {list.slice(0, 14).map((kw) => (
                    <span
                      key={`${kw.tier}-${kw.term}`}
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${chipClass}`}
                    >
                      {kw.term}
                      {kw.acronym ? ` (${kw.acronym})` : ""}
                    </span>
                  ))}
                </div>
              </div>
            ),
        )}
      </div>

      {/* Company Mission, Values, Top 3 Business Problems & Tone */}
      {(companyIndicators.missionStatement ||
        companyIndicators.culturalValues.length > 0 ||
        companyIndicators.topBusinessProblems.length > 0) && (
        <div className="space-y-2 border-t border-slate-200 pt-2.5">
          {companyIndicators.missionStatement && (
            <div>
              <span className="text-[11px] font-bold text-slate-700">
                Mission Priority:
              </span>{" "}
              <span className="text-[11px] text-slate-700">
                {companyIndicators.missionStatement}
              </span>
            </div>
          )}

          {companyIndicators.topBusinessProblems.length > 0 && (
            <div>
              <span className="block text-[11px] font-bold text-slate-700">
                Top Business Problems to Solve
              </span>
              <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-[11px] text-slate-700">
                {companyIndicators.topBusinessProblems.map((prob, idx) => (
                  <li key={idx}>{prob}</li>
                ))}
              </ol>
            </div>
          )}

          {companyIndicators.culturalValues.length > 0 && (
            <div>
              <span className="block text-[11px] font-bold text-slate-700">
                Stated Cultural Values
              </span>
              <div className="mt-1 flex flex-wrap gap-1">
                {companyIndicators.culturalValues.map((val) => (
                  <span
                    key={val}
                    className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] text-slate-700"
                  >
                    {val}
                  </span>
                ))}
              </div>
            </div>
          )}

          {companyIndicators.toneProfile && (
            <p className="text-[11px] text-slate-600">
              <strong>Tone profile:</strong> {companyIndicators.toneProfile}
            </p>
          )}
        </div>
      )}

      {fetchNotes.length > 0 && (
        <ul className="space-y-1 border-t border-slate-200 pt-2 text-[11px] text-slate-600">
          {fetchNotes.map((n, i) => (
            <li key={i}>
              <strong className="capitalize">
                {n.field === "jobPostingUrl" ? "Job URL" : "Company URL"}:
              </strong>{" "}
              {n.note}
            </li>
          ))}
        </ul>
      )}

      <p className="border-t border-slate-200 pt-2 text-[11px] text-slate-500">
        Prioritization context only: unmatched keywords stay in Honest Gaps and
        are never added as candidate evidence.
      </p>
    </section>
  );
}

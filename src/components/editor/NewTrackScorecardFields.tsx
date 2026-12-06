"use client";

import React from "react";
import {
  ENABLEMENT_PROGRAMS,
  ENABLEMENT_TOOLS,
  REVOPS_REMIT,
  REVOPS_TOOLS,
  SALES_OPS_REMIT,
  SALES_OPS_TOOLS,
  SDM_PROGRAMS,
  SDM_TOOLS,
  emptyEnablementScope,
  emptyRevOpsScope,
  emptySalesOpsScope,
  emptySdmScope,
  type RoleTrack,
  type ScopeHeader,
} from "../../lib/schema/resumeSchema";

/**
 * Scorecard editors for the four 2026.2 tracks (Sales Development Manager, Sales Enablement,
 * RevOps, Sales Operations Management). Every field is optional and starts blank — nothing is
 * pre-filled, so candidates with partial records or non-quota history are never blocked.
 * Role-level programs / remits / tools are toggles (they feed Skills, LinkedIn and STAR prep,
 * not the resume header).
 */

type Group = "sdm" | "enablement" | "revops" | "salesOps";

interface FieldSpec {
  key: string;
  label: string;
  kind: "usd" | "pct" | "int" | "text";
  placeholder: string;
  /** DOM id prefix (the role id is appended) for Jump-to-Fix / guardrail focus targets. */
  idPrefix?: string;
  max?: number;
}

interface TagSpec {
  key: string;
  label: string;
  options: readonly string[];
}

interface TrackSpec {
  group: Group;
  empty: () => Record<string, unknown>;
  fields: FieldSpec[];
  tags: TagSpec[];
  maskNote: string;
}

export const NEW_TRACK_SPECS: Partial<Record<RoleTrack, TrackSpec>> = {
  SALES_DEVELOPMENT_MANAGER: {
    group: "sdm",
    empty: () => emptySdmScope() as unknown as Record<string, unknown>,
    fields: [
      { key: "teamSize", label: "Reps Managed", kind: "int", placeholder: "Headcount", idPrefix: "sdm-team-size" },
      { key: "teamQuotaAttainmentPct", label: "Team Quota Attainment (%)", kind: "pct", placeholder: "Verified %", idPrefix: "sdm-team-attainment", max: 1000 },
      { key: "pctRepsAtQuota", label: "% of Reps at Quota", kind: "pct", placeholder: "Verified %", idPrefix: "sdm-reps-at-quota", max: 100 },
      { key: "teamPipelineSourced", label: "Team Pipeline Sourced ($)", kind: "usd", placeholder: "Verified $", idPrefix: "sdm-team-pipeline" },
      { key: "avgRampTime", label: "Average Ramp Time", kind: "text", placeholder: "e.g., 45 days", idPrefix: "sdm-ramp" },
      { key: "sqoConversionRate", label: "SQO Conversion (%)", kind: "pct", placeholder: "Verified %", idPrefix: "sdm-sqo-conversion", max: 100 },
    ],
    tags: [
      { key: "programsAndCoaching", label: "Programs & Coaching", options: SDM_PROGRAMS },
      { key: "tools", label: "Tools", options: SDM_TOOLS },
    ],
    maskNote: "Mask Raw Dollar Quotas hides the team pipeline $. Team size, attainment %, % of reps at quota, ramp time and SQO conversion stay visible.",
  },
  SALES_ENABLEMENT: {
    group: "enablement",
    empty: () => emptyEnablementScope() as unknown as Record<string, unknown>,
    fields: [
      { key: "supportedOrgSize", label: "Org Supported", kind: "text", placeholder: "e.g., 65 AEs & 25 SDRs", idPrefix: "enablement-org" },
      { key: "rampTimeReduction", label: "Ramp-Time Reduction", kind: "text", placeholder: "e.g., Ramp cut from 6 to 4 months", idPrefix: "enablement-ramp" },
      { key: "adoptionOrCertificationPct", label: "Adoption / Certification (%)", kind: "pct", placeholder: "Verified %", idPrefix: "enablement-adoption", max: 100 },
      { key: "winRateOrQuotaLift", label: "Win-Rate or Quota Lift", kind: "text", placeholder: "e.g., +6 pts win rate", idPrefix: "enablement-lift" },
    ],
    tags: [
      { key: "programsBuilt", label: "Programs Built", options: ENABLEMENT_PROGRAMS },
      { key: "tools", label: "Tools", options: ENABLEMENT_TOOLS },
    ],
    maskNote: "Mask Raw Dollar Quotas withholds any raw $ figure typed in these fields. Org size, ramp-time cut, adoption % and win-rate lift stay visible.",
  },
  REVOPS: {
    group: "revops",
    empty: () => emptyRevOpsScope() as unknown as Record<string, unknown>,
    fields: [
      { key: "orgOrRevenueScale", label: "Org or Revenue Scale", kind: "text", placeholder: "e.g., 120 GTM headcount", idPrefix: "revops-scale" },
      { key: "forecastAccuracyPct", label: "Forecast Accuracy (%)", kind: "pct", placeholder: "Verified %", idPrefix: "revops-forecast", max: 100 },
      { key: "funnelConversionLift", label: "Funnel Conversion Lift", kind: "text", placeholder: "e.g., MQL-to-SQL conversion up 18%", idPrefix: "revops-conversion" },
      { key: "cycleOrEfficiencyGain", label: "Cycle or Efficiency Gain", kind: "text", placeholder: "e.g., Sales cycle 21 days shorter", idPrefix: "revops-efficiency" },
    ],
    tags: [
      { key: "coreRemit", label: "Core Remit", options: REVOPS_REMIT },
      { key: "tools", label: "Tools", options: REVOPS_TOOLS },
    ],
    maskNote: "Mask Raw Dollar Quotas drops raw ARR $ clauses (for example \"$40M ARR\") but keeps GTM headcount, forecast accuracy, conversion lift and efficiency gains.",
  },
  SALES_OPS_MANAGEMENT: {
    group: "salesOps",
    empty: () => emptySalesOpsScope() as unknown as Record<string, unknown>,
    fields: [
      { key: "teamOrOrgSupported", label: "Team or Org Supported", kind: "text", placeholder: "e.g., 150-person sales org", idPrefix: "salesops-org" },
      { key: "forecastAccuracyPct", label: "Forecast Accuracy (%)", kind: "pct", placeholder: "Verified %", idPrefix: "salesops-forecast", max: 100 },
      { key: "dealDeskSlaTurnaround", label: "Deal Desk SLA Turnaround", kind: "text", placeholder: "e.g., 24 hours", idPrefix: "salesops-sla" },
      { key: "territoryQuotaScope", label: "Territory & Quota Scope", kind: "text", placeholder: "e.g., 14 territories · 3 segments", idPrefix: "salesops-planning" },
    ],
    tags: [
      { key: "coreRemit", label: "Core Remit", options: SALES_OPS_REMIT },
      { key: "tools", label: "Tools", options: SALES_OPS_TOOLS },
    ],
    maskNote: "Mask Raw Dollar Quotas drops raw quota / ARR $ totals but keeps the org supported, forecast accuracy, SLA turnaround and planning scope.",
  },
};

export function isNewTrack(track: RoleTrack): boolean {
  return track in NEW_TRACK_SPECS;
}

function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

export interface NewTrackScorecardFieldsProps {
  track: RoleTrack;
  roleId: string;
  scope: ScopeHeader;
  /** Functional update so concurrent edits never overwrite each other. */
  onPatch: (patch: (scope: ScopeHeader) => ScopeHeader) => void;
}

export function NewTrackScorecardFields({ track, roleId, scope, onPatch }: NewTrackScorecardFieldsProps) {
  const spec = NEW_TRACK_SPECS[track];
  if (!spec) return null;
  const { group } = spec;
  const values = ((scope[group] as unknown as Record<string, unknown> | undefined) ?? spec.empty()) as Record<string, unknown>;

  const setValue = (key: string, value: unknown) =>
    onPatch((s) => {
      const current = ((s[group] as unknown as Record<string, unknown> | undefined) ?? spec.empty()) as Record<string, unknown>;
      return { ...s, [group]: { ...current, [key]: value } } as ScopeHeader;
    });

  const toggleTag = (key: string, option: string) =>
    onPatch((s) => {
      const current = ((s[group] as unknown as Record<string, unknown> | undefined) ?? spec.empty()) as Record<string, unknown>;
      const list = (current[key] as string[] | undefined) ?? [];
      const next = list.includes(option) ? list.filter((x) => x !== option) : [...list, option];
      return { ...s, [group]: { ...current, [key]: next } } as ScopeHeader;
    });

  return (
    <div className="mt-4 space-y-3 border-t border-slate-200 pt-3" data-testid={`new-track-fields-${track}`}>
      <p className="text-[11px] text-slate-500">
        Every field is optional. Leave blank anything you did not track — nothing is pre-filled or estimated.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {spec.fields.map((f) => {
          const raw = values[f.key];
          const id = f.idPrefix ? `${f.idPrefix}-${roleId}` : undefined;
          if (f.kind === "text") {
            return (
              <label key={f.key} className="block min-w-0 text-xs font-medium text-slate-700">
                {f.label}
                <input
                  id={id}
                  type="text"
                  value={typeof raw === "string" ? raw : ""}
                  onChange={(e) => setValue(f.key, e.target.value)}
                  placeholder={f.placeholder}
                  className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                />
              </label>
            );
          }
          return (
            <label key={f.key} className="block min-w-0 text-xs font-medium text-slate-700">
              {f.label}
              <input
                id={id}
                type="number"
                min={0}
                max={f.max}
                step={f.kind === "int" ? 1 : "any"}
                value={typeof raw === "number" ? raw : ""}
                onChange={(e) => setValue(f.key, parseOptionalNumber(e.target.value))}
                placeholder={f.placeholder}
                className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
              />
            </label>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {spec.tags.map((t) => {
          const selected = (values[t.key] as string[] | undefined) ?? [];
          return (
            <div key={t.key} className="min-w-0">
              <span className="block text-xs font-medium text-slate-700">{t.label}</span>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {t.options.map((option) => {
                  const active = selected.includes(option);
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleTag(t.key, option)}
                      className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                        active
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-300 bg-white text-slate-700 hover:border-slate-400"
                      }`}
                    >
                      {option}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-[11px] text-slate-500">{spec.maskNote}</p>
    </div>
  );
}

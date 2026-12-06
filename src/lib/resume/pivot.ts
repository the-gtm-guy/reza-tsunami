/**
 * Transferable Pivot Mode — detects when the Target Role Track differs from the candidate's own
 * history and names the VERIFIED capabilities that bridge the gap.
 *
 * Zero fabrication: a theme only counts when the candidate's own export-ready resume lines or
 * the scorecard tags/fields they entered for that role show it. Nothing here writes a title,
 * a metric or a tool onto a past job; the output is used only to ORDER and FRAME what already
 * exists (tailoring rank, LinkedIn positioning, one interview question, a template hint).
 */
import type { ResumeData, RoleTrack, WorkExperienceEntry } from "../schema/resumeSchema.ts";
import { enablementOf, revopsOf, salesOpsOf, sdmOf } from "../schema/resumeSchema.ts";
import { isCompleteQuotaPeriod } from "./quotaPeriods.ts";
import { findStarNarrative, findUnresolvedPlaceholders } from "./bulletChecks.ts";
import { isCurrentRole } from "./mask.ts";
import { ROLE_TRACK_META, effectiveTrackOf, scorecardTagsFor, trackLabel } from "./roleTracks.ts";

export interface PivotBridge {
  roleId: string;
  roleTitle: string;
  company: string;
  from: RoleTrack;
  to: RoleTrack;
  /** "Transferable Bridge: Sales Development Manager → SDR / BDR" */
  label: string;
}

export interface PivotSummary {
  targetTrack: RoleTrack;
  targetLabel: string;
  mostRecentRoleId: string | null;
  mostRecentTrack: RoleTrack | null;
  /** The Target Role Track differs from the most recent role's own scorecard. */
  isPivot: boolean;
  /** No role on the resume is measured on the target track. */
  noPriorRoleInTarget: boolean;
  /** One bridge per role whose own scorecard differs from the target. */
  bridges: PivotBridge[];
  /** "HybridPivot" when pivoting (Summary + Core Competencies above Work Experience). */
  recommendedTemplate: "HybridPivot" | null;
  templateAlreadyHybrid: boolean;
}

const parseMonth = (d: string) => {
  const m = /^(\d{2})\/(\d{4})$/.exec(d);
  return m ? Number(m[2]) * 12 + Number(m[1]) : Number.NEGATIVE_INFINITY;
};

/** Current role first (most recent start), otherwise the most recent start date; ties keep resume order. */
export function mostRecentRole(resume: Pick<ResumeData, "workExperience">): WorkExperienceEntry | null {
  const roles = resume.workExperience.map((e, i) => ({ e, i }));
  if (!roles.length) return null;
  roles.sort(
    (a, b) =>
      Number(isCurrentRole(b.e)) - Number(isCurrentRole(a.e)) ||
      parseMonth(b.e.startDate) - parseMonth(a.e.startDate) ||
      a.i - b.i
  );
  return roles[0].e;
}

export function bridgeLabel(from: RoleTrack, to: RoleTrack): string {
  return `Transferable Bridge: ${trackLabel(from)} → ${trackLabel(to)}`;
}

export function detectPivot(resume: Pick<ResumeData, "roleTrack" | "workExperience" | "templateSettings">): PivotSummary {
  const target = resume.roleTrack;
  const recent = mostRecentRole(resume);
  const recentTrack = recent ? effectiveTrackOf(resume, recent) : null;
  const bridges: PivotBridge[] = [];
  for (const e of resume.workExperience) {
    const from = effectiveTrackOf(resume, e);
    if (from === target) continue;
    bridges.push({ roleId: e.id, roleTitle: e.roleTitle, company: e.company, from, to: target, label: bridgeLabel(from, target) });
  }
  const isPivot = recentTrack !== null && recentTrack !== target;
  const noPriorRoleInTarget = resume.workExperience.length > 0 && bridges.length === resume.workExperience.length;
  return {
    targetTrack: target,
    targetLabel: trackLabel(target),
    mostRecentRoleId: recent?.id ?? null,
    mostRecentTrack: recentTrack,
    isPivot,
    noPriorRoleInTarget,
    bridges,
    recommendedTemplate: isPivot ? "HybridPivot" : null,
    templateAlreadyHybrid: resume.templateSettings.templateId === "HybridPivot",
  };
}

// ---------------------------------------------------------------------------------------------
// Transferable themes (closed vocabulary per TARGET track)
// ---------------------------------------------------------------------------------------------

export interface TransferableTheme {
  id: string;
  /** Recruiter-facing capability, e.g. "Onboarding ramp-time cuts". */
  label: string;
  /** Generic words (case-insensitive). Never product names — those are matched exactly below. */
  words: RegExp;
  /** Scorecard tags (programs / remits / products) that also prove the theme when selected. */
  tags: readonly string[];
  /** Scorecard fields that prove the theme when the candidate entered them. */
  fields?: readonly ScorecardFact[];
}

type ScorecardFact =
  | "sdm.teamQuotaAttainmentPct"
  | "sdm.pctRepsAtQuota"
  | "sdm.teamPipelineSourced"
  | "sdm.avgRampTime"
  | "sdm.sqoConversionRate"
  | "sdm.teamSize"
  | "enablement.rampTimeReduction"
  | "enablement.adoptionOrCertificationPct"
  | "enablement.winRateOrQuotaLift"
  | "revops.forecastAccuracyPct"
  | "revops.funnelConversionLift"
  | "revops.cycleOrEfficiencyGain"
  | "salesOps.forecastAccuracyPct"
  | "salesOps.dealDeskSlaTurnaround"
  | "salesOps.territoryQuotaScope"
  | "sdr.sqoOrMeetingAttainmentPct"
  | "sdr.pipelineSourcedUsd"
  | "ae.winRate"
  | "cs.nrrPct"
  | "cs.grrPct";

const OUTBOUND: TransferableTheme = {
  id: "outbound_playbooks",
  label: "Hands-on outbound playbooks",
  words: /\b(?:outbound|playbooks?|sequenc(?:e|es|ed|ing)|cadences?|cold[- ]call(?:s|ing)?|prospect(?:s|ed|ing)?)\b/i,
  tags: ["Outbound Playbooks", "Outreach", "Salesloft", "Sales Playbooks"],
};
const SIGNALS: TransferableTheme = {
  id: "signal_enrichment",
  label: "Signal-based enrichment",
  words: /\b(?:signals?|intent|triggers?|enrich(?:ed|ment|ing)?|waterfall)\b/i,
  tags: ["Clay", "Apollo", "Intent Triggers", "Waterfall Enrichment", "LeanData"],
};
const PIPELINE: TransferableTheme = {
  id: "pipeline_conversion",
  label: "Pipeline conversion",
  words: /\b(?:pipeline|SQOs?|SQLs?|meetings?\s+(?:booked|set|held)|conversion|converted)\b/i,
  tags: [],
  fields: ["sdm.teamPipelineSourced", "sdm.sqoConversionRate", "sdr.sqoOrMeetingAttainmentPct", "sdr.pipelineSourcedUsd"],
};
const COACHING: TransferableTheme = {
  id: "call_coaching",
  label: "Call coaching",
  words: /\b(?:coach(?:ed|es|ing)?|mentor(?:ed|ing)?|call reviews?|role[- ]?play(?:s|ed|ing)?|certif(?:y|ied|ication|ications))\b/i,
  tags: ["Call Coaching", "Gong"],
};
const RAMP: TransferableTheme = {
  id: "onboarding_ramp",
  label: "Onboarding ramp-time cuts",
  words: /\b(?:onboard(?:ed|ing)?|ramp(?:ed|ing)?|time[- ]to[- ](?:first|productivity|value))\b/i,
  tags: ["Onboarding", "Onboarding TTFV"],
  fields: ["sdm.avgRampTime", "enablement.rampTimeReduction"],
};
const ATTAINMENT_LIFT: TransferableTheme = {
  id: "rep_attainment",
  label: "Rep attainment lift",
  words: /\b(?:reps?\s+(?:at|hitting|above|to)\s+quota|team\s+(?:quota|attainment)|attainment|win[- ]rate)\b/i,
  tags: [],
  fields: ["sdm.teamQuotaAttainmentPct", "sdm.pctRepsAtQuota", "enablement.winRateOrQuotaLift", "ae.winRate"],
};
const METHOD: TransferableTheme = {
  id: "methodology_rollout",
  label: "Playbook & methodology rollout",
  words: /\b(?:playbooks?|methodolog(?:y|ies)|talk tracks?|messaging|training|curricul(?:um|a)|enablement)\b/i,
  tags: ["Outbound Playbooks", "Sales Playbooks", "SKO", "Deal Inspection", "MEDDPICC", "MEDDIC", "Challenger", "SPIN", "Command of the Message", "Highspot", "Seismic", "Mindtickle", "Showpad"],
  fields: ["enablement.adoptionOrCertificationPct"],
};
const CRM: TransferableTheme = {
  id: "crm_workflows",
  label: "CRM workflows & automation",
  words: /\b(?:CRM|workflows?|automat(?:e|ed|es|ing|ion)|routing|lead routing|field architecture)\b/i,
  tags: ["Salesforce", "HubSpot", "CRM Architecture", "LeanData", "Data Hygiene"],
};
const FUNNEL: TransferableTheme = {
  id: "funnel_analytics",
  label: "Funnel conversion analytics",
  words: /\b(?:conversion|funnel|attribution|dashboards?|analytics|reporting|SQL)\b/i,
  tags: ["Funnel Attribution", "SQL/BI", "Excel/SQL", "Marketo"],
  fields: ["revops.funnelConversionLift", "sdm.sqoConversionRate"],
};
const FORECAST: TransferableTheme = {
  id: "forecasting_cadence",
  label: "Forecasting cadence",
  words: /\b(?:forecast(?:s|ed|ing)?|pipeline\s+(?:reviews?|inspection|hygiene)|deal reviews?|commit calls?)\b/i,
  tags: ["Clari", "Forecasting Cadence", "Deal Inspection"],
  fields: ["revops.forecastAccuracyPct", "salesOps.forecastAccuracyPct"],
};
const TERRITORY: TransferableTheme = {
  id: "territory_stack",
  label: "Territory & tech-stack ownership",
  words: /\b(?:territor(?:y|ies)|quota\s+(?:model(?:s|ing)?|setting|planning)|capacity plan(?:s|ning)?|tech stack|tooling|consolidat(?:e|ed|ing|ion)|data hygiene)\b/i,
  tags: ["Territory Design", "Territory & Quota Modeling", "Tech Stack Consolidation", "Quota & Territory Planning", "Anaplan"],
  fields: ["salesOps.territoryQuotaScope"],
};

/** Capabilities that prove readiness for each TARGET track, best-first. */
export const TRANSFERABLE_THEMES: Record<RoleTrack, readonly TransferableTheme[]> = {
  SDR_BDR: [OUTBOUND, SIGNALS, PIPELINE, { ...TERRITORY, id: "territory_icp", label: "Territory & ICP targeting", tags: ["Territory Design"], fields: [] }],
  ACCOUNT_EXECUTIVE: [
    {
      id: "deal_execution",
      label: "Deal execution & qualification",
      words: /\b(?:clos(?:e|ed|ing)|deals?|qualif(?:y|ied|ication)|negotiat(?:e|ed|ion)|champions?|mutual (?:action|close) plans?)\b/i,
      tags: ["MEDDPICC", "MEDDIC", "Challenger", "SPIN", "Command of the Message"],
      fields: ["ae.winRate"],
    },
    { ...PIPELINE, id: "pipeline_generation", label: "Self-sourced pipeline" },
    {
      id: "multi_threading",
      label: "Multi-threaded stakeholder management",
      words: /\b(?:stakeholders?|multi-?thread(?:ed|ing)?|executive sponsors?|buying (?:group|committee)|procurement)\b/i,
      tags: [],
    },
    COACHING,
  ],
  CUSTOMER_SUCCESS: [
    {
      id: "retention",
      label: "Retention & renewals",
      words: /\b(?:retention|retain(?:ed|ing)?|renewals?|churn|GRR|NRR)\b/i,
      tags: ["Health Scoring", "EBR/QBR Playbooks"],
      fields: ["cs.nrrPct", "cs.grrPct"],
    },
    { ...RAMP, label: "Onboarding & adoption" },
    {
      id: "expansion",
      label: "Expansion & upsell",
      words: /\b(?:expansion|upsell(?:s|ing)?|cross-sell(?:s|ing)?)\b/i,
      tags: [],
    },
  ],
  GENERAL: [
    {
      id: "process_improvement",
      label: "Process improvement",
      words: /\b(?:process(?:es)?|cycle time|automat(?:e|ed|ion)|streamlin(?:e|ed|ing)|SLA)\b/i,
      tags: [],
    },
    {
      id: "cross_functional",
      label: "Cross-functional leadership",
      words: /\b(?:cross-functional|stakeholders?|aligned|partnered)\b/i,
      tags: [],
    },
    { ...FUNNEL, id: "data_decisions", label: "Data-driven decisions" },
  ],
  SALES_DEVELOPMENT_MANAGER: [
    COACHING,
    { ...RAMP, label: "Onboarding & ramp" },
    OUTBOUND,
    PIPELINE,
    {
      id: "hiring",
      label: "Hiring & team building",
      words: /\b(?:hir(?:e|ed|es|ing)|recruit(?:ed|ing)?|promot(?:ed|ion|ions)|built (?:a|the) team)\b/i,
      tags: [],
      fields: ["sdm.teamSize"],
    },
  ],
  SALES_ENABLEMENT: [RAMP, COACHING, ATTAINMENT_LIFT, METHOD],
  REVOPS: [CRM, FUNNEL, FORECAST, TERRITORY],
  SALES_OPS_MANAGEMENT: [
    FORECAST,
    { ...TERRITORY, id: "territory_quota", label: "Territory & quota planning" },
    {
      id: "comp_deal_desk",
      label: "Comp & deal desk",
      words: /\b(?:comp(?:ensation)? plans?|commissions?|deal desk|pricing approvals?|discount approvals?)\b/i,
      tags: ["Comp Design", "Deal Desk", "CaptivateIQ", "Spiff"],
      fields: ["salesOps.dealDeskSlaTurnaround"],
    },
    CRM,
    {
      id: "exec_reporting",
      label: "Exec reporting",
      words: /\b(?:board|executive|exec)\s+(?:reporting|reports?|dashboards?|decks?)\b/i,
      tags: ["Board/Exec Reporting"],
    },
  ],
};

/** Is `fact` entered on this role (a number or non-blank text)? Only the role's OWN track counts. */
function factEntered(e: WorkExperienceEntry, track: RoleTrack, fact: ScorecardFact): boolean {
  const [group, key] = fact.split(".") as [string, string];
  const h = e.scopeHeader;
  const pick = (o: Record<string, unknown>) => {
    const v = o[key];
    return typeof v === "number" ? Number.isFinite(v) : typeof v === "string" ? v.trim().length > 0 : false;
  };
  if (group === "sdm" && track === "SALES_DEVELOPMENT_MANAGER") {
    const sdm = sdmOf(h);
    // Logged team attainment periods are team-quota / team-pipeline facts too.
    const rows = (sdm.quotaPeriods ?? []).filter(isCompleteQuotaPeriod);
    if (key === "teamQuotaAttainmentPct" && rows.some((p) => p.attainmentPct !== null)) return true;
    if (key === "teamPipelineSourced" && rows.some((p) => p.pipelineSourced !== null)) return true;
    return pick(sdm as unknown as Record<string, unknown>);
  }
  if (group === "enablement" && track === "SALES_ENABLEMENT") return pick(enablementOf(h) as unknown as Record<string, unknown>);
  if (group === "revops" && track === "REVOPS") return pick(revopsOf(h) as unknown as Record<string, unknown>);
  if (group === "salesOps" && track === "SALES_OPS_MANAGEMENT") return pick(salesOpsOf(h) as unknown as Record<string, unknown>);
  if (group === "sdr" && track === "SDR_BDR") return pick(h.sdr as unknown as Record<string, unknown>);
  if (group === "ae" && track === "ACCOUNT_EXECUTIVE") return pick(h.ae as unknown as Record<string, unknown>);
  if (group === "cs" && track === "CUSTOMER_SUCCESS") return pick(h.cs as unknown as Record<string, unknown>);
  return false;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Product / tag names are matched EXACTLY (case-sensitive, word-bounded): "a catalyst" ≠ Catalyst. */
const namesTag = (text: string, tag: string) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(tag)}(?![\\p{L}\\p{N}])`, "u").test(text);

/** Resume lines that can count as evidence: finished, no [..] scaffold, no STAR opener. */
export function evidenceLines(e: WorkExperienceEntry): string[] {
  return e.bullets
    .map((b) => b.finalBullet.trim())
    .filter((t) => t && !findUnresolvedPlaceholders(t).length && !findStarNarrative(t));
}

/** Themes of `target` that this ONE text shows (words or exactly-named tags). */
export function themesInText(text: string, target: RoleTrack): TransferableTheme[] {
  const t = text ?? "";
  if (!t.trim()) return [];
  return TRANSFERABLE_THEMES[target].filter((th) => th.words.test(t) || th.tags.some((tag) => namesTag(t, tag)));
}

export interface VerifiedTheme {
  id: string;
  label: string;
  /** Roles whose own evidence shows it (resume order). */
  roleIds: string[];
  /** Where the proof came from, e.g. `bullet:<roleId>:<index>`, `tag:<roleId>:Call Coaching`. */
  sources: string[];
}

/**
 * Themes of the TARGET track that the candidate's own history verifiably shows, best-first.
 * Evidence = export-ready resume lines, the role's own scorecard tags, and scorecard fields the
 * candidate entered on that role's own track. JD terms, global skills and other roles' tags never
 * count for a role.
 */
export function verifiedTransferableThemes(
  resume: Pick<ResumeData, "roleTrack" | "workExperience">,
  target: RoleTrack = resume.roleTrack
): VerifiedTheme[] {
  const out: VerifiedTheme[] = [];
  for (const th of TRANSFERABLE_THEMES[target]) {
    const roleIds: string[] = [];
    const sources: string[] = [];
    for (const e of resume.workExperience) {
      const track = effectiveTrackOf(resume, e);
      const tags = scorecardTagsFor(e.scopeHeader, track);
      const hit: string[] = [];
      evidenceLines(e).forEach((line, i) => {
        if (th.words.test(line) || th.tags.some((tag) => namesTag(line, tag))) hit.push(`bullet:${e.id}:${i}`);
      });
      for (const tag of [...tags.methods, ...tags.tools]) if (th.tags.includes(tag)) hit.push(`tag:${e.id}:${tag}`);
      for (const f of th.fields ?? []) if (factEntered(e, track, f)) hit.push(`field:${e.id}:${f}`);
      if (hit.length) {
        roleIds.push(e.id);
        sources.push(...hit);
      }
    }
    if (roleIds.length) out.push({ id: th.id, label: th.label, roleIds, sources });
  }
  return out;
}

/** Positioning cue used by LinkedIn / Tab 2 copy: "Sales Enablement" + verified themes. */
export function pivotCue(resume: Pick<ResumeData, "roleTrack" | "workExperience" | "templateSettings">): {
  pivot: PivotSummary;
  themes: VerifiedTheme[];
} {
  const pivot = detectPivot(resume);
  return { pivot, themes: pivot.isPivot ? verifiedTransferableThemes(resume) : [] };
}

export { ROLE_TRACK_META };

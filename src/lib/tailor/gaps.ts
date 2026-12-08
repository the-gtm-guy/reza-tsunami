import type {
  ResumeData,
  RoleTrack,
  ScopeHeader,
} from "../schema/resumeSchema.ts";
import type { TargetJobInput } from "./contract.ts";
import {
  AE_METHODOLOGIES,
  AE_TOOLS,
  CS_TOOLS,
  CS_SCALABLE_SYSTEMS,
  NEW_TRACK_TOOLS,
  SDR_STACK_TAGS,
  enablementOf,
  revopsOf,
  salesOpsOf,
  sdmOf,
} from "../schema/resumeSchema.ts";
import { scorecardTagsFor } from "../resume/roleTracks.ts";
import { proofMetricsOf } from "../resume/stakeholders.ts";
import { attestedToolNames, findCatalogTool } from "../resume/toolCatalog.ts";
import { termPresent } from "./target.ts";

/** This index answers only “do we have evidence of this requirement anywhere?”
 * It cannot generate a sentence or establish causality. A metric label is supplied
 * only if its actual field was entered; a derived percentage/band does not qualify. */
export function roleSignals(h: ScopeHeader, t: RoleTrack) {
  const skills: string[] = [],
    labels: string[] = [];
  const metric = (v: number | null, ...names: string[]) => {
    if (v !== null) labels.push(...names);
  };
  switch (t) {
    case "ACCOUNT_EXECUTIVE": {
      // Tools = the legacy AE array plus anything selected with the any-track picker (roleTools).
      const tags = scorecardTagsFor(h, t);
      skills.push(...tags.tools, ...tags.methods);
      metric(h.ae.winRate, "win rate");
      metric(h.ae.acv, "ACV", "annual contract value");
      if (h.ae.salesCycleLength) labels.push("sales cycle");
      if (h.ae.multiYearAttainment.some((y) => y.attainmentPct !== null))
        labels.push("quota attainment");
      break;
    }
    case "CUSTOMER_SUCCESS": {
      const tags = scorecardTagsFor(h, t);
      skills.push(...tags.tools, ...tags.methods);
      metric(h.cs.nrrPct, "NRR", "net revenue retention");
      metric(h.cs.grrPct, "GRR", "gross revenue retention");
      metric(h.cs.expansionArr, "expansion ARR");
      metric(h.cs.logoChurnPct, "logo churn");
      metric(h.cs.accountCount, "account count");
      break;
    }
    case "SDR_BDR":
      skills.push(...scorecardTagsFor(h, t).tools);
      metric(
        h.sdr.sqoOrMeetingAttainmentPct,
        h.sdr.quotaMetric || "SQO/Meeting quota",
      );
      metric(h.sdr.pipelineSourcedUsd, "qualified pipeline sourced");
      // Logged quota periods are SQO/Meeting quota proof too (and per-period pipeline proves sourcing).
      for (const row of h.sdr.quotaPeriods ?? []) {
        metric(row.attainmentPct, h.sdr.quotaMetric || "SQO/Meeting quota", "quota attainment");
        metric(row.pipelineSourced, "qualified pipeline sourced");
      }
      break;
    case "SALES_DEVELOPMENT_MANAGER": {
      const s = sdmOf(h), tags = scorecardTagsFor(h, t);
      skills.push(...tags.tools, ...tags.methods);
      metric(s.teamQuotaAttainmentPct, "team quota attainment");
      // Logged team attainment periods are team-quota proof too (and per-period pipeline proves sourcing).
      for (const row of s.quotaPeriods ?? []) {
        metric(row.attainmentPct, "team quota attainment");
        metric(row.pipelineSourced, "team pipeline sourced");
      }
      metric(s.pctRepsAtQuota, "reps at quota");
      metric(s.teamPipelineSourced, "team pipeline sourced");
      metric(s.sqoConversionRate, "SQO conversion");
      metric(s.teamSize, "people management", "team leadership");
      if (s.avgRampTime) labels.push("ramp time");
      break;
    }
    case "SALES_ENABLEMENT": {
      const s = enablementOf(h), tags = scorecardTagsFor(h, t);
      skills.push(...tags.tools, ...tags.methods);
      metric(s.adoptionOrCertificationPct, "certification", "adoption");
      if (s.rampTimeReduction) labels.push("ramp time");
      if (s.winRateOrQuotaLift) labels.push("win rate");
      break;
    }
    case "REVOPS": {
      const s = revopsOf(h), tags = scorecardTagsFor(h, t);
      skills.push(...tags.tools, ...tags.methods);
      metric(s.forecastAccuracyPct, "forecast accuracy", "forecasting");
      if (s.funnelConversionLift) labels.push("funnel conversion");
      if (s.cycleOrEfficiencyGain) labels.push("pipeline velocity");
      break;
    }
    case "SALES_OPS_MANAGEMENT": {
      const s = salesOpsOf(h), tags = scorecardTagsFor(h, t);
      skills.push(...tags.tools, ...tags.methods);
      metric(s.forecastAccuracyPct, "forecast accuracy", "forecasting");
      if (s.dealDeskSlaTurnaround) labels.push("deal desk", "SLA");
      if (s.territoryQuotaScope) labels.push("territory planning", "quota planning");
      break;
    }
    case "GENERAL":
      skills.push(...scorecardTagsFor(h, t).tools);
      labels.push(
        ...h.general.kpis
          .filter((k) => k.value !== null && k.unit && k.label)
          .map((k) => k.label),
      );
      break;
  }
  if (t !== "GENERAL") {
    const p = proofMetricsOf(h);
    if (p.motion) labels.push(p.motion.toLowerCase());
    if (p.teamRank) labels.push("team rank", "stack rank");
    metric(p.avgAcvUsd, "ACV", "annual contract value");
    metric(p.qualifiedMeetingsPerMonth, "qualified meetings");
    metric(p.closedWonArrInfluencedUsd, "closed-won ARR", "ARR influenced");
    metric(p.showRatePct, "show rate", "meetings held");
    metric(p.aeAcceptanceRatePct, "AE acceptance rate", "SAO");
    metric(p.oppToCloseRatePct, "opportunity-to-close");
    metric(p.conversationToMeetingPct, "conversation-to-meeting");
    metric(p.coldEmailReplyRatePct, "cold email reply rate", "reply rate");
    if (p.activityToMeetingRatio) labels.push("conversion efficiency");
    if (p.rampSpeed) labels.push("ramp time", "ramp speed");
    if (p.inboundSla) labels.push("speed-to-lead", "inbound SLA", "SLA");
    if (p.progressionNote) labels.push("career progression");
  }
  return { skills, labels };
}
const products = [
  ...new Set([
    ...AE_TOOLS,
    ...AE_METHODOLOGIES,
    ...CS_TOOLS,
    ...CS_SCALABLE_SYSTEMS,
    ...SDR_STACK_TAGS,
    ...NEW_TRACK_TOOLS.filter((t) => !t.includes("/")),
    "Excel",
    "Tableau",
    "Looker",
    "Snowflake",
    "Python",
    "dbt",
    "Marketo",
    "Pardot",
    "ZoomInfo",
  ]),
];
export function honestGaps(
  resume: ResumeData,
  terms: TargetJobInput["terms"],
  verifiedText: string[],
  verifiedTools: string[],
) {
  const skills = [...verifiedTools],
    labels: string[] = [];
  for (const e of resume.workExperience) {
    const s = roleSignals(
      e.scopeHeader,
      e.roleTrackOverride ?? resume.roleTrack,
    );
    skills.push(...s.skills);
    labels.push(...s.labels);
  }
  return terms
    .filter((t) => {
      // Common English ('outreach', 'excel') is not proof of having used that product.
      // Catalog tools resolve through their aliases ("Anthropic (Claude)" -> "Claude"); the
      // candidate must hold the SAME canonical tool on a role. JD-only tools stay honest gaps.
      const cat = [t.term, t.acronym].map((n) => (n ? findCatalogTool(n) : undefined)).find(Boolean);
      const tool = cat?.name ?? products.find((p) =>
        [t.term, t.acronym].some((n) => p.toLowerCase() === n.toLowerCase()),
      );
      // A verified compound ("Excel/SQL", "SQL/BI") also attests its components ("SQL", "Excel");
      // a standalone component never attests the compound.
      return tool
        ? !skills.some((s) => attestedToolNames(s).some((n) => n.toLowerCase() === tool.toLowerCase()))
        : ![...skills, ...labels, ...verifiedText].some((s) =>
            termPresent(s, t),
          );
    })
    .map((t) => t.term);
}

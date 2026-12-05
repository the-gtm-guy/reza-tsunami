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
  SDR_STACK_TAGS,
} from "../schema/resumeSchema.ts";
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
    case "ACCOUNT_EXECUTIVE":
      skills.push(...h.ae.tools, ...h.ae.methodologies);
      metric(h.ae.winRate, "win rate");
      metric(h.ae.acv, "ACV", "annual contract value");
      if (h.ae.salesCycleLength) labels.push("sales cycle");
      if (h.ae.multiYearAttainment.some((y) => y.attainmentPct !== null))
        labels.push("quota attainment");
      break;
    case "CUSTOMER_SUCCESS":
      skills.push(...h.cs.tools, ...h.cs.scalableSystems);
      metric(h.cs.nrrPct, "NRR", "net revenue retention");
      metric(h.cs.grrPct, "GRR", "gross revenue retention");
      metric(h.cs.expansionArr, "expansion ARR");
      metric(h.cs.logoChurnPct, "logo churn");
      metric(h.cs.accountCount, "account count");
      break;
    case "SDR_BDR":
      skills.push(...h.sdr.outboundMotionTags);
      metric(
        h.sdr.sqoOrMeetingAttainmentPct,
        h.sdr.quotaMetric || "SQO/Meeting quota",
      );
      metric(h.sdr.pipelineSourcedUsd, "qualified pipeline sourced");
      break;
    case "GENERAL":
      labels.push(
        ...h.general.kpis
          .filter((k) => k.value !== null && k.unit && k.label)
          .map((k) => k.label),
      );
      break;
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
      const tool = products.find((p) =>
        [t.term, t.acronym].some((n) => p.toLowerCase() === n.toLowerCase()),
      );
      return tool
        ? !skills.some((s) => s.toLowerCase() === tool.toLowerCase())
        : ![...skills, ...labels, ...verifiedText].some((s) =>
            termPresent(s, t),
          );
    })
    .map((t) => t.term);
}

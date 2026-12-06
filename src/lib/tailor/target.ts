import type { TargetJobInput } from "./contract.ts";
import {
  SDR_STACK_TAGS,
  AE_METHODOLOGIES,
  AE_TOOLS,
  CS_SCALABLE_SYSTEMS,
  CS_TOOLS,
} from "../schema/resumeSchema.ts";

// Only these public vocabulary terms (never free-form candidate or job text) may
// leave the server for a model. An arbitrary employer-specific term still ranks locally.
const aliases: Record<string, string[]> = {
  SQO: ["SQOs", "sales qualified opportunity", "sales qualified opportunities"],
  NRR: ["net revenue retention"],
  GRR: ["gross revenue retention"],
  ARR: ["annual recurring revenue"],
  ACV: ["annual contract value"],
  TTFV: ["time to first value"],
  SLA: ["SLAs", "service level agreement", "service level agreements"],
  CRM: ["customer relationship management"],
  // SQL is ambiguous in a GTM posting. Do not equate SQL proficiency with sales-qualified leads.
  SQL: [],
  QBR: ["QBRs", "quarterly business review", "quarterly business reviews"],
  pipeline: ["pipeline generation", "qualified pipeline"],
  retention: ["renewal", "renewals"],
  onboarding: ["onboard"],
  "cycle time": ["order cycle time"],
  throughput: [],
  latency: [],
  defects: [],
  attainment: ["quota"],
  expansion: [],
  "health scoring": [],
  playbook: ["playbooks"],
  process: ["processes"],
  turnaround: [],
  forecasting: ["forecast"],
  prospecting: [],
  accessibility: [],
  // 2026.2 tracks (closed vocabulary; still never candidate evidence)
  enablement: [],
  "forecast accuracy": [],
  "ramp time": ["time to ramp"],
  "deal desk": [],
  "territory planning": ["territory design"],
  attribution: [],
  certification: ["certifications"],
};
export const vocabulary = [
  ...new Set([
    ...SDR_STACK_TAGS,
    ...AE_METHODOLOGIES,
    ...AE_TOOLS,
    ...CS_TOOLS,
    ...CS_SCALABLE_SYSTEMS,
    ...Object.keys(aliases),
    "Tableau",
    "Looker",
    "Snowflake",
    "Python",
    "Excel",
    "dbt",
    "Marketo",
    "Pardot",
    "ZoomInfo",
    "Highspot",
    "Seismic",
    "Mindtickle",
    "Showpad",
    "LeanData",
    "CaptivateIQ",
    // "Spiff" is deliberately absent: "SPIFF" is also an ordinary incentive word in job posts.
    "Anaplan",
  ]),
];
const norm = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+#]+/gu, " ")
    .trim();
export function containsTerm(text: string, phrase: string) {
  const normalized = norm(phrase);
  return !!normalized && ` ${norm(text)} `.includes(` ${normalized} `);
}
const aliasesOf = (term: string) =>
  Object.hasOwn(aliases, term) ? aliases[term] : [];
const names = (term: string) => [term, ...aliasesOf(term)];
export const concepts = (text: string) =>
  vocabulary.filter((v) => names(v).some((n) => containsTerm(text, n)));
export function atsClue(url: string) {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  for (const [suffix, ats] of [
    ["myworkdayjobs.com", "Workday"],
    ["myworkdaysite.com", "Workday"],
    ["taleo.net", "Taleo"],
    ["greenhouse.io", "Greenhouse"],
    ["greenhouse.com", "Greenhouse"],
    ["lever.co", "Lever"],
    ["icims.com", "iCIMS"],
    ["smartrecruiters.com", "SmartRecruiters"],
  ])
    if (host === suffix || host.endsWith(`.${suffix}`)) return ats;
  return null;
}
export function targetTerms(t: TargetJobInput): TargetJobInput["terms"] {
  const out = t.terms.map((term) => ({ ...term }));
  const add = (term: string, acronym: string, tier: 1 | 2 | 3) => {
    const match = out.find((x) =>
      [x.term, x.acronym].some(
        (n) => n && [term, acronym].some((s) => s && norm(s) === norm(n)),
      ),
    );
    if (match) {
      if (!t.terms.some((x) => x.term === match.term))
        match.tier = Math.min(match.tier, tier) as 1 | 2 | 3;
    } else if (out.length < 150) out.push({ term, acronym, tier });
  };
  let heading: 1 | 2 | 3 = 2;
  for (const line of t.description.split(/\r?\n/)) {
    // Retain periods inside product names (.NET, Node.js) and carry an explicit header tier into its list.
    for (const raw of line.split(/[!?;]|\.(?=\s|$)/)) {
      const sentence = raw.trim();
      if (!sentence) continue;
      const header =
        /^(required(?: skills| tools| qualifications)?|requirements|must[- ]haves?|preferred(?: skills| tools| qualifications)?|nice[- ]to[- ]haves?|qualifications|responsibilities)\s*:?$/i.exec(
          sentence,
        );
      const level = (s: string): 1 | 2 | 3 =>
        /\b(?:required|requirements|must|essential|mandatory)\b/i.test(s)
          ? 1
          : /\b(?:preferred|bonus|nice.to.have)\b/i.test(s)
            ? 3
            : 2;
      if (header) {
        heading = level(header[1]);
        continue;
      }
      const explicit = level(sentence),
        tier = explicit === 2 ? heading : explicit;
      for (const v of concepts(sentence))
        add(v, aliasesOf(v).find((n) => containsTerm(sentence, n)) ?? "", tier);
      const list =
        sentence.match(
          /^(?:required(?: skills| tools)?|requirements|preferred(?: skills| tools)?|tools|skills|must have)\s*:\s*(.+)$/i,
        )?.[1] ??
        (heading !== 2 ? sentence.match(/^[-*•]\s*(.+)$/)?.[1] : undefined);
      if (list)
        for (const item of list.split(/,|\s+and\s+/i)) {
          const term = item.trim();
          if (
            term.length <= 80 &&
            term.split(/\s+/).length <= 6 &&
            /^(?:\.?[\p{L}])[\p{L}\p{N} +#./-]*$/u.test(term) &&
            !/\b(?:years?|experience|excellent|strong communication|team player)\b/i.test(
              term,
            )
          )
            add(term, "", tier);
        }
    }
  }
  return out.sort((a, b) => a.tier - b.tier).slice(0, 150);
}
export const termPresent = (s: string, t: TargetJobInput["terms"][number]) =>
  [t.term, t.acronym, ...aliasesOf(t.term)].some((n) => containsTerm(s, n));
const stop = new Set(
  "the our with your that this have from will team company into they their more need and for are through".split(
    " ",
  ),
);
/** Prepare a job's normalized vocabulary once per request rather than once per
 * word of the job description, per candidate alternative. Nothing is cached. */
export function prepareRelevance(
  t: TargetJobInput,
  terms: TargetJobInput["terms"],
) {
  const words = (s: string) =>
    new Set(
      norm(s)
        .split(" ")
        .filter((n) => n.length > 2 && !stop.has(n)),
    );
  const jd = words(t.description),
    priorities = words(
      [t.mission, ...t.values, ...t.businessProblems].join(" "),
    );
  const ranked = terms.map((k) => ({
    tier: k.tier,
    names: [k.term, k.acronym, ...aliasesOf(k.term)].map(norm).filter(Boolean),
  }));
  return (text: string) => {
    const phrase = ` ${norm(text)} `,
      tokens = words(text);
    let mission = 0,
      description = 0;
    for (const n of tokens) {
      if (priorities.has(n)) mission++;
      if (jd.has(n)) description++;
    }
    return (
      ranked.reduce(
        (score, k) =>
          score +
          (k.names.some((n) => phrase.includes(` ${n} `))
            ? [0, 12, 6, 3][k.tier]
            : 0),
        0,
      ) +
      Math.min(8, 2 * mission) +
      Math.min(5, description)
    );
  };
}
export function relevance(
  text: string,
  t: TargetJobInput,
  terms: TargetJobInput["terms"],
) {
  return prepareRelevance(t, terms)(text);
}

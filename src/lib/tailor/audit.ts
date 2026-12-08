/** Gate 2: inspect the *candidate text*, not labels or a generator's self-assessment.
 * Gate 1 must independently attest this exact coreKpi, motion, and tool set to the role.
 * This English-language lexical gate is deliberately conservative, not a semantic verifier.
 * It may withhold good unusual prose rather than guessing at a synonym, number, or causal link.
 * `lines` is the US Letter PDF layout, not a promise about Word/browser font substitution. */
import { measurePdfBullet } from "../export/pdfLayout.ts";
import { findStarNarrative, findUnresolvedPlaceholders } from "../resume/bulletChecks.ts";
import { MAX_BULLET_WORDS, bulletWords } from "../resume/bulletLength.ts";
import {
  AE_METHODOLOGIES, AE_TOOLS, CS_TOOLS, SDR_STACK_TAGS, type ResumeData, type RoleTrack,
} from "../schema/resumeSchema.ts";

export interface RhythmChoice {
  text: string;
  framework: "XYZ" | "CAR";
  coreKpi: string | null;
  tools: string[];
  category: "outcome" | "playbook" | "process" | "health-system" | "turnaround";
}
export interface RhythmReport {
  ok: boolean;
  reasons: string[];
  badge: "Outcome Front-Loaded" | "Qualitative CAR" | null;
  words: number;
  lines: number;
}

// Ignore casing and *outer* prose punctuation, not %, currency, suffixes, separators,
// comparators or signs. In particular 4% != 14%, 1.2 != 12, $2M != $2M/quarter.
const key = (s: string) => s.normalize("NFC").toLowerCase()
  .replace(/^[('"“‘]+|[.,:;!?)'"”’]+$/gu, "");
const endsClause = (s: string) => /[.;!?][)'"”’]*$/u.test(s);
function occurrence(tokens: string[], needle: string[], start: number): boolean {
  return needle.length > 0 && needle.every((s, j) => s && key(tokens[start + j] ?? "") === s &&
    (j === needle.length - 1 || !endsClause(tokens[start + j])));
}

const OUTCOME = new Set(bulletWords(`
  accelerated accomplished achieved added advanced attained avoided Averages averaged booked boosted brought captured
  closed completed contracted converted cut decreased delivered doubled drove earned eliminated exceeded
  expanded finished generated grew hit improved increased influenced lifted lowered maintained met netted placed preserved
  prevented produced promoted raised ranked reached realized recovered reduced renewed rescued restored retained
  returned reversed saved scheduled secured shortened shrank slashed sold sourced stabilized sustained
  surpassed tripled turned unlocked won yielded
`.toLowerCase()));
const TOOL_ACTION = new Set(bulletWords(`
  activating activated adopting adopted analyzing analyzed applying applied architecting architected
  auditing audited automating automated building built coaching coached configuring configured
  constructing constructed deploying deployed designing designed developing developed embedding
  embedded enabling enabled enriching enriched executing executed implementing implemented
  instrumenting instrumented integrating integrated launching launched mapping mapped modeling
  modeled leveraging leveraged operating operated operationalizing operationalized orchestrating
  orchestrated personalizing personalized prioritizing prioritized piloting piloted programming
  programmed qualifying qualified querying queried refining refined rolling running ran scoring
  scored scripting scripted segmenting segmented sequencing sequenced tailoring tailored
  standardizing standardized testing tested tracking tracked tuning tuned using used validating
  validated wiring wired
`));
const KNOWN_TOOLS = [...new Set([...AE_METHODOLOGIES, ...AE_TOOLS, ...CS_TOOLS,
  // These two schema tags describe motions, not proper names of tools.
  ...SDR_STACK_TAGS.filter(x => x !== "Intent Triggers" && x !== "Waterfall Enrichment")])];

const FLUFF = /\b(?:team[- ]player|relationship[- ]builder|(?:built|fostered)\s+(?:(?:strong|lasting|trusted)\s+)?relationships?\b|managed (?:key|strategic|enterprise|assigned|client|customer) accounts?|responsible for|duties included|results?[- ](?:driven|oriented)|hard[- ]working|go[- ]getter|self[- ]starter|proven track record|excellent communicat(?:or|ion skills)|thought leader|synerg(?:y|ies)|moved the needle|went above and beyond)\b/i;
const SCAFFOLD = /[{}]|<[^<>]{1,80}>|\$?\b(?:tbd|todo|xxx|placeholder|insert (?:metric|result|number|tool))\b|\.{3}|…/i;
const STORY = /\b(?:i|we) (?:was|were|had to|needed to)|\b(?:situation|task)\s*:|^(?:when|while|at first|initially|before (?:i|we)|(?:the|our|my) (?:(?:enterprise|sales|revenue|renewals?) )?(?:team|business|company) (?:lacked|needed|faced|struggled))\b/i;
const DANGLING = /^(?:a|an|the|and|or|of|at|in|as|vs\.?|versus|for|from|to|with|into|by|via|through|per|using|applying|doing|including|across|against|between|than|that|so|\$|£|€|%)$/;
const NUMERIC_VALUE = /(?:^|[\s(])(?:[~<>±+−-]?[$€£]?\d[\d,.]*(?:%|[a-z]+)?)(?=$|[\s)/,.;:])/i;
const DATE_ONLY = /^(?:(?:fy|q|h)\s*\d+|(?:19|20)\d{2}|(?:19|20)\d{2}[-/]\d+|\d+\/(?:19|20)\d{2})$/i;
const hasNumeric = (s: string) => NUMERIC_VALUE.test(s) && !bulletWords(s).filter(w => /\d/.test(w)).every(w => DATE_ONLY.test(key(w)));

/** First explicit action clause. “by 20%” is part of Y, not Z. Demand an action and
 * its object, not a bare “by”, a list of tools, or the ending “by applying”. */
function actionClause(tokens: string[]): { start: number; verb: number } | null {
  for (let i = 1; i < tokens.length; i++) {
    const t = key(tokens[i]);
    // Common XYZ realizations: "by routing …", "using Gong …", "through aligning …".
    const verb = /^(?:by|through|via|with)$/.test(t) ? i + 1 : /^(?:using|applying|leveraging)$/.test(t) ? i : -1;
    if (verb < 0 || verb + 1 >= tokens.length) continue;
    const action = key(tokens[verb]);
    if (/^[a-z][a-z-]+ing$/.test(action) && !/^(?:during|something|nothing|anything|everything|doing|being|having)$/.test(action)) {
      return { start: i, verb };
    }
  }
  return null;
}

/** Some verified sources store a scalar ("127%"), others a complete phrase
 * ("127% of FY25 quota"). A bare scalar must be bound to its outcome in the lead;
 * never promote an early incidental date, activity count, or a detached percentage. */
const METRIC_LABEL = /\b(?:quota|attainment|sqos?|sqls?|saos?|meetings?|show rate|acceptance|reply rate|opp-to-close|opportunity-to-close|rank|ranking|ramp|pipeline|bookings?|revenue|arr|mrr|acv|tcv|grr|nrr|renewals?|deals?|win rate|conversion|expansion|retention|churn|growth|cycle time|lead time|cycle|turnaround|latency|uptime|throughput|defects?|error rate|accuracy|availability|sla|backlog|resolution time|costs?|time|savings?|hours?|minutes?|days?|weeks?|months?|seconds?|units?|incidents?|accounts?)\b/i;
const SCALAR = /^[~<>±+−-]?[$€£]?\d[\d,.]*(?:%|[kmbx])?$/i;
function metricEnd(tokens: string[], index: number, needle: string[], clauseEnd: number): number | null {
  const end = index + needle.length; // one-based position of the last token
  if (!needle.every(w => SCALAR.test(w))) return end;
  if (METRIC_LABEL.test(tokens.slice(1, index).join(" "))) return end;
  // "$3M" following "Closed" already expresses a closed amount. If the prose
  // supplies a label, include it, so "… in qualified pipeline" cannot straddle the scan cut.
  for (let j = end; j < clauseEnd; j++) {
    const segment = tokens.slice(end, j + 1).join(" ");
    if (/[,;.!?]\s|\b(?:and|but|for|while|after|before)\b/i.test(segment) ||
        (/\d/.test(tokens[j]) && !DATE_ONLY.test(key(tokens[j])))) break;
    if (METRIC_LABEL.test(segment)) return j + 1;
  }
  return /^[£€$]/.test(needle[0]) && /^(?:closed|booked|saved|earned|sold|netted|won)$/.test(key(tokens[0])) ? end : null;
}

const CAR_KIND = {
  playbook: /\b(?:playbooks?|runbooks?|mutual close plans?|cadences?)\b/i,
  process: /\b(?:process(?:es)?|workflows?|handoffs?|routing|triage|intake|approvals?|protocols?|procedures?|onboarding|escalations?)\b/i,
  "health-system": /\b(?:health[- ](?:scor(?:e|es|ing)|signals?|models?|monitoring|systems?)|risk[- ](?:scores?|signals?|models?|alerts?)|early[- ]warning (?:system|signals?|alerts?))\b/i,
  turnaround: /\b(?:turnaround|turned around|stalled|at[- ]risk|failing|underperforming|backlog|losses|declining|churn|slippage)\b/i,
};
const SYSTEM_ACTION = /\b(?:built|created|developed|launched|introduced|instituted|established|implemented|operationalized|designed|redesigned|reworked|rewrote|rebuilt|restructured|codified|standardized|automated|unified|simplified|streamlined|formalized|deployed|documented|pilot(?:ed|ing)|roll(?:ed|ing) out|(?:re)?build(?:ing)?|(?:re)?designing|implementing|documenting|automating|rewriting|developing|creating|standing up|codifying|standardizing|streamlining)\b/i;
const TURNAROUND_ACTION = /\b(?:revived|recovered|restored|rescued|reversed|stabilized|unblocked|turned around|reactivated|reviving|restoring|recovering|rescuing|stabilizing)\b/i;
const OBSERVED_CHANGE = /\b(?:cut|reduced|shortened|turned around|revived|prevented|eliminated|flagged|surfaced|restored|unblocked|rescued|accelerated|improved|increased|raised|lifted|enabled|removed|reopened|recovered|stabilized|reversed|resumed|halved|clarified|standardized|routed|prioritized|streamlined|caught|reducing|cutting|eliminating|flagging|surfacing|unblocking|enabling|accelerating|shortening|preventing|removing|so (?:that )?[\w-]+ [\w-]+)\b/i;

/** Require a motion directed at the claimed artifact, not “read the playbook and
 * built a report”. This is a conservative, bounded noun-phrase match, not NLP. */
function isSubstantiveCar(text: string, kind: RhythmChoice["category"]): boolean {
  if (kind === "outcome" || !Object.hasOwn(CAR_KIND, kind)) return false;
  const category = CAR_KIND[kind];
  if (!category.test(text) || !OBSERVED_CHANGE.test(text)) return false;
  if (kind === "turnaround") return TURNAROUND_ACTION.test(text) &&
    // A reference to “churn”/“backlog” alone is not a rescue or turnaround.
    /\b(?:by|through|using|reversing|restoring|reopening|rebuilding|so that)\b/i.test(text);
  for (const m of text.matchAll(new RegExp(SYSTEM_ACTION.source, "gi"))) {
    const rest = text.slice(m.index + m[0].length);
    const noun = category.exec(rest);
    if (!noun) continue;
    const bridge = rest.slice(0, noun.index);
    if (bulletWords(bridge).length <= 5 && !/[,.;:!?]|\b(?:and|but|for|about|mentioning|following|discussing|with|to)\b/i.test(bridge)) return true;
  }
  return false;
}

const VANITY = /\b\d[\d,.+]*%?\s+(?:(?:more|additional|daily|weekly|monthly|cold|outbound|sales|prospecting)\s+){0,3}(?:calls?|dials?|emails?|inmails?|touches?|messages?)\b|\b(?:calls?|dials?|emails?|inmails?|touches?|messages?)\b(?:\s+(?:per|a)\s+\w+)?\s*[:=]\s*\d/i;
function sdrConverted(lead: string, core: string) {
  // A mere mention of "pipeline" somewhere later does not turn a call count into a KPI.
  return hasNumeric(core) && !VANITY.test(core) && (
    (/[$£€]\s*\d|\d[\d.,]*\s*(?:usd|dollars?)\b/i.test(core) && /\bpipeline\b/i.test(lead)) ||
    (/\d[\d.]*%/.test(core) && /\b(?:sqos?|(?:qualified )?meetings?)\b/i.test(lead) && /\b(?:quota|attainment|target|goal)\b/i.test(lead))
  );
}

// Find *all* mentions in prose, including undeclared known names in slash-delimited
// lists. Match complete names (MEDDIC != MEDDPICC). Never treat arbitrary input as regex.
function toolReasons(choice: RhythmChoice, tokens: string[], action: number | null): string[] {
  const text = tokens.join(" ");
  const reasons: string[] = [];
  const required = new Set(choice.tools.map(s => s.toLowerCase().trim()));
  const terms = new Map([...KNOWN_TOOLS, ...choice.tools].map(s => [s.toLowerCase().trim(), s.trim()]));
  for (const [id, tool] of terms) {
    const escaped = bulletWords(tool).map(s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
    let found = false;
    if (escaped) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "giu");
      for (const m of text.matchAll(re)) {
        // “outreach”/“spin” can be ordinary English when not declared as tools.
        if (!required.has(id) && /^(?:outreach|spin|challenger|catalyst)$/.test(id) && !/[A-Z]/.test(m[0])) continue;
        found = true;
        const before = text.slice(0, m.index);
        const prev = /(?:^|\s)([a-z-]+)\s+$/i.exec(before)?.[1].toLowerCase();
        const phrasalVerb = /\b(?:roll(?:ed|ing) out|set(?:ting)? up|build(?:ing)? out)\s+$/i.test(before);
        const verbIndex = bulletWords(before).length - 1;
        if ((!phrasalVerb && (!prev || !TOOL_ACTION.has(prev))) || (choice.framework === "XYZ" && (action === null || verbIndex < action))) {
          reasons.push(`Pair ${tool} directly with its action verb${choice.framework === "XYZ" ? " in the method clause" : ""}.`);
          break;
        }
      }
    }
    if (!found && required.has(id)) reasons.push(`The named tool or method ${tool || "(empty)"} is missing.`);
  }
  return reasons;
}

function hasQuotaClaim(text: string): boolean {
  return /\b(?:hit|met|exceeded|surpassed|attained)\b[^.;]{0,30}\bquota\b/i.test(text) ||
    (/\d/.test(text) && /\b(?:quota|attainment|bookings?|closed[- ]won|arr|nrr|grr)\b/i.test(text)) ||
    (/[$£€]\d|\d%/.test(text) && /\b(?:pipeline|revenue|expansion|retention|churn|win rate)\b/i.test(text));
}

/** siblingBullets contains the other bullets in this role only (exclude the one being edited). */
export async function auditRhythm(
  choice: RhythmChoice, settings: ResumeData["templateSettings"], track: RoleTrack, siblingBullets: string[]
): Promise<RhythmReport> {
  const t = choice.text.trim();
  const tokens = bulletWords(t);
  const words = tokens.length;
  const { lines, overwide } = await measurePdfBullet(t, settings);
  const reasons: string[] = [];
  let badge: RhythmReport["badge"] = null;
  if (!words) reasons.push("The bullet is empty.");
  if (words > MAX_BULLET_WORDS) reasons.push(`Keep the bullet to ${MAX_BULLET_WORDS} words or fewer.`);
  if (lines > 2) reasons.push(`The PDF wraps to ${lines} lines; use no more than two.`);
  if (overwide) reasons.push("An unbreakable word exceeds the PDF bullet column width.");
  if (findUnresolvedPlaceholders(t).length || SCAFFOLD.test(t)) reasons.push("Resolve the scaffold before suggesting this bullet.");
  if (findStarNarrative(t) || STORY.test(t)) reasons.push("Move narrative STAR situation/task setup to interview notes.");
  if (FLUFF.test(t)) reasons.push("Replace generic fluff with a concrete outcome and action.");
  const opener = key(tokens[0] ?? "");
  if (opener && siblingBullets.some(s => key(bulletWords(s.trim().replace(/^[•*-]\s+/, ""))[0] ?? "") === opener)) {
    reasons.push("This role already has a bullet with the same opening verb.");
  }
  if (DANGLING.test(key(tokens.at(-1) ?? "")) || /[:,;–—-]$/.test(t) ||
      /\b(?:and|by|through|via|with)\s+[a-z-]+ing[.!]?$/i.test(t)) reasons.push("Complete the dangling phrase.");

  const core = choice.coreKpi?.trim() ?? "";
  const needle = bulletWords(core).map(key);
  const method = actionClause(tokens);
  const stop = method?.start ?? words;
  const lead = tokens.slice(0, stop).join(" ");
  if (track === "SDR_BDR" && VANITY.test(t)) {
    const volume = VANITY.exec(lead);
    const beforeVolume = volume ? lead.slice(0, volume.index) : lead;
    if (!sdrConverted(beforeVolume, core) || !bulletWords(beforeVolume).some((_, i, a) => occurrence(a, needle, i)))
      reasons.push("SDR activity volume needs verified pipeline dollars or SQO/qualified-meeting attainment in the outcome.");
  }

  if (choice.framework === "XYZ") {
    if (!OUTCOME.has(opener)) reasons.push("Start XYZ with a result verb, not an activity, tool, or narrative setup.");
    if (!method) reasons.push("Follow the outcome with a concrete method/action clause.");
    const start = tokens.findIndex((_, i) => i + needle.length <= stop && occurrence(tokens, needle, i));
    const end = start >= 0 ? metricEnd(tokens, start, needle, stop) : null;
    const prefix = tokens.slice(0, Math.max(0, start));
    const incidental = /\b(?:reports?|dashboards?|slides?|presentations?|proposals?)\s+(?:on|showing|tracking|targeting|forecasting|about)\b|\b(?:hoping for|targeting|forecasting|aspiring to)\b/i;
    if (!hasNumeric(core) || !end || DANGLING.test(needle.at(-1) ?? "") ||
        prefix.some(endsClause) || incidental.test(prefix.join(" "))) {
      reasons.push("Open with the complete verified KPI and its outcome, not a partial, detached, or incidental number.");
    } else if (end > 10) {
      reasons.push("Finish the verified KPI by word 10 (ideally by word 6).");
    } else if (end <= Math.floor(words / 2)) badge = "Outcome Front-Loaded";
    // A short but otherwise valid XYZ may meet the ten-word gate without earning green.
    if (DANGLING.test(key(tokens[stop - 1] ?? ""))) reasons.push("Complete the outcome phrase before the method clause.");
  } else if (choice.framework === "CAR") {
    if (!isSubstantiveCar(t, choice.category)) reasons.push("Qualitative CAR needs an actual playbook, process, health-scoring system, or turnaround and its concrete result.");
    if (core || hasQuotaClaim(t)) reasons.push("Use XYZ for a standalone KPI or quota claim; CAR is qualitative.");
    badge = "Qualitative CAR";
  } else reasons.push("Only XYZ and qualitative CAR are allowed.");
  reasons.push(...toolReasons(choice, tokens, method?.verb ?? null));
  return { ok: reasons.length === 0, reasons, badge: reasons.length ? null : badge, words, lines };
}

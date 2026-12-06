/**
 * Deterministic STAR card generator for Tab 6.
 *
 * Zero-fabrication contract:
 *  - The headline is the EXACT finished resume line (XYZ/CAR). Lines that cannot be exported yet
 *    ([...] scaffolds, STAR prose, over the word limit) are skipped, never "fixed".
 *  - Every sentence comes from the candidate's own data: private STAR notes, the resume line,
 *    the private confirmed-win attestation, or the UNMASKED Tab 1 scorecard (KPI + unit + period).
 *  - Where real Situation / Task / Action / Result detail is missing, an explicit
 *    "[Add your real context: …]" coaching prompt is inserted instead of an invented story,
 *    customer, stakeholder, tool or number.
 *  - A role-level tool or methodology is never attributed to a specific win; the candidate is
 *    asked whether it applied.
 *  - The only non-candidate sentence is the optional one-line tie-in to the target employer's
 *    own stated problem, value or mission.
 */
import {
  AE_METHODOLOGIES,
  AE_TOOLS,
  CS_SCALABLE_SYSTEMS,
  CS_TOOLS,
  NEW_TRACK_TOOLS,
  SDR_STACK_TAGS,
  enablementOf,
  revopsOf,
  salesOpsOf,
  sdmOf,
  type InterviewStarNote,
  type ResumeBullet,
  type ResumeData,
  type RoleTrack,
  type WorkExperienceEntry,
} from "../schema/resumeSchema.ts";
import { findStarNarrative, findUnresolvedPlaceholders } from "../resume/bulletChecks.ts";
import { MAX_BULLET_WORDS, countBulletWords } from "../resume/bulletLength.ts";
import { isCurrentRole } from "../resume/mask.ts";
import { dateRange, roleTrackFor } from "../export/resumeBlocks.ts";
import { buildScopeHeader, formatUsdCompact } from "../resume/scopeHeader.ts";
import { honestGaps as computeHonestGaps } from "../tailor/gaps.ts";
import { scorecardTagsFor, trackLabel } from "../resume/roleTracks.ts";
import { detectTools, findCatalogTool } from "../resume/toolCatalog.ts";
import { detectPivot, themesInText } from "../resume/pivot.ts";
import { attainmentPeriods, attainmentRows, cadenceWord, quotaPeriodText, quotaPeriodsOf } from "../resume/quotaPeriods.ts";
import { MISSED_AE_QUARTER, MISSED_QUARTER, MISSED_TARGET, MISSED_TEAM_QUARTER, careerTransitionQuestion, chooseQuestion, targetAngleFor, type QuestionSpec } from "./questions.ts";
import {
  aeMissUnit,
  aeYearLabel,
  aeYearPhrase,
  aeYears,
  belowQuotaSdmPeriods,
  belowQuotaYears,
  buildScorecard,
  csBookPhrase,
  csRatesPhrase,
  generalKpiPhrases,
  belowQuotaSdrPeriods,
  sdrPeriodsPhrase,
  sdrPipelinePhrase,
  sdrQuotaPhrase,
  unmaskedScorecardLine,
} from "./scorecard.ts";
import {
  article,
  contentWords,
  countSpokenWords,
  estimateSeconds,
  listJoin,
  lowerFirstWord,
  overlap,
  phrase,
  promptsIn,
  sentence,
  squash,
  stripEndPunct,
  timingFor,
} from "./text.ts";
import {
  MAX_CARDS,
  MAX_CARDS_PER_ROLE,
  MIN_CARDS,
  SECTION_TARGETS,
  STAR_PARTS,
  type InterviewNotice,
  type InterviewTarget,
  type LikelyQuestion,
  type QuestionKind,
  type ScriptSection,
  type ScriptSource,
  type StarCard,
  type StarPart,
  type StarPrepOk,
} from "./types.ts";

// ---------------------------------------------------------------------------------------------
// Resume-line helpers
// ---------------------------------------------------------------------------------------------

/** Why a finished bullet cannot be a headline (it would not be in the exported resume as-is). */
export function bulletIneligibility(text: string): string | null {
  const t = text.trim();
  if (!t) return "empty";
  if (findUnresolvedPlaceholders(t).length) return "placeholder";
  if (findStarNarrative(t)) return "star";
  if (countBulletWords(t) > MAX_BULLET_WORDS) return "too_long";
  return null;
}

const CONNECTORS = ["by", "through", "via", "using", "leveraging"] as const;

/** "Closed $3.1M … in FY25 by running multi-threaded evaluations." -> outcome / approach. */
export function splitBullet(text: string): { outcome: string; approach: string; connector: string } {
  const t = stripEndPunct(text);
  for (const c of CONNECTORS) {
    const m = new RegExp(`\\s(${c})\\s`, "i").exec(t);
    if (m && m.index >= 8) {
      const approach = t.slice(m.index + m[0].length).trim();
      if (approach.split(/\s+/).length >= 2) return { outcome: t.slice(0, m.index).trim(), approach, connector: c };
    }
  }
  return { outcome: t, approach: "", connector: "" };
}

/** First-person spoken outcome: "Closed $3.1M …" -> "I closed $3.1M …". */
export function spokenOutcome(outcome: string): string {
  const o = squash(outcome);
  if (!o) return "";
  return /^[A-Z][a-z]+\b/.test(o) && !/^(?:I|My|Our|The|A|An)\b/.test(o) ? `I ${lowerFirstWord(o)}` : `the result was ${o}`;
}

const ALL_TAGS: readonly string[] = [...new Set([...SDR_STACK_TAGS, ...AE_METHODOLOGIES, ...AE_TOOLS, ...CS_SCALABLE_SYSTEMS, ...CS_TOOLS, ...NEW_TRACK_TOOLS])];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Known tools/methods literally named in `text` (case-sensitive: "outreach" ≠ Outreach). */
export function tagsIn(text: string): string[] {
  // Catalog tools use the shared context-aware detector ("close deals" is not Close CRM);
  // methodologies and scalable systems keep the original case-sensitive match.
  const legacy = ALL_TAGS.filter((t) => !findCatalogTool(t) && new RegExp(`(?<![\\p{L}\\p{N}])${esc(t)}(?![\\p{L}\\p{N}])`, "u").test(text));
  return [...detectTools(text), ...legacy];
}

function roleLevelTags(e: WorkExperienceEntry, track: RoleTrack): string[] {
  // The role's OWN scorecard tags (methods / programs / remits first, then products).
  const tags = scorecardTagsFor(e.scopeHeader, track);
  return [...tags.methods, ...tags.tools];
}

/** Results segment(s) of the role's UNMASKED header, e.g. "112% Team Quota Attainment · …". */
function scorecardResults(role: WorkExperienceEntry, track: RoleTrack): string {
  return buildScopeHeader(role.scopeHeader, track, { mask: false })
    .segments.filter((g) => g.label !== "Scope")
    .map((g) => g.value)
    .join("; ");
}

const notesText = (n?: InterviewStarNote) =>
  n ? [n.situation, n.task, n.action, n.result].map((s) => s.trim()).filter(Boolean).join(" ") : "";
const hasNotes = (n?: InterviewStarNote) => !!n && [n.situation, n.task, n.action, n.result, n.objectionOrFailureLesson].some((s) => s.trim());

/** Has most of `small`'s content already been said in `big`? (avoids repeating a sentence). */
function covered(big: string, small: string): boolean {
  const s = contentWords(small);
  if (!s.size) return true;
  return overlap(big, small) / s.size >= 0.6;
}

// ---------------------------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------------------------

interface Candidate {
  role: WorkExperienceEntry;
  roleIndex: number;
  bullet: ResumeBullet;
  bulletIndex: number;
  track: RoleTrack;
  score: number;
}

function targetHits(text: string, target: InterviewTarget | null): number {
  if (!target) return 0;
  const lower = text.toLowerCase();
  let n = 0;
  for (const [list, w] of [[target.tier1, 2], [target.tier2, 1]] as const) {
    for (const k of list) {
      const names = [k.term, k.acronym].filter((x) => x && x.length >= 2);
      if (names.some((x) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(x.toLowerCase())}(?![\\p{L}\\p{N}])`, "u").test(lower))) n += w;
    }
  }
  return Math.min(n, 4);
}

/** Which bullet a role's STAR notes belong to: best content overlap; ties -> earliest line. */
function notesOwner(cands: Candidate[], notes: InterviewStarNote): { bulletIndex: number; matched: boolean } | null {
  if (!cands.length) return null;
  const text = notesText(notes);
  let best = cands[0];
  let bestScore = -1;
  for (const c of cands) {
    const s = overlap(text, c.bullet.finalBullet);
    if (s > bestScore) {
      best = c;
      bestScore = s;
    }
  }
  return { bulletIndex: best.bulletIndex, matched: bestScore > 0 };
}

// ---------------------------------------------------------------------------------------------
// Composition
// ---------------------------------------------------------------------------------------------

interface Part {
  text: string;
  source: ScriptSource;
}

const prompt = (what: string): Part => ({ text: `[Add your real context: ${what}]`, source: "prompt" });

const ACTION_LEAD_PROMPT: Partial<Record<QuestionKind, string>> = {
  multi_threaded_deal: "who was in the buying group (titles, not names) and how you engaged each one",
  at_risk_renewal: "the warning sign you spotted and the first conversation you had about it",
  outbound_signal_workflow: "the signals you watched for and how you turned them into a sequence",
  missed_target_recovery: "the two or three things you changed in your pipeline or process after that year",
  career_transition: "the part of this win that is the same work your target role does day to day — what you personally did, not your title",
  expansion: "how you found the expansion opportunity and who you brought in",
  cycle_compression: "where the deal was stuck and the first thing you did to unstick it",
  qualification: "the signal that told you to qualify out, and who you aligned with",
  process_improvement: "what was broken in the process and the first change you made",
};

interface ComposeInput {
  resume: ResumeData;
  role: WorkExperienceEntry;
  track: RoleTrack;
  bullet: ResumeBullet;
  notes: InterviewStarNote | null;
  question: LikelyQuestion;
  firstCardForRole: boolean;
  target: InterviewTarget | null;
  /** Career-transition card only: target label + capabilities THIS line verifiably shows. */
  transition?: { targetLabel: string; themes: string[] };
}

function situationParts(x: ComposeInput): Part[] {
  const { role, track, notes } = x;
  const out: Part[] = [];
  const h = role.scopeHeader;
  const verb = isCurrentRole(role) ? "I'm" : "I was";
  let context = "";
  if (h.segmentOrTerritory) context += track === "GENERAL" ? ` in ${h.segmentOrTerritory}` : ` covering ${h.segmentOrTerritory}`;
  const personaPhrase: Partial<Record<RoleTrack, string>> = {
    SDR_BDR: "prospecting into",
    SALES_DEVELOPMENT_MANAGER: "leading reps who prospect into",
    SALES_ENABLEMENT: "enabling teams that sell to",
    REVOPS: "partnering with",
    SALES_OPS_MANAGEMENT: "partnering with",
  };
  if (h.targetPersona && track !== "GENERAL") context += `, ${personaPhrase[track] ?? "selling to"} ${h.targetPersona}`;
  out.push({ text: `${verb} ${article(role.roleTitle)} ${role.roleTitle} at ${role.company}${context}.`, source: "role" });
  if (notes?.situation.trim()) out.push({ text: sentence(notes.situation), source: "notes" });
  else out.push(prompt("the business trigger — what was happening with the account, territory or team, and why it mattered (no confidential customer names)"));
  return out;
}

function taskParts(x: ComposeInput): Part[] {
  const { role, track, notes, bullet, question } = x;
  const out: Part[] = [];
  if (question.kind === "missed_target_recovery") {
    if (track === "SDR_BDR") {
      const missed = belowQuotaSdrPeriods(role)[0];
      if (missed) out.push({ text: `In ${quotaPeriodText(missed)} I finished at ${missed.attainmentPct}% of my quota, below my number.`, source: "scorecard" });
    } else if (track === "SALES_DEVELOPMENT_MANAGER") {
      const missed = belowQuotaSdmPeriods(role)[0];
      if (missed) out.push({ text: `In ${quotaPeriodText(missed)} my team finished at ${missed.attainmentPct}% of its quota, below its number.`, source: "scorecard" });
    } else {
      const miss = belowQuotaYears(role)[0];
      if (miss) out.push({ text: `In ${aeYearLabel(miss)} I finished at ${aeYearPhrase(miss)}, below my number.`, source: "scorecard" });
    }
    if (notes?.task.trim()) out.push({ text: sentence(notes.task), source: "notes" });
    else out.push(prompt(track === "SDR_BDR" ? "what you personally committed to change after that quarter" : track === "SALES_DEVELOPMENT_MANAGER" ? "what you changed in how you coached or ran the team after that quarter" : aeMissUnit(role) === "quarter" ? "what you personally committed to change after that quarter" : "what you personally committed to change after that year"));
    return out;
  }
  if (notes?.task.trim()) return [{ text: sentence(notes.task), source: "notes" }];
  if (bullet.confirmedWin?.coreKpi.trim()) return [{ text: `The KPI I owned here was ${stripEndPunct(bullet.confirmedWin.coreKpi)}.`, source: "confirmedWin" }];
  if (track === "ACCOUNT_EXECUTIVE") {
    const years = aeYears(role).filter((y) => y.quotaAmount !== null || y.attainmentPct !== null);
    // A quarter row is named by its full period ("Q3 2026"); a bullet that names only the year still matches a full-year row first.
    const named = years.find((y) => bullet.finalBullet.includes(aeYearLabel(y))) ?? years.find((y) => (y.periodLabel ?? "FY") === "FY" && bullet.finalBullet.includes(y.fiscalYear)) ?? years[0];
    if (named) {
      out.push({
        text: named.quotaAmount !== null ? `My number for ${aeYearLabel(named)} was a ${aeYearPhrase({ ...named, attainmentPct: null, closedAmount: null }).replace(/^on a /, "")}.` : `I carried a quota for ${aeYearLabel(named)}.`,
        source: "scorecard",
      });
      return out;
    }
  } else if (track === "SDR_BDR") {
    const s = role.scopeHeader.sdr;
    if (s.sqoOrMeetingAttainmentPct !== null || s.quotaMetric || (s.quotaPeriods ?? []).length) {
      const period = (quotaPeriodsOf(s).source === "periods" ? "" : s.attainmentPeriodLabel) || cadenceWord(s.attainmentCadence).toLowerCase();
      return [{ text: `I carried ${article(period)} ${period} ${s.quotaMetric || "SQO/meeting"} quota.`, source: "scorecard" }];
    }
  } else if (track === "CUSTOMER_SUCCESS") {
    const book = csBookPhrase(role);
    if (book) return [{ text: `I was responsible for ${book}.`, source: "scorecard" }];
  } else if (track === "SALES_DEVELOPMENT_MANAGER") {
    const n = sdmOf(role.scopeHeader).teamSize;
    if (n !== null) return [{ text: `I led a team of ${n} ${n === 1 ? "rep" : "reps"} and owned the team number.`, source: "scorecard" }];
  } else if (track === "SALES_ENABLEMENT") {
    const org = enablementOf(role.scopeHeader).supportedOrgSize;
    if (org) return [{ text: `I was responsible for enabling ${org}.`, source: "scorecard" }];
  } else if (track === "REVOPS") {
    const scale = revopsOf(role.scopeHeader).orgOrRevenueScale;
    if (scale) return [{ text: `I owned the revenue systems for ${scale}.`, source: "scorecard" }];
  } else if (track === "SALES_OPS_MANAGEMENT") {
    const so = salesOpsOf(role.scopeHeader);
    const scope = [so.teamOrOrgSupported, so.territoryQuotaScope].filter(Boolean).join(", ");
    if (scope) return [{ text: `I ran sales operations for ${scope}.`, source: "scorecard" }];
  } else {
    const labels = role.scopeHeader.general.kpis.filter((k) => k.label.trim() && k.value !== null).map((k) => k.label.trim());
    if (labels.length) return [{ text: `I was accountable for ${listJoin(labels.slice(0, 2))}.`, source: "scorecard" }];
  }
  return [prompt("what you personally owned here — the target or KPI you were measured on")];
}

function actionParts(x: ComposeInput, split: ReturnType<typeof splitBullet>): Part[] {
  const { role, track, notes, bullet, question } = x;
  const out: Part[] = [];
  const said = () => out.map((p) => p.text).join(" ");
  if (notes?.action.trim()) out.push({ text: sentence(notes.action), source: "notes" });
  const cw = bullet.confirmedWin;
  if (cw?.action.trim() && !covered(said(), cw.action)) out.push({ text: `My main move was ${stripEndPunct(lowerFirstWord(cw.action))}.`, source: "confirmedWin" });
  if (cw?.tools.length) {
    const fresh = cw.tools.filter((t) => !said().includes(t));
    if (fresh.length) out.push({ text: `I used ${listJoin(fresh)} to do it.`, source: "confirmedWin" });
  }
  if (split.approach && !covered(said(), split.approach)) {
    out.push({
      text: ["using", "leveraging"].includes(split.connector) ? `I did that using ${split.approach}.` : `The core of what I did was ${split.approach}.`,
      source: "bullet",
    });
  }
  if (!notes?.action.trim()) {
    out.push(prompt(ACTION_LEAD_PROMPT[question.kind] ?? "step 1 — the first thing you did and who you brought in (titles, not names)"));
    out.push(prompt("step 2 — how you ran it week to week, including any tool or method you actually used"));
    out.push(prompt("step 3 — the obstacle or objection you hit and how you handled it"));
    const story = `${bullet.finalBullet} ${said()}`;
    const unproven = roleLevelTags(role, track).filter((t) => !story.includes(t));
    if (unproven.length) out.push(prompt(`if ${listJoin(unproven.slice(0, 3))} shaped this specific win, say how in one line — leave it out if not`));
  } else if (countSpokenWords(notes.action) < 35) {
    out.push(prompt("one more concrete step — a stakeholder you engaged or an obstacle you handled"));
  }
  return out;
}

function resultParts(x: ComposeInput, split: ReturnType<typeof splitBullet>): Part[] {
  const { role, track, notes, bullet, question, firstCardForRole, target } = x;
  const out: Part[] = [];
  const said = () => out.map((p) => p.text).join(" ");
  const outcome = spokenOutcome(split.outcome);
  if (outcome) out.push({ text: sentence(`As a result, ${outcome}`), source: "bullet" });
  if (notes?.result.trim() && !covered(said(), notes.result)) out.push({ text: sentence(notes.result), source: "notes" });
  const cw = bullet.confirmedWin;
  if (cw?.outcome.trim() && !covered(said(), cw.outcome)) out.push({ text: `Measured outcome: ${stripEndPunct(lowerFirstWord(cw.outcome))}.`, source: "confirmedWin" });

  if (track === "ACCOUNT_EXECUTIVE") {
    const years = aeYears(role).filter((y) => y.attainmentPct !== null || y.closedAmount !== null);
    const fmt = (y: (typeof years)[number]) => (y.attainmentPct !== null ? `${y.attainmentPct}% in ${aeYearLabel(y)}` : `${aeYearPhrase(y)} in ${aeYearLabel(y)}`);
    if (years.length > 1 && question.kind === "missed_target_recovery") {
      // Chronological trajectory; every year is kept, including the miss.
      const [first, ...rest] = [...years].reverse();
      out.push({ text: `That took me from ${fmt(first)} to ${listJoin(rest.map(fmt))}.`, source: "scorecard" });
    } else if (years.length > 1 && firstCardForRole) {
      out.push({ text: `Across the role I finished at ${listJoin(years.map(fmt))}.`, source: "scorecard" });
    }
  } else if (track === "CUSTOMER_SUCCESS") {
    const rates = csRatesPhrase(role);
    if (rates && (firstCardForRole || ["at_risk_renewal", "expansion"].includes(question.kind))) {
      out.push({ text: `On that book I held ${rates.text}.`, source: "scorecard" });
      if (!rates.paired) out.push(prompt(`your ${rates.text.includes("NRR") ? "GRR" : "NRR"} for the same period — interviewers ask for both`));
    }
  } else if (track === "SDR_BDR" && quotaPeriodsOf(role.scopeHeader.sdr).source === "periods" && (firstCardForRole || question.kind === "missed_target_recovery")) {
    // Period rows: every logged period is kept, newest first, sub-100% periods included.
    const periods = attainmentPeriods(role.scopeHeader.sdr);
    const fmt = (p: (typeof periods)[number]) => `${p.attainmentPct}% in ${quotaPeriodText(p)}`;
    if (periods.length > 1 && question.kind === "missed_target_recovery") {
      const [first, ...rest] = [...periods].reverse();
      out.push({ text: `That took me from ${fmt(first)} to ${listJoin(rest.map(fmt))}.`, source: "scorecard" });
    } else if (firstCardForRole) {
      const all = sdrPeriodsPhrase(role);
      if (all) out.push({ text: `Across the role my quota attainment was ${all}.`, source: "scorecard" });
    }
    const roleLevel = sdrPipelinePhrase(role);
    if (firstCardForRole && roleLevel && !said().includes(formatUsdCompact(role.scopeHeader.sdr.pipelineSourcedUsd as number))) {
      out.push({ text: `Over the role I had ${roleLevel}.`, source: "scorecard" });
    }
  } else if (track === "SDR_BDR" && firstCardForRole) {
    const q = sdrQuotaPhrase(role);
    const pipe = role.scopeHeader.sdr.pipelineSourcedUsd;
    // Don't say the same pipeline figure twice when the resume line already said it.
    const p = pipe !== null && said().includes(formatUsdCompact(pipe)) ? "" : sdrPipelinePhrase(role);
    if (q && p) out.push({ text: `Over the role I hit ${q}, with ${p}.`, source: "scorecard" });
    else if (q) out.push({ text: `Over the role I hit ${q}.`, source: "scorecard" });
    else if (p) out.push({ text: `Over the role I had ${p}.`, source: "scorecard" });
  } else if (track === "GENERAL" && firstCardForRole) {
    const k = generalKpiPhrases(role);
    if (k.length) out.push({ text: `The KPIs I tracked: ${k.slice(0, 3).join("; ")}.`, source: "scorecard" });
  } else if (firstCardForRole && ["SALES_DEVELOPMENT_MANAGER", "SALES_ENABLEMENT", "REVOPS", "SALES_OPS_MANAGEMENT"].includes(track)) {
    const results = scorecardResults(role, track);
    if (results) out.push({ text: `Across the role: ${results}.`, source: "scorecard" });
  }
  // Sales Development Manager with logged team attainment periods: the recovery card walks the whole
  // chronology (every period kept, the miss included). The first card's "Across the role" line below
  // already carries every period, newest first and unmasked, from the same header formatter.
  if (track === "SALES_DEVELOPMENT_MANAGER" && question.kind === "missed_target_recovery") {
    const periods = attainmentRows(sdmOf(role.scopeHeader).quotaPeriods);
    if (periods.length > 1) {
      const fmt = (p: (typeof periods)[number]) => `${p.attainmentPct}% in ${quotaPeriodText(p)}`;
      const [first, ...rest] = [...periods].reverse();
      out.push({ text: `That took the team from ${fmt(first)} to ${listJoin(rest.map(fmt))}.`, source: "scorecard" });
    }
  }
  if (question.kind === "career_transition" && x.transition?.themes.length) {
    // Only capabilities this verified line shows — never a title or metric from the target track.
    out.push({
      text: `That's the same ${listJoin(x.transition.themes.slice(0, 3).map((t) => t.toLowerCase()))} a ${x.transition.targetLabel} role depends on.`,
      source: "bullet",
    });
  }

  if (!/\d/.test(said()) && !notes?.result.trim()) out.push(prompt("the measurable result — a number you can verify, with its period"));

  const tie = targetTieIn(target, `${bullet.finalBullet} ${notesText(notes ?? undefined)} ${question.text}`);
  if (tie) out.push({ text: tie, source: "target" });
  return out;
}

/** One sentence connecting the story to the employer's OWN stated problem / value / mission. */
export function targetTieIn(target: InterviewTarget | null, story: string): string | null {
  if (!target) return null;
  const company = target.companyName.trim();
  const angle = targetAngleFor(target, story);
  if (angle?.kind === "problem") return `That's the same approach I'd bring to ${phrase(angle.text)}${company ? ` at ${company}` : " here"}.`;
  if (angle?.kind === "value") return `That reflects ${company ? `${company}'s` : "your"} focus on ${phrase(angle.text, 60)}.`;
  if (target.topBusinessProblems[0]) return `That's directly relevant to ${phrase(target.topBusinessProblems[0])}${company ? ` at ${company}` : " here"}.`;
  const mission = stripEndPunct(target.missionStatement).replace(/^(?:our|the|its)\s+mission\s+is\s+(?:to\s+)?/i, "");
  if (mission) return `That's the kind of impact I'd want to have on ${company ? `${company}'s` : "your"} mission to ${phrase(mission, 100).replace(/^to\s+/i, "")}.`;
  return null;
}

function toSection(part: StarPart, parts: Part[], total: number): ScriptSection {
  const text = parts.map((p) => p.text).join(" ");
  const words = countSpokenWords(text);
  return {
    part,
    text,
    words,
    pct: total ? Math.round((words / total) * 100) : 0,
    target: SECTION_TARGETS[part],
    sources: [...new Set(parts.map((p) => p.source))],
    prompts: promptsIn(text).length,
  };
}

export function composeCard(x: ComposeInput, bulletIndex: number, notesState: StarCard["notes"]): StarCard {
  const split = splitBullet(x.bullet.finalBullet);
  const raw: Record<StarPart, Part[]> = {
    situation: situationParts(x),
    task: taskParts(x),
    action: actionParts(x, split),
    result: resultParts(x, split),
  };
  const total = STAR_PARTS.reduce((n, p) => n + countSpokenWords(raw[p].map((q) => q.text).join(" ")), 0);
  const sections = STAR_PARTS.map((p) => toSection(p, raw[p], total));
  const script = sections.map((s) => s.text).join("\n\n");
  const prompts = promptsIn(script);
  return {
    id: `${x.role.id}:${bulletIndex}`,
    roleId: x.role.id,
    roleTitle: x.role.roleTitle,
    company: x.role.company,
    dates: dateRange(x.role),
    track: x.track,
    resumeHeadline: { text: x.bullet.finalBullet.trim(), framework: x.bullet.framework, bulletIndex },
    scorecardLine: unmaskedScorecardLine(x.resume, x.role),
    question: x.question,
    sections,
    script,
    spokenWords: total,
    estimatedSeconds: estimateSeconds(script),
    timing: timingFor(total, prompts.length),
    prompts,
    notes: notesState,
    followUp: x.notes?.objectionOrFailureLesson.trim() ? sentence(x.notes.objectionOrFailureLesson) : "",
  };
}

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------

export interface GenerateOutput {
  cards: StarCard[];
  scorecard: StarPrepOk["scorecard"];
  verifiedWins: StarPrepOk["verifiedWins"];
  honestGaps: string[];
  notices: InterviewNotice[];
}

export function generateStarPrep(resume: ResumeData, target: InterviewTarget | null): GenerateOutput {
  const notices: InterviewNotice[] = [];
  const eligible: Candidate[] = [];
  const skipped: Record<string, number> = {};

  resume.workExperience.forEach((role, roleIndex) => {
    const track = roleTrackFor(resume, role);
    role.bullets.forEach((bullet, bulletIndex) => {
      const why = bulletIneligibility(bullet.finalBullet);
      if (why) {
        if (why !== "empty") skipped[why] = (skipped[why] ?? 0) + 1;
        return;
      }
      const text = bullet.finalBullet;
      const score =
        (/\d/.test(text) ? 3 : 0) +
        (bullet.framework === "XYZ" ? 2 : 0) +
        (bullet.confirmedWin ? 2 : 0) +
        targetHits(`${text} ${bullet.confirmedWin?.action ?? ""}`, target) +
        Math.max(0, 2 - roleIndex) -
        bulletIndex * 0.1;
      eligible.push({ role, roleIndex, bullet, bulletIndex, track, score });
    });
  });

  // Each role's private STAR notes attach to exactly one resume line.
  const owner = new Map<string, { bulletIndex: number; matched: boolean }>();
  for (const role of resume.workExperience) {
    if (!hasNotes(role.interviewStarNotes)) continue;
    const o = notesOwner(eligible.filter((c) => c.role.id === role.id), role.interviewStarNotes!);
    if (o) {
      owner.set(role.id, o);
      const c = eligible.find((k) => k.role.id === role.id && k.bulletIndex === o.bulletIndex);
      if (c) c.score += 4;
      if (!o.matched) {
        notices.push({
          code: "NOTES_UNMATCHED",
          severity: "warn",
          message: `Your STAR notes for ${role.roleTitle} @ ${role.company} don't clearly reference any of its resume lines. They were placed on its top line — check that the story matches it.`,
        });
      }
    }
  }

  // Pick up to MAX_CARDS (≤ MAX_CARDS_PER_ROLE per role), best first.
  const picked: Candidate[] = [];
  const perRole = new Map<string, number>();
  for (const c of [...eligible].sort((a, b) => b.score - a.score || a.roleIndex - b.roleIndex || a.bulletIndex - b.bulletIndex)) {
    if (picked.length >= MAX_CARDS) break;
    const n = perRole.get(c.role.id) ?? 0;
    if (n >= MAX_CARDS_PER_ROLE) continue;
    picked.push(c);
    perRole.set(c.role.id, n + 1);
  }

  // Every AE role with a below-100% year gets the missed-target question on one of its cards.
  const recoveryFor = new Map<string, number>();
  for (const role of resume.workExperience) {
    const recoveryTrack = roleTrackFor(resume, role);
    const missedSomething =
      recoveryTrack === "ACCOUNT_EXECUTIVE"
        ? belowQuotaYears(role).length > 0
        : recoveryTrack === "SDR_BDR"
          ? belowQuotaSdrPeriods(role).length > 0
          : recoveryTrack === "SALES_DEVELOPMENT_MANAGER" && belowQuotaSdmPeriods(role).length > 0;
    if (!missedSomething) continue;
    let mine = picked.filter((c) => c.role.id === role.id);
    if (!mine.length) {
      const best = eligible.filter((c) => c.role.id === role.id).sort((a, b) => b.score - a.score)[0];
      if (!best) continue;
      if (picked.length >= MAX_CARDS) {
        // Replace the weakest card of a role that has more than one.
        const counts = new Map<string, number>();
        for (const p of picked) counts.set(p.role.id, (counts.get(p.role.id) ?? 0) + 1);
        const victims = picked.filter((p) => (counts.get(p.role.id) ?? 0) > 1).sort((a, b) => a.score - b.score);
        if (!victims.length) continue;
        picked.splice(picked.indexOf(victims[0]), 1);
      }
      picked.push(best);
      mine = [best];
    }
    const attain = /quota|attain|%|FY|\d{4}/i;
    const choice = mine.find((c) => owner.get(role.id)?.bulletIndex === c.bulletIndex) ?? mine.find((c) => attain.test(c.bullet.finalBullet)) ?? mine[0];
    recoveryFor.set(role.id, choice.bulletIndex);
  }

  // Transferable Pivot Mode: when the Target Role Track differs from the most recent role's own
  // scorecard, ONE card (not already the missed-target card) gets a career-transition question.
  // Prefer the most recent role's line that shows the most target-track capabilities.
  const pivot = detectPivot(resume);
  let transitionCard: Candidate | null = null;
  let transitionThemes: string[] = [];
  if (pivot.isPivot && pivot.mostRecentTrack) {
    const free = picked.filter((c) => recoveryFor.get(c.role.id) !== c.bulletIndex && roleTrackFor(resume, c.role) !== resume.roleTrack);
    const ranked = free
      .map((c) => ({ c, themes: themesInText(c.bullet.finalBullet, resume.roleTrack).map((t) => t.label) }))
      .sort(
        (a, b) =>
          Number(b.c.role.id === pivot.mostRecentRoleId) - Number(a.c.role.id === pivot.mostRecentRoleId) ||
          b.themes.length - a.themes.length ||
          b.c.score - a.c.score
      );
    if (ranked[0]) {
      transitionCard = ranked[0].c;
      transitionThemes = ranked[0].themes;
      notices.push({
        code: "CAREER_TRANSITION_QUESTION",
        severity: "info",
        message: `Your Target Role Track (${trackLabel(resume.roleTrack)}) differs from your most recent role's scorecard (${trackLabel(pivot.mostRecentTrack)}). One card asks the career-transition question, anchored to your verified line from ${transitionCard.role.roleTitle} @ ${transitionCard.role.company}.`,
      });
    }
  }
  const transitionSpec: QuestionSpec | null =
    transitionCard && pivot.mostRecentTrack
      ? careerTransitionQuestion(trackLabel(roleTrackFor(resume, transitionCard.role)), trackLabel(resume.roleTrack), transitionThemes)
      : null;

  // Reading order: most recent role first, then resume order.
  picked.sort((a, b) => a.roleIndex - b.roleIndex || a.bulletIndex - b.bulletIndex);

  const used = new Set<QuestionKind>();
  const usedProblems = new Set<string>();
  // Reserve the forced question so no other card takes a duplicate kind first.
  if (recoveryFor.size) used.add("missed_target_recovery");
  if (transitionSpec) used.add("career_transition");
  const seenRole = new Set<string>();
  const cards = picked.map((c) => {
    const o = owner.get(c.role.id);
    const notes = o && o.bulletIndex === c.bulletIndex ? c.role.interviewStarNotes ?? null : null;
    const story = `${c.bullet.finalBullet} ${c.bullet.confirmedWin?.action ?? ""} ${c.bullet.confirmedWin?.category ?? ""} ${notesText(notes ?? undefined)}`;
    const isTransition = transitionSpec !== null && c === transitionCard;
    const forced = recoveryFor.get(c.role.id) === c.bulletIndex ? (c.track === "SDR_BDR" ? MISSED_QUARTER : c.track === "SALES_DEVELOPMENT_MANAGER" ? MISSED_TEAM_QUARTER : aeMissUnit(c.role) === "quarter" ? MISSED_AE_QUARTER : MISSED_TARGET) : isTransition ? transitionSpec : undefined;
    const question = chooseQuestion(c.track, story, used, target, forced, usedProblems);
    const first = !seenRole.has(c.role.id);
    seenRole.add(c.role.id);
    return composeCard(
      {
        resume, role: c.role, track: c.track, bullet: c.bullet, notes, question, firstCardForRole: first, target,
        ...(isTransition ? { transition: { targetLabel: trackLabel(resume.roleTrack), themes: transitionThemes } } : {}),
      },
      c.bulletIndex,
      notes ? (o!.matched ? "matched" : "unverified_match") : "none",
    );
  });

  const skippedTotal = Object.values(skipped).reduce((a, b) => a + b, 0);
  if (skippedTotal) {
    const parts = [
      skipped.placeholder ? `${skipped.placeholder} with an unfinished [...] placeholder` : "",
      skipped.star ? `${skipped.star} written as a STAR story` : "",
      skipped.too_long ? `${skipped.too_long} over ${MAX_BULLET_WORDS} words` : "",
    ].filter(Boolean);
    notices.push({
      code: "BULLETS_SKIPPED",
      severity: "info",
      message: `${skippedTotal} resume line${skippedTotal === 1 ? " was" : "s were"} skipped because ${skippedTotal === 1 ? "it isn't" : "they aren't"} export-ready yet (${parts.join(", ")}). Interview cards only use lines a recruiter could actually read.`,
    });
  }
  if (cards.length < MIN_CARDS) {
    notices.push({
      code: "FEW_VERIFIED_WINS",
      severity: "warn",
      message: `Only ${cards.length} finished resume line${cards.length === 1 ? " is" : "s are"} ready. Add more verified XYZ/CAR wins in Tab 1 to reach ${MIN_CARDS}–${MAX_CARDS} stories — nothing is invented to fill the gap.`,
    });
  }
  for (const role of resume.workExperience) {
    if (roleTrackFor(resume, role) !== "CUSTOMER_SUCCESS") continue;
    const r = csRatesPhrase(role);
    if (r && !r.paired) {
      notices.push({
        code: "CS_RATE_UNPAIRED",
        severity: "warn",
        message: `${role.roleTitle} @ ${role.company} has ${r.text} without its partner rate. Add both NRR and GRR in Tab 1 — interviewers ask for the pair.`,
      });
    }
  }

  const terms = target
    ? [...target.tier1.map((k) => ({ term: k.term, acronym: k.acronym ?? "", tier: 1 as const })), ...target.tier2.map((k) => ({ term: k.term, acronym: k.acronym ?? "", tier: 2 as const }))]
    : [];
  const evidenceText = [
    ...resume.workExperience.flatMap((e) => [e.roleTitle, ...e.bullets.map((b) => b.finalBullet).filter(Boolean), unmaskedScorecardLine(resume, e)]),
    ...resume.skills,
    ...resume.certifications,
  ].filter(Boolean);
  const gaps = terms.length ? [...new Set(computeHonestGaps(resume, terms, evidenceText, resume.skills))] : [];

  return {
    cards,
    scorecard: buildScorecard(resume),
    verifiedWins: eligible
      .sort((a, b) => a.roleIndex - b.roleIndex || a.bulletIndex - b.bulletIndex)
      .map((c) => ({ roleId: c.role.id, role: c.role.roleTitle, company: c.role.company, dates: dateRange(c.role), framework: c.bullet.framework, text: c.bullet.finalBullet.trim() })),
    honestGaps: gaps,
    notices,
  };
}

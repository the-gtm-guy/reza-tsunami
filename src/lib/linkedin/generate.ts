/**
 * Deterministic LinkedIn Companion Generator. No model, no network, no API key.
 *
 * Inputs are the canonical ResumeData (already minimised: no STAR notes, no drafts, no private
 * evidence), the optional keyword slice of the analyzed target and the effective masking rule.
 * Every fact in the output is read from the resume; the target only ORDERS verified terms and
 * names honest gaps. Nothing here edits the resume.
 *
 * Channel rules (2026–2027):
 *  - Headline ≤ 220 chars: verified title | ICP/segment | verified keywords | one buyer-safe anchor
 *  - About: buyer-focused hook with verified Tier-1 terms in the first ~265 chars, then proof
 *    points and verified tools
 *  - Experience: buyer-safe opening (never internal $) + 3–5 recruiter highlights adapted from
 *    the candidate's bullets (never verbatim) + role-verified tools line
 *  - Pinned skills: 5–10 candidate-verified titles/methodologies/tools ranked by the target;
 *    JD-only requirements go to honestGaps and are never pinned
 */
import type { ResumeData, RoleTrack, WorkExperienceEntry } from "../schema/resumeSchema.ts";
import { buildScopeHeader, acvBandLabel, formatUsdBand, findRawDollarFigures, roleCustomAcvBand } from "../resume/scopeHeader.ts";
import { findMoneyFigures } from "../resume/moneyFigures.ts";
import { isCurrentRole, isRoleMasked } from "../resume/mask.ts";
import { attainmentPeriods, attainmentRows, quotaPeriodText } from "../resume/quotaPeriods.ts";
import { aeAttainmentRows, aeEffectivePct, aePeriodText, isSubYearAeRow } from "../resume/aePeriods.ts";
import { GTM_MOTION_LABELS, classifyBulletPrioritySlot, proofMetricsOf } from "../resume/stakeholders.ts";
import { sdmOf } from "../schema/resumeSchema.ts";
import { roleTrackFor } from "../export/resumeBlocks.ts";
import { honestGaps as computeHonestGaps } from "../tailor/gaps.ts";
import { scorecardTagsFor } from "../resume/roleTracks.ts";
import { selectedToolsOf } from "../resume/roleTools.ts";
import { pivotCue } from "../resume/pivot.ts";
import {
  ABOUT_FOLD_CHARS,
  ABOUT_MAX_CHARS,
  HEADLINE_MAX_CHARS,
  MAX_HIGHLIGHTS,
  MAX_PINNED_SKILLS,
  MIN_HIGHLIGHTS,
  MIN_PINNED_SKILLS,
  type LinkedInDraft,
  type LinkedInExperienceEntry,
  type LinkedInHighlight,
  type LinkedInNotice,
  type LinkedInTarget,
  type PinnedSkill,
} from "./types.ts";
import {
  adaptBulletToHighlight,
  cutAtWord,
  dateRangeDisplay,
  isVerbatimCopy,
  joinList,
  mentions,
  METHODOLOGIES,
  normWords,
  toolsIn,
  uniqueCi,
} from "./text.ts";

export interface GenerateOptions {
  /** Global "Currently Employed / Actively Prospecting" toggle for CURRENT roles (additive). */
  maskCurrentRoles: boolean;
}

type Term = { term: string; acronym: string; tier: 1 | 2 | 3 };

export function targetTermsOf(target: LinkedInTarget | null): Term[] {
  if (!target) return [];
  const all = [...target.tiers.tier1, ...target.tiers.tier2, ...target.tiers.tier3];
  const seen = new Set<string>();
  const out: Term[] = [];
  for (const k of all.sort((a, b) => a.tier - b.tier)) {
    const key = k.term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ term: k.term, acronym: k.acronym ?? "", tier: k.tier });
  }
  return out;
}

const parseMonth = (d: string) => {
  const m = /^(\d{2})\/(\d{4})$/.exec(d);
  return m ? Number(m[2]) * 12 + Number(m[1]) : Number.POSITIVE_INFINITY;
};

/** Current role first (most recent start), otherwise the most recent role. */
export function primaryRole(resume: ResumeData): WorkExperienceEntry | null {
  const roles = [...resume.workExperience];
  if (!roles.length) return null;
  roles.sort((a, b) => Number(isCurrentRole(b)) - Number(isCurrentRole(a)) || parseMonth(b.startDate) - parseMonth(a.startDate));
  return roles[0];
}

/** Scorecard tags the candidate selected for this role, by its effective track. */
export function scorecardTools(e: WorkExperienceEntry, track: RoleTrack): { methods: string[]; tools: string[] } {
  // One source for every track's role-level tags (programs / remits count as "methods").
  return scorecardTagsFor(e.scopeHeader, track);
}

/** Role-verified tools & methods: the role's scorecard tags plus names written in its own bullets. */
export function roleVerifiedTools(resume: ResumeData, e: WorkExperienceEntry): { methods: string[]; tools: string[] } {
  const s = scorecardTools(e, roleTrackFor(resume, e));
  const named = e.bullets.flatMap((b) => toolsIn(b.finalBullet));
  const methods = uniqueCi([...s.methods, ...named.filter((n) => METHODOLOGIES.includes(n))]);
  const tools = uniqueCi([...s.tools, ...named.filter((n) => !METHODOLOGIES.includes(n))]);
  return { methods, tools };
}

const TRACK_RESULT_LABEL: Record<RoleTrack, string> = {
  ACCOUNT_EXECUTIVE: "Attainment",
  SDR_BDR: "Pipeline & quota",
  CUSTOMER_SUCCESS: "Retention & expansion",
  GENERAL: "Results",
  SALES_DEVELOPMENT_MANAGER: "Team pipeline & attainment",
  SALES_ENABLEMENT: "Enablement impact",
  REVOPS: "Revenue systems impact",
  SALES_OPS_MANAGEMENT: "Planning & forecast impact",
};

interface Ctx {
  resume: ResumeData;
  maskCurrentRoles: boolean;
  anyMasked: boolean;
  notices: LinkedInNotice[];
  /** Transferable Pivot Mode: the target track label + verified capability labels (closed vocabulary). */
  pivot: { targetLabel: string; themes: string[] } | null;
}

function notice(ctx: Ctx, n: LinkedInNotice) {
  if (!ctx.notices.some((x) => x.code === n.code && x.message === n.message)) ctx.notices.push(n);
}

function customBand(resume: ResumeData, e: WorkExperienceEntry) {
  return roleCustomAcvBand(e.scopeHeader, roleTrackFor(resume, e));
}

/** Free text (segment / persona) that may be shown publicly for this role, or "" if it leaks $. */
function safeFreeText(ctx: Ctx, e: WorkExperienceEntry, name: "segmentOrTerritory" | "targetPersona", masked: boolean): string {
  const value = e.scopeHeader[name].trim();
  if (!value) return "";
  if (masked && findRawDollarFigures(value, customBand(ctx.resume, e)).length) {
    notice(ctx, {
      code: "FREE_TEXT_WITHHELD_MASKED",
      severity: "warn",
      roleId: e.id,
      field: `scopeHeader.${name}`,
      message: `${e.roleTitle} @ ${e.company}: "${name === "segmentOrTerritory" ? "Segment or Territory" : "Target Persona"}" contains a dollar figure, so it is left out of your LinkedIn copy while Confidentiality Mode is on. Reword it in Tab 1 to include it.`,
    });
    return "";
  }
  return value;
}

/** Deal-size band for buyer-facing copy — always a band, never the raw ACV. */
function dealBand(resume: ResumeData, e: WorkExperienceEntry): string {
  const track = roleTrackFor(resume, e);
  if (track === "ACCOUNT_EXECUTIVE") {
    const { acv, acvBand } = e.scopeHeader.ae;
    if (acvBand) return formatUsdBand(acvBand.minUsd, acvBand.maxUsd);
    if (acv !== null) return acvBandLabel(acv);
  }
  const proof = proofMetricsOf(e.scopeHeader);
  const band = roleCustomAcvBand(e.scopeHeader, track);
  if (band) return formatUsdBand(band.minUsd, band.maxUsd);
  if (proof.avgAcvUsd !== null) return acvBandLabel(proof.avgAcvUsd);
  return "";
}

// ---------------------------------------------------------------------------------------------
// Experience
// ---------------------------------------------------------------------------------------------

function buildOpening(ctx: Ctx, e: WorkExperienceEntry, masked: boolean, tools: { methods: string[]; tools: string[] }): string {
  const track = roleTrackFor(ctx.resume, e);
  const now = isCurrentRole(e);
  const v = (present: string, past: string) => (now ? present : past);
  const segment = safeFreeText(ctx, e, "segmentOrTerritory", masked);
  const persona = safeFreeText(ctx, e, "targetPersona", masked);
  const title = e.roleTitle.trim();
  const company = e.company.trim();
  const sentences: string[] = [];

  let clause = "";
  switch (track) {
    case "ACCOUNT_EXECUTIVE":
      if (persona && segment) clause = `${v("I work", "I worked")} with ${persona} at ${segment} companies`;
      else if (persona) clause = `${v("I work", "I worked")} with ${persona}`;
      else if (segment) clause = `${v("I sell", "I sold")} into ${segment} accounts`;
      break;
    case "SDR_BDR": {
      const motion = proofMetricsOf(e.scopeHeader).motion;
      const mWord = motion ? `${GTM_MOTION_LABELS[motion].toLowerCase()} ` : "";
      if (persona && segment) clause = `${v("I open", "I opened")} first ${mWord}conversations with ${persona} across ${segment}`;
      else if (persona) clause = `${v("I open", "I opened")} first ${mWord}conversations with ${persona}`;
      else if (segment) clause = `${v("I open", "I opened")} first ${mWord}conversations across ${segment} accounts`;
      else if (motion) clause = `${v("I run", "I ran")} ${GTM_MOTION_LABELS[motion].toLowerCase()} pipeline generation`;
      break;
    }
    case "CUSTOMER_SUCCESS": {
      const n = e.scopeHeader.cs.accountCount;
      const accounts = n !== null ? `${n} ${segment ? `${segment} ` : ""}${n === 1 ? "account" : "accounts"}` : "";
      if (accounts) clause = `${v("I look after", "I looked after")} ${accounts}${persona ? ` and ${v("partner", "partnered")} with ${persona}` : ""}`;
      else if (persona) clause = `${v("I partner", "I partnered")} with ${persona}${segment ? ` across ${segment} customers` : ""}`;
      else if (segment) clause = `${v("I support", "I supported")} ${segment} customers`;
      break;
    }
    case "SALES_DEVELOPMENT_MANAGER": {
      const n = e.scopeHeader.sdm?.teamSize ?? null;
      const team = n !== null ? `a team of ${n} ${n === 1 ? "rep" : "reps"}` : "a sales development team";
      if (segment) clause = `${v("I lead", "I led")} ${team} building pipeline across ${segment}${persona ? `, opening conversations with ${persona}` : ""}`;
      else if (persona) clause = `${v("I lead", "I led")} ${team} opening conversations with ${persona}`;
      else if (n !== null) clause = `${v("I lead", "I led")} ${team}`;
      break;
    }
    case "SALES_ENABLEMENT": {
      const org = e.scopeHeader.enablement?.supportedOrgSize.trim() ?? "";
      const orgOk = org && !(masked && findRawDollarFigures(org).length);
      if (orgOk) clause = `${v("I enable", "I enabled")} ${org}${segment ? ` across ${segment}` : ""}`;
      else if (segment) clause = `${v("I enable", "I enabled")} sellers across ${segment}`;
      else if (persona) clause = `${v("I enable", "I enabled")} teams selling to ${persona}`;
      break;
    }
    case "REVOPS":
    case "SALES_OPS_MANAGEMENT": {
      const what = track === "REVOPS" ? "the revenue systems" : "planning, forecasting and deal desk";
      if (segment && persona) clause = `${v("I run", "I ran")} ${what} for ${segment}, partnering with ${persona}`;
      else if (segment) clause = `${v("I run", "I ran")} ${what} for ${segment}`;
      else if (persona) clause = `${v("I run", "I ran")} ${what}, partnering with ${persona}`;
      break;
    }
    default:
      if (persona && segment) clause = `${v("I support", "I supported")} ${persona} across ${segment}`;
      else if (persona) clause = `${v("I support", "I supported")} ${persona}`;
      else if (segment) clause = `${v("I work", "I worked")} across ${segment}`;
  }
  if (clause) sentences.push(`As ${title} at ${company}, ${clause}.`);
  else {
    sentences.push(`${v("I'm", "I was")} ${title} at ${company}.`);
    notice(ctx, {
      code: "OPENING_THIN",
      severity: "info",
      roleId: e.id,
      field: "scopeHeader.segmentOrTerritory",
      message: `${title} @ ${company}: add a segment/territory or target persona in Tab 1 so the buyer-safe opening can say who you ${now ? "work" : "worked"} with. The app never guesses it.`,
    });
  }

  if (track === "ACCOUNT_EXECUTIVE") {
    const band = dealBand(ctx.resume, e);
    const cycle = e.scopeHeader.ae.salesCycleLength.trim();
    const cycleOk = cycle && !(masked && findRawDollarFigures(cycle).length);
    if (band && cycleOk) sentences.push(`Typical engagements ${v("are", "were")} in the ${band} ACV range with a ${cycle} buying cycle.`);
    else if (band) sentences.push(`Typical engagements ${v("are", "were")} in the ${band} ACV range.`);
    else if (cycleOk) sentences.push(`Typical buying cycles ${v("run", "ran")} ${cycle}.`);
  } else if (track === "SDR_BDR" || track === "SALES_DEVELOPMENT_MANAGER") {
    const band = dealBand(ctx.resume, e);
    if (band) {
      sentences.push(`Typical opportunities ${v("are", "were")} in the ${band} ACV range.`);
    }
  }
  if (track === "CUSTOMER_SUCCESS" && tools.methods.length) {
    sentences.push(`${v("I run", "I ran")} ${joinList(tools.methods)} for that book.`);
  }
  if (sentences.length < 3) {
    const t = tools.tools;
    const m = track === "CUSTOMER_SUCCESS" ? [] : tools.methods;
    // AE methods are qualification methodologies; the 2026.2 tracks' "methods" are programs / remits.
    const methodVerb: Partial<Record<RoleTrack, [string, string]>> = {
      SALES_DEVELOPMENT_MANAGER: ["run", "ran"],
      SALES_ENABLEMENT: ["build", "built"],
      REVOPS: ["own", "owned"],
      SALES_OPS_MANAGEMENT: ["own", "owned"],
    };
    const mv = methodVerb[track];
    const methods = mv ? `${v(mv[0], mv[1])} ${joinList(m)}` : `${v("qualify", "qualified")} with ${joinList(m)}`;
    if (t.length && m.length) sentences.push(`${v("I work", "I worked")} in ${joinList(t)} and ${methods}.`);
    else if (t.length) sentences.push(`${v("I work", "I worked")} in ${joinList(t)}.`);
    else if (m.length) sentences.push(`I ${methods}.`);
  }
  return sentences.slice(0, 3).join(" ");
}

function scorecardHighlight(ctx: Ctx, e: WorkExperienceEntry, masked: boolean): LinkedInHighlight | null {
  const track = roleTrackFor(ctx.resume, e);
  const built = buildScopeHeader(e.scopeHeader, track, { mask: masked });
  const results = built.segments.filter((s) => s.label !== "Scope").map((s) => s.value);
  if (!results.length) return null;
  let text = `${TRACK_RESULT_LABEL[track]} — ${results.join(" · ")}`;
  // CS retention needs its book for context: add the account count when the header has one.
  if (track === "CUSTOMER_SUCCESS" && e.scopeHeader.cs.accountCount !== null) {
    text += ` across ${e.scopeHeader.cs.accountCount} ${e.scopeHeader.cs.accountCount === 1 ? "account" : "accounts"}`;
  }
  return { text, framework: "XYZ", source: "scorecard", tools: [] };
}

function buildEntry(ctx: Ctx, e: WorkExperienceEntry): LinkedInExperienceEntry {
  const masked = isRoleMasked(e, ctx.maskCurrentRoles);
  const tools = roleVerifiedTools(ctx.resume, e);
  const opening = buildOpening(ctx, e, masked, tools);
  const band = customBand(ctx.resume, e);
  const finals = e.bullets.map((b) => b.finalBullet.trim()).filter(Boolean);

  const highlights: LinkedInHighlight[] = [];
  const score = scorecardHighlight(ctx, e, masked);
  if (score) highlights.push(score);

  const bulletHighlights: LinkedInHighlight[] = [];
  e.bullets.forEach((b, j) => {
    const text = b.finalBullet.trim();
    if (!text) return;
    const label = `${e.roleTitle} @ ${e.company}, bullet ${j + 1}`;
    if (masked) {
      const figs = findRawDollarFigures(text, band);
      if (figs.length) {
        notice(ctx, {
          code: "HIGHLIGHT_WITHHELD_MASKED",
          severity: "warn",
          roleId: e.id,
          field: `bullets[${j}].finalBullet`,
          snippet: figs[0],
          message: `${label} shows ${figs[0]}, so it is withheld from LinkedIn while Confidentiality Mode is on. Your resume bullet is untouched — add a percentage-based version if you want it on LinkedIn.`,
        });
        return;
      }
    }
    const adapted = adaptBulletToHighlight(text);
    if (!adapted || isVerbatimCopy(adapted, finals)) {
      notice(ctx, {
        code: "HIGHLIGHT_NEEDS_REWRITE",
        severity: "info",
        roleId: e.id,
        field: `bullets[${j}].finalBullet`,
        message: `${label} has no "by / through / using / via" split between outcome and approach, so it cannot be adapted without copying it verbatim. Write a LinkedIn-specific highlight for it, or add the approach to the bullet.`,
      });
      return;
    }
    // Inline tool verification: catalog names in the highlight plus any custom tool this role selected.
    const customHere = tools.tools.filter(
      (t) => toolsIn(t).length === 0 && new RegExp(`(?<![\\p{L}\\p{N}])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(adapted),
    );
    bulletHighlights.push({ text: adapted, framework: b.framework, source: "bullet", bulletIndex: j, tools: uniqueCi([...toolsIn(adapted), ...customHere]) });
  });

  // Order buyer-safe bullet highlights per the Cross-Stakeholder Priority Matrix when stakeholders are active.
  if (ctx.resume.activeStakeholders && ctx.resume.activeStakeholders.length > 0) {
    bulletHighlights.sort(
      (a, b) =>
        classifyBulletPrioritySlot(a.text) - classifyBulletPrioritySlot(b.text) ||
        (a.bulletIndex ?? 0) - (b.bulletIndex ?? 0)
    );
  }
  highlights.push(...bulletHighlights);

  const kept = highlights.slice(0, MAX_HIGHLIGHTS);
  if (kept.length < MIN_HIGHLIGHTS) {
    notice(ctx, {
      code: "FEW_HIGHLIGHTS",
      severity: "info",
      roleId: e.id,
      field: "bullets",
      message: `${e.roleTitle} @ ${e.company}: ${kept.length} verified highlight${kept.length === 1 ? "" : "s"} (3–5 recommended). Add another real win in Tab 1 — nothing was padded or restated.`,
    });
  }

  const all = uniqueCi([...tools.methods, ...tools.tools]);
  const toolsLine = all.length ? `Tools & methods: ${all.join(" · ")}` : "";
  const entry: LinkedInExperienceEntry = {
    roleId: e.id,
    roleTitle: e.roleTitle,
    company: e.company,
    location: e.location,
    startDate: e.startDate,
    endDate: e.endDate,
    dateDisplay: dateRangeDisplay(e.startDate, e.endDate),
    isCurrent: isCurrentRole(e),
    masked,
    opening,
    highlights: kept,
    toolsLine,
    copyText: "",
  };
  entry.copyText = experienceCopyText(entry);
  return entry;
}

export function experienceCopyText(e: Pick<LinkedInExperienceEntry, "opening" | "highlights" | "toolsLine">): string {
  return [e.opening, e.highlights.map((h) => `• ${h.text}`).join("\n"), e.toolsLine].filter(Boolean).join("\n\n");
}

// ---------------------------------------------------------------------------------------------
// Headline, About, Pinned skills
// ---------------------------------------------------------------------------------------------

/** "96%–118%" (or "118%" when every period is equal). */
function pctRange(pcts: number[]): string {
  const lo = Math.min(...pcts);
  const hi = Math.max(...pcts);
  return lo === hi ? `${hi}%` : `${lo}%\u2013${hi}%`;
}

/** "Q1 2026–Q3 2026" (or the single text when oldest and newest match). */
function spanOf(oldest: string, newest: string): string {
  return oldest === newest ? oldest : `${oldest}\u2013${newest}`;
}

/** Buyer-safe credibility anchor: always rendered in masked form (no raw $), never a single cherry-picked AE year. */
function credibilityAnchor(ctx: Ctx, e: WorkExperienceEntry): string {
  const track = roleTrackFor(ctx.resume, e);
  const h = e.scopeHeader;
  if (track === "ACCOUNT_EXECUTIVE" && h.ae.rankOrClub.trim() && !findRawDollarFigures(h.ae.rankOrClub).length) {
    return h.ae.rankOrClub.trim();
  }
  // SDR/BDR with several logged periods: the headline never cherry-picks one quarter. It states the
  // whole logged range (lowest and highest attainment, sub-100% periods included) and the span covered.
  if (track === "SDR_BDR") {
    const periods = attainmentPeriods(h.sdr);
    if (periods.length > 1) {
      const pcts = periods.map((p) => p.attainmentPct as number);
      const lo = Math.min(...pcts);
      const hi = Math.max(...pcts);
      const range = lo === hi ? `${hi}%` : `${lo}%\u2013${hi}%`;
      const oldest = quotaPeriodText(periods[periods.length - 1]);
      const newest = quotaPeriodText(periods[0]);
      return `Quota attainment ${range} across ${periods.length} periods (${oldest === newest ? oldest : `${oldest}\u2013${newest}`})`;
    }
  }
  // AE with several logged periods that include a quarter/half: the headline states the whole range
  // (lowest to highest attainment, sub-100% periods included) and the span covered, never one quarter.
  // Full-year-only AE drafts keep their exact legacy anchor below.
  if (track === "ACCOUNT_EXECUTIVE") {
    const rows = aeAttainmentRows(h.ae.multiYearAttainment);
    if (rows.length > 1 && rows.some((r) => isSubYearAeRow(r))) {
      const pcts = rows.map((r) => aeEffectivePct(r) as number);
      return `Quota attainment ${pctRange(pcts)} across ${rows.length} periods (${spanOf(aePeriodText(rows[rows.length - 1]), aePeriodText(rows[0]))})`;
    }
  }
  // Sales Development Manager with several logged team attainment periods: same honest range.
  if (track === "SALES_DEVELOPMENT_MANAGER") {
    const periods = attainmentRows(sdmOf(h).quotaPeriods);
    if (periods.length > 1) {
      const pcts = periods.map((p) => p.attainmentPct as number);
      return `Team quota attainment ${pctRange(pcts)} across ${periods.length} periods (${spanOf(quotaPeriodText(periods[periods.length - 1]), quotaPeriodText(periods[0]))})`;
    }
  }
  const built = buildScopeHeader(h, track, { mask: true });
  const results = built.segments.filter((s) => s.label !== "Scope").map((s) => s.value).join(" · ");
  if (!results) return "";
  if (track === "ACCOUNT_EXECUTIVE") return `Attainment ${results}`;
  if (track === "CUSTOMER_SUCCESS" && h.cs.accountCount !== null) return `${results} (${h.cs.accountCount} accounts)`;
  return results;
}

interface Evidence {
  text: string[];
  tools: string[];
  methods: string[];
  titles: string[];
  /** Tools the candidate selected on a role (presets AND custom entries): verified, vocabulary-independent. */
  roleTools: string[];
}

/** A catalog/vocabulary tool, or a tool the candidate selected on one of their roles (custom included). */
const isToolName = (evidence: Evidence, t: string): boolean =>
  toolsIn(t).length > 0 || evidence.roleTools.some((x) => x.toLowerCase() === t.toLowerCase());

function evidenceOf(resume: ResumeData): Evidence {
  const text: string[] = [];
  const tools: string[] = [];
  const methods: string[] = [];
  const roleTools: string[] = [];
  for (const e of resume.workExperience) {
    roleTools.push(...selectedToolsOf(e.scopeHeader, roleTrackFor(resume, e)));
    text.push(e.roleTitle, ...e.bullets.map((b) => b.finalBullet).filter(Boolean));
    text.push(buildScopeHeader(e.scopeHeader, roleTrackFor(resume, e), { mask: true }).text);
    const v = roleVerifiedTools(resume, e);
    tools.push(...v.tools);
    methods.push(...v.methods);
  }
  text.push(...resume.skills, ...resume.certifications);
  return {
    text: text.filter(Boolean),
    tools: uniqueCi([...tools, ...resume.skills.flatMap((s) => toolsIn(s)), ...resume.skills]),
    methods: uniqueCi(methods),
    titles: uniqueCi(resume.workExperience.map((e) => e.roleTitle)),
    roleTools: uniqueCi(roleTools),
  };
}

function tierOf(terms: Term[], name: string): 1 | 2 | 3 | null {
  let best: 1 | 2 | 3 | null = null;
  for (const t of terms) {
    if (mentions(name, t.term, t.acronym) || mentions(t.term, name) || (t.acronym && normWords(t.acronym) === normWords(name))) {
      if (best === null || t.tier < best) best = t.tier;
    }
  }
  return best;
}

/** Verified search terms ordered by the target's tiers, then candidate strengths. */
function searchTerms(evidence: Evidence, terms: Term[], gaps: Set<string>): string[] {
  const corpus = evidence.text.join(" \n ");
  const verifiedTargetTerms = terms
    .filter((t) => !gaps.has(t.term.toLowerCase()))
    .filter((t) => mentions(corpus, t.term, t.acronym) || [...evidence.tools, ...evidence.methods].some((x) => mentions(x, t.term, t.acronym)))
    .map((t) => {
      // Prefer the candidate's own spelling when the term is one of their tools/methods.
      const own = [...evidence.methods, ...evidence.tools].find((x) => mentions(x, t.term, t.acronym));
      return own ?? t.term;
    });
  return uniqueCi([...verifiedTargetTerms, ...evidence.methods, ...evidence.tools.filter((t) => isToolName(evidence, t))]);
}

function buildHeadline(ctx: Ctx, primary: WorkExperienceEntry | null, target: LinkedInTarget | null, terms: string[]): string {
  if (!primary) return "";
  const held = ctx.resume.workExperience.map((e) => e.roleTitle.trim());
  const wanted = target?.targetJobTitle.trim() ?? "";
  const match = wanted ? held.find((t) => normWords(t) === normWords(wanted)) : undefined;
  const title = match ?? primary.roleTitle.trim();
  if (wanted && !match) {
    notice(ctx, {
      code: "TARGET_TITLE_NOT_HELD",
      severity: "info",
      field: "headline",
      message: `The target title "${wanted}" is not a title on your resume, so the headline uses your verified title "${title}". LinkedIn titles must match your resume for Workday/Greenhouse parity.`,
    });
  }
  const masked = ctx.anyMasked;
  const segment = safeFreeText(ctx, primary, "segmentOrTerritory", masked || isRoleMasked(primary, ctx.maskCurrentRoles));
  const persona = safeFreeText(ctx, primary, "targetPersona", masked || isRoleMasked(primary, ctx.maskCurrentRoles));
  const primaryMotion = proofMetricsOf(primary.scopeHeader).motion;
  const motionText = primaryMotion ? GTM_MOTION_LABELS[primaryMotion] : "";
  const icpFull = [segment, motionText, persona].filter(Boolean).join(" · ");
  const titleWords = normWords(title);
  const cueWords = ` ${normWords(ctx.pivot?.themes.slice(0, 2).join(" ") ?? "")} `;
  const keywords = terms
    .filter((t) => !` ${titleWords} `.includes(` ${normWords(t)} `) && !normWords(icpFull).includes(normWords(t)))
    // Pivot cue already names these capabilities: don't repeat them as keywords.
    .filter((t) => !cueWords.includes(` ${normWords(t)} `))
    .slice(0, 4);
  const anchor = credibilityAnchor(ctx, primary);
  // Pivot positioning: the verified title stays first and unchanged (parity); the cue names the
  // target track and only capabilities the candidate's own history shows.
  const cueFor = (n: number) =>
    ctx.pivot && n > 0 && ctx.pivot.themes.length ? `${ctx.pivot.targetLabel} focus: ${ctx.pivot.themes.slice(0, n).join(" · ")}` : "";
  let cueN = Math.min(2, ctx.pivot?.themes.length ?? 0);

  const assemble = (icp: string, kw: string[], anc: string) =>
    [title, cueFor(cueN), icp, kw.join(" · "), anc].filter(Boolean).join(" | ");
  let icp = icpFull;
  let kw = [...keywords];
  let anc = anchor;
  let text = assemble(icp, kw, anc);
  while (text.length > HEADLINE_MAX_CHARS && kw.length > 1) {
    kw = kw.slice(0, -1);
    text = assemble(icp, kw, anc);
  }
  if (text.length > HEADLINE_MAX_CHARS && anc) {
    anc = "";
    text = assemble(icp, kw, anc);
  }
  if (text.length > HEADLINE_MAX_CHARS && persona) {
    icp = segment;
    text = assemble(icp, kw, anc);
  }
  if (text.length > HEADLINE_MAX_CHARS) {
    kw = [];
    text = assemble(icp, kw, anc);
  }
  while (text.length > HEADLINE_MAX_CHARS && cueN > 0) {
    cueN -= 1;
    text = assemble(icp, kw, anc);
  }
  if (text.length > HEADLINE_MAX_CHARS) text = cutAtWord(text, HEADLINE_MAX_CHARS);
  const untrimmed = [title, cueFor(Math.min(2, ctx.pivot?.themes.length ?? 0)), icpFull, keywords.join(" · "), anchor]
    .filter(Boolean)
    .join(" | ");
  if (text !== untrimmed) {
    notice(ctx, {
      code: "HEADLINE_TRIMMED",
      severity: "info",
      field: "headline",
      message: `Headline trimmed to stay within ${HEADLINE_MAX_CHARS} characters (lowest-priority keywords dropped first).`,
    });
  }
  return text;
}

const HOOK_PHRASE: Record<RoleTrack, { both: string; persona: string; segment: string }> = {
  ACCOUNT_EXECUTIVE: { both: "selling to {p} in {s}", persona: "selling to {p}", segment: "selling into {s}" },
  SDR_BDR: { both: "opening first conversations with {p} in {s}", persona: "opening first conversations with {p}", segment: "building pipeline across {s}" },
  CUSTOMER_SUCCESS: { both: "partnering with {p} across {s} accounts", persona: "partnering with {p}", segment: "growing and retaining {s} accounts" },
  GENERAL: { both: "supporting {p} in {s}", persona: "supporting {p}", segment: "working across {s}" },
  SALES_DEVELOPMENT_MANAGER: { both: "leading reps who open conversations with {p} in {s}", persona: "leading reps who open conversations with {p}", segment: "leading pipeline generation across {s}" },
  SALES_ENABLEMENT: { both: "enabling teams that sell to {p} in {s}", persona: "enabling teams that sell to {p}", segment: "enabling sellers across {s}" },
  REVOPS: { both: "running revenue systems for {s}, partnering with {p}", persona: "running revenue systems with {p}", segment: "running revenue systems across {s}" },
  SALES_OPS_MANAGEMENT: { both: "running sales planning for {s}, partnering with {p}", persona: "running sales planning with {p}", segment: "running sales planning across {s}" },
};

function foldAt(text: string, fold: number): number {
  if (text.length <= fold) return text.length;
  const at = text.lastIndexOf(" ", fold);
  return at > 0 ? at : fold;
}

function buildAbout(ctx: Ctx, primary: WorkExperienceEntry | null, terms: Term[], gaps: Set<string>, evidence: Evidence, ordered: string[]): LinkedInDraft["about"] {
  const empty = { text: "", length: 0, foldChars: ABOUT_FOLD_CHARS, foldIndex: 0, aboveFold: "", belowFold: "", tier1AboveFold: [] };
  if (!primary) return empty;
  const masked = ctx.anyMasked;
  const track = roleTrackFor(ctx.resume, primary);
  const title = primary.roleTitle.trim();
  const segment = safeFreeText(ctx, primary, "segmentOrTerritory", masked);
  const persona = safeFreeText(ctx, primary, "targetPersona", masked);
  const primaryMotion = proofMetricsOf(primary.scopeHeader).motion;
  const motionTag = primaryMotion ? `${GTM_MOTION_LABELS[primaryMotion]} ` : "";
  const phrase = HOOK_PHRASE[track];
  const lead = persona && segment ? phrase.both : persona ? phrase.persona : segment ? phrase.segment : "";
  const opener = lead
    ? `${motionTag}${title} ${lead.replace("{p}", persona).replace("{s}", segment)}.`
    : `${motionTag}${title} at ${primary.company.trim()}.`;
  // Transferable Pivot Mode: one positioning sentence toward the target track, built only from
  // verified capability labels (no new title, number or tool).
  const pivotLine =
    ctx.pivot && ctx.pivot.themes.length
      ? ` Now focused on ${ctx.pivot.targetLabel} roles, bringing ${joinList(ctx.pivot.themes.slice(0, 3).map((t) => t.charAt(0).toLowerCase() + t.slice(1)))}.`
      : "";
  const first = `${opener}${pivotLine}`;

  // Verified Tier-1 terms go into the hook so they sit above the fold.
  const tier1 = terms.filter((t) => t.tier === 1 && !gaps.has(t.term.toLowerCase()));
  const verifiedTier1 = ordered.filter((s) => tier1.some((t) => mentions(s, t.term, t.acronym) || mentions(t.term, s)));
  const firstNorm = ` ${normWords(first)} `;
  const hookTerms = uniqueCi([...verifiedTier1, ...ordered]).filter((s) => !firstNorm.includes(` ${normWords(s)} `)).slice(0, 5);
  const isTool = (s: string) => isToolName(evidence, s) || [...evidence.methods, ...evidence.tools].some((x) => x.toLowerCase() === s.toLowerCase());
  const kit = hookTerms.filter(isTool);
  const focus = hookTerms.filter((s) => !isTool(s));
  const hook = [first];
  if (kit.length) hook.push(`Core toolkit: ${joinList(kit)}.`);
  if (focus.length) hook.push(`Focus: ${joinList(focus)}.`);
  const anchor = credibilityAnchor(ctx, primary);
  const withAnchor = [...hook, anchor ? `Track record: ${anchor}.` : ""].filter(Boolean).join(" ");
  const hookText = withAnchor.length <= ABOUT_FOLD_CHARS ? withAnchor : hook.join(" ");

  const proof: string[] = [];
  for (const e of ctx.resume.workExperience.slice(0, 4)) {
    const header = buildScopeHeader(e.scopeHeader, roleTrackFor(ctx.resume, e), { mask: masked || isRoleMasked(e, ctx.maskCurrentRoles) });
    if (!header.text) continue;
    proof.push(`• ${e.roleTitle}, ${e.company}: ${header.text.replace(/ \| /g, " · ")}`);
  }
  const allTools = uniqueCi([...evidence.methods, ...evidence.tools.filter((t) => isToolName(evidence, t))]);
  const parts = [hookText];
  if (proof.length) parts.push(["Proof points:", ...proof].join("\n"));
  if (allTools.length) parts.push(`Tools & methods: ${allTools.join(" · ")}`);
  let text = parts.join("\n\n");
  if (text.length > ABOUT_MAX_CHARS) text = cutAtWord(text, ABOUT_MAX_CHARS);
  return aboutShape(text, terms, gaps);
}

/** Recompute the fold for an About text (also used after the confidentiality scan edits it). */
export function aboutShape(text: string, terms: Term[], gaps: Set<string>): LinkedInDraft["about"] {
  const foldIndex = foldAt(text, ABOUT_FOLD_CHARS);
  const aboveFold = text.slice(0, foldIndex);
  return {
    text,
    length: text.length,
    foldChars: ABOUT_FOLD_CHARS,
    foldIndex,
    aboveFold,
    belowFold: text.slice(foldIndex),
    tier1AboveFold: terms
      .filter((t) => t.tier === 1 && !gaps.has(t.term.toLowerCase()) && mentions(aboveFold, t.term, t.acronym))
      .map((t) => t.term),
  };
}

function buildPinnedSkills(ctx: Ctx, primary: WorkExperienceEntry | null, target: LinkedInTarget | null, terms: Term[], gaps: Set<string>, evidence: Evidence): PinnedSkill[] {
  type Cand = { skill: string; kind: PinnedSkill["kind"]; where: string; recent: boolean };
  const cands: Cand[] = [];
  const held = ctx.resume.workExperience.map((e) => e.roleTitle.trim());
  if (primary) cands.push({ skill: primary.roleTitle.trim(), kind: "title", where: "your current title", recent: true });
  const wanted = target?.targetJobTitle.trim() ?? "";
  const match = wanted ? held.find((t) => normWords(t) === normWords(wanted)) : undefined;
  if (match) cands.push({ skill: match, kind: "title", where: "a title you held", recent: false });
  for (const e of ctx.resume.workExperience) {
    const v = roleVerifiedTools(ctx.resume, e);
    const recent = primary?.id === e.id;
    for (const m of v.methods) cands.push({ skill: m, kind: "methodology", where: `${e.roleTitle} @ ${e.company}`, recent });
    for (const t of v.tools) cands.push({ skill: t, kind: "tool", where: `${e.roleTitle} @ ${e.company}`, recent });
  }
  for (const s of ctx.resume.skills) {
    const named = toolsIn(s);
    cands.push({ skill: s, kind: named.length && METHODOLOGIES.includes(named[0]) ? "methodology" : named.length ? "tool" : "skill", where: "your Skills section", recent: false });
  }
  for (const c of ctx.resume.certifications) cands.push({ skill: c, kind: "certification", where: "your Certifications", recent: false });

  const KIND: Record<PinnedSkill["kind"], number> = { title: 50, methodology: 40, tool: 30, certification: 20, skill: 10 };
  const seen = new Set<string>();
  const ranked = cands
    .map((c, i) => ({ c, i, tier: tierOf(terms, c.skill) }))
    .filter(({ c }) => {
      const k = c.skill.toLowerCase();
      if (!c.skill || seen.has(k) || gaps.has(k)) return false;
      if (ctx.anyMasked && findRawDollarFigures(c.skill).length) return false;
      seen.add(k);
      return true;
    })
    .sort(
      (a, b) =>
        (b.tier ? 400 - b.tier * 100 : 0) + KIND[b.c.kind] + (b.c.recent ? 5 : 0) -
          ((a.tier ? 400 - a.tier * 100 : 0) + KIND[a.c.kind] + (a.c.recent ? 5 : 0)) || a.i - b.i
    )
    .slice(0, MAX_PINNED_SKILLS);

  if (ranked.length < MIN_PINNED_SKILLS) {
    notice(ctx, {
      code: "FEW_PINNED_SKILLS",
      severity: "info",
      field: "pinnedSkills",
      message: `Only ${ranked.length} candidate-verified skill${ranked.length === 1 ? "" : "s"} to pin (5–10 recommended). Add the tools and methods you actually use in Tab 1; target-posting terms are never pinned for you.`,
    });
  }
  return ranked.map(({ c, tier }) => ({
    skill: c.skill,
    kind: c.kind,
    targetTier: tier,
    reason: tier ? `Tier ${tier} in the target posting · verified on ${c.where}` : `Verified on ${c.where}`,
  }));
}

// ---------------------------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------------------------

export interface GenerateContext {
  terms: Term[];
  gaps: string[];
}

export function generateLinkedInDraft(
  resume: ResumeData,
  target: LinkedInTarget | null,
  options: GenerateOptions
): { draft: LinkedInDraft; context: GenerateContext } {
  const ctx: Ctx = {
    resume,
    maskCurrentRoles: options.maskCurrentRoles,
    anyMasked: resume.workExperience.some((e) => isRoleMasked(e, options.maskCurrentRoles)),
    notices: [],
    pivot: null,
  };
  const terms = targetTermsOf(target);
  const evidence = evidenceOf(resume);
  const gapsList = terms.length ? computeHonestGaps(resume, terms, evidence.text, evidence.tools) : [];
  const gaps = new Set(gapsList.map((g) => g.toLowerCase()));
  const cue = pivotCue(resume);
  if (cue.pivot.isPivot) {
    // A capability label that names an honest gap is never shown (gaps stay out of public copy).
    const themes = cue.themes
      .map((t) => t.label)
      .filter((label) => ![...gaps].some((g) => mentions(label, g) || mentions(g, label)))
      .filter((label) => !(ctx.anyMasked && findRawDollarFigures(label).length));
    ctx.pivot = { targetLabel: cue.pivot.targetLabel, themes };
  }
  const ordered = searchTerms(evidence, terms, gaps);
  const primary = primaryRole(resume);
  if (!primary) {
    notice(ctx, {
      code: "NO_ROLES",
      severity: "warn",
      field: "workExperience",
      message: "Add at least one role with confirmed dates in Tab 1. LinkedIn copy is written only from your own resume entries.",
    });
  }

  const headline = buildHeadline(ctx, primary, target, ordered);
  const about = buildAbout(ctx, primary, terms, gaps, evidence, ordered);
  const experience = resume.workExperience.map((e) => buildEntry(ctx, e));
  const pinnedSkills = buildPinnedSkills(ctx, primary, target, terms, gaps, evidence);

  return {
    draft: {
      headline: { text: headline, length: headline.length, max: HEADLINE_MAX_CHARS },
      about,
      experience,
      pinnedSkills,
      honestGaps: gapsList,
      notices: ctx.notices,
      ...(cue.pivot.isPivot
        ? {
            pivot: {
              targetTrack: cue.pivot.targetTrack,
              targetLabel: cue.pivot.targetLabel,
              mostRecentTrack: cue.pivot.mostRecentTrack,
              bridges: cue.pivot.bridges.map(({ roleId, label }) => ({ roleId, label })),
              themes: ctx.pivot?.themes ?? [],
            },
          }
        : {}),
    },
    context: { terms, gaps: gapsList },
  };
}

/** Exposed for tests: the base-layer money detector used for company / location names. */
export { findMoneyFigures };

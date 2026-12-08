/**
 * Workday / Greenhouse side-by-side parity auditor.
 *
 * Recruiters on Workday and Greenhouse review the resume next to the LinkedIn profile. This module
 * compares the canonical resume with (a) the generated LinkedIn copy and (b) optional pasted text
 * of the candidate's LIVE profile, and reports five Pass / Warn / Fail checks:
 *   1. Exact job title parity      (title inflation = fail, abbreviation/mismatch = warn)
 *   2. Exact employment date parity (MM/YYYY start/end)
 *   3. Headline metric & attainment consistency (percentages, $ figures and ACV bands must agree
 *      with the resume's exact figures — inflation or contradiction = fail)
 *   4. Confidentiality leak check  (no raw $ in masked public copy)
 *   5. Honest-gap / zero-fabrication check (no JD-only requirements, no STAR prose)
 * Private interview notes are never sent to the server; the browser adds that part of check 5
 * locally (see client.ts `localPrivateNotesFindings`).
 *
 * Pure and deterministic. Pasted text is parsed in memory only and never stored or logged.
 */
import type { ResumeData, WorkExperienceEntry } from "../schema/resumeSchema.ts";
import { buildScopeHeader, roleCustomAcvBand } from "../resume/scopeHeader.ts";
import { findMoneyFigures } from "../resume/moneyFigures.ts";
import { findStarNarrative } from "../resume/bulletChecks.ts";
import { isRoleMasked } from "../resume/mask.ts";
import { proofMetricsOf } from "../resume/stakeholders.ts";
import { roleTrackFor } from "../export/resumeBlocks.ts";
import {
  PARITY_CHECK_IDS,
  type LinkedInDraft,
  type LiveEntry,
  type ParityCheck,
  type ParityCheckId,
  type ParityFinding,
  type ParityReport,
  type ParityStatus,
  type RecruiterViewRow,
} from "./types.ts";
import { publicLeaks, publicSurfaces } from "./confidentiality.ts";
import { mentions, monthNumber, normWords } from "./text.ts";
import type { GenerateContext } from "./generate.ts";

// ---------------------------------------------------------------------------------------------
// Live LinkedIn text parser
// ---------------------------------------------------------------------------------------------

const MONTH = String.raw`(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?`;
const DATE = String.raw`(?:${MONTH}\s+\d{4}|\d{1,2}\s?\/\s?\d{4}|(?:19|20)\d{2})`;
const RANGE_RE = new RegExp(String.raw`(${DATE})\s*(?:-|–|—|to)\s*(Present|Current|Now|Today|${DATE})`, "i");
const EMPLOYMENT_TYPE = /\b(?:full[- ]time|part[- ]time|contract(?:or)?|self[- ]employed|freelance|internship|apprenticeship|seasonal|permanent)\b/i;
const DURATION_LINE = /^(?:·\s*)?\d+\s*(?:yrs?|years?|mos?|months?)\b/i;
const SECTION_HEADER = /^(?:experience|education|skills|licenses?\s*&\s*certifications|certifications|volunteering|volunteer experience|projects|honors\s*&\s*awards|languages|recommendations|interests|about|activity|featured|publications|courses)$/i;
const NON_EXPERIENCE_SECTION = /^(?:education|skills|licenses?\s*&\s*certifications|certifications|volunteering|volunteer experience|projects|honors\s*&\s*awards|languages|recommendations|interests|publications|courses)$/i;

export function normalizeLiveDate(raw: string): string {
  const s = raw.trim();
  if (/^(?:present|current|now|today)$/i.test(s)) return "Present";
  const mmy = /^(\d{1,2})\s?\/\s?(\d{4})$/.exec(s);
  if (mmy) return `${mmy[1].padStart(2, "0")}/${mmy[2]}`;
  const my = /^([A-Za-z]+)\.?\s+(\d{4})$/.exec(s);
  if (my) {
    const n = monthNumber(my[1]);
    if (n) return `${String(n).padStart(2, "0")}/${my[2]}`;
  }
  if (/^\d{4}$/.test(s)) return s;
  return s;
}

const companyKey = (s: string) =>
  normWords(s).replace(/\b(?:inc|llc|ltd|corp|corporation|co|gmbh|plc|the)\b/g, " ").replace(/\s+/g, " ").trim();

function sameCompany(a: string, b: string): boolean {
  const x = companyKey(a);
  const y = companyKey(b);
  return !!x && !!y && (x === y || ` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `));
}

function splitInline(prefix: string): { title: string; company: string } {
  const p = prefix.replace(/[\s(\[|·,–—-]+$/, "").trim();
  const at = /^(.+?)\s+(?:at|@)\s+(.+)$/i.exec(p);
  if (at) return { title: at[1].trim(), company: at[2].trim() };
  const sep = /^(.+?)\s*(?:\||·|—|–|,)\s*(.+)$/.exec(p);
  if (sep) return { title: sep[1].trim(), company: sep[2].trim() };
  return { title: p, company: "" };
}

/** Parse pasted LinkedIn profile text into experience entries (title, company, dates, line span). */
export function parseLiveLinkedIn(text: string, resume: ResumeData): LiveEntry[] {
  const lines = (text ?? "").split(/\r?\n/).map((l) => l.trim());
  const companies = resume.workExperience.map((e) => e.company);
  const isKnownCompany = (l: string) => companies.some((c) => sameCompany(l.split(" · ")[0], c));
  const entries: LiveEntry[] = [];
  const dateLines = new Set<number>();
  lines.forEach((l, i) => {
    if (RANGE_RE.test(l)) dateLines.add(i);
  });

  for (const i of [...dateLines].sort((a, b) => a - b)) {
    const line = lines[i];
    const m = RANGE_RE.exec(line);
    if (!m || m.index === undefined) continue;
    const start = normalizeLiveDate(m[1]);
    const end = normalizeLiveDate(m[2]);
    const prefix = line.slice(0, m.index);
    let title = "";
    let company = "";
    let from = i;
    if (/[A-Za-z]{3,}/.test(prefix.replace(EMPLOYMENT_TYPE, ""))) {
      ({ title, company } = splitInline(prefix));
    } else {
      let j = i - 1;
      let sawTypeOnly = false;
      for (; j >= 0 && j >= i - 6; j--) {
        const l = lines[j];
        if (!l) continue;
        if (dateLines.has(j) || SECTION_HEADER.test(l)) break;
        if (DURATION_LINE.test(l)) continue;
        const head = l.split(" · ")[0].trim();
        if (EMPLOYMENT_TYPE.test(l) && EMPLOYMENT_TYPE.test(head) && head.replace(EMPLOYMENT_TYPE, "").trim().length < 2) {
          sawTypeOnly = true;
          continue;
        }
        if (isKnownCompany(l) || (l.includes(" · ") && EMPLOYMENT_TYPE.test(l))) {
          if (!company) company = head;
          continue;
        }
        title = l;
        from = j;
        break;
      }
      // Multi-position layout: company header (+ "Full-time · 3 yrs") sits above the first title.
      if (title && !company) {
        for (let k = from - 1; k >= 0 && k >= from - 4; k--) {
          const l = lines[k];
          if (!l) continue;
          if (dateLines.has(k) || SECTION_HEADER.test(l)) break;
          if (DURATION_LINE.test(l) || (EMPLOYMENT_TYPE.test(l) && l.split(" · ")[0].replace(EMPLOYMENT_TYPE, "").trim().length < 2)) {
            sawTypeOnly = true;
            continue;
          }
          if (isKnownCompany(l) || sawTypeOnly) {
            company = l.split(" · ")[0].trim();
            break;
          }
          break;
        }
      }
    }
    if (!title) continue;
    entries.push({ title, company, startDate: start, endDate: end, lineFrom: from, lineTo: lines.length });
  }
  entries.sort((a, b) => a.lineFrom - b.lineFrom);
  for (let n = 0; n < entries.length; n++) {
    let to = n + 1 < entries.length ? entries[n + 1].lineFrom : lines.length;
    for (let k = entries[n].lineFrom + 1; k < to; k++) {
      if (NON_EXPERIENCE_SECTION.test(lines[k])) {
        to = k;
        break;
      }
    }
    entries[n].lineTo = to;
  }
  return entries;
}

// ---------------------------------------------------------------------------------------------
// Title / date comparison
// ---------------------------------------------------------------------------------------------

const ABBREVIATIONS: Record<string, string> = {
  sr: "senior",
  jr: "junior",
  mgr: "manager",
  rep: "representative",
  ae: "account executive",
  sdr: "sales development representative",
  bdr: "business development representative",
  csm: "customer success manager",
  am: "account manager",
  vp: "vice president",
  dir: "director",
  exec: "executive",
};
const INFLATION_WORDS = new Set([
  "senior", "lead", "principal", "head", "director", "vice", "president", "chief", "manager", "staff",
  "strategic", "enterprise", "global", "ii", "iii", "iv", "team", "supervisor", "executive", "officer", "partner",
]);

function expandTitle(t: string): string[] {
  return normWords(t)
    .split(" ")
    .flatMap((w) => (ABBREVIATIONS[w] ?? w).split(" "))
    .filter(Boolean);
}

export function compareTitles(resumeTitle: string, linkedinTitle: string): { status: ParityStatus; message: string } {
  if (normWords(resumeTitle) === normWords(linkedinTitle)) return { status: "pass", message: "Exact match." };
  const a = expandTitle(resumeTitle);
  const b = expandTitle(linkedinTitle);
  const extra = b.filter((w) => !a.includes(w));
  const inflated = extra.filter((w) => INFLATION_WORDS.has(w));
  if (inflated.length) {
    return {
      status: "fail",
      message: `Title inflation: LinkedIn says "${linkedinTitle}" but the resume says "${resumeTitle}" (adds ${inflated.map((w) => `"${w}"`).join(", ")}). Background checks compare titles — use the exact resume title.`,
    };
  }
  if (a.join(" ") === b.join(" ")) {
    return { status: "warn", message: `"${linkedinTitle}" abbreviates "${resumeTitle}". Use the exact title so Workday/Greenhouse reviewers see the same words.` };
  }
  return { status: "fail", message: `Title mismatch: LinkedIn "${linkedinTitle}" vs resume "${resumeTitle}".` };
}

export function compareDates(rs: string, re: string, ls: string, le: string): { status: ParityStatus; message: string } {
  const fmt = (s: string, e: string) => `${s} – ${e}`;
  if (rs === ls && re === le) return { status: "pass", message: `Exact match (${fmt(rs, re)}).` };
  const year = (d: string) => (d === "Present" ? "Present" : d.slice(-4));
  const yearOnly = (d: string) => /^\d{4}$/.test(d);
  if ((yearOnly(ls) || yearOnly(le)) && year(rs) === year(ls) && year(re) === year(le)) {
    return { status: "warn", message: `LinkedIn shows years only (${fmt(ls, le)}); the resume says ${fmt(rs, re)}. Add the months so both read MM/YYYY.` };
  }
  return { status: "fail", message: `Date mismatch: LinkedIn ${fmt(ls, le)} vs resume ${fmt(rs, re)}.` };
}

// ---------------------------------------------------------------------------------------------
// Figures (percentages, $ amounts, ACV bands)
// ---------------------------------------------------------------------------------------------

type Kind = "nrr" | "grr" | "churn" | "win" | "quota" | "pipeline" | "acv" | "expansion" | "book" | "closed" | "show" | "acceptance" | "conversion";
const KIND_PATTERNS: Array<[Kind, RegExp]> = [
  ["nrr", /\bNRR\b|net (?:revenue |dollar )?retention/gi],
  ["grr", /\bGRR\b|gross (?:revenue |dollar )?retention/gi],
  ["churn", /churn/gi],
  ["show", /show[- ]rate|meetings[- ]held/gi],
  ["acceptance", /\bAE acceptance\b|acceptance[- ]rate|\bSAOs?\b/gi],
  ["conversion", /conv(?:ersion)?[- ]to[- ]meeting|reply[- ]rate|opp(?:ortunity)?[- ]to[- ]close/gi],
  ["win", /win[- ]rate/gi],
  ["quota", /quota|attainment|of plan|of target|\bSQOs?\b/gi],
  ["pipeline", /pipeline/gi],
  ["acv", /\bACV\b|deal[- ]size|contract value/gi],
  ["expansion", /expansion|upsell/gi],
  ["book", /\bbook\b|\bARR\b/gi],
  ["closed", /closed|bookings|revenue|influenced/gi],
];

/** Nearest metric keyword in the same clause (clauses split at line breaks, bullets, pipes, ";" and ". "). */
function kindAt(text: string, index: number): Kind | null {
  const seps = /\n|•|\||;|\.\s/g;
  let lo = 0;
  let hi = text.length;
  for (const m of text.matchAll(seps)) {
    const at = m.index ?? 0;
    if (at < index) lo = at + m[0].length;
    else if (at > index) {
      hi = at;
      break;
    }
  }
  const clause = text.slice(lo, hi);
  const pos = index - lo;
  let best: { kind: Kind; d: number } | null = null;
  for (const [kind, re] of KIND_PATTERNS) {
    for (const m of clause.matchAll(re)) {
      const s = m.index ?? 0;
      const e = s + m[0].length;
      const d = s >= pos ? s - pos : Math.max(0, pos - e);
      if (!best || d < best.d) best = { kind, d };
    }
  }
  return best && best.d <= 80 ? best.kind : null;
}

const PCT_RE = /(?<![\d.])(\d{1,4}(?:\.\d+)?)\s?%/g;
const BAND_RE = /\$\s?(\d+(?:\.\d+)?)\s?([KkMmBb])?\s?[–—-]\s?\$\s?(\d+(?:\.\d+)?)\s?([KkMmBb])?/g;
const UNDER_OVER_RE = /\bUnder\s+\$\s?(\d+(?:\.\d+)?)\s?([KkMmBb])?|\$\s?(\d+(?:\.\d+)?)\s?([KkMmBb])?\+/g;

const usd = (n: string, s?: string) => Number(n) * ({ k: 1e3, m: 1e6, b: 1e9 }[(s ?? "").toLowerCase() as "k" | "m" | "b"] ?? 1);

/** "$3.1M" / "$85,000" / "USD 4.2M" / "4.2 million dollars" -> number, else null. */
export function moneyValue(fig: string): number | null {
  const t = fig.replace(/,/g, "");
  const m = /(\d+(?:\.\d+)?)\s?(k|m|mm|mn|mil|million|b|bn|billion|thousand)?\b/i.exec(t);
  if (!m) return null;
  const unit = (m[2] ?? "").toLowerCase();
  const mult = unit.startsWith("k") || unit === "thousand" ? 1e3 : unit.startsWith("b") ? 1e9 : unit ? 1e6 : 1;
  return Number(m[1]) * mult;
}

interface Known {
  pct: Map<Kind | "any", Set<number>>;
  money: Map<Kind | "any", number[]>;
  acvs: number[];
  bands: Array<{ min: number; max: number }>;
  club: boolean;
  texts: string;
}

function addPct(k: Known, kind: Kind | null, v: number) {
  for (const key of [kind ?? "any", "any"] as const) {
    if (!k.pct.has(key)) k.pct.set(key, new Set());
    k.pct.get(key)!.add(v);
  }
}
function addMoney(k: Known, kind: Kind | null, v: number) {
  for (const key of [kind ?? "any", "any"] as const) {
    if (!k.money.has(key)) k.money.set(key, []);
    k.money.get(key)!.push(v);
  }
}

function harvest(k: Known, text: string) {
  for (const m of text.matchAll(PCT_RE)) addPct(k, kindAt(text, m.index ?? 0), Number(m[1]));
  const noBands = text.replace(BAND_RE, " ");
  for (const fig of findMoneyFigures(noBands)) {
    const v = moneyValue(fig);
    if (v !== null) addMoney(k, kindAt(noBands, noBands.indexOf(fig)), v);
  }
}

/** Every exact figure the resume states (scorecards, headers, bullets). */
export function knownFigures(resume: ResumeData): Known {
  const k: Known = { pct: new Map(), money: new Map(), acvs: [], bands: [], club: false, texts: "" };
  const texts: string[] = [];
  for (const e of resume.workExperience) {
    const h = e.scopeHeader;
    for (const y of h.ae.multiYearAttainment) {
      if (y.attainmentPct !== null) addPct(k, "quota", y.attainmentPct);
      if (y.closedAmount !== null && y.quotaAmount !== null && y.quotaAmount > 0) addPct(k, "quota", Math.round((y.closedAmount / y.quotaAmount) * 100));
      if (y.closedAmount !== null) addMoney(k, "closed", y.closedAmount);
      if (y.quotaAmount !== null) addMoney(k, "quota", y.quotaAmount);
    }
    if (h.ae.winRate !== null) addPct(k, "win", h.ae.winRate);
    if (h.ae.acv !== null) {
      addMoney(k, "acv", h.ae.acv);
      k.acvs.push(h.ae.acv);
    }
    if (h.ae.acvBand) k.bands.push({ min: h.ae.acvBand.minUsd, max: h.ae.acvBand.maxUsd });
    if (h.ae.rankOrClub.trim()) k.club = true;
    if (h.sdr.sqoOrMeetingAttainmentPct !== null) addPct(k, "quota", h.sdr.sqoOrMeetingAttainmentPct);
    if (h.sdr.pipelineSourcedUsd !== null) addMoney(k, "pipeline", h.sdr.pipelineSourcedUsd);
    for (const row of h.sdr.quotaPeriods ?? []) {
      if (row.attainmentPct !== null) addPct(k, "quota", row.attainmentPct);
      if (row.pipelineSourced !== null) addMoney(k, "pipeline", row.pipelineSourced);
    }
    for (const row of h.sdm?.quotaPeriods ?? []) {
      if (row.attainmentPct !== null) addPct(k, "quota", row.attainmentPct);
      if (row.pipelineSourced !== null) addMoney(k, "pipeline", row.pipelineSourced);
    }
    if (h.cs.nrrPct !== null) addPct(k, "nrr", h.cs.nrrPct);
    if (h.cs.grrPct !== null) addPct(k, "grr", h.cs.grrPct);
    if (h.cs.logoChurnPct !== null) addPct(k, "churn", h.cs.logoChurnPct);
    if (h.cs.bookSizeArr !== null) addMoney(k, "book", h.cs.bookSizeArr);
    if (h.cs.expansionArr !== null) addMoney(k, "expansion", h.cs.expansionArr);
    for (const kpi of h.general.kpis) if (kpi.value !== null && kpi.unit.trim() === "%") addPct(k, null, kpi.value);
    const track = roleTrackFor(resume, e);
    const proof = proofMetricsOf(h);
    const roleBand = roleCustomAcvBand(h, track);
    if (roleBand) k.bands.push({ min: roleBand.minUsd, max: roleBand.maxUsd });
    if (proof.avgAcvUsd !== null) {
      addMoney(k, "acv", proof.avgAcvUsd);
      k.acvs.push(proof.avgAcvUsd);
    }
    if (proof.closedWonArrInfluencedUsd !== null) {
      addMoney(k, "closed", proof.closedWonArrInfluencedUsd);
      addMoney(k, "book", proof.closedWonArrInfluencedUsd);
    }
    if (proof.showRatePct !== null) addPct(k, "show", proof.showRatePct);
    if (proof.aeAcceptanceRatePct !== null) addPct(k, "acceptance", proof.aeAcceptanceRatePct);
    if (proof.oppToCloseRatePct !== null) addPct(k, "conversion", proof.oppToCloseRatePct);
    if (proof.conversationToMeetingPct !== null) addPct(k, "conversion", proof.conversationToMeetingPct);
    if (proof.coldEmailReplyRatePct !== null) addPct(k, "conversion", proof.coldEmailReplyRatePct);
    if (proof.teamRank && /\bclub\b/i.test(proof.teamRank)) k.club = true;
    const header = buildScopeHeader(h, track, { mask: false }).text;
    texts.push(
      header,
      e.scopeHeader.segmentOrTerritory,
      e.scopeHeader.targetPersona,
      e.scopeHeader.dealSizeOrBookSummary,
      h.ae.rankOrClub,
      proof.teamRank,
      proof.rampSpeed,
      proof.inboundSla,
      proof.activityToMeetingRatio,
      proof.progressionNote
    );
    for (const b of e.bullets) texts.push(b.finalBullet);
  }
  texts.push(resume.targetHeadline, resume.executiveSummary, ...resume.skills, ...resume.certifications);
  for (const t of texts) if (t) harvest(k, t);
  k.texts = texts.join("\n");
  if (/\bclub\b/i.test(k.texts)) k.club = true;
  return k;
}

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.5, Math.abs(b) * 0.006);

/** Figure-by-figure consistency of `text` against the resume's exact figures. */
export function metricFindings(text: string, known: Known, roleId?: string): ParityFinding[] {
  const out: ParityFinding[] = [];
  const allPct = known.pct.get("any") ?? new Set<number>();
  const allMoney = known.money.get("any") ?? [];

  // ACV / deal-size bands must contain the exact resume ACV (or equal the custom band).
  const bandless = text
    .replace(BAND_RE, (m, a, as, b, bs) => {
      const lo = usd(a, as);
      const hi = usd(b, bs);
      const custom = known.bands.some((x) => close(x.min, lo) && close(x.max, hi));
      const contains = known.acvs.some((v) => v >= lo && v < hi + 1);
      if (!custom && !contains) {
        out.push({
          severity: known.acvs.length || known.bands.length ? "fail" : "warn",
          roleId,
          snippet: m,
          message: known.acvs.length || known.bands.length
            ? `Deal-size band ${m} does not contain your resume ACV (${known.acvs.map((v) => `$${Math.round(v / 1000)}K`).join(", ") || "custom band"}).`
            : `Deal-size band ${m} has no ACV on the resume to check against.`,
        });
      }
      return " ";
    })
    .replace(UNDER_OVER_RE, (m, a, as, b, bs) => {
      const v = a ? usd(a, as) : usd(b, bs);
      const ok = a ? known.acvs.some((x) => x < v) : known.acvs.some((x) => x >= v);
      if (!ok && known.acvs.length) out.push({ severity: "fail", roleId, snippet: m, message: `${m} contradicts your resume ACV.` });
      return " ";
    });

  for (const m of bandless.matchAll(PCT_RE)) {
    const v = Number(m[1]);
    const kind = kindAt(bandless, m.index ?? 0);
    const same = kind ? known.pct.get(kind) : undefined;
    if (same && same.size) {
      if ([...same].some((x) => close(x, v))) continue;
      const max = Math.max(...same);
      out.push({
        severity: "fail",
        roleId,
        snippet: m[0],
        message:
          v > max
            ? `${m[0]} (${kind}) is higher than any ${kind} figure on your resume (max ${max}%). Inflated metrics fail a side-by-side review.`
            : `${m[0]} (${kind}) does not match any ${kind} figure on your resume (${[...same].join("%, ")}%).`,
      });
    } else if (![...allPct].some((x) => close(x, v))) {
      out.push({ severity: "warn", roleId, snippet: m[0], message: `${m[0]} does not appear on your resume. Add it to the resume (with its KPI and period) or remove it.` });
    }
  }

  for (const fig of findMoneyFigures(bandless)) {
    const v = moneyValue(fig);
    if (v === null || allMoney.some((x) => close(x, v))) continue;
    const kind = kindAt(bandless, bandless.indexOf(fig));
    const same = kind ? known.money.get(kind) : undefined;
    if (same && same.length) {
      const max = Math.max(...same);
      out.push({
        severity: "fail",
        roleId,
        snippet: fig,
        message: v > max ? `${fig} (${kind}) is higher than any ${kind} figure on your resume. Inflated metrics fail a side-by-side review.` : `${fig} (${kind}) does not match your resume's ${kind} figures.`,
      });
    } else {
      out.push({ severity: "warn", roleId, snippet: fig, message: `${fig} does not appear on your resume.` });
    }
  }

  if (/president'?s club|presidents'? club|\bclub\b/i.test(text) && !known.club) {
    out.push({ severity: "warn", roleId, snippet: "Club", message: "LinkedIn mentions a Club / ranking that is not on your resume." });
  }
  const rank = /#\s?1\b|\btop\s+\d+\s?%/i.exec(text);
  if (rank && !new RegExp(rank[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(known.texts)) {
    out.push({ severity: "warn", roleId, snippet: rank[0], message: `"${rank[0]}" ranking is not on your resume.` });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------------------------

const TITLES: Record<ParityCheckId, string> = {
  title_parity: "Exact Job Title Parity",
  date_parity: "Exact Employment Date Parity (MM/YYYY)",
  metric_consistency: "Headline Metric & Attainment Consistency",
  confidentiality_leak: "Confidentiality Leak Check",
  honest_gap: "Honest-Gap / Zero-Fabrication Check",
};

function rollUp(findings: ParityFinding[], applicable = true): ParityStatus {
  if (!applicable) return "na";
  if (findings.some((f) => f.severity === "fail")) return "fail";
  if (findings.some((f) => f.severity === "warn")) return "warn";
  return "pass";
}

function check(id: ParityCheckId, findings: ParityFinding[], summary: string, applicable = true): ParityCheck {
  return { id, number: PARITY_CHECK_IDS.indexOf(id) + 1, title: TITLES[id], status: rollUp(findings, applicable), summary, findings };
}

function report(surface: ParityReport["surface"], checks: ParityCheck[]): ParityReport {
  const counts: Record<ParityStatus, number> = { pass: 0, warn: 0, fail: 0, na: 0 };
  for (const c of checks) counts[c.status]++;
  return { surface, checks, counts };
}

const roleLabel = (e: WorkExperienceEntry) => `${e.roleTitle} @ ${e.company}`;

function gapFindings(text: string, gaps: string[], context: GenerateContext, severity: "fail" | "warn", where: string): ParityFinding[] {
  const out: ParityFinding[] = [];
  for (const g of gaps) {
    const acr = context.terms.find((t) => t.term === g)?.acronym ?? "";
    if (mentions(text, g, acr)) {
      out.push({
        severity,
        snippet: g,
        message: `${where} mentions "${g}", a target requirement with no evidence on your resume. Honest gaps are never presented as candidate skills — add real proof to the resume first.`,
      });
    }
  }
  return out;
}

/** Parity of the resume against the GENERATED LinkedIn copy. */
export function auditGenerated(resume: ResumeData, draft: LinkedInDraft, maskCurrentRoles: boolean, context: GenerateContext): ParityReport {
  const titles: ParityFinding[] = [];
  const dates: ParityFinding[] = [];
  for (const e of resume.workExperience) {
    const x = draft.experience.find((y) => y.roleId === e.id);
    if (!x) {
      titles.push({ severity: "fail", roleId: e.id, message: `${roleLabel(e)} is missing from the generated Experience section.` });
      continue;
    }
    const t = compareTitles(e.roleTitle, x.roleTitle);
    if (t.status !== "pass") titles.push({ severity: t.status === "fail" ? "fail" : "warn", roleId: e.id, message: t.message });
    if (!sameCompany(e.company, x.company)) titles.push({ severity: "fail", roleId: e.id, message: `Company mismatch for ${roleLabel(e)}.` });
    const d = compareDates(e.startDate, e.endDate, x.startDate, x.endDate);
    if (d.status !== "pass") dates.push({ severity: d.status === "fail" ? "fail" : "warn", roleId: e.id, message: d.message });
  }

  const known = knownFigures(resume);
  const metrics: ParityFinding[] = [];
  for (const s of publicSurfaces(draft)) metrics.push(...metricFindings(s.text, known, s.roleId));

  const anyMasked = resume.workExperience.some((e) => isRoleMasked(e, maskCurrentRoles));
  const leaks: ParityFinding[] = [];
  if (anyMasked) {
    for (const s of publicSurfaces(draft)) {
      const role = s.roleId ? resume.workExperience.find((e) => e.id === s.roleId) : undefined;
      if (role && !isRoleMasked(role, maskCurrentRoles)) continue;
      const band = role ? roleCustomAcvBand(role.scopeHeader, roleTrackFor(resume, role)) : null;
      for (const f of publicLeaks(s.text, resume, band)) {
        leaks.push({ severity: "fail", roleId: s.roleId, snippet: f, message: `Raw figure ${f} in masked ${s.field}${role ? ` (${roleLabel(role)})` : ""}.` });
      }
    }
  }

  const honest: ParityFinding[] = [];
  const pub = publicSurfaces(draft);
  for (const s of pub) {
    honest.push(...gapFindings(s.text, context.gaps, context, "fail", `Generated ${s.field}`));
    const star = findStarNarrative(s.text);
    if (star) honest.push({ severity: "fail", roleId: s.roleId, snippet: star, message: `Generated ${s.field} contains STAR prose ("${star}"). STAR belongs in Step 9 interview prep only.` });
  }
  const pinnedGap = draft.pinnedSkills.filter((p) => context.gaps.some((g) => g.toLowerCase() === p.skill.toLowerCase()));
  for (const p of pinnedGap) honest.push({ severity: "fail", snippet: p.skill, message: `Pinned skill "${p.skill}" is a JD-only requirement.` });

  return report("generated", [
    check("title_parity", titles, titles.length ? "Generated titles differ from the resume." : "Every generated title and company is exactly the resume's.", resume.workExperience.length > 0),
    check("date_parity", dates, dates.length ? "Generated dates differ from the resume." : "Every generated start/end date equals the resume's MM/YYYY dates.", resume.workExperience.length > 0),
    check("metric_consistency", metrics, metrics.length ? "Some generated figures do not match the resume." : "Every percentage, $ figure and deal-size band in the generated copy matches an exact resume figure."),
    check(
      "confidentiality_leak",
      leaks,
      anyMasked
        ? leaks.length
          ? "Raw figures found in masked public copy."
          : "Zero raw internal dollar figures in the Headline, About, Pinned Skills or masked Experience entries."
        : "Confidentiality Mode is off and no role is masked — nothing to withhold.",
      anyMasked
    ),
    check(
      "honest_gap",
      honest,
      honest.length
        ? "Generated copy includes unverified or STAR content."
        : context.gaps.length
          ? `None of the ${context.gaps.length} honest gap${context.gaps.length === 1 ? "" : "s"} appear in public copy; no STAR prose. Private interview notes never leave your browser.`
          : "No STAR prose in public copy. Private interview notes never leave your browser."
    ),
  ]);
}

export interface LiveMatch {
  role: WorkExperienceEntry;
  entry: LiveEntry | null;
}

function titleSimilarity(a: string, b: string): number {
  const x = new Set(expandTitle(a));
  const y = new Set(expandTitle(b));
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const w of x) if (y.has(w)) inter++;
  return inter / new Set([...x, ...y]).size;
}

export function matchLiveEntries(resume: ResumeData, entries: LiveEntry[]): LiveMatch[] {
  const pairs: Array<{ r: number; l: number; score: number }> = [];
  resume.workExperience.forEach((e, r) =>
    entries.forEach((x, l) => {
      const company = sameCompany(e.company, x.company) ? 2 : 0;
      const title = titleSimilarity(e.roleTitle, x.title);
      const date = e.startDate === x.startDate ? 0.5 : 0;
      const score = company + title + date;
      if (company || title >= 0.5) pairs.push({ r, l, score });
    })
  );
  pairs.sort((a, b) => b.score - a.score);
  const usedR = new Set<number>();
  const usedL = new Set<number>();
  const byRole = new Map<number, number>();
  for (const p of pairs) {
    if (usedR.has(p.r) || usedL.has(p.l)) continue;
    usedR.add(p.r);
    usedL.add(p.l);
    byRole.set(p.r, p.l);
  }
  return resume.workExperience.map((role, r) => ({ role, entry: byRole.has(r) ? entries[byRole.get(r)!] : null }));
}

/** Parity of the resume against the candidate's pasted LIVE LinkedIn text. */
export function auditLive(
  resume: ResumeData,
  liveText: string,
  maskCurrentRoles: boolean,
  context: GenerateContext
): { report: ParityReport; entries: LiveEntry[]; matches: LiveMatch[] } {
  const entries = parseLiveLinkedIn(liveText, resume);
  const matches = matchLiveEntries(resume, entries);
  const lines = liveText.split(/\r?\n/);

  const titles: ParityFinding[] = [];
  const dates: ParityFinding[] = [];
  for (const { role, entry } of matches) {
    if (!entry) {
      const msg = `${roleLabel(role)} (${role.startDate} – ${role.endDate}) was not found in the pasted LinkedIn text.`;
      titles.push({ severity: "warn", roleId: role.id, message: `${msg} Add it to LinkedIn or check the paste.` });
      dates.push({ severity: "warn", roleId: role.id, message: msg });
      continue;
    }
    const t = compareTitles(role.roleTitle, entry.title);
    if (t.status !== "pass") titles.push({ severity: t.status === "fail" ? "fail" : "warn", roleId: role.id, snippet: entry.title, message: `${role.company}: ${t.message}` });
    if (entry.company && !sameCompany(role.company, entry.company)) {
      titles.push({ severity: "warn", roleId: role.id, snippet: entry.company, message: `Company on LinkedIn ("${entry.company}") differs from the resume ("${role.company}").` });
    }
    const d = compareDates(role.startDate, role.endDate, entry.startDate, entry.endDate);
    if (d.status !== "pass") dates.push({ severity: d.status === "fail" ? "fail" : "warn", roleId: role.id, message: `${roleLabel(role)}: ${d.message}` });
  }
  const unmatched = entries.filter((x) => !matches.some((m) => m.entry === x));
  for (const x of unmatched) {
    titles.push({ severity: "info", snippet: x.title, message: `LinkedIn lists "${x.title}${x.company ? ` @ ${x.company}` : ""}" (${x.startDate} – ${x.endDate}), which is not on this resume. That is fine if intentional.` });
  }

  // Region of every line: the matched role it belongs to, or document-level.
  const owner: Array<WorkExperienceEntry | null> = lines.map(() => null);
  for (const m of matches) if (m.entry) for (let i = m.entry.lineFrom; i < m.entry.lineTo; i++) owner[i] = m.role;
  const regionText = (pred: (o: WorkExperienceEntry | null) => boolean) => lines.filter((_, i) => pred(owner[i])).join("\n");

  const known = knownFigures(resume);
  const metrics: ParityFinding[] = [];
  for (const m of matches) {
    if (!m.entry) continue;
    metrics.push(...metricFindings(regionText((o) => o === m.role), known, m.role.id).map((f) => ({ ...f, message: `${roleLabel(m.role)}: ${f.message}` })));
  }
  metrics.push(...metricFindings(regionText((o) => o === null), known).map((f) => ({ ...f, message: `Headline/About: ${f.message}` })));

  const anyMasked = resume.workExperience.some((e) => isRoleMasked(e, maskCurrentRoles));
  const leaks: ParityFinding[] = [];
  if (anyMasked) {
    const masked = (o: WorkExperienceEntry | null) => o === null || isRoleMasked(o, maskCurrentRoles);
    lines.forEach((l, i) => {
      if (!masked(owner[i]) || !l.trim()) return;
      const role = owner[i];
      const band = role ? roleCustomAcvBand(role.scopeHeader, roleTrackFor(resume, role)) : null;
      for (const f of publicLeaks(l, resume, band)) {
        leaks.push({
          severity: "fail",
          roleId: role?.id,
          snippet: f,
          message: `${role ? roleLabel(role) : "Headline/About/other sections"}: your live profile shows ${f} while Confidentiality Mode is on for ${role ? "this role" : "your current role"}. Replace it with a percentage or deal-size band.`,
        });
      }
    });
  }

  const honest: ParityFinding[] = [...gapFindings(liveText, context.gaps, context, "warn", "Your live LinkedIn")];
  const star = findStarNarrative(liveText);
  if (star) honest.push({ severity: "warn", snippet: star, message: `Your live LinkedIn contains STAR-style storytelling ("${star}"). Keep STAR for interviews; use XYZ/CAR highlights on LinkedIn.` });

  const parsed = entries.length > 0;
  return {
    entries,
    matches,
    report: report("live", [
      check("title_parity", titles, parsed ? (titles.some((f) => f.severity !== "info") ? "Some live titles differ from the resume." : "Every resume title matches your live LinkedIn exactly.") : "No experience entries with dates could be read from the pasted text.", parsed),
      check("date_parity", dates, parsed ? (dates.length ? "Some live dates differ from the resume." : "Every resume date range matches your live LinkedIn.") : "No dated experience entries found in the pasted text.", parsed),
      check("metric_consistency", metrics, metrics.length ? "Some live figures are inflated, contradict, or are missing from the resume." : "Every figure on your live LinkedIn matches an exact resume figure."),
      check("confidentiality_leak", leaks, anyMasked ? (leaks.length ? "Raw dollar figures appear in masked parts of your live profile." : "No raw dollar figures in masked parts of your live profile.") : "Confidentiality Mode is off and no role is masked.", anyMasked),
      check("honest_gap", honest, honest.length ? "Your live LinkedIn claims things the resume does not support." : "No JD-only requirements or STAR storytelling found on your live LinkedIn."),
    ]),
  };
}

/** Side-by-side Recruiter View rows: resume vs generated LinkedIn vs (optional) live LinkedIn. */
export function recruiterView(
  resume: ResumeData,
  draft: LinkedInDraft,
  matches: LiveMatch[] | null,
  resumeMaskCurrentRoles: boolean
): RecruiterViewRow[] {
  return resume.workExperience.map((e) => {
    const x = draft.experience.find((y) => y.roleId === e.id);
    const live = matches?.find((m) => m.role.id === e.id)?.entry ?? null;
    const gen = x ? compareDates(e.startDate, e.endDate, x.startDate, x.endDate).status : "fail";
    return {
      roleId: e.id,
      resume: {
        title: e.roleTitle,
        company: e.company,
        startDate: e.startDate,
        endDate: e.endDate,
        scopeHeader: buildScopeHeader(e.scopeHeader, roleTrackFor(resume, e), { mask: isRoleMasked(e, resumeMaskCurrentRoles) }).text,
      },
      linkedin: {
        title: x?.roleTitle ?? "",
        company: x?.company ?? "",
        startDate: x?.startDate ?? "",
        endDate: x?.endDate ?? "",
        opening: x?.opening ?? "",
      },
      live: live ? { title: live.title, company: live.company, startDate: live.startDate, endDate: live.endDate } : null,
      titleStatus: x ? compareTitles(e.roleTitle, x.roleTitle).status : "fail",
      dateStatus: gen,
      liveTitleStatus: matches ? (live ? compareTitles(e.roleTitle, live.title).status : "warn") : null,
      liveDateStatus: matches ? (live ? compareDates(e.startDate, e.endDate, live.startDate, live.endDate).status : "warn") : null,
    };
  });
}

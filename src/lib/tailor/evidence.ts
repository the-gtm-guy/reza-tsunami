/**
 * Gate 1. A confirmedWin is a human attestation for ONE bullet, not permission to
 * fill its holes from the rest of the resume. The scorecard corroborates quantities;
 * it never supplies an outcome, action, tool association, or causal link. Unknown
 * quantitative phrasing fails closed. verifyClaim enumerates the same language as
 * the generator against the CURRENT source; it never scores word/token similarity.
 */
import {
  AE_METHODOLOGIES, AE_TOOLS, CS_SCALABLE_SYSTEMS, CS_TOOLS, SDR_STACK_TAGS,
  ENABLEMENT_PROGRAMS, NEW_TRACK_TOOLS, REVOPS_REMIT, SALES_OPS_REMIT, SDM_PROGRAMS,
  enablementOf, revopsOf, salesOpsOf, sdmOf,
  type ResumeBullet, type ResumeData, type RoleTrack, type ScopeHeader,
} from "../schema/resumeSchema.ts";
import { scorecardTagsFor } from "../resume/roleTracks.ts";
import { selectedToolsOf } from "../resume/roleTools.ts";
import { TOOL_NAMES, companyOwnsTool, detectTools, findCatalogTool, mentionsTool, normalizeToolName } from "../resume/toolCatalog.ts";
import { preflightForTailoring } from "../export/preflight.ts";
import { isRoleMasked } from "../resume/mask.ts";
import { cadenceWord, findDuplicateQuotaPeriods, isCompleteQuotaPeriod, quotaPeriodKey, quotaPeriodText } from "../resume/quotaPeriods.ts";
import { aePeriodKey, aePeriodText, hasAePeriodYear } from "../resume/aePeriods.ts";
import { proofMetricsOf } from "../resume/stakeholders.ts";
import { findMaskLeakFigures } from "../resume/moneyFigures.ts";
import { findStarNarrative, findUnresolvedPlaceholders } from "../resume/bulletChecks.ts";

type Win = NonNullable<ResumeBullet["confirmedWin"]>;
export interface EvidenceChoice {
  text: string;
  framework: "XYZ" | "CAR";
  coreKpi: string | null;
  tools: string[];
  category: Win["category"];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const or = (ss: string[]) => `(?:${ss.map(escape).join("|")})`;
const flat = (s: string) => s.trim().replace(/ +/g, " ");
const clause = (s: string) => flat(s).replace(/\.$/, "");
const lc = (s: string) => s.toLowerCase();
const single = <T>(xs: T[]) => xs.length === 1 ? xs[0] : undefined;
const hiddenOrControl = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const bad = (s: string) => s.length > 600 || hiddenOrControl.test(s) ||
  findUnresolvedPlaceholders(s).length > 0 || !!findStarNarrative(s);
// Numbers expressed in words must not turn into an uncorroborated "qualitative" win.
const numeric = (s: string) => /[\p{N}\p{Sc}%‰]|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|double[d]?|triple[d]?|twice|half|halved|percent(?:age)?|threefold|twofold|(?:ranked|finished|placed) (?:first|second|third)|(?:first|second|third) place|top[- ]ranked)\b/iu
  .test(s.replace(/\bB2(?:B2C|B|C)\b/g, "")) || findMaskLeakFigures(s).length > 0;

/** No formatting/rounding before comparison. The compact dollar spellings are
 * decimal-point shifts of the stored decimal string, NOT toFixed() approximations. */
function numbers(value: number): string[] {
  const s = String(value);
  if (!Number.isFinite(value) || /e/i.test(s)) return [];
  const [whole, fraction] = s.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (fraction ? `.${fraction}` : "");
  return [...new Set([s, grouped])];
}
function dollars(value: number): string[] {
  const forms = numbers(value);
  if (!forms.length || value < 0) return [];
  const [i, f = ""] = forms[0].split(".");
  for (const [places, unit] of [[3, "K"], [6, "M"], [9, "B"]] as const) {
    if (i.length <= places) continue;
    const fraction = (i.slice(-places) + f).replace(/0+$/, "");
    forms.push(`${i.slice(0, -places)}${fraction ? `.${fraction}` : ""}${unit}`);
  }
  return forms.flatMap(x => [`$${x}`, `USD ${x}`, `${x} USD`]);
}

function duplicatesOf(items: string[]): Set<string> {
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const item of items) { if (seen.has(item)) duplicates.add(item); seen.add(item); }
  return duplicates;
}

interface Atom {
  kind: string;
  period: string;
  regex: RegExp;
  quantities: string[];
  caseSensitiveQuantity: boolean;
  domainLabel?: string;
  subjects?: string[];
  money: boolean;
}
interface Match { atom: Atom; text: string }
/** Finite anchored grammar per active field. No regex or connector comes from user text. */
function inventory(scope: ScopeHeader, track: RoleTrack): Atom[] {
  const atoms: Atom[] = [];
  const neutral = "(?:Achieved|Attained|Delivered|Maintained|Reached|Recorded|Sustained|Held|Posted)";
  const change = "(?:Raised|Increased|Lifted|Grew|Improved|Reduced|Cut|Lowered|Shortened|Brought)";
  function add(kind: string, quantities: string[], labels: string[], period = "", extra: string[] = [], money = false) {
    if (!quantities.length || !labels.length || period.length > 60 || labels.some(s => !s || s.length > 100)) return;
    // Each form identifies exactly one metric. "by N%" is NOT an alias for "to N%".
    const q = or(quantities), l = or(labels), p = escape(period);
    const level = [`Q L`, `L: Q`, `L Q`, `L at Q`, `L of Q`, `${neutral} Q L`, `${neutral} L of Q`, `${neutral} L at Q`, `${change} L to Q`];
    let forms = period
      ? level.flatMap(f => [`${f} in P`, `${f} for P`, `${f} \\(P\\)`, `P: ${f}`, `P ${f}`, f.replace(/\bL\b/, "P L")])
      : level;
    forms = [...forms, ...extra];
    // Replace template markers in one pass; never reinterpret an inserted label/period.
    const regex = new RegExp(`^(?:${forms.map(f => f.replace(/\b[QLP]\b/g, tag => ({ Q:q, L:l, P:p })[tag as "Q"|"L"|"P"])).join("|")})$`, "iu");
    atoms.push({ kind, regex, quantities, period, money, caseSensitiveQuantity: track === "GENERAL",
      subjects: labels, domainLabel: track === "GENERAL" ? labels[0] : undefined });
  }
  const pct = (n: number | null) => n === null ? [] : numbers(n).map(x => x + "%");
  const usd = (n: number | null) => n === null ? [] : dollars(n);
  if (track === "SDR_BDR") {
    const s = scope.sdr;
    const p = s.attainmentPeriodLabel || (s.attainmentCadence === "ANNUAL" ? "Annual" : "Quarterly");
    const quota = `${s.quotaMetric || "SQO/Meeting"} quota`;
    add("sdr-quota", pct(s.sqoOrMeetingAttainmentPct), [quota, `${quota} attainment`], p,
      ["Q of P L", `${neutral} Q of P L`, `${neutral} Q of L in P`, "Q of L in P"]);
    const window = s.pipelineWindowLabel;
    add("pipeline", usd(s.pipelineSourcedUsd), ["qualified pipeline sourced", "pipeline sourced", "sourced pipeline"], window,
      window ? ["Sourced Q in P (?:qualified )?pipeline", "Sourced Q in (?:qualified )?pipeline in P", "Sourced Q (?:in )?(?:qualified )?pipeline \\(P\\)"]
        : ["Sourced Q in (?:qualified )?pipeline", "Sourced Q (?:qualified )?pipeline"], true);
    // Multi-period history. EACH row is one atom whose period is "<label> <year>": attainment and
    // pipeline are bound to that exact period text, so Q3 2025's 134% can never verify as Q1 2025,
    // as 2024, or as a period-less claim. A (year, label) listed twice is ambiguous: neither row verifies.
    const rows = (s.quotaPeriods ?? []).filter(isCompleteQuotaPeriod);
    const dupes = new Set(findDuplicateQuotaPeriods(rows).map((d) => d.key));
    // Quota cadence is a different fact from the period label. Only the cadence the candidate set
    // to Monthly adds a wording ("monthly quota"); a Monthly quota is never described as quarterly.
    const cadenceLabels = s.attainmentCadence === "MONTHLY" ? [`${lc(cadenceWord(s.attainmentCadence))} quota`, `${lc(cadenceWord(s.attainmentCadence))} quota attainment`] : [];
    for (const row of rows) {
      if (dupes.has(quotaPeriodKey(row))) continue;
      const period = quotaPeriodText(row);
      add("quota-period", pct(row.attainmentPct), [quota, `${quota} attainment`, ...cadenceLabels], period,
        ["Q of P L", `${neutral} Q of P L`, `${neutral} Q of L in P`, "Q of L in P"]);
      add("pipeline-period", usd(row.pipelineSourced), ["qualified pipeline sourced", "pipeline sourced", "sourced pipeline"], period,
        ["Sourced Q in P (?:qualified )?pipeline", "Sourced Q in (?:qualified )?pipeline in P", "Sourced Q (?:in )?(?:qualified )?pipeline \\(P\\)"], true);
    }
  } else if (track === "ACCOUNT_EXECUTIVE") {
    const ae = scope.ae;
    // Each row is bound to its period text: "FY25" for a full year (as before), "Q3 2026" for a quarter
    // or half. A (year, period) listed twice is ambiguous, so neither row verifies; a quarter without a
    // year has no period to bind to and never verifies.
    const periods = ae.multiYearAttainment.map(y => aePeriodKey(y));
    const duplicate = duplicatesOf(periods);
    for (const y of ae.multiYearAttainment) {
      const p = aePeriodText(y);
      if (!y.fiscalYear.trim() || !hasAePeriodYear(y) || duplicate.has(aePeriodKey(y))) continue;
      // A missing percentage stays missing. Reject internally contradictory row data;
      // allow the explicitly entered figure to have been rounded or truncated to its precision.
      if (y.closedAmount !== null && y.quotaAmount !== null && y.attainmentPct !== null) {
        const places = (String(y.attainmentPct).split(".")[1] ?? "").length;
        const ratio = y.closedAmount / y.quotaAmount * 100;
        const scale = 10 ** places;
        if (!Number.isFinite(ratio) || (Math.round(ratio * scale) / scale !== y.attainmentPct &&
          Math.trunc((ratio + Number.EPSILON * ratio) * scale) / scale !== y.attainmentPct)) continue;
      }
      add("attainment", pct(y.attainmentPct), ["quota attainment", "quota", "attainment"], p,
        ["Q of P quota", `${neutral} Q of P quota`, `${neutral} Q of quota in P`, "Q of quota in P", "P quota: Q", "P quota attainment: Q"]);
      add("closed", usd(y.closedAmount), ["closed revenue", "closed-won revenue", "revenue closed"], p,
        ["Closed Q (?:in |for )P", "Closed Q (?:in )?(?:closed-won )?revenue in P", "P: closed Q"], true);
      add("quota-amount", usd(y.quotaAmount), ["quota", "quota amount"], p, [], true);
      if (y.closedAmount !== null && y.quotaAmount !== null && y.attainmentPct !== null) {
        const c = usd(y.closedAmount), q = usd(y.quotaAmount), a = pct(y.attainmentPct);
        if (!c.length || !q.length || !a.length) continue;
        atoms.push({ kind: "fiscal-row", period:p, money:true, caseSensitiveQuantity:false,
          quantities: [...c, ...q, ...a],
          regex:new RegExp(`^Closed ${or(c)} against (?:a )?${or(q)} quota \\(${or(a)}\\) in ${escape(p)}$`, "iu") });
      }
    }
    add("win-rate", pct(ae.winRate), ["win rate"]);
    add("acv", usd(ae.acv), ["ACV"], "", [], true);
    if (/^\d+(?:\.\d+)?[- ](?:mo|months?|days?|weeks?)$/i.test(ae.salesCycleLength)) {
      add("cycle", [ae.salesCycleLength], ["sales cycle", "cycle length", "sales cycle length"]);
    }
  } else if (track === "CUSTOMER_SUCCESS") {
    const s = scope.cs;
    add("nrr", pct(s.nrrPct), ["NRR", "net revenue retention", "net dollar retention"]);
    add("grr", pct(s.grrPct), ["GRR", "gross revenue retention", "gross dollar retention"]);
    add("churn", pct(s.logoChurnPct), ["logo churn", "logo churn rate"]);
    add("expansion", usd(s.expansionArr), ["expansion ARR"], "", ["Generated Q in expansion ARR"], true);
    add("book", usd(s.bookSizeArr), ["book ARR", "ARR book"], "", ["Managed (?:a )?Q ARR book"], true);
    add("accounts", s.accountCount === null ? [] : numbers(s.accountCount), [s.accountCount === 1 ? "account" : "accounts"], "", ["Managed Q L"]);
  } else if (track === "SALES_DEVELOPMENT_MANAGER") {
    // Team-level measures only. An individual SDR quota is never inferred for a manager.
    const s = sdmOf(scope);
    add("team-attainment", pct(s.teamQuotaAttainmentPct), ["team quota attainment", "team quota", "team attainment"], "",
      ["Led (?:the )?team to Q (?:of )?team quota", "Drove (?:the )?team to Q (?:of )?team quota"]);
    add("reps-at-quota", pct(s.pctRepsAtQuota), ["of reps at quota", "of reps hitting quota", "of the team at quota"]);
    add("team-pipeline", usd(s.teamPipelineSourced), ["team pipeline sourced", "team-sourced pipeline"], "",
      ["Sourced Q in team pipeline", "Team sourced Q in (?:qualified )?pipeline"], true);
    add("sqo-conversion", pct(s.sqoConversionRate), ["SQO conversion", "SQO conversion rate", "meeting-to-SQO conversion"]);
    if (/^\d+(?:\.\d+)?[- ](?:days?|weeks?|months?)$/i.test(s.avgRampTime)) {
      add("ramp", [s.avgRampTime], ["average ramp", "average ramp time", "avg ramp", "ramp time"]);
    }
    add("team-size", s.teamSize === null ? [] : numbers(s.teamSize), [s.teamSize === 1 ? "rep" : "reps"], "",
      ["Managed Q L", "Led Q L", "Managed a team of Q L", "Led a team of Q L"]);
    // Quarter-by-quarter team attainment. EACH row is one atom whose period is "<label> <year>":
    // attainment and team pipeline are bound to that exact period text, so Q3 2026's 118% can never
    // verify as Q1 2026, FY 2026 or another year. A (year, label) listed twice verifies neither row.
    const rows = (s.quotaPeriods ?? []).filter(isCompleteQuotaPeriod);
    const dupes = new Set(findDuplicateQuotaPeriods(rows).map((d) => d.key));
    for (const row of rows) {
      if (dupes.has(quotaPeriodKey(row))) continue;
      const period = quotaPeriodText(row), P = escape(period);
      add("team-attainment-period", pct(row.attainmentPct), ["team quota attainment", "team quota", "team attainment"], period,
        [`Led (?:the )?team to Q (?:of )?team quota (?:in|for) ${P}`, `Drove (?:the )?team to Q (?:of )?team quota (?:in|for) ${P}`,
          `${P}: led (?:the )?team to Q (?:of )?team quota`]);
      add("team-pipeline-period", usd(row.pipelineSourced), ["team pipeline sourced", "team-sourced pipeline"], period,
        [`Sourced Q in team pipeline (?:in|for) ${P}`, `Team sourced Q in (?:qualified )?pipeline (?:in|for) ${P}`, `${P}: sourced Q in team pipeline`], true);
    }
  } else if (track === "SALES_ENABLEMENT") {
    const s = enablementOf(scope);
    add("adoption", pct(s.adoptionOrCertificationPct),
      ["certification", "certification rate", "adoption", "adoption rate", "methodology adoption"]);
  } else if (track === "REVOPS") {
    add("forecast-accuracy", pct(revopsOf(scope).forecastAccuracyPct), ["forecast accuracy"]);
  } else if (track === "SALES_OPS_MANAGEMENT") {
    const s = salesOpsOf(scope);
    add("forecast-accuracy", pct(s.forecastAccuracyPct), ["forecast accuracy"]);
    if (/^\d+(?:\.\d+)?[- ](?:hours?|days?|business days?)$/i.test(s.dealDeskSlaTurnaround)) {
      add("deal-desk-sla", [s.dealDeskSlaTurnaround], ["Deal Desk SLA", "Deal Desk turnaround", "deal desk SLA"]);
    }
  } else {
    const rows = scope.general.kpis;
    const keys = rows.map(r => JSON.stringify([lc(r.label), r.unit, lc(r.period)]));
    const duplicates = duplicatesOf(keys);
    rows.forEach((r, i) => {
      if (r.value === null || !r.label || !r.unit || duplicates.has(keys[i])) return;
      const q = numbers(r.value).map(x => x + (r.unit === "%" || r.unit === "x" ? "" : " ") + r.unit);
      add("domain", q, [r.label], r.period, [], /\p{Sc}|\b(?:USD|EUR|GBP|CAD|dollars?|revenue|quota|ARR|ACV|budget|pipeline)\b/iu.test(r.label + " " + r.unit));
    });
  }

  // Role-scoped Stakeholder Proof Metrics: verified ONLY on the role where they were entered.
  if (track !== "GENERAL") {
    const p = proofMetricsOf(scope);
    add(
      "closed-arr-influenced",
      usd(p.closedWonArrInfluencedUsd),
      ["closed-won ARR influenced", "ARR influenced", "closed-won revenue influenced"],
      "",
      [
        "Influenced Q in closed-won ARR",
        "Influenced Q (?:in )?closed-won revenue",
        "Drove Q in closed-won ARR influenced",
      ],
      true
    );
    if (track !== "ACCOUNT_EXECUTIVE" || scope.ae.acv === null) {
      add("avg-acv", usd(p.avgAcvUsd), ["ACV", "average ACV", "average deal size"], "", [], true);
    }
    if (p.qualifiedMeetingsPerMonth !== null) {
      const mLabel =
        p.qualifiedMeetingsPerMonth === 1
          ? ["qualified meeting per month", "qualified meeting/month", "meeting per month"]
          : ["qualified meetings per month", "qualified meetings/month", "meetings per month"];
      add("meetings-per-month", numbers(p.qualifiedMeetingsPerMonth), mLabel, "", [
        "Booked Q L",
        "Scheduled Q L",
        "Averaged Q L",
        "Held Q L",
      ]);
    }
    add("show-rate", pct(p.showRatePct), ["show rate", "meeting show rate", "meetings-held rate"], "", ["L to Q"]);
    add(
      "ae-acceptance",
      pct(p.aeAcceptanceRatePct),
      ["AE acceptance rate", "AE acceptance", "SAO acceptance rate"],
      "",
      ["L to Q"]
    );
    add(
      "opp-to-close",
      pct(p.oppToCloseRatePct),
      ["opportunity-to-close rate", "opp-to-close rate", "opportunity-to-close conversion"],
      "",
      ["L to Q"]
    );
    add(
      "conv-to-meeting",
      pct(p.conversationToMeetingPct),
      ["conversation-to-meeting rate", "conversation-to-meeting conversion", "connect-to-meeting rate"],
      "",
      ["L to Q"]
    );
    add(
      "reply-rate",
      pct(p.coldEmailReplyRatePct),
      ["cold email reply rate", "outbound email reply rate", "email reply rate"],
      "",
      ["L to Q"]
    );
    if (p.teamRank && !bad(p.teamRank)) {
      add(
        "team-rank",
        [p.teamRank],
        ["team rank", "team ranking", "floor rank"],
        "",
        ["Ranked Q", "Finished Q", "Placed Q"],
        findMaskLeakFigures(p.teamRank).length > 0
      );
    }
    if (p.activityToMeetingRatio && !bad(p.activityToMeetingRatio)) {
      add(
        "activity-ratio",
        [p.activityToMeetingRatio],
        ["activity-to-meeting ratio", "conversion ratio"],
        "",
        ["Averaged Q", "Maintained Q", "Held Q"],
        findMaskLeakFigures(p.activityToMeetingRatio).length > 0
      );
    }
    if (p.rampSpeed && !bad(p.rampSpeed)) {
      add(
        "ramp-speed",
        [p.rampSpeed],
        ["ramp speed", "ramp"],
        "",
        ["Completed ramp: Q", "Q"],
        findMaskLeakFigures(p.rampSpeed).length > 0
      );
    }
    if (p.inboundSla && !bad(p.inboundSla)) {
      add(
        "inbound-sla",
        [p.inboundSla],
        ["inbound SLA", "speed-to-lead SLA"],
        "",
        ["Maintained Q", "Held Q", "Sustained Q"],
        findMaskLeakFigures(p.inboundSla).length > 0
      );
    }
    if (p.progressionNote && !bad(p.progressionNote)) {
      add(
        "progression",
        [p.progressionNote],
        ["career progression", "progression"],
        "",
        ["Q", "Earned promotion: Q"],
        findMaskLeakFigures(p.progressionNote).length > 0
      );
    }
  }
  return atoms;
}

function readAtoms(text: string, all: Atom[], remaining = 4): Match[] | null {
  if (!remaining) return null;
  const exactDomainLabel = (a: Atom) => {
    if (!a.domainLabel) return true;
    const label = a.domainLabel;
    // Natural initial capitalization is harmless; eGFR vs EGFR or pH vs PH is not.
    const alternatives = /^[A-Za-z][a-z]+(?: |$)/.test(label)
      ? [label, label[0].toUpperCase() + label.slice(1), label[0].toLowerCase() + label.slice(1)] : [label];
    return Array.from(text.matchAll(new RegExp(escape(label), "giu"))).every(m => alternatives.includes(m[0]));
  };
  const atom = single(all.filter(a => a.regex.test(text) && exactDomainLabel(a) &&
    (!a.caseSensitiveQuantity || Array.from(text.matchAll(new RegExp(or(a.quantities), "giu")))
      .every(m => a.quantities.includes(m[0])))));
  if (atom) return [{ atom, text }];
  // Preserve pairs and qualifiers as a whole. Separators are never dropped or permuted.
  for (const sep of text.matchAll(/ and | across |; /gi)) {
    const left = readAtoms(text.slice(0, sep.index), all, 1);
    if (!left) continue;
    const right = readAtoms(text.slice(sep.index! + sep[0].length), all, remaining - 1);
    // "across" introduces confirmed CS book scope, never another rate/year/amount.
    if (right && (sep[0].toLowerCase() !== " across " || ["accounts", "book"].includes(right[0].atom.kind))) {
      return [...left, ...right];
    }
  }
  return null;
}

function coherent(ms: Match[], track: RoleTrack, atoms: Atom[]): boolean {
  const kinds = new Set(ms.map(m => m.atom.kind));
  if (kinds.size !== ms.length) return false; // don't flatten several years or turn them into a trend
  if (track === "CUSTOMER_SUCCESS" && kinds.has("nrr") && !kinds.has("grr")) return false;
  if (kinds.has("grr") && !kinds.has("nrr") && atoms.some(a => a.kind === "nrr")) return false;
  if (track === "ACCOUNT_EXECUTIVE" && new Set(ms.map(m => m.atom.period).filter(Boolean)).size > 1) return false;
  // SDR period rows: one clause may state figures for ONE period only (no Q1 + Q3 blending, no trend).
  if ((track === "SDR_BDR" || track === "SALES_DEVELOPMENT_MANAGER") &&
    new Set(ms.filter(m => m.atom.kind.endsWith("-period")).map(m => m.atom.period)).size > 1) return false;
  return true;
}

/** Numeric evidence must be an entire measured outcome, not a matching number
 * somewhere in a longer sentence. Separated input (e.g. 'Cut cycle time' + '11 days')
 * must ALSO parse as an entire, label-bound measured clause before it can be shown. */
function measurement(outcome: string, kpi: string, atoms: Atom[], track: RoleTrack) {
  if (!kpi) return null;
  for (const text of [outcome, `${outcome} ${kpi}`, `${outcome} to ${kpi}`, `${outcome}: ${kpi}`]) {
    const ms = readAtoms(text, atoms);
    if (!ms || !coherent(ms, track, atoms)) continue;
    // Anchor to an actual amount in its own parsed clause. A fiscal year, a digit
    // substring (2% of 112%), or an incidental action count is not a core KPI span.
    const span = new RegExp(`(?<![\\p{L}\\p{N}.,$+-])${escape(kpi)}(?![\\p{L}\\p{N}%])`, "iu").exec(text);
    if (!span || (track === "GENERAL" && span[0] !== kpi)) continue;
    if (!ms.some(({atom, text: part}) => atom.quantities.some(q => {
      const at = text.indexOf(part), qre = new RegExp(`(?<![\\p{N}.,$+-])${escape(q)}(?![\\p{N}.,%])`, atom.caseSensitiveQuantity ? "u" : "iu");
      const v = qre.exec(part);
      return v && span.index <= at + v.index && at + v.index + v[0].length <= span.index + span[0].length;
    }))) continue;
    return { text, coreKpi: span[0], matches: ms };
  }
  // Also accept the editor's two *complete* fields, e.g. "Reduced cycle time" +
  // "cycle time: 11 days". The outcome subject must name that same metric, not
  // a different outcome measured in coincidentally identical units.
  const facts = readAtoms(kpi, atoms);
  if (facts && coherent(facts, track, atoms) && !numeric(outcome) && facts.every(m =>
    [...(m.atom.subjects ?? []), ...m.atom.quantities].some(term =>
      new RegExp(`^${escape(term)}(?: |:)`, "iu").test(m.text)))) {
    const labels = facts.flatMap(m => m.atom.subjects ?? []);
    const subject = /^(?:Raised|Increased|Lifted|Grew|Improved|Reduced|Cut|Lowered|Shortened|Sustained|Maintained|Recorded) (.+)$/i.exec(outcome)?.[1];
    if (subject && labels.some(l => track === "GENERAL" ? subject === l : lc(subject) === lc(l))) {
      return { text: `${outcome} (${kpi})`, coreKpi: kpi, matches: facts };
    }
  }
  return null;
}

/** Original catalogue (SDR/AE/CS products + methods). GENERAL keeps using it for tool lookup so a
 * custom tool a GENERAL candidate attests in one win (e.g. "Marketo") stays allowed. */
const catalog = [...new Set([...SDR_STACK_TAGS, ...AE_TOOLS, ...AE_METHODOLOGIES, ...CS_TOOLS, ...CS_SCALABLE_SYSTEMS])];
/** Every known PRODUCT/method name, including the 2026.2 tracks' tools. Used for the prose deny
 * check on every track: naming a known product the win did not attest fails closed. */
const productCatalog = [...new Set([...catalog, ...NEW_TRACK_TOOLS, ...TOOL_NAMES])];
/** Methods / programs-like names that are not in the shared tool catalog (MEDDPICC, Health Scoring ...):
 * checked with the original matcher. Catalog tools go through the context-guarded detector. */
const legacyNames = productCatalog.filter((n) => !findCatalogTool(n));
/** Programs / remits of the 2026.2 tracks. Attestable in a win only on a role whose own scorecard
 * selected them; never a prose deny term (they are ordinary words such as "onboarding"). */
const programCatalog = [...new Set<string>([...SDM_PROGRAMS, ...ENABLEMENT_PROGRAMS, ...REVOPS_REMIT, ...SALES_OPS_REMIT])];
const NEW_TRACKS: readonly RoleTrack[] = ["SALES_DEVELOPMENT_MANAGER", "SALES_ENABLEMENT", "REVOPS", "SALES_OPS_MANAGEMENT"];
function lookupCatalog(track: RoleTrack): readonly string[] {
  if (track === "GENERAL") return catalog;
  return NEW_TRACKS.includes(track) ? [...productCatalog, ...programCatalog] : productCatalog;
}
/** Only the tags selected on THIS role's own scorecard (roleTrackOverride ?? roleTrack). */
function allowedTools(s: ScopeHeader, track: RoleTrack): readonly string[] {
  const tags = scorecardTagsFor(s, track);
  return [...tags.tools, ...tags.methods];
}
// Lower-case 'outreach' in 'personalizing outreach' is not the SDR product.
// Explicit product syntax ('using outreach') or title case DOES count.
function mentions(text: string, name: string): boolean {
  // Catalog tools (and their aliases) use the shared context-guarded detector so ordinary words
  // such as "slack", "close", "notion" or "make" are never read as a product.
  if (findCatalogTool(name)) return mentionsTool(text, name);
  if (/^(?:outreach|gong|clay|catalyst|spin|challenger|apollo|seismic|spiff)$/i.test(name)) {
    return new RegExp(`\\b${escape(name)}\\b`).test(text) || new RegExp(`\\b(?:using|with|in|via) ${escape(name)}\\b`, "i").test(text);
  }
  return new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

const pastToIng: Record<string,string> = {
  built:"building", ran:"running", led:"leading", introduced:"introducing", launched:"launching", created:"creating",
  documented:"documenting", mapped:"mapping", standardized:"standardizing", implemented:"implementing",
  reviewed:"reviewing", redesigned:"redesigning", prioritized:"prioritizing", sequenced:"sequencing", automated:"automating",
  rewrote:"rewriting", aligned:"aligning", qualified:"qualifying", established:"establishing", developed:"developing",
};
// Don't "fix" the capitalization of a literal label (eGFR, mRNA, pH) or brand.
const cap = (s: string) => s.replace(/^(?:achieved|attained|delivered|maintained|reached|recorded|sustained|held|posted|raised|increased|lifted|grew|improved|reduced|cut|lowered|shortened|brought|closed|sourced|managed|generated|influenced|booked|scheduled|averaged|ranked|finished|placed|promoted|hit|completed|earned)\b/, w => w[0].toUpperCase() + w.slice(1));
const uncapVerb = (s: string) => s.replace(/^\w+/, w => /^(?:Achieved|Attained|Delivered|Maintained|Reached|Recorded|Sustained|Held|Posted|Raised|Increased|Lifted|Grew|Improved|Reduced|Cut|Lowered|Shortened|Brought|Closed|Sourced|Managed|Generated|Influenced|Booked|Scheduled|Averaged|Ranked|Finished|Placed|Promoted|Hit|Completed|Earned)$/.test(w) ? lc(w) : w);

export function choicesForWin(resume: ResumeData, roleId: string, bulletId: string, maskCurrent: boolean): EvidenceChoice[] {
  if (!roleId || !bulletId || !preflightForTailoring(resume).ok) return [];
  const role = single(resume.workExperience.filter(r => r.id === roleId));
  const bullet = role && single(role.bullets.filter(b => b.id === bulletId));
  const win = bullet?.confirmedWin;
  if (!role || !bullet || !win || win.tools.length > 12) return [];
  const { category } = win;
  const strings = [win.outcome, win.action, win.coreKpi, ...win.tools];
  if (strings.some(bad)) return [];
  const mask = isRoleMasked(role, maskCurrent);
  if (mask && strings.some(s => findMaskLeakFigures(s).length > 0)) return [];
  const outcome = clause(win.outcome), kpi = flat(win.coreKpi), action = clause(win.action);
  if (!outcome || !action || !/\p{L}/u.test(outcome) || !/\p{L}/u.test(action)) return [];
  const track = role.roleTrackOverride ?? resume.roleTrack, s = role.scopeHeader;
  const allowed = allowedTools(s, track);
  const tools: string[] = [];
  const lookup = lookupCatalog(track);
  const roleSelected = allowed.map((x) => lc(normalizeToolName(x)));
  for (const value of win.tools) {
    // Aliases resolve to the catalog spelling ("Anthropic (Claude)" -> "Claude"); custom names stay as typed.
    const t = normalizeToolName(flat(value)), known = lookup.find(x => lc(x) === lc(t));
    if (!t || t.length > 60 || !(findCatalogTool(t) || /^[\p{L}][\p{L}\p{N}+.# /&-]*$/u.test(t))) return [];
    const inRole = roleSelected.includes(lc(t));
    // A catalogue tool, or a custom one, counts only when it is selected on THIS role. GENERAL keeps
    // its original per-win attestation for names outside the original catalogue. Global skills,
    // other employers and the JD never supply tools.
    if (known ? !inRole : !(inRole || (track === "GENERAL" && !numeric(t)))) return [];
    if (!tools.some(x => lc(x) === lc(t))) tools.push(known ?? t);
  }
  const prose = [outcome, action, kpi].join("; ");
  const declared = new Set(tools.map(x => lc(normalizeToolName(x))));
  // Naming a catalogue product (or any alias) the win did not attest fails closed. An employer that
  // shares the product's name ("Slack Technologies") may still appear as the employer.
  if (detectTools(prose).some(d => !declared.has(lc(d)) && !companyOwnsTool(role.company, d))) return [];
  if (legacyNames.some(t => mentions(prose, t) && !declared.has(lc(normalizeToolName(t))))) return [];
  // Tools attested in other wins or selected on OTHER roles are a DENY check only, never affirmative evidence.
  const elsewhere = new Set([
    ...resume.workExperience.flatMap(r => r.bullets.flatMap(b => b.confirmedWin?.tools ?? [])),
    ...resume.workExperience.filter(r => r.id !== role.id).flatMap(r => selectedToolsOf(r.scopeHeader, r.roleTrackOverride ?? resume.roleTrack)),
  ]);
  if ([...elsewhere].some(t => t && t.length <= 60 && !declared.has(lc(normalizeToolName(t))) && mentions(prose, normalizeToolName(t)) && !companyOwnsTool(role.company, t))) return [];
  // A global skill is never a tool source. In explicit instrumental syntax it can
  // disqualify an unconfirmed name without treating every ordinary skill word as a brand.
  // A catalog tool whose lower-case spelling is an ordinary noun ("outreach") is judged only by the
  // catalog matcher above, so "via outreach to finance buyers" is not read as the Outreach product.
  if (resume.skills.some(t => t && t.length <= 60 && !declared.has(lc(normalizeToolName(t))) &&
    findCatalogTool(t)?.lowercaseCues !== "using" &&
    new RegExp(`\\b(?:using|via|configuring|deploying|integrating|working in) ${escape(t)}(?![\\p{L}\\p{N}])`, "iu").test(prose))) return [];
  const measured = kpi ? measurement(outcome, kpi, inventory(s, track), track) : null;
  if (kpi ? !measured : category === "outcome" || numeric(outcome) || /\b(?:achieved|reached|met|beat|exceeded|missed|above|below|over|under|surpassed|exceeding) (?:the |my |our )?(?:quota|target)\b/i.test(outcome)) return [];
  if (mask && measured?.matches.some(m => m.atom.money)) return [];
  if (numeric(action)) {
    // Only this precisely labelled SDR activity measure may occur inside an action.
    // A standalone count/'for pipeline' doesn't verify impact. Never read bare tokens.
    const count = /^(?:making|placing|logging|sending) (\d+(?:,\d{3})* (?:cold calls|calls|outbound emails|emails)(?: per (?:day|week|month))?)$/i.exec(action)?.[1];
    if (track !== "SDR_BDR" || !count || !measured || !bullet.verifiedMetrics.some(m => lc(flat(m)) === lc(count))) return [];
  }
  const result = measured?.text ?? outcome, coreKpi = measured?.coreKpi ?? null;
  const framework = measured ? "XYZ" : "CAR";
  const choices: EvidenceChoice[] = [];
  const add = (body: string) => {
    const text = cap(body) + ".";
    if (choices.some(c => c.text === text) || (mask && findMaskLeakFigures(text).length > 0) || bad(text)) return;
    choices.push({ text, framework, coreKpi, category, tools: tools.filter(t => mentions(text, t)) });
  };
  // Drop only the whole optional tool adjunct, never words inside action/outcome or
  // a comparator, negation, fiscal period or paired rate. Reordering keeps causality.
  const extra = tools.filter(t => !mentions(result + "; " + action, t));
  const first = action.split(" ")[0];
  const ing = /ing$/i.test(first) ? lc(first) + action.slice(first.length) :
    Object.hasOwn(pastToIng, lc(first)) ? pastToIng[lc(first)] + action.slice(first.length) : null;
  for (const suffix of extra.length ? [` using ${extra.join(" and ")}`, ""] : [""]) {
    if (ing) {
      add(`${result} by ${ing}${suffix}`);
      add(`By ${ing}${suffix}, ${uncapVerb(result)}`);
    } else {
      add(`${result}; ${action}${suffix}`);
      add(`${action}${suffix}; ${result}`);
    }
  }
  return choices;
}

export function verifyClaim(resume: ResumeData, roleId: string, bulletId: string, maskCurrent: boolean,
  text: string, framework: EvidenceChoice["framework"]): EvidenceChoice | null {
  if (typeof text !== "string" || bad(text)) return null;
  // Accept a missing terminal period / ordinary extra spacing only. Return the
  // canonical checked spelling, not unexamined input supplied by a model or editor.
  return choicesForWin(resume, roleId, bulletId, maskCurrent)
    .find(c => c.framework === framework && clause(c.text) === clause(text)) ?? null;
}

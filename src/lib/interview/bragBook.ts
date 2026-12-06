/**
 * PRIVATE interview brag book — Markdown. Pure string building, in memory only. Contains the
 * candidate's UNMASKED scorecard and private STAR scripts, so it is labelled on every section as
 * not for ATS upload or public LinkedIn. It is never produced by the resume exporters.
 */
import { foldToAscii } from "../export/filename.ts";
import { BRAG_BOOK_TITLE, SCRIPT_MAX_SECONDS, SCRIPT_MIN_SECONDS, type StarCard, type StarPrepOk } from "./types.ts";

const PART_LABEL = { situation: "Situation", task: "Task", action: "Action", result: "Result" } as const;

/** "Alex-Morgan-Private-Interview-Brag-Book" (ASCII, hyphen separated). */
export function bragBookFileBase(fullName: string): string {
  const name = foldToAscii(fullName)
    .split(/\s+/)
    .map((t) => t.replace(/[^A-Za-z0-9]+/g, ""))
    .filter(Boolean)
    .map((t) => t.charAt(0).toUpperCase() + t.slice(1));
  const parts = name.length > 1 ? [name[0], name[name.length - 1]] : name;
  return [...parts, "Private", "Interview", "Brag", "Book"].join("-");
}

const cell = (s: string) => (s || "—").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

export function timingLabel(c: Pick<StarCard, "spokenWords" | "estimatedSeconds" | "timing" | "prompts">): string {
  const base = `${c.spokenWords} spoken words · ~${c.estimatedSeconds}s`;
  switch (c.timing) {
    case "needs_context":
      return `${base} · ${c.prompts.length} blank${c.prompts.length === 1 ? "" : "s"} to fill before it's ready`;
    case "short":
      return `${base} · under ${SCRIPT_MIN_SECONDS}s — add real detail`;
    case "long":
      return `${base} · over ${SCRIPT_MAX_SECONDS}s — trim`;
    default:
      return `${base} · on target (${SCRIPT_MIN_SECONDS}–${SCRIPT_MAX_SECONDS}s)`;
  }
}

export interface BragBookInput {
  fullName: string;
  generatedOn: string; // YYYY-MM-DD
  result: Pick<StarPrepOk, "cards" | "scorecard" | "verifiedWins" | "honestGaps" | "target">;
}

export function buildBragBookMarkdown({ fullName, generatedOn, result }: BragBookInput): string {
  const L: string[] = [];
  L.push(`# ${BRAG_BOOK_TITLE}`, "");
  L.push(`> **Private prep material for ${fullName.trim() || "the candidate"}.** It contains UNMASKED internal figures and private STAR stories. Do not upload it to an ATS, attach it to an application, or paste it into LinkedIn. Your resume and LinkedIn copy come from Tabs 4 and 5.`, "");
  L.push(`- Generated: ${generatedOn}`);
  if (result.target && (result.target.jobTitle || result.target.companyName)) {
    L.push(`- Target: ${[result.target.jobTitle, result.target.companyName].filter(Boolean).join(" at ")}`);
  }
  L.push(`- Stories: ${result.cards.length} · Verified resume lines: ${result.verifiedWins.length}`, "");

  L.push("## 1. Scorecard (unmasked, multi-year)", "");
  if (result.scorecard.length) {
    L.push("| Role | Company | Dates | Metric | Period | Value |", "| --- | --- | --- | --- | --- | --- |");
    for (const r of result.scorecard) L.push(`| ${cell(r.role)} | ${cell(r.company)} | ${cell(r.dates)} | ${cell(r.metric)} | ${cell(r.period)} | ${cell(r.value)} |`);
    L.push("", "_Role-level tools and methods are listed for reference only — mention them in a story only if they shaped that specific win._");
  } else {
    L.push("_No scorecard figures entered yet (Tab 1)._");
  }
  L.push("");

  L.push("## 2. Verified win list (exact resume lines)", "");
  if (result.verifiedWins.length) {
    result.verifiedWins.forEach((w, i) => L.push(`${i + 1}. **[${w.framework}]** ${w.text} — _${w.role} @ ${w.company}, ${w.dates}_`));
  } else {
    L.push("_No finished XYZ/CAR resume lines yet._");
  }
  L.push("");

  L.push("## 3. 60–90 second STAR scripts", "");
  L.push("_Every `[Add your real context: …]` is a blank only you can fill — never replace it with a guess._", "");
  result.cards.forEach((c, i) => {
    L.push(`### ${i + 1}. ${c.question.text}`, "");
    L.push(`- **Resume line (${c.resumeHeadline.framework}):** ${c.resumeHeadline.text}`);
    L.push(`- **Role:** ${c.roleTitle} @ ${c.company} (${c.dates})`);
    if (c.scorecardLine) L.push(`- **Scorecard (private):** ${c.scorecardLine}`);
    L.push(`- **Why it's likely:** ${c.question.why}`);
    if (c.question.targetAngle) L.push(`- **Target angle:** ${c.question.targetAngle}`);
    L.push(`- **Timing:** ${timingLabel(c)}`, "");
    for (const s of c.sections) {
      L.push(`**${PART_LABEL[s.part]}** (${s.pct}% · aim ${s.target[0] === s.target[1] ? s.target[0] : `${s.target[0]}–${s.target[1]}`}%): ${s.text}`, "");
    }
    if (c.followUp) L.push(`**If they ask what you learned:** ${c.followUp}`, "");
  });

  L.push("## 4. Honest gaps to prepare for", "");
  if (result.honestGaps.length) {
    L.push("The target posting asks for these, and your resume shows no evidence of them. Prepare a truthful answer (what you know, how you'd ramp) — never claim them.", "");
    for (const g of result.honestGaps) L.push(`- ${g}`);
  } else {
    L.push(result.target ? "_None found against the analyzed target._" : "_Analyze a target in Tab 2 to see gaps._");
  }
  L.push("", `---`, `_${BRAG_BOOK_TITLE}_`, "");
  return L.join("\n");
}

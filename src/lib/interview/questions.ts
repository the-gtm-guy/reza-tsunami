/**
 * Likely behavioral questions per role track. Deterministic: the question is chosen from what
 * the resume line (plus private notes / confirmed win) actually shows, and — when a target was
 * analyzed — angled toward the employer's stated business problems or values. A question never
 * asserts a candidate fact; it only frames what the interviewer is likely to ask.
 */
import type { RoleTrack } from "../schema/resumeSchema.ts";
import type { InterviewTarget, LikelyQuestion, QuestionKind } from "./types.ts";
import { overlap, phrase } from "./text.ts";

interface QuestionSpec {
  kind: QuestionKind;
  signal: RegExp | null;
  text: string;
  why: string;
}

export const MISSED_TARGET: QuestionSpec = {
  kind: "missed_target_recovery",
  signal: null,
  text: "Tell me about a year you missed your number. What did you change, and what happened next?",
  why: "Your scorecard keeps a below-100% year — AE interviewers almost always probe it. Own it and show the recovery.",
};

const BANK: Record<RoleTrack, QuestionSpec[]> = {
  ACCOUNT_EXECUTIVE: [
    {
      kind: "multi_threaded_deal",
      signal: /multi-?thread|stakeholder|committee|buying group|\bfinance\b|CFO|CIO|procurement|legal|executive|champion/i,
      text: "Walk me through a complex, multi-threaded deal you closed. Who was in the buying group, and how did you keep it moving?",
      why: "Your resume line points to multiple stakeholders — enterprise and mid-market panels test deal complexity.",
    },
    {
      kind: "cycle_compression",
      signal: /cycle|close plan|mutual|timeline|faster|shorten|stalled|accelerat/i,
      text: "Tell me about a time you shortened a sales cycle or got a stalled deal moving again.",
      why: "Your line is about deal velocity, a standard AE process question.",
    },
    {
      kind: "qualification",
      signal: /qualif|win rate|walk away|champion test|forecast|pipeline hygiene/i,
      text: "Tell me about a time you qualified out of a deal. How did you decide, and what did it do for your number?",
      why: "Your line ties results to qualification discipline, which managers use to judge forecast accuracy.",
    },
    {
      kind: "competitive_win",
      signal: /compet|displac|incumbent|replac|rip.and.replace/i,
      text: "Tell me about a deal you won against an incumbent or a strong competitor.",
      why: "Your line mentions a competitive situation.",
    },
    {
      kind: "quota_overachievement",
      signal: /quota|attainment|\d+%|club|ranked|top \d/i,
      text: "Tell me about your strongest quarter or year. What did you do differently to get there?",
      why: "Your line leads with attainment, so expect a 'how did you get there' follow-up.",
    },
    { kind: "ae_proudest_deal", signal: null, text: "Tell me about the deal you're proudest of and why.", why: "A standard AE opener for any verified win." },
  ],
  SDR_BDR: [
    {
      kind: "outbound_signal_workflow",
      signal: /signal|trigger|intent|sequenc|Clay|Apollo|Outreach|Salesloft|enrich|cadence/i,
      text: "Walk me through an outbound workflow you built around buying signals. How did you decide who to contact and what to say?",
      why: "Your line shows a signal- or sequence-driven motion, the core of modern SDR interviews.",
    },
    {
      kind: "pipeline_generation",
      signal: /pipeline|SQO|meeting|sourced|opportunit/i,
      text: "Tell me about a time you built qualified pipeline in a tough territory or segment.",
      why: "Your line is anchored to pipeline or SQOs — expect questions on how you created it.",
    },
    {
      kind: "handoff_conversion",
      signal: /handoff|hand-off|conversion|discovery|\bAEs?\b/i,
      text: "Tell me about a time you improved how your meetings converted once they reached an AE.",
      why: "Your line is about meeting quality and handoff, which AEs and managers care about most.",
    },
    {
      kind: "objection_handling",
      signal: /objection|rejection|gatekeeper|cold call/i,
      text: "Tell me about a tough objection you turned into a meeting.",
      why: "Your line involves live prospecting conversations.",
    },
    { kind: "sdr_proudest_result", signal: null, text: "Tell me about the outbound result you're proudest of.", why: "A standard SDR opener for any verified win." },
  ],
  CUSTOMER_SUCCESS: [
    {
      kind: "at_risk_renewal",
      signal: /churn|at-?risk|risk|renewal|health|save|retention|retain|GRR/i,
      text: "Tell me about a time you saved an at-risk renewal. How did you spot the risk, and what did you do?",
      why: "Your line is about retention or risk — the most common CS behavioral question.",
    },
    {
      kind: "expansion",
      signal: /expansion|upsell|cross-sell|NRR|grew|seats|upgrade/i,
      text: "Tell me about an expansion you drove inside an existing account.",
      why: "Your line shows expansion, so expect questions on how you found and closed it.",
    },
    {
      kind: "onboarding_adoption",
      signal: /onboard|adoption|TTFV|time.to.value|implementation|go-live/i,
      text: "Tell me about a time you improved onboarding or time-to-value for customers.",
      why: "Your line is about adoption or onboarding.",
    },
    {
      kind: "scalable_system",
      signal: /playbook|QBR|EBR|business review|health scor|process|program|system/i,
      text: "Tell me about a process or playbook you built that scaled across your book.",
      why: "Your line shows a repeatable system, which signals you can handle a larger book.",
    },
    { kind: "cs_proudest_outcome", signal: null, text: "Tell me about the customer outcome you're proudest of.", why: "A standard CS opener for any verified win." },
  ],
  GENERAL: [
    {
      kind: "process_improvement",
      signal: /cycle time|reduc|cut|faster|process|automat|defect|SLA|latency|throughput|error|cost/i,
      text: "Tell me about a time you improved a process. How did you measure the impact?",
      why: "Your line shows a measurable operational improvement.",
    },
    {
      kind: "cross_functional",
      signal: /cross-functional|stakeholder|partner|teams|align|coordinat|launch/i,
      text: "Tell me about a time you had to align several teams to get something done.",
      why: "Your line involves working across teams.",
    },
    {
      kind: "data_decision",
      signal: /data|analy|dashboard|metric|insight|model|forecast|report/i,
      text: "Tell me about a decision you made with data that changed the outcome.",
      why: "Your line is grounded in data or measurement.",
    },
    { kind: "ownership", signal: null, text: "Tell me about a time you took ownership of a problem nobody else was solving.", why: "A standard ownership question for any verified win." },
    { kind: "general_proudest", signal: null, text: "Tell me about the accomplishment you're proudest of.", why: "A standard opener for any verified win." },
  ],
};

export function questionBank(track: RoleTrack): readonly QuestionSpec[] {
  return BANK[track];
}

/** The employer's best-matching problem (preferred) or value for this story, if any overlaps. */
export function targetAngleFor(target: InterviewTarget | null, storyText: string): { kind: "problem" | "value"; text: string } | null {
  if (!target) return null;
  let best: { kind: "problem" | "value"; text: string; score: number } | null = null;
  for (const p of target.topBusinessProblems) {
    const s = overlap(storyText, p);
    if (s > 0 && (!best || s > best.score)) best = { kind: "problem", text: p, score: s };
  }
  if (!best) {
    for (const v of target.culturalValues) {
      const s = overlap(storyText, v);
      if (s > 0 && (!best || s > best.score)) best = { kind: "value", text: v, score: s };
    }
  }
  return best ? { kind: best.kind, text: best.text } : null;
}

/**
 * Picks the most specific question whose signal appears in the story text and has not been used
 * yet on another card; falls back to the track's generic questions.
 */
export function chooseQuestion(
  track: RoleTrack,
  storyText: string,
  used: Set<QuestionKind>,
  target: InterviewTarget | null,
  forced?: QuestionSpec,
  usedProblems?: Set<string>,
): LikelyQuestion {
  const bank = BANK[track];
  // Most signal hits wins (ties -> bank order), so "qualifying out stalled deals … champion test"
  // is a qualification story, not a cycle story.
  const hits = (q: QuestionSpec) => (q.signal ? (storyText.match(new RegExp(q.signal.source, q.signal.flags.includes("g") ? q.signal.flags : `${q.signal.flags}g`)) ?? []).length : 0);
  const ranked = bank
    .map((q, i) => ({ q, i, n: hits(q) }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .map((x) => x.q);
  const spec =
    forced ??
    ranked.find((q) => !used.has(q.kind)) ??
    bank.find((q) => !q.signal && !used.has(q.kind)) ??
    ranked[0] ??
    bank[bank.length - 1];
  used.add(spec.kind);

  const angle = targetAngleFor(target, storyText);
  const company = target?.companyName.trim() || "";
  let text = spec.text;
  let targetAngle: string | null = null;
  if (angle?.kind === "problem") {
    const p = phrase(angle.text);
    // Ask about each employer problem once (on its best-matching story); elsewhere it is a note.
    if (!forced && usedProblems && !usedProblems.has(angle.text)) {
      usedProblems.add(angle.text);
      text = `${spec.text} How would that apply to ${p}${company ? ` at ${company}` : " here"}?`;
    }
    targetAngle = `${company || "The employer"} lists “${p}” as a top business problem.`;
  } else if (angle?.kind === "value") {
    targetAngle = `${company || "The employer"} names “${angle.text}” as a value — let your answer show it.`;
  }
  return { kind: spec.kind, text, why: spec.why, targetAngle };
}

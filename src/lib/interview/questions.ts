/**
 * Likely behavioral questions per role track. Deterministic: the question is chosen from what
 * the resume line (plus private notes / confirmed win) actually shows, and — when a target was
 * analyzed — angled toward the employer's stated business problems or values. A question never
 * asserts a candidate fact; it only frames what the interviewer is likely to ask.
 */
import type { RoleTrack } from "../schema/resumeSchema.ts";
import type { InterviewTarget, LikelyQuestion, QuestionKind } from "./types.ts";
import { overlap, phrase } from "./text.ts";

export interface QuestionSpec {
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

/** SDR/BDR variant: a logged quota period below 100% unlocks the same recovery question, worded for a quarter/month. */
export const MISSED_QUARTER: QuestionSpec = {
  kind: "missed_target_recovery",
  signal: null,
  text: "Tell me about a quarter (or month) when you missed your quota. What did you change, and what happened next?",
  why: "Your scorecard keeps a below-100% quota period — SDR/BDR interviewers probe it. Own it and show the recovery.",
};

/** AE variant: the newest below-100% row is a quarter or half (a candidate with under a year in the role). */
export const MISSED_AE_QUARTER: QuestionSpec = {
  kind: "missed_target_recovery",
  signal: null,
  text: "Tell me about a quarter when you missed your number. What did you change, and what happened next?",
  why: "Your scorecard keeps a below-100% quarter — AE interviewers probe it, even in a short tenure. Own it and show the recovery.",
};

/** Sales Development Manager variant: a logged team attainment period below 100%. */
export const MISSED_TEAM_QUARTER: QuestionSpec = {
  kind: "missed_target_recovery",
  signal: null,
  text: "Tell me about a quarter when your team missed its number. What did you change, and what happened next?",
  why: "Your scorecard keeps a below-100% team attainment period — sales development leaders are asked how they recover a quarter. Own it and show the recovery.",
};

// 2026.2 tracks -------------------------------------------------------------------------------
const NEW_TRACK_BANK = {
  SALES_DEVELOPMENT_MANAGER: [
    {
      kind: "team_ramp",
      signal: /ramp|onboard|new[- ]hire|time to first|bootcamp/i,
      text: "Tell me about how you ramped a new rep or hiring class. What did you change, and how did you measure it?",
      why: "Your line points to onboarding or ramp — sales development leaders are judged on how fast new reps produce.",
    },
    {
      kind: "rep_coaching",
      signal: /coach|1:1|one-on-one|call review|mentor|promot|develop/i,
      text: "Tell me about a rep who was struggling. How did you coach them, and what happened next?",
      why: "Your line shows coaching or rep development, the core of a first-line manager interview.",
    },
    {
      kind: "team_number_recovery",
      signal: /team|quota|attainment|reps at quota|% of reps|pipeline/i,
      text: "Tell me about a quarter when your team was behind its number. What did you change to recover?",
      why: "Your line is anchored to team attainment or pipeline — expect questions on how you manage the number.",
    },
    {
      kind: "team_playbook_rollout",
      signal: /playbook|sequenc|signal|territor|cadence|process|Clay|Outreach|Salesloft/i,
      text: "Walk me through an outbound playbook or territory change you rolled out across the team.",
      why: "Your line shows a team-wide motion, which tests whether you can scale what works.",
    },
    { kind: "sdm_proudest_team_result", signal: null, text: "Tell me about the team result you're proudest of.", why: "A standard sales development leadership opener for any verified win." },
  ],
  SALES_ENABLEMENT: [
    {
      kind: "ramp_program",
      signal: /ramp|onboard|new[- ]hire|bootcamp|time to first/i,
      text: "Walk me through an onboarding or ramp program you built. How did you prove it worked?",
      why: "Your line is about ramp or onboarding, the first metric enablement leaders are asked to move.",
    },
    {
      kind: "methodology_adoption",
      signal: /adopt|certif|methodolog|MEDDP?ICC|Challenger|playbook|rollout|Highspot|Seismic|Mindtickle/i,
      text: "Tell me about a methodology or playbook rollout. How did you get reps to actually use it?",
      why: "Your line shows a rollout or adoption result — interviewers probe how you drove behavior change.",
    },
    {
      kind: "enablement_revenue_impact",
      signal: /win[- ]?rate|quota|attainment|pipeline|conversion|deal size|cycle/i,
      text: "Tell me about a time you tied an enablement program to a revenue result. How did you isolate its impact?",
      why: "Your line connects enablement to a commercial outcome, which revenue leaders will test.",
    },
    {
      kind: "enablement_stakeholders",
      signal: /leaders?|managers?|stakeholder|SKO|cross-functional|product marketing|frontline/i,
      text: "Tell me about a time sales leaders disagreed with your enablement plan. How did you handle it?",
      why: "Your line involves sales leaders or managers — enablement roles live or die on that partnership.",
    },
    { kind: "enablement_proudest_program", signal: null, text: "Tell me about the enablement program you're proudest of.", why: "A standard enablement opener for any verified win." },
  ],
  REVOPS: [
    {
      kind: "systems_redesign",
      signal: /Salesforce|HubSpot|CRM|routing|workflow|automat|LeanData|architecture/i,
      text: "Walk me through a CRM or routing change you designed. What problem did it solve, and how did you measure it?",
      why: "Your line shows systems work — RevOps interviews test whether a system change moved a revenue metric.",
    },
    {
      kind: "forecast_accuracy",
      signal: /forecast|Clari|pipeline review|inspection|commit/i,
      text: "Tell me about a time you improved forecast accuracy. What was broken, and what did you change?",
      why: "Your line is about forecasting, the number CROs hold RevOps accountable for.",
    },
    {
      kind: "funnel_insight",
      signal: /conversion|funnel|attribution|dashboard|analy|SQL|velocity/i,
      text: "Tell me about an insight from funnel data that changed what the GTM team did.",
      why: "Your line is grounded in funnel or conversion data.",
    },
    {
      kind: "stack_consolidation",
      signal: /stack|consolidat|tools?|vendor|data hygiene|enrich|Clay/i,
      text: "Tell me about a time you consolidated tools or cleaned up GTM data. How did you get buy-in?",
      why: "Your line shows tech-stack or data ownership.",
    },
    { kind: "revops_proudest_system", signal: null, text: "Tell me about the revenue system you're proudest of building.", why: "A standard RevOps opener for any verified win." },
  ],
  SALES_OPS_MANAGEMENT: [
    {
      kind: "territory_quota_planning",
      signal: /territor|quota|capacity|planning|segment|coverage/i,
      text: "Walk me through how you built a territory or quota plan. How did you keep it fair and still hit the number?",
      why: "Your line shows planning scope — sales ops leaders are tested on balanced, defensible plans.",
    },
    {
      kind: "comp_design",
      signal: /comp|commission|incentive|SPIFF|payout|CaptivateIQ|Spiff/i,
      text: "Tell me about a comp plan change you designed. How did reps react, and what did it drive?",
      why: "Your line involves compensation, which interviewers probe for both design and change management.",
    },
    {
      kind: "deal_desk_speed",
      signal: /deal desk|SLA|approval|pricing|discount|turnaround/i,
      text: "Tell me about a time you sped up deal approvals without losing control of pricing.",
      why: "Your line is about deal desk speed or approvals.",
    },
    {
      kind: "forecast_cadence",
      signal: /forecast|cadence|board|exec|reporting|QBR|Clari/i,
      text: "Tell me about how you ran the forecast cadence or exec reporting. What decision did it change?",
      why: "Your line shows forecasting or executive reporting.",
    },
    { kind: "sales_ops_proudest_result", signal: null, text: "Tell me about the sales operations result you're proudest of.", why: "A standard sales ops opener for any verified win." },
  ],
} satisfies Partial<Record<RoleTrack, QuestionSpec[]>>;

const BANK: Record<RoleTrack, QuestionSpec[]> = {
  ...NEW_TRACK_BANK,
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



/**
 * Transferable Pivot Mode: ONE question that tests the move from the candidate's most recent
 * scorecard to the Target Role Track. It is attached to a verified resume line; the "why" names
 * only capabilities that line (or that role's own scorecard) already shows.
 */
export function careerTransitionQuestion(fromLabel: string, targetLabel: string, themes: string[]): QuestionSpec {
  const shows = themes.length ? ` This line shows ${themes.slice(0, 3).map((t) => t.toLowerCase()).join(", ")}.` : "";
  return {
    kind: "career_transition",
    signal: null,
    text: `Your background is ${fromLabel} work, and this is a ${targetLabel} role. Walk me through one result that proves you can already do the core of this job.`,
    why: `Your Target Role Track (${targetLabel}) differs from your most recent role's scorecard (${fromLabel}), so expect a career-transition question. Anchor the answer to this verified resume line — not to a title you haven't held.${shows}`,
  };
}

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

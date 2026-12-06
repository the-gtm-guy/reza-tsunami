/**
 * Tab 6 — 60–90 second STAR behavioral interview prep & PRIVATE brag book.
 *
 * Channel rule: STAR lives ONLY here. Resumes stay XYZ/CAR and LinkedIn stays buyer-safe; this
 * private flow is the one place that reads `interviewStarNotes` and the full, UNMASKED
 * multi-year attainment / book numbers. Nothing here is ever exported to .docx/.pdf resumes,
 * LinkedIn copy or the tailoring model.
 */
import { z } from "zod";
import type { RoleTrack, ResumeBulletFramework } from "../schema/resumeSchema.ts";
import type { PreflightIssue } from "../export/preflight.ts";

/** Spoken pace used for the time estimate (≈150 words ≈ 64 s, 210 words = 90 s). */
export const WORDS_PER_MINUTE = 140;
export const SCRIPT_MIN_WORDS = 150;
export const SCRIPT_MAX_WORDS = 210;
export const SCRIPT_MIN_SECONDS = 60;
export const SCRIPT_MAX_SECONDS = 90;
/** Cards per brag book: aim for 6–8 verified wins, never padded with invented ones. */
export const MIN_CARDS = 6;
export const MAX_CARDS = 8;
/** Never more than this many cards from one role, so the book covers the whole history. */
export const MAX_CARDS_PER_ROLE = 3;

/** Every missing-detail prompt starts with this exact text so the UI can highlight it. */
export const CONTEXT_PROMPT_PREFIX = "[Add your real context:";
/** Matches one coaching prompt, e.g. "[Add your real context: what you owned]". */
export const CONTEXT_PROMPT_RE = /\[Add your real context:[^\]]*\]/g;

export const BRAG_BOOK_TITLE = "PRIVATE INTERVIEW BRAG BOOK (DO NOT UPLOAD TO ATS OR PUBLIC LINKEDIN)";

/** Max request body (resume + notes + target slice). */
export const MAX_INTERVIEW_BODY_CHARS = 600_000;

/** Share of the spoken script each STAR part should take (guidance shown in the UI). */
export const SECTION_TARGETS = {
  situation: [15, 20],
  task: [10, 10],
  action: [50, 50],
  result: [20, 25],
} as const;

export type StarPart = keyof typeof SECTION_TARGETS;
export const STAR_PARTS: readonly StarPart[] = ["situation", "task", "action", "result"];

/** Where a sentence of the script came from. "prompt" = a blank the candidate must fill. */
export type ScriptSource = "notes" | "bullet" | "scorecard" | "confirmedWin" | "role" | "target" | "prompt";

export interface ScriptSection {
  part: StarPart;
  text: string;
  /** Spoken words, excluding [Add your real context: …] prompts. */
  words: number;
  /** Share of the spoken script (0–100, rounded). */
  pct: number;
  target: readonly [number, number];
  sources: ScriptSource[];
  prompts: number;
}

export type QuestionKind =
  | "missed_target_recovery"
  | "multi_threaded_deal"
  | "cycle_compression"
  | "qualification"
  | "competitive_win"
  | "quota_overachievement"
  | "ae_proudest_deal"
  | "outbound_signal_workflow"
  | "pipeline_generation"
  | "handoff_conversion"
  | "objection_handling"
  | "sdr_proudest_result"
  | "at_risk_renewal"
  | "expansion"
  | "onboarding_adoption"
  | "scalable_system"
  | "cs_proudest_outcome"
  | "process_improvement"
  | "cross_functional"
  | "data_decision"
  | "ownership"
  | "general_proudest"
  // 2026.2 tracks
  | "team_ramp"
  | "rep_coaching"
  | "team_number_recovery"
  | "team_playbook_rollout"
  | "sdm_proudest_team_result"
  | "ramp_program"
  | "methodology_adoption"
  | "enablement_revenue_impact"
  | "enablement_stakeholders"
  | "enablement_proudest_program"
  | "systems_redesign"
  | "forecast_accuracy"
  | "funnel_insight"
  | "stack_consolidation"
  | "revops_proudest_system"
  | "territory_quota_planning"
  | "comp_design"
  | "deal_desk_speed"
  | "forecast_cadence"
  | "sales_ops_proudest_result"
  // Transferable Pivot Mode
  | "career_transition";

export interface LikelyQuestion {
  kind: QuestionKind;
  text: string;
  /** Why this question is likely, in plain words (track + what the resume line shows). */
  why: string;
  /** The target company's business problem or value this answer should connect to, if any. */
  targetAngle: string | null;
}

export type TimingStatus = "needs_context" | "short" | "on_target" | "long";

export interface StarCard {
  id: string;
  roleId: string;
  roleTitle: string;
  company: string;
  dates: string;
  track: RoleTrack;
  /** The exact resume line (XYZ/CAR) the recruiter read. Never rewritten. */
  resumeHeadline: { text: string; framework: ResumeBulletFramework; bulletIndex: number };
  /** The role's UNMASKED Scope & Attainment line (private). Empty when no scope data. */
  scorecardLine: string;
  question: LikelyQuestion;
  sections: ScriptSection[];
  /** Plain spoken script (no labels) for 1-click copy. */
  script: string;
  spokenWords: number;
  estimatedSeconds: number;
  timing: TimingStatus;
  /** The [Add your real context: …] blanks, in order. */
  prompts: string[];
  /** Did this card use the role's private STAR notes, and do they visibly match the resume line? */
  notes: "matched" | "unverified_match" | "none";
  /** The private "objection / failure lesson" note, kept for follow-up questions. */
  followUp: string;
}

export interface ScorecardRow {
  roleId: string;
  role: string;
  company: string;
  dates: string;
  track: RoleTrack;
  metric: string;
  period: string;
  value: string;
}

export type InterviewNoticeCode =
  | "FEW_VERIFIED_WINS"
  | "BULLETS_SKIPPED"
  | "NOTES_UNMATCHED"
  | "CS_RATE_UNPAIRED"
  | "QUESTION_POLISH_REJECTED"
  | "PRIVATE_FIELDS_DISCARDED"
  | "CAREER_TRANSITION_QUESTION";

export interface InterviewNotice {
  code: InterviewNoticeCode;
  severity: "info" | "warn";
  message: string;
}

export interface InterviewFixTarget {
  tab: "profile";
  roleId?: string;
  field: string;
  bulletIndex?: number;
}

export interface StarPrepBlocked {
  status: "blocked";
  message: string;
  preflight: Array<PreflightIssue & { fix: InterviewFixTarget }>;
}

export interface StarPrepOk {
  status: "ok";
  mode: "local" | "model";
  cards: StarCard[];
  scorecard: ScorecardRow[];
  verifiedWins: Array<{ roleId: string; role: string; company: string; dates: string; framework: ResumeBulletFramework; text: string }>;
  honestGaps: string[];
  target: { jobTitle: string; companyName: string } | null;
  notices: InterviewNotice[];
  bragBook: { title: string; filenameBase: string; markdown: string };
}

export type StarPrepResult = StarPrepOk | StarPrepBlocked;

/**
 * Of the analyzed TargetCompanyProfile only what shapes QUESTIONS and the closing tie-in is
 * accepted: title, company name, values, top business problems and keyword tiers (ranking).
 * The JD text and fetch notes are never needed here.
 */
const Kw = z.object({ term: z.string().trim().min(1).max(160), acronym: z.string().trim().max(40).default("") }).passthrough();
export const InterviewTargetSchema = z.object({
  targetJobTitle: z.string().trim().max(160).default(""),
  companyName: z.string().trim().max(160).default(""),
  missionStatement: z.string().trim().max(1800).default(""),
  culturalValues: z.array(z.string().trim().min(1).max(160)).max(16).default([]),
  topBusinessProblems: z.array(z.string().trim().min(1).max(400)).max(3).default([]),
  tier1: z.array(Kw).max(100).default([]),
  tier2: z.array(Kw).max(100).default([]),
});
export type InterviewTarget = z.infer<typeof InterviewTargetSchema>;

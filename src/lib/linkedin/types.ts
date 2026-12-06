/**
 * LinkedIn Companion Generator + Workday/Greenhouse side-by-side parity auditor — shared types.
 *
 * Channel separation (2026–2027 standard): the resume is the source of truth; LinkedIn copy is a
 * buyer-safe, search-weighted ADAPTATION of it. Nothing here is a resume field: no type in this
 * file is part of ResumeData, so LinkedIn output can never reach the .docx / .pdf exporters.
 */
import { z } from "zod";
import { AtsPlatformSchema, RecommendedFormatSchema, TargetKeywordSchema } from "../target/schema.ts";
import type { PreflightIssue } from "../export/preflight.ts";
import type { RoleTrack } from "../schema/resumeSchema.ts";

/** LinkedIn's headline limit. */
export const HEADLINE_MAX_CHARS = 220;
/** Roughly what the About section shows before "…see more" (≈3 lines on desktop). */
export const ABOUT_FOLD_CHARS = 265;
/** LinkedIn's About limit. */
export const ABOUT_MAX_CHARS = 2600;
export const MIN_HIGHLIGHTS = 3;
export const MAX_HIGHLIGHTS = 5;
export const MIN_PINNED_SKILLS = 5;
export const MAX_PINNED_SKILLS = 10;
export const MAX_LIVE_TEXT_CHARS = 30_000;
export const MAX_LINKEDIN_BODY_CHARS = 1_000_000;

/**
 * The minimal slice of a TargetCompanyProfile LinkedIn sync needs: keyword tiers (prioritization
 * only), the posting's job title and ATS vendor. Never the JD text or the company mission.
 * Same shape as the Tab 4 audit target (`toAuditTarget`).
 */
export const LinkedInTargetSchema = z.object({
  atsPlatform: AtsPlatformSchema.default("Unknown"),
  recommendedFormat: RecommendedFormatSchema.default("DOCX"),
  targetJobTitle: z.string().trim().max(160).default(""),
  tiers: z.object({
    tier1: z.array(TargetKeywordSchema).max(100).default([]),
    tier2: z.array(TargetKeywordSchema).max(100).default([]),
    tier3: z.array(TargetKeywordSchema).max(100).default([]),
  }),
});
export type LinkedInTarget = z.infer<typeof LinkedInTargetSchema>;

export type HighlightSource = "scorecard" | "bullet";

export interface LinkedInHighlight {
  text: string;
  framework: "XYZ" | "CAR";
  source: HighlightSource;
  /** Index of the resume bullet it was adapted from (source "bullet"). */
  bulletIndex?: number;
  /** Tools / methodologies named in this highlight (verified: they appear in the candidate's own text). */
  tools: string[];
}

export type NoticeCode =
  | "HIGHLIGHT_WITHHELD_MASKED"
  | "HIGHLIGHT_NEEDS_REWRITE"
  | "FEW_HIGHLIGHTS"
  | "FREE_TEXT_WITHHELD_MASKED"
  | "OPENING_THIN"
  | "TARGET_TITLE_NOT_HELD"
  | "HEADLINE_TRIMMED"
  | "FEW_PINNED_SKILLS"
  | "PUBLIC_COPY_WITHHELD"
  | "POLISH_REJECTED"
  | "PRIVATE_FIELDS_DISCARDED"
  | "NO_ROLES";

export interface LinkedInNotice {
  code: NoticeCode;
  severity: "info" | "warn" | "block";
  message: string;
  roleId?: string;
  field?: string;
  /** The offending fragment (a $ figure, a bullet opener) — returned only to the candidate's own browser. */
  snippet?: string;
}

export interface LinkedInExperienceEntry {
  roleId: string;
  /** Exactly the resume's title and company (parity: never inflated, never shortened). */
  roleTitle: string;
  company: string;
  location: string;
  /** Exactly the resume's MM/YYYY dates. */
  startDate: string;
  endDate: string;
  /** LinkedIn-style display ("Mar 2023 – Present"), derived from the same MM/YYYY values. */
  dateDisplay: string;
  isCurrent: boolean;
  masked: boolean;
  /** 2–3 conversational sentences for prospects/customers. Never states internal dollar figures. */
  opening: string;
  /** 3–5 scannable XYZ/CAR highlights for recruiter search (never verbatim resume bullets). */
  highlights: LinkedInHighlight[];
  /** Role-verified tools & methodologies for search indexing (scorecard tags + tools named in this role's bullets). */
  toolsLine: string;
  /** Ready-to-paste description: opening, highlights, tools line. */
  copyText: string;
}

export interface PinnedSkill {
  skill: string;
  kind: "title" | "methodology" | "tool" | "skill" | "certification";
  /** 1–3 when the target posting ranks it; null when it is a candidate strength the posting does not mention. */
  targetTier: 1 | 2 | 3 | null;
  reason: string;
}

export interface LinkedInDraft {
  headline: { text: string; length: number; max: number };
  about: {
    text: string;
    length: number;
    foldChars: number;
    /** Index where "…see more" cuts in (≤ foldChars, at a word boundary). */
    foldIndex: number;
    aboveFold: string;
    belowFold: string;
    /** Verified Tier-1 target terms that appear above the fold. */
    tier1AboveFold: string[];
  };
  experience: LinkedInExperienceEntry[];
  pinnedSkills: PinnedSkill[];
  /** Target requirements with no evidence on the resume. Never pinned, never added to public copy. */
  honestGaps: string[];
  notices: LinkedInNotice[];
  /**
   * Transferable Pivot Mode (only when the Target Role Track differs from the most recent role's
   * own scorecard). `themes` are verified capability labels used to frame the headline/About;
   * job titles in `experience` are never changed.
   */
  pivot?: {
    targetTrack: RoleTrack;
    targetLabel: string;
    mostRecentTrack: RoleTrack | null;
    bridges: { roleId: string; label: string }[];
    themes: string[];
  };
}

// ---------------------------------------------------------------------------------------------
// Parity audit
// ---------------------------------------------------------------------------------------------

export const PARITY_CHECK_IDS = [
  "title_parity",
  "date_parity",
  "metric_consistency",
  "confidentiality_leak",
  "honest_gap",
] as const;
export type ParityCheckId = (typeof PARITY_CHECK_IDS)[number];
export type ParityStatus = "pass" | "warn" | "fail" | "na";

export interface ParityFinding {
  severity: "fail" | "warn" | "info";
  message: string;
  roleId?: string;
  snippet?: string;
}

export interface ParityCheck {
  id: ParityCheckId;
  number: number;
  title: string;
  status: ParityStatus;
  summary: string;
  findings: ParityFinding[];
}

export interface ParityReport {
  surface: "generated" | "live";
  checks: ParityCheck[];
  counts: Record<ParityStatus, number>;
}

/** One role as parsed from pasted LinkedIn text. */
export interface LiveEntry {
  title: string;
  company: string;
  /** MM/YYYY, "YYYY" (year only) or "Present". */
  startDate: string;
  endDate: string;
  /** Lines [from, to) of the pasted text this entry covers. */
  lineFrom: number;
  lineTo: number;
}

export interface RecruiterViewRow {
  roleId: string;
  resume: { title: string; company: string; startDate: string; endDate: string; scopeHeader: string };
  linkedin: { title: string; company: string; startDate: string; endDate: string; opening: string };
  live: { title: string; company: string; startDate: string; endDate: string } | null;
  titleStatus: ParityStatus;
  dateStatus: ParityStatus;
  liveTitleStatus: ParityStatus | null;
  liveDateStatus: ParityStatus | null;
}

export interface LinkedInFixTarget {
  tab: "profile" | "target" | "export";
  roleId?: string;
  field: string;
  bulletIndex?: number;
}

export interface LinkedInSyncOk extends LinkedInDraft {
  status: "ok";
  mode: "local" | "model";
  masking: { maskCurrentRoles: boolean; maskedRoleIds: string[] };
  parity: { generated: ParityReport; live: ParityReport | null };
  recruiterView: RecruiterViewRow[];
  liveEntries: LiveEntry[];
  privateFieldsDiscarded: number;
}

export interface LinkedInSyncBlocked {
  status: "blocked";
  message: string;
  preflight: Array<PreflightIssue & { fix: LinkedInFixTarget }>;
}

export type LinkedInSyncResult = LinkedInSyncOk | LinkedInSyncBlocked;

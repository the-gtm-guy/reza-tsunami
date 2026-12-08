import { z } from "zod";
import { isDemoProfile } from "../resume/profile.ts";
import {
  ResumeDataSchema,
  type ResumeData,
  type ResumeBulletFramework,
  type RoleTrack,
} from "../schema/resumeSchema.ts";
import type { TargetCompanyProfile } from "../target/schema.ts";

const short = z.string().trim().min(1).max(160);
export const TargetJobInputSchema = z
  .object({
    description: z.string().trim().min(1).max(16000),
    mission: z.string().trim().max(1800).default(""),
    values: z.array(short).max(32).default([]),
    businessProblems: z
      .array(z.string().trim().min(1).max(400))
      .max(32)
      .default([]),
    jobUrl: z
      .string()
      .trim()
      .max(1500)
      .refine((s) => {
        if (!s) return true;
        try {
          return ["https:", "http:"].includes(new URL(s).protocol);
        } catch {
          return false;
        }
      }, "Provide an HTTP(S) job URL")
      .default(""),
    terms: z
      .array(
        z
          .object({
            term: short,
            acronym: z.string().trim().max(40).default(""),
            tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
          })
          .strict(),
      )
      .max(100)
      .default([]),
  })
  .strict();
export type TargetJobInput = z.infer<typeof TargetJobInputSchema>;
export interface TailorProposal {
  roleId: string;
  bulletId: string;
  sourceVersionHash: string;
  text: string;
  framework: ResumeBulletFramework;
  badge: "Outcome Front-Loaded" | "Qualitative CAR" | null;
  words: number;
  lines: number;
  /**
   * Transferable Pivot Mode only: target-track capabilities this exact verified wording shows
   * (closed vocabulary, e.g. "Onboarding ramp-time cuts"). Framing for the reviewer — never new
   * evidence. Absent when the role's own scorecard already matches the Target Role Track.
   */
  transferable?: string[];
}
export interface TailorPivot {
  targetTrack: RoleTrack;
  targetLabel: string;
  mostRecentTrack: RoleTrack | null;
  noPriorRoleInTarget: boolean;
  bridges: { roleId: string; from: RoleTrack; to: RoleTrack; label: string }[];
  recommendedTemplate: "HybridPivot";
  /** Target-track themes the candidate's own history verifiably shows. */
  verifiedThemes: { id: string; label: string; roleIds: string[] }[];
}
export interface TailorResult {
  proposals: TailorProposal[];
  honestGaps: string[];
  evidenceRequests: { roleId: string; bulletId?: string; message: string }[];
  mode: "local" | "model" | "verify";
  /** Present only when the Target Role Track differs from the most recent role's scorecard. */
  pivot?: TailorPivot;
}

/** Allowlist before transit. Contact is required by the canonical schema, not by the
 * verifier: reserve a constant noncandidate identity. Preserve the legacy demo gate
 * BEFORE substitution. Never transmit draft text, STAR notes or unrelated sections. */
export function projectForTailoring(r: ResumeData): ResumeData {
  return {
    schemaVersion: r.schemaVersion,
    profileSource: isDemoProfile(r) ? "demo" : "user",
    roleTrack: r.roleTrack,
    targetHeadline: "",
    executiveSummary: "",
    education: [],
    skills: [],
    certifications: [],
    contact: {
      fullName: "Withheld",
      email: "withheld@privacy.invalid",
      phone: "",
      cityState: "",
      linkedinUrl: "",
      portfolioUrl: "",
    },
    templateSettings: { ...r.templateSettings },
    ...(r.activeStakeholders ? { activeStakeholders: [...r.activeStakeholders] } : {}),
    workExperience: r.workExperience.map((e) => ({
      id: e.id,
      company: e.company,
      roleTitle: e.roleTitle,
      startDate: e.startDate,
      endDate: e.endDate,
      isCurrentRole: e.isCurrentRole,
      datesConfirmed: e.datesConfirmed,
      roleTrackOverride: e.roleTrackOverride,
      location: "",
      scopeHeader: e.scopeHeader,
      bullets: e.bullets.map((b) => ({
        id: b.id,
        finalBullet: b.finalBullet,
        framework: b.framework,
        verifiedMetrics: b.verifiedMetrics,
        rawText: "",
        ...(b.confirmedWin ? { confirmedWin: b.confirmedWin } : {}),
      })),
    })),
  };
}
/** Bump when verification, token semantics, or the meaning of target tiers changes.
 * A receipt is ephemeral: do not log it, persist it, or use it as a cache key. */
export const TAILOR_RULES_VERSION = "2026-12-07.1";
const digest = async (s: string) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
/** Both endpoints and the browser hash the same normalized schema, independent of JS key order.
 * Includes evidence, all siblings' opening verbs, active track/masks, layout and target context. */
export async function sourceDigest(
  r: ResumeData,
  target: TargetJobInput,
  maskCurrent: boolean,
) {
  return digest(
    JSON.stringify([
      TAILOR_RULES_VERSION,
      ResumeDataSchema.parse(projectForTailoring(r)),
      TargetJobInputSchema.parse(target),
      maskCurrent,
    ]),
  );
}
export function versionForWin(
  source: string,
  roleId: string,
  bulletId: string,
) {
  return digest(JSON.stringify([source, roleId, bulletId]));
}
/**
 * Merges an optional `TargetCompanyProfile` into a relevance-only `TargetJobInput`.
 * Strictly prioritization/relevance context (keywords, mission, values, business problems) —
 * NEVER candidate evidence.
 */
export function mergeTargetProfileIntoInput(
  target: TargetJobInput,
  profile?: TargetCompanyProfile,
): TargetJobInput {
  if (!profile) return target;

  const mergedTerms = [...target.terms];
  for (const kw of profile.keywords) {
    if (mergedTerms.length >= 100) break;
    const dup = mergedTerms.some(
      (t) =>
        t.term.toLowerCase() === kw.term.toLowerCase() ||
        (kw.acronym && t.acronym.toLowerCase() === kw.acronym.toLowerCase()),
    );
    if (!dup) {
      mergedTerms.push({
        term: kw.term.slice(0, 160),
        acronym: kw.acronym.slice(0, 40),
        tier: kw.tier,
      });
    }
  }

  const dedupeStrings = (a: string[], b: string[], cap: number) => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const s of [...a, ...b]) {
      const clean = s.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (!seen.has(key) && out.length < cap) {
        seen.add(key);
        out.push(clean);
      }
    }
    return out;
  };

  return TargetJobInputSchema.parse({
    ...target,
    mission: (target.mission || profile.companyIndicators.missionStatement).slice(0, 1800),
    values: dedupeStrings(target.values, profile.companyIndicators.culturalValues, 32),
    businessProblems: dedupeStrings(
      target.businessProblems,
      profile.companyIndicators.topBusinessProblems,
      32,
    ),
    terms: mergedTerms,
  });
}

export async function sourceVersionHash(
  r: ResumeData,
  target: TargetJobInput,
  maskCurrent: boolean,
  roleId: string,
  bulletId: string,
) {
  return versionForWin(
    await sourceDigest(r, target, maskCurrent),
    roleId,
    bulletId,
  );
}

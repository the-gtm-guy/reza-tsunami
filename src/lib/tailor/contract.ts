import { z } from "zod";
import { isDemoProfile } from "../resume/profile.ts";
import {
  ResumeDataSchema,
  type ResumeData,
  type ResumeBulletFramework,
} from "../schema/resumeSchema.ts";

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
}
export interface TailorResult {
  proposals: TailorProposal[];
  honestGaps: string[];
  evidenceRequests: { roleId: string; bulletId?: string; message: string }[];
  mode: "local" | "model" | "verify";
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
export const TAILOR_RULES_VERSION = "2026-12-05.2";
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

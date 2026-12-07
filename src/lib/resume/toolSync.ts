/**
 * Job-targeted tool sync: choose which of the candidate's VERIFIED tools appear in the resume's
 * Skills list for one specific application.
 *
 * Hard rules (pinned by tests/toolSync.test.ts):
 *   - The universe is `verifiedToolInventory(resume)` (tools selected on a role). A tool that only
 *     the job description names is never added; it stays an honest gap.
 *   - JD matches rank first (Tier 1 -> 3), then target-track matches, then other verified tools.
 *     Ranking decides order and the default selection; it never changes a claim.
 *   - Nothing here touches `buildScopeHeader` (tools do not belong in the Scope & Attainment Header),
 *     bullets, roles, or any metric.
 */
import type { ResumeData, RoleTrack } from "../schema/resumeSchema.ts";
import type { TargetCompanyProfile } from "../target/schema.ts";
import { verifiedToolInventory } from "./roleTools.ts";
import { attestedToolNames, expectedToolNamesFor, detectTools, findCatalogTool, normalizeToolName } from "./toolCatalog.ts";

export type ToolBadge = "Matches Target JD" | "Matches Target Track" | "Other Verified Tool";
export type ToolRelevance = "jd-tier1" | "jd-tier2" | "jd-tier3" | "track" | "other";

export interface ToolSyncItem {
  tool: string;
  relevance: ToolRelevance;
  badge: ToolBadge;
  /** JD tier (1-3) when the target names this tool. */
  tier: 1 | 2 | 3 | null;
  /** Also on the Target Role Track's recommended list (shown even when the JD matches). */
  trackMatch: boolean;
  roles: string[];
  /** Already present in the resume's Skills list. */
  onResume: boolean;
}

export interface ToolSyncPlan {
  targetLoaded: boolean;
  targetTrack: RoleTrack;
  /** Every verified tool, ranked. */
  items: ToolSyncItem[];
  /** The default selection "Apply Job-Relevant Tools" writes to Skills (ranked, capped). */
  recommended: string[];
  /** Verified tools currently in Skills that Apply would remove (not job-relevant). */
  wouldRemove: string[];
  /** Recommended tools not yet in Skills. */
  wouldAdd: string[];
  maxTools: number;
}

export const DEFAULT_MAX_SYNCED_TOOLS = 12;

const RANK: Record<ToolRelevance, number> = { "jd-tier1": 0, "jd-tier2": 1, "jd-tier3": 2, track: 3, other: 4 };
const lc = (s: string) => s.toLowerCase();
const skillKey = (s: string) => lc(normalizeToolName(s));

type TargetLike = Pick<TargetCompanyProfile, "keywords" | "extractedJobDescription"> & Partial<Pick<TargetCompanyProfile, "tiers">>;

/** Tier (1-3) at which the target names this tool, or null. Keyword list first, then the JD text. */
export function jdTierForTool(tool: string, target: TargetLike | null): 1 | 2 | 3 | null {
  if (!target) return null;
  // A held compound ("Excel/SQL") also answers a JD that names a component ("SQL"); a held
  // component never answers a JD that names the compound.
  const keys = new Set(attestedToolNames(tool).map(lc));
  let best: 1 | 2 | 3 | null = null;
  const consider = (tier: 1 | 2 | 3) => {
    if (best === null || tier < best) best = tier;
  };
  for (const k of target.keywords ?? []) {
    for (const n of [k.term, k.acronym]) {
      if (n && keys.has(lc(normalizeToolName(n)))) consider(k.tier);
    }
  }
  if (best === null && target.extractedJobDescription) {
    const jd = target.extractedJobDescription;
    const catalog = findCatalogTool(tool);
    const found = catalog ? detectTools(jd).map(lc) : [];
    const hit = catalog
      ? attestedToolNames(catalog.name).some((n) => found.includes(lc(n)))
      : new RegExp(`(?<![\\p{L}\\p{N}])${tool.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "iu").test(jd);
    if (hit) consider(2);
  }
  return best;
}

export function buildToolSyncPlan(
  resume: Pick<ResumeData, "roleTrack" | "workExperience" | "skills">,
  target: TargetLike | null,
  opts: { maxTools?: number } = {},
): ToolSyncPlan {
  const maxTools = Math.max(1, opts.maxTools ?? DEFAULT_MAX_SYNCED_TOOLS);
  const trackSet = new Set(expectedToolNamesFor(resume.roleTrack).map(lc));
  const onResume = new Set(resume.skills.map(skillKey));
  const inventory = verifiedToolInventory(resume);

  const items: ToolSyncItem[] = inventory.map((v) => {
    const tier = jdTierForTool(v.name, target);
    const trackMatch = trackSet.has(lc(v.name));
    const relevance: ToolRelevance = tier === 1 ? "jd-tier1" : tier === 2 ? "jd-tier2" : tier === 3 ? "jd-tier3" : trackMatch ? "track" : "other";
    return {
      tool: v.name,
      relevance,
      badge: tier ? "Matches Target JD" : trackMatch ? "Matches Target Track" : "Other Verified Tool",
      tier,
      trackMatch,
      roles: v.roles.map((r) => r.label),
      onResume: onResume.has(lc(v.name)),
    };
  });
  const order = new Map(inventory.map((v) => [lc(v.name), v.firstRoleIndex]));
  items.sort((a, b) => RANK[a.relevance] - RANK[b.relevance] || (order.get(lc(a.tool)) ?? 0) - (order.get(lc(b.tool)) ?? 0) || a.tool.localeCompare(b.tool));

  const recommended = items.filter((i) => i.relevance !== "other").slice(0, maxTools).map((i) => i.tool);
  const recSet = new Set(recommended.map(lc));
  const wouldAdd = recommended.filter((t) => !onResume.has(lc(t)));
  const wouldRemove = items.filter((i) => i.onResume && !recSet.has(lc(i.tool))).map((i) => i.tool);
  return { targetLoaded: !!target, targetTrack: resume.roleTrack, items, recommended, wouldAdd, wouldRemove, maxTools };
}

/**
 * Catalog tools the job description names that the candidate has NOT verified on any role. Shown
 * as honest gaps; the sync never adds them to Skills.
 */
export function jdToolGaps(
  resume: Pick<ResumeData, "roleTrack" | "workExperience">,
  target: Pick<TargetCompanyProfile, "keywords"> | null,
): string[] {
  if (!target) return [];
  // A verified compound ("Excel/SQL") also covers its components ("SQL"); the reverse never holds.
  const verified = new Set(verifiedToolInventory(resume).flatMap((v) => attestedToolNames(v.name).map(lc)));
  const out: string[] = [];
  for (const k of target.keywords ?? []) {
    // Tool keywords resolve by term; a curated keyword whose ACRONYM is a catalog tool
    // ("Structured Query Language (SQL)") is that tool even though its category is hard_skill.
    const entry = (k.category === "tool" ? findCatalogTool(k.term) : undefined) ?? (k.acronym ? findCatalogTool(k.acronym) : undefined);
    if (!entry || verified.has(lc(entry.name)) || out.includes(entry.name)) continue;
    out.push(entry.name);
  }
  return out;
}

/** Skills entries that are verified tools are replaced by `selected`; every other entry is untouched. */
function writeSkillTools(resume: ResumeData, verified: Set<string>, selected: readonly string[]): ResumeData {
  const selectedKeys = new Set(selected.map(lc));
  const nonTool = resume.skills.filter((s) => !verified.has(skillKey(s)));
  const seen = new Set<string>();
  const tools: string[] = [];
  // Selected tools already in Skills keep their relative order (canonical spelling)...
  for (const s of resume.skills) {
    const k = skillKey(s);
    if (verified.has(k) && selectedKeys.has(k) && !seen.has(k)) {
      seen.add(k);
      tools.push(normalizeToolName(s));
    }
  }
  // ...new ones append in relevance order.
  for (const t of selected) {
    if (!seen.has(lc(t))) {
      seen.add(lc(t));
      tools.push(t);
    }
  }
  return { ...resume, skills: [...nonTool, ...tools] };
}

/**
 * One-click "Apply Job-Relevant Tools to Resume Skills": Skills keeps every non-tool entry, drops
 * verified tools that are not job-relevant, and lists the recommended verified tools.
 */
export function applyJobRelevantTools(resume: ResumeData, plan: ToolSyncPlan): ResumeData {
  const verified = new Set(plan.items.map((i) => lc(i.tool)));
  return writeSkillTools(resume, verified, plan.recommended);
}

/** Manual toggle of ONE verified tool in Skills. Refuses any tool that is not verified on a role. */
export function setSkillTool(resume: ResumeData, tool: string, on: boolean): ResumeData {
  const name = normalizeToolName(tool);
  const k = lc(name);
  const verified = verifiedToolInventory(resume).find((v) => lc(v.name) === k);
  if (!verified) return resume;
  const without = resume.skills.filter((s) => skillKey(s) !== k);
  return { ...resume, skills: on ? [...without, verified.name] : without };
}

// ---------------------------------------------------------------------------------------------
// Plain skills list editing (Tab 1 Skills section)
// ---------------------------------------------------------------------------------------------

export const MAX_SKILL_LENGTH = 60;

export type SkillEditResult = { ok: true; resume: ResumeData } | { ok: false; resume: ResumeData; reason: string };

/** Adds a free-text skill: trimmed, alias-normalized when it is a catalog tool, no duplicates, no `$` / `[...]`. */
export function addSkillEntry(resume: ResumeData, raw: string): SkillEditResult {
  const text = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!text) return { ok: false, resume, reason: "Enter a skill." };
  if (text.length > MAX_SKILL_LENGTH) return { ok: false, resume, reason: `Skills can be at most ${MAX_SKILL_LENGTH} characters.` };
  if (/[$£€]/.test(text)) return { ok: false, resume, reason: "A skill cannot contain a dollar amount." };
  if (/[[\]{}<>]/.test(text)) return { ok: false, resume, reason: "Replace the [placeholder] with the real skill." };
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)) return { ok: false, resume, reason: "Skills cannot contain hidden characters." };
  const name = findCatalogTool(text)?.name ?? text;
  if (resume.skills.some((s) => skillKey(s) === lc(name) || lc(s) === lc(name))) {
    return { ok: false, resume, reason: `${name} is already in Skills.` };
  }
  return { ok: true, resume: { ...resume, skills: [...resume.skills, name] } };
}

export function removeSkillEntry(resume: ResumeData, skill: string): ResumeData {
  return { ...resume, skills: resume.skills.filter((s) => s !== skill) };
}

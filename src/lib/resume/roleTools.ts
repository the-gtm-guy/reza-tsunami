/**
 * Role-level tool selection helpers shared by the Tab 1 picker, Skills sync, the import parser and
 * tests. Pure functions only. A tool selected on a role is verified evidence for THAT role alone;
 * nothing here ever reads the job description, the Skills list or another role.
 */
import type { ResumeData, RoleTrack, ScopeHeader, WorkExperienceEntry } from "../schema/resumeSchema.ts";
import { NON_PRODUCT_STACK_TAGS, effectiveTrackOf, scorecardTagsFor } from "./roleTracks.ts";
import { addToolToList, dedupeToolsCi, normalizeToolName } from "./toolCatalog.ts";

const same = (a: string, b: string) => normalizeToolName(a).toLowerCase() === normalizeToolName(b).toLowerCase();

/** Products the candidate selected for this role (legacy typed array + any-track picker). */
export function selectedToolsOf(scope: ScopeHeader, track: RoleTrack): string[] {
  const tools = scorecardTagsFor(scope, track).tools.filter((t) => !NON_PRODUCT_STACK_TAGS.includes(t));
  return dedupeToolsCi(tools);
}

function dropFromLegacyArrays(scope: ScopeHeader, track: RoleTrack, tool: string): ScopeHeader {
  const keep = <T extends string>(list: readonly T[]): T[] => list.filter((t) => !same(t, tool));
  switch (track) {
    case "ACCOUNT_EXECUTIVE":
      return { ...scope, ae: { ...scope.ae, tools: keep(scope.ae.tools) } };
    case "CUSTOMER_SUCCESS":
      return { ...scope, cs: { ...scope.cs, tools: keep(scope.cs.tools) } };
    case "SDR_BDR":
      return { ...scope, sdr: { ...scope.sdr, outboundMotionTags: scope.sdr.outboundMotionTags.filter((t) => NON_PRODUCT_STACK_TAGS.includes(t) || !same(t, tool)) } };
    case "SALES_DEVELOPMENT_MANAGER":
      return scope.sdm ? { ...scope, sdm: { ...scope.sdm, tools: keep(scope.sdm.tools) } } : scope;
    case "SALES_ENABLEMENT":
      return scope.enablement ? { ...scope, enablement: { ...scope.enablement, tools: keep(scope.enablement.tools) } } : scope;
    case "REVOPS":
      return scope.revops ? { ...scope, revops: { ...scope.revops, tools: keep(scope.revops.tools) } } : scope;
    case "SALES_OPS_MANAGEMENT":
      return scope.salesOps ? { ...scope, salesOps: { ...scope.salesOps, tools: keep(scope.salesOps.tools) } } : scope;
    default:
      return scope;
  }
}

/** Select or deselect one tool on a role. Deselecting removes it from every place the role stores it. */
export function setRoleTool(entry: WorkExperienceEntry, track: RoleTrack, tool: string, on: boolean): WorkExperienceEntry {
  const name = normalizeToolName(tool);
  const current = selectedToolsOf(entry.scopeHeader, track);
  const has = current.some((t) => same(t, name));
  if (on) {
    if (has) return entry;
    const extra = entry.scopeHeader.roleTools ?? [];
    const added = addToolToList(extra, name);
    return added.ok ? { ...entry, scopeHeader: { ...entry.scopeHeader, roleTools: added.list } } : entry;
  }
  if (!has) return entry;
  const scope = dropFromLegacyArrays(entry.scopeHeader, track, name);
  const roleTools = (scope.roleTools ?? []).filter((t) => !same(t, name));
  return { ...entry, scopeHeader: { ...scope, roleTools } };
}

export const toggleRoleTool = (entry: WorkExperienceEntry, track: RoleTrack, tool: string): WorkExperienceEntry =>
  setRoleTool(entry, track, tool, !selectedToolsOf(entry.scopeHeader, track).some((t) => same(t, tool)));

export type AddCustomRoleToolResult =
  | { ok: true; entry: WorkExperienceEntry; name: string }
  | { ok: false; entry: WorkExperienceEntry; reason: string };

/**
 * `+ Add custom tool`: trims, normalizes known aliases to the catalog spelling, rejects duplicates
 * (case-insensitive, across presets and custom entries), raw `$` amounts, `[...]` placeholders and
 * names over 40 characters.
 */
export function addCustomRoleTool(entry: WorkExperienceEntry, track: RoleTrack, raw: string): AddCustomRoleToolResult {
  const selected = selectedToolsOf(entry.scopeHeader, track);
  const res = addToolToList(selected, raw);
  if (!res.ok) return { ok: false, entry, reason: res.reason };
  const next = setRoleTool(entry, track, res.name, true);
  return next === entry ? { ok: false, entry, reason: `${res.name} could not be added.` } : { ok: true, entry: next, name: res.name };
}

// ---------------------------------------------------------------------------------------------
// Verified tool inventory (all roles)
// ---------------------------------------------------------------------------------------------

export interface VerifiedTool {
  /** Canonical (catalog) or cleaned custom spelling. */
  name: string;
  /** Roles that list this tool, in resume order. */
  roles: Array<{ roleId: string; label: string }>;
  /** Index of the first (most recent) role that lists it; lower sorts first. */
  firstRoleIndex: number;
}

/**
 * Every tool the candidate selected on any role, aggregated. This is the ONLY universe the
 * job-targeted Skills sync may draw from: no JD-only tool, Skills-only entry or win-level
 * attestation ever appears here.
 */
export function verifiedToolInventory(resume: Pick<ResumeData, "roleTrack" | "workExperience">): VerifiedTool[] {
  const byKey = new Map<string, VerifiedTool>();
  resume.workExperience.forEach((role, index) => {
    const track = effectiveTrackOf(resume, role);
    for (const tool of selectedToolsOf(role.scopeHeader, track)) {
      const k = tool.toLowerCase();
      const label = [role.roleTitle, role.company].filter(Boolean).join(" · ") || "Untitled role";
      const existing = byKey.get(k);
      if (existing) existing.roles.push({ roleId: role.id, label });
      else byKey.set(k, { name: tool, roles: [{ roleId: role.id, label }], firstRoleIndex: index });
    }
  });
  return [...byKey.values()];
}

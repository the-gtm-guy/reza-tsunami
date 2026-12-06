/**
 * Role-track metadata and the helpers that keep the Target Role Track (the job being applied
 * for, `ResumeData.roleTrack`) separate from each past job's own scorecard
 * (`WorkExperienceEntry.roleTrackOverride`). Pure functions only — shared by the Tab 1 editor,
 * the import parser, tailoring, LinkedIn sync and STAR prep, so every surface names and resolves
 * tracks the same way.
 */
import {
  enablementOf,
  revopsOf,
  salesOpsOf,
  sdmOf,
  type ResumeData,
  type RoleTrack,
  type ScopeHeader,
  type WorkExperienceEntry,
} from "../schema/resumeSchema.ts";
import { dedupeToolsCi } from "./toolCatalog.ts";

export interface RoleTrackMeta {
  /** Display name, e.g. "Sales Development Manager". */
  label: string;
  /** Compact name for chips and bridges, e.g. "RevOps". */
  shortLabel: string;
  /** What the scorecard measures. */
  badge: string;
  description: string;
}

export const ROLE_TRACK_META: Record<RoleTrack, RoleTrackMeta> = {
  SDR_BDR: {
    label: "SDR / BDR",
    shortLabel: "SDR / BDR",
    badge: "Pipeline & SQO Scorecard",
    description:
      "Highlights quarterly/annual SQO or meeting attainment (%), sourced pipeline ($), and modern outbound enrichment/sequencing stack.",
  },
  ACCOUNT_EXECUTIVE: {
    label: "Account Executive",
    shortLabel: "Account Executive",
    badge: "Multi-Year Quota Scorecard",
    description:
      "Highlights multi-year attainment honesty, ACV, cycle length, win rate, stack rank/Club, and deal execution methodologies.",
  },
  CUSTOMER_SUCCESS: {
    label: "Customer Success / AM",
    shortLabel: "Customer Success / AM",
    badge: "Paired NRR + GRR Scorecard",
    description:
      "Highlights ARR book size, account load, paired NRR + GRR churn control, expansion ARR, and scalable CS playbooks.",
  },
  GENERAL: {
    label: "General / Cross-Functional",
    shortLabel: "General / Cross-Functional",
    badge: "Flexible Scope & KPI Header",
    description:
      "For any other or non-GTM role: a clean scope header (segment, stakeholders, remit) with your own domain KPIs and front-loaded XYZ / CAR bullets.",
  },
  SALES_DEVELOPMENT_MANAGER: {
    label: "Sales Development Manager",
    shortLabel: "Sales Development Manager",
    badge: "Team Pipeline, Rep Attainment & Ramp Scorecard",
    description:
      "Highlights reps managed, team quota attainment, % of reps at quota, team pipeline sourced, ramp time and SQO conversion, plus coaching programs and stack.",
  },
  SALES_ENABLEMENT: {
    label: "Sales Enablement",
    shortLabel: "Sales Enablement",
    badge: "Ramp Reduction, Methodology Adoption & Win-Rate Impact Scorecard",
    description:
      "Highlights the org you supported, ramp-time reduction, adoption or certification %, and win-rate or quota lift from the programs you built.",
  },
  REVOPS: {
    label: "RevOps / Revenue Operations",
    shortLabel: "RevOps",
    badge: "Full-Funnel Systems, Forecast Accuracy & Pipeline Velocity Scorecard",
    description:
      "Highlights the GTM org or revenue scale you supported, forecast accuracy, funnel conversion lift and cycle or efficiency gains from your systems.",
  },
  SALES_OPS_MANAGEMENT: {
    label: "Sales Operations Management",
    shortLabel: "Sales Ops Management",
    badge: "Territory/Quota Planning, Comp & Deal Desk Leadership Scorecard",
    description:
      "Highlights the team or org supported, forecast accuracy, deal desk SLA turnaround and territory / quota planning scope.",
  },
};

export const trackLabel = (t: RoleTrack): string => ROLE_TRACK_META[t].label;

/** The scorecard a role is measured on: its own type, else (legacy drafts) the target track. */
export function effectiveTrackOf(resume: Pick<ResumeData, "roleTrack">, entry: Pick<WorkExperienceEntry, "roleTrackOverride">): RoleTrack {
  return entry.roleTrackOverride ?? resume.roleTrack;
}

// ---------------------------------------------------------------------------------------------
// Smart title -> scorecard suggestion (never applied automatically)
// ---------------------------------------------------------------------------------------------

interface TitleRule {
  track: RoleTrack;
  test: RegExp;
}

const LEAD_WORDS = String.raw`(?:manager|mgr|lead|leader|director|head|supervisor|vp|vice president)`;
const SDR_WORDS = String.raw`(?:sdrs?|bdrs?|xdrs?|sales development(?: reps?| representatives?)?|business development reps?|business development representatives?|outbound(?: sales)?)`;

/**
 * Ordered: leadership and operations titles are tested BEFORE the individual-contributor
 * patterns, so "Sales Development Manager" is not read as an SDR title and "Sales Operations
 * Manager" is not read as a generic sales title.
 */
const TITLE_RULES: TitleRule[] = [
  {
    track: "SALES_DEVELOPMENT_MANAGER",
    test: new RegExp(
      String.raw`\b(?:${SDR_WORDS}\s*(?:team\s+)?${LEAD_WORDS}|${LEAD_WORDS}\s*(?:,|of|-|–)?\s*(?:global\s+)?${SDR_WORDS})\b`,
      "i"
    ),
  },
  {
    track: "SALES_ENABLEMENT",
    test: /\b(?:(?:sales|revenue|gtm|go-to-market|field|partner|commercial)\s+enablement|enablement\s+(?:manager|lead|director|specialist|partner|program manager|consultant|coordinator)|head of enablement|sales\s+(?:trainer|training(?:\s+manager)?|coaching\s+(?:manager|lead))|sales readiness)\b/i,
  },
  {
    track: "REVOPS",
    test: /\b(?:rev\s?ops|revenue operations|revenue systems|gtm\s+(?:operations|ops|systems)|go-to-market\s+(?:operations|systems)|crm\s+(?:administrator|admin|manager|architect)|salesforce\s+(?:administrator|admin|architect|developer)|marketing\s+op(?:eration)?s)\b/i,
  },
  {
    track: "SALES_OPS_MANAGEMENT",
    test: /\b(?:sales\s+op(?:eration)?s|sales strategy\s+(?:&|and)\s+op(?:eration)?s|sales planning|deal desk|(?:sales\s+)?compensation\s+(?:analyst|manager|lead|director)|incentive compensation|commercial operations)\b/i,
  },
  {
    track: "SDR_BDR",
    test: /\b(?:sdr|bdr|xdr|sales development(?:\s+rep(?:resentative)?)?|business development rep(?:resentative)?|outbound (?:sales )?rep(?:resentative)?|(?:lead|market) development rep(?:resentative)?)\b/i,
  },
  {
    track: "ACCOUNT_EXECUTIVE",
    // Same as the original import pattern: generic "Sales Representative" stays ambiguous.
    test: /\b(?:account executive|enterprise ae|mid-market ae|smb ae|strategic ae|closing ae|ae|sales executive|territory sales)\b/i,
  },
  {
    track: "CUSTOMER_SUCCESS",
    test: /\b(?:customer success|csm|client success|account manager|renewals? manager|customer growth)\b/i,
  },
];

/** Titles that look commercial but are ambiguous (e.g. "Business Development Manager"): no suggestion. */
const COMMERCIAL_WORDS =
  /\b(?:sales|selling|account|accounts|revenue|customer|client|business development|partner(?:ship)?s?|channel|commercial|quota|pipeline|deal|territory|go-to-market|gtm|growth|success|enablement|ops)\b/i;

export interface ScorecardSuggestion {
  track: RoleTrack;
  label: string;
  /** Plain-words reason shown on the chip. */
  reason: string;
}

/**
 * Suggests the scorecard type a job title most likely used. Returns null for empty or ambiguous
 * titles. Clearly non-GTM titles ("Store Manager", "Software Engineer") suggest GENERAL.
 * Deterministic; it only ever SUGGESTS — the editor shows a one-click chip and never overwrites.
 */
export function suggestScorecardForTitle(title: string): ScorecardSuggestion | null {
  const t = (title ?? "").replace(/\s+/g, " ").trim();
  if (t.length < 2 || !/\p{L}{2,}/u.test(t)) return null;
  for (const rule of TITLE_RULES) {
    if (rule.test.test(t)) {
      return { track: rule.track, label: trackLabel(rule.track), reason: `Title looks like ${trackLabel(rule.track)}` };
    }
  }
  if (COMMERCIAL_WORDS.test(t)) return null;
  return { track: "GENERAL", label: trackLabel("GENERAL"), reason: "Title looks like a non-GTM role" };
}

/**
 * The chip to show on a role card: only when the title suggests a different scorecard than the
 * one the role is currently measured on. `dismissed` lets the editor hide a chip the user
 * declined for that exact title.
 */
export function scorecardSuggestionFor(
  resume: Pick<ResumeData, "roleTrack">,
  entry: Pick<WorkExperienceEntry, "roleTitle" | "roleTrackOverride">
): ScorecardSuggestion | null {
  const s = suggestScorecardForTitle(entry.roleTitle);
  if (!s) return null;
  return s.track === effectiveTrackOf(resume, entry) ? null : s;
}

/** Applies a role's scorecard type explicitly (the chip's one-click action). Pure. */
export function setRoleScorecard(entry: WorkExperienceEntry, track: RoleTrack): WorkExperienceEntry {
  return entry.roleTrackOverride === track ? entry : { ...entry, roleTrackOverride: track };
}

/**
 * Changes the Target Role Track WITHOUT changing any past job's scorecard. Roles that still
 * follow the target implicitly (legacy drafts: no `roleTrackOverride`) are first pinned to the
 * track they were measured on, so their header, guardrails and evidence stay exactly as the
 * candidate entered them. Pure: returns a new object; no metric or text field is touched.
 */
export function retargetResume(resume: ResumeData, next: RoleTrack): ResumeData {
  if (resume.roleTrack === next) return resume;
  const previous = resume.roleTrack;
  return {
    ...resume,
    roleTrack: next,
    workExperience: resume.workExperience.map((e) =>
      e.roleTrackOverride ? e : { ...e, roleTrackOverride: previous }
    ),
  };
}

// ---------------------------------------------------------------------------------------------
// Role-level scorecard tags (methods / programs / remits and products), by the role's own track
// ---------------------------------------------------------------------------------------------

export interface ScorecardTags {
  /** Methodologies, programs, scalable systems or remits the candidate selected. */
  methods: string[];
  /** Products the candidate selected for this role. */
  tools: string[];
}

/**
 * Products that live in a track's stack array but are motions, not tools (SDR `outboundMotionTags`).
 * Excluded wherever the app lists "tools" (picker, Skills sync); still returned by scorecardTagsFor
 * so existing consumers keep their behavior.
 */
export const SDR_MOTION_TAGS = ["Intent Triggers", "Waterfall Enrichment"] as const;
export const NON_PRODUCT_STACK_TAGS: readonly string[] = SDR_MOTION_TAGS;

/**
 * The role's own selected methods and tools. `tools` is the union of the track's legacy typed
 * array and `scopeHeader.roleTools` (the any-track picker), alias-normalized and de-duplicated
 * case-insensitively. Identical to the pre-catalog result when `roleTools` is absent.
 */
export function scorecardTagsFor(scope: ScopeHeader, track: RoleTrack): ScorecardTags {
  const base = legacyScorecardTags(scope, track);
  const extra = scope.roleTools ?? [];
  if (!extra.length) return base;
  return { methods: base.methods, tools: dedupeToolsCi([...base.tools, ...extra]) };
}

function legacyScorecardTags(scope: ScopeHeader, track: RoleTrack): ScorecardTags {
  switch (track) {
    case "ACCOUNT_EXECUTIVE":
      return { methods: [...scope.ae.methodologies], tools: [...scope.ae.tools] };
    case "SDR_BDR":
      return { methods: [], tools: [...scope.sdr.outboundMotionTags] };
    case "CUSTOMER_SUCCESS":
      return { methods: [...scope.cs.scalableSystems], tools: [...scope.cs.tools] };
    case "SALES_DEVELOPMENT_MANAGER": {
      const s = sdmOf(scope);
      return { methods: [...s.programsAndCoaching], tools: [...s.tools] };
    }
    case "SALES_ENABLEMENT": {
      const s = enablementOf(scope);
      return { methods: [...s.programsBuilt], tools: [...s.tools] };
    }
    case "REVOPS": {
      const s = revopsOf(scope);
      return { methods: [...s.coreRemit], tools: [...s.tools] };
    }
    case "SALES_OPS_MANAGEMENT": {
      const s = salesOpsOf(scope);
      return { methods: [...s.coreRemit], tools: [...s.tools] };
    }
    default:
      return { methods: [], tools: [] };
  }
}

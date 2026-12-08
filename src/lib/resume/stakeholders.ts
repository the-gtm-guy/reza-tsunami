/**
 * Canonical Hiring Stakeholder Registry, Priority Signals (#1–#5), Field Highlighting,
 * Role Coverage Evaluator & Cross-Stakeholder Resume-vs-LinkedIn Placement Matrix.
 *
 * Pure and deterministic. Imports ONLY types from `resumeSchema.ts` so `resumeSchema.ts` can
 * safely import `STAKEHOLDER_LENSES` and `GTM_MOTIONS` without circular module initialization.
 */
import type {
  AcvBand,
  ResumeData,
  RoleTrack,
  ScopeHeader,
  WorkExperienceEntry,
} from "../schema/resumeSchema.ts";
import { aeEffectivePct, hasAePeriodYear } from "./aePeriods.ts";
import { hasQuotaValue, isCompleteQuotaPeriod, quotaPeriodsOf } from "./quotaPeriods.ts";
import { selectedToolsOf } from "./roleTools.ts";

// ---------------------------------------------------------------------------
// 1. Enums & Shared Proof Field Reader
// ---------------------------------------------------------------------------

export const STAKEHOLDER_LENSES = [
  "RECRUITER",
  "SALES_LEADER",
  "SDR_MANAGER",
  "CROSS_STAKEHOLDER",
] as const;

export type StakeholderLens = (typeof STAKEHOLDER_LENSES)[number];
export type IndividualStakeholderLens = Exclude<StakeholderLens, "CROSS_STAKEHOLDER">;

export const INDIVIDUAL_STAKEHOLDER_LENSES: readonly IndividualStakeholderLens[] = [
  "RECRUITER",
  "SALES_LEADER",
  "SDR_MANAGER",
] as const;

export const GTM_MOTIONS = ["OUTBOUND", "INBOUND", "HYBRID"] as const;
export type GtmMotion = (typeof GTM_MOTIONS)[number];

export const GTM_MOTION_LABELS: Record<GtmMotion, string> = {
  OUTBOUND: "Outbound",
  INBOUND: "Inbound",
  HYBRID: "Hybrid",
};

export interface ProofMetricsView {
  motion: GtmMotion | null;
  teamRank: string;
  avgAcvUsd: number | null;
  acvBand: AcvBand | null;
  qualifiedMeetingsPerMonth: number | null;
  closedWonArrInfluencedUsd: number | null;
  showRatePct: number | null;
  aeAcceptanceRatePct: number | null;
  oppToCloseRatePct: number | null;
  conversationToMeetingPct: number | null;
  coldEmailReplyRatePct: number | null;
  activityToMeetingRatio: string;
  rampSpeed: string;
  inboundSla: string;
  progressionNote: string;
}

/**
 * Reads the additive optional GTM proof fields from `ScopeHeader` (falling back to `scope.sdr`
 * when a caller populated SDR-scoped proof fields directly). Never mutates or invents defaults.
 */
export function proofMetricsOf(scope: ScopeHeader): ProofMetricsView {
  const sdr = scope.sdr;
  return {
    motion: scope.motion ?? sdr.motion ?? null,
    teamRank: (scope.teamRank ?? sdr.teamRank ?? "").trim(),
    avgAcvUsd: scope.avgAcvUsd ?? sdr.avgAcvUsd ?? null,
    acvBand: scope.acvBand ?? sdr.acvBand ?? null,
    qualifiedMeetingsPerMonth: scope.qualifiedMeetingsPerMonth ?? sdr.qualifiedMeetingsPerMonth ?? null,
    closedWonArrInfluencedUsd: scope.closedWonArrInfluencedUsd ?? sdr.closedWonArrInfluencedUsd ?? null,
    showRatePct: scope.showRatePct ?? sdr.showRatePct ?? null,
    aeAcceptanceRatePct: scope.aeAcceptanceRatePct ?? sdr.aeAcceptanceRatePct ?? null,
    oppToCloseRatePct: scope.oppToCloseRatePct ?? sdr.oppToCloseRatePct ?? null,
    conversationToMeetingPct: scope.conversationToMeetingPct ?? sdr.conversationToMeetingPct ?? null,
    coldEmailReplyRatePct: scope.coldEmailReplyRatePct ?? sdr.coldEmailReplyRatePct ?? null,
    activityToMeetingRatio: (scope.activityToMeetingRatio ?? sdr.activityToMeetingRatio ?? "").trim(),
    rampSpeed: (scope.rampSpeed ?? sdr.rampSpeed ?? "").trim(),
    inboundSla: (scope.inboundSla ?? sdr.inboundSla ?? "").trim(),
    progressionNote: (scope.progressionNote ?? sdr.progressionNote ?? "").trim(),
  };
}

// ---------------------------------------------------------------------------
// 2. Stakeholder Definitions & Ordered Signals (#1–#5)
// ---------------------------------------------------------------------------

export type SignalRank = 1 | 2 | 3 | 4 | 5;

export type StakeholderFieldKey =
  | "quotaAttainment"
  | "teamRank"
  | "pipelineSourced"
  | "closedWonArrInfluencedUsd"
  | "showRatePct"
  | "aeAcceptanceRatePct"
  | "oppToCloseRatePct"
  | "qualifiedMeetingsPerMonth"
  | "segmentOrTerritory"
  | "avgAcvUsd"
  | "motion"
  | "targetPersona"
  | "conversationToMeetingPct"
  | "coldEmailReplyRatePct"
  | "activityToMeetingRatio"
  | "rampSpeed"
  | "inboundSla"
  | "progressionNote"
  | "dates"
  | "roleTools"
  | "methodologies"
  | "outboundMotionTags"
  | "skills"
  | "bullets";

export interface StakeholderSignalSpec {
  id: string;
  rank: SignalRank;
  title: string;
  description: string;
  fieldKeys: readonly StakeholderFieldKey[];
  /** For CROSS_STAKEHOLDER #1 sub-signals, names the owning stakeholder lens. */
  ownerLens?: IndividualStakeholderLens;
}

export interface StakeholderLensMeta {
  id: StakeholderLens;
  /** Dropdown menu label, e.g. "Recruiter (Talent Acquisition)". */
  label: string;
  /** Removable chip label, e.g. "Recruiter" or "Cross-Stakeholder (All 3)". */
  chipLabel: string;
  /** Audience tag used on inline field badges, e.g. "Recruiter", "Sales Leader", "SDR Manager". */
  audienceTag: string;
  subtitle: string;
  goal: string;
  /** Strictly ordered #1 -> #5 priority signals. */
  signals: readonly StakeholderSignalSpec[];
}

export const STAKEHOLDER_META: Record<StakeholderLens, StakeholderLensMeta> = {
  RECRUITER: {
    id: "RECRUITER",
    label: "Recruiter (Talent Acquisition)",
    chipLabel: "Recruiter",
    audienceTag: "Recruiter",
    subtitle: "Talent Acquisition",
    goal: "10-second search-matched, low-risk screen.",
    signals: [
      {
        id: "recruiter-1-attainment-rank",
        rank: 1,
        title: "Consistent Quota Attainment (%) & Team Ranking",
        description: "Multi-period attainment percentages and verified stack rank or Club standing.",
        fieldKeys: ["quotaAttainment", "teamRank"],
        ownerLens: "RECRUITER",
      },
      {
        id: "recruiter-2-scope-acv-motion-persona",
        rank: 2,
        title: "Segment, ACV, Motion & Buyer Persona",
        description: "Market segment, deal size / ACV band, Outbound/Inbound/Hybrid motion, and target buyer titles.",
        fieldKeys: ["segmentOrTerritory", "avgAcvUsd", "motion", "targetPersona"],
        ownerLens: "RECRUITER",
      },
      {
        id: "recruiter-3-meetings-pipeline",
        rank: 3,
        title: "Top-Line Output (Qualified Meetings/Month & Sourced Pipeline $)",
        description: "Monthly qualified meeting volume and verified sourced pipeline.",
        fieldKeys: ["qualifiedMeetingsPerMonth", "pipelineSourced"],
        ownerLens: "RECRUITER",
      },
      {
        id: "recruiter-4-stack-methodology",
        rank: 4,
        title: "Tech Stack & Sales Methodology Keywords",
        description: "Role-verified GTM tools, CRM/sequencing fluency, and qualification methodologies.",
        fieldKeys: ["roleTools", "methodologies", "skills"],
        ownerLens: "RECRUITER",
      },
      {
        id: "recruiter-5-tenure-progression",
        rank: 5,
        title: "Tenure Stability & Career Progression",
        description: "Confirmed MM/YYYY employment dates and internal promotions or scope expansion.",
        fieldKeys: ["dates", "progressionNote"],
        ownerLens: "RECRUITER",
      },
    ],
  },
  SALES_LEADER: {
    id: "SALES_LEADER",
    label: "Sales Leader (VP Sales / CRO / Director)",
    chipLabel: "Sales Leader",
    audienceTag: "Sales Leader",
    subtitle: "VP Sales / CRO / Director",
    goal: "Revenue ROI, AE calendar protection, and future AE upside.",
    signals: [
      {
        id: "sales-leader-1-pipeline-arr",
        rank: 1,
        title: "Sourced Pipeline ($) & Closed-Won ARR Influenced",
        description: "Qualified pipeline created and closed-won revenue influenced from sourced opportunities.",
        fieldKeys: ["pipelineSourced", "closedWonArrInfluencedUsd"],
        ownerLens: "SALES_LEADER",
      },
      {
        id: "sales-leader-2-attainment-ramp-rank",
        rank: 2,
        title: "Quota Attainment (%) Relative to Ramp & Team Baseline",
        description: "Sustained attainment across quarters alongside ramp speed and team benchmark rank.",
        fieldKeys: ["quotaAttainment", "rampSpeed", "teamRank"],
        ownerLens: "SALES_LEADER",
      },
      {
        id: "sales-leader-3-acceptance-close-quality",
        rank: 3,
        title: "AE Acceptance Rate & Opportunity-to-Close Quality",
        description: "SAO / AE acceptance rate and downstream opportunity-to-close conversion.",
        fieldKeys: ["aeAcceptanceRatePct", "oppToCloseRatePct"],
        ownerLens: "SALES_LEADER",
      },
      {
        id: "sales-leader-4-acv-buyer-seniority",
        rank: 4,
        title: "Average Deal Size (ACV) & Seniority of Buyers Reached",
        description: "Average contract value (or masked ACV band) and C-level / VP buyer personas engaged.",
        fieldKeys: ["avgAcvUsd", "targetPersona", "segmentOrTerritory"],
        ownerLens: "SALES_LEADER",
      },
      {
        id: "sales-leader-5-playbook-multiplier",
        rank: 5,
        title: "Playbook & System Contributions (Force Multiplier)",
        description: "Repeatable playbooks, messaging systems, or peer onboarding wins in XYZ/CAR bullets.",
        fieldKeys: ["bullets", "methodologies"],
        ownerLens: "SALES_LEADER",
      },
    ],
  },
  SDR_MANAGER: {
    id: "SDR_MANAGER",
    label: "SDR Manager (Sales Floor)",
    chipLabel: "SDR Manager",
    audienceTag: "SDR Manager",
    subtitle: "Sales Floor",
    goal: "Fast ramp, daily discipline, clean AE handoffs, coachability.",
    signals: [
      {
        id: "sdr-manager-1-show-acceptance",
        rank: 1,
        title: "Meetings Held (Show Rate %) & AE Acceptance Rate (SAOs)",
        description: "Show rate on booked meetings, AE handoff acceptance rate, and monthly held volume.",
        fieldKeys: ["showRatePct", "aeAcceptanceRatePct", "qualifiedMeetingsPerMonth"],
        ownerLens: "SDR_MANAGER",
      },
      {
        id: "sdr-manager-2-conversion-efficiency",
        rank: 2,
        title: "Conversion Efficiency (Conversation-to-Meeting %, Cold Email Reply Rate %, Activity-to-Meeting Ratio)",
        description: "Connect-to-meeting %, outbound email reply rate %, and activity-to-meeting efficiency.",
        fieldKeys: ["conversationToMeetingPct", "coldEmailReplyRatePct", "activityToMeetingRatio"],
        ownerLens: "SDR_MANAGER",
      },
      {
        id: "sdr-manager-3-multichannel-cadence",
        rank: 3,
        title: "Sustained Multi-Channel Execution & Cadence Discipline",
        description: "Outbound/Hybrid motion, trigger/enrichment plays, and multi-channel outcome bullets.",
        fieldKeys: ["motion", "outboundMotionTags", "bullets"],
        ownerLens: "SDR_MANAGER",
      },
      {
        id: "sdr-manager-4-ramp-sla",
        rank: 4,
        title: "Ramp Speed & Inbound Speed-to-Lead SLA",
        description: "Time to full quota productivity and inbound lead response SLA.",
        fieldKeys: ["rampSpeed", "inboundSla"],
        ownerLens: "SDR_MANAGER",
      },
      {
        id: "sdr-manager-5-crm-tools-coaching",
        rank: 5,
        title: "CRM Hygiene, Tool Mastery & Coaching Engagement",
        description: "Verified CRM, sequencing, enrichment, and conversation-intelligence stack.",
        fieldKeys: ["roleTools", "skills"],
        ownerLens: "SDR_MANAGER",
      },
    ],
  },
  CROSS_STAKEHOLDER: {
    id: "CROSS_STAKEHOLDER",
    label: "Cross-Stakeholder (All 3 — #1 Signals)",
    chipLabel: "Cross-Stakeholder (All 3)",
    audienceTag: "All Stakeholders",
    subtitle: "Recruiter + Sales Leader + SDR Manager",
    goal: "Simultaneously highlights every stakeholder's #1 signal, followed by Segment/ACV/Motion/Persona, Conversion Efficiency, Ramp/Playbook wins, and Tech Stack/Methodologies.",
    signals: [
      {
        id: "cross-1-all-top-signals",
        rank: 1,
        title:
          "Every Stakeholder's #1 Signal: Quota Attainment % & Team Rank [Recruiter #1] · Sourced Pipeline $ & Closed-Won ARR Influenced [Sales Leader #1] · Show Rate % & AE Acceptance Rate [SDR Manager #1]",
        description:
          "Front-loads all three hiring decision-makers' #1 proof points simultaneously.",
        fieldKeys: [
          "quotaAttainment",
          "teamRank",
          "pipelineSourced",
          "closedWonArrInfluencedUsd",
          "showRatePct",
          "aeAcceptanceRatePct",
          "qualifiedMeetingsPerMonth",
        ],
      },
      {
        id: "cross-2-scope-acv-motion-persona",
        rank: 2,
        title: "Segment, ACV, Motion & Buyer Persona",
        description: "Territory/segment, deal size or ACV band, Outbound/Inbound/Hybrid motion, and buyer seniority.",
        fieldKeys: ["segmentOrTerritory", "avgAcvUsd", "motion", "targetPersona"],
      },
      {
        id: "cross-3-conversion-efficiency",
        rank: 3,
        title: "Conversion Efficiency (Conversation-to-Meeting %, Cold Email Reply Rate %, Activity Ratio & Opp-to-Close %)",
        description: "Funnel conversion rates proving high-signal targeting rather than vanity volume.",
        fieldKeys: [
          "conversationToMeetingPct",
          "coldEmailReplyRatePct",
          "activityToMeetingRatio",
          "oppToCloseRatePct",
        ],
      },
      {
        id: "cross-4-ramp-playbook",
        rank: 4,
        title: "Ramp Speed, Inbound SLA & Playbook Wins",
        description: "Fast time-to-quota, speed-to-lead discipline, and repeatable XYZ/CAR playbook wins.",
        fieldKeys: ["rampSpeed", "inboundSla", "outboundMotionTags", "bullets"],
      },
      {
        id: "cross-5-stack-methodologies",
        rank: 5,
        title: "Tech Stack, Methodologies & Career Progression",
        description: "Verified role tools, sales methodologies, Skills sync, and tenure/promotion proof.",
        fieldKeys: ["roleTools", "methodologies", "skills", "progressionNote", "dates"],
      },
    ],
  },
};

/** Dropdown menu order: Cross-Stakeholder unified view first, then the 3 individual lenses. */
export const STAKEHOLDER_DROPDOWN_ORDER: readonly StakeholderLens[] = [
  "CROSS_STAKEHOLDER",
  "RECRUITER",
  "SALES_LEADER",
  "SDR_MANAGER",
] as const;

// ---------------------------------------------------------------------------
// 3. Cross-Stakeholder Resume vs. LinkedIn Placement Matrix
// ---------------------------------------------------------------------------

export interface StakeholderPlacementRow {
  id: string;
  priorityRank: SignalRank;
  proofPoint: string;
  stakeholders: readonly IndividualStakeholderLens[];
  stakeholderBadges: readonly string[];
  resumePlacement: string;
  linkedinPlacement: string;
  maskingRule: string;
  /** Recommended resume bullet slot (1–4) when tailoring with active stakeholders, or null for header/skills-only signals. */
  recommendedBulletSlot: 1 | 2 | 3 | 4 | null;
  fieldKeys: readonly StakeholderFieldKey[];
}

export const CROSS_STAKEHOLDER_PLACEMENT_MATRIX: readonly StakeholderPlacementRow[] = [
  {
    id: "matrix-quota-rank",
    priorityRank: 1,
    proofPoint: "Quota Attainment (%) & Team Ranking",
    stakeholders: ["RECRUITER", "SALES_LEADER"],
    stakeholderBadges: ["Recruiter #1", "Sales Leader #2"],
    resumePlacement: "Scope & Attainment Header · 2-Line Performance Snapshot · Bullet #1",
    linkedinPlacement: "Headline whole-range anchor · About top 3 lines · Experience scorecard highlight",
    maskingRule: "Percentages, period labels, and dollar-free rankings stay visible when masked.",
    recommendedBulletSlot: 1,
    fieldKeys: ["quotaAttainment", "teamRank"],
  },
  {
    id: "matrix-pipeline-arr",
    priorityRank: 1,
    proofPoint: "Sourced Pipeline ($) & Closed-Won ARR Influenced",
    stakeholders: ["SALES_LEADER", "RECRUITER"],
    stakeholderBadges: ["Sales Leader #1", "Recruiter #3"],
    resumePlacement: "Scope & Attainment Header · 2-Line Performance Snapshot · Bullet #1 (unmasked)",
    linkedinPlacement: "Experience highlight when unmasked; omitted when Confidentiality Mode is on",
    maskingRule: "Omitted everywhere (Header, Snapshot, LinkedIn) when Mask Raw Dollar Quotas is active.",
    recommendedBulletSlot: 1,
    fieldKeys: ["pipelineSourced", "closedWonArrInfluencedUsd"],
  },
  {
    id: "matrix-show-acceptance",
    priorityRank: 1,
    proofPoint: "Meetings Held (Show Rate %) & AE Acceptance Rate (SAOs)",
    stakeholders: ["SDR_MANAGER", "SALES_LEADER"],
    stakeholderBadges: ["SDR Manager #1", "Sales Leader #3"],
    resumePlacement: "Scope & Attainment Header · 2-Line Performance Snapshot · Bullet #2",
    linkedinPlacement: "Experience recruiter highlight #2 & About proof points",
    maskingRule: "100% mask-safe percentages and monthly meeting counts stay intact.",
    recommendedBulletSlot: 2,
    fieldKeys: ["showRatePct", "aeAcceptanceRatePct", "qualifiedMeetingsPerMonth"],
  },
  {
    id: "matrix-scope-acv-motion",
    priorityRank: 2,
    proofPoint: "Segment, ACV / Deal Band, Motion & Buyer Persona",
    stakeholders: ["RECRUITER", "SALES_LEADER", "SDR_MANAGER"],
    stakeholderBadges: ["Recruiter #2", "SDR Manager #3", "Sales Leader #4"],
    resumePlacement: "Scope & Attainment Header (Scope segment) · 2-Line Performance Snapshot",
    linkedinPlacement: "Headline ICP & Motion · About top 3 lines · Buyer-safe Role Intro",
    maskingRule: "Raw avgAcvUsd converts automatically to a standard or custom ACV band when masked.",
    recommendedBulletSlot: null,
    fieldKeys: ["segmentOrTerritory", "avgAcvUsd", "motion", "targetPersona"],
  },
  {
    id: "matrix-conversion-efficiency",
    priorityRank: 3,
    proofPoint: "Conversion Efficiency (Conv→Meeting %, Cold Email Reply %, Activity Ratio, Opp→Close %)",
    stakeholders: ["SDR_MANAGER", "SALES_LEADER"],
    stakeholderBadges: ["SDR Manager #2", "Sales Leader #3"],
    resumePlacement: "Bullet #3 (front-loaded XYZ outcome) · Role Commercial Proof Header",
    linkedinPlacement: "Experience recruiter highlight #3 (non-verbatim adapted highlight)",
    maskingRule: "Percentages stay intact; free-text activity ratios pass stripMoneyClauses().",
    recommendedBulletSlot: 3,
    fieldKeys: [
      "conversationToMeetingPct",
      "coldEmailReplyRatePct",
      "activityToMeetingRatio",
      "oppToCloseRatePct",
    ],
  },
  {
    id: "matrix-ramp-playbook",
    priorityRank: 4,
    proofPoint: "Ramp Speed, Inbound Speed-to-Lead SLA & Playbook / Mentoring Wins",
    stakeholders: ["SDR_MANAGER", "SALES_LEADER"],
    stakeholderBadges: ["Sales Leader #2 & #5", "SDR Manager #4"],
    resumePlacement: "Scope & Attainment Header · Bullet #4 (XYZ or CAR force-multiplier win)",
    linkedinPlacement: "Experience highlight #4 · About below-the-fold proof",
    maskingRule: "Free-text ramp and SLA fields pass stripMoneyClauses() so no user-typed $ leaks.",
    recommendedBulletSlot: 4,
    fieldKeys: ["rampSpeed", "inboundSla", "bullets"],
  },
  {
    id: "matrix-stack-progression",
    priorityRank: 5,
    proofPoint: "Verified Tech Stack, Methodologies & Career Progression",
    stakeholders: ["RECRUITER", "SDR_MANAGER"],
    stakeholderBadges: ["Recruiter #4 & #5", "SDR Manager #5"],
    resumePlacement: "Skills section & inline method clause of XYZ bullets (never in Scope Header)",
    linkedinPlacement: "Headline & About top-3-lines search terms · Experience tools line · Top Pinned Skills",
    maskingRule: "Role-scoped verified tools only; progressionNote passes stripMoneyClauses().",
    recommendedBulletSlot: null,
    fieldKeys: ["roleTools", "methodologies", "skills", "progressionNote", "dates"],
  },
] as const;

// ---------------------------------------------------------------------------
// 4. Selection State Helpers
// ---------------------------------------------------------------------------

const LENS_SET = new Set<string>(STAKEHOLDER_LENSES);

export function normalizeActiveStakeholders(
  lenses?: readonly StakeholderLens[] | null
): StakeholderLens[] {
  if (!lenses || lenses.length === 0) return [];
  const seen = new Set<StakeholderLens>();
  const out: StakeholderLens[] = [];
  for (const l of lenses) {
    if (LENS_SET.has(l) && !seen.has(l)) {
      seen.add(l);
      out.push(l);
    }
  }
  return out;
}

/**
 * True when `CROSS_STAKEHOLDER` is selected OR all 3 individual stakeholder lenses are selected.
 */
export function isCrossStakeholderActive(
  lenses?: readonly StakeholderLens[] | null
): boolean {
  const norm = normalizeActiveStakeholders(lenses);
  if (norm.includes("CROSS_STAKEHOLDER")) return true;
  return INDIVIDUAL_STAKEHOLDER_LENSES.every((l) => norm.includes(l));
}

export function addStakeholderLens(
  current: readonly StakeholderLens[] | undefined,
  lens: StakeholderLens
): StakeholderLens[] {
  const norm = normalizeActiveStakeholders(current);
  if (lens === "CROSS_STAKEHOLDER") {
    return ["CROSS_STAKEHOLDER"];
  }
  // If switching from the unified Cross-Stakeholder chip to a specific individual lens, start from that lens;
  // otherwise append the individual lens cleanly.
  const withoutCross = norm.filter((l) => l !== "CROSS_STAKEHOLDER");
  if (withoutCross.includes(lens)) return withoutCross;
  return [...withoutCross, lens];
}

export function removeStakeholderLens(
  current: readonly StakeholderLens[] | undefined,
  lens: StakeholderLens
): StakeholderLens[] {
  return normalizeActiveStakeholders(current).filter((l) => l !== lens);
}

// ---------------------------------------------------------------------------
// 5. Dynamic Field Highlighting (`#1` First)
// ---------------------------------------------------------------------------

export interface StakeholderFieldBadgeSpec {
  rank: SignalRank;
  lens: StakeholderLens;
  audience: string;
  label: string;
  signalTitle: string;
}

export interface StakeholderFieldHighlight {
  fieldKey: StakeholderFieldKey;
  /** Highest priority rank across active lenses (1 is highest). */
  highestRank: SignalRank;
  /** Audience tags ordered `#1` first. */
  audiences: string[];
  /** All matching badges ordered `#1` first. */
  badges: StakeholderFieldBadgeSpec[];
  /** Concise inline badge text rendered beside the field label. */
  primaryBadgeLabel: string;
}

const LENS_SORT_ORDER: Record<StakeholderLens, number> = {
  CROSS_STAKEHOLDER: 0,
  RECRUITER: 1,
  SALES_LEADER: 2,
  SDR_MANAGER: 3,
};

/**
 * Maps each Tab 1 field key to its highest priority badge(s) (`#1`–`#5`) and audience tag(s),
 * ordered `#1` first. When `CROSS_STAKEHOLDER` (or all 3 individual lenses) is active, every
 * stakeholder's `#1` signal fields simultaneously highlight at `highestRank: 1`.
 */
export function getStakeholderFieldHighlights(
  activeLenses?: readonly StakeholderLens[] | null
): Partial<Record<StakeholderFieldKey, StakeholderFieldHighlight>> {
  const norm = normalizeActiveStakeholders(activeLenses);
  if (norm.length === 0) return {};

  const cross = isCrossStakeholderActive(norm);
  // In Cross-Stakeholder mode, evaluate all 3 individual lenses (so every stakeholder's #1 signal
  // carries its exact owner attribution AND rank 1) plus Cross-Stakeholder's #2–#5 tiers.
  const lensesToCollect: StakeholderLens[] = cross
    ? [...INDIVIDUAL_STAKEHOLDER_LENSES, "CROSS_STAKEHOLDER"]
    : norm;

  const rawByField = new Map<StakeholderFieldKey, StakeholderFieldBadgeSpec[]>();

  for (const lens of lensesToCollect) {
    const meta = STAKEHOLDER_META[lens];
    for (const sig of meta.signals) {
      // In Cross-Stakeholder mode, individual lenses contribute their #1 signals directly and
      // audience attribution, while ranks #2–#5 follow the unified Cross-Stakeholder priority order.
      if (cross && lens !== "CROSS_STAKEHOLDER" && sig.rank > 1) {
        continue;
      }
      const effectiveLens = sig.ownerLens ?? lens;
      const audience = STAKEHOLDER_META[effectiveLens].audienceTag;
      for (const key of sig.fieldKeys) {
        const list = rawByField.get(key) ?? [];
        list.push({
          rank: sig.rank,
          lens: effectiveLens,
          audience,
          label: `#${sig.rank} Signal · ${audience}`,
          signalTitle: sig.title,
        });
        rawByField.set(key, list);
      }
    }
  }

  // Also record secondary audience tags in Cross-Stakeholder mode so `audiences` reflects all lenses that care.
  const allAudiencesForField = (key: StakeholderFieldKey): string[] => {
    const sourceLenses: IndividualStakeholderLens[] = cross
      ? [...INDIVIDUAL_STAKEHOLDER_LENSES]
      : norm.filter((l): l is IndividualStakeholderLens => l !== "CROSS_STAKEHOLDER");
    const hits: Array<{ rank: SignalRank; audience: string; order: number }> = [];
    for (const l of sourceLenses) {
      for (const sig of STAKEHOLDER_META[l].signals) {
        if (sig.fieldKeys.includes(key)) {
          hits.push({
            rank: sig.rank,
            audience: STAKEHOLDER_META[l].audienceTag,
            order: LENS_SORT_ORDER[l],
          });
        }
      }
    }
    hits.sort((a, b) => a.rank - b.rank || a.order - b.order);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const h of hits) {
      if (!seen.has(h.audience)) {
        seen.add(h.audience);
        out.push(h.audience);
      }
    }
    return out;
  };

  const result: Partial<Record<StakeholderFieldKey, StakeholderFieldHighlight>> = {};

  for (const [fieldKey, badges] of rawByField.entries()) {
    badges.sort(
      (a, b) => a.rank - b.rank || LENS_SORT_ORDER[a.lens] - LENS_SORT_ORDER[b.lens]
    );
    // Deduplicate identical (rank, audience) pairs while keeping Cross-Stakeholder cleanly ordered.
    const deduped: StakeholderFieldBadgeSpec[] = [];
    const seen = new Set<string>();
    for (const b of badges) {
      if (cross && b.lens === "CROSS_STAKEHOLDER" && b.rank === 1) {
        // Specific owner #1 badges are already present; keep Cross-Stakeholder summary if multiple owners share it.
        continue;
      }
      const k = `${b.rank}|${b.audience}`;
      if (!seen.has(k)) {
        seen.add(k);
        deduped.push(b);
      }
    }
    const finalBadges = deduped.length > 0 ? deduped : [badges[0]];
    const highestRank = finalBadges[0].rank;
    const audiences = allAudiencesForField(fieldKey);
    const topRankBadges = finalBadges.filter((b) => b.rank === highestRank);

    let primaryBadgeLabel: string;
    if (cross && highestRank === 1) {
      const owners = topRankBadges
        .map((b) => b.audience)
        .filter((a) => a !== "All Stakeholders");
      if (owners.length > 1) {
        primaryBadgeLabel = `#1 Signal · All Stakeholders`;
      } else if (owners.length === 1) {
        primaryBadgeLabel = `#1 Signal · ${owners[0]}`;
      } else {
        primaryBadgeLabel = "#1 Signal · All Stakeholders";
      }
    } else if (cross) {
      primaryBadgeLabel =
        audiences.length >= 2
          ? `#${highestRank} Signal · All Stakeholders`
          : `#${highestRank} Signal · ${audiences[0] ?? "All Stakeholders"}`;
    } else if (topRankBadges.length >= 3) {
      primaryBadgeLabel = `#${highestRank} Signal · All Stakeholders`;
    } else if (topRankBadges.length === 2) {
      primaryBadgeLabel = `#${highestRank} Signal · ${topRankBadges[0].audience} + ${topRankBadges[1].audience}`;
    } else {
      primaryBadgeLabel = topRankBadges[0].label;
    }

    result[fieldKey] = {
      fieldKey,
      highestRank,
      audiences: audiences.length > 0 ? audiences : [finalBadges[0].audience],
      badges: finalBadges,
      primaryBadgeLabel,
    };
  }

  return result;
}

// ---------------------------------------------------------------------------
// 6. Role Signal Coverage & Exact DOM Focus IDs (`#1 -> #5`)
// ---------------------------------------------------------------------------

/**
 * Exact DOM element ID on Tab 1 for jumping straight to a proof field on `entry`.
 */
export function focusDomIdForField(
  resume: Pick<ResumeData, "roleTrack">,
  entry: WorkExperienceEntry,
  fieldKey: StakeholderFieldKey
): string {
  const roleId = entry.id;
  const track: RoleTrack = entry.roleTrackOverride ?? resume.roleTrack;
  switch (fieldKey) {
    case "quotaAttainment":
      if (track === "ACCOUNT_EXECUTIVE") {
        return entry.scopeHeader.ae.multiYearAttainment.length > 0
          ? `ae-year-${roleId}-0`
          : `ae-add-year-${roleId}`;
      }
      if (track === "SALES_DEVELOPMENT_MANAGER") return `sdm-team-attainment-${roleId}`;
      if (track === "CUSTOMER_SUCCESS") return `grr-pct-input-${roleId}`;
      if (track === "SALES_ENABLEMENT") return `enablement-ramp-${roleId}`;
      if (track === "REVOPS") return `revops-forecast-${roleId}`;
      if (track === "SALES_OPS_MANAGEMENT") return `salesops-forecast-${roleId}`;
      return `sdr-attainment-input-${roleId}`;
    case "teamRank":
      return track === "ACCOUNT_EXECUTIVE" ? `ae-rank-${roleId}` : `proof-team-rank-${roleId}`;
    case "pipelineSourced":
      if (track === "SALES_DEVELOPMENT_MANAGER") return `sdm-team-pipeline-${roleId}`;
      if (track === "ACCOUNT_EXECUTIVE") {
        return entry.scopeHeader.ae.multiYearAttainment.length > 0
          ? `ae-year-${roleId}-0`
          : `ae-add-year-${roleId}`;
      }
      if (track === "SDR_BDR") return `sdr-pipeline-input-${roleId}`;
      return `proof-closed-arr-influenced-${roleId}`;
    case "closedWonArrInfluencedUsd":
      return `proof-closed-arr-influenced-${roleId}`;
    case "showRatePct":
      return `proof-show-rate-${roleId}`;
    case "aeAcceptanceRatePct":
      return `proof-ae-acceptance-${roleId}`;
    case "oppToCloseRatePct":
      return `proof-opp-to-close-${roleId}`;
    case "qualifiedMeetingsPerMonth":
      return `proof-meetings-month-${roleId}`;
    case "segmentOrTerritory":
      return `scope-segment-${roleId}`;
    case "targetPersona":
      return `scope-persona-${roleId}`;
    case "avgAcvUsd":
      return track === "ACCOUNT_EXECUTIVE" ? `ae-acv-${roleId}` : `proof-avg-acv-${roleId}`;
    case "motion":
      return `proof-motion-${roleId}`;
    case "conversationToMeetingPct":
      return `proof-conv-to-meeting-${roleId}`;
    case "coldEmailReplyRatePct":
      return `proof-reply-rate-${roleId}`;
    case "activityToMeetingRatio":
      return `proof-activity-ratio-${roleId}`;
    case "rampSpeed":
      if (track === "SALES_DEVELOPMENT_MANAGER" && !proofMetricsOf(entry.scopeHeader).rampSpeed) {
        return `sdm-ramp-${roleId}`;
      }
      if (track === "SALES_ENABLEMENT" && !proofMetricsOf(entry.scopeHeader).rampSpeed) {
        return `enablement-ramp-${roleId}`;
      }
      return `proof-ramp-speed-${roleId}`;
    case "inboundSla":
      return `proof-inbound-sla-${roleId}`;
    case "progressionNote":
      return `proof-progression-${roleId}`;
    case "dates":
      return entry.datesConfirmed === false ? `dates-confirm-${roleId}` : `role-start-${roleId}`;
    case "roleTools":
      return `role-tool-search-${roleId}`;
    case "methodologies":
      return track === "ACCOUNT_EXECUTIVE" ? `ae-methodologies-${roleId}` : `role-tool-search-${roleId}`;
    case "outboundMotionTags":
      return track === "SDR_BDR" ? `sdr-motion-tags-${roleId}` : `proof-motion-${roleId}`;
    case "skills":
      return "skills-add-input";
    case "bullets":
      return `bullet-final-${roleId}-0`;
  }
}

function isFieldFilled(
  resume: Pick<ResumeData, "roleTrack" | "skills">,
  entry: WorkExperienceEntry,
  fieldKey: StakeholderFieldKey
): boolean {
  const track: RoleTrack = entry.roleTrackOverride ?? resume.roleTrack;
  const h = entry.scopeHeader;
  const p = proofMetricsOf(h);

  switch (fieldKey) {
    case "quotaAttainment": {
      if (track === "ACCOUNT_EXECUTIVE") {
        return h.ae.multiYearAttainment.some(
          (r) => r.fiscalYear.trim() !== "" && hasAePeriodYear(r) && aeEffectivePct(r) !== null
        );
      }
      if (track === "SALES_DEVELOPMENT_MANAGER") {
        const sdm = h.sdm;
        return (
          (sdm?.teamQuotaAttainmentPct ?? null) !== null ||
          (sdm?.pctRepsAtQuota ?? null) !== null ||
          (sdm?.quotaPeriods ?? []).some((r) => isCompleteQuotaPeriod(r) && r.attainmentPct !== null)
        );
      }
      if (track === "CUSTOMER_SUCCESS") {
        return h.cs.nrrPct !== null && h.cs.grrPct !== null;
      }
      if (track === "SALES_ENABLEMENT") {
        return (h.enablement?.adoptionOrCertificationPct ?? null) !== null || !!(h.enablement?.winRateOrQuotaLift ?? "").trim();
      }
      if (track === "REVOPS") {
        return (h.revops?.forecastAccuracyPct ?? null) !== null;
      }
      if (track === "SALES_OPS_MANAGEMENT") {
        return (h.salesOps?.forecastAccuracyPct ?? null) !== null;
      }
      if (track === "GENERAL") {
        return h.general.kpis.some((k) => k.label.trim() !== "" && k.value !== null);
      }
      const q = quotaPeriodsOf(h.sdr);
      return (
        h.sdr.sqoOrMeetingAttainmentPct !== null ||
        q.periods.some((r) => r.attainmentPct !== null)
      );
    }
    case "teamRank":
      return p.teamRank !== "" || (track === "ACCOUNT_EXECUTIVE" && h.ae.rankOrClub.trim() !== "");
    case "pipelineSourced": {
      if (track === "ACCOUNT_EXECUTIVE") {
        return h.ae.multiYearAttainment.some((r) => r.closedAmount !== null);
      }
      if (track === "SALES_DEVELOPMENT_MANAGER") {
        return (
          (h.sdm?.teamPipelineSourced ?? null) !== null ||
          (h.sdm?.quotaPeriods ?? []).some((r) => isCompleteQuotaPeriod(r) && r.pipelineSourced !== null)
        );
      }
      if (track === "CUSTOMER_SUCCESS") {
        return h.cs.bookSizeArr !== null || h.cs.expansionArr !== null;
      }
      const q = quotaPeriodsOf(h.sdr);
      return (
        h.sdr.pipelineSourcedUsd !== null ||
        q.periods.some((r) => hasQuotaValue(r) && r.pipelineSourced !== null)
      );
    }
    case "closedWonArrInfluencedUsd":
      return (
        p.closedWonArrInfluencedUsd !== null ||
        (track === "ACCOUNT_EXECUTIVE" && h.ae.multiYearAttainment.some((r) => r.closedAmount !== null)) ||
        (track === "CUSTOMER_SUCCESS" && h.cs.expansionArr !== null)
      );
    case "showRatePct":
      return p.showRatePct !== null;
    case "aeAcceptanceRatePct":
      return (
        p.aeAcceptanceRatePct !== null ||
        (track === "SALES_DEVELOPMENT_MANAGER" && (h.sdm?.sqoConversionRate ?? null) !== null)
      );
    case "oppToCloseRatePct":
      return p.oppToCloseRatePct !== null || (track === "ACCOUNT_EXECUTIVE" && h.ae.winRate !== null);
    case "qualifiedMeetingsPerMonth":
      return p.qualifiedMeetingsPerMonth !== null;
    case "segmentOrTerritory":
      return h.segmentOrTerritory.trim() !== "";
    case "targetPersona":
      return h.targetPersona.trim() !== "";
    case "avgAcvUsd":
      return (
        p.avgAcvUsd !== null ||
        p.acvBand !== null ||
        (track === "ACCOUNT_EXECUTIVE" && (h.ae.acv !== null || h.ae.acvBand !== null))
      );
    case "motion":
      return p.motion !== null;
    case "conversationToMeetingPct":
      return p.conversationToMeetingPct !== null;
    case "coldEmailReplyRatePct":
      return p.coldEmailReplyRatePct !== null;
    case "activityToMeetingRatio":
      return p.activityToMeetingRatio !== "";
    case "rampSpeed":
      return (
        p.rampSpeed !== "" ||
        (track === "SALES_DEVELOPMENT_MANAGER" && !!(h.sdm?.avgRampTime ?? "").trim()) ||
        (track === "SALES_ENABLEMENT" && !!(h.enablement?.rampTimeReduction ?? "").trim())
      );
    case "inboundSla":
      return (
        p.inboundSla !== "" ||
        (track === "SALES_OPS_MANAGEMENT" && !!(h.salesOps?.dealDeskSlaTurnaround ?? "").trim())
      );
    case "progressionNote":
      return p.progressionNote !== "";
    case "dates":
      return (
        entry.datesConfirmed !== false &&
        /^(0[1-9]|1[0-2])\/\d{4}$/.test(entry.startDate.trim()) &&
        (entry.endDate.trim() === "Present" || /^(0[1-9]|1[0-2])\/\d{4}$/.test(entry.endDate.trim()))
      );
    case "roleTools":
      return selectedToolsOf(h, track).length > 0;
    case "methodologies":
      return (
        h.ae.methodologies.length > 0 ||
        h.cs.scalableSystems.length > 0 ||
        (h.sdm?.programsAndCoaching.length ?? 0) > 0 ||
        (h.enablement?.programsBuilt.length ?? 0) > 0 ||
        (h.revops?.coreRemit.length ?? 0) > 0 ||
        (h.salesOps?.coreRemit.length ?? 0) > 0
      );
    case "outboundMotionTags":
      return h.sdr.outboundMotionTags.length > 0;
    case "skills":
      return resume.skills.length > 0;
    case "bullets":
      return entry.bullets.some((b) => b.finalBullet.trim().length > 0);
  }
}

const FIELD_SHORT_NAME: Record<StakeholderFieldKey, string> = {
  quotaAttainment: "Quota attainment %",
  teamRank: "Team rank",
  pipelineSourced: "Sourced pipeline ($)",
  closedWonArrInfluencedUsd: "Closed-won ARR influenced ($)",
  showRatePct: "Show rate %",
  aeAcceptanceRatePct: "AE acceptance rate %",
  oppToCloseRatePct: "Opp-to-close %",
  qualifiedMeetingsPerMonth: "Qualified meetings/mo",
  segmentOrTerritory: "Segment / territory",
  avgAcvUsd: "Average ACV / band",
  motion: "Motion (Outbound/Inbound/Hybrid)",
  targetPersona: "Buyer persona",
  conversationToMeetingPct: "Conversation-to-meeting %",
  coldEmailReplyRatePct: "Cold email reply rate %",
  activityToMeetingRatio: "Activity-to-meeting ratio",
  rampSpeed: "Ramp speed",
  inboundSla: "Inbound SLA",
  progressionNote: "Career progression note",
  dates: "Confirmed MM/YYYY dates",
  roleTools: "Role tools",
  methodologies: "Methodologies / playbooks",
  outboundMotionTags: "Outbound motion tags",
  skills: "Resume Skills list",
  bullets: "Finished XYZ/CAR bullets",
};

export interface StakeholderCoverageItem {
  id: string;
  rank: SignalRank;
  lens: StakeholderLens;
  audienceBadge: string;
  title: string;
  status: "verified" | "missing";
  filled: boolean;
  filledFields: StakeholderFieldKey[];
  missingFields: StakeholderFieldKey[];
  /** Concise status text ("Verified: Quota attainment %, Team rank" or "Add proof: Show rate %, AE acceptance rate %"). */
  detail: string;
  /** Exact DOM element ID for 1-click jump (`focus()` + `scrollIntoView`). */
  focusId: string;
}

export interface StakeholderCoverageReport {
  roleId: string;
  activeLenses: StakeholderLens[];
  crossStakeholder: boolean;
  items: StakeholderCoverageItem[];
  filledCount: number;
  missingCount: number;
  totalCount: number;
}

/**
 * Evaluates a role's filled vs. missing stakeholder proof signals ordered strictly `#1 -> #5`,
 * returning exact DOM focus IDs so users can jump straight to any missing proof point.
 */
export function evaluateStakeholderCoverage(
  resume: Pick<ResumeData, "roleTrack" | "skills" | "workExperience">,
  roleId: string,
  activeLenses?: readonly StakeholderLens[] | null
): StakeholderCoverageReport {
  const norm = normalizeActiveStakeholders(activeLenses);
  const cross = isCrossStakeholderActive(norm);
  const entry = resume.workExperience.find((e) => e.id === roleId);

  if (!entry || norm.length === 0) {
    return {
      roleId,
      activeLenses: norm,
      crossStakeholder: cross,
      items: [],
      filledCount: 0,
      missingCount: 0,
      totalCount: 0,
    };
  }

  // Build ordered signal list (#1 -> #5):
  // - In Cross-Stakeholder mode, start with all 3 individual stakeholders' #1 signals simultaneously
  //   (Recruiter #1, Sales Leader #1, SDR Manager #1), followed by Cross-Stakeholder #2 -> #5.
  // - Otherwise, gather signals from each selected lens and sort by rank (#1 -> #5).
  const specs: Array<{ spec: StakeholderSignalSpec; lens: StakeholderLens; audienceBadge: string }> = [];

  if (cross) {
    for (const l of INDIVIDUAL_STAKEHOLDER_LENSES) {
      const top = STAKEHOLDER_META[l].signals[0];
      specs.push({
        spec: top,
        lens: l,
        audienceBadge: `${STAKEHOLDER_META[l].audienceTag} #1`,
      });
    }
    for (const sig of STAKEHOLDER_META.CROSS_STAKEHOLDER.signals.filter((s) => s.rank >= 2)) {
      specs.push({
        spec: sig,
        lens: "CROSS_STAKEHOLDER",
        audienceBadge: `All Stakeholders #${sig.rank}`,
      });
    }
  } else {
    for (const l of norm) {
      const meta = STAKEHOLDER_META[l];
      for (const sig of meta.signals) {
        specs.push({
          spec: sig,
          lens: l,
          audienceBadge: `${meta.audienceTag} #${sig.rank}`,
        });
      }
    }
    specs.sort(
      (a, b) =>
        a.spec.rank - b.spec.rank ||
        LENS_SORT_ORDER[a.lens] - LENS_SORT_ORDER[b.lens]
    );
  }

  const items: StakeholderCoverageItem[] = specs.map(({ spec, lens, audienceBadge }) => {
    const filledFields = spec.fieldKeys.filter((k) => isFieldFilled(resume, entry, k));
    const missingFields = spec.fieldKeys.filter((k) => !filledFields.includes(k));
    // A signal is verified when at least one primary proof field in the signal is entered
    // (for multi-part #1 signals like Quota + Rank or Show + AE Acceptance, require core proof;
    // still surface any remaining missing companion fields in `missingFields` & `focusId`!).
    const filled = filledFields.length > 0;
    const targetField = missingFields[0] ?? spec.fieldKeys[0];
    const focusId = focusDomIdForField(resume, entry, targetField);
    const detail = filled
      ? missingFields.length > 0
        ? `Verified: ${filledFields.map((k) => FIELD_SHORT_NAME[k]).join(", ")} · Optional boost: ${missingFields.map((k) => FIELD_SHORT_NAME[k]).join(", ")}`
        : `Verified: ${filledFields.map((k) => FIELD_SHORT_NAME[k]).join(", ")}`
      : `Add proof: ${missingFields.map((k) => FIELD_SHORT_NAME[k]).join(" or ")}`;

    return {
      id: spec.id,
      rank: spec.rank,
      lens,
      audienceBadge,
      title: spec.title,
      status: filled ? "verified" : "missing",
      filled,
      filledFields,
      missingFields,
      detail,
      focusId,
    };
  });

  const filledCount = items.filter((i) => i.filled).length;
  return {
    roleId,
    activeLenses: norm,
    crossStakeholder: cross,
    items,
    filledCount,
    missingCount: items.length - filledCount,
    totalCount: items.length,
  };
}

// ---------------------------------------------------------------------------
// 7. Bullet Priority Slot Scorer for Tailoring & LinkedIn Ordering
// ---------------------------------------------------------------------------

const QUOTA_OR_RANK_RE =
  /\b(?:quota|attainment|\d+(?:\.\d+)?%\s+of\s+(?:monthly\s+|quarterly\s+|annual\s+|team\s+|fy\d*\s+|q[1-4]\s+)?(?:sqo|meeting|team)?\s*quota|ranked\s+#\d+|#\d+\s+of\s+\d+|president'?s\s+club)\b/i;
const PIPELINE_OR_ARR_RE =
  /\b(?:pipeline|closed[- ]won|arr\s+influenced|influenced\s+(?:\$|usd\s*)?\d|sourced\s+(?:\$|usd\s*)?\d|expansion\s+arr|net[- ]new\s+arr)\b/i;
const SHOW_OR_ACCEPTANCE_RE =
  /\b(?:show\s+rate|meetings?[- ]held|ae\s+acceptance|sao\s+acceptance|qualified\s+meetings?\s*(?:\/|per)\s*month|meetings?\s+per\s+month)\b/i;
const CONVERSION_OR_MULTICHANNEL_RE =
  /\b(?:conversation[- ]to[- ]meeting|connect[- ]to[- ]meeting|reply\s+rate|activity[- ]to[- ]meeting|opportunity[- ]to[- ]close|opp[- ]to[- ]close|conversion(?:\s+rate|\s+efficiency)?|multi[- ]channel)\b/i;
const RAMP_OR_PLAYBOOK_RE =
  /\b(?:ramp(?:ed|ing|\s+speed|\s+time)?|speed[- ]to[- ]lead|inbound\s+sla|playbook|onboard(?:ed|ing)|mentor(?:ed|ing)|coach(?:ed|ing)|standardized)\b/i;

const RAMP_PRIORITY_RE =
  /\b(?:ramp(?:ed|ing|\s+speed|\s+time|\s+in\s+\d+)?|hit\s+100%\s+quota\s+in\s+\d+\s+(?:days?|weeks?)|vs\.?\s*\d+[- ](?:mo|month|wk|week)\s+benchmark|speed[- ]to[- ]lead|inbound\s+sla)\b/i;

/**
 * Returns the recommended bullet slot (`1`–`4`) for a verified bullet/highlight text under the
 * Cross-Stakeholder Priority Matrix, or `5` when general. Used only to rank already-verified
 * claims — never alters or fabricates wording.
 */
export function classifyBulletPrioritySlot(text: string): 1 | 2 | 3 | 4 | 5 {
  if (RAMP_PRIORITY_RE.test(text) && !PIPELINE_OR_ARR_RE.test(text) && !SHOW_OR_ACCEPTANCE_RE.test(text)) {
    return 4;
  }
  if (QUOTA_OR_RANK_RE.test(text) || PIPELINE_OR_ARR_RE.test(text)) return 1;
  if (SHOW_OR_ACCEPTANCE_RE.test(text)) return 2;
  if (CONVERSION_OR_MULTICHANNEL_RE.test(text)) return 3;
  if (RAMP_OR_PLAYBOOK_RE.test(text)) return 4;
  return 5;
}

/**
 * Relevance boost applied to already-verified tailoring proposals when `activeStakeholders` is set.
 * Returns `0` when no stakeholders are active so legacy tailoring ranking is 100% unchanged.
 */
export function stakeholderProposalBoost(
  text: string,
  activeLenses?: readonly StakeholderLens[] | null
): number {
  const norm = normalizeActiveStakeholders(activeLenses);
  if (norm.length === 0) return 0;

  if (isCrossStakeholderActive(norm)) {
    const slot = classifyBulletPrioritySlot(text);
    const weights: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 12, 2: 9, 3: 6, 4: 3, 5: 0 };
    return weights[slot];
  }

  let best = 0;
  for (const lens of norm) {
    if (lens === "RECRUITER") {
      if (QUOTA_OR_RANK_RE.test(text)) best = Math.max(best, 12);
      else if (PIPELINE_OR_ARR_RE.test(text) || SHOW_OR_ACCEPTANCE_RE.test(text)) best = Math.max(best, 8);
      else if (CONVERSION_OR_MULTICHANNEL_RE.test(text)) best = Math.max(best, 4);
    } else if (lens === "SALES_LEADER") {
      if (PIPELINE_OR_ARR_RE.test(text)) best = Math.max(best, 12);
      else if (QUOTA_OR_RANK_RE.test(text)) best = Math.max(best, 9);
      else if (SHOW_OR_ACCEPTANCE_RE.test(text) || /\b(?:opp(?:ortunity)?[- ]to[- ]close|win\s+rate)\b/i.test(text))
        best = Math.max(best, 7);
      else if (RAMP_OR_PLAYBOOK_RE.test(text)) best = Math.max(best, 4);
    } else if (lens === "SDR_MANAGER") {
      if (SHOW_OR_ACCEPTANCE_RE.test(text)) best = Math.max(best, 12);
      else if (CONVERSION_OR_MULTICHANNEL_RE.test(text)) best = Math.max(best, 9);
      else if (RAMP_OR_PLAYBOOK_RE.test(text)) best = Math.max(best, 6);
      else if (QUOTA_OR_RANK_RE.test(text)) best = Math.max(best, 4);
    }
  }
  return best;
}

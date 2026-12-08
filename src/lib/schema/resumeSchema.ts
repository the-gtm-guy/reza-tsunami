import { z } from "zod";
import { buildScopeHeader } from "../resume/scopeHeader.ts";
import { GTM_MOTIONS, STAKEHOLDER_LENSES } from "../resume/stakeholders.ts";
import { sanitizeToolList } from "../resume/toolCatalog.ts";

export { GTM_MOTIONS, STAKEHOLDER_LENSES };

/**
 * 2026–2027 Scorecard-First Canonical Resume Schema
 * Single source of truth for Tab 1 Editor, ATS Exporters (.docx/.pdf),
 * Target JD Alignment, LinkedIn Sync, and Step 9 Behavioral Interview Prep.
 */

// ---------------------------------------------------------------------------
// 1. GTM Role Tracks & Locked ATS Constants
// ---------------------------------------------------------------------------

/**
 * The 8 scorecard tracks. The first four are the original tracks (unchanged behavior); the last
 * four were added in 2026.2 without a schema version bump: every new field is optional, so any
 * saved draft or fixture that predates them parses to exactly the same object.
 *
 * A track is used twice: `ResumeData.roleTrack` is the Target Role Track (the role the candidate
 * is applying for) and each role's `roleTrackOverride` is that job's own scorecard type (what the
 * candidate actually did there). The effective scorecard of a role is
 * `roleTrackOverride ?? roleTrack`.
 */
export const ROLE_TRACKS = [
  "SDR_BDR",
  "ACCOUNT_EXECUTIVE",
  "CUSTOMER_SUCCESS",
  "GENERAL",
  "SALES_DEVELOPMENT_MANAGER",
  "SALES_ENABLEMENT",
  "REVOPS",
  "SALES_OPS_MANAGEMENT",
] as const;

export const RoleTrackSchema = z.enum(ROLE_TRACKS);
export type RoleTrack = z.infer<typeof RoleTrackSchema>;

export const SDR_STACK_TAGS = [
  "Salesforce",
  "HubSpot",
  "Outreach",
  "Salesloft",
  "Gong",
  "Apollo",
  "Clay",
  "Intent Triggers",
  "Waterfall Enrichment",
] as const;
export const SdrStackTagSchema = z.enum(SDR_STACK_TAGS);
export type SdrStackTag = z.infer<typeof SdrStackTagSchema>;

export const AE_METHODOLOGIES = [
  "MEDDPICC",
  "MEDDIC",
  "Challenger",
  "SPIN",
  "Command of the Message",
] as const;
export const AeMethodologySchema = z.enum(AE_METHODOLOGIES);
export type AeMethodology = z.infer<typeof AeMethodologySchema>;

export const AE_TOOLS = ["Salesforce", "Gong", "Clari"] as const;
export const AeToolSchema = z.enum(AE_TOOLS);
export type AeTool = z.infer<typeof AeToolSchema>;

export const CS_SCALABLE_SYSTEMS = [
  "Health Scoring",
  "EBR/QBR Playbooks",
  "Onboarding TTFV",
] as const;
export const CsScalableSystemSchema = z.enum(CS_SCALABLE_SYSTEMS);
export type CsScalableSystem = z.infer<typeof CsScalableSystemSchema>;

export const CS_TOOLS = [
  "Gainsight",
  "ChurnZero",
  "Totango",
  "Catalyst",
] as const;
export const CsToolSchema = z.enum(CS_TOOLS);
export type CsTool = z.infer<typeof CsToolSchema>;

// --- Sales Development Manager ---------------------------------------------------------------
export const SDM_PROGRAMS = [
  "Onboarding",
  "Call Coaching",
  "Outbound Playbooks",
  "Territory Design",
] as const;
export const SdmProgramSchema = z.enum(SDM_PROGRAMS);
export type SdmProgram = z.infer<typeof SdmProgramSchema>;

export const SDM_TOOLS = [
  "Salesforce",
  "HubSpot",
  "Outreach",
  "Salesloft",
  "Gong",
  "Clay",
  "Apollo",
  "Clari",
] as const;
export const SdmToolSchema = z.enum(SDM_TOOLS);
export type SdmTool = z.infer<typeof SdmToolSchema>;

// --- Sales Enablement ------------------------------------------------------------------------
export const ENABLEMENT_PROGRAMS = [
  "Onboarding",
  "Sales Playbooks",
  "Call Coaching",
  "SKO",
  "Deal Inspection",
] as const;
export const EnablementProgramSchema = z.enum(ENABLEMENT_PROGRAMS);
export type EnablementProgram = z.infer<typeof EnablementProgramSchema>;

export const ENABLEMENT_TOOLS = [
  "Highspot",
  "Seismic",
  "Gong",
  "Mindtickle",
  "Showpad",
  "Salesforce",
  "Clari",
] as const;
export const EnablementToolSchema = z.enum(ENABLEMENT_TOOLS);
export type EnablementTool = z.infer<typeof EnablementToolSchema>;

// --- RevOps / Revenue Operations -------------------------------------------------------------
export const REVOPS_REMIT = [
  "CRM Architecture",
  "Funnel Attribution",
  "Territory & Quota Modeling",
  "Data Hygiene",
  "Tech Stack Consolidation",
] as const;
export const RevOpsRemitSchema = z.enum(REVOPS_REMIT);
export type RevOpsRemit = z.infer<typeof RevOpsRemitSchema>;

export const REVOPS_TOOLS = [
  "Salesforce",
  "HubSpot",
  "Clari",
  "LeanData",
  "Clay",
  "Gong",
  "SQL/BI",
  "Marketo",
] as const;
export const RevOpsToolSchema = z.enum(REVOPS_TOOLS);
export type RevOpsTool = z.infer<typeof RevOpsToolSchema>;

// --- Sales Operations Management -------------------------------------------------------------
export const SALES_OPS_REMIT = [
  "Quota & Territory Planning",
  "Comp Design",
  "Deal Desk",
  "Forecasting Cadence",
  "Board/Exec Reporting",
] as const;
export const SalesOpsRemitSchema = z.enum(SALES_OPS_REMIT);
export type SalesOpsRemit = z.infer<typeof SalesOpsRemitSchema>;

export const SALES_OPS_TOOLS = [
  "Salesforce",
  "Clari",
  "CaptivateIQ",
  "Spiff",
  "Anaplan",
  "Excel/SQL",
  "Gong",
] as const;
export const SalesOpsToolSchema = z.enum(SALES_OPS_TOOLS);
export type SalesOpsTool = z.infer<typeof SalesOpsToolSchema>;

/** Every product name on the four new scorecards (programs / remits are NOT products). */
export const NEW_TRACK_TOOLS = [
  ...new Set<string>([...SDM_TOOLS, ...ENABLEMENT_TOOLS, ...REVOPS_TOOLS, ...SALES_OPS_TOOLS]),
] as readonly string[];

export const ATS_SAFE_FONTS = [
  "Arial",
  "Calibri",
  "Georgia",
  "Helvetica",
  "Garamond",
  "Times New Roman",
  "Verdana",
] as const;
export const AtsSafeFontSchema = z.enum(ATS_SAFE_FONTS);

export const ATS_DATE_REGEX = /^(0[1-9]|1[0-2])\/\d{4}$/;
export const AtsMonthYearSchema = z
  .string()
  .regex(ATS_DATE_REGEX, "Use strict ATS MM/YYYY format (e.g., 03/2024)");

// ---------------------------------------------------------------------------
// 2. Structured Scope & Attainment Header (Rendered BEFORE Bullets)
// ---------------------------------------------------------------------------

/**
 * How often the SDR/BDR quota resets. Independent of the reporting period labels in
 * `quotaPeriods`: a Monthly quota can still be reported as Q1–Q4, H1/H2, FY or single months.
 * (Stored values stay upper-case for backward compatibility; the UI/header show "Monthly".)
 */
export const SDR_QUOTA_CADENCES = ["MONTHLY", "QUARTERLY", "ANNUAL"] as const;
export const SdrQuotaCadenceSchema = z.enum(SDR_QUOTA_CADENCES);
export type SdrQuotaCadence = z.infer<typeof SdrQuotaCadenceSchema>;

export const StakeholderLensSchema = z.enum(STAKEHOLDER_LENSES);
export type StakeholderLens = z.infer<typeof StakeholderLensSchema>;

export const GtmMotionSchema = z.enum(GTM_MOTIONS);
export type GtmMotion = z.infer<typeof GtmMotionSchema>;

export const AcvBandSchema = z
  .object({
    minUsd: z.number().min(0),
    maxUsd: z.number().min(0),
  })
  .refine((b) => b.maxUsd > b.minUsd, "Band max must be greater than min");
export type AcvBand = z.infer<typeof AcvBandSchema>;

const additiveProofFields = {
  motion: GtmMotionSchema.nullable().optional(),
  teamRank: z.string().trim().max(48, "Team rank must be 48 characters or fewer").optional(),
  avgAcvUsd: z.number().min(0, "Average ACV cannot be negative").nullable().optional(),
  acvBand: AcvBandSchema.nullable().optional(),
  qualifiedMeetingsPerMonth: z
    .number()
    .min(0, "Qualified meetings/month cannot be negative")
    .max(1000, "Verify qualified meetings/month")
    .nullable()
    .optional(),
  closedWonArrInfluencedUsd: z
    .number()
    .min(0, "Closed-won ARR influenced cannot be negative")
    .nullable()
    .optional(),
  showRatePct: z
    .number()
    .min(0, "Show rate % cannot be negative")
    .max(100, "Show rate % cannot exceed 100%")
    .nullable()
    .optional(),
  aeAcceptanceRatePct: z
    .number()
    .min(0, "AE acceptance rate % cannot be negative")
    .max(100, "AE acceptance rate % cannot exceed 100%")
    .nullable()
    .optional(),
  oppToCloseRatePct: z
    .number()
    .min(0, "Opportunity-to-close % cannot be negative")
    .max(100, "Opportunity-to-close % cannot exceed 100%")
    .nullable()
    .optional(),
  conversationToMeetingPct: z
    .number()
    .min(0, "Conversation-to-meeting % cannot be negative")
    .max(100, "Conversation-to-meeting % cannot exceed 100%")
    .nullable()
    .optional(),
  coldEmailReplyRatePct: z
    .number()
    .min(0, "Cold email reply rate % cannot be negative")
    .max(100, "Cold email reply rate % cannot exceed 100%")
    .nullable()
    .optional(),
  activityToMeetingRatio: z
    .string()
    .trim()
    .max(32, "Activity-to-meeting ratio must be 32 characters or fewer")
    .optional(),
  rampSpeed: z
    .string()
    .trim()
    .max(80, "Ramp speed must be 80 characters or fewer")
    .optional(),
  inboundSla: z
    .string()
    .trim()
    .max(48, "Inbound SLA must be 48 characters or fewer")
    .optional(),
  progressionNote: z
    .string()
    .trim()
    .max(80, "Progression note must be 80 characters or fewer")
    .optional(),
} as const;

/** Reporting period labels offered by the Tab 1 `<select>`; a custom label (<= 12 chars) is also accepted. */
export const QUOTA_PERIOD_PRESETS = [
  "Q1", "Q2", "Q3", "Q4", "H1", "H2", "FY",
  "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;
export type QuotaPeriodPreset = (typeof QUOTA_PERIOD_PRESETS)[number];
export const QUOTA_YEAR_MIN = 1990;
export const QUOTA_YEAR_MAX = 2035;
export const QUOTA_CUSTOM_LABEL_MAX = 12;

const canonicalQuotaPeriodLabel = (v: unknown) => {
  if (typeof v !== "string") return v;
  const t = v.trim().replace(/\s+/g, " ");
  return QUOTA_PERIOD_PRESETS.find((p) => p.toLowerCase() === t.toLowerCase()) ?? t;
};
const quotaYearInput = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? String(v) : typeof v === "string" ? v.trim() : v);

/**
 * One reporting period of an SDR/BDR quota history. The five values below travel as ONE atomic
 * evidence unit (year + period + attainment + pipeline): they are verified, masked, sorted and
 * rendered together, so a figure can never be re-attributed to another period or year.
 */
export const QuotaPeriodSchema = z.object({
  id: z.string().trim().min(1, "Quota period id is required"),
  /** 4-digit year, stored as a string ("2025"); a number input is accepted and converted. */
  year: z.preprocess(
    quotaYearInput,
    z
      .string()
      .regex(/^\d{4}$/, "Enter a 4-digit year (e.g., 2025)")
      .refine((y) => Number(y) >= QUOTA_YEAR_MIN && Number(y) <= QUOTA_YEAR_MAX, `Year must be between ${QUOTA_YEAR_MIN} and ${QUOTA_YEAR_MAX}`)
  ),
  periodLabel: z.preprocess(
    canonicalQuotaPeriodLabel,
    z
      .string()
      .min(1, "Pick a period (Q1–Q4, H1/H2, FY or a month)")
      .max(QUOTA_CUSTOM_LABEL_MAX, `Custom period labels are limited to ${QUOTA_CUSTOM_LABEL_MAX} characters`)
      .regex(/^[\p{L}\p{N}][\p{L}\p{N} .'/&-]*$/u, "Period labels may use letters, numbers and . ' / & - only")
      .refine((l) => /\p{L}/u.test(l), "A period label needs at least one letter")
  ),
  /** Verified attainment (%) for THIS period. Null when unset — never pre-filled. */
  attainmentPct: z.number().min(0, "Attainment % cannot be negative").max(1000, "Verify attainment % value").nullable().default(null),
  /** Verified pipeline sourced ($ USD) for THIS period. Null when unset — never pre-filled. */
  pipelineSourced: z.number().min(0, "Pipeline sourced cannot be negative").nullable().default(null),
});
export type QuotaPeriod = z.infer<typeof QuotaPeriodSchema>;

export const SdrScopeFieldsSchema = z.object({
  attainmentCadence: SdrQuotaCadenceSchema.default("QUARTERLY"),
  /** Optional period label for the quota figure, e.g. "Q3". Empty = fall back to the cadence word. */
  attainmentPeriodLabel: z.string().trim().default(""),
  /** Which quota the % refers to. Empty = renders the neutral "SQO/Meeting" label. */
  quotaMetric: z.enum(["SQO", "Meeting", ""]).default(""),
  /** Window label for pipeline sourced, e.g. "Annual". Empty = no window word is added. */
  pipelineWindowLabel: z.string().trim().default(""),
  /** Verified SQO or qualified meeting quota attainment (%). Null when unset — never pre-filled. */
  sqoOrMeetingAttainmentPct: z
    .number()
    .min(0, "Attainment % cannot be negative")
    .max(1000, "Verify attainment % value")
    .nullable()
    .default(null),
  /** Verified pipeline sourced ($ USD). Null when unset — never pre-filled. */
  pipelineSourcedUsd: z
    .number()
    .min(0, "Pipeline sourced cannot be negative")
    .nullable()
    .default(null),
  outboundMotionTags: z.array(SdrStackTagSchema).default([]),
  /**
   * Multi-period quota history (year + period label + attainment + pipeline per row). OPTIONAL with
   * NO default so legacy single-period drafts (`attainmentPeriodLabel` / `sqoOrMeetingAttainmentPct` /
   * `pipelineSourcedUsd`) and existing fixtures parse to exactly the same object. Read through
   * `quotaPeriodsOf()` (lib/resume/quotaPeriods.ts), which falls back to the legacy fields.
   */
  quotaPeriods: z.array(QuotaPeriodSchema).max(48, "Keep quota history to 48 periods or fewer").optional(),
  // Optional GTM proof fields (also accepted at top-level ScopeHeader; no default so legacy drafts parse identically)
  ...additiveProofFields,
});
export type SdrScopeFields = z.infer<typeof SdrScopeFieldsSchema>;

/**
 * Reporting period of one AE attainment row. Omitted (undefined) and "FY" both mean a full
 * fiscal/calendar year, exactly as every pre-quarter draft was read. A candidate with under a year
 * in the role can log Q1–Q4 (or H1/H2) plus the year instead.
 */
export const AE_PERIOD_LABELS = ["FY", "Q1", "Q2", "Q3", "Q4", "H1", "H2"] as const;
export const AePeriodLabelSchema = z.enum(AE_PERIOD_LABELS);
export type AePeriodLabel = z.infer<typeof AePeriodLabelSchema>;

export const AeFiscalYearAttainmentSchema = z
  .object({
  fiscalYear: z
    .string()
    .trim()
    .min(1, "Enter fiscal/calendar year label (e.g., FY25 or 2025)"),
  /**
   * OPTIONAL with NO default: legacy single-year and multi-year rows parse to exactly the same
   * object. A Q1–Q4 / H1 / H2 row is bound to its year, so it needs a year in `fiscalYear`.
   */
  periodLabel: z
    .preprocess((v) => (typeof v === "string" ? v.trim().toUpperCase() : v), AePeriodLabelSchema)
    .optional(),
  attainmentPct: z
    .number()
    .min(0, "Attainment % cannot be negative")
    .max(1000, "Verify attainment % value")
    .nullable()
    .default(null),
  closedAmount: z
    .number()
    .min(0, "Closed revenue cannot be negative")
    .nullable()
    .default(null),
  quotaAmount: z
    .number()
    .min(0, "Quota amount cannot be negative")
    .nullable()
    .default(null),
  })
  .refine((row) => !row.periodLabel || row.periodLabel === "FY" || /\d{2}/.test(row.fiscalYear), {
    path: ["fiscalYear"],
    message: "A quarter or half needs its year (e.g., 2026 or FY26) so the figure stays bound to one period",
  });
export type AeFiscalYearAttainment = z.infer<
  typeof AeFiscalYearAttainmentSchema
>;

export const AeScopeFieldsSchema = z.object({
  multiYearAttainment: z.array(AeFiscalYearAttainmentSchema).default([]),
  acv: z.number().min(0).nullable().default(null),
  /**
   * Optional deal-size band shown instead of the raw ACV when "Mask Raw Dollar Quotas" is on.
   * Null = derive a standard band from `acv` (see ACV_BANDS in lib/resume/scopeHeader.ts).
   */
  acvBand: z
    .object({
      minUsd: z.number().min(0),
      maxUsd: z.number().min(0),
    })
    .refine((b) => b.maxUsd > b.minUsd, "Band max must be greater than min")
    .nullable()
    .default(null),
  salesCycleLength: z.string().trim().default(""),
  winRate: z.number().min(0).max(100).nullable().default(null),
  rankOrClub: z.string().trim().default(""),
  methodologies: z.array(AeMethodologySchema).default([]),
  tools: z.array(AeToolSchema).default([]),
});
export type AeScopeFields = z.infer<typeof AeScopeFieldsSchema>;

export const CsScopeFieldsSchema = z.object({
  bookSizeArr: z.number().min(0).nullable().default(null),
  accountCount: z.number().int().min(0).nullable().default(null),
  nrrPct: z.number().min(0).max(500).nullable().default(null),
  grrPct: z
    .number()
    .min(0)
    .max(
      100,
      "GRR excludes expansion upsells and mathematically cannot exceed 100%"
    )
    .nullable()
    .default(null),
  logoChurnPct: z.number().min(0).max(100).nullable().default(null),
  expansionArr: z.number().min(0).nullable().default(null),
  scalableSystems: z.array(CsScalableSystemSchema).default([]),
  tools: z.array(CsToolSchema).default([]),
});
export type CsScopeFields = z.infer<typeof CsScopeFieldsSchema>;

/**
 * GENERAL track: typed domain KPIs for non-sales roles. Units are free text so any real
 * measure fits ("days", "hours", "defects", "units/day", "ms", "%", "x", "USD", …); the
 * formatter never converts a unit or substitutes a sales quota.
 */
export const GENERAL_KPI_UNIT_SUGGESTIONS = [
  "%",
  "days",
  "hours",
  "minutes",
  "ms",
  "defects",
  "incidents",
  "tickets",
  "units",
  "units/day",
  "orders/day",
  "x",
  "USD",
] as const;

export const GeneralKpiSchema = z.object({
  /** What was measured, e.g. "Order cycle time". Required for the KPI to render. */
  label: z.string().trim().default(""),
  /** The verified figure. Null when unset — never pre-filled. */
  value: z.number().nullable().default(null),
  unit: z.string().trim().default(""),
  /** Optional period, e.g. "FY25" or "H2 2025". */
  period: z.string().trim().default(""),
});
export type GeneralKpi = z.infer<typeof GeneralKpiSchema>;

export const GeneralScopeFieldsSchema = z.object({
  kpis: z.array(GeneralKpiSchema).default([]),
});
export type GeneralScopeFields = z.infer<typeof GeneralScopeFieldsSchema>;

const optionalPct = (max: number, label: string) =>
  z
    .number()
    .min(0, `${label} cannot be negative`)
    .max(max, `Verify ${label} value`)
    .nullable()
    .default(null);

/**
 * SALES_DEVELOPMENT_MANAGER: team pipeline, rep attainment and ramp. The territory/segment is the
 * shared `scopeHeader.segmentOrTerritory` (one field for every track, never duplicated here).
 * Every field is optional so a manager with partial records is never blocked.
 */
export const SdmScopeFieldsSchema = z.object({
  /** Reps managed (headcount). */
  teamSize: z.number().int("Team size is a whole number of reps").min(0).nullable().default(null),
  /** Team quota attainment (%). */
  teamQuotaAttainmentPct: optionalPct(1000, "team attainment %"),
  /** Team pipeline sourced ($ USD). Hidden when "Mask Raw Dollar Quotas" is on. */
  teamPipelineSourced: z.number().min(0, "Pipeline sourced cannot be negative").nullable().default(null),
  /** Share of reps at or above quota (%). */
  pctRepsAtQuota: optionalPct(100, "% of reps at quota"),
  /** Free text such as "45 days" or "3 months". */
  avgRampTime: z.string().trim().default(""),
  /** Meeting/SQL -> SQO conversion (%). */
  sqoConversionRate: optionalPct(100, "SQO conversion %"),
  programsAndCoaching: z.array(SdmProgramSchema).default([]),
  tools: z.array(SdmToolSchema).default([]),
  /**
   * Quarter-by-quarter (or H1/H2, FY, month) team attainment: the same atomic year + period label +
   * attainment % + pipeline $ row as an SDR/BDR quota period (here `pipelineSourced` is TEAM
   * pipeline). OPTIONAL with NO default, so legacy SDM drafts parse to exactly the same object and
   * the single overall `teamQuotaAttainmentPct` keeps working alongside it.
   */
  quotaPeriods: z.array(QuotaPeriodSchema).max(48, "Keep team attainment history to 48 periods or fewer").optional(),
});
export type SdmScopeFields = z.infer<typeof SdmScopeFieldsSchema>;

/** SALES_ENABLEMENT: ramp reduction, methodology adoption and win-rate impact. */
export const EnablementScopeFieldsSchema = z.object({
  /** Free text, e.g. "65 AEs & 25 SDRs". */
  supportedOrgSize: z.string().trim().default(""),
  /** Free text, e.g. "Ramp cut from 6 to 4 months" or "33%". */
  rampTimeReduction: z.string().trim().default(""),
  adoptionOrCertificationPct: optionalPct(100, "adoption/certification %"),
  /** Free text, e.g. "+6 pts win rate" or "Quota attainment up 12%". */
  winRateOrQuotaLift: z.string().trim().default(""),
  programsBuilt: z.array(EnablementProgramSchema).default([]),
  tools: z.array(EnablementToolSchema).default([]),
});
export type EnablementScopeFields = z.infer<typeof EnablementScopeFieldsSchema>;

/** REVOPS: full-funnel systems, forecast accuracy and pipeline velocity. */
export const RevOpsScopeFieldsSchema = z.object({
  /** Free text, e.g. "$40M ARR · 120 GTM headcount". Raw $ clauses are dropped when masked. */
  orgOrRevenueScale: z.string().trim().default(""),
  forecastAccuracyPct: optionalPct(100, "forecast accuracy %"),
  /** Free text, e.g. "MQL→SQL conversion up 18%". */
  funnelConversionLift: z.string().trim().default(""),
  /** Free text, e.g. "Sales cycle 21 days shorter". */
  cycleOrEfficiencyGain: z.string().trim().default(""),
  coreRemit: z.array(RevOpsRemitSchema).default([]),
  tools: z.array(RevOpsToolSchema).default([]),
});
export type RevOpsScopeFields = z.infer<typeof RevOpsScopeFieldsSchema>;

/** SALES_OPS_MANAGEMENT: territory/quota planning, comp and deal desk leadership. */
export const SalesOpsScopeFieldsSchema = z.object({
  /** Free text, e.g. "150-person sales org". */
  teamOrOrgSupported: z.string().trim().default(""),
  forecastAccuracyPct: optionalPct(100, "forecast accuracy %"),
  /** Free text, e.g. "24-hour SLA". */
  dealDeskSlaTurnaround: z.string().trim().default(""),
  /** Free text, e.g. "14 territories · 3 segments". Raw quota $ clauses are dropped when masked. */
  territoryQuotaScope: z.string().trim().default(""),
  coreRemit: z.array(SalesOpsRemitSchema).default([]),
  tools: z.array(SalesOpsToolSchema).default([]),
});
export type SalesOpsScopeFields = z.infer<typeof SalesOpsScopeFieldsSchema>;

export const ScopeHeaderSchema = z.object({
  // Common scope fields across all tracks
  segmentOrTerritory: z.string().trim().default(""),
  targetPersona: z.string().trim().default(""),
  dealSizeOrBookSummary: z.string().trim().default(""),
  confidentialityMode: z.boolean().default(false),

  // Track-specific commercial scorecards (preserved if user switches track view)
  sdr: SdrScopeFieldsSchema.default({}),
  ae: AeScopeFieldsSchema.default({}),
  cs: CsScopeFieldsSchema.default({}),
  general: GeneralScopeFieldsSchema.default({}),

  // 2026.2 additive scorecards. OPTIONAL (no default) so saved drafts and fixtures that predate
  // them parse to exactly the same object; readers use the empty* helpers below when absent.
  sdm: SdmScopeFieldsSchema.optional(),
  enablement: EnablementScopeFieldsSchema.optional(),
  revops: RevOpsScopeFieldsSchema.optional(),
  salesOps: SalesOpsScopeFieldsSchema.optional(),

  /**
   * Tools the candidate selected for THIS role on ANY track (preset catalog tools and custom
   * entries; see lib/resume/toolCatalog.ts). Verified evidence for this role only: they feed
   * tailoring Gate 1, Skills sync, LinkedIn pinned skills and STAR prep, and are never rendered in
   * the Scope & Attainment Header. OPTIONAL with no default so saved drafts and fixtures that
   * predate it parse to exactly the same object. The track-specific `tools` / stack-tag arrays
   * above stay readable; `scorecardTagsFor` returns the union.
   */
  roleTools: z.preprocess(sanitizeToolList, z.array(z.string().trim().min(1).max(40)).max(40)).optional(),

  // 2026.2 additive role-level GTM proof fields. Strictly .optional() with NO default so every
  // legacy draft and test fixture parses to the exact same object.
  ...additiveProofFields,
});
export type ScopeHeader = z.infer<typeof ScopeHeaderSchema>;

/** Empty (all-null / all-blank) new-track scorecards. Never pre-filled with a number. */
export const emptySdmScope = (): SdmScopeFields => SdmScopeFieldsSchema.parse({});
export const emptyEnablementScope = (): EnablementScopeFields => EnablementScopeFieldsSchema.parse({});
export const emptyRevOpsScope = (): RevOpsScopeFields => RevOpsScopeFieldsSchema.parse({});
export const emptySalesOpsScope = (): SalesOpsScopeFields => SalesOpsScopeFieldsSchema.parse({});

/** The role's new-track scorecards with blanks filled in when absent (read-only helpers). */
export const sdmOf = (s: Pick<ScopeHeader, "sdm">): SdmScopeFields => s.sdm ?? emptySdmScope();
export const enablementOf = (s: Pick<ScopeHeader, "enablement">): EnablementScopeFields =>
  s.enablement ?? emptyEnablementScope();
export const revopsOf = (s: Pick<ScopeHeader, "revops">): RevOpsScopeFields => s.revops ?? emptyRevOpsScope();
export const salesOpsOf = (s: Pick<ScopeHeader, "salesOps">): SalesOpsScopeFields =>
  s.salesOps ?? emptySalesOpsScope();

// ---------------------------------------------------------------------------
// 3. Channel-Split Resume Bullets vs. Step 9 Interview STAR Notes
// ---------------------------------------------------------------------------

/**
 * STRICT CHANNEL-SPLIT ENFORCEMENT:
 * Only Google XYZ (metric-led) and CAR (qualitative/playbook) are permitted on resumes.
 * STAR is strictly banned from resume bullets and isolated in `interviewStarNotes`.
 */
export const RESUME_BULLET_FRAMEWORKS = ["XYZ", "CAR"] as const;

export const ResumeBulletFrameworkSchema = z.enum(RESUME_BULLET_FRAMEWORKS, {
  errorMap: (issue, ctx) => {
    if (ctx.data === "STAR") {
      return {
        message:
          "STAR formatting is strictly banned from resume bullets under the 2026–2027 Channel-Split Standard. Select XYZ or CAR for the resume, and store STAR stories in interviewStarNotes for Step 9.",
      };
    }
    return { message: issue.message ?? "Framework must be 'XYZ' or 'CAR'" };
  },
});
export type ResumeBulletFramework = z.infer<typeof ResumeBulletFrameworkSchema>;

export const ResumeBulletSchema = z.object({
  id: z.string().optional(),
  rawText: z.string().default(""),
  framework: ResumeBulletFrameworkSchema.default("XYZ"),
  finalBullet: z.string().trim().default(""),
  verifiedMetrics: z.array(z.string().trim().min(1)).default([]),
  /** Private, explicit per-win attestation. Never derived from the draft, scorecard or JD. */
  confirmedWin: z.object({
    outcome: z.string().trim(),
    coreKpi: z.string().trim(),
    action: z.string().trim(),
    tools: z.array(z.string().trim().min(1)),
    category: z.enum(["outcome", "playbook", "process", "health-system", "turnaround"]),
  }).strict().optional(),
});
export type ResumeBullet = z.infer<typeof ResumeBulletSchema>;

/**
 * Private Step 9 Behavioral Interview Vault — NEVER rendered on resumes or LinkedIn.
 */
export const InterviewStarNoteSchema = z.object({
  situation: z.string().trim().default(""),
  task: z.string().trim().default(""),
  action: z.string().trim().default(""),
  result: z.string().trim().default(""),
  objectionOrFailureLesson: z.string().trim().default(""),
});
export type InterviewStarNote = z.infer<typeof InterviewStarNoteSchema>;

// ---------------------------------------------------------------------------
// 4. Work Experience & Full Canonical ResumeData Schema
// ---------------------------------------------------------------------------

/**
 * Saved data that predates `datesConfirmed` and still shows the untouched editor defaults
 * (01/2024 – Present) is treated as UNCONFIRMED: those values were auto-filled, so the user is
 * asked once. Any other saved dates are the user's own and stay confirmed.
 */
const legacyDefaultDatesUnconfirmed = (v: unknown) => {
  if (v && typeof v === "object" && !("datesConfirmed" in v)) {
    const e = v as { startDate?: unknown; endDate?: unknown };
    if (e.startDate === "01/2024" && e.endDate === "Present") return { ...e, datesConfirmed: false };
  }
  return v;
};

export const WorkExperienceEntrySchema = z.preprocess(
  legacyDefaultDatesUnconfirmed,
  z
    .object({
      id: z.string().min(1),
      company: z.string().trim().min(1, "Company name is required"),
      roleTitle: z.string().trim().min(1, "Job title is required"),
      location: z.string().trim().default(""),
      startDate: AtsMonthYearSchema,
      endDate: z.union([AtsMonthYearSchema, z.literal("Present")]),
      isCurrentRole: z.boolean().default(false),
      /**
       * Has the user explicitly confirmed this role's start/end dates? New roles created in the
       * editor start `false` because their `01/2024 – Present` values are auto-filled defaults,
       * not facts. Export and tailoring are blocked until it is confirmed. Absent in saved data
       * -> `true`, except untouched 01/2024 – Present defaults (see legacyDefaultDatesUnconfirmed).
       */
      datesConfirmed: z.boolean().default(true),
      /**
       * This role's own scorecard type ("what you actually did here"), independent of the Target
       * Role Track (`ResumeData.roleTrack`). Absent = follows the Target Role Track (legacy drafts).
       * The editor sets it explicitly on new roles and pins it when the target changes, so a past
       * job's real scorecard never flips because the candidate is applying for something else.
       */
      roleTrackOverride: RoleTrackSchema.optional(),
      /** Compact 1–2 line Scope & Attainment Header rendered BEFORE bullets on the resume. */
      scopeHeader: ScopeHeaderSchema.default({}),
      /** 3–5 front-loaded XYZ/CAR bullets (strictly NO STAR). */
      bullets: z.array(ResumeBulletSchema).default([]),
      /** Optional Step 9 interview context — stripped before .docx/.pdf/LinkedIn export. */
      interviewStarNotes: InterviewStarNoteSchema.optional(),
    })
    .superRefine((entry, ctx) => {
      if (entry.isCurrentRole && entry.endDate !== "Present") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["endDate"],
          message: "Current roles must use 'Present' as endDate.",
        });
      }
    })
);
export type WorkExperienceEntry = z.infer<typeof WorkExperienceEntrySchema>;

export const ContactInfoSchema = z.object({
  fullName: z.string().trim().min(1, "Full name is required"),
  email: z.string().trim().email("Valid email required"),
  phone: z.string().trim().default(""),
  cityState: z.string().trim().default(""),
  linkedinUrl: z.string().trim().default(""),
  portfolioUrl: z.string().trim().default(""),
});

export const EducationEntrySchema = z.object({
  id: z.string().min(1),
  institution: z.string().trim().min(1),
  degree: z.string().trim().min(1),
  graduationDate: z.union([AtsMonthYearSchema, z.literal("")]),
  honorsOrNotes: z.string().trim().default(""),
});

export const TEMPLATE_IDS = [
  "ClassicExecutive",
  "ModernTech",
  "CorporateStandard",
  "HybridPivot",
] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

/** Pre-2026.2.1 template ids -> current component names (kept so saved drafts still load). */
const LEGACY_TEMPLATE_IDS: Record<string, TemplateId> = {
  EXECUTIVE_COMPACT: "ClassicExecutive",
  MODERN_LINEAR: "ModernTech",
  CLASSIC_CHRONOLOGICAL: "CorporateStandard",
  GTM_SCORECARD: "HybridPivot",
};

export const TemplateIdSchema = z.preprocess(
  (v) => (typeof v === "string" ? (LEGACY_TEMPLATE_IDS[v] ?? v) : v),
  z.enum(TEMPLATE_IDS)
);

export const TemplateSettingsSchema = z.object({
  templateId: TemplateIdSchema.default("HybridPivot"),
  fontFamily: AtsSafeFontSchema.default("Calibri"),
  bodyFontSizePt: z.number().min(10).max(12).default(10.5),
  marginInches: z.number().min(0.5).max(1.0).default(0.65),
});

/**
 * Where this profile came from. "demo" = the fictional fixture: it can be previewed but is never
 * exported and never counts as candidate evidence. Absent in saved data -> "user".
 */
export const PROFILE_SOURCES = ["user", "demo"] as const;
export const ProfileSourceSchema = z.enum(PROFILE_SOURCES);
export type ProfileSource = z.infer<typeof ProfileSourceSchema>;

export const ResumeDataSchema = z.object({
  schemaVersion: z.literal("2026.2").default("2026.2"),
  profileSource: ProfileSourceSchema.default("user"),
  /** Target Role Track: the role the candidate is applying for (see ROLE_TRACKS). */
  roleTrack: RoleTrackSchema.default("ACCOUNT_EXECUTIVE"),
  targetHeadline: z.string().trim().default(""),
  executiveSummary: z.string().trim().default(""),
  contact: ContactInfoSchema,
  workExperience: z.array(WorkExperienceEntrySchema).default([]),
  education: z.array(EducationEntrySchema).default([]),
  skills: z.array(z.string().trim().min(1)).default([]),
  certifications: z.array(z.string().trim().min(1)).default([]),
  templateSettings: TemplateSettingsSchema.default({}),
  /**
   * Active hiring stakeholder lens(es) for UI highlighting, checklist coverage, and tailoring order.
   * Strictly optional (no default) and never rendered as text in exported resumes.
   */
  activeStakeholders: z.array(StakeholderLensSchema).max(4).optional(),
  /**
   * Optional 2-line single-column Performance Snapshot rendered directly under Summary when true.
   * Absent / false = omitted so legacy exports stay byte-identical.
   */
  includePerformanceSnapshot: z.boolean().optional(),
});
export type ResumeData = z.infer<typeof ResumeDataSchema>;

// ---------------------------------------------------------------------------
// 5. ATS-Safe Scope Header Formatter & Export Sanitizer
// ---------------------------------------------------------------------------

/**
 * Renders the Scope & Attainment Header (plain text) that sits immediately below the
 * Role Title / Company / Date line and BEFORE resume bullets.
 *
 * Returns 0 or 1 string (the header is one wrapped paragraph: "Scope: ... | Attainment: ...").
 * Kept as `string[]` so existing callers (Tab 1 live preview) keep working.
 * The implementation lives in lib/resume/scopeHeader.ts — the single source for templates,
 * the live preview and both exporters. `scopeHeader.confidentialityMode` is the data-model
 * field behind the "Mask Raw Dollar Quotas" toggle.
 */
export function formatScopeHeaderLines(
  scopeHeader: ScopeHeader,
  track: RoleTrack
): string[] {
  return buildScopeHeader(scopeHeader, track).lines;
}

/**
 * Strips `interviewStarNotes` and raw draft fields so STAR material can NEVER
 * leak into ATS .docx/.pdf exports or LinkedIn Sync payloads.
 */
export function toAtsExportPayload(resume: ResumeData) {
  const { activeStakeholders: _stakeholders, ...publicResume } = resume;
  void _stakeholders;
  return {
    ...publicResume,
    workExperience: resume.workExperience.map(
      ({ interviewStarNotes: _omitted, ...rest }) => ({
        ...rest,
        renderedScopeHeader: formatScopeHeaderLines(
          rest.scopeHeader,
          rest.roleTrackOverride ?? resume.roleTrack
        ),
        bullets: rest.bullets.map(({ rawText: _draft, confirmedWin: _win, ...b }) => b),
      })
    ),
  };
}

/**
 * Factory for an empty WorkExperienceEntry — NEVER pre-fills fake % or $ amounts.
 */
export function createEmptyWorkExperience(id: string): WorkExperienceEntry {
  return {
    id,
    company: "",
    roleTitle: "",
    location: "",
    startDate: "01/2024",
    endDate: "Present",
    isCurrentRole: true,
    // 01/2024 – Present are placeholders, not facts: the user must confirm them explicitly.
    datesConfirmed: false,
    scopeHeader: {
      segmentOrTerritory: "",
      targetPersona: "",
      dealSizeOrBookSummary: "",
      confidentialityMode: false,
      sdr: {
        attainmentCadence: "QUARTERLY",
        attainmentPeriodLabel: "",
        quotaMetric: "",
        pipelineWindowLabel: "",
        sqoOrMeetingAttainmentPct: null,
        pipelineSourcedUsd: null,
        outboundMotionTags: [],
      },
      ae: {
        multiYearAttainment: [],
        acv: null,
        acvBand: null,
        salesCycleLength: "",
        winRate: null,
        rankOrClub: "",
        methodologies: [],
        tools: [],
      },
      cs: {
        bookSizeArr: null,
        accountCount: null,
        nrrPct: null,
        grrPct: null,
        logoChurnPct: null,
        expansionArr: null,
        scalableSystems: [],
        tools: [],
      },
      general: { kpis: [] },
    },
    bullets: [
      {
        id: `${id}-bullet-1`,
        rawText: "",
        framework: "XYZ",
        finalBullet: "",
        verifiedMetrics: [],
      },
    ],
    interviewStarNotes: {
      situation: "",
      task: "",
      action: "",
      result: "",
      objectionOrFailureLesson: "",
    },
  };
}

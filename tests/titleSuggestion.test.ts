// Smart title -> scorecard suggestion: deterministic, suggestion-only, never destructive.
import test from "node:test";
import assert from "node:assert/strict";
import { ResumeDataSchema, WorkExperienceEntrySchema, type RoleTrack } from "../src/lib/schema/resumeSchema.ts";
import {
  ROLE_TRACK_META,
  scorecardSuggestionFor,
  scorecardTagsFor,
  setRoleScorecard,
  suggestScorecardForTitle,
} from "../src/lib/resume/roleTracks.ts";
import { parseResumeTextHeuristic } from "../src/lib/import/resumeParser.ts";

test("TS-1 titles map to the right scorecard; leadership and ops titles are tested before IC titles", () => {
  const cases: Array<[string, RoleTrack]> = [
    ["Sales Development Manager", "SALES_DEVELOPMENT_MANAGER"],
    ["BDR Manager", "SALES_DEVELOPMENT_MANAGER"],
    ["SDR Team Lead", "SALES_DEVELOPMENT_MANAGER"],
    ["Director of Sales Development", "SALES_DEVELOPMENT_MANAGER"],
    ["Head of Sales Development", "SALES_DEVELOPMENT_MANAGER"],
    ["Senior SDR", "SDR_BDR"],
    ["Sales Development Representative", "SDR_BDR"],
    ["Business Development Representative", "SDR_BDR"],
    ["Account Executive", "ACCOUNT_EXECUTIVE"],
    ["Enterprise AE", "ACCOUNT_EXECUTIVE"],
    ["Customer Success Manager", "CUSTOMER_SUCCESS"],
    ["Account Manager", "CUSTOMER_SUCCESS"],
    ["RevOps Manager", "REVOPS"],
    ["Revenue Operations Analyst", "REVOPS"],
    ["Salesforce Administrator", "REVOPS"],
    ["GTM Systems Lead", "REVOPS"],
    ["Sales Enablement", "SALES_ENABLEMENT"],
    ["Sales Enablement Manager", "SALES_ENABLEMENT"],
    ["Revenue Enablement Lead", "SALES_ENABLEMENT"],
    ["Sales Trainer", "SALES_ENABLEMENT"],
    ["Sales Operations Manager", "SALES_OPS_MANAGEMENT"],
    ["Director, Sales Ops", "SALES_OPS_MANAGEMENT"],
    ["Deal Desk Manager", "SALES_OPS_MANAGEMENT"],
    ["Sales Compensation Analyst", "SALES_OPS_MANAGEMENT"],
    ["Store Manager", "GENERAL"],
    ["Software Engineer", "GENERAL"],
    ["Registered Nurse", "GENERAL"],
  ];
  for (const [title, track] of cases) {
    const s = suggestScorecardForTitle(title);
    assert.equal(s?.track, track, `${title} -> ${s?.track}`);
    assert.equal(s?.label, ROLE_TRACK_META[track].label);
  }
  assert.match(suggestScorecardForTitle("Sales Development Manager")!.reason, /^Title looks like Sales Development Manager$/);
});

test("TS-2 empty or ambiguous commercial titles get NO suggestion (never a guess)", () => {
  for (const t of ["", " ", "x", "Business Development Manager", "Sales Manager", "Partner Manager", "Growth Lead", "VP Sales"]) {
    assert.equal(suggestScorecardForTitle(t), null, `"${t}" should not be guessed`);
  }
});

test("TS-3 the chip shows only on a mismatch with the role's CURRENT scorecard (own type, else the target)", () => {
  const resume = { roleTrack: "SDR_BDR" as RoleTrack };
  const role = (roleTitle: string, roleTrackOverride?: RoleTrack) => ({ roleTitle, roleTrackOverride });
  // Applying to SDR but typed an SDM title on a role still following the target -> suggest SDM.
  assert.equal(scorecardSuggestionFor(resume, role("Sales Development Manager"))?.track, "SALES_DEVELOPMENT_MANAGER");
  // Already on the matching scorecard -> no chip.
  assert.equal(scorecardSuggestionFor(resume, role("Sales Development Manager", "SALES_DEVELOPMENT_MANAGER")), null);
  assert.equal(scorecardSuggestionFor(resume, role("SDR")), null);
  // Explicit scorecard wins over the target when deciding mismatch.
  assert.equal(scorecardSuggestionFor(resume, role("Store Manager", "SDR_BDR"))?.track, "GENERAL");
  assert.equal(scorecardSuggestionFor(resume, role("Store Manager", "GENERAL")), null);
  assert.equal(scorecardSuggestionFor(resume, role("Account Executive", "SALES_ENABLEMENT"))?.track, "ACCOUNT_EXECUTIVE");
  // Ambiguous title -> no chip regardless of scorecard.
  assert.equal(scorecardSuggestionFor(resume, role("Sales Manager", "GENERAL")), null);
});

test("TS-4 accepting a suggestion only sets the role's scorecard type; every metric on every scorecard is preserved", () => {
  const entry = WorkExperienceEntrySchema.parse({
    id: "r", company: "C", roleTitle: "Sales Development Manager", startDate: "01/2022", endDate: "12/2023",
    scopeHeader: {
      segmentOrTerritory: "NA",
      sdr: { sqoOrMeetingAttainmentPct: 120, outboundMotionTags: ["Clay"] },
      sdm: { teamSize: 8, teamQuotaAttainmentPct: 104 },
    },
    bullets: [{ id: "b", finalBullet: "Led 8 SDRs to 104% of team quota by rebuilding call coaching." }],
  });
  const switched = setRoleScorecard(entry, "SALES_DEVELOPMENT_MANAGER");
  assert.equal(switched.roleTrackOverride, "SALES_DEVELOPMENT_MANAGER");
  assert.deepEqual(switched.scopeHeader, entry.scopeHeader, "SDR figures are kept (switch back restores them)");
  assert.deepEqual(switched.bullets, entry.bullets);
  assert.equal(entry.roleTrackOverride, undefined, "pure: the original entry is untouched");
  assert.equal(setRoleScorecard(switched, "SALES_DEVELOPMENT_MANAGER"), switched, "no-op when unchanged");
  assert.equal(WorkExperienceEntrySchema.safeParse(switched).success, true);
});

test("TS-5 scorecard tags are read from the role's OWN track only", () => {
  const scope = WorkExperienceEntrySchema.parse({
    id: "r", company: "C", roleTitle: "T", startDate: "01/2022", endDate: "12/2023",
    scopeHeader: {
      sdr: { outboundMotionTags: ["Clay"] },
      ae: { methodologies: ["MEDDPICC"], tools: ["Gong"] },
      sdm: { programsAndCoaching: ["Call Coaching"], tools: ["Outreach"] },
      enablement: { programsBuilt: ["SKO"], tools: ["Highspot"] },
      revops: { coreRemit: ["Data Hygiene"], tools: ["LeanData"] },
      salesOps: { coreRemit: ["Deal Desk"], tools: ["Anaplan"] },
    },
  }).scopeHeader;
  assert.deepEqual(scorecardTagsFor(scope, "SDR_BDR"), { methods: [], tools: ["Clay"] });
  assert.deepEqual(scorecardTagsFor(scope, "ACCOUNT_EXECUTIVE"), { methods: ["MEDDPICC"], tools: ["Gong"] });
  assert.deepEqual(scorecardTagsFor(scope, "SALES_DEVELOPMENT_MANAGER"), { methods: ["Call Coaching"], tools: ["Outreach"] });
  assert.deepEqual(scorecardTagsFor(scope, "SALES_ENABLEMENT"), { methods: ["SKO"], tools: ["Highspot"] });
  assert.deepEqual(scorecardTagsFor(scope, "REVOPS"), { methods: ["Data Hygiene"], tools: ["LeanData"] });
  assert.deepEqual(scorecardTagsFor(scope, "SALES_OPS_MANAGEMENT"), { methods: ["Deal Desk"], tools: ["Anaplan"] });
  assert.deepEqual(scorecardTagsFor(scope, "GENERAL"), { methods: [], tools: [] });
});

test("TS-6 import: new titles get their own scorecard; previously recognised titles import exactly as before", () => {
  const text = [
    "Riley Chen",
    "riley.chen@mailbox.dev | 415-555-0100 | Oakland, CA",
    "",
    "Experience",
    "Sales Development Manager | Brightline | Oakland, CA | 03/2022 - Present",
    "- Led 12 SDRs to 112% of team quota by rebuilding call coaching.",
    "Revenue Operations Analyst | Ledgerline | Remote | 01/2020 - 02/2022",
    "- Lifted MQL-to-SQL conversion 18% by rebuilding lead routing.",
    "Sales Development Representative | CloudPulse | Seattle, WA | 02/2018 - 12/2019",
    "- Booked 40 meetings per quarter with IT leaders.",
    "Business Development Manager | Northwind | Austin, TX | 01/2016 - 01/2018",
    "- Opened 20 partner accounts.",
  ].join("\n");
  const { resume } = parseResumeTextHeuristic(text);
  const byTitle = Object.fromEntries(resume.workExperience.map((e) => [e.roleTitle, e.roleTrackOverride ?? resume.roleTrack]));
  assert.equal(resume.roleTrack, "SALES_DEVELOPMENT_MANAGER", "profile target follows the most recent recognised title");
  assert.equal(byTitle["Sales Development Manager"], "SALES_DEVELOPMENT_MANAGER", "no longer imported as an SDR title");
  assert.equal(byTitle["Revenue Operations Analyst"], "REVOPS");
  assert.equal(byTitle["Sales Development Representative"], "SDR_BDR");
  // Legacy fallback keeps the original mapping for titles the new rules leave ambiguous.
  assert.equal(byTitle["Business Development Manager"], "SDR_BDR");
  assert.equal(ResumeDataSchema.safeParse(resume).success, true);
});

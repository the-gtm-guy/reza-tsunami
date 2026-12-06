// UI regression checks for the 8-track Target Role Track selector, per-role scorecard selector,
// title chip, pivot badge / recommendation and new-track scorecard fields (static source, like
// tests/uiLayout.test.ts). Real-browser checks are reported separately in the PR.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { ROLE_TRACKS } from "../src/lib/schema/resumeSchema.ts";
import { ROLE_TRACK_META } from "../src/lib/resume/roleTracks.ts";

const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const tab1 = read("src/components/editor/Tab1MyProfileEditor.tsx");
const fields = read("src/components/editor/NewTrackScorecardFields.tsx");
const pivotCard = read("src/components/editor/PivotRecommendation.tsx");
const guardrail = read("src/components/editor/CommercialGuardrailPanel.tsx");
const tailorPanel = read("src/components/editor/TailorPanel.tsx");
const tab5 = read("src/components/editor/Tab5LinkedInSync.tsx");
const page = read("src/app/preview/page.tsx");

test("UX-1 Target Role Track selector: relabeled heading + helper copy, all 8 tracks in the responsive 1/2/4 grid", () => {
  assert.ok(tab1.includes("Target Role Track (The Role You Are Applying For)"));
  assert.ok(
    tab1.includes(
      "Pick the role you want next—even if you haven&apos;t held that exact title yet. Each past\n              job below keeps its own real scorecard so mixed career histories stay accurate."
    ) || /Pick the role you want next—even if you haven&apos;t held that exact title yet\.\s+Each past\s+job below keeps its own real scorecard so mixed career histories stay accurate\./.test(tab1)
  );
  assert.ok(tab1.includes('className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"'), "8-track grid classes");
  assert.ok(!tab1.includes("Select Target Role Track"), "old heading removed");
  assert.ok(tab1.includes("ROLE_TRACKS.map((track) =>"), "grid renders every ROLE_TRACK");
  assert.equal(ROLE_TRACKS.length, 8);
  // Cards can shrink and wrap: no clipping of long badges in a 4-column row.
  const grid = tab1.slice(tab1.indexOf('data-testid="target-track-grid"'), tab1.indexOf("{/* Single full-width column"));
  assert.match(grid, /flex min-w-0 flex-col/);
  assert.ok((grid.match(/break-words/g) ?? []).length >= 3, "label, badge and description wrap");
  assert.ok(!/\btruncate\b|\bline-clamp|\boverflow-hidden\b|\bwhitespace-nowrap\b/.test(grid), "nothing in a track card is clipped");
  // Changing the target goes through retargetResume (past scorecards never flip).
  assert.ok(grid.includes("onChange(retargetResume(value, track))"));
});

test("UX-2 every track has clean Title Case metadata; new labels/badges match the spec", () => {
  for (const t of ROLE_TRACKS) {
    const m = ROLE_TRACK_META[t];
    assert.ok(m.label && m.badge && m.description, t);
    // "SDR / BDR" is two standard acronyms; every other label must contain lowercase letters.
    if (t !== "SDR_BDR") assert.notEqual(m.label, m.label.toUpperCase(), `${t} label is not ALL CAPS`);
    assert.notEqual(m.badge, m.badge.toUpperCase(), `${t} badge is not ALL CAPS`);
  }
  assert.equal(ROLE_TRACK_META.SALES_DEVELOPMENT_MANAGER.badge, "Team Pipeline, Rep Attainment & Ramp Scorecard");
  assert.equal(ROLE_TRACK_META.SALES_ENABLEMENT.badge, "Ramp Reduction, Methodology Adoption & Win-Rate Impact Scorecard");
  assert.equal(ROLE_TRACK_META.REVOPS.label, "RevOps / Revenue Operations");
  assert.equal(ROLE_TRACK_META.REVOPS.badge, "Full-Funnel Systems, Forecast Accuracy & Pipeline Velocity Scorecard");
  assert.equal(ROLE_TRACK_META.SALES_OPS_MANAGEMENT.badge, "Territory/Quota Planning, Comp & Deal Desk Leadership Scorecard");
  assert.equal(ROLE_TRACK_META.SDR_BDR.label, "SDR / BDR");
  assert.equal(ROLE_TRACK_META.CUSTOMER_SUCCESS.label, "Customer Success / AM");
  assert.equal(ROLE_TRACK_META.GENERAL.label, "General / Cross-Functional");
});

test("UX-3 per-role selector: 'This Role's Scorecard Type' lists all 8 tracks; the old override label is gone", () => {
  assert.ok(tab1.includes("This Role&apos;s Scorecard Type (What You Actually Did Here)"));
  assert.ok(!tab1.includes("Role Track Override"), "confusing label removed");
  assert.ok(!tab1.includes("Follow Tab 1"), "no implicit 'follow' option");
  assert.ok(tab1.includes("id={`role-scorecard-${exp.id}`}"));
  assert.ok(tab1.includes('htmlFor={`role-scorecard-${exp.id}`}'), "label is bound to the select");
  const select = tab1.slice(tab1.indexOf("id={`role-scorecard-${exp.id}`}"), tab1.indexOf("</select>", tab1.indexOf("id={`role-scorecard-${exp.id}`}")));
  assert.ok(select.includes("ROLE_TRACKS.map((t) =>"));
  assert.ok(select.includes("setRoleScorecard(curr, e.target.value as RoleTrack)"));
  // New roles are created with an explicit scorecard type (rule lives in lib/resume/newRole.ts since PR #10).
  assert.ok(tab1.includes("onChange(addRoleToResume(value, `exp-${Date.now()}`))"));
  const newRole = read("src/lib/resume/newRole.ts");
  assert.ok(newRole.includes("{ ...createEmptyWorkExperience(id), roleTrackOverride: targetTrack }"));
});

test("UX-4 title -> scorecard chip is a non-destructive suggestion (Switch / Keep current), never auto-applied", () => {
  assert.ok(tab1.includes("data-testid={`scorecard-suggestion-${exp.id}`}"));
  assert.ok(tab1.includes("Title looks like <strong>{suggestion.label}</strong> — switch this role&apos;s scorecard?"));
  assert.ok(tab1.includes("Keep current"));
  assert.ok(tab1.includes("Switch to {suggestion.label}"));
  // The only writes happen in the Switch click handler; the title input never sets roleTrackOverride.
  const titleInput = tab1.slice(tab1.indexOf("id={`role-title-${exp.id}`}"), tab1.indexOf("</label>", tab1.indexOf("id={`role-title-${exp.id}`}")));
  assert.ok(!titleInput.includes("roleTrackOverride") && !titleInput.includes("setRoleScorecard"));
  const chip = tab1.slice(tab1.indexOf("data-testid={`scorecard-suggestion-${exp.id}`}"), tab1.indexOf("Keep current"));
  assert.equal((chip.match(/setRoleScorecard/g) ?? []).length, 1, "exactly one explicit apply action");
  assert.match(chip, /shrink-0 whitespace-nowrap/, "chip buttons stay on one line");
});

test("UX-5 Transferable Pivot Mode badge on mismatched roles; HybridPivot recommendation in Tab 2 and Tab 3; LinkedIn banner in Tab 5", () => {
  assert.ok(tab1.includes("data-testid={`pivot-badge-${exp.id}`}"));
  assert.ok(tab1.includes("Transferable Pivot Mode · {bridgeLabel(effectiveTrack, value.roleTrack)}"));
  assert.ok(tab1.includes("const isBridge = effectiveTrack !== value.roleTrack;"));
  assert.ok(pivotCard.includes("HybridPivot") && pivotCard.includes("Summary and Skills (core competencies) above"));
  assert.ok(pivotCard.includes("pivot-recommendation-${context}"));
  assert.ok(page.includes('context="design"') && page.includes('setTemplateSettings({ templateId: "HybridPivot" })'), "Tab 3 shows it with a one-click switch");
  assert.ok(tailorPanel.includes('context="tailor"'), "Tab 2 shows it");
  assert.ok(tailorPanel.includes('data-testid="tailor-pivot-summary"') && tailorPanel.includes('data-testid="transferable-proof"'));
  assert.ok(tab5.includes('data-testid="linkedin-pivot"'));
});

test("UX-6 new-track scorecard fields: optional, blank by default, ids line up with guardrail Jump-to-Fix targets", () => {
  for (const id of [
    "sdm-team-size", "sdm-team-attainment", "sdm-reps-at-quota", "sdm-team-pipeline", "sdm-ramp", "sdm-sqo-conversion",
    "enablement-org", "enablement-ramp", "enablement-adoption", "enablement-lift",
    "revops-scale", "revops-forecast", "revops-conversion", "revops-efficiency",
    "salesops-org", "salesops-forecast", "salesops-sla", "salesops-planning",
  ]) assert.ok(fields.includes(`idPrefix: "${id}"`), id);
  for (const prefix of ["sdm-team-attainment", "enablement-ramp", "revops-forecast", "salesops-forecast"]) {
    assert.ok(guardrail.includes(`idPrefix: "${prefix}"`), `guardrail focus ${prefix}`);
    assert.ok(fields.includes(`idPrefix: "${prefix}"`), `field exists for ${prefix}`);
  }
  assert.ok(fields.includes("Every field is optional."));
  assert.match(fields, /value=\{typeof raw === "number" \? raw : ""\}/, "numbers start blank — never pre-filled");
  assert.ok(tab1.includes("<NewTrackScorecardFields"));
  // Tag toggles stay on one line; grids collapse to one column.
  assert.match(fields, /shrink-0 whitespace-nowrap rounded-full/);
  assert.ok(fields.includes("grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"));
});

test("UX-7 zero `uppercase` regressions in all editor files (including the new components)", () => {
  const dir = new URL("../src/components/editor/", import.meta.url);
  for (const f of readdirSync(dir).filter((x) => /\.tsx?$/.test(x))) {
    const src = read(`src/components/editor/${f}`);
    assert.ok(!/\buppercase\b/.test(src), `${f} uses the uppercase utility`);
    assert.ok(!/text-transform\s*:\s*uppercase/i.test(src), `${f} uppercases via CSS`);
  }
  for (const s of [fields, pivotCard]) {
    // Visible copy is Title / Sentence case (acronyms like SDR, ARR, SLA are fine).
    assert.ok(!/>[A-Z]{6,}[^<]*</.test(s.replace(/\b(?:SDR|BDR|ARR|SLA|SQO|GTM|MQL|SQL|CRM|SKO)\b/g, "")), "no shouting copy");
  }
});

test("UX-8 all existing Jump-to-Fix / panel DOM ids are intact", () => {
  for (const id of [
    'id="contact-fullName"', 'id="contact-email"', 'id="contact-cityState"', "id={`contact-${key}`}",
    "id={`role-title-${exp.id}`}", "id={`role-company-${exp.id}`}", "id={`role-start-${exp.id}`}", "id={`role-end-${exp.id}`}",
    "id={`dates-confirm-${exp.id}`}", "id={`scope-segment-${exp.id}`}", "id={`grr-pct-input-${exp.id}`}",
  ]) assert.ok(tab1.includes(id), id);
  for (const id of ['id="tab-3-panel"']) assert.ok(page.includes(id), id);
  assert.ok(read("src/components/editor/TailorPanel.tsx").includes("tab-2-panel"));
  assert.ok(read("src/components/editor/Tab4AtsAuditExport.tsx").includes("tab-4-panel"));
  assert.ok(tab5.includes("tab-5-panel"));
  assert.ok(read("src/components/editor/Tab6StarInterviewPrep.tsx").includes("tab-6-panel"));
  assert.ok(page.includes('id="tab-1-panel"'));
});

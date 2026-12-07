// Static UI regression for the tool picker, custom-tool entry, Skills section and target-job tool
// selector: clean sentence/Title case (zero `uppercase`), single-line buttons, wiring on every track,
// and every Jump-to-Fix / panel id intact. (Real-browser layout checks run outside the repo.)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const picker = read("src/components/editor/RoleToolPicker.tsx");
const selector = read("src/components/editor/TargetToolSelector.tsx");
const tab1 = read("src/components/editor/Tab1MyProfileEditor.tsx");
const newTrack = read("src/components/editor/NewTrackScorecardFields.tsx");
const tailorPanel = read("src/components/editor/TailorPanel.tsx");
const page = read("src/app/preview/page.tsx");

// An opening <button ...> tag; `=>` inside an onClick handler does not end it.
const buttonTags = (src: string): string[] => [...src.matchAll(/<button\b(?:=>|[^>])*>/g)].map((m) => m[0]);

test("TU-1 zero `uppercase` / `normal-case` in the picker, the selector and every editor file", () => {
  for (const [name, src] of [["RoleToolPicker", picker], ["TargetToolSelector", selector]] as const) {
    assert.ok(!/\buppercase\b|\bnormal-case\b/.test(src), `${name} uses a case utility`);
    assert.ok(!/text-transform\s*:/i.test(src), `${name} sets text-transform`);
  }
  const dir = new URL("../src/components/editor/", import.meta.url);
  for (const f of readdirSync(dir).filter((x) => /\.tsx?$/.test(x))) {
    assert.ok(!/\buppercase\b/.test(read(`src/components/editor/${f}`)), `${f} uses the uppercase utility`);
  }
});

test("TU-2 every button in the new components stays on one line (whitespace-nowrap) and chips cannot shrink", () => {
  for (const [name, src] of [["RoleToolPicker", picker], ["TargetToolSelector", selector]] as const) {
    const tags = buttonTags(src);
    assert.ok(tags.length >= (name === "RoleToolPicker" ? 4 : 2), `${name} has buttons`);
    // The shared chip class (`chipBase`) carries whitespace-nowrap, so a chip button references it.
    for (const tag of tags) assert.match(tag, /whitespace-nowrap|\$\{chipBase\}/, `${name}: ${tag.slice(0, 80).replace(/\s+/g, " ")}`);
  }
  // The Skills section buttons added to Tab 1 follow the same rule.
  const skills = tab1.slice(tab1.indexOf('id="skills-section"'));
  for (const tag of buttonTags(skills)) assert.match(tag, /whitespace-nowrap/);
  assert.match(picker, /const chipBase = "shrink-0 whitespace-nowrap rounded-full/);
  // Containers wrap and children can shrink: no horizontal overflow.
  assert.ok(picker.includes("flex min-w-0 flex-wrap gap-1.5"));
  assert.ok(picker.includes("max-h-72 min-w-0 space-y-3 overflow-y-auto"));
  assert.ok(selector.includes("min-w-0 rounded-lg border"));
});

test("TU-3 picker content: two preset tiers first, search, Browse all tools drawer by category, custom tool entry", () => {
  const order = [
    "data-testid={`role-tools-selected-",
    "data-testid={`role-tools-expected-",
    "data-testid={`role-tools-nice-",
    "id={`role-tool-search-",
    "{browseOpen ? \"Hide all tools\" : \"Browse all tools\"}",
    "data-testid={`role-tools-drawer-",
    "+ Add custom tool",
  ].map((s) => (s.startsWith("+ Add") ? picker.lastIndexOf(s) : picker.indexOf(s)));
  assert.ok(order.every((i) => i >= 0), JSON.stringify(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order, "sections appear in the specified order");
  assert.ok(picker.includes("presetToolsFor(track)"), "both preset tiers come from ROLE_TRACK_TOOL_PRESETS");
  assert.ok(picker.includes("groupedCatalog("), "drawer is grouped by the 7 catalog categories");
  assert.ok(picker.includes("searchTools(query)"));
  assert.ok(picker.includes('aria-expanded={browseOpen}'));
  assert.ok(picker.includes('role="alert"'), "custom tool errors are announced");
  assert.ok(picker.includes("aria-label={`Remove ${tool}`}"), "selected chips are removable");
  assert.ok(picker.includes("MAX_TOOL_NAME_LENGTH"));
  // A chip is rendered by a plain function so it keeps keyboard focus after toggling.
  assert.ok(picker.includes("const renderChip = (tool: string)") && !/const ToolChip\b/.test(picker));
  // Sentence / Title case copy.
  for (const s of ["Tools you used in this role", "Browse all tools", "Hide all tools", "+ Add custom tool"]) assert.ok(picker.includes(s), s);
  assert.ok(!/>[A-Z]{6,}[^<]*</.test(picker.replace(/\b(?:GTM|CRM|ATS|SDR|BDR|ARR)\b/g, "")), "no shouting copy");
});

test("TU-4 Tab 1 renders the picker for every track (outside any track conditional) and drops the cramped per-track chips", () => {
  assert.ok(tab1.includes("<RoleToolPicker"));
  const at = tab1.indexOf("<RoleToolPicker");
  const before = tab1.slice(tab1.lastIndexOf("{/* Track-Specific Fields", at), at);
  // The last track-specific block ended before the picker: no still-open `effectiveTrack ===` / isNewTrack condition.
  const opens = (before.match(/\{\s*effectiveTrack ===|\{\s*isNewTrack\(/g) ?? []).length;
  const closes = (before.match(/\n\s{18}\)\}\n/g) ?? []).length;
  assert.ok(closes >= opens, "the picker sits outside the track-specific conditionals");
  assert.match(tab1.slice(at - 120, at + 220), /track=\{effectiveTrack\}/);
  assert.ok(!/AE_TOOLS|CS_TOOLS|SDR_STACK_TAGS/.test(tab1), "legacy per-track tool chip lists are gone");
  assert.ok(tab1.includes("SDR_MOTION_TAGS"), "SDR keeps its non-product motion tags");
  assert.ok(!/_TOOLS/.test(newTrack), "the four new tracks no longer carry their own tool chips");
  assert.ok(newTrack.includes("data-testid={`new-track-fields-${track}`}"));
});

test("TU-5 Skills section and target-job tool selector are wired into Tab 1, Tab 2 and the workspace", () => {
  assert.ok(tab1.includes('id="skills-section"') && tab1.includes('data-testid="skills-section"'));
  assert.ok(tab1.includes("<TargetToolSelector resume={value} onChange={onChange} targetProfile={targetProfile} />"));
  assert.ok(tab1.includes('id="skills-add-input"'));
  assert.ok(page.includes("<Tab1MyProfileEditor value={resume} onChange={setResume} targetProfile={targetProfile} />"));
  assert.ok(tailorPanel.includes('<TargetToolSelector') && tailorPanel.includes('variant="compact"'));
  for (const s of ["Apply Job-Relevant Tools to Resume Skills", "Matches Target JD", "Matches Target Track", "Other Verified Tool"]) {
    assert.ok(selector.includes(s) || read("src/lib/resume/toolSync.ts").includes(s), s);
  }
  assert.ok(selector.includes("jdToolGaps("), "JD-only tools are shown as gaps, never added");
  assert.ok(!selector.includes("addSkillEntry"), "the selector only ever toggles verified tools");
});

test("TU-6 all existing Jump-to-Fix and panel DOM ids are intact", () => {
  for (const id of [
    'id="contact-fullName"', 'id="contact-email"', 'id="contact-cityState"', "id={`contact-${key}`}",
    "id={`role-title-${exp.id}`}", "id={`role-company-${exp.id}`}", "id={`role-start-${exp.id}`}", "id={`role-end-${exp.id}`}",
    "id={`dates-confirm-${exp.id}`}", "id={`scope-segment-${exp.id}`}", "id={`grr-pct-input-${exp.id}`}", "id={`role-scorecard-${exp.id}`}",
  ]) assert.ok(tab1.includes(id), id);
  for (const id of ['id="tab-3-panel"']) assert.ok(page.includes(id), id);
  assert.ok(tailorPanel.includes("tab-2-panel"));
  assert.ok(read("src/components/editor/Tab4AtsAuditExport.tsx").includes("tab-4-panel"));
  assert.ok(read("src/components/editor/Tab5LinkedInSync.tsx").includes("tab-5-panel"));
  assert.ok(read("src/components/editor/Tab6StarInterviewPrep.tsx").includes("tab-6-panel"));
  assert.ok(read("src/components/editor/NewTrackScorecardFields.tsx").includes('idPrefix: "sdm-team-attainment"'));
});

test("TU-7 toolchain pins, template ids and single-source modules are untouched", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.dependencies.zod, /^\^3\./);
  assert.match(pkg.devDependencies.typescript, /^\^6\./);
  assert.equal(pkg.scripts.test, "node --test tests/*.test.ts");
  const schema = read("src/lib/schema/resumeSchema.ts");
  for (const id of ["ClassicExecutive", "ModernTech", "CorporateStandard", "HybridPivot"]) assert.ok(schema.includes(`"${id}"`), id);
  assert.ok(schema.includes('schemaVersion: z.literal("2026.2")'));
  assert.ok(read("src/lib/resume/scopeHeader.ts").includes("export function buildScopeHeader"));
  assert.ok(read("src/lib/export/preflight.ts").length > 0 && read("src/lib/resume/moneyFigures.ts").length > 0);
  assert.ok(!/roleTools|toolCatalog/.test(read("src/lib/resume/scopeHeader.ts")), "tools never enter buildScopeHeader");
  assert.ok(!/tools\b/i.test(read("src/lib/export/resumeBlocks.ts").replace(/skills/gi, "")), "exporters render no tool lists outside Skills");
  assert.ok(!/parameter propert|constructor\s*\(\s*(?:private|public|readonly)/.test(read("src/lib/resume/toolCatalog.ts")));
});

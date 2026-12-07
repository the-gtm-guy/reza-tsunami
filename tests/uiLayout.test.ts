// UI layout & typography regression checks (static source + the pure tab registry).
//
// This PR only touches workspace layout, responsive form grids and UI chrome typography. These
// tests pin the contract: no shouting (`uppercase`) on editor chrome, single-line action buttons,
// the full-width split workspace, the scanner outside the Role column, and every tab panel /
// Jump-to-Fix DOM id still present. No business logic is exercised here.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { SHOW_TAB_EVENT, WORKSPACE_TABS, isWorkspaceTabKey, showWorkspaceTab, tabKeyForPanelId } from "../src/components/editor/workspaceTabs.ts";

const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const editorDir = new URL("../src/components/editor/", import.meta.url);
const editorFiles = readdirSync(editorDir).filter((f) => f.endsWith(".tsx") || f.endsWith(".ts"));

const page = read("src/app/preview/page.tsx");
const tab1 = read("src/components/editor/Tab1MyProfileEditor.tsx");
const guardrail = read("src/components/editor/CommercialGuardrailPanel.tsx");
const globals = read("src/app/globals.css");

/** Every `className="..."` / `className={`...`}` string that precedes the first occurrence of `marker` in the same element. */
function classNameBefore(src: string, marker: string): string {
  const at = src.indexOf(marker);
  assert.ok(at >= 0, `missing marker: ${marker}`);
  const open = src.lastIndexOf("<button", at);
  assert.ok(open >= 0, `no <button before: ${marker}`);
  const tag = src.slice(open, at);
  const m = /className=(?:"([^"]*)"|\{`([^`]*)`\})/.exec(tag);
  assert.ok(m, `no className on button for: ${marker}`);
  return m[1] ?? m[2];
}

// ---------------------------------------------------------------------------------------------
// Typography: no unintended ALL CAPS on UI chrome
// ---------------------------------------------------------------------------------------------

test("UI-1 editor chrome and the preview page use no `uppercase` / `normal-case` utilities", () => {
  for (const f of editorFiles) {
    const src = read(`src/components/editor/${f}`);
    assert.ok(!/\buppercase\b/.test(src), `${f} still has the uppercase utility`);
    assert.ok(!/\bnormal-case\b/.test(src), `${f} still has normal-case`);
  }
  assert.ok(!/\buppercase\b/.test(page), "preview page still has the uppercase utility");
  assert.ok(!/text-transform\s*:\s*uppercase/i.test(globals), "globals.css must not uppercase anything");
});

test("UI-2 the cleaned section headings read in Title / Sentence case and the shouting inline word is gone", () => {
  for (const s of [
    "Scope &amp; Attainment Header (rendered before bullets)",
    "Live ATS Scope Header Preview (prints above bullets):",
    "Resume Bullets (3–5 front-loaded outcomes · max {MAX_BULLET_WORDS} words)",
    "Tab 1 · My Profile",
    "immediately under your title before XYZ/CAR bullets.",
  ]) {
    assert.ok(tab1.includes(s), `Tab 1 should contain: ${s}`);
  }
  assert.ok(read("src/components/editor/ResumeImportCard.tsx").includes("Tab 1 · Import Existing Resume"));
  assert.ok(!/under your title BEFORE/.test(tab1), "no inline BEFORE shouting");
  assert.ok(!/Rendered BEFORE Bullets/.test(tab1.replace(/\{\/\*[\s\S]*?\*\/\}/g, "")), "no ALL CAPS BEFORE in rendered text");
});

test("UI-3 intentional uppercase is untouched: the private brag-book banner and the resume templates", () => {
  assert.ok(read("src/lib/interview/types.ts").includes("PRIVATE INTERVIEW BRAG BOOK (DO NOT UPLOAD TO ATS OR PUBLIC LINKEDIN)"));
  assert.ok(read("src/components/editor/Tab6StarInterviewPrep.tsx").includes("PRIVATE INTERVIEW BRAG BOOK (DO NOT U"));
  // Standard acronyms stay capitalised in the editor chrome.
  for (const a of ["ATS", "GTM", "XYZ", "CAR", "STAR", "SDR", "BDR", "NRR", "GRR", "ACV", "ARR", "SQO", "MM/YYYY"]) {
    assert.ok(tab1.includes(a), `acronym ${a} must stay capitalised in Tab 1`);
  }
});

// ---------------------------------------------------------------------------------------------
// Buttons stay on one line
// ---------------------------------------------------------------------------------------------

test("UI-4 `+ Add Role`, `+ Add XYZ / CAR Bullet` and `+ Lock Metric` are shrink-0 whitespace-nowrap", () => {
  for (const label of ["+ Add Role", "+ Add XYZ / CAR Bullet", "+ Lock Metric", "+ Add Year / Quarter", "+ Add KPI"]) {
    const cls = classNameBefore(tab1, label);
    assert.match(cls, /\bwhitespace-nowrap\b/, `${label} needs whitespace-nowrap`);
    assert.match(cls, /\bshrink-0\b/, `${label} needs shrink-0`);
  }
  // Section header + action rows wrap instead of colliding with helper text.
  const headerRow = tab1.slice(tab1.lastIndexOf("<div", tab1.indexOf("Work Experience &amp; Scope Headers")) - 200, tab1.indexOf("+ Add Role"));
  assert.match(headerRow, /flex flex-wrap items-center justify-between gap-3/);
  // The tab components' shared button styles are single-line too.
  for (const f of ["Tab4AtsAuditExport", "Tab5LinkedInSync", "Tab6StarInterviewPrep"]) {
    const src = read(`src/components/editor/${f}.tsx`);
    assert.match(src, /const primary = "shrink-0 whitespace-nowrap /, `${f} primary button`);
  }
  assert.match(read("src/components/editor/TailorInputs.tsx"), /export const button =\s*"shrink-0 whitespace-nowrap /);
});

// ---------------------------------------------------------------------------------------------
// Workspace shell
// ---------------------------------------------------------------------------------------------

test("UI-5 fluid workspace container, 2-column split with a sticky scrollable preview", () => {
  assert.match(page, /<main className="mx-auto w-full max-w-\[1800px\] px-4 py-6 sm:px-6 lg:px-8">/);
  assert.ok(!page.includes("max-w-[1700px]"));
  assert.ok(page.includes("split:grid-cols-[minmax(680px,1.25fr)_minmax(520px,1fr)]"));
  assert.ok(page.includes("split:items-start") && page.includes("split:gap-8"));
  assert.ok(page.includes("grid grid-cols-1 gap-6"), "stacks into one column below the split breakpoint");
  assert.ok(page.includes("split:sticky split:top-6 split:max-h-[calc(100vh-3rem)] split:overflow-y-auto"));
  // The columns' minimums plus gap and page gutters must fit the breakpoint, or the page overflows sideways.
  const m = /--breakpoint-split:\s*([\d.]+)rem/.exec(globals);
  assert.ok(m, "split breakpoint defined");
  const breakpointPx = Number(m[1]) * 16;
  assert.ok(680 + 520 + 32 + 2 * 32 + 16 /* classic scrollbar allowance */ <= breakpointPx, `split breakpoint ${breakpointPx}px is too small`);
  // Workspace column comes first (left) and holds the tab bar; the preview is the second column.
  assert.ok(page.indexOf('data-testid="workspace-column"') < page.indexOf('data-testid="workspace-tabs"'));
  assert.ok(page.indexOf('data-testid="workspace-tabs"') < page.indexOf('data-testid="preview-column"'));
});

test("UI-6 preview column toggles Visual Preview and the plain-text ATS read-out", () => {
  assert.ok(page.includes('"Visual preview"'));
  assert.ok(page.includes("What an ATS parser reads (plain text)"));
  assert.ok(page.includes("data-readout"), "plain-text read-out lines keep their hook");
  assert.ok(page.includes("<PaperPreview>") && page.includes("<Template resume={effective} />"));
  const paper = read("src/components/editor/PaperPreview.tsx");
  assert.ok(paper.includes("PAPER_WIDTH_PX = 816"));
  assert.ok(paper.includes("Fit width") && paper.includes("100%"));
});

test("UI-7 all six tab panels are wired once, kept mounted (hidden, not unmounted), and keep their ids", () => {
  assert.equal(WORKSPACE_TABS.length, 6);
  const sources = [
    page,
    read("src/components/editor/TailorPanel.tsx"),
    read("src/components/editor/Tab4AtsAuditExport.tsx"),
    read("src/components/editor/Tab5LinkedInSync.tsx"),
    read("src/components/editor/Tab6StarInterviewPrep.tsx"),
  ].join("\n");
  for (const t of WORKSPACE_TABS) {
    assert.equal((sources.match(new RegExp(`id="${t.panelId}"`, "g")) ?? []).length, 1, `${t.panelId} appears exactly once`);
  }
  for (const c of ["<Tab1MyProfileEditor", "<TailorPanel", "<Tab4AtsAuditExport", "<Tab5LinkedInSync", "<Tab6StarInterviewPrep"]) {
    assert.equal((page.match(new RegExp(c, "g")) ?? []).length, 1, `${c} rendered once`);
  }
  assert.match(page, /hidden=\{!active\}/);
  assert.ok(!/activeTab === "\w+" &&/.test(page), "inactive tabs must not be unmounted (their state would reset)");
  assert.match(page, /role="tablist"/);
  assert.match(page, /aria-selected=\{selected\}/);
  // Existing contracts other suites assert literally.
  assert.ok(page.includes("<Tab6StarInterviewPrep resume={resume} targetProfile={targetProfile} />"));
  assert.ok(page.includes("<Tab5LinkedInSync resume={resume} maskCurrent={maskCurrent} targetProfile={targetProfile} />"));
  assert.ok(page.includes("applyEffectiveMasks(resume, maskCurrent)"));
});

test("UI-8 tab registry maps panel ids to tabs and Jump-to-Fix reveals the owning tab first", () => {
  assert.deepEqual(
    WORKSPACE_TABS.map((t) => t.panelId),
    ["tab-1-panel", "tab-2-panel", "tab-3-panel", "tab-4-panel", "tab-5-panel", "tab-6-panel"],
  );
  assert.equal(tabKeyForPanelId("tab-4-panel"), "export");
  assert.equal(tabKeyForPanelId("nope"), null);
  assert.ok(isWorkspaceTabKey("interview") && !isWorkspaceTabKey("tab-1-panel"));

  const seen: string[] = [];
  const target = new EventTarget();
  (globalThis as unknown as { window: EventTarget }).window = target;
  target.addEventListener(SHOW_TAB_EVENT, (e) => seen.push(String((e as CustomEvent).detail)));
  showWorkspaceTab("tab-5-panel");
  showWorkspaceTab("tab-2-panel");
  showWorkspaceTab("not-a-panel");
  delete (globalThis as unknown as { window?: EventTarget }).window;
  assert.deepEqual(seen, ["linkedin", "target"]);
  showWorkspaceTab("tab-1-panel"); // no window: no-op, no throw

  const tab4 = read("src/components/editor/Tab4AtsAuditExport.tsx");
  const jump = tab4.slice(tab4.indexOf("export function jumpToFix"), tab4.indexOf("const STATUS_STYLE"));
  assert.ok(jump.indexOf("showWorkspaceTab(PANEL_ID[t.tab])") >= 0 && jump.indexOf("showWorkspaceTab") < jump.indexOf("getElementById"));
  // The page's own preflight "Go to field" does the same.
  const goTo = page.slice(page.indexOf("function goTo("), page.indexOf("function onTabKeyDown"));
  assert.ok(goTo.indexOf('showWorkspaceTab("tab-1-panel")') >= 0 && goTo.indexOf("showWorkspaceTab") < goTo.indexOf("getElementById"));
});

// ---------------------------------------------------------------------------------------------
// Tab 1: no nested column squeeze, responsive grids
// ---------------------------------------------------------------------------------------------

test("UI-9 Tab 1 has no nested side column: the scanner is a full-width bar above Work Experience", () => {
  for (const bad of ["lg:grid-cols-12", "lg:col-span-8", "lg:col-span-4", "lg:sticky", "max-w-7xl"]) {
    assert.ok(!tab1.includes(bad), `Tab 1 must not contain ${bad}`);
  }
  assert.equal((tab1.match(/<CommercialGuardrailPanel/g) ?? []).length, 1);
  assert.ok(tab1.indexOf("<CommercialGuardrailPanel") < tab1.indexOf("Work Experience &amp; Scope Headers"));
  assert.ok(tab1.indexOf("Contact") < tab1.indexOf("<CommercialGuardrailPanel"));
  // Summary strip carries readiness, warnings and tips side by side, and is collapsible.
  assert.ok(guardrail.includes("<details"));
  for (const id of ["guardrail-readiness", "guardrail-warnings", "guardrail-tips"]) assert.ok(guardrail.includes(`data-testid="${id}"`), id);
  assert.ok(!guardrail.includes("lg:sticky"));
});

test("UI-10 form grids use the specified responsive columns and every child can shrink", () => {
  // Role title + company row
  const titleRow = tab1.slice(tab1.indexOf('<div className="mt-4 space-y-3">'), tab1.indexOf("Role Title *"));
  assert.match(titleRow, /grid grid-cols-1 gap-3 sm:grid-cols-2/);
  // Dates & location row
  const datesRow = tab1.slice(tab1.indexOf("Dates & location"), tab1.indexOf("Dates & location") + 400);
  assert.match(datesRow, /grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4/);
  // Customer Success metric grid
  const cs = tab1.slice(tab1.lastIndexOf("<div", tab1.indexOf("Book Size ARR ($)") - 200), tab1.indexOf("Book Size ARR ($)"));
  assert.match(cs, /grid grid-cols-2 gap-3 sm:grid-cols-3/);
  assert.ok(!tab1.includes("lg:grid-cols-6"), "no cramped 6-column metric row");
  // Contact block
  const contact = tab1.slice(tab1.indexOf("ATS linear contact header"), tab1.indexOf('id="contact-fullName"'));
  assert.match(contact, /grid grid-cols-1 gap-3 sm:grid-cols-2/);
  // Bullet editor: stacked on narrow, side by side only when wide, comfortable height
  assert.ok(tab1.includes("grid grid-cols-1 gap-4 lg:grid-cols-2"));
  assert.equal((tab1.match(/min-h-\[88px\]/g) ?? []).length, 2, "both bullet textareas");
  // Date inputs: shrinkable, never clipped
  for (const id of ["role-start-", "role-end-"]) {
    const at = tab1.indexOf(`id={\`${id}\${exp.id}\`}`);
    assert.ok(at > 0, id);
    const input = tab1.slice(at, tab1.indexOf("/>", at));
    assert.match(input, /w-full min-w-0/, `${id} input`);
  }
  // Safety net so no grid child can overflow its track anywhere in the workspace
  assert.match(globals, /\[data-testid="workspace-column"\] \.grid > \*/);
  assert.match(globals, /min-width:\s*0/);
  // Old cramped patterns are gone
  for (const bad of ["sm:grid-cols-9", "sm:grid-cols-[2fr_1fr_1fr_1fr_auto]"]) assert.ok(!tab1.includes(bad), bad);
  // Tabs 2 / 4 / 5 / 6 grids declare a one-column base so they never start cramped
  assert.ok(!/className="grid gap-3 sm:grid-cols-2"/.test(read("src/components/editor/TailorInputs.tsx")));
  assert.ok(!/className="grid gap-3 (sm|lg):grid-cols-2"/.test(read("src/components/editor/Tab5LinkedInSync.tsx")));
  assert.ok(read("src/components/editor/TailorInputs.tsx").includes('<fieldset className="min-w-0 '), "fieldset min-content blow-out guard");
});

// ---------------------------------------------------------------------------------------------
// Jump-to-Fix ids + other contracts
// ---------------------------------------------------------------------------------------------

test("UI-11 Jump-to-Fix DOM ids and the Tab 1-6 panel ids are intact", () => {
  const tab2 = read("src/components/editor/TailorInputs.tsx");
  for (const id of [
    "contact-fullName",
    "contact-targetHeadline",
    "contact-email",
    "contact-cityState",
    "contact-${key}",
    "role-title-${exp.id}",
    "role-company-${exp.id}",
    "role-start-${exp.id}",
    "role-end-${exp.id}",
    "dates-confirm-${exp.id}",
    "scope-segment-${exp.id}",
    "bullet-final-${exp.id}-${bIdx}",
  ]) {
    assert.ok(tab1.includes(id), `Tab 1 needs id ${id}`);
  }
  assert.ok(tab2.includes('id="tab2-job-description"'));
  assert.ok(tab1.includes("grr-pct-input-") || read("src/components/editor/CommercialGuardrailPanel.tsx").includes("grr-pct-input-"));
});

test("UI-12 layout-only: toolchain pins, template ids and single-source modules are untouched", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.dependencies.zod, /^\^3\./);
  assert.match(pkg.devDependencies.typescript, /^\^6\./);
  const schema = read("src/lib/schema/resumeSchema.ts");
  for (const id of ["ClassicExecutive", "ModernTech", "CorporateStandard", "HybridPivot"]) assert.ok(schema.includes(id), id);
  assert.ok(read("src/lib/resume/scopeHeader.ts").includes("export function buildScopeHeader"));
  assert.ok(read("src/lib/export/preflight.ts").includes("export function preflightResume"));
  // Resume templates keep their own typography (nothing in this PR targets them).
  const common = read("src/components/templates/common.tsx");
  assert.ok(common.includes('width: "8.5in"'));
});

test("UI-13 role tool picker: both preset chip groups wrap cleanly, buttons never wrap, and no uppercase chrome", () => {
  const picker = read("src/components/editor/RoleToolPicker.tsx");
  assert.ok(!/\buppercase\b|\bnormal-case\b/.test(picker));
  // Every chip container wraps (flex-wrap) and can shrink (min-w-0): presets can never overflow or clip.
  for (const testId of ["role-tools-selected-", "role-tools-expected-", "role-tools-nice-"]) {
    const at = picker.indexOf(`data-testid={\`${testId}`);
    assert.ok(at > 0, testId);
    assert.match(picker.slice(Math.max(0, at - 120), at), /flex min-w-0 flex-wrap gap-1\.5/, `${testId} wraps`);
  }
  assert.match(picker, /const chipBase = "shrink-0 whitespace-nowrap/);
  // Every button is a nowrap chip or a nowrap action button.
  for (const tag of [...picker.matchAll(/<button\b(?:=>|[^>])*>/g)].map((m) => m[0])) {
    assert.match(tag, /whitespace-nowrap|\$\{chipBase\}/, tag.slice(0, 80).replace(/\s+/g, " "));
  }
  assert.ok(picker.includes("Highly expected for") && picker.includes("Nice-to-have &amp; modern stack"));
});

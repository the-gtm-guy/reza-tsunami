// Role removal in Tab 1: the pure rules the editor's x / Confirm remove / Undo handlers call
// (blank role = 1 click, populated role = confirmation, Undo restores the exact role at its original
// index, never fewer than one role, orphaned per-role UI state dropped), plus a static check that the
// editor wires exactly those functions with the specified accessible, single-line, non-uppercase UI.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { ResumeDataSchema, createEmptyWorkExperience, type ResumeData } from "../src/lib/schema/resumeSchema.ts";
import { addRoleToResume, createAddedRole } from "../src/lib/resume/newRole.ts";
import {
  LAST_ROLE_TITLE,
  MIN_ROLES,
  canRemoveRole,
  isKeyOfRole,
  isRoleUntouched,
  removeRole,
  restoreRole,
  splitRoleKeys,
} from "../src/lib/resume/roleRemoval.ts";
import { createBlankResume } from "../src/lib/resume/profile.ts";
import { userSample } from "./helpers.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const tab1 = read("src/components/editor/Tab1MyProfileEditor.tsx");

/** A blank resume the way the editor builds it: "+ Add Role" pressed `n` times. */
function withBlankRoles(n: number): ResumeData {
  let r = createBlankResume();
  for (let i = 0; i < n; i++) r = addRoleToResume(r, `exp-${i + 1}`);
  return r;
}

const ids = (r: ResumeData) => r.workExperience.map((e) => e.id);

test("RR-1 + Add Role then x removes an untouched Role #2 in one step; remaining roles re-number; Undo restores the same index", () => {
  const start = withBlankRoles(2);
  assert.deepEqual(ids(start), ["exp-1", "exp-2"]);
  // Role #1 is typed into, Role #2 was just added and never touched.
  const typed: ResumeData = {
    ...start,
    workExperience: start.workExperience.map((e) => (e.id === "exp-1" ? { ...e, company: "Acme", roleTitle: "Account Executive" } : e)),
  };
  assert.equal(isRoleUntouched(typed.workExperience[1]), true, "a freshly added role is blank");
  assert.equal(isRoleUntouched(typed.workExperience[0]), false);

  const removed = removeRole(typed, "exp-2");
  assert.ok(removed);
  assert.deepEqual(ids(removed.resume), ["exp-1"], "the card list is re-numbered Role #1 .. from the array");
  assert.equal(removed.removed.index, 1);
  // The input is never mutated.
  assert.deepEqual(ids(typed), ["exp-1", "exp-2"]);

  const back = restoreRole(removed.resume, removed.removed);
  assert.deepEqual(back, typed, "Undo restores the exact resume, role included");
  assert.equal(back.workExperience[1], typed.workExperience[1], "the very same role object is restored");
});

test("RR-2 Undo restores a middle role at its original array index and leaves its neighbours alone", () => {
  let r = withBlankRoles(4);
  r = { ...r, workExperience: r.workExperience.map((e, i) => ({ ...e, company: `Co ${i + 1}`, roleTitle: `Title ${i + 1}` })) };
  const out = removeRole(r, "exp-2");
  assert.ok(out);
  assert.deepEqual(ids(out.resume), ["exp-1", "exp-3", "exp-4"], "remaining roles close ranks: #1, #2, #3");
  assert.equal(out.removed.index, 1);
  assert.deepEqual(ids(restoreRole(out.resume, out.removed)), ["exp-1", "exp-2", "exp-3", "exp-4"]);
  // Undo of the first role and of the last role.
  const first = removeRole(r, "exp-1")!;
  assert.deepEqual(ids(restoreRole(first.resume, first.removed)), ["exp-1", "exp-2", "exp-3", "exp-4"]);
  const last = removeRole(r, "exp-4")!;
  assert.equal(last.removed.index, 3);
  assert.deepEqual(ids(restoreRole(last.resume, last.removed)), ["exp-1", "exp-2", "exp-3", "exp-4"]);
});

test("RR-3 Undo is idempotent and clamps an out-of-range index instead of throwing", () => {
  const r = withBlankRoles(3);
  const out = removeRole(r, "exp-3")!;
  const once = restoreRole(out.resume, out.removed);
  assert.equal(restoreRole(once, out.removed), once, "restoring a role that is already back is a no-op");
  const shrunk = { ...out.resume, workExperience: out.resume.workExperience.slice(0, 1) };
  assert.deepEqual(ids(restoreRole(shrunk, { ...out.removed, index: 99 })), ["exp-1", "exp-3"]);
});

test("RR-4 a populated role is never 'untouched': title, company, bullets, scope data, metrics, tools and notes each count", () => {
  const base = createAddedRole("exp-9", 1, "ACCOUNT_EXECUTIVE");
  assert.equal(isRoleUntouched(base), true);
  const edits: Array<[string, (e: typeof base) => typeof base]> = [
    ["company", (e) => ({ ...e, company: "Acme" })],
    ["roleTitle", (e) => ({ ...e, roleTitle: "AE" })],
    ["location", (e) => ({ ...e, location: "Remote" })],
    ["bullet", (e) => ({ ...e, bullets: [...e.bullets, { ...(e.bullets[0] ?? ({} as never)), id: "b1", rawText: "Closed deals", finalBullet: "" }] })],
    ["segment", (e) => ({ ...e, scopeHeader: { ...e.scopeHeader, segmentOrTerritory: "Mid-market" } })],
    ["AE metric", (e) => ({ ...e, scopeHeader: { ...e.scopeHeader, ae: { ...e.scopeHeader.ae, winRate: 25 } } })],
    ["SDR metric", (e) => ({ ...e, scopeHeader: { ...e.scopeHeader, sdr: { ...e.scopeHeader.sdr, sqoOrMeetingAttainmentPct: 110 } } })],
    ["CS metric", (e) => ({ ...e, scopeHeader: { ...e.scopeHeader, cs: { ...e.scopeHeader.cs, nrrPct: 112 } } })],
    ["role tools", (e) => ({ ...e, scopeHeader: { ...e.scopeHeader, roleTools: ["Salesforce"] } })],
    ["proof metric", (e) => ({ ...e, scopeHeader: { ...e.scopeHeader, showRatePct: 70 } })],
  ];
  for (const [name, edit] of edits) assert.equal(isRoleUntouched(edit(base)), false, `${name} makes the role populated`);
});

test("RR-5 system fields do not make a role populated: id, the explicit scorecard, date placeholders, current flag", () => {
  const blank = createAddedRole("exp-5", 1, "SALES_ENABLEMENT");
  assert.equal(isRoleUntouched({ ...blank, id: "anything" }), true);
  assert.equal(isRoleUntouched({ ...blank, roleTrackOverride: "REVOPS" }), true);
  assert.equal(isRoleUntouched({ ...blank, startDate: "03/2021", endDate: "08/2022", isCurrentRole: false, datesConfirmed: true }), true);
  // Role #1 (current) is blank too, and the demo roles are all populated.
  assert.equal(isRoleUntouched(createAddedRole("exp-first", 0, "ACCOUNT_EXECUTIVE")), true);
  for (const e of userSample().workExperience) assert.equal(isRoleUntouched(e), false, e.id);
  assert.equal(isRoleUntouched(createEmptyWorkExperience("exp-empty")), true);
});

test("RR-6 minimum-role guard: the last remaining role can never be removed", () => {
  const one = withBlankRoles(1);
  assert.equal(MIN_ROLES, 1);
  assert.equal(canRemoveRole(one), false);
  assert.equal(removeRole(one, "exp-1"), null, "removeRole refuses even if the UI guard is bypassed");
  assert.equal(canRemoveRole(createBlankResume()), false, "and with no roles at all");
  const two = withBlankRoles(2);
  assert.equal(canRemoveRole(two), true);
  const down = removeRole(two, "exp-1")!;
  assert.equal(canRemoveRole(down.resume), false, "removing down to one role disables the button");
  assert.equal(removeRole(down.resume, "exp-2"), null);
  assert.equal(removeRole(two, "missing-id"), null, "unknown id changes nothing");
  assert.equal(LAST_ROLE_TITLE, "At least one role is required");
});

test("RR-7 the resume stays schema-valid after every removal and after Undo (legacy single-period data included)", () => {
  const sample = userSample();
  const parseOk = (r: ResumeData) => assert.ok(ResumeDataSchema.safeParse(r).success, "schema-valid");
  parseOk(sample);
  const out = removeRole(sample, sample.workExperience[0].id)!;
  parseOk(out.resume);
  assert.equal(out.resume.workExperience.length, sample.workExperience.length - 1);
  parseOk(restoreRole(out.resume, out.removed));
  assert.deepEqual(restoreRole(out.resume, out.removed), sample);
  // Nothing outside workExperience is touched (contact, skills, stakeholders, template).
  const { workExperience: _a, ...restBefore } = sample;
  const { workExperience: _b, ...restAfter } = out.resume;
  void _a; void _b;
  assert.deepEqual(restAfter, restBefore);
});

test("RR-8 per-role UI state keys are split off exactly: <id>, <id>-<bulletIndex>, <id>::title chips - never a sibling's", () => {
  assert.equal(isKeyOfRole("exp-1", "exp-1"), true);
  assert.equal(isKeyOfRole("exp-1-0", "exp-1"), true, "metric draft key");
  assert.equal(isKeyOfRole("exp-1-12", "exp-1"), true);
  assert.equal(isKeyOfRole("exp-1::account executive::ACCOUNT_EXECUTIVE", "exp-1"), true, "dismissed title chip");
  assert.equal(isKeyOfRole("exp-10", "exp-1"), false);
  assert.equal(isKeyOfRole("exp-10-0", "exp-1"), false);
  assert.equal(isKeyOfRole("exp-ae-2-0", "exp-ae"), false, "a role whose id extends this one is a different role");
  assert.equal(isKeyOfRole("exp-ae-0", "exp-ae"), true);
  const { kept, dropped } = splitRoleKeys({ "exp-1": true, "exp-10": true, "exp-1-3": true, "exp-2-0": true }, "exp-1");
  assert.deepEqual(Object.keys(kept).sort(), ["exp-10", "exp-2-0"]);
  assert.deepEqual(Object.keys(dropped).sort(), ["exp-1", "exp-1-3"]);
});

test("RR-9 Tab 1 wires the pure rules: x button, blank = immediate, populated = inline confirm (never window.confirm), Undo bar, minimum-role title", () => {
  // Imports the same rules the tests above exercise.
  for (const name of ["canRemoveRole", "isRoleUntouched", "removeRole", "restoreRole", "splitRoleKeys", "LAST_ROLE_TITLE"]) {
    assert.ok(new RegExp(`\\b${name}\\b`).test(tab1), `Tab 1 uses ${name}`);
  }
  assert.ok(tab1.includes('aria-label="Remove role"'));
  assert.ok(tab1.includes("disabled={!rolesRemovable}") && tab1.includes("title={rolesRemovable ?"), "disabled with the minimum-role title on the last role");
  assert.ok(!/window\.confirm|\bconfirm\(/.test(tab1.replace(/handleConfirm|confirmRemove|"Confirm remove"|Confirm role removal/g, "")), "no native confirm dialog");
  for (const copy of ["Remove role?", "Confirm remove", "Cancel", "Role removed", "Undo"]) assert.ok(tab1.includes(copy), copy);
  // Blank roles skip the confirmation; populated roles open it.
  assert.match(tab1, /if \(isRoleUntouched\(exp\)\) handleRemoveRole\(exp\.id\);\s*else setConfirmRemoveId\(exp\.id\);/);
  // Undo bar lives only while the resume object it produced is still the current one (any later edit hides it).
  assert.ok(tab1.includes("lastRemoval.after === value"));
  // Orphaned per-role UI state is dropped on removal and the 4 Tab 1 records are all covered.
  for (const rec of ["openStarVaultIds", "metricDrafts", "importedDateWarnings", "dismissedSuggestions"]) {
    assert.ok(tab1.includes(`splitRoleKeys(${rec}, roleId)`), `${rec} is pruned on removal`);
  }
});

test("RR-10 role-removal UI: whitespace-nowrap on every new button, zero uppercase, + Add Role defaults and Jump-to-Fix ids intact", () => {
  const section = (from: string, to: string) => tab1.slice(tab1.indexOf(from), tab1.indexOf(to, tab1.indexOf(from)));
  const bar = section("const renderUndoBar", "return (\n    <div className=\"w-full min-w-0 space-y-6\"");
  const header = section("{/* Remove role: top-right", "{/* Per-Role Stakeholder Quick Status");
  for (const [name, src] of [["undo bar", bar], ["header controls", header]] as const) {
    const tags = [...src.matchAll(/<button\b(?:=>|[^>])*>/g)].map((m) => m[0]);
    assert.ok(tags.length >= 2, `${name} has buttons`);
    for (const t of tags) assert.match(t, /whitespace-nowrap/, `${name}: ${t.slice(0, 70).replace(/\s+/g, " ")}`);
    assert.ok(!/\buppercase\b/.test(src), `${name} has no uppercase`);
  }
  // + Add Role still creates Role #2+ as a past role with an unlocked end date (memory: Johnny's invariant).
  const r2 = withBlankRoles(2).workExperience[1];
  assert.equal(r2.isCurrentRole, false);
  assert.equal(r2.endDate, "");
  assert.equal(withBlankRoles(1).workExperience[0].isCurrentRole, true);
  // Jump-to-Fix ids that live in the role card survive the header restructure.
  for (const id of ["role-scorecard-${exp.id}", "role-title-${exp.id}", "role-company-${exp.id}", "dates-confirm-${exp.id}"]) {
    assert.ok(tab1.includes(id), id);
  }
});

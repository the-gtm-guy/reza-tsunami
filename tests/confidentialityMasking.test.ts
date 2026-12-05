import test from "node:test";
import assert from "node:assert/strict";

import type { ResumeData } from "../src/lib/schema/resumeSchema.ts";
import { applyEffectiveMasks, applyMaskToCurrentRoles, isRoleMasked } from "../src/lib/resume/mask.ts";
import { findMoneyFigures } from "../src/lib/resume/moneyFigures.ts";
import { preflightResume, type PreflightIssue } from "../src/lib/export/preflight.ts";
import { prepareExport } from "../src/lib/export/prepare.ts";
import { buildScopeHeader } from "../src/lib/resume/scopeHeader.ts";
import { bytesOf, docxText, maskSafeSample, norm, pdfText, postExport, userSample } from "./helpers.ts";

function edit(r: ResumeData, fn: (c: ResumeData) => void): ResumeData {
  const c = structuredClone(r);
  fn(c);
  return c;
}
const leaks = (issues: PreflightIssue[]) => issues.filter((i) => i.code === "MASK_DOLLAR_LEAK");
const AE = 0;
const CS = 1;
const SDR = 2;

// ---------------------------------------------------------------------------
// Money detector
// ---------------------------------------------------------------------------

test("2a. Money detector: finds $-less quota figures too, ignores %, counts and years", () => {
  const hits: Array<[string, string]> = [
    ["Closed $3.1M against a $2.45M quota (127%)", "$3.1M"],
    ["Closed $3.1M against a $2.45M quota (127%)", "$2.45M"],
    ["Hit a $ 85,000 average deal", "$ 85,000"],
    ["Sourced $1.2 million in pipeline", "$1.2 million"],
    ["Booked USD 4.2M", "USD 4.2M"],
    ["Carried a 2.45M quota", "2.45M quota"],
    ["Managed a 6M book of business", "6M book"],
    ["Quota of 2,450,000 in FY25", "Quota of 2,450,000"],
    ["Delivered 3 million dollars in savings", "3 million dollars"],
    ["Expanded €500K accounts", "€500K"],
  ];
  for (const [text, expected] of hits) {
    assert.ok(findMoneyFigures(text).includes(expected), `${text} -> ${findMoneyFigures(text)}`);
  }
  for (const clean of [
    "Reached 127% of quota in FY25",
    "Managed 45 accounts at 94% GRR",
    "Cut cycle time 18% in 2025",
    "Won 29% of qualified deals in a 4-mo cycle",
    "Ran 1,200 units/day through the line",
  ]) {
    assert.deepEqual(findMoneyFigures(clean), [], clean);
  }
});

// ---------------------------------------------------------------------------
// Effective-mask semantics: per-role vs global current-role toggle
// ---------------------------------------------------------------------------

test("2b. isRoleMasked: per-role flag always counts; the global toggle only adds, only for current roles", () => {
  const r = userSample();
  const [ae, , sdr] = r.workExperience;
  assert.equal(isRoleMasked(ae), false);
  assert.equal(isRoleMasked(ae, false), false);
  assert.equal(isRoleMasked(ae, true), true, "global on masks the current role");
  assert.equal(isRoleMasked(sdr, true), false, "global never touches a past role");

  const sdrOnly = edit(r, (c) => (c.workExperience[SDR].scopeHeader.confidentialityMode = true)).workExperience[SDR];
  assert.equal(isRoleMasked(sdrOnly), true, "per-role masking works with no global toggle");
  assert.equal(isRoleMasked(sdrOnly, false), true, "global=false never UNmasks a per-role mask");
});

test("2c. applyEffectiveMasks is pure and rewrites only the confidentiality flag", () => {
  const r = userSample();
  const snapshot = structuredClone(r);
  const out = applyEffectiveMasks(r, true);
  assert.deepEqual(r, snapshot, "private source untouched");
  assert.equal(out.workExperience[AE].scopeHeader.confidentialityMode, true);
  assert.equal(out.workExperience[SDR].scopeHeader.confidentialityMode, false);
  assert.deepEqual(out.workExperience[AE].bullets, r.workExperience[AE].bullets, "bullets never edited");
  assert.equal(applyEffectiveMasks(r, undefined).workExperience[1], r.workExperience[1], "unchanged roles are reused");
});

// ---------------------------------------------------------------------------
// Whole-document masking: header, segment AND bullets
// ---------------------------------------------------------------------------

test("2d. Global current-role masking: a bullet with raw $ quota withholds BOTH exports; source stays as typed", async () => {
  const r = userSample(); // AE bullet 1: "Closed $3.1M against a $2.45M quota (127%) …"
  const before = structuredClone(r);
  for (const kind of ["docx", "pdf"] as const) {
    const res = await postExport(kind, { resume: r, options: { maskCurrentRoles: true } });
    assert.equal(res.status, 422, kind);
    assert.match(res.headers.get("content-type") ?? "", /json/);
    const issues = leaks((await res.json()).preflight);
    assert.deepEqual(
      issues.map((i) => [i.roleId, i.bulletIndex, i.snippet]),
      [
        ["exp-ae", 0, "$3.1M"],
        ["exp-ae", 0, "$2.45M"],
      ]
    );
  }
  assert.deepEqual(r, before);
  assert.equal(r.workExperience[AE].bullets[0].finalBullet.startsWith("Closed $3.1M against a $2.45M quota"), true);
});

test("2e. A raw dollar figure typed into the segment field is flagged (mask cannot rewrite free text)", async () => {
  const r = edit(maskSafeSample(), (c) => {
    c.workExperience[AE].scopeHeader.segmentOrTerritory = "Mid-Market ($40M territory)";
    c.workExperience[AE].scopeHeader.targetPersona = "CFOs at 2.5M quota teams";
  });
  const res = await postExport("docx", { resume: r, options: { maskCurrentRoles: true } });
  assert.equal(res.status, 422);
  const issues = leaks((await res.json()).preflight);
  assert.ok(issues.some((i) => i.field === "workExperience[0].scopeHeader.segmentOrTerritory" && i.snippet === "$40M"));
  assert.ok(issues.some((i) => i.field === "workExperience[0].scopeHeader.targetPersona" && i.snippet === "2.5M quota"));
  // Unmasked, the same text is the user's own choice and exports.
  assert.equal((await postExport("docx", { resume: r })).status, 200);
});

test("2f. A $-less quota figure in a bullet is caught too", () => {
  const r = edit(maskSafeSample(), (c) => {
    c.workExperience[AE].bullets[0].finalBullet = "Beat a 2.45M quota by running multi-threaded evaluations.";
    c.workExperience[AE].scopeHeader.confidentialityMode = true;
  });
  assert.deepEqual(leaks(preflightResume(r).issues).map((i) => i.snippet), ["2.45M quota"]);
});

test("2g. Per-role masking works independently of the global toggle (past role, no global flag)", async () => {
  // SDR is a PAST role with its own mask on; the AE role is current and unmasked.
  const r = edit(maskSafeSample(), (c) => (c.workExperience[SDR].scopeHeader.confidentialityMode = true));
  // SDR bullet 1 says "Sourced $4.2M in qualified pipeline …"
  const issues = leaks(preflightResume(r).issues);
  assert.deepEqual(issues.map((i) => [i.roleId, i.bulletIndex, i.snippet]), [["exp-sdr", 0, "$4.2M"]]);
  assert.equal((await postExport("pdf", { resume: r })).status, 422);
  // The global toggle explicitly OFF must not unmask the per-role mask.
  assert.equal((await postExport("pdf", { resume: r, options: { maskCurrentRoles: false } })).status, 422);
  // The current AE role (unmasked) keeps its raw figures and is not flagged.
  assert.ok(!leaks(preflightResume(r).issues).some((i) => i.roleId === "exp-ae"));
});

test("2h. Global current-role masking works independently of per-role flags (past roles keep their $)", () => {
  const r = userSample(); // no per-role flags set anywhere
  const issues = leaks(preflightResume(r, { maskCurrentRoles: true }).issues);
  assert.ok(issues.length > 0 && issues.every((i) => i.roleId === "exp-ae"), "only the current role is checked");
  // Past roles with raw $ in their bullets are fine while only the global toggle is on.
  const safe = maskSafeSample();
  assert.equal(leaks(preflightResume(safe, { maskCurrentRoles: true }).issues).length, 0);
  assert.ok(safe.workExperience[SDR].bullets[0].finalBullet.includes("$4.2M"));
});

test("2i. Both toggles together: every masked role is checked, unmasked ones are not", () => {
  const r = edit(userSample(), (c) => (c.workExperience[CS].scopeHeader.confidentialityMode = true));
  const roles = new Set(leaks(preflightResume(r, { maskCurrentRoles: true }).issues).map((i) => i.roleId));
  assert.deepEqual([...roles].sort(), ["exp-ae", "exp-cs"]);
});

test("2j. Document-level text is scanned while any masking is on (summary, headline), and only then", () => {
  const r = edit(maskSafeSample(), (c) => {
    c.executiveSummary = "Closed $3.1M in FY25 selling payments software.";
    c.targetHeadline = "Account Executive | $3M+ Closer";
    c.workExperience[AE].scopeHeader.confidentialityMode = true;
  });
  const issues = leaks(preflightResume(r).issues);
  assert.deepEqual(issues.map((i) => i.field).sort(), ["executiveSummary", "targetHeadline"]);
  const off = edit(r, (c) => (c.workExperience[AE].scopeHeader.confidentialityMode = false));
  assert.equal(leaks(preflightResume(off).issues).length, 0);
});

test("2k. Mask-safe content exports: no raw AE dollar anywhere in .docx or .pdf text; unmasked past roles keep theirs", async () => {
  const r = maskSafeSample();
  const raw = /\$3\.1M|\$2\.45M|\$2\.3M|\$2\.2M|\$1\.6M|\$1\.75M|\$85K/;
  for (const opts of [{ maskCurrentRoles: true }, undefined]) {
    const resume = opts ? r : applyMaskToCurrentRoles(r, true); // per-role flags via the UI helper
    const d = await postExport("docx", { resume, options: opts });
    const p = await postExport("pdf", { resume, options: opts });
    assert.equal(d.status, 200);
    assert.equal(p.status, 200);
    const dt = await docxText(await bytesOf(d));
    const pt = await pdfText(await bytesOf(p));
    for (const text of [dt, pt]) {
      assert.doesNotMatch(text, raw);
      assert.match(norm(text), /\$75K–\$150K ACV/);
      assert.match(norm(text), /Reached 127% of FY25 quota/);
      assert.match(norm(text), /\$4\.2M Annual Qualified Pipeline Sourced/, "past role untouched");
    }
  }
});

test("2l. The mask never mutates what the user typed: header is derived, bullets/segment are only checked", () => {
  const r = userSample();
  const snapshot = structuredClone(r);
  preflightResume(r, { maskCurrentRoles: true });
  const prepared = prepareExport({ resume: r, options: { maskCurrentRoles: true } });
  assert.equal(prepared.ok, false);
  assert.deepEqual(r, snapshot);
  // and the masked header itself is built from the unchanged data
  assert.match(buildScopeHeader(r.workExperience[AE].scopeHeader, "ACCOUNT_EXECUTIVE", { mask: true }).text, /\$75K–\$150K ACV/);
});

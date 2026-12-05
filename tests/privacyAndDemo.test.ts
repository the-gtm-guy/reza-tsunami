import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { confirmRoleDates, patchRoleDates } from "../src/lib/resume/dates.ts";

import {
  ResumeDataSchema,
  createEmptyWorkExperience,
  type ResumeData,
} from "../src/lib/schema/resumeSchema.ts";
import { createBlankResume, isDemoProfile } from "../src/lib/resume/profile.ts";
import { makeSampleResume } from "../src/lib/sample/sampleResume.ts";
import { preflightForTailoring, preflightResume } from "../src/lib/export/preflight.ts";
import { prepareExport } from "../src/lib/export/prepare.ts";
import { buildExportRequestBody, requestExport, toExportRequestResume } from "../src/lib/export/client.ts";
import { handleExport } from "../src/lib/export/handlers.ts";
import { bytesOf, docxParts, docxText, pdfText, postExport, userSample } from "./helpers.ts";

const codes = (r: ResumeData, purpose: "export" | "tailor" = "export") =>
  preflightResume(r, { purpose }).issues.map((i) => i.code);

// ---------------------------------------------------------------------------
// Demo vs. real profile
// ---------------------------------------------------------------------------

test("4a. A real blank profile pre-fills nothing; the demo is a separate, flagged fixture", () => {
  const blank = createBlankResume();
  assert.equal(blank.profileSource, "user");
  assert.deepEqual(blank.workExperience, []);
  assert.equal(blank.contact.fullName, "");
  assert.equal(blank.contact.email, "");
  assert.deepEqual(blank.skills, []);
  assert.equal(JSON.stringify(blank).includes("Alex Morgan"), false);
  // not exportable: the schema refuses an empty profile instead of inventing contact details
  assert.equal(ResumeDataSchema.safeParse(blank).success, false);

  const demo = makeSampleResume();
  assert.equal(demo.profileSource, "demo");
  assert.equal(isDemoProfile(demo), true);
  assert.equal(isDemoProfile(userSample()), false);
});

test("4b. Demo fixtures are refused by BOTH exports and the tailoring gate", async () => {
  const demo = makeSampleResume();
  assert.deepEqual(codes(demo), ["DEMO_PROFILE"]);
  assert.deepEqual(codes(demo, "tailor"), ["DEMO_PROFILE"]);
  for (const kind of ["docx", "pdf"] as const) {
    const res = await postExport(kind, { resume: demo });
    assert.equal(res.status, 422, kind);
    assert.deepEqual((await res.json()).preflight.map((i: { code: string }) => i.code), ["DEMO_PROFILE"]);
  }
});

test("4c. Stripping the demo flag does not launder it: an example.com contact is still refused", () => {
  const laundered = { ...makeSampleResume(), profileSource: "user" as const };
  assert.deepEqual(codes(laundered), ["DEMO_PROFILE"]);
  const real = { ...laundered, contact: { ...laundered.contact, email: "alex@realcompany.test" } };
  assert.deepEqual(codes(real), []);
});

test("4d. A blank profile contains no fixture strings (the UI discards the demo by starting from createBlankResume)", () => {
  const blank = createBlankResume();
  const serialized = JSON.stringify(blank);
  for (const fixture of ["Northwind", "Harbor", "Ledgerline", "Alex Morgan", "STAR-SECRET", "127", "example.com"]) {
    assert.equal(serialized.includes(fixture), false, fixture);
  }
});

// ---------------------------------------------------------------------------
// Date confirmation
// ---------------------------------------------------------------------------

function filledNewRole(): ResumeData {
  const r = structuredClone(userSample());
  const role = createEmptyWorkExperience("exp-new");
  role.company = "Acme Co";
  role.roleTitle = "Account Executive";
  role.bullets[0].finalBullet = "Closed 110% of FY26 quota by running multi-threaded evaluations.";
  r.workExperience = [role];
  return r;
}

test("4e. A newly added role carries unconfirmed 01/2024 – Present defaults and blocks export + tailoring", async () => {
  const role = createEmptyWorkExperience("x");
  assert.equal(role.startDate, "01/2024");
  assert.equal(role.endDate, "Present");
  assert.equal(role.datesConfirmed, false);

  const r = filledNewRole();
  assert.deepEqual(codes(r), ["DATES_UNCONFIRMED"]);
  assert.deepEqual(codes(r, "tailor"), ["DATES_UNCONFIRMED"]);
  const issue = preflightResume(r).issues[0];
  assert.equal(issue.roleId, "exp-new");
  assert.equal(issue.snippet, "01/2024 – Present");
  for (const kind of ["docx", "pdf"] as const) {
    assert.equal((await postExport(kind, { resume: r })).status, 422, kind);
  }
});

test("4f. Explicit confirmation releases export and tailoring; editing a date asks again (editor contract)", async () => {
  const r = filledNewRole();
  r.workExperience[0].datesConfirmed = true;
  assert.deepEqual(codes(r), []);
  assert.deepEqual(preflightForTailoring(r).issues, []);
  assert.equal((await postExport("docx", { resume: r })).status, 200);
  assert.equal((await postExport("pdf", { resume: r })).status, 200);
});

test("4g2. Saved data that still shows the untouched 01/2024 – Present defaults is asked once; other saved dates stay confirmed", () => {
  const legacy = structuredClone(userSample()) as unknown as { workExperience: Array<Record<string, unknown>> };
  for (const e of legacy.workExperience) delete e.datesConfirmed;
  legacy.workExperience[1].startDate = "01/2024";
  legacy.workExperience[1].endDate = "Present";
  legacy.workExperience[1].isCurrentRole = true;
  const parsed = ResumeDataSchema.parse(legacy);
  assert.deepEqual(parsed.workExperience.map((e) => e.datesConfirmed), [true, false, true]);
  // an explicit flag always wins
  legacy.workExperience[1].datesConfirmed = true;
  assert.equal(ResumeDataSchema.parse(legacy).workExperience[1].datesConfirmed, true);
});

test("4g3. Editor date rule: any date edit resets confirmation; confirming sets it (shared helper the editor uses)", () => {
  const role = { ...structuredClone(userSample()).workExperience[0], datesConfirmed: true };
  assert.equal(patchRoleDates(role, { startDate: "04/2023" }).datesConfirmed, false);
  assert.equal(patchRoleDates(role, { endDate: "05/2024", isCurrentRole: false }).datesConfirmed, false);
  assert.equal(patchRoleDates(role, { isCurrentRole: true, endDate: "Present" }).datesConfirmed, false);
  assert.equal(confirmRoleDates(patchRoleDates(role, { startDate: "04/2023" }), true).datesConfirmed, true);
  assert.equal(role.datesConfirmed, true, "pure: input untouched");
  const src = fs.readFileSync(new URL("../src/components/editor/Tab1MyProfileEditor.tsx", import.meta.url), "utf8");
  assert.equal((src.match(/patchRoleDates\(/g) ?? []).length, 3, "all three date inputs go through the helper");
});

test("4g. Saved data without the flag keeps working (dates the user already typed are theirs)", () => {
  const legacy = structuredClone(userSample()) as unknown as { workExperience: Array<Record<string, unknown>> };
  for (const e of legacy.workExperience) delete e.datesConfirmed;
  const parsed = ResumeDataSchema.parse(legacy);
  assert.ok(parsed.workExperience.every((e) => e.datesConfirmed === true));
});

// ---------------------------------------------------------------------------
// Payload minimization
// ---------------------------------------------------------------------------

function withPrivateText(): ResumeData {
  const r = structuredClone(userSample());
  r.workExperience[0].interviewStarNotes = {
    situation: "STAR-SECRET-SITUATION",
    task: "STAR-SECRET-TASK",
    action: "STAR-SECRET-ACTION",
    result: "STAR-SECRET-RESULT",
    objectionOrFailureLesson: "STAR-SECRET-LESSON",
  };
  r.workExperience[0].bullets[0].rawText = "RAW-DRAFT-SECRET brain dump";
  return r;
}

test("4h. Client strips interviewStarNotes (and raw drafts) before transmission; editor state is untouched", () => {
  const r = withPrivateText();
  const before = structuredClone(r);
  const body = buildExportRequestBody(r, { maskCurrentRoles: false });
  for (const secret of ["interviewStarNotes", "STAR-SECRET", "RAW-DRAFT-SECRET", "objectionOrFailureLesson"]) {
    assert.equal(body.includes(secret), false, secret);
  }
  assert.deepEqual(r, before, "source resume not mutated");
  assert.equal(r.workExperience[0].interviewStarNotes?.situation, "STAR-SECRET-SITUATION");
  assert.ok(toExportRequestResume(r).workExperience.every((e) => !("interviewStarNotes" in e)));
  // the rendered content is still all there
  assert.ok(body.includes(r.workExperience[0].bullets[0].finalBullet.slice(0, 20)));
});

test("4i. requestExport sends the minimized body for .docx and .pdf (captured over the wire)", async () => {
  const r = withPrivateText();
  const sent: string[] = [];
  const spyFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
    sent.push(init.body);
    return handleExport(url.endsWith("docx") ? "docx" : "pdf", new Request(`http://localhost${url}`, init));
  };
  for (const kind of ["docx", "pdf"] as const) {
    const out = await requestExport(kind, r, undefined, spyFetch);
    assert.equal(out.status, "ok", kind);
  }
  assert.equal(sent.length, 2);
  for (const body of sent) assert.doesNotMatch(body, /interviewStarNotes|STAR-SECRET|RAW-DRAFT-SECRET/);
});

test("4j. Server defends in depth: notes that ARE sent are dropped before rendering, never exported", async () => {
  const r = withPrivateText();
  const prepared = prepareExport({ resume: r });
  assert.ok(prepared.ok);
  if (prepared.ok) {
    assert.ok(prepared.resume.workExperience.every((e) => e.interviewStarNotes === undefined));
    assert.ok(prepared.resume.workExperience.every((e) => e.bullets.every((b) => b.rawText === "")));
  }
  const d = await bytesOf(await postExport("docx", { resume: r }));
  const p = await bytesOf(await postExport("pdf", { resume: r }));
  const parts = await docxParts(d);
  for (const text of [await docxText(d), await pdfText(p), parts.xml]) {
    assert.doesNotMatch(text, /STAR-SECRET|RAW-DRAFT-SECRET/);
  }
});

test("4k. requestExport maps every server outcome (ok / preflight / schema / pdf gate) for the UI", async () => {
  const viaHandler = (url: string, init: { method: string; headers: Record<string, string>; body: string }) =>
    handleExport(url.endsWith("docx") ? "docx" : "pdf", new Request(`http://localhost${url}`, init));
  const ok = await requestExport("docx", userSample(), undefined, viaHandler);
  assert.equal(ok.status, "ok");
  if (ok.status === "ok") assert.match(ok.filename, /^Alex_Morgan_Resume\.docx$/);

  const demo = await requestExport("docx", makeSampleResume(), undefined, viaHandler);
  assert.equal(demo.status, "preflight_blocked");

  const invalid = await requestExport("docx", createBlankResume(), undefined, viaHandler);
  assert.equal(invalid.status, "invalid");
  if (invalid.status === "invalid") assert.match(invalid.message, /contact\.fullName|contact\.email/);
});

test('download requests omit non-rendered phone, location, and links but preserve demo detection',()=>{
 const r=userSample();r.contact.phone='private-phone-canary';r.contact.portfolioUrl='private-portfolio-canary';r.contact.linkedinUrl='private-link-canary';r.contact.cityState='private-city-canary';
 const body=buildExportRequestBody(r);assert.doesNotMatch(body,/private-(phone|portfolio|link|city)-canary/);assert.equal(r.contact.phone,'private-phone-canary');
 assert.equal(isDemoProfile(toExportRequestResume(makeSampleResume())),true);
});

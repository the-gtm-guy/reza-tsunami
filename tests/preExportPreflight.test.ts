import test from "node:test";
import assert from "node:assert/strict";

import { ResumeDataSchema, type ResumeData } from "../src/lib/schema/resumeSchema.ts";
import { preflightForTailoring, preflightResume } from "../src/lib/export/preflight.ts";
import { prepareExport } from "../src/lib/export/prepare.ts";
import { findStarNarrative, findUnresolvedPlaceholders } from "../src/lib/resume/bulletChecks.ts";
import { buildResumeBlocks } from "../src/lib/export/resumeBlocks.ts";
import { runCommercialGuardrailScan } from "../src/lib/guardrails/commercialScanner.ts";
import { TEMPLATE_IDS } from "../src/lib/schema/resumeSchema.ts";
import { bytesOf, docxText, norm, pdfText, postExport, userSample } from "./helpers.ts";

function edit(r: ResumeData, fn: (c: ResumeData) => void): ResumeData {
  const c = structuredClone(r);
  fn(c);
  return c;
}
const setBullet = (r: ResumeData, roleIdx: number, bIdx: number, text: string, framework: "XYZ" | "CAR" = "XYZ") =>
  edit(r, (c) => {
    c.workExperience[roleIdx].bullets[bIdx].finalBullet = text;
    c.workExperience[roleIdx].bullets[bIdx].framework = framework;
  });

const SCAFFOLD =
  "Generated [YOUR PIPELINE $] in qualified pipeline ([YOUR %] of SQO quota) by [SPECIFIC OUTBOUND MOTION / TRIGGER PLAY].";

// ---------------------------------------------------------------------------
// Fix 1 — unfinished scaffolds and STAR prose are blocked from BOTH exports
// ---------------------------------------------------------------------------

test("1a. Bracket scaffold in finalBullet: editable draft, but .docx AND .pdf export are withheld", async () => {
  const draft = setBullet(userSample(), 0, 1, SCAFFOLD);
  const before = structuredClone(draft);

  // Still a valid, editable draft: schema accepts it and the live preview renders it.
  assert.ok(ResumeDataSchema.safeParse(draft).success);
  assert.ok(buildResumeBlocks(draft).blocks.some((b) => b.kind === "bullet" && b.text === SCAFFOLD));

  for (const kind of ["docx", "pdf"] as const) {
    const res = await postExport(kind, { resume: draft });
    assert.equal(res.status, 422, kind);
    assert.match(res.headers.get("content-type") ?? "", /json/, `${kind}: no file bytes`);
    const j = await res.json();
    const issues = j.preflight as Array<{ code: string; bulletIndex?: number; snippet?: string; roleId?: string }>;
    const ph = issues.filter((i) => i.code === "UNRESOLVED_PLACEHOLDER");
    assert.equal(ph.length, 3, "all three [..] spans are reported");
    assert.ok(ph.every((i) => i.bulletIndex === 1 && i.roleId === "exp-ae"));
    assert.deepEqual(
      ph.map((i) => i.snippet),
      ["[YOUR PIPELINE $]", "[YOUR %]", "[SPECIFIC OUTBOUND MOTION / TRIGGER PLAY]"]
    );
  }
  assert.deepEqual(draft, before, "the draft was never rewritten");
});

test("1b. Preflight reports scaffolds in header text and summary too, not only bullets", () => {
  const r = edit(userSample(), (c) => {
    c.workExperience[0].scopeHeader.segmentOrTerritory = "[YOUR SEGMENT]";
    c.executiveSummary = "Account Executive with [YOUR HEADLINE METRIC] attainment.";
  });
  const issues = preflightResume(r).issues.filter((i) => i.code === "UNRESOLVED_PLACEHOLDER");
  assert.ok(issues.some((i) => i.field.endsWith("scopeHeader") && i.snippet === "[YOUR SEGMENT]"));
  assert.ok(issues.some((i) => i.field === "executiveSummary"));
});

const STAR_OPENERS = [
  "Situation: pipeline was thin. Result: closed 127% of quota.",
  "When faced with a declining pipeline, I rebuilt outbound and hit 134% of SQO quota.",
  "In a situation where churn was rising, I launched health scoring that lifted GRR to 94%.",
  "My task was to rebuild the territory plan, which produced a 29% win rate.",
  "I was tasked with fixing onboarding, cutting time-to-value 40%.",
  "Task - own renewals for 45 accounts; Result - 112% NRR.",
  "The challenge was low conversion; I fixed discovery and reached 31%.",
  "As a result of these efforts, qualified pipeline grew 3x.",
];

test("1c. STAR Situation/Task narrative is blocked even when the bullet is tagged XYZ or CAR", async () => {
  for (const text of STAR_OPENERS) {
    for (const fw of ["XYZ", "CAR"] as const) {
      const r = setBullet(userSample(), 0, 0, text, fw);
      const issues = preflightResume(r).issues.filter((i) => i.code === "STAR_NARRATIVE");
      assert.equal(issues.length, 1, `${fw}: ${text}`);
      assert.equal(issues[0].bulletIndex, 0);
    }
  }
  const res = await postExport("pdf", { resume: setBullet(userSample(), 0, 0, STAR_OPENERS[1]) });
  assert.equal(res.status, 422);
  assert.ok((await res.json()).preflight.some((i: { code: string }) => i.code === "STAR_NARRATIVE"));
});

test("1d. Legitimate outcome-first bullets that merely contain the words task / situation / challenge pass", () => {
  const clean = [
    "Reduced onboarding task backlog 31% by automating triage in Salesforce.",
    "Closed 127% of FY25 quota by running multi-threaded finance-and-IT evaluations.",
    "Cut incident response time 22% by building a situation-room dashboard.",
    "Lifted win rate to 29% by qualifying out stalled deals earlier.",
    "Led a task force that raised renewal rate to 94%.",
  ];
  for (const t of clean) {
    assert.equal(findStarNarrative(t), null, t);
    assert.deepEqual(findUnresolvedPlaceholders(t), [], t);
    assert.ok(preflightResume(setBullet(userSample(), 0, 0, t)).ok, t);
  }
});

test("1e. The advisory scanner shares the STAR detector, so tip and block agree", () => {
  const r = setBullet(userSample(), 0, 0, STAR_OPENERS[3]);
  const scan = runCommercialGuardrailScan(r);
  assert.ok(scan.findings.some((f) => f.ruleCode === "BULLET_STAR_PROSE_OR_LENGTH" && f.title.startsWith("STAR")));
});

test("1f. Once the user resolves the text themselves, all 4 templates export in both formats", async () => {
  const fixed = setBullet(
    setBullet(userSample(), 0, 1, "Shortened mid-market cycles 18% by pulling legal review ahead of pricing.", "CAR"),
    0,
    0,
    "Closed $3.1M against a $2.45M quota (127%) in FY25 by running multi-threaded evaluations."
  );
  for (const id of TEMPLATE_IDS) {
    const resume = edit(fixed, (c) => (c.templateSettings.templateId = id));
    const d = await postExport("docx", { resume });
    const p = await postExport("pdf", { resume });
    assert.equal(d.status, 200, id);
    assert.equal(p.status, 200, id);
    assert.ok(norm(await docxText(await bytesOf(d))).includes("Shortened mid-market cycles 18%"));
    assert.ok(norm(await pdfText(await bytesOf(p))).includes("Shortened mid-market cycles 18%"));
  }
});

test("1g. prepareExport is the single gate: blocked results carry preflight issues, never a resume", () => {
  const out = prepareExport({ resume: setBullet(userSample(), 0, 0, SCAFFOLD) });
  assert.equal(out.ok, false);
  if (!out.ok) {
    assert.equal(out.status, 422);
    assert.ok(out.preflight && out.preflight.length >= 3);
    assert.match(out.error, /UNRESOLVED_PLACEHOLDER/);
  }
});

// ---------------------------------------------------------------------------
// Tailoring gate shares the evidence checks
// ---------------------------------------------------------------------------

test("1h. Tailoring gate: fixtures and unconfirmed dates block; drafts and STAR openers do not (that is what tailoring fixes)", () => {
  assert.ok(preflightForTailoring(userSample()).ok);
  const stillDraft = setBullet(userSample(), 0, 0, SCAFFOLD);
  assert.ok(preflightForTailoring(stillDraft).ok, "scaffold is not an evidence problem");
  const demo = edit(userSample(), (c) => (c.profileSource = "demo"));
  assert.deepEqual(preflightForTailoring(demo).issues.map((i) => i.code), ["DEMO_PROFILE"]);
  const unconfirmed = edit(userSample(), (c) => (c.workExperience[1].datesConfirmed = false));
  const t = preflightForTailoring(unconfirmed);
  assert.deepEqual(t.issues.map((i) => [i.code, i.roleId]), [["DATES_UNCONFIRMED", "exp-cs"]]);
});

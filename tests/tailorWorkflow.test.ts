import test from "node:test";
import assert from "node:assert/strict";
import type {
  ResumeBullet,
  ResumeData,
} from "../src/lib/schema/resumeSchema.ts";
import type { TailorProposal } from "../src/lib/tailor/contract.ts";
import {
  applyApproval,
  blankEvidence,
  canDisplay,
  canUndo,
  confirmEvidence,
  locateWin,
  readyToConfirm,
  reviseEvidence,
  requestClock,
  undoApproval,
  verifiedEdit,
  winKey,
} from "../src/lib/tailor/approval.ts";

const win = {
  category: "outcome" as const,
  outcome: "Reached 120% SQO attainment",
  coreKpi: "120% SQO attainment",
  action: "using Outreach to qualify accounts",
  tools: ["Outreach"],
};
const makeBullet = (id?: string): ResumeBullet => ({
  id,
  rawText: "private raw note",
  framework: "XYZ",
  finalBullet: "Original wording.",
  verifiedMetrics: ["private metric"],
});
// Narrow fixture: these helpers deliberately have no dependency on contact, scorecards, or private notes.
function profile(
  bullets: ResumeBullet[] = [
    { ...makeBullet("one"), confirmedWin: structuredClone(win) },
    makeBullet("two"),
  ],
) {
  return {
    executiveSummary: "Keep this summary",
    workExperience: [
      {
        id: "role",
        bullets,
        interviewStarNotes: { objectionOrFailureLesson: "Keep private" },
      },
    ],
  } as ResumeData;
}
const p: TailorProposal = {
  roleId: "role",
  bulletId: "one",
  sourceVersionHash: "h1",
  framework: "CAR",
  text: "Reviewed final wording.",
  badge: "Outcome Front-Loaded",
  words: 3,
  lines: 1,
};

test("blank evidence is not copied from prose, tags, or JD; only the explicitly attested draft is written", () => {
  const original = profile([makeBullet()]);
  const expected = original.workExperience[0].bullets[0];
  const draft = blankEvidence();
  assert.deepEqual(draft, {
    category: "outcome",
    outcome: "",
    coreKpi: "",
    action: "",
    tools: [],
  });
  assert.equal(readyToConfirm(draft), false);
  assert.equal(
    confirmEvidence(original, "role", 0, expected, draft, true, "stable-id"),
    original,
  );
  Object.assign(draft, win);
  assert.equal(
    confirmEvidence(original, "role", 0, expected, draft, false, "stable-id"),
    original,
  );
  assert.equal(expected.id, undefined);
  assert.equal(expected.confirmedWin, undefined);
  const confirmed = confirmEvidence(
    original,
    "role",
    0,
    expected,
    draft,
    true,
    "stable-id",
  );
  const b = locateWin(confirmed, "role", "stable-id")!.bullet;
  assert.deepEqual(b.confirmedWin, win);
  assert.deepEqual(b, { ...expected, id: "stable-id", confirmedWin: win });
  const changed = { ...draft, action: "using Outreach to audit accounts" };
  assert.equal(
    confirmEvidence(confirmed, "role", 0, b, changed, false, "different"),
    confirmed,
  );
  assert.deepEqual(b.confirmedWin, win);
  assert.equal(
    confirmEvidence(confirmed, "role", 0, b, changed, true, "different")
      .workExperience[0].bullets[0].id,
    "stable-id",
  );
});

test("ambiguous identifiers, generated-ID collisions, and index drift fail closed", () => {
  const r = profile([makeBullet(), makeBullet("one"), makeBullet("one")]);
  assert.equal(locateWin(r, "role", "one"), null);
  assert.equal(
    confirmEvidence(
      r,
      "role",
      0,
      r.workExperience[0].bullets[0],
      win,
      true,
      "one",
    ),
    r,
  );
  assert.equal(
    confirmEvidence(
      r,
      "role",
      1,
      r.workExperience[0].bullets[1],
      win,
      true,
      "new",
    ),
    r,
  );
  assert.equal(
    confirmEvidence(
      r,
      "role",
      0,
      r.workExperience[0].bullets[2],
      win,
      true,
      "new",
    ),
    r,
  );
  r.workExperience.push({ ...r.workExperience[0] });
  assert.equal(locateWin(r, "role", "one"), null);
  assert.equal(
    confirmEvidence(
      r,
      "role",
      0,
      r.workExperience[0].bullets[0],
      win,
      true,
      "new",
    ),
    r,
  );
  assert.notEqual(winKey("a-b", "c"), winKey("a", "b-c"));
});

test("racing verifies and discard: a late successful result cannot restore a badge or authorize an edit", async () => {
  const clock = requestClock();
  let finish!: () => void;
  const later = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const first = clock.next();
  const old = (async () => {
    await later;
    return clock.owns(first) && !!verifiedEdit([p], p);
  })();
  const second = clock.next(); // newer edit, even if the final string is typed back to the same value
  assert.equal(verifiedEdit([], p), null);
  assert.ok(clock.owns(second));
  finish();
  assert.equal(await old, false);
  clock.next();
  assert.equal(
    clock.owns(second),
    false,
    "reject/discard invalidates in-flight work",
  );
});

test("only the exact addressed and checked wording, framework and version can receive a verification receipt", () => {
  for (const invalid of [
    null,
    [],
    [p, p],
    [{ ...p, sourceVersionHash: "old" }],
    [{ ...p, roleId: "other" }],
    [{ ...p, bulletId: "two" }],
    [{ ...p, text: "Another wording." }],
    [{ ...p, framework: "XYZ" }],
    [{ ...p, badge: "Unreviewed" }],
  ]) {
    assert.equal(verifiedEdit(invalid, p), null);
  }
  assert.equal(verifiedEdit([p], p), p);
});

test("only Accept writes; a changed resume, changed hash or missing confirmed win blocks it", () => {
  const r = profile(),
    copy = structuredClone(r);
  assert.ok(verifiedEdit([p], p)); // pure review; discarding has nothing to roll back
  assert.deepEqual(r, copy);
  assert.equal(applyApproval({ ...r }, r, "h1", p), null);
  assert.equal(applyApproval(r, r, "h2", p), null);
  const insufficient = profile([makeBullet("one")]);
  assert.equal(applyApproval(insufficient, insufficient, "h1", p), null);
  const result = applyApproval(r, r, "h1", p)!;
  assert.deepEqual(r, copy);
  assert.deepEqual(result.resume.workExperience[0].bullets[0], {
    ...r.workExperience[0].bullets[0],
    finalBullet: p.text,
    framework: p.framework,
  });
  assert.equal(
    result.resume.workExperience[0].bullets[1],
    r.workExperience[0].bullets[1],
  );
});

test("undo preserves unrelated post-accept changes including newer evidence on the same win; it never overwrites subsequent wording", () => {
  const r = profile();
  const { resume, undo } = applyApproval(r, r, "h1", p)!;
  const later = structuredClone(resume);
  later.executiveSummary = "Changed in Tab 1";
  later.workExperience[0].bullets[1].finalBullet = "Updated elsewhere";
  const updated = locateWin(later, "role", "one")!.bullet;
  updated.rawText = "Private edits";
  updated.confirmedWin = { ...win, action: "A new attestation" };
  assert.ok(canUndo(later, undo));
  const reverted = undoApproval(later, undo);
  assert.deepEqual(locateWin(reverted, "role", "one")!.bullet, {
    ...updated,
    finalBullet: "Original wording.",
    framework: "XYZ",
  });
  assert.equal(reverted.executiveSummary, later.executiveSummary);
  assert.equal(
    locateWin(reverted, "role", "two")!.bullet.finalBullet,
    "Updated elsewhere",
  );
  updated.finalBullet = "A later manual edit";
  assert.equal(undoApproval(later, undo), later);
  updated.finalBullet = p.text;
  updated.framework = "XYZ";
  assert.equal(undoApproval(later, undo), later);
});

test("the same render-time mask guard withholds figures in original and proposed text on toggle, never silently rewrites them", () => {
  for (const s of [
    "Closed $2.45M.",
    "Ran a 2.45M quota.",
    "Closed USD 4,200,000.",
  ]) {
    assert.equal(canDisplay(s, false), true);
    assert.equal(canDisplay(s, true), false);
  }
  assert.equal(canDisplay("Reached 120% SQO attainment", true), true);
  assert.equal(canDisplay("Covered the $75K–$150K ACV band", true), true);
});

test("every evidence field invalidates the previous checkbox, including a return to a prior value", () => {
  const approved = { draft: structuredClone(win), attested: true };
  for (const field of [
    "category",
    "action",
    "tools",
    "coreKpi",
    "outcome",
  ] as const) {
    const next = reviseEvidence(approved.draft, {
      [field]: approved.draft[field],
    });
    assert.equal(next.attested, false, field);
    assert.equal(approved.attested, true);
    assert.notEqual(next.draft, approved.draft);
  }
});

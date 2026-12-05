import type { ResumeBullet, ResumeData } from "../schema/resumeSchema.ts";
import { findRawDollarFigures } from "../resume/scopeHeader.ts";
import type { TailorProposal } from "./contract.ts";

// A review is addressed by its two identifiers, never by an array position or by prose.
export const winKey = (roleId: string, bulletId: string) =>
  JSON.stringify([roleId, bulletId]);
export function locateWin(r: ResumeData, roleId: string, bulletId: string) {
  if (!roleId.trim() || !bulletId.trim()) return null;
  const roles = r.workExperience.filter((x) => x.id === roleId);
  if (roles.length !== 1) return null;
  const bullets = roles[0].bullets.filter((x) => x.id === bulletId);
  return bullets.length === 1 ? { role: roles[0], bullet: bullets[0] } : null;
}

function replaceBullet(
  r: ResumeData,
  ri: string,
  index: number,
  b: ResumeBullet,
): ResumeData {
  return {
    ...r,
    workExperience: r.workExperience.map((role) =>
      role.id !== ri
        ? role
        : {
            ...role,
            bullets: role.bullets.map((old, i) => (i === index ? b : old)),
          },
    ),
  };
}

type Win = NonNullable<ResumeBullet["confirmedWin"]>;
export const categories = [
  "outcome",
  "playbook",
  "process",
  "health-system",
  "turnaround",
] as const;
export function blankEvidence(): Win {
  return {
    outcome: "",
    coreKpi: "",
    action: "",
    tools: [],
    category: "outcome",
  };
}
/** Draft + checkbox form a single state: no field can keep a prior attestation alive. */
export function reviseEvidence(draft: Win, patch: Partial<Win>) {
  return { draft: { ...draft, ...patch }, attested: false };
}
export function readyToConfirm(w: Win) {
  return !!(
    w.outcome.trim() &&
    w.action.trim() &&
    (w.coreKpi.trim() || w.category !== "outcome") &&
    categories.includes(w.category)
  );
}

/** The sole evidence write. A missing ID is assigned *here*, on explicit confirmation. The
 * captured bullet identity prevents a reordered/replaced legacy bullet receiving its neighbor's evidence. */
export function confirmEvidence(
  r: ResumeData,
  roleId: string,
  index: number,
  expected: ResumeBullet,
  draft: Win,
  attested: boolean,
  newId: string,
): ResumeData {
  const roles = r.workExperience.filter((role) => role.id === roleId);
  if (
    !roleId.trim() ||
    roles.length !== 1 ||
    roles[0].bullets[index] !== expected ||
    !attested ||
    !readyToConfirm(draft)
  )
    return r;
  const id = expected.id?.trim() ? expected.id : newId;
  if (!id.trim() || roles[0].bullets.some((b, i) => i !== index && b.id === id))
    return r;
  return replaceBullet(r, roleId, index, {
    ...expected,
    id,
    confirmedWin: {
      category: draft.category,
      outcome: draft.outcome.trim(),
      coreKpi: draft.coreKpi.trim(),
      action: draft.action.trim(),
      tools: [...new Set(draft.tools.map((t) => t.trim()).filter(Boolean))],
    },
  });
}

/** Used for BOTH sides of a diff; redacting substrings would falsely imply a safe rewrite. */
export function canDisplay(text: string, masked: boolean) {
  return !masked || findRawDollarFigures(text).length === 0;
}

/** Monotonic tickets invalidate even equal-looking edits (A → B → A); no dependence on fetch
 * cancellation, which doesn't prevent an already-resolved response from publishing. */
export function requestClock() {
  let generation = 0;
  return { next: () => ++generation, owns: (n: number) => n === generation };
}

export function validProposal(p: unknown): p is TailorProposal {
  if (!p || typeof p !== "object") return false;
  const v = p as Partial<TailorProposal>;
  return (
    typeof v.roleId === "string" &&
    !!v.roleId.trim() &&
    typeof v.bulletId === "string" &&
    !!v.bulletId.trim() &&
    typeof v.text === "string" &&
    !!v.text.trim() &&
    typeof v.sourceVersionHash === "string" &&
    !!v.sourceVersionHash &&
    (v.framework === "XYZ" || v.framework === "CAR") &&
    (v.badge === null ||
      v.badge === "Qualitative CAR" ||
      v.badge === "Outcome Front-Loaded") &&
    Number.isSafeInteger(v.words) &&
    v.words! > 0 &&
    Number.isSafeInteger(v.lines) &&
    v.lines! > 0
  );
}

/** A verify response can authorize exactly one address, hash, framework and final string. */
export function verifiedEdit(
  proposals: unknown,
  edit: Pick<
    TailorProposal,
    "roleId" | "bulletId" | "sourceVersionHash" | "framework" | "text"
  >,
): TailorProposal | null {
  if (!Array.isArray(proposals) || proposals.length !== 1) return null;
  const [p] = proposals;
  return validProposal(p) &&
    p.roleId === edit.roleId &&
    p.bulletId === edit.bulletId &&
    p.text === edit.text &&
    p.framework === edit.framework &&
    p.sourceVersionHash === edit.sourceVersionHash
    ? p
    : null;
}

type Wording = Pick<ResumeBullet, "finalBullet" | "framework">;
export type Undo = {
  roleId: string;
  bulletId: string;
  before: Wording;
  after: Wording;
};
const wording = (b: ResumeBullet): Wording => ({
  finalBullet: b.finalBullet,
  framework: b.framework,
});
const same = (a: Wording, b: Wording) =>
  a.finalBullet === b.finalBullet && a.framework === b.framework;

/** Commit only the two reviewed fields, against the exact snapshot used to reverify. */
export function applyApproval(
  live: ResumeData,
  checkedSnapshot: ResumeData,
  checkedHash: string,
  p: TailorProposal,
) {
  const win = locateWin(live, p.roleId, p.bulletId);
  if (
    live !== checkedSnapshot ||
    !win?.bullet.confirmedWin ||
    checkedHash !== p.sourceVersionHash ||
    !validProposal(p)
  )
    return null;
  const after: Wording = { finalBullet: p.text, framework: p.framework };
  const undo: Undo = {
    roleId: p.roleId,
    bulletId: p.bulletId,
    before: wording(win.bullet),
    after,
  };
  return {
    resume: replaceBullet(
      live,
      p.roleId,
      win.role.bullets.indexOf(win.bullet),
      { ...win.bullet, ...after },
    ),
    undo,
  };
}
export function canUndo(r: ResumeData, u: Undo) {
  const win = locateWin(r, u.roleId, u.bulletId);
  return !!win && same(win.bullet, u.after);
}
export function undoApproval(r: ResumeData, u: Undo) {
  const win = locateWin(r, u.roleId, u.bulletId);
  if (!win || !same(win.bullet, u.after)) return r;
  return replaceBullet(r, u.roleId, win.role.bullets.indexOf(win.bullet), {
    ...win.bullet,
    ...u.before,
  });
}

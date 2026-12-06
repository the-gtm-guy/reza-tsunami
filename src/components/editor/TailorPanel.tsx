"use client";

import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { flushSync } from "react-dom";
import type {
  ResumeData,
  WorkExperienceEntry,
} from "../../lib/schema/resumeSchema";
import { preflightForTailoring } from "../../lib/export/preflight";
import { isRoleMasked } from "../../lib/resume/mask";
import {
  applyApproval,
  canDisplay,
  canUndo,
  confirmEvidence,
  locateWin,
  requestClock,
  undoApproval,
  validProposal,
  winKey,
  type Undo,
} from "../../lib/tailor/approval";
import type {
  TailorProposal,
  TailorResult,
  TargetJobInput,
} from "../../lib/tailor/contract";
import type { TargetCompanyProfile } from "../../lib/target/schema";
import { PivotRecommendation } from "./PivotRecommendation";
import { toTargetJobInput } from "../../lib/target/analyzer";
import {
  button,
  emptyTarget,
  EvidenceForm,
  primary,
  TargetInputs,
} from "./TailorInputs";
import { TargetBreakdownCard } from "./TargetBreakdownCard";
import { TargetToolSelector } from "./TargetToolSelector";
import {
  ApprovalRow,
  askServer,
  hashFor,
  RevisionConflict,
  useCommittedContext,
  type Context,
} from "./TailorReview";

type Props = {
  resume: ResumeData;
  setResume: Dispatch<SetStateAction<ResumeData>>;
  maskCurrent: boolean;
  /** Analyzed target, owned by the workspace so Tab 4 (ATS Audit & Export) can read it. */
  targetProfile?: TargetCompanyProfile | null;
  onTargetProfile?: (profile: TargetCompanyProfile | null) => void;
};
type Batch = { source: Context; result: TailorResult; id: number };
function roleLabel(role: WorkExperienceEntry, masked: boolean) {
  const label = [role.roleTitle, role.company].filter(Boolean).join(" · ");
  return canDisplay(label, masked)
    ? label || "Untitled role"
    : "Role (label concealed by mask)";
}

export function TailorPanel({
  resume,
  setResume,
  maskCurrent,
  targetProfile: controlledProfile,
  onTargetProfile,
}: Props) {
  const [inputs, setInputs] = useState(emptyTarget);
  const [companyUrl, setCompanyUrl] = useState("");
  const [companyMissionNotes, setCompanyMissionNotes] = useState("");
  const [localProfile, setLocalProfile] = useState<TargetCompanyProfile | null>(null);
  const targetProfile = onTargetProfile ? (controlledProfile ?? null) : localProfile;
  const setTargetProfile = onTargetProfile ?? setLocalProfile;
  const [analyzingTarget, setAnalyzingTarget] = useState(false);
  const [analyzeError, setAnalyzeError] = useState("");
  const target = useMemo<TargetJobInput>(
    () => ({
      ...inputs,
      values: inputs.values.map((v) => v.trim()).filter(Boolean),
      businessProblems: inputs.businessProblems
        .map((v) => v.trim())
        .filter(Boolean),
    }),
    [inputs],
  );
  const ctx = useMemo<Context>(
    () => ({ resume, target, maskCurrent }),
    [resume, target, maskCurrent],
  );
  const live = useCommittedContext(ctx);
  const clock = useMemo(requestClock, []);
  const [batch, setBatch] = useState<Batch | null>(null);
  const [waiting, setWaiting] = useState<Context | null>(null);
  const [notice, setNotice] = useState("");
  const [undos, setUndos] = useState<Undo[]>([]);
  const [editor, setEditor] = useState<{
    source: Context;
    roleId: string;
    index: number;
  } | null>(null);
  const editing = editor?.source === ctx;
  const gate = useMemo(() => preflightForTailoring(resume), [resume]);
  const anyMasked = resume.workExperience.some((r) =>
    isRoleMasked(r, maskCurrent),
  );
  const safeMessage = (s: string) =>
    canDisplay(s, anyMasked)
      ? s
      : "Message withheld by the confidentiality mask.";
  const eligible =
    gate.ok &&
    !!target.description.trim() &&
    !!resume.workExperience.length &&
    !editing &&
    !target.terms.some((t) => !t.term.trim());
  function discard() {
    clock.next();
    setBatch(null);
    setWaiting(null);
    setNotice("");
  }
  function updateTarget(next: TargetJobInput) {
    discard();
    setEditor(null);
    setInputs(next);
  }
  async function analyzeTarget() {
    setAnalyzingTarget(true);
    setAnalyzeError("");
    discard();
    setEditor(null);
    try {
      const res = await fetch("/api/analyze-target", {
        method: "POST",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jobDescriptionText: inputs.description,
          jobPostingUrl: inputs.jobUrl,
          companyUrl,
          companyMissionNotes,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setAnalyzeError(
          (body && typeof body.error === "string" && body.error) ||
            "Could not analyze target job. Paste the job description text and try again.",
        );
        return;
      }
      const analyzed = body as TargetCompanyProfile;
      setTargetProfile(analyzed);
      setInputs(
        toTargetJobInput(
          analyzed,
          inputs.description.trim() || analyzed.extractedJobDescription,
          inputs.jobUrl,
        ),
      );
      setNotice(
        `Analyzed target role (${analyzed.atsPlatform} · ${analyzed.tiers.tier1.length} Tier 1, ${analyzed.tiers.tier2.length} Tier 2, ${analyzed.tiers.tier3.length} Tier 3 terms). Terms guide relevance only — never evidence.`,
      );
    } catch {
      setAnalyzeError("Target analysis failed. Check your inputs and retry.");
    } finally {
      setAnalyzingTarget(false);
    }
  }
  async function generate() {
    if (!eligible) return;
    const id = clock.next();
    const current = () => live.current === ctx && clock.owns(id);
    setBatch(null);
    setWaiting(ctx);
    setNotice("");
    try {
      const result = await askServer(ctx);
      if (!current()) return;
      const counts = new Map<string, number>();
      for (const p of result.proposals) {
        if (!validProposal(p)) throw new Error("Malformed proposal");
        const k = winKey(p.roleId, p.bulletId);
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
      const checked = await Promise.all(
        result.proposals.map(async (p) => {
          const win = locateWin(resume, p.roleId, p.bulletId);
          if (
            !win?.bullet.confirmedWin ||
            counts.get(winKey(p.roleId, p.bulletId)) !== 1 ||
            !canDisplay(p.text, isRoleMasked(win.role, maskCurrent))
          )
            return null;
          return (await hashFor(ctx, p.roleId, p.bulletId)) ===
            p.sourceVersionHash
            ? p
            : null;
        }),
      );
      if (!current()) return;
      const proposals = checked.filter((p): p is TailorProposal => !!p);
      setBatch({ source: ctx, result: { ...result, proposals }, id });
      if (proposals.length !== result.proposals.length)
        setNotice(
          "One or more comparisons were withheld. Check identifiers, evidence and mask settings, then regenerate.",
        );
    } catch (e) {
      if (current())
        setNotice(
          e instanceof RevisionConflict
            ? "Source changed. Regenerate and review again."
            : "Tailoring unavailable. Check the profile and target inputs, then retry. Nothing was changed.",
        );
    } finally {
      if (current()) setWaiting(null);
    }
  }
  function dismiss(roleId: string, bulletId: string) {
    setBatch((b) =>
      !b
        ? null
        : {
            ...b,
            result: {
              ...b.result,
              proposals: b.result.proposals.filter(
                (p) => !(p.roleId === roleId && p.bulletId === bulletId),
              ),
            },
          },
    );
  }
  function accept(
    checked: Context,
    p: TailorProposal,
    hash: string,
    current: () => boolean,
  ) {
    if (!current() || live.current !== checked) return false;
    const next = applyApproval(checked.resume, checked.resume, hash, p);
    if (!next) return false;
    // Compare-and-swap against React's *actual latest* resume. Flush at this user-initiated
    // write boundary so a receipt is only published for a committed update, never speculatively.
    flushSync(() =>
      setResume((latest) =>
        latest === checked.resume && current() && live.current === checked
          ? next.resume
          : latest,
      ),
    );
    if (live.current?.resume !== next.resume) return false;
    setUndos((xs) => [
      ...xs.filter(
        (u) => winKey(u.roleId, u.bulletId) !== winKey(p.roleId, p.bulletId),
      ),
      next.undo,
    ]);
    dismiss(p.roleId, p.bulletId);
    setNotice(
      "Accepted. Only this final bullet and its framework were updated.",
    );
    return true;
  }
  const view =
    batch &&
    !editing &&
    gate.ok &&
    batch.source.target === target &&
    batch.source.maskCurrent === maskCurrent
      ? batch
      : null;
  const freshMessages = view?.source === ctx;
  return (
    <details
      id="tab-2-panel"
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
      open
    >
      <summary className="cursor-pointer text-sm font-bold">
        Tab 2 — Target &amp; Approval Diff
      </summary>
      <section className="mt-4 space-y-5" aria-label="Target and approval diff">
        <p className="text-xs text-slate-600">
          Compare suggested wording with your final bullet. Nothing is written
          to your profile until you accept a verified comparison.
        </p>
        <PivotRecommendation
          resume={resume}
          context="tailor"
          onUseHybridPivot={() =>
            setResume((r) => ({
              ...r,
              templateSettings: { ...r.templateSettings, templateId: "HybridPivot" },
            }))
          }
        />
        <TargetInputs
          target={inputs}
          onChange={updateTarget}
          companyUrl={companyUrl}
          onCompanyUrlChange={setCompanyUrl}
          companyMissionNotes={companyMissionNotes}
          onCompanyMissionNotesChange={setCompanyMissionNotes}
          analyzing={analyzingTarget}
          analyzeError={analyzeError}
          onAnalyze={() => void analyzeTarget()}
        />
        {targetProfile && <TargetBreakdownCard profile={targetProfile} />}
        {targetProfile && (
          <TargetToolSelector
            variant="compact"
            resume={resume}
            targetProfile={targetProfile}
            onChange={(next) => setResume(next)}
          />
        )}
        <div className="space-y-2">
          <h3 className="text-sm font-bold">2. Per-win evidence</h3>
          <p className="text-xs text-slate-600">
            Confirm an outcome and its cause for each win. Draft bullets,
            role-level tool lists and job requirements are not proof.
          </p>
          {!resume.workExperience.length && (
            <p className="text-xs">Add a role and bullet in Tab 1 first.</p>
          )}
          {resume.workExperience.map((role, ri) => {
            const masked = isRoleMasked(role, maskCurrent);
            const unique =
              !!role.id.trim() &&
              resume.workExperience.filter((r) => r.id === role.id).length ===
                1;
            return (
              <div
                key={JSON.stringify([role.id, ri])}
                className="rounded-lg border border-slate-200 p-3"
              >
                <h4 className="text-xs font-bold">{roleLabel(role, masked)}</h4>
                {!role.bullets.length && (
                  <p className="mt-2 text-xs">
                    Add a bullet in Tab 1 to document a win.
                  </p>
                )}
                {role.bullets.map((b, i) => {
                  const identifiable =
                    unique &&
                    (!b.id?.trim() || !!locateWin(resume, role.id, b.id));
                  const active =
                    editing && editor.roleId === role.id && editor.index === i;
                  return (
                    <div
                      key={JSON.stringify([i, b.id])}
                      className="mt-2 border-t border-slate-100 pt-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          Bullet {i + 1} ·{" "}
                          {identifiable
                            ? b.confirmedWin
                              ? "Evidence confirmed"
                              : "Evidence needed"
                            : "Ambiguous identifier — withheld"}
                        </span>
                        {!active && (
                          <button
                            type="button"
                            className={button}
                            disabled={!identifiable || !gate.ok || editing}
                            onClick={() => {
                              discard();
                              setEditor({
                                source: ctx,
                                roleId: role.id,
                                index: i,
                              });
                            }}
                          >
                            {b.confirmedWin
                              ? "Review / edit evidence"
                              : "Add win evidence"}
                          </button>
                        )}
                      </div>
                      {active && (
                        <EvidenceForm
                          existing={b.confirmedWin}
                          masked={masked}
                          onCancel={() => setEditor(null)}
                          onConfirm={(w, attested) => {
                            if (live.current !== ctx || !gate.ok) return;
                            const id = b.id?.trim()
                              ? b.id
                              : crypto.randomUUID();
                            const next = confirmEvidence(
                              resume,
                              role.id,
                              i,
                              b,
                              w,
                              attested,
                              id,
                            );
                            if (next === resume) return;
                            flushSync(() =>
                              setResume((r) =>
                                r === resume && live.current === ctx ? next : r,
                              ),
                            );
                            setEditor(null);
                            setNotice(
                              live.current?.resume === next
                                ? "Win evidence confirmed. Generate a new comparison to use it."
                                : "Source changed. Reopen the evidence form and confirm again.",
                            );
                          }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
        {!gate.ok && (
          <p role="alert" className="rounded-md bg-amber-50 p-3 text-xs">
            {gate.issues.some((i) => i.code === "DEMO_PROFILE")
              ? "Tailoring is disabled for fictional profiles. Start a real profile first."
              : "Confirm the employment dates for every role in Tab 1 before tailoring."}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={primary}
            disabled={!eligible || waiting === ctx}
            onClick={() => void generate()}
          >
            {waiting === ctx
              ? "Generating…"
              : batch
                ? "Regenerate comparisons"
                : "Generate comparisons"}
          </button>
          {(batch || waiting === ctx) && (
            <button type="button" className={button} onClick={discard}>
              Discard comparisons
            </button>
          )}
          {editing && (
            <span className="text-xs">
              Confirm or discard the evidence draft first.
            </span>
          )}
        </div>
        {notice && (
          <p role="status" className="text-xs text-slate-700">
            {notice}
          </p>
        )}
        {batch && !view && !editing && (
          <p className="text-xs" role="status">
            Settings changed. Regenerate before reviewing.
          </p>
        )}
        {view && (
          <section
            key={view.id}
            aria-label="Approval diff"
            className="space-y-3 border-t border-slate-200 pt-4"
          >
            <h3 className="text-sm font-bold">3. Approval diff</h3>
            {freshMessages && (
              <p className="text-xs text-slate-600">
                {view.result.mode === "local"
                  ? "Local evidence-based comparison"
                  : "Model-assisted comparison"}{" "}
                · {view.result.proposals.length} awaiting review
              </p>
            )}
            {freshMessages && !!view.result.honestGaps.length && (
              <div className="rounded-md bg-amber-50 p-3">
                <h4 className="text-xs font-bold">Honest gaps</h4>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-xs">
                  {view.result.honestGaps.map((g, i) => (
                    <li key={i}>{safeMessage(g)}</li>
                  ))}
                </ul>
              </div>
            )}
            {freshMessages && view.result.pivot && (
              <div className="rounded-md bg-indigo-50 p-3 text-xs text-indigo-950" data-testid="tailor-pivot-summary">
                <h4 className="text-xs font-bold">
                  Transferable Pivot Mode · {safeMessage(view.result.pivot.targetLabel)}
                </h4>
                <p className="mt-1">
                  Verified wins from roles on a different scorecard are ranked by how directly they prove
                  {" "}{safeMessage(view.result.pivot.targetLabel)} work. No title, metric or tool was added; unverified
                  target-track requirements stay in Honest gaps.
                </p>
                {!!view.result.pivot.verifiedThemes.length && (
                  <p className="mt-1">
                    <b>Verified transferable strengths:</b>{" "}
                    {view.result.pivot.verifiedThemes.map((t) => safeMessage(t.label)).join(" · ")}
                  </p>
                )}
              </div>
            )}
            {freshMessages && !!view.result.evidenceRequests.length && (
              <div className="rounded-md bg-sky-50 p-3">
                <h4 className="text-xs font-bold">Evidence requests</h4>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-xs">
                  {view.result.evidenceRequests.map((req, i) => {
                    const role = resume.workExperience.find(
                      (r) => r.id === req.roleId,
                    );
                    const win = req.bulletId
                      ? locateWin(resume, req.roleId, req.bulletId)
                      : null;
                    return (
                      <li key={i}>
                        {role && (
                          <b>
                            {roleLabel(role, isRoleMasked(role, maskCurrent))}
                            {win &&
                              ` · Bullet ${win.role.bullets.indexOf(win.bullet) + 1}`}
                            :{" "}
                          </b>
                        )}
                        {safeMessage(req.message)}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {resume.workExperience.map((role, i) => {
              const rows = view.result.proposals.filter(
                (p) =>
                  p.roleId === role.id &&
                  !!locateWin(resume, p.roleId, p.bulletId),
              );
              return (
                rows.length > 0 && (
                  <section
                    key={JSON.stringify([role.id, i])}
                    className="space-y-2"
                  >
                    <h4 className="text-xs font-bold text-slate-700">
                      {roleLabel(role, isRoleMasked(role, maskCurrent))}
                    </h4>
                    {rows.map((p) => (
                      <div key={winKey(p.roleId, p.bulletId)} className="space-y-1">
                        {!!p.transferable?.length && view.result.pivot && (
                          <p className="text-[11px] text-indigo-900" data-testid="transferable-proof">
                            Transferable proof for {safeMessage(view.result.pivot.targetLabel)}:{" "}
                            {p.transferable.map((t) => safeMessage(t)).join(" · ")}
                          </p>
                        )}
                        <ApprovalRow
                          initial={p}
                          baseline={view.source}
                          ctx={ctx}
                          onReject={() => dismiss(p.roleId, p.bulletId)}
                          onAccept={accept}
                        />
                      </div>
                    ))}
                  </section>
                )
              );
            })}
            {!view.result.proposals.length && (
              <p className="text-xs">No comparisons awaiting approval.</p>
            )}
          </section>
        )}
        {!!undos.length && (
          <section
            aria-label="Undo accepted changes"
            className="space-y-2 border-t border-slate-200 pt-3"
          >
            <h3 className="text-sm font-bold">Accepted changes</h3>
            {undos.map((u) => {
              const win = locateWin(resume, u.roleId, u.bulletId);
              return (
                <div
                  key={winKey(u.roleId, u.bulletId)}
                  className="flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <span>
                    {win
                      ? `${roleLabel(win.role, isRoleMasked(win.role, maskCurrent))} · Bullet ${win.role.bullets.indexOf(win.bullet) + 1}`
                      : "Original win unavailable"}
                  </span>
                  <button
                    type="button"
                    className={button}
                    disabled={!canUndo(resume, u)}
                    onClick={() => {
                      setResume((r) => undoApproval(r, u));
                      setUndos((xs) => xs.filter((x) => x !== u));
                    }}
                  >
                    Undo accepted change
                  </button>
                </div>
              );
            })}
          </section>
        )}
      </section>
    </details>
  );
}

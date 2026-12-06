"use client";

import { useState } from "react";
import type { TargetJobInput } from "../../lib/tailor/contract";
import {
  blankEvidence,
  canDisplay,
  categories,
  readyToConfirm,
  reviseEvidence,
} from "../../lib/tailor/approval";
import type { ResumeBullet } from "../../lib/schema/resumeSchema";

export const field =
  "mt-1 block w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm font-normal text-slate-900";
export const button =
  "shrink-0 whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50";
export const primary =
  "shrink-0 whitespace-nowrap rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50";
export const emptyTarget = (): TargetJobInput => ({
  description: "",
  mission: "",
  values: [],
  businessProblems: [],
  jobUrl: "",
  terms: [],
});

export function TargetInputs({
  target,
  onChange,
  companyUrl,
  onCompanyUrlChange,
  companyMissionNotes,
  onCompanyMissionNotesChange,
  analyzing,
  analyzeError,
  onAnalyze,
}: {
  target: TargetJobInput;
  onChange: (next: TargetJobInput) => void;
  companyUrl: string;
  onCompanyUrlChange: (next: string) => void;
  companyMissionNotes: string;
  onCompanyMissionNotesChange: (next: string) => void;
  analyzing: boolean;
  analyzeError: string;
  onAnalyze: () => void;
}) {
  const save = (patch: Partial<TargetJobInput>) =>
    onChange({ ...target, ...patch });
  const term = (i: number, patch: Partial<TargetJobInput["terms"][number]>) =>
    save({
      terms: target.terms.map((t, n) => (n === i ? { ...t, ...patch } : t)),
    });
  return (
    <fieldset className="min-w-0 space-y-3 text-xs font-medium text-slate-700">
      <legend className="text-sm font-bold text-slate-900">
        1. Target job &amp; company intelligence
      </legend>
      <label className="block">
        Job description
        <textarea
          id="tab2-job-description"
          rows={5}
          className={field}
          value={target.description}
          onChange={(e) => save({ description: e.target.value })}
          placeholder="Paste the job description here (or supply a public job posting URL below)."
        />
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block">
          Job posting URL{" "}
          <span className="font-normal">(optional; detects ATS &amp; fetches safely)</span>
          <input
            type="url"
            className={field}
            value={target.jobUrl}
            onChange={(e) => save({ jobUrl: e.target.value })}
            placeholder="https://boards.greenhouse.io/company/jobs/123"
          />
        </label>
        <label className="block">
          Company website URL{" "}
          <span className="font-normal">(optional; public About/Mission page)</span>
          <input
            type="url"
            className={field}
            value={companyUrl}
            onChange={(e) => onCompanyUrlChange(e.target.value)}
            placeholder="https://company.com/about"
          />
        </label>
      </div>
      <label className="block">
        Company mission &amp; values notes{" "}
        <span className="font-normal">(optional fallback if site blocks automated fetch)</span>
        <textarea
          rows={2}
          className={field}
          value={companyMissionNotes}
          onChange={(e) => onCompanyMissionNotesChange(e.target.value)}
          placeholder="Paste About Us, mission statement, cultural values, or key business challenges."
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={primary}
          data-testid="analyze-target-button"
          disabled={
            analyzing ||
            (!target.description.trim() && !target.jobUrl.trim())
          }
          onClick={onAnalyze}
        >
          {analyzing ? "Analyzing target…" : "Analyze Target Role & Company"}
        </button>
        <span className="text-[11px] font-normal text-slate-500">
          Detects ATS vendor, extracts Tier 1–3 keywords &amp; acronyms, and prioritizes mission context.
        </span>
      </div>
      {analyzeError && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-900">
          {analyzeError}
        </p>
      )}
      <label className="block">
        Company mission
        <textarea
          rows={2}
          className={field}
          value={target.mission}
          onChange={(e) => save({ mission: e.target.value })}
        />
      </label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label>
          Company values <span className="font-normal">(one per line)</span>
          <textarea
            rows={3}
            className={field}
            value={target.values.join("\n")}
            onChange={(e) => save({ values: e.target.value.split("\n") })}
          />
        </label>
        <label>
          Business problems <span className="font-normal">(one per line)</span>
          <textarea
            rows={3}
            className={field}
            value={target.businessProblems.join("\n")}
            onChange={(e) =>
              save({ businessProblems: e.target.value.split("\n") })
            }
          />
        </label>
      </div>
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
        <h4 className="font-bold text-slate-900">Target terminology</h4>
        <p className="mt-1 font-normal">
          Enter terms from the posting, with their acronym if supplied. A target
          term is not proof of experience.
        </p>
        {target.terms.map((t, i) => (
          <div
            key={i}
            className="mt-2 grid grid-cols-2 items-end gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
          >
            <label>
              Term
              <input
                className={field}
                value={t.term}
                onChange={(e) => term(i, { term: e.target.value })}
              />
            </label>
            <label>
              Acronym
              <input
                className={field}
                value={t.acronym}
                onChange={(e) => term(i, { acronym: e.target.value })}
              />
            </label>
            <label>
              Priority
              <select
                className={field}
                value={t.tier}
                onChange={(e) =>
                  term(i, { tier: Number(e.target.value) as 1 | 2 | 3 })
                }
              >
                <option value={1}>Tier 1</option>
                <option value={2}>Tier 2</option>
                <option value={3}>Tier 3</option>
              </select>
            </label>
            <button
              type="button"
              className={button}
              onClick={() =>
                save({ terms: target.terms.filter((_, n) => n !== i) })
              }
            >
              Remove term
            </button>
          </div>
        ))}
        <button
          type="button"
          className={`${button} mt-2`}
          onClick={() =>
            save({
              terms: [...target.terms, { term: "", acronym: "", tier: 1 }],
            })
          }
        >
          + Add target term
        </button>
      </div>
    </fieldset>
  );
}

type Win = NonNullable<ResumeBullet["confirmedWin"]>;
export function EvidenceForm({
  existing,
  masked,
  onConfirm,
  onCancel,
}: {
  existing?: Win;
  masked: boolean;
  onConfirm: (win: Win, attested: boolean) => void;
  onCancel: () => void;
}) {
  // No text comes from rawText, finalBullet, role-level tools, or target inputs.
  const concealed =
    !!existing &&
    !canDisplay(
      [
        existing.outcome,
        existing.coreKpi,
        existing.action,
        ...existing.tools,
      ].join(" "),
      masked,
    );
  const [{ draft, attested }, setForm] = useState(() => ({
    draft:
      existing && !concealed
        ? { ...existing, tools: [...existing.tools] }
        : blankEvidence(),
    attested: false,
  }));
  const [toolNames, setToolNames] = useState(draft.tools.join(", "));
  function change(patch: Partial<Win>) {
    setForm((old) => reviseEvidence(old.draft, patch));
  }
  const safe = canDisplay(
    [draft.outcome, draft.coreKpi, draft.action, ...draft.tools].join(" "),
    masked,
  );
  return (
    <fieldset className="mt-3 space-y-2.5 rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs font-medium">
      <legend className="px-1 font-bold">
        Confirm evidence for this win only
      </legend>
      {concealed && (
        <p>
          Previous evidence is concealed by your mask. To replace it, enter
          mask-safe evidence and confirm again.
        </p>
      )}
      <label className="block">
        Outcome clause{" "}
        <input
          className={field}
          value={draft.outcome}
          onChange={(e) => change({ outcome: e.target.value })}
          placeholder="What changed? E.g., Reached 120% SQO attainment"
        />
      </label>
      <label className="block">
        Core KPI phrase{" "}
        <input
          className={field}
          value={draft.coreKpi}
          onChange={(e) => change({ coreKpi: e.target.value })}
          placeholder="E.g., 120% SQO attainment; include the period if claimed"
        />
      </label>
      <label className="block">
        Action that produced this outcome{" "}
        <textarea
          rows={2}
          className={field}
          value={draft.action}
          onChange={(e) => change({ action: e.target.value })}
          placeholder="E.g., using Outreach to qualify accounts"
        />
      </label>
      <label className="block">
        Tools actually used for this win{" "}
        <span className="font-normal">
          (comma-separated; leave empty if none)
        </span>
        <input
          className={field}
          value={toolNames}
          onChange={(e) => {
            setToolNames(e.target.value);
            change({
              tools: e.target.value
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
            });
          }}
        />
        <span className="mt-1 block font-normal text-slate-600">
          A tool counts only if you also selected it for this role in Tab 1. Tools from other employers or from the
          job description are never accepted.
        </span>
      </label>
      <label className="block">
        Win category
        <select
          className={field}
          value={draft.category}
          onChange={(e) =>
            change({ category: e.target.value as Win["category"] })
          }
        >
          {categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <p className="font-normal">
        For a genuinely qualitative playbook, process, health-system or
        turnaround win, describe the outcome without inventing a number. Leave
        the KPI blank if none is claimed.
      </p>
      <label className="flex items-start gap-2 rounded border border-sky-200 bg-white p-2">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={attested}
          onChange={(e) => {
            const attested = e.target.checked;
            setForm((old) => ({ ...old, attested }));
          }}
        />
        I confirm the KPI label, value, unit and period as stated (or no
        numerical KPI is claimed). My action caused this outcome, and each named
        tool was actually used for this win.
      </label>
      {!safe && (
        <p role="alert">
          This wording contains a figure concealed by the role mask. Reword it
          before confirming.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={primary}
          disabled={!attested || !safe || !readyToConfirm(draft)}
          onClick={() => onConfirm(draft, attested)}
        >
          Confirm this win
        </button>
        <button type="button" className={button} onClick={onCancel}>
          Discard evidence draft
        </button>
      </div>
    </fieldset>
  );
}

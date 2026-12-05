"use client";

import React, { useMemo, useState } from "react";
import {
  ATS_SAFE_FONTS,
  TEMPLATE_IDS,
  type ResumeData,
  type TemplateId,
} from "../../lib/schema/resumeSchema";
import { applyMaskToCurrentRoles, isCurrentRole } from "../../lib/resume/mask";
import { buildScopeHeader } from "../../lib/resume/scopeHeader";
import { buildResumeBlocks, roleTrackFor } from "../../lib/export/resumeBlocks";
import { makeSampleResume } from "../../lib/sample/sampleResume";
import { TEMPLATE_COMPONENTS } from "../../components/templates";
import { Tab1MyProfileEditor } from "../../components/editor/Tab1MyProfileEditor";

const TEMPLATE_BLURB: Record<TemplateId, string> = {
  ClassicExecutive: "Centered, ruled headings",
  ModernTech: "Left-aligned, skills up top",
  CorporateStandard: "Conservative chronological",
  HybridPivot: "Summary + skills first",
};

async function downloadExport(
  kind: "docx" | "pdf",
  resume: ResumeData
): Promise<{ ok: true; warnings: number } | { ok: false; message: string }> {
  const res = await fetch(`/api/export-${kind}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // The mask is already in `resume` (per-role confidentialityMode), so no extra option needed:
    // preview, .docx and .pdf all render the same data.
    body: JSON.stringify({ resume }),
  });
  if (!res.ok) {
    const j = await res.json().catch(() => null);
    return {
      ok: false,
      message: j?.issues
        ? `${j.error}: ${j.issues.map((i: { path: string; message: string }) => `${i.path} ${i.message}`).join("; ")}`
        : `Export failed (${res.status})`,
    };
  }
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") ?? "";
  const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? `Resume.${kind}`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
  return { ok: true, warnings: Number(res.headers.get("X-Export-Warnings") ?? 0) };
}

export default function PreviewPage() {
  const [resume, setResume] = useState<ResumeData>(() => makeSampleResume());
  const [status, setStatus] = useState<string>("");
  const [busy, setBusy] = useState<"docx" | "pdf" | null>(null);

  const currentRoles = resume.workExperience.filter(isCurrentRole);
  const maskOn =
    currentRoles.length > 0 && currentRoles.every((e) => e.scopeHeader.confidentialityMode);

  const Template = TEMPLATE_COMPONENTS[resume.templateSettings.templateId];
  const { warnings } = useMemo(() => buildResumeBlocks(resume), [resume]);

  const setTemplateSettings = (patch: Partial<ResumeData["templateSettings"]>) =>
    setResume((r) => ({ ...r, templateSettings: { ...r.templateSettings, ...patch } }));

  async function onDownload(kind: "docx" | "pdf") {
    setBusy(kind);
    setStatus("");
    try {
      const out = await downloadExport(kind, resume);
      setStatus(
        out.ok
          ? `Downloaded .${kind}${out.warnings ? ` — ${out.warnings} warning(s) to review below` : ""}`
          : out.message
      );
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Export failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="mx-auto max-w-[1700px] px-4 py-6">
      <header className="mb-4">
        <h1 className="text-xl font-bold">Scope &amp; Attainment Header — live preview</h1>
        <p className="text-sm text-slate-600">
          Demo data is fictional. The same formatter drives this preview, the four templates, and
          both exporters.
        </p>
      </header>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(520px,640px)_1fr]">
        {/* ------------------------- controls + editor ------------------------- */}
        <section className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="text-sm font-semibold">Template</h2>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {TEMPLATE_IDS.map((id) => {
                const active = resume.templateSettings.templateId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTemplateSettings({ templateId: id })}
                    aria-pressed={active}
                    className={`rounded-lg border px-3 py-2 text-left text-xs ${
                      active
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
                    }`}
                  >
                    <span className="block font-semibold">{id}</span>
                    <span className={active ? "text-slate-300" : "text-slate-500"}>
                      {TEMPLATE_BLURB[id]}
                    </span>
                  </button>
                );
              })}
            </div>

            <label className="mt-3 block text-xs font-medium text-slate-700">
              ATS-safe font
              <select
                value={resume.templateSettings.fontFamily}
                onChange={(e) =>
                  setTemplateSettings({
                    fontFamily: e.target.value as ResumeData["templateSettings"]["fontFamily"],
                  })
                }
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                {ATS_SAFE_FONTS.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            </label>

            <label
              className="mt-4 flex cursor-pointer items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950"
              data-testid="mask-toggle"
            >
              <input
                type="checkbox"
                checked={maskOn}
                disabled={currentRoles.length === 0}
                onChange={(e) => setResume((r) => applyMaskToCurrentRoles(r, e.target.checked))}
                className="mt-0.5 h-4 w-4"
              />
              <span>
                <strong>Mask Raw Dollar Quotas</strong> (current role)
                <span className="block text-amber-900/80">
                  Shows percentages and a deal-size band (e.g. $75K–$150K ACV) instead of raw
                  quota, closed, pipeline and ARR dollars. Applies to the preview, .docx and .pdf.
                </span>
              </span>
            </label>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onDownload("docx")}
                disabled={busy !== null}
                className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busy === "docx" ? "Building…" : "Download .docx"}
              </button>
              <button
                type="button"
                onClick={() => onDownload("pdf")}
                disabled={busy !== null}
                className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busy === "pdf" ? "Building…" : "Download .pdf"}
              </button>
            </div>
            {status && (
              <p role="status" className="mt-2 text-xs text-slate-600">
                {status}
              </p>
            )}
          </div>

          {/* What a parser reads, one line per role */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="text-sm font-semibold">What an ATS parser reads (plain text)</h2>
            <ol className="mt-2 space-y-2 text-xs text-slate-800">
              {resume.workExperience.map((e) => {
                const built = buildScopeHeader(e.scopeHeader, roleTrackFor(resume, e));
                return (
                  <li key={e.id}>
                    <span className="font-semibold">
                      {e.roleTitle} | {e.company}
                    </span>
                    <p className="mt-0.5 font-mono text-[11px] leading-snug" data-readout="">
                      {built.text || "— no scope data entered; nothing is rendered —"}
                    </p>
                  </li>
                );
              })}
            </ol>
          </div>

          {warnings.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-white p-4 shadow-sm">
              <h2 className="text-sm font-semibold">Review before sending</h2>
              <ul className="mt-2 space-y-1.5" data-testid="warnings">
                {warnings.map((w, i) => (
                  <li
                    key={`${w.code}-${i}`}
                    className={`rounded px-2 py-1.5 text-[11px] ${
                      w.severity === "warn"
                        ? "bg-amber-50 text-amber-900"
                        : "bg-sky-50 text-sky-900"
                    }`}
                  >
                    <span className="font-semibold">{w.roleLabel}: </span>
                    {w.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <details className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" open>
            <summary className="cursor-pointer text-sm font-semibold">Tab 1 — My Profile editor</summary>
            <div className="mt-3">
              <Tab1MyProfileEditor value={resume} onChange={setResume} />
            </div>
          </details>
        </section>

        {/* ------------------------------ live paper ------------------------------ */}
        <section className="overflow-auto">
          <div className="origin-top-left shadow-lg ring-1 ring-slate-300">
            <Template resume={resume} />
          </div>
        </section>
      </div>
    </main>
  );
}

"use client";

import React, { useMemo, useState } from "react";
import {
  ATS_SAFE_FONTS,
  TEMPLATE_IDS,
  type ResumeData,
  type TemplateId,
} from "../../lib/schema/resumeSchema";
import { applyEffectiveMasks, isCurrentRole, isRoleMasked } from "../../lib/resume/mask";
import { buildScopeHeader } from "../../lib/resume/scopeHeader";
import { buildResumeBlocks, roleTrackFor } from "../../lib/export/resumeBlocks";
import { preflightResume, type PreflightIssue } from "../../lib/export/preflight";
import { withoutContactChannels } from "../../lib/export/privacy";
import { requestExport, type ExportKind } from "../../lib/export/client";
import { createBlankResume, isDemoProfile } from "../../lib/resume/profile";
import { makeSampleResume } from "../../lib/sample/sampleResume";
import { TEMPLATE_COMPONENTS } from "../../components/templates";
import { TailorPanel } from "../../components/editor/TailorPanel";
import { Tab1MyProfileEditor } from "../../components/editor/Tab1MyProfileEditor";

const TEMPLATE_BLURB: Record<TemplateId, string> = {
  ClassicExecutive: "Centered, ruled headings",
  ModernTech: "Left-aligned, skills up top",
  CorporateStandard: "Conservative chronological",
  HybridPivot: "Summary + skills first",
};

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Where to send focus for a preflight issue (ids live in the Tab 1 editor). */
function focusTargetId(i: PreflightIssue): string | null {
  if (!i.roleId) return null;
  if (i.bulletIndex !== undefined) return `bullet-final-${i.roleId}-${i.bulletIndex}`;
  if (i.code === "DATES_UNCONFIRMED") return `dates-confirm-${i.roleId}`;
  if (i.field.includes("scopeHeader")) return `scope-segment-${i.roleId}`;
  return null;
}

function StartScreen({ onBlank, onDemo }: { onBlank: () => void; onDemo: () => void }) {
  return (
    <main className="mx-auto max-w-3xl px-4 py-16">
      <h1 className="text-2xl font-bold">ATS-Proof Resume &amp; GTM Career Builder</h1>
      <p className="mt-2 text-sm text-slate-600">
        Your resume is processed in memory only. Nothing you type is stored on the server.
      </p>
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        <button
          type="button"
          onClick={onBlank}
          data-testid="start-blank"
          className="rounded-xl border-2 border-slate-900 bg-slate-900 p-5 text-left text-white shadow-sm hover:bg-slate-800"
        >
          <span className="block text-base font-bold">Start my profile</span>
          <span className="mt-1 block text-sm text-slate-300">
            A real, empty profile. No roles, dates, metrics or contact details are pre-filled —
            everything that reaches your resume is something you entered.
          </span>
        </button>
        <button
          type="button"
          onClick={onDemo}
          data-testid="start-demo"
          className="rounded-xl border border-slate-300 bg-white p-5 text-left shadow-sm hover:bg-slate-50"
        >
          <span className="block text-base font-bold text-slate-900">Try the fictional demo</span>
          <span className="mt-1 block text-sm text-slate-600">
            Explore the templates with invented data (Alex Morgan). Exporting is disabled for the
            demo, and its data is never used as your evidence.
          </span>
        </button>
      </div>
    </main>
  );
}

export default function PreviewPage() {
  const [resume, setResume] = useState<ResumeData | null>(null);
  if (!resume) {
    return (
      <StartScreen
        onBlank={() => setResume(createBlankResume())}
        onDemo={() => setResume(makeSampleResume())}
      />
    );
  }
  return <Workspace initial={resume} onReset={() => setResume(null)} />;
}

function Workspace({ initial, onReset }: { initial: ResumeData; onReset: () => void }) {
  const [resume, setResume] = useState<ResumeData>(initial);
  const [status, setStatus] = useState<string>("");
  const [busy, setBusy] = useState<ExportKind | null>(null);
  const [pdfPrompt, setPdfPrompt] = useState<{ characters: string[]; message: string } | null>(null);
  const [serverIssues, setServerIssues] = useState<PreflightIssue[]>([]);

  // Global "Mask Raw Dollar Quotas" for current roles. It only ADDS masking on top of each
  // role's own flag (set in the editor) — unchecking it never clears a per-role mask.
  const [maskCurrent, setMaskCurrent] = useState(false);

  const demo = isDemoProfile(resume);
  // The same hard gate the export routes enforce, so the buttons and the server agree.
  const gate = useMemo(
    () => preflightResume(resume, { maskCurrentRoles: maskCurrent }),
    [resume, maskCurrent]
  );
  // What preview, .docx and .pdf all render: per-role flags OR the global toggle.
  const effective = useMemo(() => applyEffectiveMasks(resume, maskCurrent), [resume, maskCurrent]);

  const currentRoles = resume.workExperience.filter(isCurrentRole);

  const Template = TEMPLATE_COMPONENTS[resume.templateSettings.templateId];
  const { warnings } = useMemo(() => buildResumeBlocks(effective), [effective]);

  const setTemplateSettings = (patch: Partial<ResumeData["templateSettings"]>) =>
    setResume((r) => ({ ...r, templateSettings: { ...r.templateSettings, ...patch } }));

  async function onDownload(kind: ExportKind, acceptPdfCharacterSubstitution = false) {
    setBusy(kind);
    setStatus("");
    setServerIssues([]);
    if (!acceptPdfCharacterSubstitution) setPdfPrompt(null);
    try {
      const out = await requestExport(kind, resume, {
        maskCurrentRoles: maskCurrent || undefined,
        acceptPdfCharacterSubstitution: acceptPdfCharacterSubstitution || undefined,
      });
      switch (out.status) {
        case "ok":
          triggerDownload(out.blob, out.filename);
          setPdfPrompt(null);
          setStatus(
            `Downloaded .${kind}` +
              (out.warnings ? ` — ${out.warnings} warning(s) to review below` : "") +
              (out.substituted
                ? ` — ${out.substituted} character(s) were replaced with "?" in this PDF; the .docx keeps them`
                : "")
          );
          break;
        case "pdf_unencodable":
          setPdfPrompt({ characters: out.characters, message: out.message });
          setStatus("PDF not downloaded: some characters cannot be encoded.");
          break;
        case "preflight_blocked":
          setServerIssues(out.issues);
          setStatus(`Export withheld. ${out.message}`);
          break;
        default:
          setStatus(out.message);
      }
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Export failed");
    } finally {
      setBusy(null);
    }
  }

  function goTo(issue: PreflightIssue) {
    const id = focusTargetId(issue);
    const el = id ? document.getElementById(id) : null;
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    el?.focus();
  }

  return (
    <main className="mx-auto max-w-[1700px] px-4 py-6">
      <header className="mb-4">
        <h1 className="text-xl font-bold">Scope &amp; Attainment Header — live preview</h1>
        <p className="text-sm text-slate-600">
          The same formatter drives this preview, the four templates, and both exporters.
        </p>
        {demo && (
          <div
            role="alert"
            data-testid="demo-banner"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-300 bg-violet-50 px-3 py-2 text-xs text-violet-950"
          >
            <span>
              <strong>Fictional demo.</strong> Alex Morgan is invented. Exporting is disabled and
              this data is never used as your evidence.
            </span>
            <button
              type="button"
              onClick={onReset}
              className="rounded-md bg-violet-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-violet-800"
            >
              Discard demo &amp; start my profile
            </button>
          </div>
        )}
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
                checked={maskCurrent}
                disabled={currentRoles.length === 0}
                onChange={(e) => setMaskCurrent(e.target.checked)}
                className="mt-0.5 h-4 w-4"
              />
              <span>
                <strong>Mask Raw Dollar Quotas</strong> (all current roles)
                <span className="block text-amber-900/80">
                  Shows percentages and a deal-size band (e.g. $75K–$150K ACV) instead of raw
                  quota, closed, pipeline and ARR dollars. Applies to the preview, .docx and .pdf. Roles you masked individually in the editor stay masked when this is off. Your
                  bullets are never rewritten: if any bullet, segment or summary still shows a raw
                  $ figure, the download is withheld until you reword it.
                </span>
              </span>
            </label>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onDownload("docx")}
                disabled={busy !== null || !gate.ok}
                title={gate.ok ? undefined : "Resolve the items under “Fix before exporting” first"}
                className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busy === "docx" ? "Building…" : "Download .docx"}
              </button>
              <button
                type="button"
                onClick={() => onDownload("pdf")}
                disabled={busy !== null || !gate.ok}
                title={gate.ok ? undefined : "Resolve the items under “Fix before exporting” first"}
                className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busy === "pdf" ? "Building…" : "Download .pdf"}
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-600">Downloads keep your display name but omit your personal email, phone, city and profile links.</p>
            {status && (
              <p role="status" className="mt-2 text-xs text-slate-600">
                {status}
              </p>
            )}
            {pdfPrompt && (
              <div
                role="alertdialog"
                data-testid="pdf-unicode-warning"
                className="mt-3 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-950"
              >
                <p className="font-semibold">
                  This PDF would print{" "}
                  {pdfPrompt.characters.map((c) => `“${c}”`).join(" ")} as “?”
                </p>
                <p className="mt-1">{pdfPrompt.message}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPdfPrompt(null);
                      void onDownload("docx");
                    }}
                    className="rounded-md bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
                  >
                    Download .docx instead (recommended)
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDownload("pdf", true)}
                    className="rounded-md border border-red-400 bg-white px-3 py-1.5 font-semibold text-red-900 hover:bg-red-100"
                  >
                    Download PDF with “?” replacements
                  </button>
                  <button
                    type="button"
                    onClick={() => setPdfPrompt(null)}
                    className="rounded-md px-3 py-1.5 text-red-900 underline"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          {!gate.ok && (
            <div className="rounded-xl border border-red-200 bg-white p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-red-900">Fix before exporting</h2>
              <p className="mt-1 text-[11px] text-slate-600">
                Drafts stay editable. These items are withheld from .docx and .pdf until you resolve
                them yourself — nothing is rewritten for you.
              </p>
              <ul className="mt-2 space-y-1.5" data-testid="preflight-issues">
                {gate.issues.map((i, n) => (
                  <li
                    key={`${i.code}-${n}`}
                    data-preflight-code={i.code}
                    className="rounded bg-red-50 px-2 py-1.5 text-[11px] text-red-950"
                  >
                    <span className="font-mono text-[10px] font-semibold">{i.code}</span> {i.message}
                    {focusTargetId(i) && (
                      <button
                        type="button"
                        onClick={() => goTo(i)}
                        className="ml-2 underline"
                      >
                        Go to field
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {gate.ok && serverIssues.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-white p-4 text-[11px] text-red-950 shadow-sm">
              The server withheld the export: {serverIssues.map((i) => i.message).join(" ")}
            </div>
          )}

          {/* What a parser reads, one line per role */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <h2 className="text-sm font-semibold">What an ATS parser reads (plain text)</h2>
            <ol className="mt-2 space-y-2 text-xs text-slate-800">
              {resume.workExperience.map((e) => {
                const built = buildScopeHeader(e.scopeHeader, roleTrackFor(resume, e), {
                  mask: isRoleMasked(e, maskCurrent),
                });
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

          <TailorPanel resume={resume} setResume={setResume} maskCurrent={maskCurrent} />
        </section>

        {/* ------------------------------ live paper ------------------------------ */}
        <section className="overflow-auto">
          <div className="origin-top-left shadow-lg ring-1 ring-slate-300">
            <Template resume={withoutContactChannels(effective)} />
          </div>
        </section>
      </div>
    </main>
  );
}

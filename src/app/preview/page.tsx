"use client";

import React, { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import {
  ATS_SAFE_FONTS,
  TEMPLATE_IDS,
  type ResumeData,
  type TemplateId,
} from "../../lib/schema/resumeSchema";
import { applyEffectiveMasks, isCurrentRole, isRoleMasked } from "../../lib/resume/mask";
import { buildScopeHeader } from "../../lib/resume/scopeHeader";
import { buildPerformanceSnapshot } from "../../lib/resume/performanceSnapshot";
import { buildResumeBlocks, roleTrackFor } from "../../lib/export/resumeBlocks";
import { preflightResume, type PreflightIssue } from "../../lib/export/preflight";
import { createBlankResume, isDemoProfile } from "../../lib/resume/profile";
import { makeSampleResume } from "../../lib/sample/sampleResume";
import { TEMPLATE_COMPONENTS } from "../../components/templates";
import { TailorPanel } from "../../components/editor/TailorPanel";
import { Tab4AtsAuditExport } from "../../components/editor/Tab4AtsAuditExport";
import { Tab5LinkedInSync } from "../../components/editor/Tab5LinkedInSync";
import { Tab6StarInterviewPrep } from "../../components/editor/Tab6StarInterviewPrep";
import { PivotRecommendation } from "../../components/editor/PivotRecommendation";
import type { TargetCompanyProfile } from "../../lib/target/schema";
import { Tab1MyProfileEditor } from "../../components/editor/Tab1MyProfileEditor";
import { PaperPreview } from "../../components/editor/PaperPreview";
import { ThemeToggle } from "../../components/editor/ThemeToggle";
import {
  SHOW_TAB_EVENT,
  WORKSPACE_TABS,
  isWorkspaceTabKey,
  showWorkspaceTab,
  type WorkspaceTabKey,
} from "../../components/editor/workspaceTabs";

const TEMPLATE_BLURB: Record<TemplateId, string> = {
  ClassicExecutive: "Centered, ruled headings",
  ModernTech: "Left-aligned, skills up top",
  CorporateStandard: "Conservative chronological",
  HybridPivot: "Summary + skills first",
};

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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="min-w-0 flex-1 basis-64 text-2xl font-bold">ATS-Proof Resume &amp; GTM Career Builder</h1>
        <ThemeToggle />
      </div>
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

/** One tab's content. Inactive panes stay mounted (hidden) so their state and DOM ids survive. */
function TabPane({ tab, active, children }: { tab: WorkspaceTabKey; active: boolean; children: ReactNode }) {
  return (
    <div
      role="tabpanel"
      id={`workspace-pane-${tab}`}
      aria-labelledby={`workspace-tab-${tab}`}
      data-workspace-pane={tab}
      hidden={!active}
      className="min-w-0 space-y-4"
    >
      {children}
    </div>
  );
}

function Workspace({ initial, onReset }: { initial: ResumeData; onReset: () => void }) {
  const [resume, setResume] = useState<ResumeData>(initial);
  // Analyzed target (Tab 2) is shared with Tab 4 (keyword coverage), Tab 5 (LinkedIn prioritization) and Tab 6 (interview question framing).
  const [targetProfile, setTargetProfile] = useState<TargetCompanyProfile | null>(null);

  // Layout state only: which editor tab is showing and which live-preview mode is selected.
  const [activeTab, setActiveTab] = useState<WorkspaceTabKey>("profile");
  const [previewMode, setPreviewMode] = useState<"visual" | "text">("visual");

  // Global "Mask Raw Dollar Quotas" for current roles. It only ADDS masking on top of each
  // role's own flag (set in the editor) — unchecking it never clears a per-role mask.
  const [maskCurrent, setMaskCurrent] = useState(false);

  // Jump-to-Fix links (Tabs 4-6) ask for the owning tab; flushSync so the field exists, visible, before focus.
  useEffect(() => {
    const onShow = (e: Event) => {
      const key = (e as CustomEvent<unknown>).detail;
      if (isWorkspaceTabKey(key)) flushSync(() => setActiveTab(key));
    };
    window.addEventListener(SHOW_TAB_EVENT, onShow);
    return () => window.removeEventListener(SHOW_TAB_EVENT, onShow);
  }, []);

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

  function goTo(issue: PreflightIssue) {
    const id = focusTargetId(issue);
    // Every preflight target lives in the My Profile tab: show it before scrolling and focusing.
    showWorkspaceTab("tab-1-panel");
    const el = id ? document.getElementById(id) : null;
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    el?.focus();
  }

  function onTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = WORKSPACE_TABS.length - 1;
    const next =
      e.key === "ArrowRight" ? (index + 1) % WORKSPACE_TABS.length
      : e.key === "ArrowLeft" ? (index + last) % WORKSPACE_TABS.length
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : null;
    if (next === null) return;
    e.preventDefault();
    const key = WORKSPACE_TABS[next].key;
    setActiveTab(key);
    document.getElementById(`workspace-tab-${key}`)?.focus();
  }

  return (
    <main className="mx-auto w-full max-w-[1800px] px-4 py-6 sm:px-6 lg:px-8">
      <header className="mb-4" data-testid="workspace-header">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-72">
            <h1 className="text-xl font-bold">Scope &amp; Attainment Header — live preview</h1>
            <p className="text-sm text-slate-600">
              The same formatter drives this preview, the four templates, and both exporters.
            </p>
          </div>
          <ThemeToggle />
        </div>
        {demo && (
          <div
            role="alert"
            data-testid="demo-banner"
            className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-300 bg-violet-50 px-3 py-2 text-xs text-violet-950"
          >
            <span className="min-w-0">
              <strong>Fictional demo.</strong> Alex Morgan is invented. Exporting is disabled and
              this data is never used as your evidence.
            </span>
            <button
              type="button"
              onClick={onReset}
              className="shrink-0 whitespace-nowrap rounded-md bg-violet-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-violet-800"
            >
              Discard demo &amp; start my profile
            </button>
          </div>
        )}
      </header>

      {/* Desktop: workspace (wider, left) + sticky live preview (right). Stacks to one column below 82rem
          — the two minimum widths (680px + 520px), the 2rem gap and the page gutters need 1296px. */}
      <div
        data-testid="workspace-grid"
        className="grid grid-cols-1 gap-6 split:grid split:grid-cols-[minmax(680px,1.25fr)_minmax(520px,1fr)] split:items-start split:gap-8"
      >
        {/* ------------------------- workspace: tab bar + active tab ------------------------- */}
        <section aria-label="Workspace" data-testid="workspace-column" className="min-w-0 space-y-4">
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
                    className="min-w-0 break-words rounded bg-red-50 px-2 py-1.5 text-[11px] text-red-950"
                  >
                    <span className="font-mono text-[10px] font-semibold">{i.code}</span> {i.message}
                    {focusTargetId(i) && (
                      <button
                        type="button"
                        onClick={() => goTo(i)}
                        className="ml-2 whitespace-nowrap underline"
                      >
                        Go to field
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div
            role="tablist"
            aria-label="Resume workspace tabs"
            data-testid="workspace-tabs"
            className="sticky top-0 z-20 -mx-1 flex flex-wrap gap-1 border-b border-slate-300 bg-slate-100 px-1 py-2"
          >
            {WORKSPACE_TABS.map((t, i) => {
              const selected = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  id={`workspace-tab-${t.key}`}
                  aria-selected={selected}
                  aria-controls={`workspace-pane-${t.key}`}
                  tabIndex={selected ? 0 : -1}
                  data-workspace-tab={t.key}
                  onClick={() => setActiveTab(t.key)}
                  onKeyDown={(e) => onTabKeyDown(e, i)}
                  className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1.5 text-xs font-semibold ${
                    selected
                      ? "border-slate-900 bg-slate-900 text-white shadow-sm"
                      : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] ${
                      selected ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700"
                    }`}
                  >
                    {t.number}
                  </span>
                  {t.label}
                </button>
              );
            })}
          </div>

          {/* ---------------------------- Tab 1: My Profile ---------------------------- */}
          <TabPane tab="profile" active={activeTab === "profile"}>
            <details id="tab-1-panel" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" open>
              <summary className="cursor-pointer text-sm font-semibold">Tab 1 — My Profile editor</summary>
              <div className="mt-3">
                <Tab1MyProfileEditor value={resume} onChange={setResume} targetProfile={targetProfile} />
              </div>
            </details>
          </TabPane>

          {/* ------------------- Tab 2: Target job & company, approval diff ------------------- */}
          <TabPane tab="target" active={activeTab === "target"}>
            <TailorPanel
              resume={resume}
              setResume={setResume}
              maskCurrent={maskCurrent}
              targetProfile={targetProfile}
              onTargetProfile={setTargetProfile}
            />
          </TabPane>

          {/* ------------------------- Tab 3: Design & template ------------------------- */}
          <TabPane tab="design" active={activeTab === "design"}>
            <details id="tab-3-panel" data-testid="tab3" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" open>
              <summary className="cursor-pointer text-sm font-bold">Tab 3 — Design &amp; template</summary>
              <div className="mt-3">
                <PivotRecommendation
                  resume={resume}
                  context="design"
                  className="mb-3"
                  onUseHybridPivot={() => setTemplateSettings({ templateId: "HybridPivot" })}
                />
                <h2 className="text-sm font-semibold">Template</h2>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {TEMPLATE_IDS.map((id) => {
                    const active = resume.templateSettings.templateId === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setTemplateSettings({ templateId: id })}
                        aria-pressed={active}
                        className={`min-w-0 rounded-lg border px-3 py-2 text-left text-xs ${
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
                    className="mt-1 w-full min-w-0 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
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
                    className="mt-0.5 h-4 w-4 shrink-0"
                  />
                  <span className="min-w-0">
                    <strong>Mask Raw Dollar Quotas</strong> (all current roles)
                    <span className="block text-amber-900/80">
                      Shows percentages and a deal-size band (e.g. $75K–$150K ACV) instead of raw
                      quota, closed, pipeline and ARR dollars. Applies to the preview, .docx and .pdf. Roles you masked individually in the editor stay masked when this is off. Your
                      bullets are never rewritten: if any bullet, segment or summary still shows a raw
                      $ figure, the download is withheld until you reword it.
                    </span>
                  </span>
                </label>

                <p className="mt-3 text-[11px] text-slate-600">
                  Run the real-file ATS audit and download your .docx / .pdf in the{" "}
                  <strong>ATS Audit &amp; Export</strong> tab (Tab 4).
                </p>
              </div>
            </details>
          </TabPane>

          {/* ------------------------ Tab 4: ATS audit & export ------------------------ */}
          <TabPane tab="export" active={activeTab === "export"}>
            <Tab4AtsAuditExport
              resume={resume}
              maskCurrent={maskCurrent}
              targetProfile={targetProfile}
              gate={gate}
            />
          </TabPane>

          {/* LinkedIn copy lives only in Tab 5 state: it is never part of ResumeData or the downloads. */}
          <TabPane tab="linkedin" active={activeTab === "linkedin"}>
            <Tab5LinkedInSync resume={resume} maskCurrent={maskCurrent} targetProfile={targetProfile} />
          </TabPane>

          {/* Private STAR prep: reads interview notes + unmasked numbers; never feeds the resume, downloads or LinkedIn. */}
          <TabPane tab="interview" active={activeTab === "interview"}>
            <Tab6StarInterviewPrep resume={resume} targetProfile={targetProfile} />
          </TabPane>
        </section>

        {/* ---------------- sticky live preview (stays visible while forms scroll) ---------------- */}
        <aside
          aria-label="Live preview"
          data-testid="preview-column"
          className="min-w-0 split:sticky split:top-6 split:max-h-[calc(100vh-3rem)] split:overflow-y-auto"
        >
          <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Live preview</h2>
              <div
                role="tablist"
                aria-label="Preview mode"
                className="flex flex-wrap overflow-hidden rounded-md border border-slate-300 text-[11px]"
              >
                {(
                  [
                    ["visual", "Visual preview"],
                    ["text", "What an ATS parser reads (plain text)"],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={previewMode === mode}
                    data-preview-mode={mode}
                    onClick={() => setPreviewMode(mode)}
                    className={`px-2.5 py-1 text-left font-semibold ${
                      previewMode === mode ? "bg-slate-900 text-white" : "bg-white text-slate-800 hover:bg-slate-50"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {previewMode === "visual" ? (
              <PaperPreview>
                <Template resume={effective} />
              </PaperPreview>
            ) : (
              /* What a parser reads, one line per role */
              <div data-testid="ats-plain-text">
                <h3 className="text-sm font-semibold">What an ATS parser reads (plain text)</h3>
                {effective.includePerformanceSnapshot && (
                  <div className="mt-2 space-y-1 rounded border border-slate-200 bg-slate-50 p-2 text-xs text-slate-800">
                    {buildPerformanceSnapshot(effective).map((line, idx) => (
                      <p
                        key={`${line.label}-${idx}`}
                        className="break-words font-mono text-[11px] leading-snug"
                        data-snapshot-readout=""
                      >
                        {line.text}
                      </p>
                    ))}
                  </div>
                )}
                <ol className="mt-2 space-y-2 text-xs text-slate-800">
                  {resume.workExperience.map((e) => {
                    const built = buildScopeHeader(e.scopeHeader, roleTrackFor(resume, e), {
                      mask: isRoleMasked(e, maskCurrent),
                    });
                    return (
                      <li key={e.id} className="min-w-0">
                        <span className="font-semibold">
                          {e.roleTitle} | {e.company}
                        </span>
                        <p className="mt-0.5 break-words font-mono text-[11px] leading-snug" data-readout="">
                          {built.text || "— no scope data entered; nothing is rendered —"}
                        </p>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
          </div>

          {warnings.length > 0 && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-white p-4 shadow-sm">
              <h2 className="text-sm font-semibold">Review before sending</h2>
              <ul className="mt-2 space-y-1.5" data-testid="warnings">
                {warnings.map((w, i) => (
                  <li
                    key={`${w.code}-${i}`}
                    className={`min-w-0 break-words rounded px-2 py-1.5 text-[11px] ${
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
        </aside>
      </div>
    </main>
  );
}

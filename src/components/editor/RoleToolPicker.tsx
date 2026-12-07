"use client";

import React, { useMemo, useState } from "react";
import type { RoleTrack, WorkExperienceEntry } from "../../lib/schema/resumeSchema";
import { ROLE_TRACK_META } from "../../lib/resume/roleTracks";
import { addCustomRoleTool, selectedToolsOf, toggleRoleTool } from "../../lib/resume/roleTools";
import {
  MAX_TOOL_NAME_LENGTH,
  findCatalogTool,
  groupedCatalog,
  presetToolsFor,
  searchTools,
} from "../../lib/resume/toolCatalog";

/**
 * Per-role tool picker for EVERY scorecard track. Two preset chip groups are visible immediately on
 * the role card (no accordion): "Highly expected for <track>" and "Nice-to-have & modern stack"
 * (ROLE_TRACK_TOOL_PRESETS, at least 10 tools each), then an instant search and a "Browse all tools"
 * drawer grouped by the seven catalog categories, and a "+ Add custom tool" box for anything not in
 * the catalog. A selection is
 * verified evidence for THIS role only (tailoring Gate 1, Skills sync, LinkedIn, STAR prep) and is
 * never rendered in the Scope & Attainment Header.
 */

export interface RoleToolPickerProps {
  entry: WorkExperienceEntry;
  /** The role's own scorecard track (roleTrackOverride ?? target track). */
  track: RoleTrack;
  /** Functional update so concurrent edits never overwrite each other. */
  onChange: (updater: (entry: WorkExperienceEntry) => WorkExperienceEntry) => void;
}

const chipBase = "shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium transition";
const chipOn = "border-slate-900 bg-slate-900 text-white";
const chipOff = "border-slate-300 bg-white text-slate-700 hover:border-slate-400 hover:bg-slate-100";

export function RoleToolPicker({ entry, track, onChange }: RoleToolPickerProps) {
  const [query, setQuery] = useState("");
  const [browseOpen, setBrowseOpen] = useState(false);
  const [custom, setCustom] = useState("");
  const [error, setError] = useState("");

  const selected = useMemo(() => selectedToolsOf(entry.scopeHeader, track), [entry.scopeHeader, track]);
  const selectedKeys = useMemo(() => new Set(selected.map((t) => t.toLowerCase())), [selected]);
  const presets = useMemo(() => presetToolsFor(track), [track]);
  const searching = query.trim().length > 0;
  const groups = useMemo(() => groupedCatalog(searching ? searchTools(query) : undefined), [query, searching]);
  const id = entry.id;
  const toggle = (tool: string) => {
    setError("");
    onChange((e) => toggleRoleTool(e, track, tool));
  };

  const addCustom = () => {
    const outcome = addCustomRoleTool(entry, track, custom);
    if (!outcome.ok) {
      setError(outcome.reason);
      return;
    }
    setError("");
    setCustom("");
    onChange((e) => {
      const next = addCustomRoleTool(e, track, custom);
      return next.ok ? next.entry : e;
    });
  };

  // A plain render function (not a component) so a chip keeps keyboard focus after it toggles.
  const renderChip = (tool: string) => {
    const active = selectedKeys.has(tool.toLowerCase());
    return (
      <button
        key={tool}
        type="button"
        aria-pressed={active}
        onClick={() => toggle(tool)}
        className={`${chipBase} ${active ? chipOn : chipOff}`}
      >
        {tool}
      </button>
    );
  };

  return (
    <div className="mt-4 space-y-3 border-t border-slate-200 pt-3" data-testid={`role-tools-${id}`}>
      <div>
        <span className="block text-xs font-semibold text-slate-800">Tools you used in this role</span>
        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
          Pick only tools you really used here. Each one is verified for this role only, so tailoring, Skills
          sync and LinkedIn never move it to another employer. Tools stay out of the Scope &amp; Attainment Header.
        </p>
      </div>

      <div className="min-w-0">
        <span className="block text-[11px] font-medium text-slate-600">Selected for this role</span>
        <div className="mt-1 flex min-w-0 flex-wrap gap-1.5" data-testid={`role-tools-selected-${id}`}>
          {selected.length === 0 ? (
            <span className="text-[11px] text-slate-500">No tools selected yet.</span>
          ) : (
            selected.map((tool) => (
              <span
                key={tool}
                title={findCatalogTool(tool) ? undefined : "Custom tool"}
                className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border py-1 pl-2.5 pr-1.5 text-[11px] font-medium ${chipOn}`}
              >
                {tool}
                <button
                  type="button"
                  aria-label={`Remove ${tool}`}
                  onClick={() => toggle(tool)}
                  className="shrink-0 whitespace-nowrap rounded-full px-1 leading-none text-slate-300 hover:bg-slate-700 hover:text-white"
                >
                  ×
                </button>
              </span>
            ))
          )}
        </div>
      </div>

      <div className="min-w-0">
        <span className="block text-[11px] font-medium text-slate-600">
          Highly expected for {ROLE_TRACK_META[track].shortLabel}
        </span>
        <div className="mt-1 flex min-w-0 flex-wrap gap-1.5" data-testid={`role-tools-expected-${id}`}>
          {presets.expected.map((t) => renderChip(t.name))}
        </div>
      </div>

      <div className="min-w-0">
        <span className="block text-[11px] font-medium text-slate-600">Nice-to-have &amp; modern stack</span>
        <div className="mt-1 flex min-w-0 flex-wrap gap-1.5" data-testid={`role-tools-nice-${id}`}>
          {presets.niceToHave.map((t) => renderChip(t.name))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          id={`role-tool-search-${id}`}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search all GTM and AI tools"
          placeholder="Search tools, for example Clay, Slack or Gong"
          className="min-w-0 flex-1 basis-56 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
        />
        <button
          type="button"
          aria-expanded={browseOpen}
          aria-controls={`role-tools-drawer-${id}`}
          onClick={() => setBrowseOpen((v) => !v)}
          className="shrink-0 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
        >
          {browseOpen ? "Hide all tools" : "Browse all tools"}
        </button>
      </div>

      {(browseOpen || searching) && (
        <div
          id={`role-tools-drawer-${id}`}
          data-testid={`role-tools-drawer-${id}`}
          className="max-h-72 min-w-0 space-y-3 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-3"
        >
          {groups.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              No catalog tool matches &ldquo;{query.trim()}&rdquo;. Use Add custom tool below to list it anyway.
            </p>
          ) : (
            groups.map((g) => (
              <div key={g.id} className="min-w-0">
                <span className="block text-[11px] font-semibold text-slate-700">{g.label}</span>
                <div className="mt-1 flex min-w-0 flex-wrap gap-1.5">
                  {g.tools.map((t) => renderChip(t.name))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input
          id={`role-custom-tool-${id}`}
          type="text"
          value={custom}
          onChange={(e) => {
            setCustom(e.target.value);
            setError("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addCustom();
            }
          }}
          aria-label="Custom tool name"
          aria-describedby={error ? `role-custom-tool-error-${id}` : undefined}
          placeholder={`A tool that is not in the catalog (up to ${MAX_TOOL_NAME_LENGTH} characters)`}
          className="min-w-0 flex-1 basis-56 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
        />
        <button
          type="button"
          onClick={addCustom}
          className="shrink-0 whitespace-nowrap rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
        >
          + Add custom tool
        </button>
      </div>
      {error && (
        <p id={`role-custom-tool-error-${id}`} role="alert" className="text-[11px] font-medium text-rose-700">
          {error}
        </p>
      )}
    </div>
  );
}

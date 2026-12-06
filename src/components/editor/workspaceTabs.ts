/**
 * Workspace tab registry (layout only — no resume logic).
 *
 * The six editor tabs stay mounted at all times (inactive ones are hidden, not unmounted) so
 * generated LinkedIn copy, STAR scripts, tailoring comparisons and audit results survive tab
 * switches. Jump-to-Fix links call showWorkspaceTab() so the owning tab is visible before focus.
 */
export const WORKSPACE_TABS = [
  { key: "profile", number: 1, label: "My Profile", panelId: "tab-1-panel" },
  { key: "target", number: 2, label: "Target Job", panelId: "tab-2-panel" },
  { key: "design", number: 3, label: "Design", panelId: "tab-3-panel" },
  { key: "export", number: 4, label: "ATS Audit & Export", panelId: "tab-4-panel" },
  { key: "linkedin", number: 5, label: "LinkedIn Sync", panelId: "tab-5-panel" },
  { key: "interview", number: 6, label: "STAR Prep", panelId: "tab-6-panel" },
] as const;

export type WorkspaceTabKey = (typeof WORKSPACE_TABS)[number]["key"];

export const SHOW_TAB_EVENT = "resume-workspace:show-tab";

export function tabKeyForPanelId(panelId: string): WorkspaceTabKey | null {
  return WORKSPACE_TABS.find((t) => t.panelId === panelId)?.key ?? null;
}

export function isWorkspaceTabKey(value: unknown): value is WorkspaceTabKey {
  return WORKSPACE_TABS.some((t) => t.key === value);
}

/** Ask the workspace shell to show the tab that owns `panelId` (no-op outside the browser). */
export function showWorkspaceTab(panelId: string): void {
  if (typeof window === "undefined") return;
  const key = tabKeyForPanelId(panelId);
  if (key) window.dispatchEvent(new CustomEvent(SHOW_TAB_EVENT, { detail: key }));
}

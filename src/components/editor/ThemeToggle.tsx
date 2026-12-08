"use client";

import React, { useEffect, useState } from "react";
import {
  THEME_STORAGE_KEY,
  applyTheme,
  readStoredTheme,
  themeOfRoot,
  toggledTheme,
  writeStoredTheme,
  type Theme,
} from "../../lib/ui/theme";

/**
 * Dark mode switch for the workspace chrome. The class on <html> is set before first paint by
 * THEME_INIT_SCRIPT; this component starts as "light" (what the server rendered), then reads the
 * real class after mount, so hydration never mismatches. The visible resume paper is unaffected:
 * it stays a white sheet in both themes.
 */
export function ThemeToggle({ className = "" }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>("light");

  useEffect(() => {
    const root = document.documentElement;
    setTheme(themeOfRoot(root));
    // Another tab changed the saved choice, or the OS flipped while no choice is saved.
    const onStorage = (e: StorageEvent) => {
      if (e.key !== THEME_STORAGE_KEY) return;
      const next = readStoredTheme(window.localStorage) ?? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
      applyTheme(root, next);
      setTheme(next);
    };
    const media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    const onMedia = (e: MediaQueryListEvent) => {
      if (readStoredTheme(window.localStorage)) return;
      const next: Theme = e.matches ? "dark" : "light";
      applyTheme(root, next);
      setTheme(next);
    };
    window.addEventListener("storage", onStorage);
    media?.addEventListener?.("change", onMedia);
    return () => {
      window.removeEventListener("storage", onStorage);
      media?.removeEventListener?.("change", onMedia);
    };
  }, []);

  const dark = theme === "dark";

  return (
    <button
      type="button"
      data-testid="theme-toggle"
      data-theme-state={theme}
      aria-pressed={dark}
      title={dark ? "Switch to light mode" : "Switch to dark mode"}
      onClick={() => {
        const next = toggledTheme(themeOfRoot(document.documentElement));
        applyTheme(document.documentElement, next);
        writeStoredTheme(window.localStorage, next);
        setTheme(next);
      }}
      className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-sm hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 ${className}`}
    >
      <span aria-hidden="true" className="text-sm leading-none">
        {dark ? "☾" : "☀"}
      </span>
      <span>Dark mode</span>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full border border-slate-400 ${dark ? "bg-slate-300" : "bg-slate-200"}`}
      >
        <span
          className={`absolute left-0.5 h-3 w-3 rounded-full bg-slate-900 transition-transform ${dark ? "translate-x-3" : "translate-x-0"}`}
        />
      </span>
    </button>
  );
}

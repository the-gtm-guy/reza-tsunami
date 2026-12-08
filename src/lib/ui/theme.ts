/**
 * Workspace Light / Dark theme: pure helpers shared by the toggle, the pre-hydration script and the
 * tests. Presentation only - ResumeData, the templates and both exporters never see the theme, and
 * the resume paper stays a white sheet in dark mode (see `.light-scope` in globals.css).
 *
 * Contract: a class (`dark`) on <html>, the choice in localStorage under "reza-theme"
 * ("light" | "dark"), and on a first visit the OS `prefers-color-scheme`.
 */

export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "reza-theme";
export const DARK_CLASS = "dark";

/** Anything other than the two known values is ignored (never trusted, never thrown on). */
export function parseStoredTheme(raw: unknown): Theme | null {
  return raw === "light" || raw === "dark" ? raw : null;
}

/** A saved choice always wins; otherwise follow the OS; otherwise light. */
export function resolveInitialTheme(stored: unknown, prefersDark: boolean): Theme {
  return parseStoredTheme(stored) ?? (prefersDark ? "dark" : "light");
}

export function toggledTheme(theme: Theme): Theme {
  return theme === "dark" ? "light" : "dark";
}

interface ClassListLike {
  add(token: string): void;
  remove(token: string): void;
  contains(token: string): boolean;
}
interface RootLike {
  classList: ClassListLike;
  style?: { colorScheme?: string };
}
interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** Toggles the `dark` class on <html> (and the native `color-scheme`, so form controls follow). */
export function applyTheme(root: RootLike, theme: Theme): void {
  if (theme === "dark") root.classList.add(DARK_CLASS);
  else root.classList.remove(DARK_CLASS);
  if (root.style) root.style.colorScheme = theme;
}

export function themeOfRoot(root: Pick<RootLike, "classList">): Theme {
  return root.classList.contains(DARK_CLASS) ? "dark" : "light";
}

/** localStorage can throw (private mode, blocked storage): reading falls back, writing is best-effort. */
export function readStoredTheme(storage: Pick<StorageLike, "getItem"> | null | undefined): Theme | null {
  try {
    return parseStoredTheme(storage?.getItem(THEME_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeStoredTheme(storage: Pick<StorageLike, "setItem"> | null | undefined, theme: Theme): boolean {
  try {
    storage?.setItem(THEME_STORAGE_KEY, theme);
    return !!storage;
  } catch {
    return false;
  }
}

/**
 * Runs in <head> before first paint (inline, no dependencies) so a dark-mode visitor never sees a
 * white flash and React hydrates against the final class. It only touches <html>'s class and
 * `color-scheme`; the toggle component re-reads the class after mount, so server and client markup
 * match (<html suppressHydrationWarning> covers the class the script adds).
 */
export const THEME_INIT_SCRIPT = `(function(){try{var d=document.documentElement,t=null;try{t=window.localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY
)})}catch(e){}if(t!=="light"&&t!=="dark"){t=window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}if(t==="dark"){d.classList.add("dark")}else{d.classList.remove("dark")}d.style.colorScheme=t}catch(e){}})();`;

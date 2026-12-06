/**
 * File-name helpers shared by the export routes and the real-bytes ATS audit.
 *
 * Two styles exist on purpose:
 *  - legacy  `Alex_Morgan_Resume`                (default; unchanged for existing callers)
 *  - ats     `Alex-Morgan-Account-Executive-Resume`  (opt-in via options.filenameStyle === "ats":
 *            FirstName-LastName-TargetRole-Resume, ASCII only, no spaces, hyphen separated)
 */

/** ASCII fold: strips diacritics and maps letters that do not decompose (ł ø đ ß æ). */
export function foldToAscii(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[łŁ]/g, (c) => (c === "ł" ? "l" : "L"))
    .replace(/[øØ]/g, (c) => (c === "ø" ? "o" : "O"))
    .replace(/[đĐ]/g, (c) => (c === "đ" ? "d" : "D"))
    .replace(/ß/g, "ss")
    .replace(/[æÆ]/g, (c) => (c === "æ" ? "ae" : "AE"));
}

/** ASCII file name from the candidate name (legacy style, without the `_Resume` suffix). */
export function fileBaseFor(fullName: string): string {
  return foldToAscii(fullName).replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "Resume";
}

const GENERATIONAL_SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv", "v"]);
const MAX_ROLE_WORDS = 6;
const MAX_ROLE_CHARS = 40;

const words = (s: string) =>
  foldToAscii(s)
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
/** Name tokens split on whitespace only, so a hyphenated surname ("Lukasiewicz-Nguyen") stays one token. */
const nameTokens = (s: string) =>
  foldToAscii(s)
    .split(/\s+/)
    .map((t) => t.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, ""))
    .filter(Boolean);
const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);

/**
 * `FirstName-LastName-TargetRole-Resume` (no extension). Middle names/initials and generational
 * suffixes are dropped; the role is optional; every segment is ASCII alphanumeric.
 */
export function atsFileBase(fullName: string, targetRole = ""): string {
  const parts = nameTokens(fullName);
  while (parts.length > 1 && GENERATIONAL_SUFFIXES.has(parts[parts.length - 1].toLowerCase())) parts.pop();
  const name = parts.length > 1 ? [parts[0], parts[parts.length - 1]] : parts;

  let role = words(targetRole).slice(0, MAX_ROLE_WORDS);
  while (role.join("-").length > MAX_ROLE_CHARS && role.length > 1) role.pop();
  role = role.map(cap).filter((w) => w.length <= MAX_ROLE_CHARS);

  return [...name.map(cap), ...role, "Resume"].join("-");
}

export function atsFilename(fullName: string, targetRole: string, ext: "docx" | "pdf"): string {
  return `${atsFileBase(fullName, targetRole)}.${ext}`;
}

/** A clean, ATS-friendly download name: ASCII, hyphen separated, ends in -Resume.<ext>. */
export const CLEAN_FILENAME_RE = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*-Resume\.(?:docx|pdf)$/;

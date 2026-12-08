/**
 * Pre-export content preflight — the hard gate in front of BOTH .docx and .pdf generation.
 *
 * The advisory Commercial Guardrail scanner only produces tips. This module decides whether the
 * text that would actually leave the app is releasable. It never rewrites anything: the user's
 * private source (bullets, segment text, notes) is left exactly as typed, and every problem is
 * reported with the role and field to fix. Unfinished work stays editable as a draft in the UI;
 * it simply cannot be downloaded until the user resolves it.
 *
 * Blocks (purpose "export"):
 *   DEMO_PROFILE          fictional demo fixture (or an example.com contact) is not a candidate
 *   DATES_UNCONFIRMED     auto-filled 01/2024 – Present defaults the user never confirmed
 *   UNRESOLVED_PLACEHOLDER  a "[YOUR PIPELINE $]"-style [...] scaffold in outgoing text
 *   STAR_NARRATIVE        Situation/Task storytelling in a resume bullet, even when tagged XYZ/CAR
 *   MASK_DOLLAR_LEAK      a raw dollar/quota figure in the outgoing text of a masked role
 *                         (header, segment, bullets) or anywhere in the document while masking
 *                         is active — whether masking comes from the global current-role toggle
 *                         or from a role's own "Mask Raw Dollar Quotas" flag
 *
 * Purpose "tailor" applies only the evidence gates (demo + unconfirmed dates), so AI tailoring
 * cannot treat fixtures or defaults as facts. Scaffold/STAR/mask checks are output gates.
 */
import type { ResumeData, WorkExperienceEntry } from "../schema/resumeSchema";
import { buildScopeHeader, findRawDollarFigures, roleCustomAcvBand, stripDealSizeBands } from "../resume/scopeHeader.ts";
import { buildPerformanceSnapshot } from "../resume/performanceSnapshot.ts";
import { findMoneyFigures } from "../resume/moneyFigures.ts";
import { findStarNarrative, findUnresolvedPlaceholders } from "../resume/bulletChecks.ts";
import { MAX_BULLET_WORDS, countBulletWords } from "../resume/bulletLength.ts";
import { isDemoProfile } from "../resume/profile.ts";
import { isRoleMasked } from "../resume/mask.ts";
import { roleTrackFor } from "./resumeBlocks.ts";

export type PreflightPurpose = "export" | "tailor";

export type PreflightCode =
  | "DEMO_PROFILE"
  | "DATES_UNCONFIRMED"
  | "UNRESOLVED_PLACEHOLDER"
  | "STAR_NARRATIVE"
  | "MASK_DOLLAR_LEAK"
  | "BULLET_TOO_LONG";

export interface PreflightIssue {
  code: PreflightCode;
  /** Every preflight issue blocks; the field exists so callers can add advisory tiers later. */
  severity: "block";
  roleId?: string;
  roleLabel?: string;
  /** Path into ResumeData, e.g. "workExperience[0].bullets[1].finalBullet". */
  field: string;
  bulletIndex?: number;
  message: string;
  /** The offending text (a placeholder, an opener, or a money figure). */
  snippet?: string;
}

export interface PreflightOptions {
  purpose?: PreflightPurpose;
  /** Global "Mask Raw Dollar Quotas" for every CURRENT role (see isRoleMasked). */
  maskCurrentRoles?: boolean;
}

export interface PreflightResult {
  ok: boolean;
  issues: PreflightIssue[];
}

function roleLabelOf(e: WorkExperienceEntry): string {
  return `${e.roleTitle.trim() || "Untitled role"} @ ${e.company.trim() || "company"}`;
}

function quote(s: string, max = 70): string {
  const t = s.trim().replace(/\s+/g, " ");
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function preflightResume(resume: ResumeData, options: PreflightOptions = {}): PreflightResult {
  const purpose = options.purpose ?? "export";
  const issues: PreflightIssue[] = [];

  // ---- Evidence gates (export AND tailoring) -------------------------------------------------
  if (isDemoProfile(resume)) {
    issues.push({
      code: "DEMO_PROFILE",
      severity: "block",
      field: "profileSource",
      message:
        purpose === "export"
          ? "This is the fictional demo profile (or uses an example.com contact). Start a real profile before exporting."
          : "This is the fictional demo profile. Demo data is never used as candidate evidence — start a real profile first.",
    });
  }
  resume.workExperience.forEach((e, i) => {
    if (e.datesConfirmed === false) {
      issues.push({
        code: "DATES_UNCONFIRMED",
        severity: "block",
        roleId: e.id,
        roleLabel: roleLabelOf(e),
        field: `workExperience[${i}].startDate`,
        message: `Confirm the dates for ${roleLabelOf(e)} (${e.startDate} – ${e.endDate}). New roles start with placeholder dates that are not treated as real employment history.`,
        snippet: `${e.startDate} – ${e.endDate}`,
      });
    }
  });
  if (purpose === "tailor") return { ok: issues.length === 0, issues };

  // ---- Output gates (export only) --------------------------------------------------------------
  const anyMasked = resume.workExperience.some((e) => isRoleMasked(e, options.maskCurrentRoles));

  resume.workExperience.forEach((e, i) => {
    const roleId = e.id;
    const roleLabel = roleLabelOf(e);
    const base = `workExperience[${i}]`;
    const masked = isRoleMasked(e, options.maskCurrentRoles);
    // Deal-size bands are the masked FORM of a figure ("$75K–$150K ACV"), not a leak.
    const band = roleCustomAcvBand(e.scopeHeader, roleTrackFor(resume, e));
    const raw = (t: string) => findRawDollarFigures(t, band);
    const header = buildScopeHeader(e.scopeHeader, roleTrackFor(resume, e), { mask: masked });

    for (const [name, value] of [
      ["roleTitle", e.roleTitle],
      ["company", e.company],
      ["location", e.location],
    ] as const) {
      for (const ph of findUnresolvedPlaceholders(value)) {
        issues.push({
          code: "UNRESOLVED_PLACEHOLDER",
          severity: "block",
          roleId,
          roleLabel,
          field: `${base}.${name}`,
          message: `${roleLabel}: the ${name} still contains the unfinished placeholder ${ph}. Replace or remove it before exporting.`,
          snippet: ph,
        });
      }
    }

    // Scaffolds in the header text (free-text segment, persona, KPI summary …)
    for (const ph of findUnresolvedPlaceholders(header.text)) {
      issues.push({
        code: "UNRESOLVED_PLACEHOLDER",
        severity: "block",
        roleId,
        roleLabel,
        field: `${base}.scopeHeader`,
        message: `${roleLabel}: the Scope & Attainment Header still contains the unfinished placeholder ${ph}. Replace it with your own verified figure or remove it.`,
        snippet: ph,
      });
    }

    // Masked role: the header, the segment/persona text and every bullet must be dollar-free.
    if (masked) {
      const explained = new Set<string>();
      for (const [name, value] of [
        ["segmentOrTerritory", e.scopeHeader.segmentOrTerritory],
        ["targetPersona", e.scopeHeader.targetPersona],
      ] as const) {
        for (const fig of raw(value)) {
          explained.add(fig);
          issues.push({
            code: "MASK_DOLLAR_LEAK",
            severity: "block",
            roleId,
            roleLabel,
            field: `${base}.scopeHeader.${name}`,
            message: `${roleLabel}: Mask Raw Dollar Quotas is on, but "${quote(value)}" shows ${fig}. Mask cannot rewrite free text — reword it (for example with a percentage or a deal-size band) or turn masking off for this role.`,
            snippet: fig,
          });
        }
      }
      const vetted = header.trusted.reduce((t, frag) => t.split(frag).join(" "), header.text);
      for (const fig of raw(vetted)) {
        if (explained.has(fig)) continue;
        issues.push({
          code: "MASK_DOLLAR_LEAK",
          severity: "block",
          roleId,
          roleLabel,
          field: `${base}.scopeHeader`,
          message: `${roleLabel}: the masked Scope & Attainment Header still shows ${fig}.`,
          snippet: fig,
        });
      }
      for (const [name, value, strict] of [
        ["roleTitle", e.roleTitle, true],
        // Names and places can legitimately look like amounts ("3M", "Suite 10001"): base layer only.
        ["company", e.company, false],
        ["location", e.location, false],
      ] as const) {
        for (const fig of strict ? raw(value) : findMoneyFigures(stripDealSizeBands(value, band))) {
          issues.push({
            code: "MASK_DOLLAR_LEAK",
            severity: "block",
            roleId,
            roleLabel,
            field: `${base}.${name}`,
            message: `${roleLabel}: Mask Raw Dollar Quotas is on, but the ${name} shows ${fig}.`,
            snippet: fig,
          });
        }
      }
    }

    e.bullets.forEach((b, j) => {
      const text = b.finalBullet.trim();
      if (!text) return;
      const field = `${base}.bullets[${j}].finalBullet`;
      if (countBulletWords(text) > MAX_BULLET_WORDS) {
        issues.push({code:"BULLET_TOO_LONG", severity:"block", roleId,roleLabel,field,bulletIndex:j,
          message:`${roleLabel}, bullet ${j+1}: shorten to ${MAX_BULLET_WORDS} words before exporting.`});
      }

      for (const ph of findUnresolvedPlaceholders(text)) {
        issues.push({
          code: "UNRESOLVED_PLACEHOLDER",
          severity: "block",
          roleId,
          roleLabel,
          field,
          bulletIndex: j,
          message: `${roleLabel}, bullet ${j + 1} still contains the unfinished placeholder ${ph}. It stays editable as a draft, but cannot be exported until you replace it with your own verified figure or delete the bullet.`,
          snippet: ph,
        });
      }

      const star = findStarNarrative(text);
      if (star) {
        issues.push({
          code: "STAR_NARRATIVE",
          severity: "block",
          roleId,
          roleLabel,
          field,
          bulletIndex: j,
          message: `${roleLabel}, bullet ${j + 1} opens like a STAR story ("${star}"), even though it is tagged ${b.framework}. Resume bullets lead with the outcome; move the situation/task story to your Step 9 interview notes.`,
          snippet: star,
        });
      }

      if (masked) {
        for (const fig of raw(text)) {
          issues.push({
            code: "MASK_DOLLAR_LEAK",
            severity: "block",
            roleId,
            roleLabel,
            field,
            bulletIndex: j,
            message: `${roleLabel}, bullet ${j + 1} shows ${fig} while Mask Raw Dollar Quotas is on ("${quote(text)}"). Your original is untouched — rewrite the bullet with percentages or bands, or turn masking off for this role.`,
            snippet: fig,
          });
        }
      }
    });
  });

  // ---- Document-level text -----------------------------------------------------------------------
  // "strict" = fail-closed money check; "basic" = only unambiguous money (names/addresses can
  // legitimately contain digits such as a ZIP code); false = placeholders only (phone, URLs, email).
  type MoneyMode = "strict" | "basic" | false;
  const snapshotLines = buildPerformanceSnapshot(resume, {
    maskCurrentRoles: options.maskCurrentRoles,
  });
  const docFields: Array<[string, string, MoneyMode]> = [
    ["targetHeadline", resume.targetHeadline, "strict"],
    ["executiveSummary", resume.executiveSummary, "strict"],
    ...snapshotLines.map((l, idx): [string, string, MoneyMode] => [
      `performanceSnapshot[${idx}]`,
      l.text,
      "strict",
    ]),
    ["contact.fullName", resume.contact.fullName, "basic"],
    ["contact.email", resume.contact.email, false],
    ["contact.phone", resume.contact.phone, false],
    ["contact.cityState", resume.contact.cityState, "basic"],
    ["contact.linkedinUrl", resume.contact.linkedinUrl, false],
    ["contact.portfolioUrl", resume.contact.portfolioUrl, false],
    ["skills", resume.skills.join(", "), "strict"],
    ...resume.certifications.map((c, i): [string, string, MoneyMode] => [`certifications[${i}]`, c, "strict"]),
    ...resume.education.flatMap((ed, i): Array<[string, string, MoneyMode]> => [
      [`education[${i}].institution`, ed.institution, "basic"],
      [`education[${i}].degree`, ed.degree, "strict"],
      [`education[${i}].honorsOrNotes`, ed.honorsOrNotes, "strict"],
    ]),
    // Unmasked roles' titles/companies/locations are document text while any mask is active.
    ...resume.workExperience.flatMap((e, i): Array<[string, string, MoneyMode]> =>
      isRoleMasked(e, options.maskCurrentRoles)
        ? []
        : [
            [`workExperience[${i}].roleTitle`, e.roleTitle, "strict"],
            [`workExperience[${i}].company`, e.company, "basic"],
            [`workExperience[${i}].location`, e.location, "basic"],
          ]
    ),
  ];
  for (const [field, text, money] of docFields) {
    if (!text) continue;
    // Roles' own placeholder checks ran above; avoid reporting the same span twice.
    if (!field.startsWith("workExperience[")) {
      for (const ph of findUnresolvedPlaceholders(text)) {
        issues.push({
          code: "UNRESOLVED_PLACEHOLDER",
          severity: "block",
          field,
          message: `${field} still contains the unfinished placeholder ${ph}. Replace or remove it before exporting.`,
          snippet: ph,
        });
      }
    }
    if (anyMasked && money) {
      const figs = money === "strict" ? findRawDollarFigures(text) : findMoneyFigures(stripDealSizeBands(text));
      for (const fig of figs) {
        issues.push({
          code: "MASK_DOLLAR_LEAK",
          severity: "block",
          field,
          message: `Mask Raw Dollar Quotas is active for at least one role, but ${field} shows ${fig}. The whole outgoing document must be dollar-free while masking is on.`,
          snippet: fig,
        });
      }
    }
  }

  return { ok: issues.length === 0, issues };
}

/** One-line summary, e.g. for an API error string. */
export function summarizePreflight(issues: PreflightIssue[]): string {
  const counts = new Map<PreflightCode, number>();
  for (const i of issues) counts.set(i.code, (counts.get(i.code) ?? 0) + 1);
  return [...counts].map(([code, n]) => `${code} ×${n}`).join(", ");
}

/** Tailoring gate: evidence-only checks (no fixtures, no unconfirmed default dates). */
export function preflightForTailoring(resume: ResumeData): PreflightResult {
  return preflightResume(resume, { purpose: "tailor" });
}

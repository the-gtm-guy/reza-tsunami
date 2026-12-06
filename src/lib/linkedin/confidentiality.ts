/**
 * Fail-closed post-generation confidentiality scan for public LinkedIn copy.
 *
 * Effective masking follows the PR #1 additive rule: a role is masked when its own
 * "Mask Raw Dollar Quotas" flag is on OR (the global current-role toggle is on AND it is a current
 * role). When ANY role is masked, the document-level public fields (Headline, About, Pinned
 * Skills) must be dollar-free, and every masked role's Experience entry must be dollar-free.
 * Unmasked roles' entries are exempt (the same rule the export preflight applies).
 *
 * The generator is built not to emit raw figures; this scan is the independent backstop. It never
 * invents a replacement number: an offending line / sentence / highlight is WITHHELD and reported
 * with the exact snippet. Allowed masked forms — percentages, ranks, and the standard deal-size
 * bands ($25K/$75K/$150K/$300K/$500K/$1M edges, or the role's own custom band) — pass.
 */
import type { ResumeData } from "../schema/resumeSchema.ts";
import { findRawDollarFigures } from "../resume/scopeHeader.ts";
import { findMoneyFigures } from "../resume/moneyFigures.ts";
import { isRoleMasked } from "../resume/mask.ts";
import { roleTrackFor } from "../export/resumeBlocks.ts";
import type { LinkedInDraft, LinkedInNotice } from "./types.ts";
import { aboutShape, experienceCopyText, type GenerateContext } from "./generate.ts";

type Band = { minUsd: number; maxUsd: number } | null;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Raw money figures in public text. Company names and locations are checked with the base
 * (unambiguous money) layer only — "3M" or "Suite 10001" is a name, not a quota — and everything
 * else with the fail-closed layer. Mirrors the export preflight's field rules.
 */
export function publicLeaks(text: string, resume: ResumeData, band: Band = null): string[] {
  if (!text) return [];
  const names = [...new Set(resume.workExperience.flatMap((e) => [e.company.trim(), e.location.trim()]).filter((s) => s.length > 1))]
    .sort((a, b) => b.length - a.length);
  let rest = text;
  const out: string[] = [];
  for (const n of names) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc(n)}(?![\\p{L}\\p{N}])`, "gu");
    if (re.test(rest)) {
      out.push(...findMoneyFigures(n));
      rest = rest.replace(re, " ");
    }
  }
  out.push(...findRawDollarFigures(rest, band));
  return [...new Set(out)];
}

export interface ScanResult {
  draft: LinkedInDraft;
  withheld: LinkedInNotice[];
}

export function scanPublicCopy(
  input: LinkedInDraft,
  resume: ResumeData,
  maskCurrentRoles: boolean,
  context: GenerateContext
): ScanResult {
  const withheld: LinkedInNotice[] = [];
  const anyMasked = resume.workExperience.some((e) => isRoleMasked(e, maskCurrentRoles));
  const draft: LinkedInDraft = structuredClone(input);
  const block = (field: string, figure: string, what: string, roleId?: string) =>
    withheld.push({
      code: "PUBLIC_COPY_WITHHELD",
      severity: "block",
      field,
      roleId,
      snippet: figure,
      message: `Confidentiality Mode: ${what} showed ${figure}, so it was withheld from your LinkedIn copy. Nothing was rewritten or invented — reword the source in Tab 1 (percentages or a deal-size band) to include it.`,
    });

  if (anyMasked) {
    const h = publicLeaks(draft.headline.text, resume);
    if (h.length) {
      block("headline", h[0], "the Headline");
      draft.headline = { ...draft.headline, text: "", length: 0 };
    }
    const lines = draft.about.text.split("\n");
    const keptLines = lines.filter((line) => {
      const f = publicLeaks(line, resume);
      if (f.length) block("about", f[0], `an About line ("${line.slice(0, 60)}${line.length > 60 ? "…" : ""}")`);
      return f.length === 0;
    });
    if (keptLines.length !== lines.length) {
      const text = keptLines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/\n+Proof points:\s*(?=\n\n|$)/, "").trim();
      const terms = context.terms;
      draft.about = aboutShape(text, terms, new Set(context.gaps.map((g) => g.toLowerCase())));
    }
    draft.pinnedSkills = draft.pinnedSkills.filter((s) => {
      const f = publicLeaks(s.skill, resume);
      if (f.length) block("pinnedSkills", f[0], `the pinned skill "${s.skill}"`);
      return f.length === 0;
    });
  }

  draft.experience = draft.experience.map((x) => {
    const role = resume.workExperience.find((e) => e.id === x.roleId);
    if (!role || !isRoleMasked(role, maskCurrentRoles)) return x;
    const band = roleTrackFor(resume, role) === "ACCOUNT_EXECUTIVE" ? role.scopeHeader.ae.acvBand : null;
    const label = `${role.roleTitle} @ ${role.company}`;
    const sentences = x.opening.split(/(?<=\.)\s+/);
    const opening = sentences
      .filter((s) => {
        const f = publicLeaks(s, resume, band);
        if (f.length) block("experience.opening", f[0], `${label}'s opening`, role.id);
        return f.length === 0;
      })
      .join(" ");
    const highlights = x.highlights.filter((hl) => {
      const f = publicLeaks(hl.text, resume, band);
      if (f.length) block("experience.highlights", f[0], `a ${label} highlight`, role.id);
      return f.length === 0;
    });
    let toolsLine = x.toolsLine;
    const t = publicLeaks(toolsLine, resume, band);
    if (t.length) {
      block("experience.toolsLine", t[0], `${label}'s tools line`, role.id);
      toolsLine = "";
    }
    const next = { ...x, opening, highlights, toolsLine };
    return { ...next, copyText: experienceCopyText(next) };
  });

  return { draft: { ...draft, notices: [...draft.notices, ...withheld] }, withheld };
}

/** Every public string of a draft, labelled — used by the parity auditor and the tests. */
export function publicSurfaces(draft: LinkedInDraft): Array<{ field: string; roleId?: string; text: string }> {
  return [
    { field: "headline", text: draft.headline.text },
    { field: "about", text: draft.about.text },
    { field: "pinnedSkills", text: draft.pinnedSkills.map((s) => s.skill).join(" · ") },
    ...draft.experience.map((x) => ({ field: "experience", roleId: x.roleId, text: x.copyText })),
  ];
}

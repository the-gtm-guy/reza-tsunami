/**
 * Target keyword coverage + anti-stuffing against the REAL extracted text.
 *
 * Job-description terms are never candidate evidence: a term that is missing is a skill GAP to
 * be added only if it is true — this module only reads text, it never proposes or inserts any.
 */
import type { TargetKeyword } from "../target/schema";
import type { KeywordAudit, KeywordCoverageDetail } from "./types";
import { squash } from "./extract.ts";

/** More than this many identical occurrences of one keyword form reads as keyword stuffing. */
export const STUFFING_THRESHOLD = 5;

export interface AuditTarget {
  atsPlatform: string;
  recommendedFormat: "DOCX" | "PDF_OR_DOCX";
  targetJobTitle: string;
  tiers: { tier1: TargetKeyword[]; tier2: TargetKeyword[]; tier3: TargetKeyword[] };
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whole-word occurrences. Terms are case-insensitive; acronyms are case-sensitive. */
export function countForm(text: string, form: string, caseSensitive: boolean): number {
  const f = squash(form);
  if (!f) return 0;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc(f).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, caseSensitive ? "gu" : "giu");
  return (squash(text).match(re) ?? []).length;
}

export function emptyKeywordAudit(): KeywordAudit {
  return { present: false, tiers: [], matched: [], missing: [], stuffed: [], highlightTier1: [] };
}

export function auditKeywords(target: AuditTarget | null, docxText: string, pdfText: string): KeywordAudit {
  if (!target) return emptyKeywordAudit();
  const matched: KeywordCoverageDetail[] = [];
  const missing: KeywordCoverageDetail[] = [];
  const stuffed = new Map<string, number>();
  const highlight = new Set<string>();
  const tiers: KeywordAudit["tiers"] = [];

  for (const tier of [1, 2, 3] as const) {
    const list = target.tiers[`tier${tier}` as "tier1" | "tier2" | "tier3"];
    let m = 0;
    let p = 0;
    let x = 0;
    for (const k of list) {
      const termD = countForm(docxText, k.term, false);
      const termP = countForm(pdfText, k.term, false);
      const acrD = k.acronym ? countForm(docxText, k.acronym, true) : 0;
      const acrP = k.acronym ? countForm(pdfText, k.acronym, true) : 0;
      const inDocx = termD + acrD > 0;
      const inPdf = termP + acrP > 0;
      const occurrences = Math.max(termD + acrD, termP + acrP);
      // A pair is "complete" only when BOTH forms appear; the audit is conservative: the weaker format decides.
      const termAll = Math.min(termD, termP) > 0;
      const acrAll = k.acronym ? Math.min(acrD, acrP) > 0 : true;
      const any = inDocx && inPdf;
      const state: KeywordCoverageDetail["state"] = !any ? "missing" : termAll && acrAll ? "matched" : "partial";
      const detail: KeywordCoverageDetail = {
        tier, term: k.term, acronym: k.acronym, inDocx, inPdf, state, occurrences,
      };
      if (state === "missing") {
        x++;
        missing.push(detail);
      } else {
        if (state === "matched") m++;
        else p++;
        matched.push(detail);
        if (tier === 1) {
          if (Math.min(termD, termP) > 0) highlight.add(k.term);
          if (k.acronym && Math.min(acrD, acrP) > 0) highlight.add(k.acronym);
        }
      }
      for (const [form, n] of [
        [k.term, Math.max(termD, termP)],
        [k.acronym, Math.max(acrD, acrP)],
      ] as const) {
        if (form && n > STUFFING_THRESHOLD) stuffed.set(form, Math.max(n, stuffed.get(form) ?? 0));
      }
    }
    const total = list.length;
    tiers.push({
      tier, total, matched: m, partial: p, missing: x,
      // Partial pairs count as covered (one form present); the finding text asks for the other form only if true.
      coveragePct: total === 0 ? 100 : Math.round(((m + p) / total) * 100),
    });
  }
  return {
    present: true,
    tiers,
    matched,
    missing,
    stuffed: [...stuffed].map(([form, count]) => ({ form, count })).sort((a, b) => b.count - a.count),
    highlightTier1: [...highlight].sort((a, b) => b.length - a.length),
  };
}

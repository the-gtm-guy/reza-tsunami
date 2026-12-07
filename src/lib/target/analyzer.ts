import {
  AE_METHODOLOGIES,
  AE_TOOLS,
  CS_SCALABLE_SYSTEMS,
  CS_TOOLS,
  SDR_STACK_TAGS,
} from "../schema/resumeSchema.ts";
import type { TargetJobInput } from "../tailor/contract.ts";
import { TOOL_NAMES, catalogMentionSpans, countToolMentions, findCatalogTool } from "../resume/toolCatalog.ts";
import { detectAtsPlatform } from "./atsDetect.ts";
import {
  TargetCompanyProfileSchema,
  type CompanyIndicators,
  type FetchStatusEntry,
  type TargetCompanyProfile,
  type TargetKeyword,
  type TargetKeywordCategory,
} from "./schema.ts";

// ---------------------------------------------------------------------------
// Curated Full-Term <-> Acronym Pairs & Taxonomies
// ---------------------------------------------------------------------------

interface TermSpec {
  term: string;
  acronym: string;
  defaultTier: 1 | 2 | 3;
  category: TargetKeywordCategory;
  aliases?: readonly string[];
  /** A shared-catalog tool: counted with the context-guarded detector (aliases included). */
  catalog?: boolean;
}

const TERM_SPECS: readonly TermSpec[] = [
  // Paired full-term + acronym metrics, concepts, certifications, platforms
  { term: "Customer Relationship Management", acronym: "CRM", defaultTier: 1, category: "hard_skill" },
  { term: "Annual Recurring Revenue", acronym: "ARR", defaultTier: 1, category: "hard_skill" },
  { term: "Net Revenue Retention", acronym: "NRR", defaultTier: 1, category: "hard_skill", aliases: ["Net Dollar Retention", "NDR"] },
  { term: "Gross Revenue Retention", acronym: "GRR", defaultTier: 1, category: "hard_skill", aliases: ["Gross Dollar Retention", "GDR"] },
  { term: "Annual Contract Value", acronym: "ACV", defaultTier: 1, category: "hard_skill" },
  { term: "Sales Qualified Opportunity", acronym: "SQO", defaultTier: 1, category: "hard_skill", aliases: ["Sales Qualified Opportunities", "SQOs"] },
  { term: "Quarterly Business Review", acronym: "QBR", defaultTier: 2, category: "competency", aliases: ["Quarterly Business Reviews", "QBRs"] },
  { term: "Executive Business Review", acronym: "EBR", defaultTier: 2, category: "competency", aliases: ["Executive Business Reviews", "EBRs"] },
  { term: "Time to First Value", acronym: "TTFV", defaultTier: 2, category: "competency" },
  { term: "Service Level Agreement", acronym: "SLA", defaultTier: 1, category: "hard_skill", aliases: ["Service Level Agreements", "SLAs"] },
  { term: "Go-to-Market", acronym: "GTM", defaultTier: 3, category: "domain" },
  { term: "Software as a Service", acronym: "SaaS", defaultTier: 3, category: "domain" },
  { term: "Business-to-Business", acronym: "B2B", defaultTier: 3, category: "domain", aliases: ["Business to Business"] },
  { term: "Product-Led Growth", acronym: "PLG", defaultTier: 3, category: "domain" },
  { term: "Account-Based Marketing", acronym: "ABM", defaultTier: 2, category: "competency" },
  { term: "Ideal Customer Profile", acronym: "ICP", defaultTier: 2, category: "competency" },
  { term: "Key Performance Indicator", acronym: "KPI", defaultTier: 2, category: "competency", aliases: ["Key Performance Indicators", "KPIs"] },
  { term: "Return on Investment", acronym: "ROI", defaultTier: 2, category: "competency" },
  { term: "Revenue Operations", acronym: "RevOps", defaultTier: 1, category: "hard_skill" },
  { term: "Enterprise Resource Planning", acronym: "ERP", defaultTier: 1, category: "hard_skill" },
  { term: "Monthly Recurring Revenue", acronym: "MRR", defaultTier: 1, category: "hard_skill" },
  { term: "Customer Acquisition Cost", acronym: "CAC", defaultTier: 2, category: "hard_skill" },
  { term: "Customer Lifetime Value", acronym: "LTV", defaultTier: 2, category: "hard_skill", aliases: ["Lifetime Value"] },
  { term: "Request for Proposal", acronym: "RFP", defaultTier: 2, category: "competency", aliases: ["RFPs"] },
  { term: "Master Services Agreement", acronym: "MSA", defaultTier: 2, category: "hard_skill" },
  { term: "Statement of Work", acronym: "SOW", defaultTier: 2, category: "hard_skill" },
  { term: "Application Programming Interface", acronym: "API", defaultTier: 1, category: "hard_skill", aliases: ["APIs"] },
  { term: "Amazon Web Services", acronym: "AWS", defaultTier: 1, category: "tool" },
  { term: "Google Cloud Platform", acronym: "GCP", defaultTier: 1, category: "tool" },
  { term: "Business Intelligence", acronym: "BI", defaultTier: 1, category: "hard_skill" },
  { term: "Extract, Transform, Load", acronym: "ETL", defaultTier: 1, category: "hard_skill" },
  { term: "Continuous Integration / Continuous Deployment", acronym: "CI/CD", defaultTier: 1, category: "hard_skill" },
  { term: "Structured Query Language", acronym: "SQL", defaultTier: 1, category: "hard_skill" },
  { term: "Search Engine Optimization", acronym: "SEO", defaultTier: 1, category: "hard_skill" },

  // Certifications (Tier 1 must-have when required)
  { term: "Project Management Professional", acronym: "PMP", defaultTier: 1, category: "certification" },
  { term: "Certified Public Accountant", acronym: "CPA", defaultTier: 1, category: "certification" },
  { term: "Certified Information Systems Security Professional", acronym: "CISSP", defaultTier: 1, category: "certification" },
  { term: "Certified ScrumMaster", acronym: "CSM", defaultTier: 1, category: "certification" },
  { term: "AWS Solutions Architect", acronym: "AWS SAA", defaultTier: 1, category: "certification" },
  { term: "Salesforce Certified Administrator", acronym: "SCA", defaultTier: 1, category: "certification" },
  { term: "Six Sigma Black Belt", acronym: "LSSBB", defaultTier: 1, category: "certification" },

  // Tools & Methodologies (Tier 1). Catalog tools (src/lib/resume/toolCatalog.ts) are detected with
  // the shared context-aware matcher so ordinary words ("close deals", "the notion of", "make
  // progress") are never read as Close CRM / Notion / Make; the rest keep the original matching.
  ...[
    ...new Set([
      ...SDR_STACK_TAGS,
      ...AE_METHODOLOGIES,
      ...AE_TOOLS,
      ...CS_TOOLS,
      ...CS_SCALABLE_SYSTEMS,
      ...TOOL_NAMES,
      "Snowflake",
      "Python",
      "Excel",
      "dbt",
      "Pardot",
      "Zendesk",
      "Confluence",
      "Workato",
      "TypeScript",
      "React",
      "Next.js",
      "PostgreSQL",
      "Kubernetes",
      "Docker",
      "Terraform",
    ]),
  ].map(
    (name): TermSpec => ({
      term: findCatalogTool(name)?.name ?? name,
      acronym: "",
      defaultTier: 1,
      category: "tool",
      catalog: !!findCatalogTool(name),
    }),
  ),

  // Core Competencies (Tier 2)
  ...[
    "Pipeline Generation",
    "Executive Discovery",
    "Multi-Threading",
    "Forecasting",
    "Territory Planning",
    "Account Planning",
    "Renewal Management",
    "Expansion Selling",
    "Stakeholder Alignment",
    "Cross-Functional Collaboration",
    "Onboarding",
    "Playbook Development",
    "Process Optimization",
    "Negotiation",
    "Solution Selling",
    "Outbound Prospecting",
    "Churn Reduction",
    "Data Analysis",
    "Executive Presentations",
    "Customer Retention",
    "Deal Desk",
    "Sales Enablement",
    "Change Management",
    "Vendor Management",
    "Capacity Planning",
    "Cycle Time Reduction",
  ].map(
    (name): TermSpec => ({
      term: name,
      acronym: "",
      defaultTier: 2,
      category: "competency",
    }),
  ),

  // Domain / Vertical / Compliance Terminology (Tier 3)
  ...[
    "Enterprise",
    "Mid-Market",
    "SMB",
    "FinTech",
    "HealthTech",
    "Cybersecurity",
    "DevOps",
    "Cloud Infrastructure",
    "Supply Chain",
    "AI / Machine Learning",
    "SOC 2",
    "HIPAA",
    "GDPR",
    "FedRAMP",
    "ISO 27001",
    "Multi-Product",
    "Net-New Logos",
    "Land and Expand",
    "Channel Partnerships",
  ].map(
    (name): TermSpec => ({
      term: name,
      acronym: "",
      defaultTier: 3,
      category: "domain",
    }),
  ),
];

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function countWholePhrase(text: string, phrase: string, caseSensitive = false): number {
  const clean = phrase.trim();
  if (!clean) return 0;
  const re = new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRe(clean)}(?![\\p{L}\\p{N}])`,
    caseSensitive ? "gu" : "giu",
  );
  return Array.from(text.matchAll(re)).length;
}

/**
 * Whole-phrase count for a tool that is NOT in the shared catalog ("Excel", "Python"), ignoring
 * matches that are only a component of a longer confirmed catalog tool: "Excel" inside "Excel/SQL"
 * is part of that compound, not a separate requirement.
 */
function countOutsideCatalogSpans(text: string, phrase: string): number {
  const clean = phrase.trim();
  if (!clean) return 0;
  const spans = catalogMentionSpans(text);
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(clean)}(?![\\p{L}\\p{N}])`, "giu");
  let n = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index!, e = i + m[0].length;
    if (spans.some((s) => s.index <= i && e <= s.end && s.end - s.index > e - i)) continue;
    n++;
  }
  return n;
}

/**
 * Extracts exact target job title from JD header or intro lines.
 */
export function extractTargetJobTitle(jdText: string): string {
  const lines = jdText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines.slice(0, 12)) {
    const labeled = /^(?:job\s+title|role|position|title)\s*:\s*(.+)$/i.exec(line);
    if (labeled && labeled[1].trim().length <= 120) {
      return labeled[1].trim().replace(/[|–—-].*$/, "").trim();
    }
  }

  for (const line of lines.slice(0, 8)) {
    const hiring =
      /\b(?:seeking|hiring|looking\s+for)\s+(?:an?\s+)?([A-Z][A-Za-z0-9/&,\- ]{3,70}?)(?:\s+(?:to\s+join|who\s+will|with\s+\d|in\s+[A-Z]|for\s+our)|[.,!]|$)/.exec(
        line,
      );
    if (hiring) {
      const candidate = hiring[1].trim();
      if (candidate.split(/\s+/).length <= 8) return candidate;
    }
  }

  // First short title-like line at top of JD
  const titleHint =
    /\b(?:Account\s+Executive|AE|SDR|BDR|Sales\s+Development|Business\s+Development|Customer\s+Success|CSM|Account\s+Manager|Director|VP|Vice\s+President|Head\s+of|Manager|Lead|Senior|Staff|Principal|Engineer|Analyst|Specialist|Operations|Architect|Consultant|Strategist|Coordinator)\b/i;
  for (const line of lines.slice(0, 4)) {
    const clean = line.replace(/^#+\s*/, "").trim();
    if (
      clean.length >= 4 &&
      clean.length <= 90 &&
      clean.split(/\s+/).length <= 10 &&
      !/^(?:about\s+us|overview|responsibilities|requirements|qualifications|summary)/i.test(clean) &&
      titleHint.test(clean)
    ) {
      return clean.replace(/\s*\([^)]*\)\s*$/, "").trim();
    }
  }

  return "";
}

/**
 * Extracts inline parenthetical pairs like "Net Revenue Retention (NRR)" or
 * "ERP (Enterprise Resource Planning)" from the job description.
 */
function extractInlineAcronymPairs(text: string): Array<{ term: string; acronym: string }> {
  const pairs: Array<{ term: string; acronym: string }> = [];
  const seen = new Set<string>();

  // Pattern A: "Full Phrase (ACRONYM)"
  const fullThenAcronym = /\b([A-Z][A-Za-z-]+(?:\s+(?:of|to|and|for|as|a|the|[A-Z][A-Za-z-]+)){1,6})\s*\(([A-Z][A-Z0-9/&]{1,10})\)/g;
  for (const m of text.matchAll(fullThenAcronym)) {
    const term = m[1].trim();
    const acronym = m[2].trim();
    if (acronym.length < 2 || acronym.length > 10) continue;
    // Skip state abbreviations or generic labels like "(US)" "(Remote)"
    if (/^(?:US|UK|EU|CA|NY|TX|SF|EST|PST|UTC|REMOTE|HYBRID)$/.test(acronym)) continue;
    const key = acronym.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      pairs.push({ term, acronym });
    }
  }

  // Pattern B: "ACRONYM (Full Phrase)"
  const acronymThenFull = /\b([A-Z][A-Z0-9/&]{1,10})\s*\(([A-Z][A-Za-z-]+(?:\s+[A-Za-z-]+){1,6})\)/g;
  for (const m of text.matchAll(acronymThenFull)) {
    const acronym = m[1].trim();
    const term = m[2].trim();
    if (/^(?:US|UK|EU|CA|NY|TX|SF|EST|PST|UTC|OR|AND|THE|FOR)$/.test(acronym)) continue;
    const key = acronym.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      pairs.push({ term, acronym });
    }
  }

  return pairs;
}

function splitSectionsWithTierHint(jdText: string): Array<{ text: string; sectionTier: 1 | 2 | 3 }> {
  const lines = jdText.split(/\r?\n/);
  const blocks: Array<{ text: string; sectionTier: 1 | 2 | 3 }> = [];
  let currentTier: 1 | 2 | 3 = 2;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (
      /^(?:required(?:\s+skills|\s+tools|\s+qualifications)?|requirements|must[- ]haves?|minimum\s+qualifications|what\s+you\s+bring|qualifications)\s*:?$/i.test(
        trimmed,
      )
    ) {
      currentTier = 1;
      continue;
    }
    if (
      /^(?:preferred(?:\s+skills|\s+tools|\s+qualifications)?|nice[- ]to[- ]haves?|bonus(?:\s+points)?|plus|about\s+(?:us|the\s+company))\s*:?$/i.test(
        trimmed,
      )
    ) {
      currentTier = 3;
      continue;
    }
    if (
      /^(?:responsibilities|what\s+you(?:'ll|\s+will)\s+do|in\s+this\s+role|core\s+competencies|key\s+objectives|the\s+role)\s*:?$/i.test(
        trimmed,
      )
    ) {
      currentTier = 2;
      continue;
    }

    let lineTier = currentTier;
    if (/\b(?:required|must[- ]have|mandatory|essential|required\s+skills?)\b/i.test(trimmed)) {
      lineTier = 1;
    } else if (/\b(?:preferred|nice[- ]to[- ]have|bonus|a\s+plus)\b/i.test(trimmed)) {
      lineTier = 3;
    }

    blocks.push({ text: trimmed, sectionTier: lineTier });
  }

  return blocks;
}

/**
 * Extracts 3-tier prioritized keywords (full term + acronym where applicable).
 */
export function extractThreeTierKeywords(
  jdText: string,
  companyText: string,
  targetJobTitle: string,
): TargetKeyword[] {
  const combinedText = [jdText, companyText].filter(Boolean).join("\n");
  const blocks = splitSectionsWithTierHint(jdText);
  const byKey = new Map<string, TargetKeyword>();

  const upsert = (kw: TargetKeyword) => {
    const key = kw.term.toLowerCase();
    const acronymKey = kw.acronym ? kw.acronym.toLowerCase() : "";
    for (const [existingKey, existing] of byKey.entries()) {
      if (
        existingKey === key ||
        (acronymKey &&
          (existing.acronym.toLowerCase() === acronymKey || existingKey === acronymKey)) ||
        (existing.acronym && existing.acronym.toLowerCase() === key)
      ) {
        existing.tier = Math.min(existing.tier, kw.tier) as 1 | 2 | 3;
        existing.occurrences = Math.max(existing.occurrences, kw.occurrences);
        if (!existing.acronym && kw.acronym) existing.acronym = kw.acronym;
        return;
      }
    }
    byKey.set(key, { ...kw });
  };

  // 1. Exact target job title is always Tier 1
  if (targetJobTitle) {
    upsert({
      term: targetJobTitle,
      acronym: "",
      tier: 1,
      category: "role_title",
      occurrences: Math.max(1, countWholePhrase(jdText, targetJobTitle)),
    });
  }

  // 2. Inline parenthetical pairs found directly in JD
  for (const pair of extractInlineAcronymPairs(jdText)) {
    const inRequired = blocks.some(
      (b) =>
        b.sectionTier === 1 &&
        (countWholePhrase(b.text, pair.term) > 0 || countWholePhrase(b.text, pair.acronym, true) > 0),
    );
    const inPreferred = blocks.some(
      (b) =>
        b.sectionTier === 3 &&
        (countWholePhrase(b.text, pair.term) > 0 || countWholePhrase(b.text, pair.acronym, true) > 0),
    );
    const occurrences =
      countWholePhrase(jdText, pair.term) + countWholePhrase(jdText, pair.acronym, true);
    upsert({
      term: pair.term,
      acronym: pair.acronym,
      tier: inRequired ? 1 : inPreferred ? 3 : 1,
      category: "hard_skill",
      occurrences: Math.max(1, occurrences),
    });
  }

  // 3. Curated taxonomy matching with section-aware tier promotion/demotion
  for (const spec of TERM_SPECS) {
    const names = [spec.term, ...(spec.acronym ? [spec.acronym] : []), ...(spec.aliases ?? [])];
    // For short 2-3 char acronyms or ambiguous common words like "Outreach" / "Excel" / "SQL" / "BI",
    // match acronyms case-sensitively when <= 3 chars to avoid false positives.
    let totalCount = 0;
    let seenInTier1 = false;
    let seenInTier2 = false;
    let seenInTier3 = false;

    for (const name of names) {
      const shortAcronym = name === spec.acronym && name.length <= 4 && /^[A-Z0-9/&]+$/.test(name);
      // A name that resolves to a catalog tool ("SQL") is counted with the shared context-aware
      // matcher so "Excel/SQL" and "SQL/BI" never emit a standalone SQL. Other tool names that are
      // only a component of a longer catalog tool ("Excel" in "Excel/SQL") are suppressed too.
      const viaCatalog = spec.catalog || (name === spec.acronym && !!findCatalogTool(name));
      const countIn = (t: string) =>
        viaCatalog
          ? countToolMentions(t, name)
          : spec.category === "tool"
            ? countOutsideCatalogSpans(t, name)
            : countWholePhrase(t, name, shortAcronym);
      const c = countIn(combinedText);
      if (c === 0) continue;
      totalCount += c;
      for (const block of blocks) {
        if (countIn(block.text) > 0) {
          if (block.sectionTier === 1) seenInTier1 = true;
          else if (block.sectionTier === 2) seenInTier2 = true;
          else seenInTier3 = true;
        }
      }
    }

    if (totalCount === 0) continue;

    let tier: 1 | 2 | 3 = spec.defaultTier;
    if (seenInTier1) {
      tier = spec.category === "domain" ? 2 : 1;
    } else if (seenInTier3 && !seenInTier2 && spec.category !== "role_title") {
      tier = 3;
    } else if (spec.category === "competency") {
      tier = 2;
    } else if (spec.category === "domain") {
      tier = 3;
    }

    upsert({
      term: spec.term,
      acronym: spec.acronym,
      tier,
      category: spec.category,
      occurrences: totalCount,
    });
  }

  // 4. Extract explicit comma-separated Required / Preferred list items (e.g., "Required: AcmeFlow, Snowflake")
  for (const block of blocks) {
    const listMatch =
      /^(?:required(?:\s+skills|\s+tools)?|requirements|preferred(?:\s+skills|\s+tools)?|must[- ]haves?|tools|skills|certifications?)\s*:\s*(.+)$/i.exec(
        block.text,
      );
    if (!listMatch) continue;
    for (const rawItem of listMatch[1].split(/,|;|\s+and\s+/i)) {
      const item = rawItem.trim().replace(/\.$/, "");
      if (
        !item ||
        item.length > 60 ||
        item.split(/\s+/).length > 5 ||
        /\b(?:years?|experience|degree|excellent|strong\s+communication|ability\s+to|proven\s+track)\b/i.test(
          item,
        )
      ) {
        continue;
      }
      if (!/^(?:\.?[\p{L}])[\p{L}\p{N} +#./&-]*$/u.test(item)) continue;
      // An explicit list item is a whole value: resolve catalog aliases ("ChiliPiper", "Close",
      // "Sales Nav") to the canonical tool so variants never create duplicate keywords.
      const cat = findCatalogTool(item);
      upsert({
        term: cat?.name ?? item,
        acronym: "",
        tier: block.sectionTier,
        category: cat ? "tool" : block.sectionTier === 1 ? "hard_skill" : block.sectionTier === 3 ? "domain" : "competency",
        occurrences: Math.max(1, cat ? countToolMentions(jdText, cat.name) : countWholePhrase(jdText, item)),
      });
    }
  }

  return Array.from(byKey.values())
    .sort((a, b) => a.tier - b.tier || b.occurrences - a.occurrences || a.term.localeCompare(b.term))
    .slice(0, 100);
}

// ---------------------------------------------------------------------------
// Company Indicators Extraction
// ---------------------------------------------------------------------------

function extractCompanyName(
  companyText: string,
  jdText: string,
  companyUrl: string,
): string {
  const combined = `${companyText}\n${jdText}`;
  const aboutMatch = /\bAbout\s+([A-Z][A-Za-z0-9&.'-]{1,40}(?:\s+[A-Z][A-Za-z0-9&.'-]{1,30}){0,2})\b/.exec(
    combined,
  );
  if (aboutMatch && !/^(?:Us|The\s+Role|This\s+Role|The\s+Team|The\s+Company|You)$/i.test(aboutMatch[1].trim())) {
    return aboutMatch[1].trim();
  }

  const companyLine = /^(?:company|organization|employer)\s*:\s*(.+)$/im.exec(combined);
  if (companyLine) return companyLine[1].trim().slice(0, 80);

  if (companyUrl) {
    try {
      const host = new URL(companyUrl).hostname.replace(/^www\./i, "");
      const root = host.split(".")[0];
      if (root && root.length >= 2) {
        return root.charAt(0).toUpperCase() + root.slice(1);
      }
    } catch {
      // ignore invalid URL
    }
  }
  return "";
}

function extractMissionStatement(companyText: string, jdText: string): string {
  const sources = [companyText, jdText].filter(Boolean);
  for (const src of sources) {
    const labeled = /^(?:our\s+)?mission(?:\s+statement)?\s*:\s*(.+)$/im.exec(src);
    if (labeled && labeled[1].trim().length >= 15) {
      return labeled[1].trim().slice(0, 500);
    }
    const sentenceMatch =
      /([^.!?\n]*(?:\bour\s+mission\s+is\b|\bon\s+a\s+mission\s+to\b|\bwe\s+exist\s+to\b|\bour\s+purpose\s+is\b)[^.!?\n]*[.!?]?)/i.exec(
        src,
      );
    if (sentenceMatch && sentenceMatch[1].trim().length >= 20) {
      return sentenceMatch[1].trim().replace(/\s+/g, " ").slice(0, 500);
    }
  }
  // Fallback to first substantive line of company mission notes if supplied
  if (companyText.trim()) {
    const firstLine = companyText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length >= 25 && !/^(?:values|culture|problems|about)\s*:?$/i.test(l));
    if (firstLine) return firstLine.slice(0, 500);
  }
  return "";
}

function extractCulturalValues(companyText: string, jdText: string): string[] {
  const values: string[] = [];
  const seen = new Set<string>();
  const addValue = (v: string) => {
    const clean = v
      .trim()
      .replace(/^[-*•\d.)\s]+/, "")
      .replace(/\.$/, "")
      .trim();
    if (!clean || clean.length < 3 || clean.length > 100) return;
    const key = clean.toLowerCase();
    if (!seen.has(key) && values.length < 10) {
      seen.add(key);
      values.push(clean);
    }
  };

  for (const src of [companyText, jdText]) {
    if (!src) continue;
    const lines = src.split(/\r?\n/);
    let inValues = false;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) {
        if (inValues && values.length > 0) inValues = false;
        continue;
      }
      const inline = /^(?:our\s+|core\s+|company\s+)?(?:cultural\s+)?values\s*:\s*(.+)$/i.exec(line);
      if (inline) {
        for (const part of inline[1].split(/,|;|\|/)) addValue(part);
        continue;
      }
      if (/^(?:our\s+|core\s+|company\s+)?(?:cultural\s+)?values\s*:?$/i.test(line)) {
        inValues = true;
        continue;
      }
      if (inValues) {
        if (/^(?:about|mission|responsibilities|requirements|qualifications|benefits|perks|compensation)\b/i.test(line)) {
          inValues = false;
          continue;
        }
        // Extract bold/colon value title if present ("Customer Obsession: We put...")
        const titleOnly = /^[-*•\d.)\s]*([^:]{3,60}):\s+.+$/.exec(line);
        addValue(titleOnly ? titleOnly[1] : line);
      }
    }
  }

  // Fallback: detect well-known cultural value phrases mentioned explicitly
  if (values.length === 0) {
    const combined = `${companyText}\n${jdText}`;
    const knownValues = [
      "Customer Obsession",
      "Customer-Centric",
      "Ownership",
      "Extreme Ownership",
      "Transparency",
      "Bias for Action",
      "Radical Candor",
      "High Trust",
      "Continuous Learning",
      "Data-Driven",
      "Accountability",
      "Collaboration",
      "Integrity",
      "Diversity and Inclusion",
      "Accessibility",
      "Craftsmanship",
      "Speed and Rigor",
    ];
    for (const val of knownValues) {
      if (countWholePhrase(combined, val) > 0) addValue(val);
    }
  }

  return values;
}

function extractTopBusinessProblems(jdText: string, companyText: string): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();

  const addProblem = (raw: string) => {
    const clean = raw
      .trim()
      .replace(/^[-*•\d.)\s]+/, "")
      .replace(/\s+/g, " ")
      .trim();
    if (clean.length < 18 || clean.length > 260) return;
    // Skip boilerplate HR/legal/compensation lines
    if (
      /\b(?:equal opportunity|salary range|401\(k\)|medical|dental|vision|pto|unlimited vacation|years of experience|bachelor'?s degree)\b/i.test(
        clean,
      )
    ) {
      return;
    }
    const key = clean.toLowerCase().slice(0, 60);
    if (!seen.has(key) && problems.length < 3) {
      seen.add(key);
      problems.push(clean);
    }
  };

  const problemActionRe =
    /\b(?:solve|reduce|cut|eliminate|accelerate|scale|expand|grow|improve|build|turn\s+around|prevent\s+churn|shorten|increase|drive|close|launch|modernize|optimize|streamline|penetrate|capture|deliver)\b/i;

  for (const src of [jdText, companyText]) {
    if (!src) continue;
    const lines = src.split(/\r?\n/);
    let inProblemSection = false;

    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;

      if (
        /^(?:business\s+problems?|key\s+challenges?|problems?\s+you(?:'ll|\s+will)\s+solve|what\s+you(?:'ll|\s+will)\s+(?:do|solve|own|deliver)|key\s+objectives|in\s+this\s+role|responsibilities)\s*:?$/i.test(
          line,
        )
      ) {
        inProblemSection = true;
        continue;
      }
      if (
        /^(?:requirements|required|qualifications|nice[- ]to[- ]have|preferred|benefits|compensation|about\s+us)\s*:?$/i.test(
          line,
        )
      ) {
        inProblemSection = false;
        continue;
      }

      if (inProblemSection && (/^[-*•\d.)]/.test(line) || problemActionRe.test(line))) {
        if (problemActionRe.test(line)) {
          addProblem(line);
        }
      }
    }
  }

  // Fallback pass across any bullet/sentence with problem-solving action verbs
  if (problems.length < 3) {
    for (const raw of `${jdText}\n${companyText}`.split(/\r?\n/)) {
      const line = raw.trim();
      if (/^[-*•]/.test(line) && problemActionRe.test(line)) {
        addProblem(line);
      }
      if (problems.length === 3) break;
    }
  }

  return problems.slice(0, 3);
}

function classifyToneProfile(jdText: string, companyText: string): string {
  const combined = `${jdText}\n${companyText}`.toLowerCase();
  const scores = {
    executiveMetrics: (
      combined.match(/\b(?:quota|arr|acv|nrr|grr|pipeline|roi|forecast|revenue|board|c-suite|cro|vp|metrics|attainment)\b/g) ??
      []
    ).length,
    startupBuilder: (
      combined.match(/\b(?:0\s*to\s*1|zero\s+to\s+one|fast-paced|scrappy|builder|ambiguity|founding|velocity|seed|series\s+[ab]|ownership)\b/g) ??
      []
    ).length,
    customerConsultative: (
      combined.match(/\b(?:customer\s+obsession|consultative|trusted\s+advisor|retention|adoption|onboarding|empathy|partnership|outcomes)\b/g) ??
      []
    ).length,
    technicalAnalytical: (
      combined.match(/\b(?:architecture|api|sql|python|data|distributed|latency|throughput|engineering|technical|automation|platform)\b/g) ??
      []
    ).length,
  };

  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [topKey, topScore] = ranked[0];
  if (topScore === 0) return "Professional & Outcomes-Focused";

  switch (topKey) {
    case "executiveMetrics":
      return scores.startupBuilder >= 2
        ? "Metrics-Driven & High-Velocity Commercial"
        : "Metrics-Driven & Executive Commercial";
    case "startupBuilder":
      return "High-Velocity Builder / Startup";
    case "customerConsultative":
      return "Consultative & Customer-Centric";
    case "technicalAnalytical":
      return "Technical & Analytical";
    default:
      return "Professional & Outcomes-Focused";
  }
}

export interface AnalyzeTargetInput {
  jobDescriptionText: string;
  jobPostingUrl?: string;
  companyUrl?: string;
  companyMissionNotes?: string;
  fetchedCompanyText?: string;
  fetchNotes?: FetchStatusEntry[];
}

/**
 * Deterministic, zero-API-key Target Role & Company Intelligence Engine.
 * Produces a validated Zod v3 `TargetCompanyProfile`.
 */
export function analyzeTargetCompany(input: AnalyzeTargetInput): TargetCompanyProfile {
  const jdText = input.jobDescriptionText.trim();
  const companyText = [input.companyMissionNotes ?? "", input.fetchedCompanyText ?? ""]
    .map((s) => s.trim())
    .filter(Boolean)
    .join("\n\n");

  const ats = detectAtsPlatform(input.jobPostingUrl);
  const targetJobTitle = extractTargetJobTitle(jdText);
  const keywords = extractThreeTierKeywords(jdText, companyText, targetJobTitle);

  const companyIndicators: CompanyIndicators = {
    companyName: extractCompanyName(companyText, jdText, input.companyUrl ?? ""),
    missionStatement: extractMissionStatement(companyText, jdText),
    culturalValues: extractCulturalValues(companyText, jdText),
    topBusinessProblems: extractTopBusinessProblems(jdText, companyText),
    toneProfile: classifyToneProfile(jdText, companyText),
  };

  return TargetCompanyProfileSchema.parse({
    schemaVersion: "2026.2",
    atsPlatform: ats.atsPlatform,
    recommendedFormat: ats.recommendedFormat,
    formatRationale: ats.formatRationale,
    targetJobTitle,
    keywords,
    tiers: {
      tier1: keywords.filter((k) => k.tier === 1),
      tier2: keywords.filter((k) => k.tier === 2),
      tier3: keywords.filter((k) => k.tier === 3),
    },
    companyIndicators,
    extractedJobDescription: jdText.slice(0, 16000),
    fetchNotes: input.fetchNotes ?? [],
    mode: "local",
  });
}

/**
 * Converts a `TargetCompanyProfile` into a relevance-only `TargetJobInput` for `/api/tailor-resume`.
 * Strictly prioritization/relevance context — NEVER candidate evidence.
 */
export function toTargetJobInput(
  profile: TargetCompanyProfile,
  descriptionOverride?: string,
  jobUrlOverride?: string,
): TargetJobInput {
  const description = (descriptionOverride || profile.extractedJobDescription || profile.targetJobTitle || "Target role").trim().slice(0, 16000);
  const terms = profile.keywords.slice(0, 100).map((k) => ({
    term: k.term.slice(0, 160),
    acronym: k.acronym.slice(0, 40),
    tier: k.tier,
  }));

  return {
    description,
    mission: profile.companyIndicators.missionStatement.slice(0, 1800),
    values: profile.companyIndicators.culturalValues.slice(0, 32),
    businessProblems: profile.companyIndicators.topBusinessProblems.slice(0, 32),
    jobUrl: (jobUrlOverride ?? "").trim().slice(0, 1500),
    terms,
  };
}

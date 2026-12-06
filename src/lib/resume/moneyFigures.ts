/**
 * Raw money / quota figure detection — the ONE detector family used by the scope-header mask,
 * the export preflight and every confidentiality check.
 *
 *  - findMoneyFigures (base layer): unambiguous money — symbol/ISO-code/currency-word amounts,
 *    "2.45M quota", "quota of 2,450,000", written-out "three million dollars", and scale
 *    statements such as "(USD millions)".
 *  - findMaskLeakFigures (fail-closed layer, used only where a mask is active): base layer PLUS
 *      · magnitude-suffixed numbers in many spellings ("3.1 mil", "3.1 mn", "3,1 Mrd.", "25 lakhs",
 *        "850 Tsd.", "850 grand", "3.1MUSD") unless clearly a count or a percentage,
 *      · big bare numbers: 7+ digits always, 5–6 digits when a money cue (quota, ARR, revenue,
 *        pipeline, closed, deal, budget, …) sits in the same clause — in any grouping style
 *        ("2450000", "2,450,000", "2 450 000", "2.450.000", "2'450'000").
 *  Text is normalized first (NFKC, zero-width/soft-hyphen removal, Cyrillic/Greek look-alikes), so
 *  full-width digits, narrow no-break spaces and homoglyph "М" cannot hide a figure.
 *
 * Percentages, small counts, years, ranks and product versions are not matched. This is a
 * best-effort heuristic: it deliberately errs toward blocking, and every block names the exact
 * snippet so the user can reword it. It is not a substitute for the user's own judgment.
 */

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

const HOMOGLYPHS: Record<string, string> = {
  "\u041C": "M", "\u043C": "m", "\u041A": "K", "\u043A": "k", "\u0412": "B", "\u0432": "b",
  "\u0391": "A", "\u0392": "B", "\u039A": "K", "\u039C": "M", "\u03BF": "o", "\u041E": "O", "\u043E": "o",
  "\u0405": "S", "\u0455": "s", "\u0421": "C", "\u0441": "c", "\u0420": "P", "\u0440": "p",
};

export function normalizeForDetection(text: string): string {
  return (text ?? "")
    .normalize("NFKC")
    .replace(/[\u00AD\u200B-\u200F\u2060\uFEFF\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/[\u0391\u0392\u039A\u039C\u03BF\u041C\u043C\u041A\u043A\u0412\u0432\u041E\u043E\u0405\u0455\u0421\u0441\u0420\u0440]/g, (c) => HOMOGLYPHS[c] ?? c)
    .replace(/\u2212|[\u2010-\u2015]/g, "-");
}

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------

/** Magnitude spellings: k m mm mn mln mio mil mrd bn bln tsd, million(s), lakh, crore, grand … */
const MAG = String.raw`(?:millions?|millones?|millionen|milliards?|milliarden|billions?|thousands?|lakhs?|crores?|grand|tsd|mrd|mio|mln|mil|mn|mm|bln|bn|[kmb])`;
const CODES = String.raw`(?:USD|EUR|GBP|CAD|AUD|NZD|CHF|JPY|INR|CNY|SEK|NOK|DKK|MXN|BRL|SGD|HKD|ZAR|AED)`;
const SYMBOL = "[$€£¥₹₩]";
/** A number token in any grouping style (comma, dot, apostrophe, space) or plain digits. */
const NUM = String.raw`(?:\d{1,3}(?:[,.' ]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?)`;
const NUM_WORDS = String.raw`(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|half|quarter|a)`;
const COUNT_NOUNS = String.raw`(?:users?|customers?|accounts?|logos?|seats?|calls?|emails?|requests?|events?|tickets?|units?|orders?|records?|visitors?|sessions?|downloads?|leads?|contacts?|employees?|reps?|people|clients?|meetings?|demos?|messages?|stores?|shipments?|transactions?|rows?|skus?|patients?|opportunit(?:y|ies)|companies|locations?|prospects?|subscribers?|vehicles?|pallets?|claims?|cases?|students?|members?|engineers?|developers?|devs?|lines?|sq|sqft|hours?|minutes?|seconds?|days?|weeks?|months?|years?|ms|x|percent|pct|points?)`;
/** After a number: a % sign or a (possibly adjective-prefixed, possibly "+") count noun. */
const ADJ = String.raw`(?:(?!(?:in|of|for|from|to|per|new|net)\b)[a-z-]+\s)`;
const NOT_MONEY_AFTER = String.raw`(?!\+?\s?[-–]?\s?(?:%|${ADJ}{0,2}${COUNT_NOUNS}\b))`;
const MONEY_NOUN = String.raw`(?:quota|ARR|ACV|TCV|MRR|pipeline|bookings?|revenue|book|target|plan|deal|business|in\s+(?:ARR|ACV|revenue|pipeline|bookings?|quota|sales|new\s+business|net-new(?:\s+ARR)?))`;
/** Words that make a nearby 5–6 digit number a money figure. */
const MONEY_CUE =
  /\b(?:quota|arr|acv|tcv|mrr|revenue|pipeline|bookings?|billings?|sales|closed|won|win|deals?|target|plan|budget|book|savings?|saved|cost|spend|price|payout|commission|bonus|funding|raised|profit|margin|income|worth|valued|valuation|contract|licen[cs]es?|dollars?|usd)\b/i;
/** Preceding words that make a number an identifier, not an amount ("ISO 27001", "PMI ID 2345678"). */
const ID_BEFORE = /(?:\b(?:iso|iec|id|no|nr|number|zip|postal|code|ref|po|invoice|case|ticket|rfc|din|en|pci|sox)\.?\s?#?|#)\s*$/i;

// ---------------------------------------------------------------------------
// Base layer
// ---------------------------------------------------------------------------

const SUFFIX = String.raw`(?:\s?${MAG}\b\.?)?`;
/** Not already part of a symbol-led figure ("$2.45M quota" is one hit, not two). */
const BARE = String.raw`(?<![$€£¥₹₩]\s?)(?<![\d.,])`;

const BASE_PATTERNS: RegExp[] = [
  // Symbol first: $3.1M · $ 85,000 · €500K · £1.2 million · ¥5M · ₹25,00,000
  new RegExp(String.raw`${SYMBOL}\s?${NUM}(?:,\d{2,3})*${SUFFIX}`, "gi"),
  // ISO code first: USD 4.2M · CAD 5M · USD$3M · USD3M
  new RegExp(String.raw`\b${CODES}\s?\$?\s?${NUM}${SUFFIX}`, "gi"),
  // Amount then code / currency word / trailing symbol: 4.2M USD · 5M CAD · 3.1MUSD · 4.2 million dollars · 3,1 M€
  new RegExp(String.raw`${BARE}\b${NUM}${SUFFIX}\s?(?:${CODES}|dollars?|d[oó]lares|euros?|pounds?|dollar|[€£¥])`, "gi"),
  // Abbreviated amount directly before a money noun: 2.45M quota · 85K ACV · 3 million in pipeline
  new RegExp(String.raw`${BARE}\b${NUM}\s?${MAG}\+?\s+${MONEY_NOUN}\b`, "gi"),
  // Money noun then a comma/dot/space-grouped number: quota: 2,450,000 · ARR (1.200.000) — unless a count noun follows
  new RegExp(String.raw`\b${MONEY_NOUN}\s*[:(=]?\s*(?:of\s+|at\s+|was\s+|is\s+|about\s+|~\s*)?\d{1,3}(?:[,.' ]\d{3})+\b${NOT_MONEY_AFTER}`, "gi"),
  // Grouped number then a money noun: 2,450,000 quota
  new RegExp(String.raw`${BARE}\b\d{1,3}(?:[,.' ]\d{3})+\s+${MONEY_NOUN}\b`, "gi"),
  // Written out: "half a million" · "three million dollars" · "eight hundred thousand dollars"
  /\b(?:half\s+a|a\s+quarter(?:\s+of\s+a)?|quarter(?:\s+of\s+a)?)\s+million\b/gi,
  new RegExp(String.raw`\b(?:${NUM_WORDS}[\s-]+){1,4}(?:million|billion)s?\b${NOT_MONEY_AFTER}`, "gi"),
  new RegExp(String.raw`\b(?:${NUM_WORDS}[\s-]+){1,4}thousand\s+(?:dollars?|usd|euros?|in\s+\w+)\b`, "gi"),
  // Scale statements: "(USD millions)" · "USD, millions" · "millions USD" · "in USD thousands"
  new RegExp(String.raw`(?:usd|eur|gbp|dollars?|euros?|[$€£])\W{0,6}(?:in\s+)?(?:millions?|thousands?|billions?|mm|mn|k)\b`, "gi"),
  new RegExp(String.raw`\b(?:millions?|thousands?|billions?)\W{0,3}(?:usd|eur|gbp|dollars?|euros?|[$€£])`, "gi"),
];

// ---------------------------------------------------------------------------
// Fail-closed layer
// ---------------------------------------------------------------------------

interface Hit {
  index: number;
  value: string;
}

/** Magnitude-suffixed numbers: 3.1 mil · 3.1 mn · 25 lakhs · 850 Tsd. · 3,1 Mrd. · 3.1MUSD · 2.4M target */
function magnitudeHits(t: string): Hit[] {
  const re = new RegExp(
    String.raw`(?<![\w$€£¥₹₩.,'])\d+(?:[.,]\d+)?\s?${MAG}(?:\s?(?:${CODES}|[€£¥]))?(?![a-z0-9])\.?${NOT_MONEY_AFTER}`,
    "gi"
  );
  return [...t.matchAll(re)].map((m) => ({ index: m.index ?? 0, value: m[0].trim() }));
}

/** Big bare numbers in any grouping: 7+ digits always, 5–6 digits with a money cue in the clause. */
function largeNumberHits(t: string): Hit[] {
  const re = new RegExp(String.raw`(?<![\w$€£¥₹₩.,'/-])(?:\d{1,3}(?:[,.' ]\d{3})+|\d{5,})(?!\d)(?![,.]\d)`, "g");
  const out: Hit[] = [];
  for (const m of t.matchAll(re)) {
    const token = m[0];
    const index = m.index ?? 0;
    const digits = token.replace(/\D/g, "").length;
    if (digits < 5) continue;
    const before = t.slice(Math.max(0, index - 14), index);
    const after = t.slice(index + token.length, index + token.length + 40);
    if (ID_BEFORE.test(before)) continue;
    if (new RegExp(String.raw`^\s?%|^\+?\s?[-–]?\s?${ADJ}{0,2}${COUNT_NOUNS}\b`, "i").test(after)) continue;
    if (digits >= 7) {
      out.push({ index, value: token });
      continue;
    }
    // 5–6 digits: only with a money cue in the same clause (≈50 chars either side, no sentence break)
    const lo = t.slice(Math.max(0, index - 50), index).split(/[;!?\n]|\.\s/).pop() ?? "";
    const hi = t.slice(index + token.length, index + token.length + 50).split(/[;!?\n]|\.\s/)[0] ?? "";
    if (MONEY_CUE.test(lo) || MONEY_CUE.test(hi)) out.push({ index, value: token });
  }
  return out;
}

/** "in millions" next to a money cue: the number elsewhere in the clause is a scaled amount. */
function scaleCueHits(t: string): Hit[] {
  const out: Hit[] = [];
  for (const m of t.matchAll(/\b(?:in|of)\s+(?:millions|thousands|billions)\b/gi)) {
    const index = m.index ?? 0;
    const lo = t.slice(Math.max(0, index - 60), index).split(/[;!?\n]|\.\s/).pop() ?? "";
    const hi = t.slice(index + m[0].length, index + m[0].length + 30).split(/[;!?\n]|\.\s/)[0] ?? "";
    if (MONEY_CUE.test(lo) || MONEY_CUE.test(hi)) out.push({ index, value: m[0] });
  }
  return out;
}

function baseHits(t: string): Hit[] {
  const out: Hit[] = [];
  for (const re of BASE_PATTERNS) for (const m of t.matchAll(re)) out.push({ index: m.index ?? 0, value: m[0].trim() });
  return out;
}

/** Sort, drop exact duplicates and hits contained in a longer hit that covers the same place. */
function finish(hits: Hit[]): string[] {
  hits.sort((a, b) => a.index - b.index || b.value.length - a.value.length);
  const kept: Hit[] = [];
  for (const h of hits) {
    const covered = kept.some((k) => k.index <= h.index && h.index + h.value.length <= k.index + k.value.length);
    if (!covered) kept.push(h);
  }
  const seen = new Set<string>();
  return kept.map((k) => k.value).filter((v) => (seen.has(v) ? false : (seen.add(v), true)));
}

/** Every unambiguous raw money figure in `text`, in order, de-duplicated. */
export function findMoneyFigures(text: string): string[] {
  return finish(baseHits(normalizeForDetection(text)));
}

export function containsMoneyFigure(text: string): boolean {
  return findMoneyFigures(text).length > 0;
}

/**
 * Fail-closed variant for text that must stay confidential: base layer plus magnitude-suffixed
 * numbers, big bare numbers and scale cues. Use only where a mask is active. It can flag a
 * non-money number the user then rewords (e.g. a company called "3M"); that is the price of never
 * shipping a raw quota by accident.
 */
export function findMaskLeakFigures(text: string): string[] {
  const t = normalizeForDetection(text);
  return finish([...baseHits(t), ...magnitudeHits(t), ...largeNumberHits(t), ...scaleCueHits(t)]);
}

// ---------------------------------------------------------------------------
// Fail-closed clause filter for free-text scorecard fields (new 2026.2 tracks)
// ---------------------------------------------------------------------------

/**
 * Separators between independent facts inside one free-text scorecard field, e.g.
 * "$40M ARR · 120 GTM headcount", "$120M quota, 14 territories", "$120M quota across 14
 * territories", "65 AEs & $8M plan".
 * A comma only separates when followed by a space and NOT by a digit group (so "$2,450,000"
 * stays one token).
 */
const CLAUSE_SEPARATOR = /(\s*(?:[·•|;]|\s\/\s|,\s(?!\d{3}\b))\s*|\s+(?:and|&|with|plus|across|for|covering|spanning)\s+)/i;

export interface StrippedClauses {
  /** The text with every money-bearing clause removed (original separators kept). */
  kept: string;
  /** The clauses that were withheld because they show (or may show) a raw money figure. */
  removed: string[];
}

/**
 * Masked rendering of a free-text scorecard field ("Org / revenue scale", "Territory & quota
 * scope", "Team or org supported", …). Uses the fail-closed `findMaskLeakFigures` layer:
 *  - a field with no hit is returned unchanged;
 *  - otherwise it is split into clauses and every clause with a hit is dropped
 *    ("$40M ARR · 120 GTM headcount" -> "120 GTM headcount");
 *  - if what is left still shows a figure (no clean split was possible), the whole field is
 *    withheld. Nothing is ever rewritten into a different number or band.
 * Pure: the caller's private source text is never modified.
 */
export function stripMoneyClauses(text: string): StrippedClauses {
  const raw = (text ?? "").trim();
  if (!raw) return { kept: "", removed: [] };
  if (findMaskLeakFigures(raw).length === 0) return { kept: raw, removed: [] };
  const pieces = raw.split(CLAUSE_SEPARATOR);
  const removed: string[] = [];
  const keptParts: string[] = [];
  let pendingSep = "";
  for (let i = 0; i < pieces.length; i++) {
    const piece = pieces[i];
    if (i % 2 === 1) {
      pendingSep = piece;
      continue;
    }
    const clause = piece.trim();
    if (!clause) continue;
    if (findMaskLeakFigures(clause).length > 0) {
      removed.push(clause);
    } else {
      keptParts.push(keptParts.length ? `${pendingSep}${clause}` : clause);
    }
    pendingSep = "";
  }
  const kept = keptParts.join("").trim();
  if (kept && findMaskLeakFigures(kept).length > 0) return { kept: "", removed: [raw] };
  return { kept, removed };
}

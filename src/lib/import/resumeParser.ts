import { suggestScorecardForTitle } from "../resume/roleTracks.ts";
import {
  ATS_DATE_REGEX,
  ResumeDataSchema,
  type ResumeBullet,
  type ResumeData,
  type RoleTrack,
  type WorkExperienceEntry,
} from "../schema/resumeSchema.ts";

type EducationEntry = ResumeData["education"][number];
import { createBlankResume } from "../resume/profile.ts";
import { detectTools, findCatalogTool } from "../resume/toolCatalog.ts";
import { stripNameCredentials, type StrippedCredentialsResult } from "./credentials.ts";

export interface ImportedDateWarning {
  roleId: string;
  company: string;
  roleTitle: string;
  rawDateText: string;
  normalizedStart: string;
  normalizedEnd: string;
  reason: string;
}

export interface ParsedResumeResult {
  resume: ResumeData;
  mode: "heuristic" | "provider";
  schemaValid: boolean;
  strippedCredentials: StrippedCredentialsResult;
  ambiguousDates: ImportedDateWarning[];
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Date Parsing & Normalization to MM/YYYY (with confidence tracking)
// ---------------------------------------------------------------------------

const MONTHS: Record<string, string> = {
  jan: "01", january: "01",
  feb: "02", february: "02",
  mar: "03", march: "03",
  apr: "04", april: "04",
  may: "05",
  jun: "06", june: "06",
  jul: "07", july: "07",
  aug: "08", august: "08",
  sep: "09", sept: "09", september: "09",
  oct: "10", october: "10",
  nov: "11", november: "11",
  dec: "12", december: "12",
};

const SEASONS_AND_QUARTERS: Record<string, string> = {
  winter: "01", spring: "03", summer: "06", fall: "09", autumn: "09",
  q1: "01", q2: "04", q3: "07", q4: "10",
};

export interface ParsedDateEndpoint {
  normalized: string; // MM/YYYY or "Present"
  confident: boolean; // false when month is missing, season/quarter, or fallback
  isPresent: boolean;
  reason?: string;
}

export function parseDateEndpoint(raw: string): ParsedDateEndpoint | null {
  const s = raw.trim().replace(/[.,]+$/, "");
  if (!s) return null;

  if (/^(?:present|current|now|ongoing|to\s+date)$/i.test(s)) {
    return { normalized: "Present", confident: true, isPresent: true };
  }

  // Exact MM/YYYY or M/YYYY (e.g., 03/2024 or 3/2024)
  const slash = /^(\d{1,2})\s*[/-]\s*((?:19|20)\d{2})$/.exec(s);
  if (slash) {
    const m = Number(slash[1]);
    if (m >= 1 && m <= 12) {
      return {
        normalized: `${String(m).padStart(2, "0")}/${slash[2]}`,
        confident: true,
        isPresent: false,
      };
    }
  }

  // ISO YYYY-MM or YYYY/MM
  const iso = /^((?:19|20)\d{2})\s*[/-]\s*(\d{1,2})$/.exec(s);
  if (iso) {
    const m = Number(iso[2]);
    if (m >= 1 && m <= 12) {
      return {
        normalized: `${String(m).padStart(2, "0")}/${iso[1]}`,
        confident: true,
        isPresent: false,
      };
    }
  }

  // Month YYYY (e.g., "Jan 2023", "Sept. 2021", "March, 2020")
  const monYear = /^([A-Za-z]+)\.?,?\s+((?:19|20)\d{2})$/.exec(s);
  if (monYear) {
    const key = monYear[1].toLowerCase();
    if (MONTHS[key]) {
      return {
        normalized: `${MONTHS[key]}/${monYear[2]}`,
        confident: true,
        isPresent: false,
      };
    }
    if (SEASONS_AND_QUARTERS[key]) {
      return {
        normalized: `${SEASONS_AND_QUARTERS[key]}/${monYear[2]}`,
        confident: false,
        isPresent: false,
        reason: `Date "${s}" uses a season/quarter rather than an explicit month.`,
      };
    }
  }

  // Quarter + Year ("Q1 2023")
  const quarter = /^(Q[1-4])\s+((?:19|20)\d{2})$/i.exec(s);
  if (quarter) {
    return {
      normalized: `${SEASONS_AND_QUARTERS[quarter[1].toLowerCase()]}/${quarter[2]}`,
      confident: false,
      isPresent: false,
      reason: `Date "${s}" uses a quarter rather than an explicit month.`,
    };
  }

  // Year-only ("2022") — missing month => normalize to 01/YYYY and mark low confidence (datesConfirmed: false)
  const yearOnly = /^((?:19|20)\d{2})$/.exec(s);
  if (yearOnly) {
    return {
      normalized: `01/${yearOnly[1]}`,
      confident: false,
      isPresent: false,
      reason: `Date "${s}" is missing a month (defaulted to 01/${yearOnly[1]} pending confirmation).`,
    };
  }

  return null;
}

const DATE_TOKEN_RE =
  "(?:(?:0?[1-9]|1[0-2])\\s*[/-]\\s*(?:19|20)\\d{2}|(?:19|20)\\d{2}\\s*[/-]\\s*(?:0?[1-9]|1[0-2])|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?|Spring|Summer|Fall|Autumn|Winter|Q[1-4])\\.?,?\\s+(?:19|20)\\d{2}|(?:19|20)\\d{2}|Present|Current|Now|Ongoing|To\\s+Date)";

const DATE_RANGE_RE = new RegExp(
  `(${DATE_TOKEN_RE})\\s*(?:[-–—~]|\\bto\\b)\\s*(${DATE_TOKEN_RE})`,
  "i",
);

export interface ExtractedDateRange {
  rawDateText: string;
  startDate: string;
  endDate: string;
  isCurrentRole: boolean;
  datesConfirmed: boolean;
  reason?: string;
  matchIndex: number;
  matchLength: number;
}

export function extractDateRange(line: string): ExtractedDateRange | null {
  const m = DATE_RANGE_RE.exec(line);
  if (!m) return null;
  const left = parseDateEndpoint(m[1]);
  const right = parseDateEndpoint(m[2]);
  if (!left || !right || left.isPresent) return null;

  const reasons: string[] = [];
  if (!left.confident && left.reason) reasons.push(left.reason);
  if (!right.confident && right.reason) reasons.push(right.reason);

  return {
    rawDateText: m[0].trim(),
    startDate: left.normalized,
    endDate: right.normalized,
    isCurrentRole: right.isPresent,
    datesConfirmed: left.confident && right.confident,
    reason: reasons.length ? reasons.join(" ") : undefined,
    matchIndex: m.index,
    matchLength: m[0].length,
  };
}

// ---------------------------------------------------------------------------
// Section Detection & Helpers
// ---------------------------------------------------------------------------

type SectionKind =
  | "header"
  | "summary"
  | "experience"
  | "education"
  | "skills"
  | "certifications"
  | "other";

const SECTION_HEADINGS: Array<{ kind: SectionKind; pattern: RegExp }> = [
  {
    kind: "summary",
    pattern:
      /^(?:executive\s+summary|professional\s+summary|career\s+summary|summary|profile|about(?:\s+me)?)$/i,
  },
  {
    kind: "experience",
    pattern:
      /^(?:work\s+experience|professional\s+experience|employment\s+history|career\s+history|relevant\s+experience|experience)$/i,
  },
  {
    kind: "education",
    pattern: /^(?:education(?:\s*(?:&|and)\s*training)?|academic\s+background)$/i,
  },
  {
    kind: "certifications",
    pattern:
      /^(?:certifications?(?:\s*(?:&|and)\s*licenses?)?|licenses?(?:\s*(?:&|and)\s*certifications?)?|credentials|certificates)$/i,
  },
  {
    kind: "skills",
    pattern:
      /^(?:skills?(?:\s*(?:&|and)\s*(?:tools|technologies|competencies))?|core\s+competencies|technical\s+skills|tools\s*(?:&|and)\s*technologies|competencies|expertise)$/i,
  },
];

function classifySectionHeading(line: string): SectionKind | null {
  const cleaned = line
    .trim()
    .replace(/^[-=_*#\s]+|[-=_*:#\s]+$/g, "")
    .replace(/\s+/g, " ");
  if (!cleaned || cleaned.length > 50) return null;
  for (const { kind, pattern } of SECTION_HEADINGS) {
    if (pattern.test(cleaned)) return kind;
  }
  return null;
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}/;
const LINKEDIN_RE = /(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[A-Za-z0-9_.-]+(?:\/)?/i;
const URL_RE = /(?:https?:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?:\/[^\s|,;]*)?|(?:www\.)?(?:github\.com|gitlab\.com|portfolio\.[A-Za-z0-9.-]+)\/[^\s|,;]*)/gi;
const CITY_STATE_RE = /\b([A-Z][a-zA-Z.'-]+(?:\s+[A-Z][a-zA-Z.'-]+){0,2},\s*(?:[A-Z]{2}|UK|Canada|Remote))\b/;

const BULLET_PREFIX_RE = /^(?:[•▪◦●‣⁃–—*-]|(?:\d+[.)]))\s+/;
const ROLE_TITLE_HINT_RE =
  /\b(?:Account\s+Executive|Enterprise\s+AE|Mid-Market\s+AE|AE|SDR|BDR|Sales\s+Development|Business\s+Development|Customer\s+Success|CSM|Account\s+Manager|Director|VP|Vice\s+President|Head\s+of|Manager|Lead|Senior|Principal|Staff|Engineer|Developer|Architect|Analyst|Specialist|Consultant|Coordinator|Representative|Associate|Operations|Strategist|Product|Designer|Officer|CRO|CEO|COO|CTO|Founder|Partner|Supervisor|Dispatcher)\b/i;

function isBulletLine(line: string): boolean {
  return BULLET_PREFIX_RE.test(line.trim());
}

function stripBulletGlyph(line: string): string {
  return line.trim().replace(BULLET_PREFIX_RE, "").trim();
}

function hasQuantitativeMetric(text: string): boolean {
  return /(?:\$\s?\d|\d+(?:,\d{3})*(?:\.\d+)?\s*(?:%|[KMB]\b|x\b|days?\b|hours?\b|hrs?\b|mins?\b|minutes?\b|ms\b|weeks?\b|months?\b|accounts?\b|deals?\b|SQOs?\b|meetings?\b|users?\b|customers?\b|tickets?\b|defects?\b|orders?\b|units?\b))/i.test(
    text,
  );
}

/**
 * Imported roles get the scorecard their title most likely used. The shared title rules run
 * first (so "Sales Development Manager", "RevOps Manager", "Sales Enablement Lead" and "Sales
 * Operations Manager" get their own 2026.2 tracks); the original patterns remain the fallback so
 * every title that imported before still imports the same way. Non-GTM titles stay unassigned
 * (they follow the profile's GENERAL default) exactly as before.
 */
function inferRoleTrackFromTitle(title: string): RoleTrack | null {
  const suggested = suggestScorecardForTitle(title);
  if (suggested && suggested.track !== "GENERAL") return suggested.track;
  return legacyRoleTrackFromTitle(title);
}

function legacyRoleTrackFromTitle(title: string): RoleTrack | null {
  const t = title.toLowerCase();
  if (/\b(?:sdr|bdr|sales development|business development|outbound representative)\b/.test(t)) {
    return "SDR_BDR";
  }
  if (/\b(?:account executive|enterprise ae|mid-market ae|smb ae|strategic ae|closing ae|\bae\b|sales executive|territory sales)\b/.test(t)) {
    return "ACCOUNT_EXECUTIVE";
  }
  if (/\b(?:customer success|csm|client success|account manager|renewals? manager|customer growth)\b/.test(t)) {
    return "CUSTOMER_SUCCESS";
  }
  return null;
}

function createEmptyScopeHeader(): WorkExperienceEntry["scopeHeader"] {
  return {
    segmentOrTerritory: "",
    targetPersona: "",
    dealSizeOrBookSummary: "",
    confidentialityMode: false,
    sdr: {
      attainmentCadence: "QUARTERLY",
      attainmentPeriodLabel: "",
      quotaMetric: "",
      pipelineWindowLabel: "",
      sqoOrMeetingAttainmentPct: null,
      pipelineSourcedUsd: null,
      outboundMotionTags: [],
    },
    ae: {
      multiYearAttainment: [],
      acv: null,
      acvBand: null,
      salesCycleLength: "",
      winRate: null,
      rankOrClub: "",
      methodologies: [],
      tools: [],
    },
    cs: {
      bookSizeArr: null,
      accountCount: null,
      nrrPct: null,
      grrPct: null,
      logoChurnPct: null,
      expansionArr: null,
      scalableSystems: [],
      tools: [],
    },
    general: { kpis: [] },
  };
}

function parseTitleCompanyLocation(rawLeft: string): {
  roleTitle: string;
  company: string;
  location: string;
} {
  // Remove trailing/leading separators left behind after stripping date range
  const cleaned = rawLeft
    .replace(/\(\s*\)/g, "")
    .replace(/^[\s|•·–—,-]+|[\s|•·–—,-]+$/g, "")
    .trim();

  if (!cleaned) return { roleTitle: "", company: "", location: "" };

  // Split by pipe, bullet, em/en dash, or " at "
  let parts = cleaned
    .split(/\s*(?:\||•|·|—|–|\s+-\s+|\s+@\s+|\s+at\s+)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);

  // If single segment with commas like "Senior Account Executive, Acme Corp, Austin, TX"
  if (parts.length === 1 && cleaned.includes(",")) {
    const locMatch = CITY_STATE_RE.exec(cleaned);
    let rest = cleaned;
    let location = "";
    if (locMatch) {
      location = locMatch[1].trim();
      rest = cleaned.slice(0, locMatch.index).replace(/,\s*$/, "").trim();
    }
    const commaParts = rest.split(/\s*,\s*/).filter(Boolean);
    if (commaParts.length >= 2) {
      parts = location ? [...commaParts, location] : commaParts;
    }
  }

  let location = "";
  const nonLocation: string[] = [];
  for (const part of parts) {
    if (!location && (CITY_STATE_RE.test(part) || /^remote$/i.test(part))) {
      location = part;
    } else {
      nonLocation.push(part);
    }
  }

  if (nonLocation.length === 0) {
    return { roleTitle: "", company: "", location };
  }
  if (nonLocation.length === 1) {
    const only = nonLocation[0];
    return ROLE_TITLE_HINT_RE.test(only)
      ? { roleTitle: only, company: "", location }
      : { roleTitle: "", company: only, location };
  }

  const [first, second] = nonLocation;
  const firstIsTitle = ROLE_TITLE_HINT_RE.test(first);
  const secondIsTitle = ROLE_TITLE_HINT_RE.test(second);

  // If second clearly looks like a title and first does not ("Acme Corp | Senior Account Executive")
  if (!firstIsTitle && secondIsTitle) {
    return { roleTitle: second, company: first, location };
  }
  return { roleTitle: first, company: second, location };
}

function parseScopeHeaderLine(line: string, scopeHeader: WorkExperienceEntry["scopeHeader"]): boolean {
  const trimmed = line.trim();
  if (!/^Scope\s*:/i.test(trimmed)) return false;
  const parts = trimmed.split(/\s*\|\s*/);
  for (const part of parts) {
    const scopeMatch = /^Scope\s*:\s*(.+)$/i.exec(part);
    if (scopeMatch) {
      const val = scopeMatch[1].trim();
      const parenMatch = /^(.+?)\s*\(([^)]+)\)\s*$/.exec(val);
      if (parenMatch) {
        scopeHeader.segmentOrTerritory = parenMatch[1].trim();
        scopeHeader.targetPersona = parenMatch[2].trim();
      } else {
        scopeHeader.segmentOrTerritory = val;
      }
      continue;
    }
    const metricsMatch = /^(?:Metrics|Attainment)\s*:\s*(.+)$/i.exec(part);
    if (metricsMatch && !scopeHeader.dealSizeOrBookSummary) {
      scopeHeader.dealSizeOrBookSummary = metricsMatch[1].trim();
    }
  }
  return true;
}

function parseExperienceLines(
  lines: string[],
  ambiguousDates: ImportedDateWarning[],
  warnings: string[],
): WorkExperienceEntry[] {
  const entries: WorkExperienceEntry[] = [];
  let current: WorkExperienceEntry | null = null;
  let pendingHeaderLine: string | null = null;

  const flushCurrent = () => {
    if (!current) return;
    if (!current.company) current.company = "Company not specified";
    if (!current.roleTitle) current.roleTitle = "Role title not specified";
    entries.push(current);
    current = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;

    // Check if this line contains a date range (strongest indicator of a role header)
    const dateRange = extractDateRange(trimmed);
    const isBullet = isBulletLine(trimmed);

    if (dateRange && !isBullet) {
      const withoutDate = (
        trimmed.slice(0, dateRange.matchIndex) +
        " " +
        trimmed.slice(dateRange.matchIndex + dateRange.matchLength)
      ).trim();

      let parsed = parseTitleCompanyLocation(withoutDate);

      // If title or company was on the immediately preceding non-bullet line (two-line role header)
      if (pendingHeaderLine && (!parsed.roleTitle || !parsed.company)) {
        const prevParsed = parseTitleCompanyLocation(pendingHeaderLine);
        parsed = {
          roleTitle: parsed.roleTitle || prevParsed.roleTitle,
          company: parsed.company || prevParsed.company,
          location: parsed.location || prevParsed.location,
        };
        pendingHeaderLine = null;
      } else if (pendingHeaderLine) {
        // Pending line belonged to previous entry or was stray — clear it
        pendingHeaderLine = null;
      }

      flushCurrent();

      const roleId = `exp-import-${entries.length + 1}`;
      const inferredTrack = inferRoleTrackFromTitle(parsed.roleTitle);

      current = {
        id: roleId,
        company: parsed.company,
        roleTitle: parsed.roleTitle,
        location: parsed.location,
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        isCurrentRole: dateRange.isCurrentRole,
        datesConfirmed: dateRange.datesConfirmed,
        ...(inferredTrack ? { roleTrackOverride: inferredTrack } : {}),
        scopeHeader: createEmptyScopeHeader(),
        bullets: [],
      };

      if (!dateRange.datesConfirmed) {
        ambiguousDates.push({
          roleId,
          company: current.company || "Company not specified",
          roleTitle: current.roleTitle || "Role title not specified",
          rawDateText: dateRange.rawDateText,
          normalizedStart: dateRange.startDate,
          normalizedEnd: dateRange.endDate,
          reason:
            dateRange.reason ??
            `Parsed date "${dateRange.rawDateText}" needs confirmation before tailoring or exporting.`,
        });
      }
      continue;
    }

    // If this line looks like a Scope & Attainment header line under the current role
    if (current && !isBullet && parseScopeHeaderLine(trimmed, current.scopeHeader)) {
      continue;
    }

    // Lookahead: if we don't have a bullet prefix and the NEXT non-empty line has a date range,
    // treat this line as the first line of a 2-line role header!
    if (!isBullet) {
      let nextNonEmpty = "";
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim()) {
          nextNonEmpty = lines[j].trim();
          break;
        }
      }
      if (nextNonEmpty && !isBulletLine(nextNonEmpty) && extractDateRange(nextNonEmpty)) {
        pendingHeaderLine = trimmed;
        continue;
      }
    }

    // Check if this is a bullet line
    if (isBullet) {
      const text = stripBulletGlyph(trimmed);
      if (!text) continue;

      if (!current) {
        // Role with bullets before any detected date header: create entry with unconfirmed dates!
        const roleId = `exp-import-${entries.length + 1}`;
        const fallbackParsed = pendingHeaderLine
          ? parseTitleCompanyLocation(pendingHeaderLine)
          : { roleTitle: "", company: "", location: "" };
        pendingHeaderLine = null;
        current = {
          id: roleId,
          company: fallbackParsed.company,
          roleTitle: fallbackParsed.roleTitle,
          location: fallbackParsed.location,
          startDate: "01/2024",
          endDate: "Present",
          isCurrentRole: true,
          datesConfirmed: false,
          scopeHeader: createEmptyScopeHeader(),
          bullets: [],
        };
        ambiguousDates.push({
          roleId,
          company: current.company || "Company not specified",
          roleTitle: current.roleTitle || "Role title not specified",
          rawDateText: "(no dates detected)",
          normalizedStart: "01/2024",
          normalizedEnd: "Present",
          reason: "No employment dates were detected for this role. Enter and confirm exact MM/YYYY dates.",
        });
      }

      const bullet: ResumeBullet = {
        id: `${current.id}-b${current.bullets.length + 1}`,
        rawText: text,
        framework: hasQuantitativeMetric(text) ? "XYZ" : "CAR",
        finalBullet: text,
        verifiedMetrics: [],
      };
      current.bullets.push(bullet);
      continue;
    }

    // Non-bullet line inside an active role:
    if (current) {
      // If we don't have bullets yet and missing company/location, fill it from subheader line
      if (current.bullets.length === 0 && (!current.company || !current.roleTitle)) {
        const sub = parseTitleCompanyLocation(trimmed);
        if (!current.roleTitle && sub.roleTitle) current.roleTitle = sub.roleTitle;
        if (!current.company && sub.company) current.company = sub.company;
        if (!current.location && sub.location) current.location = sub.location;
        continue;
      }
      // Wrapped continuation of the previous bullet!
      if (current.bullets.length > 0) {
        const prev = current.bullets[current.bullets.length - 1];
        const joined = `${prev.finalBullet} ${trimmed}`.replace(/\s+/g, " ").trim();
        prev.finalBullet = joined;
        prev.rawText = joined;
        prev.framework = hasQuantitativeMetric(joined) ? "XYZ" : "CAR";
      } else {
        // Standalone achievement paragraph without bullet glyph
        const bullet: ResumeBullet = {
          id: `${current.id}-b${current.bullets.length + 1}`,
          rawText: trimmed,
          framework: hasQuantitativeMetric(trimmed) ? "XYZ" : "CAR",
          finalBullet: trimmed,
          verifiedMetrics: [],
        };
        current.bullets.push(bullet);
      }
    } else {
      pendingHeaderLine = trimmed;
    }
  }

  flushCurrent();

  if (entries.length === 0 && lines.some((l) => l.trim().length > 0)) {
    warnings.push(
      "Could not detect structured work experience entries automatically. Review and add your roles in Tab 1.",
    );
  }

  return entries;
}

function parseEducationLines(lines: string[], strippedDegrees: string[]): EducationEntry[] {
  const entries: EducationEntry[] = [];
  const cleanLines = lines.map((l) => l.trim()).filter(Boolean);

  for (const line of cleanLines) {
    const stripped = stripBulletGlyph(line);
    if (!stripped) continue;

    // Look for graduation date (MM/YYYY or Month YYYY or bare year)
    let graduationDate = "";
    let honorsOrNotes = "";
    let rest = stripped;

    const fullDateMatch =
      /(?:(0?[1-9]|1[0-2])\/((?:19|20)\d{2})|(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?,?\s+((?:19|20)\d{2}))/i.exec(
        stripped,
      );
    if (fullDateMatch) {
      const ep = parseDateEndpoint(fullDateMatch[0]);
      if (ep && ep.confident && ATS_DATE_REGEX.test(ep.normalized)) {
        graduationDate = ep.normalized;
      }
      rest = (stripped.slice(0, fullDateMatch.index) + " " + stripped.slice(fullDateMatch.index + fullDateMatch[0].length)).trim();
    } else {
      const yearMatch = /\b((?:19|20)\d{2})\b/.exec(stripped);
      if (yearMatch) {
        honorsOrNotes = `Class of ${yearMatch[1]}`;
        rest = (stripped.slice(0, yearMatch.index) + " " + stripped.slice(yearMatch.index + yearMatch[0].length)).trim();
      }
    }

    rest = rest.replace(/^[\s,|•·–—-]+|[\s,|•·–—-]+$/g, "").trim();
    const parts = rest.split(/\s*(?:\||•|·|—|–|\s+-\s+|,)\s*/).map((p) => p.trim()).filter(Boolean);
    if (parts.length === 0) continue;

    const degreeHintRe = /\b(?:Bachelor|Master|Doctor|B\.?S\.?|B\.?A\.?|M\.?S\.?|M\.?A\.?|M\.?B\.?A\.?|Ph\.?D\.?|J\.?D\.?|M\.?D\.?|Associate|Diploma|Degree)\b/i;
    let degree = "";
    let institution = "";
    if (parts.length === 1) {
      if (degreeHintRe.test(parts[0])) {
        degree = parts[0];
        institution = "Institution not specified";
      } else {
        institution = parts[0];
        degree = "Degree not specified";
      }
    } else {
      const firstIsDegree = degreeHintRe.test(parts[0]);
      const secondIsDegree = degreeHintRe.test(parts[1]);
      if (firstIsDegree && !secondIsDegree) {
        degree = parts[0];
        institution = parts[1];
      } else if (!firstIsDegree && secondIsDegree) {
        institution = parts[0];
        degree = parts[1];
      } else {
        degree = parts[0];
        institution = parts[1];
      }
      if (parts.length > 2) {
        const extra = parts.slice(2).join(", ");
        honorsOrNotes = honorsOrNotes ? `${honorsOrNotes} · ${extra}` : extra;
      }
    }

    entries.push({
      id: `edu-import-${entries.length + 1}`,
      institution,
      degree,
      graduationDate,
      honorsOrNotes,
    });
  }

  // Merge any degrees stripped from the candidate's display name (deduplicated against existing entries)
  for (const deg of strippedDegrees) {
    const normDeg = deg.replace(/\./g, "").toLowerCase();
    const alreadyPresent = entries.some((e) =>
      e.degree.replace(/\./g, "").toLowerCase().includes(normDeg),
    );
    if (!alreadyPresent) {
      entries.push({
        id: `edu-import-${entries.length + 1}`,
        institution: "Institution not specified in header",
        degree: deg,
        graduationDate: "",
        honorsOrNotes: "Extracted from display name header",
      });
    }
  }

  return entries;
}

function parseListItems(lines: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  for (const raw of lines) {
    const trimmed = stripBulletGlyph(raw.trim());
    if (!trimmed) continue;
    // Remove leading category prefix like "CRM & Sales Tech: Salesforce, HubSpot"
    const withoutCategory = trimmed.replace(/^[A-Za-z0-9 &/+()-]{2,35}:\s+/, "");
    const tokens = withoutCategory.split(/\s*(?:,|;|\||•|·)\s*/);
    for (const token of tokens) {
      const trimmedToken = token.trim().replace(/\.$/, "");
      if (!trimmedToken || trimmedToken.length > 80) continue;
      // A whole list item that is a known tool or ATS alias ("ChiliPiper", "SLACK", "Sales Nav",
      // "Github") becomes the canonical spelling, so variants never create duplicates.
      const clean = findCatalogTool(trimmedToken)?.name ?? trimmedToken;
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(clean);
      }
    }
  }
  return out;
}

/**
 * Deterministic, zero-API-key heuristic parser mapping raw resume text into `ResumeDataSchema v2026.2`.
 * Preserves all numbers/metrics verbatim and NEVER fabricates dates, titles, metrics, or skills.
 */
export function parseResumeTextHeuristic(rawText: string): ParsedResumeResult {
  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\u00A0/g, " ");
  const allLines = normalized.split("\n");

  const sections: Record<SectionKind, string[]> = {
    header: [],
    summary: [],
    experience: [],
    education: [],
    skills: [],
    certifications: [],
    other: [],
  };

  let currentSection: SectionKind = "header";
  for (const line of allLines) {
    const heading = classifySectionHeading(line);
    if (heading) {
      currentSection = heading;
      continue;
    }
    sections[currentSection].push(line);
  }

  const resume = createBlankResume();
  resume.profileSource = "user";

  const warnings: string[] = [];
  const ambiguousDates: ImportedDateWarning[] = [];

  // 1. Parse contact block + display name (with credential stripping)
  const headerLines = sections.header.map((l) => l.trim()).filter(Boolean);
  const headerText = headerLines.join("\n");

  const emailMatch = EMAIL_RE.exec(headerText) ?? EMAIL_RE.exec(normalized);
  if (emailMatch) resume.contact.email = emailMatch[0].trim();

  const phoneMatch = PHONE_RE.exec(headerText);
  if (phoneMatch) resume.contact.phone = phoneMatch[0].trim();

  const linkedinMatch = LINKEDIN_RE.exec(headerText) ?? LINKEDIN_RE.exec(normalized);
  if (linkedinMatch) {
    const rawUrl = linkedinMatch[0].trim();
    resume.contact.linkedinUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  }

  const urls = Array.from(headerText.matchAll(URL_RE)).map((m) => m[0].trim());
  const portfolio = urls.find((u) => !/linkedin\.com/i.test(u));
  if (portfolio) {
    resume.contact.portfolioUrl = /^https?:\/\//i.test(portfolio) ? portfolio : `https://${portfolio}`;
  }

  const cityMatch = CITY_STATE_RE.exec(headerText);
  if (cityMatch) {
    resume.contact.cityState = cityMatch[1].trim();
  }

  // Name is typically the first non-contact line in header
  let rawNameLine = "";
  let nameLineIdx = -1;
  for (let i = 0; i < headerLines.length; i++) {
    const l = headerLines[i];
    if (EMAIL_RE.test(l) || LINKEDIN_RE.test(l) || /^https?:\/\//i.test(l)) continue;
    // Strip contact bits if on same line as name
    rawNameLine = l.split(/\s*(?:\||•|·)\s*/)[0].trim();
    nameLineIdx = i;
    break;
  }

  const strippedCredentials = stripNameCredentials(rawNameLine);
  resume.contact.fullName = strippedCredentials.cleanedName;

  // Detect optional target headline (non-contact concise line below name in header)
  for (let i = nameLineIdx + 1; i < headerLines.length; i++) {
    const l = headerLines[i];
    if (
      EMAIL_RE.test(l) ||
      PHONE_RE.test(l) ||
      LINKEDIN_RE.test(l) ||
      URL_RE.test(l) ||
      CITY_STATE_RE.test(l)
    ) {
      continue;
    }
    if (l.length >= 4 && l.length <= 120 && !resume.targetHeadline) {
      resume.targetHeadline = l;
      break;
    }
  }

  // 2. Executive summary
  if (sections.summary.length > 0) {
    resume.executiveSummary = sections.summary
      .map((l) => l.trim())
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  }

  // 3. Work Experience
  resume.workExperience = parseExperienceLines(sections.experience, ambiguousDates, warnings);

  // Pick overall roleTrack from the most recent role title if inferred (default GENERAL if non-sales)
  const firstInferredTrack = resume.workExperience
    .map((e) => e.roleTrackOverride ?? inferRoleTrackFromTitle(e.roleTitle))
    .find((t): t is RoleTrack => t !== null);
  resume.roleTrack = firstInferredTrack ?? "GENERAL";
  // Clear redundant roleTrackOverride when it matches top-level roleTrack
  for (const exp of resume.workExperience) {
    if (exp.roleTrackOverride === resume.roleTrack) {
      exp.roleTrackOverride = undefined;
    }
  }

  // 4. Education (including stripped degree credentials)
  resume.education = parseEducationLines(sections.education, strippedCredentials.degrees);

  // 5. Skills
  resume.skills = parseListItems(sections.skills);

  // 5b. Tools the candidate wrote in a role's OWN bullets become that role's verified tools (catalog
  // names only, context-guarded: "close deals" is not Close CRM). Nothing is inferred from the
  // Skills list or from other roles. Custom tools are added by the candidate in Tab 1.
  for (const exp of resume.workExperience) {
    const found = detectTools(exp.bullets.map((b) => b.finalBullet).join("\n"));
    if (!found.length) continue;
    exp.scopeHeader = { ...exp.scopeHeader, roleTools: found };
    warnings.push(
      `${exp.roleTitle || "A role"}${exp.company ? ` @ ${exp.company}` : ""}: found ${found.join(", ")} in its bullets and selected ${found.length === 1 ? "it" : "them"} as verified tools for this role only. Review in Tab 1.`,
    );
  }

  // 6. Certifications (including stripped certification credentials)
  const parsedCerts = parseListItems(sections.certifications);
  const certSeen = new Set(parsedCerts.map((c) => c.toLowerCase()));
  for (const cert of strippedCredentials.certifications) {
    if (!certSeen.has(cert.toLowerCase())) {
      certSeen.add(cert.toLowerCase());
      parsedCerts.push(cert);
    }
  }
  resume.certifications = parsedCerts;

  // Validate against canonical ResumeDataSchema v2026.2 without fabricating missing required fields
  const validation = ResumeDataSchema.safeParse(resume);
  if (!validation.success) {
    if (!resume.contact.fullName) {
      warnings.push("Full name was not detected — enter your name in Tab 1.");
    }
    if (!resume.contact.email) {
      warnings.push("Email address was not detected — enter your email in Tab 1.");
    }
  }

  return {
    resume: validation.success ? validation.data : resume,
    mode: "heuristic",
    schemaValid: validation.success,
    strippedCredentials,
    ambiguousDates,
    warnings,
  };
}

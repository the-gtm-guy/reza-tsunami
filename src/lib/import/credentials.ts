/**
 * Strips academic degrees and professional certifications/licenses out of a candidate's
 * display name so the resume header remains ATS-clean, placing extracted credentials into
 * `education` (degrees) or `certifications` (professional licenses/designations).
 */

export interface StrippedCredentialsResult {
  originalName: string;
  cleanedName: string;
  degrees: string[];
  certifications: string[];
}

interface CredentialEntry {
  canonical: string;
  kind: "degree" | "certification";
  /** Patterns matched case-sensitively when `caseSensitive` is true (prevents stripping surnames). */
  patterns: readonly string[];
  caseSensitive?: boolean;
}

const CREDENTIAL_CATALOG: readonly CredentialEntry[] = [
  // Academic degrees -> education
  { canonical: "Ph.D.", kind: "degree", patterns: ["Ph.D.", "PhD", "Ph.D", "DPhil", "D.Phil."] },
  { canonical: "M.D.", kind: "degree", patterns: ["M.D.", "MD"], caseSensitive: true },
  { canonical: "J.D.", kind: "degree", patterns: ["J.D.", "JD"], caseSensitive: true },
  { canonical: "Ed.D.", kind: "degree", patterns: ["Ed.D.", "EdD", "Ed.D"] },
  { canonical: "D.B.A.", kind: "degree", patterns: ["D.B.A.", "DBA"] },
  { canonical: "LL.M.", kind: "degree", patterns: ["LL.M.", "LLM", "LL.M"] },
  { canonical: "MBA", kind: "degree", patterns: ["M.B.A.", "MBA", "M.B.A"] },
  { canonical: "M.S.", kind: "degree", patterns: ["M.S.", "MSc", "M.Sc.", "MS"], caseSensitive: true },
  { canonical: "M.A.", kind: "degree", patterns: ["M.A.", "MA"], caseSensitive: true },
  { canonical: "M.Eng.", kind: "degree", patterns: ["M.Eng.", "MEng"] },
  { canonical: "M.P.H.", kind: "degree", patterns: ["M.P.H.", "MPH"] },
  { canonical: "M.P.A.", kind: "degree", patterns: ["M.P.A.", "MPA"] },
  { canonical: "M.F.A.", kind: "degree", patterns: ["M.F.A.", "MFA"] },
  { canonical: "B.S.", kind: "degree", patterns: ["B.S.", "BSc", "B.Sc.", "BS"], caseSensitive: true },
  { canonical: "B.A.", kind: "degree", patterns: ["B.A.", "BA"], caseSensitive: true },
  { canonical: "B.B.A.", kind: "degree", patterns: ["B.B.A.", "BBA"] },
  { canonical: "B.F.A.", kind: "degree", patterns: ["B.F.A.", "BFA"] },

  // Professional certifications & licenses -> certifications
  { canonical: "CPA", kind: "certification", patterns: ["C.P.A.", "CPA"] },
  { canonical: "PMP", kind: "certification", patterns: ["P.M.P.", "PMP"] },
  { canonical: "CFA", kind: "certification", patterns: ["C.F.A.", "CFA"] },
  { canonical: "CFP", kind: "certification", patterns: ["C.F.P.", "CFP"] },
  { canonical: "CISSP", kind: "certification", patterns: ["CISSP"] },
  { canonical: "CISA", kind: "certification", patterns: ["CISA"] },
  { canonical: "CISM", kind: "certification", patterns: ["CISM"] },
  { canonical: "CSM", kind: "certification", patterns: ["CSM"] },
  { canonical: "CSPO", kind: "certification", patterns: ["CSPO"] },
  { canonical: "PMI-ACP", kind: "certification", patterns: ["PMI-ACP"] },
  { canonical: "PgMP", kind: "certification", patterns: ["PgMP"] },
  { canonical: "SHRM-SCP", kind: "certification", patterns: ["SHRM-SCP"] },
  { canonical: "SHRM-CP", kind: "certification", patterns: ["SHRM-CP"] },
  { canonical: "SPHR", kind: "certification", patterns: ["SPHR"] },
  { canonical: "PHR", kind: "certification", patterns: ["PHR"] },
  { canonical: "P.E.", kind: "certification", patterns: ["P.E.", "PE"], caseSensitive: true },
  { canonical: "RN", kind: "certification", patterns: ["R.N.", "RN"], caseSensitive: true },
  { canonical: "NP", kind: "certification", patterns: ["N.P.", "NP"], caseSensitive: true },
  { canonical: "PA-C", kind: "certification", patterns: ["PA-C"] },
  { canonical: "Esq.", kind: "certification", patterns: ["Esq.", "Esq"] },
  { canonical: "AIA", kind: "certification", patterns: ["AIA"] },
  { canonical: "LEED AP", kind: "certification", patterns: ["LEED AP", "LEED-AP"] },
  { canonical: "LSSBB", kind: "certification", patterns: ["LSSBB", "CSSBB", "Six Sigma Black Belt"] },
  { canonical: "LSSGB", kind: "certification", patterns: ["LSSGB", "CSSGB", "Six Sigma Green Belt"] },
  { canonical: "CCIE", kind: "certification", patterns: ["CCIE"] },
  { canonical: "CCNP", kind: "certification", patterns: ["CCNP"] },
  { canonical: "CCNA", kind: "certification", patterns: ["CCNA"] },
  { canonical: "AWS SAA", kind: "certification", patterns: ["AWS SAA", "AWS-SAA"] },
  { canonical: "AWS SAP", kind: "certification", patterns: ["AWS SAP", "AWS-SAP"] },
  { canonical: "CKA", kind: "certification", patterns: ["CKA"] },
  { canonical: "CPIM", kind: "certification", patterns: ["CPIM"] },
  { canonical: "CSCP", kind: "certification", patterns: ["CSCP"] },
  { canonical: "CMA", kind: "certification", patterns: ["CMA"] },
  { canonical: "CIA", kind: "certification", patterns: ["CIA"], caseSensitive: true },
  { canonical: "CFE", kind: "certification", patterns: ["CFE"] },
  { canonical: "CIPP/US", kind: "certification", patterns: ["CIPP/US"] },
  { canonical: "CIPP/E", kind: "certification", patterns: ["CIPP/E"] },
  { canonical: "TOGAF", kind: "certification", patterns: ["TOGAF"] },
  { canonical: "ITIL", kind: "certification", patterns: ["ITIL"] },
];

function matchCredentialToken(token: string): CredentialEntry | null {
  const cleaned = token.trim().replace(/^[([]+|[)\]]+$/g, "").trim();
  if (!cleaned) return null;
  for (const entry of CREDENTIAL_CATALOG) {
    for (const pat of entry.patterns) {
      if (entry.caseSensitive) {
        if (cleaned === pat) return entry;
      } else {
        if (cleaned.toLowerCase() === pat.toLowerCase()) return entry;
      }
    }
  }
  return null;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Strips credentials (`MBA`, `CPA`, `PMP`, `PhD`, etc.) from a candidate's display name.
 * Preserves generational suffixes (`Jr.`, `Sr.`, `II`, `III`, `IV`), middle initials, and Unicode names.
 */
export function stripNameCredentials(rawName: string): StrippedCredentialsResult {
  const originalName = rawName.trim().replace(/\s+/g, " ");
  if (!originalName) {
    return { originalName: "", cleanedName: "", degrees: [], certifications: [] };
  }

  const degrees: string[] = [];
  const certifications: string[] = [];
  const record = (entry: CredentialEntry) => {
    const target = entry.kind === "degree" ? degrees : certifications;
    if (!target.includes(entry.canonical)) target.push(entry.canonical);
  };

  // Strip leading honorifics like "Dr." / "Prof." without fabricating a specific degree.
  let working = originalName.replace(/^(?:Dr\.?|Prof\.?)\s+/i, "").trim();

  // First handle multi-word credentials explicitly (e.g., "LEED AP", "Six Sigma Black Belt")
  for (const entry of CREDENTIAL_CATALOG) {
    for (const pat of entry.patterns) {
      if (!pat.includes(" ")) continue;
      const re = new RegExp(`(?:,\\s*|\\s*\\|\\s*|\\s+|\\()${escapeRegExp(pat)}\\)?(?=$|[,|\\s)])`, entry.caseSensitive ? "g" : "gi");
      if (re.test(working)) {
        record(entry);
        working = working.replace(re, "").trim();
      }
    }
  }

  // Split comma/pipe-delimited segments after the name: e.g. "Jane Doe, MBA, PMP" or "Jane Doe | CPA"
  const segments = working.split(/\s*[,|]\s*/);
  const keptSegments: string[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i].trim();
    if (!seg) continue;

    if (i === 0) {
      // Check trailing whitespace-separated credential tokens on the first segment: e.g. "Marcus Chen CPA MBA"
      const words = seg.split(/\s+/);
      const popped: CredentialEntry[] = [];
      while (words.length > 2) {
        const tail = words[words.length - 1];
        const match = matchCredentialToken(tail);
        if (!match) break;
        popped.push(match);
        words.pop();
      }
      for (const entry of popped.reverse()) record(entry);
      // Also handle parenthetical credential at end of first segment: "Jane Doe (MBA)"
      if (words.length >= 2) {
        const last = words[words.length - 1];
        if (/^\(.+\)$/.test(last)) {
          const innerTokens = last.slice(1, -1).split(/[\s,/]+/).filter(Boolean);
          const matchedAll = innerTokens.length > 0 && innerTokens.every((t) => matchCredentialToken(t) !== null);
          if (matchedAll) {
            for (const t of innerTokens) {
              const m = matchCredentialToken(t);
              if (m) record(m);
            }
            words.pop();
          }
        }
      }
      keptSegments.push(words.join(" "));
      continue;
    }

    // Subsequent comma/pipe segments: check if the whole segment or all its slash/space tokens are credentials
    const wholeMatch = matchCredentialToken(seg);
    if (wholeMatch) {
      record(wholeMatch);
      continue;
    }

    const subTokens = seg.split(/\s*(?:\/|\s+)\s*/).filter(Boolean);
    if (subTokens.length > 0 && subTokens.every((t) => matchCredentialToken(t) !== null)) {
      for (const t of subTokens) {
        const m = matchCredentialToken(t);
        if (m) record(m);
      }
      continue;
    }

    // Preserve generational suffixes like ", Jr." or ", III"
    keptSegments.push(seg);
  }

  const cleanedName = keptSegments
    .join(", ")
    .replace(/[\s,|–—-]+$/, "")
    .replace(/\s+/g, " ")
    .trim();

  return {
    originalName,
    cleanedName: cleanedName || originalName,
    degrees,
    certifications,
  };
}

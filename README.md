# ATS resume builder — scope headers, verified tailoring and exports

Built on the canonical `ResumeData` schema (v2026.2) from the "GTM Resume Builder Schema and UI" thread.

## Tab 2 — target a job and review verified wording

1. Start a real profile. Enter each role's actual dates and confirm them in Tab 1. The fictional demo and unconfirmed dates cannot be tailored.
2. In Tab 2 enter the JD, optional posting URL, mission, values, business problems and ranked requirements. The URL supplies a hostname clue only; the app does not fetch it. Put niche requirements in the terminology fields. An unmatched term is a gap in the supplied evidence, not a claim about what the candidate cannot do.
3. Confirm the evidence for an individual win. Enter the outcome, the **exact core KPI phrase** including its unit, the action that achieved it, and tools actually used for that win. Use a qualitative CAR category for a real process, playbook, health system or turnaround, not as a way around a missing quota. Confirm only what you can substantiate. Legacy bullets remain editable but are not evidence merely because they appear on a resume.
4. Generate proposals. The app composes wording from **whole confirmed clauses**, not a free-form model transcript. A role-level tool, a JD term or two adjacent metrics cannot establish causation. Evidence that cannot be bound to the win is withheld. Requests for evidence do not contain the rejected draft. Three to five distinct verified wins is the target, not a minimum filled with invented bullets.
5. Compare, edit and verify, accept, reject or undo. Editing evidence is a separate, explicit action. Editing a *proposal* never edits the resume; the verification result—not a browser guess—sets its badge. Unsupported paraphrases can be withheld even if they sound plausible. Update the proof rather than accepting a weaker fact check. Only the accepted bullet's wording and framework are applied; a changed source, target, mask or layout requires fresh review.

**API.** `POST /api/tailor-resume` accepts `{resume, target, maskCurrent, edit?}`. `target` has `description`, `jobUrl`, `mission`, `values[]`, `businessProblems[]`, and `terms[{term, acronym, tier:1|2|3}]`. To verify an edit, pass `{roleId, bulletId, sourceVersionHash, text, framework}`. The response contains `proposals`, `honestGaps`, `evidenceRequests`, and `mode`, never the resume. An edit with insufficient proof returns no proposal; a stale edit returns 409. A malformed request, oversized body or invalid/ambiguous profile returns 400, 413 or 422. Requests/responses are ephemeral; no profile store, logs of request bodies, or response caching. Keep deployment request-body tracing disabled as well.

**Optional model ranking.** No provider key is needed to use the complete local proof, composition, diff or approval flow. With `TAILOR_OPENAI_API_KEY`, `TAILOR_OPENAI_MODEL` (a Chat Completions model with JSON-object support), and `TAILOR_ZERO_RETENTION=confirmed` set **server-side**, the server may ask a model to *rank* multiple safe alternatives. Only enable this with an approved zero-retention organization/project. The model sees a closed vocabulary of target and candidate concepts plus relative relevance and ephemeral option ordinals—not pasted prose, IDs, names, dates or financial figures. It can return only a permutation/subset of options; it cannot author claims or approve edits. Invalid results, timeouts, and provider errors fall back to local ranking. `store:false` alone is not a retention guarantee. No production credentials are needed by the tests.

**Rendering and privacy.** All four templates and both downloads continue to use the canonical scope formatter; it is not an evidence source. A maximum of **27 words**, not 28, applies to final bullets. The two-line audit uses the real PDF renderer's font metrics, indent, body size and margins; Word can reflow depending on installed fonts. Neither the badge nor the audit is an ATS vendor certification. Preview and both downloads place the supplied email, phone, location, LinkedIn and optional portfolio directly under the display name in the main document body, before the headline. URLs are visible plain text. The Unicode PDF gate still applies. Model requests exclude contact details; downloads exclude private evidence, drafts, target data and editor controls. A role mask never silently rewrites the private original.

## Scope & Attainment Header
Renders a compact plain-text header directly under each role line (`Job Title | Company | Location` + right-aligned `MM/YYYY – MM/YYYY`) and above Bullet 1:

```
Scope: Mid-Market FinTech ($85K ACV · 4-mo cycle · 29% win rate) | Attainment: FY25: 127% ($3.1M/$2.45M) · FY24: 104% ($2.3M/$2.2M) · FY23: 91% ($1.6M/$1.75M) · President's Club
Scope: Enterprise FinTech (VP Finance/CFO) | Attainment: 134% Q3 SQO Quota · $4.2M Annual Qualified Pipeline Sourced
Scope: $6M Mid-Market Book (45 Accounts) | Metrics: 112% NRR · 94% GRR · $1.1M Expansion ARR
```
"Mask Raw Dollar Quotas" (`scopeHeader.confidentialityMode`) swaps raw dollars for percentages + a deal-size band:
`Scope: Mid-Market FinTech ($75K–$150K ACV · 4-mo cycle · 29% win rate) | Attainment: FY25: 127% · FY24: 104% · FY23: 91% · President's Club`

## Tab 4 — real-file ATS audit and export

`POST /api/ats-audit` builds your actual `.docx` and `.pdf` **in memory** with the canonical exporters (after the same minimise → mask → preflight pipeline), reads them back, runs 8 deterministic Pass / Warn / Fail checks and returns a transparent 0–100 **ATS Structural Readiness Score**. Nothing is stored, logged or returned as a file. If the export preflight would withhold the files, the response is `{ status: "blocked", preflight }` with a jump-to-fix target per issue and no files are generated.

| # | Check (weight) | Reads |
|---|---|---|
| 1 | Contact Visibility (14) | name + every supplied channel intact in the top body lines of both extractions |
| 2 | Linear Reading Order (16) | every block in order, per role: Role/Date → Scope & Attainment Header → Bullet 1…N |
| 3 | Standard Section Headers (10) | ATS-standard labels, each on its own line; Heading 2 style in the `.docx` |
| 4 | Date Parsability (12) | MM/YYYY or Present, `datesConfirmed`, chronology, intact in both files |
| 5 | DOCX XML Hygiene (12) | `word/document.xml` + package parts: no `<w:tbl>`, text boxes, drawings, header/footer parts, fields, hidden text; ATS-safe fonts, ≥10pt, 0.5–1.0in margins |
| 6 | PDF Encoding & Selectable Text (10) | pdf-parse text layer, no images/links, base-14 WinAnsi `?` substitutions (→ **recommends .docx**) |
| 7 | Target Keyword Coverage & Anti-Stuffing (12) | Tier 1/2/3 terms + full-term/acronym pairs; >5 identical occurrences is flagged. Excluded (N/A) with no target. Gaps are never added or treated as evidence |
| 8 | Export Integrity & Masking Safety (14) | <2 MB, clean `FirstName-LastName-TargetRole-Resume.ext`, no UI metadata/scaffolds/STAR notes, no leaked dollars in masked roles or document text |

Score = Σ earned ÷ Σ applicable weight (pass = full, warn = half, fail = 0, N/A excluded). The request carries only what the files render: the browser strips `interviewStarNotes`, `rawText`, `confirmedWin` and `verifiedMetrics` first, and sends only the keyword tiers / platform / recommended format / job title of the target (never JD or mission text). The Tab 4 UI shows the score card, the 8 rows with **Jump to Fix**, a **What the ATS Actually Sees** viewer (extracted `.docx` / `.pdf` text; Tier 1 matches highlighted in the viewer only), vendor-aware downloads (**.DOCX (Recommended)** for Workday/Taleo/iCIMS/SmartRecruiters/Unknown, both for Greenhouse/Lever; any PDF `?` substitution overrides to .docx and keeps the confirmation gate) and auto-clears results when text, template, masking or target change.

**Honest coverage:** these checks verify real local extraction (`mammoth` + WordprocessingML XML + `pdf-parse`) and structural best practices. They are not an official certification from, and do not guarantee a pass in, Workday, Taleo, Greenhouse, Lever, iCIMS or any other vendor's parser.

Download names: `options.filenameStyle: "ats"` (+ optional `options.targetRole`) on the export routes yields `FirstName-LastName-TargetRole-Resume.<ext>`; omitted keeps the legacy `First_Last_Resume`.

## Tab 5 — LinkedIn Sync & Recruiter Parity

`POST /api/linkedin-sync` writes a buyer-safe, search-weighted LinkedIn companion from the canonical resume and audits it — and, optionally, your pasted **live** profile — the way a Workday / Greenhouse reviewer compares the two side by side. Deterministic with **no API key**; nothing is stored, logged or cached (`Cache-Control: no-store`).

**Request** `{ resume, target?, options?: { maskCurrentRoles?, resumeMaskCurrentRoles? }, existingLinkedinText? }`. `maskCurrentRoles` is LinkedIn **Confidentiality Mode** for current roles and **defaults to `true`** ("Currently Employed / Actively Prospecting — Mask Internal Dollar Quotas"). `target` is the keyword slice of the analyzed `TargetCompanyProfile` (`toAuditTarget`) — prioritization only, never evidence. `existingLinkedinText` (≤ 30,000 chars) is parsed in memory for the parity audit and never echoed back or sent to a provider.

**Gate.** The canonical preflight runs first; `DEMO_PROFILE`, `DATES_UNCONFIRMED`, `UNRESOLVED_PLACEHOLDER` and `STAR_NARRATIVE` return `{ status: "blocked", preflight }` with Jump-to-Fix targets and **zero** provider calls. A masked role's raw-$ bullet is not a gate — that highlight is withheld per field instead.

**Output (strict channel separation).**
- **Headline ≤ 220 chars**: verified title (the target title only if you actually held it) | ICP/segment | verified methodology/tool/domain keywords ordered by the target's tiers | one buyer-safe anchor (rank/Club, the full multi-year attainment series — never a cherry-picked year — paired NRR · GRR, …). Lowest-priority keywords are dropped first.
- **About**: a buyer-focused hook with verified Tier-1 terms inside the first ~265 characters (`foldIndex`, `aboveFold`, `tier1AboveFold`), then proof points from each role's Scope & Attainment Header and a verified tools line.
- **Experience** per role: exact resume title, company and MM/YYYY dates; a 2–3 sentence **buyer-safe opening** (who you sell to / support, verified scope, deal-size *band* — never internal $); **3–5 recruiter highlights**: the role's scorecard line plus bullets adapted as `outcome — approach` (connector swapped, `by` dropped). A verbatim-copy guard rejects anything that equals or contains a resume bullet; a bullet that cannot be adapted is withheld with a rewrite request, never padded or paraphrased. Tools are only those named in the candidate's own text or selected on the role's scorecard.
- **Pinned skills (5–10)**: candidate-verified titles, methodologies, tools, skills and certifications, ranked by target tier. Target requirements without resume evidence are returned as `honestGaps` (the same `honestGaps()` the tailoring flow uses) and are never pinned or written into public copy.

**Confidentiality (fail-closed).** Effective mask = per-role flag OR (Confidentiality Mode AND current role) — the PR #1 additive rule. Masked roles use percentages, ranks and the standard ACV bands (`$25K/$75K/$150K/$300K/$500K/$1M` edges, or the role's custom band); raw quota, closed, pipeline, book and expansion dollars are omitted. While any role is masked, Headline, About and Pinned Skills are dollar-free too. A post-generation scan with `moneyFigures.ts` (`findRawDollarFigures`) withholds any offending line, sentence or highlight and reports the snippet — it never invents a replacement number.

**Parity audit** (`parity.generated`, `parity.live`), Pass / Warn / Fail: 1 exact job title (inflation = fail, abbreviation = warn), 2 exact MM/YYYY dates (year-only = warn), 3 metric & attainment consistency (every %, $ and ACV band must match an exact resume figure; inflated or contradicting = fail), 4 confidentiality leak (raw $ in masked copy / masked parts of the live profile), 5 honest-gap & zero-fabrication (JD-only terms, STAR prose; private interview notes are checked **in the browser only**). `recruiterView` gives the side-by-side rows. These are local consistency checks, not a Workday or Greenhouse feature or certification.

**Optional polish.** With `TAILOR_OPENAI_API_KEY`, `TAILOR_OPENAI_MODEL` and `TAILOR_ZERO_RETENTION=confirmed` set server-side, the Headline, About hook and openings may be rephrased. The packet carries only those already-scanned strings with employers replaced by `Company N`; never contact channels, the name, STAR notes, drafts, private evidence, bullets/highlights, the live paste, JD text or mission. A polished field is accepted only if it keeps every number, tool, title and employer token and adds none, stays in its limit, has no STAR/scaffold and no raw $ when masked; otherwise the verified wording stays.

**Privacy & exports.** The browser sends a withheld identity (`projectForLinkedIn`) without notes, drafts or `confirmedWin`; the server strips them again and reports `privateFieldsDiscarded`. LinkedIn output lives only in Tab 5 state — it is not part of `ResumeData`, and `.docx` / `.pdf` downloads extract to identical text with or without a sync, even if LinkedIn output is attached to the request (tested).

## Layout
| Path | Role |
|---|---|
| `src/lib/resume/scopeHeader.ts` | THE formatter (HTML, docx, pdf all call it) + masking + warnings |
| `src/lib/resume/mask.ts` | `applyMaskToCurrentRoles` (preview toggle), `isRoleMasked` / `applyEffectiveMasks` (per-role OR global current-role) |
| `src/lib/resume/moneyFigures.ts`, `bulletChecks.ts` | Shared detectors: raw $/quota figures, `[...]` scaffolds, STAR narrative openers |
| `src/lib/resume/profile.ts` | `createBlankResume()` (real, empty) vs. the flagged fictional demo |
| `src/lib/export/preflight.ts` | **Hard export gate** (see below); also the tailoring evidence gate |
| `src/lib/export/prepare.ts`, `handlers.ts` | Validate → minimize → preflight → mask → render; the routes are one-line wrappers |
| `src/lib/export/client.ts` | Browser export client: strips private fields before sending, maps server outcomes for the UI |
| `src/lib/export/resumeBlocks.ts` | Shared block model + per-template section order. Both exporters walk it |
| `src/lib/export/docx.ts` | Native OpenXML: right tab stops, Word list bullets, no tables/boxes/headers/footers |
| `src/lib/export/pdf.ts` | pdf-lib text-layer PDF, classic xref, per-glyph measuring |
| `src/app/api/export-docx`, `export-pdf` | `POST { resume, options?: { maskCurrentRoles?, acceptPdfCharacterSubstitution? } }` |
| `src/components/templates/*` | ClassicExecutive, ModernTech, CorporateStandard, HybridPivot |
| `src/lib/audit/*` | Real-bytes ATS simulator: `extract.ts` (mammoth/JSZip/pdf-parse), `checks.ts` (8 checks + score), `keywords.ts`, `service.ts` (`/api/ats-audit`), `client.ts` (request builder, Jump-to-Fix ids, download plan) |
| `src/lib/export/filename.ts` | `fileBaseFor` (legacy) and `atsFilename` (`First-Last-Role-Resume.ext`) |
| `src/components/editor/Tab4AtsAuditExport.tsx` | Tab 4 — ATS Audit & Export |
| `src/lib/linkedin/*` | LinkedIn sync: `generate.ts` (deterministic copy), `confidentiality.ts` (fail-closed scan), `parity.ts` (live parser + 5 checks + Recruiter View), `provider.ts` (optional guarded polish), `service.ts` (`/api/linkedin-sync`), `client.ts` / `privacy.ts` (browser request, local notes check) |
| `src/components/editor/Tab5LinkedInSync.tsx` | Tab 5 — LinkedIn Sync & Recruiter Parity (`tab-5-panel`) |
| `src/app/preview/page.tsx` | Live preview + mask toggle + template picker; Tab 1 / 2 / 4 / 5 panels |
| `src/lib/schema/resumeSchema.ts` | Canonical schema + additive fields (see below) |

## Changes to the canonical schema (all additive / defaulted)
- `sdr.attainmentPeriodLabel`, `sdr.quotaMetric`, `sdr.pipelineWindowLabel`
- `ae.acvBand` (`{minUsd,maxUsd}|null`; null = derived standard band when masking)
- `templateSettings.templateId` now `ClassicExecutive | ModernTech | CorporateStandard | HybridPivot`; legacy ids are mapped (`EXECUTIVE_COMPACT→ClassicExecutive`, `MODERN_LINEAR→ModernTech`, `CLASSIC_CHRONOLOGICAL→CorporateStandard`, `GTM_SCORECARD→HybridPivot`)
- `formatScopeHeaderLines()` keeps its signature but now returns one labelled paragraph (0 or 1 string). Canonical test 3 updated to the new contract.
- Tab 1 editor: toggle relabelled "Mask Raw Dollar Quotas", inputs for the new fields, formatter warnings under the live preview.

## Pre-export preflight (release blockers from the Dec 5 audit)
Both exports run `preflightResume()` before anything is rendered. It never rewrites the user's text — it reports the role and field, returns `422 { preflight: [...] }` and no file. Drafts stay editable in the UI (inline "Draft — blocked from export" notes + a "Fix before exporting" list).

| Code | Blocks when |
|---|---|
| `UNRESOLVED_PLACEHOLDER` | outgoing text contains a `[...]` scaffold such as `[YOUR PIPELINE $]` |
| `STAR_NARRATIVE` | a bullet opens like a Situation/Task story, even when tagged XYZ or CAR |
| `MASK_DOLLAR_LEAK` | a role is masked (its own flag **or** the global current-role toggle) and its header, segment/persona text or any bullet still shows a raw $/quota figure; while any mask is active the headline, summary and other document text are checked too. Deal-size bands (`$75K–$150K`, `Under $25K`, `$1M+`, or the role's own band) are the masked form and are allowed |
| `BULLET_TOO_LONG` | a nonempty final bullet contains more than 27 words |
| `DEMO_PROFILE` | the profile is the fictional demo (`profileSource: "demo"`, or an `@example.com` contact) |
| `DATES_UNCONFIRMED` | a role's auto-filled `01/2024 – Present` defaults were never confirmed (`datesConfirmed: false`) |

The dollar check is a **best-effort, fail-closed heuristic** (`moneyFigures.ts`): it normalizes text (NFKC, zero-width, look-alike letters), recognizes symbol/ISO-code/word amounts, many magnitude spellings (`3.1 mil`, `3,1 Mrd.`, `25 lakhs`, `850 grand`), written-out amounts, scale statements (`USD millions`) and big bare numbers in any grouping (`2 450 000`, `2.450.000`) — but ignores percentages, years, ranks, product versions and counts of things (`12,000 tickets`, `ISO 27001`). It can still block an ambiguous non-money number (a bullet naming "3M"); the message quotes the exact snippet so the user can reword. It will not catch every possible phrasing — treat a passing preflight as "no known raw figure", not a legal guarantee.

`preflightForTailoring()` applies only the last two (evidence) checks, so `/api/tailor-resume` cannot treat fixtures or default dates as facts.

Masking semantics: a role's own `confidentialityMode` is always honored; `options.maskCurrentRoles: true` adds masking to every current role; `false`/omitted never *un*masks a per-role mask (it used to override it).

PDF Unicode gate: if the base-14 fonts cannot encode a character (e.g. `ł`, `ś`, `ż` in a candidate name) the PDF route answers `409 { error: "PDF_UNENCODABLE_CHARACTERS", characters, recommendation: "docx" }` and sends no file. The UI shows the characters, recommends the `.docx` (which keeps them) and only downloads a `?`-substituted PDF after explicit acceptance (`options.acceptPdfCharacterSubstitution`).

Privacy: the browser strips `interviewStarNotes` and `rawText` from export requests; the server drops them again before rendering. The home screen separates **Start my profile** (blank, nothing pre-filled) from **Try the fictional demo** (exports disabled).

GENERAL track: `Scope: <segment> (<stakeholders>) | Metrics: <KPI summary> · <typed domain KPIs>`; `scopeHeader.general.kpis[]` = `{label, value, unit, period}` with any unit (`days`, `hours`, `defects`, `units/day`, `ms`, `%`, `x`, `USD`). It never reads the SDR/AE/CS scorecards.

## Run
```
npm ci           # zod MUST stay on v3 (canonical schema uses errorMap); TypeScript must be ^6 for Next 15
npm test         # formatter, mask, preflight, privacy, PDF gate, and a 4-template × 2-format × 5-scenario matrix re-extracted with mammoth/WordprocessingML, pdf-parse and poppler
npm run build && npx next start -p 3100
node scripts/e2e-http.ts   # hits both real routes and re-extracts the downloaded bytes
node scripts/e2e-audit-http.ts   # /api/ats-audit across 4 templates x masked/unmasked, parity with the downloads
node scripts/e2e-linkedin-http.ts   # /api/linkedin-sync masked/unmasked + live parity + demo gate; 8 downloads unaffected
node scripts/export-samples.ts samples   # 4 templates x masked/full x docx/pdf
```

## Gotchas worth knowing
- `mammoth`, `jszip` and `pdf-parse` are runtime `dependencies` (the audit and the resume importer use them in route handlers), so `npm ci --omit=dev` works.
- **pdf-parse 1.1.1 (pdf.js 1.10) reads a Buffer's whole underlying ArrayBuffer and ignores `byteOffset`.** Pooled Buffers (`fs.readFileSync`, `Buffer.from`) make it parse random memory ("bad XRef entry"). Always pass `new Uint8Array(bytes)`. Import it as `pdf-parse/lib/pdf-parse.js`.
- pdf-lib `widthOfTextAtSize` subtracts kerning but `drawText` doesn't apply it; the exporter measures per glyph.
- PDF uses base-14 fonts (Arial/Helvetica/Calibri/Verdana → Helvetica; Georgia/Garamond/Times → Times). Non-WinAnsi characters become `?`; the PDF route now refuses to do that silently (see the PDF Unicode gate above) and reports accepted substitutions via `X-Export-Substituted-Chars` / `X-Export-Substituted-List`.
- The mask rewrites the HEADER only. Bullets and free text are never edited silently: a masked role whose bullet/segment still shows a raw figure is withheld by the preflight (`MASK_DOLLAR_LEAK`) until the user rewords it. `MASK_BULLET_DOLLARS` remains a live-preview hint.
- Exporter tests use `asUserProfile()` / `withMaskSafeCurrentRoleBullets()` from `sampleResume.ts`; the raw fixture is flagged `demo` and is (correctly) refused by the export routes.

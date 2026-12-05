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
| `src/app/preview/page.tsx` | Live preview + mask toggle + template picker + downloads |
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
node scripts/export-samples.ts samples   # 4 templates x masked/full x docx/pdf
```

## Gotchas worth knowing
- **pdf-parse 1.1.1 (pdf.js 1.10) reads a Buffer's whole underlying ArrayBuffer and ignores `byteOffset`.** Pooled Buffers (`fs.readFileSync`, `Buffer.from`) make it parse random memory ("bad XRef entry"). Always pass `new Uint8Array(bytes)`. Import it as `pdf-parse/lib/pdf-parse.js`.
- pdf-lib `widthOfTextAtSize` subtracts kerning but `drawText` doesn't apply it; the exporter measures per glyph.
- PDF uses base-14 fonts (Arial/Helvetica/Calibri/Verdana → Helvetica; Georgia/Garamond/Times → Times). Non-WinAnsi characters become `?`; the PDF route now refuses to do that silently (see the PDF Unicode gate above) and reports accepted substitutions via `X-Export-Substituted-Chars` / `X-Export-Substituted-List`.
- The mask rewrites the HEADER only. Bullets and free text are never edited silently: a masked role whose bullet/segment still shows a raw figure is withheld by the preflight (`MASK_DOLLAR_LEAK`) until the user rewords it. `MASK_BULLET_DOLLARS` remains a live-preview hint.
- Exporter tests use `asUserProfile()` / `withMaskSafeCurrentRoleBullets()` from `sampleResume.ts`; the raw fixture is flagged `demo` and is (correctly) refused by the export routes.

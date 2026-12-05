# Scope & Attainment Header — templates, preview toggle, .docx/.pdf exporters

Built on the canonical `ResumeData` schema (v2026.2) from the "GTM Resume Builder Schema and UI" thread.

## What it does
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
| `DEMO_PROFILE` | the profile is the fictional demo (`profileSource: "demo"`, or an `@example.com` contact) |
| `DATES_UNCONFIRMED` | a role's auto-filled `01/2024 – Present` defaults were never confirmed (`datesConfirmed: false`) |

The dollar check is a **best-effort, fail-closed heuristic** (`moneyFigures.ts`): it normalizes text (NFKC, zero-width, look-alike letters), recognizes symbol/ISO-code/word amounts, many magnitude spellings (`3.1 mil`, `3,1 Mrd.`, `25 lakhs`, `850 grand`), written-out amounts, scale statements (`USD millions`) and big bare numbers in any grouping (`2 450 000`, `2.450.000`) — but ignores percentages, years, ranks, product versions and counts of things (`12,000 tickets`, `ISO 27001`). It can still block an ambiguous non-money number (a bullet naming "3M"); the message quotes the exact snippet so the user can reword. It will not catch every possible phrasing — treat a passing preflight as "no known raw figure", not a legal guarantee.

`preflightForTailoring()` applies only the last two (evidence) checks, so a future `/api/tailor-resume` cannot treat fixtures or default dates as facts.

Masking semantics: a role's own `confidentialityMode` is always honored; `options.maskCurrentRoles: true` adds masking to every current role; `false`/omitted never *un*masks a per-role mask (it used to override it).

PDF Unicode gate: if the base-14 fonts cannot encode a character (e.g. `ł`, `ś`, `ż` in a candidate name) the PDF route answers `409 { error: "PDF_UNENCODABLE_CHARACTERS", characters, recommendation: "docx" }` and sends no file. The UI shows the characters, recommends the `.docx` (which keeps them) and only downloads a `?`-substituted PDF after explicit acceptance (`options.acceptPdfCharacterSubstitution`).

Privacy: the browser strips `interviewStarNotes` and `rawText` from export requests; the server drops them again before rendering. The home screen separates **Start my profile** (blank, nothing pre-filled) from **Try the fictional demo** (exports disabled).

GENERAL track: `Scope: <segment> (<stakeholders>) | Metrics: <KPI summary> · <typed domain KPIs>`; `scopeHeader.general.kpis[]` = `{label, value, unit, period}` with any unit (`days`, `hours`, `defects`, `units/day`, `ms`, `%`, `x`, `USD`). It never reads the SDR/AE/CS scorecards.

## Run
```
npm i            # zod MUST stay on v3 (canonical schema uses errorMap); TypeScript must be ^6 for Next 15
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

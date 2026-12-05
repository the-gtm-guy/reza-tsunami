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
| `src/lib/resume/mask.ts` | `applyMaskToCurrentRoles` (preview toggle / API option) |
| `src/lib/export/resumeBlocks.ts` | Shared block model + per-template section order. Both exporters walk it |
| `src/lib/export/docx.ts` | Native OpenXML: right tab stops, Word list bullets, no tables/boxes/headers/footers |
| `src/lib/export/pdf.ts` | pdf-lib text-layer PDF, classic xref, per-glyph measuring |
| `src/app/api/export-docx`, `export-pdf` | `POST { resume, options?: { maskCurrentRoles?: boolean } }` |
| `src/components/templates/*` | ClassicExecutive, ModernTech, CorporateStandard, HybridPivot |
| `src/app/preview/page.tsx` | Live preview + mask toggle + template picker + downloads |
| `src/lib/schema/resumeSchema.ts` | Canonical schema + additive fields (see below) |

## Changes to the canonical schema (all additive / defaulted)
- `sdr.attainmentPeriodLabel`, `sdr.quotaMetric`, `sdr.pipelineWindowLabel`
- `ae.acvBand` (`{minUsd,maxUsd}|null`; null = derived standard band when masking)
- `templateSettings.templateId` now `ClassicExecutive | ModernTech | CorporateStandard | HybridPivot`; legacy ids are mapped (`EXECUTIVE_COMPACT→ClassicExecutive`, `MODERN_LINEAR→ModernTech`, `CLASSIC_CHRONOLOGICAL→CorporateStandard`, `GTM_SCORECARD→HybridPivot`)
- `formatScopeHeaderLines()` keeps its signature but now returns one labelled paragraph (0 or 1 string). Canonical test 3 updated to the new contract.
- Tab 1 editor: toggle relabelled "Mask Raw Dollar Quotas", inputs for the new fields, formatter warnings under the live preview.

## Run
```
npm i            # zod MUST stay on v3 (canonical schema uses errorMap); TypeScript must be ^6 for Next 15
npm test         # 37 tests: formatter, mask, OpenXML structure, mammoth, pdf-parse, poppler cross-check
npm run build && npx next start -p 3100
node scripts/e2e-http.ts   # hits both real routes and re-extracts the downloaded bytes
node scripts/export-samples.ts samples   # 4 templates x masked/full x docx/pdf
```

## Gotchas worth knowing
- **pdf-parse 1.1.1 (pdf.js 1.10) reads a Buffer's whole underlying ArrayBuffer and ignores `byteOffset`.** Pooled Buffers (`fs.readFileSync`, `Buffer.from`) make it parse random memory ("bad XRef entry"). Always pass `new Uint8Array(bytes)`. Import it as `pdf-parse/lib/pdf-parse.js`.
- pdf-lib `widthOfTextAtSize` subtracts kerning but `drawText` doesn't apply it; the exporter measures per glyph.
- PDF uses base-14 fonts (Arial/Helvetica/Calibri/Verdana → Helvetica; Georgia/Garamond/Times → Times). Non-WinAnsi characters become `?` (reported via `X-Export-Substituted-Chars`).
- The mask rewrites the HEADER only. Bullets containing `$` are never edited silently; they raise a `MASK_BULLET_DOLLARS` warning.

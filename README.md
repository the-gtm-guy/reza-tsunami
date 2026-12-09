# reza-tsunami — ATS-Proof Resume & GTM Career Builder

Built on the canonical `ResumeData` schema (v2026.2) from the "GTM Resume Builder Schema and UI" thread. Everything runs **in memory** (no database, no file writes, no request-body logging) and works fully with **zero API keys**.

## Architecture at a glance (Tabs 1–6)

One Zod-validated `ResumeData` object drives every tab; each channel gets its own projection, so private material never crosses into a public one.

| Tab | Route | What it does | Channel rule |
|---|---|---|---|
| 1 — My Profile | `/api/parse-resume`, `/api/guardrails/commercial-scan` | In-memory .pdf/.docx/.txt import, GTM role tracks, Scope & Attainment Header, guardrail tips | `datesConfirmed`, demo vs. real profile |
| 2 — Target & Tailor | `/api/analyze-target`, `/api/tailor-resume` | SSRF-safe JD/company analysis; verified XYZ/CAR proposals in an approval diff | Target = prioritization only; contact never sent to a model |
| 4 — ATS Audit & Export | `/api/ats-audit`, `/api/export-docx`, `/api/export-pdf` | Real-bytes audit (8 checks) and the downloads | Contact block in the body; STAR banned; notes never exported |
| 5 — LinkedIn Sync | `/api/linkedin-sync` | Buyer-safe Headline/About/Experience/Skills + parity audit | Confidentiality Mode ON for current roles; notes never sent |
| 6 — STAR Interview Prep | `/api/star-interview-prep` | 60–90 s STAR scripts + **private** brag book (.md / .pdf) | The ONLY reader of `interviewStarNotes` and unmasked numbers; no contact sent |
| — | `/api/health` | Readiness probe | No secrets / env values |

All `/api/*` responses carry `Cache-Control: no-store` and pass through an in-memory sliding-window rate limiter (see **Production hardening**).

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

### SDR/BDR multi-period quota history and Monthly cadence
`sdr.attainmentCadence` is `MONTHLY | QUARTERLY | ANNUAL` (shown as Monthly, Quarterly, Annual). It is **how often the quota resets**, never a period label: a Monthly quota can still be logged as Q1–Q4, H1/H2, FY or single months, always with a year.

`sdr.quotaPeriods` is optional (no default, so legacy single-period drafts and fixtures parse to the identical object). Each row is one atomic unit `{ id, year (1990–2035), periodLabel (Q1–Q4 | H1 | H2 | FY | Jan–Dec | custom ≤12 chars), attainmentPct?, pipelineSourced? }`:

```
Scope: Enterprise FinTech (VP Finance/CFO) | Attainment: Q1 2026: 97% · Q4 2025: 128% · Q3 2025: 134% ($1.4M pipeline) · Q2 2025: 112% · Q1 2025: 105% (Monthly quota, SQO) · $4.2M Annual Qualified Pipeline Sourced
Masked:  Scope: … | Attainment: Q1 2026: 97% · Q4 2025: 128% · Q3 2025: 134% · Q2 2025: 112% · Q1 2025: 105% (Monthly quota, SQO)
```
- **One reader, one sorter** (`src/lib/resume/quotaPeriods.ts`): newest first (year desc, then FY > H2 > Q4 > Q3 > H1 > Q2 > Q1 and Dec → Jan; custom labels last). `quotaPeriodsOf()` falls back to the legacy `attainmentPeriodLabel` / `sqoOrMeetingAttainmentPct` / `pipelineSourcedUsd` when no rows exist. When both exist the header uses the rows, keeps the legacy figure in the data, and warns (`QUOTA_LEGACY_NOT_SHOWN`) so it can be moved into a row.
- **Honest by construction:** sub-100% periods print exactly as entered (also when masked). Duplicate `(year, label)` rows warn (`QUOTA_PERIOD_DUPLICATE`, scanner `SDR_DUPLICATE_QUOTA_PERIOD`) and never verify as tailoring evidence. A row without a valid year/label is left out of the preview header, warned, and refused by the schema (422 with the path) at download time.
- **Masking:** masked output omits every per-period and role-level pipeline `$` and keeps cadence, years, labels and percentages.
- **Gate 1:** each row is its own evidence atom bound to the exact period text (`Q3 2025`); Q3 2025's 134% cannot verify as Q1 2025, 2024, a period-less claim or a two-period blend. Only a Monthly cadence adds the wording "monthly quota"; "quarterly quota" never verifies under Monthly.
- **Downstream:** the Commercial Guardrail Scanner treats rows as attainment proof (gentle tip for one isolated period on a multi-year role); LinkedIn highlights list every period (no `$` when masked) and the headline states the whole logged range (`Quota attainment 97%–134% across 5 periods (Q1 2025–Q1 2026)`) instead of one quarter; the private brag book lists every period unmasked and any period below 100% unlocks a missed-quarter recovery question.
- **`+ Add Role`:** Role #1 starts as the current role; every later role starts as a past role (`isCurrentRole: false`, empty unlocked `endDate`, dates unconfirmed) via `src/lib/resume/newRole.ts`.

### AE quarters and SDM team attainment periods (under-a-year tenure)
A candidate with less than a year in a role can log attainment by Quarter + Year on the **Account Executive** and **Sales Development Manager** scorecards too. Both are optional with NO default, so legacy drafts and fixtures parse to the identical object.

- **AE:** each `ae.multiYearAttainment` row gains an optional `periodLabel` (`FY | Q1 | Q2 | Q3 | Q4 | H1 | H2`). Omitted and `FY` both mean a full year, exactly as before. A quarter/half row needs a year in `fiscalYear` (`2026` or `FY26`), because the figure is bound to that period; the schema refuses a quarter with no year (422 with the path). Tab 1 adds a **Period** dropdown beside the Year box and the button now reads `+ Add Year / Quarter` (hint: "Under 1 year in this role? Log Q1–Q4 + Year instead of a full fiscal year.").
- **SDM:** `sdm.quotaPeriods` is the same atomic row as the SDR/BDR one (`{ id, year, periodLabel, attainmentPct?, pipelineSourced? }`; here `pipelineSourced` is TEAM pipeline) and sits beside, never instead of, the overall `teamQuotaAttainmentPct`. Tab 1 adds `+ Add Quota Period` under the Sales Development Manager scorecard.
- **Header** (still `buildScopeHeader` only): newest first, by year then FY > H2 > Q4 > Q3 > H1 > Q2 > Q1.
  `Attainment: Q3 2026: 118% ($295K/$250K) · Q2 2026: 105% ($262.5K/$250K) · Q1 2026: 96% ($240K/$250K)` (AE) and
  `Attainment: Q3 2026: 118% ($1.4M team pipeline) · Q2 2026: 105% · Q1 2026: 96% (Team quota) · 112% Team Quota Attainment · …` (SDM). Masked output omits closed-won, quota and per-period pipeline `$` and keeps period, year and `%` (sub-100% included). Full-year AE rows render, sort and verify exactly as before. A quarter with no year is left out and warned; a repeated `(year, period)` warns (`QUOTA_PERIOD_DUPLICATE`).
- **Gate 1:** every AE quarter row and SDM period row is its own evidence atom bound to the exact period text (`Q3 2026`). Q3 2026's 118% cannot verify as Q1 2026, `FY26`, 2026, another year, a period-less claim or a two-period blend; duplicate `(year, period)` rows verify neither row. The SDM's team figures never verify on an AE role and vice versa.
- **Commercial Guardrail Scanner:** logged quarters are honest attainment proof, so a role under 12 months is never penalised for lacking two fiscal years. A multi-year AE role that lists one isolated quarter (or one year, or quarters from a single year only) still gets the gentle `AE_SINGLE_PEAK_YEAR_ON_MULTI_YEAR_ROLE` tip. New warnings: `AE_DUPLICATE_ATTAINMENT_PERIOD`, `SDM_DUPLICATE_QUOTA_PERIOD`; period rows count as the SDM's team outcome.
- **LinkedIn (Tab 5):** highlights list every period (no `$` when masked); with 2+ logged periods the headline states the whole range (`Quota attainment 96%–118% across 3 periods (Q1 2026–Q3 2026)`, `Team quota attainment …` for an SDM), never one quarter. Full-year-only AE drafts keep the legacy anchor.
- **STAR prep (Tab 6):** the private brag book lists every quarter unmasked; any AE, SDM or SDR period below 100% unlocks the missed-quarter recovery question (quarter wording for a quarter, the original year wording for a full year).

## Eight role tracks, mixed histories and Transferable Pivot Mode
`ResumeData.roleTrack` is the **Target Role Track** — the role the candidate is applying for. Each job's `roleTrackOverride` is **that job's own scorecard** ("what you actually did here"). A role is always rendered, audited and used as evidence on `roleTrackOverride ?? roleTrack`, so an SDM can apply to SDR / BDR, Sales Enablement, RevOps or Sales Ops without any past job being re-scored as the target.

| Track | Scorecard | Header (unmasked → masked) |
|---|---|---|
| `SDR_BDR`, `ACCOUNT_EXECUTIVE`, `CUSTOMER_SUCCESS`, `GENERAL` | unchanged | unchanged |
| `SALES_DEVELOPMENT_MANAGER` | `scopeHeader.sdm`: teamSize, teamQuotaAttainmentPct, teamPipelineSourced ($), pctRepsAtQuota, avgRampTime, sqoConversionRate, programsAndCoaching, tools | `Scope: Enterprise NA (12 Reps Managed · VP Sales) \| Attainment: 112% Team Quota Attainment · 78% of Reps at Quota · $4.2M Team Pipeline Sourced · Avg Ramp: 45 days · 31% SQO Conversion` → team pipeline $ omitted |
| `SALES_ENABLEMENT` | `scopeHeader.enablement`: supportedOrgSize, rampTimeReduction, adoptionOrCertificationPct, winRateOrQuotaLift, programsBuilt, tools | `Scope: … (Supporting 65 AEs & 25 SDRs) \| Metrics: Ramp Time Cut: 33% · 92% Adoption/Certification · +6 pts win rate` → any raw $ clause withheld |
| `REVOPS` | `scopeHeader.revops`: orgOrRevenueScale, forecastAccuracyPct, funnelConversionLift, cycleOrEfficiencyGain, coreRemit, tools | `Scope: … ($40M ARR · 120 GTM headcount) \| Metrics: 95% Forecast Accuracy · …` → `120 GTM headcount` kept, `$40M ARR` dropped |
| `SALES_OPS_MANAGEMENT` | `scopeHeader.salesOps`: teamOrOrgSupported, forecastAccuracyPct, dealDeskSlaTurnaround, territoryQuotaScope, coreRemit, tools | `Scope: … (150-person sales org · $120M quota across 14 territories) \| Metrics: 94% Forecast Accuracy · Deal Desk SLA: 24 hours` → `14 territories` kept |

- **Backward compatible.** The four new sub-objects are `.optional()` (no default), so every pre-existing draft, fixture and localStorage profile parses to the identical object; `buildScopeHeader` reads blanks when they are absent. Every new field is optional and starts blank.
- **Masking** of free-text scorecard fields uses `stripMoneyClauses()` (`moneyFigures.ts`): the fail-closed detector runs per clause (`·`, `;`, `,`, `/`, `and`, `&`, `across`, `for` …); money-bearing clauses are dropped, everything else is kept, and unsplittable text is withheld entirely. The export preflight still re-checks the rendered header.
- **Tab 1.** "Target Role Track (The Role You Are Applying For)" shows all 8 tracks in a `grid-cols-1 sm:grid-cols-2 lg:grid-cols-4` grid. Changing it calls `retargetResume()`, which first pins roles that still follow the target implicitly, so no past scorecard flips. Each role card has "This Role's Scorecard Type (What You Actually Did Here)"; new roles get it set explicitly. Typing a title shows a one-click suggestion chip (`suggestScorecardForTitle`, e.g. "Title looks like Sales Development Manager — switch this role's scorecard?") — never applied automatically, and switching keeps every figure on every scorecard. Roles whose scorecard differs from the target show a **Transferable Pivot Mode** badge (`Transferable Bridge: Sales Development Manager → SDR / BDR`).
- **Guardrails** audit each role against its own scorecard. New rules: `SDM_VAGUE_TEAM_CLAIM`, `ENABLEMENT_VAGUE_PROGRAM_CLAIM`, `REVOPS_VAGUE_SYSTEMS_CLAIM`, `SALES_OPS_VAGUE_REPORTING_CLAIM` (warnings, only when the bullet has no proof for that track) and four `*_MISSING_*_SCORECARD` credibility tips when context is entered without any outcome.
- **Pivot** (`src/lib/resume/pivot.ts`): when the Target Role Track differs from the most recent role's scorecard, Tabs 2 and 3 recommend **HybridPivot** (Summary + Skills above Work Experience). Transferable themes come from a closed vocabulary per target track and count only when the candidate's own finished resume lines, that role's scorecard tags, or that role's scorecard fields show them.
- **Tailoring** (`/api/tailor-resume`): Gate 1 still decides every sentence. In pivot mode, verified wording that shows target-track themes ranks first within its role and carries `transferable` labels; the response adds `pivot` (bridges, verified themes, HybridPivot). Target-track tools the role never selected cannot be attested in a win (and naming an unattested product fails closed); JD-only tools stay in `honestGaps`. `TAILOR_RULES_VERSION` is `2026-12-06.3` (SDR/BDR quota-period atoms, then AE quarter and SDM team-period atoms).
- **LinkedIn (Tab 5)** frames the headline (`<verified title> | <Target> focus: <verified themes> | …`) and the About hook ("Now focused on … roles, bringing …") from verified themes only; experience titles, companies and dates stay identical to the resume (title parity passes) and honest gaps never appear in public copy.
- **STAR prep (Tab 6)** has question banks for all four new tracks and adds exactly one **career-transition** question in pivot mode, anchored to a verified line from the most recent off-target role; it never displaces the AE missed-target question.

## Tool catalog, per-role tool picker and job-targeted Skills sync
One source of truth — `src/lib/resume/toolCatalog.ts` — feeds Tab 1, the import parser, `/api/analyze-target`, tailoring Gate 1, LinkedIn Sync and STAR prep.

- **Catalog.** 48 presets in 7 categories: CRM & Inbound Routing · Prospecting & Data Enrichment · Sales Engagement, Email & Video · Conversation Intelligence & Enablement · Customer Success & RevOps Analytics · AI, Automation & GTM Engineering · Knowledge, Docs & Collaboration. `RECOMMENDED_TOOLS` holds the 8–10 quick-picks for each of the 8 role tracks.
- **ATS alias map.** `normalizeToolName()` / `TOOL_ALIAS_MAP`: `ChiliPiper → Chili Piper`, `SLACK → Slack`, `Close` / `Close.io → Close CRM`, `Sales Navigator` / `Sales Nav → LinkedIn Sales Navigator`, `Fireflies → Fireflies.ai`, `Anthropic` / `Claude → Anthropic (Claude)`, `OpenAI` / `ChatGPT → OpenAI (ChatGPT)`, `Github → GitHub` (any letter case). Skills, imported resumes, JD list items and custom entries all resolve through it, so variants never create duplicates.
- **Common-word guard.** `detectTools(text)` is the only free-text detector. Distinctive names (ZoomInfo, Chili Piper, …) match case-insensitively; the original English-word names (Outreach, Gong, Clay, Catalyst, Apollo, Seismic, Spiff) keep their exact-case rule; the new common-word names (Slack, Notion, Loom, Lavender, Make, Linear, Obsidian, Superhuman, bare `Close`, `Claude`, `Fireflies`) need **exact case plus product context** — a cue before ("using Slack", "in Notion", "tools like Loom"), a product noun after ("Slack channels", "Make scenarios", "Notion workspace") or a neighbouring confirmed tool in a list ("Salesforce, Slack, Notion"). "close deals", "the notion of", "pick up the slack", "make progress", "Make-A-Wish" and "Linear regression" never match. A whole value (a Skills entry, a picker selection) resolves through the alias map instead.
- **`scopeHeader.roleTools?: string[]`** (optional, no default → every existing draft parses identically; entries are alias-normalized, de-duplicated and validated on parse). Tools picked on a role for **any** track. `scorecardTagsFor()` returns the union of this and the track's legacy typed array, so Gate 1, gaps, LinkedIn, STAR prep, pivot themes and the guardrail scanner all see it. **Tools never enter `buildScopeHeader`** (Dec 5 rule): they belong in Skills and next to action verbs in XYZ `[Z]` clauses.
- **Tab 1 picker** (`RoleToolPicker.tsx`, every role, every track): selected chips (removable), recommended quick-picks first, instant search + "Browse all tools" drawer grouped by category, and `+ Add custom tool` (trim, alias-normalize, case-insensitive duplicates rejected, max 40 characters, raw `$` amounts and `[placeholders]` rejected). The old per-track tool chip blocks are gone; SDR keeps its two non-product motion tags.
- **Gate 1.** A tool counts only when it is selected on **that role** (preset or custom). Another employer's selected or attested tools, JD-only tools and Skills-list entries never count, and naming a catalog product (or any alias) a win did not attest fails closed — except when it is the role's own employer name ("Slack Technologies"). GENERAL keeps its original per-win attestation for names outside the original catalogue.
- **Job-targeted Skills sync** (`toolSync.ts`, `TargetToolSelector.tsx` in Tab 1's new Skills section; compact quick-sync in Tab 2 after analyzing a JD). The universe is the candidate's verified tools across roles. Badges: **Matches Target JD** (Tier 1–3), **Matches Target Track**, **Other Verified Tool**. "Apply Job-Relevant Tools to Resume Skills" keeps every non-tool skill, lists JD matches first then target-track matches (cap 12), and drops verified tools that are not job-relevant; manual toggles work per tool. JD tools you never verified are shown as gaps and never added.

## Removing a role and dark mode (workspace UI only)

**Remove role (Tab 1).** Every role card has an `×` (Remove role) button at the top right of its header.
A role that is exactly what `+ Add Role` created (no company, title, location, bullets, scope data, tools,
metrics or notes; the date placeholders and the scorecard the app set do not count) is removed in one click.
A role with any of that shows an inline `Remove role?` → `Confirm remove` / `Cancel` bar in the card header
(never `window.confirm`). After a removal a `Role removed — Undo` bar appears where the card was; `Undo`
puts the exact role back at its original array index, and any other edit (or `Dismiss`) clears the bar. With
one role left the button is disabled (`title="At least one role is required"`), so the resume never has 0 roles.
Remaining cards re-number, Tab 1's per-role UI state (STAR vault flag, metric drafts, imported-date warning,
dismissed title chips) is dropped, and the Tab 2/4/5/6 stale keys, which hash the whole resume, invalidate
results automatically. Rules live in `src/lib/resume/roleRemoval.ts` (pure, unit-tested).

**Dark mode.** A `Dark mode` toggle in the workspace header (`aria-pressed`) puts a `dark` class on `<html>`,
saves `"light" | "dark"` in `localStorage["reza-theme"]`, and on a first visit follows the OS
`prefers-color-scheme`. `THEME_INIT_SCRIPT` (`src/lib/ui/theme.ts`) runs in `<head>` before first paint, so there
is no white flash and no hydration mismatch (`<html suppressHydrationWarning>`; the toggle reads the real class
after mount). Tailwind v4: `@custom-variant dark (&:where(.dark, .dark *));` plus a palette remap in
`globals.css`: the editor styles everything with `--color-*` utilities, so dark mode remaps those variables once
(white → slate-900, page → slate-950, borders/text flip, every status tint mirrors) instead of duplicating `dark:`
classes. **The visual resume paper is white with dark ink in both themes** (`light-scope` restores the light
palette inside `PaperPreview`'s sheet, and the templates paint with inline styles), so it always matches the
white `.docx` / `.pdf`. The theme never reaches `ResumeData`, the templates or the exporters.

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

## Tab 6 — 60–90 second STAR interview prep & private brag book

`POST /api/star-interview-prep` turns the candidate's top **6–8 verified resume lines** into spoken STAR answers. Deterministic, no API key, nothing stored or logged.

**Request** `{ resume, target?, format?: "json" | "md" | "pdf", generatedOn?: "YYYY-MM-DD", options?: { acceptPdfCharacterSubstitution? } }`. The browser (`buildStarPrepRequestBody`) sends the private `interviewStarNotes`, confirmed-win evidence and the full unmasked scorecard — this private flow needs them — but **no contact channel** and no raw drafts (`projectForInterview`); the display name is kept only to title the brag book. Of the analyzed target only title, company name, mission, values, top business problems and keyword tiers are sent (`toInterviewTarget`). The server discards any contact/draft fields that arrive anyway and reports `PRIVATE_FIELDS_DISCARDED`.

**Gate.** Only the evidence gates apply: `DEMO_PROFILE` and `DATES_UNCONFIRMED` return `{ status: "blocked", preflight }` (Jump to Fix) with zero provider calls. STAR prose is welcome here, unlike exports/LinkedIn.

**Each card**
- **Resume headline** — the exact XYZ/CAR line the recruiter read. Lines that are not export-ready (`[...]` scaffold, STAR prose, > 27 words) are skipped and reported, never "fixed". At most 3 cards per role; fewer than 6 finished lines gives an honest `FEW_VERIFIED_WINS` request, never padding.
- **Likely behavioral question** from the role track's bank, chosen by the signals in that line (e.g. multi-threaded deal, cycle compression, qualification for AE; outbound signal workflow, pipeline, handoff for SDR; at-risk renewal, expansion, onboarding, scalable playbook for CS; process, cross-functional, data decision for General). Every AE role with a **below-100% year gets the missed-target recovery question**. A matching target business problem is folded into one question; values appear as an angle.
- **Spoken script (~150–210 words ≈ 60–90 s at 140 wpm)**: Situation 15–20% · Task 10% · Action 50% · Result 20–25%, with live per-part percentages. Sources, in order: the candidate's own STAR notes (verbatim), the private confirmed-win attestation, the resume line split into outcome/approach, and the **unmasked** Tab 1 scorecard with KPI + unit + period (all AE years including the miss; CS NRR always with GRR). One closing sentence ties the result to the target's own stated problem/value/mission when a target exists.
- **Zero fabrication.** Missing context becomes a highlighted `[Add your real context: …]` blank (trigger, ownership, 3 action steps, measurable result, the missing partner of NRR/GRR). A role-level tool or methodology is never attributed to a win — the candidate is asked whether it applied. Notes that match none of the role's lines are flagged (`NOTES_UNMATCHED`).

**Private brag book.** `format: "md"` returns `First-Last-Private-Interview-Brag-Book.md`, `format: "pdf"` a clean text-layer PDF (base-14, per-glyph metrics, a PRIVATE banner on every page). Both are headed **PRIVATE INTERVIEW BRAG BOOK (DO NOT UPLOAD TO ATS OR PUBLIC LINKEDIN)** and contain the unmasked multi-year scorecard table, the verified win list, every script and honest gaps to prepare for. Generated in memory; the PDF route answers `409 PDF_UNENCODABLE_CHARACTERS` (recommending the .md) instead of printing `?` unless the caller accepts substitution.

**Optional question polish.** With the same `TAILOR_OPENAI_*` + `TAILOR_ZERO_RETENTION=confirmed` attestation, only the likely-question wording may be rephrased. The packet carries the question text, its closed-vocabulary kind and track — never the name, contact channels, notes, resume lines, figures or scripts; the missed-target question is never sent. A rewording that changes a figure, adds a name or changes the sentence shape is discarded. Scripts are always assembled locally.

**Tab 6 UI** (`Tab6StarInterviewPrep.tsx`, `tab-6-panel`): spoken word count + estimated seconds and an on-target / blanks badge per card, 1-click **Copy script**, highlighted blanks, the private scorecard, honest gaps, and **Download Private Brag Book (.md / .pdf)**. Results clear automatically whenever `ResumeData` (including STAR notes) or the target changes.

## Production hardening

- **`GET /api/health`** → `{ status, service, time, uptimeSeconds, checks: { runtime, schema }, features }`. Never returns env values or secrets; exempt from rate limiting (load-balancer probes).
- **Rate limiting** (`src/middleware.ts`, `src/lib/security/rateLimit.ts`): in-memory sliding window over every `/api/*` route, keyed by the first `X-Forwarded-For` hop / `X-Real-IP` (as set by Vercel, Railway, Fly.io, Render and reverse proxies; `RATE_LIMIT_TRUST_PROXY=false` if exposed directly). Defaults 300 requests / 60 s per client (the whole smoke suite uses ~95). Over the limit → `429 { error, retryAfterSeconds }` with `Retry-After` and `RateLimit-Limit/Remaining/Reset`. State is per process: exact on one container, per-instance on serverless — add your platform's firewall for hard multi-region limits.
- **Headers** (`next.config.mjs`): `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, a deny-all `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, a framing/base/form/object CSP (no script policy, so hydration is unaffected), HSTS, no `X-Powered-By`; every `/api/*` response also gets `Cache-Control: no-store`, `Pragma: no-cache` and `X-Robots-Tag: noindex`.
- **Config** — copy `.env.example`. Every variable is optional; with none set, the app runs in deterministic local mode.

## Deploy and bind your custom domain

**Vercel (simplest).**
1. Import `the-gtm-guy/reza-tsunami` at vercel.com/new. `vercel.json` sets the Next.js framework, `npm ci`, `npm run build` and API function memory/duration; `package.json` `engines` selects Node 24.
2. Optional: add the variables from `.env.example` under *Settings → Environment Variables* (leave the provider ones empty for local-only mode).
3. Deploy, then check `https://<project>.vercel.app/api/health`.
4. *Settings → Domains → Add* `resume.yourdomain.com` (or the apex). At your DNS host create the record Vercel shows — usually `CNAME resume → cname.vercel-dns.com` for a subdomain, or `A @ → 76.76.21.21` for the apex. HTTPS is issued automatically.

**Docker (Railway, Fly.io, Render or any VM).** The multi-stage `Dockerfile` builds on `node:24-slim`, installs runtime deps with `npm ci --omit=dev`, runs as the non-root `node` user, honors `PORT` and has a `HEALTHCHECK` on `/api/health`.
```
docker build -t reza-tsunami .
docker run --rm -p 3000:3000 --env-file .env reza-tsunami     # .env optional
curl -s http://localhost:3000/api/health
```
- **Railway:** New Project → Deploy from GitHub repo (the Dockerfile is detected) → *Settings → Networking → Custom Domain* → add the CNAME it shows at your DNS host.
- **Fly.io:** `fly launch --no-deploy` (accept the Dockerfile, internal port 3000) → `fly deploy` → `fly certs add resume.yourdomain.com` → add the CNAME/A/AAAA records it prints.
- **Render:** New → Web Service → repo, runtime *Docker*, health check path `/api/health` → *Settings → Custom Domains* → add the CNAME it shows.

Your "custom hyperlink" is then simply `https://resume.yourdomain.com/preview` (the root redirects there). No storage volume is needed — the app keeps no candidate data.

**Honest testing scope.** Tests and smokes verify real local behavior: generated .docx/.pdf bytes re-extracted with mammoth / WordprocessingML / pdf-parse, HTTP round trips against a production `next start`, and the security headers and rate limiter on that server. They are not a vendor ATS certification, and the Vercel and Docker configs were validated statically (plus a `npm ci --omit=dev` + `next start` run that mirrors the Docker runtime stage), not by deploying to each provider.

## Download & Run on macOS (MacBook Air)

A native desktop build of the same app: an Electron window around the app's own Next.js server, running **only on `127.0.0.1`** (never reachable from your network). It works fully **offline with zero API keys**, nothing is uploaded, and your résumé drafts and light/dark choice stay in the window's own local storage. It is a personal **unsigned** build (no Apple Developer ID), so the first launch needs the one-time Gatekeeper step below.

**0. One-time activation.** The workflow file is committed as `desktop/workflows/build-macos-desktop.yml` (the integration that opened the PR could not write under `.github/`). GitHub only runs workflows from `.github/workflows/`, so move it once:
```
mkdir -p .github/workflows && git mv desktop/workflows/build-macos-desktop.yml .github/workflows/ && git commit -m "ci: enable macOS desktop build" && git push
```

**1. Get the installer** (Apple Silicon is the default; M1/M2/M3/M4 MacBook Airs)
1. GitHub → **Actions** → **Build macOS desktop app** → **Run workflow** (`arch`: `arm64` default; `x64` for an Intel Mac; `universal` for both). It runs only when you press the button or push a `v*` tag, never on ordinary pushes to `main`. The `arm64` and `x64` apps are sealed with a free ad-hoc signature during packaging; for `universal`, electron-builder merges two half-builds and the merged app is not re-sealed by this repo, so prefer `arm64` (or `x64`) unless you need one file for both.
2. When it finishes, download the artifact **ATS-Resume-Builder-macOS-arm64** (a `.zip` holding `ATS-Resume-Builder-<version>-arm64.dmg` and `.zip`). A `v*` tag also attaches both files to a GitHub Release.
3. Open the `.dmg` and drag **ATS Resume Builder** into **Applications**.

**2. First launch (unsigned app).** macOS will say it "cannot verify" the app:
- **macOS 15 Sequoia or newer:** double-click the app once, dismiss the warning, open **System Settings → Privacy & Security**, scroll to *Security* and click **Open Anyway** next to "ATS Resume Builder", then confirm.
- **macOS 14 or older:** right-click (or Control-click) the app → **Open** → **Open**.
- **Either version, from Terminal** (also fixes "app is damaged and can't be opened", which is just the download quarantine flag):
  ```
  xattr -cr "/Applications/ATS Resume Builder.app"
  open "/Applications/ATS Resume Builder.app"
  ```
You only do this once per downloaded copy.

**3. Using it.** The window is the app: `Cmd+C / V / X / Z / A` work in every field, `Cmd+R` reloads, `Cmd+ + / - / 0` zoom, `Cmd+Q` quits and stops the local server (no background process is left). Launching a second copy just focuses the open window. Downloads from **Tab 4** (.docx, .pdf) and **Tab 6** (brag book .md, .pdf) open the native **Save** dialog in your Downloads folder with the intended file name (for example `First-Last-Target-Role-Resume.docx`).

**4. Where things live.** `~/Library/Application Support/ATS Resume Builder/` holds `logs/` (the app and server log; **File → Show Logs and Config Folder**) and an optional `config.env`. The app is fixed to `http://127.0.0.1:47321` so saved drafts persist across launches; if another program already uses that port the app logs a warning and falls back to a free loopback port (drafts are stored per address, so they will not appear on the fallback port).

**5. Optional config.** Create `config.env` in that folder with `KEY=value` lines (the same variables as `.env.example`, such as `TAILOR_OPENAI_API_KEY` with `TAILOR_ZERO_RETENTION=confirmed`). `PORT`, `HOSTNAME`, `NODE_ENV`, `NODE_OPTIONS` and `ELECTRON_RUN_AS_NODE` cannot be overridden. API rate limiting is off for this single-user build (`RATE_LIMIT_ENABLED=false`); set it to `true` in `config.env` to turn it back on.

**Build it yourself on a Mac** (needs Node 24):
```
npm ci && (cd desktop && npm ci)
node desktop/scripts/prepare-standalone.mjs         # NEXT_OUTPUT=standalone build -> desktop/app-server/
node desktop/scripts/verify-standalone.mjs --full   # boots the staged server on 127.0.0.1:47321 and checks it
cd desktop && npx electron-builder --mac dmg zip --arm64    # or --x64 / --universal -> desktop/dist/
```
`NEXT_OUTPUT=standalone` is only ever set by `prepare-standalone.mjs`; `npm run build`, Vercel, Docker and `next start` are unchanged (`output` stays undefined). `prepare-standalone.mjs` rebuilds `.next/` as a standalone build, so run `npm run build` again afterwards if you want a regular `next start` build back. The app icon is generated by `desktop/scripts/generate-icon.mjs` (pure Node, no assets) and is not committed.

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
| `src/lib/interview/*` | Tab 6: `generate.ts` (win selection + STAR composition), `questions.ts` (track question banks), `scorecard.ts` (unmasked KPI/unit/period), `bragBook.ts` / `bragBookPdf.ts`, `provider.ts` (optional guarded question polish), `privacy.ts`, `service.ts` (`/api/star-interview-prep`), `client.ts` |
| `src/components/editor/Tab6StarInterviewPrep.tsx` | Tab 6 — STAR Interview Prep & Private Brag Book (`tab-6-panel`) |
| `src/middleware.ts`, `src/lib/security/*` | `/api/*` rate limiting + no-store; `/api/health` |
| `next.config.mjs` | Site-wide security headers, `serverExternalPackages`, `output: "standalone"` only when `NEXT_OUTPUT=standalone` |
| `desktop/` | macOS desktop app: `main.cjs` (hardened Electron shell), `lib/` (pure helpers + menu), `scripts/` (stage, verify, icon), `electron-builder.yml`; its own `package.json` and lockfile |
| `desktop/workflows/build-macos-desktop.yml` | Manual / `v*`-tag macOS `.dmg` + `.zip` build (move to `.github/workflows/` once to activate; see the macOS section) |
| `Dockerfile`, `.dockerignore`, `vercel.json`, `.env.example` | Deployment |
| `src/app/preview/page.tsx` | Live preview + mask toggle + template picker; Tab 1 / 2 / 4 / 5 / 6 panels |
| `src/lib/schema/resumeSchema.ts` | Canonical schema + additive fields (see below) |
| `src/lib/resume/roleTracks.ts` | 8-track metadata, `suggestScorecardForTitle`, `retargetResume`, `scorecardTagsFor` |
| `src/lib/resume/pivot.ts` | `detectPivot`, bridges, closed-vocabulary transferable themes |
| `src/components/editor/NewTrackScorecardFields.tsx`, `PivotRecommendation.tsx` | New-track scorecard editors; HybridPivot recommendation (Tabs 2 & 3) |
| `src/lib/resume/toolCatalog.ts` | Categorized tool catalog, ATS alias map, context-guarded `detectTools`, custom-tool validation, quick-picks, search |
| `src/lib/resume/roleTools.ts`, `toolSync.ts` | Role tool selection helpers + verified inventory; job-targeted Skills sync (plan / apply / manual toggle / gaps) |
| `src/components/editor/RoleToolPicker.tsx`, `TargetToolSelector.tsx` | Per-role searchable tool picker; target-job tool selector (Tab 1 Skills, Tab 2 quick-sync) |
| `src/lib/resume/stakeholders.ts`, `performanceSnapshot.ts` | Canonical Stakeholder Lens registry (`RECRUITER`, `SALES_LEADER`, `SDR_MANAGER`, `CROSS_STAKEHOLDER`), `#1`–`#5` signal coverage + DOM focus IDs, Cross-Stakeholder Placement Matrix, and single-column 2-line Performance Snapshot |
| `src/components/editor/StakeholderLensControls.tsx`, `StakeholderProofFields.tsx` | Tab 1 `+ Add Stakeholder` dropdown, removable chips, `#1`–`#5` field badges, Priority Checklist jump bar, Placement Guide drawer, and Commercial Proof & Conversion Metrics editor |

## Changes to the canonical schema (all additive / defaulted)
- `sdr.attainmentPeriodLabel`, `sdr.quotaMetric`, `sdr.pipelineWindowLabel`
- `ae.acvBand` (`{minUsd,maxUsd}|null`; null = derived standard band when masking)
- `templateSettings.templateId` now `ClassicExecutive | ModernTech | CorporateStandard | HybridPivot`; legacy ids are mapped (`EXECUTIVE_COMPACT→ClassicExecutive`, `MODERN_LINEAR→ModernTech`, `CLASSIC_CHRONOLOGICAL→CorporateStandard`, `GTM_SCORECARD→HybridPivot`)
- `formatScopeHeaderLines()` keeps its signature but now returns one labelled paragraph (0 or 1 string). Canonical test 3 updated to the new contract.
- Tab 1 editor: toggle relabelled "Mask Raw Dollar Quotas", inputs for the new fields, formatter warnings under the live preview.
- `sdr.attainmentCadence` gains `MONTHLY`; `sdr.quotaPeriods` is optional (absent in older data, no version bump needed).
- `ae.multiYearAttainment[].periodLabel` (`FY | Q1–Q4 | H1 | H2`) and `sdm.quotaPeriods` are optional with no default (absent in older data, no version bump needed).
- `scopeHeader.roleTools` (optional string list, no default): tools selected on a role for any track; absent in older data. Skills gains a Tab 1 editor and the target-job tool selector.
- `ROLE_TRACKS` adds `SALES_DEVELOPMENT_MANAGER`, `SALES_ENABLEMENT`, `REVOPS`, `SALES_OPS_MANAGEMENT`; `scopeHeader.sdm`, `.enablement`, `.revops`, `.salesOps` are optional (absent in older data, no version bump needed).
- `STAKEHOLDER_LENSES` (`RECRUITER | SALES_LEADER | SDR_MANAGER | CROSS_STAKEHOLDER`), `activeStakeholders` (optional, never rendered in exported resume text), `includePerformanceSnapshot` (optional boolean; absent/false = omitted so legacy exports stay byte-identical), and optional GTM proof fields (`motion`, `teamRank`, `avgAcvUsd`, `acvBand`, `qualifiedMeetingsPerMonth`, `closedWonArrInfluencedUsd`, `showRatePct`, `aeAcceptanceRatePct`, `oppToCloseRatePct`, `conversationToMeetingPct`, `coldEmailReplyRatePct`, `activityToMeetingRatio`, `rampSpeed`, `inboundSla`, `progressionNote`) with zero mutating defaults.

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
npm run build && npm start -- -p 3100
node scripts/e2e-http.ts   # hits both real routes and re-extracts the downloaded bytes
node scripts/e2e-audit-http.ts   # /api/ats-audit across 4 templates x masked/unmasked, parity with the downloads
node scripts/e2e-linkedin-http.ts   # /api/linkedin-sync masked/unmasked + live parity + demo gate; 8 downloads unaffected
node scripts/e2e-interview-deploy-http.ts   # Tab 6 cards + .md/.pdf brag book, notes isolation on 6 routes, /api/health, headers, no-store, 429
node scripts/e2e-tracks-pivot-http.ts   # new-track headers in real .docx/.pdf (masked + unmasked), role-authentic scan, pivot tailoring, LinkedIn parity, Tab 6 transition question
node scripts/e2e-tool-catalog-http.ts   # tool catalog, per-role verification, synced Skills in real downloads
node scripts/e2e-quota-periods-http.ts   # Monthly quota + multi-period SDR history: real .docx/.pdf, Gate 1 swaps, scanner, LinkedIn range headline, brag book
node scripts/e2e-ae-sdm-quarters-http.ts   # AE quarters + SDM team periods: real .docx/.pdf, 422 paths, Gate 1 swaps, scanner, LinkedIn range headline, brag book
node scripts/e2e-stakeholder-lens-http.ts   # Stakeholder lenses, expanded GTM proof metrics, 2-line Performance Snapshot, masking, Gate 1 isolation, LinkedIn & brag book
node scripts/export-samples.ts samples   # 4 templates x masked/full x docx/pdf
```

## Gotchas worth knowing
- `mammoth`, `jszip` and `pdf-parse` are runtime `dependencies` (the audit and the resume importer use them in route handlers), so `npm ci --omit=dev` works.
- **pdf-parse 1.1.1 (pdf.js 1.10) reads a Buffer's whole underlying ArrayBuffer and ignores `byteOffset`.** Pooled Buffers (`fs.readFileSync`, `Buffer.from`) make it parse random memory ("bad XRef entry"). Always pass `new Uint8Array(bytes)`. Import it as `pdf-parse/lib/pdf-parse.js`.
- pdf-lib `widthOfTextAtSize` subtracts kerning but `drawText` doesn't apply it; the exporter measures per glyph.
- PDF uses base-14 fonts (Arial/Helvetica/Calibri/Verdana → Helvetica; Georgia/Garamond/Times → Times). Non-WinAnsi characters become `?`; the PDF route now refuses to do that silently (see the PDF Unicode gate above) and reports accepted substitutions via `X-Export-Substituted-Chars` / `X-Export-Substituted-List`.
- The mask rewrites the HEADER only. Bullets and free text are never edited silently: a masked role whose bullet/segment still shows a raw figure is withheld by the preflight (`MASK_DOLLAR_LEAK`) until the user rewords it. `MASK_BULLET_DOLLARS` remains a live-preview hint.
- Exporter tests use `asUserProfile()` / `withMaskSafeCurrentRoleBullets()` from `sampleResume.ts`; the raw fixture is flagged `demo` and is (correctly) refused by the export routes.

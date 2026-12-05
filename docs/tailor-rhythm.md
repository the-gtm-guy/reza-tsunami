# Gate 2: scorecard and rhythm

`auditRhythm(choice, templateSettings, effectiveRoleTrack, siblingBullets)` is a read-only,
async local check. Supply only **other** final/opening bullets from the same role; the edited
bullet is not its own sibling. A failing report has reasons and a null badge. Passing CAR
receives only **Qualitative CAR**, never the green metric badge.

- **Words**: the editor, scanner and gate count non-whitespace chunks; `$1.2M`, `win-rate`
  and `90%` each count as one. 27 is inclusive. Do not truncate, fabricate filler to move
  a midpoint, or split a word to make a failing suggestion pass.
- **XYZ**: a result verb and the attested KPI belong in the opening outcome, followed by
  a concrete method (e.g. `by qualifying …`). Match the supplied KPI as a complete,
  contiguous token span, not a numeric substring, date, or the first number in the bullet.
  Finish the KPI by word 10; aim for word 6. Only an end position `<= floor(words / 2)`
  earns **Outcome Front-Loaded**. A concise, valid ten-word-rule bullet can pass without
  the badge. Keep complete metric phrases in `coreKpi` where possible; numeric-only input
  must also name the outcome in the lead (or be an unambiguous closed/won/saved amount).
- **Tools**: each cited tool/method needs an adjacent action (e.g. `applying MEDDPICC`,
  `configuring Gainsight`), in the XYZ method clause, not as a trailing list. The gate
  checks declared tools and scans separately for named canonical tools. A standalone
  lowercase `outreach` can describe a sales motion rather than the vendor.
- **CAR**: use a qualitative playbook, process, health-scoring system, or turnaround with
  a concrete action and change, not a quota bullet with a different label. An incidental
  non-quota time/count is not itself a core KPI. The caller still needs proof of the work.
- **Layout**: `measurePdfBullet` uses the renderer’s own regular base-14 face, unkerned
  glyph widths, one-line normalization, WinAnsi substitutions, letter-page margins and
  hanging indent. Reject three or more physical lines and a single unbreakable overwide
  token (even when the PDF would draw that token on only one line). This is not a browser
  or DOCX layout guarantee; local font substitutions may differ in those formats.

**Limits**: this deterministic English lexical gate is intentionally not a general parser,
semantic entailment model, or fact checker. Unusual verbs/syntax can fail closed. An
arbitrary new product name cannot be identified from English alone, and numbers/tools
that occur somewhere in the profile are not automatically valid evidence for this bullet.
Gate 1 must check the actual candidate text and anchor its complete metric, tool/method,
role, period, and motion to the candidate's evidence. Keep Track/Mask/export checks in
force independently. No network or persisted resume-text cache is used by this gate.

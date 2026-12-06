import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import type { ResumeData } from "../src/lib/schema/resumeSchema.ts";
import { requestExport } from "../src/lib/export/client.ts";
import { handleExport } from "../src/lib/export/handlers.ts";
import { fileBaseFor } from "../src/lib/export/prepare.ts";
import { renderResumePdf } from "../src/lib/export/pdf.ts";
import { TEMPLATE_IDS } from "../src/lib/schema/resumeSchema.ts";
import { bytesOf, docxText, norm, pdfText, popplerText, postExport, userSample } from "./helpers.ts";

const NAME = "Błażej Śliwiński"; // ł ż Ś ń are outside WinAnsi; é ñ ü are inside
function named(name: string): ResumeData {
  const r = structuredClone(userSample());
  r.contact.fullName = name;
  return r;
}
const viaHandler = (url: string, init: { method: string; headers: Record<string, string>; body: string }) =>
  handleExport(url.endsWith("docx") ? "docx" : "pdf", new Request(`http://localhost${url}`, init));

test("5a. PDF with a non-WinAnsi name is BLOCKED by default: 409, no file, .docx recommended", async () => {
  const res = await postExport("pdf", { resume: named(NAME) });
  assert.equal(res.status, 409);
  assert.match(res.headers.get("content-type") ?? "", /json/);
  const j = await res.json();
  assert.equal(j.error, "PDF_UNENCODABLE_CHARACTERS");
  assert.equal(j.recommendation, "docx");
  assert.deepEqual([...j.characters].sort(), ["Ś", "ł", "ń", "ż"].sort());
  assert.match(j.message, /docx/);
});

test("5b. Accepting the replacements downloads a PDF where those characters print as '?', with counts in headers", async () => {
  const res = await postExport("pdf", { resume: named(NAME), options: { acceptPdfCharacterSubstitution: true } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-export-substituted-chars"), "4");
  const list = (res.headers.get("x-export-substituted-list") ?? "").split(",");
  assert.deepEqual(list.sort(), ["U+0141".replace("0141", "0144"), "U+015A", "U+017C", "U+0142"].sort());
  const bytes = await bytesOf(res);
  const text = norm(await pdfText(bytes));
  assert.match(text, /B\?a\?ej \?liwi\?ski/, "corruption is explicit and matches what was warned about");
  assert.doesNotMatch(text, /[łżŚń]/);
  const poppler = popplerText(bytes);
  if (poppler) assert.match(norm(poppler), /B\?a\?ej \?liwi\?ski/);
});

test("5c. Round trip: the .docx for the SAME candidate keeps every character; filename stays ASCII", async () => {
  const res = await postExport("docx", { resume: named(NAME) });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition") ?? "", /filename="Blazej_Sliwinski_Resume\.docx"/);
  const text = await docxText(await bytesOf(res));
  assert.ok(text.includes(NAME));
  assert.equal(fileBaseFor("Zoë Łukasiewicz-Nguyễn"), "Zoe_Lukasiewicz_Nguyen");
});

test("5d. WinAnsi accents (é ñ ü) and smart quotes need no gate and are not counted as corruption", async () => {
  const r = named("José Müñoz");
  r.executiveSummary = "It’s “quota-carrying” — and proud of it…";
  const res = await postExport("pdf", { resume: r });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-export-substituted-chars"), "0");
  const { substitutions } = await renderResumePdf(r);
  assert.deepEqual(substitutions, []);
});

test("5e. The gate covers every template and applies to text anywhere in the document", async () => {
  for (const id of TEMPLATE_IDS) {
    const inName = named(NAME);
    inName.templateSettings.templateId = id;
    assert.equal((await postExport("pdf", { resume: inName })).status, 409, `${id} name`);
    const inSummary = structuredClone(userSample());
    inSummary.templateSettings.templateId = id;
    inSummary.executiveSummary = "Sold to 日本 buyers";
    assert.equal((await postExport("pdf", { resume: inSummary })).status, 409, `${id} summary`);
    assert.equal((await postExport("docx", { resume: inSummary })).status, 200, `${id} docx unaffected`);
  }
});

test("5f. Download client surfaces the gate: pdf_unencodable first, ok (with substituted count) after acceptance", async () => {
  const first = await requestExport("pdf", named(NAME), undefined, viaHandler);
  assert.equal(first.status, "pdf_unencodable");
  if (first.status === "pdf_unencodable") {
    assert.ok(first.characters.includes("ł"));
    assert.match(first.message, /docx/);
  }
  const accepted = await requestExport("pdf", named(NAME), { acceptPdfCharacterSubstitution: true }, viaHandler);
  assert.equal(accepted.status, "ok");
  if (accepted.status === "ok") assert.equal(accepted.substituted, 4);
  const docx = await requestExport("docx", named(NAME), undefined, viaHandler);
  assert.equal(docx.status, "ok");
});

test("5g. The preview page wires the gate (warning dialog, .docx recommendation, explicit acceptance)", () => {
  // Downloads and the PDF confirmation gate now live in Tab 4 (ATS Audit & Export); the page keeps the rest.
  const src =
    fs.readFileSync(new URL("../src/app/preview/page.tsx", import.meta.url), "utf8") +
    fs.readFileSync(new URL("../src/components/editor/Tab4AtsAuditExport.tsx", import.meta.url), "utf8");
  for (const needle of ["pdf_unencodable", "pdf-unicode-warning", "Download .docx instead (recommended)", "acceptPdfCharacterSubstitution", "preflight-issues", "demo-banner", "start-blank", "start-demo"]) {
    assert.ok(src.includes(needle), needle);
  }
});

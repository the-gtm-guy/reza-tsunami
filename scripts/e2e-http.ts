import mammoth from "mammoth";
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { makeSampleResume } from "../src/lib/sample/sampleResume.ts";
const base = "http://localhost:3100";
const resume = makeSampleResume();
const post = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

for (const mask of [undefined, true] as const) {
  const body = { resume, options: mask === undefined ? undefined : { maskCurrentRoles: mask } };
  const d = await post("/api/export-docx", body);
  const p = await post("/api/export-pdf", body);
  console.log(`\n== maskCurrentRoles=${mask} ==`);
  console.log("docx", d.status, d.headers.get("content-type")?.slice(0,40), d.headers.get("content-disposition"), "warnings", d.headers.get("x-export-warnings"), "cache", d.headers.get("cache-control"));
  console.log("pdf ", p.status, p.headers.get("content-type"), p.headers.get("content-disposition"), "warnings", p.headers.get("x-export-warnings"), "subst", p.headers.get("x-export-substituted-chars"));
  const docxBuf = Buffer.from(await d.arrayBuffer());
  const pdfBytes = new Uint8Array(await p.arrayBuffer());
  const dl = (await mammoth.extractRawText({ buffer: docxBuf })).value.split("\n").map(s=>s.trim()).filter(Boolean);
  const pl = (await pdfParse(pdfBytes)).text.split("\n").map((s:string)=>s.trim()).filter(Boolean);
  const i = dl.findIndex(l => l.startsWith("Account Executive | Northwind"));
  const j = pl.findIndex((l:string) => l.startsWith("Account Executive | Northwind"));
  console.log("DOCX role  :", dl[i]); console.log("DOCX header:", dl[i+1]); console.log("DOCX bullet:", dl[i+2].slice(0,60)+"…");
  console.log("PDF  role  :", pl[j]); console.log("PDF  header:", pl[j+1]); console.log("PDF  header:", pl[j+2]); console.log("PDF  bullet:", pl[j+3].slice(0,60)+"…");
}

// error handling
const bad = await post("/api/export-docx", { resume: { contact: { fullName: "X" } } });
console.log("\ninvalid resume ->", bad.status, JSON.stringify(await bad.json()).slice(0,160));
const none = await fetch(base + "/api/export-pdf", { method: "POST", body: "not json" });
console.log("non-json body ->", none.status);

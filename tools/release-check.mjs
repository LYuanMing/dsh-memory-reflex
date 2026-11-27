import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";

export function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function parseTestSummary(text) {
  const get = (name) => {
    const m = text.match(new RegExp("^.*?\\b" + name + "\\s+(\\d+)\\s*$", "m"));
    return m ? Number(m[1]) : null;
  };
  return { tests: get("tests"), pass: get("pass"), fail: get("fail"), skipped: get("skipped") };
}

export function readHumanReview(root) {
  for (const rel of ["eval/results/review-answers.human.json", "eval/review/answers.human.json"]) {
    try { return JSON.parse(readFileSync(resolve(root, rel), "utf8")); } catch { /* try next */ }
  }
  return null;
}

export function evaluateRelease({
  manifest,
  documentHashes = {},
  testSummary = null,
  humanReview = null,
  shadow = null,
  activeConfig = null
} = {}) {
  const checks = [];
  const add = (id, ok, detail) => checks.push({ id, ok: Boolean(ok), detail });

  const docs = manifest?.documents ?? {};
  const badDocs = [];
  for (const [key, doc] of Object.entries(docs)) {
    const observed = documentHashes[key];
    if (!observed) { badDocs.push(key + ":missing"); continue; }
    if (observed.sha256 !== doc.sha256) badDocs.push(key + ":sha256");
    if (observed.bytes !== doc.bytes) badDocs.push(key + ":bytes");
  }
  add("documents", Object.keys(docs).length > 0 && badDocs.length === 0, badDocs.length ? badDocs.join(",") : Object.keys(docs).length + " verified");

  const t = testSummary;
  add("tests", Boolean(t) && t.fail === 0 && t.skipped === 0 && t.tests > 0 && t.pass === t.tests, t ? JSON.stringify(t) : "missing");

  const gates = manifest?.acceptance?.gates ?? {};
  const gateBad = Object.entries(gates).filter(([, v]) => v !== "pass").map(([k]) => k);
  add("gates", Object.keys(gates).length >= 10 && gateBad.length === 0, gateBad.length ? gateBad.join(",") : "G01-G10 pass");

  const caps = manifest?.acceptance?.capabilities ?? [];
  const capBad = caps.filter((c) => c.status !== "full").map((c) => String(c.id) + ":" + c.status);
  add("capabilities", caps.length === 19 && capBad.length === 0, capBad.length ? capBad.join(",") : "19/19 full");

  const days = Number(shadow?.observationDays ?? 0);
  const shadowDecisions = Number(shadow?.decisions ?? 0);
  add("shadow-window", days >= 14, "days=" + days + " decisions=" + shadowDecisions + " (requires >=14 days)");

  const reviewer = String(humanReview?.reviewer ?? "");
  const humanRows = Number(humanReview?.reviewed ?? 0);
  const humanBad = !humanReview || /assistant|self/i.test(reviewer) || humanRows < 20 || (humanReview.missing?.length ?? 0) > 0 || (humanReview.invalid?.length ?? 0) > 0;
  add("human-review", !humanBad, humanReview ? "reviewer=" + reviewer + " reviewed=" + humanRows : "missing eval/review/answers.human.json");

  const coverage = activeConfig?.coverageMode === "strict" || activeConfig?.tier2 === true;
  add("coverage-mode", coverage, "coverageMode=" + (activeConfig?.coverageMode ?? "unknown") + " tier2=" + Boolean(activeConfig?.tier2));

  return { ok: checks.every((c) => c.ok), checks, generatedAt: new Date().toISOString() };
}

export function renderReleaseMarkdown(result) {
  return [
    "# Release check",
    "",
    "- result: **" + (result.ok ? "PASS" : "BLOCKED") + "**",
    "- generatedAt: " + result.generatedAt,
    "",
    "| check | result | detail |",
    "|---|---|---|",
    ...result.checks.map((c) => "| " + c.id + " | " + (c.ok ? "pass" : "**block**") + " | " + String(c.detail).replaceAll("|", "\\|") + " |"),
    "",
    "> 该脚本只检查发布证据，不代替人工裁决；任何 block 都意味着生产 active 不得启用。"
  ].join("\n") + "\n";
}

export function main() {
  const root = resolve(import.meta.dirname, "..");
  const manifest = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8"));
  const documentHashes = {};
  for (const [key, doc] of Object.entries(manifest.documents ?? {})) {
    documentHashes[key] = { sha256: sha256File(resolve(root, doc.path)), bytes: readFileSync(resolve(root, doc.path)).length };
  }
  const testFile = resolve(root, manifest.acceptance?.evidence?.tests?.full ?? "docs/evidence/tests-full-20261128n.txt");
  const testSummary = parseTestSummary(readFileSync(testFile, "utf8"));
  const humanReview = readHumanReview(root);
  let shadow = null;
  try { shadow = JSON.parse(readFileSync(resolve(root, "eval/review/shadow-window.json"), "utf8")); } catch { shadow = manifest.acceptance?.evidence?.shadow ?? null; }
  const activeConfig = manifest.acceptance?.activeCandidate ?? { coverageMode: "inferred", tier2: false };
  const result = evaluateRelease({ manifest, documentHashes, testSummary, humanReview, shadow, activeConfig });
  writeFileSync(resolve(root, "docs/evidence/release-check.json"), JSON.stringify(result, null, 2) + "\n");
  writeFileSync(resolve(root, "docs/evidence/release-check.md"), renderReleaseMarkdown(result));
  console.log(JSON.stringify({ ok: result.ok, blocked: result.checks.filter((c) => !c.ok).map((c) => c.id) }));
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();

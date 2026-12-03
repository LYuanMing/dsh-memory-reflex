import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { runtimeBuild } from "../core/runtime/build.mjs";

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

const NON_HUMAN_REVIEWER = /assistant|self|external[-_ ]?llm|model/i;

/** Read every scored review file. Only labelSource=human_review counts as human. */
export function readReviewScores(root) {
  const dir = resolve(root, "eval/results");
  let names = [];
  try { names = readdirSync(dir); } catch { return []; }
  const out = [];
  for (const name of names) {
    if (!/^review-.*\.json$/.test(name)) continue;
    try { out.push({ ...JSON.parse(readFileSync(resolve(dir, name), "utf8")), file: "eval/results/" + name }); } catch { /* skip broken */ }
  }
  return out;
}

export function pickHumanReview(scores) {
  return (scores ?? []).find((s) => s.labelSource === "human_review") ?? null;
}

export function readHumanReview(root) {
  return pickHumanReview(readReviewScores(root));
}

export function readCoverageComparison(root) {
  try { return JSON.parse(readFileSync(resolve(root, "eval/review/coverage-comparison.json"), "utf8")); } catch { return null; }
}

export function evaluateRelease({
  manifest,
  documentHashes = {},
  testSummary = null,
  humanReview = null,
  shadow = null,
  coverageComparison = null,
  coverageRawSha256 = null,
  currentRuntimeFingerprint = null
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
  const observedFingerprint = shadow?.runtimeFingerprint ?? null;
  const fingerprintOk = Boolean(currentRuntimeFingerprint) && observedFingerprint === currentRuntimeFingerprint;
  add("shadow-window", days >= 14 && fingerprintOk, "days=" + days + " decisions=" + shadowDecisions + " fingerprint=" + String(observedFingerprint ?? "missing") + " current=" + String(currentRuntimeFingerprint ?? "unknown") + " (requires >=14 days on the current runtime)");

  const reviewer = String(humanReview?.reviewer ?? "");
  const humanRows = Number(humanReview?.reviewed ?? 0);
  const notHuman = !humanReview || humanReview.labelSource !== "human_review" || NON_HUMAN_REVIEWER.test(reviewer);
  const humanBad = notHuman || humanRows < 20 || (humanReview.missing?.length ?? 0) > 0 || (humanReview.malformed?.length ?? 0) > 0;
  const humanDetail = !humanReview
    ? "no labelSource=human_review score found (external_llm_review does not count)"
    : "labelSource=" + String(humanReview.labelSource ?? "unknown") + " reviewer=" + reviewer + " reviewed=" + humanRows + " missing=" + (humanReview.missing?.length ?? 0) + " malformed=" + (humanReview.malformed?.length ?? 0);
  add("human-review", !humanBad, humanDetail);

  const cov = coverageComparison;
  const covReviewer = String(cov?.reviewer ?? "");
  const covSamples = Number(cov?.samples ?? 0);
  const covDisagreements = Number(cov?.disagreements ?? 0);
  const covDisagreementsReviewed = Number(cov?.disagreementsReviewed ?? 0);
  const covSamplesReviewed = Number(cov?.samplesReviewed ?? 0);
  // Either the reviewer judged >=10 mode disagreements, or the comparison found
  // none at all and the reviewer still judged >=30 samples. "No disagreements"
  // is a legitimate outcome; an unreviewed file is not.
  const covCoverage = covDisagreements > 0
    ? covDisagreementsReviewed >= 10
    : covSamplesReviewed >= 30;
  const covRawOk = Boolean(cov?.rawSha256) && Boolean(coverageRawSha256) && cov.rawSha256 === coverageRawSha256;
  const covOk = Boolean(cov) && cov.status === "reviewed" && cov.labelSource === "human_review" &&
    !NON_HUMAN_REVIEWER.test(covReviewer) && covSamples >= 30 && covCoverage && covRawOk;
  add("coverage-quality", covOk, cov
    ? "status=" + String(cov.status) + " labelSource=" + String(cov.labelSource ?? "unknown") + " samples=" + covSamples + " disagreements=" + covDisagreements + " disagreementsReviewed=" + covDisagreementsReviewed + " samplesReviewed=" + covSamplesReviewed + " rawSha256=" + String(cov?.rawSha256 ?? "missing") + " (requires a human-reviewed coverage comparison that matches the current raw)"
    : "missing eval/review/coverage-comparison.json");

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
  const coverageComparison = readCoverageComparison(root);
  let shadow = null;
  try { shadow = JSON.parse(readFileSync(resolve(root, "eval/review/shadow-window.json"), "utf8")); } catch { shadow = manifest.acceptance?.evidence?.shadow ?? null; }
  let coverageRawSha256 = null;
  try { coverageRawSha256 = sha256File(resolve(root, "eval/results/coverage-comparison-raw.json")); } catch { /* missing raw blocks coverage quality */ }
  const result = evaluateRelease({ manifest, documentHashes, testSummary, humanReview, shadow, coverageComparison, coverageRawSha256, currentRuntimeFingerprint: runtimeBuild().fingerprint });
  writeFileSync(resolve(root, "docs/evidence/release-check.json"), JSON.stringify(result, null, 2) + "\n");
  writeFileSync(resolve(root, "docs/evidence/release-check.md"), renderReleaseMarkdown(result));
  console.log(JSON.stringify({ ok: result.ok, blocked: result.checks.filter((c) => !c.ok).map((c) => c.id) }));
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();

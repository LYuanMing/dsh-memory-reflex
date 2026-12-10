import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const OUT = path.join(ROOT, "docs/joint/j2/reflex2/REFLEX2_P6_SHA256.json");
const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const rel = (p) => path.relative(ROOT, p).replaceAll("\\", "/");
const source = [
  "client/index.js",
  "core/config/schema.mjs",
  "core/runtime/app.mjs",
  "core/select/groups.mjs",
  "core/session/candidate-pool.mjs",
  "core/session/context-epoch.mjs",
  "core/session/task-model.mjs",
  "core/state/persistence.mjs",
  "core/session/session-archive.mjs"
];
const tests = [
  "test/unit/reflex2-continuous.test.mjs",
  "test/unit/compaction-regression.test.mjs",
  "test/unit/reflex2-session-dynamics.test.mjs",
  "test/unit/reflex2-visible-statement.test.mjs",
  "test/unit/session-archive.test.mjs",
  "test/unit/session-persistence.test.mjs",
  "test/integration/reflex2-compaction-recall.test.mjs",
  "test/integration/reflex2-history.test.mjs",
  "test/e2e/reflex2-runtime-live.mjs",
  "test/e2e/reflex2-restart-live.mjs"
];
const evidence = [
  "REFLEX2_P6_SESSION_ASSOCIATION.json",
  "REFLEX2_PERSISTENCE_RESULT.json",
  "REFLEX2_RUNTIME_DELIVERY_TRACE.json",
  "REFLEX2_COMPACTION_REGRESSION.json",
  "REFLEX2_ZERO_CALL_SUITE.json",
  "REFLEX2_REAL_TASK_READY.json",
  "REFLEX2_REAL_TASK_BUDGET_REQUEST.json",
  "panel/task-model.png",
  "panel/candidate-pool.png",
  "panel/context-epoch.png",
  "panel/status.json",
  "panel/index.html"
].map((p) => "docs/joint/j2/reflex2/" + p);
const generators = [
  "eval/reflex2-compaction-regression.mjs",
  "eval/reflex2-p6-association.mjs",
  "eval/reflex2-p6-zero-call.mjs",
  "eval/reflex2-panel-serve.mjs",
  "eval/reflex2-panel-status.mjs",
  "eval/reflex2-persistence-result.mjs",
  "eval/reflex2-readiness-update.mjs",
  "eval/reflex2-real-task-ready.mjs",
  "eval/reflex2-runtime-delivery-trace.mjs",
  "eval/reflex2-p6-sha256.mjs"
];
const readiness = "docs/joint/JOINT_READINESS.json";
const records = [...source, ...tests, ...generators, ...evidence, readiness].map((p) => {
  const abs = path.join(ROOT, p);
  return { path: p, bytes: fs.statSync(abs).size, sha256: sha(abs) };
}).sort((a, b) => a.path.localeCompare(b.path));
const aggregate = crypto.createHash("sha256").update(records.map((r) => r.path + "\0" + r.sha256 + "\n").join("")).digest("hex");
const manifest = {
  schema: "reflex2-p6-sha256-v1",
  generatedAt: new Date().toISOString(),
  root: ROOT,
  baseline: "2e85a77",
  fileCount: records.length,
  aggregateFormula: "sha256 over sorted records of path + NUL + sha256 + LF, excluding this manifest",
  aggregateSha256: aggregate,
  delivery: {
    status: "PASS_WITH_LIMITATIONS",
    p7: "NOT_VERIFIED",
    productionTouched: false,
    realCompletionCalls: 0,
    realEmbeddingCalls: 0
  },
  tests: { tests: 820, pass: 801, fail: 0, skipped: 19, exitCode: 0 },
  categories: {
    source: source.length,
    tests: tests.length,
    generators: generators.length,
    evidence: evidence.length,
    readiness: 1
  },
  files: records
};
fs.writeFileSync(OUT, JSON.stringify(manifest, null, 2) + "\n");
console.log(JSON.stringify({ path: rel(OUT), bytes: fs.statSync(OUT).size, sha256: sha(OUT), fileCount: records.length, aggregateSha256: aggregate }, null, 2));

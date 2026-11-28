import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const root = resolve(import.meta.dirname, "..", "..");

test("real trace dataset builds and compares without claiming gold", () => {
  const dir = mkdtempSync(join(tmpdir(), "dsh-reflex-trace-"));
  try {
    const dataset = join(dir, "dataset");
    const results = join(dir, "results");
    execFileSync(process.execPath, [join(root, "eval", "build-trace-dataset.mjs")], {
      cwd: root,
      env: { ...process.env, TRACE_OUT: dataset },
      encoding: "utf8"
    });
    const manifest = JSON.parse(readFileSync(join(dataset, "manifest.json"), "utf8"));
    assert.equal(manifest.tasks, 2);
    assert.equal(manifest.sessions, 2);
    assert.equal(manifest.realToolTraces, 1);
    assert.match(manifest.tasksSha256, /^[0-9a-f]{64}$/);
    assert.match(manifest.factsSha256, /^[0-9a-f]{64}$/);

    execFileSync(process.execPath, [join(root, "eval", "run-traces.mjs")], {
      cwd: root,
      env: {
        ...process.env,
        EVAL_DATASET_DIR: dataset,
        EVAL_OUT_DIR: results,
        EVAL_RESULT_NAME: "trace-test"
      },
      encoding: "utf8"
    });
    const summary = JSON.parse(readFileSync(join(results, "trace-test.json"), "utf8"));
    assert.equal(summary.tasks, 2);
    assert.equal(summary.decisionAgreement, 0.5);
    assert.equal(summary.factAgreement, 0.5);
    assert.equal(summary.mismatches.length, 1);
    assert.equal(summary.mismatches[0].id, "TRACE-001");
    assert.equal(summary.mismatches[0].reason, "gap_not_covered");
    assert.equal(summary.results[1].decisionMatchesObserved, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

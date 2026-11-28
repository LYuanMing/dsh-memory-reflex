import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..", "..");
const file = resolve(root, "eval", "annotation", "real-workload-20261129.json");

test("annotation template is unlabelled and hides detector outputs", () => {
  const data = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(data.kind, "human-annotation-template");
  assert.ok(data.rows.length >= 50);
  assert.equal(data.rows.filter((r) => r.stratum === "detector_admitted").length, 29);
  assert.equal(data.rows.filter((r) => r.stratum === "detector_silent").length, 30);
  for (const row of data.rows) {
    assert.equal(row.annotation.labelSource, "unannotated");
    assert.equal(row.annotation.needPresent, null);
    assert.equal(row.decision, undefined);
    assert.equal(row.facts, undefined);
    assert.equal(row.gate, undefined);
    assert.equal(row.candidates, undefined);
  }
});

test("annotation template keeps traceable sessions for both strata", () => {
  const data = JSON.parse(readFileSync(file, "utf8"));
  for (const row of data.rows) {
    assert.equal(typeof row.session, "string");
    assert.ok(row.session.length > 8);
  }
});

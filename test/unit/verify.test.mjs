import test from "node:test";
import assert from "node:assert/strict";
import { verifyExtraction } from "../../core/facts/verify.mjs";

const src = "尚未证实 urgent 能够改变排期优先级。";

test("negation/uncertainty loss is rejected (D-003 canonical case)", () => {
  const r = verifyExtraction({ claim: "urgent 能够改变排期优先级", sourceText: src, evidenceStatus: "unverified" });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "polarity_lost");
});

test("claim preserving uncertainty passes", () => {
  const r = verifyExtraction({ claim: src, sourceText: src, evidenceStatus: "unverified" });
  assert.equal(r.ok, true);
});

test("condition cannot be dropped", () => {
  const r = verifyExtraction({ claim: "需要 COM15", sourceText: "仅当固件为 v1.4 时，才需要 COM15。", conditions: [], evidenceStatus: "verified" });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "condition_dropped");
});

test("exception cannot be dropped", () => {
  const r = verifyExtraction({ claim: "所有固件都需要 COM15", sourceText: "除 BS21E 外，所有固件都需要 COM15。", conditions: [], exceptions: [], evidenceStatus: "verified" });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "exception_dropped");
});

test("evidence status is mandatory", () => {
  const r = verifyExtraction({ claim: "x", sourceText: "x", evidenceStatus: "" });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "missing_evidence_status");
});

test("valid extraction with mock span passes", () => {
  const source = "固件 v1.4 需要串口 COM15。";
  const spanStart = 0;
  const spanEnd = source.length;
  const r = verifyExtraction({ claim: source, sourceText: source, spanStart, spanEnd, conditions: [], exceptions: [], evidenceStatus: "verified" });
  assert.equal(r.ok, true);
});

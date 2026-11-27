import test from "node:test";
import assert from "node:assert/strict";
import { necessityGate } from "../../core/select/necessity.mjs";
import { makeConfig, makeFact, makeNeed } from "../helpers.mjs";

const config = makeConfig();

test("K=0 abstains even with verified, blocking, novel facts", () => {
  const need = makeNeed({ gap: { type: "failure_cause", description: "flash failed" } });
  const fact = makeFact({ statement: "固件 v1.4 需要串口 COM15。", answersGap: ["version", "parameter"], evidenceLevel: "verified" });
  const gate = necessityGate({ need, facts: [fact], config });
  assert.equal(gate.ok, false);
  assert.equal(gate.reason, "gap_not_covered");
});

test("covering fact passes", () => {
  const need = makeNeed({ gap: { type: "failure_cause", description: "flash failed" } });
  const fact = makeFact({ statement: "烧录失败原因是串口 COM15 未释放，串口条件需要先复位。", answersGap: ["failure_cause"], entities: ["COM15"] });
  const gate = necessityGate({ need, facts: [fact], config });
  assert.equal(gate.ok, true);
});

test("entity mismatch blocks coverage", () => {
  const need = makeNeed({ entities: ["BS21E"], gap: { type: "condition", description: "x" } });
  const fact = makeFact({ statement: "固件 v1.4 需要串口 COM15。", answersGap: ["condition"], entities: ["COM15"] });
  const gate = necessityGate({ need, facts: [fact], config });
  assert.equal(gate.ok, false);
});

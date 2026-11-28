import test from "node:test";
import assert from "node:assert/strict";
import { probeProvisional } from "../../core/need/provisional.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

function fixture({ enabled = true } = {}) {
  const config = makeConfig({ provisional: { enabled, minScore: 0.2, maxProbesPerTurn: 2 }, scope: { project: "test-project" } });
  const fact = makeFact({ id: "F001", statement: "COM15 的波特率上限是 115200。", answersGap: ["parameter"], entities: ["COM15"] });
  const state = {
    sessionId: "session-1", step: 2, epoch: 0, evidenceVersion: 0,
    needs: new Map(), provisionalMeta: new Map(), provisionalThisTurn: 0,
    nextId: (p) => p + "-1", shadows: new Map(), shadowInjections: new Map(), injections: new Map()
  };
  const view = { needs: new Map(), candidates: new Map(), facts: new Map([[fact.id, fact]]) };
  const frame = {
    decisionKey: "df-1", pendingDecision: "为 COM15 选择波特率",
    missingKnowledge: [{ needId: null, entity: "COM15", attribute: "parameter", conditions: [], evidenceRequired: "answer" }]
  };
  const admitted = [];
  const detector = { admit: (need, st) => { admitted.push(need); st.needs.set(need.id, need); return { admitted: true }; } };
  return { config, fact, state, view, frame, detector, admitted };
}

test("provisional recall uses only cached facts and produces a provisional need", () => {
  const f = fixture();
  const r = probeProvisional({ ...f });
  assert.ok(r.need);
  assert.equal(r.need.provisional, true);
  assert.equal(r.need.ruleId, "P1");
  assert.equal(r.need.confirmation.source, "cached_probe");
  assert.equal(f.view.candidates.get(r.need.id).facts[0].id, "F001");
  assert.equal(f.admitted.length, 1);
});

test("provisional recall can be disabled without touching backend or state", () => {
  const f = fixture({ enabled: false });
  const r = probeProvisional({ ...f });
  assert.equal(r, null);
  assert.equal(f.admitted.length, 0);
  assert.equal(f.view.candidates.size, 0);
});

test("a repeated provisional probe at the same evidence version is suppressed", () => {
  const f = fixture();
  const first = probeProvisional({ ...f });
  assert.ok(first.need);
  const second = probeProvisional({ ...f });
  assert.equal(second.skipped, "same_evidence");
});

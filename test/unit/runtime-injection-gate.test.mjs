import test from "node:test";
import assert from "node:assert/strict";
import { RuntimeInjectionGate, RUNTIME_STAGES } from "../../core/runtime/injection-gate.mjs";

test("runtime gate advances only through real stages and records the injected fact", () => {
  const gate = new RuntimeInjectionGate({ enabled: true });
  const attempt = gate.beginAttempt("s1", { turn: 1, step: 1 });
  assert.equal(attempt.stage, 0);
  gate.markRetrieval("s1", { needId: "n1", reason: "tool_result" });
  gate.markCandidates("s1", { needId: "n1", factIds: ["f1"] });
  gate.markPassed("s1", { needId: "n1", factIds: ["f1"] });
  gate.markInjected("s1", { messageId: "m1", needId: "n1", factIds: ["f1"] });
  const snapshot = gate.snapshot("s1");
  assert.equal(snapshot.stage, 4);
  assert.equal(snapshot.stageName, RUNTIME_STAGES[4]);
  assert.deepEqual(snapshot.latest.passedFactIds, ["f1"]);
  assert.deepEqual(snapshot.latest.injectedFactIds, ["f1"]);
  assert.equal(snapshot.latest.messageId, "m1");
});

test("runtime gate distinguishes append_pending from the real request header", () => {
  const gate = new RuntimeInjectionGate({ enabled: true });
  gate.beginAttempt("s4", { turn: 1, step: 1 });
  gate.markRetrieval("s4", { needId: "n1" });
  gate.markPassed("s4", { needId: "n1", factIds: ["f1"] });
  gate.markInjected("s4", { messageId: "m1", needId: "n1", factIds: ["f1"] });
  assert.equal(gate.snapshot("s4").latest.status, "append_pending");
  gate.markRequestHeader("s4", { seq: 12 });
  const latest = gate.snapshot("s4").latest;
  assert.equal(latest.status, "injected_into_request");
  assert.equal(latest.requestSeq, 12);
});

test("turning the gate off between attempts blocks a new attempt without losing history", () => {
  const gate = new RuntimeInjectionGate({ enabled: true });
  gate.beginAttempt("s2", { turn: 1, step: 1 });
  gate.markRetrieval("s2", { needId: "n1" });
  gate.markPassed("s2", { needId: "n1", factIds: ["f1"] });
  gate.markInjected("s2", { needId: "n1", factIds: ["f1"] });
  gate.setEnabled("s2", false, { source: "ui" });

  const attempt = gate.beginAttempt("s2", { turn: 1, step: 2 });
  assert.equal(attempt.enabled, false);
  assert.equal(gate.markRetrieval("s2", { needId: "n2" }), null);
  assert.equal(gate.markCandidates("s2", { needId: "n2", factIds: ["f1"] }), null);
  assert.equal(gate.markInjected("s2", { needId: "n2", factIds: ["f1"] }), null);
  const snapshot = gate.snapshot("s2");
  assert.equal(snapshot.enabled, false);
  assert.equal(snapshot.stage, 0);
  assert.equal(snapshot.toggleCount, 1);
  assert.equal(snapshot.lastToggleSource, "ui");
  assert.equal(snapshot.history[1].stage, 4);
  assert.deepEqual(snapshot.history[1].injectedFactIds, ["f1"]);
});

test("runtime gate never advances a disabled attempt and records abstention", () => {
  const gate = new RuntimeInjectionGate({ enabled: false });
  gate.beginAttempt("s3", { turn: 1, step: 1 });
  assert.equal(gate.markPassed("s3", { factIds: ["f1"] }), null);
  gate.markAbstained("s3", "runtime_off");
  const snapshot = gate.snapshot("s3");
  assert.equal(snapshot.stage, 0);
  assert.equal(snapshot.latest.abstainReason, "runtime_off");
  assert.equal(snapshot.latest.injectedFactIds.length, 0);
});

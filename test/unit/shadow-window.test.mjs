import test from "node:test";
import assert from "node:assert/strict";
import { summarizeShadowWindow } from "../../tools/shadow-window.mjs";

const rows = [
  { ts: "2026-11-27T00:00:00.000Z", kind: "agent_created", sessionId: "s1" },
  { ts: "2026-11-27T00:00:01.000Z", kind: "shadow_decision", sessionId: "s1", tokens: 10 },
  { ts: "2026-11-29T00:00:00.000Z", kind: "shadow_decision", sessionId: "s2", tokens: 20 },
  { ts: "2026-11-29T00:00:01.000Z", kind: "pre_step_decision", sessionId: "s2" }
];

test("shadow window counts decisions, sessions and elapsed days", () => {
  const summary = summarizeShadowWindow(rows.map((row) => JSON.stringify(row)));
  assert.equal(summary.decisions, 2);
  assert.equal(summary.sessions, 2);
  assert.equal(summary.observationDays, 2);
  assert.equal(summary.firstAt, "2026-11-27T00:00:01.000Z");
  assert.equal(summary.lastAt, "2026-11-29T00:00:00.000Z");
});

test("shadow window ignores malformed rows and empty logs", () => {
  const summary = summarizeShadowWindow(["not-json", "", JSON.stringify({ kind: "shadow_decision" })]);
  assert.equal(summary.decisions, 0);
  assert.equal(summary.observationDays, 0);
  assert.equal(summary.firstAt, null);
});

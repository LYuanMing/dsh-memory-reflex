import test from "node:test";
import assert from "node:assert/strict";
import { summarizeShadowWindow, expandLogPaths } from "../../tools/shadow-window.mjs";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const rows = [
  { ts: "2026-11-27T00:00:00.000Z", kind: "agent_created", sessionId: "s1", build: { fingerprint: "sha256:build-a", version: "0.1.0", files: 2 } },
  { ts: "2026-11-27T00:00:01.000Z", kind: "shadow_decision", sessionId: "s1", tokens: 10 },
  { ts: "2026-11-29T00:00:00.000Z", kind: "shadow_decision", sessionId: "s2", tokens: 20 },
  { ts: "2026-11-29T00:00:01.000Z", kind: "pre_step_decision", sessionId: "s2" },
  { ts: "2026-11-29T12:00:00.000Z", kind: "pre_step_decision", mode: "shadow", sessionId: "s3" },
  { ts: "2026-11-29T13:00:00.000Z", kind: "pre_step_decision", mode: "active", sessionId: "s4" }
];

test("shadow window counts decisions, sessions and elapsed days", () => {
  const summary = summarizeShadowWindow(rows.map((row) => JSON.stringify(row)));
  // shadow_decision x2 plus the shadow-mode pre_step (active mode does not count)
  assert.equal(summary.decisions, 3);
  assert.equal(summary.sessions, 3);
  assert.equal(summary.observationDays, 2.5);
  assert.equal(summary.firstAt, "2026-11-27T00:00:01.000Z");
  assert.equal(summary.lastAt, "2026-11-29T12:00:00.000Z");
  assert.equal(summary.runtimeFingerprint, "sha256:build-a");
  assert.deepEqual(summary.pluginVersions, ["0.1.0"]);
});

test("shadow window ignores malformed rows and empty logs", () => {
  const summary = summarizeShadowWindow(["not-json", "", JSON.stringify({ kind: "shadow_decision" })]);
  assert.equal(summary.decisions, 0);
  assert.equal(summary.observationDays, 0);
  assert.equal(summary.firstAt, null);
});

test("since excludes decisions from earlier code versions", () => {
  const summary = summarizeShadowWindow(
    rows.map((row) => JSON.stringify(row)),
    { since: "2026-11-29T00:00:00.000Z", version: "5d442e3" }
  );
  // Both 2026-11-29 decisions remain; the 2026-11-27 one is excluded.
  assert.equal(summary.decisions, 2);
  assert.equal(summary.sessions, 2);
  assert.equal(summary.observationDays, 0.5);
  assert.equal(summary.firstAt, "2026-11-29T00:00:00.000Z");
  assert.equal(summary.since, "2026-11-29T00:00:00.000Z");
  assert.equal(summary.excludedBefore, 1);
  assert.equal(summary.codeVersion, "5d442e3");
  // The build stamp came before the since cutoff, so it belongs to another window.
  assert.equal(summary.runtimeFingerprint, null);
  assert.deepEqual(summary.runtimeFingerprints, []);
});

test("two runtime builds in one window are ambiguous", () => {
  const summary = summarizeShadowWindow([
    ...rows.map((row) => JSON.stringify(row)),
    JSON.stringify({ ts: "2026-11-29T14:00:00.000Z", kind: "agent_created", build: { fingerprint: "sha256:build-b", version: "0.2.0" } })
  ]);
  assert.equal(summary.runtimeFingerprint, null);
  assert.deepEqual(summary.runtimeFingerprints, ["sha256:build-a", "sha256:build-b"]);
  assert.deepEqual(summary.pluginVersions, ["0.1.0", "0.2.0"]);
});

test("an invalid since timestamp is rejected", () => {
  assert.throws(
    () => summarizeShadowWindow([], { since: "not-a-date" }),
    /invalid since timestamp/
  );
});

test("an audit directory resolves to the live and rotated decision logs", () => {
  const dir = mkdtempSync(join(tmpdir(), "shadow-window-"));
  writeFileSync(join(dir, "decisions.jsonl"), rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  writeFileSync(join(dir, "decisions.jsonl.2026-11-28T00-00-00-000Z"), JSON.stringify(rows[1]) + "\n");
  writeFileSync(join(dir, "failures.jsonl"), "{}\n");
  const paths = expandLogPaths([dir, join(dir, "decisions.jsonl"), join(dir, "missing")]);
  assert.equal(paths.length, 2);
  assert.ok(paths.some((p) => p.endsWith("decisions.jsonl")));
  assert.ok(paths.some((p) => p.endsWith("decisions.jsonl.2026-11-28T00-00-00-000Z")));
});

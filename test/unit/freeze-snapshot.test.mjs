import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const script = resolve(import.meta.dirname, "..", "..", "eval", "freeze-snapshot.mjs");
const sha = (value) => createHash("sha256").update(value).digest("hex");

function snapshot(dir, { factsCount = 2 } = {}) {
  const facts = [{ id: "F1", statement: "a" }, { id: "F2", statement: "b" }].slice(0, factsCount);
  const tasks = [{ id: "T1", expectedDecision: "inject" }];
  const factsText = facts.map((row) => JSON.stringify(row)).join("\n") + "\n";
  const tasksText = tasks.map((row) => JSON.stringify(row)).join("\n") + "\n";
  writeFileSync(join(dir, "facts.jsonl"), factsText);
  writeFileSync(join(dir, "tasks.jsonl"), tasksText);
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ facts: facts.length, tasks: 1, factsSha256: sha(JSON.stringify(facts)), tasksSha256: sha(JSON.stringify(tasks)) }));
  return { factsText, tasksText, facts, tasks };
}

test("freeze records both array and file identities without changing legacy hashes", () => {
  const dir = mkdtempSync(join(tmpdir(), "freeze-"));
  const { factsText, tasksText, facts, tasks } = snapshot(dir);
  execFileSync(process.execPath, [script, dir], { stdio: "pipe" });
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  assert.equal(manifest.factsSha256, sha(JSON.stringify(facts)));
  assert.equal(manifest.tasksSha256, sha(JSON.stringify(tasks)));
  assert.equal(manifest.factsFileSha256, sha(factsText));
  assert.equal(manifest.tasksFileSha256, sha(tasksText));
  assert.match(manifest.hashConvention, /exact file bytes/);
  assert.ok(manifest.frozenAt);
});

test("freeze refuses a manifest whose counts disagree with the JSONL", () => {
  const dir = mkdtempSync(join(tmpdir(), "freeze-"));
  snapshot(dir);
  const manifestPath = join(dir, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.facts = 99;
  writeFileSync(manifestPath, JSON.stringify(manifest));
  assert.throws(() => execFileSync(process.execPath, [script, dir], { stdio: "pipe" }), /facts count/);
});

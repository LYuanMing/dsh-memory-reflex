#!/usr/bin/env node
// Freeze a JSONL benchmark snapshot by recording both identities:
//  - factsSha256/tasksSha256: historical SHA256 of JSON.stringify(parsed array)
//  - factsFileSha256/tasksFileSha256: canonical SHA256 of the exact file bytes
// The file hashes are what a frozen case builder and a reviewer must verify.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";

const dir = resolve(process.argv[2] ?? "eval/snapshot-v2");
const sha = (value) => createHash("sha256").update(value).digest("hex");
const readJsonl = (name) => {
  const text = readFileSync(join(dir, name), "utf8");
  const rows = text.trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
  return { text, rows };
};

const facts = readJsonl("facts.jsonl");
const tasks = readJsonl("tasks.jsonl");
const manifestPath = join(dir, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const factsArraySha256 = sha(JSON.stringify(facts.rows));
const tasksArraySha256 = sha(JSON.stringify(tasks.rows));
const factsFileSha256 = sha(facts.text);
const tasksFileSha256 = sha(tasks.text);

if (manifest.facts && manifest.facts !== facts.rows.length) throw new Error("facts count disagrees with manifest");
if (manifest.tasks && manifest.tasks !== tasks.rows.length) throw new Error("tasks count disagrees with manifest");

const frozen = {
  ...manifest,
  facts: facts.rows.length,
  tasks: tasks.rows.length,
  factsSha256: factsArraySha256,
  tasksSha256: tasksArraySha256,
  factsFileSha256,
  tasksFileSha256,
  hashConvention: "factsSha256/tasksSha256 hash JSON.stringify(parsed array); factsFileSha256/tasksFileSha256 hash the exact file bytes",
  frozenAt: new Date().toISOString()
};
writeFileSync(manifestPath, JSON.stringify(frozen, null, 2) + "\n");
console.log(JSON.stringify(frozen, null, 2));

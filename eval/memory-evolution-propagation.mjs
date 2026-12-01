import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { summarizeEvolutionPropagation } from "./lib/evolution-propagation.mjs";

const root = resolve(import.meta.dirname, "..");
const base = resolve(root, process.env.E8_PROP_BASE ?? "_work/e8-evolution-propagation");
const py = process.env.E8_PYTHON ?? "D:/OpenVikingData/venv/Scripts/python.exe";
const pythonPath = process.env.E8_PYTHONPATH ?? "D:/OpenVikingData";
const env = { ...process.env, PYTHONPATH: pythonPath, PYTHONIOENCODING: "utf-8" };
const outPath = resolve(root, process.env.E8_PROP_RESULT ?? "eval/results/memory-evolution-propagation-20261201.json");

function run(args, timeoutMs = 180000) {
  const r = spawnSync(py, args, { cwd: pythonPath, encoding: "utf8", timeout: timeoutMs, env });
  return { status: r.status, stdout: (r.stdout || "").trim(), stderr: (r.stderr || "").trim() };
}

rmSync(base, { recursive: true, force: true });
mkdirSync(base, { recursive: true });

const probe = run([resolve(root, "eval/lib/evolution_probe.py"), "--base", base]);
if (probe.status !== 0) {
  console.error(probe.stderr || probe.stdout);
  process.exit(1);
}
const report = JSON.parse(probe.stdout.split(/\r?\n/).filter(Boolean).at(-1));

const sync = run(["-m", "memory_ops.registry_sync", "--source", resolve(base, "memories"), "--index", resolve(base, "index"), "--root", resolve(base, "pub"), "--user-space", "topic-verify", "--json"]);
if (sync.status !== 0) throw new Error("registry_sync failed: " + (sync.stderr || sync.stdout));
const ksc = run(["-m", "memory_ops.ksc.pipeline", "--registry", resolve(base, "index"), "--topics-dir", resolve(base, "memories"), "--output", resolve(base, "ksc"), "--user-space", "topic-verify"]);
if (ksc.status !== 0) throw new Error("ksc pipeline failed: " + (ksc.stderr || ksc.stdout));
const assertions = JSON.parse(readFileSync(resolve(base, "ksc/assertions.json"), "utf8"));
const manifest = JSON.parse(readFileSync(resolve(base, "ksc/manifest.json"), "utf8"));

const { checks, observations, ksc: kscSummary } = summarizeEvolutionPropagation({ report, assertions, manifest });

const summary = {
  schemaVersion: 1,
  kind: "memory-evolution-propagation-v1",
  generatedAt: new Date().toISOString(),
  labelSource: "deterministic-isolated-probe",
  base,
  factCountBefore: report.fact_count_before,
  operations: report.operations.map((op) => ({ name: op.name, operation: op.operation, status: op.status, factCountBefore: op.fact_count_before, factCountAfter: op.fact_count_after })),
  staleReuseStatus: report.stale_reuse_status,
  ksc: kscSummary,
  checks,
  observations,
  note: "isolated fixture under _work; no production memory, OpenViking, network or LLM; executes DEDUP_FACT, CROSS_TOPIC_DEDUP and SUPERSEDE_FACT through the Phase 5.5 Executor, then rebuilds Registry + KSC and checks propagation"
};
writeFileSync(outPath, JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify({ ok: checks.every((c) => c.ok), checks: checks.map((c) => ({ id: c.id, ok: c.ok, detail: c.detail })), assertions: assertions.length }, null, 1));

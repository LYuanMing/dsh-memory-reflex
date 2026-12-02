import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const root = "D:/OpenVikingData/dsh-memory-reflex";
const base = "D:/OpenVikingData/_work/e8-auto";
const python = "D:/OpenVikingData/venv/Scripts/python.exe";
const env = { ...process.env, PYTHONPATH: "D:/OpenVikingData", PYTHONIOENCODING: "utf-8" };

function run(args) {
  const r = spawnSync(python, args, { cwd: root, env, encoding: "utf8", timeout: 180000 });
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || "python failed").slice(-2000));
  return r.stdout;
}

const probe = JSON.parse(run([root + "/eval/lib/evolution_auto_probe.py", "--base", base]));
run(["-m", "memory_ops.registry_sync", "--source", base + "/memories", "--index", base + "/index",
  "--root", base + "/pub", "--json", "--user-space", "topic-verify"]);
run(["-m", "memory_ops.ksc.pipeline", "--registry", base + "/index", "--topics-dir", base + "/memories",
  "--output", base + "/ksc", "--user-space", "topic-verify", "--commit-authority", "isolated_eval"]);

const assertions = JSON.parse(readFileSync(base + "/ksc/assertions.json", "utf8"));
const relations = JSON.parse(readFileSync(base + "/ksc/relations.json", "utf8"));
const manifest = JSON.parse(readFileSync(base + "/ksc/manifest.json", "utf8"));
import { summarizeAutoConsolidation } from "./lib/evolution-auto.mjs";
const summary = summarizeAutoConsolidation({ probe, assertions, relations });
const checks = summary.checks;
const statusCounts = summary.statusCounts;
const completed = summary.completed;
const report = {
  schema: "e8-auto-consolidation-v1",
  generatedAt: new Date().toISOString(),
  fixture: "D:/OpenVikingData/_work/e8-auto (isolated viking://user/topic-verify)",
  rounds: probe.rounds.map((r) => ({ round: r.round, proposals: r.proposals, stop: r.stop,
    executed: r.executed.map((x) => ({ operation: x.operation, target: x.target_uri.split("/").pop(), status: x.status })) })),
  factCounts: { before: probe.fact_count_before, after: probe.fact_count_after },
  statusCounts,
  completed,
  ksc: {
    assertions: assertions.length,
    lifecycles: assertions.reduce((m, a) => (m[a.lifecycle_status] = (m[a.lifecycle_status] ?? 0) + 1, m), {}),
    supersedeRelations: relations.filter((r) => r.relation_type === "SUPERSEDE").length,
    committedRelations: relations.filter((r) => r.status === "committed").length,
    corpusCompleteness: manifest.corpus_completeness ?? manifest.summary?.corpus_completeness ?? null,
    commit: manifest.commit ?? null
  },
  checks,
  limitations: [
    "synthetic 2-topic fixture; not production corpus",
    "DeterministicJudge, max_llm_pairs=0; automatic consolidation is rule-only",
    "executor was authorized as isolated_eval for KSC commit; this is not a production write approval",
    "no Task Success or human review"
  ],
  finalTexts: probe.final_texts
};
const out = root + "/eval/results/memory-evolution-auto-20261203.json";
mkdirSync(dirname(out), { recursive: true });
const json = JSON.stringify(report, null, 2) + "\n";
writeFileSync(out, json);
console.log(JSON.stringify({ checks, statusCounts, rounds: report.rounds, ksc: report.ksc, sha: createHash("sha256").update(json).digest("hex"), bytes: Buffer.byteLength(json) }, null, 1));

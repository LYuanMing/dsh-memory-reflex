import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { CompactionTracker, evaluateRetention } from "../core/session/context-epoch.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function fact(id, statement, extra = {}) {
  return {
    id, nativeId: id, factUid: "uid-" + id, statement,
    topicUri: "topic://" + id, sourceUri: "topic://" + id,
    evidenceLevel: "observed", evidenceStatus: "verified", lifecycleStatus: "current",
    conditions: {}, exceptions: [], revision: "r1", ...extra
  };
}

const baseTask = { primaryGoal: "检查 timeout 和 mode 配置", entities: [], subGoals: [], openQuestions: [], currentStep: "" };
const retention = ({ summary, facts, task = baseTask, seq = 10 }) => evaluateRetention({
  records: [{ seq, facts, needIds: ["n-" + seq] }],
  summaryText: summary,
  shadowedSeqs: [seq],
  taskModel: task
});

const cases = [];
const a = retention({ summary: "timeout is 300 ms; verified at topic://F-A", facts: [fact("F-A", "timeout is 300 ms", { conditions: { mode: "cold" } })] })[0];
cases.push({ id: "A", description: "summary keeps the body but loses the condition", inputSummary: "timeout is 300 ms; verified at topic://F-A", result: a });
const b = retention({ summary: "timeout is 300 ms", facts: [fact("F-B", "timeout is 300 ms")] })[0];
cases.push({ id: "B", description: "summary keeps the body but loses source/evidence markers", inputSummary: "timeout is 300 ms", result: b });
const c = retention({ summary: "For TSCH, the 125 us slot boundary plus guard interval is required; verified at topic://F-C.", facts: [fact("F-C", "TSCH requires a 125 us slot boundary and guard interval")] })[0];
cases.push({ id: "C", description: "different wording retains the complete proposition under the deterministic paraphrase guard", inputSummary: "For TSCH, the 125 us slot boundary plus guard interval is required; verified at topic://F-C.", result: c });

const tracker = new CompactionTracker({ sessionId: "s-two" });
const dFact = fact("F-D", "timeout is 300 ms", { conditions: { mode: "cold" } });
const runEpoch = (compactionId, summary) => {
  tracker.observe({ type: "compaction/start", seq: 20, data: { compactionId } });
  tracker.observe({ type: "compaction/summary", seq: 21, data: { compactionId, summary, shadowedSeqs: [10] } });
  tracker.observe({ type: "user/message", seq: 22, data: { sourceEventSeqs: [20, 21, 10] } });
  tracker.observe({ type: "compaction/end", seq: 23, data: { compactionId } });
  return tracker.finalize({ records: [{ seq: 10, facts: [dFact], needIds: ["n-two"] }], taskModel: baseTask });
};
const first = runEpoch("c-one", "timeout is 300 ms; mode=cold; verified at topic://F-D");
const second = runEpoch("c-two", "timeout is 300 ms; verified at topic://F-D");
cases.push({ id: "D", description: "two consecutive compactions keep separate epoch decisions", result: {
  firstEpoch: first.epoch, firstRetention: first.retention[0].retention,
  secondEpoch: second.epoch, secondRetention: second.retention[0].retention,
  latestEpoch: tracker.latest().epoch
} });

const e = retention({
  summary: "TSCH timing uses 125 us slots",
  facts: [fact("F-E", "TSCH requires a 125 us slot boundary and guard interval")],
  task: { primaryGoal: "整理税务申报材料", entities: [], subGoals: [], openQuestions: [], currentStep: "" }
})[0];
cases.push({ id: "E", description: "knowledge is not recovered when the current task no longer needs it", inputSummary: "TSCH timing uses 125 us slots", result: e });

const g = retention({ summary: "hmm", facts: [fact("F-G", "timeout is 300 ms")] })[0];
cases.push({ id: "G", description: "an unusable summary remains unknown and is not promoted", inputSummary: "hmm", result: g });

const testCommand = [process.execPath, "--test", "test/unit/compaction-regression.test.mjs", "test/integration/reflex2-compaction-recall.test.mjs"];
const testRun = spawnSync(testCommand[0], testCommand.slice(1), { cwd: repo, encoding: "utf8", timeout: 120000 });
if (testRun.status !== 0) throw new Error("compaction regression tests failed:\n" + testRun.stdout + "\n" + testRun.stderr);
const passMatch = String(testRun.stdout).match(/pass (\d+)/);
const failMatch = String(testRun.stdout).match(/fail (\d+)/);
cases.push({
  id: "F",
  description: "an async recall completing after compaction cannot merge into the new ContextEpoch",
  test: "test/integration/reflex2-compaction-recall.test.mjs",
  status: "pass",
  assertions: ["stale result does not create a candidate bucket", "stale result is not indexed into facts", "async_recall_stale reason task_boundary_changed is logged"]
});

const result = {
  schema: "reflex2.compaction-regression.v1",
  createdAt: new Date().toISOString(),
  status: "PASS_WITH_LIMITATIONS",
  retentionStates: ["retained_full", "retained_partial", "condition_lost", "evidence_lost", "lost", "unknown"],
  cases,
  testRun: {
    command: testCommand.slice(1).join(" "),
    exitCode: testRun.status,
    pass: passMatch ? Number(passMatch[1]) : null,
    fail: failMatch ? Number(failMatch[1]) : null,
    stdoutTail: String(testRun.stdout).trim().split("\n").slice(-12)
  },
  limitations: [
    "retained_full for a paraphrase is deterministic token/number/negation coverage, not independent semantic verification; the basis is recorded per row.",
    "Summary quality is evaluated only against the delivered fact records known to the tracker; unknown summaries are not guessed.",
    "This run uses synthetic compaction events and a fake async recall scheduler. It proves the state machine and stale-result guard, not production compaction policy."
  ],
  sourceSha256: {
    "core/session/context-epoch.mjs": sha256(readFileSync(resolve(repo, "core/session/context-epoch.mjs"))),
    "test/unit/compaction-regression.test.mjs": sha256(readFileSync(resolve(repo, "test/unit/compaction-regression.test.mjs"))),
    "test/integration/reflex2-compaction-recall.test.mjs": sha256(readFileSync(resolve(repo, "test/integration/reflex2-compaction-recall.test.mjs")))
  },
  productionAccess: false,
  realModelCalls: 0,
  realEmbeddingCalls: 0
};
const outDir = resolve(repo, "docs/joint/j2/reflex2");
mkdirSync(outDir, { recursive: true });
const outPath = resolve(outDir, "REFLEX2_COMPACTION_REGRESSION.json");
writeFileSync(outPath, JSON.stringify(result, null, 2) + "\n", "utf8");
console.log(JSON.stringify({ outPath, cases: cases.map((item) => ({ id: item.id, retention: item.result?.retention, basis: item.result?.retentionBasis, needsReinjection: item.result?.needsReinjection })), testRun: result.testRun, sha256: sha256(readFileSync(outPath)) }, null, 2));

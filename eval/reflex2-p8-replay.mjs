import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { MemoryReflexApp } from "../core/runtime/app.mjs";
import { normalizeConfig } from "../core/config/schema.mjs";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const OUT = ROOT + "/docs/joint/j2/reflex2/P8_REPLAY_RESULT.json";
const FACT_INDEX = "D:/OpenVikingData/_work/reflex2-real-task/reflex2-real-fact-index.json";
const P0 = JSON.parse(readFileSync(ROOT + "/docs/joint/j2/reflex2/P0_ERROR_NEED_ATTRIBUTION.json", "utf8"));
const B = JSON.parse(readFileSync(ROOT + "/docs/joint/j2/reflex2/real-ab/runs/B/result.json", "utf8"));
const sha = (value) => createHash("sha256").update(value).digest("hex");
const auditDir = "D:/OpenVikingData/_work/reflex2-p8-replay/" + Date.now();
mkdirSync(auditDir, { recursive: true });
const config = normalizeConfig({
  mode: "active",
  runtimeInjection: { enabled: true, defaultEnabled: true },
  scope: { project: "sparklink-eval", scopeUri: "viking://user/admin/memories/topics/sparklink-eval/" },
  retrieval: { route: "find", factIndex: { enabled: false } },
  select: { grounding: false },
  reflex2: { enabled: true, initialRecall: { enabled: false }, activationPool: { enabled: false } },
  audit: { dir: auditDir },
  shadow: { logPath: auditDir + "/shadow.jsonl" }
});
const app = new MemoryReflexApp({ get: () => null }, config, {
  router: { recall: async () => ({ route: "B", items: [], documents: [], errors: [], degraded: true }) }
});
const agent = { id: "session-replay" };
await app.onAgentCreated(agent, "startup");
const state = app.store.get(agent.id);

// 1) Replay the exact real TypeError execution observation.
const errorText = P0.creation.stimulusEvent.head + "\n    at eval (eval at evaluate)";
await app.onToolResult({ agent, name: "run_code", callId: "replay-1", arguments: "{}" }, { isError: true, content: [{ type: "text", text: errorText }] });
const afterError = {
  blockingNeeds: [...state.needs.values()].filter((need) => need.blocking).length,
  totalNeeds: state.needs.size,
  observations: state.executionObservations.map((row) => ({ tool: row.tool, failureClass: row.failureClass, reason: row.reason, needAdmitted: row.needAdmitted })),
  note: state.executionObservations.at(-1)?.panelNote ?? null
};

// 2) Replay the B-arm candidate snapshot through the bounded pool ingestion.
let facts = [];
let factSource = "synthetic";
try {
  const index = JSON.parse(readFileSync(FACT_INDEX, "utf8"));
  facts = (index.facts ?? []).filter((fact) => fact?.statement).map((fact, i) => ({
    ...fact, revision: fact.revision ?? "r1", nativeId: fact.nativeId ?? "F" + (100 + i)
  }));
  factSource = "reflex2-real-fact-index.json";
} catch {
  facts = Array.from({ length: 64 }, (_, i) => ({
    id: "syn-" + i, nativeId: "F" + (500 + i), statement: "回放候选 " + i + "：TSCH 定时与 40.8349 ms 栅格相关观察。",
    scopeUri: "viking://user/admin/memories/topics/sparklink-eval/", revision: "r1", evidenceLevel: "verified"
  }));
}
const batches = [];
for (let round = 0; round < 7; round++) {
  const slice = facts.slice((round * 64) % Math.max(1, facts.length - 64), ((round * 64) % Math.max(1, facts.length - 64)) + 64);
  const added = app.ingestRollingCandidates(state, slice, { origin: "recall", needId: null, step: round + 1, epoch: 0, source: "replay" });
  batches.push({ round: round + 1, candidates: slice.length, added, stats: { size: state.rollingPool.stats().size, changes: { ...state.rollingPool.stats().changes } } });
}
const replayPool = {
  size: state.rollingPool.stats().size,
  changes: { ...state.rollingPool.stats().changes },
  events: state.rollingPool.snapshotEvents(12).map((row) => ({ action: row.action, reason: row.reason, step: row.step })),
  batches
};
let realPool = null;
let realPoolSource = "unavailable";
try {
  const lines = readFileSync(ROOT + "/docs/joint/j2/reflex2/real-ab/runs/B/audit/decisions.jsonl", "utf8").trim().split(/\r?\n/);
  for (const line of lines) {
    const row = JSON.parse(line);
    if (row.kind === "reflex2_pool_evaluated" && row.step === 2) { realPool = row.stats?.changes ?? null; realPoolSource = "B audit decisions step 2"; }
  }
} catch {}

// 3) Replay the capability prompt.
const prompt = "结合项目已有的射频驱动、定时器机制和实验记录，判断 HI2821 是否能够支持 TSCH 所需的精准定时收发，并明确已确认能力、限制和未知项。";
const user = { id: "u-replay", role: "user", source: { kind: "user" }, content: [{ type: "text", text: prompt }] };
await app.onPreStep({ agent, turn: 2, step: 9, messages: [user] }, { kind: "enter", messages: [user] });
const capabilityNeed = [...state.needs.values()].find((need) => need.ruleId === "R1" && need.structure?.askKind);
const capability = capabilityNeed ? {
  ruleId: capabilityNeed.ruleId, gap: capabilityNeed.gap.type, askKind: capabilityNeed.structure.askKind,
  question: capabilityNeed.question, questionChars: capabilityNeed.question.length,
  requiredAttribute: capabilityNeed.structure.requiredAttribute
} : null;

const result = {
  schema: "reflex2.p8-replay.v1",
  generatedAt: new Date().toISOString(),
  sources: {
    p0: "docs/joint/j2/reflex2/P0_ERROR_NEED_ATTRIBUTION.json",
    bRunResult: "docs/joint/j2/reflex2/real-ab/runs/B/result.json",
    factIndex: factSource,
    factIndexSha256: factSource === "reflex2-real-fact-index.json" ? sha(readFileSync(FACT_INDEX)) : null
  },
  errorReplay: { stimulus: errorText.slice(0, 200), ...afterError },
  poolReplay: { batches: replayPool.batches.length, ingested: batches.reduce((n, row) => n + row.added, 0), ...replayPool, realBRun: realPool, realBRunSource: realPoolSource },
  capabilityReplay: capability,
  checks: {
    noBlockingRecoveryFromReplayedError: afterError.blockingNeeds === 0,
    errorRecordedAsObservation: afterError.observations.length === 1 && afterError.observations[0].needAdmitted === false,
    poolIngestBoundedPerBatch: batches.every((row) => row.added <= 8),
    poolNoMergeChurn: replayPool.changes.merged === 0,
    poolEventsRecorded: state.rollingPool.snapshotEvents(200).length > 0,
    capabilityNotDefinition: Boolean(capability && capability.gap === "condition" && capability.askKind === "capability"),
    capabilityQuestionConcise: Boolean(capability && capability.questionChars <= 140 && !capability.question.includes("结合项目已有的射频驱动"))
  }
};
writeFileSync(OUT, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result.checks, null, 1));
console.log("error", JSON.stringify(afterError));
console.log("pool", JSON.stringify({ ingested: result.poolReplay.ingested, changes: replayPool.changes, real: realPool }));
console.log("capability", JSON.stringify(capability));

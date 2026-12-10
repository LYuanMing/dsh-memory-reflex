import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const runDir = process.argv[2] || "D:/OpenVikingData/_work/reflex2-real-task/runs/reflex2-hi2821-1796907428838-e915cd29";
const factPath = process.argv[3] || "D:/OpenVikingData/_work/reflex2-real-task/reflex2-real-fact-index.json";
const outPath = process.argv[4] || path.join(repo, "docs/joint/j2/reflex2/panel/status.json");

const decisions = fs.readFileSync(path.join(runDir, "stage/audit/decisions.jsonl"), "utf8").trim().split(/\r?\n/).map((line) => JSON.parse(line));
const index = JSON.parse(fs.readFileSync(factPath, "utf8"));
const facts = new Map(index.facts.map((fact) => [fact.id, fact]));
const steps = decisions.filter((row) => row.kind === "pre_step_decision").sort((a, b) => a.step - b.step);
const last = steps.at(-1);
const abstains = decisions.filter((row) => row.kind === "abstain_no_gap_coverage");
const served = decisions.filter((row) => row.kind === "reflex2_pool_served");
const pool = decisions.filter((row) => row.kind === "reflex2_pool_evaluated" && row.step === 2).at(-1)?.stats || {};

const ids = new Set();
for (const row of abstains) for (const id of row.candidateIds || []) ids.add(id);
const candidates = [...ids].slice(0, 64).map((id) => {
  const fact = facts.get(id);
  if (!fact) return null;
  const relatedNeedIds = abstains.filter((row) => (row.candidateIds || []).includes(id)).map((row) => row.need);
  return {
    candidateId: "cand-" + id.slice(0, 12), factUid: id, localFactId: id, nativeId: fact.nativeId, revision: fact.revision,
    statement: fact.statement, topicUri: fact.scopeUri, sourceUri: fact.sourceUri, evidenceStatus: fact.evidenceStatus, evidenceLevel: fact.evidenceLevel,
    conditions: fact.conditions || [], exceptions: fact.exceptions || [], lifecycle: fact.lifecycleStatus || "current", origin: "fact_index", origins: ["fact_index"],
    historicalSources: [], relatedNeedIds: [...new Set(relatedNeedIds)], relatedSubGoalIds: [], relevance: null, peakRelevance: null,
    scope: fact.scopeUri, status: "qualified", explicitProtected: false, taskProtected: false, protected: true, hardRejected: false, rejectReason: null,
    whyEntered: ["fact_index_query:bm25"], contextEpoch: 0, inCurrentContext: false,
    factEvidence: { nativeId: fact.nativeId, factUid: id, sourceUri: fact.sourceUri, topicUri: fact.scopeUri, evidenceLevel: fact.evidenceLevel, evidenceStatus: fact.evidenceStatus, docRevision: fact.docRevision, originalSourceAvailable: true },
    associationIsOriginalEvidence: false
  };
}).filter(Boolean);

const needs = (last?.needs || []).map((need) => {
  const abstain = abstains.filter((row) => row.need === need.id).at(-1);
  const servedRow = served.filter((row) => row.needId === need.id).at(-1);
  return {
    id: need.id, kind: need.kind || "knowledge", layer: "local", persistent: false, blocking: Boolean(need.blocking),
    gapType: need.gap, requiredAttribute: need.requiredAttribute, question: need.question, gapDescription: need.question,
    outcome: "abstain_no_gap_coverage", status: "open", task: last?.decisionFrame?.objective || "", entities: ["Hi2821", "TSCH"],
    admittedAt: last?.ts || null, filterReason: "abstain_no_gap_coverage", selectedFactIds: [], candidateCount: abstain?.candidates || 0,
    selectionRecorded: true, serializationRecorded: false, shadowSimulated: false,
    chain: { needGenerated: true, recallTriggered: true, candidatesFound: Boolean(abstain?.candidates), passedFilter: false, selected: false, inRequest: false },
    recall: { error: null }, requestSeq: null, messageId: null,
    candidates: (abstain?.candidateIds || []).slice(0, 8).map((id) => {
      const fact = facts.get(id);
      return { id, nativeId: fact?.nativeId, passed: false, selected: false, filterReason: "abstain_no_gap_coverage", relevance: null, statement: fact?.statement, topic: fact?.sourceUri, sourceUri: fact?.sourceUri, evidenceLevel: fact?.evidenceLevel, evidenceStatus: fact?.evidenceStatus, lifecycleStatus: fact?.lifecycleStatus || "current", conditions: fact?.conditions || [], exceptions: fact?.exceptions || [] };
    }),
    basis: { type: need.ruleId ? "rule:" + need.ruleId : "predictive", tool: null, isError: false, step: last?.step || 4, at: last?.ts || null, excerpt: need.question },
    rawNeed: { id: need.id, gap: need.gap, question: need.question, requiredAttribute: need.requiredAttribute },
    servedFacts: servedRow?.facts || []
  };
});

const attempt = { id: "archived-" + path.basename(runDir) + "-step-" + (last?.step || 4), sessionId: "session-8617419f-0a2f-42a5-9ea0-f70ff7f98971", turn: 1, step: last?.step || 4, mode: "active", enabled: true, outcome: "abstain_no_gap_coverage", requestSeq: null, startedAt: last?.ts || null, needs };
const status = {
  enabled: true, configuredMode: "active", effective: "active", canInject: true, featureEnabled: true, mode: "archived", requestSeq: null, stage: 4, stageName: "selection_abstained",
  explain: { attempts: [attempt], latest: { id: attempt.id }, request: null },
  reflex2: {
    enabled: true,
    taskModel: { sessionId: attempt.sessionId, primaryGoal: last?.decisionFrame?.objective || "", subGoals: [], entities: ["Hi2821", "TSCH"], constraints: ["仅依据冻结历史资料"], currentStep: last?.step || 4, openQuestions: needs.map((n) => n.question), semanticVersion: 1, taskGeneration: 0, updatedAt: last?.ts || null, lastTransition: { type: "initial", material: true, at: last?.ts || null, summary: "任务模型由首条用户消息建立；本快照取归档记录" }, boundaryHistory: [] },
    candidatePool: candidates,
    candidateStats: { size: pool.size ?? candidates.length, counts: pool.counts || { qualified: candidates.length }, bytes: pool.bytes ?? 0, softLimit: pool.softLimit ?? 32, hardLimit: pool.hardLimit ?? 64, maxBytes: pool.maxBytes ?? 131072, generation: pool.generation ?? 0, taskGeneration: pool.taskGeneration ?? 0, changes: pool.changes || {}, protected: pool.protected ?? candidates.length, reopenable: pool.reopenable ?? 0 },
    compactionEpochs: 0, latestCompaction: null,
    contextEpoch: { current: 0, lastCompactedAt: null, delivered: [], reinjected: [], deliveredFactCount: 0, retention: null },
    runtimeLifecycle: { snapshotRestored: false, live: false, source: "archived_run:" + path.basename(runDir), restoredAt: null }
  }
};
fs.writeFileSync(outPath, JSON.stringify(status, null, 2) + "\n");
console.log(JSON.stringify({ outPath, candidates: candidates.length, needs: needs.length }, null, 2));

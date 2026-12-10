import fs from "node:fs";
import path from "node:path";
const root = "D:/OpenVikingData/dsh-memory-reflex";
const out = "D:/OpenVikingData/_work/reflex2-restart-live";
const result = JSON.parse(fs.readFileSync(out + "/result.json", "utf8"));
const stateFile = out + "/state/sessions/" + result.state.filesAfter[0];
const snap = JSON.parse(fs.readFileSync(stateFile, "utf8"));
const pool = Array.isArray(snap.reflex2.rollingPool) ? snap.reflex2.rollingPool : [];
const injected = result.run1.audit.find((row) => row.kind === "runtime_injection_injected");
const txn = result.run1.audit.find((row) => row.kind === "txn_prepared");
const counts = {};
for (const row of pool) counts[row.status] = (counts[row.status] ?? 0) + 1;
const candidates = pool.map((row) => ({
  candidateId: row.candidateId,
  factUid: row.factUid,
  nativeId: row.fact?.nativeId ?? row.localFactId,
  statement: row.statement,
  topicUri: row.topicUri,
  sourceUri: row.fact?.sourceUri ?? row.topicUri,
  evidenceStatus: row.fact?.evidenceStatus ?? row.evidence,
  evidenceLevel: row.fact?.evidenceLevel ?? row.evidence,
  conditions: row.conditions ?? [],
  exceptions: row.fact?.exceptions ?? [],
  lifecycle: row.lifecycle,
  origin: row.origin,
  origins: row.origins,
  historicalSources: row.historicalSources ?? [],
  relatedNeedIds: row.relatedNeedIds ?? [],
  relatedSubGoalIds: row.relatedSubGoalIds ?? [],
  relevance: row.relevance,
  peakRelevance: row.peakRelevance,
  scope: row.scope,
  status: row.status,
  explicitProtected: row.explicitProtected,
  taskProtected: row.taskProtected,
  protected: row.protected,
  hardRejected: row.hardRejected,
  rejectReason: row.rejectReason,
  whyEntered: row.whyEntered ?? [],
  contextEpoch: row.contextEpoch,
  inCurrentContext: (row.fact?.id ?? row.localFactId) === "Fc0b5b7dc16" || row.localFactId === "F201"
}));
const delivered = injected ? [{
  messageId: injected.messageId,
  needId: injected.needIds?.[0] ?? null,
  needIds: injected.needIds ?? [],
  factIds: injected.factIds ?? [],
  tokens: txn?.tokens ?? null,
  contextEpoch: injected.epoch ?? 0,
  seq: 26,
  source: "active"
}] : [];
const status = {
  enabled: true,
  configuredMode: "active",
  effective: "active",
  canInject: true,
  featureEnabled: true,
  mode: "runtime",
  requestSeq: injected?.requestSeq ?? null,
  stage: 4,
  stageName: "injected_into_request",
  explain: { attempts: [], latest: null, request: null },
  reflex2: {
    enabled: true,
    taskModel: snap.reflex2.taskModel,
    candidatePool: candidates,
    candidateStats: {
      size: candidates.length,
      counts,
      bytes: JSON.stringify(candidates).length,
      softLimit: 32,
      hardLimit: 64,
      maxBytes: 131072,
      generation: 1,
      taskGeneration: snap.reflex2.taskGeneration,
      changes: { added: candidates.length, merged: 0, reopened: 0, rejected: 0, expired: 0, evicted: 0 },
      protected: candidates.filter((row) => row.protected).length,
      reopenable: 0
    },
    compactionEpochs: 0,
    latestCompaction: null,
    contextEpoch: {
      current: 0,
      lastCompactedAt: null,
      delivered,
      reinjected: [],
      deliveredFactCount: delivered.reduce((n, row) => n + row.factIds.length, 0),
      retention: null
    }
  }
};
const targetDir = path.join(root, "docs/joint/j2/reflex2/panel");
fs.mkdirSync(targetDir, { recursive: true });
fs.writeFileSync(path.join(targetDir, "status.json"), JSON.stringify(status, null, 2) + "\n");
console.log(JSON.stringify({ status: path.join(targetDir, "status.json"), pool: candidates.length, delivered: delivered.length, task: snap.reflex2.taskModel.primaryGoal }, null, 2));

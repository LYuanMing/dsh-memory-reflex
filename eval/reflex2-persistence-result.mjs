import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
const root = "D:/OpenVikingData/dsh-memory-reflex";
const out = "D:/OpenVikingData/_work/reflex2-restart-live";
const result = JSON.parse(fs.readFileSync(out + "/result.json", "utf8"));
const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
const patch2 = fs.readFileSync(out + "/patch-run2.yml", "utf8");
const stateFile = out + "/state/sessions/" + result.state.filesAfter[0];
const stateRaw = fs.readFileSync(stateFile);
const snapshot = JSON.parse(stateRaw.toString("utf8"));
const run1 = result.run1;
const run2 = result.run2;
const restored = run2.audit.find((row) => row.kind === "state_restored") ?? null;
const decision = run2.audit.find((row) => row.kind === "runtime_injection_decision") ?? null;
const newInjected = run2.audit.filter((row) => row.kind === "runtime_injection_injected");
const pool = snapshot.reflex2?.rollingPool ?? [];
const poolRows = Array.isArray(pool) ? pool : Object.values(pool?.entries ?? {});
const run1Capture = result.capturesSummary.find((row) => row.run === "run1" && row.injectionBlocks === 1) ?? null;
const run2Capture = result.capturesSummary.find((row) => row.run === "run2") ?? null;
const checks = {
  snapshotExists: fs.existsSync(stateFile),
  schema2: snapshot.schemaVersion === 2,
  taskModelPersisted: snapshot.reflex2?.taskModel?.primaryGoal === "COM15 烧录为什么失败？",
  poolPersisted: poolRows.length === 2,
  historicalProvenancePersisted: poolRows.every((row) => row.sessionId === result.sessionId),
  restoreEventObserved: Boolean(restored),
  taskGenerationMatched: snapshot.reflex2?.taskGeneration === 0 && Boolean(restored),
  restoredFactsCount: restored?.facts === 2,
  noInFlightRequestRestored: newInjected.length === 0,
  defaultOffHonored: /defaultEnabled: false/.test(patch2) && decision?.enabled === false && decision?.decision === "off",
  noAppendPendingAsDelivery: !run2.audit.some((row) => row.kind === "append_pending" || row.kind === "txn_prepared"),
  priorKnowledgeStillVisibleAsHistory: (run2Capture?.injectionBlocks ?? 0) === 1,
  noNewMemoryBlock: (run2Capture?.injectionBlocks ?? 0) === (run1Capture?.injectionBlocks ?? 0) && newInjected.length === 0
};
const report = {
  schema: "reflex2.persistence-result.v1",
  generatedAt: new Date().toISOString(),
  task: "m17254 §6 isolated DSH restart persistence",
  status: Object.values(checks).every(Boolean) ? "PASS_WITH_LIMITATIONS" : "FAIL",
  runtime: {
    isolated: true,
    productionServiceTouched: false,
    realModelCalls: 0,
    realEmbeddingCalls: 0,
    dshHome: out + "/dsh-home",
    stateFile,
    snapshotSha256: sha(stateRaw),
    snapshotSchema: snapshot.schemaVersion,
    snapshotBytes: stateRaw.length
  },
  processes: [
    { run: "run1", exitCode: run1.exitCode, sessionId: run1.sessionId, defaultEnabled: true },
    { run: "run2", exitCode: run2.exitCode, sessionId: run2.sessionId, defaultEnabled: false, resumedWithSessionId: true }
  ],
  persisted: {
    taskGeneration: snapshot.reflex2?.taskGeneration ?? null,
    semanticVersion: snapshot.reflex2?.semanticVersion ?? null,
    taskGoal: snapshot.reflex2?.taskModel?.primaryGoal ?? null,
    entities: snapshot.reflex2?.taskModel?.entities ?? [],
    poolRows: poolRows.map((row) => ({
      candidateId: row.candidateId,
      status: row.status,
      statement: row.statement,
      topicUri: row.topicUri,
      sessionId: row.sessionId,
      relatedNeedIds: row.relatedNeedIds,
      hardRejected: row.hardRejected,
      explicitProtected: row.explicitProtected
    })),
    contextEpoch: snapshot.reflex2?.lastCompactionEpoch?.epoch ?? null,
    predictiveSemanticVersion: snapshot.reflex2?.predictiveSemanticVersion ?? null,
    injections: snapshot.injections?.length ?? null,
    appendPendingCount: Array.isArray(snapshot.appendPending) ? snapshot.appendPending.length : 0
  },
  restored,
  decision,
  newInjectedCount: newInjected.length,
  captures: result.capturesSummary,
  checks,
  timeline: [
    { at: run1.audit.find((row) => row.kind === "state_saved" && row.reason === "after_persisted")?.ts ?? null, event: "run1 state_saved after_persisted" },
    { at: run1.audit.find((row) => row.kind === "state_saved" && row.reason === "before_dispose")?.ts ?? null, event: "run1 state_saved before_dispose" },
    { at: restored?.ts ?? null, event: "run2 state_restored schema2" },
    { at: decision?.ts ?? null, event: "run2 runtime_injection_decision off; no new injection" }
  ],
  limitations: [
    "run2's captured request still contains the memory block delivered in run1 because the resumed DSH session includes prior conversation history. It is historical message content, not a new append or delivery.",
    "The provider body has no sessionId; process correlation uses the DSH --session-id and the plugin audit sessionId.",
    "This test verifies isolated restart and default-OFF behavior; it does not verify desktop DSH hot restart or production deployment.",
    "The restored pool is bounded derived state, not a second knowledge base; fact eligibility is re-checked by the normal runtime gates when used."
  ],
  sha256: null
};
report.sha256 = sha(JSON.stringify({ ...report, sha256: null }));
const target = path.join(root, "docs/joint/j2/reflex2/REFLEX2_PERSISTENCE_RESULT.json");
fs.writeFileSync(target, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ target, sha256: report.sha256, status: report.status, checks, persisted: report.persisted, restored, decision }, null, 2));

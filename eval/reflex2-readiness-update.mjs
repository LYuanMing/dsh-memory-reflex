import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const DOCS = path.join(ROOT, "docs/joint/j2/reflex2");
const READY = path.join(ROOT, "docs/joint/JOINT_READINESS.json");
const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const rel = (p) => path.relative(ROOT, p).replaceAll("\\", "/");
const deliverable = (name) => {
  const p = path.join(DOCS, name);
  return { path: rel(p), bytes: fs.statSync(p).size, sha256: sha(p) };
};
const files = [
  "REFLEX2_P6_SESSION_ASSOCIATION.json",
  "REFLEX2_PERSISTENCE_RESULT.json",
  "REFLEX2_RUNTIME_DELIVERY_TRACE.json",
  "REFLEX2_COMPACTION_REGRESSION.json",
  "REFLEX2_ZERO_CALL_SUITE.json",
  "REFLEX2_REAL_TASK_READY.json",
  "REFLEX2_REAL_TASK_BUDGET_REQUEST.json",
  "panel/task-model.png",
  "panel/candidate-pool.png",
  "panel/context-epoch.png",
  "panel/status.json",
  "panel/index.html"
].map(deliverable);

const readiness = JSON.parse(fs.readFileSync(READY, "utf8"));
readiness.generatedAt = new Date().toISOString();
readiness.overall = "J0_PASS_WITH_LIMITATIONS__J1_PARTIAL__J2_COMPLETED_WITH_CONTROL_FAILURES__T3R1_DEV_PILOT_COMPLETED__J3_NOT_AUTHORIZED__REFLEX2_P0_P6_ISOLATED_PASS_WITH_LIMITATIONS__P7_NOT_VERIFIED";
readiness.stages.REFLEX2 = {
  status: "p0_p6_isolated_pass_with_limitations",
  detail: "P0 audit plus isolated P1-P6 implementation and zero-call/actual-DSH-mock validation. SessionTaskModel, predictive/active/recovery Needs, RollingCandidatePool, incremental injection, real compaction retention, read-only historical Session association, schema-2 restart persistence, request-boundary delivery trace and explainability panel are implemented. P6 is PASS_WITH_LIMITATIONS; P7 real-task benefit is NOT_VERIFIED. Production not connected; no real completion/embedding calls; no Active/Tier2/L2/Canary/V4."
};
readiness.sourceVersions.reflex.commit = "2e85a77";
readiness.sourceVersions.reflex.workingTree = "P6 source and evidence are uncommitted at this readiness write; unrelated dirty budget/proxy/e2e files are excluded from the delivery commit";
readiness.sourceVersions.reflex.p6Baseline = "2e85a77";
readiness.sourceVersions.reflex.tests = "820 tests: 801 pass, 0 fail, 19 skipped";
readiness.sourceVersions.reflex.testsDetail = "Full npm test after P6. The original 800 tests remain; 20 new P6 regression tests were added without weakening an existing security gate.";
readiness.stages.P6 = {
  status: "pass_with_limitations",
  detail: "Read-only historical Session association, unified RollingCandidatePool, task boundary handling, schema-2 persistence, compaction A-G and actual DSH Mock Provider request capture are implemented. P6 uses a local frozen archive/topic root; it does not call or modify production OpenViking."
};
readiness.reflex2P6 = {
  status: "PASS_WITH_LIMITATIONS",
  scope: "P6 historical Session association plus the P1-P5 dynamic behaviour needed for the runtime closure",
  p7: "NOT_VERIFIED",
  productionTouched: false,
  realCompletionCalls: 0,
  realEmbeddingCalls: 0,
  fullSuite: { tests: 820, pass: 801, fail: 0, skipped: 19 },
  checks: {
    readOnlyArchiveAdapter: true,
    authorizedUserAndSessionIdExact: true,
    noRawMessagesBecomeFacts: true,
    unifiedCandidatePoolNoThirdPool: true,
    softRejectsReopenHardGatesStay: true,
    taskSwitchClearsUnrelatedCandidates: true,
    multiNeedSharedCandidate: true,
    asyncLateResultIsolated: true,
    schema2RoundTrip: true,
    schema1MigrationNoInventedState: true,
    defaultOffAfterRestart: true,
    noAppendPendingAsDelivery: true,
    compactionAG: "7/7 PASS",
    zeroCallSuite: "11/11 PASS including task-spec-complete negative control",
    actualDshRequestObserved: true,
    blockInActualRequestBytes: true,
    panelViewsFromRuntimeEvents: true,
    taskSpecAlreadyVisibleNotInjected: true
  },
  deliverables: files,
  limitations: [
    "The local Session archive has no reliable title/project metadata; discovery uses bounded metadata, recall-log anchors and at most two memory_diff anchors per session.",
    "A 64 KiB truncated memory_diff is parsed for topic URIs only, not as a complete operation log.",
    "P6 topic facts come from a local frozen topic root/provider, not from the production Fact API.",
    "The actual request trace correlates a capture index/requestSeq and body bytes because the provider request body has no provider requestId or sessionId.",
    "The panel fixture is generated from a real persisted runtime snapshot and audit, but Need explainability shows unavailable where the runtime did not record it.",
    "The task-spec-complete negative-control result depends on deterministic statement visibility; it is not a general semantic proof of completeness.",
    "No independent external review has been completed.",
    "P7 real-task A/B is prepared but not executed; no budget approval yet."
  ]
};
const blockers = new Set(readiness.releaseGate.blockers ?? []);
blockers.add("P7 is NOT_VERIFIED: the HI2821 A/B task is prepared but has not run and its budget request is pending");
blockers.add("The task-spec-complete negative control uses deterministic visible-statement coverage, not an independently validated semantic completeness judge");
readiness.releaseGate.blockers = [...blockers];
readiness.releaseGate.status = "blocked";
const next = readiness.nextMinimumWork ?? [];
for (const item of [
  "Run the prepared HI2821 A/B only after the separate real-call budget is approved; do not treat this pair as an old-Reflex comparison",
  "Keep P7 NOT_VERIFIED until an independent reviewer checks both answers against the frozen evidence"
]) if (!next.includes(item)) next.push(item);
readiness.nextMinimumWork = next;
readiness.userAuthorization.reflex2P6 = {
  authorizedScope: "P1-P6 isolated implementation, zero-call regression, actual DSH headless with Mock Provider, read-only historical archive association",
  productionAccess: false,
  realCompletions: false,
  realEmbeddings: false,
  oldReflexComparison: false
};
readiness.budget.reflex2P6 = {
  newRealModelCalls: 0,
  newRealEmbeddingCalls: 0,
  requestedRealTaskBudget: "PENDING_USER_APPROVAL",
  requestedBudgetPath: "docs/joint/j2/reflex2/REFLEX2_REAL_TASK_BUDGET_REQUEST.json"
};
readiness.realTaskBenefit.reflex2RealTask = {
  status: "PREPARED_NOT_STARTED",
  taskId: "reflex2-real-hi2821-tsch-v1",
  arms: ["A runtime OFF", "B runtime ON"],
  executionAuthorized: false,
  budgetApproved: false,
  note: "Two independent runs with the same task, frozen workspace, model and tools. This can test incremental delivery value, not superiority over old Reflex."
};
readiness.p4b = "PARTIAL";
fs.writeFileSync(READY, JSON.stringify(readiness, null, 2) + "\n");
console.log(JSON.stringify({ readiness: sha(READY), files, overall: readiness.overall }, null, 2));

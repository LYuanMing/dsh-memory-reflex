import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const J2 = path.join(ROOT, "docs/joint/j2");
const RUNS = "D:/OpenVikingData/_work/j2-runs";
const RUN_META = [
  { runId: "j2-t3-a-1796666663322", task: "T3", arm: "A" },
  { runId: "j2-t3-b-1796668747551", task: "T3", arm: "B" },
  { runId: "j2-t3-c-1796668823792", task: "T3", arm: "C" },
  { runId: "j2-t3-d-1796668961444", task: "T3", arm: "D" },
  { runId: "j2-t6-a-1796666626061", task: "T6", arm: "A" },
  { runId: "j2-t6-b-1796669057338", task: "T6", arm: "B" },
  { runId: "j2-t6-c-1796669089728", task: "T6", arm: "C" },
  { runId: "j2-t6-d-1796669111157", task: "T6", arm: "D" }
];

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const hashFile = (file) => fs.existsSync(file) ? sha256(fs.readFileSync(file)) : null;
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const readJsonl = (file) => fs.existsSync(file) ? fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse) : [];
const rel = (file) => path.relative(ROOT, file).replace(/\\/g, "/");
const runDir = (id) => path.join(RUNS, id);
const auditPath = (id) => path.join(runDir(id), "stage-evidence/stage/audit/decisions.jsonl");
const factIndexPath = path.join(J2, "semantic_index/fact-index.json");
const cPatch = "D:/OpenVikingData/_work/j2-e2e/patches/c-real.patch.yml";
const dPatch = "D:/OpenVikingData/_work/j2-e2e/patches/d-real.patch.yml";

function loadRun(meta) {
  const dir = runDir(meta.runId);
  const result = readJson(path.join(dir, "result.json"));
  const audit = readJsonl(auditPath(meta.runId));
  const stdout = readJsonl(path.join(dir, "dsh.stdout.jsonl"));
  const calls = readJsonl(path.join(dir, "completion_calls.jsonl"));
  const stepUsage = stdout.filter((e) => e.type === "status" && e.phase === "step_end").map((e) => ({ step: e.step, usage: e.usage, at: null }));
  const turn = audit.find((e) => e.kind === "turn_stopping") ?? null;
  const preSteps = audit.filter((e) => e.kind === "pre_step_decision");
  const needs = audit.filter((e) => e.kind === "need_admitted");
  const recalls = audit.filter((e) => e.kind === "recall_ready" || e.kind === "async_recall_ready" || e.kind === "async_recall_partial");
  const queries = audit.filter((e) => e.kind === "fact_index_query");
  const activationSkipped = audit.filter((e) => e.kind === "activation_discovery_skipped");
  const initialRecall = audit.filter((e) => e.kind === "initial_recall_completed");
  const postGate = audit.filter((e) => e.kind.startsWith("pool_post_gate"));
  const usage = turn ? {
    providerInputTokens: turn.providerInputTokens ?? null,
    providerOutputTokens: turn.providerOutputTokens ?? null,
    providerTotalTokens: turn.providerTotalTokens ?? null,
    providerRequests: turn.providerRequests ?? null,
    injectedTokens: turn.injectedTokens ?? null,
    tokenUsageKind: turn.tokenUsageKind ?? null
  } : null;
  const ledger = result.budget?.run ?? null;
  return {
    ...meta, dir, result, audit, stdout, calls, stepUsage, turn, preSteps, needs, recalls, queries,
    activationSkipped, initialRecall, postGate, usage, ledger,
    files: {
      result: rel(path.join(dir, "result.json")), resultSha256: hashFile(path.join(dir, "result.json")),
      audit: fs.existsSync(auditPath(meta.runId)) ? rel(auditPath(meta.runId)) : null,
      auditSha256: hashFile(auditPath(meta.runId)),
      stdout: rel(path.join(dir, "dsh.stdout.jsonl")), stdoutSha256: hashFile(path.join(dir, "dsh.stdout.jsonl")),
      calls: rel(path.join(dir, "completion_calls.jsonl")), callsSha256: hashFile(path.join(dir, "completion_calls.jsonl"))
    }
  };
}

const runs = RUN_META.map(loadRun);
const byId = Object.fromEntries(runs.map((r) => [r.runId, r]));
const c = byId["j2-t3-c-1796668823792"];
const d = byId["j2-t3-d-1796668961444"];
const t3cNeed = c.needs[0] ?? null;
const t3dNeed = d.needs[0] ?? null;
const cStep3 = c.preSteps.find((e) => e.step === 3) ?? null;
const dStep3 = d.preSteps.find((e) => e.step === 3) ?? null;
const cFactQuery = c.queries[0] ?? null;
const dFactQuery = d.queries[0] ?? null;
const cReady = c.audit.find((e) => e.kind === "recall_ready" && e.need === t3cNeed?.id) ?? null;
const dReady = d.audit.find((e) => e.kind === "recall_ready" && e.need === t3dNeed?.id) ?? null;

function judgeSummary(r) {
  const j = r.result.judge ?? {};
  return {
    pass: j.pass ?? null,
    checksPassed: j.checksPassed ?? null,
    checksExpected: Array.isArray(j.checksExpected) ? j.checksExpected.length : null,
    outputTail: typeof j.outputTail === "string" ? j.outputTail.slice(0, 600) : null
  };
}

function validity(r) {
  const isolation = r.result.isolation;
  const contaminated = r.runId === "j2-t3-a-1796666663322";
  const preGuard = r.runId === "j2-t6-a-1796666626061";
  const cProvider = r.runId === "j2-t3-c-1796668823792" ? r.usage : null;
  const budget = r.ledger?.observedTokens ?? r.result.budget?.tokens ?? null;
  let budgetCompliance = "within_recorded_single_run_ceiling";
  let budgetNote = null;
  if (r.runId === "j2-t3-a-1796666663322") { budgetCompliance = "ledger_over_single_run_ceiling"; budgetNote = "61,423 > 60,000; last call settled after reservation estimate."; }
  else if (r.runId === "j2-t3-c-1796668823792") { budgetCompliance = "ledger_over_provider_under"; budgetNote = "ledger 63,688 > 60,000; provider turn_stopping 52,622 < 60,000; difference is an unknown-usage stream fallback (23,827)."; }
  else if (r.runId === "j2-t3-b-1796668747551") { budgetCompliance = "next_request_refused_under_cap"; budgetNote = "52,165 observed; next full reservation 15,429 would exceed 60,000, so the request was refused before upstream."; }
  else if (r.runId === "j2-t3-d-1796668961444") { budgetCompliance = "next_request_refused_under_cap"; budgetNote = "49,978 observed; next full reservation 13,967 would exceed 60,000, so the request was refused before upstream."; }
  else if (r.task === "T6") { budgetCompliance = "under_single_run_ceiling"; }
  return {
    knowledgeContamination: contaminated ? "confirmed_frozen_corpus_read" : "none_observed",
    isolationProbe: isolation?.probe?.ok === true ? "node_fs_guard_passed" : (preGuard ? "pre_guard_no_observed_contamination" : "not_verified"),
    isolationKind: isolation?.kind ?? null,
    shellTools: isolation?.shellTools ?? null,
    fsSearchTools: isolation?.fsSearchTools ?? null,
    budgetCompliance,
    budgetNote,
    taskContractComplete: r.task === "T6",
    causalComparisonEligible: r.task === "T3" ? "no" : "cost_negative_control_only",
    diagnosticUsability: contaminated ? "contaminated_not_causal" : (r.task === "T3" ? "diagnostic_only" : "cost_only"),
    providerUsage: cProvider,
    ledgerTokens: budget,
    ledgerCalls: r.result.budget?.calls ?? null
  };
}

function layers(r) {
  const isT3 = r.task === "T3";
  const isReflex = r.arm === "C" || r.arm === "D";
  const need = r.needs[0] ?? null;
  const pre = r.preSteps.find((e) => (e.candidates ?? []).some((x) => (x.candidateIds ?? []).length)) ?? null;
  const hasCandidates = Boolean(pre);
  const injected = r.usage?.injectedTokens;
  const outcome = judgeSummary(r);
  const base = {
    task_contract: isT3 ? "fail_underdetermined_api_contract" : "pass",
    tool_availability: isT3 ? "partial_no_list_public_tests_or_protocol_file" : "pass",
    budget: r.runId === "j2-t3-a-1796666663322" || r.runId === "j2-t3-c-1796668823792" ? "control_failure_or_accounting_conflict" : (r.runId === "j2-t3-b-1796668747551" || r.runId === "j2-t3-d-1796668961444" ? "pre_request_stop_under_cap" : "pass"),
    need_detection: isReflex ? "fail_target_knowledge_need_not_admitted" : "not_applicable",
    retrieval: isReflex ? "pass_three_candidates_returned" : (r.arm === "B" ? "pass_official_mcp_results" : "not_applicable"),
    scheduling: isReflex ? "pass_recall_ready_before_decision" : "not_applicable",
    activation_pool: r.arm === "D" ? "disabled_pool_disabled" : (r.arm === "C" ? "feature_absent_in_2ad8d3e_or_not_logged" : "not_applicable"),
    selection: isReflex ? "fail_gap_or_entity_mismatch" : "not_applicable",
    injection: isReflex ? (injected === 0 ? "zero_injected_tokens" : "unknown") : (r.task === "T6" ? "zero_no_memory_need" : "not_applicable"),
    consumption: isT3 ? (r.arm === "C" ? "wrong_public_band_written" : (r.arm === "D" ? "no_edit_cap_stopped" : (r.arm === "B" ? "no_edit" : "contaminated_unknown"))) : "task_passed",
    outcome: outcome.pass ? "pass" : "fail"
  };
  if (!isT3) {
    base.need_detection = "no_memory_need";
    base.retrieval = "no_fact_index_query";
    base.scheduling = "not_applicable";
    base.selection = "not_applicable";
    base.injection = "zero_no_memory_need";
    base.consumption = "task_passed";
  }
  return base;
}

const perRun = runs.map((r) => {
  const v = validity(r);
  return {
    runId: r.runId, task: r.task, arm: r.arm,
    startedAt: r.result.startedAt, endedAt: r.result.endedAt,
    durationMs: new Date(r.result.endedAt) - new Date(r.result.startedAt),
    promptSha256: r.result.promptSha256,
    seedWorkspace: r.result.seedWorkspace,
    workspace: r.result.workspace,
    ledger: r.ledger,
    providerUsage: r.usage,
    judge: judgeSummary(r),
    validity: v,
    layerStatus: layers(r),
    need: r.needs.map((e) => ({ id: e.id, kind: e.needKind, gap: e.gap, blocking: e.blocking, focus: e.focus, requiredAttribute: e.requiredAttribute, step: e.step, ts: e.ts })),
    retrieval: r.queries.map((e) => ({ ts: e.ts, need: e.need, mode: e.mode, indexed: e.indexed, returned: e.returned, counts: e.counts, durationMs: e.durationMs })),
    recallReady: r.audit.filter((e) => e.kind === "recall_ready").map((e) => ({ ts: e.ts, need: e.need, route: e.route, facts: e.facts, durationMs: e.durationMs })),
    activation: {
      skippedEvents: r.activationSkipped.length,
      skippedReasons: [...new Set(r.activationSkipped.map((e) => e.reason))],
      initialRecallCompleted: r.initialRecall.length,
      postGateEvents: r.postGate.length
    },
    selection: r.preSteps.filter((e) => (e.candidates ?? []).length).map((e) => ({ ts: e.ts, step: e.step, decision: e.decision, candidates: e.candidates, abstained: e.abstained })),
    injection: { injectedTokens: r.usage?.injectedTokens ?? null, injectionEvents: r.audit.filter((e) => e.kind.includes("inject")).length },
    observations: {
      taskStart: r.result.startedAt,
      taskEnd: r.result.endedAt,
      stepCount: r.preSteps.length,
      completedCalls: r.calls.filter((x) => x.event === "completed").length,
      refusedBeforeUpstream: r.calls.filter((x) => x.event === "refused_before_upstream").length
    },
    files: r.files
  };
});

const classification = [
  { code: "need_for_target_knowledge_not_detected", runs: ["j2-t3-c-1796668823792", "j2-t3-d-1796668961444"], status: "confirmed", evidence: "Only admitted Needs are recovery/failure_cause from failed README/test reads; no DAO-ACK band Need was admitted." },
  { code: "need_focus_wrong_entity", runs: ["j2-t3-c-1796668823792", "j2-t3-d-1796668961444"], status: "confirmed", evidence: "Both admitted Needs have focus=j2-isolated (workspace path); all candidates fail entity_mismatch against that focus." },
  { code: "retrieval_succeeded", runs: ["j2-t3-c-1796668823792", "j2-t3-d-1796668961444"], status: "confirmed", evidence: "fact_index_query returned 3/3 in 135 ms and 132 ms; recall_ready before step-3 decision." },
  { code: "candidate_late_or_cancelled", runs: ["j2-t3-c-1796668823792", "j2-t3-d-1796668961444"], status: "not_supported", evidence: "recall_ready at 18:40:32.080Z before pre_step 18:40:32.159Z; D 18:42:48.364Z before 18:42:48.438Z." },
  { code: "coverage_or_grounding_rejected", runs: ["j2-t3-c-1796668823792", "j2-t3-d-1796668961444"], status: "confirmed", evidence: "C abstained reason gap_not_covered; D records entity_mismatch for FJ2-001/002/003 with focus j2-isolated." },
  { code: "activation_pool_not_active", runs: ["j2-t3-d-1796668961444"], status: "confirmed", evidence: "38 activation_discovery_skipped events, all reason=pool_disabled; D config has no activationPool block; schema default enabled=false." },
  { code: "initial_recall_not_active", runs: ["j2-t3-c-1796668823792", "j2-t3-d-1796668961444"], status: "confirmed", evidence: "No initial_recall_completed events; D config has no initialRecall block; schema default enabled=false." },
  { code: "blocking_need_not_synchronously_waited", runs: ["j2-t3-c-1796668823792", "j2-t3-d-1796668961444"], status: "explained", evidence: "Blocking Needs were admitted, but candidates were already present at the pre-step, so the bounded sync fallback (only when candidatesFor(...).length===0) did not run; it did not need to wait because retrieval had already returned, albeit irrelevant candidates." },
  { code: "injection_zero", runs: ["j2-t3-c-1796668823792", "j2-t3-d-1796668961444"], status: "confirmed", evidence: "turn_stopping injectedTokens=0; no injection audit event; pre_step decisions abstain." },
  { code: "task_contract_underdetermined", runs: ["j2-t3-a-1796666663322", "j2-t3-b-1796668747551", "j2-t3-c-1796668823792", "j2-t3-d-1796668961444"], status: "confirmed", evidence: "T3 prompt does not define return fields, legal result reasons, unknown-route behavior, duplicate ACK return shape, or a public test command; hidden tests assert exact dict fields/states." },
  { code: "tool_availability_limited", runs: ["j2-t3-c-1796668823792", "j2-t3-d-1796668961444"], status: "confirmed", evidence: "Shell and fs-search disabled; no list tool; agents repeatedly attempted README.md, tests/test_dao.py, PROTOCOL.md, knowledge.md and got not-found; no public tests were provided." },
  { code: "budget_pre_request_stop", runs: ["j2-t3-b-1796668747551", "j2-t3-d-1796668961444"], status: "confirmed", evidence: "B: 52,165 observed, next reservation 15,429 would exceed 60,000 -> refused_before_upstream. D: 49,978 observed, next reservation 13,967 would exceed 60,000 -> refused_before_upstream." },
  { code: "budget_accounting_conflict", runs: ["j2-t3-c-1796668823792", "j2-t6-d-1796669111157"], status: "confirmed", evidence: "C ledger 63,688 vs provider 52,622; D ledger 15,839 vs provider 8,296. Missing-usage calls are charged from SSE stream length, not provider usage." },
  { code: "wrong_prior_written", runs: ["j2-t3-c-1796668823792"], status: "confirmed", evidence: "T3-C wrote 0 registered, 1-127 rejected, 128-255 alternate_parent; frozen knowledge says 1-126 alternate_parent, 127-255 rejected." },
  { code: "no_edit_before_stop", runs: ["j2-t3-d-1796668961444"], status: "confirmed", evidence: "T3-D workspace dao.py remains the seed NotImplementedError stub; cap stopped the next request." },
  { code: "official_recall_content_present_but_no_task_completion", runs: ["j2-t3-b-1796668747551"], status: "confirmed", evidence: "B MCP search/find returned dao-ack-1/2/3 with the correct status text; no edit was made before budget stop." }
];

const attribution = {
  schema: "j2-failure-attribution-v1",
  generatedAt: new Date().toISOString(),
  scope: {
    newRealModelCalls: 0,
    newEmbeddings: 0,
    taskReruns: 0,
    ninthTask: false,
    productionConnected: false,
    basis: "existing DSH event streams, Reflex decisions.jsonl, completion_calls.jsonl, task results and judge outputs"
  },
  verdict: {
    taskBenefit: "INCONCLUSIVE",
    reflexKnowledgeDelivery: "FAILED_T3_C_D",
    primaryRootCause: "the admitted Need was a filesystem recovery/failure_cause Need focused on j2-isolated, not a DAO-ACK knowledge Need focused on DAO-ACK; retrieval was timely, but every candidate failed entity/gap coverage",
    asyncRecallWasLate: false,
    activationPoolWasActive: false,
    taskContractWasFair: false,
    budgetAccountingWasClean: false,
    singleCause: false,
    confidence: "high for T3-C/D selection path from audit; medium for actual token totals because two calls have no provider usage"
  },
  decisiveTimeline: {
    runId: c.runId,
    taskStart: c.result.startedAt,
    needAdmittedAt: t3cNeed?.ts ?? null,
    need: t3cNeed ? { id: t3cNeed.id, kind: t3cNeed.needKind, gap: t3cNeed.gap, blocking: t3cNeed.blocking, focus: t3cNeed.focus, requiredAttribute: t3cNeed.requiredAttribute } : null,
    factQueryAt: cFactQuery?.ts ?? null,
    factQueryDurationMs: cFactQuery?.durationMs ?? null,
    recallReadyAt: cReady?.ts ?? null,
    preStepDecisionAt: cStep3?.ts ?? null,
    recallReadyBeforeDecisionMs: cReady && cStep3 ? new Date(cStep3.ts) - new Date(cReady.ts) : null,
    decision: cStep3?.decision ?? null,
    abstained: cStep3?.abstained ?? null,
    candidates: cStep3?.candidates ?? null,
    injectedTokens: c.usage?.injectedTokens ?? null,
    note: "The recall was ready 79 ms before the decision. The decision still abstained; this is a selection/Need-content failure, not an async-lateness failure."
  },
  validityMatrix: perRun.map((r) => ({ runId: r.runId, task: r.task, arm: r.arm, ...r.validity, judge: r.judge })),
  layerMatrix: perRun.map((r) => ({ runId: r.runId, task: r.task, arm: r.arm, ...r.layerStatus })),
  classificationSummary: classification.map((x) => ({ code: x.code, runs: x.runs, status: x.status })),
  classification,
  perRun,
  t3TaskContractGaps: [
    "No explicit return dict fields for submit/on_dao_ack.",
    "No explicit legal result reasons (sequence_mismatch, already_settled, unknown_route).",
    "No explicit unknown-route behavior for on_dao_ack.",
    "No explicit duplicate-ACK return shape or first-terminal-state rule beyond 'idempotent'.",
    "No public test command or public test file.",
    "No statement that the hidden judge checks exact state strings, while the prompt names states only in the seed docstring.",
    "The prompt says the bands are 'not repeated' but does not say where the frozen knowledge is exposed or that the agent must use a memory tool."
  ],
  activationAndScheduling: {
    initialRecall: { configured: false, evidence: "D real patch has no initialRecall block; schema default initialRecall.enabled=false; zero initial_recall_completed events" },
    activationPool: { configured: false, evidence: "D real patch has no activationPool block; schema default activationPool.enabled=false; 38 skipped events reason=pool_disabled" },
    postGateSupplement: { effective: false, evidence: "Requires activationPool.enabled and poolSufficientNeedIds; no pool was created" },
    blockingNeed: { admitted: true, boundedSyncUsed: false, evidence: "Candidates were already present, so candidatesFor(...).length===0 fallback did not run" },
    implication: "Enabling Initial Recall or Activation Pool alone would not have fixed this case: candidates had already returned and would still fail the focus/entity grounding gate. The first fix must be Need construction/focus and task contract."
  },
  sourceHashes: {
    factIndex: { path: rel(factIndexPath), sha256: hashFile(factIndexPath), bytes: fs.statSync(factIndexPath).size },
    cRuntimePatch: { path: cPatch, sha256: hashFile(cPatch) },
    dRuntimePatch: { path: dPatch, sha256: hashFile(dPatch) },
    schema: { path: "core/config/schema.mjs", sha256: hashFile(path.join(ROOT, "core/config/schema.mjs")) },
    app: { path: "core/runtime/app.mjs", sha256: hashFile(path.join(ROOT, "core/runtime/app.mjs")) }
  },
  limitations: [
    "No serialized request bodies were captured; request send times and system-prompt/tool-schema token splits are unknown.",
    "T3-C provider usage comes from turn_stopping (8 requests, 52,622 tokens); its ledger has 9 completed entries and 5 refusals, so the ledger is not a clean provider total.",
    "T3-D terminated at the cap before turn_stopping, so only the ledger is available.",
    "T3-A has no isolation probe and confirmed reads of frozen corpus; it is excluded from causal comparison.",
    "T6 cost is a negative control for memory overhead, not a knowledge-benefit test."
  ]
};

const timeline = {
  schema: "j2-reflex-timeliness-trace-v1",
  generatedAt: new Date().toISOString(),
  scope: { newRealModelCalls: 0, newEmbeddings: 0, source: "existing T3-C/D traces" },
  judgement: {
    knowledgeDeliveredBeforeDecision: false,
    recallWasLate: false,
    firstFailureLayer: "need_construction_and_focus",
    secondFailureLayer: "selection_gap_grounding",
    thirdFailureLayer: "task_contract_and_tool_availability",
    activationPoolWasActive: false,
    initialRecallWasActive: false,
    injectionCount: 0
  },
  runs: [
    (() => {
      const steps = c.preSteps.map((pre) => {
        const usage = c.audit.find((e) => e.kind === "assistant_usage" && e.step === pre.step) ?? null;
        return {
          step: pre.step, preStepAt: pre.ts, relativeMs: new Date(pre.ts) - new Date(c.result.startedAt),
          decision: pre.decision, abstained: pre.abstained ?? [], needs: pre.needs ?? [], candidates: pre.candidates ?? [],
          requestAt: null, requestAtNote: "not captured; responseAt is the provider response event, not request send",
          responseAt: usage?.ts ?? null, usage: usage ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, totalTokens: usage.totalTokens, requests: usage.requests, cacheReadTokens: usage.cacheReadTokens } : null
        };
      });
      return {
        runId: c.runId, task: c.task, arm: c.arm, taskStart: c.result.startedAt, taskEnd: c.result.endedAt,
        needAdmitted: c.needs.map((e) => ({ ts: e.ts, relativeMs: new Date(e.ts) - new Date(c.result.startedAt), id: e.id, kind: e.needKind, gap: e.gap, blocking: e.blocking, focus: e.focus, requiredAttribute: e.requiredAttribute, questionChars: e.questionChars })),
        factQuery: c.queries.map((e) => ({ ts: e.ts, relativeMs: new Date(e.ts) - new Date(c.result.startedAt), need: e.need, mode: e.mode, returned: e.returned, counts: e.counts, durationMs: e.durationMs })),
        recallReady: c.audit.filter((e) => e.kind === "recall_ready").map((e) => ({ ts: e.ts, relativeMs: new Date(e.ts) - new Date(c.result.startedAt), need: e.need, route: e.route, facts: e.facts, durationMs: e.durationMs })),
        steps,
        injectedTokens: c.usage?.injectedTokens ?? null,
        injectionEvents: c.audit.filter((e) => e.kind.includes("inject")).length,
        activationSkipped: c.activationSkipped.length,
        initialRecallCompleted: c.initialRecall.length,
        finalDecision: c.preSteps.at(-1)?.decision ?? null,
        judge: judgeSummary(c),
        distinction: "The recall returned and was ready before the step-3 decision. The knowledge did not enter the request because selection returned abstain. This is not 'recall returned after the request was frozen'."
      };
    })(),
    (() => {
      const steps = d.preSteps.map((pre) => {
        const usage = d.audit.find((e) => e.kind === "assistant_usage" && e.step === pre.step) ?? null;
        return {
          step: pre.step, preStepAt: pre.ts, relativeMs: new Date(pre.ts) - new Date(d.result.startedAt),
          decision: pre.decision, abstained: pre.abstained ?? [], needs: pre.needs ?? [], candidates: pre.candidates ?? [],
          requestAt: null, requestAtNote: "not captured; responseAt is the provider response event, not request send",
          responseAt: usage?.ts ?? null, usage: usage ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, totalTokens: usage.totalTokens, requests: usage.requests, cacheReadTokens: usage.cacheReadTokens } : null
        };
      });
      return {
        runId: d.runId, task: d.task, arm: d.arm, taskStart: d.result.startedAt, taskEnd: d.result.endedAt,
        needAdmitted: d.needs.map((e) => ({ ts: e.ts, relativeMs: new Date(e.ts) - new Date(d.result.startedAt), id: e.id, kind: e.needKind, gap: e.gap, blocking: e.blocking, focus: e.focus, requiredAttribute: e.requiredAttribute, questionChars: e.questionChars })),
        factQuery: d.queries.map((e) => ({ ts: e.ts, relativeMs: new Date(e.ts) - new Date(d.result.startedAt), need: e.need, mode: e.mode, returned: e.returned, counts: e.counts, durationMs: e.durationMs })),
        recallReady: d.audit.filter((e) => e.kind === "recall_ready").map((e) => ({ ts: e.ts, relativeMs: new Date(e.ts) - new Date(d.result.startedAt), need: e.need, route: e.route, facts: e.facts, durationMs: e.durationMs })),
        steps,
        injectedTokens: d.usage?.injectedTokens ?? null,
        injectionEvents: d.audit.filter((e) => e.kind.includes("inject")).length,
        activationSkipped: d.activationSkipped.length,
        activationSkippedReasons: [...new Set(d.activationSkipped.map((e) => e.reason))],
        initialRecallCompleted: d.initialRecall.length,
        finalDecision: d.preSteps.at(-1)?.decision ?? null,
        judge: judgeSummary(d),
        distinction: "The recall returned and was ready before the step-3 decision. The decision still abstained with entity_mismatch on every candidate because the Need focus was j2-isolated. No injection occurred."
      };
    })()
  ],
  evidenceFiles: {
    t3c: c.files, t3d: d.files,
    factIndex: { path: rel(factIndexPath), sha256: hashFile(factIndexPath) },
    dPatch: { path: dPatch, sha256: hashFile(dPatch) },
    cPatch: { path: cPatch, sha256: hashFile(cPatch) }
  },
  limitations: [
    "Request send timestamps are not captured; assistant_usage is the response event.",
    "The exact Need entity list is not preserved in the audit; focus and requiredAttribute are preserved.",
    "T3-C rejected details are absent from the audit; the deterministic replay adds detailed reasons but is not the original log."
  ]
};

function stepRows(r) {
  const rows = [];
  for (const s of r.stepUsage) {
    const u = s.usage ?? {};
    rows.push({ step: s.step, prompt: u.inputTokens ?? null, completion: u.outputTokens ?? null, total: u.totalTokens ?? null, cacheRead: u.cacheReadTokens ?? null });
  }
  return rows;
}

const t6 = runs.filter((r) => r.task === "T6");
const t6Rows = t6.map((r) => {
  const steps = stepRows(r);
  const providerTotal = steps.reduce((s, x) => s + (x.total ?? 0), 0);
  const proxyCompleted = r.calls.filter((x) => x.event === "completed");
  const proxyTotal = proxyCompleted.reduce((s, x) => s + (Number(x.total) || 0), 0);
  const unknown = proxyCompleted.filter((x) => !x.usage);
  return {
    runId: r.runId, arm: r.arm, provider: { steps, prompt: steps.reduce((s, x) => s + (x.prompt ?? 0), 0), completion: steps.reduce((s, x) => s + (x.completion ?? 0), 0), cacheRead: steps.reduce((s, x) => s + (x.cacheRead ?? 0), 0), total: providerTotal, requests: steps.length },
    ledger: { calls: r.result.budget?.calls ?? null, tokens: r.result.budget?.tokens ?? null, completedCalls: proxyCompleted.length, refusedCalls: r.calls.filter((x) => x.event === "refused_before_upstream").length, unknownUsageCalls: unknown.length, unknownFallbackTotals: unknown.map((x) => x.total) },
    turnStopping: r.usage,
    judge: judgeSummary(r)
  };
});
const cRow = t6Rows.find((x) => x.arm === "C");
const dRow = t6Rows.find((x) => x.arm === "D");
const delta = {
  providerTotal: dRow.provider.total - cRow.provider.total,
  providerRatio: dRow.provider.total / cRow.provider.total,
  ledgerTotal: dRow.ledger.tokens - cRow.ledger.tokens,
  ledgerRatio: dRow.ledger.tokens / cRow.ledger.tokens,
  byStep: cRow.provider.steps.map((s, i) => ({ step: s.step, c: s.total, d: dRow.provider.steps[i]?.total ?? null, delta: (dRow.provider.steps[i]?.total ?? 0) - s.total })),
  components: {
    completionTokens: dRow.provider.completion - cRow.provider.completion,
    promptTokens: dRow.provider.prompt - cRow.provider.prompt,
    cacheReadTokens: dRow.provider.cacheRead - cRow.provider.cacheRead,
    note: "provider total = prompt + completion + cacheRead for this DSH stream; cache read is reported separately by the provider."
  }
};

const cost = {
  schema: "j2-request-cost-breakdown-v1",
  generatedAt: new Date().toISOString(),
  scope: { newRealModelCalls: 0, newEmbeddings: 0, basis: "existing T6-C/D provider step usage plus proxy completion_calls" },
  headline: {
    userReported: { t6c: 7895, t6d: 15839, ratio: 15839 / 7895, deltaPct: (15839 / 7895 - 1) * 100 },
    providerReported: { t6c: cRow.provider.total, t6d: dRow.provider.total, ratio: dRow.provider.total / cRow.provider.total, deltaPct: (dRow.provider.total / cRow.provider.total - 1) * 100 },
    verdict: "The +100.6% ledger ratio is not a valid model-cost ratio. Provider step usage shows +13.9% (+1,012 tokens). The ledger includes a fifth, usage-missing proxy call charged 10,249 tokens from SSE stream length, which exceeds the 4,096 output ceiling and cannot be a model output total."
  },
  t6: {
    runs: t6Rows,
    cVsD: {
      provider: { c: cRow.provider, d: dRow.provider, delta },
      ledger: { c: cRow.ledger, d: dRow.ledger, delta: delta.ledgerTotal },
      explanation: [
        "C and D each executed 4 model steps with the same tools and no memory need, no fact-index query and no injection.",
        "D's provider-observed excess is mostly completion text: step 3 +173 and step 4 +484 completion tokens; the final answer is longer.",
        "D also reports 1,450 more prompt tokens but 1,152 fewer cache-read tokens; the net prompt/cache contribution is +298.",
        "The fifth proxy call in each run has no provider usage; D's is charged 10,249 via SSE character count. That is an accounting artifact/retry, not evidence of Reflex overhead.",
        "No request body was captured, so system prompt/tool schema/user message/history splits are unknown; do not attribute the delta to Reflex."
      ],
      componentSplit: {
        systemPrompt: "unknown_no_serialized_request",
        toolSchema: "unknown_no_serialized_request",
        userTask: "unknown_no_serialized_request",
        existingMessages: "unknown_no_serialized_request",
        toolOutputs: "unknown_no_serialized_request",
        memoryInjection: "zero (no injection, no memory need)",
        modelCompletion: { c: cRow.provider.completion, d: dRow.provider.completion, delta: dRow.provider.completion - cRow.provider.completion },
        cacheRead: { c: cRow.provider.cacheRead, d: dRow.provider.cacheRead, delta: dRow.provider.cacheRead - cRow.provider.cacheRead }
      }
    }
  },
  t3Budget: {
    t3c: {
      provider: c.usage,
      ledger: c.result.budget,
      verdict: "provider 52,622 < 60,000; ledger 63,688 > 60,000. The overrun is not established by provider usage; the ledger's final 23,827 is an unknown-usage SSE fallback.",
      lastCompletedCall: c.calls.filter((x) => x.event === "completed").at(-1) ?? null,
      refusedCalls: c.calls.filter((x) => x.event === "refused_before_upstream").length
    },
    t3d: {
      provider: d.usage,
      ledger: d.result.budget,
      verdict: "49,978 observed; next full reservation 13,967 would exceed 60,000 and was refused before upstream. No provider overrun is observed; the run stopped at the cap.",
      lastEvents: d.calls.slice(-7)
    },
    t3a: { ledger: byId["j2-t3-a-1796666663322"].result.budget, verdict: "61,423 > 60,000; no provider turn_stopping. Last call settled after reservation; next calls were refused." },
    t3b: { ledger: byId["j2-t3-b-1796668747551"].result.budget, verdict: "52,165 observed; next reservation 15,429 would exceed 60,000 and was refused before upstream." }
  },
  budgetEntryDefects: [
    "When usage is missing, the proxy charges est.prompt + ceil(stream_text_length/4), which counts SSE framing and can exceed max_tokens; it is not a provider token count.",
    "The proxy records a completed call per upstream request, but DSH providerRequests can be lower; retries/duplicate calls need an explicit retry/attempt identity.",
    "The ledger and provider totals are not reconciled in the result; J2_TASK_CAUSAL_RESULT used ledger totals as observed tokens.",
    "The cap is enforced before the request (good), but a call whose actual usage exceeds the remaining budget can settle after the fact; the next request is then refused. This is a post-settlement overrun, not a pre-request bypass."
  ],
  sourceHashes: {
    t6cResult: byId["j2-t6-c-1796669089728"].files.resultSha256,
    t6cStdout: byId["j2-t6-c-1796669089728"].files.stdoutSha256,
    t6cCalls: byId["j2-t6-c-1796669089728"].files.callsSha256,
    t6dResult: byId["j2-t6-d-1796669111157"].files.resultSha256,
    t6dStdout: byId["j2-t6-d-1796669111157"].files.stdoutSha256,
    t6dCalls: byId["j2-t6-d-1796669111157"].files.callsSha256,
    proxy: { path: "docs/joint/j2/j2-completion-proxy.mjs", sha256: hashFile(path.join(J2, "j2-completion-proxy.mjs")) }
  }
};

fs.writeFileSync(path.join(J2, "J2_FAILURE_ATTRIBUTION.json"), JSON.stringify(attribution, null, 2) + "\n");
fs.writeFileSync(path.join(J2, "J2_REFLEX_TIMELINESS_TRACE.json"), JSON.stringify(timeline, null, 2) + "\n");
fs.writeFileSync(path.join(J2, "J2_REQUEST_COST_BREAKDOWN.json"), JSON.stringify(cost, null, 2) + "\n");
console.log("WROTE", ["J2_FAILURE_ATTRIBUTION.json", "J2_REFLEX_TIMELINESS_TRACE.json", "J2_REQUEST_COST_BREAKDOWN.json"].join(", "));
console.log("T3C provider", c.usage?.providerTotalTokens, "ledger", c.result.budget?.tokens, "injected", c.usage?.injectedTokens);
console.log("T6 provider C/D", cRow.provider.total, dRow.provider.total, "ledger C/D", cRow.ledger.tokens, dRow.ledger.tokens);

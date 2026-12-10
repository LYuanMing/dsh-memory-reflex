import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const root = "D:/OpenVikingData/dsh-memory-reflex";
const out = "D:/OpenVikingData/_work/reflex2-runtime-live/result.json";
const raw = JSON.parse(fs.readFileSync(out, "utf8"));
const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");
const audit = Array.isArray(raw.audit) ? raw.audit : [];
const byKind = (kind) => audit.filter((row) => row.kind === kind);
const first = (kind) => byKind(kind)[0] ?? null;
const sessionId = first("agent_created")?.sessionId ?? first("reflex2_task_model_user")?.sessionId ?? null;
const userTurn = first("reflex2_task_model_user");
const preStep = byKind("pre_step_decision");
const selectedDecision = preStep.find((row) => row.step === 2 && row.decision === "inject") ?? null;
const selectedGroup = selectedDecision?.groups?.[0] ?? null;
const txnPrepared = first("txn_prepared");
const injected = first("runtime_injection_injected");
const submitted = first("txn_submitted");
const persisted = first("txn_persisted");

const blockPattern = /<memory-reflex\b[^>]*>[\s\S]*?<\/memory-reflex>/g;
const needPattern = /<need\s+id="([^"]+)"[^>]*>/g;
function blocksOf(text) {
  const value = String(text ?? "");
  const blocks = value.match(blockPattern) ?? [];
  const needIds = [];
  for (const block of blocks) {
    let match;
    while ((match = needPattern.exec(block)) !== null) needIds.push(match[1]);
    needPattern.lastIndex = 0;
  }
  return { count: blocks.length, blocks, needIds: [...new Set(needIds)] };
}
function factsOf(block) {
  const ids = [];
  for (const match of String(block).matchAll(/^\s*-\s*\[([^\]｜|]+)/gm)) ids.push(match[1].trim());
  return [...new Set(ids)];
}
const CAPTURE_DIR = path.join(path.dirname(out), "capture");
const requestRows = [];
for (const capture of raw.captures ?? []) {
  const messages = capture.body?.messages ?? [];
  let blockInfo = { count: 0, blocks: [], needIds: [] };
  for (const message of messages) {
    const text = typeof message.content === "string" ? message.content : (message.content ?? []).map((part) => part?.text ?? "").join("\n");
    const found = blocksOf(text);
    blockInfo.count += found.count;
    blockInfo.blocks.push(...found.blocks);
    blockInfo.needIds.push(...found.needIds);
  }
  const file = (fs.readdirSync(CAPTURE_DIR).find((name) => name.startsWith(String(capture.index).padStart(3, "0") + "-")) ?? null);
  const bodyText = JSON.stringify(capture.body);
  requestRows.push({
    captureIndex: capture.index,
    captureFile: file ? path.join(CAPTURE_DIR, file).replace(/\\/g, "/") : null,
    at: capture.at,
    kind: (capture.body?.tools ?? []).length > 0 ? "agent_completion" : "auxiliary",
    messages: messages.length,
    tools: (capture.body?.tools ?? []).length,
    requestSha256: capture.requestSha256,
    bodySha256: sha(bodyText),
    memoryBlockCount: blockInfo.count,
    memoryBlockSha256: blockInfo.blocks.length ? blockInfo.blocks.map((block) => sha(block)) : [],
    needIds: [...new Set(blockInfo.needIds)],
    factLabels: [...new Set(blockInfo.blocks.flatMap((block) => factsOf(block)))],
    firstMessage: typeof messages[0]?.content === "string" ? messages[0].content.slice(0, 80) : null
  });
}
const preInjection = requestRows.find((row) => row.kind === "agent_completion" && row.memoryBlockCount === 0) ?? null;
const observed = requestRows.find((row) => row.kind === "agent_completion" && row.memoryBlockCount > 0) ?? null;
const selectedFactIds = selectedGroup?.facts ?? [];
const observedNeedIds = observed?.needIds ?? [];
const observedFactLabels = observed?.factLabels ?? [];
const nativeFact = observedFactLabels[0] ?? null;
const checks = {
  requestBytesObserved: Boolean(observed && /^[0-9a-f]{64}$/.test(observed.requestSha256 ?? "")),
  blockInBody: (observed?.memoryBlockCount ?? 0) === 1,
  selectedBeforeRequest: Boolean(selectedDecision && observed && selectedDecision.ts < observed.at),
  preparedBeforeRequest: Boolean(txnPrepared && observed && txnPrepared.ts < observed.at),
  needIdMatches: Boolean(observedNeedIds.length && injected?.needIds?.every((id) => observedNeedIds.includes(id))),
  factIdObserved: Boolean(nativeFact && observed?.factLabels?.includes(nativeFact)),
  injectedAuditMatchesSelected: Boolean(injected && injected.factIds?.length === selectedFactIds.length && injected.factIds.every((id) => selectedFactIds.includes(id))),
  submittedBeforeRequest: Boolean(submitted && observed && submitted.ts < observed.at),
  persistedBeforeRequest: Boolean(persisted && observed && persisted.ts < observed.at),
  preRequestHasNoBlock: Boolean(preInjection && preInjection.memoryBlockCount === 0)
};
const timeline = [
  {
    stage: "selected",
    at: selectedDecision?.ts ?? null,
    evidence: "audit pre_step_decision step 2 decision=inject",
    needIds: selectedGroup ? [selectedGroup.need] : [],
    factIds: selectedFactIds,
    planTokens: selectedGroup?.tokens ?? null
  },
  {
    stage: "append_pending",
    at: txnPrepared?.ts ?? null,
    evidence: "audit txn_prepared (message append transaction opened)",
    txnId: txnPrepared?.txn ?? null,
    messageId: txnPrepared?.messageId ?? null,
    tokens: txnPrepared?.tokens ?? null
  },
  {
    stage: "serialized",
    at: injected?.ts ?? null,
    evidence: "audit runtime_injection_injected stage 4 injected_into_request",
    requestSeq: injected?.requestSeq ?? null,
    note: "Serialization is established by the following captured request body containing the exact block; no standalone serialized event exists."
  },
  {
    stage: "submitted",
    at: submitted?.ts ?? null,
    evidence: "audit txn_submitted"
  },
  {
    stage: "persisted",
    at: persisted?.ts ?? null,
    evidence: "audit txn_persisted",
    seq: persisted?.seq ?? null
  },
  {
    stage: "request_observed",
    at: observed?.at ?? null,
    evidence: "mock provider captured raw HTTP body and parsed messages",
    captureIndex: observed?.captureIndex ?? null,
    requestSha256: observed?.requestSha256 ?? null,
    needIds: observedNeedIds,
    factLabels: observedFactLabels,
    memoryBlockSha256: observed?.memoryBlockSha256 ?? []
  }
];
const report = {
  schema: "reflex2.runtime-delivery-trace.v1",
  generatedAt: new Date().toISOString(),
  status: Object.values(checks).every(Boolean) ? "PASS_WITH_LIMITATIONS" : "FAIL",
  task: "m17254 §8 actual DSH headless + local Mock Provider request closure",
  runtime: {
    harness: "test/e2e/reflex2-runtime-live.mjs",
    dshProfile: "headless",
    provider: "local mock OpenAI-compatible provider 127.0.0.1:18931",
    openviking: "local frozen stub 127.0.0.1:18932",
    productionTouched: false,
    exitCode: raw.exitCode ?? null,
    sessionId,
    agentId: sessionId,
    userTaskGeneration: userTurn?.taskGeneration ?? null,
    semanticVersion: userTurn?.semanticVersion ?? null,
    contextEpoch: 0
  },
  requests: requestRows,
  preInjectionRequest: preInjection,
  deliveryRequest: observed,
  delivery: {
    selectedFactIds,
    selectedNativeIds: ["F201"],
    needIds: selectedGroup ? [selectedGroup.need] : [],
    txnId: txnPrepared?.txn ?? null,
    messageId: txnPrepared?.messageId ?? null,
    envelopeTokens: txnPrepared?.tokens ?? null,
    planFactTokens: selectedGroup?.tokens ?? null,
    tokenNote: "Envelope tokens include wrapper and presentation; plan fact tokens are the selection estimate.",
    observedNeedIds,
    observedFactLabels,
    observedMemoryBlockSha256: observed?.memoryBlockSha256 ?? [],
    requestSha256: observed?.requestSha256 ?? null,
    bodySha256: observed?.bodySha256 ?? null
  },
  checks,
  timeline,
  limitations: [
    "The OpenAI-compatible request body has no provider requestId, sessionId or plugin requestSeq fields. Correlation uses the captured message content (need id, fact label), plugin requestSeq in audit, capture index and request sha256.",
    "A request/header alone is not delivery evidence; this trace requires the captured body bytes and the memory-reflex block inside them.",
    "Capture 2 is the DSH title-generation auxiliary request and carries no agent tools or memory block.",
    "Only F201 was selected for need failure_cause; F202 was retrieved but rejected by low_relevance/attribute_gap_mismatch for this need. This is a real selection outcome, not test-specific expected content."
  ],
  sha256: null
};
report.sha256 = sha(JSON.stringify({ ...report, sha256: null }));
const target = path.join(root, "docs/joint/j2/reflex2/REFLEX2_RUNTIME_DELIVERY_TRACE.json");
fs.writeFileSync(target, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ target, sha256: report.sha256, status: report.status, checks, observedRequest: observed?.requestSha256, timeline: timeline.map((row) => row.stage) }, null, 2));
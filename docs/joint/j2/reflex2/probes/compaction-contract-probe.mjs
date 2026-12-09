import { AgentState } from "../../../../../core/state/store.mjs";
import { markCompacted } from "../../../../../core/state/working-memory.mjs";
import { contextUnitsFromLog, ContextKnowledge } from "../../../../../core/context/awareness.mjs";
import { SessionKnowledge } from "../../../../../core/state/session-knowledge.mjs";

function seed() {
  const state = new AgentState("compaction-probe", {
    sessionDedup: { ledgerWindow: 64 },
    activationPool: { enabled: false }
  });
  for (const seq of [6, 15]) {
    const messageId = "m" + seq;
    state.injections.set("rec-" + seq, {
      id: "rec-" + seq,
      messageId,
      seq,
      contextEpoch: state.epoch,
      facts: [{ id: "F" + seq }],
      compacted: false
    });
    state.injectedSeqs.set(messageId, seq);
  }
  state.candidates.set("c1", { id: "c1" });
  state.candidates.set("c2", { id: "c2" });
  return state;
}

function unitFor(units, seq) {
  const unit = units.find((u) => u.seq === seq);
  return unit ? { seq: unit.seq, visibility: unit.visibility, text: unit.text, messageId: unit.messageId } : null;
}

const reversed = seed();
const reversedCount = markCompacted(reversed, 20, 10);
const reversedRecord15 = reversed.injections.get("rec-15");
const reversedInjected = reversed.injectedSeqs.has("m15");

const nonContiguous = seed();
const nonContiguousCount = markCompacted(nonContiguous, 5, 12);
const nonContiguousRecord15 = nonContiguous.injections.get("rec-15");
const nonContiguousInjected = nonContiguous.injectedSeqs.has("m15");

const log = [
  { seq: 6, type: "user/message", data: { id: "m6", role: "user", content: [{ type: "text", text: "reflex injected F6" }], source: { kind: "plugin:dsh-memory-reflex" } } },
  { seq: 15, type: "user/message", data: { id: "m15", role: "user", content: [{ type: "text", text: "reflex injected F15: compaction probe value is 300 ms" }], source: { kind: "plugin:dsh-memory-reflex" } } },
  {
    seq: 30,
    type: "compaction/summary",
    data: {
      compactionId: "compact-probe",
      summary: [{ type: "text", text: "<compacted-summary> older turns were summarized </compacted-summary>" }],
      shadowedRange: { start: 20, end: 10 },
      shadowedSeqs: [6, 15],
      shadowedTokenCount: 1234,
      provider: "mock",
      model: "mock"
    }
  },
  {
    seq: 31,
    type: "user/message",
    data: {
      id: "m31",
      role: "user",
      content: [{ type: "text", text: "checkpoint after compaction" }],
      surfaceOp: { op: "replace", startSeq: 20, endSeq: 10 },
      sourceEventSeqs: [30, 6, 15]
    }
  },
  { seq: 32, type: "compaction/end", data: { compactionId: "compact-probe" } }
];

const units = contextUnitsFromLog(log, { includeUnknown: true });
const units6 = unitFor(units, 6);
const units15 = unitFor(units, 15);
const summaryUnit = units.find((u) => u.seq === 30) ?? null;
const shadowedSeqs = log[2].data.shadowedSeqs;

const fact15 = {
  id: "F15",
  nativeId: "F15",
  factUid: "fact-probe-15",
  sourceUri: "viking://user/probe/memories/topics/probe/compaction.md",
  topicUri: "viking://user/probe/memories/topics/probe/compaction.md",
  statement: "compaction probe value is 300 ms",
  evidenceLevel: "observed",
  evidenceStatus: "verified",
  lifecycleStatus: "current",
  conditions: {},
  exceptions: [],
  revision: "rev-1"
};
const knowledge = new SessionKnowledge({ sessionId: "compaction-probe" });
knowledge.add(reversed.injections.get("rec-15"), [fact15], { seq: 15, messageId: "m15", contextEpoch: 0 });
const context = new ContextKnowledge({ units, maxUnits: 64 });
const knownAfterCompaction = knowledge.isKnown(fact15, { contextKnowledge: context });
const assessAfterCompaction = knowledge.assess(fact15, { contextKnowledge: context });
const contractSaysShadowed = shadowedSeqs.includes(15);

const before = seed();
const epochBefore = before.epoch;
const candidatesBefore = before.candidates.size;
before.bumpEpoch();
const epochAfter = before.epoch;
const candidatesAfter = before.candidates.size;

const checks = {
  reversed_range_marks_zero: reversedCount === 0,
  reversed_range_keeps_seq_15: reversedInjected === true,
  reversed_range_keeps_record_15_uncompacted: reversedRecord15?.compacted === false,
  noncontiguous_range_marks_only_seq_6: nonContiguousCount === 1,
  noncontiguous_range_misses_seq_15: nonContiguousInjected === true,
  noncontiguous_keeps_record_15_uncompacted: nonContiguousRecord15?.compacted === false,
  reversed_range_leaves_both_units_visible: units6?.visibility === "visible" && units15?.visibility === "visible",
  noncontiguous_range_leaves_seq_15_visible: units15?.visibility === "visible",
  summary_event_is_summary_unit: summaryUnit?.visibility === "summary",
  contract_says_seq_15_shadowed: contractSaysShadowed === true,
  runtime_still_treats_fact_15_as_known: knownAfterCompaction === true,
  runtime_still_reports_fully_known: assessAfterCompaction?.coverage === "fully_known",
  bump_epoch_clears_all_candidates: epochBefore === 0 && epochAfter === 1 && candidatesBefore === 2 && candidatesAfter === 0
};
const defectConfirmed = contractSaysShadowed && knownAfterCompaction === true;

const result = {
  schema: "reflex2.compaction-contract-probe.v1",
  generatedAt: new Date().toISOString(),
  mode: "zero-call; no production service; no model call",
  contract: {
    source: "D:/OpenVikingData/_work/dsh-core-src/dsh/node_modules/@deepseek-ai/dsh-compaction/src/types.ts",
    summaryEvent: "compaction/summary carries shadowedSeqs (authoritative) and shadowedRange (surface positions; start may be greater than end)",
    checkpointEvent: "user/message replace carries surfaceOp startSeq/endSeq plus sourceEventSeqs"
  },
  observations: {
    reversedRange: { input: [20, 10], compactedCount: reversedCount, record15: reversedRecord15, seq15StillInjected: reversedInjected },
    nonContiguousRange: { input: [5, 12], injectedSeqs: [6, 15], compactedCount: nonContiguousCount, record15: nonContiguousRecord15, seq15StillInjected: nonContiguousInjected },
    contextUnits: { seq6: units6, seq15: units15, summarySeq30: summaryUnit ? { visibility: summaryUnit.visibility, text: summaryUnit.text } : null },
    effectiveContext: {
      contractShadowedSeqs: shadowedSeqs,
      knownAfterCompaction,
      assess: assessAfterCompaction,
      defectConfirmed
    },
    epoch: { before: { epoch: epochBefore, candidates: candidatesBefore }, after: { epoch: epochAfter, candidates: candidatesAfter } }
  },
  checks,
  passed: Object.values(checks).every(Boolean),
  conclusion: defectConfirmed
    ? "The current compaction path does not consume the real contract: shadowedRange reversed marks zero, shadowedSeqs are ignored, a shadowed injection remains visible, and SessionKnowledge still reports it fully_known. This would suppress re-injection after compaction."
    : "Probe checks did not establish the expected defect."
};
console.log(JSON.stringify(result, null, 2));
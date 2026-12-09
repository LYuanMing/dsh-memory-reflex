import { normalizeSpace, bigramContainment } from "../util/text.mjs";
import { claimVisibility } from "../knowledge/semantics.mjs";
import { shortHash } from "../util/hash.mjs";

export const RETENTION_STATES = Object.freeze([
  "retained_full", "retained_partial", "condition_lost", "evidence_lost", "lost", "unknown"
]);

function textOf(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((item) => textOf(item?.text ?? item?.content ?? item)).join("\n");
  if (typeof value === "object") return textOf(value.text ?? value.content ?? value.summary ?? "");
  return String(value);
}

function numberList(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => Number(item)).filter((item) => Number.isInteger(item) && item >= 0))];
}

function flattenStrings(value, out = []) {
  if (value == null) return out;
  if (typeof value === "string") {
    const text = normalizeSpace(value);
    if (text) out.push(text);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) flattenStrings(item, out);
    return out;
  }
  if (typeof value === "object") {
    for (const item of Object.values(value)) flattenStrings(item, out);
  }
  return out;
}

function conditionStrings(fact) {
  const seen = new Set();
  const out = [];
  for (const text of flattenStrings([fact?.conditions, fact?.renderedCoverage?.conditions, fact?.exceptions, fact?.renderedCoverage?.exceptions])) {
    if (text.length < 3 || /^\[object Object\]$/.test(text)) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out.slice(0, 8);
}

function evidenceMarkers(fact) {
  return [...new Set([
    fact?.sourceUri,
    fact?.topicUri,
    fact?.evidenceStatus,
    fact?.evidenceLevel
  ].map((item) => normalizeSpace(item)).filter((item) => item && item.length >= 3))];
}

/**
 * Consumes DSH's real compaction lifecycle:
 *   compaction/start -> compaction/summary -> user/message checkpoint -> compaction/end
 *
 * shadowedSeqs is authoritative. shadowedRange is only a fallback and is not
 * iterated as an inclusive numeric interval because its endpoints are surface
 * positions and start may be greater than end.
 */
export class CompactionTracker {
  constructor({ sessionId, maxEpochs = 32 } = {}) {
    if (!sessionId) throw new Error("CompactionTracker requires sessionId");
    this.sessionId = sessionId;
    this.maxEpochs = maxEpochs;
    this.active = null;
    this.epochs = [];
  }

  observe(event) {
    const type = String(event?.type ?? "");
    const data = event?.data ?? event ?? {};
    if (type === "compaction/start") {
      this.active = {
        compactionId: data.compactionId ?? null,
        startSeq: event?.seq ?? null,
        startedAt: new Date().toISOString(),
        summarySeq: null,
        summaryText: "",
        shadowedSeqs: [],
        shadowedRange: data.shadowedRange ?? null,
        shadowedTokenCount: data.shadowedTokenCount ?? null,
        provider: data.provider ?? null,
        model: data.model ?? null,
        checkpointSeq: null,
        checkpointRange: null,
        sourceEventSeqs: [],
        endedAt: null
      };
      return null;
    }
    if (type === "compaction/summary") {
      if (!this.active) this.active = { compactionId: data.compactionId ?? null, startSeq: null, startedAt: new Date().toISOString(), summarySeq: null, summaryText: "", shadowedSeqs: [], shadowedRange: null, shadowedTokenCount: null, provider: null, model: null, checkpointSeq: null, checkpointRange: null, sourceEventSeqs: [], endedAt: null };
      this.active.compactionId = data.compactionId ?? this.active.compactionId;
      this.active.summarySeq = event?.seq ?? null;
      this.active.summaryText = normalizeSpace(textOf(data.summary ?? data.text ?? ""));
      this.active.shadowedSeqs = numberList(data.shadowedSeqs);
      this.active.shadowedRange = data.shadowedRange ?? this.active.shadowedRange;
      this.active.shadowedTokenCount = data.shadowedTokenCount ?? this.active.shadowedTokenCount;
      this.active.provider = data.provider ?? this.active.provider;
      this.active.model = data.model ?? this.active.model;
      return null;
    }
    if (type === "user/message" && this.active) {
      const surfaceOp = data.surfaceOp ?? event?.surfaceOp ?? null;
      if (surfaceOp?.op === "replace" || Array.isArray(data.sourceEventSeqs) || Array.isArray(event?.sourceEventSeqs)) {
        this.active.checkpointSeq = event?.seq ?? null;
        this.active.checkpointRange = surfaceOp ? { startSeq: surfaceOp.startSeq, endSeq: surfaceOp.endSeq } : null;
        this.active.sourceEventSeqs = numberList(data.sourceEventSeqs ?? event?.sourceEventSeqs ?? []);
      }
      return null;
    }
    if (type === "compaction/end") {
      if (!this.active) return null;
      this.active.endedAt = new Date().toISOString();
      this.active.error = data.error ?? null;
      return this.active;
    }
    return null;
  }

  finalize({ records = [], taskModel = null, at = new Date().toISOString() } = {}) {
    if (!this.active) return null;
    const active = this.active;
    const epoch = this.epochs.length + 1;
    const retention = evaluateRetention({
      records,
      summaryText: active.summaryText,
      shadowedSeqs: active.shadowedSeqs,
      taskModel
    });
    const record = {
      epoch,
      epochId: "epoch-" + shortHash([this.sessionId, epoch, active.compactionId ?? "", active.startSeq ?? "", active.summarySeq ?? "", at].join("|"), 12),
      sessionId: this.sessionId,
      compactionId: active.compactionId,
      startSeq: active.startSeq,
      summarySeq: active.summarySeq,
      checkpointSeq: active.checkpointSeq,
      endSeq: null,
      shadowedSeqs: [...active.shadowedSeqs],
      shadowedRange: active.shadowedRange,
      shadowedTokenCount: active.shadowedTokenCount,
      summaryText: active.summaryText,
      provider: active.provider,
      model: active.model,
      retention,
      needsReinjection: retention.filter((item) => item.needsReinjection).map((item) => item.factId),
      createdAt: at
    };
    this.epochs.push(record);
    while (this.epochs.length > this.maxEpochs) this.epochs.shift();
    this.active = null;
    return record;
  }

  latest() {
    return this.epochs.length ? this.epochs[this.epochs.length - 1] : null;
  }

  needsReinjection() {
    const latest = this.latest();
    return latest ? latest.retention.filter((item) => item.needsReinjection).map((item) => item.factId) : [];
  }
}

export function evaluateRetention({ records = [], summaryText = "", shadowedSeqs = [], taskModel = null } = {}) {
  const summary = normalizeSpace(summaryText);
  const shadowed = new Set(numberList(shadowedSeqs));
  if (!summary || shadowed.size === 0) return [];
  const taskText = normalizeSpace([
    taskModel?.primaryGoal ?? "",
    ...(taskModel?.subGoals ?? []).map((item) => item.text),
    taskModel?.currentStep ?? "",
    ...(taskModel?.openQuestions ?? [])
  ].filter(Boolean).join(" "));
  const out = [];
  const seen = new Set();
  for (const record of records) {
    const seq = Number(record?.seq);
    if (!shadowed.has(seq)) continue;
    for (const fact of record.facts ?? []) {
      const key = String(fact?.id ?? fact?.factUid ?? fact?.statement ?? "") + "|" + seq;
      if (seen.has(key)) continue;
      seen.add(key);
      const statement = normalizeSpace(fact?.statement ?? "");
      const visibility = statement ? claimVisibility({ visibleText: summary, claim: statement, similarityThreshold: 0.55 }) : { visible: false, exact: false, mentioned: false, similarity: 0 };
      const conditions = conditionStrings(fact);
      const conditionsRetained = conditions.every((condition) => summary.toLowerCase().includes(condition.toLowerCase()) || bigramContainment(summary, condition) >= 0.8);
      const markers = evidenceMarkers(fact);
      const evidenceRetained = markers.length === 0 || markers.some((marker) => summary.toLowerCase().includes(marker.toLowerCase()));
      let retention = "unknown";
      if (summary.length >= 8 && statement) {
        if (visibility.visible || visibility.exact) {
          if (!conditionsRetained) retention = "condition_lost";
          else if (!evidenceRetained) retention = "evidence_lost";
          else retention = "retained_full";
        } else if (visibility.mentioned) {
          retention = "retained_partial";
        } else {
          retention = "lost";
        }
      }
      const taskRelevant = !taskText || !statement || bigramContainment(taskText, statement) >= 0.08
        || (taskModel?.entities ?? []).some((entity) => normalizeSpace(entity) && statement.toLowerCase().includes(normalizeSpace(entity).toLowerCase()));
      out.push({
        factId: fact.id ?? fact.factUid ?? null,
        nativeId: fact.nativeId ?? null,
        statement,
        topicUri: fact.topicUri ?? fact.sourceUri ?? null,
        needIds: [...new Set(record.needIds ?? (record.needId ? [record.needId] : []))],
        seq,
        retention,
        conditions: conditions,
        conditionsRetained,
        evidenceRetained,
        visibility: visibility.visible ? "visible" : visibility.mentioned ? "mentioned" : "absent",
        similarity: visibility.similarity,
        taskRelevant,
        needsReinjection: retention !== "retained_full" && taskRelevant
      });
    }
  }
  return out;
}

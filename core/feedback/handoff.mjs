import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { sha1 } from "../util/hash.mjs";
import { normalizeSpace } from "../util/text.mjs";
import { kscFromFact } from "../ksc/contract.mjs";

// Read-only feedback handoff to Memory Ops.
//
// The plugin emits evidence about facts it actually injected. It never writes
// OpenViking topics, never asks Memory Ops to delete or promote a fact, and
// never treats a citation count as correctness. The inbox is a JSONL file so
// Memory Ops can audit it without sharing a process or a database with Reflex.
export const FEEDBACK_SCHEMA_VERSION = "reflex-feedback-v1";
export const FEEDBACK_SIGNALS = Object.freeze([
  "cited", "applied", "verified", "corrected", "contradicted", "ignored", "unknown"
]);
const SIGNAL_SET = new Set(FEEDBACK_SIGNALS);
const MAX_BYTES = 8 * 1024 * 1024;

export function isFeedbackSignal(value) {
  return SIGNAL_SET.has(value);
}

export function feedbackEventId(parts) {
  return "rf-" + sha1(JSON.stringify(parts)).slice(0, 16);
}

function taskOf(state) {
  const frame = state?.taskFrame;
  if (!frame) return null;
  return {
    question: frame.question ? normalizeSpace(frame.question).slice(0, 300) : null,
    goal: frame.goal ? normalizeSpace(frame.goal).slice(0, 240) : null,
    ask: frame.ask ? normalizeSpace(frame.ask).slice(0, 240) : null,
    delegated: Boolean(frame.delegated),
    checkpoint: Boolean(frame.checkpoint)
  };
}

function decisionOf(state) {
  const frame = state?.decisionFrame;
  if (!frame) return null;
  return {
    key: frame.decisionKey ?? null,
    objective: frame.objective ? normalizeSpace(frame.objective).slice(0, 300) : null,
    pending_decision: frame.pendingDecision ? normalizeSpace(frame.pendingDecision).slice(0, 240) : null,
    status: frame.status ?? null,
    confidence: Number.isFinite(frame.decisionConfidence) ? frame.decisionConfidence : null
  };
}

export function factIdentityForHandoff(fact) {
  const ksc = kscFromFact(fact);
  return {
    fact_uid: fact?.factUid ?? null,
    source_fact_uid: ksc?.sourceFactUid ?? null,
    knowledge_key: ksc?.knowledgeKey ?? null,
    assertion_id: ksc?.assertionId ?? null,
    assertion_revision: ksc?.assertionRevision ?? null,
    local_fact_id: fact?.id ?? null,
    native_fact_id: fact?.nativeId ?? null,
    topic_uri: fact?.sourceUri ?? fact?.uri ?? null,
    revision: fact?.revision ?? null,
    source_document_revision: fact?.docRevision ?? null,
    registry_generation: ksc?.registryGeneration ?? fact?.apiGeneration ?? null,
    relation_revision: ksc?.relationRevision ?? null,
    lifecycle: ksc?.lifecycle?.status ?? null,
    resolution_status: ksc?.resolutionStatus ?? null,
    risk_overlay: ksc?.riskOverlay ?? null,
    corpus_completeness: ksc?.corpusCompleteness ?? null,
    api_generation: fact?.apiGeneration ?? null,
    statement: fact?.statement ?? "",
    evidence_status: fact?.evidenceStatus ?? fact?.evidenceLevel ?? null,
    assertion_type: fact?.assertionType ?? null,
    conditions: Array.isArray(fact?.conditions) ? fact.conditions : [],
    exceptions: Array.isArray(fact?.exceptions) ? fact.exceptions : []
  };
}

export function buildFactFeedbackEvent({
  state, record, need, fact, signal, basis, confidence = 0.5, observation = {},
  mode = "active", codeVersion = null, now = null
}) {
  if (!isFeedbackSignal(signal)) throw new Error("unknown feedback signal: " + signal);
  if (!fact?.id) throw new Error("feedback event needs a fact id");
  const sessionId = state?.sessionId ?? null;
  const messageId = record?.messageId ?? observation.messageId ?? null;
  const eventId = feedbackEventId([
    sessionId, messageId, record?.needId ?? need?.id ?? null, fact.id, signal, basis ?? "",
    observation.observed_text_sha256 ?? "", observation.outcome ?? ""
  ]);
  return {
    schema_version: FEEDBACK_SCHEMA_VERSION,
    event_id: eventId,
    ts: now ?? new Date().toISOString(),
    source: {
      plugin: "dsh-memory-reflex",
      plugin_version: "0.1.0",
      mode,
      code_version: codeVersion ?? null
    },
    session_id: sessionId,
    agent_id: state?.agentId ?? sessionId,
    turn: record?.turn ?? state?.turn ?? null,
    step: observation.step ?? record?.step ?? state?.step ?? null,
    task: taskOf(state),
    decision: decisionOf(state),
    need: need ? {
      id: need.id ?? null,
      kind: need.kind ?? null,
      gap: need.gap?.type ?? null,
      question: need.question ? normalizeSpace(need.question).slice(0, 400) : null,
      status: need.status ?? null
    } : null,
    fact: factIdentityForHandoff(fact),
    signal,
    basis: basis ?? null,
    confidence: Math.max(0, Math.min(1, Number(confidence) || 0)),
    observation: {
      kind: observation.kind ?? "unknown",
      outcome: observation.outcome ?? null,
      tool: observation.tool ?? null,
      observed_chars: Number.isFinite(observation.observedChars) ? observation.observedChars : null,
      observed_text_sha256: observation.observedTextSha256 ?? null,
      observed_excerpt: observation.observedExcerpt ?? null,
      injection_message_id: messageId,
      injection_seq: record?.seq ?? null,
      rent_tokens: Number(record?.tokens ?? 0),
      visibility: observation.visibility ?? "persisted"
    },
    policy: {
      read_only: true,
      may_delete_facts: false,
      may_promote_to_authority: false,
      may_change_retrieval_policy: false,
      human_review_required_for_evolution: true
    }
  };
}

export class FeedbackHandoff {
  constructor({ dir, file = "reflex-feedback.jsonl", mode = "active", codeVersion = null, maxBytes = MAX_BYTES } = {}) {
    if (!dir) throw new Error("feedback handoff dir is required");
    this.path = join(dir, file);
    this.mode = mode;
    this.codeVersion = codeVersion ?? process.env.REFLEX_CODE_VERSION ?? null;
    this.maxBytes = maxBytes;
    this.seen = new Set();
    mkdirSync(dirname(this.path), { recursive: true });
  }

  write(event) {
    if (!event || event.schema_version !== FEEDBACK_SCHEMA_VERSION) throw new Error("invalid feedback event");
    if (this.seen.has(event.event_id)) return false;
    this.rotateIfNeeded();
    appendFileSync(this.path, JSON.stringify(event) + "\n");
    this.seen.add(event.event_id);
    if (this.seen.size > 5000) this.seen.delete(this.seen.values().next().value);
    return true;
  }

  rotateIfNeeded() {
    try {
      if (statSync(this.path).size < this.maxBytes) return;
      renameSync(this.path, this.path + "." + new Date().toISOString().replace(/[:.]/g, "-"));
    } catch { /* missing file is normal */ }
  }

  recordInjection({ state, record, need }) {
    const out = [];
    for (const item of record?.facts ?? []) {
      const fact = state?.facts?.get?.(item.id) ?? item;
      out.push(buildFactFeedbackEvent({
        state, record, need, fact, signal: "unknown", basis: "injected_persisted", confidence: 0,
        observation: { kind: "injection_persisted", outcome: "persisted", visibility: "persisted" },
        mode: this.mode, codeVersion: this.codeVersion
      }));
    }
    return this.writeMany(out);
  }

  recordVerdicts({ state, rows, observation = {} }) {
    const out = [];
    for (const row of rows ?? []) {
      const record = [...(state?.injections?.values?.() ?? [])].find((r) => r.messageId === row.messageId) ?? null;
      const need = state?.needs?.get?.(row.needId) ?? null;
      const verdict = row.signal;
      let signal = "unknown";
      let basis = "no_mapping";
      let confidence = 0.2;
      if (verdict === "direct") { signal = "cited"; basis = "output_mentions_fact_identity"; confidence = 0.9; }
      else if (verdict === "phrase") { signal = "cited"; basis = "output_contains_statement_phrase"; confidence = 0.7; }
      else if (verdict === "entity" && row.outcome === "tool_start") { signal = "applied"; basis = "tool_args_mention_entity"; confidence = 0.5; }
      else if (verdict === "entity") { signal = "cited"; basis = "output_mentions_entity"; confidence = 0.45; }
      else if (verdict === "indirect") { signal = "unknown"; basis = "generic_success_without_fact_evidence"; confidence = 0.2; }
      for (const factId of row.used ?? []) {
        const fact = state?.facts?.get?.(factId) ?? (record?.facts ?? []).find((f) => f.id === factId);
        if (!fact) continue;
        out.push(buildFactFeedbackEvent({
          state, record, need, fact, signal, basis, confidence,
          observation: {
            ...observation, kind: observation.kind ?? "usage_verdict", outcome: row.outcome,
            step: row.atStep, visibility: "persisted"
          },
          mode: this.mode, codeVersion: this.codeVersion
        }));
      }
    }
    return this.writeMany(out);
  }

  recordIgnored({ state, rows }) {
    const out = [];
    for (const row of rows ?? []) {
      const record = [...(state?.injections?.values?.() ?? [])].find((r) => r.messageId === row.messageId) ?? null;
      const need = state?.needs?.get?.(row.needId) ?? null;
      for (const factId of row.injected ?? []) {
        const fact = state?.facts?.get?.(factId) ?? (record?.facts ?? []).find((f) => f.id === factId);
        if (!fact) continue;
        out.push(buildFactFeedbackEvent({
          state, record, need, fact, signal: "ignored", basis: "no_observable_usage_within_max_age", confidence: 0.3,
          observation: { kind: "stale_injection", outcome: "no_observed_usage", step: row.atStep, visibility: "persisted" },
          mode: this.mode, codeVersion: this.codeVersion
        }));
      }
    }
    return this.writeMany(out);
  }

  recordContradictions({ state, conflicts, observation = {} }) {
    const out = [];
    for (const conflict of conflicts ?? []) {
      let found = null;
      for (const record of state?.injections?.values?.() ?? []) {
        if ((record.facts ?? []).some((f) => f.id === conflict.factId)) { found = record; break; }
      }
      if (!found) continue;
      const fact = state?.facts?.get?.(conflict.factId) ?? (found.facts ?? []).find((f) => f.id === conflict.factId);
      const need = state?.needs?.get?.(found.needId) ?? null;
      out.push(buildFactFeedbackEvent({
        state, record: found, need, fact, signal: "contradicted",
        basis: "observed_conflict:" + (conflict.reason ?? "unknown"), confidence: 0.6,
        observation: { ...observation, kind: "conflict_observation", outcome: "contradicted", visibility: "persisted" },
        mode: this.mode, codeVersion: this.codeVersion
      }));
    }
    return this.writeMany(out);
  }

  writeMany(events) {
    let written = 0;
    for (const event of events) if (this.write(event)) written++;
    return written;
  }
}

export function replayFeedbackFile(path) {
  const text = readFileSync(path, "utf8");
  return text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

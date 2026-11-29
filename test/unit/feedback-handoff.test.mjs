import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FEEDBACK_SCHEMA_VERSION, FeedbackHandoff, buildFactFeedbackEvent, feedbackEventId,
  factIdentityForHandoff, replayFeedbackFile
} from "../../core/feedback/handoff.mjs";
import { evaluateUsage } from "../../core/feedback/signals.mjs";
import { InjectionTransactions } from "../../core/inject/transaction.mjs";

function fixture() {
  const fact = {
    id: "Fabc123", nativeId: "F001", factUid: "uid-1", revision: "rev-1",
    statement: "固件 v1.4 需要串口 COM15。", evidenceStatus: "verified", assertionType: "verified",
    conditions: ["v1.4"], exceptions: [], sourceUri: "viking://user/admin/memories/topics/test/a.md",
    docRevision: "doc-1"
  };
  const record = {
    messageId: "reflex-1", needId: "need-1", seq: 12, tokens: 40, turn: 2, step: 3,
    facts: [{ id: fact.id, statement: fact.statement }]
  };
  const need = { id: "need-1", kind: "knowledge", gap: { type: "version" }, question: "固件版本?", status: "satisfied" };
  const state = {
    sessionId: "session-1", agentId: "agent-1", turn: 2, step: 3,
    taskFrame: { question: "烧录固件", goal: "烧录", ask: "串口?", delegated: false, checkpoint: false },
    decisionFrame: { decisionKey: "df-1", objective: "烧录", pendingDecision: "确认串口", status: "ready", decisionConfidence: 0.7 },
    facts: new Map([[fact.id, fact]]),
    injections: new Map([["mem-1", record]]),
    needs: new Map([[need.id, need]])
  };
  return { fact, record, need, state };
}

test("feedback event carries identity, task, context and read-only policy", () => {
  const { fact, record, need, state } = fixture();
  const event = buildFactFeedbackEvent({ state, record, need, fact, signal: "cited", basis: "output_mentions_fact_identity", confidence: 0.9, mode: "active", codeVersion: "abc" });
  assert.equal(event.schema_version, FEEDBACK_SCHEMA_VERSION);
  assert.equal(event.signal, "cited");
  assert.equal(event.source.mode, "active");
  assert.equal(event.source.code_version, "abc");
  assert.equal(event.task.question, "烧录固件");
  assert.equal(event.decision.key, "df-1");
  assert.equal(event.fact.fact_uid, "uid-1");
  assert.equal(event.fact.local_fact_id, "Fabc123");
  assert.equal(event.fact.native_fact_id, "F001");
  assert.equal(event.fact.topic_uri, fact.sourceUri);
  assert.equal(event.fact.revision, "rev-1");
  assert.equal(event.fact.source_document_revision, "doc-1");
  assert.deepEqual(event.fact.conditions, ["v1.4"]);
  assert.equal(event.observation.injection_seq, 12);
  assert.equal(event.observation.rent_tokens, 40);
  assert.equal(event.policy.read_only, true);
  assert.equal(event.policy.may_delete_facts, false);
  assert.equal(event.policy.may_promote_to_authority, false);
  assert.equal(event.event_id, feedbackEventId([
    "session-1", "reflex-1", "need-1", "Fabc123", "cited", "output_mentions_fact_identity", "", ""
  ]));
});

test("handoff writes unknown on persisted injection, cited on direct verdict and ignored on stale", () => {
  const { record, state } = fixture();
  const dir = mkdtempSync(join(tmpdir(), "reflex-feedback-"));
  const handoff = new FeedbackHandoff({ dir, mode: "active", codeVersion: "test" });
  assert.equal(handoff.recordInjection({ state, record, need: state.needs.get("need-1") }), 1);
  assert.equal(handoff.recordVerdicts({
    state,
    rows: [{ messageId: record.messageId, needId: record.needId, signal: "direct", used: ["Fabc123"], outcome: "assistant", atStep: 4 }]
  }), 1);
  assert.equal(handoff.recordIgnored({ state, rows: [{ messageId: record.messageId, needId: record.needId, injected: ["Fabc123"], atStep: 6 }] }), 1);
  const events = replayFeedbackFile(join(dir, "reflex-feedback.jsonl"));
  assert.deepEqual(events.map((e) => e.signal), ["unknown", "cited", "ignored"]);
  assert.equal(events[0].basis, "injected_persisted");
  assert.equal(events[1].basis, "output_mentions_fact_identity");
  assert.equal(events[2].basis, "no_observable_usage_within_max_age");
  assert.equal(handoff.recordInjection({ state, record, need: state.needs.get("need-1") }), 0, "same event id is deduped");
});

test("a prepared transaction keeps the native id a direct verdict needs", () => {
  const t = new InjectionTransactions();
  const txn = t.prepare({
    sessionId: "s", need: { id: "n1" }, tokens: 10, step: 1, turn: 1, text: "x", messageId: "m1",
    facts: [{ id: "Fabc123", nativeId: "F001", statement: "固件 v1.4 需要串口 COM15。", entities: ["COM15"] }]
  });
  const verdict = evaluateUsage({ record: txn, text: "按 F001 处理。", step: 2 });
  assert.equal(verdict.signal, "direct");
  assert.deepEqual(verdict.used, ["Fabc123"]);
});

test("entity in tool arguments is applied; entity in output is only cited", () => {
  const { state, record } = fixture();
  const dir = mkdtempSync(join(tmpdir(), "reflex-feedback-"));
  const handoff = new FeedbackHandoff({ dir });
  handoff.recordVerdicts({
    state,
    rows: [{ messageId: record.messageId, needId: record.needId, signal: "entity", used: ["Fabc123"], outcome: "tool_start", atStep: 4 }]
  });
  handoff.recordVerdicts({
    state,
    rows: [{ messageId: record.messageId, needId: record.needId, signal: "entity", used: ["Fabc123"], outcome: "assistant", atStep: 5 }]
  });
  const events = replayFeedbackFile(join(dir, "reflex-feedback.jsonl"));
  assert.equal(events[0].signal, "applied");
  assert.equal(events[1].signal, "cited");
});

test("invalid signal and missing fact identity fail closed", () => {
  const { fact, record, need, state } = fixture();
  assert.throws(() => buildFactFeedbackEvent({ state, record, need, fact, signal: "deleted" }), /unknown feedback signal/);
  assert.throws(() => buildFactFeedbackEvent({ state, record, need, fact: {}, signal: "cited" }), /fact id/);
  assert.equal(factIdentityForHandoff({ id: "x" }).fact_uid, null);
});

import test from "node:test";
import assert from "node:assert/strict";
import { NeedDetector } from "../../core/need/detector.mjs";
import { extractTaskFrame, extractKnowledgeGaps } from "../../core/need/task-frame.mjs";
import { updateDecisionFrame } from "../../core/need/decision-frame.mjs";
import { classifyToolFailure, pickErrorFocusEntities, stripVolatilePaths } from "../../core/need/subject.mjs";
import { assessGrounding } from "../../core/select/grounding.mjs";
import { assessGapCoverage } from "../../core/select/necessity.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

let n = 0;
function state(overrides = {}) {
  return {
    needs: new Map(), facts: new Map(), injections: new Map(),
    step: 1, epoch: 0, turn: 1, turnNewNeeds: 0,
    nextId: (p) => p + "-" + (++n),
    ...overrides
  };
}

const TASK_PROMPT = "You are working in the provided Python workspace. Implement RouteRegistry in dao.py using the public contract below. The numeric DAO-ACK status bands are project protocol knowledge and are intentionally not repeated in this prompt; retrieve them from the project's frozen knowledge if you do not already know the project decision.";

test("an explicit omitted-fact sentence becomes a generic task knowledge gap", () => {
  const gaps = extractKnowledgeGaps(TASK_PROMPT);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].focus, "DAO-ACK status");
  assert.equal(gaps[0].gap, "parameter");
  assert.equal(gaps[0].attribute, "status");
  assert.equal(extractTaskFrame(TASK_PROMPT).knowledgeGaps.length, 1);
  assert.deepEqual(extractKnowledgeGaps("Read the README and implement the function."), []);
});

test("R15 admits a task-layer persistent blocking Need", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const frame = extractTaskFrame(TASK_PROMPT);
  st.decisionFrame = { decisionKey: "df-test", objective: frame.question, constraints: [], entities: [] };
  const needs = det.detectAndAdmit({
    type: "user-message", text: TASK_PROMPT, question: frame.question,
    entities: ["RouteRegistry", "dao.py"], knowledgeGaps: frame.knowledgeGaps
  }, st);
  assert.equal(needs.length, 1);
  assert.equal(needs[0].ruleId, "R15");
  assert.equal(needs[0].layer, "task");
  assert.equal(needs[0].persistent, true);
  assert.equal(needs[0].blocking, true);
  assert.equal(needs[0].structure.focus, "DAO-ACK status");
  assert.equal(needs[0].structure.requiredAttribute, "status");
});

test("the task Need grounds the frozen numeric-band fact", () => {
  const need = {
    id: "n1", kind: "knowledge", question: "numeric DAO-ACK status bands",
    gap: { type: "parameter" }, entities: ["DAO-ACK status"],
    scopeUri: "viking://user/joint/memories/topics/j2/",
    structure: { focus: "DAO-ACK status", requiredAttribute: "status" },
    layer: "task"
  };
  const fact = makeFact({
    id: "FJ2-001", nativeId: "FJ2-001", statement: "DAO-ACK Status=0 表示无条件接受；Status 1–126 表示未直接拒绝但建议改用备用父节点；Status 127–255 表示拒绝。",
    scopeUri: "viking://user/joint/memories/topics/j2/", sourceUri: "viking://user/joint/memories/topics/j2/protocol.md",
    answersGap: ["parameter", "condition"], entities: ["DAO-ACK", "Status"]
  });
  const result = assessGrounding({ need, fact });
  assert.equal(result.ok, true);
  assert.equal(result.method, "grounded:parameter");
});

test("a routine file-not-found does not create a blocking recovery Need", () => {
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const text = 'Error: cannot read "C:\\Users\\LYM\\AppData\\Local\\Temp\\j2-isolated\\run\\workspace\\README.md": not found';
  assert.equal(classifyToolFailure(text), "routine");
  const needs = det.detectAndAdmit({ type: "tool-result", text, tool: "read", isError: true, failureClass: "routine" }, st);
  assert.equal(needs.length, 0);
});

test("a device access failure remains a recovery Need", () => {
  assert.equal(classifyToolFailure("Exception: cannot open COM15: access denied"), "domain");
  const det = new NeedDetector({ config: makeConfig() });
  const st = state();
  const needs = det.detectAndAdmit({ type: "tool-result", text: "Exception: cannot open COM15: access denied", tool: "pwsh", isError: true, failureClass: "domain" }, st);
  assert.equal(needs.length, 1);
  assert.equal(needs[0].kind, "recovery");
});

test("path segments are not error focus entities", () => {
  const text = 'Error: cannot read "C:\\Users\\LYM\\AppData\\Local\\Temp\\j2-isolated\\run\\workspace\\README.md": not found';
  assert.equal(stripVolatilePaths(text).includes("j2-isolated"), false);
  assert.deepEqual(pickErrorFocusEntities(text), []);
  assert.deepEqual(pickErrorFocusEntities("Write-Error: cannot open COM15: access denied"), ["COM15"]);
});

test("an open task Need is not replaced by a later local failure", () => {
  const st = state({
    taskFrame: { goal: "", ask: "", question: TASK_PROMPT.slice(0, 300), constraints: [] },
    entities: new Set(["RouteRegistry", "dao.py"]),
    observations: []
  });
  const taskNeed = {
    id: "need-task", kind: "knowledge", question: "The numeric DAO-ACK status bands are project protocol knowledge...",
    gap: { type: "parameter" }, blocking: true, status: "open", layer: "task", persistent: true,
    structure: { focus: "DAO-ACK status", requiredAttribute: "status" }, entities: ["DAO-ACK status"]
  };
  const frame = updateDecisionFrame({
    state: st,
    stimulus: { type: "tool-result", tool: "read", isError: true, failureClass: "routine", text: "README.md not found", step: 2 },
    openNeeds: [taskNeed], knownFacts: [], epoch: 0
  });
  assert.match(frame.pendingDecision, /任务知识需求/);
  assert.equal(frame.status, "blocked");
  assert.equal(frame.requiredKnowledge[0].layer, "task");
  assert.equal(frame.requiredKnowledge[0].entity, "DAO-ACK status");
});

test("an explicit task gap bypasses the lexical floor but not grounding", () => {
  const fact = makeFact({
    id: "FJ2-001", nativeId: "FJ2-001",
    statement: "DAO-ACK Status=0 表示无条件接受；Status 1–126 表示未直接拒绝但建议改用备用父节点；Status 127–255 表示拒绝。",
    scopeUri: "viking://user/joint/memories/topics/j2/", sourceUri: "viking://user/joint/memories/topics/j2/protocol.md",
    answersGap: ["parameter", "condition"], entities: ["DAO-ACK", "Status"]
  });
  const need = {
    id: "n-explicit", kind: "knowledge",
    question: "The numeric DAO-ACK status bands are project protocol knowledge and are intentionally not repeated in this prompt;",
    gap: { type: "parameter" }, entities: ["DAO-ACK status"],
    scopeUri: "viking://user/joint/memories/topics/j2/",
    structure: { focus: "DAO-ACK status", requiredAttribute: "status" },
    layer: "task", source: { explicitKnowledgeGap: true }
  };
  const explicit = assessGapCoverage({ need, facts: [fact], config: makeConfig() });
  assert.equal(explicit.ok, true);
  assert.equal(explicit.covered[0].fact.id, "FJ2-001");
  const implicit = assessGapCoverage({ need: { ...need, source: {} }, facts: [fact], config: makeConfig() });
  assert.equal(implicit.ok, false);
  assert.equal(implicit.rejected[0].reason, "low_relevance");
});

test("a restricted tool capability refusal is routine, not a domain recovery need", () => {
  assert.equal(classifyToolFailure("[stderr]\n[j2-shim] only the public test command is permitted: python -m unittest public_tests.py\r\n[exit code: 126]"), "routine");
});

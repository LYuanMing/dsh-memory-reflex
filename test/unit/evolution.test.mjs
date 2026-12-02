import test from "node:test";
import assert from "node:assert/strict";
import { classifyEvolution, sameKnowledge, evolutionMarker } from "../../core/select/evolution.mjs";
import { assessKnowledgeValidity } from "../../core/select/validity.mjs";
import { makeConfig, makeFact, makeNeed } from "../helpers.mjs";

function fact(overrides = {}) {
  return makeFact({
    id: "ast-old", statement: "Ollama 服务端 timeout=900 秒", evidenceLevel: "observation",
    ksc: {
      knowledgeKey: "kk:v1:configuration:ollama:timeout",
      lifecycle: { status: "superseded", basis: "explicit_authoritative" },
      supersession: { supersededBy: ["ast-new"] },
      evidenceLevel: "observation",
      ...overrides.ksc
    },
    ...overrides
  });
}

test("an equivalent restatement is consolidation, not invalidation", () => {
  const successor = fact({ id: "ast-new", statement: "Ollama 服务端 timeout=900 秒（等价表述）", evidenceLevel: "observation" });
  const result = classifyEvolution({ fact: fact(), successor });
  assert.equal(result.kind, "expression_consolidation");
  assert.match(evolutionMarker(result.kind), /等价表述/);
  assert.equal(sameKnowledge("Ollama 服务端 timeout=900 秒", "Ollama 服务端 timeout=900 秒。"), true);
  assert.equal(sameKnowledge("timeout=900", "timeout=300"), false);
});

test("same value with stronger evidence is an evidence upgrade", () => {
  const successor = fact({ id: "ast-new", statement: "Ollama 服务端 timeout=900 秒", evidenceLevel: "verified" });
  const result = classifyEvolution({ fact: fact(), successor });
  assert.equal(result.kind, "evidence_upgrade");
  assert.match(evolutionMarker(result.kind), /更强证据/);
});

test("a different value in a committed replacement is an invalidation", () => {
  const successor = fact({ id: "ast-new", statement: "Ollama 服务端 timeout=300 秒" });
  const result = classifyEvolution({ fact: fact(), successor });
  assert.equal(result.kind, "knowledge_invalidation");
  assert.equal(result.successorId, "ast-new");
});

test("an uncommitted proposal keeps the old fact usable", () => {
  const successor = fact({ id: "ast-new", statement: "Ollama 服务端 timeout=300 秒" });
  const proposed = fact({
    ksc: {
      lifecycle: { status: "superseded", basis: "confirmed_not_committed" },
      supersession: { supersededBy: ["ast-old"] }
    }
  });
  const result = classifyEvolution({ fact: proposed, successor });
  assert.equal(result.kind, "pending_evolution");
  assert.match(evolutionMarker(result.kind), /尚未提交/);
});

test("a superseded lifecycle without a named successor is not current", () => {
  const bare = fact({
    lifecycleStatus: "superseded",
    ksc: { lifecycle: { status: "superseded", basis: "unknown_not_recorded" }, supersession: { supersededBy: [] } }
  });
  const result = classifyEvolution({ fact: bare, successor: null });
  assert.equal(result.kind, "successor_unresolved");
  assert.equal(result.reason, "lifecycle_superseded_without_successor");
  const current = assessKnowledgeValidity({ fact: bare, need: makeNeed({ question: "当前 timeout 是多少？" }), config: makeConfig() });
  assert.equal(current.status, "invalid");
  const past = assessKnowledgeValidity({ fact: bare, need: makeNeed({ question: "以前的 timeout 是多少？" }), config: makeConfig() });
  assert.equal(past.status, "historical");
});

test("an authoritative replacement that cannot be fetched is never current", () => {
  const result = classifyEvolution({ fact: fact(), successor: null });
  assert.equal(result.kind, "successor_unresolved");
  // It is still classified separately from "no signal": the gate cannot use the
  // old value, but the reason is the missing successor, not an unknown lifecycle.
  assert.equal(result.authoritativeBasis, true);
});

test("a suspected conflict is unresolved, not an invalidation", () => {
  const conflicted = fact({
    ksc: {
      lifecycle: { status: "current", basis: "derived_supported" },
      supersession: { supersededBy: [] },
      conflictStatus: "suspected"
    }
  });
  const result = classifyEvolution({ fact: conflicted, successor: null });
  assert.equal(result.kind, "unresolved_conflict");
  assert.match(evolutionMarker(result.kind), /未确认的冲突/);
});

test("no evolution signal means no change", () => {
  const plain = fact({ ksc: { lifecycle: { status: "current", basis: "derived_supported" }, supersession: { supersededBy: [] } } });
  assert.equal(classifyEvolution({ fact: plain }).kind, "none");
});

test("the validity gate exposes consolidation as valid with an annotation", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "Ollama 的 timeout 是多少？" });
  const successor = fact({ id: "ast-new", statement: "Ollama 服务端 timeout=900 秒" });
  const runtimeFacts = { successorsByKey: new Map([["kk:v1:configuration:ollama:timeout", successor]]) };
  const assessment = assessKnowledgeValidity({ fact: fact(), need, config, runtimeFacts });
  assert.equal(assessment.status, "valid");
  assert.equal(assessment.evolution.kind, "expression_consolidation");
  assert.match(assessment.annotation, /等价表述/);
});

test("the validity gate keeps an uncommitted replacement conditional", () => {
  const config = makeConfig();
  const need = makeNeed({ question: "Ollama 的 timeout 是多少？" });
  const proposed = fact({
    ksc: {
      lifecycle: { status: "superseded", basis: "confirmed_not_committed" },
      supersession: { supersededBy: ["ast-old"] }
    }
  });
  const assessment = assessKnowledgeValidity({ fact: proposed, need, config });
  assert.equal(assessment.status, "conditional");
  assert.equal(assessment.reason, "pending_evolution");
});

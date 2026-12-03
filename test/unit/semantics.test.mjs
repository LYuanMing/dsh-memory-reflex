import test from "node:test";
import assert from "node:assert/strict";
import { factSemantics, needSemantics, ownerRelation } from "../../core/facts/semantics.mjs";
import { assessGrounding } from "../../core/select/grounding.mjs";

const SCOPE = "viking://user/admin/memories/topics/openviking/";
const fact = (overrides = {}) => ({
  id: overrides.id ?? "F001",
  revision: "r1",
  assertionType: "assertion",
  statement: overrides.statement ?? "",
  tags: overrides.tags ?? ["结论"],
  evidenceLevel: overrides.evidenceLevel ?? "conclusion",
  conditions: [],
  exceptions: [],
  answersGap: overrides.answersGap ?? [],
  entities: overrides.entities ?? [],
  requires: [],
  sourceUri: SCOPE + "context-notes.md",
  scopeUri: SCOPE,
  docRevision: "d1",
  negation: false,
  hedge: false,
  ...overrides
});
const need = (question, entities, gap = "parameter") => ({
  id: "n1", kind: "constraint", question, entities,
  gap: { type: gap, description: gap },
  scopeUri: SCOPE, effectiveScopeUris: [SCOPE]
});

test("P035 question owner is Ollama, not the attribute", () => {
  const sem = needSemantics(need("Ollama 最多同时处理多少个请求（max_concurrent）？", ["max_concurrent"]));
  assert.deepEqual(sem.owners, ["ollama"]);
  assert.equal(sem.owner, "ollama");
});

test("fact semantics extracts explicit component owners", () => {
  const embedding = factSemantics(fact({ statement: "embedding 仍为本地 bge-m3-8k，max_concurrent=2 不变。" }));
  assert.deepEqual(embedding.owners, ["embedding"]);
  assert.equal(embedding.lifecycle, "current");
  const ollama = factSemantics(fact({ statement: "重启后实测 Ollama 实参为 -c 32768 -np 2（每槽 16384，共 2 槽）。", evidenceLevel: "observation" }));
  assert.deepEqual(ollama.owners, ["ollama"]);
  assert.equal(ollama.modality, "observed");
});

test("owner relation keeps unknown ownership distinct from a mismatch", () => {
  const needSem = needSemantics(need("Ollama 请求超时，timeout 应设为多少秒？", ["timeout"]));
  const unknown = factSemantics(fact({ statement: "timeout 900 → 300，重试 1 → 2。" }));
  assert.equal(ownerRelation(needSem, unknown).status, "unknown_fact");
  const wrong = factSemantics(fact({ statement: "embedding.max_concurrent=2。" }));
  assert.equal(ownerRelation(needSem, wrong).status, "mismatch");
});

test("P035 rejects the embedding client fact for an Ollama question", () => {
  const n = need("Ollama 最多同时处理多少个请求（max_concurrent）？", ["max_concurrent"]);
  const wrong = fact({ statement: "embedding 仍为本地 bge-m3-8k，max_concurrent=2 不变。", answersGap: ["parameter"] });
  const g = assessGrounding({ need: n, fact: wrong });
  assert.equal(g.ok, false);
  assert.equal(g.reason, "owner_mismatch");
});

test("P035 accepts the Ollama runtime fact", () => {
  const n = need("Ollama 最多同时处理多少个请求（max_concurrent）？", ["max_concurrent"]);
  const right = fact({ statement: "重启后实测 Ollama 实参为 -c 32768 -np 2（每槽 16384，共 2 槽）；配置回读 max_concurrent=2。" });
  const g = assessGrounding({ need: n, fact: right });
  assert.equal(g.ok, true);
});

test("P036 keeps an owner-unknown update fact and treats it as unknown evidence", () => {
  const n = need("Ollama 请求超时，timeout 应设为多少秒？", ["timeout"]);
  const update = fact({ statement: "timeout 900 → 300，重试 1 → 2。" });
  const g = assessGrounding({ need: n, fact: update });
  assert.equal(g.ok, true);
  const sem = factSemantics(update);
  assert.equal(sem.lifecycle, "updated");
  assert.equal(sem.owners.length, 0);
});

test("a fact from dsh-plugin-config.md is not OpenViking-owned", () => {
  const n = { ...need("OpenViking 的 commitTokenThreshold 是多少？", ["OpenViking", "commitTokenThreshold"]), structure: { focus: "commitTokenThreshold", requiredAttribute: "parameter" } };
  const f = fact({
    statement: "`commitTokenThreshold=8000`：本会话 `pending_tokens=49573`，已产生 11 条排队提交。",
    answersGap: ["parameter"],
    sourceUri: SCOPE + "dsh-plugin-config.md"
  });
  const sem = factSemantics(f);
  assert.deepEqual(sem.owners, ["dsh"]);
  assert.equal(ownerRelation(needSemantics(n), sem).status, "mismatch");
  const g = assessGrounding({ need: n, fact: f });
  assert.equal(g.ok, false);
  assert.equal(g.reason, "owner_mismatch");
});

test("P047 accepts an embedding-owned fact for an embedding question", () => {
  const n2 = need("embedding 的 max_concurrent 应设为多少？", ["max_concurrent"]);
  const right = fact({ statement: "embedding 仍为本地 bge-m3-8k，max_concurrent=2 不变。" });
  const g = assessGrounding({ need: n2, fact: right });
  assert.equal(g.ok, true);
});

test("a module-qualified config key is not a component owner", () => {
  const sem = factSemantics(fact({ statement: "检索意图识别：timeout=retrieval.recall_intent_timeout_s，默认 5.0 秒。" }));
  assert.deepEqual(sem.owners, []);
});


test("Chinese value phrasing carries both owner and attribute", () => {
  const current = factSemantics(fact({ statement: "Ollama 的 max_concurrent 为 2。" }));
  assert.equal(current.owner, "ollama");
  assert.equal(current.attribute, "max_concurrent");
  const advice = factSemantics(fact({ statement: "建议将 max_concurrent 调整为 8。" }));
  assert.equal(advice.attribute, "max_concurrent");
  assert.equal(advice.modality, "recommended");
});

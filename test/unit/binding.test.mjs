import test from "node:test";
import assert from "node:assert/strict";
import { select } from "../../core/select/pipeline.mjs";
import { FactGraph } from "../../core/graph/index.mjs";
import { assessBinding, questionQualifiers } from "../../core/select/binding.mjs";
import { bindingValues } from "../../core/select/grounding.mjs";
import { makeConfig, makeFact, makeNeed } from "../helpers.mjs";

function fact(id, statement, extra = {}) {
  return makeFact({
    id,
    nativeId: id,
    statement,
    answersGap: ["parameter"],
    evidenceLevel: "conclusion",
    evidenceLevels: ["conclusion"],
    evidenceStatus: "conclusion",
    ...extra
  });
}

function need(question, entity, gap = "parameter") {
  return makeNeed({
    id: "need-" + entity,
    question,
    entities: [entity],
    gap: { type: gap, description: gap, resolved: false }
  });
}

function decide(facts, n) {
  const config = makeConfig({ select: { grounding: true } });
  return select({
    needs: [n],
    candidatesFor: () => facts,
    graph: new FactGraph(),
    runtimeFacts: { knownFactIds: new Set(), knownNativeIds: new Set() },
    config
  });
}

const multi = "max_concurrent：2（用户指定）；max_tokens：16384；timeout/重试：300 / 2。";
const single = "embedding 仍为本地 `bge-m3-8k`，`max_concurrent=2` 不变。";
const ollama = "重启后实测 Ollama 实参为 `-c 32768 -np 2`（每槽 16384，共 2 槽）；配置回读 `max_concurrent=2 / timeout=900 / file_chars=12000 / batch=25` 全部命中。";
const semantic = "semantic 四上限恢复上游默认 30000/60000/50/4000；embedding 仍本地 `bge-m3-8k`（max_concurrent=2）。";
const configReadback = "配置回读（服务同一加载路径）：`max_concurrent=2 / timeout=900 / file_chars=12000 / batch=25` 全部命中。";
const timeoutChange = "`timeout` 900 → 300，重试 1 → 2。";
const directTimeoutMs = "`timeoutMs=30000`：doctor 显示 timeouts 30000ms request（原 10000）；`recallTimeoutMs=120000`。";
const restartLog = "2026-11-27 18:31:58 DSH 主进程重启（PID 50032）；18:32:11 插件 MCP 代理重启（PID 66344），拿到新 `timeoutMs=30000` 等环境变量。";

test("parameter binding understands slash labels and change arrows", () => {
  assert.deepEqual(bindingValues("timeout/重试：300 / 2", "timeout"), [300]);
  assert.deepEqual(bindingValues("`timeout` 900 → 300，重试 1 → 2。", "timeout"), [300]);
  assert.deepEqual(bindingValues("max_concurrent=2 / timeout=900", "timeout"), [900]);
  assert.deepEqual(bindingValues("相关性阈值最终定为 0.25 且只用 need.question 计算。", "相关性阈值"), [0.25]);
});

test("question qualifiers are deterministic and exclude the requested attribute", () => {
  assert.deepEqual(questionQualifiers(need("Ollama 最多同时处理多少个请求（max_concurrent）？", "max_concurrent")), ["ollama"]);
  assert.deepEqual(questionQualifiers(need("embedding 的 max_concurrent 应设为多少？", "max_concurrent")), ["embedding"]);
});

test("single-attribute embedding fact beats a shorter multi-attribute fact", () => {
  const n = need("embedding 的 max_concurrent 应设为多少？", "max_concurrent");
  const facts = [fact("F_MULTI", multi), fact("F_SINGLE", single), fact("F_SEMANTIC", semantic), fact("F_OLLAMA", ollama)];
  const res = decide(facts, n);
  assert.equal(res.decision, "inject");
  assert.deepEqual(res.groups.flatMap((g) => g.facts.map((f) => f.id)), ["F_SINGLE"]);
});

test("an Ollama question prefers the Ollama-owned fact over an embedding-owned one", () => {
  const n = need("Ollama 最多同时处理多少个请求（max_concurrent）？", "max_concurrent");
  const facts = [fact("F_MULTI", multi), fact("F_SINGLE", single), fact("F_OLLAMA", ollama), fact("F_SEMANTIC", semantic)];
  const res = decide(facts, n);
  assert.equal(res.decision, "inject");
  assert.deepEqual(res.groups.flatMap((g) => g.facts.map((f) => f.id)), ["F_OLLAMA"]);
});

test("timeout question uses the explicit change to 300 rather than the older 900 readback", () => {
  const n = need("Ollama 请求超时，timeout 应设为多少秒？", "timeout");
  const facts = [fact("F_900", configReadback), fact("F_CHANGE", timeoutChange), fact("F_SLASH", multi)];
  const res = decide(facts, n);
  assert.equal(res.decision, "inject");
  assert.deepEqual(res.groups.flatMap((g) => g.facts.map((f) => f.id)), ["F_CHANGE"]);
});

test("a direct config fact beats a restart log that mentions the same value", () => {
  const n = need("DSH 插件请求超时，timeoutMs 应设为多少毫秒？", "timeoutMs");
  const facts = [fact("F_DIRECT", directTimeoutMs), fact("F_LOG", restartLog)];
  const res = decide(facts, n);
  assert.equal(res.decision, "inject");
  assert.deepEqual(res.groups.flatMap((g) => g.facts.map((f) => f.id)), ["F_DIRECT"]);
});

test("binding prefers atomic single-attribute statements", () => {
  const n = need("embedding 的 max_concurrent 应设为多少？", "max_concurrent");
  const a = assessBinding({ need: n, fact: fact("F_A", multi) });
  const b = assessBinding({ need: n, fact: fact("F_B", single) });
  assert.ok(b.atomicity > a.atomicity);
  assert.ok(b.score > a.score);
});

test("a historical question selects the superseded value over the current one", () => {
  const n = need("历史上 timeout 曾经是多少？", "timeout");
  const current = fact("F_CURRENT", "当前 timeout 为 300。", { lifecycleStatus: "current" });
  const old = fact("F_OLD", "历史上 timeout 曾为 900。", { lifecycleStatus: "superseded" });
  const res = decide([current, old], n);
  assert.equal(res.decision, "inject");
  assert.deepEqual(res.groups.flatMap((g) => g.facts.map((f) => f.id)), ["F_OLD"]);
});

test("a recommendation question selects the recommendation over the current value", () => {
  const n = need("建议把 max_concurrent 设为多少？", "max_concurrent");
  const current = fact("F_CURRENT", "当前生效的 max_concurrent 为 2。");
  const recommended = fact("F_RECOMMENDED", "建议将 max_concurrent 调整为 8。", { assertionType: "recommendation" });
  const res = decide([current, recommended], n);
  assert.equal(res.decision, "inject");
  assert.deepEqual(res.groups.flatMap((g) => g.facts.map((f) => f.id)), ["F_RECOMMENDED"]);
});

test("a change record answers with its after value, not its initial value", () => {
  assert.deepEqual(bindingValues("初始 max_tokens: 4096 导致截断，提高到 16384 后恢复。", "max_tokens"), [16384]);
});

test("a current-state fact outranks a change record for a current value question", () => {
  const n = need("OpenViking 当前 VLM 的 max_tokens 是多少？", "max_tokens");
  const current = fact("F_CURRENT", "当前 max_tokens=16384。", { lifecycleStatus: "current" });
  const change = fact("F_CHANGE", "初始 max_tokens: 4096 导致截断，提高到 16384 后恢复。");
  const res = decide([change, current], n);
  assert.equal(res.decision, "inject");
  assert.deepEqual(res.groups.flatMap((g) => g.facts.map((f) => f.id)), ["F_CURRENT"]);
});

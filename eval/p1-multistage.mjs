/**
 * P1 multi-stage, same-process activation-pool evaluation.
 *
 * This is not a model-quality evaluation. It holds the router and trajectory
 * fixed and measures the control path: speculative discovery, pool reuse,
 * object change, task switch, late results, one-shot backfill and bounds.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MemoryReflexApp } from "../core/runtime/app.mjs";
import { estimateText } from "../core/tokens/estimate.mjs";
import { makeConfig, makeFact } from "../test/helpers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const outRoot = path.join(repo, "eval", "results", "p1-multistage");
fs.rmSync(outRoot, { recursive: true, force: true });
fs.mkdirSync(outRoot, { recursive: true });
const auditDir = path.join(outRoot, "audit");
const rawPath = path.join(outRoot, "serialized-decisions.jsonl");
const sleep = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
async function settle(times = 30) {
  for (let i = 0; i < times; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    await sleep(2);
  }
}
const scope = "viking://user/admin/memories/topics/fixture/";
function fact(id, statement, entities, gap, file) {
  return makeFact({
    id, nativeId: id, statement, entities, answersGap: gap, conditions: [], tags: ["已验证"],
    evidenceLevel: "verified", evidenceStatus: "verified",
    sourceUri: scope + file + ".md", scopeUri: scope
  });
}
const dao = fact("F-DAO", "DAO 路由注册的 ACK 单位是 5000 毫秒。", ["DAO", "ACK"], ["parameter"], "dao");
const route = fact("F-ROUTE", "ROUTE_TABLE 的 ACK 超时是 8000 毫秒。", ["ROUTE_TABLE", "ACK"], ["parameter"], "route");
const led = fact("F-LED", "LED 闪烁周期的 PWM 频率是 1000 Hz。", ["LED", "PWM"], ["parameter"], "led");
const weather = fact("F-WEATHER", "今天天气晴朗，适合散步。", ["天气"], [], "weather");
const correct = fact("F-DAO-CORRECT", "DAO 路由注册的 ACK 单位是 5000 毫秒。", ["DAO", "ACK"], ["parameter"], "dao-correct");
const wrong = fact("F-DAO-WRONG", "DAO 路由注册使用 ACK 机制。", ["DAO", "ACK"], [], "dao-wrong");

const user = (text, id) => ({ id, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });
const hasBlock = (decision) => (decision?.messages ?? []).some((m) => JSON.stringify(m).includes("<memory-reflex"));
const bodyOf = (decision) => (decision?.messages ?? []).find((m) => JSON.stringify(m).includes("<memory-reflex"))?.content?.[0]?.text ?? "";

function makeApp(id, { delayMs = 0, factsFor = null, overrides = {} } = {}) {
  const calls = [];
  const router = {
    calls,
    recall: async (req) => {
      const q = String(req.query ?? "");
      const started = Date.now();
      const call = { at: started, query: q, sync: Boolean(req.sync), reason: req.reason ?? null, resultFacts: 0, resultChars: 0, latencyMs: 0 };
      calls.push(call);
      if (delayMs) await sleep(delayMs);
      const selected = factsFor ? factsFor(q, req) : (q.includes("LED") ? [led] : q.includes("ROUTE_TABLE") ? [route] : q.includes("DAO") ? [dao] : []);
      call.resultFacts = selected.length;
      call.resultChars = selected.reduce((n, f) => n + JSON.stringify(f).length, 0);
      call.latencyMs = Date.now() - started;
      return {
        route: "B",
        items: selected.map((f) => ({ uri: f.sourceUri })),
        documents: selected.length ? [{ parsed: { facts: selected } }] : [],
        errors: [], degraded: false
      };
    }
  };
  const config = makeConfig({
    mode: "active",
    scope: { project: "fixture" },
    retrieval: { route: "find" },
    select: { grounding: true },
    activationPool: { enabled: true, discovery: { enabled: true } },
    initialRecall: { enabled: false },
    potentialNeed: { enabled: false },
    audit: { dir: auditDir },
    shadow: { logPath: path.join(auditDir, "shadow.jsonl") },
    ...overrides
  });
  const app = new MemoryReflexApp({ get: () => null }, config, { router });
  return { app, calls, config, agent: { id } };
}

async function stage(app, state, { turn, step, text, id }) {
  const message = user(text, id);
  const before = callsOf(app).length;
  const decision = await app.onPreStep({ agent: state.agent, turn, step, messages: [message] }, { kind: "enter", messages: [message] });
  await settle();
  persist(app, state, decision, step * 10);
  const block = bodyOf(decision);
  return {
    turn, text, calls: callsOf(app).length - before,
    queries: callsOf(app).slice(before).map((c) => c.query.slice(0, 200)),
    retrieval: callsOf(app).slice(before).map((c) => ({ facts: c.resultFacts, chars: c.resultChars, latencyMs: c.latencyMs })),
    messages: decision.messages.length,
    hasBlock: Boolean(block),
    blockTokens: block ? estimateText(block) : 0,
    body: block.slice(0, 1200),
    poolSize: state.activationPool.stats().size,
    generation: state.activationPool.generation,
    metrics: { ...state.poolMetrics },
    needs: [...state.needs.values()].map((n) => ({ rule: n.ruleId, status: n.status, question: n.question }))
  };
}
function callsOf(app) { return app.__calls ?? []; }
function persist(app, state, decision, seq) {
  const injected = (decision?.messages ?? []).find((m) => JSON.stringify(m).includes("<memory-reflex"));
  if (!injected) return;
  try {
    app.onSessionEvent({ id: state.agent.id }, {
      type: "user/message", surfaceOp: "append", seq,
      data: { id: injected.id, role: "user", source: injected.source }
    });
  } catch { /* the request evidence is still recorded in serialized-decisions.jsonl */ }
}

const report = {
  schemaVersion: 1, kind: "p1-multistage-evaluation-v1", generatedAt: new Date().toISOString(),
  code: {}, scenarios: {}, checks: {}, limitations: [
    "Router and trajectory are fixed; this measures control cost, not answer quality.",
    "One process and one in-process pool; no cross-process persistence.",
    "The bounds scenario seeds synthetic candidates to exercise capacity, not discovery quality.",
    "Token counts use the repository estimator (estimateText), not a model tokenizer; retrieval chars are synthetic fixture payload sizes.",
    "Not measured: model cognition, latency under load, production configuration."
  ]
};
try {
  report.code.head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
  report.code.branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
  report.code.dirty = Boolean(execFileSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" }).trim());
} catch { report.code = { head: null, branch: null, dirty: null }; }

// A. Shared object, object change, reuse and switch in one real app instance.
{
  const { app, calls, config, agent } = makeApp("p1-multistage-main");
  app.__calls = calls;
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.agent = agent;
  const t1 = await stage(app, state, { turn: 1, step: 1, text: "现在开始实现 DAO 路由注册机制。", id: "u1" });
  const t2 = await stage(app, state, { turn: 2, step: 2, text: "DAO 路由注册的 ACK 单位是多少？", id: "u2" });
  const beforeTool = calls.length;
  await app.onToolResult(
    { agent, name: "read", callId: "c-route", arguments: "{}" },
    { isError: false, content: [{ type: "text", text: "ROUTE_TABLE ACK timeout observed: 8000 ms" }] }
  );
  await settle();
  const tool = {
    calls: calls.length - beforeTool,
    queries: calls.slice(beforeTool).map((c) => c.query.slice(0, 200)),
    poolSize: state.activationPool.stats().size,
    discovery: { ...state.discovery }
  };
  const t3 = await stage(app, state, { turn: 3, step: 3, text: "ROUTE_TABLE 的 ACK 超时是多少？", id: "u3" });
  const t4 = await stage(app, state, { turn: 4, step: 4, text: "现在开始实现 LED 闪烁机制。", id: "u4" });
  const t5 = await stage(app, state, { turn: 5, step: 5, text: "LED 闪烁周期的 PWM 频率是多少？", id: "u5" });
  const turns = [t1, t2, t3, t4, t5];
  let cumulativeCalls = 0;
  let cumulativeTokens = 0;
  const cost = {
    backendCalls: calls.length,
    userTurnBackendCalls: turns.reduce((n, t) => n + t.calls, 0),
    toolDiscoveryCalls: tool.calls,
    backendResultFacts: calls.reduce((n, c) => n + c.resultFacts, 0),
    backendResultChars: calls.reduce((n, c) => n + c.resultChars, 0),
    backendLatencyMs: calls.reduce((n, c) => n + c.latencyMs, 0),
    injectedBlocks: turns.filter((t) => t.hasBlock).length,
    injectedTokens: turns.reduce((n, t) => n + t.blockTokens, 0),
    perTurn: turns.map((t) => {
      cumulativeCalls += t.calls;
      cumulativeTokens += t.blockTokens;
      return { turn: t.turn, calls: t.calls, blockTokens: t.blockTokens, cumulativeCalls, cumulativeTokens };
    })
  };
  report.scenarios.main = { turns: { t1, t2, tool, t3, t4, t5 }, cost };
  report.checks = {
    discovery_without_injection: t1.calls === 1 && !t1.hasBlock,
    shared_object_reused_without_backend: t2.calls === 0 && t2.hasBlock,
    tool_observation_discovers_changed_object: tool.calls === 1 && tool.poolSize === 2,
    observed_object_reused_without_backend: t3.calls === 0 && t3.hasBlock,
    task_switch_clears_pool: t4.generation > t2.generation && t4.poolSize === 1 && !t4.hasBlock,
    switched_object_reused_without_backend: t5.calls === 0 && t5.hasBlock,
    total_backend_calls_bounded: calls.length === 3,
    injection_cost_bounded:
      cost.injectedBlocks === 3
      && turns.every((t) => t.blockTokens <= config.budgets.maxTokensPerInjection)
      && cost.injectedTokens <= 3 * config.budgets.maxTokensPerInjection
  };
}

// B. Late discovery result after a task boundary change.
{
  const { app, calls, agent } = makeApp("p1-multistage-late", {
    delayMs: 80,
    factsFor: (q) => (q.includes("LED") ? [led] : [dao])
  });
  app.__calls = calls;
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.agent = agent;
  const a = user("现在开始实现 DAO 路由注册机制。", "u1");
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [a] }, { kind: "enter", messages: [a] });
  const b = user("现在开始实现 LED 闪烁机制。", "u2");
  await app.onPreStep({ agent, turn: 2, step: 2, messages: [b] }, { kind: "enter", messages: [b] });
  await settle(80);
  const statements = [...state.activationPool.entries.values()].map((e) => e.fact.statement);
  report.scenarios.late = {
    calls: calls.length, stale: state.discovery.stale, poolSize: statements.length, statements,
    generation: state.activationPool.generation
  };
  report.checks.late_result_not_merged = state.discovery.stale >= 1 && statements.every((s) => !s.includes("DAO 路由注册的 ACK"));
}

// C. One bounded synchronous backfill when a pool candidate cannot answer the gap.
{
  const { app, calls, agent } = makeApp("p1-multistage-backfill", {
    factsFor: (q) => (q.includes("DAO") ? [correct] : [])
  });
  app.__calls = calls;
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.agent = agent;
  state.activationPool.upsert(wrong, { task: 0.9, entity: 0.9 }, { step: 0, lane: "task", source: "test-seed" });
  const t = await stage(app, state, { turn: 1, step: 1, text: "DAO 路由注册的 ACK 单位是多少？", id: "u1" });
  report.scenarios.backfill = { turn: t, calls: calls.length, metrics: { ...state.poolMetrics } };
  report.checks.one_bounded_backfill =
    calls.length === 1 && state.poolMetrics.backfills === 1 && state.poolMetrics.backfillSuccess === 1
    && t.hasBlock && t.body.includes("5000");
}

// D. An unrelated prefetch is not allowed to force an injection.
{
  const { app, calls, agent } = makeApp("p1-multistage-invalid", {
    factsFor: (q) => (q.includes("激活发现") || q.includes("当前任务") ? [weather] : [])
  });
  app.__calls = calls;
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.agent = agent;
  const t = await stage(app, state, { turn: 1, step: 1, text: "现在开始实现 DAO 路由注册机制。", id: "u1" });
  const q = await stage(app, state, { turn: 2, step: 2, text: "Ollama 服务端 timeout 参数是多少？", id: "u2" });
  report.scenarios.invalidPrefetch = { discovery: t, question: q, calls: calls.length, pool: state.activationPool.stats() };
  report.checks.invalid_prefetch_not_injected = !q.hasBlock && q.metrics.candidateHits === 0;
}

// E. Capacity bound under a synthetic long task.
{
  const { app, calls, agent } = makeApp("p1-multistage-bounds");
  app.__calls = calls;
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.agent = agent;
  for (let i = 0; i < 40; i += 1) {
    state.activationPool.upsert(fact("F-BOUND-" + i, "边界候选 " + i + " 用于测试容量上界，不代表真实任务知识。", ["BOUND"], [], "bounds"), { task: 0.9, entity: 0.1 }, { step: 0, lane: "task", source: "test-seed" });
  }
  await settle(5);
  const stats = state.activationPool.stats();
  report.scenarios.bounds = { inserted: 40, stats };
  report.checks.pool_bounded = stats.size <= stats.soft && stats.evictions >= 16;
}

const lines = Object.entries(report.scenarios).map(([name, value]) => JSON.stringify({ name, value }));
fs.writeFileSync(rawPath, lines.join("\n") + "\n");
report.pass = Object.values(report.checks).every(Boolean);
fs.writeFileSync(path.join(repo, "docs", "P1_MULTISTAGE_EVALUATION.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.checks, null, 2));
console.log("pass=" + report.pass);
if (!report.pass) process.exitCode = 1;
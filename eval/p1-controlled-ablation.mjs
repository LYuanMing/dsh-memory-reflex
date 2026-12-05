/**
 * Deterministic I0-I3 ablation for the in-process Memory Reflex runtime.
 *
 * This complements eval/dsh-request-observation.mjs: the DSH harness proves
 * the real request path, while this script holds the router and trajectory
 * fixed so the only difference is P0 state / Initial Recall / pool.
 */
import fs from "node:fs";
import path from "node:path";
import { MemoryReflexApp } from "../core/runtime/app.mjs";
import { makeConfig, makeFact } from "../test/helpers.mjs";

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const repo = path.resolve(here, "..");
const outRoot = path.join(repo, "eval", "results", "p1-controlled");
fs.rmSync(outRoot, { recursive: true, force: true });
fs.mkdirSync(outRoot, { recursive: true });

const fact = makeFact({
  id: "F001",
  statement: "DAO 路由注册的 ACK 参数是 5000。",
  entities: ["DAO", "ACK"], answersGap: ["parameter"],
  conditions: [],
  sourceUri: "viking://user/admin/memories/topics/fixture/dao.md",
  scopeUri: "viking://user/admin/memories/topics/fixture/"
});

const arms = {
  I0: { mode: "off", activationPool: false, initialRecall: false, label: "旧 B0：无 Reflex 状态" },
  I1: { mode: "active", activationPool: false, initialRecall: false, label: "P0 State，无 IR/池" },
  I2: { mode: "active", activationPool: false, initialRecall: true, label: "P0 State + Initial Recall" },
  I3: { mode: "active", activationPool: true, initialRecall: true, label: "P0 State + IR + Activation Pool" }
};

function configFor(arm) {
  return makeConfig({
    mode: arm.mode,
    scope: { project: "fixture" },
    retrieval: { route: "find" },
    select: { grounding: true },
    activationPool: { enabled: arm.activationPool, discovery: { enabled: arm.activationPool } },
    initialRecall: { enabled: arm.initialRecall, syncBudgetMs: 800, useBoundedSync: true },
    budgets: { syncBudgetMs: 800 },
    sessionDedup: { enabled: false },
    audit: { dir: path.join(outRoot, "audit") },
    shadow: { logPath: path.join(outRoot, "shadow.jsonl") }
  });
}

function message(id, text) {
  return { id, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] };
}

const hasBlock = (decision) => (decision?.messages ?? []).some((m) => JSON.stringify(m).includes("<memory-reflex"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function settle() {
  for (let i = 0; i < 12; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    await sleep(2);
  }
}

const report = { schemaVersion: 1, kind: "p1-controlled-ablation-v1", generatedAt: new Date().toISOString(), fixture: fact, arms: {}, checks: {} };

for (const [name, arm] of Object.entries(arms)) {
  const calls = [];
  const router = {
    calls,
    recall: async (req) => {
      calls.push({ at: Date.now(), query: String(req.query ?? "").slice(0, 240), sync: Boolean(req.sync) });
      return { route: "B", items: [{ uri: fact.sourceUri }], documents: [{ parsed: { facts: [fact] } }], errors: [], degraded: false };
    }
  };
  const app = new MemoryReflexApp({ get: () => null }, configFor(arm), { router });
  const agent = { id: "session-controlled-" + name };
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  const stateAtStart = state;

  const t1Text = "现在开始实现 DAO 路由注册机制。";
  const u1 = message("u1", t1Text);
  const t1Before = calls.length;
  const d1 = await app.onPreStep({ agent, turn: 1, step: 1, messages: [u1] }, { kind: "enter", messages: [u1] });
  await settle();
  const turn1 = {
    name: "task-without-need",
    user: t1Text,
    calls: calls.length - t1Before,
    queries: calls.slice(t1Before).map((c) => c.query),
    messages: d1.messages.length,
    hasBlock: hasBlock(d1),
    needs: [...state.needs.values()].map((n) => ({ rule: n.ruleId, status: n.status })),
    pool: state.activationPool ? state.activationPool.stats() : null,
    potential: state.potentialNeeds.size
  };

  const t2Text = "DAO 路由注册的 ACK 参数是什么？";
  const u2 = message("u2", t2Text);
  const t2Before = calls.length;
  const d2 = await app.onPreStep({ agent, turn: 2, step: 2, messages: [u2] }, { kind: "enter", messages: [u2] });
  const firstRequest = {
    messages: d2.messages.length,
    hasBlock: hasBlock(d2),
    blocks: (d2.messages ?? []).filter((m) => JSON.stringify(m).includes("<memory-reflex")).map((m) => JSON.stringify(m))
  };
  await settle();
  const turn2 = {
    name: "follow-up-question",
    user: t2Text,
    calls: calls.length - t2Before,
    queries: calls.slice(t2Before).map((c) => c.query),
    firstRequest,
    messages: d2.messages.length,
    hasBlock: hasBlock(d2),
    needs: [...state.needs.values()].map((n) => ({ rule: n.ruleId, status: n.status })),
    pool: state.activationPool ? state.activationPool.stats() : null,
    poolMetrics: { ...state.poolMetrics },
    injections: state.injections.size,
    ledgerRecords: state.injections.size
  };

  fs.writeFileSync(path.join(outRoot, name + "-serialized-decisions.json"), JSON.stringify({ arm: name, turns: [turn1, turn2] }, null, 2));
  report.arms[name] = {
    label: arm.label,
    config: { mode: arm.mode, activationPool: arm.activationPool, initialRecall: arm.initialRecall },
    turns: [turn1, turn2],
    summary: {
      turn1Calls: turn1.calls,
      turn2Calls: turn2.calls,
      firstRequestHasBlock: turn2.firstRequest.hasBlock,
      firstRequestMessages: turn2.firstRequest.messages,
      poolHit: turn2.poolMetrics.candidateHits > 0,
      sufficientHit: turn2.poolMetrics.sufficientHits > 0,
      backfills: turn2.poolMetrics.backfills,
      injected: turn2.firstRequest.hasBlock,
      ledgerRecords: turn2.ledgerRecords
    }
  };
}

const a = report.arms;
report.checks = {
  I0_no_backend_and_no_block: a.I0.summary.turn2Calls === 0 && !a.I0.summary.firstRequestHasBlock,
  I1_request_has_no_block: !a.I1.summary.firstRequestHasBlock,
  I2_first_request_has_block: a.I2.summary.firstRequestHasBlock && a.I2.summary.turn2Calls === 1,
  I3_pool_hit_avoids_backend: a.I3.summary.poolHit && a.I3.summary.sufficientHit && a.I3.summary.turn2Calls === 0,
  I3_first_request_has_block: a.I3.summary.firstRequestHasBlock
};
report.pass = Object.values(report.checks).every(Boolean);

fs.writeFileSync(path.join(outRoot, "P1_EVALUATION.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.checks, null, 2));
console.log("pass=" + report.pass);

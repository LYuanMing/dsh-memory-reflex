import test from "node:test";
import assert from "node:assert/strict";
import { ActivationPool } from "../../core/activation/pool.mjs";
import { makeFact, makeNeed } from "../helpers.mjs";

function pool(over = {}) {
  return new ActivationPool({
    sessionId: "s-pool",
    config: {
      capacity: { soft: 24, hard: 48, maxBytes: 65536, maxBytesHard: 131072 },
      lanes: { taskReserve: 0.25, localTtlSteps: 2, taskTtlSteps: 8 },
      activation: { lambda: 0.8, weights: { task: 0.3, local: 0.25, entity: 0.2, decision: 0.15, dependency: 0.1 }, knownPenalty: 0.4, redundancyPenalty: 0.25 },
      eviction: { minKeep: 0.15, counterexampleReserve: 2 },
      limits: { perNeed: 8, inFlight: 4, unmerged: 16, tombstones: 4, sessionIndex: 16 },
      ...over
    }
  });
}

const ollama = () => makeFact({
  id: "F-ollama", nativeId: "F001", statement: "Ollama 服务端 timeout=300 秒。",
  entities: ["Ollama", "timeout"], sourceUri: "viking://user/admin/memories/topics/runtime/ollama.md"
});
const com = () => makeFact({
  id: "F-com", nativeId: "F002", statement: "烧录使用串口 COM15。",
  entities: ["COM15"], sourceUri: "viking://user/admin/memories/topics/runtime/device.md"
});

test("an empty pool is legal and a match does not create a Need", () => {
  const p = pool();
  const need = makeNeed({ question: "Ollama timeout 是多少？", entities: ["Ollama"] });
  const before = JSON.stringify(need);
  assert.deepEqual(p.match(need, { step: 1 }), []);
  assert.equal(JSON.stringify(need), before);
  assert.equal(p.stats().size, 0);
});

test("an unbound fact is not cached under a local id", () => {
  const p = pool();
  const fact = makeFact({ sourceUri: undefined, scopeUri: "viking://user/admin/memories/topics/runtime/" });
  assert.equal(p.upsert(fact, { task: 1 }, { step: 1 }), null);
  assert.equal(p.stats().size, 0);
});

test("a relevant candidate is returned without writing Known", () => {
  const p = pool();
  const fact = ollama();
  p.upsert(fact, { task: 0.8, entity: 0.8 }, { step: 1, lane: "task", source: "initial-recall" });
  p.upsert(com(), { task: 0 }, { step: 1, source: "initial-recall" });
  const need = makeNeed({ question: "Ollama 服务端 timeout 多少秒？", entities: ["Ollama"] });
  const hit = p.match(need, { step: 2 });
  assert.equal(hit.length, 1);
  assert.equal(hit[0].fact.statement, fact.statement);
  assert.ok(hit[0].score > 0);
  assert.match(hit[0].fact.id, /F-ollama/);
});

test("a local-lane entry expires while a task-lane entry remains", () => {
  const p = pool();
  p.upsert(ollama(), { task: 1 }, { step: 1, lane: "local" });
  p.upsert(com(), { task: 1 }, { step: 1, lane: "task" });
  assert.equal(p.match(makeNeed({ question: "Ollama timeout 多少？", entities: ["Ollama"] }), { step: 3 }).length, 0);
  assert.equal(p.match(makeNeed({ question: "烧录串口 COM15 是什么？", entities: ["COM15"] }), { step: 3 }).length, 1);
  p.upsert(ollama(), { task: 0 }, { step: 4, lane: "local" });
  assert.equal(p.stats().tombstones, 1);
});

test("eviction keeps activation, not insertion order", () => {
  const p = pool({ capacity: { soft: 2, hard: 2, maxBytes: 65536, maxBytesHard: 131072 } });
  p.upsert(ollama(), { task: 1, entity: 1 }, { step: 1, lane: "task" });
  const weak = makeFact({
    id: "F-weak", nativeId: "F003", statement: "无关的部署说明。",
    entities: ["deploy"], sourceUri: "viking://user/admin/memories/topics/runtime/deploy.md"
  });
  p.upsert(weak, { task: 0 }, { step: 1, lane: "local" });
  p.upsert(com(), { task: 1, entity: 1 }, { step: 1, lane: "task" });
  assert.equal(p.stats().size, 2);
  assert.equal(p.match(makeNeed({ question: "无关的部署说明是什么？", entities: ["deploy"] }), { step: 2 }).length, 0);
});

test("capacity does not evict a pinned entry unless the hard cap is exceeded", () => {
  const p = pool({ capacity: { soft: 1, hard: 3, maxBytes: 65536, maxBytesHard: 131072 } });
  const pinned = { ...ollama(), pinned: true };
  p.upsert(pinned, { task: 0 }, { step: 1, lane: "task" });
  p.upsert(com(), { task: 1 }, { step: 1, lane: "task" });
  assert.equal(p.stats().size, 1);
  assert.equal(p.match(makeNeed({ question: "Ollama timeout 多少？", entities: ["Ollama"] }), { step: 2 }).length, 1);
});

test("the byte bound also evicts entries", () => {
  const p = pool({ capacity: { soft: 10, hard: 10, maxBytes: 1024, maxBytesHard: 1024 } });
  for (let i = 0; i < 4; i++) {
    p.upsert(makeFact({
      id: "F-big-" + i, nativeId: "F10" + i, statement: "长".repeat(400) + i,
      entities: ["big"], sourceUri: "viking://user/admin/memories/topics/runtime/big-" + i + ".md"
    }), { task: 0.2 }, { step: 1, lane: "local" });
  }
  assert.ok(p.stats().bytes <= 1024, "pool bytes must stay under the configured cap");
});

test("the same canonical assertion updated across revisions has one entry", () => {
  const p = pool();
  p.upsert(makeFact({ id: "F-ollama", nativeId: "F001", revision: "r1", statement: "Ollama 服务端 timeout=300 秒。" }), { task: 0.5 }, { step: 1 });
  p.upsert(makeFact({ id: "F-ollama", nativeId: "F001", revision: "r2", statement: "Ollama 服务端 timeout=300 秒。" }), { task: 0.8 }, { step: 2 });
  assert.equal(p.stats().size, 1);
  assert.equal(p.stats().updates, 2);
});

test("two local ids with the same source and statement stay distinct", () => {
  const p = pool();
  p.upsert(makeFact({ id: "F-a", nativeId: "F001", statement: "同一句。" }), { task: 0.5 }, { step: 1 });
  p.upsert(makeFact({ id: "F-b", nativeId: "F002", statement: "同一句。" }), { task: 0.5 }, { step: 1 });
  assert.equal(p.stats().size, 2);
});

test("known or redundant facts receive a lower activation", () => {
  const fresh = pool();
  const known = pool();
  fresh.upsert(ollama(), { task: 0.5 }, { step: 1 });
  known.upsert(ollama(), { task: 0.5, known: 1 }, { step: 1 });
  const a = [...fresh.entries.values()][0].activation;
  const b = [...known.entries.values()][0].activation;
  assert.ok(b < a);
});

test("the task lane floor is enforced before soft capacity evicts durable task entries", () => {
  const p = pool({ capacity: { soft: 3, hard: 6, maxBytes: 65536, maxBytesHard: 131072 }, lanes: { taskReserve: 0.67, localTtlSteps: 2, taskTtlSteps: 8 } });
  p.upsert(ollama(), { task: 1, entity: 1 }, { step: 1, lane: "task" });
  for (let i = 0; i < 4; i++) {
    p.upsert(makeFact({
      id: "F-local-" + i, nativeId: "F20" + i, statement: "局部观察 " + i + "。",
      entities: ["local"], sourceUri: "viking://user/admin/memories/topics/runtime/local-" + i + ".md"
    }), { task: 0, local: 0.2 }, { step: 1, lane: "local" });
  }
  assert.equal(p.stats().size, 3);
  assert.equal(p.stats().lanes.task, 1);
  assert.equal(p.match(makeNeed({ question: "Ollama timeout 多少？", entities: ["Ollama"] }), { step: 2 }).length, 1);
});

test("counterexamples retain a reserve until the hard cap wins", () => {
  const p = pool({
    capacity: { soft: 3, hard: 6, maxBytes: 65536, maxBytesHard: 131072 },
    lanes: { taskReserve: 0.25, localTtlSteps: 2, taskTtlSteps: 8 },
    eviction: { minKeep: 0.15, counterexampleReserve: 1 }
  });
  p.upsert(makeFact({ id: "F-ce", statement: "反例：这条路径失败。", entities: ["CE"], sourceUri: "viking://user/admin/memories/topics/runtime/ce.md" }), { task: 0 }, { step: 1, lane: "local", counterexample: true });
  for (let i = 0; i < 4; i++) {
    p.upsert(makeFact({ id: "F-fill-" + i, statement: "填充事实 " + i + "。", entities: ["fill"], sourceUri: "viking://user/admin/memories/topics/runtime/fill-" + i + ".md" }), { task: 0.1 }, { step: 1, lane: "local" });
  }
  assert.equal(p.stats().size, 3);
  assert.equal(p.stats().counterexamples, 1);
});

test("resetTask clears entries and increments the generation", () => {
  const p = pool();
  p.upsert(ollama(), { task: 1 }, { step: 1, lane: "task" });
  assert.equal(p.resetTask(2, "task_changed"), 1);
  assert.equal(p.stats().size, 0);
  assert.equal(p.stats().generation, 1);
});

test("invalidation removes an entry and clear resets bounded state", () => {
  const p = pool();
  const fact = ollama();
  p.upsert(fact, { task: 1 }, { step: 1 });
  assert.equal(p.invalidate([fact], { step: 2 }), 1);
  assert.equal(p.stats().size, 0);
  assert.equal(p.stats().tombstones, 1);
  p.upsert(fact, { task: 1 }, { step: 3 });
  p.clear();
  assert.deepEqual(p.stats(), {
    sessionId: "s-pool", generation: 0, size: 0, bytes: 0, soft: 24, hard: 48,
    maxBytes: 65536, lanes: { task: 0, local: 0 }, counterexamples: 0, sourceClasses: {},
    tombstones: 0, updates: 0, evictions: 0, matchHits: 0,
    limits: { perNeed: 8, inFlight: 4, unmerged: 16, tombstones: 4, sessionIndex: 16 }
  });
});

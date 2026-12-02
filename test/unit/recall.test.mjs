import test from "node:test";
import assert from "node:assert/strict";
import { RecallScheduler } from "../../core/runtime/recall.mjs";
import { makeConfig } from "../helpers.mjs";

const state = (id) => ({ sessionId: id, nextId: (p) => p + "-" + Math.random() });
const need = (id) => ({ id, question: "q", gap: { type: "definition" }, entities: [] });

test("cancellation aborts in-flight recall and never calls onReady", async () => {
  const config = makeConfig();
  let release;
  const router = {
    recall: ({ signal }) => new Promise((resolve, reject) => {
      if (signal.aborted) { reject(new Error("aborted")); return; }
      signal.addEventListener("abort", () => reject(new Error("aborted")));
      release = () => resolve({ documents: [], route: "B", errors: [], degraded: true });
    })
  };
  const s = new RecallScheduler({ config, router });
  let ready = 0;
  const { promise } = s.schedule({ state: state("s1"), need: need("n1"), mode: "active", onReady: () => ready++ });
  s.cancelAll();
  const out = await promise;
  assert.equal(out.cancelled, true);
  assert.equal(ready, 0);
  release?.();
});

test("async recall times out without calling onReady", async () => {
  const config = makeConfig({ openviking: { timeoutMs: 100 } });
  const router = {
    recall: ({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")));
    })
  };
  const s = new RecallScheduler({ config, router });
  let ready = 0;
  const out = await s.schedule({ state: state("s-timeout"), need: need("n-timeout"), mode: "active", onReady: () => ready++ }).promise;
  assert.equal(out.timeout, true);
  assert.equal(ready, 0);
});

test("a slow optional source is dropped instead of delaying the base result", async () => {
  const config = makeConfig({ openviking: { timeoutMs: 1000 } });
  const kinds = [];
  const router = {
    recall: async () => ({ documents: [{ parsed: { facts: [{ id: "base", statement: "base" }] } }], route: "B", errors: [] })
  };
  const s = new RecallScheduler({ config, router, logger: (kind) => kinds.push(kind) });
  const seen = [];
  const { promise } = s.schedule({
    state: state("s-extra"), need: need("n-extra"), mode: "active",
    extraSources: [() => new Promise((resolve) => setTimeout(() => resolve([{ id: "late" }]), 200))],
    extraBudgetMs: 50,
    onReady: ({ facts }) => seen.push(facts.map((f) => f.id))
  });
  const out = await promise;
  assert.equal(out.ok, true);
  assert.deepEqual(seen, [["base"]]);
  assert.ok(kinds.includes("recall_extra_late"));
  await new Promise((r) => setTimeout(r, 230));
  assert.deepEqual(seen, [["base"]]);
});

test("a slow optional source does not discard a fast sibling source", async () => {
  const config = makeConfig({ openviking: { timeoutMs: 1000 } });
  const kinds = [];
  const router = {
    recall: async () => ({ documents: [{ parsed: { facts: [{ id: "base", statement: "base" }] } }], route: "B", errors: [] })
  };
  const s = new RecallScheduler({ config, router, logger: (kind, payload) => kinds.push({ kind, payload }) });
  const seen = [];
  const { promise } = s.schedule({
    state: state("s-fast"), need: need("n-fast"), mode: "active",
    extraSources: [
      { name: "fact-index", run: async () => [{ id: "fast" }] },
      { name: "fact-api", run: () => new Promise((resolve) => setTimeout(() => resolve([{ id: "late" }]), 200)) }
    ],
    extraBudgetMs: 50,
    onReady: ({ extraFacts }) => seen.push(extraFacts.map((f) => f.id))
  });
  const out = await promise;
  assert.equal(out.ok, true);
  assert.deepEqual(seen, [["fast"]]);
  assert.ok(kinds.some((entry) => entry.kind === "recall_extra_late" && entry.payload.source === "fact-api"));
  await new Promise((r) => setTimeout(r, 230));
  assert.deepEqual(seen, [["fast"]]);
});

test("progressive mode publishes the base result before optional sources arrive", async () => {
  const config = makeConfig({ openviking: { timeoutMs: 1000 } });
  const router = {
    recall: async () => ({ documents: [{ parsed: { facts: [{ id: "base", statement: "base" }] } }], route: "B", errors: [] })
  };
  const s = new RecallScheduler({ config, router });
  const events = [];
  const { promise } = s.schedule({
    state: state("s-progressive"), need: need("n-progressive"), mode: "active",
    progressive: true,
    extraSources: [{ name: "slow", budgetMs: 200, run: () => new Promise((resolve) => setTimeout(() => resolve([{ id: "extra" }]), 60)) }],
    extraBudgetMs: 200,
    onPartial: ({ facts, partial }) => events.push({ phase: "partial", ids: facts.map((f) => f.id), partial, at: Date.now() }),
    onReady: ({ facts, partial }) => events.push({ phase: "ready", ids: facts.map((f) => f.id), partial, at: Date.now() })
  });
  const out = await promise;
  assert.equal(out.ok, true);
  assert.equal(events.length, 3);
  assert.deepEqual(events[0], { phase: "partial", ids: ["base"], partial: true, at: events[0].at });
  assert.deepEqual(events[1], { phase: "partial", ids: ["extra"], partial: true, at: events[1].at });
  assert.equal(events[2].phase, "ready");
  assert.deepEqual(events[2].ids, ["base", "extra"]);
  assert.ok(events[0].at <= events[1].at && events[1].at <= events[2].at);
});

test("cancelSession only cancels matching sessions", async () => {
  const config = makeConfig();
  const router = {
    recall: ({ signal }) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve({ documents: [], route: "B", errors: [], degraded: true }), 30);
      signal.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("aborted")); });
    })
  };
  const s = new RecallScheduler({ config, router });
  const s1 = s.schedule({ state: state("s-cancel-1"), need: need("n1"), mode: "active" });
  const s2 = s.schedule({ state: state("s-cancel-2"), need: need("n2"), mode: "active" });
  s.cancelSession("s-cancel-1");
  const [o1, o2] = await Promise.all([s1.promise, s2.promise]);
  assert.equal(o1.cancelled, true);
  assert.equal(o2.ok, true);
});
test("global concurrency is respected", async () => {
  const config = makeConfig();
  let active = 0;
  let peak = 0;
  const router = {
    recall: async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
      return { documents: [], route: "B", errors: [], degraded: true };
    }
  };
  const s = new RecallScheduler({ config, router, globalConcurrency: 1 });
  await Promise.all([
    s.schedule({ state: state("s1"), need: need("n1"), mode: "active" }).promise,
    s.schedule({ state: state("s1"), need: need("n2"), mode: "active" }).promise
  ]);
  assert.equal(peak, 1);
});

test("a late result after cancellation is discarded, not delivered", async () => {
  const config = makeConfig();
  let release;
  const router = {
    recall: () => new Promise((resolve) => {
      release = () => resolve({ documents: [{ parsed: { facts: [{ id: "late", statement: "late" }] } }], route: "B", errors: [], degraded: false });
    })
  };
  const s = new RecallScheduler({ config, router });
  let ready = 0;
  const { promise } = s.schedule({ state: state("s-late"), need: need("n-late"), mode: "active", onReady: () => ready++ });
  await new Promise((resolve) => setTimeout(resolve, 5));
  s.cancelAll();
  release();
  const out = await promise;
  assert.equal(out.cancelled, true);
  assert.equal(ready, 0);
});

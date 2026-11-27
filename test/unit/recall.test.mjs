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

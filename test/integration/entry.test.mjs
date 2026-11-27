import test from "node:test";
import assert from "node:assert/strict";
import { apply } from "../../index.mjs";
import { makeConfig } from "../helpers.mjs";

function harness(config = {}) {
  const handlers = new Map();
  const ctx = {
    on(name, fn) { handlers.set(name, fn); },
    get() { return null; },
    effect(fn) { fn(); }
  };
  apply(ctx, makeConfig({ mode: "shadow", retrieval: { route: "abstain" }, ...config }));
  return handlers;
}

test("entry preserves a reject decision unchanged", async () => {
  const handlers = harness();
  const decision = { kind: "reject", reason: "host-reject" };
  const out = await handlers.get("agent/pre-step")(
    { agent: { id: "session-reject" }, turn: 1, step: 1, messages: [] },
    async () => decision
  );
  assert.equal(out, decision);
  assert.equal(out.kind, "reject");
});

test("entry returns the next decision when the reflex stage throws", async () => {
  const handlers = harness();
  const decision = { kind: "enter", messages: [] };
  const message = {
    role: "user",
    source: { kind: "user" },
    get content() { throw new Error("probe-content-throw"); }
  };
  const out = await handlers.get("agent/pre-step")(
    { agent: { id: "session-throw" }, turn: 1, step: 1, messages: [message] },
    async () => decision
  );
  assert.equal(out, decision);
  assert.equal(out.messages.length, 0);
});

test("all eight host events are registered exactly once", () => {
  const handlers = harness();
  assert.deepEqual([...handlers.keys()].sort(), [
    "agent/created", "agent/disposed", "agent/pre-step", "agent/turn-stopping",
    "session/event", "tools/post-execute", "tools/pre-execute", "tools/result"
  ]);
});

test("an upstream next() failure propagates instead of being swallowed", async () => {
  const handlers = harness();
  const boom = new Error("upstream-reject");
  await assert.rejects(
    handlers.get("agent/pre-step")({ agent: { id: "s" }, turn: 1, step: 1, messages: [] }, async () => { throw boom; }),
    (error) => error === boom
  );
});

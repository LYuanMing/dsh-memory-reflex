import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { AgentState } from "../../core/state/store.mjs";
import { SessionPersistence } from "../../core/state/persistence.mjs";
import { InjectionLedger } from "../../core/inject/ledger.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

test("snapshot round-trips ledger, seqs and facts; ledger hydrate is idempotent", () => {
  const dir = mkdtempSync("D:/OpenVikingData/_work/test-persist-");
  const p = new SessionPersistence({ dir, ttlSec: 3600 });
  const config = makeConfig({ persistence: { enabled: true, dir } });
  const state = new AgentState("s1", config);
  state.sessionId = "s1";
  state.facts.set("F001", makeFact({ id: "F001" }));
  state.factApiGeneration = "gen-persisted";
  state.injections.set("i1", { id: "i1", needId: "n1", messageId: "m1", seq: 4, tokens: 10, facts: [{ id: "F001" }] });
  state.injectedSeqs.set("m1", 4);
  const ledger = new InjectionLedger();
  ledger.hydrate([{ txnId: "t1", sessionId: "s1", needId: "n1", messageId: "m1", seq: 4, tokens: 10, facts: [] }]);
  const path = p.save(state, ledger);
  assert.ok(path.endsWith(".json"));

  const restored = new AgentState("s1", config);
  const ledger2 = new InjectionLedger();
  assert.equal(p.restore(restored, p.load("s1"), ledger2), true);
  assert.equal(restored.facts.has("F001"), true);
  assert.equal(restored.factApiGeneration, "gen-persisted");
  assert.equal(restored.injectedSeqs.get("m1"), 4);
  assert.equal(ledger2.records.length, 1);
  ledger2.hydrate(ledger2.records);
  assert.equal(ledger2.records.length, 1);
});

test("stale or missing snapshots are ignored", () => {
  const dir = mkdtempSync("D:/OpenVikingData/_work/test-persist-");
  const p = new SessionPersistence({ dir, ttlSec: 60 });
  const state = new AgentState("s2", makeConfig({ persistence: { enabled: true, dir } }));
  state.sessionId = "s2";
  const path = p.save(state);
  const snap = JSON.parse(readFileSync(path, "utf8"));
  snap.savedAt = new Date(Date.now() - 120000).toISOString();
  writeFileSync(path, JSON.stringify(snap));
  assert.equal(p.load("s2"), null, "snapshot older than ttl is ignored");
  assert.equal(p.load("missing"), null);
});

test("an injection snapshot keeps the assertion identity", () => {
  const dir = mkdtempSync("D:/OpenVikingData/_work/test-persist-");
  const persistence = new SessionPersistence({ dir });
  const state = {
    sessionId: "session-persist",
    epoch: 0,
    facts: new Map(),
    injections: new Map([["mem-1", {
      id: "mem-1", needId: "need-1",
      facts: [{ id: "asrt-new", nativeId: "F001", factUid: "fact-new", revision: "asrt-new@1", statement: "Ollama timeout=500 秒。" }]
    }]]),
    injectedSeqs: new Map([["mem-1", 25]])
  };
  persistence.save(state);
  const snapshot = persistence.load("session-persist");
  const fact = snapshot.injections[0].facts[0];
  assert.equal(fact.factUid, "fact-new");
  assert.equal(fact.revision, "asrt-new@1");
});

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionPersistence } from "../../core/state/persistence.mjs";
import { SessionTaskModel } from "../../core/session/task-model.mjs";
import { RollingCandidatePool } from "../../core/session/candidate-pool.mjs";

function fact(id, statement) {
  return { id, nativeId: id, factUid: "uid-" + id, statement, evidenceLevel: "observed", lifecycleStatus: "current", conditions: {}, revision: "r1" };
}

function stateFor(sessionId, config, model, pool) {
  return {
    sessionId, config, taskModel: model, rollingPool: pool, epoch: 3,
    taskSummary: "TSCH timing", taskFrame: null, decisionFrame: null, observations: [],
    recentTools: [], lastError: null, entities: new Set(["TSCH"]), knownTopicUris: new Set(),
    pressureTokens: 0, pressureRatio: 0, factApiGeneration: 2, facts: new Map(), injections: new Map(),
    injectedSeqs: new Map(), compactedRanges: [], taskGeneration: model.taskGeneration,
    predictiveSemanticVersion: 4, compactionEpochs: [{ id: "c1" }], lastCompactionEpoch: { id: "c1" }
  };
}

test("schema 2 persists and restores task model, pool, epoch and provenance", async () => {
  const dir = await mkdtemp(join(tmpdir(), "reflex2-persist-"));
  const config = { reflex2: { enabled: true }, scope: { scopeUri: "viking://user/admin/memories/topics/sparklink-eval/" } };
  const model = new SessionTaskModel({ sessionId: "s1", scopeUri: config.scope.scopeUri });
  model.applyUserMessage("判断 HI2821 是否支持 TSCH 精准定时。");
  model.addSubGoal("检查定时器机制");
  const pool = new RollingCandidatePool({ sessionId: "s1", taskGeneration: model.taskGeneration });
  pool.add(fact("F001", "TSCH requires a 125 us slot boundary"), {
    origin: "historical_session", relevance: 0.7, taskGeneration: model.taskGeneration,
    historicalSources: [{ sessionId: "old-session", topicUri: "viking://user/admin/memories/topics/sparklink-eval/tsch.md", anchor: "sha256:abc" }]
  });
  const p = new SessionPersistence({ dir, ttlSec: 3600 });
  const state = stateFor("s1", config, model, pool);
  state.injections.set("inj-epoch-3", { id: "inj-epoch-3", messageId: "m3", needId: "need-1", facts: [fact("F001", "TSCH requires a 125 us slot boundary")], tokens: 12, contextEpoch: 3, seq: 3 });
  p.save(state);
  const snapshot = p.load("s1");
  assert.equal(snapshot.schemaVersion, 2);
  assert.equal(snapshot.epoch, 3);
  assert.equal(snapshot.reflex2.compactionEpochs[0].id, "c1");
  assert.equal(snapshot.reflex2.lastCompactionEpoch.id, "c1");
  assert.equal(snapshot.reflex2.rollingPool.length, 1);
  assert.equal(snapshot.injections[0].contextEpoch, 3);

  const model2 = new SessionTaskModel({ sessionId: "s1" });
  const pool2 = new RollingCandidatePool({ sessionId: "s1" });
  const restored = stateFor("s1", config, model2, pool2);
  assert.equal(p.restore(restored, snapshot), true);
  assert.match(model2.primaryGoal, /HI2821/);
  assert.equal(model2.subGoals.length, 1);
  assert.equal(restored.taskGeneration, model.taskGeneration);
  assert.equal(restored.epoch, 3);
  assert.equal(restored.compactionEpochs[0].id, "c1");
  assert.equal(restored.lastCompactionEpoch.id, "c1");
  assert.equal(restored.injections.get("inj-epoch-3").contextEpoch, 3);
  assert.equal(restored.reflex2Restored.appendPendingRestored, false);
  const row = pool2.snapshot()[0];
  assert.equal(row.factUid, "uid-F001");
  assert.equal(row.status, "retrieved");
  assert.equal(row.historicalSources[0].sessionId, "old-session");
  assert.equal(row.explicitProtected, false);
  await rm(dir, { recursive: true, force: true });
});

test("schema 1 migrates without inventing task or pool state", async () => {
  const dir = await mkdtemp(join(tmpdir(), "reflex2-persist-v1-"));
  const config = { reflex2: { enabled: true }, scope: { scopeUri: "scope" } };
  const p = new SessionPersistence({ dir, ttlSec: 3600 });
  const state = stateFor("s1", config, new SessionTaskModel({ sessionId: "s1" }), new RollingCandidatePool({ sessionId: "s1" }));
  p.save(state);
  const snapshot = p.load("s1");
  snapshot.schemaVersion = 1;
  delete snapshot.reflex2;
  const model = new SessionTaskModel({ sessionId: "s1" });
  const pool = new RollingCandidatePool({ sessionId: "s1" });
  const restored = stateFor("s1", config, model, pool);
  assert.equal(p.restore(restored, snapshot), true);
  assert.equal(restored.reflex2Restored, undefined);
  assert.equal(pool.stats().size, 0);
  await rm(dir, { recursive: true, force: true });
});

test("a corrupt snapshot is rejected and a scope mismatch is not restored", async () => {
  const dir = await mkdtemp(join(tmpdir(), "reflex2-persist-bad-"));
  const config = { reflex2: { enabled: true }, scope: { scopeUri: "scope-a" } };
  const model = new SessionTaskModel({ sessionId: "s1" });
  const pool = new RollingCandidatePool({ sessionId: "s1" });
  const p = new SessionPersistence({ dir, ttlSec: 3600 });
  p.save(stateFor("s1", config, model, pool));
  const target = p.save(stateFor("s1", config, model, pool));
  await writeFile(target, "{broken");
  assert.equal(p.load("s1"), null);
  p.save(stateFor("s1", config, model, pool));
  const snapshot = p.load("s1");
  const other = stateFor("s1", { reflex2: { enabled: true }, scope: { scopeUri: "scope-b" } }, new SessionTaskModel({ sessionId: "s1" }), new RollingCandidatePool({ sessionId: "s1" }));
  assert.equal(p.restore(other, snapshot), false);
  await rm(dir, { recursive: true, force: true });
});

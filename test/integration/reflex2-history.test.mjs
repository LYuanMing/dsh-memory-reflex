import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryReflexApp } from "../../core/runtime/app.mjs";
import { makeConfig } from "../helpers.mjs";

const agent = { id: "session-history" };
const msg = (text) => ({ id: "m-" + Math.random(), role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });

async function archiveFixture() {
  const root = await mkdtemp(join(tmpdir(), "reflex2-history-app-"));
  const sessions = join(root, "sessions");
  const session = join(sessions, "dsh-session-history");
  await mkdir(join(session, "history", "archive_001"), { recursive: true });
  await writeFile(join(session, ".meta.json"), JSON.stringify({ session_id: "dsh-session-history", created_by_user_id: "admin", updated_at: "2026-12-01T00:00:00.000Z" }));
  await writeFile(join(session, ".recall_log.json"), JSON.stringify({ version: 1, entries: { "viking://user/admin/memories/topics/test-project/tsch.md": { turn: 1 } } }));
  await writeFile(join(session, "history", "archive_001", "memory_diff.json"), JSON.stringify({ operations: { updates: [{ uri: "viking://user/admin/memories/topics/test-project/tsch.md" }] } }));
  const topics = join(root, "topics");
  await mkdir(join(topics, "test-project"), { recursive: true });
  await writeFile(join(topics, "test-project", "tsch.md"), [
    "# TSCH timing",
    "Schema-Version: topic-v1",
    "Project: test-project",
    "",
    "- F001 [观察；用户报告，未独立核验] TSCH precise timing requires a 125 us slot boundary and a stable RF driver.",
    "- F002 [观察；用户报告，未独立核验] The board is powered from a 3.3 V rail."
  ].join("\n"));
  return { root, sessions, topics };
}

test("app associates a verified historical session into the unified pool and re-evaluates it on a new task", async () => {
  const fx = await archiveFixture();
  const app = new MemoryReflexApp({ get: () => null }, makeConfig({
    reflex2: {
      enabled: true,
      historical: { enabled: true, root: fx.sessions, user: "admin", topicRoot: fx.topics, maxSessions: 8, topSessions: 2, minScore: 0.1 }
    },
    initialRecall: { enabled: false }
  }), { router: { recall: async () => ({ route: "abstain", items: [], documents: [], errors: [], degraded: false }) } });
  await app.onAgentCreated(agent, "startup");
  const user = msg("判断 TSCH 精准定时是否可行，结合射频驱动和实验记录。");
  await app.onPreStep({ agent, turn: 1, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
  const state = app.store.get("session-history");
  assert.equal(state.historicalAssociation.status, "ready");
  assert.equal(state.historicalAssociation.sessions[0].sessionId, "dsh-session-history");
  const historical = state.rollingPool.snapshot().filter((row) => row.origin === "historical_session");
  assert.ok(historical.length >= 1);
  assert.equal(historical[0].historicalSources[0].sessionId, "dsh-session-history");
  assert.match(historical[0].statement, /125 us/);

  const beforeGeneration = state.taskModel.taskGeneration;
  const switchMessage = msg("另外还有一个完全无关的税务申报问题，帮我看看材料。");
  await app.onPreStep({ agent, turn: 2, step: 2, messages: [switchMessage] }, { kind: "enter", messages: [switchMessage] });
  const after = app.store.get("session-history");
  assert.ok(after.taskModel.taskGeneration > beforeGeneration);
  const historicalAfter = after.rollingPool.snapshot().filter((row) => row.origin === "historical_session");
  assert.equal(historicalAfter.filter((row) => row.status !== "expired").length, 0, "irrelevant historical candidates are expired, not silently served");
  assert.ok(historicalAfter.every((row) => row.taskGeneration === after.taskModel.taskGeneration), "history is retained for audit");
  assert.equal(after.historicalAssociation?.taskGeneration, after.taskModel.taskGeneration);
  await rm(fx.root, { recursive: true, force: true });
});

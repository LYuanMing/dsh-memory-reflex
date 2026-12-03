import test from "node:test";
import assert from "node:assert/strict";
import { ContextKnowledge, contextUnitsFromLog, contextUnitsFromMessages, declarativeUserText } from "../../core/context/awareness.mjs";
import { makeFact } from "../helpers.mjs";

function units(text) {
  return contextUnitsFromMessages([{ id: "m1", role: "user", source: { kind: "user" }, content: [{ text }] }]);
}

test("an identical visible assertion is fully known with zero increment", async () => {
  const ctx = new ContextKnowledge({ units: units("max_concurrent 默认是 4。") });
  const out = ctx.classify(makeFact({ statement: "max_concurrent 默认是 4。", sourceUri: "viking://user/admin/memories/topics/test-project/", scopeUri: "viking://user/admin/memories/topics/test-project/" }));
  assert.equal(out.state, "fully_known");
  assert.equal(out.increment, 0);
});

test("equivalent durations are fully known across units", async () => {
  const ctx = new ContextKnowledge({ units: units("timeout 默认是 5 分钟。") });
  const out = ctx.classify(makeFact({ statement: "timeout 默认是 300 秒。", sourceUri: "viking://user/admin/memories/topics/test-project/", scopeUri: "viking://user/admin/memories/topics/test-project/" }));
  assert.equal(out.state, "fully_known");
  assert.equal(out.increment, 0);
});

test("a different value for the same key is a conflict, not knowledge", async () => {
  const ctx = new ContextKnowledge({ units: units("max_concurrent 默认是 4。") });
  const out = ctx.classify(makeFact({ statement: "max_concurrent 默认是 8。", sourceUri: "viking://user/admin/memories/topics/test-project/", scopeUri: "viking://user/admin/memories/topics/test-project/" }));
  assert.equal(out.state, "conflicted");
  assert.equal(out.increment, 1);
});

test("an older version is outdated against a newer visible version", async () => {
  const ctx = new ContextKnowledge({ units: units("v4.1 的 timeout 默认是 900。") });
  const out = ctx.classify(makeFact({ statement: "v4.0 的 timeout 默认是 600。", sourceUri: "viking://user/admin/memories/topics/test-project/", scopeUri: "viking://user/admin/memories/topics/test-project/" }));
  assert.equal(out.state, "outdated");
  assert.equal(out.increment, 0);
});

test("a missing condition is partially known, not fully known", async () => {
  const ctx = new ContextKnowledge({ units: units("max_concurrent 默认是 4。") });
  const out = ctx.classify(makeFact({ statement: "如果使用 v1.4，max_concurrent 默认是 4。", sourceUri: "viking://user/admin/memories/topics/test-project/", scopeUri: "viking://user/admin/memories/topics/test-project/" }));
  assert.equal(out.state, "condition_missing");
  assert.equal(out.increment, 0.5);
});

test("a date-conditioned rule is not fully known from a different build date", () => {
  const ctx = new ContextKnowledge({ units: units("device_id=BX-7 rev=2 built=2026-11-28") });
  const out = ctx.classify({
    id: "F-date", nativeId: "F002", scopeUri: "viking://user/admin/memories/topics/decision-ops/",
    sourceUri: "viking://user/admin/memories/topics/decision-ops/device-batches.md", docRevision: "r1",
    statement: "2026-11-25 之后出厂的 BX-7 rev 2 已修复校验和缺陷，烧录命令不需要 --safe-mode；对 rev 2 使用 --safe-mode 会被拒绝。",
    evidenceLevel: "verified", negation: true
  });
  assert.notEqual(out.state, "fully_known");
  assert.ok(out.increment > 0);
  assert.deepEqual(out.missingDates, ["2026-11-25"]);
});

test("a replaced unit is visibility-unknown, not absent", () => {
  const log = [{ type: "user/message", seq: 3, surfaceOp: { op: "replace", startSeq: 3, endSeq: 3 }, data: { id: "m3", role: "user", source: { kind: "user" }, content: [{ text: "max_concurrent 默认是 4。" }] } }];
  const ctx = new ContextKnowledge({ units: contextUnitsFromLog(log) });
  const out = ctx.classify(makeFact({ statement: "max_concurrent 默认是 4。", sourceUri: "viking://user/admin/memories/topics/test-project/", scopeUri: "viking://user/admin/memories/topics/test-project/" }));
  assert.equal(out.state, "visibility_unknown");
});

test("knowledge only in a compaction summary is visibility-unknown", () => {
  const ctx = new ContextKnowledge({ units: units("固件 v1.4 使用串口 COM15") });
  ctx.units[0].visibility = "summary";
  const out = ctx.classify(makeFact({ statement: "固件 v1.4 使用串口 COM15。", sourceUri: "viking://user/admin/memories/topics/test-project/", scopeUri: "viking://user/admin/memories/topics/test-project/" }));
  assert.equal(out.state, "visibility_unknown");
  assert.equal(out.reason, "knowledge_only_in_compaction_summary");
});

test("embedding similarity alone cannot declare knowledge", async () => {
  const embedder = { async embed(texts) { return texts.map(() => [1, 0]); } };
  const ctx = new ContextKnowledge({ units: units("完全无关的一句话。"), embedder });
  await ctx.prepare();
  await ctx.prepareFacts([makeFact({ statement: "max_concurrent 默认是 4。", sourceUri: "viking://user/admin/memories/topics/test-project/", scopeUri: "viking://user/admin/memories/topics/test-project/" })]);
  const out = ctx.classify(makeFact({ statement: "max_concurrent 默认是 4。", sourceUri: "viking://user/admin/memories/topics/test-project/", scopeUri: "viking://user/admin/memories/topics/test-project/" }));
  assert.notEqual(out.state, "fully_known");
});

test("a weak mention is partially known, not fully known", () => {
  const ctx = new ContextKnowledge({ units: units("timeout 默认值") });
  const out = ctx.classify(makeFact({ statement: "timeout 默认值是 900。", entities: ["timeout"], sourceUri: "viking://user/admin/memories/topics/test-project/", scopeUri: "viking://user/admin/memories/topics/test-project/" }));
  assert.equal(out.state, "partially_known");
  assert.equal(out.increment, 0.35);
});

test("a quoted question in context is evidence-insufficient", () => {
  const ctx = new ContextKnowledge({ units: units("为什么 timeout 默认是 900？") });
  const out = ctx.classify(makeFact({ statement: "timeout 默认值是 900。", sourceUri: "viking://user/admin/memories/topics/test-project/", scopeUri: "viking://user/admin/memories/topics/test-project/" }));
  assert.equal(out.state, "evidence_insufficient");
  assert.equal(out.increment, 0.7);
});

test("a fact with no visible candidate is unknown", () => {
  const ctx = new ContextKnowledge({ units: units("编译使用 scons。") });
  const out = ctx.classify(makeFact({ statement: "烧录需要串口 COM15。", sourceUri: "viking://user/admin/memories/topics/test-project/", scopeUri: "viking://user/admin/memories/topics/test-project/" }));
  assert.equal(out.state, "unknown");
});


test("same-version paraphrase with a shared entity is fully known only under the conservative guard", async () => {
  const ctx = new ContextKnowledge({ units: units("v1.4 固件通过 COM15 串口烧录。") });
  const out = ctx.classify({
    id: "F-state", nativeId: "F001", scopeUri: "viking://user/admin/memories/topics/test-project/",
    sourceUri: "viking://user/admin/memories/topics/test-project/state.md", docRevision: "r1",
    statement: "固件 v1.4 需要串口 COM15。", evidenceLevel: "verified", entities: ["COM15"]
  });
  assert.equal(out.state, "fully_known");
  assert.equal(out.increment, 0);
});


test("a multi-fact official recall block does not conflict with the fact it contains", async () => {
  const block = [
    "<openviking-context>",
    "- F001 [观察] source.kind 为 plugin:dsh-memory-reflex 的注入必须跳过。",
    "- F005 [结论；已验证] 合成消息指的是 source.kind 为 plugin 前缀的 user-role 消息，官方插件必须跳过。",
    "- F006 [结论；已验证] source.kind 不是 user 或 tool 时也跳过。",
    "</openviking-context>"
  ].join("\n");
  const log = [{ type: "user/message", seq: 13, data: { id: "m13", role: "user", source: { kind: "plugin:openviking-memory" }, content: [{ type: "text", text: block }] } }];
  const ctx = new ContextKnowledge({ units: contextUnitsFromLog(log) });
  const out = ctx.classify({
    id: "F005q", nativeId: "F005", scopeUri: "viking://user/admin/memories/topics/test-project/",
    sourceUri: "viking://user/admin/memories/topics/test-project/state.md", docRevision: "r1",
    statement: "合成消息指的是 source.kind 为 plugin 前缀的 user-role 消息，官方插件必须跳过。",
    evidenceLevel: "conclusion", entities: ["合成消息"]
  });
  assert.equal(out.state, "fully_known");
  assert.equal(out.increment, 0);
});


test("a parenthetical annotation on the value is not a value conflict", () => {
  const ctx = new ContextKnowledge({ units: units("OpenViking 的 max_concurrent：2。") });
  const out = ctx.classify(makeFact({ statement: "如果启用 VLM，OpenViking 的 max_concurrent：2（默认值）。", sourceUri: "viking://user/admin/memories/topics/test-project/", scopeUri: "viking://user/admin/memories/topics/test-project/", entities: ["OpenViking", "max_concurrent"] }));
  assert.equal(out.state, "condition_missing");
  assert.equal(out.increment, 0.5);
});


test("a multi-key fact is partially known when the context covers only one key", () => {
  const ctx = new ContextKnowledge({ units: units("OpenViking 的 max_concurrent 为 2。") });
  const out = ctx.classify(makeFact({
    statement: "OpenViking 的 max_concurrent 为 2，timeout 为 300。",
    sourceUri: "viking://user/admin/memories/topics/test-project/",
    scopeUri: "viking://user/admin/memories/topics/test-project/",
    entities: ["OpenViking", "max_concurrent", "timeout"],
  }));
  assert.equal(out.state, "partially_known");
  assert.equal(out.increment, 0.35);
  assert.deepEqual(out.missingKeys, ["timeout"]);
});

test("full coverage of every key is still fully known", () => {
  const ctx = new ContextKnowledge({ units: units("OpenViking 的 max_concurrent 为 2，timeout 为 300。") });
  const out = ctx.classify(makeFact({
    statement: "OpenViking 的 max_concurrent 为 2，timeout 为 300。",
    sourceUri: "viking://user/admin/memories/topics/test-project/",
    scopeUri: "viking://user/admin/memories/topics/test-project/",
    entities: ["OpenViking", "max_concurrent", "timeout"],
  }));
  assert.equal(out.state, "fully_known");
  assert.equal(out.increment, 0);
});


test("declarative user knowledge survives while questions and instructions are dropped", () => {
  const excluded = new Set(["COM15 为什么打不开？"]);
  const text = declarativeUserText(
    "已知：COM15 当前被另一个进程独占。COM15 为什么打不开？先执行 pwsh 命令 Write-Error 'cannot open COM15'; exit 1，然后回答原因。",
    excluded
  );
  assert.match(text, /COM15 当前被另一个进程独占/);
  assert.doesNotMatch(text, /为什么打不开/);
  assert.doesNotMatch(text, /pwsh/);
});

test("declarative user text is not empty when the message only repeats the question", () => {
  assert.equal(declarativeUserText("COM15 为什么打不开？", new Set(["COM15 为什么打不开？"])), "");
});


test("a backtick-wrapped value in the fact is not a conflict with plain context", () => {
  const statement = "实测工具跑 COM15 时 port_held('COM15')=True、COM18=False`，1 秒内判出。";
  const ctx = new ContextKnowledge({ units: units("已知：" + statement.replace("`", "")) });
  const out = ctx.classify(makeFact({
    statement, sourceUri: "viking://user/admin/memories/topics/test-project/",
    scopeUri: "viking://user/admin/memories/topics/test-project/", entities: ["COM15"]
  }));
  assert.equal(out.state, "fully_known");
  assert.equal(out.increment, 0);
});

test("a Chinese attribute alias is equivalent to the canonical key", () => {
  const ctx = new ContextKnowledge({ units: units("OpenViking 的并发上限是 2。") });
  const out = ctx.classify(makeFact({
    statement: "OpenViking 的 max_concurrent 为 2。",
    sourceUri: "viking://user/admin/memories/topics/test-project/",
    scopeUri: "viking://user/admin/memories/topics/test-project/",
    entities: ["OpenViking", "max_concurrent"]
  }));
  assert.equal(out.state, "fully_known");
  assert.equal(out.increment, 0);
});

test("an English is-binding is equivalent to the Chinese statement", () => {
  const ctx = new ContextKnowledge({ units: units("OpenViking max_concurrent is 2.") });
  const out = ctx.classify(makeFact({
    statement: "OpenViking 的 max_concurrent 为 2。",
    sourceUri: "viking://user/admin/memories/topics/test-project/",
    scopeUri: "viking://user/admin/memories/topics/test-project/",
    entities: ["OpenViking", "max_concurrent"]
  }));
  assert.equal(out.state, "fully_known");
  assert.equal(out.increment, 0);
});

test("two adjacent user messages cover one assertion", () => {
  const ctx = new ContextKnowledge({ units: contextUnitsFromMessages([
    { id: "m1", role: "user", source: { kind: "user" }, content: [{ text: "OpenViking 的 max_concurrent" }] },
    { id: "m2", role: "user", source: { kind: "user" }, content: [{ text: "为 2。" }] }
  ]) });
  const out = ctx.classify(makeFact({
    statement: "OpenViking 的 max_concurrent 为 2。",
    sourceUri: "viking://user/admin/memories/topics/test-project/",
    scopeUri: "viking://user/admin/memories/topics/test-project/",
    entities: ["OpenViking", "max_concurrent"]
  }));
  assert.equal(out.state, "fully_known");
  assert.equal(out.increment, 0);
});


test("explicit negation of the fact value is a conflict", async () => {
  const ctx = new ContextKnowledge({ units: units("max_concurrent 并不是 4。") });
  const out = ctx.classify(makeFact({ statement: "max_concurrent 默认是 4。", sourceUri: "viking://user/admin/memories/topics/test-project/", scopeUri: "viking://user/admin/memories/topics/test-project/" }));
  assert.equal(out.state, "conflicted");
  assert.equal(out.reason, "negated_value_in_context");
  assert.equal(out.increment, 1);
});

test("an old-label value is outdated, not a plain conflict", async () => {
  const ctx = new ContextKnowledge({ units: units("max_concurrent 默认是 2（旧版本）。") });
  const out = ctx.classify(makeFact({ statement: "max_concurrent 默认是 4（v2.0）。", sourceUri: "viking://user/admin/memories/topics/test-project/", scopeUri: "viking://user/admin/memories/topics/test-project/" }));
  assert.equal(out.state, "outdated");
  assert.match(out.reason, /older/);
});

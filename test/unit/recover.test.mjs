import { test } from "node:test";
import assert from "node:assert/strict";
import { recoverSurfaceInjections, textOfMessage, REFLEX_SOURCE_KIND } from "../../core/state/recover.mjs";
import { AgentState } from "../../core/state/store.mjs";

function block(needId, nativeId, statement) {
  return '<memory-reflex epoch="0">\n<need id="' + needId + '" kind="knowledge" gap="definition">\n- [' + nativeId + '｜结论] ' + statement + '\n  来源：viking://user/admin/memories/topics/openviking/x.md\n</need>\n</memory-reflex>';
}

test("recovers a plugin block from the session log", () => {
  const state = new AgentState("session-r");
  const log = [
    { type: "user/message", seq: 4, surfaceOp: "append", data: { id: "m1", role: "user", source: { kind: "user" }, content: [{ type: "text", text: "hi" }] } },
    { type: "user/message", seq: 12, surfaceOp: "append", data: { id: "reflex-a", role: "user", source: { kind: REFLEX_SOURCE_KIND }, content: [{ type: "text", text: block("need-1", "F005", "合成消息必须跳过。") }] } }
  ];
  const recovered = recoverSurfaceInjections(state, log);
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].seq, 12);
  assert.equal(recovered[0].needId, "need-1");
  assert.deepEqual(recovered[0].facts.map((f) => f.nativeId), ["F005"]);
  assert.ok(recovered[0].tokens > 0);
  assert.equal(state.injectedSeqs.get("reflex-a"), 12);
});

test("ignores other sources, replaced blocks and repeated passes", () => {
  const state = new AgentState("session-r2");
  const log = [
    { type: "user/message", seq: 3, surfaceOp: "append", data: { id: "ov", role: "user", source: { kind: "plugin:openviking-memory" }, content: [{ type: "text", text: block("n", "F001", "x") }] } },
    { type: "user/message", seq: 9, surfaceOp: { op: "replace", startSeq: 5, endSeq: 9 }, data: { id: "reflex-b", role: "user", source: { kind: REFLEX_SOURCE_KIND }, content: [{ type: "text", text: block("n2", "F002", "y") }] } }
  ];
  assert.equal(recoverSurfaceInjections(state, log).length, 0);
  const log2 = [{ type: "user/message", seq: 11, surfaceOp: "append", data: { id: "reflex-c", role: "user", source: { kind: REFLEX_SOURCE_KIND }, content: [{ type: "text", text: block("n3", "F003", "z") }] } }];
  assert.equal(recoverSurfaceInjections(state, log2).length, 1);
  assert.equal(recoverSurfaceInjections(state, log2).length, 0, "second pass must not duplicate the record");
  assert.equal(state.injections.size, 1);
});

test("textOfMessage joins content parts", () => {
  assert.equal(textOfMessage({ content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] }), "ab");
  assert.equal(textOfMessage({ content: "plain" }), "plain");
});

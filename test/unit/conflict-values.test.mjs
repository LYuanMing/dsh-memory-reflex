import test from "node:test";
import assert from "node:assert/strict";
import { crossCandidateConflicts } from "../../core/select/conflict.mjs";

const fact = (id, statement, extra = {}) => ({ id, nativeId: extra.nativeId, statement, ...extra });

test("reports a same-attribute conflict against another grounded candidate", () => {
  const chosen = [fact("a", "Ollama 服务端 timeout=100 秒。", { nativeId: "F001" })];
  const covered = [...chosen, fact("b", "另一文档 timeout=207 秒。", { nativeId: "F002" })];
  const out = crossCandidateConflicts({ chosen, covered, attributeHints: ["timeout"] });
  assert.equal(out.length, 1);
  assert.equal(out[0].attribute, "timeout");
  assert.equal(out[0].chosenValue, "100");
  assert.equal(out[0].otherValue, "207");
  assert.equal(out[0].otherId, "F002");
});

test("ignores attributes the question did not ask about and equal numeric values", () => {
  const chosen = [fact("a", "max_concurrent=2，timeout=100。")];
  const covered = [...chosen,
    fact("b", "max_concurrent=9。"),
    fact("c", "timeout=100.0。")];
  const out = crossCandidateConflicts({ chosen, covered, attributeHints: ["timeout"] });
  assert.deepEqual(out, []);
});

test("does not report a candidate the model already knows", () => {
  const chosen = [fact("a", "timeout=100。")];
  const other = fact("b", "timeout=207。");
  const out = crossCandidateConflicts({
    chosen, covered: [...chosen, other], attributeHints: ["timeout"],
    isKnown: (f) => f.id === "b"
  });
  assert.deepEqual(out, []);
});

test("a change record does not create a false current conflict", () => {
  const chosen = [fact("F_CURRENT", "当前 max_tokens=16384。")];
  const covered = [...chosen, fact("F_CHANGE", "初始 max_tokens: 4096 导致截断，提高到 16384 后恢复。")];
  assert.deepEqual(crossCandidateConflicts({ chosen, covered, attributeHints: ["max_tokens"] }), []);
});

test("different explicit owners do not create a value conflict", () => {
  const chosen = [fact("F_OLLAMA", "Ollama 服务端 timeout=300 秒。")];
  const covered = [...chosen, fact("F_VLM", "vlm 服务端 timeout=900 秒。")];
  assert.deepEqual(crossCandidateConflicts({ chosen, covered, attributeHints: ["timeout"] }), []);
});

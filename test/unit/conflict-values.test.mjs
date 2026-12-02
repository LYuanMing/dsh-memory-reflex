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

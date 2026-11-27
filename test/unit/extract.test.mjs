import test from "node:test";
import assert from "node:assert/strict";
import { extractMarkedFacts } from "../../core/facts/extract.mjs";

test("extracts a marked fact with span and stable identity", () => {
  const text = "工具输出：\n事实：固件 v1.4 需要串口 COM15。\n";
  const [f] = extractMarkedFacts({ text, uri: "tool://x", docRevision: "c1", scopeUri: "viking://user/admin/memories/topics/x/" });
  assert.ok(f);
  assert.equal(f.native, false);
  assert.equal(f.evidenceStatus, "unverified");
  assert.deepEqual(f.span, { start: text.indexOf("固件"), end: text.indexOf("固件") + "固件 v1.4 需要串口 COM15。".length });
});

test("drops an unmarked line and keeps uncertainty", () => {
  assert.equal(extractMarkedFacts({ text: "固件 v1.4 需要串口 COM15。", uri: "u", docRevision: "d", scopeUri: "s" }).length, 0);
  const [f] = extractMarkedFacts({ text: "事实：尚未验证 v1.4 需要 COM15。", uri: "u", docRevision: "d", scopeUri: "s" });
  assert.equal(f.hedge, true);
});

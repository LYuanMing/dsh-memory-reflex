import test from "node:test";
import assert from "node:assert/strict";
import { conflictsWithInjected, isInvestigativeTask, novelEntities, technicalEntities } from "../../core/need/signals.mjs";

test("technical entities keep identifiers and drop filenames/generic words", () => {
  const e = technicalEntities("目前 OpenViking 自定义话题记忆架构有哪些已知限制？");
  assert.ok(e.includes("OpenViking"));
  assert.ok(e.includes("自定义话题记忆架构"));
  assert.ok(!e.some((x) => x.includes("有哪些")));
  assert.deepEqual(novelEntities({ text: "captureToolMaxChars 默认值", known: new Set(["captureToolMaxChars"]) }), []);
  assert.deepEqual(novelEntities({ text: "newWidgetAPI 和 newWidgetAPI", known: new Set() }), ["newWidgetAPI"]);
});

test("conflicts detect polarity and numeric value changes only for the same subject", () => {
  const fact = { id: "F1", revision: "r1", nativeId: "F001", statement: "captureToolMaxChars 默认值是 1000000。", entities: ["captureToolMaxChars"] };
  const rec = { facts: [fact] };
  assert.equal(conflictsWithInjected({ text: "captureToolMaxChars 默认值是 2000000。", entities: ["captureToolMaxChars"], injections: [rec] })[0].reason, "value");
  assert.equal(conflictsWithInjected({ text: "captureToolMaxChars 不需要设置。", entities: ["captureToolMaxChars"], injections: [rec] })[0].reason, "polarity");
  assert.equal(conflictsWithInjected({ text: "COM15 打不开。", entities: ["COM15"], injections: [rec] }).length, 0);
});

test("investigative context is explicit", () => {
  assert.equal(isInvestigativeTask("分析为什么 Phase 5.9.3 失败"), true);
  assert.equal(isInvestigativeTask("执行 echo ok"), false);
});

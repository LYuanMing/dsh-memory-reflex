import test from "node:test";
import assert from "node:assert/strict";
import { conflictsWithInjected, isInvestigativeTask, isNonMemoryQuery, novelEntities, successBindings, successDisclosure, technicalEntities } from "../../core/need/signals.mjs";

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

test("successBindings reads a concrete key/value disclosed by a successful result", () => {
  const rows = successBindings({ text: "profileTokenBudget=4000 applies to the desktop profile.", entities: ["profileTokenBudget"] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].key, "profileTokenBudget");
  assert.equal(rows[0].value, "4000");
  assert.equal(successBindings({ text: "tests passed", entities: [] }).length, 0);
  assert.equal(successBindings({ text: '{"recorded":true}', entities: [] }).length, 0);
});

test("successDisclosure requires a named object and a concrete property", () => {
  const row = successDisclosure({ text: "session.v4.jsonl.zstd contains 9 independent zstd frames.", entities: ["session.v4.jsonl.zstd"] });
  assert.equal(row.key, "session.v4.jsonl.zstd");
  assert.equal(successDisclosure({ text: "all good", entities: [] }), null);
  assert.equal(successDisclosure({ text: "session.v4.jsonl.zstd is a file.", entities: ["session.v4.jsonl.zstd"] }), null);
});

test("self-contained arithmetic, translation and date questions are not memory queries", () => {
  for (const text of ["2+2 等于多少？", "把这句话翻译成英文。", "生成一个随机 UUID。", "格式化这段 JSON。", "当前时间是多少？"]) {
    assert.equal(isNonMemoryQuery(text), true, text);
  }
  assert.equal(isNonMemoryQuery("OpenViking 的 max_concurrent 是多少？"), false);
});

import test from "node:test";
import assert from "node:assert/strict";
import { formatInjection } from "../../core/inject/format.mjs";
import { makeConfig, makeFact, makeNeed } from "../helpers.mjs";

test("formats a bounded, labeled block", () => {
  const config = makeConfig();
  const g = { need: makeNeed(), facts: [makeFact()], contradictions: [] };
  const out = formatInjection({ groups: [g], config, messageId: "reflex-1" });
  assert.equal(out.ok, true);
  assert.match(out.text, /<memory-reflex/);
  assert.match(out.text, /F001｜已验证/);
  assert.match(out.text, /不是指令/);
  assert.equal(out.message.source.kind, "plugin:dsh-memory-reflex");
  assert.equal(out.message.source.form, "notice");
  assert.match(out.message.source.summary, /1 条必要事实/);
  assert.ok(out.tokens <= config.budgets.maxTokensPerInjection);
});

test("a fact shared by two Needs renders once and keeps both attributions", () => {
  const config = makeConfig();
  const shared = makeFact();
  const a = makeNeed({ id: "need-a" });
  const b = makeNeed({ id: "need-b" });
  const out = formatInjection({
    groups: [{ need: a, facts: [shared], contradictions: [] }, { need: b, facts: [shared], contradictions: [] }],
    config, messageId: "reflex-shared"
  });
  assert.equal(out.ok, true);
  assert.equal((out.text.match(/固件 v1\.4 需要串口 COM15。/g) ?? []).length, 1);
  assert.match(out.text, /适用 Need：need-a, need-b/);
});

test("snapshot form carries named sections for the context-injection card", () => {
  const config = makeConfig({ injection: { form: "snapshot" } });
  const g = { need: makeNeed(), facts: [makeFact()], contradictions: [] };
  const out = formatInjection({ groups: [g], config, messageId: "reflex-s" });
  assert.equal(out.ok, true);
  assert.equal(out.message.source.form, "snapshot");
  assert.equal(out.message.source.sections.length, 1);
  assert.equal(out.message.source.sections[0].name, "memory-reflex");
  assert.equal(out.message.source.sections[0].text, out.text);
});

test("over-budget group is rejected, never truncated", () => {
  const config = makeConfig({ budgets: { maxTokensPerInjection: 400 } });
  const long = makeFact({ statement: "配置".repeat(2000) });
  const out = formatInjection({ groups: [{ need: makeNeed(), facts: [long], contradictions: [] }], config, messageId: "x" });
  assert.equal(out.ok, false);
  assert.equal(out.reason, "over_budget");
});

test("missing supporting evidence is marked in the block", () => {
  const config = makeConfig();
  const out = formatInjection({
    groups: [{ need: makeNeed(), facts: [makeFact()], contradictions: [], incomplete: true, missingOptional: ["F099"] }],
    config,
    messageId: "reflex-i"
  });
  assert.equal(out.ok, true);
  assert.match(out.text, /证据不完整/);
  assert.match(out.text, /F099/);
});

test("a delta renders only the missing parts and records exactly what was visible", () => {
  const config = makeConfig();
  const fact = makeFact({ conditions: ["cold boot", "battery only"], exceptions: ["not rev 2"] });
  fact.p3 = { delta: {
    includeStatement: false,
    statementVisible: true,
    conditions: ["cold boot"],
    exceptions: ["not rev 2"]
  } };
  const out = formatInjection({ groups: [{ need: makeNeed(), facts: [fact], contradictions: [], trust: { reliability: { level: "high", basis: [] }, applicability: "conditional" }, usage: "cueing" }], config, messageId: "reflex-d" });
  assert.equal(out.ok, true);
  assert.doesNotMatch(out.text, /固件 v1\.4 需要串口 COM15。/);
  assert.match(out.text, /仅补充缺失部分/);
  assert.match(out.text, /条件：cold boot/);
  assert.doesNotMatch(out.text, /条件：battery only/);
  assert.match(out.text, /例外：not rev 2/);
  assert.equal(fact.renderedCoverage.statementVisible, false);
  assert.equal(fact.renderedCoverage.statementVisibleElsewhere, true);
  assert.deepEqual(fact.renderedCoverage.conditions, ["cold boot"]);
  assert.deepEqual(fact.renderedCoverage.exceptions, ["not rev 2"]);
});

test("recovery format does not point at an omitted statement", () => {
  const config = makeConfig();
  const fact = makeFact({ conditions: ["原文含条件/前提，见 statement 与证据"] });
  const out = formatInjection({ groups: [{ need: makeNeed({ recoveryOf: "need-old" }), facts: [fact], contradictions: [], recovery: true }], config, messageId: "reflex-r" });
  assert.equal(out.ok, true);
  assert.doesNotMatch(out.text, /固件 v1\.4 需要串口 COM15。/);
  assert.match(out.text, /需回读来源/);
  assert.doesNotMatch(out.text, /见 statement 与证据/);
});

test("a context conflict is annotated, not silently dropped", () => {
  const config = makeConfig();
  const out = formatInjection({
    groups: [{
      need: makeNeed(), facts: [makeFact()], contradictions: [],
      contextConflicts: [{ factId: "F001", state: "conflicted", reason: "value_conflict", knownNumbers: ["4"], knownKeys: ["max_concurrent"] }]
    }],
    config,
    messageId: "reflex-c"
  });
  assert.equal(out.ok, true);
  assert.match(out.text, /当前上下文含同一属性的不同取值/);
  assert.match(out.text, /F001:4:max_concurrent/);
});

test("a same-attribute candidate conflict is surfaced with both values", () => {
  const config = makeConfig();
  const out = formatInjection({
    groups: [{
      need: makeNeed(), facts: [makeFact()], contradictions: [],
      valueConflicts: [{ attribute: "timeout", chosenId: "F001", chosenValue: "207", otherId: "F009", otherValue: "100" }]
    }],
    config,
    messageId: "reflex-vc"
  });
  assert.equal(out.ok, true);
  assert.match(out.text, /同一属性在候选事实中存在不同取值/);
  assert.match(out.text, /timeout: F001=207 vs F009=100/);
  assert.match(out.text, /另一个未注入/);
});

test("an older context version is called out when injecting the newer fact", () => {
  const config = makeConfig();
  const out = formatInjection({
    groups: [{
      need: makeNeed(), facts: [makeFact()], contradictions: [],
      contextOutdated: [{ factId: "F002", unitVersion: "1.0", factVersion: "2.0", reason: "context_has_older_value" }]
    }],
    config,
    messageId: "reflex-o"
  });
  assert.equal(out.ok, true);
  assert.match(out.text, /当前上下文含较旧版本/);
  assert.match(out.text, /F002:1\.0:2\.0/);
});

test("partial and condition-missing context states are called out", () => {
  const config = makeConfig();
  const fact = makeFact({ id: "F010" });
  const partial = formatInjection({
    groups: [{ need: makeNeed(), facts: [fact], contradictions: [], contextStates: [{ id: "F010", state: "partially_known", reason: "partial_assertion_visible" }] }],
    config, messageId: "reflex-p"
  });
  assert.equal(partial.ok, true);
  assert.match(partial.text, /仅部分提及/);
  const condition = formatInjection({
    groups: [{ need: makeNeed(), facts: [fact], contradictions: [], contextStates: [{ id: "F010", state: "condition_missing", reason: "condition_not_visible" }] }],
    config, messageId: "reflex-cm"
  });
  assert.equal(condition.ok, true);
  assert.match(condition.text, /缺少该事实的条件/);
  const invisible = formatInjection({
    groups: [{ need: makeNeed(), facts: [fact], contradictions: [], contextStates: [{ id: "F010", state: "visibility_unknown", reason: "context_visibility_unknown" }] }],
    config, messageId: "reflex-vu"
  });
  assert.equal(invisible.ok, true);
  assert.match(invisible.text, /仅在已压缩的上下文中出现过/);
});

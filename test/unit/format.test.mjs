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
  assert.ok(out.tokens <= config.budgets.maxTokensPerInjection);
});

test("over-budget group is rejected, never truncated", () => {
  const config = makeConfig({ budgets: { maxTokensPerInjection: 400 } });
  const long = makeFact({ statement: "配置".repeat(2000) });
  const out = formatInjection({ groups: [{ need: makeNeed(), facts: [long], contradictions: [] }], config, messageId: "x" });
  assert.equal(out.ok, false);
  assert.equal(out.reason, "over_budget");
});

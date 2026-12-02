import test from "node:test";
import assert from "node:assert/strict";
import { checkApplicability, conditionRevoked } from "../../core/select/applicability.mjs";
import { makeConfig, makeFact } from "../helpers.mjs";

const config = makeConfig();
const fact = (conditions, id = "F001") => makeFact({ id, conditions, statement: "OpenViking 的 max_concurrent：2（默认值）。" });

test("a condition the current task negates is rejected", () => {
  const result = checkApplicability({
    facts: [fact(["启用 VLM"])],
    runtimeFacts: { platform: "win32", taskText: "我们当前没有启用 VLM，max_concurrent 的默认值是多少？" },
    config
  });
  assert.equal(result.ok, false);
  assert.equal(result.risk[0].reason, "condition_negated");
  assert.equal(result.facts.length, 0);
});

test("a condition nobody mentions is kept with an unknown-condition penalty", () => {
  const result = checkApplicability({
    facts: [fact(["启用 VLM"])],
    runtimeFacts: { taskText: "max_concurrent 的默认值是多少？" },
    config
  });
  assert.equal(result.ok, true);
  assert.equal(result.facts.length, 1);
  assert.equal(result.risk[0].reason, "condition_unverified");
});

test("a hypothetical does not revoke the condition, a non-VLM question does", () => {
  for (const taskText of ["如果没有启用 VLM 会怎样？"]) {
    const result = checkApplicability({
      facts: [fact(["启用 VLM"])],
      runtimeFacts: { platform: "win32", taskText },
      config
    });
    assert.equal(result.facts.length, 1, taskText);
  }
  // Asking about the non-VLM case is not a hypothetical: the VLM-conditioned
  // fact must not be injected into that answer.
  const conditional = checkApplicability({
    facts: [fact(["启用 VLM"])],
    runtimeFacts: { platform: "win32", taskText: "未启用 VLM 时 max_concurrent 是多少？" },
    config
  });
  assert.equal(conditional.facts.length, 0);
  assert.equal(conditional.risk[0].reason, "condition_negated");
});

test("negation of a different subject leaves the condition alone", () => {
  assert.equal(conditionRevoked("启用 VLM", "当前不启用 COM16 转发。"), false);
  assert.equal(conditionRevoked("启用 VLM", "我们当前没有启用 VLM。"), true);
});

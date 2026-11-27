import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HARD_LIMITS } from "../../core/config/limits.mjs";

const doc = readFileSync(new URL("../../dsh-memory-reflex-dev-doc-v3.1.md", import.meta.url), "utf8");

function tableRows(section) {
  const start = doc.indexOf(section);
  const end = doc.indexOf("\n###", start + 1);
  return doc.slice(start, end).split("\n").filter((l) => l.startsWith("|") && !/^\|[\s-]+\|/.test(l));
}

test("§4.4 token and sync caps match HARD_LIMITS", () => {
  const rows = tableRows("### 4.4 统一预算控制器");
  const text = rows.join("\n").replace(/,/g, "");
  assert.match(text, new RegExp(`单次注入 \\| ${HARD_LIMITS.maxTokensPerInjection}`));
  assert.match(text, new RegExp(`单回合注入 \\| ${HARD_LIMITS.maxTokensPerTurn}`));
  assert.match(text, new RegExp(`同步召回 \\| ${HARD_LIMITS.syncBudgetMs} ms`));
  assert.match(text, new RegExp(`每需求 HTTP 调用 \\| ${HARD_LIMITS.httpCallsPerNeed}`));
  assert.match(text, new RegExp(`任务并发 \\| 每 session ${HARD_LIMITS.taskConcurrencyPerSession}`));
  assert.match(text, new RegExp(`HTTP 并发 \\| ${HARD_LIMITS.httpConcurrency}`));
  assert.match(text, new RegExp(`Tier2 \\| 每步 ${HARD_LIMITS.tier2PerStep}`));
  assert.match(text, new RegExp(`事实抽取 \\| 每回合 ${HARD_LIMITS.extractionPerTurn}`));
  assert.match(text, new RegExp(`图扩展 \\| 深度 ${HARD_LIMITS.graphDepth}`));
});

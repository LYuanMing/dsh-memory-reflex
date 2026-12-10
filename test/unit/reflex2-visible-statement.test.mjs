import test from "node:test";
import assert from "node:assert/strict";
import { isStatementVisibleInRequest } from "../../core/select/groups.mjs";

const statement = "安全恢复顺序：先确认并清理残留 BurnTool.exe，再启动 BurnTool 并轮询 COM15 独占，最后按复位键重试。";
const fact = { statement, conditions: [], exceptions: [] };

test("a statement already present in the visible request is covered", () => {
  assert.equal(isStatementVisibleInRequest(fact, { visibleText: "背景。用户说明：" + statement + " 以上均已知道。" }), true);
});

test("a missing condition keeps the fact uncovered", () => {
  assert.equal(isStatementVisibleInRequest(
    { ...fact, conditions: ["mode=cold"] },
    { visibleText: statement }
  ), false);
});

test("a negated or corrected visible statement is not coverage", () => {
  assert.equal(isStatementVisibleInRequest(fact, { visibleText: "不是这样：" + statement }), false);
  const short = "COM15 被 BurnTool.exe PID 4242 独占";
  assert.equal(isStatementVisibleInRequest({ statement: short, conditions: [], exceptions: [] }, { visibleText: "COM15 没有被 BurnTool.exe PID 4242 独占" }), false);
});

test("a short or paraphrase-only text is not claimed as exact coverage", () => {
  assert.equal(isStatementVisibleInRequest(fact, { visibleText: "安全恢复。" }), false);
  assert.equal(isStatementVisibleInRequest(fact, { visibleText: "需要先清理 BurnTool.exe，再启动并轮询端口，最后复位重试。" }), false);
});

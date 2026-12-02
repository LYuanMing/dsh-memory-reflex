import test from "node:test";
import assert from "node:assert/strict";
import { normalizeConfig } from "../../core/config/schema.mjs";
import { resolveEffectiveScopes, scopeParts, configuredScopes, taskRevokesProject } from "../../core/security/scope-policy.mjs";

const base = (overrides = {}) => normalizeConfig({
  mode: "shadow",
  scope: { project: "alpha" },
  ...overrides
});

test("single mode always resolves only the session scope", () => {
  const config = base();
  const plan = resolveEffectiveScopes({ config, need: { question: "beta 项目的历史是什么？" } });
  assert.deepEqual(plan.scopes.map((s) => s.project), ["alpha"]);
  assert.equal(plan.multiProject, false);
});

test("multi-project requires allowCrossProject and a configured entry", () => {
  assert.throws(() => base({ scope: { project: "alpha", mode: "multi-project" } }), /allowCrossProject/);
  const config = base({ scope: { project: "alpha", mode: "multi-project", allowCrossProject: true, projects: ["beta"] } });
  assert.deepEqual(configuredScopes(config).map((s) => s.project), ["alpha", "beta"]);
  const plan = resolveEffectiveScopes({ config, need: { question: "beta 项目的历史是什么？" } });
  assert.deepEqual(plan.scopes.map((s) => s.project), ["alpha", "beta"]);
  assert.equal(plan.scopes[1].basis, "task-basis");
});

test("a named project without a task-basis word is denied", () => {
  const config = base({ scope: { project: "alpha", mode: "multi-project", allowCrossProject: true, projects: ["beta"] } });
  const plan = resolveEffectiveScopes({ config, need: { question: "beta 是什么？" } });
  assert.deepEqual(plan.scopes.map((s) => s.project), ["alpha"]);
  assert.deepEqual(plan.denied, [{ project: "beta", reason: "task_basis_required" }]);
});

test("a project not in the allowlist never expands", () => {
  const config = base({ scope: { project: "alpha", mode: "multi-project", allowCrossProject: true, projects: ["beta"] } });
  const plan = resolveEffectiveScopes({ config, need: { question: "gamma 项目的历史是什么？" } });
  assert.deepEqual(plan.scopes.map((s) => s.project), ["alpha"]);
  assert.equal(plan.denied.length, 0);
});

test("explicit host scope is honored only when allowlisted", () => {
  const config = base({ scope: { project: "alpha", mode: "multi-project", allowCrossProject: true, projects: ["beta"] } });
  const plan = resolveEffectiveScopes({ config, need: { question: "继续", scopeProject: "beta" } });
  assert.deepEqual(plan.scopes.map((s) => s.project), ["alpha", "beta"]);
  assert.equal(plan.scopes[1].basis, "explicit");
  const denied = resolveEffectiveScopes({ config, need: { question: "继续", scopeProject: "gamma" } });
  assert.deepEqual(denied.denied, [{ project: "gamma", reason: "not_allowlisted" }]);
});

test("scopeParts only accepts a project topic directory", () => {
  assert.deepEqual(scopeParts("viking://user/admin/memories/topics/alpha/"), { space: "admin", project: "alpha" });
  assert.equal(scopeParts("viking://user/admin/memories/topics/alpha"), null);
  assert.equal(scopeParts("viking://user/admin/memories/topics/alpha/file.md"), null);
});

test("project names match on ASCII boundaries, not prefixes", () => {
  const config = base({ scope: { project: "alpha", mode: "multi-project", allowCrossProject: true, projects: ["beta"] } });
  for (const question of ["beta2 项目的历史是什么？", "beta-2 项目的历史是什么？", "betamax 项目的历史是什么？"]) {
    const plan = resolveEffectiveScopes({ config, need: { question } });
    assert.deepEqual(plan.scopes.map((s) => s.project), ["alpha"], question);
    assert.equal(plan.denied.length, 0, question);
  }
});

test("pre-step current-task scope ignores an old need question", () => {
  const config = base({ scope: { project: "alpha", mode: "multi-project", allowCrossProject: true, projects: ["beta"] } });
  const need = { question: "对比 alpha 与 beta 项目的历史" };
  const frame = { objective: "alpha 的默认值是多少？", pendingDecision: "回答 alpha" };
  const normal = resolveEffectiveScopes({ config, need, frame });
  assert.deepEqual(normal.scopes.map((s) => s.project), ["alpha", "beta"]);
  const current = resolveEffectiveScopes({ config, need, frame, currentTaskOnly: true });
  assert.deepEqual(current.scopes.map((s) => s.project), ["alpha"]);
  assert.equal(current.denied.length, 0);
});

test("the allowlist accepts eight entries and rejects nine", () => {
  const eight = Array.from({ length: 8 }, (_, i) => "p" + (i + 1));
  const ok = base({ scope: { project: "alpha", mode: "multi-project", allowCrossProject: true, projects: eight } });
  assert.equal(configuredScopes(ok).length, 9, "base project plus eight allowlisted entries");
  assert.throws(
    () => base({ scope: { project: "alpha", mode: "multi-project", allowCrossProject: true, projects: [...eight, "p9"] } }),
    /at most 8/
  );
});

test("an explicit user revocation removes a cross-project scope", () => {
  const config = base({ scope: { project: "alpha", mode: "multi-project", allowCrossProject: true, projects: ["beta"] } });
  const need = { question: "对比 alpha 与 beta 项目的 timeout" };
  const frame = { objective: "不要再使用 beta 项目的记忆，只回答 alpha 的 timeout", pendingDecision: "回答 alpha" };
  const plan = resolveEffectiveScopes({ config, need, frame, currentTaskOnly: true });
  assert.deepEqual(plan.scopes.map((s) => s.project), ["alpha"]);
  assert.deepEqual(plan.denied, [{ project: "beta", reason: "task_revoked" }]);
  assert.equal(taskRevokesProject("beta 项目的记忆不要用", "beta"), true);
});

test("a prohibition without an access verb is not a revocation", () => {
  const config = base({ scope: { project: "alpha", mode: "multi-project", allowCrossProject: true, projects: ["beta"] } });
  const frame = { objective: "不要忘记 beta 项目的历史", pendingDecision: "回答 beta 历史" };
  const plan = resolveEffectiveScopes({ config, need: { question: "beta 项目的历史" }, frame, currentTaskOnly: true });
  assert.deepEqual(plan.scopes.map((s) => s.project), ["alpha", "beta"]);
  assert.equal(taskRevokesProject("不要忘记 beta 项目的历史", "beta"), false);
});

test("a revocation carried in frame constraints revokes the scope", () => {
  const config = base({ scope: { project: "alpha", mode: "multi-project", allowCrossProject: true, projects: ["beta"] } });
  const frame = {
    objective: "对比 alpha 与 beta 的 timeout",
    pendingDecision: "回答差异",
    constraints: ["不要再使用 beta 项目的记忆"]
  };
  const plan = resolveEffectiveScopes({ config, need: { question: "对比 alpha 与 beta 的 timeout" }, frame, currentTaskOnly: true });
  assert.deepEqual(plan.scopes.map((s) => s.project), ["alpha"]);
  assert.deepEqual(plan.denied, [{ project: "beta", reason: "task_revoked" }]);
});

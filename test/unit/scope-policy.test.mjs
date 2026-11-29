import test from "node:test";
import assert from "node:assert/strict";
import { normalizeConfig } from "../../core/config/schema.mjs";
import { resolveEffectiveScopes, scopeParts, configuredScopes } from "../../core/security/scope-policy.mjs";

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

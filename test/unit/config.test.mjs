import test from "node:test";
import assert from "node:assert/strict";
import { normalizeConfig } from "../../core/config/schema.mjs";

test("scopeUri derives from project", () => {
  const c = normalizeConfig({ scope: { project: "sparklink-dev" } });
  assert.equal(c.scope.scopeUri, "viking://user/admin/memories/topics/sparklink-dev/");
});

test("scope is required outside off", () => {
  assert.throws(() => normalizeConfig({ mode: "shadow" }), /scope/i);
  assert.doesNotThrow(() => normalizeConfig({ mode: "off" }));
});

test("budget values outside policy range are rejected, not clamped", () => {
  assert.throws(() => normalizeConfig({ scope: { project: "x" }, budgets: { maxTokensPerInjection: 900 } }), /outside allowed range|hard cap/);
  assert.throws(() => normalizeConfig({ scope: { project: "x" }, budgets: { syncBudgetMs: 1200 } }), /outside allowed range/);
});

test("retrieval.maxTopics defaults to the design request limit", () => {
  assert.equal(normalizeConfig({ scope: { project: "x" } }).retrieval.maxTopics, 5);
});

test("diagnostic seedCap is bounded and defaults to one", () => {
  assert.equal(normalizeConfig({ scope: { project: "x" } }).select.seedCap, 1);
  assert.equal(normalizeConfig({ scope: { project: "x" }, select: { seedCap: 4 } }).select.seedCap, 4);
  assert.throws(() => normalizeConfig({ scope: { project: "x" }, select: { seedCap: 0 } }), /seedCap/);
  assert.throws(() => normalizeConfig({ scope: { project: "x" }, select: { seedCap: 9 } }), /seedCap/);
});

test("global overfetch requires non-strict isolation", () => {
  assert.throws(() => normalizeConfig({ scope: { project: "x" }, retrieval: { allowGlobalOverfetch: true } }), /contradicts/);
  assert.doesNotThrow(() => normalizeConfig({ scope: { project: "x" }, retrieval: { allowGlobalOverfetch: true }, isolation: { strict: false } }));
});

test("policy and persistence require paths when enabled", () => {
  assert.throws(() => normalizeConfig({ scope: { project: "x" }, policy: { enabled: true } }), /policy.path/);
  assert.throws(() => normalizeConfig({ scope: { project: "x" }, persistence: { enabled: true, dir: "" } }), /persistence.dir/);
  assert.throws(() => normalizeConfig({ scope: { project: "x" }, feedback: { maxAgeSteps: 0 } }), /maxAgeSteps/);
});

test("multiAgent.childMode is validated", () => {
  assert.doesNotThrow(() => normalizeConfig({ scope: { project: "x" }, multiAgent: { childMode: "inherit" } }));
  assert.throws(() => normalizeConfig({ scope: { project: "x" }, multiAgent: { childMode: "open" } }), /childMode/);
});

test("scope parts disagreeing with uri fail", () => {
  assert.throws(() => normalizeConfig({ scope: { scopeUri: "viking://user/admin/memories/topics/a/", project: "b" } }), /disagrees/);
});

test("feedback handoff is opt-in and requires a directory when enabled", () => {
  assert.equal(normalizeConfig({ scope: { project: "x" } }).feedback.handoff.enabled, false);
  assert.doesNotThrow(() => normalizeConfig({ scope: { project: "x" }, feedback: { handoff: { enabled: true, dir: "state/feedback" } } }));
  assert.throws(() => normalizeConfig({ scope: { project: "x" }, feedback: { handoff: { enabled: true, dir: "" } } }), /handoff.dir/);
  assert.throws(() => normalizeConfig({ scope: { project: "x" }, feedback: { handoff: { includeObservedText: "yes" } } }), /includeObservedText/);
});

test("injection form is a known context-injection card", () => {
  assert.equal(normalizeConfig({ scope: { project: "x" } }).injection.form, "notice");
  assert.doesNotThrow(() => normalizeConfig({ scope: { project: "x" }, injection: { form: "snapshot" } }));
  assert.throws(() => normalizeConfig({ scope: { project: "x" }, injection: { form: "banner" } }), /injection.form/);
});

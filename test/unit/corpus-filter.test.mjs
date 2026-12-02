import test from "node:test";
import assert from "node:assert/strict";
import { isEvalDerivedTopic } from "../../eval/lib/corpus-filter.mjs";

test("excludes evaluation-generated topics, including task-performance notes", () => {
  assert.equal(isEvalDerivedTopic("viking://user/admin/memories/topics/openviking/task-performance-e7.md"), true);
  assert.equal(isEvalDerivedTopic("viking://user/admin/memories/topics/openviking/coverage-external-review.md"), true);
  assert.equal(isEvalDerivedTopic("viking://user/admin/memories/topics/openviking/memory-gain-benchmark.md"), true);
});

test("keeps ordinary project topics", () => {
  assert.equal(isEvalDerivedTopic("viking://user/admin/memories/topics/sparklink-eval/agents-md-navigation-and-rules.md"), false);
  assert.equal(isEvalDerivedTopic("viking://user/admin/memories/topics/openviking/dsh-plugin-config.md"), false);
});

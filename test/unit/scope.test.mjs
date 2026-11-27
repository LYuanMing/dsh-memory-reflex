import test from "node:test";
import assert from "node:assert/strict";
import { isWithinScope, normalizeUri, diskPathForScope, assertWithinScope } from "../../core/security/scope.mjs";

const scope = "viking://user/admin/memories/topics/test-project/";

test("prefix must be the topic directory, not a sibling", () => {
  assert.equal(isWithinScope(scope + "topic.md", scope), true);
  assert.equal(isWithinScope("viking://user/admin/memories/topics/test-project-2/topic.md", scope), false);
  assert.equal(isWithinScope("viking://user/admin/memories/topics/other/topic.md", scope), false);
});

test("traversal and backslashes are rejected", () => {
  assert.equal(isWithinScope(scope + "../other/secret.md", scope), false);
  assert.equal(isWithinScope("viking://user/admin\\memories", scope), false);
  assert.equal(normalizeUri(scope + "a/../b"), "");
});

test("disk mapping matches the real topics layout", () => {
  assert.equal(diskPathForScope("D:/OpenVikingData", scope), "D:/OpenVikingData/viking/default/user/admin/memories/topics/test-project/");
});

test("assertWithinScope throws ScopeViolation", () => {
  assert.throws(() => assertWithinScope("viking://user/admin/memories/topics/other/x", scope), (e) => e.code === "scope_violation");
});

import test from "node:test";
import assert from "node:assert/strict";
import { Redactor } from "../../core/log/redact.mjs";

test("masks api keys and bearer tokens", () => {
  const r = new Redactor([], true);
  const out = r.text("DEEPSEEK_API_KEY=sk-abcdefghijklmnop123456Authorization: Bearer ghp_abcdefghijklmnopqrstuvwxyz");
  assert.ok(!out.includes("sk-abcdefghijklmnop123456"));
  assert.ok(!out.includes("ghp_abcdefghijklmnopqrstuvwxyz"));
});

test("object keys named token/secret are masked", () => {
  const r = new Redactor([], true);
  const out = r.object({ token: "abc", nested: { password: "p" }, ok: 1 });
  assert.equal(out.token, "[REDACTED]");
  assert.equal(out.nested.password, "[REDACTED]");
  assert.equal(out.ok, 1);
});

test("numeric token estimates and task ids are not redacted", () => {
  const r = new Redactor([], true);
  assert.equal(r.object({ tokens: 131, task: "task-1723b7b7-631e-4918" }).tokens, 131);
  assert.equal(r.object({ task: "task-1723b7b7-631e-4918" }).task, "task-1723b7b7-631e-4918");
});

test("non-secret keys containing token are preserved", () => {
  const r = new Redactor([], true);
  const out = r.object({ tokenUsageKind: "usage", providerTotalTokens: 110, api_key: "secret" });
  assert.equal(out.tokenUsageKind, "usage");
  assert.equal(out.providerTotalTokens, 110);
  assert.equal(out.api_key, "[REDACTED]");
});

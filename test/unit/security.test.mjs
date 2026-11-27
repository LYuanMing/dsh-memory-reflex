import test from "node:test";
import assert from "node:assert/strict";
import { RetrievalRouter } from "../../core/retrieval/router.mjs";
import { normalizeConfig } from "../../core/config/schema.mjs";

const scope = "viking://user/admin/memories/topics/alpha/";
const good = scope + "topic-a.md";
const bad = "viking://user/admin/memories/topics/beta/topic-b.md";

function router(overrides = {}) {
  const reads = [];
  const client = {
    find: async () => ({ result: { memories: [{ uri: good, score: 2 }, { uri: bad, score: 9 }] } }),
    read: async (uri) => { reads.push(uri); return { result: "# topic\n- F001 [结论；已验证] alpha 配置需要串口 COM15。\n" }; },
    search: async () => ({ result: { memories: [{ uri: bad, score: 3 }, { uri: good, score: 1 }] } })
  };
  const config = normalizeConfig({ mode: "shadow", scope: { project: "alpha" }, ...overrides });
  return { router: new RetrievalRouter({ config, client }), reads };
}

test("discovery drops out-of-scope items and counts the violation", async () => {
  const { router: r } = router();
  const items = await r.discoverByFind({ query: "alpha" });
  assert.deepEqual(items.map((i) => i.uri), [good]);
  assert.equal(r.scopeViolations, 1);
});

test("readTopic refuses an out-of-scope URI even if a caller skips the filter", async () => {
  const { router: r, reads } = router();
  await assert.rejects(() => r.readTopic({ uri: bad }), /outside scope|scope/i);
  assert.equal(reads.length, 0);
});

test("global overfetch is refused unless explicitly authorized, and results are re-filtered", async () => {
  const { router: r } = router();
  await assert.rejects(() => r.searchGlobal({ query: "alpha" }), /not allowed/);
  const { router: allowed } = router({ retrieval: { allowGlobalOverfetch: true, route: "global" }, isolation: { strict: false } });
  const items = await allowed.searchGlobal({ query: "alpha" });
  assert.deepEqual(items.map((i) => i.uri), [good]);
  assert.equal(allowed.scopeViolations, 1);
});

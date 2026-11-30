import test from "node:test";
import assert from "node:assert/strict";
import { RetrievalRouter } from "../../core/retrieval/router.mjs";
import { normalizeConfig } from "../../core/config/schema.mjs";

const scope = "viking://user/admin/memories/topics/alpha/";
const text = (n) => "# topic\n- F001 [结论；已验证] alpha 配置需要串口 COM" + n + "。\n";

function makeRouter({ withContent = true } = {}) {
  const reads = [];
  const finds = [];
  const client = {
    find: async (query, opts) => {
      finds.push({ query, opts });
      return {
        result: {
          memories: [1, 2, 3].map((n) => ({
            uri: scope + "topic-" + n + ".md",
            score: 4 - n,
            ...(withContent ? { content: text(n) } : {})
          }))
        }
      };
    },
    read: async (uri) => { reads.push(uri); return { result: text(uri.length) }; },
    search: async () => ({ result: { memories: [] } })
  };
  const config = normalizeConfig({ mode: "shadow", scope: { project: "alpha" }, retrieval: { route: "find", maxTopics: 3 } });
  return { router: new RetrievalRouter({ config, client }), reads, finds };
}

test("find(read_content) parses every selected topic without extra read calls", async () => {
  const { router, reads, finds } = makeRouter();
  const result = await router.recall({ query: "alpha", sessionId: "s", needId: "n" });
  assert.equal(result.documents.length, 3);
  assert.equal(reads.length, 0);
  assert.equal(finds[0].opts.readContent, true);
  for (const doc of result.documents) assert.ok(doc.parsed.facts.length > 0, doc.item.uri);
});

test("topics without inline content fall back to one read call each", async () => {
  const { router, reads } = makeRouter({ withContent: false });
  const result = await router.recall({ query: "alpha", sessionId: "s", needId: "n" });
  assert.equal(result.documents.length, 3);
  assert.equal(reads.length, 3);
});

test("inline content still passes scope validation", async () => {
  const { router } = makeRouter();
  const bad = { uri: "viking://user/admin/memories/topics/beta/x.md", content: text(1) };
  assert.throws(() => router.topicDocument(bad, bad.content), /outside scope/);
});

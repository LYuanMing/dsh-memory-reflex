import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { normalizeConfig } from "../../core/config/schema.mjs";
import { OpenVikingClient } from "../../core/retrieval/client.mjs";
import { RetrievalRouter } from "../../core/retrieval/router.mjs";
import { isWithinScope } from "../../core/security/scope.mjs";

const live = process.env.OPENVIKING_LIVE === "1";
const conf = live ? JSON.parse(fs.readFileSync(process.env.USERPROFILE + "/.openviking/ovcli.conf", "utf8")) : null;
const baseUrl = live ? (process.env.OPENVIKING_BASE ?? conf.url) : null;

function makeRouter() {
  const config = normalizeConfig({
    mode: "shadow",
    scope: { project: "openviking" },
    retrieval: { route: "find", maxTopics: 2 },
    openviking: { baseUrl, apiKey: conf.api_key, timeoutMs: 8000 }
  });
  const client = new OpenVikingClient(config);
  return { config, router: new RetrievalRouter({ config, client }) };
}

test("live: find scoped topics, read files and parse facts", { skip: !live }, async () => {
  const { config, router } = makeRouter();
  const result = await router.recall({ query: "烧录 串口", sessionId: "live", needId: "n1" });
  assert.ok(result.items.length > 0, "no topic items");
  assert.ok(result.documents.length > 0, "no documents read");
  assert.equal(result.degraded, false);
  for (const item of result.items) assert.ok(isWithinScope(item.uri, config.scope.scopeUri), item.uri);
  let facts = 0;
  for (const doc of result.documents) {
    assert.ok(doc.text.length > 100, doc.item.uri);
    assert.ok(isWithinScope(doc.item.uri, config.scope.scopeUri));
    for (const f of doc.parsed.facts) {
      assert.ok(isWithinScope(f.sourceUri, config.scope.scopeUri));
      assert.match(f.id, /^(F[0-9a-f]{10}|X[0-9a-f]{12})$/);
      assert.match(f.nativeId, /^F\d{3,}$/);
      facts++;
    }
  }
  assert.ok(facts > 0, "no facts parsed");
});

test("live: directory enumeration uses find context_type=memory", { skip: !live }, async () => {
  const { router } = makeRouter();
  const items = await router.discoverByList({ query: "" });
  assert.ok(items.length > 0);
  assert.equal(items[0].via, "find_context_type");
});
test("live: find read_content returns inline content", { skip: !live }, async () => {
  const { config } = makeRouter();
  const client = new OpenVikingClient(config);
  const withContent = await client.find("记忆类型职责边界", {
    targetUri: config.scope.scopeUri,
    limit: 2,
    readContent: true
  });
  const items = withContent?.result?.memories ?? [];
  assert.ok(items.length > 0, "no items");
  for (const item of items) {
    assert.equal(typeof item.content, "string");
    assert.ok(item.content.length > 0, item.uri);
  }
  const withoutContent = await client.find("记忆类型职责边界", {
    targetUri: config.scope.scopeUri,
    limit: 2,
    readContent: false
  });
  for (const item of withoutContent?.result?.memories ?? []) {
    assert.equal(item.content, undefined);
  }
});

test("live: context mode rejects target_uri", { skip: !live }, async () => {
  const { config } = makeRouter();
  const client = new OpenVikingClient(config);
  await assert.rejects(
    () => client.search({
      query: "记忆类型职责边界",
      mode: "context",
      context_type: "memory",
      target_uri: config.scope.scopeUri,
      max_tokens: 2000
    }),
    (error) => {
      assert.equal(error.details?.status, 400);
      assert.match(error.message, /HTTP 400/);
      assert.match(error.details?.body ?? "", /target_uri is not supported in mode='context'/);
      return true;
    }
  );
});

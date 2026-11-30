import { writeFileSync, mkdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { FactApiClient, assertionToFact } from "../core/retrieval/fact-api.mjs";
import { assessKnowledgeValidity } from "../core/select/validity.mjs";

const root = resolve(import.meta.dirname, "..");
const baseUrl = process.env.FACT_API_BASE_URL;
const apiKey = process.env.FACT_API_KEY ?? "";
if (!baseUrl) throw new Error("FACT_API_BASE_URL is required; do not hardcode a production port");
const scope = process.env.KSC_SCOPE ?? "viking://user/admin/memories/topics/openviking/";
const outName = process.env.KSC_TRACE_OUT ?? "KSC-V2-CLIENT-HTTP-20261130.json";
const requests = [];
const fetchImpl = async (url, options = {}) => {
  const started = Date.now();
  const response = await fetch(url, options);
  const text = await response.text();
  const headers = {};
  for (const [key, value] of Object.entries(options.headers ?? {})) headers[key] = /api[-_]?key/i.test(key) ? "<redacted>" : value;
  requests.push({
    method: options.method ?? "GET",
    url: String(url).replace(/api[-_]?key=[^&]+/gi, "api_key=<redacted>"),
    path: new URL(url).pathname,
    query: Object.fromEntries(new URL(url).searchParams),
    requestHeaders: headers,
    status: response.status,
    durationMs: Date.now() - started,
    responseBytes: Buffer.byteLength(text),
    response: (() => { try { return JSON.parse(text); } catch { return text.slice(0, 1000); } })()
  });
  return new Response(text, { status: response.status, headers: response.headers });
};

const client = new FactApiClient({
  baseUrl, apiKey, scopeUri: scope, apiVersion: "v2", maxFacts: 5,
  timeoutMs: 8000, fetchImpl, requireCurrentSnapshot: true
});
const result = { schemaVersion: 1, kind: "ksc-v2-client-http-trace-v1", baseUrl, scopeUri: scope, apiVersion: "v2", requests: [], summary: {} };
const health = await client.ensureReady({ force: true });
result.summary.health = health;
const search = await client.searchFacts({ query: "max_concurrent", limit: 3 });
result.summary.search = { returned: search.facts.length, total: search.total ?? null, truncated: search.truncated ?? null, facts: search.facts.map((f) => ({ id: f.id, nativeId: f.nativeId, lifecycle: f.lifecycleStatus, eligibility: f.eligibilityStatus, risk: f.riskOverlay, revision: f.revision, knowledgeKey: f.ksc?.knowledgeKey ?? null })) };
const first = search.facts[0];
if (first) {
  const byId = await client.assertionById(first.id);
  result.summary.assertion = { id: first.id, hasClaim: Boolean(byId?.assertion?.claim), lifecycle: byId?.assertion?.lifecycle_status, eligibility: byId?.assertion?.eligibility };
  const key = first.ksc?.knowledgeKey;
  if (key) result.summary.current = await client.assertionCurrent(key);
  result.summary.history = await client.assertionHistory(first.id);
  result.summary.relations = await client.assertionRelations(first.id);
  result.summary.risk = await client.assertionRisk(first.id);
  result.summary.eligibility = await client.assertionEligibility(first.id);
  const converted = assertionToFact(byId?.assertion, { scopeUri: scope, generation: health.generation, relationRevision: health.relationRevision, semanticCheckpoint: health.semanticCheckpoint, corpusCompleteness: health.corpusCompleteness });
  if (converted?.ok) {
    const fact = converted.fact;
    const validity = assessKnowledgeValidity({ fact, need: { question: "max_concurrent 的当前值是多少？" }, config: { select: { knowledgeValidity: {} } } });
    result.summary.convertedFact = { id: fact.id, nativeId: fact.nativeId, lifecycleStatus: fact.lifecycleStatus, eligibility: fact.eligibility, eligibilityStatus: fact.eligibilityStatus, riskOverlay: fact.riskOverlay, riskRevision: fact.riskRevision, apiVersion: fact.apiVersion, kscLifecycle: fact.ksc?.lifecycle?.status, validity };
  }
}
result.requests = requests;
result.summary.requestCount = requests.length;
result.summary.statuses = [...new Set(requests.map((r) => r.status))];
mkdirSync(join(root, "docs", "evidence"), { recursive: true });
writeFileSync(join(root, "docs", "evidence", outName), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ ...result.summary, requests: result.requests.map((r) => ({ path: r.path, query: r.query, status: r.status, durationMs: r.durationMs, responseBytes: r.responseBytes })) }, null, 2));

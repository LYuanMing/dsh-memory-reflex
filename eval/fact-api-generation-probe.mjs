import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { FactApiClient } from "../core/retrieval/fact-api.mjs";
import { MemoryReflexApp } from "../core/runtime/app.mjs";
import { AgentState } from "../core/state/store.mjs";
import { normalizeConfig } from "../core/config/schema.mjs";

const keys = JSON.parse(readFileSync("D:/OpenVikingData/_work/fact-api/keys.json", "utf8"));
const keys2 = JSON.parse(readFileSync("D:/OpenVikingData/_work/fact-api/keys-1941.json", "utf8"));
const scope = "viking://user/admin/memories/topics/openviking/";
const audit = "D:/OpenVikingData/dsh-memory-reflex/_work/fact-api-generation-probe";
mkdirSync(audit, { recursive: true });
const config = normalizeConfig({
  mode: "shadow",
  scope: { project: "openviking" },
  retrieval: { route: "find", factApi: { enabled: false } },
  audit: { dir: audit },
  shadow: { logPath: audit + "/shadow.jsonl" }
});
const decisions = { records: [], write(kind, fields = {}) { this.records.push({ kind, ...fields }); } };
const app = new MemoryReflexApp({ get: () => null }, config, {
  router: { recall: async () => ({ route: "B", items: [], documents: [], errors: [], degraded: true }) },
  decisionLogger: decisions
});
const state = new AgentState("gen-probe", config);
const c1 = new FactApiClient({ baseUrl: "http://127.0.0.1:1940", apiKey: keys.tokens[0].token, scopeUri: scope, healthTtlMs: 0 });
const c2 = new FactApiClient({ baseUrl: "http://127.0.0.1:1941", apiKey: keys2.tokens[0].token, scopeUri: scope, healthTtlMs: 0 });
const a = await c1.searchFacts({ query: "recallMaxTokens", limit: 5 });
const b = await c2.searchFacts({ query: "recallMaxTokens", limit: 5 });
if (!a.facts.length || !b.facts.length) throw new Error("both registries must return facts");
const g1 = c1.lastHealth.generation;
const g2 = c2.lastHealth.generation;
for (const f of a.facts) state.facts.set(f.id, f);
state.factApiGeneration = g1;
const changed = app.applyFactApiGeneration(state, state, g2);
const removedIds = [...state.facts.keys()];
for (const f of b.facts) state.facts.set(f.id, f);
const stable = app.applyFactApiGeneration(state, state, g2);
const out = {
  schemaVersion: 1,
  scope,
  registry1940: { generation: g1, facts: a.facts.length, firstFact: a.facts[0]?.id, apiGeneration: a.facts[0]?.apiGeneration },
  registry1941: { generation: g2, facts: b.facts.length, firstFact: b.facts[0]?.id, apiGeneration: b.facts[0]?.apiGeneration },
  invalidation: { changed, removed: changed.removed, remainingAfterChange: removedIds.length, stable, finalFacts: state.facts.size },
  decisions
};
out.decisions = decisions.records;
if (changed.changed !== true) throw new Error("generation change did not purge old facts");
if (removedIds.length !== 0) throw new Error("old registry facts survived generation change");
if (stable.changed !== false) throw new Error("same generation changed twice");
writeFileSync("D:/OpenVikingData/dsh-memory-reflex/docs/evidence/FACT-API-GENERATION-20261129.json", JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 2));

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { RetrievalRouter } from "../core/retrieval/router.mjs";
import { resolveEffectiveScopes } from "../core/security/scope-policy.mjs";
import { factsFromDocuments } from "../core/retrieval/rank.mjs";

const outDir = "eval/results";
mkdirSync(outDir, { recursive: true });
const confPath = join(homedir(), ".openviking", "ovcli.conf");
const conf = JSON.parse(readFileSync(confPath, "utf8"));
const apiKey = process.env.OPENVIKING_API_KEY || conf.api_key;
const config = normalizeConfig({
  mode: "shadow",
  scope: {
    project: "openviking",
    mode: "multi-project",
    allowCrossProject: true,
    projects: ["6tisch-parallel-join"]
  },
  retrieval: { route: "find", maxTopics: 5 },
  audit: { dir: "D:/OpenVikingData/_work/multi-project-probe" }
});
const client = new OpenVikingClient({ ...config, openviking: { ...config.openviking, apiKey, timeoutMs: 8000 } });
const router = new RetrievalRouter({ config, client });
const question = "对比 6tisch-parallel-join 项目的网络形成历史与当前项目的记忆架构";
const need = { id: "need-multi-probe", question, gap: { type: "definition" }, entities: ["6tisch-parallel-join"] };
const plan = resolveEffectiveScopes({ config, need });
const query = "6tisch parallel join 网络形成 合并 历史";
const scopes = [];
for (const scope of plan.scopes) {
  const result = await router.withScope(scope.scopeUri).recall({ query, sessionId: "multi-project-probe", needId: need.id, sync: false, timeoutMs: 8000 });
  const facts = factsFromDocuments(result.documents, { need, config });
  scopes.push({
    project: scope.project,
    scopeUri: scope.scopeUri,
    basis: scope.basis,
    route: result.route,
    topics: result.items.length,
    documents: result.documents.length,
    facts: facts.length,
    errors: result.errors,
    outOfScope: facts.filter((f) => !String(f.scopeUri).startsWith(scope.scopeUri)).length,
    sample: facts.slice(0, 3).map((f) => ({ id: f.id, nativeId: f.nativeId, statement: String(f.statement).slice(0, 140) }))
  });
}
const report = { generatedAt: new Date().toISOString(), question, resolved: plan, scopes };
writeFileSync(join(outDir, "multi-project-scope.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));

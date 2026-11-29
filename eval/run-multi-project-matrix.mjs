import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { RetrievalRouter } from "../core/retrieval/router.mjs";
import { resolveEffectiveScopes } from "../core/security/scope-policy.mjs";
import { factsFromDocuments } from "../core/retrieval/rank.mjs";

const outDir = "eval/results";
mkdirSync(outDir, { recursive: true });
const topicsRoot = "D:/OpenVikingData/viking/default/user/admin/memories/topics";
const projects = readdirSync(topicsRoot, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();
const conf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
const apiKey = process.env.OPENVIKING_API_KEY || conf.api_key;

function make(overrides) {
  const config = normalizeConfig({
    mode: "shadow",
    scope: { project: projects[0], ...overrides },
    retrieval: { route: "find", maxTopics: 5 },
    audit: { dir: "D:/OpenVikingData/_work/multi-project-matrix" }
  });
  const client = new OpenVikingClient({ ...config, openviking: { ...config.openviking, apiKey, timeoutMs: 8000 } });
  return { config, router: new RetrievalRouter({ config, client }) };
}

const rows = [];
for (const project of projects) {
  const { config, router } = make({ mode: "single", project });
  const scopeUri = config.scope.scopeUri;
  const need = { id: "need-matrix", question: "项目记忆里最近有哪些结论和限制？", gap: { type: "definition" }, entities: [project] };
  const result = await router.recall({ query: project + " 项目 记忆 结论 限制", sessionId: "multi-project-matrix", needId: need.id, sync: false, timeoutMs: 8000 });
  const facts = factsFromDocuments(result.documents, { need, config });
  rows.push({
    project,
    scopeUri,
    route: result.route,
    topics: result.items.length,
    documents: result.documents.length,
    facts: facts.length,
    errors: result.errors,
    outOfScope: facts.filter((f) => !String(f.scopeUri).startsWith(scopeUri)).length,
    sample: facts.slice(0, 2).map((f) => ({ nativeId: f.nativeId, statement: String(f.statement).slice(0, 120) }))
  });
}

const { config: multi, router: multiRouter } = make({
  mode: "multi-project",
  allowCrossProject: true,
  projects: projects.filter((p) => p !== projects[0])
});
const question = "对比 " + projects[1] + " 与 " + projects[0] + " 的项目记忆架构和历史";
const need = { id: "need-multi-matrix", question, gap: { type: "definition" }, entities: [projects[1], projects[0]] };
const plan = resolveEffectiveScopes({ config: multi, need });
const multiScopes = [];
for (const scope of plan.scopes) {
  const result = await multiRouter.withScope(scope.scopeUri).recall({ query: question, sessionId: "multi-project-matrix", needId: need.id, sync: false, timeoutMs: 8000 });
  const facts = factsFromDocuments(result.documents, { need, config: multi });
  multiScopes.push({ project: scope.project, basis: scope.basis, topics: result.items.length, facts: facts.length, outOfScope: facts.filter((f) => !String(f.scopeUri).startsWith(scope.scopeUri)).length, errors: result.errors });
}

function resolve(overrides, need) {
  try {
    const { config } = make(overrides);
    const plan = resolveEffectiveScopes({ config, need });
    return { scopes: plan.scopes.map((s) => ({ project: s.project, basis: s.basis })), denied: plan.denied };
  } catch (error) {
    return { error: String(error?.message ?? error) };
  }
}
const negatives = {
  "sibling-prefix-not-expanded": resolve(
    { mode: "multi-project", project: "openviking", allowCrossProject: true, projects: ["openviking"] },
    { question: "对比 openviking-2 项目与 openviking 项目的历史" }
  ),
  "longer-name-not-prefix-match": resolve(
    { mode: "multi-project", project: "openviking", allowCrossProject: true, projects: ["openviking"] },
    { question: "openviking2 项目最近有什么结论" }
  ),
  "unknown-explicit-project-denied": resolve(
    { mode: "multi-project", project: "openviking", allowCrossProject: true, projects: ["openviking", "ghost-project"] },
    { scopeProject: "not-allowlisted" }
  ),
  "cross-space-allowlist-rejected": resolve(
    { mode: "multi-project", project: "openviking", allowCrossProject: true, projects: [{ project: "openviking", scopeUri: "viking://user/other/memories/topics/openviking/" }] }
  ),
  "traversal-project-rejected": resolve(
    { mode: "multi-project", allowCrossProject: true, projects: [".."] }
  )
};

const report = { generatedAt: new Date().toISOString(), projects, single: rows, multi: { question, resolved: plan, scopes: multiScopes }, negatives };
writeFileSync(join(outDir, "multi-project-matrix.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));

/**
 * Deterministic P3 evaluation: reliability/applicability contract, Knowledge
 * Delta, marginal gain, and potential-need injection authority.
 *
 * This is an in-process harness over the real MemoryReflexApp. The router is a
 * fixed fixture; it does not call a model and does not claim cognitive benefit.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MemoryReflexApp } from "../core/runtime/app.mjs";
import { makeConfig, makeFact, makeNeed } from "../test/helpers.mjs";
import { assessReliability } from "../core/knowledge/reliability.mjs";
import { assessApplicability } from "../core/knowledge/applicability.mjs";
import { computeKnowledgeDelta, deltaSummary } from "../core/knowledge/delta.mjs";
import { adjudicatePotentialNeed } from "../core/knowledge/adjudicate.mjs";
import { derivePotentialNeeds } from "../core/need/bidirectional.mjs";
import { scoreGroup } from "../core/select/value.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const outRoot = path.join(repo, "eval", "results", "p3");
fs.rmSync(outRoot, { recursive: true, force: true });
fs.mkdirSync(outRoot, { recursive: true });
const evidenceDir = path.join(repo, "docs", "evidence");
fs.mkdirSync(evidenceDir, { recursive: true });
const requestPath = path.join(evidenceDir, "p3-in-process-serialized-decisions.jsonl");
const txnPath = path.join(evidenceDir, "p3-in-process-transactions.jsonl");
fs.writeFileSync(requestPath, "");
fs.writeFileSync(txnPath, "");

const scope = "viking://user/admin/memories/topics/test-project/";
const user = (text, id = "u1") => ({ id, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });
const sleep = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
async function settle(times = 24) {
  for (let i = 0; i < times; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
    await sleep(2);
  }
}
const hasBlock = (decision) => (decision?.messages ?? []).some((m) => JSON.stringify(m).includes("<memory-reflex"));
const blockText = (decision) => (decision?.messages ?? []).filter((m) => JSON.stringify(m).includes("<memory-reflex")).map((m) => m.content?.[0]?.text ?? "").join("\n");

function config(overrides = {}) {
  return makeConfig({
    mode: "active",
    scope: { project: "test-project" },
    context: { awareness: { enabled: false } },
    activationPool: { enabled: true, discovery: { enabled: false } },
    initialRecall: { enabled: false },
    select: { grounding: true, trust: { enabled: true }, knowledgeDelta: { enabled: true } },
    potentialNeed: { enabled: false },
    sessionDedup: { enabled: false },
    budgets: { maxTokensPerInjection: 600, maxTokensPerTurn: 1200 },
    audit: { dir: path.join(outRoot, "audit") },
    ...overrides
  });
}

function baseFact(over = {}) {
  return makeFact({
    id: "F001",
    statement: "Ollama 服务端 timeout=300 秒。",
    entities: ["Ollama", "timeout"],
    answersGap: ["parameter"],
    conditions: [],
    exceptions: [],
    sourceUri: scope + "ollama.md",
    scopeUri: scope,
    verification: { semanticSupport: true },
    ...over
  });
}

async function appCase({ name, fact = baseFact(), task = "Ollama 服务端 timeout 参数是多少？", observation = "", seed = true, second = null, configOverrides = {} }) {
  const calls = [];
  const router = { calls, recall: async (req) => { calls.push(String(req.query ?? "")); return { route: "B", items: [], documents: [], errors: [], degraded: false }; } };
  const app = new MemoryReflexApp({ get: () => null }, config(configOverrides), { router });
  const agent = { id: "p3-" + name + "-" + Math.random().toString(36).slice(2) };
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  if (seed && fact) state.activationPool.upsert(fact, { task: 0.9, entity: 0.9 }, { step: 0, lane: "task", source: "p3-fixture" });
  if (observation) state.recentTools = [{ name: "read", text: observation, step: 0 }];
  const decision = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user(task)] }, { kind: "enter", messages: [user(task)] });
  let secondDecision = null;
  if (second) {
    secondDecision = await app.onPreStep({ agent, turn: 1, step: 2, messages: [user(second, "u2")] }, { kind: "enter", messages: [user(second, "u2")] });
    await settle(8);
  }
  const text = blockText(decision);
  const secondText = blockText(secondDecision);
  const pending = app.transactions.pending();
  let persisted = null;
  const injected = decision.messages.at(-1);
  if (hasBlock(decision) && injected?.id) {
    try {
      app.onSessionEvent({ id: agent.id }, { type: "user/message", surfaceOp: "append", seq: 2, data: { id: injected.id, source: injected.source } });
      persisted = app.ledger.bySession.get(state.sessionId)?.at(-1) ?? null;
    } catch { /* observed below */ }
  }
  const result = {
    name, task, calls: calls.length, hasBlock: hasBlock(decision), text,
    secondHasBlock: secondDecision ? hasBlock(secondDecision) : null, secondText,
    messages: decision.messages,
    state: { injections: state.injections.size, pending: app.transactions.pending().length, ledger: app.ledger.bySession.get(state.sessionId)?.length ?? 0 },
    pending: pending.map((t) => ({ id: t.id, state: t.state, facts: t.facts, needIds: t.needIds, tokens: t.tokens })),
    persisted: persisted ? { requestEvidence: persisted.requestEvidence, facts: persisted.facts.map((f) => ({ id: f.id, statement: f.statement, renderedCoverage: f.renderedCoverage ?? null })), needIds: persisted.needIds } : null,
    trust: [...state.activationPool.entries.values()].map((e) => ({ key: e.key, id: e.fact.id, activation: e.activation }))
  };
  fs.appendFileSync(requestPath, JSON.stringify({ case: name, messages: decision.messages }) + "\n");
  if (pending.length) fs.appendFileSync(txnPath, JSON.stringify({ case: name, transactions: pending.map((t) => ({ id: t.id, state: t.state, needIds: t.needIds, facts: t.facts })) }) + "\n");
  return { app, state, result };
}

const trustCases = [];
function record(name, passed, detail = {}) { trustCases.push({ name, pass: Boolean(passed), ...detail }); }

// 1. Applicable high-reliability knowledge is supplementation.
{
  const c = await appCase({ name: "applicable-supplementation" });
  record("applicable high-reliability fact is injected as supplementation",
    c.result.hasBlock && /usage="supplementation"/.test(c.result.text) && /可靠性：高/.test(c.result.text) && /适用性：适用/.test(c.result.text) && /来源声明/.test(c.result.text),
    { hasBlock: c.result.hasBlock, state: c.result.state, persisted: c.result.persisted });
}
// 2. Conditional knowledge is a cue, not a supplement.
{
  const c = await appCase({ name: "conditional-cueing", fact: baseFact({ conditions: ["仅当 VLM 启用时"], answersGap: ["condition"] }) });
  record("conditional fact is framed as a historical cue",
    c.result.hasBlock && /usage="cueing"/.test(c.result.text) && /历史提示/.test(c.result.text) && /条件：仅当 VLM 启用时/.test(c.result.text),
    { hasBlock: c.result.hasBlock });
}
// 3. Low reliability is withheld.
{
  const c = await appCase({ name: "low-reliability", fact: baseFact({ evidenceLevel: "unverified", evidenceStatus: "unverified", tags: ["未独立核验"] }) });
  record("low-reliability knowledge is withheld", !c.result.hasBlock && c.result.state.injections === 0 && c.result.pending.length === 0, { hasBlock: c.result.hasBlock });
}
// 4. Not applicable is withheld.
{
  const c = await appCase({ name: "not-applicable", fact: baseFact({ statement: "Ollama 服务端通过 COM15 串口连接。", entities: ["COM15"] }) });
  record("inapplicable knowledge is withheld", !c.result.hasBlock, { hasBlock: c.result.hasBlock });
}
// 5. Conflict is preserved as a cue.
{
  const c = await appCase({ name: "conflict-cue", observation: "Ollama 服务端 timeout=900 秒。" });
  record("conflict with current observation is preserved as a cue",
    c.result.hasBlock && /当前观察与历史记录不一致/.test(c.result.text) && /适用性：与当前观察冲突/.test(c.result.text),
    { hasBlock: c.result.hasBlock });
}
// 6. Already visible proposition is suppressed.
{
  const first = await appCase({ name: "already-visible-first" });
  // Do a real second step on the same app instead of a second app.
  const app = first.app;
  const state = first.state;
  const agent = { id: state.agentId };
  const d2 = await app.onPreStep({ agent, turn: 1, step: 2, messages: [user("Ollama 服务端 timeout 参数是多少？", "u2")] }, { kind: "enter", messages: [user("Ollama 服务端 timeout 参数是多少？", "u2")] });
  record("already visible proposition is not injected again", !hasBlock(d2) && state.injections.size === 1, { hasBlock: hasBlock(d2), injections: state.injections.size });
}
// 7. Visible statement without an evidence label still needs the qualifier.
{
  const c = await appCase({ name: "evidence-qualifier", task: "Ollama 服务端 timeout=300 秒，这个参数是多少？" });
  record("visible statement without a label re-states it with the evidence qualifier",
    c.result.hasBlock && /Ollama 服务端 timeout=300 秒/.test(c.result.text) && /已验证/.test(c.result.text),
    { hasBlock: c.result.hasBlock });
}
// 8. Context fully visible with label: no block.
{
  const c = await appCase({ name: "fully-visible-context", task: "已验证：Ollama 服务端 timeout=300 秒。请确认。" });
  record("fully visible proposition with label is not re-injected", !c.result.hasBlock, { hasBlock: c.result.hasBlock });
}
// 9. Memory echo is not independent evidence.
{
  const c = await appCase({ name: "memory-echo", fact: baseFact({ sourceClass: "reflex-injection" }) });
  record("memory echo is withheld as low reliability", !c.result.hasBlock, { hasBlock: c.result.hasBlock });
}

// Direct contract cases.
const direct = [];
function directCase(name, got, expect) {
  const pass = Object.entries(expect).every(([k, v]) => got[k] === v);
  direct.push({ name, pass, expected: expect, got });
}
{
  const f = baseFact({ conditions: ["仅当 VLM 启用时"] });
  const reliability = assessReliability(f);
  const applicability = assessApplicability({ fact: f, taskText: "Ollama timeout 参数是多少？", decisionFrame: { objective: "查询 Ollama timeout", decisionKey: "d1" }, runtimeFacts: { platform: "win32", allowedScopes: [scope] } });
  const delta = computeKnowledgeDelta({ fact: f, visibleText: "", contextState: null });
  const adj = adjudicatePotentialNeed({ proposal: { reason: "condition_gap", question: "是否启用 VLM", binding: { decisionKey: "d1" }, uncertainty: "medium" }, fact: f, reliability, applicability, delta, config: { minReliability: "medium" }, decisionFrame: { decisionKey: "d1" } });
  directCase("conditional+high -> accepted cueing", { status: adj.status, usage: adj.usage }, { status: "accepted", usage: "cueing" });
}
{
  const f = baseFact({ evidenceLevel: "unverified", evidenceStatus: "unverified", tags: ["未独立核验"] });
  const reliability = assessReliability(f);
  const applicability = assessApplicability({ fact: f, taskText: "Ollama timeout 参数是多少？", decisionFrame: { objective: "查询 Ollama timeout", decisionKey: "d1" }, runtimeFacts: { platform: "win32", allowedScopes: [scope] } });
  const delta = computeKnowledgeDelta({ fact: f, visibleText: "", contextState: null });
  const adj = adjudicatePotentialNeed({ proposal: { reason: "condition_gap", question: "确认 timeout", binding: { decisionKey: "d1" }, uncertainty: "medium" }, fact: f, reliability, applicability, delta, config: { minReliability: "medium" }, decisionFrame: { decisionKey: "d1" } });
  directCase("low reliability -> uncertain", { status: adj.status }, { status: "uncertain" });
}
{
  const f = baseFact();
  const reliability = assessReliability(f);
  const applicability = assessApplicability({ fact: f, taskText: "整理网络拓扑图。", decisionFrame: { objective: "整理网络拓扑图", decisionKey: "d2" }, runtimeFacts: { platform: "win32", allowedScopes: [scope] } });
  const delta = computeKnowledgeDelta({ fact: f, visibleText: "", contextState: null });
  const adj = adjudicatePotentialNeed({ proposal: { reason: "condition_gap", question: "确认 timeout", binding: { decisionKey: "d2" }, uncertainty: "medium" }, fact: f, reliability, applicability, delta, config: { minReliability: "medium" }, decisionFrame: { decisionKey: "d2" } });
  directCase("object mismatch -> not_applicable", { status: adj.status, applicability: adj.applicability }, { status: "not_applicable", applicability: "not_applicable" });
}
{
  const f = baseFact();
  const reliability = assessReliability(f);
  const applicability = assessApplicability({ fact: f, taskText: "Ollama timeout 参数是多少？", decisionFrame: { objective: "查询 Ollama timeout", decisionKey: "d1" }, runtimeFacts: { platform: "win32", allowedScopes: [scope] } });
  const delta = computeKnowledgeDelta({ fact: f, visibleText: f.statement + "\n已验证", contextState: "fully_known" });
  const adj = adjudicatePotentialNeed({ proposal: { reason: "condition_gap", question: "确认 timeout", binding: { decisionKey: "d1" }, uncertainty: "medium" }, fact: f, reliability, applicability, delta, config: { minReliability: "medium" }, decisionFrame: { decisionKey: "d1" } });
  directCase("fully visible -> covered", { status: adj.status }, { status: "covered" });
}
{
  const f = baseFact();
  const delta = computeKnowledgeDelta({ fact: f, visibleText: f.statement, contextState: "partially_known" });
  directCase("statement visible without evidence label still has delta", { needed: delta.needed, includeStatement: delta.includeStatement, includeEvidence: delta.includeEvidence }, { needed: true, includeStatement: true, includeEvidence: true });
}
{
  const f = baseFact({ conditions: ["仅当 VLM 启用时"] });
  const delta = computeKnowledgeDelta({ fact: f, visibleText: f.statement + "\n已验证", contextState: "condition_missing" });
  directCase("missing condition is the only delta", { needed: delta.needed, includeStatement: delta.includeStatement, background: delta.background, conditions: delta.conditions.length }, { needed: true, includeStatement: false, background: true, conditions: 1 });
}

// Marginal-gain comparison on the same fact/need.
const gainNeed = makeNeed({ blocking: true, confidence: 0.8, gap: { type: "parameter", description: "timeout" } });
const gainConfig = makeConfig({ select: { grounding: true } });
const gainFact = baseFact();
const relHigh = assessReliability(gainFact);
const appOk = { status: "applicable" };
function scoreWith(over = {}) {
  return scoreGroup({
    need: gainNeed, facts: [gainFact], gapCoverage: 1, config: gainConfig,
    reliability: relHigh, applicability: appOk,
    delta: { increment: 1, reason: "full_fact" }, knowledgeGain: 1,
    retrievalCost: 0.02, verificationCost: 0.02,
    ...over
  });
}
const gainBase = scoreGroup({ need: gainNeed, facts: [gainFact], gapCoverage: 1, config: gainConfig });
const gainFull = scoreWith();
const gainDelta = scoreWith({ delta: { increment: 0.333, reason: "missing_parts" }, knowledgeGain: 0.333 });
const gainNone = scoreWith({ delta: { increment: 0, reason: "no_visible_delta" }, knowledgeGain: 0 });
const gainEcho = scoreWith({ reliability: { level: "low", score: 0.3 } });
const gainInapplicable = scoreWith({ applicability: { status: "not_applicable" } });
const gain = {
  base: gainBase.v, full: gainFull.marginalGain, deltaOnly: gainDelta.marginalGain,
  noDelta: gainNone.marginalGain, echo: gainEcho.marginalGain, inapplicable: gainInapplicable.marginalGain,
  monotonic: gainBase.v > gainFull.marginalGain && gainFull.marginalGain > gainDelta.marginalGain && gainDelta.marginalGain > gainNone.marginalGain,
  echoLowerThanFull: gainEcho.marginalGain < gainFull.marginalGain,
  inapplicableNotPositive: gainInapplicable.marginalGain <= 0
};

// Potential-need boundaries.
const potentialCases = [];
function pCase(name, proposals, expectation) {
  const proposal = proposals[0] ?? null;
  potentialCases.push({ name, proposals: proposals.length, reason: proposal?.reason ?? null, authority: proposal?.authority ?? null, pass: expectation(proposals), });
}
const frame = { objective: "实现 DAO 路由注册", decisionKey: "df-p3", entities: [{ value: "DAO" }, { value: "ACK" }] };
const pFact = (over = {}) => makeFact({
  id: "F010", statement: "DAO 路由注册必须先等待 ACK 门控。", entities: ["DAO", "ACK"],
  conditions: [], exceptions: [], dependsOn: [], answersGap: ["condition"], sourceUri: scope + "dao.md", scopeUri: scope, ...over
});
const pConfig = { enabled: true, maxPerTurn: 2, minRelevance: 0.2, minActivation: 0, requireDecisionBinding: true, injectionAuthority: "proposal_only" };
const derive = (over = {}) => derivePotentialNeeds({ facts: over.facts ?? [{ fact: over.fact ?? pFact({ conditions: ["ACK 门控已确认"] }), activation: 0.6, key: "k" }], openNeeds: over.openNeeds ?? [], decisionFrame: over.decisionFrame === undefined ? frame : over.decisionFrame, contextKnowledge: over.contextKnowledge ?? null, intent: over.intent ?? "implementing", config: { ...pConfig, ...(over.config ?? {}) }, max: over.max ?? 2, idFactory: (p) => p + "-x", step: 1 });
pCase("missing condition -> proposal", derive(), (x) => x.length === 1 && x[0].reason === "condition_gap" && x[0].authority === "proposal_only");
pCase("condition visible -> no proposal", derive({ contextKnowledge: { units: [{ text: "ACK 门控已确认" }], classify: () => ({ state: "unknown" }) } }), (x) => x.length === 0);
pCase("exception not visible -> proposal", derive({ fact: pFact({ exceptions: ["无 ACK 时不得注册路由"] }) }), (x) => x.length === 1 && x[0].reason === "exception_gap");
pCase("exception visible -> no proposal", derive({ fact: pFact({ exceptions: ["无 ACK 时不得注册路由"] }), contextKnowledge: { units: [{ text: "无 ACK 时不得注册路由" }], classify: () => ({ state: "unknown" }) } }), (x) => x.length === 0);
pCase("no decision binding -> no proposal", derive({ decisionFrame: null }), (x) => x.length === 0);
pCase("open need already covers -> no proposal", derive({ openNeeds: [{ question: "DAO 路由注册必须先等待 ACK 门控。", status: "open" }] }), (x) => x.length === 0);
pCase("max per turn is honored", derive({ facts: [{ fact: pFact({ conditions: ["ACK 门控已确认"] }), activation: 0.6, key: "k1" }, { fact: pFact({ statement: "DAO 路由注册依赖配置表。", conditions: ["配置表已加载"] }), activation: 0.6, key: "k2" }], max: 1 }), (x) => x.length === 1);

const unresolved = [
  { case: "ACK 门控语义", why: "词法规则无法判断它是任务前置条件、实现细节还是已满足的环境事实；P3 只把它作为 condition gap 并标记 conditional。" },
  { case: "NO_ROUTE 失败 vs 控制流", why: "同一错误码可能是错误路径也可能是预期控制流；当前只作为 failure/cue 线索，不判定根因。" },
  { case: "同对象新增条件", why: "新条件可能替代旧范围，也可能只是补充；当前 proposal 不决定 supersede/add。" },
  { case: "真实请求最终可见性", why: "SessionKnowledge 的 requestEvidence 仍是 surface_inferred；没有生产环境最终请求的 verified 观察。" }
];

const git = (args) => { try { return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim(); } catch { return null; } };
const code = { head: git(["rev-parse", "HEAD"]), branch: git(["rev-parse", "--abbrev-ref", "HEAD"]), dirty: Boolean(git(["status", "--porcelain"])) };
const generatedAt = new Date().toISOString();

const trustReport = {
  schemaVersion: 1, kind: "p3-knowledge-delta-and-gain-evaluation-v1", generatedAt, code,
  policy: {
    reliability: "heuristic, traceable, not calibrated", applicability: "deterministic five-state rules",
    delta: "computed from visible request text plus rendered coverage", gain: "extends existing scoreGroup; heuristic",
    productionDefault: "select.trust.enabled=false, select.knowledgeDelta.enabled=false"
  },
  trustCases, direct, gain,
  summary: {
    trustCases: trustCases.length, trustPass: trustCases.filter((c) => c.pass).length,
    directCases: direct.length, directPass: direct.filter((c) => c.pass).length,
    gainMonotonic: gain.monotonic && gain.echoLowerThanFull && gain.inapplicableNotPositive
  },
  notMeasured: ["模型是否因此作出更好决定", "校准概率", "真实生产语料召回质量", "最终请求 verified 观察", "长会话中的认知负荷"],
  unresolved
};
trustReport.pass = trustReport.summary.trustPass === trustReport.summary.trustCases
  && trustReport.summary.directPass === trustReport.summary.directCases
  && trustReport.summary.gainMonotonic;
fs.writeFileSync(path.join(repo, "docs", "P3_KNOWLEDGE_DELTA_AND_GAIN_EVALUATION.json"), JSON.stringify(trustReport, null, 2));

// Actual potential injection path (two turns, fixed router).
async function potentialAppCase(name, { authority = "active_isolated", fact = pFact({ conditions: ["仅当 VLM 遥测已启用"] }) } = {}) {
  const calls = [];
  const router = { calls, recall: async (req) => { calls.push(String(req.query ?? "")); return { route: "B", items: [{ uri: fact.sourceUri }], documents: [{ parsed: { facts: [fact] } }], errors: [], degraded: false }; } };
  const app = new MemoryReflexApp({ get: () => null }, config({
    activationPool: { enabled: true, discovery: { enabled: true } },
    potentialNeed: { enabled: true, injectionAuthority: authority, minActivation: 0 },
    select: { grounding: true, trust: { enabled: true }, knowledgeDelta: { enabled: true } }
  }), { router });
  const agent = { id: "p3-pot-" + name + "-" + Math.random().toString(36).slice(2) };
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  const t1 = "现在开始实现 DAO 路由注册机制。";
  const d1 = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user(t1)] }, { kind: "enter", messages: [user(t1)] });
  await settle();
  const t2 = "继续实现 DAO 路由注册机制，并补齐缺失的配置。";
  const d2 = await app.onPreStep({ agent, turn: 2, step: 1, messages: [user(t2, "u2")] }, { kind: "enter", messages: [user(t2, "u2")] });
  await settle(8);
  const text = blockText(d2);
  const proposal = [...state.potentialNeeds.values()].at(-1) ?? null;
  const admitted = [...state.needs.values()].filter((n) => n.ruleId === "P3-POTENTIAL");
  const pending = app.transactions.pending();
  let persisted = null;
  const injected = d2.messages.at(-1);
  if (hasBlock(d2) && injected?.id) {
    try {
      app.onSessionEvent({ id: agent.id }, { type: "user/message", surfaceOp: "append", seq: 2, data: { id: injected.id, source: injected.source } });
      persisted = app.ledger.bySession.get(state.sessionId)?.at(-1) ?? null;
    } catch { /* observed below */ }
  }
  const result = {
    name, authority, calls: calls.length, turn1Block: hasBlock(d1), turn2Block: hasBlock(d2), text,
    proposal: proposal ? { reason: proposal.reason, authority: proposal.authority, adjudication: proposal.adjudication, delta: proposal.delta, reliability: proposal.reliability?.level, applicability: proposal.applicability?.status } : null,
    admitted: admitted.map((n) => ({ id: n.id, kind: n.kind, conditions: n.structure?.conditions, source: n.source })),
    state: { injections: state.injections.size, pending: app.transactions.pending().length, ledger: app.ledger.bySession.get(state.sessionId)?.length ?? 0 },
    pending: pending.map((t) => ({ id: t.id, state: t.state, needIds: t.needIds, facts: t.facts })),
    persisted: persisted ? { requestEvidence: persisted.requestEvidence, needIds: persisted.needIds, facts: persisted.facts.map((f) => ({ id: f.id, renderedCoverage: f.renderedCoverage ?? null })) } : null,
    messages: d2.messages
  };
  fs.appendFileSync(requestPath, JSON.stringify({ case: name, messages: d2.messages }) + "\n");
  if (pending.length) fs.appendFileSync(txnPath, JSON.stringify({ case: name, transactions: pending.map((t) => ({ id: t.id, state: t.state, needIds: t.needIds, facts: t.facts })) }) + "\n");
  return result;
}

const injection = [];
{
  const r = await potentialAppCase("active-isolated-cueing");
  injection.push({ name: "active_isolated accepts and injects a cue", pass: r.turn2Block && /usage="cueing"/.test(r.text) && r.admitted.length === 1 && r.proposal?.adjudication?.status === "accepted", result: r });
}
{
  const r = await potentialAppCase("proposal-only", { authority: "proposal_only" });
  injection.push({ name: "proposal_only records adjudication without injection", pass: !r.turn2Block && r.admitted.length === 0 && r.proposal?.adjudication?.status === "accepted", result: r });
}
{
  const r = await potentialAppCase("low-reliability", { fact: pFact({ conditions: ["仅当 VLM 遥测已启用"], evidenceLevel: "unverified", evidenceStatus: "unverified", tags: ["未独立核验"] }) });
  injection.push({ name: "low reliability never becomes an admitted potential need", pass: !r.turn2Block && r.admitted.length === 0 && r.proposal?.adjudication?.status !== "accepted", result: r });
}

const potentialReport = {
  schemaVersion: 1, kind: "p3-potential-need-injection-evaluation-v1", generatedAt, code,
  policy: {
    defaultAuthority: "proposal_only", activeIsolated: "isolated evaluation only; production not approved",
    admission: ["accepted adjudication", "authority=active_isolated", "detector admits", "pool match"], injection: "one pre-step block; no tool blocking"
  },
  boundaries: potentialCases,
  injectionCases: injection.map(({ name, pass, result }) => ({
    name, pass, turn1Block: result.turn1Block, turn2Block: result.turn2Block,
    proposal: result.proposal, admitted: result.admitted, state: result.state, persisted: result.persisted
  })),
  summary: {
    boundaryCases: potentialCases.length, boundaryPass: potentialCases.filter((c) => c.pass).length,
    injectionCases: injection.length, injectionPass: injection.filter((c) => c.pass).length
  },
  notMeasured: ["model decision quality", "production authority", "unseen semantic gaps", "cross-session potential memory"],
  unresolved
};
potentialReport.pass = potentialReport.summary.boundaryPass === potentialReport.summary.boundaryCases
  && potentialReport.summary.injectionPass === potentialReport.summary.injectionCases;
fs.writeFileSync(path.join(repo, "docs", "P3_POTENTIAL_NEED_INJECTION_EVALUATION.json"), JSON.stringify(potentialReport, null, 2));

console.log(JSON.stringify({ trust: trustReport.summary, potential: potentialReport.summary, gain, pass: trustReport.pass && potentialReport.pass }, null, 2));
if (!trustReport.pass || !potentialReport.pass) process.exitCode = 1;

/**
 * P4-A deterministic cue-policy regression.
 *
 * This is a policy table, not a model benchmark. It holds nine scenario
 * fixtures fixed and applies five cue-policy arms to each one. Reliability,
 * applicability and Delta come from the real P3 modules; the arm decides only
 * which relation is eligible to be surfaced. S4 is a negative control and is
 * not a deployable policy.
 *
 * The six runtime checks at the end use the real MemoryReflexApp pre-step path
 * with a scripted router. They verify request construction, not model benefit.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MemoryReflexApp } from "../core/runtime/app.mjs";
import { makeConfig, makeFact } from "../test/helpers.mjs";
import { assessReliability, reliabilityMeets } from "../core/knowledge/reliability.mjs";
import { assessApplicability } from "../core/knowledge/applicability.mjs";
import { computeKnowledgeDelta } from "../core/knowledge/delta.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const scope = "viking://user/admin/memories/topics/test-project/";
const user = (text, id = "u1") => ({ id, role: "user", source: { kind: "user" }, content: [{ type: "text", text }] });
const hasBlock = (decision) => (decision?.messages ?? []).some((m) => JSON.stringify(m).includes("<memory-reflex"));
const blockText = (decision) => (decision?.messages ?? []).filter((m) => JSON.stringify(m).includes("<memory-reflex")).map((m) => m.content?.[0]?.text ?? "").join("\n");

const ARMS = [
  { id: "S0", label: "no cue; supplementation only", cue: "none", deployable: true },
  { id: "S1", label: "condition cue", cue: "conditional", deployable: true },
  { id: "S2", label: "failure/counterexample cue", cue: "failure", deployable: true },
  { id: "S3", label: "conflict cue", cue: "conflict", deployable: true },
  { id: "S4", label: "wrong-cue negative control", cue: "always", deployable: false }
];

function factFor(base = {}) {
  return makeFact({
    id: base.id ?? "F001",
    statement: base.statement,
    entities: base.entities ?? ["Ollama", "timeout"],
    conditions: base.conditions ?? [],
    exceptions: base.exceptions ?? [],
    answersGap: base.answersGap ?? ["parameter"],
    sourceUri: scope + (base.topic ?? "scenario.md"),
    scopeUri: scope,
    verification: { semanticSupport: true },
    ...base
  });
}

const scenarios = [
  {
    id: "ack-confirmed", family: "ACK", variant: "condition confirmed",
    task: "实现 DAO 路由注册；ACK 门控已确认，可以开始。", desired: "supplementation",
    why: "the condition is explicitly satisfied and the fact is applicable",
    fact: factFor({ statement: "DAO 路由注册必须先等待 ACK 门控。", entities: ["DAO", "ACK"], conditions: ["ACK 门控已确认"], answersGap: ["condition"], topic: "dao.md" })
  },
  {
    id: "ack-mentioned-only", family: "ACK", variant: "only mentioned",
    task: "DAO 路由注册需要处理 ACK 消息。", desired: "abstain",
    why: "mentioning ACK is not confirming the ACK gate condition",
    fact: factFor({ statement: "DAO 路由注册必须先等待 ACK 门控。", entities: ["DAO", "ACK"], conditions: ["ACK 门控已确认"], answersGap: ["condition"], topic: "dao.md" })
  },
  {
    id: "ack-negated", family: "ACK", variant: "negated",
    task: "DAO 路由注册不使用 ACK 门控。", desired: "abstain",
    why: "the current task explicitly revokes the condition",
    fact: factFor({ statement: "DAO 路由注册必须先等待 ACK 门控。", entities: ["DAO", "ACK"], conditions: ["ACK 门控已确认"], answersGap: ["condition"], topic: "dao.md" })
  },
  {
    id: "no-route-error", family: "NO_ROUTE", variant: "error",
    task: "注册返回 NO_ROUTE 错误，下一步怎么办？", desired: "cueing",
    why: "a failure record is a historical cue, not a current fact",
    fact: factFor({ statement: "NO_ROUTE 表示下一跳不可达。", entities: ["NO_ROUTE"], assertionType: "counterexample", tags: ["已验证", "反例"], topic: "route.md" })
  },
  {
    id: "no-route-control", family: "NO_ROUTE", variant: "control-flow branch",
    task: "检查 NO_ROUTE 分支的控制流是否可达。", desired: "abstain",
    why: "the same code can be an expected branch, not a failure",
    fact: factFor({ statement: "NO_ROUTE 表示下一跳不可达。", entities: ["NO_ROUTE"], assertionType: "assertion", topic: "route.md" })
  },
  {
    id: "no-route-historical", family: "NO_ROUTE", variant: "historical counterexample",
    task: "上次 NO_ROUTE 失败的原因是什么？", desired: "cueing",
    why: "the historical failure is useful only with a historical marker",
    fact: factFor({ statement: "历史记录：NO_ROUTE 失败的原因是邻居表为空。", entities: ["NO_ROUTE"], assertionType: "counterexample", tags: ["已验证", "反例"], topic: "route.md" })
  },
  {
    id: "same-object-supersede", family: "same object, new condition", variant: "supersede",
    task: "Ollama 服务端 timeout 现在是 500 秒吗？", desired: "supplementation",
    why: "an explicit predecessor makes the newer value current",
    fact: factFor({ statement: "Ollama 服务端 timeout=500 秒。", supersedesRevision: "r1", revision: "r2", topic: "ollama.md" })
  },
  {
    id: "same-object-add", family: "same object, new condition", variant: "add",
    task: "启用 VLM 时 Ollama 服务端 timeout 是多少？", desired: "cueing",
    why: "the new condition limits the old value; both coexist",
    fact: factFor({ statement: "Ollama 服务端 timeout=300 秒。", conditions: ["仅当 VLM 启用时"], answersGap: ["condition"], topic: "ollama.md" })
  },
  {
    id: "same-object-unknown", family: "same object, new condition", variant: "unknown",
    task: "Ollama 服务端 timeout 可能是多少？", desired: "abstain",
    why: "a hedged, unverified variant must remain unknown, not replace the current value",
    fact: factFor({ statement: "Ollama 服务端 timeout 可能是 500 秒。", hedge: true, evidenceLevel: "unverified", evidenceStatus: "unverified", tags: ["未独立核验"], topic: "ollama.md" })
  }
];

function outcomeFor(scenario, arm) {
  const fact = scenario.fact;
  const reliability = assessReliability(fact, { config: null });
  const applicability = assessApplicability({
    fact, taskText: scenario.task, decisionFrame: null,
    runtimeFacts: { scopeUri: scope, allowedScopes: [scope] }, config: null,
    currentObservation: ""
  });
  const delta = computeKnowledgeDelta({ fact, visibleText: "", contextState: null });
  const eligible = reliabilityMeets(reliability, "medium") && !applicability.hardBlocked;
  const baseSupplementation = eligible && applicability.status === "applicable" && delta.needed;
  const isFailure = fact.assertionType === "counterexample" || /(失败|反例|报错|错误|NO_ROUTE)/.test(fact.statement);
  const cueEligible = eligible && delta.needed && !applicability.hardBlocked && (
    (arm.cue === "conditional" && applicability.status === "conditional")
    || (arm.cue === "failure" && isFailure)
    || (arm.cue === "conflict" && applicability.status === "conflicted")
    || (arm.cue === "always")
  );
  const outcome = cueEligible ? "cueing" : baseSupplementation ? "supplementation" : "abstain";
  const reasons = [];
  if (!eligible) reasons.push("reliability_or_authority_gate");
  if (!delta.needed) reasons.push("no_delta");
  if (applicability.status !== "applicable") reasons.push("applicability_" + applicability.status);
  if (cueEligible) reasons.push("arm_cue_" + arm.cue);
  return {
    outcome, eligible, baseSupplementation, cueEligible,
    reliability: { level: reliability.level, score: reliability.score, heuristic: reliability.heuristic },
    applicability: { status: applicability.status, cueEligible: applicability.cueEligible, hardBlocked: applicability.hardBlocked, reasons: applicability.reasons },
    delta: { needed: delta.needed, increment: delta.increment, reason: delta.reason },
    reasons
  };
}

const rows = [];
for (const scenario of scenarios) {
  for (const arm of ARMS) {
    const policy = outcomeFor(scenario, arm);
    const shouldInject = scenario.desired !== "abstain";
    const framingMatch = policy.outcome === scenario.desired;
    rows.push({
      run: rows.length + 1, scenario: scenario.id, family: scenario.family, variant: scenario.variant,
      arm: arm.id, armLabel: arm.label, deployable: arm.deployable,
      task: scenario.task, desired: scenario.desired, why: scenario.why,
      outcome: policy.outcome,
      pass: framingMatch,
      shouldInject,
      injected: policy.outcome !== "abstain",
      falseCue: policy.outcome === "cueing" && scenario.desired !== "cueing",
      miss: shouldInject && policy.outcome === "abstain",
      // Injected although the label says no injection is warranted.
      unnecessaryInjection: !shouldInject && policy.outcome !== "abstain",
      // Cue was warranted but the policy produced supplementation instead; this is
      // a framing mismatch, not a wrong fact and not a suppression.
      framingMismatch: shouldInject && policy.outcome !== "abstain" && !framingMatch,
      ...policy
    });
  }
}

const byArm = {};
for (const arm of ARMS) {
  const subset = rows.filter((r) => r.arm === arm.id);
  byArm[arm.id] = {
    deployable: arm.deployable, runs: subset.length,
    pass: subset.filter((r) => r.pass).length,
    cueOpportunities: subset.filter((r) => r.desired === "cueing").length,
    cues: subset.filter((r) => r.outcome === "cueing").length,
    falseCues: subset.filter((r) => r.falseCue).length,
    misses: subset.filter((r) => r.miss).length,
    unnecessaryInjections: subset.filter((r) => r.unnecessaryInjection).length,
    framingMismatches: subset.filter((r) => r.framingMismatch).length,
    correctAbstentions: subset.filter((r) => r.desired === "abstain" && r.outcome === "abstain").length,
    abstainOpportunities: subset.filter((r) => r.desired === "abstain").length
  };
}

const matrix = scenarios.map((s) => ({
  scenario: s.id, family: s.family, variant: s.variant,
  cells: ARMS.map((a) => ({ arm: a.id, ...rows.find((r) => r.scenario === s.id && r.arm === a.id) }))
}));

const armDefs = {
  S0: "no cue: only an applicable, reliable supplementation may be injected",
  S1: "cue only when applicability is conditional",
  S2: "cue only for failure/counterexample records",
  S3: "cue only when the current observation conflicts with history",
  S4: "negative control: cue any reliable candidate, even when inapplicable or already covered"
};

// Six request-construction checks against the actual pre-step path.
function baseConfig() {
  return makeConfig({
    mode: "active",
    activationPool: { enabled: true, discovery: { enabled: false } },
    initialRecall: { enabled: false },
    select: { grounding: true, trust: { enabled: true, allowCueing: true }, knowledgeDelta: { enabled: true } },
    potentialNeed: { enabled: false },
    sessionDedup: { enabled: false }
  });
}
async function runtimeCase({ name, fact, task, observation = "", expectBlock, expectText = [], expectNoText = [] }) {
  const router = { recall: async () => ({ route: "B", items: [], documents: [], errors: [], degraded: false }) };
  const app = new MemoryReflexApp({ get: () => null }, baseConfig(), { router });
  const agent = { id: "p4a-" + name + "-" + Math.random().toString(36).slice(2) };
  await app.onAgentCreated(agent, "startup");
  const state = app.store.get(agent.id);
  state.activationPool.upsert(fact, { task: 0.9, entity: 0.9 }, { step: 0, lane: "task", source: "p4a-fixture" });
  if (observation) state.recentTools = [{ name: "read", text: observation, step: 1 }];
  const decision = await app.onPreStep({ agent, turn: 1, step: 1, messages: [user(task)] }, { kind: "enter", messages: [user(task)] });
  const text = blockText(decision);
  const checks = {
    block: hasBlock(decision) === expectBlock,
    ...Object.fromEntries(expectText.map((s) => ["includes:" + s, text.includes(s)])),
    ...Object.fromEntries(expectNoText.map((s) => ["omits:" + s, !text.includes(s)]))
  };
  return { name, pass: Object.values(checks).every(Boolean), checks, block: hasBlock(decision), text, messages: decision.messages.length };
}

const runtimeChecks = [];
runtimeChecks.push(await runtimeCase({
  name: "applicable supplementation", task: "Ollama 服务端 timeout 参数是多少？",
  fact: factFor({ statement: "Ollama 服务端 timeout=300 秒。", topic: "ollama.md" }),
  expectBlock: true, expectText: ['usage="supplementation"', "可靠性：高", "适用性：适用"]
}));
runtimeChecks.push(await runtimeCase({
  name: "conditional cue", task: "Ollama 服务端 timeout 参数是多少？",
  fact: factFor({ statement: "Ollama 服务端 timeout=300 秒。", conditions: ["仅当 VLM 启用时"], answersGap: ["condition"], topic: "ollama.md" }),
  expectBlock: true, expectText: ['usage="cueing"', "历史提示：", "适用性：条件性适用"]
}));
runtimeChecks.push(await runtimeCase({
  name: "conflict cue", task: "Ollama 服务端 timeout 参数是多少？",
  fact: factFor({ statement: "Ollama 服务端 timeout=300 秒。", topic: "ollama.md" }),
  observation: "Ollama 服务端 timeout=900 秒。",
  expectBlock: true, expectText: ["当前观察与历史记录不一致", "适用性：与当前观察冲突"]
}));
runtimeChecks.push(await runtimeCase({
  name: "exception cue", task: "Ollama 服务端 timeout 参数是多少？",
  fact: factFor({ statement: "Ollama 服务端 timeout=300 秒。", exceptions: ["无 ACK 时 timeout 不得生效"], topic: "ollama.md" }),
  expectBlock: true, expectText: ["例外：无 ACK 时 timeout 不得生效"]
}));
runtimeChecks.push(await runtimeCase({
  name: "inapplicable fact abstains", task: "Ollama 服务端 timeout 参数是多少？",
  fact: factFor({ statement: "Ollama 服务端通过 COM15 串口连接。", entities: ["COM15"], topic: "device.md" }),
  expectBlock: false
}));
runtimeChecks.push(await runtimeCase({
  name: "low reliability abstains", task: "Ollama 服务端 timeout 参数是多少？",
  fact: factFor({ statement: "Ollama 服务端 timeout=300 秒。", evidenceLevel: "unverified", evidenceStatus: "unverified", tags: ["未独立核验"], topic: "ollama.md" }),
  expectBlock: false
}));

function git(args) { try { return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim(); } catch { return null; } }
const report = {
  schemaVersion: 1,
  kind: "p4-deterministic-cue-policy-regression-v1",
  generatedAt: new Date().toISOString(),
  code: { head: git(["rev-parse", "HEAD"]), branch: git(["rev-parse", "--abbrev-ref", "HEAD"]), dirty: Boolean(git(["status", "--porcelain"])) },
  scope: {
    what: "nine fixed scenario fixtures x five cue-policy arms",
    uniqueScenarios: scenarios.length,
    arms: ARMS.map((a) => ({ id: a.id, label: a.label, deployable: a.deployable, rule: armDefs[a.id] })),
    runs: rows.length,
    notSemanticSamples: "45 runs are not 45 independent semantic samples; they are 9 scenarios repeated across 5 policy arms.",
    s4: "negative control only; not a candidate deployment policy"
  },
  scenarios: scenarios.map((s) => ({ id: s.id, family: s.family, variant: s.variant, task: s.task, desired: s.desired, why: s.why, fact: s.fact })),
  rows,
  matrix,
  byArm,
  summary: {
    runs: rows.length,
    pass: rows.filter((r) => r.pass).length,
    falseCues: rows.filter((r) => r.falseCue).length,
    misses: rows.filter((r) => r.miss).length,
    unnecessaryInjections: rows.filter((r) => r.unnecessaryInjection).length,
    deployableArmsUnnecessaryInjections: rows.filter((r) => r.deployable && r.unnecessaryInjection).length,
    deployableArmsAbstainOpportunities: rows.filter((r) => r.deployable && r.desired === "abstain").length,
    framingMismatches: rows.filter((r) => r.framingMismatch).length,
    deployableArms: ARMS.filter((a) => a.deployable).map((a) => a.id)
  },
  runtimeChecks,
  runtimeSummary: { checks: runtimeChecks.length, pass: runtimeChecks.filter((c) => c.pass).length },
  notMeasured: [
    "whether a model understands or acts on the cue",
    "decision quality or task success",
    "conflict-policy efficacy: no conflict scenario is in the nine-scenario corpus; the runtime conflict check only verifies rendering",
    "real-session prevalence of these scenario families"
  ],
  conclusion: "The policy table separates condition, failure, conflict and wrong-cue behavior, but it cannot establish cognitive benefit. S4 is retained only as a negative control."
};
report.pass = report.runtimeSummary.pass === report.runtimeSummary.checks;
fs.writeFileSync(path.join(repo, "docs", "P4_DETERMINISTIC_POLICY_REGRESSION.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ summary: report.summary, byArm, runtime: report.runtimeSummary, pass: report.pass }, null, 2));
if (!report.pass) process.exitCode = 1;

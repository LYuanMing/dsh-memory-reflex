/**
 * Deterministic P2 knowledge-driven Need perception cases.
 *
 * These cases exercise the derivation boundary only. A proposal is never a
 * Need, never an injection and never a tool block; potential remains
 * proposal_only until P3 supplies an applicability/reliability contract.
 */
import fs from "node:fs";
import path from "node:path";
import { derivePotentialNeeds } from "../core/need/bidirectional.mjs";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const out = path.join(repo, "docs", "P2_NEED_PERCEPTION_EVALUATION.json");

const baseConfig = {
  enabled: true, maxPerTurn: 2, minRelevance: 0.25, minActivation: 0,
  requireDecisionBinding: true, injectionAuthority: "proposal_only"
};
const frame = { objective: "实现 DAO 路由注册", decisionKey: "df-p2", entities: [{ value: "DAO" }, { value: "ACK" }] };
let seq = 0;
const idFactory = (p) => p + "-" + (++seq);

function fact(over = {}) {
  return {
    id: over.id ?? "F001", statement: over.statement ?? "DAO 路由注册必须先等待 ACK 门控。",
    entities: over.entities ?? ["DAO", "ACK"], conditions: over.conditions ?? [],
    exceptions: over.exceptions ?? [], dependsOn: over.dependsOn ?? [],
    sourceUri: over.sourceUri ?? "viking://user/admin/memories/topics/fixture/dao.md",
    answersGap: over.answersGap ?? ["condition"], ...over
  };
}
function run(over = {}) {
  seq = 0;
  return derivePotentialNeeds({
    facts: over.facts ?? [{ fact: over.fact ?? fact({ conditions: ["ACK 门控已确认"] }), activation: 0.5, key: "k" }],
    openNeeds: over.openNeeds ?? [],
    decisionFrame: over.decisionFrame === undefined ? frame : over.decisionFrame,
    contextKnowledge: over.contextKnowledge ?? null,
    intent: over.intent ?? "implementing",
    config: { ...baseConfig, ...(over.config ?? {}) },
    max: over.max ?? 2, idFactory, step: 1
  });
}

const cases = [];
function record(name, expected, got, detail = "") {
  const actual = got.length ? got[0].reason : "none";
  cases.push({
    name, expected, actual, pass: actual === expected,
    proposalCount: got.length,
    authority: got[0]?.authority ?? null,
    status: got[0]?.status ?? null,
    question: got[0]?.question ?? null,
    detail
  });
}

record("missing condition on a task-relevant activated fact",
  "condition_gap",
  run({ fact: fact({ conditions: ["ACK 门控已确认"] }) }));

record("condition already present in the visible context",
  "none",
  run({
    fact: fact({ conditions: ["ACK 门控已确认"] }),
    contextKnowledge: { units: [{ text: "ACK 门控已确认" }], classify: () => ({ state: "unknown" }) }
  }));

record("historical exception without a condition field",
  "exception_gap",
  run({ fact: fact({ conditions: [], exceptions: ["无 ACK 时不得注册路由"] }) }));

record("unconfirmed dependency",
  "dependency_gap",
  run({ fact: fact({ conditions: [], exceptions: [], dependsOn: [{ id: "F000" }] }) }));

record("live conflict against visible context",
  "conflict_gap",
  run({
    fact: fact({ conditions: [], exceptions: [], dependsOn: [] }),
    contextKnowledge: { units: [], classify: () => ({ state: "conflicted", reason: "当前值 5000 与历史值 3000 冲突" }) }
  }));

record("repeated failure in an implementing task",
  "failure_gap",
  run({
    fact: fact({ statement: "上次实现 DAO 路由注册失败，出现 NO_ROUTE。", conditions: [], exceptions: [], dependsOn: [] }),
    intent: "implementing"
  }));

record("relevant fact already covered by an open Need",
  "none",
  run({
    fact: fact({ conditions: ["ACK 门控已确认"] }),
    openNeeds: [{ question: "DAO 路由注册必须先等待 ACK 门控。", status: "open" }]
  }));

record("relevant fact without a task or decision binding",
  "none",
  run({ decisionFrame: null }));

record("neutral fact with no gap, conflict or failure",
  "none",
  run({ fact: fact({ statement: "DAO 路由表有 12 行。", conditions: [], exceptions: [], dependsOn: [] }) }));

record("no activated candidate",
  "none",
  run({ facts: [] }));

record("disabled potentialNeed produces nothing",
  "none",
  run({ facts: [{ fact: fact({ conditions: ["ACK 门控已确认"] }), activation: 0.5, key: "k" }], config: { enabled: false } }));

const unresolved = [
  {
    case: "ACK 门控已确认",
    why: "无法从字符串判断它是任务前置条件、实现细节还是已经满足的环境事实；当前按 lexical/context 缺失提出 proposal。"
  },
  {
    case: "NO_ROUTE 失败",
    why: "同一错误码可能是错误路径也可能是预期控制流；当前只把它作为 failure_gap 线索，不判定根因。"
  },
  {
    case: "同对象新增条件",
    why: "新条件可能替代旧范围，也可能只是补充；当前 proposal 不决定 supersede/add。"
  }
];

const report = {
  schemaVersion: 1,
  kind: "p2-need-perception-evaluation-v1",
  generatedAt: new Date().toISOString(),
  policy: {
    authority: "proposal_only",
    injectionAuthority: false,
    requires: ["current task/decision binding", "missing context or concrete gap", "activated candidate source", "impact", "uncertainty", "mis-prompt risk"]
  },
  cases,
  summary: {
    total: cases.length,
    pass: cases.filter((c) => c.pass).length,
    fail: cases.filter((c) => !c.pass).length,
    proposals: cases.filter((c) => c.proposalCount > 0).length,
    abstentions: cases.filter((c) => c.proposalCount === 0).length
  },
  unresolved
};
report.pass = report.summary.fail === 0;
fs.writeFileSync(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ok: report.pass, ...report.summary }, null, 2));
if (!report.pass) process.exitCode = 1;

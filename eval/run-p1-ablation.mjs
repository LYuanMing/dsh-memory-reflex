/**
 * Aggregate the controlled I0-I3 ablation and the real-DSH request runs.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const controlledPath = path.join(repo, "eval", "results", "p1-controlled", "P1_EVALUATION.json");
const controlled = JSON.parse(fs.readFileSync(controlledPath, "utf8"));

function git(args) {
  try { return execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim(); } catch { return null; }
}

const arms = ["I0", "I1", "I2", "I3"];
const real = {};
for (const arm of arms) {
  const dir = path.join(repo, "eval", "results", "p1-ablation", arm);
  const file = path.join(dir, "observation.json");
  if (!fs.existsSync(file)) { real[arm] = { missing: true }; continue; }
  const obs = JSON.parse(fs.readFileSync(file, "utf8"));
  const byName = Object.fromEntries((obs.scenarios ?? []).map((s) => [s.name, s]));
  const mainBlocks = (s) => (s?.lmLRequests ?? []).filter((r) => r.kind === "main").reduce((n, r) => n + r.blockCount, 0);
  const first = byName["first-user-turn"];
  const resume = byName["resume-same-session"];
  const fresh = byName["new-session-same-question"];
  const tool = byName["tool-error-next-step"];
  const unrelated = byName["unrelated-new-session"];
  const rawFile = path.join(dir, "serialized-requests.jsonl");
  const rawLines = fs.existsSync(rawFile) ? fs.readFileSync(rawFile, "utf8").trim().split("\n").filter(Boolean).length : 0;
  real[arm] = {
    arm: obs.arm ?? arm,
    scenarios: Object.fromEntries(Object.entries(byName).map(([k, s]) => [k, {
      exitCode: s.exitCode, ovCalls: s.ovCalls, mainBlocks: mainBlocks(s),
      mainRequests: (s.lmLRequests ?? []).filter((r) => r.kind === "main").length
    }])),
    checks: obs.checks ?? null,
    rawRequestLines: rawLines,
    firstRequestMemoryBlocks: mainBlocks(first),
    resumeMemoryBlocks: mainBlocks(resume),
    freshSessionMemoryBlocks: mainBlocks(fresh),
    toolErrorOvCalls: tool?.ovCalls ?? null,
    unrelatedOvCalls: unrelated?.ovCalls ?? null
  };
}

const report = {
  schemaVersion: 1,
  kind: "p1-i0-i3-evaluation-v1",
  generatedAt: new Date().toISOString(),
  code: {
    head: git(["rev-parse", "HEAD"]),
    branch: git(["rev-parse", "--abbrev-ref", "HEAD"]),
    dirty: Boolean(git(["status", "--porcelain"]))
  },
  arms: {
    I0: "旧 B0：mode off，无 P0 State/IR/Pool",
    I1: "P0 State：mode active，无 IR/Pool",
    I2: "P0 State + Initial Recall：Pool 关闭",
    I3: "P0 State + Initial Recall + Activation Pool：discovery 开启"
  },
  controlled: {
    path: path.relative(repo, controlledPath).split(path.sep).join("/"),
    pass: controlled.pass,
    checks: controlled.checks,
    arms: controlled.arms
  },
  realDsh: {
    cli: "D:/DSHarness/resources/runtime/cli/bin/dsh.cmd",
    note: "每个 scenario 是一个独立 CLI 进程；同 session 只复用持久化历史，不保留进程内 activation pool。",
    arms: real
  },
  checks: {
    controlled_ablation_passes: controlled.pass,
    real_I0_no_memory: real.I0?.firstRequestMemoryBlocks === 0 && real.I0?.unrelatedOvCalls === 0,
    real_I1_recall_without_first_request_block: real.I1?.firstRequestMemoryBlocks === 0 && (real.I1?.scenarios?.["first-user-turn"]?.ovCalls ?? 0) >= 1,
    real_I2_first_request_block: (real.I2?.firstRequestMemoryBlocks ?? 0) >= 1,
    real_I3_first_request_block: (real.I3?.firstRequestMemoryBlocks ?? 0) >= 1,
    real_I3_pool_prefetch_visible: (real.I3?.scenarios?.["first-user-turn"]?.ovCalls ?? 0) >= 2
  },
  notMeasured: [
    "模型认知收益（scripted provider 固定回答，不评估答案正确性）",
    "跨进程 activation pool 复用（CLI 每个 scenario 新进程）",
    "Task Success / 用户可用性",
    "生产配置、生产 Active、Tier2/L2、生产 sessionDedup",
    "I0-I3 之外的负载、长任务、并发与资源压力"
  ],
  caveat: [
    "controlled 结果来自真实 MemoryReflexApp，但 retrieval 是固定 mock router。",
    "realDsh 结果来自真实 DSH Agent Loop、Session、pre-step hook 与序列化请求；provider 是脚本化 OpenAI-compatible endpoint，不调用模型。",
    "realDsh 的 OpenViking 是一个固定 fixture topic；不证明真实语料上的召回质量。",
    "I3 首轮多出的一次 backend call 是 Candidate Discovery prefetch，不是注入；配对收益需在同一进程内后续 Need 才能体现，controlled 已单独测量。"
  ]
};
report.pass = Object.values(report.checks).every(Boolean);
fs.writeFileSync(path.join(repo, "docs", "P1_EVALUATION.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.checks, null, 2));
console.log("pass=" + report.pass);

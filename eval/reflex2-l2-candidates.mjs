import fs from "node:fs";
import { SemanticAssessor } from "../core/select/semantic.mjs";
const cred = fs.readFileSync("C:/Users/LYM/.dsh/.credentials.yaml", "utf8");
const key = cred.match(/^\s*OPENCODE_GO_2_API_KEY:\s*(.+)\s*$/m)?.[1]?.trim().replace(/^["']|["']$/g, "");
if (!key) throw new Error("key unavailable");
process.env.OPENCODE_GO_2_API_KEY = key;
const base = "https://opencode.ai/inference/go/v1/chat/completions";
import crypto from "node:crypto";
const assessor = new SemanticAssessor({ tier2: { enabled: true, endpoint: base, model: "deepseek-v4.1-flash", apiKeyEnv: "OPENCODE_GO_2_API_KEY", reasoningEffort: "none", headers: { "x-opencode-session": crypto.randomUUID() } }, budgets: { tier2TimeoutMs: 60000 } });
const candidates = [
  { id: "F17dba49c9e", nativeId: "F124", statement: "E2 唯一拦路石：控制器能否在应用指定的 ES 时刻发射，还是每次发射都被吸附到实测 326 计数 ≈ 40.8 ms 的固定准入栅格。PASS = 发射跟随 ES 时刻（TSCH 才立得住）；FAIL = 仍锁栅格，则架构 (ii) 作为 TSCH 载体未被证明，需重新裁决。", answersGap: [], evidenceLevel: "observation", evidenceStatus: "observation", lifecycle: "current", conditions: [], exceptions: [], sourceUri: "viking://user/admin/memories/topics/sparklink-eval/hi2821-rf-engine.md", needIds: ["need-844e"] },
  { id: "F0ec07f147e", nativeId: "F215", statement: "元素只有 6 B，时刻字段只有 (elt[16]&0xFF)<<8 共 8 位，装不下 27 位 GLE 时钟 ⇒ 引擎必须从别处取高位（内部「最后一次被编程的时刻」或 SED 的 +0xA0/+0xA2 窗口基准）；若高位来源在我们这条路径上为空/过期，引擎会算出目标在「过去」而静默丢弃。", answersGap: ["condition", "failure_cause", "counterexample"], evidenceLevel: "assumption", evidenceStatus: "assumption", lifecycle: "current", conditions: ["原文含条件/前提"], exceptions: [], sourceUri: "viking://user/admin/memories/topics/sparklink-eval/hi2821-rf-engine.md", needIds: ["need-844e"] },
  { id: "Fd4fbb34f78", nativeId: "F023", statement: "urgent=0：元素插入普通就绪链 0x404C8，经过任务链、已编程元素及就绪链相关检查；插入成功后调用 es_finetimer_refresh，交由 ES 引擎按时间推进。", answersGap: ["parameter"], evidenceLevel: "conclusion", evidenceStatus: "conclusion", lifecycle: "current", conditions: [], exceptions: [], sourceUri: "viking://user/admin/memories/topics/sparklink-eval/hi2821-rf-engine.md", needIds: ["need-844e"] },
  { id: "F49767351ad", nativeId: "F001", statement: "应用指定 ES 时刻发射要求控制器在元素到期前完成编程，并依赖 GLE 时钟高位的有效来源。", answersGap: ["condition"], evidenceLevel: "conclusion", evidenceStatus: "conclusion", lifecycle: "current", conditions: [], exceptions: [], sourceUri: "viking://user/admin/memories/topics/sparklink-eval/hi2821-rf-engine.md", needIds: ["need-844e"] },
  { id: "F9d2db24787", nativeId: "F100", statement: "TSCH 精准定时需要 125 us 时隙边界和稳定的射频驱动。", answersGap: ["condition"], evidenceLevel: "observation", evidenceStatus: "observation", lifecycle: "current", conditions: [], exceptions: [], sourceUri: "viking://user/admin/memories/topics/sparklink-eval/hi2821-rf-engine.md", needIds: ["need-19870"] }
];
const needs = [
  { id: "need-844e", question: "Hi2821 的射频引擎在应用指定 ES 时刻发射的可行边界是什么？", kind: "constraint", gap: "condition", blocking: true, focus: "Hi2821", requiredAttribute: "condition" },
  { id: "need-19870", question: "在不读取整份文档的前提下，回答：Hi2821 的射频引擎在应用指定 ES 时刻发射的可行边界是什么？", kind: "knowledge", gap: "parameter", blocking: true, focus: "Hi2821", requiredAttribute: "parameter" }
];
const caseRecord = {
  id: "p13b-f124-f215-f023",
  taskContext: { primary_goal: "判断 Hi2821 射频引擎在应用指定 ES 时刻发射的可行边界", task_generation: 0, current_step: "step 1 调查", plan: [], recent_tools: [], constraints: ["不得读取整份文档", "禁止虚构硬件实测"] },
  decisionContext: { objective: "判断 ES 时刻发射的可行边界", pending: "确认控制器能否按应用指定时刻发射", status: "blocked", known: 0, missing: 2 },
  visibleContext: [],
  needs,
  candidates,
  l1: { decision: "abstain", groups: [], abstained: [{ need: "need-844e", reason: "gap_not_covered" }, { need: "need-19870", reason: "gap_not_covered" }], rejected: [{ need: "need-844e", reason: "entity_mismatch", facts: ["F17dba49c9e"] }, { need: "need-844e", reason: "low_relevance", facts: ["F0ec07f147e", "Fd4fbb34f78"] }] }
};
const verdict = await assessor.assessJoint({ caseRecord });
const out = { at: new Date().toISOString(), model: "deepseek-v4.1-flash", endpoint: base, caseId: caseRecord.id, verdict };
fs.writeFileSync("docs/joint/j2/reflex2/L2_CANDIDATE_VERDICT.json", JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(verdict, null, 1));

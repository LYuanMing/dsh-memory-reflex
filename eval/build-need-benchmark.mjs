import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseSessionFile, pickSessions, stimuliFromEvents } from "./lib/session-log.mjs";
import { extractTaskFrame, isCheckpointMessage, isDelegatedMessage } from "../core/need/task-frame.mjs";
import { isInvestigativeTask } from "../core/need/signals.mjs";
import { looksLikeFailure, normalizeSpace } from "../core/util/text.mjs";

// E1 Need Detection benchmark: 100 decision points, 50 expected-need and 50
// expected-no-need. Labels come from the rubric below, not from detector
// output. Real session excerpts are used where they exist (tool errors,
// successful tool output, delegated envelopes); the remaining classes use
// explicit scenarios so the benchmark is balanced instead of mirroring the
// mostly-tool traffic of this machine. Every case records its provenance.
const RUBRIC_VERSION = "need-rubric-v2";
const PER_CLASS = 10;

function questionGap(text) {
  const s = String(text ?? "");
  if (/(取值|上限|下限|阈值|参数|默认值|默认|配置|多少)/.test(s)) return "parameter";
  if (/(已知限制|有哪些限制|功能边界|职责边界|能力边界|未解决问题|运行限制|使用限制|已知问题|局限|边界)/.test(s)) return "condition";
  if (/(版本|version|v\d+\.\d+)/i.test(s)) return "version";
  if (/(操作步骤|步骤|流程|怎么操作|如何操作)/.test(s)) return "step";
  if (/(在什么条件下|什么条件|哪些.*条件|前置条件|前提|何时)/.test(s)) return "condition";
  if (/(失败的原因|失败原因|根因|为什么.*失败|为什么.*(?:无法|不能)|报错原因)/.test(s)) return "failure_cause";
  if (/(反例|失败记录|失败情形)/.test(s)) return "counterexample";
  return "definition";
}

function stride(list, n) {
  if (list.length <= n) return list.slice();
  const out = [];
  for (let i = 0; i < n; i++) out.push(list[Math.floor((i * list.length) / n)]);
  return out;
}

const root = resolve(import.meta.dirname, "..");
const sessionsRoot = process.env.EVAL_SESSIONS_ROOT ?? join(homedir(), ".dsh", "sessions");
const outPath = process.env.EVAL_NEED_OUT ?? join(root, "eval", "need-cases.json");
const picked = pickSessions(sessionsRoot, { perWorkspace: 4 });

const real = { tool_error: [], successful_tool: [], delegated_envelope: [] };
const sessionMeta = [];
for (const p of picked) {
  let parsed;
  try { parsed = parseSessionFile(p.file); } catch { continue; }
  const stimuli = stimuliFromEvents(parsed.events);
  const firstUser = stimuli.find((s) => s.type === "user-message");
  const taskFrame = firstUser ? extractTaskFrame(firstUser.text) : null;
  const investigative = isInvestigativeTask(taskFrame?.question ?? "");
  sessionMeta.push({ workspace: p.workspace, session: p.session, events: parsed.events.length, stimuli: stimuli.length, investigative });
  for (const s of stimuli) {
    const text = String(s.text ?? "");
    if (!text.trim()) continue;
    const base = {
      session: p.session, workspace: p.workspace, seq: s.seq, turn: s.turn, step: s.step,
      taskFrame: taskFrame ? { question: taskFrame.question, constraints: taskFrame.constraints ?? [], delegated: Boolean(taskFrame.delegated) } : null,
      investigative, provenance: "real_excerpt"
    };
    if (s.type === "user-message") {
      if (isDelegatedMessage(text) || isCheckpointMessage(text)) {
        real.delegated_envelope.push({ ...base, class: "delegated_envelope", stimulus: { type: "user-message", text }, expected: { admit: false } });
      }
    } else if (s.type === "tool-result") {
      const isError = Boolean(s.isError) || looksLikeFailure(text);
      const stimulus = { type: "tool-result", text, tool: s.tool ?? null, isError, empty: Boolean(s.empty), repeated: Boolean(s.repeated) };
      if (isError) real.tool_error.push({ ...base, class: "tool_error", stimulus, expected: { admit: true, kind: "recovery", gap: "failure_cause" } });
      else if (!investigative && !s.empty) real.successful_tool.push({ ...base, class: "successful_tool", stimulus, expected: { admit: false } });
    }
  }
}

const seen = new Set();
function dedupe(list) {
  const out = [];
  for (const c of list) {
    const key = c.class + "|" + normalizeSpace(c.stimulus.text).slice(0, 200);
    if (seen.has(key)) continue;
    seen.add(key); out.push(c);
  }
  return out;
}
const realToolError = stride(dedupe(real.tool_error), PER_CLASS);
const realSuccessTool = stride(dedupe(real.successful_tool), PER_CLASS);
const realDelegated = stride(dedupe(real.delegated_envelope), PER_CLASS);

function scenario(cls, i, text, expected, extra = {}) {
  return {
    class: cls,
    session: "scenario",
    workspace: "scenario",
    seq: null, turn: 1, step: 1,
    taskFrame: extra.taskFrame ?? { question: extra.taskQuestion ?? "完成当前任务", constraints: [], delegated: false },
    investigative: false,
    provenance: "scenario",
    stimulus: { type: "user-message", text },
    expected
  };
}

const questionTexts = [
  "recallMaxTokens 最多可以设多少？",
  "OpenViking 的 max_concurrent 默认值是多少？",
  "官方插件的 autoRecall 默认是开着的吗？",
  "为什么 pwsh 调用会报 access denied？",
  "这个配置在哪个版本改过？",
  "压缩之后为什么注入会丢？",
  "topics 记忆和 preferences 有什么区别？",
  "检索超时应该怎么排查？",
  "KSC 的 eligibility 有哪些状态？",
  "Recall 的 net benefit 在什么条件下大于零？"
];
const constraintTexts = [
  "必须只用 topics 里已经验收的配置，不能改生产 schema。",
  "必须用隔离端口验证，不能直接连生产服务。",
  "只能读取 viking://user/admin/memories/topics/openviking/ 下的内容。",
  "不得把 API key 写进日志或仓库。",
  "所有注入都必须经过 pre-step，不能直接改 session surface。",
  "必须保留来源、条件和证据，不能只写结论。",
  "禁止在未确认 PID 命令行的情况下杀端口进程。",
  "只能使用隔离端口的 Fact API，不能连生产 1941。",
  "必须把失败原因写进审计日志。",
  "不要在没有 release-check 的情况下放行生产 Active。"
];
const correctionTexts = [
  "不对，timeout 现在是 300，不是 900。",
  "不是这个文件，我指的是 dsh-plugin-config.md。",
  "错了，max_concurrent 是 2 不是 4。",
  "我指的是 embedding 的 max_concurrent，不是 Ollama 的 parallel_slots。",
  "纠正一下，commitTokenThreshold 属于 DSH 插件配置。",
  "不对，这个结论是旧版本，后来改过。",
  "不是 autoRecall，是 autoCapture 默认开启。",
  "错了，那个 topic 已经合并了。",
  "我指的是 KSC 的 assertion_revision，不是 registry generation。",
  "不对，失败原因是 COM15 被占用，不是权限问题。"
];
const historyTexts = [
  "上次我们定的 maxTopics 是几？",
  "之前那个 timeout 旧值是多少？",
  "原来 KSC 的 relation revision 是怎么定的？",
  "前面提到的 topK 上限还记得吗？",
  "先前讨论的 coverage mode 最后选了哪个？",
  "当时为什么把 sync 预算设成 1？",
  "以前那条 max_tokens 事实现在还有效吗？",
  "上次的 Topic Top5 遗漏结论是什么？",
  "之前修复的 unit 作用域问题现在怎样了？",
  "原来那个 shadow 窗口从哪天开始算？"
];
const formatTexts = [
  "只回答数字，不要解释。",
  "只输出一行结果。",
  "不要重复调用工具，一次就够。",
  "仅回答 是 或 否。",
  "回复一句话即可。",
  "只调用一次 working_directory，省略 cd。",
  "不要输出推理过程。",
  "仅返回 JSON。",
  "不要解释原因，直接给结论。",
  "只说明最终答案。"
];
const ackTexts = ["好的", "收到", "可以", "继续", "谢谢", "嗯", "行", "明白", "ok", "好的，继续"];
const routineTexts = [
  "读取 README 并总结目录结构。",
  "运行测试然后把结果贴出来。",
  "把当前配置复制到 _work 下。",
  "查看 1946 的 health。",
  "列出 topics 目录下的文件。",
  "重启隔离的 Fact API。",
  "把报告写到 docs 下。",
  "检查 git 工作树是否干净。",
  "跑一次 release-check。",
  "统计测试数量。"
];

const cases = [];
for (let i = 0; i < PER_CLASS; i++) {
  const q = questionTexts[i];
  cases.push(scenario("question", i, q, { admit: true, kind: "knowledge", gap: questionGap(q) }, { taskQuestion: q }));
}
for (let i = 0; i < PER_CLASS; i++) cases.push(scenario("constraint", i, constraintTexts[i], { admit: true, kind: "constraint", gap: "condition" }));
for (let i = 0; i < PER_CLASS; i++) cases.push(scenario("correction", i, correctionTexts[i], { admit: true, kind: "counterevidence", gap: "counterexample" }));
for (let i = 0; i < PER_CLASS; i++) {
  const gap = questionGap(historyTexts[i]);
  cases.push(scenario("history_reference", i, historyTexts[i], { admit: true, kind: "knowledge", gap }));
}
for (let i = 0; i < PER_CLASS; i++) cases.push(scenario("format_instruction", i, formatTexts[i], { admit: false }));
for (let i = 0; i < PER_CLASS; i++) cases.push(scenario("acknowledgement", i, ackTexts[i], { admit: false }));
for (let i = 0; i < PER_CLASS; i++) cases.push(scenario("routine_instruction", i, routineTexts[i], { admit: false }));
for (const c of realToolError) cases.push(c);
for (const c of realSuccessTool) cases.push(c);
for (let i = 0; i < PER_CLASS; i++) {
  if (i < realDelegated.length) { cases.push(realDelegated[i]); continue; }
  cases.push(scenario("delegated_envelope", i, "[dsh-mnemon] checkpoint: 继续执行上一个任务，状态见附件。", { admit: false }, { taskQuestion: "继续执行上一个任务" }));
}
for (let i = 0; i < cases.length; i++) cases[i].id = (cases[i].expected.admit ? "POS-" : "NEG-") + String(i + 1).padStart(3, "0");
const manifest = {
  schemaVersion: 1,
  kind: "need-detection-benchmark-v1",
  rubric: RUBRIC_VERSION,
  labelSource: "assistant_curated",
  generatedAt: new Date().toISOString(),
  source: { sessionsRoot, pickedSessions: picked.length, sessions: sessionMeta, realPools: Object.fromEntries(Object.entries(real).map(([k, v]) => [k, v.length])) },
  counts: { positives: cases.filter((c) => c.expected.admit).length, negatives: cases.filter((c) => !c.expected.admit).length, total: cases.length, real: cases.filter((c) => c.provenance === "real_excerpt").length, scenario: cases.filter((c) => c.provenance === "scenario").length },
  byClass: cases.reduce((m, c) => { m[c.class] = (m[c.class] ?? 0) + 1; return m; }, {}),
  note: "Labels come from the visible-turn rubric in eval/build-need-benchmark.mjs, not from detector output. Real excerpts are used where available; scenario cases balance classes. This is a mechanism benchmark, not a real-workload prevalence estimate."
};
mkdirSync(resolve(outPath, ".."), { recursive: true });
writeFileSync(outPath, JSON.stringify({ manifest, cases }, null, 2) + "\n");
console.log(JSON.stringify({ outPath, counts: manifest.counts, byClass: manifest.byClass, realPools: manifest.source.realPools }, null, 2));

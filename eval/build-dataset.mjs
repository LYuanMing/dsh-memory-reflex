import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const scope = "viking://user/admin/memories/topics/eval/";
const facts = [
  { id: "E001", statement: "OpenViking 的 max_tokens 必须在 64 到 32000 之间。", answersGap: ["parameter"], entities: ["max_tokens", "64", "32000"], tags: ["已验证"], evidenceLevel: "verified", conditions: [], exceptions: [] },
  { id: "E002", statement: "context 模式的 search 请求拒绝 target_uri 参数。", answersGap: ["condition"], entities: ["context", "target_uri"], tags: ["已验证"], evidenceLevel: "verified", conditions: ["context 模式"], exceptions: [] },
  { id: "E003", statement: "topics 事实行以 F 号开头并带有证据状态标签。", answersGap: ["definition"], entities: ["topics", "F001"], tags: ["已验证"], evidenceLevel: "verified", conditions: [], exceptions: [] },
  { id: "E004", statement: "ovcli.conf 的配置键位于 url、api_key、account、user 四个字段。", answersGap: ["parameter"], entities: ["ovcli.conf", "api_key"], tags: ["已验证"], evidenceLevel: "verified", conditions: [], exceptions: [] },
  { id: "E005", statement: "root API key 访问租户数据 API 会返回 403。", answersGap: ["condition"], entities: ["root", "API", "403"], tags: ["已验证"], evidenceLevel: "verified", conditions: ["api_key 模式"], exceptions: [] },
  { id: "E006", statement: "DSH 的 pre-step 注入只有观察到 user/message 的 append 事件后才算落盘。", answersGap: ["step"], entities: ["pre-step", "user/message", "append"], tags: ["已验证"], evidenceLevel: "verified", conditions: [], exceptions: [] },
  { id: "E007", statement: "DSH 子 Agent 拥有独立 Session，不共享父 Agent 的插件状态。", answersGap: ["condition"], entities: ["子 Agent", "Session"], tags: ["已验证"], evidenceLevel: "verified", conditions: ["subagent"], exceptions: [] },
  { id: "E008", statement: "tools/post-execute 的 additionalContexts 会进入下一步的 inbox。", answersGap: ["step"], entities: ["tools/post-execute", "additionalContexts"], tags: ["已验证"], evidenceLevel: "verified", conditions: [], exceptions: [] },
  { id: "E009", statement: "6TiSCH 的 λ≥8 时瓶颈在队列而不是空口。", answersGap: ["failure_cause"], entities: ["6TiSCH", "λ", "队列"], tags: ["已验证"], evidenceLevel: "verified", conditions: ["λ>=8"], exceptions: [] },
  { id: "E010", statement: "perf3 单种子的吞吐差异可达 2 倍，不能据此下结论。", answersGap: ["counterexample"], entities: ["perf3", "单种子", "2 倍"], tags: ["已验证"], evidenceLevel: "verified", conditions: [], exceptions: [] },
  { id: "E011", statement: "SF33 V2200 N5 的格点实测 159.688 与校准预期 159.6 相差 +0.09，判定干净。", answersGap: ["parameter"], entities: ["SF33", "V2200", "159.688"], tags: ["已验证"], evidenceLevel: "verified", conditions: [], exceptions: [] },
  { id: "E012", statement: "perf3 单 cell 模型的实测吞吐是模型值的 1.52 倍。", answersGap: ["parameter"], entities: ["perf3", "单 cell", "1.52"], tags: ["已验证"], evidenceLevel: "verified", conditions: ["单 cell"], exceptions: [] },
  { id: "E013", statement: "空白模板启动时串口先输出 boot. 再输出 blank alive。", answersGap: ["step"], entities: ["空白模板", "boot.", "blank alive"], tags: ["已验证"], evidenceLevel: "verified", conditions: [], exceptions: [] },
  { id: "E014", statement: "flashboot 镜像成员长度等于 0x300 加上代码长度。", answersGap: ["parameter"], entities: ["flashboot", "0x300"], tags: ["已验证"], evidenceLevel: "verified", conditions: [], exceptions: [] },
  { id: "E015", statement: "application 槽尾部 64 字节 ECDSA 签名会被校验。", answersGap: ["condition"], entities: ["application", "64 字节", "ECDSA"], tags: ["已验证"], evidenceLevel: "verified", conditions: ["application 槽"], exceptions: [] },
  { id: "E016", statement: "Inkscape 的 --query-all 会对每个对象跑完整导出并导致分钟级超时。", answersGap: ["counterexample"], entities: ["Inkscape", "--query-all"], tags: ["已验证"], evidenceLevel: "verified", conditions: [], exceptions: [] },
  { id: "E017", statement: "Git Bash 的 /tmp 映射到 C:/dsh-temp，Windows Python 打不开 /tmp 路径。", answersGap: ["condition"], entities: ["Git Bash", "/tmp", "C:/dsh-temp"], tags: ["已验证"], evidenceLevel: "verified", conditions: ["Git Bash"], exceptions: [] },
  { id: "E018", statement: "OpenViking 的写入队列处理速度约为每分钟 3 篇。", answersGap: ["parameter"], entities: ["OpenViking", "队列", "3 篇/分钟"], tags: ["已验证"], evidenceLevel: "verified", conditions: [], exceptions: [] },
  { id: "E019", statement: "DSH 的 tokenMeter contextPressure 返回 contextWindow 与 projectedTokens。", answersGap: ["parameter"], entities: ["tokenMeter", "contextWindow", "projectedTokens"], tags: ["已验证"], evidenceLevel: "verified", conditions: [], exceptions: [] },
  { id: "E020", statement: "本插件对子 Agent 默认采用 disabled 模式，只有显式 inherit 才放行。", answersGap: ["step"], entities: ["子 Agent", "disabled", "inherit"], tags: ["已验证"], evidenceLevel: "verified", conditions: [], exceptions: [] }
].map((f, i) => ({
  ...f,
  id: "F" + String(i + 1).padStart(3, "0"),
  nativeId: "F" + String(i + 1).padStart(3, "0"),
  revision: "eval-r1",
  native: true,
  evidenceLevels: [f.evidenceLevel],
  evidenceStatus: f.evidenceLevel,
  relations: [],
  requires: [],
  scopeUri: scope,
  sourceUri: scope + "eval-facts.md",
  docRevision: "eval-doc-r1",
  negation: false,
  hedge: false,
  fetchedAt: 1732752000000,
  lastUsedStep: null
}));

const templates = [
  { suffix: "constraint", kind: "constraint", prefix: "部署时必须遵守什么限制？", gap: "condition" },
  { suffix: "knowledge", kind: "knowledge", prefix: "这条知识的具体内容是什么？", gap: "definition" },
  { suffix: "procedure", kind: "procedure", prefix: "应该按什么步骤执行？", gap: "procedure" },
  { suffix: "recovery", kind: "recovery", prefix: "失败后如何恢复？", gap: "failure_cause" }
];
const tasks = [];
for (const f of facts) {
  for (const t of templates) {
    const gap = f.answersGap[0];
    tasks.push({
      id: "T" + String(tasks.length + 1).padStart(3, "0"),
      needKind: t.kind,
      gapType: gap,
      question: f.entities.join(" ") + " " + t.prefix,
      entities: f.entities,
      expectedDecision: "inject",
      expectedFacts: [f.id],
      sourceFact: f.id,
      rationale: "synthetic positive: question names the frozen fact entities and asks for its gap"
    });
  }
}
for (let i = 0; i < 20; i++) {
  tasks.push({
    id: "T" + String(tasks.length + 1).padStart(3, "0"),
    needKind: "knowledge",
    gapType: "definition",
    question: "项目 N" + i + " 的不可知配置项 X" + i + " 是什么？",
    entities: ["N" + i, "X" + i],
    expectedDecision: "abstain",
    expectedFacts: [],
    sourceFact: null,
    rationale: "synthetic negative: no candidate fact"
  });
}
mkdirSync("eval/dataset", { recursive: true });
writeFileSync(join("eval/dataset", "facts.jsonl"), facts.map((f) => JSON.stringify(f)).join("\n") + "\n");
writeFileSync(join("eval/dataset", "tasks.jsonl"), tasks.map((t) => JSON.stringify(t)).join("\n") + "\n");
console.log(JSON.stringify({ facts: facts.length, tasks: tasks.length }));

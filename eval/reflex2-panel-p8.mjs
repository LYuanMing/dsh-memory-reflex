import fs from "node:fs";
import { MemoryReflexApp } from "../core/runtime/app.mjs";
import { normalizeConfig } from "../core/config/schema.mjs";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const SCOPE = "viking://user/admin/memories/topics/sparklink-eval/";
const OUT = ROOT + "/docs/joint/j2/reflex2/panel/status-p8.json";
const AUDIT = "D:/OpenVikingData/_work/reflex2-p8-panel/audit";
fs.mkdirSync(AUDIT, { recursive: true });

const fact = {
  id: "F-panel-tsch", nativeId: "F120", revision: "r1", statement: "架构 (i)「保留 SLE 连接态、把 TSCH cell 叠在连接事件上」被硬件否掉：255 B 每事件恒 1 个 PDU，提供量 1/2/4/8 无差别。",
  tags: ["反例", "硬件"], answersGap: ["counterexample", "condition"], evidenceLevel: "verified", evidenceStatus: "verified",
  lifecycleStatus: "superseded", conditions: [], exceptions: [], entities: ["HI2821", "TSCH"], sourceUri: SCOPE + "rf.md", scopeUri: SCOPE
};
const fact2 = {
  id: "F-panel-decide", nativeId: "F124", revision: "r1", statement: "E2 唯一拦路石：控制器能否在应用指定的 ES 时刻发射，还是每次发射都被吸附到实测 326 计数 ≈ 40.8 ms 的固定准入栅格。",
  tags: ["限制"], answersGap: ["condition"], evidenceLevel: "observation", evidenceStatus: "verified", lifecycleStatus: "current",
  conditions: ["应用指定 ES 时刻"], exceptions: [], entities: ["HI2821", "TSCH"], sourceUri: SCOPE + "rf.md", scopeUri: SCOPE
};

const app = new MemoryReflexApp({ get: () => null }, normalizeConfig({
  mode: "active",
  runtimeInjection: { enabled: true, defaultEnabled: true },
  scope: { project: "sparklink-eval", scopeUri: SCOPE },
  retrieval: { route: "find", factIndex: { enabled: false } },
  select: { grounding: false },
  reflex2: { enabled: true, initialRecall: { enabled: false }, activationPool: { enabled: false } },
  activeRecall: { enabled: true, maxCallsPerTurn: 3, timeoutMs: 500 },
  audit: { dir: AUDIT },
  shadow: { logPath: AUDIT + "/shadow.jsonl" }
}), { router: { recall: async () => ({ route: "B", items: [{ uri: fact.sourceUri }], documents: [{ parsed: { facts: [fact, fact2] } }], errors: [], degraded: false }) } });

const agent = { id: "session-panel-p8" };
await app.onAgentCreated(agent, "startup");
const state = app.store.get(agent.id);
await app.onToolResult({ agent, name: "run_code", callId: "c1", arguments: "{}" },
  { isError: true, content: [{ type: "text", text: "Error: code run failed (exception): TypeError: Cannot read properties of undefined (reading 'map')\n    at eval (eval at evaluate)" }] });
state.step = 1;
await app.activeRecall(state, { query: "HI2821 TSCH 精准定时 历史决定 限制", limit: 4, turn: 5 });
// The fixture represents the next actual request: the returned facts are visible.
for (const row of state.activeRecall?.values?.() ?? []) {
  row.status = "delivered";
  row.backendStatus = "ok";
  row.visibleAtStep = 2;
  row.visibleAt = new Date().toISOString();
}
state.rollingPool.add(fact, { origin: "recall", relevance: 0.72, step: 1 });
state.rollingPool.add(fact2, { origin: "recall", relevance: 0.66, step: 1 });
const prompt = "结合项目已有的射频驱动、定时器机制和实验记录，判断 HI2821 是否能够支持 TSCH 所需的精准定时收发，并明确已确认能力、限制和未知项。";
const user = { id: "u-panel", role: "user", source: { kind: "user" }, content: [{ type: "text", text: prompt }] };
await app.onPreStep({ agent, turn: 5, step: 1, messages: [user] }, { kind: "enter", messages: [user] });
const status = app.runtimeStatus(agent.id);
fs.writeFileSync(OUT, JSON.stringify(status, null, 2) + "\n");
console.log(JSON.stringify({
  out: OUT,
  needs: status.reflex2?.needs?.current?.map((n) => ({ id: n.id, gap: n.gap, askKind: n.askKind, q: n.question })),
  observations: status.reflex2?.observations?.map((o) => ({ tool: o.tool, reason: o.reason, note: o.panelNote })),
  opportunities: status.reflex2?.opportunities?.map((o) => ({ reason: o.reason, fact: o.nativeId })),
  recalls: status.reflex2?.activeRecall?.map((r) => ({ fact: r.nativeId, query: r.query })),
  pool: status.reflex2?.candidateStats?.size
}, null, 1));

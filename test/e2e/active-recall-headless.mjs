import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import path from "node:path";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const BASE = "D:/OpenVikingData/_work/need-p8";
const DSH = "D:/DSHarness/DeepSeek Harness.exe";
const BIN = "D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js";
const MOCK = ROOT + "/test/e2e/fixtures/need-mock-provider.mjs";
const SCENARIO = process.argv[2];
if (!["recall", "recall_permission"].includes(SCENARIO)) throw new Error("unknown scenario " + SCENARIO);
const OUT = path.resolve(process.argv[3] || BASE + "/runs/" + SCENARIO);
const FROZEN_INDEX = "D:/OpenVikingData/_work/reflex2-real-task/reflex2-real-fact-index.json";
await fsp.rm(OUT, { recursive: true, force: true });
await fsp.mkdir(OUT + "/capture", { recursive: true });
await fsp.mkdir(OUT + "/audit", { recursive: true });
await fsp.mkdir(OUT + "/workspace", { recursive: true });

const HOME = OUT + "/dsh-home";
await fsp.mkdir(HOME + "/profiles", { recursive: true });
await fsp.cp("D:/OpenVikingData/_work/need-zero-test/dsh-home/profiles/headless", HOME + "/profiles/headless", { recursive: true });

const port = await new Promise((resolve) => {
  const server = net.createServer();
  server.listen(0, "127.0.0.1", () => { const value = server.address().port; server.close(() => resolve(value)); });
});

const prompt = "回答 Hi2821 的射频引擎在应用指定 ES 时刻发射的可行边界；分别说明已确认能力、已被否证或撤回的结论、仍然未知的部分，并标注证据来源。";

const patch = [
  "- id: llm-deepseek", "  disabled: true",
  "- id: llm-deepseek-account", "  disabled: true",
  "- insert:", "    - id: llm-pi-ai", "      name: '@deepseek-ai/dsh-llm-pi-ai'", "      config:",
  "        providers:", "          mock:", "            api: openai-completions",
  "            baseURL: http://127.0.0.1:" + port + "/v1", "            apiKeyEnv: MOCK_API_KEY", "            models:",
  "              - id: mock-agent", "                name: Mock Agent", "                contextWindow: 131072",
  "                maxTokens: 4096", "                reasoningEfforts: false",
  "- id: agent-default-model", "  config:", "    provider: mock", "    model: mock-agent",
  "- insert:", "    - id: dsh-memory-reflex", "      name: '" + ROOT + "/index.mjs'", "      config:",
  "        mode: active", "        runtimeInjection:", "          enabled: true", "          defaultEnabled: true",
  "        scope:", "          project: sparklink-eval", "          scopeUri: 'viking://user/admin/memories/topics/sparklink-eval/'",
  "        retrieval:", "          route: find", "          maxTopics: 1", "          factIndex:", "            enabled: true",
  "            mode: bm25", "            statePath: '" + FROZEN_INDEX + "'", "            budgetMs: 1500", "            pruneExpired: false",
  "        reflex2:", "          enabled: true", "          initialRecall:", "            enabled: false",
  "        activeRecall:", "          enabled: true", "          maxCallsPerTurn: 2", "          maxFacts: 4",
  "          permission: " + (SCENARIO === "recall_permission" ? "denied" : "allowed"), "          timeoutMs: 800",
  "        openviking:", "          baseUrl: http://127.0.0.1:9", "          apiKeyEnv: OPENVIKING_API_KEY", "          timeoutMs: 300",
  "        audit:", "          dir: '" + OUT + "/audit'", ""
].join("\n");
await fsp.writeFile(OUT + "/patch.yml", patch);

function waitPort(value, timeoutMs = 10000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const socket = net.connect(value, "127.0.0.1");
      socket.once("connect", () => { socket.destroy(); resolve(); });
      socket.once("error", () => { socket.destroy(); if (Date.now() - started > timeoutMs) reject(new Error("port timeout")); else setTimeout(tick, 100); });
    };
    tick();
  });
}

const env = { ...process.env, DSH_HOME: HOME, ELECTRON_RUN_AS_NODE: "1", MOCK_API_KEY: "mock",
  OPENVIKING_API_KEY: "unused", MOCK_PORT: String(port), MOCK_CAPTURE: OUT + "/capture", MOCK_SCENARIO: SCENARIO };
const mockOut = fs.openSync(OUT + "/mock.out.log", "w");
const mockErr = fs.openSync(OUT + "/mock.err.log", "w");
const mockProc = spawn(process.execPath, [MOCK], { cwd: OUT, env, stdio: ["ignore", mockOut, mockErr], windowsHide: true });
let code = null, stdout = "", stderr = "";
try {
  await waitPort(port);
  const child = spawn(DSH, ["--expose-internals", BIN, "--profile", "headless", "--patch", OUT + "/patch.yml",
    "--permission-mode", "workspace-write", "--approval-policy", "never", "--json", prompt],
    { cwd: OUT + "/workspace", env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  child.stdout.on("data", (data) => (stdout += data));
  child.stderr.on("data", (data) => (stderr += data));
  code = await Promise.race([
    new Promise((resolve) => child.on("exit", resolve)),
    new Promise((resolve) => setTimeout(() => { try { child.kill(); } catch {} resolve("timeout"); }, 180000))
  ]);
} finally {
  try { mockProc.kill(); } catch {}
}

const audit = [];
try {
  for (const line of (await fsp.readFile(OUT + "/audit/decisions.jsonl", "utf8")).trim().split("\n")) {
    if (!line.trim()) continue;
    try { audit.push(JSON.parse(line)); } catch {}
  }
} catch {}
const captured = [];
for (const file of (await fsp.readdir(OUT + "/capture")).filter((name) => name.endsWith(".json")).sort()) {
  captured.push(JSON.parse(await fsp.readFile(OUT + "/capture/" + file, "utf8")));
}
const kinds = {};
for (const row of audit) kinds[row.kind] = (kinds[row.kind] || 0) + 1;
const admitted = audit.filter((row) => row.kind === "need_admitted");
const observations = audit.filter((row) => row.kind === "execution_observation");
const activeRecalls = audit.filter((row) => row.kind === "active_recall");
const agentRequests = captured.filter((row) => (row.tools ?? []).length > 0);
const firstAgent = agentRequests[0] ?? captured[0] ?? {};
const secondAgent = agentRequests[1] ?? captured[1] ?? {};
const firstTools = firstAgent?.tools ?? [];
const injectionBlocks = captured.map((row) => (JSON.stringify(row.body.messages || []).match(/<memory-reflex/g) || []).length);
const deliveredFacts = audit.filter((row) => row.kind === "active_recall" && row.status === "ok");
const factStatements = deliveredFacts.flatMap((row) => (row.factIds ?? []).map((id) => ({ id })));
const request2Surface = JSON.stringify(secondAgent?.body?.messages ?? []);
const request1Surface = JSON.stringify(firstAgent?.body?.messages ?? []);
const toolText = (secondAgent?.toolMessages ?? []).join("\n");
const rendered = toolText.match(/\[1\]\s+(F[0-9a-f]+)\s*\|\s*([\s\S]+?)\s+source=(\S+)/);
const recallToolResult = rendered ? { nativeId: rendered[1], statement: rendered[2].slice(0, 240), sourceUri: rendered[3] } : null;
const result = {
  schema: "reflex2.active-recall-headless.v1",
  scenario: SCENARIO, exitCode: code, prompt,
  requests: captured.length, firstRequestTools: firstTools,
  firstToolMessages: captured[0]?.toolMessages ?? [],
  auditKinds: kinds,
  admitted: admitted.map((row) => ({ id: row.id, ruleId: row.ruleId, kind: row.needKind, origin: row.origin, gap: row.gap, blocking: row.blocking, askKind: row.askKind, question: row.question, focus: row.focus, requiredAttribute: row.requiredAttribute })),
  observations: observations.map((row) => ({ id: row.id, tool: row.tool, failureClass: row.failureClass, needAdmitted: row.needAdmitted, reason: row.reason, panelNote: row.panelNote })),
  activeRecalls: activeRecalls.map((row) => ({ status: row.status, delivered: row.delivered, alreadyInContext: row.alreadyInContext, query: row.query, reason: row.reason, backendStatus: row.backendStatus, localFacts: row.localFacts, factIds: row.factIds })),
  request1HasRecallTool: firstTools.includes("memory_recall"),
  request1FactVisible: /<memory-reflex/.test(request1Surface),
  request2HasRecallToolResult: /memory_recall|permission_denied|backend_unavailable|no facts/.test(request2Surface),
  recallToolResult: recallToolResult ? {
    factId: recallToolResult.factId ?? null, nativeId: recallToolResult.nativeId ?? null,
    statement: String(recallToolResult.statement ?? "").slice(0, 160),
    sourceUri: recallToolResult.sourceUri ?? null, conditions: recallToolResult.conditions ?? null
  } : null,
  request2HasFactStatement: recallToolResult ? request2Surface.includes(String(recallToolResult.statement).slice(0, 40)) : false,
  request2InjectionBlocks: (request2Surface.match(/<memory-reflex/g) || []).length,
  permissionDenied: /permission_denied/.test(request2Surface),
  toolTextHasConditions: /conditions=/.test(toolText),
  injectionBlocks,
  secondRequestToolText: (secondAgent?.toolMessages ?? []).join("\n").slice(0, 900),
  stdoutTail: String(stdout).slice(-1500),
  stderrTail: String(stderr).slice(-1200)
};
await fsp.writeFile(OUT + "/result.json", JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({
  scenario: SCENARIO, exitCode: code, requests: result.requests,
  tools: firstTools.join(","),
  admitted: result.admitted,
  observations: result.observations,
  recalls: result.activeRecalls,
  injections: injectionBlocks,
  secondTool: result.secondRequestToolText.slice(0, 300),
  stderr: result.stderrTail.slice(-400)
}, null, 1));

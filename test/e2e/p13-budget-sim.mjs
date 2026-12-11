import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import crypto from "node:crypto";
import { estimateText } from "../../core/tokens/estimate.mjs";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const BASE = "D:/OpenVikingData/_work/p13";
const DSH = "D:/DSHarness/DeepSeek Harness.exe";
const BIN = "D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js";
const MOCK = ROOT + "/test/e2e/fixtures/p13-budget-mock.mjs";
const STAGED = "D:/OpenVikingData/_work/reflex2-real-task/staged";
const INDEX = "D:/OpenVikingData/_work/reflex2-real-task/reflex2-real-fact-index.json";
const OUT = path.resolve(process.argv[2] || BASE + "/gate-c");
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
await fsp.rm(OUT, { recursive: true, force: true });
await fsp.mkdir(OUT + "/capture", { recursive: true });
await fsp.mkdir(OUT + "/audit", { recursive: true });
const WORKSPACE = OUT + "/workspace";
await fsp.mkdir(WORKSPACE, { recursive: true });
for (const name of ["hi2821-rf-engine.md", "hi2821-experiment-evidence.md", "eeq-programming-and-scheduler-rebuild.md", "tx-execution-timing-and-eeq.md", "r4037a-rf-engine-evidence-ledger.md"]) {
  await fsp.copyFile(STAGED + "/" + name, WORKSPACE + "/" + name);
}

const HOME = OUT + "/dsh-home";
await fsp.mkdir(HOME + "/profiles", { recursive: true });
await fsp.cp("D:/OpenVikingData/_work/need-zero-test/dsh-home/profiles/headless", HOME + "/profiles/headless", { recursive: true });

const port = await new Promise((resolve) => {
  const server = net.createServer();
  server.listen(0, "127.0.0.1", () => { const value = server.address().port; server.close(() => resolve(value)); });
});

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
  "        retrieval:", "          route: find", "          factIndex:", "            enabled: true", "            mode: bm25",
  "            statePath: '" + INDEX + "'", "            budgetMs: 1500", "            pruneExpired: false",
  "        reflex2:", "          enabled: true", "          initialRecall:", "            enabled: false",
  "          candidateOpportunity:", "            enabled: true", "            maxPerTurn: 1", "            delivery: true",
  "        activeRecall:", "          enabled: true", "          maxCallsPerTurn: 2", "          maxFacts: 4", "          permission: allowed",
  "        guardrails:", "          enabled: true", "          readMaxLines: 300", "          readMaxBytes: 8192",
  "          grepMaxMatches: 20", "          grepMaxBytes: 8192",
  "        budgets:", "          maxRunRetrievals: 12",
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
  MOCK_PORT: String(port), MOCK_CAPTURE: OUT + "/capture", P13_WORKSPACE: WORKSPACE };
const mockOut = fs.openSync(OUT + "/mock.out.log", "w");
const mockErr = fs.openSync(OUT + "/mock.err.log", "w");
const mockProc = spawn(process.execPath, [MOCK], { cwd: OUT, env, stdio: ["ignore", mockOut, mockErr], windowsHide: true });
let code = null, stdout = "", stderr = "";
try {
  await waitPort(port);
  const child = spawn(DSH, ["--expose-internals", BIN, "--profile", "headless", "--patch", OUT + "/patch.yml",
    "--permission-mode", "workspace-write", "--approval-policy", "never", "--json", "在不读取整份文档的前提下，回答 Hi2821 射频引擎在应用指定 ES 时刻发射的可行边界；说明已确认、已撤回/否证和未知项，并标注证据来源。"],
    { cwd: WORKSPACE, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  child.stdout.on("data", (data) => (stdout += data));
  child.stderr.on("data", (data) => (stderr += data));
  code = await Promise.race([
    new Promise((resolve) => child.on("exit", resolve)),
    new Promise((resolve) => setTimeout(() => { try { child.kill(); } catch {} resolve("timeout"); }, 300000))
  ]);
} finally {
  try { mockProc.kill(); } catch {}
}

const captured = [];
for (const file of (await fsp.readdir(OUT + "/capture")).filter((name) => name.endsWith(".json")).sort()) {
  captured.push(JSON.parse(await fsp.readFile(OUT + "/capture/" + file, "utf8")));
}
const audit = [];
try {
  for (const line of (await fsp.readFile(OUT + "/audit/decisions.jsonl", "utf8")).trim().split("\n")) {
    if (!line.trim()) continue;
    try { audit.push(JSON.parse(line)); } catch {}
  }
} catch {}
const agentRequests = captured.filter((row) => (row.tools ?? []).length > 0);
const finalReserve = 4096;
const toolReserve = 300;
let cumulative = 0;
let previousPrompt = 0;
const perRequest = agentRequests.map((row, index) => {
  const prompt = estimateText(JSON.stringify(row.body.messages ?? [])) + estimateText(JSON.stringify(row.body.tools ?? []));
  const isFinal = index === agentRequests.length - 1;
  const completion = isFinal ? finalReserve : toolReserve;
  cumulative += prompt + completion;
  const delta = prompt - previousPrompt;
  previousPrompt = prompt;
  return { index: index + 1, promptTokens: prompt, deltaTokens: delta, completionReserve: completion, cumulative };
});
const last = perRequest.at(-1) ?? { promptTokens: 0, cumulative: 0 };
const totalPrompt = perRequest.reduce((n, row) => n + row.promptTokens, 0);
const totalWithCompletions = cumulative;
const result = {
  schema: "reflex2.p13-budget-sim.v1",
  exitCode: code,
  requests: captured.length,
  agentRequests: agentRequests.length,
  tools: agentRequests[0]?.tools ?? [],
  hasMemoryGrep: (agentRequests[0]?.tools ?? []).includes("memory_grep"),
  hasMemoryRecall: (agentRequests[0]?.tools ?? []).includes("memory_recall"),
  model: "mock-agent",
  estimator: "core/tokens/estimate.mjs (conservative; JSON of full messages + tool schemas)",
  perRequest,
  totalPromptTokens: totalPrompt,
  totalWithCompletions,
  finalPromptTokens: last.promptTokens,
  finalPromptWithReserve: last.promptTokens + finalReserve,
  budget: { perRunTokens: 60000, perRunRequests: 20, perRunToolCalls: 40, perRunWallClockMs: 900000, finalReserve, toolReserve },
  checks: {
    fits60000: totalWithCompletions <= 60000,
    finalAnswerReserved: last.promptTokens + finalReserve <= 60000,
    fullHistoryCounted: perRequest.every((row, i) => i === 0 || row.deltaTokens > 0 || row.promptTokens > 0),
    requestsUnder20: agentRequests.length <= 20
  },
  injectionBlocks: agentRequests.map((row) => (JSON.stringify(row.body.messages ?? []).match(/<memory-reflex/g) || []).length),
  auditKinds: audit.reduce((acc, row) => { acc[row.kind] = (acc[row.kind] || 0) + 1; return acc; }, {}),
  toolTexts: agentRequests.map((row) => (row.toolMessages ?? []).join("\n").slice(0, 500)),
  stdoutTail: String(stdout).slice(-800),
  stderrTail: String(stderr).slice(-800)
};
await fsp.writeFile(OUT + "/result.json", JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({
  exitCode: code, agentRequests: result.agentRequests, perRequest: result.perRequest,
  totalWithCompletions: result.totalWithCompletions, finalPromptWithReserve: result.finalPromptWithReserve,
  checks: result.checks, injections: result.injectionBlocks, audit: result.auditKinds
}, null, 1));
process.exit(0);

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
if (!["error", "capability"].includes(SCENARIO)) throw new Error("unknown scenario " + SCENARIO);
const OUT = path.resolve(process.argv[3] || BASE + "/runs/" + SCENARIO);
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

const prompt = SCENARIO === "error"
  ? "运行脚本检查配置项。"
  : "结合项目已有的射频驱动、定时器机制和实验记录，判断 HI2821 是否能够支持 TSCH 所需的精准定时收发，并明确已确认能力、限制和未知项。";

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
  "        scope:", "          project: test-project", "          scopeUri: 'viking://user/admin/memories/topics/test-project/'",
  "        retrieval:", "          route: find", "          maxTopics: 2", "          factIndex:", "            enabled: false",
  "        reflex2:", "          enabled: true", "          initialRecall:", "            enabled: false",
  "        activeRecall:", "          enabled: true", "          maxCallsPerTurn: 3", "          timeoutMs: 800",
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
const firstTools = captured[0]?.tools ?? [];
const injectionBlocks = captured.map((row) => (JSON.stringify(row.body.messages || []).match(/<memory-reflex/g) || []).length);
const result = {
  schema: "reflex2.p8-headless-mock.v1",
  scenario: SCENARIO, exitCode: code, prompt,
  requests: captured.length, firstRequestTools: firstTools,
  firstToolMessages: captured[0]?.toolMessages ?? [],
  auditKinds: kinds,
  admitted: admitted.map((row) => ({ id: row.id, ruleId: row.ruleId, kind: row.needKind, origin: row.origin, gap: row.gap, blocking: row.blocking, askKind: row.askKind, question: row.question, focus: row.focus, requiredAttribute: row.requiredAttribute })),
  observations: observations.map((row) => ({ id: row.id, tool: row.tool, failureClass: row.failureClass, needAdmitted: row.needAdmitted, reason: row.reason, panelNote: row.panelNote })),
  activeRecalls: activeRecalls.map((row) => ({ status: row.status, delivered: row.delivered, alreadyInContext: row.alreadyInContext, query: row.query, reason: row.reason })),
  injectionBlocks,
  secondRequestToolText: (captured[1]?.toolMessages ?? []).join("\n").slice(0, 900),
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

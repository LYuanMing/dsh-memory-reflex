import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import path from "node:path";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const BASE = "D:/OpenVikingData/_work/p13";
const DSH = "D:/DSHarness/DeepSeek Harness.exe";
const BIN = "D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js";
const MOCK = ROOT + "/test/e2e/fixtures/p13-guard-mock.mjs";
const OUT = path.resolve(process.argv[2] || BASE + "/gate-a");
await fsp.rm(OUT, { recursive: true, force: true });
await fsp.mkdir(OUT + "/capture", { recursive: true });
await fsp.mkdir(OUT + "/audit", { recursive: true });
const WORKSPACE = OUT + "/workspace";
await fsp.mkdir(WORKSPACE + "/docs", { recursive: true });

// 600 short Chinese lines: the line cap must refuse a 500-line read.
const longLines = Array.from({ length: 600 }, (_, i) => "第 " + (i + 1) + " 行：TSCH 时序说明，应用指定 ES 时刻。");
await fsp.writeFile(WORKSPACE + "/docs/long.md", longLines.join("\n") + "\n", "utf8");
// One 3,000-character Chinese line (~9,000 UTF-8 bytes): line count alone cannot
// catch it; the byte cap must. The ASCII guard would compute 3,000 < 8,192.
const wide = "宽".repeat(3000);
await fsp.writeFile(WORKSPACE + "/docs/wide.md", "WIDE_HEADER\n" + wide + "\nWIDE_TAIL\n", "utf8");
// 200 lines; every 10th line is grep-relevant.
const targetLines = Array.from({ length: 200 }, (_, i) => (i % 10 === 0 ? "TARGET_" + (i + 1) + "：ES 时刻的边界与证据。" : "普通行 " + (i + 1) + "：背景资料。"));
await fsp.writeFile(WORKSPACE + "/docs/target.md", targetLines.join("\n") + "\n", "utf8");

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
  "        mode: active", "        runtimeInjection:", "          enabled: false", "          defaultEnabled: false",
  "        scope:", "          project: test-project", "          scopeUri: 'viking://user/admin/memories/topics/test-project/'",
  "        retrieval:", "          route: find", "          factIndex:", "            enabled: false",
  "        reflex2:", "          enabled: false",
  "        activeRecall:", "          enabled: false",
  "        guardrails:", "          enabled: true", "          readMaxLines: 300", "          readMaxBytes: 8192",
  "          grepMaxMatches: 20", "          grepMaxBytes: 8192",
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
    "--permission-mode", "workspace-write", "--approval-policy", "never", "--json", "调查 docs 中关于 ES 时刻的内容，先定位再分段阅读。"],
    { cwd: WORKSPACE, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  child.stdout.on("data", (data) => (stdout += data));
  child.stderr.on("data", (data) => (stderr += data));
  code = await Promise.race([
    new Promise((resolve) => child.on("exit", resolve)),
    new Promise((resolve) => setTimeout(() => { try { child.kill(); } catch {} resolve("timeout"); }, 240000))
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
const surfaces = agentRequests.map((row) => JSON.stringify(row.body.messages ?? []));
const toolTexts = agentRequests.map((row) => (row.toolMessages ?? []).join("\n"));
const firstTools = agentRequests[0]?.tools ?? [];
const result = {
  schema: "reflex2.p13-guard-headless.v1",
  exitCode: code,
  requests: captured.length,
  agentRequests: agentRequests.length,
  tools: firstTools,
  hasMemoryGrep: firstTools.includes("memory_grep"),
  checks: {
    lineCapRefused: /read limit must be between 1 and 300/.test(toolTexts[1] ?? ""),
    lineCapNoContent: !/第 500 行/.test(surfaces[1] ?? ""),
    byteCapRefused: /requested read range exceeds 8192 bytes/.test(toolTexts[2] ?? ""),
    byteCapNoWideContent: !/宽{20}/.test(surfaces[2] ?? ""),
    memoryGrepAvailable: firstTools.includes("memory_grep"),
    memoryGrepWorked: /target\.md:\d+: TARGET_/.test(toolTexts[3] ?? ""),
    memoryGrepBounded: (toolTexts[3].match(/target\.md:\d+/g) ?? []).length <= 20,
    pagedRead1: /TARGET_1/.test(toolTexts[4] ?? ""),
    pagedRead2: /TARGET_41|普通行 41|41: TARGET_/.test(toolTexts[5] ?? ""),
    noNeedFromRefusal: audit.filter((row) => row.kind === "need_admitted").length === 0,
    byteCapProvesUtf8: Buffer.byteLength(wide, "utf8") > 8192 && wide.length < 8192,
    refusalsRecorded: audit.filter((row) => row.kind === "execution_observation").length >= 2
  },
  toolTexts: toolTexts.map((text) => text.slice(0, 700)),
  auditKinds: audit.reduce((acc, row) => { acc[row.kind] = (acc[row.kind] || 0) + 1; return acc; }, {}),
  stdoutTail: String(stdout).slice(-1200),
  stderrTail: String(stderr).slice(-1200)
};
await fsp.writeFile(OUT + "/result.json", JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({
  exitCode: code, requests: result.requests, tools: result.tools,
  hasMemoryGrep: result.hasMemoryGrep, checks: result.checks,
  audit: result.auditKinds, stderr: result.stderrTail.slice(-300)
}, null, 1));
process.exit(0);

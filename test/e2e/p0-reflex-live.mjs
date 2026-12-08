import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const OUT = process.env.P0_OUT || "D:/OpenVikingData/_work/p0-reflex-run";
const DSH = "D:/DSHarness/DeepSeek Harness.exe";
const BIN = "D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js";
const PORT = 18921;
const prompt = "Read burn.log. Then diagnose exactly why the COM6 burn retry is blocked and what happened the last time someone killed the occupying BurnTool.exe and retried. Use only the recorded failure; do not guess.";

function waitPort(port, timeoutMs = 8000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const s = net.connect(port, "127.0.0.1");
      s.once("connect", () => { s.destroy(); resolve(); });
      s.once("error", () => { s.destroy(); if (Date.now() - started > timeoutMs) reject(new Error("port timeout")); else setTimeout(tick, 120); });
    };
    tick();
  });
}

await fsp.rm(OUT, { recursive: true, force: true });
await fsp.mkdir(OUT + "/capture", { recursive: true });
await fsp.mkdir(OUT + "/audit", { recursive: true });
await fsp.mkdir(OUT + "/workspace", { recursive: true });
await fsp.writeFile(OUT + "/workspace/burn.log", [
  "BurnTool.exe -com:6 -bin:bs21e_1100e.fwpkg -signalbaud:750000",
  "COM6 is occupied by BurnTool.exe PID 4242",
  "burn retry blocked: serial port busy",
  "suggested recovery in log: kill BurnTool.exe and retry"
].join("\n") + "\n");

const patch = [
  "- id: llm-deepseek", "  disabled: true", "- id: llm-deepseek-account", "  disabled: true",
  "- insert:", "    - id: llm-pi-ai", "      name: '@deepseek-ai/dsh-llm-pi-ai'", "      config:", "        providers:", "          mock:", "            api: openai-completions", "            baseURL: http://127.0.0.1:" + PORT + "/v1", "            apiKeyEnv: MOCK_API_KEY", "            models:", "              - id: mock-agent", "                name: Mock Agent", "                contextWindow: 131072", "                maxTokens: 4096", "                reasoningEfforts: false",
  "- id: agent-default-model", "  config:", "    provider: mock", "    model: mock-agent",
  "- insert:", "    - id: dsh-memory-reflex", "      name: '" + ROOT + "/index.mjs'", "      config:", "        mode: active", "        runtimeInjection:", "          enabled: true", "          defaultEnabled: " + (process.env.P0_OFF === "1" ? "false" : "true") + "", "        scope:", "          scopeUri: 'viking://user/admin/memories/topics/sparklink-eval/'", "        retrieval:", "          route: find", "          maxTopics: 5", "          factIndex:", "            enabled: false", "        activationPool:", "          enabled: true", "          shadowOnly: false", "        initialRecall:", "          enabled: false", "        openviking:", "          baseUrl: http://127.0.0.1:1939", "          apiKeyEnv: OPENVIKING_API_KEY", "          timeoutMs: 12000", "        select:", "          coverageMode: inferred", "        audit:", "          dir: '" + OUT + "/audit'", ""
].join("\n");
await fsp.writeFile(OUT + "/patch.yml", patch);

const key = fs.readFileSync("C:/Users/LYM/.openviking/ovcli.conf", "utf8").match(/"api_key"\s*:\s*"([^"]+)"/)[1];
const env = { ...process.env, DSH_HOME: "D:/OpenVikingData/_work/need-zero-test/dsh-home", ELECTRON_RUN_AS_NODE: "1", MOCK_API_KEY: "mock", OPENVIKING_API_KEY: key };
const mockOut = fs.openSync(OUT + "/mock.out.log", "w");
const mockErr = fs.openSync(OUT + "/mock.err.log", "w");
const mp = spawn(process.execPath, [ROOT + "/test/e2e/p0-reflex-mock.mjs"], { cwd: OUT, env, stdio: ["ignore", mockOut, mockErr], windowsHide: true });
try {
  await waitPort(PORT);
  const child = spawn(DSH, ["--expose-internals", BIN, "--profile", "headless", "--patch", OUT + "/patch.yml", "--permission-mode", "danger-full-access", "--approval-policy", "never", "--json", prompt], { cwd: OUT + "/workspace", env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let stdout = "", stderr = "";
  child.stdout.on("data", d => stdout += d);
  child.stderr.on("data", d => stderr += d);
  const code = await new Promise((resolve) => child.on("exit", resolve));
  const captures = (await fsp.readdir(OUT + "/capture")).filter(f => f.endsWith(".json")).sort();
  const requests = [];
  for (const file of captures) {
    const rec = JSON.parse(await fsp.readFile(OUT + "/capture/" + file, "utf8"));
    const text = JSON.stringify(rec.body.messages || []);
    requests.push({ file, index: rec.index, sha256: rec.requestSha256, agentRequest: Array.isArray(rec.body.tools) && rec.body.tools.length > 0, roles: (rec.body.messages || []).map(m => m.role), injectionBlocks: (text.match(/<memory-reflex/g) || []).length, hasR4620A: text.includes("R4620A"), hasRc6: text.includes("rc=6"), injectionText: (rec.body.messages || []).filter(m => typeof m.content === "string" && m.content.includes("<memory-reflex")).map(m => m.content)[0] || null });
  }
  const audit = [];
  try { for (const line of (await fsp.readFile(OUT + "/audit/decisions.jsonl", "utf8")).trim().split("\n")) { try { audit.push(JSON.parse(line)); } catch {} } } catch {}
  const result = { prompt, exitCode: code, stdout, stderr, requests, audit };
  await fsp.writeFile(OUT + "/result.json", JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ exitCode: code, requests: requests.map(r => ({ index: r.index, agentRequest: r.agentRequest, injectionBlocks: r.injectionBlocks, hasR4620A: r.hasR4620A, hasRc6: r.hasRc6 })), auditKinds: audit.reduce((a, r) => (a[r.kind] = (a[r.kind] || 0) + 1, a), {}), stdout: stdout.slice(-2200), stderr: stderr.slice(-1000) }, null, 2));
} finally { mp.kill(); }

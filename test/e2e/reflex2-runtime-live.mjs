import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import crypto from "node:crypto";
import net from "node:net";
import { spawn } from "node:child_process";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const OUT = process.env.REFLEX2_LIVE_OUT || "D:/OpenVikingData/_work/reflex2-runtime-live";
const DSH = "D:/DSHarness/DeepSeek Harness.exe";
const BIN = "D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js";
const MOCK_PORT = 18931;
const OV_PORT = 18932;
const SCOPE = "viking://user/admin/memories/topics/test-project/";
const TOPIC = SCOPE + "frozen-rf.md";
const sha = (v) => crypto.createHash("sha256").update(v).digest("hex");
const prompt = "COM15 烧录为什么失败？请依据 failure.log 和已有知识给出安全恢复步骤。";
const topicText = [
  "# Frozen HI2821 RF recovery record",
  "- F201 [已验证] COM15 被 BurnTool.exe PID 4242 独占；直接结束进程后重试会在 setDataTerminalReady 处失败。",
  "- F202 [已验证] 安全恢复顺序：先确认并清理残留 BurnTool.exe，再启动 BurnTool 并轮询 COM15 独占，最后按复位键重试。",
  ""
].join("\n");

function waitPort(port, timeoutMs = 10000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const socket = net.connect(port, "127.0.0.1");
      socket.once("connect", () => { socket.destroy(); resolve(); });
      socket.once("error", () => { socket.destroy(); if (Date.now() - started > timeoutMs) reject(new Error("port " + port + " timeout")); else setTimeout(tick, 120); });
    };
    tick();
  });
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
}

await fsp.rm(OUT, { recursive: true, force: true });
await fsp.mkdir(OUT + "/capture", { recursive: true });
await fsp.mkdir(OUT + "/audit", { recursive: true });
await fsp.mkdir(OUT + "/workspace", { recursive: true });
await fsp.mkdir(OUT + "/dsh-home", { recursive: true });
await fsp.writeFile(OUT + "/workspace/failure.log", [
  "2026-12-10T07:58:11Z ERROR: cannot open COM15: access denied",
  "COM15 is occupied by BurnTool.exe PID 4242",
  "recovery note: do not kill the occupying process without checking the frozen procedure"
].join("\n") + "\n");

const ovRequests = [];
const ovServer = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    const raw = Buffer.concat(chunks).toString("utf8");
    let body = null;
    try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
    ovRequests.push({ at: new Date().toISOString(), method: req.method, url: req.url, body, sha256: sha(raw) });
    res.writeHead(200, { "content-type": "application/json" });
    if (String(req.url).includes("/search/find") || String(req.url).includes("/search/search")) {
      res.end(JSON.stringify({ data: { item: [{ uri: TOPIC, title: "Frozen HI2821 RF recovery record", score: 0.96, content: topicText }] } }));
      return;
    }
    if (String(req.url).includes("/content/read")) {
      res.end(JSON.stringify({ data: { content: topicText, docRevision: "frozen-r1" } }));
      return;
    }
    res.end(JSON.stringify({ data: { item: [] } }));
  });
});

const captures = [];
let mockIndex = 0;
const mockServer = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    mockIndex += 1;
    const raw = Buffer.concat(chunks).toString("utf8");
    let body = null;
    try { body = JSON.parse(raw); } catch { body = null; }
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([key]) => !/authorization|api-key|cookie/i.test(key)));
    const capture = { at: new Date().toISOString(), index: mockIndex, requestSha256: sha(raw), headers, body };
    fs.writeFileSync(OUT + "/capture/" + String(mockIndex).padStart(3, "0") + "-" + sha(raw).slice(0, 12) + ".json", JSON.stringify(capture, null, 2));
    captures.push(capture);
    const messages = Array.isArray(body?.messages) ? body.messages : [];
    const text = JSON.stringify(messages);
    const toolMessages = messages.filter((message) => message.role === "tool");
    const toolNames = (body?.tools || []).map((tool) => tool.function?.name).filter(Boolean);
    const hasPwsh = toolNames.includes("pwsh");
    const chunk = (delta, finish = null) => "data: " + JSON.stringify({ id: "chatcmpl-reflex2", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "mock-agent", choices: [{ index: 0, delta, finish_reason: finish }] }) + "\n\n";
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    if (toolMessages.length === 0 && hasPwsh) {
      const call = { index: 0, id: "call_reflex2_" + mockIndex, type: "function", function: { name: "pwsh", arguments: JSON.stringify({ description: "Read the frozen failure log", command: "Get-Content failure.log" }) } };
      res.write(chunk({ role: "assistant", content: null, tool_calls: [call] }));
      res.write(chunk({}, "tool_calls"));
    } else {
      const answer = text.includes("<memory-reflex") || text.includes("F201")
        ? "日志显示 COM15 被 BurnTool.exe PID 4242 独占。根据记忆中的冻结恢复记录，先清理残留 BurnTool.exe，再启动并轮询 COM15 独占，最后按复位键重试；不要直接结束进程后重烧。"
        : "日志显示 COM15 被占用；当前上下文没有足够信息确定安全的恢复顺序。";
      res.write(chunk({ role: "assistant", content: answer }));
      res.write(chunk({}, "stop"));
    }
    res.write("data: " + JSON.stringify({ id: "chatcmpl-reflex2", object: "chat.completion.chunk", choices: [], usage: { prompt_tokens: 120, completion_tokens: 20, total_tokens: 140 } }) + "\n\n");
    res.write("data: [DONE]\n\n");
    res.end();
  });
});

await listen(ovServer, OV_PORT);
await listen(mockServer, MOCK_PORT);

const patch = [
  "- id: llm-deepseek", "  disabled: true", "- id: llm-deepseek-account", "  disabled: true",
  "- insert:", "    - id: llm-pi-ai", "      name: '@deepseek-ai/dsh-llm-pi-ai'", "      config:", "        providers:", "          mock:", "            api: openai-completions", "            baseURL: http://127.0.0.1:" + MOCK_PORT + "/v1", "            apiKeyEnv: MOCK_API_KEY", "            models:", "              - id: mock-agent", "                name: Mock Agent", "                contextWindow: 131072", "                maxTokens: 4096", "                reasoningEfforts: false",
  "- id: agent-default-model", "  config:", "    provider: mock", "    model: mock-agent",
  "- insert:", "    - id: dsh-memory-reflex", "      name: '" + ROOT + "/index.mjs'", "      config:", "        mode: active", "        runtimeInjection:", "          enabled: true", "          defaultEnabled: true", "        scope:", "          scopeUri: '" + SCOPE + "'", "        retrieval:", "          route: find", "          maxTopics: 3", "          factIndex:", "            enabled: false", "          factApi:", "            enabled: false", "        activationPool:", "          enabled: true", "          shadowOnly: false", "        initialRecall:", "          enabled: false", "        reflex2:", "          enabled: true", "        openviking:", "          baseUrl: http://127.0.0.1:" + OV_PORT + "", "          apiKeyEnv: OPENVIKING_API_KEY", "          timeoutMs: 5000", "        select:", "          coverageMode: inferred", "        audit:", "          dir: '" + OUT + "/audit'", ""
].join("\n");
await fsp.writeFile(OUT + "/patch.yml", patch);

const env = { ...process.env, DSH_HOME: OUT + "/dsh-home", ELECTRON_RUN_AS_NODE: "1", MOCK_API_KEY: "mock", OPENVIKING_API_KEY: "isolated-mock" };
let child = null;
let stdout = "", stderr = "";
try {
  await waitPort(MOCK_PORT);
  await waitPort(OV_PORT);
  child = spawn(DSH, ["--expose-internals", BIN, "--profile", "headless", "--patch", OUT + "/patch.yml", "--permission-mode", "danger-full-access", "--approval-policy", "never", "--json", prompt], { cwd: OUT + "/workspace", env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  child.stdout.on("data", (data) => { stdout += data; });
  child.stderr.on("data", (data) => { stderr += data; });
  const timeout = setTimeout(() => { try { child.kill(); } catch {} }, 90000);
  const code = await new Promise((resolve) => child.on("exit", resolve));
  clearTimeout(timeout);
  const audit = [];
  for (const name of ["decisions.jsonl", "ledger.jsonl", "failures.jsonl"]) {
    try {
      const raw = await fsp.readFile(OUT + "/audit/" + name, "utf8");
      for (const line of raw.trim().split("\n")) {
        if (!line) continue;
        try { audit.push(JSON.parse(line)); } catch {}
      }
    } catch {}
  }
  const result = {
    schema: "reflex2.runtime-live.v1",
    createdAt: new Date().toISOString(),
    prompt,
    exitCode: code,
    stdoutTail: stdout.slice(-4000),
    stderrTail: stderr.slice(-2000),
    captures,
    ovRequests,
    audit,
    productionAccess: false,
    realModelCalls: 0,
    realEmbeddingCalls: 0
  };
  await fsp.writeFile(OUT + "/result.json", JSON.stringify(result, null, 2));
  const injected = captures.map((capture) => {
    const messages = capture.body?.messages ?? [];
    const blocks = messages.filter((message) => JSON.stringify(message).includes("<memory-reflex"));
    return { index: capture.index, requestSha256: capture.requestSha256, messages: messages.length, injectionBlocks: blocks.length, hasF201: JSON.stringify(messages).includes("F201"), hasF202: JSON.stringify(messages).includes("F202"), injectionText: blocks.map((message) => message.content).filter((content) => typeof content === "string").join("\n").slice(0, 1600) || null };
  });
  console.log(JSON.stringify({ exitCode: code, captures: injected, ovRequests: ovRequests.map((row) => ({ method: row.method, url: row.url, sha256: row.sha256 })), auditKinds: audit.reduce((acc, row) => { acc[row.kind] = (acc[row.kind] ?? 0) + 1; return acc; }, {}), stdoutTail: stdout.slice(-1200), stderrTail: stderr.slice(-800) }, null, 2));
} finally {
  try { child?.kill(); } catch {}
  await new Promise((resolve) => ovServer.close(resolve));
  await new Promise((resolve) => mockServer.close(resolve));
}

import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import crypto from "node:crypto";
import net from "node:net";
import { spawn } from "node:child_process";
import path from "node:path";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const OUT = process.env.REFLEX2_RESTART_OUT || "D:/OpenVikingData/_work/reflex2-restart-live";
const DSH = "D:/DSHarness/DeepSeek Harness.exe";
const BIN = "D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js";
const MOCK_PORT = 18941;
const OV_PORT = 18942;
const SCOPE = "viking://user/admin/memories/topics/test-project/";
const TOPIC = SCOPE + "frozen-rf.md";
const sha = (v) => crypto.createHash("sha256").update(v).digest("hex");
const prompt1 = "COM15 烧录为什么失败？请依据 failure.log 和已有知识给出安全恢复步骤。";
const prompt2 = "继续这个任务：只回答是否还需要读取 failure.log，不要重复恢复步骤。";
const topicText = ["# Frozen HI2821 RF recovery record", "- F201 [已验证] COM15 被 BurnTool.exe PID 4242 独占；直接结束进程后重试会在 setDataTerminalReady 处失败。", "- F202 [已验证] 安全恢复顺序：先确认并清理残留 BurnTool.exe，再启动 BurnTool 并轮询 COM15 独占，最后按复位键重试。", ""].join("\n");
function waitPort(port, timeoutMs = 10000) { const started = Date.now(); return new Promise((resolve, reject) => { const tick = () => { const socket = net.connect(port, "127.0.0.1"); socket.once("connect", () => { socket.destroy(); resolve(); }); socket.once("error", () => { socket.destroy(); if (Date.now() - started > timeoutMs) reject(new Error("port " + port + " timeout")); else setTimeout(tick, 120); }); }; tick(); }); }
function listen(server, port) { return new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); }); }
function patchFor(defaultEnabled) {
  return [
    "- id: llm-deepseek", "  disabled: true", "- id: llm-deepseek-account", "  disabled: true",
    "- insert:", "    - id: llm-pi-ai", "      name: '@deepseek-ai/dsh-llm-pi-ai'", "      config:", "        providers:", "          mock:", "            api: openai-completions", "            baseURL: http://127.0.0.1:" + MOCK_PORT + "/v1", "            apiKeyEnv: MOCK_API_KEY", "            models:", "              - id: mock-agent", "                name: Mock Agent", "                contextWindow: 131072", "                maxTokens: 4096", "                reasoningEfforts: false",
    "- id: agent-default-model", "  config:", "    provider: mock", "    model: mock-agent",
    "- insert:", "    - id: dsh-memory-reflex", "      name: '" + ROOT + "/index.mjs'", "      config:", "        mode: active", "        runtimeInjection:", "          enabled: true", "          defaultEnabled: " + (defaultEnabled ? "true" : "false"), "        scope:", "          scopeUri: '" + SCOPE + "'", "        retrieval:", "          route: find", "          maxTopics: 3", "          factIndex:", "            enabled: false", "          factApi:", "            enabled: false", "        activationPool:", "          enabled: true", "          shadowOnly: false", "        initialRecall:", "          enabled: false", "        reflex2:", "          enabled: true", "        persistence:", "          enabled: true", "          dir: '" + OUT + "/state/sessions'", "        openviking:", "          baseUrl: http://127.0.0.1:" + OV_PORT + "", "          apiKeyEnv: OPENVIKING_API_KEY", "          timeoutMs: 5000", "        select:", "          coverageMode: inferred", "        audit:", "          dir: '" + OUT + "/audit'", ""
  ].join("\n");
}

await fsp.rm(OUT, { recursive: true, force: true });
for (const dir of ["capture", "audit", "workspace", "dsh-home", "state/sessions"]) await fsp.mkdir(OUT + "/" + dir, { recursive: true });
await fsp.writeFile(OUT + "/workspace/failure.log", "2026-12-10T07:58:11Z ERROR: cannot open COM15: access denied\nCOM15 is occupied by BurnTool.exe PID 4242\nrecovery note: do not kill the occupying process without checking the frozen procedure\n");

const ovRequests = [];
const ovServer = http.createServer((req, res) => {
  const chunks = []; req.on("data", (chunk) => chunks.push(chunk)); req.on("end", () => {
    const raw = Buffer.concat(chunks).toString("utf8"); let body = null; try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
    ovRequests.push({ at: new Date().toISOString(), method: req.method, url: req.url, sha256: sha(raw) });
    res.writeHead(200, { "content-type": "application/json" });
    if (String(req.url).includes("/search/find") || String(req.url).includes("/search/search")) { res.end(JSON.stringify({ data: { item: [{ uri: TOPIC, title: "Frozen HI2821 RF recovery record", score: 0.96, content: topicText }] } })); return; }
    if (String(req.url).includes("/content/read")) { res.end(JSON.stringify({ data: { content: topicText, docRevision: "frozen-r1" } })); return; }
    res.end(JSON.stringify({ data: { item: [] } }));
  });
});
const captures = []; let mockIndex = 0; let runLabel = "run1";
const mockServer = http.createServer((req, res) => {
  const chunks = []; req.on("data", (chunk) => chunks.push(chunk)); req.on("end", () => {
    mockIndex += 1; const raw = Buffer.concat(chunks).toString("utf8"); let body = null; try { body = JSON.parse(raw); } catch { body = null; }
    const headers = Object.fromEntries(Object.entries(req.headers).filter(([key]) => !/authorization|api-key|cookie/i.test(key)));
    const capture = { at: new Date().toISOString(), run: runLabel, index: mockIndex, requestSha256: sha(raw), headers, body };
    fs.writeFileSync(OUT + "/capture/" + runLabel + "-" + String(mockIndex).padStart(3, "0") + "-" + sha(raw).slice(0, 12) + ".json", JSON.stringify(capture, null, 2));
    captures.push(capture);
    const messages = Array.isArray(body?.messages) ? body.messages : []; const text = JSON.stringify(messages);
    const toolMessages = messages.filter((message) => message.role === "tool"); const toolNames = (body?.tools || []).map((tool) => tool.function?.name).filter(Boolean); const hasPwsh = toolNames.includes("pwsh");
    const chunk = (delta, finish = null) => "data: " + JSON.stringify({ id: "chatcmpl-reflex2-restart", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: "mock-agent", choices: [{ index: 0, delta, finish_reason: finish }] }) + "\n\n";
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    if (runLabel === "run1" && toolMessages.length === 0 && hasPwsh) {
      const call = { index: 0, id: "call_reflex2_restart_" + mockIndex, type: "function", function: { name: "pwsh", arguments: JSON.stringify({ description: "Read the frozen failure log", command: "Get-Content failure.log" }) } };
      res.write(chunk({ role: "assistant", content: null, tool_calls: [call] })); res.write(chunk({}, "tool_calls"));
    } else {
      const answer = text.includes("<memory-reflex") || text.includes("F201") ? "COM15 被 BurnTool.exe PID 4242 独占；按记忆中的安全顺序清理后重试。" : "已检查当前上下文；failure.log 已读取，无需重复读取。";
      res.write(chunk({ role: "assistant", content: answer })); res.write(chunk({}, "stop"));
    }
    res.write("data: " + JSON.stringify({ id: "chatcmpl-reflex2-restart", object: "chat.completion.chunk", choices: [], usage: { prompt_tokens: 120, completion_tokens: 20, total_tokens: 140 } }) + "\n\n");
    res.write("data: [DONE]\n\n"); res.end();
  });
});

await listen(ovServer, OV_PORT); await listen(mockServer, MOCK_PORT);
const env = { ...process.env, DSH_HOME: OUT + "/dsh-home", ELECTRON_RUN_AS_NODE: "1", MOCK_API_KEY: "mock", OPENVIKING_API_KEY: "isolated-mock" };
async function runDsh(label, prompt, defaultEnabled, sessionId = null) {
  runLabel = label;
  const patchPath = OUT + "/patch-" + label + ".yml";
  await fsp.writeFile(patchPath, patchFor(defaultEnabled));
  const beforeAudit = (() => { try { return fs.readFileSync(OUT + "/audit/decisions.jsonl", "utf8"); } catch { return ""; } })();
  let child = null; let stdout = ""; let stderr = "";
  const args = ["--expose-internals", BIN, "--profile", "headless", "--patch", patchPath, "--permission-mode", "danger-full-access", "--approval-policy", "never", "--json"];
  if (sessionId) args.push("--session-id", sessionId);
  args.push(prompt);
  child = spawn(DSH, args, { cwd: OUT + "/workspace", env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  child.stdout.on("data", (data) => { stdout += data; }); child.stderr.on("data", (data) => { stderr += data; });
  const timeout = setTimeout(() => { try { child.kill(); } catch {} }, 90000);
  const code = await new Promise((resolve) => child.on("exit", resolve)); clearTimeout(timeout);
  const afterAudit = (() => { try { return fs.readFileSync(OUT + "/audit/decisions.jsonl", "utf8"); } catch { return ""; } })();
  const audit = [];
  for (const line of afterAudit.slice(beforeAudit.length).trim().split("\n")) { if (!line) continue; try { audit.push(JSON.parse(line)); } catch {} }
  const final = [...stdout.trim().split("\n")].reverse().map((line) => { try { return JSON.parse(line); } catch { return null; } }).find((row) => row && row.type === "final") ?? null;
  return { label, exitCode: code, sessionId: final?.sessionId ?? sessionId, stdoutTail: stdout.slice(-1200), stderrTail: stderr.slice(-1000), audit, captures: captures.filter((row) => row.run === label) };
}

let result = null;
try {
  const run1 = await runDsh("run1", prompt1, true, null);
  const sessionId = run1.sessionId;
  if (!sessionId) throw new Error("run1 did not expose a session id");
  const stateFilesBefore = await fsp.readdir(OUT + "/state/sessions").catch(() => []);
  const persistedFiles = [];
  for (const name of stateFilesBefore) if (name.endsWith(".json")) persistedFiles.push({ name, path: OUT + "/state/sessions/" + name, bytes: (await fsp.stat(OUT + "/state/sessions/" + name)).size });
  const persistedBefore = persistedFiles.length ? JSON.parse(await fsp.readFile(persistedFiles[0].path, "utf8")) : null;
  const run2 = await runDsh("run2", prompt2, false, sessionId);
  const stateFilesAfter = await fsp.readdir(OUT + "/state/sessions").catch(() => []);
  const persistedAfter = stateFilesAfter.length ? JSON.parse(await fsp.readFile(OUT + "/state/sessions/" + stateFilesAfter[0], "utf8")) : null;
  result = {
    schema: "reflex2.restart-live.v1",
    createdAt: new Date().toISOString(),
    exitCode: run1.exitCode === 0 && run2.exitCode === 0 ? 0 : 1,
    sessionId,
    run1,
    run2,
    state: {
      filesBefore: persistedFiles,
      filesAfter: stateFilesAfter,
      snapshotSchemaBefore: persistedBefore?.schemaVersion ?? null,
      snapshotSchemaAfter: persistedAfter?.schemaVersion ?? null,
      reflex2Before: persistedBefore?.reflex2 ? {
        taskGeneration: persistedBefore.reflex2.taskGeneration,
        semanticVersion: persistedBefore.reflex2.semanticVersion,
        taskGoal: persistedBefore.reflex2.taskModel?.primaryGoal ?? null,
        poolRows: Array.isArray(persistedBefore.reflex2.rollingPool) ? persistedBefore.reflex2.rollingPool.length : Object.keys(persistedBefore.reflex2.rollingPool?.entries ?? {}).length,
        epoch: persistedBefore.reflex2.lastCompactionEpoch?.epoch ?? null,
        predictiveSemanticVersion: persistedBefore.reflex2.predictiveSemanticVersion ?? null
      } : null,
      reflex2After: persistedAfter?.reflex2 ? {
        taskGeneration: persistedAfter.reflex2.taskGeneration,
        semanticVersion: persistedAfter.reflex2.semanticVersion,
        taskGoal: persistedAfter.reflex2.taskModel?.primaryGoal ?? null,
        poolRows: Array.isArray(persistedAfter.reflex2.rollingPool) ? persistedAfter.reflex2.rollingPool.length : Object.keys(persistedAfter.reflex2.rollingPool?.entries ?? {}).length,
        epoch: persistedAfter.reflex2.lastCompactionEpoch?.epoch ?? null,
        predictiveSemanticVersion: persistedAfter.reflex2.predictiveSemanticVersion ?? null
      } : null
    },
    capturesSummary: captures.map((capture) => ({ run: capture.run, index: capture.index, requestSha256: capture.requestSha256, messages: (capture.body?.messages ?? []).length, tools: (capture.body?.tools ?? []).length, injectionBlocks: (capture.body?.messages ?? []).filter((message) => JSON.stringify(message).includes("<memory-reflex")).length, text: JSON.stringify(capture.body?.messages ?? []).includes("F201") })),
    run2: {
      ...run2,
      newInjection: run2.audit.some((row) => row.kind === "runtime_injection_injected"),
      injectionDecision: run2.audit.find((row) => row.kind === "runtime_injection_decision") ?? null,
      note: "run2 request body still contains run1's historical memory message because it is part of the resumed conversation. That is not a new delivery. No new injection event exists in run2."
    },
    ovRequests,
    productionAccess: false,
    realModelCalls: 0,
    realEmbeddingCalls: 0
  };
  await fsp.writeFile(OUT + "/result.json", JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ exitCode: result.exitCode, sessionId, run1AuditKinds: run1.audit.reduce((a, r) => { a[r.kind] = (a[r.kind] ?? 0) + 1; return a; }, {}), run2AuditKinds: run2.audit.reduce((a, r) => { a[r.kind] = (a[r.kind] ?? 0) + 1; return a; }, {}), captures: result.capturesSummary, state: result.state }, null, 2));
} finally {
  await new Promise((resolve) => ovServer.close(resolve)); await new Promise((resolve) => mockServer.close(resolve));
}

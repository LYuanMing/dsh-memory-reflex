/**
 * Real DSH request observation harness for Memory Reflex P1.
 *
 * It composes an isolated headless DSH profile with:
 *   - a local OpenAI-compatible provider that records every request body
 *   - a local OpenViking-shaped find endpoint with one fixture topic
 *   - the Memory Reflex plugin loaded from this repository in active mode
 *
 * The DSH Agent Loop, session persistence, pre-step hooks and request builder
 * are the real product code. The provider is scripted, so no model is called.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const outRoot = process.argv[2] ? path.resolve(process.argv[2]) : path.join(repo, "eval", "results", "dsh-request-observation");
const arm = String(process.env.P1_ARM || "I3").toUpperCase();
if (!["I0", "I1", "I2", "I3"].includes(arm)) throw new Error("P1_ARM must be I0, I1, I2 or I3");
const cli = process.env.DSH_CLI || "D:/DSHarness/resources/runtime/cli/bin/dsh.cmd";
const topicUri = "viking://user/admin/memories/topics/fixture/device.md";
const topic = [
  "# Fixture Device",
  "",
  "- F001 [配置；已验证] fixture 设备的 commitTokenThreshold 是 12000。",
  "- F002 [观察] fixture 设备通过本地串口连接。",
  "- F003 [结论；已验证] OpenVikingData 下 read 工具读取 missing-fixture.txt 失败，错误为 not found，原因是路径不存在。",
  ""
].join("\n");

fs.rmSync(outRoot, { recursive: true, force: true });
fs.mkdirSync(outRoot, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startObserver() {
  const state = { ov: [], llm: [] };
  const ov = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      state.ov.push({ at: new Date().toISOString(), url: req.url, body });
      const payload = { code: 0, message: "ok", data: { item: [{ uri: topicUri, title: "Fixture Device", score: 0.95, content: topic }] } };
      const text = JSON.stringify(payload);
      res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
      res.end(text);
    });
  });
  const llm = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      let parsed = body;
      try { parsed = JSON.parse(body); } catch {}
      state.llm.push({ at: new Date().toISOString(), url: req.url, body: parsed });
      const messages = Array.isArray(parsed?.messages) ? parsed.messages : [];
      const prompt = JSON.stringify(messages).slice(-3000);
      const isTitle = prompt.includes("Generate the session title");
      const userText = messages.filter((m) => m.role === "user").map((m) => String(m.content ?? "")).join("\n");
      const hasToolResult = messages.some((m) => m.role === "tool");
      const toolError = !isTitle && !hasToolResult && userText.includes("触发工具错误");
      const content = isTitle ? "Fixture Device" : "fixture 设备的 commitTokenThreshold 是 12000。";
      const id = "chatcmpl-fixture-" + state.llm.length;
      const created = Math.floor(Date.now() / 1000);
      const chunks = toolError ? [
        { id, object: "chat.completion.chunk", created, model: "fixture-model", choices: [{ index: 0, delta: { role: "assistant", content: null, tool_calls: [{ index: 0, id: "call_fixture_read", type: "function", function: { name: "read", arguments: JSON.stringify({ file_path: path.join(outRoot, "cwd", "missing-fixture.txt") }) } }] }, finish_reason: null }] },
        { id, object: "chat.completion.chunk", created, model: "fixture-model", choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }
      ] : [
        { id, object: "chat.completion.chunk", created, model: "fixture-model", choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] },
        { id, object: "chat.completion.chunk", created, model: "fixture-model", choices: [{ index: 0, delta: { content }, finish_reason: null }] },
        { id, object: "chat.completion.chunk", created, model: "fixture-model", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }
      ];
      if (req.method !== "POST") { res.writeHead(404).end(); return; }
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", connection: "keep-alive" });
      for (const c of chunks) res.write("data: " + JSON.stringify(c) + "\n\n");
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });
  await new Promise((r) => ov.listen(0, "127.0.0.1", r));
  await new Promise((r) => llm.listen(0, "127.0.0.1", r));
  return { state, ov, llm, ovPort: ov.address().port, llmPort: llm.address().port };
}

function writeProfile(home, ovPort, llmPort, auditDir, armName) {
  const profile = path.join(home, "profiles", "headless");
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(home, "profiles", "headless", "package.json"), JSON.stringify({
    name: "dsh-profile-headless", private: true, dependencies: {},
    dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-headless"] } }
  }, null, 2));
  fs.writeFileSync(path.join(profile, "cordis.yml"), "[]\n");
  fs.writeFileSync(path.join(profile, "pnpm-workspace.yaml"), "packages: []\n");
  const pluginPath = path.join(repo, "index.mjs").split(path.sep).join("/");
  const patch = `- id: llm-pi-ai
  config:
    providers:
      fixture:
        api: openai-completions
        baseURL: http://127.0.0.1:${llmPort}/v1
        apiKeyEnv: FIXTURE_API_KEY
        models:
          - id: fixture-model
            name: Fixture Model
            contextWindow: 131072
            maxTokens: 8192
            input:
              - text
- id: agent-default-model
  config:
    provider: fixture
    model: fixture-model
- insert:
    - id: dsh-memory-reflex
      name: '${pluginPath}'
      config:
        mode: ${armName === "I0" ? "off" : "active"}
        scope:
          project: fixture
        retrieval:
          route: find
          maxTopics: 3
          factApi:
            enabled: false
        openviking:
          baseUrl: http://127.0.0.1:${ovPort}
          apiKey: ''
          apiKeyEnv: ''
          timeoutMs: 2000
        budgets:
          syncBudgetMs: 800
          syncBackendCalls: 1
        select:
          coverageMode: inferred
        sessionDedup:
          enabled: false
        activationPool:
          enabled: ${armName === "I3"}
          shadowOnly: false
          discovery:
            enabled: ${armName === "I3"}
        initialRecall:
          enabled: ${armName === "I2" || armName === "I3"}
          useBoundedSync: true
          syncBudgetMs: 800
          syncBackendCalls: 1
        potentialNeed:
          enabled: false
        persistence:
          enabled: false
        audit:
          dir: '${auditDir.split(path.sep).join("/")}'
`;
  fs.writeFileSync(path.join(profile, "cordis.patch.yml"), patch);
}

function runDsh({ home, cwd, prompt, sessionId = null }) {
  return new Promise((resolve) => {
    const args = ["--profile", "headless", "--permission-mode", "danger-full-access", "--approval-policy", "never", "--json"];
    if (sessionId) args.push("--session-id", sessionId);
    const command = [cli, ...args].map((s) => '"' + String(s).replace(/"/g, '""') + '"').join(" ");
    const child = spawn(command, { shell: true,
      cwd,
      env: { ...process.env, DSH_HOME: home, FIXTURE_API_KEY: "fixture-key", DSH_TELEMETRY_MODE: "DISABLED" },
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "", stderr = "";
    child.stdout.on("data", (c) => { stdout += c; });
    child.stderr.on("data", (c) => { stderr += c; });
    const timer = setTimeout(() => { try { child.kill(); } catch {} }, 120000);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const events = stdout.split(/\r?\n/).filter((l) => l.trim().startsWith("{")).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const session = events.find((e) => e.type === "session")?.sessionId ?? null;
      const final = events.find((e) => e.type === "final") ?? null;
      resolve({ code, signal, stdout, stderr, events, sessionId: session, final });
    });
    child.stdin.end(prompt + "\n");
  });
}

function memoryBlocks(request) {
  const messages = request?.body?.messages;
  if (!Array.isArray(messages)) return [];
  return messages.filter((m) => typeof m.content === "string" && m.content.includes("<memory-reflex")).map((m) => m.content);
}

function summarizeMainRequests(requests, sessionIdOfRun) {
  return requests.map((r, i) => {
    const messages = r.body?.messages ?? [];
    const isTitle = JSON.stringify(messages).includes("Generate the session title");
    const blocks = memoryBlocks(r);
    return {
      index: i + 1,
      at: r.at,
      kind: isTitle ? "title" : "main",
      messageCount: messages.length,
      blockCount: blocks.length,
      uniqueBlocks: [...new Set(blocks)].length,
      blockTexts: [...new Set(blocks)],
      userTexts: messages.filter((m) => m.role === "user").map((m) => String(m.content).slice(0, 200))
    };
  });
}

const observer = await startObserver();
const home = path.join(outRoot, "home");
writeProfile(home, observer.ovPort, observer.llmPort, path.join(outRoot, "audit"), arm);
const cwd = path.join(outRoot, "cwd");
fs.mkdirSync(cwd, { recursive: true });

const report = { generatedAt: new Date().toISOString(), arm, cli, observerPorts: { ov: observer.ovPort, llm: observer.llmPort }, scenarios: [] };
const rawRequestsPath = path.join(outRoot, "serialized-requests.jsonl");

async function scenario(name, prompt, sessionId = null) {
  const ovBefore = observer.state.ov.length;
  const llmBefore = observer.state.llm.length;
  const run = await runDsh({ home, cwd, prompt, sessionId });
  const newRequests = observer.state.llm.slice(llmBefore);
  const newOv = observer.state.ov.slice(ovBefore);
  const summary = summarizeMainRequests(newRequests);
  for (const row of summary) {
    if (row.kind !== "main") continue;
    const request = newRequests[row.index - 1];
    fs.appendFileSync(rawRequestsPath, JSON.stringify({ arm, scenario: name, requestIndex: row.index, body: request?.body ?? null }) + "\n");
  }
  const record = {
    name, prompt, requestedSessionId: sessionId, sessionId: run.sessionId,
    exitCode: run.code, signal: run.signal,
    ovCalls: newOv.length,
    ovQueries: newOv.map((r) => { try { return JSON.parse(r.body).query; } catch { return r.body; } }),
    lmLRequests: summary,
    finalText: run.final?.text ?? null,
    stderrTail: run.stderr.slice(-1200)
  };
  report.scenarios.push(record);
  console.log(`scenario ${name}: exit=${run.code} requests=${summary.length} mainBlocks=${summary.filter((s) => s.kind === "main").reduce((n, s) => n + s.blockCount, 0)} ov=${newOv.length}`);
  return record;
}

const first = await scenario("first-user-turn", "fixture 设备的 commitTokenThreshold 是多少？");
const second = await scenario("resume-same-session", "再确认一次：fixture 设备的 commitTokenThreshold 是多少？", first.sessionId);
const freshSame = await scenario("new-session-same-question", "fixture 设备的 commitTokenThreshold 是多少？");
const toolError = await scenario("tool-error-next-step", "触发工具错误：请读取 fixture 的缺失文件，然后说明失败原因。");
const unrelated = await scenario("unrelated-new-session", "记录：这是一条测试笔记。");

fs.writeFileSync(path.join(outRoot, "observation.json"), JSON.stringify(report, null, 2));
const md = [];
md.push("# DSH real request observation");
md.push("");
md.push(`- Generated: ${report.generatedAt}`);
md.push(`- DSH CLI: \`${report.cli}\``);
md.push(`- Local provider ports: OpenViking mock ${report.observerPorts.ov}, LLM mock ${report.observerPorts.llm}`);
md.push("");
for (const s of report.scenarios) {
  md.push(`## ${s.name}`);
  md.push("");
  md.push(`Prompt: \`${s.prompt}\``);
  md.push(`Session: \`${s.sessionId ?? "none"}\`; exit ${s.exitCode}; OpenViking calls ${s.ovCalls}`);
  md.push("");
  md.push("| request | kind | messages | memory blocks | unique blocks |");
  md.push("| --- | --- | ---: | ---: | ---: |");
  for (const r of s.lmLRequests) md.push(`| ${r.index} | ${r.kind} | ${r.messageCount} | ${r.blockCount} | ${r.uniqueBlocks} |`);
  md.push("");
  if (s.ovQueries.length) md.push("OpenViking queries: " + s.ovQueries.map((q) => `\`${q}\``).join("; "));
  md.push("");
}
fs.writeFileSync(path.join(outRoot, "observation.md"), md.join("\n"));

const firstMain = first.lmLRequests.filter((r) => r.kind === "main");
const secondMain = second.lmLRequests.filter((r) => r.kind === "main");
const freshMain = freshSame.lmLRequests.filter((r) => r.kind === "main");
const toolMain = toolError.lmLRequests.filter((r) => r.kind === "main");
const unrelatedMain = unrelated.lmLRequests.filter((r) => r.kind === "main");
const checks = {
  firstRequestHasInjectedFact: firstMain.some((r) => r.blockTexts.some((t) => t.includes("commitTokenThreshold"))),
  firstRequestHasOneBlock: firstMain.reduce((n, r) => n + r.blockCount, 0) === 1,
  resumeReusesHistoryWithoutNewBlock: secondMain.every((r) => r.uniqueBlocks <= 1) && secondMain.reduce((n, r) => n + r.blockCount, 0) === 1,
  newSessionReinjects: freshMain.some((r) => r.blockTexts.some((t) => t.includes("commitTokenThreshold"))),
  toolErrorTriggeredBoundedRecall: (arm === "I0" ? toolError.ovCalls === 0 : (toolError.ovCalls >= 1 && toolError.ovCalls <= 2)) && toolMain.length >= 2
    && (arm === "I0" || (toolError.ovQueries ?? []).some((q) => !/当前任务语义发生变化|当前工具观察/.test(String(q)))),
  toolErrorAbstainedSafely: toolMain.every((r) => r.blockCount === 0),
  unrelatedNoInjection: unrelatedMain.every((r) => r.blockCount === 0),
  unrelatedNoBackendCall: unrelated.ovCalls === 0
};
report.checks = checks;
fs.writeFileSync(path.join(outRoot, "observation.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(checks, null, 2));

observer.ov.close();
observer.llm.close();
await sleep(50);
process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
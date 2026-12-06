/**
 * Real DSH request observation for P3 trustworthy cognitive support.
 *
 * The DSH Agent Loop, session, pre-step hook and request builder are real.
 * The provider is an OpenAI-compatible scripted endpoint; no model is called.
 * OpenViking is a local fixture endpoint with one conditional fact.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const outRoot = path.join(repo, "eval", "results", "dsh-p3-observation");
const cli = process.env.DSH_CLI || "D:/DSHarness/resources/runtime/cli/bin/dsh.cmd";
const topicUri = "viking://user/admin/memories/topics/fixture/device.md";
const topic = [
  "# Fixture Device",
  "",
  "- F001 [配置；已验证] fixture 设备的 commitTokenThreshold 是 12000，条件：仅当 VLM 遥测已启用。",
  "- F002 [观察] fixture 设备通过本地串口连接。",
  ""
].join("\n");

fs.rmSync(outRoot, { recursive: true, force: true });
fs.mkdirSync(outRoot, { recursive: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
      const content = isTitle ? "Fixture Device" : "fixture 设备的 commitTokenThreshold 是 12000。";
      const id = "chatcmpl-p3-" + state.llm.length;
      const created = Math.floor(Date.now() / 1000);
      const chunks = [
        { id, object: "chat.completion.chunk", created, model: "fixture-model", choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] },
        { id, object: "chat.completion.chunk", created, model: "fixture-model", choices: [{ index: 0, delta: { content }, finish_reason: null }] },
        { id, object: "chat.completion.chunk", created, model: "fixture-model", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }
      ];
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", connection: "keep-alive" });
      for (const c of chunks) res.write("data: " + JSON.stringify(c) + "\n\n");
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });
  await new Promise((resolve) => ov.listen(0, "127.0.0.1", resolve));
  await new Promise((resolve) => llm.listen(0, "127.0.0.1", resolve));
  return { state, ov, llm, ovPort: ov.address().port, llmPort: llm.address().port };
}

function writeProfile(home, ovPort, llmPort, auditDir) {
  const profile = path.join(home, "profiles", "headless");
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(profile, "package.json"), JSON.stringify({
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
        mode: active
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
          grounding: true
          coverageMode: inferred
          trust:
            enabled: true
            minReliability: medium
            allowCueing: true
          knowledgeDelta:
            enabled: true
            minIncrement: 0.05
        sessionDedup:
          enabled: false
        activationPool:
          enabled: false
        initialRecall:
          enabled: true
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
      windowsHide: true, stdio: ["pipe", "pipe", "pipe"]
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

function blockTexts(request) {
  const messages = request?.body?.messages;
  if (!Array.isArray(messages)) return [];
  return messages.filter((m) => typeof m.content === "string" && m.content.includes("<memory-reflex")).map((m) => m.content);
}
function summarize(requests) {
  return requests.map((r, i) => {
    const messages = r.body?.messages ?? [];
    const isTitle = JSON.stringify(messages).includes("Generate the session title");
    const blocks = blockTexts(r);
    return {
      index: i + 1, at: r.at, kind: isTitle ? "title" : "main",
      messageCount: messages.length, blockCount: blocks.length,
      uniqueBlocks: [...new Set(blocks)].length, blockTexts: [...new Set(blocks)],
      userTexts: messages.filter((m) => m.role === "user").map((m) => String(m.content).slice(0, 240))
    };
  });
}

const observer = await startObserver();
const home = path.join(outRoot, "home");
const auditDir = path.join(outRoot, "audit");
writeProfile(home, observer.ovPort, observer.llmPort, auditDir);
const cwd = path.join(outRoot, "cwd");
fs.mkdirSync(cwd, { recursive: true });
const rawPath = path.join(outRoot, "serialized-requests.jsonl");
const report = { schemaVersion: 1, kind: "p3-dsh-request-observation-v1", generatedAt: new Date().toISOString(), cli, observerPorts: { ov: observer.ovPort, llm: observer.llmPort }, scenarios: [] };
try {
  report.code = {
    head: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim(),
    branch: execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: repo, encoding: "utf8" }).trim(),
    dirty: Boolean(execFileSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" }).trim())
  };
} catch { report.code = {}; }

async function scenario(name, prompt, sessionId = null) {
  const ovBefore = observer.state.ov.length;
  const llmBefore = observer.state.llm.length;
  const run = await runDsh({ home, cwd, prompt, sessionId });
  const requests = observer.state.llm.slice(llmBefore);
  const summary = summarize(requests);
  for (const row of summary) {
    if (row.kind !== "main") continue;
    fs.appendFileSync(rawPath, JSON.stringify({ scenario: name, requestIndex: row.index, body: requests[row.index - 1]?.body ?? null }) + "\n");
  }
  const record = {
    name, prompt, requestedSessionId: sessionId, sessionId: run.sessionId,
    exitCode: run.code, signal: run.signal,
    ovCalls: observer.state.ov.length - ovBefore,
    ovQueries: observer.state.ov.slice(ovBefore).map((r) => { try { return JSON.parse(r.body).query; } catch { return r.body; } }),
    lmLRequests: summary, finalText: run.final?.text ?? null, stderrTail: run.stderr.slice(-1200)
  };
  report.scenarios.push(record);
  console.log("scenario " + name + ": exit=" + run.code + " requests=" + summary.length + " blocks=" + summary.reduce((n, s) => n + s.blockCount, 0) + " ov=" + record.ovCalls);
  return record;
}

const first = await scenario("first-user-turn", "fixture 设备的 commitTokenThreshold 是多少？");
const second = await scenario("resume-same-session", "再确认一次：fixture 设备的 commitTokenThreshold 是多少？", first.sessionId);
const fresh = await scenario("new-session-same-question", "fixture 设备的 commitTokenThreshold 是多少？");
const unrelated = await scenario("unrelated-new-session", "记录：这是一条测试笔记。");

const main = (s) => (s?.lmLRequests ?? []).filter((r) => r.kind === "main");
const firstBlocks = main(first).flatMap((r) => r.blockTexts);
const secondBlocks = main(second).flatMap((r) => r.blockTexts);
const freshBlocks = main(fresh).flatMap((r) => r.blockTexts);
const unrelatedBlocks = main(unrelated).flatMap((r) => r.blockTexts);
const firstText = firstBlocks.join("\n");

report.checks = {
  first_request_has_one_p3_block: main(first).reduce((n, r) => n + r.blockCount, 0) === 1,
  p3_source_declaration_visible: firstText.includes("来源声明：以下信息来自长期历史知识召回"),
  p3_cueing_visible: firstText.includes('usage="cueing"') && firstText.includes("历史提示："),
  p3_conditional_applicability_visible: firstText.includes("适用性：条件性适用"),
  p3_condition_visible: firstText.includes("仅当 VLM 遥测已启用"),
  resume_reuses_history_without_new_backend: second.ovCalls === 0 && secondBlocks.length === 1,
  new_session_reinjects: freshBlocks.some((t) => t.includes("commitTokenThreshold")),
  unrelated_no_injection: unrelatedBlocks.length === 0 && unrelated.ovCalls === 0
};
report.pass = Object.values(report.checks).every(Boolean);

report.audit = { dir: auditDir, files: [] };
if (fs.existsSync(auditDir)) {
  for (const name of fs.readdirSync(auditDir)) {
    const file = path.join(auditDir, name);
    if (!fs.statSync(file).isFile()) continue;
    const text = fs.readFileSync(file, "utf8");
    const lines = text.split(/\r?\n/).filter(Boolean);
    report.audit.files.push({ name, bytes: fs.statSync(file).size, lines: lines.length });
  }
}
report.firstRequest = {
  messageCount: main(first)[0]?.messageCount ?? null,
  block: firstText.slice(0, 4000)
};
fs.writeFileSync(path.join(outRoot, "observation.json"), JSON.stringify(report, null, 2));
fs.writeFileSync(path.join(repo, "docs", "P3_DSH_REQUEST_OBSERVATION.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.checks, null, 2));
console.log("pass=" + report.pass);
observer.ov.close();
observer.llm.close();
await sleep(50);
process.exit(report.pass ? 0 : 1);
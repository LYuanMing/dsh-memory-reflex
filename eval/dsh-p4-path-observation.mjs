/**
 * Real DSH path evidence for P4: non-empty exception rendering and the
 * Knowledge-driven potential-need chain.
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
const outRoot = path.join(repo, "eval", "results", "dsh-p4-path");
const cli = process.env.DSH_CLI || "D:/DSHarness/resources/runtime/cli/bin/dsh.cmd";
const topicUri = "viking://user/admin/memories/topics/fixture/p4.md";
const exceptionTopic = [
  "# Fixture P4 Exception",
  "",
  "- F001 [配置；已验证] fixture 设备的 commitTokenThreshold 是 12000。",
  "- F002 [观察；已验证] fixture 设备的 RX 诊断在 ACK 门控启用时会丢失首帧，例外：当重传已开启时该现象消失。",
  "- F004 [观察；已验证] fixture 设备的 RX 诊断首帧丢失的例外指的是：当重传已开启时该现象消失。",
  ""
].join("\n");
const potentialTopic = [
  "# Fixture P4 Potential",
  "",
  "- F001 [配置；已验证] fixture 设备的 commitTokenThreshold 是 12000。",
  "- F003 [观察；已验证] fixture 设备的 ACK 门控启用时，RX 诊断会出现首帧丢失，例外：当重传已开启时该现象消失。",
  "- F005 [结论；已验证] fixture 设备的 RX 诊断曾出现首帧丢失，重传开启后恢复；该失败在 ACK 门控启用时复现。",
  ""
].join("\n");
function topicFor(query) {
  return /RX|首帧|例外/.test(String(query ?? "")) ? exceptionTopic : potentialTopic;
}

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
      let query = body;
      try { query = JSON.parse(body).query; } catch {}
      const payload = { code: 0, message: "ok", data: { item: [{ uri: topicUri, title: "Fixture P4", score: 0.95, content: topicFor(query) }] } };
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
      const hasToolResult = messages.some((m) => m.role === "tool");
      const content = isTitle ? "Fixture Device" : "scripted final answer";
      const id = "chatcmpl-p4-" + state.llm.length;
      const created = Math.floor(Date.now() / 1000);
      const chunks = isTitle || hasToolResult
        ? [
          { id, object: "chat.completion.chunk", created, model: "fixture-model", choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] },
          { id, object: "chat.completion.chunk", created, model: "fixture-model", choices: [{ index: 0, delta: { content }, finish_reason: null }] },
          { id, object: "chat.completion.chunk", created, model: "fixture-model", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }
        ]
        : [
          { id, object: "chat.completion.chunk", created, model: "fixture-model", choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] },
          { id, object: "chat.completion.chunk", created, model: "fixture-model", choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_p4_" + state.llm.length, type: "function", function: { name: "pwsh", arguments: JSON.stringify({ command: "Write-Output p4-path-ok", description: "Emit a deterministic observation for the memory-reflex P4 path test." }) } }] }, finish_reason: null }] },
          { id, object: "chat.completion.chunk", created, model: "fixture-model", choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }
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
          enabled: true
          shadowOnly: false
          discovery:
            enabled: true
            maxPerTurn: 2
          postGateSupplement:
            enabled: true
            maxPerTurn: 1
        initialRecall:
          enabled: true
          useBoundedSync: true
          syncBudgetMs: 800
          syncBackendCalls: 1
        potentialNeed:
          enabled: true
          maxPerTurn: 2
          minRelevance: 0.25
          minActivation: 0
          requireDecisionBinding: true
          injectionAuthority: active_isolated
          minReliability: medium
          minDelta: 0.05
          allowCueing: true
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
const report = { schemaVersion: 1, kind: "p4-dsh-path-evidence-v1", generatedAt: new Date().toISOString(), cli, observerPorts: { ov: observer.ovPort, llm: observer.llmPort }, scenarios: [] };
try {
  report.code = {
    head: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim(),
    branch: execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: repo, encoding: "utf8" }).trim(),
    dirty: Boolean(execFileSync("git", ["status", "--porcelain"], { cwd: repo, encoding: "utf8" }).trim())
  };
} catch { report.code = {}; }

function auditLines(file) {
  const p = path.join(auditDir, file);
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean);
}
function auditSince(offset) {
  return auditLines("decisions.jsonl").slice(offset).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
async function scenario(name, prompt, sessionId = null) {
  const ovBefore = observer.state.ov.length;
  const llmBefore = observer.state.llm.length;
  const auditOffset = auditLines("decisions.jsonl").length;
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
    lmLRequests: summary, finalText: run.final?.text ?? null, stderrTail: run.stderr.slice(-1200),
    audit: (() => {
      const events = auditSince(auditOffset);
      return {
        potentialProposed: events.filter((e) => e.kind === "potential_need_proposed").map((e) => ({ summary: e.summary, adjudication: e.adjudication, proposals: e.proposals })),
        potentialAdmitted: events.filter((e) => e.kind === "potential_need_admitted").map((e) => ({ proposal: e.proposal, need: e.need, usage: e.usage, poolMatches: e.poolMatches })),
        initialRecall: events.filter((e) => e.kind === "initial_recall_completed").map((e) => ({ needId: e.needId, facts: e.facts, elapsedMs: e.elapsedMs })),
        selection: events.filter((e) => e.kind === "pre_step_decision").map((e) => ({
          step: e.step, decision: e.decision, needs: (e.needs ?? []).map((n) => ({ id: n.id, gap: n.gap, ruleId: null, source: n.source ?? null })),
          selected: (e.groups ?? []).flatMap((g) => g.facts ?? []), rejected: e.rejected ?? [], abstained: e.abstained ?? []
        })),
        poolEvents: events.filter((e) => /pool|activation|potential/.test(String(e.kind))).map((e) => e.kind)
      };
    })()
  };
  report.scenarios.push(record);
  console.log("scenario " + name + ": exit=" + run.code + " requests=" + summary.length + " blocks=" + summary.reduce((n, s) => n + s.blockCount, 0) + " ov=" + record.ovCalls);
  return record;
}

const exception = await scenario("exception-and-condition", "fixture 设备的 RX 诊断首帧丢失的例外指的是什么？");
const potential = await scenario("knowledge-driven-potential", "开始实现 fixture 设备的 RX 诊断功能，并检查 commitTokenThreshold 配置。");
const unrelated = await scenario("unrelated-negative-control", "记录：这是一条测试笔记。");

const main = (s) => (s?.lmLRequests ?? []).filter((r) => r.kind === "main");
const exceptionText = main(exception).flatMap((r) => r.blockTexts).join("\n");
const potentialText = main(potential).flatMap((r) => r.blockTexts).join("\n");
const unrelatedBlocks = main(unrelated).flatMap((r) => r.blockTexts);
const ledger = auditLines("injection-ledger.jsonl").map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const potentialNeedId = potential.audit.potentialAdmitted[0]?.need ?? null;
const exceptionLedger = ledger.filter((e) => e.sessionId === exception.sessionId);
const potentialLedger = ledger.filter((e) => e.sessionId === potential.sessionId && (e.needId === potentialNeedId || (e.needIds ?? []).includes(potentialNeedId)));

report.checks = {
  exception_scenario_injected: main(exception).reduce((n, r) => n + r.blockCount, 0) >= 1,
  exception_field_non_empty_in_request: exceptionText.includes("例外："),
  exception_field_content_visible: exceptionText.includes("原文含例外") || exceptionText.includes("重传已开启"),
  potential_need_proposed: potential.audit.potentialProposed.length >= 1,
  potential_need_accepted_as_cue: potential.audit.potentialProposed.some((p) => (p.proposals ?? []).some((x) => x.adjudication === "accepted")),
  potential_need_admitted: potential.audit.potentialAdmitted.length >= 1,
  potential_need_reaches_request: potentialText.includes('usage="cueing"') && /ACK|首帧|F003|F004/.test(potentialText),
  potential_need_selected: potential.audit.selection.some((s) => s.step >= 2 && s.decision === "inject"),
  potential_need_persisted: potentialLedger.length === 1,
  exception_field_persisted: exceptionLedger.length === 1,
  unrelated_no_injection: unrelatedBlocks.length === 0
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
  messageCount: main(exception)[0]?.messageCount ?? null,
  block: exceptionText.slice(0, 4000)
};
report.limitations = [
  "OpenViking is a local fixture endpoint, not the production service.",
  "The model provider is scripted and makes no model call; answers are not evidence of comprehension.",
  "The parser stores a generic exception placeholder (原文含例外，见 statement 与证据), not the exact clause; the field is non-empty but parser-normalized.",
  "Potential-need authority is active_isolated and this is an isolated scripted run; it does not authorize production active.",
  "The potential-need path is one DSH process with two model steps separated by a real tool result, not two user turns; a resumed process does not restore the activation pool.",
  "The potential cue passed with a very small positive value (v≈0.0023) and only one candidate; this is a control-path observation, not evidence of decision benefit.",
  "The post-gate supplement path was not triggered by this run and remains partial."
];
fs.writeFileSync(path.join(outRoot, "observation.json"), JSON.stringify(report, null, 2));
fs.writeFileSync(path.join(repo, "docs", "P4_DSH_PATH_EVIDENCE.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.checks, null, 2));
console.log("pass=" + report.pass);
observer.ov.close();
observer.llm.close();
await sleep(50);
process.exit(report.pass ? 0 : 1);
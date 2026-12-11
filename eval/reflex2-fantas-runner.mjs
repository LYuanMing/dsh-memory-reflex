import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { J2Budget } from "../docs/joint/j2/j2-budget.mjs";

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const REFLEX = path.resolve(HERE, "..");
const REAL = path.join(REFLEX, "docs", "joint", "j2", "reflex2");
const WORK = "D:/OpenVikingData/_work/fantas-long";
const STAGED = path.join(WORK, "staged");
const FACT_INDEX = path.join(WORK, "fact-index.json");
const RUN_ROOT = path.join(WORK, "runs");
const STAGE_ROOT = "C:/Users/LYM/AppData/Local/Temp/fantas-long";
const PROXY = path.join(REFLEX, "docs", "joint", "j2", "j2-completion-proxy.mjs");
const GUARD_SRC = path.join(REFLEX, "docs", "joint", "j2", "j2-fs-guard.cjs");
const PROFILE = "C:/Users/LYM/.dsh/profiles/headless";
const DSH_BIN = "D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js";
const DSH_EXE = "D:/DSHarness/DeepSeek Harness.exe";
const PORT = 1973;
const MODEL = "deepseek-v4.1-flash";
const arg = (name, fallback = null) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; };
const scenario = String(arg("--scenario", "B")).toUpperCase();
const arm = String(arg("--arm", "B")).toUpperCase();
if (!["B", "C", "D"].includes(scenario)) throw new Error("scenario must be B|C|D");
if (!["A", "B"].includes(arm)) throw new Error("arm must be A|B");
const auto = arm === "B";
const prompts = {
  B: [
    "结合历史密集网络仿真记录，分析 MSF 在大规模网络形成期间的主要性能瓶颈，并区分已观察现象与推测原因。请引用具体文件与 F-ID；不要把历史推断写成已验证事实；如果资料不足，明确写出缺口。",
    "再补充一点：上述瓶颈中，哪些是已观察现象，哪些只是推测原因？请只补充这一点，不要重做整个分析。",
    "在 B1 的基础上，分析 FaNTaS 子网合并期间资源预留、授权生效、活性窗口与回收机制之间的一致性问题。重点保留历史设计决策的来源与适用条件。",
    "继续在 B2 的基础上，设计一种能够反映主网和子网不同时间基准、时隙占用及合并过程的仿真可视化方案。"
  ],
  C: [
    "分析为什么简单扩大根节点队列容量未必能够改善密集网络的注册成功率，以及应当如何处理重复 DAO、ACK 积压和入网事务控制。请基于历史记录，区分实验观察、因果推断和当前未知；引用文件与 F-ID；不要虚构新实验。"
  ],
  D: [
    "给定 slotDuration=10ms，slotframe length=101，观测 3564 个完整 slotframe。计算 slotframe 时长、总运行时间及总时隙数，并解释公式。所有必要参数已由用户给出，不需要历史资料。"
  ]
}[scenario];
const promptHashes = prompts.map((p) => crypto.createHash("sha256").update(p, "utf8").digest("hex"));
const runId = "fantas-" + scenario.toLowerCase() + "-" + arm.toLowerCase() + "-" + Date.now() + "-" + crypto.randomBytes(4).toString("hex");
const stageBase = path.join(STAGE_ROOT, runId);
const workspace = path.join(stageBase, "workspace");
const stage = path.join(stageBase, "stage");
const runDir = path.join(stageBase, "run");
const captures = path.join(runDir, "captures");
const canonical = path.join(RUN_ROOT, runId);
const fwd = (p) => p.replaceAll("\\", "/");
const sha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const readJsonl = (p) => { if (!fs.existsSync(p)) return []; const out = []; for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) { if (!line.trim()) continue; try { out.push(JSON.parse(line)); } catch {} } return out; };
const copy = (a, b) => { fs.mkdirSync(path.dirname(b), { recursive: true }); fs.copyFileSync(a, b); };

if (!fs.existsSync(FACT_INDEX)) throw new Error("missing fact index");
if (!fs.existsSync(path.join(STAGED, "EVIDENCE_MANIFEST.json"))) throw new Error("missing manifest");
const manifest = JSON.parse(fs.readFileSync(path.join(STAGED, "EVIDENCE_MANIFEST.json"), "utf8"));
for (const item of manifest.evidence) { const p = path.join(STAGED, item.name); if (!fs.existsSync(p)) throw new Error("missing corpus " + item.name); if (sha(p) !== item.sha256) throw new Error("corpus hash mismatch " + item.name); }
const indexSha = sha(FACT_INDEX);

fs.rmSync(stageBase, { recursive: true, force: true });
fs.mkdirSync(workspace, { recursive: true });
fs.mkdirSync(stage, { recursive: true });
fs.mkdirSync(runDir, { recursive: true });
fs.mkdirSync(captures, { recursive: true });
for (const name of fs.readdirSync(STAGED)) copy(path.join(STAGED, name), path.join(workspace, name));
fs.cpSync(PROFILE, path.join(stage, "dsh-home", "profiles", "headless"), { recursive: true });
fs.mkdirSync(path.join(stage, "home"), { recursive: true });
fs.mkdirSync(path.join(stage, "tmp"), { recursive: true });
fs.mkdirSync(path.join(stage, "audit"), { recursive: true });
const runtime = path.join(stage, "runtime");
fs.mkdirSync(runtime, { recursive: true });
for (const name of ["index.mjs", "package.json"]) copy(path.join(REFLEX, name), path.join(runtime, name));
fs.cpSync(path.join(REFLEX, "core"), path.join(runtime, "core"), { recursive: true });
copy(FACT_INDEX, path.join(stage, "fact-index.json"));
copy(GUARD_SRC, path.join(stage, "j2-fs-guard.cjs"));

const injection = auto
  ? "        runtimeInjection:\n          enabled: true\n          defaultEnabled: true\n"
  : "        runtimeInjection:\n          enabled: false\n          defaultEnabled: false\n";
const tier2 = auto ? [
  "        tier2:",
  "          enabled: true",
  "          endpoint: http://127.0.0.1:1973/v1/chat/completions",
  "          model: deepseek-v4.1-flash",
  "          apiKeyEnv: ''",
  "          joint: true",
  "          jointMaxCandidates: 24",
  "          reasoningEffort: none"
] : [];
const tier2Budgets = auto ? [
  "          tier2PerStep: 1",
  "          tier2PerTurn: 20",
  "          tier2PerSession: 80",
  "          tier2TimeoutMs: 45000"
] : [];
const patchText = [
  "- id: llm-deepseek",
  "  disabled: true",
  "- id: llm-deepseek-account",
  "  disabled: true",
  "- insert:",
  "    - id: llm-pi-ai",
  "      name: '@deepseek-ai/dsh-llm-pi-ai'",
  "      config:",
  "        providers:",
  "          j2proxy:",
  "            api: openai-completions",
  "            baseURL: http://127.0.0.1:1973/v1",
  "            apiKeyEnv: J2_PROXY_KEY",
  "            models:",
  "              - id: deepseek-v4.1-flash",
  "                name: DeepSeek V4.1 Flash (isolated budget proxy)",
  "                contextWindow: 131072",
  "                maxTokens: 16384",
  "                reasoningEfforts: false",
  "- id: agent-default-model",
  "  config:",
  "    provider: j2proxy",
  "    model: deepseek-v4.1-flash",
  "- id: rea-mcp",
  "  disabled: true",
  "- id: skill",
  "  disabled: true",
  "- id: skill-filesystem",
  "  disabled: true",
  "- id: tool-skill",
  "  disabled: true",
  "- id: commands",
  "  disabled: true",
  "- id: tool-web",
  "  disabled: true",
  "- id: tool-subagent",
  "  disabled: true",
  "- id: tool-subagent-fork",
  "  disabled: true",
  "- id: tool-subagent-control",
  "  disabled: true",
  "- id: tool-workflow",
  "  disabled: true",
  "- id: tool-agent-team",
  "  disabled: true",
  "- id: subagent",
  "  disabled: true",
  "- id: agent-team",
  "  disabled: true",
  "- id: workflow-ptc",
  "  disabled: true",
  "- id: ptc-runtime",
  "  disabled: true",
  "- id: goal",
  "  disabled: true",
  "- id: goal-round-driver",
  "  disabled: true",
  "- id: plan-mode",
  "  disabled: true",
  "- id: mcp-resources",
  "  disabled: true",
  "- id: tool-jobs",
  "  disabled: true",
  "- id: tool-todo",
  "  disabled: true",
  "- id: tool-goal",
  "  disabled: true",
  "- id: tool-pwsh",
  "  disabled: true",
  "- id: tool-bash",
  "  disabled: true",
  "- insert:",
  "    - id: dsh-memory-reflex",
  "      name: '" + pathToFileURLSafe(path.join(runtime, "index.mjs")) + "'",
  "      config:",
  "        mode: active",
  "        scope:",
  "          scopeUri: 'viking://user/admin/memories/topics/6tisch-parallel-join/'",
  "          space: admin",
  "          project: 6tisch-parallel-join",
  "        retrieval:",
  "          route: find",
  "          maxTopics: 1",
  "          maxFactsPerTopic: 60",
  "          allowGlobalOverfetch: false",
  "          factIndex:",
  "            enabled: true",
  "            mode: bm25",
  "            statePath: '" + fwd(path.join(stage, "fact-index.json")) + "'",
  "            budgetMs: 1500",
  "            pruneExpired: false",
  "          factApi:",
  "            enabled: false",
  "        activationPool:",
  "          enabled: false",
  "          shadowOnly: false",
  "        initialRecall:",
  "          enabled: false",
  "          useBoundedSync: true",
  "          answerQuestions: false",
  "          asyncPoolWarm: false",
  "        reflex2:",
  "          enabled: true",
  "          sessionTaskModel: true",
  "          predictiveNeeds: true",
  "          candidatePool: true",
  "          retentionRecovery: true",
  "          historical:",
  "            enabled: false",
  "          candidateOpportunity:",
  "            enabled: true",
  "            maxPerTurn: 1",
  "            delivery: " + (auto ? "true" : "false"),
  "        activeRecall:",
  "          enabled: true",
  "          maxCallsPerTurn: 2",
  "          maxFacts: 4",
  "          permission: allowed",
  "        guardrails:",
  "          enabled: true",
  "          readMaxLines: 500",
  "          readMaxBytes: 32768",
  "          grepMaxMatches: 20",
  "          grepMaxBytes: 8192",
  ...tier2,
  "        budgets:",
  "          maxRunRetrievals: 60",
  ...tier2Budgets,
  injection.replace(/\n$/, ""),
  "        openviking:",
  "          baseUrl: http://127.0.0.1:9",
  "          apiKeyEnv: REFLEX2_UNUSED_KEY",
  "          credentialsFile: ''",
  "          timeoutMs: 200",
  "        audit:",
  "          dir: '" + fwd(path.join(stage, "audit")) + "'"
].join("\n") + "\n";
function pathToFileURLSafe(p) { return "file:///" + fwd(p).replace(/^\/+/, ""); }
const patchPath = path.join(stage, "patches", "fantas-" + scenario.toLowerCase() + "-" + arm.toLowerCase() + ".patch.yml");
fs.mkdirSync(path.dirname(patchPath), { recursive: true });
fs.writeFileSync(patchPath, patchText);
const ledgerPath = path.join(WORK, "ledger-" + runId + ".json");
const POLICY = { maxRuns: 2, maxCalls: 1200, maxTokens: 12000000, maxWallClockMs: 14400000, perRunMaxCalls: 800, perRunMaxModelRequests: 800, perRunMaxTokens: 8000000, perRunMaxWallClockMs: 10800000, perRunMaxToolCalls: 500, perRunMaxMemoryRetrievals: 60, perRunMaxPromptTokens: 7000000, perRunMaxCompletionTokens: 500000, maxConcurrentCalls: 1 };
const seed = { schemaVersion: 2, kind: "j2-call-budget-ledger", policy: { ...POLICY }, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), runs: [], calls: [], cacheHits: [] };
new J2Budget(ledgerPath, { policy: POLICY, ledger: seed }).save();
const ledger = J2Budget.load(ledgerPath);
ledger.startRun(runId);
const config = { schema: "fantas-long-run-config-v1", scenario, arm, runId, createdAt: new Date().toISOString(), prompts: prompts.map((p, i) => ({ index: i + 1, sha256: promptHashes[i], text: p })), model: { provider: "j2proxy", model: MODEL, temperature: 0, maxOutputTokens: 16384, reasoning: "none/absent", retries: 0, stream: true }, corpus: manifest.evidence.map((e) => ({ name: e.name, bytes: e.bytes, sha256: e.sha256 })), factIndex: { path: FACT_INDEX, sha256: indexSha, facts: JSON.parse(fs.readFileSync(FACT_INDEX, "utf8")).facts.length }, flags: { runtimeInjection: auto, candidateOpportunityDelivery: auto, tier2Joint: auto, activeRecall: true, sessionTaskModel: true }, policy: POLICY, patchSha256: crypto.createHash("sha256").update(patchText).digest("hex") };
fs.mkdirSync(canonical, { recursive: true });
fs.writeFileSync(path.join(canonical, "run-config.json"), JSON.stringify(config, null, 2) + "\n");
fs.cpSync(patchPath, path.join(canonical, "patch.yml"));
const deniedRoots = ["D:/OpenVikingData", "C:/Users/LYM/.dsh", "C:/Users/LYM/.ssh", "C:/Users/LYM/.aws", "C:/Users/LYM/.openviking"];
const guardPath = path.join(stage, "j2-fs-guard.cjs");
const childEnv = { ...process.env, ELECTRON_RUN_AS_NODE: "1", NODE_OPTIONS: "--require=" + fwd(guardPath), J2_FS_DENY: deniedRoots.join(";"), DSH_HOME: path.join(stage, "dsh-home"), HOME: path.join(stage, "home"), USERPROFILE: path.join(stage, "home"), TEMP: path.join(stage, "tmp"), TMP: path.join(stage, "tmp"), J2_PROXY_KEY: "j2-local" };
for (const key of ["OPENVIKING_API_KEY", "OPENVIKING_AUTO_RECALL", "OPENVIKING_BASE_URL", "DEEPSEEK_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"]) delete childEnv[key];
let proxy = null; let proxyLog = null; let sessionId = null; let fatal = null;
const turns = [];
function startProxy() { proxyLog = fs.openSync(path.join(runDir, "proxy.log"), "a"); proxy = spawn(process.execPath, [PROXY], { cwd: path.dirname(PROXY), env: { ...process.env, J2_TASK_LEDGER: ledgerPath, J2_RUN_ID: runId, J2_CALL_LOG: path.join(runDir, "completion_calls.jsonl"), J2_CAPTURE_DIR: captures, J2_PROXY_PORT: String(PORT), J2_MAX_OUTPUT: "16384", J2_REQUEST_TIMEOUT_MS: "180000" }, stdio: ["ignore", proxyLog, proxyLog], windowsHide: true }); }
function health() { return new Promise((resolve) => { const req = http.get("http://127.0.0.1:" + PORT + "/health", (res) => { res.resume(); resolve(true); }); req.on("error", () => resolve(false)); req.setTimeout(500, () => { req.destroy(); resolve(false); }); }); }
async function waitProxy() { for (let i = 0; i < 100; i++) { if (await health()) return; await new Promise((r) => setTimeout(r, 200)); } throw new Error("proxy not healthy"); }
function runTurn(prompt, index, resume) {
  return new Promise((resolve) => {
    const args = [DSH_BIN, "--profile", "headless", "--patch", patchPath, "--permission-mode", "workspace-write", "--approval-policy", "never", "--json"];
    if (resume) args.push("--session-id", resume);
    args.push(prompt);
    const child = spawn(DSH_EXE, args, { cwd: workspace, env: childEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const outPath = path.join(runDir, "turn-" + index + ".stdout.jsonl");
    const errPath = path.join(runDir, "turn-" + index + ".stderr.log");
    const out = fs.createWriteStream(outPath); const err = fs.createWriteStream(errPath);
    let stdout = ""; let stderr = "";
    child.stdout.on("data", (d) => { stdout += d.toString("utf8"); out.write(d); });
    child.stderr.on("data", (d) => { stderr += d.toString("utf8"); err.write(d); });
    const started = new Date().toISOString();
    const timer = setTimeout(() => { try { spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }); } catch {} }, 3600000);
    child.on("close", (code, signal) => {
      clearTimeout(timer); out.end(); err.end();
      const events = stdout.split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const final = events.filter((e) => e.type === "final").at(-1) ?? null;
      const text = String(final?.text ?? events.filter((e) => e.type === "text").map((e) => String(e.text ?? "")).join("\n\n"));
      const sid = final?.sessionId ?? null;
      resolve({ index, promptSha256: promptHashes[index - 1], startedAt: started, endedAt: new Date().toISOString(), code, signal, sessionId: sid, text, stdoutChars: stdout.length, stderrTail: stderr.slice(-12000), finalReason: final?.reason ?? null });
    });
  });
}
try {
  if (await health()) throw new Error("proxy port in use");
  startProxy(); await waitProxy();
  for (let i = 0; i < prompts.length; i++) {
    const t = await runTurn(prompts[i], i + 1, sessionId);
    turns.push(t);
    fs.writeFileSync(path.join(runDir, "turn-" + (i + 1) + ".answer.md"), t.text + "\n");
    if (t.sessionId) sessionId = t.sessionId;
    if (t.code !== 0 || !t.text.trim()) { fatal = "turn " + (i + 1) + " failed code=" + t.code + " chars=" + t.text.length; break; }
  }
} catch (e) { fatal = String(e?.stack || e); }
finally {
  try { if (proxy) proxy.kill(); } catch {}
  await new Promise((r) => setTimeout(r, 500));
  try { ledger.endRun(runId, fatal ? "failed" : "completed"); } catch {}
  try { if (proxyLog !== null) fs.closeSync(proxyLog); } catch {}
  const audit = readJsonl(path.join(stage, "audit", "decisions.jsonl"));
  const calls = readJsonl(path.join(runDir, "completion_calls.jsonl"));
  const injections = audit.filter((r) => r.kind === "runtime_injection_injected");
  const needs = audit.filter((r) => r.kind === "need_admitted");
  const taskFrames = audit.filter((r) => r.kind === "decision_frame").map((r) => ({ step: r.step, turn: r.turn, objective: r.objective, taskGeneration: r.taskGeneration, status: r.status }));
  const requests = calls.filter((r) => r.event === "request");
  const completed = calls.filter((r) => r.event === "completed");
  const requestRows = [];
  for (const r of requests) {
    const p = path.join(captures, r.callId + ".request.json");
    let text = ""; try { text = fs.existsSync(p) ? fs.readFileSync(p, "utf8") : ""; } catch {}
    requestRows.push({ callId: r.callId, at: r.at, memoryBlockCount: (text.match(/<memory-reflex/g) ?? []).length, hasMemory: /<memory-reflex/.test(text) });
  }
  const answer = turns.map((t) => "## Turn " + t.index + "\n\n" + t.text.trim()).join("\n\n");
  fs.writeFileSync(path.join(canonical, "answers.md"), answer + "\n");
  fs.mkdirSync(path.join(canonical, "audit"), { recursive: true });
  if (fs.existsSync(path.join(stage, "audit", "decisions.jsonl"))) fs.copyFileSync(path.join(stage, "audit", "decisions.jsonl"), path.join(canonical, "audit", "decisions.jsonl"));
  if (fs.existsSync(path.join(runDir, "completion_calls.jsonl"))) fs.copyFileSync(path.join(runDir, "completion_calls.jsonl"), path.join(canonical, "completion_calls.jsonl"));
  for (const name of fs.readdirSync(runDir)) if (name.startsWith("turn-") || name === "proxy.log") fs.copyFileSync(path.join(runDir, name), path.join(canonical, name));
  const result = { schema: "fantas-long-run-v1", scenario, arm, runId, sessionId, fatal, turns: turns.map((t) => ({ index: t.index, code: t.code, sessionId: t.sessionId, chars: t.text.length, finalReason: t.finalReason, promptSha256: t.promptSha256, answerFile: "turn-" + t.index + ".answer.md" })), requests: requests.length, completed: completed.length, tools: turns.reduce((n, t) => n + (t.stdoutChars ? 1 : 0), 0), injections: injections.length, injectedFactIds: [...new Set(injections.flatMap((r) => r.factIds ?? []))], needsAdmitted: needs.length, taskFrames, requestRows, budget: ledger.totals(), ledger: ledgerPath, canonical };
  fs.writeFileSync(path.join(canonical, "result.json"), JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
}

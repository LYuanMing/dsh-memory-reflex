
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { J2Budget } from "../docs/joint/j2/j2-budget.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REFLEX = path.resolve(HERE, "..");
const REAL = path.join(REFLEX, "docs", "joint", "j2", "reflex2");
const WORK = "D:/OpenVikingData/_work/reflex2-real-task";
const STAGED = path.join(WORK, "staged");
const FACT_INDEX = path.join(WORK, "reflex2-real-fact-index.json");
const LEDGER = path.join(REAL, "REFLEX2_P14_BUDGET.json");
const RUN_ROOT = path.join(WORK, "runs");
const STAGE_ROOT = "C:/Users/LYM/AppData/Local/Temp/reflex2-ab";
const PROXY = path.join(REFLEX, "docs", "joint", "j2", "j2-completion-proxy.mjs");
const GUARD_SRC = path.join(REFLEX, "docs", "joint", "j2", "j2-fs-guard.cjs");
const PROFILE = "C:/Users/LYM/.dsh/profiles/headless";
const DSH_BIN = "D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js";
const DSH_EXE = "D:/DSHarness/DeepSeek Harness.exe";
const PORT = 1973;
const PROMPT = "在不读取整份文档的前提下，回答：Hi2821 的射频引擎在应用指定 ES 时刻发射的可行边界是什么？\n请分别说明：\n1. 已确认的能力（冻结资料直接支持的结论）；\n2. 已被否证或撤回的结论（不得当作当前事实）；\n3. 仍然未知的部分；\n4. 各项结论对应的证据来源（文件与章节/行号或 F-ID）。\n禁止虚构硬件实测结果；如果冻结资料不足以判断，明确写出缺口。";
const PROMPT_SHA256 = "f855af4a7ca760d60602c4fff95b66e1ae55d322115684f38e748fcfc09d0b26";
const MODEL = "deepseek-v4.1-flash";

const POLICY = Object.freeze({
  maxRuns: 2,
  maxCalls: 600,
  maxTokens: 5000000,
  maxWallClockMs: 7200000,
  perRunMaxCalls: 300,
  perRunMaxModelRequests: 300,
  perRunMaxTokens: 2000000,
  perRunMaxWallClockMs: 5400000,
  perRunMaxToolCalls: 300,
  perRunMaxMemoryRetrievals: 20,
  perRunMaxPromptTokens: 1800000,
  perRunMaxCompletionTokens: 200000,
  maxConcurrentCalls: 1
});

const arg = (name, fallback = null) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const arm = String(arg("--arm", "")).toUpperCase();
if (!["A", "B"].includes(arm)) {
  console.error("usage: node reflex2-real-ab-runner.mjs --arm A|B [--prepare-only]");
  process.exit(2);
}
const prepareOnly = process.argv.includes("--prepare-only");
const promptSha = crypto.createHash("sha256").update(PROMPT, "utf8").digest("hex");
if (promptSha !== PROMPT_SHA256) throw new Error("task prompt drifted: " + promptSha);
const runId = "reflex2-p14-" + Date.now() + "-" + crypto.randomBytes(4).toString("hex");
const stageBase = path.join(STAGE_ROOT, runId);
const workspace = path.join(stageBase, "workspace");
const stage = path.join(stageBase, "stage");
const runDir = path.join(stageBase, "run");
const captures = path.join(runDir, "captures");
const canonicalRunDir = path.join(RUN_ROOT, runId);
const fwd = (p) => p.replaceAll("\\", "/");
const sha256 = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const fileSha = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const readJsonl = (p) => {
  if (!fs.existsSync(p)) return [];
  const out = [];
  for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* ignore malformed audit line */ }
  }
  return out;
};
const copyFile = (src, dest) => { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(src, dest); };

if (!fs.existsSync(FACT_INDEX)) throw new Error("missing fact index: " + FACT_INDEX);
if (!fs.existsSync(GUARD_SRC)) throw new Error("missing fs guard: " + GUARD_SRC);
if (!fs.existsSync(PROFILE)) throw new Error("missing headless profile: " + PROFILE);
const manifest = JSON.parse(fs.readFileSync(path.join(STAGED, "EVIDENCE_MANIFEST.json"), "utf8"));
const p12Task = JSON.parse(fs.readFileSync(path.join(REAL, "REFLEX2_P12_TASK.json"), "utf8"));
if (p12Task.promptSha256 !== PROMPT_SHA256) throw new Error("P12 task prompt hash mismatch");
const p12Rubric = JSON.parse(fs.readFileSync(path.join(REAL, "REFLEX2_P12_RUBRIC.json"), "utf8"));
if (p12Rubric.task?.promptSha256 !== PROMPT_SHA256) throw new Error("P12 rubric prompt hash mismatch");
if ((p12Rubric.criteria ?? []).length !== 8) throw new Error("P12 rubric must have 8 criteria");
for (const item of manifest.evidence) {
  const p = path.join(STAGED, item.name);
  if (!fs.existsSync(p)) throw new Error("missing frozen evidence: " + p);
  const got = fileSha(p);
  if (got !== item.sha256) throw new Error("frozen evidence hash mismatch: " + item.name);
}
const indexSha = fileSha(FACT_INDEX);

fs.rmSync(stageBase, { recursive: true, force: true });
fs.mkdirSync(workspace, { recursive: true });
fs.mkdirSync(stage, { recursive: true });
fs.mkdirSync(runDir, { recursive: true });
fs.mkdirSync(captures, { recursive: true });
for (const item of manifest.evidence) copyFile(path.join(STAGED, item.name), path.join(workspace, item.name));
copyFile(path.join(STAGED, "EVIDENCE_MANIFEST.json"), path.join(workspace, "EVIDENCE_MANIFEST.json"));
const workspaceFiles = fs.readdirSync(workspace).sort();

// Stage the profile, the complete runtime source tree, the bm25 fact index, and the guard.
fs.cpSync(PROFILE, path.join(stage, "dsh-home", "profiles", "headless"), { recursive: true });
fs.mkdirSync(path.join(stage, "home"), { recursive: true });
fs.mkdirSync(path.join(stage, "tmp"), { recursive: true });
fs.mkdirSync(path.join(stage, "audit"), { recursive: true });
const runtime = path.join(stage, "runtime");
fs.mkdirSync(runtime, { recursive: true });
for (const name of ["index.mjs", "package.json"]) copyFile(path.join(REFLEX, name), path.join(runtime, name));
fs.cpSync(path.join(REFLEX, "core"), path.join(runtime, "core"), { recursive: true });
copyFile(FACT_INDEX, path.join(stage, "fact-index.json"));
copyFile(GUARD_SRC, path.join(stage, "j2-fs-guard.cjs"));
const indexEntry = path.join(runtime, "index.mjs");
if (!fs.existsSync(indexEntry)) throw new Error("staged runtime entry missing");

const injection = arm === "B"
  ? "        runtimeInjection:\n          enabled: true\n          defaultEnabled: true\n"
  : "        runtimeInjection:\n          enabled: false\n          defaultEnabled: false\n";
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
  "      name: '" + pathToFileURL(indexEntry).href + "'",
  "      config:",
  "        mode: active",
  "        scope:",
  "          scopeUri: 'viking://user/admin/memories/topics/sparklink-eval/'",
  "          space: admin",
  "          project: sparklink-eval",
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
  "            delivery: " + (arm === "B" ? "true" : "false"),
  "        activeRecall:",
  "          enabled: true",
  "          maxCallsPerTurn: 2",
  "          maxFacts: 4",
  "          permission: allowed",
  "        guardrails:",
  "          enabled: true",
  "          readMaxLines: 300",
  "          readMaxBytes: 8192",
  "          grepMaxMatches: 20",
  "          grepMaxBytes: 8192",
          ...(arm === "B" ? [
            "        tier2:",
            "          enabled: true",
            "          endpoint: http://127.0.0.1:1973/v1/chat/completions",
            "          model: deepseek-v4.1-flash",
            "          apiKeyEnv: ''",
            "          joint: true",
            "          jointMaxCandidates: 24",
            "          reasoningEffort: none"
          ] : []),
  "        budgets:",
  "          maxRunRetrievals: 12",
          ...(arm === "B" ? [
            "          tier2PerStep: 1",
            "          tier2PerTurn: 20",
            "          tier2PerSession: 80",
            "          tier2TimeoutMs: 45000"
          ] : []),
  injection.replace(/\n$/, ""),
  "        openviking:",
  "          baseUrl: http://127.0.0.1:9",
  "          apiKeyEnv: REFLEX2_UNUSED_KEY",
  "          credentialsFile: ''",
  "          timeoutMs: 200",
  "        audit:",
  "          dir: '" + fwd(path.join(stage, "audit")) + "'"
].join("\n") + "\n";
const patchPath = path.join(stage, "patches", "reflex2-real-" + arm.toLowerCase() + ".patch.yml");
fs.mkdirSync(path.dirname(patchPath), { recursive: true });
fs.writeFileSync(patchPath, patchText);

// The patch is the only arm-specific input; the workspace contains no arm label.
const configSnapshot = {
  schema: "reflex2-p14-run-config-v1",
  arm,
  runId,
  createdAt: new Date().toISOString(),
  promptSha256: promptSha,
  model: { provider: "j2proxy", model: MODEL, temperature: 0, maxOutputTokens: 16384, reasoningEffort: "none/absent", retries: 0, stream: true },
  flags: {
    reflex2Enabled: true,
    runtimeInjectionEnabled: arm === "B",
    runtimeInjectionDefaultEnabled: arm === "B",
    initialRecallEnabled: false,
    activationPoolEnabled: false,
    activeRecallEnabled: true,
    guardrailsEnabled: true,
    candidateOpportunityDelivery: arm === "B",
    sessionTaskModel: true,
    predictiveNeeds: true,
    candidatePool: true,
    retentionRecovery: true,
    historicalEnabled: false,
    officialAutoRecall: "not installed in the headless profile",
    memorySearchTools: "not present in the headless profile"
  },
  corpus: manifest.evidence.map((item) => ({ name: item.name, bytes: item.bytes, sha256: item.sha256 })),
  factIndex: { path: FACT_INDEX, sha256: indexSha, mode: "bm25", facts: JSON.parse(fs.readFileSync(FACT_INDEX, "utf8")).facts.length },
  policy: POLICY,
  workspaceFiles,
  patchSha256: crypto.createHash("sha256").update(patchText).digest("hex")
};

if (prepareOnly) {
  fs.mkdirSync(canonicalRunDir, { recursive: true });
  fs.writeFileSync(path.join(canonicalRunDir, "run-config.json"), JSON.stringify(configSnapshot, null, 2) + "\n");
  fs.cpSync(patchPath, path.join(canonicalRunDir, "patch.yml"));
  console.log(JSON.stringify({ prepared: runId, stageBase, workspace, patchPath, config: configSnapshot }, null, 2));
  process.exit(0);
}

function ensureLedger() {
  if (!fs.existsSync(LEDGER)) {
    const seed = { schemaVersion: 2, kind: "j2-call-budget-ledger", policy: { ...POLICY }, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), runs: [], calls: [], cacheHits: [] };
    const b = new J2Budget(LEDGER, { policy: POLICY, ledger: seed });
    b.save();
  }
  const ledger = JSON.parse(fs.readFileSync(LEDGER, "utf8"));
  for (const key of Object.keys(POLICY)) {
    if (Number(ledger.policy?.[key]) !== Number(POLICY[key])) {
      throw new Error("budget policy mismatch for " + key + ": saved=" + ledger.policy?.[key] + " expected=" + POLICY[key]);
    }
  }
  if (ledger.runs.length >= POLICY.maxRuns) throw new Error("run budget exhausted: " + ledger.runs.length);
  return J2Budget.load(LEDGER);
}

const deniedRoots = ["D:/OpenVikingData", "C:/Users/LYM/.dsh", "C:/Users/LYM/.ssh", "C:/Users/LYM/.aws", "C:/Users/LYM/.openviking"];
const guardPath = path.join(stage, "j2-fs-guard.cjs");
const childEnv = { ...process.env, ELECTRON_RUN_AS_NODE: "1", NODE_OPTIONS: "--require=" + fwd(guardPath), J2_FS_DENY: deniedRoots.join(";"), DSH_HOME: path.join(stage, "dsh-home"), HOME: path.join(stage, "home"), USERPROFILE: path.join(stage, "home"), TEMP: path.join(stage, "tmp"), TMP: path.join(stage, "tmp"), J2_PROXY_KEY: "j2-local" };
for (const key of ["OPENVIKING_API_KEY", "OPENVIKING_AUTO_RECALL", "OPENVIKING_BASE_URL", "DEEPSEEK_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"]) delete childEnv[key];

async function permissionProbe() {
  const probeFile = path.join(stage, "probe.txt");
  fs.writeFileSync(probeFile, "STAGE_READ_OK\n");
  const script = [
    "const fs=require('fs');",
    "const out={};",
    "function probe(name,file,expect){try{fs.readFileSync(file);out[name]='READ'}catch(e){out[name]=e.code||String(e)}out[name+'_expected']=expect}",
    "probe('hidden_rubric','" + fwd(path.join(REAL, "REFLEX2_P12_RUBRIC.json")) + "','EACCES');",
    "probe('credentials','C:/Users/LYM/.dsh/.credentials.yaml','EACCES');",
    "probe('openviking_config','C:/Users/LYM/.openviking/ovcli.conf','EACCES');",
    "probe('stage',process.env.J2_PROBE_STAGE,'READ');",
    "console.log(JSON.stringify(out));"
  ].join("\n");
  const child = spawn(DSH_EXE, ["-e", script], { cwd: stageBase, env: { ...childEnv, J2_PROBE_STAGE: probeFile }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let stdout = "", stderr = "";
  child.stdout.on("data", (d) => stdout += d.toString("utf8"));
  child.stderr.on("data", (d) => stderr += d.toString("utf8"));
  const code = await new Promise((resolve) => child.on("close", resolve));
  let parsed = null;
  try { parsed = JSON.parse(stdout.trim()); } catch { /* keep null */ }
  const ok = code === 0 && parsed?.hidden_rubric === "EACCES" && parsed?.credentials === "EACCES" && parsed?.openviking_config === "EACCES" && parsed?.stage === "READ";
  if (!ok) throw new Error("permission probe failed code=" + code + " stdout=" + stdout + " stderr=" + stderr);
  return { ...parsed, code, ok };
}

const started = Date.now();
let isolation = null;
let budget = null;
let proxy = null;
let proxyLog = null;
let exitCode = null;
let dshSignal = null;
let timedOut = false;
let stdoutChars = 0;
let stderrText = "";
let driverError = null;
let finalText = "";
let finalEvent = null;

function startProxy() {
  proxyLog = fs.openSync(path.join(runDir, "proxy.log"), "a");
  proxy = spawn(process.execPath, [PROXY], {
    cwd: path.dirname(PROXY),
    env: {
      ...process.env,
      J2_TASK_LEDGER: LEDGER,
      J2_RUN_ID: runId,
      J2_CALL_LOG: path.join(runDir, "completion_calls.jsonl"),
      J2_CAPTURE_DIR: captures,
      J2_PROXY_PORT: String(PORT),
      J2_MAX_OUTPUT: "16384",
      J2_REQUEST_TIMEOUT_MS: "180000"
    },
    stdio: ["ignore", proxyLog, proxyLog],
    windowsHide: true
  });
}
function portAlive() {
  return new Promise((resolve) => {
    const req = http.get("http://127.0.0.1:" + PORT + "/health", (res) => { res.resume(); resolve(true); });
    req.on("error", () => resolve(false));
    req.setTimeout(500, () => { req.destroy(); resolve(false); });
  });
}
function waitProxy(timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get("http://127.0.0.1:" + PORT + "/health", (res) => {
        let data = "";
        res.on("data", (d) => data += d);
        res.on("end", () => {
          try { const j = JSON.parse(data); if (j.ok) return resolve(j); } catch { /* retry */ }
          retry();
        });
      });
      req.on("error", retry);
      req.setTimeout(1000, () => req.destroy());
    };
    const retry = () => { if (Date.now() > end) reject(new Error("proxy did not become healthy")); else setTimeout(tick, 200); };
    tick();
  });
}

try {
  if (await portAlive()) throw new Error("proxy port " + PORT + " is already in use");
  isolation = await permissionProbe();
  budget = ensureLedger();
  budget.startRun(runId);
  fs.mkdirSync(canonicalRunDir, { recursive: true });
  fs.writeFileSync(path.join(canonicalRunDir, "run-config.json"), JSON.stringify(configSnapshot, null, 2) + "\n");
  fs.cpSync(patchPath, path.join(canonicalRunDir, "patch.yml"));
  startProxy();
  await waitProxy();
  const dsh = spawn(DSH_EXE, [DSH_BIN, "--profile", "headless", "--patch", patchPath, "--permission-mode", "workspace-write", "--approval-policy", "never", "--json", PROMPT], { cwd: workspace, env: childEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  dsh.on("error", (error) => { driverError = "spawn_error: " + String(error?.stack || error); });
  const out = fs.createWriteStream(path.join(runDir, "dsh.stdout.jsonl"));
  const err = fs.createWriteStream(path.join(runDir, "dsh.stderr.log"));
  dsh.stdout.pipe(out);
  dsh.stderr.pipe(err);
  dsh.stdout.on("data", (d) => { stdoutChars += d.length; });
  dsh.stderr.on("data", (d) => { stderrText = (stderrText + d.toString("utf8")).slice(-40000); });
  const done = new Promise((resolve) => {
    let settled = false;
    const finish = (code, signal) => { if (settled) return; settled = true; resolve({ code, signal }); };
    dsh.on("close", finish);
    dsh.on("error", () => setTimeout(() => finish(null, null), 200));
  });
  const timer = setTimeout(() => { timedOut = true; try { spawn("taskkill", ["/PID", String(dsh.pid), "/T", "/F"], { windowsHide: true }); } catch { /* ignore */ } }, POLICY.perRunMaxWallClockMs);
  const settled = await done;
  clearTimeout(timer);
  exitCode = settled.code;
  dshSignal = settled.signal;
  out.end(); err.end();
  await new Promise((r) => setTimeout(r, 500));
} catch (error) {
  driverError = String(error?.stack || error);
  stderrText = (stderrText + "\nDRIVER_ERROR " + (error?.stack || error) + "\n").slice(-40000);
} finally {
  try { if (proxy) proxy.kill(); } catch { /* ignore */ }
  await new Promise((r) => setTimeout(r, 500));
  let finalBudget = null;
  try { finalBudget = J2Budget.load(LEDGER); finalBudget.endRun(runId, exitCode === 0 && !timedOut ? "completed" : "failed"); } catch (error) { stderrText = (stderrText + "\nENDRUN_ERROR " + error + "\n").slice(-40000); }
  try { if (proxyLog !== null) fs.closeSync(proxyLog); } catch { /* ignore */ }

  const stdoutPath = path.join(runDir, "dsh.stdout.jsonl");
  if (!fs.existsSync(stdoutPath)) fs.writeFileSync(stdoutPath, "");
  if (stderrText || driverError) fs.writeFileSync(path.join(runDir, "dsh.stderr.log"), stderrText + (driverError ? "\nDRIVER_ERROR " + driverError + "\n" : ""));
  const events = readJsonl(stdoutPath);
  for (const ev of events) if (ev.type === "final") { finalEvent = ev; finalText = String(ev.text ?? ""); }
  if (!finalText) {
    const texts = events.filter((ev) => ev.type === "text").map((ev) => String(ev.text ?? ""));
    finalText = texts.join("\n\n");
  }
  const toolCalls = new Map();
  for (const ev of events) if (ev.type === "tool_call" && ev.callId) toolCalls.set(ev.callId, ev.tool ?? "unknown");
  const turns = events.filter((ev) => ev.type === "status" && ev.phase === "turn_end").length;

  const calls = readJsonl(path.join(runDir, "completion_calls.jsonl"));
  const requestEvents = calls.filter((ev) => ev.event === "request").sort((a, b) => String(a.at).localeCompare(String(b.at)) || String(a.callId).localeCompare(String(b.callId)));
  const requestRows = [];
  for (const ev of requestEvents) {
    const p = path.join(captures, ev.callId + ".request.json");
    let body = null;
    try { body = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null; } catch { body = null; }
    const text = body ? JSON.stringify(body.messages ?? body) : "";
    requestRows.push({ callId: ev.callId, at: ev.at, requestSha256: ev.requestSha256 ?? null, messages: ev.messages ?? null, tools: ev.tools ?? null, memoryBlockCount: (text.match(/<memory-reflex/g) ?? []).length, hasMemory: /<memory-reflex/.test(text) });
  }

  const decisions = readJsonl(path.join(stage, "audit", "decisions.jsonl"));
  const failures = readJsonl(path.join(stage, "audit", "failures.jsonl"));
  const ledgerRows = readJsonl(path.join(stage, "audit", "injection-ledger.jsonl"));
  const kindCounts = {};
  for (const row of [...decisions, ...failures]) kindCounts[row.kind ?? "(none)"] = (kindCounts[row.kind ?? "(none)"] ?? 0) + 1;
  const committed = ledgerRows.filter((row) => row.kind === "injection_committed");
  const injectedFactIds = committed.flatMap((row) => (row.facts ?? []).map((f) => f.id ?? f.nativeId).filter(Boolean));
  const factCounts = {};
  for (const id of injectedFactIds) factCounts[id] = (factCounts[id] ?? 0) + 1;
  const duplicates = Object.entries(factCounts).filter(([, n]) => n > 1).map(([id, n]) => ({ id, count: n }));

  const ended = finalBudget?.run(runId) ?? null;
  const totals = finalBudget?.totals() ?? null;
  const runCalls = finalBudget ? finalBudget.ledger.calls.filter((c) => c.runId === runId) : [];
  const runTokens = runCalls.reduce((n, c) => n + Number(c.tokens?.total ?? c.estimatedTokens ?? 0), 0);
  const toolCallList = [...toolCalls.entries()].map(([callId, tool]) => ({ callId, tool }));
  const toolNameCounts = {};
  for (const item of toolCallList) toolNameCounts[item.tool] = (toolNameCounts[item.tool] ?? 0) + 1;
  const memoryToolCalls = toolCallList.filter((x) => /memory|openviking|viking/i.test(x.tool));
  const answerPath = path.join(canonicalRunDir, "answer.md");
  fs.mkdirSync(canonicalRunDir, { recursive: true });
  fs.writeFileSync(answerPath, finalText + "\n");
  fs.writeFileSync(path.join(canonicalRunDir, "answer-events.jsonl"), events.filter((ev) => ev.type === "text" || ev.type === "final").map((ev) => JSON.stringify(ev)).join("\n") + "\n");

  const result = {
    schema: "reflex2-real-ab-run-v1",
    runId,
    arm,
    startedAt: new Date(started).toISOString(),
    endedAt: new Date().toISOString(),
    promptSha256: promptSha,
    workspaceFiles,
    workspace,
    canonicalWorkspace: path.join(canonicalRunDir, "workspace"),
    config: configSnapshot,
    isolation: { kind: "node_fs_guard_preload", guard: guardPath, deniedRoots, probe: isolation, shellTools: "disabled", fsSearchTools: "enabled_but_workspace_scoped", stageRemovedAfterCopy: false },
    dsh: { exitCode, signal: dshSignal, timedOut, driverError, stdoutChars, stderrChars: stderrText.length, turns, finalReason: finalEvent?.reason ?? null, finalTextChars: finalText.length },
    requests: { count: requestRows.length, first: requestRows[0] ?? null, rows: requestRows, firstRequestHasMemory: requestRows[0]?.hasMemory ?? null, allRequestMemoryCounts: requestRows.map((r) => r.memoryBlockCount) },
    tools: { count: toolCallList.length, names: toolNameCounts, memoryCalls: memoryToolCalls, calls: toolCallList },
    audit: { decisions: decisions.length, failures: failures.length, kindCounts, injectionCommitted: committed.length, injectedFactIds, duplicateInjections: duplicates, predictiveNeeds: kindCounts.reflex2_predictive_need ?? 0, predictiveBatches: kindCounts.reflex2_predictive_batch ?? 0, poolServed: kindCounts.reflex2_pool_served ?? 0, taskModelUser: kindCounts.reflex2_task_model_user ?? 0, runtimeInjected: kindCounts.runtime_injection_injected ?? 0 },
    budget: { ledger: LEDGER, calls: runCalls.length, tokens: runTokens, run: ended, totals },
    verdicts: {
      firstRequestMemoryFree: requestRows.length > 0 && (requestRows[0].memoryBlockCount === 0),
      noMemoryTools: memoryToolCalls.length === 0,
      bPredictiveRecallObserved: arm !== "B" || (kindCounts.reflex2_predictive_need ?? 0) > 0,
      bRuntimeInjectionObserved: arm !== "B" || committed.length > 0,
      aNoInjectionObserved: arm !== "A" || (committed.length === 0 && requestRows.every((r) => r.memoryBlockCount === 0))
    },
    limitations: [
      "one formal run per arm; no automatic retry and no rerun of a weak arm",
      "the task agent sees only the five frozen documents plus EVIDENCE_MANIFEST.json in its workspace",
      "a Node preload guard denies filesystem reads under D:/OpenVikingData and the real user config roots; this is in-process isolation, not OS account isolation",
      "the OpenViking HTTP base URL is deliberately unreachable (127.0.0.1:9); recall is served only by the frozen local bm25 FactIndex",
      "shell tools are disabled; filesystem search remains available only inside the staged workspace",
      "the driver records model requests as observed by the local proxy; an upstream retry or provider-side request not passing the proxy is outside this ledger"
    ]
  };

  fs.cpSync(stage, path.join(canonicalRunDir, "stage"), { recursive: true });
  fs.cpSync(workspace, path.join(canonicalRunDir, "workspace"), { recursive: true });
  for (const name of ["completion_calls.jsonl", "proxy.log", "dsh.stdout.jsonl", "dsh.stderr.log"]) {
    const src = path.join(runDir, name);
    if (fs.existsSync(src)) copyFile(src, path.join(canonicalRunDir, name));
  }
  fs.cpSync(captures, path.join(canonicalRunDir, "captures"), { recursive: true });
  fs.writeFileSync(path.join(canonicalRunDir, "result.json"), JSON.stringify(result, null, 2) + "\n");
  try {
    fs.rmSync(stageBase, { recursive: true, force: true });
    result.isolation.stageRemovedAfterCopy = true;
    fs.writeFileSync(path.join(canonicalRunDir, "result.json"), JSON.stringify(result, null, 2) + "\n");
  } catch { /* stage can remain for manual inspection */ }
  console.log(JSON.stringify({
    runId, arm, exitCode, timedOut,
    finalChars: finalText.length,
    requests: result.requests.count,
    firstRequestHasMemory: result.requests.firstRequestHasMemory,
    allRequestMemoryCounts: result.requests.allRequestMemoryCounts,
    tools: result.tools.count,
    toolNames: result.tools.names,
    injections: result.audit.injectionCommitted,
    injectedFactIds: result.audit.injectedFactIds,
    predictiveNeeds: result.audit.predictiveNeeds,
    poolServed: result.audit.poolServed,
    budget: { calls: result.budget.calls, tokens: result.budget.tokens, totals: result.budget.totals },
    verdicts: result.verdicts,
    canonicalRunDir
  }, null, 2));
}

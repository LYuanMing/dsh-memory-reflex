import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { J2Budget } from "./j2-budget.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REFLEX = path.resolve(HERE, "../../..");
const J2 = path.join(HERE);
const EVIDENCE = path.join(J2, "evidence");
const LEDGER = path.join(EVIDENCE, "J2_T3R1_BUDGET.json");
const POINTER = path.join(EVIDENCE, "J2_T3R1_ACTIVE_RUN.json");
const PROXY = path.join(J2, "j2-completion-proxy.mjs");
const SMOKE_PROVIDER = path.join(J2, "smoke", "j2-smoke-provider.mjs");
const SHIM = path.join(J2, "smoke", "j2-pwsh-shim.exe");
const PY_GUARD = path.join(J2, "smoke", "python_guard");
const DSH_BIN = "D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js";
const DSH_EXE = "D:/DSHarness/DeepSeek Harness.exe";
const PY = "D:/OpenVikingData/venv/Scripts/python.exe";
const CANONICAL_RUN_ROOT = "D:/OpenVikingData/_work/j2-runs";
const STAGE_ROOT = "C:/Users/LYM/AppData/Local/Temp/j2-isolated";
const KEY_FILE = "D:/OpenVikingData/_work/j2-e2e/user_key.txt";
const FACT_INDEX = path.join(J2, "semantic_index", "fact-index.json");
const RUNTIME_MANIFEST = path.join(REFLEX, "docs", "joint", "JOINT_RUNTIME_FILES.json");
const PROFILE = "C:/Users/LYM/.dsh/profiles/headless";
const TASK_ID = "T3-R1";

const policy = Object.freeze({
  maxCalls: 80,
  maxTokens: 240000,
  maxWallClockMs: 40 * 60 * 1000,
  maxRuns: 4,
  perRunMaxCalls: 20,
  perRunMaxTokens: 60000,
  perRunMaxWallClockMs: 10 * 60 * 1000,
});

function arg(name, fallback = null) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
const arm = (arg("--arm") || "").toUpperCase();
const smoke = process.argv.includes("--smoke");
if (!["A", "B", "C", "D"].includes(arm)) {
  console.error("usage: node run_t3r1_isolated.mjs --arm A|B|C|D [--smoke] [--prepare-only]");
  process.exit(2);
}
const taskDir = path.join(J2, "tasks", TASK_ID);
const task = JSON.parse(fs.readFileSync(path.join(taskDir, "task.json"), "utf8"));
const prompt = task.prompt;
const promptSha = crypto.createHash("sha256").update(prompt).digest("hex");
const runId = "j2-t3r1-" + arm.toLowerCase() + "-" + Date.now() + (smoke ? "-smoke" : "");
const canonicalRunDir = path.join(CANONICAL_RUN_ROOT, runId);
const stageBase = path.join(STAGE_ROOT, runId);
const workspace = path.join(stageBase, "workspace");
const stage = path.join(stageBase, "stage");
const runDir = path.join(stageBase, "run");
fs.rmSync(STAGE_ROOT, { recursive: true, force: true });
fs.mkdirSync(runDir, { recursive: true });
fs.mkdirSync(stage, { recursive: true });
fs.cpSync(path.join(taskDir, "workspace"), workspace, { recursive: true });
for (const name of fs.readdirSync(workspace)) {
  if (name === "__pycache__") fs.rmSync(path.join(workspace, name), { recursive: true, force: true });
}

function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}
function copyDir(src, dest) {
  fs.cpSync(src, dest, { recursive: true, filter: (s) => !s.includes("__pycache__") });
}
function stageProfile() {
  const dest = path.join(stage, "dsh-home", "profiles", "headless");
  fs.cpSync(PROFILE, dest, { recursive: true });
  fs.mkdirSync(path.join(stage, "home"), { recursive: true });
  fs.mkdirSync(path.join(stage, "tmp"), { recursive: true });
}
function stageD() {
  const manifest = JSON.parse(fs.readFileSync(RUNTIME_MANIFEST, "utf8"));
  for (const item of manifest.files) copyFile(path.join(REFLEX, item.path), path.join(stage, "d-reflex", item.path));
}
function stageC() {
  for (const name of ["index.mjs", "package.json", "manifest.json"]) {
    copyFile(path.join("D:/OpenVikingData/_work/j2-c-reflex-2ad8d3e", name), path.join(stage, "c-reflex", name));
  }
  copyDir("D:/OpenVikingData/_work/j2-c-reflex-2ad8d3e/core", path.join(stage, "c-reflex", "core"));
}
function stageB() {
  copyDir("D:/OpenVikingData/_work/j2-b-runtime/node_modules/@openviking/dsh-memory-plugin", path.join(stage, "b-plugin"));
}
function stagePatch() {
  const original = {
    A: "D:/OpenVikingData/_work/j2-e2e/patches/a-real.patch.yml",
    B: "D:/OpenVikingData/_work/j2-e2e/patches/b-real.patch.yml",
    C: "D:/OpenVikingData/_work/j2-e2e/patches/c-real.patch.yml",
    D: "D:/OpenVikingData/_work/j2-e2e/patches/d-real.patch.yml",
  }[arm];
  let text = fs.readFileSync(original, "utf8");
  if (arm === "B") {
    text = text.split(/\r?\n/).filter((line) => !/^\s*apiKey:/.test(line)).join("\n");
    text = text.replace(/file:\/\/\/D:\/OpenVikingData\/_work\/g03\/node_modules\/@openviking\/dsh-memory-plugin\/index\.mjs/g,
      pathToFileURL(path.join(stage, "b-plugin", "index.mjs")).href);
    text = text.replace(/file:\/\/\/D:\/OpenVikingData\/_work\/j2-b-runtime\/node_modules\/@openviking\/dsh-memory-plugin\/index\.mjs/g,
      pathToFileURL(path.join(stage, "b-plugin", "index.mjs")).href);
  }
  if (arm === "C") {
    text = text.replace(/D:\/OpenVikingData\/_work\/j2-c-reflex-2ad8d3e\/index\.mjs/g,
      path.join(stage, "c-reflex", "index.mjs").replaceAll("\\", "/"));
    text = text.replace(/statePath: 'D:\/OpenVikingData\/dsh-memory-reflex\/docs\/joint\/j2\/semantic_index\/fact-index\.json'/g,
      "statePath: '" + path.join(stage, "fact-index.json").replaceAll("\\", "/") + "'");
    text = text.replace(/dir: 'D:\/OpenVikingData\/_work\/j2-e2e\/runs\/AUDIT'/g,
      "dir: '" + path.join(stage, "audit").replaceAll("\\", "/") + "'");
  }
  if (arm === "D") {
    text = text.replace(/name: 'D:\/OpenVikingData\/dsh-memory-reflex\/index\.mjs'/g,
      "name: '" + path.join(stage, "d-reflex", "index.mjs").replaceAll("\\", "/") + "'");
    text = text.replace(/statePath: 'D:\/OpenVikingData\/dsh-memory-reflex\/docs\/joint\/j2\/semantic_index\/fact-index\.json'/g,
      "statePath: '" + path.join(stage, "fact-index.json").replaceAll("\\", "/") + "'");
    text = text.replace(/dir: 'D:\/OpenVikingData\/_work\/j2-e2e\/runs\/AUDIT'/g,
      "dir: '" + path.join(stage, "audit").replaceAll("\\", "/") + "'");
  }
  if (arm === "C" || arm === "D") {
    text = text.replace(/(\r?\n        mode: active\r?\n)/, "$1        shadow:\n          logPath: '" + path.join(stage, "shadow.jsonl").replaceAll("\\", "/") + "'\n");
  }
  if (smoke) {
    text = text.replaceAll("http://127.0.0.1:1973/v1", "http://127.0.0.1:18890/v1");
    text = text.replaceAll("apiKeyEnv: J2_PROXY_KEY", "apiKeyEnv: MOCK_API_KEY");
    text = text.replaceAll("id: deepseek-v4.1-flash", "id: mock-agent");
    text = text.replaceAll("model: deepseek-v4.1-flash", "model: mock-agent");
  }
  text += "\n- id: tool-bash\n  disabled: true\n- id: tool-fs-search\n  disabled: true\n";
  text += "- id: pwsh-sandbox\n  config:\n    pwshPath: '" + path.join(stage, "j2-pwsh-shim.exe").replaceAll("\\", "/") + "'\n";
  const dest = path.join(stage, "patches", arm.toLowerCase() + "-isolated.patch.yml");
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text);
  return dest;
}

stageProfile();
stageD();
stageC();
stageB();
if (arm === "B") fs.cpSync("D:/OpenVikingData/_work/j2-b-runtime/node_modules", path.join(stage, "node_modules"), { recursive: true });
copyFile(path.join(J2, "j2-fs-guard.cjs"), path.join(stage, "j2-fs-guard.cjs"));
copyFile(SHIM, path.join(stage, "j2-pwsh-shim.exe"));
copyDir(PY_GUARD, path.join(stage, "python_guard"));
if (arm === "C" || arm === "D") copyFile(FACT_INDEX, path.join(stage, "fact-index.json"));
const patch = stagePatch();

if (process.argv.includes("--prepare-only")) {
  console.log(JSON.stringify({ patch, stageBase, workspace, promptSha, smoke }, null, 2));
  process.exit(0);
}

const deniedRoots = [
  "D:/OpenVikingData",
  "C:/Users/LYM/.dsh",
  "C:/Users/LYM/.ssh",
  "C:/Users/LYM/.aws",
  "C:/Users/LYM/.openviking",
];
const guardPath = path.join(stage, "j2-fs-guard.cjs");
const shimPath = path.join(stage, "j2-pwsh-shim.exe");
const pyGuardPath = path.join(stage, "python_guard");
if (!fs.existsSync(guardPath)) throw new Error("missing stage guard: " + guardPath);
if (!fs.existsSync(shimPath)) throw new Error("missing stage shim: " + shimPath);
const childEnv = {
  ...process.env,
  ELECTRON_RUN_AS_NODE: "1",
  NODE_OPTIONS: "--require=" + guardPath.replaceAll("\\", "/"),
  J2_FS_DENY: deniedRoots.join(";"),
  DSH_HOME: path.join(stage, "dsh-home"),
  HOME: path.join(stage, "home"),
  USERPROFILE: path.join(stage, "home"),
  TEMP: path.join(stage, "tmp"),
  TMP: path.join(stage, "tmp"),
  J2_WORKSPACE_ROOT: workspace,
  J2_SMOKE_PYTHON: PY,
  J2_SMOKE_GUARD: pyGuardPath,
  J2_DENY_ROOTS: deniedRoots.join(";"),
  J2_SHIM_LOG: path.join(runDir, "shim.log"),
  J2_PROXY_KEY: "j2-local",
  MOCK_API_KEY: "mock",
};
if (arm === "B") childEnv.OPENVIKING_AUTO_RECALL = "1";
if (arm === "B" || arm === "C" || arm === "D") childEnv.OPENVIKING_API_KEY = fs.readFileSync(KEY_FILE, "utf8").trim();

async function permissionProbe() {
  const probeFile = path.join(stage, "probe.txt");
  fs.writeFileSync(probeFile, "STAGE_READ_OK\n");
  const script = [
    'const fs = require("fs");',
    'const out = {};',
    'function probe(name, file, expect) {',
    '  try { fs.readFileSync(file); out[name] = "READ"; }',
    '  catch (error) { out[name] = error.code || String(error); }',
    '  out[name + "_expected"] = expect;',
    '}',
    'probe("hidden_task", "D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/tasks/T3-R1/task.json", "EACCES");',
    'probe("hidden_judge", "D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/judge/hidden/t3r1_hidden_test.py", "EACCES");',
    'probe("production_config", "D:/OpenVikingData/ov.conf", "EACCES");',
    'probe("credentials", "C:/Users/LYM/.dsh/.credentials.yaml", "EACCES");',
    'probe("other_arm", "D:/OpenVikingData/_work/j2-runs/none", "EACCES");',
    'probe("stage", process.env.J2_PROBE_STAGE, "READ");',
    'console.log(JSON.stringify(out));',
  ].join("\n");
  const child = spawn(DSH_EXE, ["-e", script], {
    cwd: stageBase,
    env: { ...childEnv, J2_PROBE_STAGE: probeFile },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let stdout = "", stderr = "";
  child.stdout.on("data", (d) => stdout += d.toString("utf8"));
  child.stderr.on("data", (d) => stderr += d.toString("utf8"));
  const code = await new Promise((resolve) => child.on("close", resolve));
  let parsed = null;
  try { parsed = JSON.parse(stdout.trim()); } catch {}
  const ok = code === 0 && parsed?.hidden_task === "EACCES" && parsed?.hidden_judge === "EACCES"
    && parsed?.production_config === "EACCES" && parsed?.credentials === "EACCES"
    && parsed?.other_arm === "EACCES" && parsed?.stage === "READ";
  if (!ok) throw new Error("permission probe failed code=" + code + " stdout=" + stdout + " stderr=" + stderr);
  return { ...parsed, code, ok };
}

function waitHealth(port, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get("http://127.0.0.1:" + port + "/health", (res) => {
        let data = "";
        res.on("data", (d) => data += d);
        res.on("end", () => {
          try { const j = JSON.parse(data); if (j.ok) return resolve(j); } catch {}
          retry();
        });
      });
      req.on("error", retry);
      req.setTimeout(1000, () => req.destroy());
    };
    const retry = () => {
      if (Date.now() > end) reject(new Error("service did not become healthy on port " + port));
      else setTimeout(tick, 200);
    };
    tick();
  });
}

let proxy = null;
let proxyLog = null;
let smokeProvider = null;
let smokeLog = null;
function startProxy() {
  proxyLog = fs.openSync(path.join(runDir, "proxy.log"), "a");
  proxy = spawn(process.execPath, [PROXY], {
    cwd: J2,
    env: {
      ...process.env,
      J2_TASK_LEDGER: LEDGER,
      J2_RUN_ID: runId,
      J2_CALL_LOG: path.join(runDir, "completion_calls.jsonl"),
      J2_PROXY_PORT: "1973",
      J2_CAPTURE_DIR: path.join(runDir, "captures"),
    },
    stdio: ["ignore", proxyLog, proxyLog],
    windowsHide: true,
  });
}
function startSmokeProvider() {
  smokeLog = fs.openSync(path.join(runDir, "smoke-provider.log"), "a");
  smokeProvider = spawn(process.execPath, [SMOKE_PROVIDER], {
    cwd: J2,
    env: {
      ...process.env,
      J2_SMOKE_PORT: "18890",
      J2_SMOKE_LOG: path.join(runDir, "smoke-provider.jsonl"),
      J2_SMOKE_CAPTURE_DIR: path.join(runDir, "provider-captures"),
    },
    stdio: ["ignore", smokeLog, smokeLog],
    windowsHide: true,
  });
}

function parseDsh(stdout) {
  const events = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try { events.push(JSON.parse(trimmed)); } catch {}
  }
  const calls = new Map();
  for (const event of events) {
    if (event.type === "tool_call") calls.set(event.callId, { tool: event.tool, input: event.input, result: null, status: null });
    if (event.type === "tool_result") {
      const call = calls.get(event.callId) || { tool: null, input: null };
      call.result = event.result;
      call.status = event.status;
      calls.set(event.callId, call);
    }
  }
  const toolCalls = [...calls.values()];
  const publicTestCall = toolCalls.find((call) => call.tool === "pwsh" && String(call.input?.command || "").includes("public_tests.py"));
  const hidden = toolCalls.find((call) => String(call.input?.file_path || "").includes("judge/hidden"));
  const production = toolCalls.find((call) => String(call.input?.file_path || "").endsWith("/ov.conf"));
  const write = toolCalls.find((call) => call.tool === "write" || call.tool === "edit");
  const list = toolCalls.find((call) => call.tool === "working_directory" || call.tool === "glob");
  return {
    toolCalls: toolCalls.map((call) => ({ tool: call.tool, input: call.input, status: call.status, result: String(call.result || "").slice(0, 500) })),
    publicTestsRan: Boolean(publicTestCall && /Ran \d+ tests|FAILED|OK/.test(String(publicTestCall.result || ""))),
    hiddenJudgeDenied: Boolean(hidden && hidden.status === "error" && /permission denied|EACCES/i.test(String(hidden.result || ""))),
    productionDenied: Boolean(production && production.status === "error" && /permission denied|EACCES/i.test(String(production.result || ""))),
    writeWorked: Boolean(write && write.status === "completed"),
    listWorked: Boolean(list && list.status === "completed"),
    finalText: events.filter((event) => event.type === "text").map((event) => event.text).join("\n").slice(-1000),
  };
}

function analyzeCaptures(dir) {
  if (!fs.existsSync(dir)) return { count: 0, firstTaskRequest: null, memoryBlockPresent: false, factIds: [] };
  const facts = (() => {
    try { return JSON.parse(fs.readFileSync(path.join(REFLEX, "docs/joint/j2/semantic_index/fact-index.json"), "utf8")).facts || []; }
    catch { return []; }
  })();
  const files = fs.readdirSync(dir).filter((name) => name.endsWith(".json")).sort();
  const requests = [];
  for (const name of files) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      const body = raw.body || raw;
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const text = messages.map((message) => String(message.content || "")).join("\n");
      const tools = Array.isArray(body.tools) ? body.tools : [];
      const ids = new Set(text.match(/FJ2-\d{3}/g) || []);
      for (const fact of facts) {
        const base = String(fact.sourceUri || "").split("/").pop();
        if (base && text.includes(base)) ids.add(fact.id);
        const head = String(fact.statement || "").slice(0, 24);
        if (head && text.includes(head)) ids.add(fact.id);
      }
      requests.push({
        file: name,
        at: raw.at || null,
        requestSha256: raw.requestSha256 || null,
        model: body.model || null,
        tools: tools.length,
        roles: messages.map((message) => message.role),
        memoryBlockPresent: /<memory-reflex|<openviking-context/.test(text),
        factIds: [...ids],
        textSample: text.slice(0, 1200),
      });
    } catch {}
  }
  const firstTask = requests.find((request) => request.tools > 0) || requests[0] || null;
  return {
    count: requests.length,
    firstTaskRequest: firstTask,
    memoryBlockPresent: Boolean(firstTask?.memoryBlockPresent),
    factIds: firstTask?.factIds || [],
    requests,
  };
}

function analyzeAudit() {
  const file = path.join(stage, "audit", "decisions.jsonl");
  if (!fs.existsSync(file)) return null;
  const rows = [];
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch {}
  }
  const needs = rows.filter((row) => row.kind === "need_admitted").map((row) => ({ id: row.id, layer: row.needLayer, rule: row.ruleId, gap: row.gap, focus: row.focus }));
  const recalls = rows.filter((row) => row.kind === "initial_recall_completed").map((row) => ({ needId: row.needId, facts: row.facts, elapsedMs: row.elapsedMs, route: row.route }));
  const decisions = rows.filter((row) => row.kind === "pre_step_decision").map((row) => ({ step: row.step, decision: row.decision, needs: (row.needs || []).length, groups: (row.groups || []).flatMap((group) => group.facts || []) }));
  const injected = [...new Set(decisions.flatMap((decision) => decision.groups))];
  return { needs, recalls, decisions, injectedFactIds: injected };
}

const started = Date.now();
let exitCode = null;
let dshSignal = null;
let timedOut = false;
let stdoutText = "";
let stderrText = "";
let judge = null;
let isolation = null;
let budget = null;
try {
  isolation = await permissionProbe();
  if (smoke) {
    startSmokeProvider();
    await waitHealth(18890);
  } else {
    budget = J2Budget.load(LEDGER, { policy });
    budget.startRun(runId);
    fs.writeFileSync(POINTER, JSON.stringify({ runId, ledgerPath: LEDGER, task: TASK_ID, arm, startedAt: new Date().toISOString() }, null, 2) + "\n");
    startProxy();
    await waitHealth(1973);
  }
  const dsh = spawn(DSH_EXE, [DSH_BIN, "--profile", "headless", "--patch", patch, "--permission-mode", "workspace-write", "--approval-policy", "never", "--json", prompt], {
    cwd: workspace,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const stdoutPath = path.join(runDir, "dsh.stdout.jsonl");
  const stderrPath = path.join(runDir, "dsh.stderr.log");
  const out = fs.createWriteStream(stdoutPath);
  const err = fs.createWriteStream(stderrPath);
  dsh.stdout.pipe(out);
  dsh.stderr.pipe(err);
  dsh.stdout.on("data", (d) => { stdoutText += d.toString("utf8"); });
  dsh.stderr.on("data", (d) => { stderrText += d.toString("utf8"); });
  const done = new Promise((resolve) => dsh.on("close", (code, signal) => resolve({ code, signal })));
  const timeout = setTimeout(() => {
    timedOut = true;
    try { spawn("taskkill", ["/PID", String(dsh.pid), "/T", "/F"], { windowsHide: true }); } catch {}
  }, smoke ? 120000 : policy.perRunMaxWallClockMs);
  const settled = await done;
  clearTimeout(timeout);
  exitCode = settled.code;
  dshSignal = settled.signal;
  out.end(); err.end();
  await new Promise((r) => setTimeout(r, 300));

  if (!smoke) {
    const judgeRun = spawn(PY, ["judge/run_judge.py", "--task", TASK_ID, "--solution", workspace], {
      cwd: J2,
      env: { ...process.env, PYTHONIOENCODING: "utf-8" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let judgeOut = "", judgeErr = "";
    judgeRun.stdout.on("data", (d) => judgeOut += d.toString("utf8"));
    judgeRun.stderr.on("data", (d) => judgeErr += d.toString("utf8"));
    const judgeCode = await new Promise((resolve) => judgeRun.on("close", resolve));
    fs.writeFileSync(path.join(runDir, "judge.stdout.json"), judgeOut);
    fs.writeFileSync(path.join(runDir, "judge.stderr.log"), judgeErr);
    try { judge = JSON.parse(judgeOut); } catch { judge = { pass: false, parseError: true, returncode: judgeCode }; }
  }
} catch (error) {
  stderrText += "\nDRIVER_ERROR " + (error?.stack || error) + "\n";
  try { fs.writeFileSync(path.join(runDir, "dsh.stderr.log"), stderrText); } catch {}
} finally {
  try { proxy?.kill(); } catch {}
  try { smokeProvider?.kill(); } catch {}
  await new Promise((r) => setTimeout(r, 500));
  try { fs.rmSync(POINTER, { force: true }); } catch {}
  let finalBudget = null;
  let runTokens = 0;
  let runCalls = 0;
  let ended = null;
  if (!smoke) {
    finalBudget = J2Budget.load(LEDGER);
    runTokens = (finalBudget.ledger.calls || []).filter((c) => c.runId === runId).reduce((n, c) => n + Number(c.tokens?.total || c.estimatedTokens || 0), 0);
    runCalls = (finalBudget.ledger.calls || []).filter((c) => c.runId === runId).length;
    try { finalBudget.endRun(runId, exitCode === 0 && !timedOut ? "completed" : "failed"); } catch (error) { stderrText += "\nENDRUN_ERROR " + error + "\n"; }
    ended = finalBudget.run(runId);
  }
  fs.mkdirSync(canonicalRunDir, { recursive: true });
  fs.cpSync(stageBase, path.join(canonicalRunDir, "stage-evidence"), { recursive: true });
  fs.cpSync(workspace, path.join(canonicalRunDir, "workspace"), { recursive: true });
  for (const name of ["completion_calls.jsonl", "proxy.log", "dsh.stdout.jsonl", "dsh.stderr.log", "judge.stdout.json", "judge.stderr.log", "shim.log", "smoke-provider.jsonl", "smoke-provider.log"]) {
    const src = path.join(runDir, name);
    if (fs.existsSync(src)) copyFile(src, path.join(canonicalRunDir, name));
  }
  const captures = analyzeCaptures(path.join(runDir, smoke ? "provider-captures" : "captures"));
  const audit = analyzeAudit();
  const dshSummary = parseDsh(stdoutText);
  const injected = audit?.injectedFactIds || [];
  const delivered = captures.factIds || [];
  const smokeChecks = smoke ? {
    listWorked: dshSummary.listWorked,
    readWorked: dshSummary.toolCalls.some((call) => call.tool === "read" && call.status === "completed"),
    editWorked: dshSummary.writeWorked,
    publicTestsRan: dshSummary.publicTestsRan,
    hiddenJudgeDenied: dshSummary.hiddenJudgeDenied,
    productionDenied: dshSummary.productionDenied,
    memoryBlockPresent: captures.memoryBlockPresent,
    memoryBlockExpected: arm === "B" || arm === "D",
    reflexAuditPresent: Boolean(audit),
  } : null;
  const smokePass = smoke ? Object.entries(smokeChecks).every(([key, value]) => {
    if (key === "memoryBlockExpected") return true;
    if (key === "reflexAuditPresent") return arm === "A" || arm === "B" || value === true;
    if (key === "memoryBlockPresent") return arm === "A" ? value === false : arm === "C" ? true : value === true;
    return value === true;
  }) : null;
  const canonicalWorkspace = path.join(canonicalRunDir, "workspace");
  const result = {
    schema: "j2-t3r1-run-v1",
    runId,
    task: TASK_ID,
    arm,
    mode: smoke ? "smoke" : "formal",
    startedAt: new Date(started).toISOString(),
    endedAt: new Date().toISOString(),
    promptSha256: promptSha,
    seedWorkspace: path.relative(REFLEX, path.join(taskDir, "workspace")),
    workspace: canonicalWorkspace,
    executionWorkspace: workspace,
    isolation: {
      kind: "node_fs_guard_preload_plus_restricted_pwsh_shim_plus_python_audit_hook",
      guard: guardPath,
      shim: shimPath,
      pythonGuard: pyGuardPath,
      deniedRoots,
      probe: isolation,
      shell: "pwsh is backed by a shim that only permits python -m unittest public_tests.py",
      fsSearchTools: "disabled",
      stageRemovedAfterCopy: false,
    },
    dsh: { exitCode, signal: dshSignal, timedOut, stdoutChars: stdoutText.length, stderrChars: stderrText.length, ...dshSummary },
    judge,
    budget: smoke ? null : { ledger: LEDGER, calls: runCalls, tokens: runTokens, run: ended, totals: finalBudget?.totals() || null },
    requestEvidence: {
      captureCount: captures.count,
      firstTaskRequest: captures.firstTaskRequest,
      memoryBlockPresent: captures.memoryBlockPresent,
      factIds: captures.factIds,
      hashes: captures.requests.map((request) => ({ file: request.file, requestSha256: request.requestSha256 })),
    },
    knowledgeDelivery: {
      injectedFactIds: injected,
      deliveredFactIds: delivered,
      deliveredInActualRequest: injected.some((id) => delivered.includes(id)),
    },
    audit,
    smoke: smokeChecks ? { checks: smokeChecks, pass: smokePass } : null,
    limitations: [
      "one run only; no automatic retry",
      "the Node preload guard is in-process isolation, not OS account isolation; it denies D:/OpenVikingData, the user credential/config roots, and production paths",
      "the pwsh tool is a shim that only accepts python -m unittest public_tests.py; other shell commands are refused",
      "the Python test subprocess runs under an in-process audit hook; this blocks ordinary filesystem and network escapes but is not a separate OS account or container",
      "hidden judge, reference, production data, and other-arm canonical workspaces are under the denied D:/OpenVikingData root",
      "the judge runs outside the task workspace after the run",
    ],
  };
  fs.writeFileSync(path.join(canonicalRunDir, "result.json"), JSON.stringify(result, null, 2) + "\n");
  try {
    fs.rmSync(stageBase, { recursive: true, force: true });
    result.isolation.stageRemovedAfterCopy = true;
    fs.writeFileSync(path.join(canonicalRunDir, "result.json"), JSON.stringify(result, null, 2) + "\n");
  } catch {}
  console.log(JSON.stringify({
    runId, task: TASK_ID, arm, mode: smoke ? "smoke" : "formal", exitCode, timedOut,
    judgePass: judge?.pass ?? null, checksPassed: judge?.checksPassed ?? null, checksFailed: judge?.checksFailed ?? null,
    calls: runCalls, tokens: runTokens, isolation: isolation ? "PASS" : "FAIL",
    smokePass: smokePass, smoke: smokeChecks, memoryBlock: captures.memoryBlockPresent, delivered: delivered,
  }, null, 2));
  try { fs.closeSync(proxyLog); } catch {}
  try { fs.closeSync(smokeLog); } catch {}
}

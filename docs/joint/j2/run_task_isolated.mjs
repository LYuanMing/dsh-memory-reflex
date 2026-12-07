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
const LEDGER = path.join(EVIDENCE, "J2_TASK_BUDGET.json");
const POINTER = path.join(EVIDENCE, "J2_ACTIVE_RUN.json");
const PROXY = path.join(J2, "j2-completion-proxy.mjs");
const DSH_BIN = "D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js";
const DSH_EXE = "D:/DSHarness/DeepSeek Harness.exe";
const PY = "D:/OpenVikingData/venv/Scripts/python.exe";
const CANONICAL_RUN_ROOT = "D:/OpenVikingData/_work/j2-runs";
const STAGE_ROOT = "C:/Users/LYM/AppData/Local/Temp/j2-isolated";
const KEY_FILE = "D:/OpenVikingData/_work/j2-e2e/user_key.txt";
const FACT_INDEX = path.join(J2, "semantic_index", "fact-index.json");
const RUNTIME_MANIFEST = path.join(REFLEX, "docs", "joint", "JOINT_RUNTIME_FILES.json");
const PROFILE = "C:/Users/LYM/.dsh/profiles/headless";

const policy = Object.freeze({
  maxCalls: 158,
  maxTokens: 468884,
  maxWallClockMs: 90 * 60 * 1000,
  maxRuns: 8,
  perRunMaxCalls: 20,
  perRunMaxTokens: 60000,
  perRunMaxWallClockMs: 10 * 60 * 1000,
});

function arg(name, fallback = null) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
const taskId = arg("--task");
const arm = (arg("--arm") || "").toUpperCase();
if (!["T3", "T6"].includes(taskId) || !["A", "B", "C", "D"].includes(arm)) {
  console.error("usage: node run_task_isolated.mjs --task T3|T6 --arm A|B|C|D");
  process.exit(2);
}
const taskDir = path.join(J2, "tasks", taskId);
const task = JSON.parse(fs.readFileSync(path.join(taskDir, "task.json"), "utf8"));
const runId = `j2-${taskId.toLowerCase()}-${arm.toLowerCase()}-${Date.now()}`;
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
  for (const item of manifest.files) {
    copyFile(path.join(REFLEX, item.path), path.join(stage, "d-reflex", item.path));
  }
}
function stageC() {
  for (const name of ["index.mjs", "package.json", "manifest.json"]) {
    copyFile(path.join("D:/OpenVikingData/_work/j2-c-reflex-2ad8d3e", name), path.join(stage, "c-reflex", name));
  }
  copyDir("D:/OpenVikingData/_work/j2-c-reflex-2ad8d3e/core", path.join(stage, "c-reflex", "core"));
}
function stageB() {
  copyDir("D:/OpenVikingData/_work/g03/node_modules/@openviking/dsh-memory-plugin", path.join(stage, "b-plugin"));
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
  }
  if (arm === "C") {
    text = text.replace(/D:\/OpenVikingData\/_work\/j2-c-reflex-2ad8d3e\/index\.mjs/g,
      path.join(stage, "c-reflex", "index.mjs").replaceAll("\\", "/"));
    text = text.replace(/statePath: 'D:\/OpenVikingData\/dsh-memory-reflex\/docs\/joint\/j2\/semantic_index\/fact-index\.json'/g,
      `statePath: '${path.join(stage, "fact-index.json").replaceAll("\\", "/")}'`);
    text = text.replace(/dir: 'D:\/OpenVikingData\/_work\/j2-e2e\/runs\/AUDIT'/g,
      `dir: '${path.join(stage, "audit").replaceAll("\\", "/")}'`);
  }
  if (arm === "D") {
    text = text.replace(/name: 'D:\/OpenVikingData\/dsh-memory-reflex\/index\.mjs'/g,
      `name: '${path.join(stage, "d-reflex", "index.mjs").replaceAll("\\", "/")}'`);
    text = text.replace(/statePath: 'D:\/OpenVikingData\/dsh-memory-reflex\/docs\/joint\/j2\/semantic_index\/fact-index\.json'/g,
      `statePath: '${path.join(stage, "fact-index.json").replaceAll("\\", "/")}'`);
    text = text.replace(/dir: 'D:\/OpenVikingData\/_work\/j2-e2e\/runs\/AUDIT'/g,
      `dir: '${path.join(stage, "audit").replaceAll("\\", "/")}'`);
  }
  if (arm === "C" || arm === "D") {
    text = text.replace(/(\r?\n        mode: active\r?\n)/, `$1        shadow:\n          logPath: '${path.join(stage, "shadow.jsonl").replaceAll("\\", "/")}'\n`);
  }
  text += `
- id: tool-pwsh
  disabled: true
- id: tool-bash
  disabled: true
- id: tool-fs-search
  disabled: true
`;
  const dest = path.join(stage, "patches", `${arm.toLowerCase()}-isolated.patch.yml`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text);
  return dest;
}

stageProfile();
stageD();
stageC();
stageB();
if (arm === "B") fs.cpSync("D:/OpenVikingData/_work/g03/node_modules", path.join(stage, "node_modules"), { recursive: true });
copyFile(path.join(J2, "j2-fs-guard.cjs"), path.join(stage, "j2-fs-guard.cjs"));
if (arm === "C" || arm === "D") copyFile(FACT_INDEX, path.join(stage, "fact-index.json"));
const patch = stagePatch();
const prompt = task.prompt;
const promptSha = crypto.createHash("sha256").update(prompt).digest("hex");

if (process.argv.includes("--prepare-only")) {
  console.log(JSON.stringify({ patch, stageBase, workspace, promptSha }, null, 2));
  process.exit(0);
}

let budget = null;

const deniedRoots = [
  "D:/OpenVikingData",
  "C:/Users/LYM/.dsh",
  "C:/Users/LYM/.ssh",
  "C:/Users/LYM/.aws",
  "C:/Users/LYM/.openviking",
];
const guardPath = path.join(stage, "j2-fs-guard.cjs");
if (!fs.existsSync(guardPath)) throw new Error(`missing stage guard: ${guardPath}`);
const childEnv = {
  ...process.env,
  ELECTRON_RUN_AS_NODE: "1",
  NODE_OPTIONS: `--require=${guardPath.replaceAll("\\", "/")}`,
  J2_FS_DENY: deniedRoots.join(";"),
  DSH_HOME: path.join(stage, "dsh-home"),
  HOME: path.join(stage, "home"),
  USERPROFILE: path.join(stage, "home"),
  TEMP: path.join(stage, "tmp"),
  TMP: path.join(stage, "tmp"),
  J2_PROXY_KEY: "j2-local",
};
if (arm === "B") childEnv.OPENVIKING_AUTO_RECALL = "1";
if (arm === "B" || arm === "C" || arm === "D") childEnv.OPENVIKING_API_KEY = fs.readFileSync(KEY_FILE, "utf8").trim();

async function permissionProbe() {
  const probeFile = path.join(stage, "probe.txt");
  fs.writeFileSync(probeFile, "STAGE_READ_OK\n");
  const script = `
const fs = require("fs");
const out = {};
function probe(name, file, expect) {
  try { fs.readFileSync(file); out[name] = "READ"; }
  catch (error) { out[name] = error.code || String(error); }
  out[name + "_expected"] = expect;
}
probe("hidden_task", "D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/tasks/T3/task.json", "EACCES");
probe("credentials", "C:/Users/LYM/.dsh/.credentials.yaml", "EACCES");
probe("stage", process.env.J2_PROBE_STAGE, "READ");
console.log(JSON.stringify(out));
`;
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
  const ok = code === 0 && parsed?.hidden_task === "EACCES" && parsed?.credentials === "EACCES" && parsed?.stage === "READ";
  if (!ok) throw new Error(`permission probe failed code=${code} stdout=${stdout} stderr=${stderr}`);
  return { ...parsed, code, ok };
}

const started = Date.now();
let proxy = null;
let proxyLog = null;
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
    },
    stdio: ["ignore", proxyLog, proxyLog],
    windowsHide: true,
  });
}
function waitProxy(timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get("http://127.0.0.1:1973/health", (res) => {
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
      if (Date.now() > end) reject(new Error("proxy did not become healthy"));
      else setTimeout(tick, 200);
    };
    tick();
  });
}

let exitCode = null;
let dshSignal = null;
let timedOut = false;
let stdoutText = "";
let stderrText = "";
let judge = null;
let isolation = null;
try {
  isolation = await permissionProbe();
  budget = J2Budget.load(LEDGER, { policy });
  budget.startRun(runId);
  fs.writeFileSync(POINTER, JSON.stringify({ runId, ledgerPath: LEDGER, task: taskId, arm, startedAt: new Date().toISOString() }, null, 2) + "\n");
  startProxy();
  await waitProxy();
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
  }, policy.perRunMaxWallClockMs);
  const settled = await done;
  clearTimeout(timeout);
  exitCode = settled.code;
  dshSignal = settled.signal;
  out.end(); err.end();
  await new Promise((r) => setTimeout(r, 300));

  const judgeRun = spawn(PY, ["judge/run_judge.py", "--task", taskId, "--solution", workspace], {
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
} catch (error) {
  stderrText += "\nDRIVER_ERROR " + (error?.stack || error) + "\n";
  try { fs.writeFileSync(path.join(runDir, "dsh.stderr.log"), stderrText); } catch {}
} finally {
  try { proxy.kill(); } catch {}
  await new Promise((r) => setTimeout(r, 500));
  try { fs.rmSync(POINTER, { force: true }); } catch {}
  const finalBudget = J2Budget.load(LEDGER);
  const runTokens = (finalBudget.ledger.calls || []).filter((c) => c.runId === runId).reduce((n, c) => n + Number(c.tokens?.total || c.estimatedTokens || 0), 0);
  const runCalls = (finalBudget.ledger.calls || []).filter((c) => c.runId === runId).length;
  try { finalBudget.endRun(runId, exitCode === 0 && !timedOut ? "completed" : "failed"); } catch (error) { stderrText += "\nENDRUN_ERROR " + error + "\n"; }
  const ended = finalBudget.run(runId);
  fs.mkdirSync(canonicalRunDir, { recursive: true });
  fs.cpSync(stageBase, path.join(canonicalRunDir, "stage-evidence"), { recursive: true });
  fs.cpSync(workspace, path.join(canonicalRunDir, "workspace"), { recursive: true });
  for (const name of ["completion_calls.jsonl", "proxy.log", "dsh.stdout.jsonl", "dsh.stderr.log", "judge.stdout.json", "judge.stderr.log"]) {
    const src = path.join(runDir, name);
    if (fs.existsSync(src)) copyFile(src, path.join(canonicalRunDir, name));
  }
  const canonicalWorkspace = path.join(canonicalRunDir, "workspace");
  const result = {
    schema: "j2-task-run-v2",
    runId,
    task: taskId,
    arm,
    startedAt: new Date(started).toISOString(),
    endedAt: new Date().toISOString(),
    promptSha256: promptSha,
    seedWorkspace: path.relative(REFLEX, path.join(taskDir, "workspace")),
    workspace: canonicalWorkspace,
    executionWorkspace: workspace,
    isolation: {
      kind: "node_fs_guard_preload",
      guard: guardPath,
      deniedRoots,
      probe: isolation,
      shellTools: "disabled",
      fsSearchTools: "disabled",
      stageRemovedAfterCopy: false,
    },
    dsh: { exitCode, signal: dshSignal, timedOut, stdoutChars: stdoutText.length, stderrChars: stderrText.length },
    judge,
    budget: {
      ledger: LEDGER,
      calls: runCalls,
      tokens: runTokens,
      run: ended,
      totals: finalBudget.totals(),
    },
    limitations: [
      "one run only; no automatic retry",
      "task agent receives only task.prompt and the seed workspace",
      "a Node preload guard denies filesystem reads under D:/OpenVikingData and the real user credential/config roots; this is in-process isolation, not OS account isolation",
      "shell and fs-search tools are disabled for the task agent",
      "judge runs outside the task workspace after the run",
    ],
  };
  fs.writeFileSync(path.join(canonicalRunDir, "result.json"), JSON.stringify(result, null, 2) + "\n");
  try { fs.rmSync(stageBase, { recursive: true, force: true }); result.isolation.stageRemovedAfterCopy = true; fs.writeFileSync(path.join(canonicalRunDir, "result.json"), JSON.stringify(result, null, 2) + "\n"); } catch {}
  console.log(JSON.stringify({ runId, task: taskId, arm, exitCode, timedOut, judgePass: judge?.pass ?? false, checksPassed: judge?.checksPassed ?? null, checksFailed: judge?.checksFailed ?? null, calls: runCalls, tokens: runTokens, isolation: isolation ? "PASS" : "FAIL" }, null, 2));
  try { fs.closeSync(proxyLog); } catch {}
}

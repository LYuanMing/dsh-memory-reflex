import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { J2Budget } from "./j2-budget.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REFLEX = path.resolve(HERE, "../..");
const J2 = path.join(HERE);
const EVIDENCE = path.join(J2, "evidence");
const LEDGER = path.join(EVIDENCE, "J2_TASK_BUDGET.json");
const POINTER = path.join(EVIDENCE, "J2_ACTIVE_RUN.json");
const PROXY = path.join(J2, "j2-completion-proxy.mjs");
const DSH_BIN = "D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js";
const DSH_EXE = "D:/DSHarness/DeepSeek Harness.exe";
const PY = "D:/OpenVikingData/venv/Scripts/python.exe";
const RUN_ROOT = "D:/OpenVikingData/_work/j2-runs";
const KEY_FILE = "D:/OpenVikingData/_work/j2-e2e/user_key.txt";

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
  console.error("usage: node run_task.mjs --task T3|T6 --arm A|B|C|D");
  process.exit(2);
}
const taskDir = path.join(J2, "tasks", taskId);
const task = JSON.parse(fs.readFileSync(path.join(taskDir, "task.json"), "utf8"));
const runId = `j2-${taskId.toLowerCase()}-${arm.toLowerCase()}-${Date.now()}`;
const runDir = path.join(RUN_ROOT, runId);
const workspace = path.join(runDir, "workspace");
fs.mkdirSync(runDir, { recursive: true });
fs.cpSync(path.join(taskDir, "workspace"), workspace, { recursive: true });
for (const name of fs.readdirSync(workspace)) {
  if (name === "__pycache__") fs.rmSync(path.join(workspace, name), { recursive: true, force: true });
}
const prompt = task.prompt;
const promptSha = crypto.createHash("sha256").update(prompt).digest("hex");

const budget = J2Budget.load(LEDGER, { policy });
budget.startRun(runId);
fs.writeFileSync(POINTER, JSON.stringify({ runId, ledgerPath: LEDGER, task: taskId, arm, startedAt: new Date().toISOString() }, null, 2) + "\n");

const started = Date.now();
const proxyLog = fs.openSync(path.join(runDir, "proxy.log"), "a");
const proxy = spawn(process.execPath, [PROXY], {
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
function waitProxy(timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get("http://127.0.0.1:1973/health", res => {
        let data = "";
        res.on("data", d => data += d);
        res.on("end", () => {
          try {
            const j = JSON.parse(data);
            if (j.ok) return resolve(j);
          } catch {}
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
try {
  await waitProxy();
  const patchByArm = { A: "a-real.patch.yml", B: "b-real.patch.yml", C: "c-real.patch.yml", D: "d-real.patch.yml" };
  const patch = path.join("D:/OpenVikingData/_work/j2-e2e/patches", patchByArm[arm]);
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    J2_PROXY_KEY: "j2-local",
  };
  if (arm === "B") env.OPENVIKING_AUTO_RECALL = "1";
  if (arm === "C" || arm === "D") env.OPENVIKING_API_KEY = fs.readFileSync(KEY_FILE, "utf8").trim();
  const dsh = spawn(DSH_EXE, [DSH_BIN, "--profile", "headless", "--patch", patch, "--permission-mode", "workspace-write", "--approval-policy", "never", "--json", prompt], {
    cwd: workspace,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const stdoutPath = path.join(runDir, "dsh.stdout.jsonl");
  const stderrPath = path.join(runDir, "dsh.stderr.log");
  const out = fs.createWriteStream(stdoutPath);
  const err = fs.createWriteStream(stderrPath);
  dsh.stdout.pipe(out);
  dsh.stderr.pipe(err);
  dsh.stdout.on("data", d => { stdoutText += d.toString("utf8"); });
  dsh.stderr.on("data", d => { stderrText += d.toString("utf8"); });
  const done = new Promise(resolve => dsh.on("close", (code, signal) => resolve({ code, signal })));
  const timeout = setTimeout(() => {
    timedOut = true;
    try { spawn("taskkill", ["/PID", String(dsh.pid), "/T", "/F"], { windowsHide: true }); } catch {}
  }, policy.perRunMaxWallClockMs);
  const settled = await done;
  clearTimeout(timeout);
  exitCode = settled.code;
  dshSignal = settled.signal;
  out.end(); err.end();
  await new Promise(r => setTimeout(r, 300));

  const judgeRun = spawn(PY, ["judge/run_judge.py", "--task", taskId, "--solution", workspace], {
    cwd: J2,
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let judgeOut = "", judgeErr = "";
  judgeRun.stdout.on("data", d => judgeOut += d.toString("utf8"));
  judgeRun.stderr.on("data", d => judgeErr += d.toString("utf8"));
  const judgeCode = await new Promise(resolve => judgeRun.on("close", resolve));
  fs.writeFileSync(path.join(runDir, "judge.stdout.json"), judgeOut);
  fs.writeFileSync(path.join(runDir, "judge.stderr.log"), judgeErr);
  try { judge = JSON.parse(judgeOut); } catch { judge = { pass: false, parseError: true, returncode: judgeCode }; }
} catch (error) {
  stderrText += "\nDRIVER_ERROR " + (error?.stack || error) + "\n";
} finally {
  try { proxy.kill(); } catch {}
  await new Promise(r => setTimeout(r, 300));
  try { fs.rmSync(POINTER, { force: true }); } catch {}
  const finalBudget = J2Budget.load(LEDGER);
  const runTokens = (finalBudget.ledger.calls || []).filter(c => c.runId === runId).reduce((n, c) => n + Number(c.tokens?.total || c.estimatedTokens || 0), 0);
  const runCalls = (finalBudget.ledger.calls || []).filter(c => c.runId === runId).length;
  finalBudget.endRun(runId, exitCode === 0 && !timedOut ? "completed" : "failed");
  const ended = finalBudget.run(runId);
  const result = {
    schema: "j2-task-run-v1",
    runId,
    task: taskId,
    arm,
    startedAt: new Date(started).toISOString(),
    endedAt: new Date().toISOString(),
    promptSha256: promptSha,
    seedWorkspace: path.relative(REFLEX, path.join(taskDir, "workspace")),
    workspace,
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
      "judge runs outside the task workspace after the run",
    ],
  };
  fs.writeFileSync(path.join(runDir, "result.json"), JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify({ runId, task: taskId, arm, exitCode, timedOut, judgePass: judge?.pass ?? false, checksPassed: judge?.checksPassed ?? null, checksFailed: judge?.checksFailed ?? null, calls: runCalls, tokens: runTokens }, null, 2));
  fs.closeSync(proxyLog);
}

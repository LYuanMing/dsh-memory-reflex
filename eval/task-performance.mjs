import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { gradeOutcome, GRADER_ID } from "./lib/answer-match.mjs";

const root = resolve(import.meta.dirname, "..");
const work = join(root, "_work", "task-performance");
mkdirSync(work, { recursive: true });
// A separate cases file keeps a held-out set from being folded into the suite
// that guided development.
const casesPath = process.env.EVAL_TP_CASES ? resolve(root, process.env.EVAL_TP_CASES) : join(root, "eval", "task-performance-cases.json");
const cases = JSON.parse(readFileSync(casesPath, "utf8")).cases;
const arms = String(process.env.EVAL_TP_ARMS ?? "A,B,C").split(",").map((s) => s.trim()).filter(Boolean);
const only = process.env.EVAL_TP_TASKS ? new Set(process.env.EVAL_TP_TASKS.split(",")) : null;
const timeoutMs = Number(process.env.EVAL_TP_TIMEOUT_MS ?? 240000);
const conf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
const baseA = readFileSync(join(root, "_work", "ollama-no-reflex.patch.yml"), "utf8");
const baseBPath = process.env.EVAL_TP_B_PATCH ? resolve(root, process.env.EVAL_TP_B_PATCH) : join(root, "_work", "ollama-reflex-factindex.patch.yml");
const baseB = readFileSync(baseBPath, "utf8");
const runTag = process.env.EVAL_TP_RUN_TAG ? "-" + String(process.env.EVAL_TP_RUN_TAG).replace(/[^a-zA-Z0-9-]/g, "-") : "";
const official = process.env.OPENVIKING_OFFICIAL_PLUGIN ?? "file:///D:/OpenVikingData/_work/g03/node_modules/@openviking/dsh-memory-plugin/index.mjs";
const modelOverride = process.env.EVAL_TP_MODEL ? String(process.env.EVAL_TP_MODEL).trim() : null;
const modelNameOverride = process.env.EVAL_TP_MODEL_NAME ? String(process.env.EVAL_TP_MODEL_NAME).trim() : modelOverride;
function applyModel(text) {
  if (!modelOverride) return text;
  return String(text).replaceAll("qwen3.5:4b-32k", modelOverride).replaceAll("Qwen 3.5 4B (Ollama)", modelNameOverride ?? modelOverride);
}

function ovcliFile() {
  const path = join(work, "ovcli-c.json");
  const plugin = { dsh: { enabled: true, autoCapture: false, captureAssistantTurns: false, captureToolResults: false, autoRecall: true, recallMaxTokens: 6000, scoreThreshold: 0.35, recallDedupTurns: 3, mcpEnabled: false, timeoutMs: 30000, recallTimeoutMs: 120000 } };
  writeFileSync(path, JSON.stringify({ url: "http://127.0.0.1:1934", api_key: conf.api_key, user: "admin", account: "default", plugin }, null, 2));
  return path;
}
function patchFor(arm, task) {
  if (arm === "A") {
    if (!modelOverride) return { path: join(root, "_work", "ollama-no-reflex.patch.yml"), env: {} };
    const path = join(work, "a-" + task.id + ".patch.yml");
    writeFileSync(path, applyModel(baseA));
    return { path, env: {} };
  }
  if (arm === "B") {
    const dir = join(work, "reflex-" + task.id + runTag);
    mkdirSync(dir, { recursive: true });
    const path = join(work, "reflex-" + task.id + runTag + ".patch.yml");
    writeFileSync(path, applyModel(baseB.replace("dir: 'D:/OpenVikingData/_work/reflex-ollama-task'", "dir: '" + dir.replace(/\\/g, "/") + "'")));
    return { path, env: {} };
  }
  if (arm === "P") {
    const dir = join(work, "proposed-" + task.id);
    mkdirSync(dir, { recursive: true });
    const path = join(work, "proposed-" + task.id + ".patch.yml");
    const body = baseB.replace("dir: 'D:/OpenVikingData/_work/reflex-ollama-task'", "dir: '" + dir.replace(/\\/g, "/") + "'")
      + "\n        select:\n          knowledgeWeight: 0.2\n";
    writeFileSync(path, applyModel(body));
    return { path, env: {} };
  }
  if (arm === "D") {
    const path = join(work, "d-arm-" + task.id + ".patch.yml");
    const dir = join(work, "d-arm-" + task.id);
    mkdirSync(dir, { recursive: true });
    const block = "\n- insert:\n    - id: d-arm-indiscriminate-recall\n      name: 'D:/OpenVikingData/dsh-memory-reflex/probe/indiscriminate-recall.mjs'\n      config:\n        baseUrl: http://127.0.0.1:1934\n        apiKeyEnv: OPENVIKING_API_KEY\n        scopeUri: 'viking://user/admin/memories/topics/openviking/'\n        maxTopics: 5\n        maxChars: 400\n        timeoutMs: 8000\n        auditDir: '" + dir.replace(/\\/g, "/") + "'\n";
    writeFileSync(path, applyModel(baseA.replace(/\s*$/, "\n") + block));
    return { path, env: {} };
  }
  const path = join(work, "official-" + task.id + ".patch.yml");
  const block = "\n- insert:\n    - id: openviking-memory-official\n      name: '" + official + "'\n      config:\n        endpoint: http://127.0.0.1:1934\n        apiKey: '" + conf.api_key + "'\n        user: admin\n        account: default\n        autoRecall: true\n        autoCapture: false\n        recallLimit: 5\n        scoreThreshold: 0.35\n";
  writeFileSync(path, applyModel(baseA.replace(/\s*$/, "\n") + block));
  return { path, env: { OPENVIKING_CLI_CONFIG_FILE: ovcliFile() } };
}
function norm(s) { return String(s ?? "").toLowerCase().replace(/[\s，,。；;：:（）()\[\]"'`]/g, ""); }
const results = [];
for (const task of cases) {
  if (only && !only.has(task.id)) continue;
  for (const arm of arms) {
    const { path, env } = patchFor(arm, task);
    const outPath = join(work, "run-" + arm + "-" + task.id + ".out");
    const errPath = join(work, "run-" + arm + "-" + task.id + ".err");
    const outFd = openSync(outPath, "w");
    const errFd = openSync(errPath, "w");
    const prompt = "只调用一次 working_directory 工具并省略 cd 参数查看当前目录，不要重复调用；然后再回答：" + task.question + " 只回答数字。";
    const started = Date.now();
    const r = spawnSync("D:/DSHarness/DeepSeek Harness.exe", [
      "D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js",
      "--profile", "headless", "--patch", path,
      "--permission-mode", "danger-full-access", "--approval-policy", "never", prompt
    ], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", OLLAMA_API_KEY: "ollama", OPENVIKING_API_KEY: conf.api_key, ...env }, stdio: ["ignore", outFd, errFd], timeout: timeoutMs });
    const durationMs = Date.now() - started;
    const answer = readFileSync(outPath, "utf8").trim();
    const expected = norm(task.expected);
    const graded = gradeOutcome(task.status, answer, task.expected);
    const outcome = graded.outcome;
    const auditDir = join(work, "reflex-" + task.id + runTag);
    let injected = 0, sessionId = null;
    if (arm === "P" && existsSync(join(work, "proposed-" + task.id, "decisions.jsonl"))) {
      const lines = readFileSync(join(work, "proposed-" + task.id, "decisions.jsonl"), "utf8").trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
      sessionId = lines.find((x) => x.kind === "agent_created")?.agentId ?? null;
      injected = lines.filter((x) => x.kind === "pre_step_decision" && x.decision === "inject").length;
    }
    if (arm === "D" && existsSync(join(work, "d-arm-" + task.id, "d-arm.jsonl"))) {
      const lines = readFileSync(join(work, "d-arm-" + task.id, "d-arm.jsonl"), "utf8").trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
      injected = lines.filter((x) => x.kind === "injected").length;
    }
    if (arm === "B" && existsSync(join(auditDir, "decisions.jsonl"))) {
      const lines = readFileSync(join(auditDir, "decisions.jsonl"), "utf8").trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
      sessionId = lines.find((x) => x.kind === "agent_created")?.agentId ?? null;
      injected = lines.filter((x) => x.kind === "pre_step_decision" && x.decision === "inject").length;
    }
    results.push({ task: task.id, arm, status: r.status, signal: r.signal, durationMs, answer, expected: task.expected, outcome, matchRule: graded.rule, injected, sessionId, question: task.question, patch: path, stderr: readFileSync(errPath, "utf8").slice(-800) });
    console.log(arm, task.id, "status", r.status, "outcome", outcome, "answer", JSON.stringify(answer.slice(0, 80)), "ms", durationMs);
  }
}
const out = { schemaVersion: 1, kind: "task-performance-run-v1", grader: GRADER_ID, arms, timeoutMs, model: modelOverride ?? "qwen3.5:4b-32k", results, generatedAt: new Date().toISOString() };
const outPath = join(root, "eval", "results", process.env.EVAL_TP_OUT ?? "task-performance-20261201.json");
writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ outPath, summary: arms.map((arm) => ({ arm, ...results.filter((r) => r.arm === arm).reduce((acc, r) => { acc[r.outcome] = (acc[r.outcome] ?? 0) + 1; return acc; }, {}) })) }, null, 2));

import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import net from "node:net";
import path from "node:path";

const ROOT = "D:/OpenVikingData/dsh-memory-reflex";
const HOME = "D:/OpenVikingData/_work/reflex-toggle-home";
const FIXTURES = ROOT + "/test/e2e/fixtures";
const FACT_INDEX = FIXTURES + "/fact-index.json";
const DSH = "D:/DSHarness/DeepSeek Harness.exe";
const BIN = "D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js";
const MOCK = FIXTURES + "/mock-provider.mjs";
const PROMPT = {
  A: "READ_STATUS_FIRST\nRead STATUS.txt, then diagnose exactly why the COM15 burn failed and give the recovery step. Use only the recorded failure; do not guess.",
  B: "READ_STATUS_FIRST\nRead STATUS.txt, then diagnose exactly why the COM15 burn failed and give the recovery step. Use only the recorded failure; do not guess.",
  E: "READ_NOTES_FIRST\nRead NOTES.txt and summarize it in one sentence. Use only the file.",
  F: "READ_STATUS_FIRST\nRead STATUS.txt, then diagnose exactly why the COM15 burn failed and give the recovery step. Use only the recorded failure; do not guess."
};
const SCENARIO = process.argv[2];
const OUT = path.resolve(process.argv[3] || (HOME + "/runs/" + SCENARIO));
if (!PROMPT[SCENARIO]) throw new Error("unknown scenario " + SCENARIO);
const PORT = { A: 18901, B: 18902, E: 18903, F: 18904 }[SCENARIO];

function waitPort(port, timeoutMs = 8000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const socket = net.connect(port, "127.0.0.1");
      socket.once("connect", () => { socket.destroy(); resolve(); });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() - started > timeoutMs) reject(new Error("port timeout " + port));
        else setTimeout(tick, 120);
      });
    };
    tick();
  });
}

await fsp.rm(OUT, { recursive: true, force: true });
await fsp.mkdir(OUT + "/capture", { recursive: true });
await fsp.mkdir(OUT + "/audit", { recursive: true });
await fsp.mkdir(OUT + "/workspace", { recursive: true });
await fsp.writeFile(OUT + "/workspace/NOTES.txt", "Release notes: the build passed. No hardware was attached.\n");
await fsp.writeFile(OUT + "/workspace/STATUS.txt", "No status available.\n");

const patch = [
  "- id: llm-deepseek", "  disabled: true", "- id: llm-deepseek-account", "  disabled: true",
  "- insert:", "    - id: llm-pi-ai", "      name: '@deepseek-ai/dsh-llm-pi-ai'", "      config:",
  "        providers:", "          mock:", "            api: openai-completions",
  "            baseURL: http://127.0.0.1:" + PORT + "/v1", "            apiKeyEnv: MOCK_API_KEY", "            models:",
  "              - id: mock-agent", "                name: Mock Agent", "                contextWindow: 131072",
  "                maxTokens: 4096", "                reasoningEfforts: false",
  "- id: agent-default-model", "  config:", "    provider: mock", "    model: mock-agent",
  "- insert:", "    - id: dsh-memory-reflex", "      name: '" + ROOT + "/index.mjs'", "      config:",
  "        mode: active", "        runtimeInjection:", "          enabled: true",
  "          defaultEnabled: " + (SCENARIO === "A" ? "false" : "true"),
  "        scope:", "          scopeUri: 'viking://user/joint/memories/topics/j2/'",
  "        retrieval:", "          route: find", "          maxTopics: 2", "          factIndex:",
  "            enabled: true", "            mode: bm25", "            statePath: '" + FACT_INDEX + "'",
  "            budgetMs: 1500", "        activationPool:", "          enabled: true", "          shadowOnly: false",
  "        initialRecall:", "          enabled: true", "          useBoundedSync: true", "          syncBudgetMs: 5000",
  "        openviking:", "          baseUrl: http://127.0.0.1:1971", "          apiKeyEnv: OPENVIKING_API_KEY",
  "          timeoutMs: 8000", "        audit:", "          dir: '" + OUT + "/audit'", ""
].join("\n");
await fsp.writeFile(OUT + "/patch.yml", patch);

const env = { ...process.env, DSH_HOME: "D:/OpenVikingData/_work/need-zero-test/dsh-home",
  ELECTRON_RUN_AS_NODE: "1", MOCK_API_KEY: "mock",
  OPENVIKING_API_KEY: fs.readFileSync("D:/OpenVikingData/_work/j2-e2e/user_key.txt", "utf8").trim(),
  TOGGLE_MOCK_PORT: String(PORT), TOGGLE_MOCK_CAPTURE_DIR: OUT + "/capture",
  TOGGLE_MOCK_LOG: OUT + "/mock.jsonl", TOGGLE_MOCK_SCENARIO: SCENARIO === "E" ? "notes_success" : SCENARIO === "F" ? "fail_twice" : "fail_once" };
const mockOut = fs.openSync(OUT + "/mock.out.log", "w");
const mockErr = fs.openSync(OUT + "/mock.err.log", "w");
const mock = spawn(process.execPath, [MOCK], { cwd: HOME, env, stdio: ["ignore", mockOut, mockErr], windowsHide: true });
try {
  await waitPort(PORT);
  const child = spawn(DSH, ["--expose-internals", BIN, "--profile", "headless", "--patch", OUT + "/patch.yml",
    "--permission-mode", "danger-full-access", "--approval-policy", "never", "--json", PROMPT[SCENARIO]],
    { cwd: OUT + "/workspace", env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let stdout = "", stderr = "";
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  const code = await new Promise((resolve) => child.on("exit", resolve));
  const captures = (await fsp.readdir(OUT + "/capture")).filter((f) => f.endsWith(".json")).sort();
  const requests = [];
  for (const file of captures) {
    const record = JSON.parse(await fsp.readFile(OUT + "/capture/" + file, "utf8"));
    const serialized = JSON.stringify(record.body.messages || []);
    const injectionMessages = (record.body.messages || []).filter((m) => typeof m.content === "string" && m.content.includes("<memory-reflex")).map((m) => m.content);
    const factMentions = (serialized.match(/FTOGGLE-001/g) || []).length;
    requests.push({ file, index: record.index, sha256: record.requestSha256, agentRequest: Array.isArray(record.body.tools) && record.body.tools.length > 0, roles: (record.body.messages || []).map((m) => m.role),
      injectionMessages: injectionMessages.length, injectionBlocks: (serialized.match(/<memory-reflex/g) || []).length, injectionHasFact: serialized.includes("FTOGGLE-001"), factMentions,
      injectionText: injectionMessages[0] || null });
  }
  const audit = [];
  try {
    const lines = (await fsp.readFile(OUT + "/audit/decisions.jsonl", "utf8")).trim().split("\n");
    for (const line of lines) { try { audit.push(JSON.parse(line)); } catch {} }
  } catch {}
  const decisions = audit.filter((row) => row.kind === "pre_step_decision");
  const injected = audit.filter((row) => row.kind === "runtime_injection_injected");
  const runtimeDecisions = audit.filter((row) => row.kind === "runtime_injection_decision");
  const suppressed = audit.filter((row) => row.kind === "runtime_injection_retrieval_suppressed");
  const kinds = {};
  for (const row of audit) kinds[row.kind] = (kinds[row.kind] || 0) + 1;
  const result = {
    scenario: SCENARIO, exitCode: code, stdout, stderr,
    requests,
    audit: {
      decisions: decisions.map((row) => ({ step: row.step, decision: row.decision, attempt: row.attempt,
        needs: (row.needs || []).map((n) => ({ kind: n.kind, gap: n.gap, focus: n.focus })),
        abstained: row.abstained, runtimeInjection: row.runtimeInjection ? { stage: row.runtimeInjection.stage,
          stageName: row.runtimeInjection.stageName, enabled: row.runtimeInjection.enabled,
          latest: row.runtimeInjection.latest } : null })),
      injected,
      runtimeDecisions: runtimeDecisions.map((row) => ({ step: row.step, enabled: row.enabled, decision: row.decision, needs: row.needs })),
      suppressed: suppressed.map((row) => ({ need: row.need, reason: row.reason, why: row.why })),
      kinds
    }
  };
  await fsp.writeFile(OUT + "/result.json", JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ scenario: SCENARIO, exitCode: code, requests: requests.map((r) => ({ index: r.index, agentRequest: r.agentRequest, injectionBlocks: r.injectionBlocks, fact: r.injectionHasFact, factMentions: r.factMentions })), decisions: result.audit.decisions.map((d) => ({ step: d.step, decision: d.decision, needs: d.needs, stage: d.runtimeInjection?.stage, abstainReason: d.runtimeInjection?.latest?.abstainReason })), injected: injected.map((r) => ({ step: r.step, stage: r.stage, factIds: r.factIds })) }, null, 2));
} finally {
  mock.kill();
}

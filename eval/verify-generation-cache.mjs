import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { FactApiClient } from "../core/retrieval/fact-api.mjs";

const ROOT = "D:/OpenVikingData";
const PYTHON = ROOT + "/venv/Scripts/python.exe";
const FIXTURE = "D:/OpenVikingData/dsh-memory-reflex/_work/p036b-successor";
const KEY = "p036btoken1234567890";
const PORT = 1949;
const SCOPE = "viking://user/topic-verify/memories/topics/ovtest/";
const OUT = "D:/OpenVikingData/dsh-memory-reflex/docs/evidence/GENERATION-CACHE-REAL-20261201.json";

function start(ksc) {
  return spawn(PYTHON, ["-m", "memory_ops.fact_api",
    "--registry", FIXTURE + "/index",
    "--memories-root", FIXTURE + "/memories",
    "--ksc-registry", FIXTURE + "/" + ksc,
    "--api-key-file", "D:/OpenVikingData/dsh-memory-reflex/_work/p036b-keys.json",
    "--port", String(PORT),
    "--allowed-topic-prefix", "viking://user/topic-verify/memories/topics/"
  ], { cwd: ROOT, env: { ...process.env, PYTHONPATH: ROOT }, stdio: ["ignore", "pipe", "pipe"] });
}

async function health() {
  const response = await fetch("http://127.0.0.1:" + PORT + "/v2/health", { headers: { "x-api-key": KEY } });
  if (!response.ok) throw new Error("health status " + response.status);
  return response.json();
}

async function waitFor(fn, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { return await fn(); } catch { await new Promise((resolve) => setTimeout(resolve, 250)); }
  }
  throw new Error("timeout waiting for " + label);
}

async function stop(child) {
  if (!child || child.exitCode !== null) return;
  child.kill();
  await Promise.race([
    new Promise((resolve) => child.once("exit", resolve)),
    new Promise((resolve) => setTimeout(resolve, 5000))
  ]);
}

const client = new FactApiClient({
  baseUrl: "http://127.0.0.1:" + PORT, apiKey: KEY, scopeUri: SCOPE,
  apiVersion: "v2", healthTtlMs: 60000
});

let first = null;
await stop(await Promise.resolve(null));
try { await fetch("http://127.0.0.1:" + PORT + "/v2/health"); throw new Error("port " + PORT + " already in use"); } catch (error) {
  if (/already in use/.test(error.message)) throw error;
}

const run = {};
let service = start("ksc3");
try {
  const healthA = await waitFor(health, "ksc3 health");
  const readyA = await client.ensureReady({ force: true });
  const searchA = await client.searchFacts({ query: "Ollama timeout", limit: 5, includeHistorical: true });
  run.generationA = { health: healthA.registry_generation, ready: readyA.generation, facts: searchA.facts.length };
  first = healthA.registry_generation;

  await stop(service);
  await waitFor(async () => { try { await fetch("http://127.0.0.1:" + PORT + "/v2/health"); throw new Error("still up"); } catch { return true; } }, "port close");

  service = start("ksc2");
  const healthB = await waitFor(health, "ksc2 health");
  run.generationB = { health: healthB.registry_generation, relationRevision: healthB.relation_revision };
  let guard = null;
  try {
    const leaked = await client.searchFacts({ query: "Ollama timeout", limit: 5, includeHistorical: true });
    guard = { threw: false, facts: leaked.facts.map((f) => f.id) };
  } catch (error) {
    guard = { threw: true, code: error.details?.code ?? null, expected: error.details?.expected ?? null, actual: error.details?.actual ?? null, message: error.message };
  }
  run.cachedHealthGeneration = client.lastHealth?.generation ?? null;
  run.secondSearch = guard;
  run.passed = Boolean(
    first &&
    healthB.registry_generation !== first &&
    guard.threw &&
    guard.code === "fact_api_generation_changed" &&
    guard.expected === first &&
    guard.actual === healthB.registry_generation
  );
} finally {
  await stop(service);
}

mkdirSync("D:/OpenVikingData/dsh-memory-reflex/docs/evidence", { recursive: true });
writeFileSync(OUT, JSON.stringify({ schema: "generation-cache-real-v1", generatedAt: new Date().toISOString(), port: PORT, scope: SCOPE, run }, null, 2) + "\n");
console.log(JSON.stringify(run, null, 2));
process.exit(run.passed ? 0 : 1);

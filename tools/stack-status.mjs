#!/usr/bin/env node
/**
 * Read-only stack version / registry generation check.
 *
 * It does not start, stop or reconfigure anything. It reads the publication
 * pointer, queries health endpoints and compares what each process actually
 * loaded. Expected production separation is reported as a warning unless
 * --require-generation-match is passed.
 *
 * Usage:
 *   node tools/stack-status.mjs \
 *     --publisher-root D:/OpenVikingData/_work/registry-publication-2 \
 *     --fact-api http://127.0.0.1:1942 \
 *     --fact-api-key-file D:/OpenVikingData/_work/fact-api/keys-1941.json \
 *     --proxy http://127.0.0.1:1939 \
 *     --openviking http://127.0.0.1:1934 \
 *     --worker-status D:/OpenVikingData/_work/p59-shadow/status.json \
 *     --memory-stack-root D:/OpenVikingData/_work/stack-lifecycle \
 *     --json
 */
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function parseArgs(argv) {
  const out = {
    json: false,
    requireGenerationMatch: false,
    timeoutMs: 5000,
    maxWorkerStaleSeconds: 300
  };
  const takes = new Set([
    "--publisher-root", "--fact-api", "--fact-api-key-file", "--fact-api-key-env",
    "--proxy", "--openviking", "--worker-status", "--timeout-ms", "--max-worker-stale-seconds",
    "--memory-stack-root", "--memory-stack-python", "--memory-stack-cwd"
  ]);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") { out.json = true; continue; }
    if (arg === "--require-generation-match") { out.requireGenerationMatch = true; continue; }
    if (!takes.has(arg)) throw new Error("unknown argument: " + arg);
    const value = argv[++i];
    if (value == null) throw new Error("missing value for " + arg);
    if (arg === "--publisher-root") out.publisherRoot = value;
    else if (arg === "--fact-api") out.factApiUrl = value;
    else if (arg === "--fact-api-key-file") out.factApiKeyFile = value;
    else if (arg === "--fact-api-key-env") out.factApiKeyEnv = value;
    else if (arg === "--proxy") out.proxyUrl = value;
    else if (arg === "--openviking") out.openvikingUrl = value;
    else if (arg === "--worker-status") out.workerStatus = value;
    else if (arg === "--memory-stack-root") out.memoryStackRoot = value;
    else if (arg === "--memory-stack-python") out.memoryStackPython = value;
    else if (arg === "--memory-stack-cwd") out.memoryStackCwd = value;
    else if (arg === "--timeout-ms") out.timeoutMs = Number(value);
    else if (arg === "--max-worker-stale-seconds") out.maxWorkerStaleSeconds = Number(value);
  }
  if (!out.publisherRoot && !out.factApiUrl && !out.proxyUrl && !out.openvikingUrl && !out.workerStatus && !out.memoryStackRoot) {
    throw new Error("nothing to check: pass at least one of --publisher-root, --fact-api, --proxy, --openviking, --worker-status, --memory-stack-root");
  }
  return out;
}

export function checkPublisher(root) {
  const result = { id: "publisher", ok: false, root: resolve(root), problems: [] };
  try {
    const pointer = readJson(join(root, "CURRENT.json"));
    result.generation = pointer.generation;
    result.publishedAt = pointer.published_at;
    result.previous = pointer.previous ?? null;
    const rel = String(pointer.path ?? "");
    if (!rel || rel.split(/[\\/]/).includes("..") || rel.startsWith("/") || rel.startsWith("\\")) {
      throw new Error("CURRENT.json path is unsafe");
    }
    const genDir = resolve(root, rel);
    const genRoot = resolve(root, "generations");
    if (genDir !== genRoot && !genDir.startsWith(genRoot + sep)) {
      throw new Error("CURRENT.json path escapes generations/");
    }
    const publication = readJson(join(genDir, "PUBLICATION.json"));
    result.publicationGeneration = publication.generation;
    result.counts = publication.registry?.counts ?? null;
    if (publication.generation !== pointer.generation) result.problems.push("generation:pointer_vs_publication");
    const files = publication.file_sha256 && typeof publication.file_sha256 === "object" ? publication.file_sha256 : {};
    for (const [file, expected] of Object.entries(files)) {
      try {
        const observed = sha256File(join(genDir, file));
        if (observed !== expected) result.problems.push(file + ":sha256");
      } catch {
        result.problems.push(file + ":missing");
      }
    }
    result.ok = result.problems.length === 0;
  } catch (error) {
    result.problems.push(String(error.message ?? error));
  }
  return result;
}

async function fetchJson(url, headers, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 400) }; }
    return { status: response.status, ok: response.ok, body };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkFactApi(baseUrl, apiKey, timeoutMs = 5000) {
  const result = { id: "fact-api", url: baseUrl, ok: false, problems: [] };
  try {
    const headers = apiKey ? { "x-api-key": apiKey } : {};
    const response = await fetchJson(baseUrl.replace(/\/+$/, "") + "/v1/health", headers, timeoutMs);
    result.status = response.status;
    const registry = response.body?.registry ?? {};
    result.pointerGeneration = registry.pointer_generation ?? null;
    result.indexDir = registry.index_dir ?? null;
    result.counts = registry.counts ?? response.body?.counts ?? null;
    result.validated = Boolean(registry.validated);
    result.readOnly = Boolean(registry.read_only ?? response.body?.read_only);
    result.generation = registry.generated_at ?? null;
    if (!response.ok) result.problems.push("http:" + response.status);
    if (!result.validated) result.problems.push("registry_not_validated");
    if (!result.readOnly) result.problems.push("not_read_only");
    result.ok = result.problems.length === 0;
  } catch (error) {
    result.problems.push("request_failed:" + String(error.message ?? error));
  }
  return result;
}

export async function checkProxy(baseUrl, timeoutMs = 5000) {
  const result = { id: "recall-proxy", url: baseUrl, ok: false, problems: [] };
  try {
    const response = await fetchJson(baseUrl.replace(/\/+$/, "") + "/healthz", {}, timeoutMs);
    result.status = response.status;
    result.healthy = Boolean(response.body?.healthy);
    result.readOnly = Boolean(response.body?.read_only);
    result.version = response.body?.version ?? null;
    result.upstreamReachable = Boolean(response.body?.upstream?.reachable);
    result.registry = response.body?.registry ?? null;
    if (!response.ok) result.problems.push("http:" + response.status);
    if (!result.healthy) result.problems.push("not_healthy");
    if (!result.upstreamReachable) result.problems.push("upstream_unreachable");
    result.ok = result.problems.length === 0;
  } catch (error) {
    result.problems.push("request_failed:" + String(error.message ?? error));
  }
  return result;
}

export async function checkOpenViking(baseUrl, timeoutMs = 5000) {
  const result = { id: "openviking", url: baseUrl, ok: false, problems: [] };
  try {
    const response = await fetchJson(baseUrl.replace(/\/+$/, "") + "/health", {}, timeoutMs);
    result.status = response.status;
    result.version = response.body?.version ?? null;
    result.healthy = String(response.body?.status ?? "") === "ok" || Boolean(response.body?.healthy);
    if (!response.ok) result.problems.push("http:" + response.status);
    if (!result.healthy) result.problems.push("not_healthy");
    result.ok = result.problems.length === 0;
  } catch (error) {
    result.problems.push("request_failed:" + String(error.message ?? error));
  }
  return result;
}

export function checkWorker(statusPath, { maxStaleSeconds = 300, now = Date.now() } = {}) {
  const result = { id: "worker", path: resolve(statusPath), ok: false, problems: [] };
  try {
    const status = readJson(statusPath);
    result.state = status.state;
    result.pid = status.pid;
    result.runId = status.run_id;
    result.startedAt = status.started_at;
    result.updatedAt = status.updated_at;
    result.backlog = status.queue?.backlog ?? null;
    result.cycles = status.cycles ?? null;
    const updated = Date.parse(status.updated_at ?? "");
    result.staleSeconds = Number.isFinite(updated) ? Math.max(0, Math.round((now - updated) / 1000)) : null;
    if (status.state !== "running") result.problems.push("state:" + status.state);
    if (Number(status.queue?.backlog ?? 0) !== 0) result.problems.push("backlog:" + status.queue?.backlog);
    if (result.staleSeconds == null) result.problems.push("updated_at_unparseable");
    else if (result.staleSeconds > maxStaleSeconds) result.problems.push("stale:" + result.staleSeconds);
    result.ok = result.problems.length === 0;
  } catch (error) {
    result.problems.push(String(error.message ?? error));
  }
  return result;
}

function runCommand(command, args, { cwd, env, timeoutMs = 5000 } = {}) {
  return new Promise((resolvePromise) => {
    const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise(value);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({ code: null, stdout, stderr, timedOut: true });
    }, timeoutMs);
    child.stdout.on("data", (chunk) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString("utf8"); });
    child.on("error", (error) => finish({ code: null, stdout, stderr, error }));
    child.on("close", (code) => finish({ code, stdout, stderr }));
  });
}

export function memoryStackArgs(root) {
  return ["-m", "memory_ops.memory_stack", "status", "--root", resolve(root), "--json"];
}

export function parseMemoryStackReport(text, code) {
  const result = { id: "memory-stack", ok: false, problems: [] };
  let parsed = null;
  try { parsed = JSON.parse(String(text ?? "")); } catch { result.problems.push("invalid_json"); return result; }
  if (!parsed || typeof parsed !== "object") { result.problems.push("invalid_report"); return result; }
  result.root = parsed.root ?? null;
  result.generation = parsed.generation ?? null;
  result.port = parsed.port ?? null;
  result.services = parsed.services ?? null;
  const issues = Array.isArray(parsed.issues) ? parsed.issues.map((issue) => String(issue)) : [];
  result.problems.push(...issues);
  if (code !== 0) result.problems.push("exit:" + code);
  if (parsed.ok !== true && result.problems.length === 0) result.problems.push("status_not_ok");
  result.ok = parsed.ok === true && code === 0 && issues.length === 0;
  return result;
}

export async function checkMemoryStack(root, options = {}) {
  const {
    python = process.env.MEMORY_STACK_PYTHON || "python",
    cwd = process.env.MEMORY_STACK_CWD || process.cwd(),
    timeoutMs = options.timeoutMs ?? 10000,
    env = process.env,
    runner = runCommand
  } = options;
  const result = { id: "memory-stack", root: resolve(root), ok: false, problems: [] };
  try {
    const run = await runner(python, memoryStackArgs(root), { cwd, env, timeoutMs });
    if (run?.timedOut) { result.problems.push("timeout"); return result; }
    if (run?.error) { result.problems.push("spawn_failed:" + String(run.error.message ?? run.error)); return result; }
    const parsed = parseMemoryStackReport(run.stdout, run.code);
    return { ...parsed, stderr: String(run.stderr ?? "").trim().slice(0, 400) || undefined };
  } catch (error) {
    result.problems.push(String(error.message ?? error));
    return result;
  }
}

export async function checkStack(options) {
  const checks = [];
  const warnings = [];
  let publisher = null;
  let factApi = null;
  let proxy = null;
  if (options.publisherRoot) { publisher = checkPublisher(options.publisherRoot); checks.push(publisher); }
  let apiKey = options.factApiKey ?? null;
  if (!apiKey && options.factApiKeyFile) {
    const parsed = readJson(options.factApiKeyFile);
    apiKey = parsed?.tokens?.[0]?.token ?? parsed?.api_key ?? null;
    if (!apiKey) throw new Error("no token found in --fact-api-key-file");
  }
  if (!apiKey && options.factApiKeyEnv) apiKey = process.env[options.factApiKeyEnv] ?? null;
  if (options.factApiUrl) { factApi = await checkFactApi(options.factApiUrl, apiKey, options.timeoutMs); checks.push(factApi); }
  if (options.proxyUrl) { proxy = await checkProxy(options.proxyUrl, options.timeoutMs); checks.push(proxy); }
  if (options.openvikingUrl) checks.push(await checkOpenViking(options.openvikingUrl, options.timeoutMs));
  if (options.workerStatus) checks.push(checkWorker(options.workerStatus, { maxStaleSeconds: options.maxWorkerStaleSeconds }));
  if (options.memoryStackRoot) {
    checks.push(await checkMemoryStack(options.memoryStackRoot, {
      python: options.memoryStackPython,
      cwd: options.memoryStackCwd,
      timeoutMs: options.timeoutMs,
      runner: options.memoryStackRunner
    }));
  }

  if (publisher?.ok && factApi?.ok) {
    if (publisher.generation && factApi.pointerGeneration && publisher.generation !== factApi.pointerGeneration) {
      const message = "publisher=" + publisher.generation + " fact-api=" + factApi.pointerGeneration;
      if (options.requireGenerationMatch) checks.push({ id: "generation-match", ok: false, problems: [message] });
      else warnings.push("fact-api generation differs from publisher: " + message);
    } else {
      checks.push({ id: "generation-match", ok: true, generation: publisher.generation });
    }
    const pc = publisher.counts ?? {};
    const fc = factApi.counts ?? {};
    if (pc.facts != null && fc.facts != null && (pc.facts !== fc.facts || pc.topics !== fc.topics)) {
      checks.push({ id: "generation-counts", ok: false, problems: ["publisher=" + JSON.stringify(pc) + " fact-api=" + JSON.stringify(fc)] });
    } else if (pc.facts != null && fc.facts != null) {
      checks.push({ id: "generation-counts", ok: true });
    }
  }
  if (publisher?.ok && proxy?.registry) {
    const pc = publisher.counts ?? {};
    const pr = proxy.registry;
    if (pc.facts != null && pr.facts != null && (pc.facts !== pr.facts || pc.topics !== pr.topics)) {
      warnings.push("live recall-proxy is on a different registry (publisher=" + pc.facts + "/" + pc.topics + ", proxy=" + pr.facts + "/" + pr.topics + "); this is expected when production has not been switched");
    }
  }
  const ok = checks.every((check) => check.ok);
  return { ok, checks, warnings, publisher, factApi, proxy };
}

function renderText(report) {
  const lines = [];
  lines.push("stack status: " + (report.ok ? "OK" : "FAIL"));
  for (const check of report.checks) {
    lines.push("- " + check.id + ": " + (check.ok ? "ok" : "FAIL") + (check.problems?.length ? " (" + check.problems.join(", ") + ")" : ""));
    if (check.id === "publisher") lines.push("    generation=" + check.generation + " counts=" + JSON.stringify(check.counts));
    if (check.id === "fact-api") lines.push("    pointer_generation=" + check.pointerGeneration + " counts=" + JSON.stringify(check.counts));
    if (check.id === "recall-proxy") lines.push("    version=" + check.version + " registry=" + JSON.stringify(check.registry));
    if (check.id === "openviking") lines.push("    version=" + check.version);
    if (check.id === "worker") lines.push("    state=" + check.state + " backlog=" + check.backlog + " stale=" + check.staleSeconds + "s");
    if (check.id === "memory-stack") lines.push("    generation=" + check.generation + " port=" + JSON.stringify(check.port));
  }
  for (const warning of report.warnings) lines.push("warning: " + warning);
  return lines.join("\n") + "\n";
}

async function main() {
  let options;
  try { options = parseArgs(process.argv.slice(2)); }
  catch (error) { console.error(String(error.message ?? error)); return 2; }
  const report = await checkStack(options);
  if (options.json) console.log(JSON.stringify(report, null, 2));
  else process.stdout.write(renderText(report));
  return report.ok ? 0 : 1;
}

const direct = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (direct) {
  main().then((code) => { process.exitCode = code; }).catch((error) => {
    console.error(String(error?.stack ?? error));
    process.exitCode = 1;
  });
}
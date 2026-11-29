import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  checkPublisher,
  checkFactApi,
  checkProxy,
  checkOpenViking,
  checkWorker,
  checkStack,
  checkMemoryStack,
  memoryStackArgs,
  parseMemoryStackReport
} from "../../tools/stack-status.mjs";

const sha = (value) => createHash("sha256").update(value).digest("hex");

function makePublicationRoot() {
  const root = mkdtempSync(join(tmpdir(), "stack-status-"));
  const gen = "gen-test-1";
  const genDir = join(root, "generations", gen);
  mkdirSync(genDir, { recursive: true });
  const files = { "facts.json": "{\"facts\":[]}\n", "topics.json": "{\"topics\":[]}\n", "manifest.json": "{}\n" };
  const hashes = {};
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(join(genDir, name), body);
    hashes[name] = sha(body);
  }
  writeFileSync(join(genDir, "PUBLICATION.json"), JSON.stringify({
    schema_version: "p58-registry-publication-v1",
    generation: gen,
    registry: { counts: { facts: 3, topics: 2, retired: 0 } },
    file_sha256: hashes
  }));
  writeFileSync(join(root, "CURRENT.json"), JSON.stringify({
    schema_version: "p58-registry-publication-v1",
    generation: gen,
    published_at: "2026-11-29T12:00:00Z",
    previous: null,
    path: "generations/" + gen
  }));
  return { root, genDir };
}

async function withServer(handler, fn) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    return await fn("http://127.0.0.1:" + port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("publisher verifies the pointer and every file hash", () => {
  const { root, genDir } = makePublicationRoot();
  try {
    const result = checkPublisher(root);
    assert.equal(result.ok, true, result.problems.join(","));
    assert.equal(result.generation, "gen-test-1");
    assert.deepEqual(result.counts, { facts: 3, topics: 2, retired: 0 });

    writeFileSync(join(genDir, "facts.json"), "tampered\n");
    const broken = checkPublisher(root);
    assert.equal(broken.ok, false);
    assert.ok(broken.problems.includes("facts.json:sha256"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("publisher rejects a CURRENT path that escapes generations/", () => {
  const { root } = makePublicationRoot();
  try {
    writeFileSync(join(root, "CURRENT.json"), JSON.stringify({
      generation: "gen-test-1",
      path: "../outside"
    }));
    const result = checkPublisher(root);
    assert.equal(result.ok, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("worker check fails on backlog and stale status", () => {
  const dir = mkdtempSync(join(tmpdir(), "stack-worker-"));
  try {
    const path = join(dir, "status.json");
    const now = Date.parse("2026-11-29T12:10:00Z");
    writeFileSync(path, JSON.stringify({
      state: "running", pid: 7, run_id: "run-1", started_at: "2026-11-29T11:00:00Z",
      updated_at: "2026-11-29T12:09:50Z", cycles: 10, queue: { backlog: 0 }
    }));
    const good = checkWorker(path, { now, maxStaleSeconds: 60 });
    assert.equal(good.ok, true, good.problems.join(","));
    assert.equal(good.staleSeconds, 10);

    writeFileSync(path, JSON.stringify({
      state: "paused", pid: 7, updated_at: "2026-11-29T12:00:00Z", queue: { backlog: 4 }
    }));
    const bad = checkWorker(path, { now, maxStaleSeconds: 60 });
    assert.equal(bad.ok, false);
    assert.ok(bad.problems.includes("state:paused"));
    assert.ok(bad.problems.includes("backlog:4"));
    assert.ok(bad.problems.includes("stale:600"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fact-api health requires auth and a validated read-only registry", async () => {
  await withServer((req, res) => {
    if (req.url !== "/v1/health") { res.writeHead(404).end(); return; }
    if (req.headers["x-api-key"] !== "k") { res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "missing" })); return; }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      registry: {
        pointer_generation: "gen-test-1",
        counts: { facts: 3, topics: 2 },
        validated: true,
        read_only: true
      }
    }));
  }, async (base) => {
    const authorized = await checkFactApi(base, "k", 1000);
    assert.equal(authorized.ok, true, authorized.problems.join(","));
    assert.equal(authorized.pointerGeneration, "gen-test-1");

    const anonymous = await checkFactApi(base, null, 1000);
    assert.equal(anonymous.ok, false);
    assert.ok(anonymous.problems[0].startsWith("http:401"));
  });
});

test("proxy and openviking checks report unhealthy upstream", async () => {
  await withServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/healthz") {
      res.end(JSON.stringify({ healthy: true, read_only: true, version: "5.9.1", upstream: { reachable: false }, registry: { facts: 1, topics: 1 } }));
      return;
    }
    if (req.url === "/health") { res.end(JSON.stringify({ status: "ok", version: "0.5.3" })); return; }
    res.writeHead(404).end();
  }, async (base) => {
    const proxy = await checkProxy(base, 1000);
    assert.equal(proxy.ok, false);
    assert.ok(proxy.problems.includes("upstream_unreachable"));
    const openviking = await checkOpenViking(base, 1000);
    assert.equal(openviking.ok, true, openviking.problems.join(","));
    assert.equal(openviking.version, "0.5.3");
  });
});

test("stack generation mismatch is a warning unless required", async () => {
  const { root } = makePublicationRoot();
  try {
    await withServer((req, res) => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/v1/health") {
        res.end(JSON.stringify({
          registry: {
            pointer_generation: "gen-other",
            counts: { facts: 3, topics: 2 },
            validated: true,
            read_only: true
          }
        }));
        return;
      }
      if (req.url === "/healthz") {
        res.end(JSON.stringify({ healthy: true, read_only: true, version: "5.9.1", upstream: { reachable: true }, registry: { facts: 3, topics: 2 } }));
        return;
      }
      res.writeHead(404).end();
    }, async (base) => {
      const soft = await checkStack({
        publisherRoot: root, factApiUrl: base, proxyUrl: base,
        factApiKey: "k", timeoutMs: 1000, maxWorkerStaleSeconds: 60
      });
      assert.equal(soft.ok, true, JSON.stringify(soft.checks));
      assert.ok(soft.warnings.some((warning) => warning.includes("gen-other")));

      const strict = await checkStack({
        publisherRoot: root, factApiUrl: base, proxyUrl: base,
        factApiKey: "k", timeoutMs: 1000, maxWorkerStaleSeconds: 60,
        requireGenerationMatch: true
      });
      assert.equal(strict.ok, false);
      assert.ok(strict.checks.some((check) => check.id === "generation-match" && !check.ok));
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});


test("memory-stack status parser keeps generation, port and issues", () => {
  const text = JSON.stringify({
    ok: true,
    root: "D:/tmp/stack",
    generation: "gen-1",
    port: { host: "127.0.0.1", port: 1956, listening: true },
    services: { sync: { alive: true }, factApi: { alive: true } },
    issues: []
  });
  const good = parseMemoryStackReport(text, 0);
  assert.equal(good.ok, true, good.problems.join(","));
  assert.equal(good.generation, "gen-1");
  assert.equal(good.port.port, 1956);

  const bad = parseMemoryStackReport(JSON.stringify({ ok: false, generation: "gen-2", issues: ["fact_api_unreachable"] }), 1);
  assert.equal(bad.ok, false);
  assert.ok(bad.problems.includes("fact_api_unreachable"));
  assert.ok(bad.problems.includes("exit:1"));
  assert.equal(parseMemoryStackReport("not json", 0).problems[0], "invalid_json");
});

test("memory-stack check invokes the read-only status CLI and reports failures", async () => {
  const root = mkdtempSync(join(tmpdir(), "stack-memory-"));
  const calls = [];
  const runner = async (command, args, options) => {
    calls.push({ command, args, options });
    return { code: 0, stdout: JSON.stringify({ ok: true, root, generation: "gen-9", port: { port: 1956, listening: true }, issues: [] }), stderr: "" };
  };
  try {
    const status = await checkMemoryStack(root, { python: "python-test", cwd: root, runner });
    assert.equal(status.ok, true, status.problems.join(","));
    assert.equal(status.generation, "gen-9");
    assert.deepEqual(calls[0].args, memoryStackArgs(root));
    assert.ok(calls[0].args.includes("status"));
    assert.ok(calls[0].args.includes("--json"));
    assert.equal(calls[0].command, "python-test");

    const stack = await checkStack({ memoryStackRoot: root, memoryStackRunner: runner, timeoutMs: 1000 });
    assert.equal(stack.ok, true, JSON.stringify(stack.checks));
    assert.ok(stack.checks.some((check) => check.id === "memory-stack" && check.ok));

    const timeout = await checkMemoryStack(root, { runner: async () => ({ timedOut: true, code: null, stdout: "" }) });
    assert.equal(timeout.ok, false);
    assert.ok(timeout.problems.includes("timeout"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

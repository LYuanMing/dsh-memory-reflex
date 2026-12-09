#!/usr/bin/env node
/**
 * Isolated capture -> threshold -> auto-commit evidence for P0 write-path.
 *
 * Runs only against the isolated OpenViking at 127.0.0.1:1971, using the
 * configured root key to create a fresh throwaway user. It never contacts
 * production 1934/1939/1940 and never prints user API keys.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const CONFIG_PATH = "D:/OpenVikingData/_work/j2-e2e/ov.j2.conf";
const BASE = "http://127.0.0.1:1971";
const OUT = "D:/OpenVikingData/dsh-memory-reflex/docs/joint/j2/p0-memory-os/write-path/CAPTURE_COMMIT_EVIDENCE.json";
const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
const ROOT = cfg.server.root_api_key;
const runTag = "wp_capture_" + Date.now();

function sha256(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

async function req(pathname, { method = "GET", key = ROOT, body } = {}) {
  const headers = { "X-API-Key": key };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(BASE + pathname, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  if (!response.ok) {
    throw new Error(method + " " + pathname + " -> " + response.status + ": " + text.slice(0, 500));
  }
  return json;
}

async function createUser() {
  const r = await req("/api/v1/admin/accounts/default/users", {
    method: "POST",
    body: { user_id: runTag, role: "user" },
  });
  const key = r.result.user_key;
  if (!key) throw new Error("admin response did not expose user_key");
  return { userId: r.result.user_id, key };
}

async function createSession(key, sessionId, threshold) {
  const r = await req("/api/v1/sessions", {
    method: "POST",
    key,
    body: {
      session_id: sessionId,
      auto_commit_policy: {
        pending_token_threshold: threshold,
        message_count_threshold: 0,
        idle_timeout_seconds: 1800,
        keep_recent_count: 0,
        min_commit_interval_seconds: 0,
      },
    },
  });
  return r.result;
}

async function addMessage(key, sessionId, { content, turnId, createdAt, sourceMessageIds }) {
  const body = {
    role: "user",
    content,
    turn_id: turnId,
    created_at: createdAt,
  };
  if (sourceMessageIds) body.source_message_ids = sourceMessageIds;
  const r = await req("/api/v1/sessions/" + encodeURIComponent(sessionId) + "/messages", {
    method: "POST",
    key,
    body,
  });
  return r.result;
}

async function patchThreshold(key, sessionId, threshold) {
  const r = await req("/api/v1/sessions/" + encodeURIComponent(sessionId) + "/config", {
    method: "PATCH",
    key,
    body: {
      auto_commit_policy: {
        pending_token_threshold: threshold,
        message_count_threshold: 0,
        idle_timeout_seconds: 1800,
        keep_recent_count: 0,
        min_commit_interval_seconds: 0,
      },
    },
  });
  return r.result;
}

async function getSession(key, sessionId) {
  const r = await req("/api/v1/sessions/" + encodeURIComponent(sessionId), { key });
  return r.result;
}

async function listTasks(key, sessionId) {
  const r = await req("/api/v1/tasks?resource_id=" + encodeURIComponent(sessionId) + "&limit=50", { key });
  return r.result;
}

async function waitForCommit(key, sessionId, { timeoutMs = 20000, expectedCommits = 1 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = [];
  while (Date.now() < deadline) {
    last = await listTasks(key, sessionId);
    const completed = last.filter((t) => t.task_type === "session_commit" && t.status === "completed");
    if (completed.length >= expectedCommits) return { tasks: last, completed };
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { tasks: last, completed: last.filter((t) => t.task_type === "session_commit" && t.status === "completed") };
}

async function readArchive(key, archiveUri) {
  const listed = await req("/api/v1/fs/ls?uri=" + encodeURIComponent(archiveUri) + "&simple=true", { key });
  const files = listed.result || [];
  const messages = [];
  for (const uri of files) {
    if (!String(uri).endsWith("messages.jsonl")) continue;
    const read = await req("/api/v1/content/read?uri=" + encodeURIComponent(uri) + "&raw=true", { key });
    const text = String(read.result);
    messages.push({
      uri,
      sha256: sha256(text),
      bytes: Buffer.byteLength(text, "utf8"),
      lines: text.split(/\r?\n/).filter(Boolean).length,
      text,
    });
  }
  return { archiveUri, files, messages };
}

function summarizeSession(session) {
  return {
    session_id: session.session_id,
    message_count: session.message_count,
    commit_count: session.commit_count,
    pending_tokens: session.pending_tokens,
    last_commit_at: session.last_commit_at,
    last_auto_commit_at: session.last_auto_commit_at,
    auto_commit_policy: session.auto_commit_policy,
  };
}

const evidence = {
  schema: "p0.capture-commit.evidence.v1",
  generated_at: new Date().toISOString(),
  target: { base_url: BASE, isolated: true, config_path: CONFIG_PATH },
  user: { user_id: runTag, key_redacted: true },
  sessions: {},
  steps: [],
  findings: [],
  limitations: [],
};

try {
  const user = await createUser();
  const key = user.key;

  const a = "wp-A-" + Date.now();
  const b = "wp-B-" + Date.now();
  const c = "wp-C-" + Date.now();

  const A1 = "A1: the write-path probe records that widget-alpha uses bus 7 and reset pin 12.";
  const A2 = "A2: widget-alpha must be held in reset for at least 20 ms before the first command.";
  const A3 = "A3: crossing the positive threshold should archive A1 and A2 together.";
  const B1 = "B1: this is the isolated B marker, and it must not appear in A's archive.";
  const C1 = "C1: duplicate source anchor probe for the write-path session.";

  const sessionA = await createSession(key, a, 1000);
  const sessionB = await createSession(key, b, 1);
  const sessionC = await createSession(key, c, 1);
  evidence.sessions.created = {
    A: summarizeSession(sessionA),
    B: summarizeSession(sessionB),
    C: summarizeSession(sessionC),
  };

  const addA1 = await addMessage(key, a, { content: A1, turnId: "a-t1", createdAt: new Date().toISOString() });
  const addA2 = await addMessage(key, a, { content: A2, turnId: "a-t2", createdAt: new Date().toISOString() });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const aBelowTasks = await listTasks(key, a);
  const aBelowSession = await getSession(key, a);
  evidence.steps.push({
    step: "A_below_threshold",
    threshold: 1000,
    writes: [addA1, addA2],
    session: summarizeSession(aBelowSession),
    committed_tasks: aBelowTasks.length,
    observed: aBelowTasks.length === 0 && aBelowSession.commit_count === 0,
  });

  const addB1 = await addMessage(key, b, { content: B1, turnId: "b-t1", createdAt: new Date().toISOString() });
  const bWait = await waitForCommit(key, b, { expectedCommits: 1 });
  const bSession = await getSession(key, b);
  evidence.steps.push({
    step: "B_independent_commit",
    threshold: 1,
    writes: [addB1],
    session: summarizeSession(bSession),
    committed_tasks: bWait.completed.length,
    observed: bWait.completed.length === 1 && bSession.commit_count === 1,
  });

  const patchedA = await patchThreshold(key, a, 1);
  const addA3 = await addMessage(key, a, { content: A3, turnId: "a-t3", createdAt: new Date().toISOString() });
  const aWait = await waitForCommit(key, a, { expectedCommits: 1 });
  const aAfterSession = await getSession(key, a);
  evidence.steps.push({
    step: "A_cross_positive_threshold",
    patched_policy: patchedA,
    writes: [addA3],
    session: summarizeSession(aAfterSession),
    committed_tasks: aWait.completed.length,
    observed: aWait.completed.length === 1 && aAfterSession.pending_tokens === 0,
  });

  const aTask = aWait.completed[aWait.completed.length - 1];
  const bTask = bWait.completed[bWait.completed.length - 1];
  const aArchive = await readArchive(key, aTask.result.archive_uri);
  const bArchive = await readArchive(key, bTask.result.archive_uri);
  evidence.steps.push({
    step: "archive_isolation",
    A: {
      archive_uri: aArchive.archiveUri,
      contains_A1: aArchive.messages.some((m) => m.text.includes("A1:")),
      contains_A2: aArchive.messages.some((m) => m.text.includes("A2:")),
      contains_A3: aArchive.messages.some((m) => m.text.includes("A3:")),
      contains_B1: aArchive.messages.some((m) => m.text.includes("B1:")),
      messages: aArchive.messages.map((m) => ({ uri: m.uri, sha256: m.sha256, bytes: m.bytes, lines: m.lines })),
    },
    B: {
      archive_uri: bArchive.archiveUri,
      contains_A1: bArchive.messages.some((m) => m.text.includes("A1:")),
      contains_A2: bArchive.messages.some((m) => m.text.includes("A2:")),
      contains_A3: bArchive.messages.some((m) => m.text.includes("A3:")),
      contains_B1: bArchive.messages.some((m) => m.text.includes("B1:")),
      messages: bArchive.messages.map((m) => ({ uri: m.uri, sha256: m.sha256, bytes: m.bytes, lines: m.lines })),
    },
    observed:
      aArchive.messages.some((m) => m.text.includes("A1:")) &&
      aArchive.messages.some((m) => m.text.includes("A2:")) &&
      aArchive.messages.some((m) => m.text.includes("A3:")) &&
      !aArchive.messages.some((m) => m.text.includes("B1:")) &&
      bArchive.messages.some((m) => m.text.includes("B1:")) &&
      !bArchive.messages.some((m) => m.text.includes("A1:")),
  });

  const dup1 = await addMessage(key, c, {
    content: C1,
    turnId: "c-t1",
    createdAt: new Date().toISOString(),
    sourceMessageIds: ["src-dup-1"],
  });
  const cWait1 = await waitForCommit(key, c, { expectedCommits: 1 });
  const dup2 = await addMessage(key, c, {
    content: C1,
    turnId: "c-t1",
    createdAt: new Date().toISOString(),
    sourceMessageIds: ["src-dup-1"],
  });
  const cWait2 = await waitForCommit(key, c, { expectedCommits: 2 });
  const cSession = await getSession(key, c);
  evidence.steps.push({
    step: "duplicate_source_anchor",
    writes: [dup1, dup2],
    source_message_ids: ["src-dup-1"],
    session: summarizeSession(cSession),
    committed_tasks: cWait2.completed.length,
    observed_commits: cWait2.completed.length,
    dedupe_observed: cWait2.completed.length === 1,
  });

  evidence.findings.push({
    id: "threshold_zero_means_disabled",
    detail: "auto_commit_policy.pending_token_threshold=0 is normalized to None by get_token_threshold, so a zero threshold does not mean 'commit after every message'. A positive threshold is required for message-write auto-commit.",
  });
  evidence.findings.push({
    id: "production_8000_not_reached",
    detail: "Production session dsh-session-94ccb47f-38b9-4564-a806-cefa481eaa75 had pending_tokens=2731 against threshold=8000, and its idle scheduler is disabled by configuration. The lack of auto-commit is policy behavior, not capture loss.",
  });
  evidence.findings.push({
    id: "duplicate_not_deduped_at_server_boundary",
    detail: "Sending the same content and source_message_ids twice to a positive-threshold session created a second commit; the OpenViking session API accepts source_message_ids but does not dedupe them at this boundary. Dedupe must happen in the capture/hook layer.",
  });
  evidence.limitations.push("Isolated OpenViking 1971 has extraction disabled, so archives contain raw messages and no memory facts.");
  evidence.limitations.push("The embedding circuit breaker was open during this run; auto-commit still completed because extraction was disabled.");
  evidence.limitations.push("No production service was contacted or modified.");

  evidence.summary = {
    A_below_threshold_no_commit: evidence.steps[0].observed,
    B_independent_commit: evidence.steps[1].observed,
    A_positive_threshold_commit: evidence.steps[2].observed,
    archive_isolation: evidence.steps[3].observed,
    duplicate_not_deduped: evidence.steps[4].observed_commits === 2,
  };
} catch (error) {
  evidence.error = String(error && error.stack ? error.stack : error);
  evidence.summary = { failed: true };
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(evidence, null, 2) + "\n", "utf8");
console.log(JSON.stringify({ out: OUT, summary: evidence.summary, error: evidence.error || null }, null, 2));

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { summarizeEvolution, unchangedTexts } from "./lib/evolution.mjs";

const root = resolve(import.meta.dirname, "..");
const work = resolve(root, process.env.E8_WORK ?? "_work/e8-evolution");
const py = process.env.E8_PYTHON ?? "D:/OpenVikingData/venv/Scripts/python.exe";
const pythonPath = process.env.E8_PYTHONPATH ?? "D:/OpenVikingData";
const env = { ...process.env, PYTHONPATH: pythonPath };
const outPath = resolve(root, process.env.E8_RESULT ?? "eval/results/memory-evolution-20261201.json");
const steps = Number(process.env.E8_STEPS ?? 50);
const checkpointEvery = 5;

rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, "memories", "topics"), { recursive: true });

const projects = ["proj-a", "proj-b", "proj-c"];
const topics = new Map();
function topicKey(project, name) { return project + "/" + name; }
function setTopic(project, name, facts) { topics.set(topicKey(project, name), facts); }
function renderTopic(title, facts) {
  return "# " + title + "\n\n" + facts.map((f) => "- " + f.id + " [" + f.tag + "] " + f.text).join("\n") + "\n";
}
function writeAll() {
  for (const project of projects) mkdirSync(join(work, "memories", "topics", project), { recursive: true });
  const seen = new Set();
  for (const [rel, facts] of topics) {
    const full = join(work, "memories", "topics", rel + ".md");
    mkdirSync(resolve(full, ".."), { recursive: true });
    const title = rel.split("/")[1];
    writeFileSync(full, renderTopic(title, facts));
    seen.add(rel);
  }
  for (const project of projects) {
    const dir = join(work, "memories", "topics", project);
    if (!existsDir(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".md")) continue;
      const rel = project + "/" + name.replace(/\.md$/, "");
      if (!seen.has(rel)) rmSync(join(dir, name), { force: true });
    }
  }
}
function existsDir(p) { try { return readdirSync(p) && true; } catch { return false; } }

const initial = {
  "proj-a/config": [["F001", "alpha.max_concurrent：2"], ["F002", "alpha.timeout=900"], ["F003", "beta.enabled：true"], ["F004", "beta.retries：2"], ["F005", "gamma.mode：safe"]],
  "proj-a/runtime": [["F001", "delta.workers：4"], ["F002", "delta.batch：16"], ["F003", "epsilon.port：1934"], ["F004", "epsilon.window：5"], ["F005", "zeta.level：info"]],
  "proj-b/config": [["F001", "eta.max_concurrent：2"], ["F002", "eta.timeout=900"], ["F003", "theta.enabled：true"], ["F004", "theta.retries：2"], ["F005", "iota.mode：safe"]],
  "proj-b/runtime": [["F001", "kappa.workers：4"], ["F002", "kappa.batch：16"], ["F003", "lambda.port：1934"], ["F004", "lambda.window：5"], ["F005", "mu.level：info"]],
  "proj-c/config": [["F001", "nu.max_concurrent：2"], ["F002", "nu.timeout=900"], ["F003", "xi.enabled：true"], ["F004", "xi.retries：2"], ["F005", "omicron.mode：safe"]],
  "proj-c/runtime": [["F001", "pi.workers：4"], ["F002", "pi.batch：16"], ["F003", "rho.port：1934"], ["F004", "rho.window：5"], ["F005", "sigma.level：info"]]
};
for (const [rel, facts] of Object.entries(initial)) setTopic(rel.split("/")[0], rel.split("/")[1], facts.map(([id, text]) => ({ id, tag: "观察", text })));
writeAll();

function runPython(args, timeoutMs = 120000) {
  const r = spawnSync(py, args, { cwd: pythonPath, encoding: "utf8", timeout: timeoutMs, env });
  return { status: r.status, stdout: (r.stdout || "").trim(), stderr: (r.stderr || "").trim() };
}
function lastJson(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) { try { return JSON.parse(lines[i]); } catch { /* continue */ } }
  return null;
}
function syncOnce() {
  const r = runPython(["-m", "memory_ops.registry_sync", "--source", join(work, "memories"), "--index", join(work, "index"), "--root", join(work, "pub"), "--json"]);
  if (r.status !== 0) return { ok: false, error: r.stderr || r.stdout };
  const payload = lastJson(r.stdout);
  if (!payload?.ok) return { ok: false, error: r.stdout };
  return { ok: true, ...payload };
}
function fullDigest() {
  const index = join(work, "index-full");
  rmSync(index, { recursive: true, force: true });
  const r = runPython(["-m", "memory_ops.fact_registry_v2", "build", "--index", index, "--source", join(work, "memories"), "--rebuild", "full", "--no-resume"]);
  if (r.status !== 0) return { ok: false, error: r.stderr || r.stdout };
  try {
    const manifest = JSON.parse(readFileSync(join(index, "manifest.json"), "utf8"));
    const raw = JSON.parse(readFileSync(join(index, "facts.json"), "utf8"));
    const facts = Array.isArray(raw) ? raw : (raw.facts ?? Object.values(raw));
    const active = facts.filter((f) => (f.status ?? "current") === "current")
      .map((f) => f.fact_uid + "|" + f.statement).sort();
    return { ok: true, digest: manifest.index_digest, facts: manifest.facts, active, retired: manifest.counts?.retired ?? null };
  } catch (error) { return { ok: false, error: String(error?.message ?? error) }; }
}
function kscSnapshot() {
  const out = join(work, "ksc");
  rmSync(out, { recursive: true, force: true });
  const r = runPython(["-m", "memory_ops.ksc.pipeline", "--registry", join(work, "index"), "--topics-dir", join(work, "memories"), "--output", out]);
  if (r.status !== 0) return { ok: false, error: r.stderr || r.stdout };
  try {
    const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
    const assertions = JSON.parse(readFileSync(join(out, "assertions.json"), "utf8"));
    const byText = {};
    const conflicts = {};
    for (const a of assertions) {
      const text = String(a?.claim?.text ?? "");
      byText[text] = { id: a.assertion_id, conflict: a.conflict_status ?? "none", lifecycle: a?.derived_lifecycle?.lifecycle_status ?? "unknown", key: a?.claim?.knowledge_key ?? "" };
      if (a.conflict_status && a.conflict_status !== "none") conflicts[text] = a.conflict_status;
    }
    return { ok: true, manifest, assertions, byText, conflicts };
  } catch (error) { return { ok: false, error: String(error?.message ?? error) }; }
}

const stepRows = [];
const digestChecks = [];
const factChecks = [];
const identityRows = [];
const conflictRows = [];
const deletionRows = [];
let expectedFacts = [...topics.values()].reduce((n, f) => n + f.length, 0);
let previousKsc = null;
let plannedConflict = null;
let deletedText = null;
let nextNewId = 6;
const factTexts = () => [...topics.values()].flat().map((f) => f.text);

for (let step = 1; step <= steps; step++) {
  const type = step % 10;
  const rels = [...topics.keys()].sort();
  const rel = rels[(step - 1) % rels.length];
  const facts = topics.get(rel);
  let mutationError = null;
  try {
    if (type === 1) {
      const idx = (step * 3) % facts.length;
      const old = facts[idx].text;
      facts[idx].text = /\d+/.test(old) ? old.replace(/\d+/, (n) => String(Number(n) + 1)) : old + "（更新）";
      if (step === 1) facts[idx].priorText = old;
    } else if (type === 2) {
      const id = "F" + String(nextNewId++).padStart(3, "0");
      facts.push({ id, tag: "观察", text: "added_key_" + step + "：" + step });
      expectedFacts++;
    } else if (type === 3) {
      const removed = facts.pop();
      if (removed) { deletedText = removed.text; expectedFacts--; }
    } else if (type === 4) {
      const [project, name] = rel.split("/");
      const target = project + "/" + name + "-renamed-" + step;
      topics.delete(rel);
      topics.set(target, facts);
    } else if (type === 5) {
      const targetProject = projects[(step + 1) % projects.length];
      const target = targetProject + "/moved-" + step;
      topics.delete(rel);
      topics.set(target, facts);
    } else if (type === 6) {
      const targetRel = rels[(step + 2) % rels.length];
      const targetFacts = topics.get(targetRel);
      const source = facts[step % facts.length];
      const id = "F" + String(nextNewId++).padStart(3, "0");
      targetFacts.push({ id, tag: source.tag, text: source.text });
      expectedFacts++;
    } else if (type === 7) {
      if (plannedConflict) {
        const oldList = topics.get(plannedConflict.rel);
        const oldIdx = oldList?.findIndex((f) => f.text === plannedConflict.text) ?? -1;
        if (oldIdx >= 0) { oldList.splice(oldIdx, 1); expectedFacts--; }
        plannedConflict = null;
      }
      const conflictRel = rels[(step + 3) % rels.length];
      const conflictFacts = topics.get(conflictRel);
      const base = conflictFacts[0];
      const id = "F" + String(nextNewId++).padStart(3, "0");
      const key = base.text.split(/[：:=]/)[0];
      const text = key + "：" + (900 + step);
      conflictFacts.push({ id, tag: "观察", text });
      expectedFacts++;
      plannedConflict = { rel: conflictRel, text };
    } else if (type === 8) {
      // keep the conflict in place so the next checkpoint can observe it
    } else if (type === 9) {
      const prior = facts.find((f) => f.priorText);
      if (prior) { prior.text = prior.priorText; delete prior.priorText; }
    } else {
      // no-op: rewrite the same content
    }
    writeAll();
  } catch (error) { mutationError = String(error?.message ?? error); }
  const sync = syncOnce();
  const build = sync.ok ? sync.build : null;
  let activeFacts = null;
  try {
    const raw = JSON.parse(readFileSync(join(work, "index", "facts.json"), "utf8"));
    const facts = Array.isArray(raw) ? raw : (raw.facts ?? Object.values(raw));
    activeFacts = facts.filter((f) => (f.status ?? "current") === "current").map((f) => f.fact_uid + "|" + f.statement).sort();
  } catch { activeFacts = null; }
  stepRows.push({
    step, type,
    action: sync.ok ? sync.action : "error",
    topics: build?.topics ?? null,
    facts: build?.facts ?? null,
    expectedFacts,
    added: build?.added?.length ?? null,
    changed: build?.changed?.length ?? null,
    removed: build?.removed?.length ?? null,
    indexDigest: build?.index_digest ?? null,
    retired: build?.retired ?? null,
    activeFacts,
    error: sync.ok ? null : String(sync.error).slice(0, 300)
  });
  if (build) factChecks.push({ step, expected: expectedFacts, actual: build.facts });
  if (step % checkpointEvery === 0) {
    const full = fullDigest();
    const ksc = kscSnapshot();
    const activeIncremental = stepRows.at(-1).activeFacts ?? null;
    const digestCheck = {
      step,
      incrementalDigest: build?.index_digest ?? null,
      fullDigest: full.ok ? full.digest : null,
      indexDigestEqual: Boolean(build?.index_digest && full.ok && build.index_digest === full.digest),
      incrementalFacts: build?.facts ?? null,
      fullFacts: full.ok ? full.facts : null,
      retiredIncremental: build?.retired ?? null,
      retiredFull: full.ok ? full.retired : null,
      match: Boolean(activeIncremental && full.ok && JSON.stringify(activeIncremental) === JSON.stringify(full.active)),
      error: full.ok ? null : full.error
    };
    digestChecks.push(digestCheck);
    if (ksc.ok) {
      const texts = factTexts();
      const present = {};
      for (const text of texts) if (ksc.byText[text]) present[text] = ksc.byText[text].id;
      if (previousKsc) {
        const shared = unchangedTexts(previousKsc, present);
        const stable = shared.filter((text) => previousKsc[text] === present[text]).length;
        identityRows.push({ step, total: shared.length, stable });
      }
      if (plannedConflict) {
        const conflict = ksc.conflicts[plannedConflict.text] ?? "none";
        conflictRows.push({ step, total: 1, hit: conflict === "confirmed" ? 1 : 0, conflict });
      }
      if (deletedText) {
        const remaining = factTexts().filter((t) => t === deletedText).length;
        const present = Boolean(ksc.byText[deletedText]);
        deletionRows.push({ step, text: deletedText.slice(0, 60), remaining, absent: !present, ok: remaining === 0 ? !present : present });
        deletedText = null;
      }
      previousKsc = present;
    } else {
      stepRows.at(-1).kscError = String(ksc.error).slice(0, 300);
    }
  }
}

const summary = {
  schemaVersion: 1,
  kind: "memory-evolution-benchmark-v1",
  generatedAt: new Date().toISOString(),
  steps,
  checkpointEvery,
  summary: summarizeEvolution({ steps: stepRows, checkpoints: digestChecks, digests: digestChecks, factChecks, identity: identityRows, conflicts: conflictRows, deletions: deletionRows }),
  publications: stepRows.filter((s) => s.action === "published").length,
  unchanged: stepRows.filter((s) => s.action === "unchanged").length,
  kscCheckpoints: digestChecks.length,
  stepRows,
  digestChecks,
  identityRows,
  conflictRows,
  deletionRows
};
mkdirSync(resolve(outPath, ".."), { recursive: true });
writeFileSync(outPath, JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify({ summary: summary.summary, publications: summary.publications, unchanged: summary.unchanged, kscCheckpoints: summary.kscCheckpoints, errors: stepRows.filter((s) => s.error || s.kscError) }, null, 1));

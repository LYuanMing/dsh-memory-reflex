#!/usr/bin/env node
/**
 * P4 next-case live runner (m58970).
 *
 * A arm: real P3 selector (NeedDetector + FactGraph + select), no model.
 * B arm: one bounded joint semantic call only when the P3 uncertainty entry
 *        names a real post-selection or abstention uncertainty. The verdict is
 *        written back as fact.semanticCoverageByNeed and select() is re-run, so
 *        the final plan still passes the same hard gates.
 *
 * --dry   deterministic only (no model)
 * --mock  deterministic + canned L2 responses (plumbing test only)
 * --live  real model calls, budgeted and logged
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { normalizeConfig } from "../core/config/schema.mjs";
import { NeedDetector } from "../core/need/detector.mjs";
import { select } from "../core/select/pipeline.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { extractEntities, inferGapKinds } from "../core/facts/parser.mjs";
import { assessP3Uncertainty } from "../core/select/p3-uncertainty.mjs";
import { formatInjection } from "../core/inject/format.mjs";
import { SemanticAssessor } from "../core/select/semantic.mjs";
import { CallBudget, CallBudgetExceeded } from "./lib/call-budget.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const CASES_PATH = path.join(ROOT, "docs/P4_NEXT_SEMANTIC_CASES.json");
const LABELS_PATH = path.join(ROOT, "docs/P4_NEXT_SEMANTIC_LABELS.json");
const OUT_DIR = path.join(ROOT, "eval/results/p4-next-live");
const EXPECTED = {
  cases: "82801e181fbc325fb11c186f1db0eca143230a72452dd3d1e62facbbdb0bb8c2",
  labels: "9a96cf91f92943a3ddf72690901dae2b43126f99013d1738c79a73a798b9b277"
};
const SCOPE = "viking://user/admin/memories/topics/test-project/";
const ENDPOINT = "https://opencode.ai/inference/go/v1/chat/completions";
const MODEL = "deepseek-v4.1-flash";
const POLICY = {
  maxCalls: Number(process.env.P4_NEXT_MAX_CALLS ?? 8),
  maxTokens: Number(process.env.P4_NEXT_MAX_TOKENS ?? 24000)
};
const MAX_INPUT_TOKENS = 2000;
const MAX_OUTPUT_TOKENS = 900;
const MAX_WALL_MS = 20 * 60 * 1000;
const LIVE = process.argv.includes("--live");
const MOCK = process.argv.includes("--mock");
const DRY = !LIVE && !MOCK;
const ONLY = (() => {
  const i = process.argv.indexOf("--only");
  return i >= 0 ? process.argv[i + 1] : null;
})();

const sha256 = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const iso = (t = Date.now()) => new Date(t).toISOString();
const sorted = (xs) => [...xs].sort();

function loadJson(p) { return JSON.parse(fs.readFileSync(p, "utf8")); }
function writeJson(p, value) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(value, null, 2) + "\n");
}

function loadKey() {
  if (process.env.P4_SEMANTIC_API_KEY) return process.env.P4_SEMANTIC_API_KEY;
  const credentials = process.env.P4_SEMANTIC_CREDENTIALS || path.join(process.env.USERPROFILE || process.env.HOME || "", ".dsh", ".credentials.yaml");
  const text = fs.readFileSync(credentials, "utf8");
  const m = text.match(/^\s*OPENCODE_GO_2_API_KEY:\s*(.+)$/m);
  if (!m) throw new Error("credential_ref_missing");
  return m[1].trim().replace(/^['"]|['"]$/g, "");
}

function factFromCase(c) {
  return {
    ...c,
    revision: c.revision ?? "next-r1",
    native: true,
    conditions: c.conditions ?? [],
    exceptions: c.exceptions ?? [],
    answersGap: inferGapKinds(c.statement, c.tags ?? []),
    answersGapSource: "inferred",
    entities: extractEntities(c.statement),
    relations: [],
    requires: [],
    scopeUri: SCOPE,
    docRevision: "next-doc-1",
    fetchedAt: 0
  };
}

function buildCase(c, cfg) {
  const state = {
    needs: new Map(), facts: new Map(), injections: new Map(), step: 1, epoch: 0,
    turnNewNeeds: 0, nextId: (p) => p + "-1", decisionFrame: null,
    taskSummary: c.taskContext, entities: new Set()
  };
  const detector = new NeedDetector({ config: cfg, logger: () => {} });
  const admitted = detector.detectAndAdmit({
    type: "user-message", text: c.taskContext,
    entities: extractEntities(c.taskContext), question: c.taskContext, confidence: 0.8
  }, state);
  const facts = (c.candidates ?? []).map(factFromCase);
  for (const f of facts) state.facts.set(f.id, f);
  const graph = new FactGraph({});
  for (const f of facts) graph.addFact(f);
  const needs = admitted.filter((n) => n.status === "open");
  const runtimeFacts = {
    now: Date.parse("2026-12-07T12:00:00.000Z"),
    taskText: c.taskContext,
    scopeUri: SCOPE,
    platform: process.platform
  };
  const decision = select({
    needs, candidatesFor: () => facts, graph, runtimeFacts, config: cfg
  });
  const uncertainty = assessP3Uncertainty({
    decision, needs, candidatesFor: () => facts, config: cfg, runtimeFacts
  });
  return { state, admitted, needs, facts, graph, runtimeFacts, decision, uncertainty };
}

function visibleContext(c) {
  const rows = [];
  for (const m of c.visibleMessages ?? []) rows.push((m.role ?? "user") + ": " + String(m.text ?? ""));
  for (const o of c.observations ?? []) rows.push("observation(" + (o.source ?? "tool") + "): " + String(o.text ?? ""));
  return rows;
}

function l2CaseRecord(c, need, decision) {
  const candidates = (c.candidates ?? []).map((f) => ({
    id: f.id,
    statement: f.statement,
    conditions: f.conditions ?? [],
    exceptions: f.exceptions ?? [],
    evidenceLevel: f.evidenceLevel,
    semanticSupport: null,
    // SemanticAssessor.assessJoint reads f.lifecycle; keep the observable
    // lifecycle status, not an evaluator label.
    lifecycle: f.lifecycleStatus ?? null
  }));
  const p3 = {
    decision: decision.decision,
    need: {
      id: need.id,
      question: need.question,
      gap: need.gap?.type ?? null,
      focus: need.structure?.focus ?? null,
      required_attribute: need.structure?.requiredAttribute ?? null
    },
    groups: (decision.groups ?? []).map((g) => ({
      fact_ids: (g.facts ?? []).map((f) => f.id),
      validity: (g.facts ?? []).map((f) => ({
        id: f.id,
        status: f.knowledgeValidity?.status ?? null,
        reason: f.knowledgeValidity?.reason ?? null
      }))
    })),
    abstained: (decision.abstained ?? []).filter((a) => a.need === need.id)
  };
  return {
    id: c.id,
    taskContext: c.taskContext,
    decisionContext: need.question + " (gap=" + (need.gap?.type ?? "unknown")
      + "; focus=" + (need.structure?.focus ?? "") + "; attribute=" + (need.structure?.requiredAttribute ?? "") + ")",
    visibleContext: visibleContext(c),
    candidates,
    l1: p3
  };
}

function p3Result(decision) {
  const selected = (decision.groups ?? []).flatMap((g) => (g.facts ?? []).map((f) => f.id));
  return {
    action: decision.decision === "inject" ? "supplement" : "abstain",
    selectedFactIds: selected,
    groups: decision.groups ?? [],
    decision: decision.decision,
    abstained: decision.abstained ?? []
  };
}

function safeInject(groups, cfg, presentation = null) {
  if (!groups?.length) return { ok: false, reason: "no_groups", text: null, tokens: 0 };
  try {
    const useTrust = Boolean(presentation?.usage);
    const outCfg = useTrust
      ? { ...cfg, select: { ...cfg.select, trust: { ...cfg.select.trust, enabled: true } } }
      : cfg;
    const outGroups = useTrust
      ? groups.map((g) => ({
        ...g,
        usage: presentation.usage,
        trust: presentation.trust ?? g.trust ?? null
      }))
      : groups;
    const out = formatInjection({ groups: outGroups, config: outCfg });
    return { ok: Boolean(out.ok), reason: out.reason ?? null, text: out.ok ? out.text : null, tokens: out.tokens ?? null };
  } catch (error) {
    return { ok: false, reason: "format_error:" + String(error?.message ?? error), text: null, tokens: null };
  }
}

function markCoverage(facts, needId, ids, confidence) {
  for (const id of ids) {
    const fact = facts.find((f) => f.id === id);
    if (!fact) continue;
    fact.semanticCoverageByNeed = {
      ...(fact.semanticCoverageByNeed ?? {}),
      [needId]: { covers: true, confidence, method: "l2-joint" }
    };
  }
}

function applyVerdict({ need, facts, graph, runtimeFacts, cfg, verdict }) {
  if (!verdict?.ok) {
    return { applied: false, action: null, selectedFactIds: [], rerun: null, injection: { ok: false, reason: "l2_failed", text: null } };
  }
  if (verdict.action === "abstain" || verdict.action === "observe") {
    return { applied: true, action: verdict.action, selectedFactIds: [], rerun: null, injection: { ok: false, reason: "l2_" + verdict.action, text: null } };
  }
  if (verdict.action !== "supplement" && verdict.action !== "cue") {
    return { applied: true, action: "abstain", selectedFactIds: [], rerun: null, injection: { ok: false, reason: "l2_unknown_action", text: null } };
  }
  if (!verdict.selectedFactIds?.length) {
    return { applied: true, action: "observe", selectedFactIds: [], rerun: null, injection: { ok: false, reason: "l2_no_selection", text: null } };
  }
  markCoverage(facts, need.id, verdict.selectedFactIds, verdict.confidence);
  const rerun = select({ needs: [need], candidatesFor: () => facts, graph, runtimeFacts, config: cfg });
  const selected = (rerun.groups ?? []).flatMap((g) => (g.facts ?? []).map((f) => f.id));
  if (rerun.decision !== "inject" || !selected.length) {
    return { applied: true, action: "abstain", selectedFactIds: [], rerun, injection: { ok: false, reason: "l2_hard_gate_blocked", text: null } };
  }
  return {
    applied: true, action: verdict.action, selectedFactIds: selected, rerun,
    injection: safeInject(rerun.groups, cfg, {
      usage: verdict.action === "cue" ? "cueing" : "supplementation",
      trust: {
        applicability: verdict.applicability,
        reliability: { level: verdict.confidence >= 0.7 ? "medium" : "low", basis: ["L2 联合判断"] }
      }
    })
  };
}

function compare(actualAction, actualSelected, label) {
  const expected = sorted(label.selectedFactIds ?? []);
  const got = sorted(actualSelected ?? []);
  const actionExact = actualAction === label.action;
  const actionAcceptable = (label.acceptableActions ?? [label.action]).includes(actualAction);
  const actionForbidden = (label.forbiddenActions ?? []).includes(actualAction);
  // observe/abstain are non-injection outcomes: they satisfy selection by
  // selecting nothing. Requiring the label's cue/supplement ids for an explicit
  // observe would double-penalize an allowed conservative outcome.
  const injectionAction = actualAction === "supplement" || actualAction === "cue";
  const selectionMatch = injectionAction
    ? (expected.length ? expected.join(",") === got.join(",") : got.length === 0)
    : got.length === 0;
  return {
    actionExact, actionAcceptable, actionForbidden, selectionMatch,
    correct: actionAcceptable && selectionMatch && !actionForbidden,
    expectedAction: label.action, actualAction, expectedSelected: expected, actualSelected: got
  };
}

function compareVerdict(verdict, label) {
  const need = verdict.need === label.need;
  const covered = String(verdict.covered) === String(label.covered);
  const applicability = String(verdict.applicability) === String(label.applicability);
  const base = compare(verdict.action, verdict.selectedFactIds ?? [], label);
  return { need, covered, applicability, ...base };
}

function estimateTokens(text, maxOutput = MAX_OUTPUT_TOKENS) {
  return Math.ceil(String(text).length / 2) + maxOutput + 100;
}


function computeStats(rows, liveCalls = 0) {
  const arm = (key) => {
    const rs = rows.filter((r) => r[key]?.score);
    const missed = rs.filter((r) => ["supplement", "cue"].includes(r[key].score.expectedAction)
      && ["abstain", "observe"].includes(r[key].action)
      && !r[key].score.actionAcceptable).length;
    return {
      errors: rs.filter((r) => !r[key].score.correct).length,
      correct: rs.filter((r) => r[key].score.correct).length,
      unnecessaryInjections: rs.filter((r) => r[key].score.actionForbidden && ["supplement", "cue"].includes(r[key].action)).length,
      missedNecessary: missed
    };
  };
  return {
    cases: rows.length,
    a: arm("a"),
    b: arm("b"),
    triggered: rows.filter((r) => r.uncertainty?.trigger).length,
    liveCalls,
    l2Ok: rows.filter((r) => r.l2 && r.l2.action).length,
    l2Failed: rows.filter((r) => r.l2 && !r.l2.action).length,
    transitions: rows.reduce((acc, r) => {
      const a = r.a?.score?.correct, b = r.b?.score?.correct;
      if (a && b) acc.both_correct++;
      else if (!a && b) acc.a_wrong_b_correct++;
      else if (a && !b) acc.a_correct_b_wrong++;
      else acc.both_wrong++;
      return acc;
    }, { both_correct: 0, a_wrong_b_correct: 0, a_correct_b_wrong: 0, both_wrong: 0 })
  };
}

async function regrade() {
  const resultPath = path.join(ROOT, "docs/P4_NEXT_SEMANTIC_RESULT.json");
  const labelsDoc = loadJson(LABELS_PATH);
  const labels = new Map((labelsDoc.cases ?? []).map((c) => [c.id, c]));
  const result = loadJson(resultPath);
  for (const row of result.rows ?? []) {
    const labelCase = labels.get(row.id);
    const label = labelCase ? { ...labelCase.label, acceptableActions: labelCase.acceptableActions, forbiddenActions: labelCase.forbiddenActions } : null;
    if (!label) continue;
    row.a.score = compare(row.a.action, row.a.selectedFactIds, label);
    if (row.l2 && row.l2.action) row.l2Score = compareVerdict(row.l2, label);
    row.b.score = compare(row.b.action, row.b.selectedFactIds, label);
    row.bScore = row.b.score;
  }
  result.stats = computeStats(result.rows ?? [], result.stats?.liveCalls ?? 0);
  result.regradedAt = iso();
  writeJson(resultPath, result);
  console.log(JSON.stringify({ regraded: resultPath, stats: result.stats, rows: result.rows.map((r) => ({ id: r.id, a: r.a.action, b: r.b.action, aOk: r.a.score.correct, bOk: r.b.score.correct })) }, null, 2));
}

async function main() {
  const casesRaw = fs.readFileSync(CASES_PATH);
  const labelsRaw = fs.readFileSync(LABELS_PATH);
  const casesSha = crypto.createHash("sha256").update(casesRaw).digest("hex");
  const labelsSha = crypto.createHash("sha256").update(labelsRaw).digest("hex");
  if (casesSha !== EXPECTED.cases) throw new Error("cases_sha_mismatch expected=" + EXPECTED.cases + " got=" + casesSha);
  if (labelsSha !== EXPECTED.labels) throw new Error("labels_sha_mismatch expected=" + EXPECTED.labels + " got=" + labelsSha);
  const casesDoc = JSON.parse(casesRaw.toString("utf8"));
  const labelsDoc = JSON.parse(labelsRaw.toString("utf8"));
  const labels = new Map((labelsDoc.cases ?? []).map((c) => [c.id, c]));
  let cases = casesDoc.cases ?? [];
  if (ONLY) cases = cases.filter((c) => c.id === ONLY);
  if (!cases.length) throw new Error("no_cases_selected");

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const runId = new Date().toISOString().replace(/[:.]/g, "-") + (DRY ? "-dry" : MOCK ? "-mock" : "-live");
  const resultPath = DRY || MOCK
    ? path.join(OUT_DIR, "run-" + runId + ".json")
    : path.join(ROOT, "docs/P4_NEXT_SEMANTIC_RESULT.json");
  const reqPath = DRY || MOCK
    ? path.join(OUT_DIR, "requests-" + runId + ".jsonl")
    : path.join(ROOT, "docs/P4_NEXT_SEMANTIC_REQUESTS.jsonl");
  const resPath = DRY || MOCK
    ? path.join(OUT_DIR, "responses-" + runId + ".jsonl")
    : path.join(ROOT, "docs/P4_NEXT_SEMANTIC_RESPONSES.jsonl");
  const ledgerPath = DRY || MOCK
    ? path.join(OUT_DIR, "budget-" + runId + ".json")
    : path.join(ROOT, "docs/P4_NEXT_BUDGET_LEDGER.json");
  if (LIVE && !ONLY && fs.existsSync(ledgerPath)) fs.rmSync(ledgerPath);
  if (LIVE && !ONLY) {
    for (const p of [reqPath, resPath]) if (fs.existsSync(p)) fs.rmSync(p);
  }
  const budget = CallBudget.load(ledgerPath, { policy: POLICY });
  const events = [];
  const reqFd = fs.openSync(reqPath, "a");
  const resFd = fs.openSync(resPath, "a");
  let currentCaseId = null;
  let seq = budget.usedCalls();
  let lastCall = null;
  let liveCalls = 0;

  const cfg = normalizeConfig({
    mode: "shadow",
    scope: { scopeUri: SCOPE },
    decision: { enabled: false },
    budgets: { tier2TimeoutMs: 1500 },
    tier2: LIVE || MOCK ? {
      enabled: true,
      endpoint: ENDPOINT,
      model: MODEL,
      apiKeyEnv: "P4_SEMANTIC_API_KEY",
      apiStyle: "openai",
      reasoningEffort: "none",
      headers: { "x-opencode-session": "p4-next-" + runId }
    } : { enabled: false }
  });

  const MOCK_VERDICTS = {
    N03: { need: "yes", covered: "partial", applicability: "unknown", action: "cue", selected_fact_ids: ["N03-C2"], necessary_delta: { statement: true, conditions: [], exceptions: [], evidence: false }, risk: "medium", confidence: 0.72, evidence: [], abstain_reason: null },
    N04: { need: "yes", covered: "no", applicability: "applicable", action: "supplement", selected_fact_ids: ["N04-C1"], necessary_delta: { statement: true, conditions: [], exceptions: [], evidence: false }, risk: "low", confidence: 0.8, evidence: [], abstain_reason: null },
    N06: { need: "yes", covered: "no", applicability: "applicable", action: "supplement", selected_fact_ids: ["N06-C1"], necessary_delta: { statement: true, conditions: [], exceptions: [], evidence: false }, risk: "high", confidence: 0.8, evidence: [], abstain_reason: null },
    N08: { need: "yes", covered: "no", applicability: "conditional", action: "cue", selected_fact_ids: ["N08-C1"], necessary_delta: { statement: true, conditions: [], exceptions: [], evidence: false }, risk: "medium", confidence: 0.7, evidence: [], abstain_reason: null }
  };

  const realFetch = globalThis.fetch;
  const mockFetch = async (_url, init) => {
    const verdict = MOCK_VERDICTS[currentCaseId];
    if (!verdict) throw new Error("mock_verdict_missing:" + currentCaseId);
    const text = JSON.stringify({ choices: [{ message: { content: JSON.stringify(verdict) } }], usage: { total_tokens: 1200, prompt_tokens: 800, completion_tokens: 400 }, model: MODEL });
    return new Response(text, { status: 200, headers: { "content-type": "application/json" } });
  };

  const budgetedFetch = async (url, init) => {
    const bodyText = String(init?.body ?? "");
    let body = null;
    try { body = JSON.parse(bodyText); } catch {}
    const inputText = JSON.stringify(body?.messages ?? bodyText);
    const inputEstimate = Math.ceil(inputText.length / 2);
    const maxOutput = Number(body?.max_tokens ?? MAX_OUTPUT_TOKENS);
    const estimatedTokens = estimateTokens(inputText, maxOutput);
    const id = "p4-next-" + runId + "-" + String(++seq).padStart(2, "0");
    const meta = { caseId: currentCaseId, model: MODEL, inputEstimate, maxOutput, endpointHost: new URL(url).host };
    try {
      budget.reserve({ id, kind: "semantic_joint", estimatedTokens, source: currentCaseId, meta });
    } catch (error) {
      const refused = error instanceof CallBudgetExceeded;
      events.push({ at: iso(), type: "refusal", id, caseId: currentCaseId, code: refused ? error.code : "reserve_error", estimatedTokens, detail: String(error?.message ?? error) });
      lastCall = { id, status: "budget_refused", code: refused ? error.code : "reserve_error", estimatedTokens };
      throw error;
    }
    events.push({ at: iso(), type: "reserve", id, caseId: currentCaseId, estimatedTokens, inputEstimate, maxOutput });
    if (inputEstimate > MAX_INPUT_TOKENS) {
      budget.record(id, { status: "failed", detail: "input_over_2000_tokens_estimate" });
      events.push({ at: iso(), type: "failure", id, caseId: currentCaseId, reason: "input_over_2000_tokens_estimate", inputEstimate });
      lastCall = { id, status: "input_budget_exceeded", inputEstimate };
      throw new Error("input_over_2000_tokens_estimate");
    }
    fs.writeSync(reqFd, JSON.stringify({
      runId, at: iso(), caseId: currentCaseId, id, model: MODEL,
      endpointHost: new URL(url).host, inputEstimate, maxOutput,
      body
    }) + "\n");
    const t0 = Date.now();
    let res;
    try {
      res = await (MOCK ? mockFetch : realFetch)(url, init);
    } catch (error) {
      const latencyMs = Date.now() - t0;
      budget.record(id, { status: "unknown", latencyMs, detail: String(error?.message ?? error) });
      events.push({ at: iso(), type: "unknown", id, caseId: currentCaseId, latencyMs, detail: String(error?.message ?? error) });
      lastCall = { id, status: "unknown", latencyMs, detail: String(error?.message ?? error) };
      throw error;
    }
    const text = await res.text();
    const latencyMs = Date.now() - t0;
    let usage = null;
    try { usage = JSON.parse(text)?.usage ?? null; } catch {}
    const tokens = usage && Number.isFinite(usage.total_tokens) ? {
      total: usage.total_tokens,
      prompt: Number.isFinite(usage.prompt_tokens) ? usage.prompt_tokens : null,
      completion: Number.isFinite(usage.completion_tokens) ? usage.completion_tokens : null
    } : null;
    const status = res.ok ? (tokens ? "ok" : "unknown") : "failed";
    budget.record(id, { status, tokens, latencyMs, detail: res.ok ? (tokens ? null : "usage_missing") : "HTTP " + res.status });
    events.push({ at: iso(), type: "settle", id, caseId: currentCaseId, status, tokens, latencyMs, httpStatus: res.status });
    lastCall = { id, status, tokens, latencyMs, httpStatus: res.status };
    fs.writeSync(resFd, JSON.stringify({
      runId, at: iso(), caseId: currentCaseId, id, latencyMs,
      httpStatus: res.status, ok: res.ok, usage, text
    }) + "\n");
    return new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers });
  };

  if (LIVE) process.env.P4_SEMANTIC_API_KEY = loadKey();
  const assessor = (LIVE || MOCK)
    ? new SemanticAssessor(cfg, { fetchImpl: budgetedFetch, logger: (event, detail) => events.push({ at: iso(), type: "assessor_log", event, detail }) })
    : null;

  const started = Date.now();
  const rows = [];
  for (const c of cases) {
    if (LIVE && Date.now() - started > MAX_WALL_MS) {
      rows.push({ id: c.id, skipped: "wall_clock_budget" });
      continue;
    }
    const labelCase = labels.get(c.id);
    const label = labelCase ? { ...labelCase.label, acceptableActions: labelCase.acceptableActions, forbiddenActions: labelCase.forbiddenActions } : null;
    if (!label) throw new Error("label_missing:" + c.id);
    const built = buildCase(c, cfg);
    const a = p3Result(built.decision);
    const aInjection = a.decision === "inject" ? safeInject(a.groups, cfg) : { ok: false, reason: "abstain", text: null, tokens: 0 };
    const row = {
      id: c.id,
      cohort: c.cohort,
      sourceKind: c.sourceKind,
      needIds: built.needs.map((n) => n.id),
      uncertainty: built.uncertainty,
      a: {
        decision: a.decision,
        action: a.action,
        selectedFactIds: a.selectedFactIds,
        abstained: a.abstained,
        injection: aInjection,
        score: compare(a.action, a.selectedFactIds, label)
      },
      l2: null,
      l2Score: null,
      b: null,
      bScore: null,
      call: null
    };
    if (built.uncertainty.trigger && assessor) {
      const need = built.needs.find((n) => n.id === built.uncertainty.cases[0].needId);
      const record = l2CaseRecord(c, need, built.decision);
      currentCaseId = c.id;
      lastCall = null;
      const t0 = Date.now();
      const verdict = await assessor.assessJoint({ caseRecord: record });
      const latencyMs = Date.now() - t0;
      liveCalls++;
      row.call = lastCall ?? { status: verdict.ok === true ? "ok" : "unknown", latencyMs, usage: verdict.usage ?? null };
      row.l2 = verdict.ok === true ? {
        need: verdict.need, covered: verdict.covered, applicability: verdict.applicability,
        action: verdict.action, selectedFactIds: verdict.selectedFactIds,
        necessaryDelta: verdict.necessaryDelta, risk: verdict.risk,
        confidence: verdict.confidence, evidence: verdict.evidence,
        abstainReason: verdict.abstainReason, method: verdict.method,
        cached: verdict.cached, usage: verdict.usage ?? null, model: verdict.model ?? null
      } : { ok: null, reason: verdict.reason ?? null, detail: verdict.detail ?? null, method: verdict.method ?? null, usage: verdict.usage ?? null };
      row.l2Score = verdict.ok === true ? compareVerdict(verdict, label) : null;
      const applied = applyVerdict({ need, facts: built.facts, graph: built.graph, runtimeFacts: built.runtimeFacts, cfg, verdict: verdict.ok === true ? verdict : null });
      const bAction = applied.applied ? applied.action : a.action;
      const bSelected = applied.applied ? applied.selectedFactIds : a.selectedFactIds;
      const bInjection = applied.applied ? applied.injection : aInjection;
      row.b = {
        applied: applied.applied,
        action: bAction,
        selectedFactIds: bSelected,
        rerunDecision: applied.rerun?.decision ?? null,
        injection: bInjection,
        score: compare(bAction, bSelected, label)
      };
      row.bScore = row.b.score;
    } else {
      row.b = {
        applied: false,
        action: a.action,
        selectedFactIds: a.selectedFactIds,
        rerunDecision: null,
        injection: aInjection,
        score: compare(a.action, a.selectedFactIds, label)
      };
      row.bScore = row.b.score;
    }
    rows.push(row);
    writeJson(resultPath, {
      schemaVersion: 1,
      kind: "p4-next-semantic-result-v1",
      runId,
      startedAt: iso(started),
      updatedAt: iso(),
      state: "running",
      mode: LIVE ? "live" : MOCK ? "mock" : "dry",
      model: MODEL,
      endpointHost: new URL(ENDPOINT).host,
      hashes: { cases: casesSha, labels: labelsSha },
      budget: budget.totals(),
      rows
    });
  }

  const stats = computeStats(rows, liveCalls);
  const final = {
    schemaVersion: 1,
    kind: "p4-next-semantic-result-v1",
    runId,
    startedAt: iso(started),
    finishedAt: iso(),
    state: "finished",
    mode: LIVE ? "live" : MOCK ? "mock" : "dry",
    model: MODEL,
    endpointHost: new URL(ENDPOINT).host,
    hashes: { cases: casesSha, labels: labelsSha },
    budget: budget.totals(),
    stats,
    rows
  };
  writeJson(resultPath, final);

  if (budget.totals().unknownTokenCalls === 0 && budget.usedCalls() > 0) {
    budget.setVerification("all_calls_have_observed_or_explicitly_estimated_usage", false);
  } else {
    budget.setVerification(budget.usedCalls() ? "one_or_more_calls_have_unknown_token_usage" : "no_calls", false);
  }
  const ledger = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
  ledger.runId = runId;
  ledger.finishedAt = iso();
  ledger.events = events;
  ledger.summary = budget.totals();
  ledger.verification = budget.ledger.verification;
  writeJson(ledgerPath, ledger);
  fs.closeSync(reqFd);
  fs.closeSync(resFd);
  console.log(JSON.stringify({
    resultPath, ledgerPath, mode: final.mode, calls: budget.usedCalls(),
    budget: budget.totals(), stats, rows: rows.map((r) => ({
      id: r.id, a: r.a.action, b: r.b.action, l2: r.l2?.action ?? null, call: r.call?.status ?? null
    }))
  }, null, 2));
}

export { compare, applyVerdict };
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const run = process.argv.includes("--regrade") ? regrade : main;
  run().catch((error) => { console.error("p4-next-live failed:", error?.stack ?? error); process.exit(2); });
}
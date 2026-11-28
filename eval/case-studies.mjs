import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseSessionFile } from "./lib/session-log.mjs";
import { normalizeConfig } from "../core/config/schema.mjs";
import { NeedDetector } from "../core/need/detector.mjs";
import { buildQuery } from "../core/need/query.mjs";
import { extractEntities, parseTopicsDocument } from "../core/facts/parser.mjs";
import { FactGraph } from "../core/graph/index.mjs";
import { select } from "../core/select/pipeline.mjs";
import { OpenVikingClient } from "../core/retrieval/client.mjs";
import { isWithinScope } from "../core/security/scope.mjs";
import { bigramContainment } from "../core/util/text.mjs";
import { sha1 } from "../core/util/hash.mjs";
import { estimateText } from "../core/tokens/estimate.mjs";

const root = resolve(import.meta.dirname, "..");
const sessionsRoot = process.env.EVAL_SESSIONS_ROOT ?? join(homedir(), ".dsh", "sessions");
const conf = JSON.parse(readFileSync(join(homedir(), ".openviking", "ovcli.conf"), "utf8"));
const cases = [
  { id: "CASE-A", session: "0e24406b-cb8c-466b-90d8-b937717c99ab", project: "openviking", rule: "R1", label: "human question, correct config fact" },
  { id: "CASE-B", session: "9d5b2b78-4fad-4dde-a3df-c1250083e5f9", project: "openviking", rule: "R2", label: "long human brief, constraint need, duplicate fact" },
  { id: "CASE-C", session: "082bf401-9f34-45bf-a0a2-d226e894de3c", project: "openviking", rule: "R1", label: "human question, version fact selected for limitations question" }
];
function findFile(id) {
  const { readdirSync, statSync } = require("node:fs");
  return null;
}
const { readdirSync, statSync } = await import("node:fs");
function locate(id) {
  for (const ws of readdirSync(sessionsRoot)) {
    for (const name of [id, "session-" + id]) {
      try { const f = join(sessionsRoot, ws, name, "session.v4.jsonl.zstd"); if (statSync(f).isFile()) return f; } catch {}
    }
  }
  return null;
}
function contentText(message) {
  if (!Array.isArray(message?.content)) return "";
  return message.content.map((p) => (typeof p?.text === "string" ? p.text : "")).join("\n");
}
function configFor(project) {
  const c = normalizeConfig({ mode: "shadow", scope: { project }, retrieval: { route: "find", maxTopics: 5 }, openviking: { apiKey: conf.api_key, timeoutMs: 15000 }, audit: { dir: "state/eval-audit" } });
  c.scope.scopeUri = "viking://user/admin/memories/topics/" + project + "/";
  return c;
}
const out = [];
for (const spec of cases) {
  const file = locate(spec.session);
  if (!file) { out.push({ ...spec, error: "session not found" }); continue; }
  const parsed = parseSessionFile(file);
  const config = configFor(spec.project);
  const scope = config.scope.scopeUri;
  const detector = new NeedDetector({ config, logger: () => {} });
  const state = { needs: new Map(), facts: new Map(), injections: new Map(), turnNewNeeds: 0, step: 1, turn: 1, epoch: 0, nextId: (p) => p + "-c" + state.needs.size };
  let step = 1, turn = 1, hit = null, hitStimulus = null;
  const timeline = [];
  for (const event of parsed.events) {
    const data = event.data ?? {};
    if (typeof data.step === "number") step = data.step;
    if (typeof data.turn === "number") { if (data.turn !== turn) state.turnNewNeeds = 0; turn = data.turn; }
    state.step = step; state.turn = turn;
    if ((event.type === "user/message" || event.type === "developer/message") && event.surfaceOp === "append" && data.source?.kind === "user") {
      const text = contentText(data);
      if (!text.trim()) continue;
      const stimulus = { type: "user-message", text, entities: extractEntities(text), confidence: 0.7 };
      const admitted = detector.detectAndAdmit(stimulus, state);
      for (const n of admitted) if (!hit && n.ruleId === spec.rule) { hit = { ...n }; hitStimulus = { text, at: event.time, step, turn, class: text.length > 800 ? "long_human" : "human" }; }
      if (!hit) timeline.push({ at: event.time, type: "user/message", step, text: text.slice(0, 200) });
    }
    if (event.type === "tool/call") timeline.push({ at: event.time, type: "tool/call", step, name: data.name, args: String(data.arguments ?? "").slice(0, 160) });
    if (event.type === "tool/result") timeline.push({ at: event.time, type: "tool/result", step, isError: Boolean(data.message?.isError), text: contentText(data.message).slice(0, 200) });
    if (event.type === "assistant/message") timeline.push({ at: event.time, type: "assistant/message", step, text: contentText(data.message).slice(0, 200) });
  }
  if (!hit) { out.push({ ...spec, error: "need not reproduced", timeline: timeline.slice(0, 10) }); continue; }
  const query = buildQuery(hit);
  const client = new OpenVikingClient(config, { redactor: null });
  const payload = await client.find(query, { targetUri: scope, limit: 5, readContent: true, timeoutMs: 15000 });
  const raw = payload?.result?.memories ?? payload?.result?.items ?? [];
  const topics = [];
  const candidates = [];
  const seen = new Set();
  for (const item of raw) {
    const uri = String(item.uri);
    if (!isWithinScope(uri, scope)) continue;
    const text = String(item.content ?? item.abstract ?? "");
    topics.push({ uri, score: item.score ?? null, chars: text.length, head: text.slice(0, 160) });
    const doc = parseTopicsDocument(text, { uri, docRevision: sha1(text), scopeUri: scope });
    for (const f of doc.facts ?? []) { if (seen.has(f.id)) continue; seen.add(f.id); candidates.push(f); }
  }
  const graph = new FactGraph();
  for (const f of candidates) graph.addFact(f);
  const selection = select({ needs: [hit], candidatesFor: () => candidates, graph, runtimeFacts: { platform: process.platform, scopeUri: scope, knownFactIds: new Set() }, config });
  const chosen = selection.groups.flatMap((g) => g.facts);
  const ranked = [...candidates].map((f) => ({ f, relevance: bigramContainment(hit.question, f.statement) })).sort((a, b) => b.relevance - a.relevance).slice(0, 10);
  const after = timeline.filter((t) => t.at >= (hitStimulus.at ?? 0)).slice(0, 8);
  out.push({
    ...spec, sessionFile: file, hit: { id: hit.id, rule: hit.ruleId, kind: hit.kind, gap: hit.gap, blocking: hit.blocking, question: hit.question, entities: hit.entities, source: hit.source }, stimulus: hitStimulus,
    query, topics, candidates: candidates.length, selection: { decision: selection.decision, groups: selection.groups.map((g) => ({ need: g.need.id, facts: g.facts.map((f) => f.id), native: g.facts.map((f) => f.nativeId), tokens: g.score.tokens, v: g.score.v })), abstained: selection.abstained },
    chosen: chosen.map((f) => ({ id: f.id, nativeId: f.nativeId, statement: f.statement, tokens: estimateText(f.statement), answersGap: f.answersGap })),
    topCandidates: ranked.map((r) => ({ id: r.f.id, nativeId: r.f.nativeId, relevance: Number(r.relevance.toFixed(3)), statement: r.f.statement.slice(0, 300) })),
    timeline: timeline.slice(0, 12), after
  });
}
mkdirSync(join(root, "eval", "results"), { recursive: true });
const jsonPath = join(root, "eval", "results", "case-studies.json");
writeFileSync(jsonPath, JSON.stringify(out, null, 2), "utf8");
const lines = ["# Memory Reflex case studies", "", "Generated: " + new Date().toISOString(), ""];
for (const c of out) {
  lines.push("## " + c.id + " — " + c.label, "");
  if (c.error) { lines.push("ERROR: " + c.error, ""); continue; }
  lines.push("- session: " + c.session, "- message class: " + c.stimulus.class, "- step/turn: " + c.stimulus.step + "/" + c.stimulus.turn);
  lines.push("- need: " + c.hit.rule + " · " + c.hit.kind + " · gap " + c.hit.gap.type + " · blocking " + c.hit.blocking, "- entities: " + JSON.stringify(c.hit.entities));
  lines.push("- question (" + c.hit.question.length + " chars): " + c.hit.question.slice(0, 500));
  lines.push("- query: " + c.query, "- topics: " + c.topics.map((t) => t.uri + " (" + t.chars + " chars, score " + t.score + ")").join("; "));
  lines.push("- candidates: " + c.candidates + " · decision: " + c.selection.decision, "- selected:");
  for (const f of c.chosen) lines.push("  - " + f.nativeId + " [" + f.tokens + " tok] " + f.statement);
  lines.push("- top candidates by bigram containment:");
  for (const f of c.topCandidates) lines.push("  - " + f.nativeId + " r=" + f.relevance + ": " + f.statement.replace(/\n/g, " "));
  lines.push("- timeline after stimulus:");
  for (const t of c.after) lines.push("  - " + t.type + " step " + t.step + ": " + (t.text ?? t.args ?? ""));
  lines.push("");
}
const mdPath = join(root, "docs", "evidence", "case-studies.md");
writeFileSync(mdPath, lines.join("\n"), "utf8");
console.log(JSON.stringify({ jsonPath, mdPath, cases: out.map((c) => ({ id: c.id, error: c.error ?? null, decision: c.selection?.decision, chosen: c.chosen?.map((f) => f.nativeId) })) }, null, 2));

import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { normalizeConfig } from "../core/config/schema.mjs";
import { NeedDetector } from "../core/need/detector.mjs";
import { extractEntities } from "../core/facts/parser.mjs";
import { parseSessionFile, pickSessions } from "./lib/session-log.mjs";

const root = resolve(import.meta.dirname, "..");
const sessionsRoot = process.env.EVAL_SESSIONS_ROOT ?? join(homedir(), ".dsh", "sessions");
const PROJECT_MAP = [
  [/sparklink-eval/i, "sparklink-eval"], [/sparklink/i, "sparklink-dev"],
  [/6tisch/i, "6tisch-parallel-join"], [/document-trade|a-share|trade/i, null],
  [/openviking|dsh-memory-reflex|deepseek-harness/i, "openviking"]
];
function projectFor(ws) { for (const [re, p] of PROJECT_MAP) if (re.test(ws)) return p; return null; }
function contentText(m) { return Array.isArray(m?.content) ? m.content.map((p) => (typeof p?.text === "string" ? p.text : "")).join("\n") : ""; }
const TOOL_TRIGGER = /烧录|flash|配置|config|版本|firmware|固件|com\d+|串口/i;
const rows = [];
for (const entry of pickSessions(sessionsRoot, { perWorkspace: 1000 })) {
  const project = projectFor(entry.workspace);
  if (!project) continue;
  let parsed; try { parsed = parseSessionFile(entry.file); } catch { continue; }
  const config = normalizeConfig({ mode: "shadow", scope: { project }, retrieval: { route: "find" }, openviking: { apiKey: "x" }, audit: { dir: "state/eval-audit" } });
  config.scope.scopeUri = "viking://user/admin/memories/topics/" + project + "/";
  const state = { needs: new Map(), facts: new Map(), injections: new Map(), turnNewNeeds: 0, step: 1, turn: 1, epoch: 0, nextId: (p) => p + "-s" + rows.length };
  let step = 1, turn = 1;
  let current = { session: entry.session, project, step, turn, stimuli: [], admitted: 0, rejections: [], startTime: null };
  const detector = new NeedDetector({ config, logger: (k, f) => { if (k === "need_rejected") current.rejections.push(f); } });
  const flush = () => { if (current.stimuli.length) rows.push(current); };
  for (const event of parsed.events) {
    const data = event.data ?? {};
    if (typeof data.step === "number" && data.step !== step) { flush(); step = data.step; current = { session: entry.session, project, step, turn, stimuli: [], admitted: 0, rejections: [], startTime: event.time }; }
    if (typeof data.turn === "number") { if (data.turn !== turn) state.turnNewNeeds = 0; turn = data.turn; current.turn = turn; }
    if (event.type === "step/start") { flush(); step = data.step ?? step; current = { session: entry.session, project, step, turn, stimuli: [], admitted: 0, rejections: [], startTime: event.time }; }
    state.step = step; state.turn = turn;
    if (event.type === "user/message" && event.surfaceOp === "append" && data.source?.kind === "user") {
      const text = contentText(data); if (!text.trim()) continue;
      const cls = text.length > 800 ? "long_human" : (/^\[dsh-|Your final answer is delivered/.test(text) ? "delegated" : "human");
      const stimulus = { type: "user-message", text, entities: extractEntities(text), confidence: 0.7 };
      const admitted = detector.detectAndAdmit(stimulus, state);
      current.admitted += admitted.length;
      current.stimuli.push({ type: "user-message", class: cls, chars: text.length, text: text.slice(0, 500), admitted: admitted.map((n) => ({ rule: n.ruleId, gap: n.gap.type })) });
    }
    if (event.type === "tool/call") {
      const args = typeof data.arguments === "string" ? data.arguments : JSON.stringify(data.arguments ?? {});
      const text = (data.name + " " + args).slice(0, 500);
      if (!TOOL_TRIGGER.test(text)) continue;
      const entities = extractEntities(text);
      const newEntities = entities.filter((e) => !(state.entities ?? []).includes(e));
      const stimulus = { type: "tool-start", text, tool: data.name, entities, repeated: false, confidence: 0.55 };
      const admitted = detector.detectAndAdmit(stimulus, state);
      current.admitted += admitted.length;
      current.stimuli.push({ type: "tool-start", tool: data.name, text: text.slice(0, 300), newEntities, admitted: admitted.map((n) => ({ rule: n.ruleId, gap: n.gap.type })), r5WouldFire: newEntities.length > 0 });
    }
    if (event.type === "tool/result") {
      const msg = data.message ?? {};
      const text = contentText(msg);
      const isError = Boolean(msg.isError);
      const stimulus = { type: "tool-result", text: text.slice(0, 800), tool: null, isError, empty: !text.trim(), entities: extractEntities(text.slice(0, 800)).slice(0, 8), confidence: 0.75 };
      const admitted = detector.detectAndAdmit(stimulus, state);
      current.admitted += admitted.length;
      current.stimuli.push({ type: "tool-result", isError, empty: stimulus.empty, chars: text.length, text: text.slice(0, 400), admitted: admitted.map((n) => ({ rule: n.ruleId, gap: n.gap.type })) });
    }
  }
  flush();
}
const jsonPath = join(root, "eval", "results", "step-inventory.json");
writeFileSync(jsonPath, JSON.stringify(rows), "utf8");
const summary = { steps: rows.length, noAdmission: rows.filter((r) => r.admitted === 0).length, withUser: rows.filter((r) => r.stimuli.some((s) => s.type === "user-message")).length, withError: rows.filter((r) => r.stimuli.some((s) => s.type === "tool-result" && s.isError)).length, r5WouldFire: rows.filter((r) => r.stimuli.some((s) => s.type === "tool-start" && s.r5WouldFire)).length };
console.log(JSON.stringify({ jsonPath, summary }, null, 2));

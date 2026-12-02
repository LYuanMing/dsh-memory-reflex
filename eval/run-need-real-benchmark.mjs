import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { normalizeConfig } from "../core/config/schema.mjs";
import { NeedDetector } from "../core/need/detector.mjs";
import { extractEntities } from "../core/facts/parser.mjs";
import { looksLikeFailure } from "../core/util/text.mjs";
import { pickErrorFocusEntities } from "../core/need/subject.mjs";
import { toolQuestion } from "../core/need/task-frame.mjs";
import { parseSessionFile, pickSessions, stimuliFromEvents } from "./lib/session-log.mjs";
import { extractTaskFrame, isCheckpointMessage, isDelegatedMessage } from "../core/need/task-frame.mjs";
import { isIdentifierLike, isInvestigativeTask, novelEntities } from "../core/need/signals.mjs";
import { labelNeedPoint, summarizeNeedDetection } from "./lib/need-labels.mjs";

const root = resolve(import.meta.dirname, "..");
const sessionsRoot = process.env.EVAL_SESSIONS_ROOT ?? join(homedir(), ".dsh", "sessions");
const idsFile = resolve(root, process.env.EVAL_SESSION_IDS_FILE ?? "eval/session-ids-v9.txt");
const perType = Number(process.env.EVAL_PER_TYPE ?? 30);
const outPath = resolve(root, process.env.EVAL_RESULT_NAME ?? "eval/results/need-real-benchmark-20261201.json");
const only = new Set(readFileSync(idsFile, "utf8").split(/\s+/).filter(Boolean));
const picked = pickSessions(sessionsRoot, { only, minBytes: 1 });

const config = normalizeConfig({
  mode: "shadow",
  scope: { project: "openviking" },
  retrieval: { route: "find", maxTopics: 5 },
  audit: { dir: "state/eval-need-real" }
});
config.scope.scopeUri = "viking://user/admin/memories/topics/openviking/";
config.decision.enabled = false;
config.tier2.enabled = false;
// E1 measures whether a stimulus is recognised as a need. The benchmark does
// not run the injection loop, so needs never become satisfied; leaving the
// production open-need cap in place would turn that missing lifecycle into
// false negatives (observed: three real recovery needs rejected as "cap").
// Admission caps belong to E6/Shadow delivery, not detection.
config.need.maxOpen = 100000;
config.need.needThrottlePerTurn = 100000;

function makeState() {
  let seq = 0;
  return {
    needs: new Map(), facts: new Map(), injections: new Map(), entities: new Set(),
    taskFrame: null, taskSummary: "", turnNewNeeds: 0, step: 1, turn: 0, epoch: 0,
    decisionFrame: null, observations: [], lastObservation: null,
    nextId(prefix) { return prefix + "-real" + (++seq); }
  };
}
const hashKey = (key) => createHash("sha1").update(key).digest("hex");

const parsedSessions = [];
const points = [];
for (const entry of picked) {
  let parsed;
  try { parsed = parseSessionFile(entry.file); } catch { continue; }
  const stimuli = stimuliFromEvents(parsed.events);
  parsedSessions.push({ entry, stimuli });
  for (const [index, stimulus] of stimuli.entries()) {
    if (stimulus.type !== "user-message" && stimulus.type !== "tool-result") continue;
    const key = entry.session + "#" + index;
    points.push({ session: entry.session, index, type: stimulus.type, key, rank: hashKey(key) });
  }
}
const selected = new Set();
for (const type of ["user-message", "tool-result"]) {
  const pool = points.filter((p) => p.type === type).sort((a, b) => a.rank.localeCompare(b.rank));
  for (const p of pool.slice(0, perType)) selected.add(p.key);
}

const rows = [];
for (const { entry, stimuli } of parsedSessions) {
  const state = makeState();
  let lastRejection = null;
  const detector = new NeedDetector({
    config,
    logger: (kind, value) => {
      if (kind === "need_rejected") lastRejection = value.reason ?? "rejected";
      if (process.env.EVAL_DEBUG_SESSION === entry.session) console.error(kind, JSON.stringify(value));
    }
  });
  for (const [index, stimulus] of stimuli.entries()) {
    const key = entry.session + "#" + index;
    const isSelected = selected.has(key);
    state.step = stimulus.step ?? state.step;
    if (state.turn !== stimulus.turn) { state.turn = stimulus.turn; state.turnNewNeeds = 0; }
    let list = [];
    let label = null;
    if (stimulus.type === "user-message") {
      const frame = extractTaskFrame(stimulus.text);
      state.taskFrame = frame;
      state.taskSummary = frame.question;
      const entities = extractEntities(frame.question);
      for (const e of entities) state.entities.add(e);
      const delegated = Boolean(frame.delegated) || isDelegatedMessage(stimulus.text);
      const checkpoint = isCheckpointMessage(stimulus.text);
      lastRejection = null;
      if (!delegated && !checkpoint) {
        list = detector.detectAndAdmit({ type: "user-message", text: frame.question, entities, question: frame.question, taskFrame: frame }, state);
      }
      if (isSelected) {
        label = labelNeedPoint({ type: "user-message", text: frame.question, delegated, checkpoint });
        rows.push({
          session: entry.session, index, type: "user-message", tool: null,
          text: String(frame.question).slice(0, 300), label: label.need, labelReason: label.reason,
          predicted: list.length > 0, suppressed: list.length > 0 ? null : lastRejection,
          needKinds: list.map((n) => ({ kind: n.kind, gap: n.gap?.type ?? null, rule: n.ruleId }))
        });
      }
    } else if (stimulus.type === "tool-result") {
      const failed = stimulus.isError || looksLikeFailure(stimulus.text);
      const known = new Set(state.entities);
      // Mirror core/runtime/app.mjs: identifier-like novel entities only, and
      // never file names, or a successful file dump becomes an R13 knowledge need.
      const newEntities = novelEntities({ text: stimulus.text.slice(0, 1200), known, max: 2 })
        .filter((e) => isIdentifierLike(e))
        .filter((e) => !/\.(mjs|js|cjs|ts|py|json|jsonl|md|txt|ya?ml|ps1|sh|log|csv|html)$/i.test(e));
      const investigative = isInvestigativeTask(state.taskFrame?.question ?? state.taskSummary);
      const delegated = isDelegatedMessage(state.taskFrame?.question ?? "");
      const successNovelty = !failed && !stimulus.repeated && investigative && !delegated && newEntities.length > 0;
      const errorEntities = pickErrorFocusEntities(stimulus.text.slice(0, 800)).filter((e) => isIdentifierLike(e));
      const focusEntities = failed ? (errorEntities.length ? errorEntities : [...known]) : (newEntities.length ? newEntities : errorEntities);
      lastRejection = null;
      const question = toolQuestion({
        taskSummary: state.taskFrame?.question ?? state.taskSummary,
        tool: stimulus.tool, args: stimulus.args ?? "", detail: stimulus.text.slice(0, 200),
        outcome: failed ? "error" : "success"
      });
      list = detector.detectAndAdmit({
        type: "tool-result", text: stimulus.text, tool: stimulus.tool,
        isError: failed, empty: stimulus.empty, repeated: stimulus.repeated,
        entities: [...new Set(focusEntities)], newEntities, successNovelty, investigative, question
      }, state);
      if (isSelected) {
        label = labelNeedPoint({ type: "tool-result", text: stimulus.text, isError: failed, investigative, repeated: stimulus.repeated });
        rows.push({
          session: entry.session, index, type: "tool-result", tool: stimulus.tool,
          text: String(stimulus.text).slice(0, 300), label: label.need, labelReason: label.reason,
          predicted: list.length > 0, suppressed: list.length > 0 ? null : lastRejection,
          needKinds: list.map((n) => ({ kind: n.kind, gap: n.gap?.type ?? null, rule: n.ruleId }))
        });
      }
    }
  }
}

const summary = summarizeNeedDetection(rows);
// A repeated failure of the same mode is deliberately suppressed by the
// product's failure dedupe. Report those separately instead of counting the
// suppression as a detection miss.
const suppressed = rows.filter((r) => r.suppressed).reduce((acc, r) => {
  acc[r.suppressed] = (acc[r.suppressed] ?? 0) + 1;
  return acc;
}, {});
const deduped = rows.filter((r) => r.suppressed === "duplicate_failure");
const adjustedRows = rows.filter((r) => r.suppressed !== "duplicate_failure");
summary.suppressed = suppressed;
summary.dedupeAdjusted = summarizeNeedDetection(adjustedRows);
summary.dedupeAdjusted.excludedDuplicateFailures = deduped.length;
const payload = {
  schemaVersion: 1,
  kind: "need-real-benchmark-v1",
  generatedAt: new Date().toISOString(),
  labelSource: "assistant_curated",
  rubric: "real-need-rubric-v1",
  note: "30 user messages + 30 tool results sampled deterministically from 24 real sessions; labels are rubric-derived, not human-reviewed; detector replayed with production signals and no retrieval",
  sessions: picked.length,
  summary,
  rows
};
mkdirSync(resolve(outPath, ".."), { recursive: true });
writeFileSync(outPath, JSON.stringify(payload, null, 2) + "\n");
console.log(JSON.stringify({ summary: { ...summary, byType: summary.byType }, rows: rows.length, sessions: picked.length }, null, 1));

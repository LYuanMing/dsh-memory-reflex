import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";

// Build a human annotation template from the repaired-state replay. The template
// intentionally omits the detector decision and selected facts so that labels are
// independent of the mechanism under test. It is NOT a human-labelled set until a
// person fills labelSource="human_review" and the judgement fields.
const root = resolve(import.meta.dirname, "..", "..");
const source = process.env.ANNOTATION_SOURCE ?? join(root, "eval", "results", "workload-replay-v9.json");
const outDir = join(root, "eval", "annotation");
mkdirSync(outDir, { recursive: true });
const replay = JSON.parse(readFileSync(source, "utf8"));

function pick(list, n) {
  if (list.length <= n) return list.slice();
  const out = [];
  for (let i = 0; i < n; i++) out.push(list[Math.floor((i * list.length) / n)]);
  return out;
}

const admitted = replay.sessions.flatMap((sess) => sess.results.map((s) => ({
  stratum: "detector_admitted",
  session: sess.session,
  project: s.project,
  stimulus: s.messageClass ? "user-message" : "tool",
  tool: null,
  question: s.question,
  text: null
})));
const silent = (replay.silentSamples ?? []).map((s) => ({
  stratum: "detector_silent",
  session: s.session ?? null,
  project: s.project,
  stimulus: s.type,
  tool: s.tool ?? null,
  question: null,
  text: s.text ?? null,
  suppressed: s.suppressed ?? null
}));
const rows = [...pick(admitted, 30), ...pick(silent, 30)].map((r, i) => ({
  id: "ANN-" + String(i + 1).padStart(3, "0"),
  ...r,
  annotation: {
    needPresent: null,
    expectedNeedKind: null,
    expectedGap: null,
    necessaryFactsHint: null,
    labelSource: "unannotated",
    reviewer: null,
    confidence: null,
    notes: null
  }
}));
const template = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  kind: "human-annotation-template",
  source: "eval/results/workload-replay-v9.json (current-memory counterfactual)",
  warning: "Detector decisions and selected facts are not included in rows. Do not label from the plugin output; read the task text and the agent's next observable step. This file is unlabelled until a human edits annotation.*.",
  fields: {
    needPresent: ["yes", "no", "uncertain", "invalid_sample"],
    expectedNeedKind: ["constraint", "knowledge", "counterevidence", "procedure", "recovery", "none", "uncertain"],
    expectedGap: ["parameter", "condition", "version", "step", "counterexample", "failure_cause", "definition", "none", "uncertain"],
    necessaryFactsHint: "short free text; name the fact or the missing knowledge, not a fact id guessed from the plugin",
    labelSource: ["human_review", "external_llm_review", "assistant_curated", "synthetic_control", "unannotated"],
    confidence: ["high", "medium", "low", "uncertain"]
  },
  counts: { admitted: admitted.length, silent: silent.length, sampledAdmitted: Math.min(30, admitted.length), sampledSilent: Math.min(30, silent.length), total: rows.length },
  rows
};
writeFileSync(join(outDir, "real-workload-20261129.json"), JSON.stringify(template, null, 2), "utf8");
console.log(JSON.stringify({ out: join(outDir, "real-workload-20261129.json"), total: rows.length, admitted: admitted.length, silent: silent.length }));

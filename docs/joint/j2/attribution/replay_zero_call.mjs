import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { select } from "../../../../core/select/pipeline.mjs";
import { createNeed } from "../../../../core/need/model.mjs";
import { normalizeConfig } from "../../../../core/config/schema.mjs";
import { formatInjection } from "../../../../core/inject/format.mjs";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const J2 = path.join(ROOT, "docs/joint/j2");
const RUN = "D:/OpenVikingData/_work/j2-runs/j2-t3-c-1796668823792";
const AUDIT = path.join(RUN, "stage-evidence/stage/audit/decisions.jsonl");
const INDEX = path.join(J2, "semantic_index/fact-index.json");
const DPATCH = "D:/OpenVikingData/_work/j2-e2e/patches/d-real.patch.yml";

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");
const hashFile = (p) => sha256(fs.readFileSync(p));
const readJsonl = (p) => fs.readFileSync(p, "utf8").split(/\r?\n/).filter(Boolean).map(JSON.parse);
const events = readJsonl(AUDIT);
const pre3 = events.find((e) => e.kind === "pre_step_decision" && e.step === 3);
const needEvent = events.find((e) => e.kind === "need_admitted");
const idx = JSON.parse(fs.readFileSync(INDEX, "utf8"));
const facts = idx.facts.map((f) => ({ ...f, fact: f }));
const scopeUri = "viking://user/joint/memories/topics/j2/";
const originalQuestion = pre3.needs[0].question;
const decisionKey = pre3.decisionFrame.decisionKey;

function config({ pool = false, initial = false } = {}) {
  return normalizeConfig({
    mode: "active",
    scope: { scopeUri },
    retrieval: { route: "find", maxTopics: 2, factIndex: { enabled: true, mode: "hybrid", statePath: INDEX, budgetMs: 1500 } },
    activationPool: { enabled: pool },
    initialRecall: { enabled: initial },
    audit: { dir: "D:/OpenVikingData/_work/j2-zero-replay" }
  });
}

function runSelection({ name, need, cfg, candidates = facts }) {
  const result = select({
    needs: [need],
    candidatesFor: () => candidates,
    graph: null,
    runtimeFacts: { now: Date.now(), scopeUri, taskText: pre3.decisionFrame.objective, platform: "win32" },
    config: cfg
  });
  const groups = (result.groups ?? []).map((g) => ({
    id: g.id ?? null,
    facts: (g.facts ?? []).map((f) => f.id ?? f.fact?.id ?? null),
    needIds: g.needIds ?? g.needs ?? []
  }));
  let injection = null;
  if (result.decision === "inject") {
    const formatted = formatInjection({ groups: result.groups, config: cfg, messageId: "msg-zero-call-replay" });
    injection = {
      text: formatted?.text ?? null,
      chars: formatted?.text?.length ?? 0,
      containsFJ2_001: Boolean(formatted?.text?.includes("Status=0")),
      containsCondition: Boolean(formatted?.text?.includes("条件")),
      containsSource: Boolean(formatted?.text?.includes("rfc6550-dao"))
    };
  }
  return {
    name,
    need: {
      id: need.id,
      kind: need.kind,
      gap: need.gap.type,
      question: need.question,
      entities: need.entities,
      blocking: need.blocking,
      structure: need.structure
    },
    config: {
      activationPoolEnabled: cfg.activationPool?.enabled ?? null,
      initialRecallEnabled: cfg.initialRecall?.enabled ?? null,
      mode: cfg.mode,
      scopeUri: cfg.scope?.scopeUri ?? null
    },
    decision: result.decision,
    groups,
    abstained: result.abstained ?? [],
    rejected: result.rejected ?? [],
    selectedOrigins: result.selectedOrigins ?? null,
    injection,
    note: null
  };
}

const original = createNeed({
  id: "need-replay-original",
  kind: "recovery",
  question: originalQuestion,
  entities: ["j2-isolated", "RouteRegistry", "README.md", "dao.py"],
  gap: { type: "failure_cause", description: "read failed; determine why and what next" },
  blocking: true,
  ruleId: "R3",
  step: 2,
  scopeUri,
  structure: { focus: "j2-isolated", requiredAttribute: "RouteRegistry", decisionId: decisionKey }
});
const corrected = createNeed({
  id: "need-replay-corrected",
  kind: "knowledge",
  question: "DAO-ACK 的 Status 取值如何划分？0、1–126、127–255 分别代表什么？",
  entities: ["DAO-ACK", "Status", "RouteRegistry"],
  gap: { type: "parameter", description: "the implementation needs the DAO-ACK status bands" },
  blocking: true,
  ruleId: "manual_repair",
  step: 2,
  scopeUri,
  structure: { focus: "DAO-ACK", requiredAttribute: "Status", decisionId: decisionKey }
});

const a = runSelection({ name: "A_original_runtime_path", need: original, cfg: config() });
a.note = "Original Need reconstructed from the T3-C audit (question is the stored, possibly truncated pre_step string). Original candidates are the final frozen fact index. Expected to reproduce abstain/gap_not_covered.";
const b = runSelection({ name: "B_config_enabled_only", need: original, cfg: config({ pool: true, initial: true }) });
b.note = "Same broken Need, with activationPool.enabled=true and initialRecall.enabled=true. This isolates whether merely enabling the implemented mechanisms changes the post-retrieval selection. Expected to remain abstain because the Need focus/gap is still wrong.";
const c = runSelection({ name: "C_need_focus_repair", need: corrected, cfg: config({ pool: true, initial: true }) });
c.note = "Analyst-corrected Need (not an automatic Need): focus DAO-ACK, requiredAttribute Status, gap parameter. This isolates the post-retrieval selection/formatting path. It must not be presented as an automatic runtime fix.";
const groupForOracle = [{ id: "oracle-FJ2-001", need: corrected, facts: [facts.find((f) => f.id === "FJ2-001")] }];
const oracleFormatted = formatInjection({ groups: groupForOracle, config: config({ pool: true, initial: true }), messageId: "msg-zero-call-oracle" });
const d = {
  name: "D_oracle_availability_control",
  need: { id: corrected.id, kind: corrected.kind, gap: corrected.gap.type, question: corrected.question, entities: corrected.entities, blocking: corrected.blocking, structure: corrected.structure },
  config: { activationPoolEnabled: true, initialRecallEnabled: true, mode: "active", scopeUri },
  decision: "oracle_forced",
  groups: [{ id: "oracle-FJ2-001", facts: ["FJ2-001"] }],
  abstained: [],
  rejected: [],
  injection: {
    text: oracleFormatted?.text ?? null,
    chars: oracleFormatted?.text?.length ?? 0,
    containsFJ2_001: Boolean(oracleFormatted?.text?.includes("Status=0")),
    containsCondition: Boolean(oracleFormatted?.text?.includes("条件")),
    containsSource: Boolean(oracleFormatted?.text?.includes("rfc6550-dao"))
  },
  note: "Oracle availability control: the known-correct fact is forced into the formatter, bypassing selection. It proves only that the injection formatter can carry the fact; it does not prove retrieval or selection would produce it."
};

const out = {
  schema: "j2-zero-call-runtime-replay-v1",
  generatedAt: new Date().toISOString(),
  scope: {
    newRealModelCalls: 0,
    newEmbeddings: 0,
    taskReruns: 0,
    basis: "T3-C audit, frozen fact index, deterministic Reflex select/format"
  },
  source: {
    audit: { path: AUDIT, sha256: hashFile(AUDIT), bytes: fs.statSync(AUDIT).size },
    factIndex: { path: INDEX, sha256: hashFile(INDEX), bytes: fs.statSync(INDEX).size },
    dPatch: { path: DPATCH, sha256: hashFile(DPATCH) },
    originalNeedEvent: { id: needEvent?.id ?? null, ts: needEvent?.ts ?? null, focus: needEvent?.focus ?? null, requiredAttribute: needEvent?.requiredAttribute ?? null, questionChars: needEvent?.questionChars ?? null },
    originalPreStep: { ts: pre3?.ts ?? null, step: pre3?.step ?? null, decision: pre3?.decision ?? null, candidates: pre3?.candidates ?? null, abstained: pre3?.abstained ?? null }
  },
  cases: [a, b, c, d],
  conclusions: {
    originalFailureReproduced: a.decision === "abstain",
    configFlagsAloneDoNotFix: b.decision === "abstain",
    needFocusRepairAllowsInjection: c.decision === "inject" && c.groups.some((g) => g.facts.includes("FJ2-001")),
    formatterCarriesFact: Boolean(d.injection?.containsFJ2_001),
    firstFailureLayer: "Need construction/focus (failure_cause focused on j2-isolated), not retrieval timing",
    secondFailureLayer: "selection gap/entity grounding against the wrong focus",
    thirdFailureLayer: "task contract and tool availability made the agent search for missing README/tests instead of asking a DAO-ACK question",
    canProveTaskSuccess: false,
    why: "Replay fixes the observed request/selection path only. The later model response is fixed/absent, so it cannot establish that knowledge delivery improves task success."
  },
  limitations: [
    "The original Need question is the audit-stored string; the full pre-truncation question and exact entity list were not logged.",
    "The original T3-C pre_step rejected list was empty in the audit; the replay's detailed rejection reasons come from deterministic selection, not the original event.",
    "The corrected Need is an analyst repair, not an automatic Need generated by the runtime. It is labeled C_need_focus_repair and must not be reported as a runtime fix.",
    "The oracle case bypasses selection and retrieval; it is an availability control only.",
    "The frozen fact index is the final index, not a snapshot at the exact 18:40:32.159Z decision. The index hash is recorded; no fact was changed for this replay."
  ]
};

const target = path.join(J2, "J2_ZERO_CALL_RUNTIME_REPLAY.json");
fs.writeFileSync(target, JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify({
  target, bytes: fs.statSync(target).size, sha256: hashFile(target),
  cases: out.cases.map((x) => ({ name: x.name, decision: x.decision, groups: x.groups.map((g) => g.facts), abstained: x.abstained, rejected: x.rejected.map((r) => ({ id: r.id ?? r.factId ?? r.fact?.id, reason: r.reason, detail: r.detail?.reason ?? r.detail })), injectionChars: x.injection?.chars ?? 0, contains: x.injection?.containsFJ2_001 ?? false })),
  conclusions: out.conclusions
}, null, 2));

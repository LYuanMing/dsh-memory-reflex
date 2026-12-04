import test from "node:test";
import assert from "node:assert/strict";
import { buildCoverageReviewRows, coverageRowDigest, selectCoverageReviewRows, renderCoverageReviewForm } from "../../eval/coverage-review-form.mjs";
import { scoreCoverageReview } from "../../eval/score-coverage-review.mjs";
import { backfillDigests } from "../../eval/backfill-coverage-digests.mjs";

const FACT = (id, text = "事实正文 " + id) => ({ id, nativeId: "N" + id, statement: text, sourceUri: "viking://user/admin/memories/topics/test.md", evidenceLevel: "观察", revision: "r1", conditions: ["条件A"], tags: ["观察"], answersGap: ["parameter"] });

function row(id, decision = "abstain", extra = {}) {
  const selected = decision === "inject" ? [{ id: "F" + id, nativeId: "N" + id, statement: "选中事实正文 " + id, sourceUri: "viking://user/admin/memories/topics/a.md", evidenceLevel: "观察", revision: "r1", conditions: ["条件B"], exceptions: ["例外C"], tags: ["观察"], answersGap: ["parameter"], lifecycleStatus: "unknown_not_recorded" }] : [];
  return {
    id,
    candidates: 2,
    candidateSample: [FACT("F" + id)],
    task: { question: "问题 " + id, needKind: "knowledge", gapType: "definition", entities: ["实体"], context: { taskSummary: "任务 " + id, nextDecision: "决策 " + id, recentTools: ["pwsh"], lastError: null, knownFactIds: [] }, knownFacts: [] },
    retrieval: { query: "查询 " + id, route: "find", scope: "viking://user/admin/memories/topics/test/", maxTopics: 5, topicUris: ["viking://user/admin/memories/topics/test/a.md"], error: null },
    review: { checks: [], candidatePool: [FACT("F" + id), FACT("G" + id)] },
    inferred: { decision, selected: selected.map((f) => f.id), selectedFacts: selected, tokens: decision === "inject" ? 40 : 0, reason: { code: decision === "inject" ? "selected_group" : "gap_not_covered" }, gate: { ok: decision === "inject", coveredCount: decision === "inject" ? 1 : 0, rejectedCount: 2, rejectionReasons: { low_relevance: 2 }, covered: [] }, groups: [] },
    strict: { decision, selected: selected.map((f) => f.id), selectedFacts: selected, tokens: decision === "inject" ? 40 : 0, reason: { code: decision === "inject" ? "selected_group" : "gap_not_covered" }, gate: { ok: decision === "inject", coveredCount: decision === "inject" ? 1 : 0, rejectedCount: 2 }, groups: [] },
    tier2: { decision: "unavailable", selected: [], tokens: 0, reason: "no endpoint" },
    disagree: false,
    ...extra
  };
}

function answerFor(item, overrides = {}) {
  const decision = (item.modes?.inferred ?? item.inferred).decision;
  return {
    rowDigest: item.rowDigest ?? coverageRowDigest(item),
    sampleStatus: "valid",
    invalidReason: "",
    questionValid: "yes",
    contextSufficient: "yes",
    decisionAppropriate: "yes",
    factCorrect: decision === "inject" ? "yes" : "not_applicable",
    factsNecessary: decision === "inject" ? "yes" : "not_applicable",
    factsSufficient: decision === "inject" ? "yes" : "not_applicable",
    retrievalMiss: "no",
    selectionMiss: "no",
    temporalValidity: (item.checks ?? []).some((c) => c.code === "temporal_validity") ? "current" : null,
    modeChoice: item.disagree ? "strict" : "same",
    confidence: "high",
    notes: "",
    ...overrides
  };
}

function completeAnswers(rows, count, overrides = {}) {
  const answers = {};
  for (const item of rows.slice(0, count)) answers[item.id] = answerFor(item);
  return { labelSource: "human_review", reviewer: "human-reviewer", answers: { ...answers, ...overrides } };
}

test("coverage review selection keeps disagreements, injections and a fixed abstain sample", () => {
  const rows = [];
  for (let i = 0; i < 30; i++) rows.push(row("A" + i));
  for (let i = 0; i < 6; i++) rows.push(row("I" + i, "inject"));
  rows.push(row("D1", "inject", { disagree: true, strict: { decision: "abstain", selected: [], tokens: 0 } }));
  const selected = selectCoverageReviewRows({ rows }, { target: 15 });
  assert.equal(selected.length, 15);
  assert.ok(selected.some((item) => item.id === "D1"));
  for (let i = 0; i < 6; i++) assert.ok(selected.some((item) => item.id === "I" + i));
  assert.equal(new Set(selected.map((item) => item.id)).size, selected.length);
});

test("builder keeps recorded order, full pool, selected bodies, reasons and the tier2 exclusion", () => {
  const rows = [row("A1"), row("I1", "inject", { disagree: true, strict: { decision: "abstain", selected: [], tokens: 0 } })];
  const built = buildCoverageReviewRows({ rows, review: { ids: ["I1", "A1"] }, samples: 2 }, [], { target: 2 });
  assert.deepEqual(built.rows.map((r) => r.id), ["I1", "A1"]);
  const inject = built.rows[0];
  assert.equal(inject.selectedFacts[0].statement, "选中事实正文 I1");
  assert.equal(inject.candidatePreview.length, 2);
  assert.equal(inject.candidatePoolCount, 2);
  assert.equal(inject.modes.inferred.reason.code, "selected_group");
  assert.equal(inject.tier2.participated, false);
  assert.equal(inject.tier2.label, "未参与对照");
  assert.equal(inject.context.nextDecision, "决策 I1");
});

test("form shows selected facts, eight-candidate preview, reasons and independent miss questions, and hides expectations", () => {
  const built = buildCoverageReviewRows({ rows: [row("I1", "inject", { review: { checks: [{ code: "temporal_validity", prompt: "时效检查" }], candidatePool: [FACT("F1"), FACT("F2")] } })], review: { ids: ["I1"] }, samples: 1 }, [], { target: 1 });
  const html = renderCoverageReviewForm(built.rows, { total: 1 });
  assert.ok(html.includes("选中事实正文 I1"));
  assert.ok(html.includes("候选事实（8 条预览"));
  assert.ok(html.includes("重点 8 条（默认）"));
  assert.ok(html.includes("全部 "));
  assert.ok(html.includes("检索遗漏（独立判断）"));
  assert.ok(html.includes("选择遗漏（独立判断）"));
  assert.ok(html.includes("时效检查"));
  assert.ok(html.includes("Tier2：未参与对照"));
  assert.ok(html.includes("invalid_sample"));
  assert.ok(html.includes("external_llm_review"));
  assert.ok(!html.includes("expectedDecision"));
  assert.ok(!html.includes("expectedFacts"));
  assert.ok(!html.includes("datasetLabel"));
});

test("preview is capped at eight and pins the selected fact", () => {
  const pool = [];
  for (let i = 0; i < 20; i++) pool.push({ id: "P" + i, statement: "候选 " + i });
  const selected = { id: "P15", statement: "被选中的事实", sourceUri: "viking://x", evidenceLevel: "观察" };
  pool[15] = selected;
  const item = row("S1", "inject", { review: { checks: [], candidatePool: pool } });
  item.inferred.selectedFacts = [selected];
  item.inferred.selected = ["P15"];
  const built = buildCoverageReviewRows({ rows: [item], review: { ids: ["S1"] }, samples: 1 }, [], { target: 1 });
  assert.equal(built.rows[0].candidatePreview.length, 8);
  assert.equal(built.rows[0].candidatePreview[0].id, "P15");
  assert.equal(built.rows[0].candidatePoolCount, 20);
  const html = renderCoverageReviewForm(built.rows, { total: 1 });
  assert.ok(html.includes("被选中的事实"));
  assert.ok(html.includes("页面只列 8 条预览"));
  assert.ok(html.includes("candidatePoolCount"));
});

test("zero disagreements require thirty valid samples and a human reviewer", () => {
  const rows = [];
  for (let i = 0; i < 35; i++) rows.push(row("A" + i));
  const raw = { samples: 100, disagreements: 0, rows };
  const sample = { rows };
  const thirty = completeAnswers(rows, 30);
  assert.equal(scoreCoverageReview({ raw, sample, answers: thirty }).gate.status, "reviewed");
  assert.equal(scoreCoverageReview({ raw, sample, answers: thirty }).gate.samples, 100);
  assert.equal(scoreCoverageReview({ raw, sample, answers: completeAnswers(rows, 29) }).gate.status, "pending-review");
  assert.equal(scoreCoverageReview({ raw, sample, answers: { ...thirty, labelSource: "external_llm_review" } }).gate.status, "pending-review");
  assert.equal(scoreCoverageReview({ raw, sample, answers: { ...thirty, labelSource: "assistant_curated" } }).gate.status, "pending-review");
  assert.equal(scoreCoverageReview({ raw, sample, answers: { ...thirty, reviewer: "assistant-self" } }).gate.status, "pending-review");
});

test("uncertain answers count, invalid samples need a reason in the form but are excluded from the gate", () => {
  const rows = [];
  for (let i = 0; i < 31; i++) rows.push(row("A" + i));
  const raw = { samples: 100, disagreements: 0, rows };
  const sample = { rows };
  const uncertain = completeAnswers(rows, 30, { [rows[0].id]: answerFor(rows[0], { decisionAppropriate: "uncertain", retrievalMiss: "uncertain", selectionMiss: "uncertain" }) });
  assert.equal(scoreCoverageReview({ raw, sample, answers: uncertain }).gate.status, "reviewed");
  const invalid = completeAnswers(rows, 31, { [rows[0].id]: { sampleStatus: "invalid_sample", invalidReason: "题干无法判定" } });
  const scored = scoreCoverageReview({ raw, sample, answers: invalid });
  assert.equal(scored.gate.samplesReviewed, 30);
  assert.equal(scored.gate.invalidSamples, 1);
  const incomplete = completeAnswers(rows, 30, { [rows[1].id]: answerFor(rows[1], { questionValid: null }) });
  assert.equal(scoreCoverageReview({ raw, sample, answers: incomplete }).gate.samplesReviewed, 29);
});

test("fewer than ten disagreements require all of them", () => {
  const rows = [row("D1", "inject", { disagree: true, strict: { decision: "abstain", selected: [], tokens: 0 } }), row("D2", "inject", { disagree: true, strict: { decision: "abstain", selected: [], tokens: 0 } })];
  const raw = { samples: 100, disagreements: 2, rows };
  const sample = { rows };
  const both = completeAnswers(rows, 2);
  assert.equal(scoreCoverageReview({ raw, sample, answers: both }).gate.status, "reviewed");
  const one = completeAnswers(rows, 1);
  assert.equal(scoreCoverageReview({ raw, sample, answers: one }).gate.status, "pending-review");
});

test("a review from a different corpus digest is stale", () => {
  const rows = [];
  for (let i = 0; i < 31; i++) rows.push(row("A" + i));
  const raw = { samples: 100, disagreements: 0, rows, retrieval: { corpus: { digest: "corpus-a" } } };
  const answers = completeAnswers(rows, 30);
  const stale = scoreCoverageReview({ raw, sample: { rows, corpusDigest: "corpus-b" }, answers });
  assert.equal(stale.gate.status, "pending-review");
  assert.equal(stale.gate.corpusMatches, false);
  assert.match(stale.gate.notes, /stale/);
  const fresh = scoreCoverageReview({ raw, sample: { rows, corpusDigest: "corpus-a" }, answers });
  assert.equal(fresh.gate.status, "reviewed");
  assert.equal(fresh.gate.corpusMatches, true);
});

test("disagreements require ten reviewed disagreements even when thirty samples exist", () => {
  const rows = [];
  for (let i = 0; i < 12; i++) rows.push(row("D" + i, "inject", { disagree: true, strict: { decision: "abstain", selected: [], tokens: 0 } }));
  for (let i = 0; i < 45; i++) rows.push(row("A" + i));
  const raw = { samples: 100, disagreements: 12, rows };
  const sample = { rows };
  const ten = completeAnswers(rows, 10);
  assert.equal(scoreCoverageReview({ raw, sample, answers: ten }).gate.disagreementsReviewed, 10);
  assert.equal(scoreCoverageReview({ raw, sample, answers: ten }).gate.status, "reviewed");
  const thirtyOnly = completeAnswers(rows.slice(12), 30);
  assert.equal(scoreCoverageReview({ raw, sample, answers: thirtyOnly }).gate.status, "pending-review");
});

test("a review answer is bound to the exact row the reviewer saw", () => {
  const rows = [];
  for (let i = 0; i < 31; i++) rows.push(row("A" + i));
  const raw = { samples: 100, disagreements: 0, rows };
  const sample = { rows };
  const answers = completeAnswers(rows, 30);
  assert.equal(scoreCoverageReview({ raw, sample, answers }).gate.status, "reviewed");

  const missing = JSON.parse(JSON.stringify(answers));
  delete missing.answers[rows[0].id].rowDigest;
  const withoutDigest = scoreCoverageReview({ raw, sample, answers: missing });
  assert.equal(withoutDigest.gate.samplesReviewed, 29);
  assert.equal(withoutDigest.gate.staleAnswers, 1);

  const changedRow = row("A0", "inject");
  changedRow.inferred.selectedFacts[0].statement = "同一 id 但正文已变";
  const changed = scoreCoverageReview({ raw, sample: { rows: [changedRow, ...rows.slice(1)] }, answers });
  assert.equal(changed.gate.samplesReviewed, 29);
  assert.equal(changed.gate.staleAnswers, 1);
});

test("the builder stamps a digest that works for a raw row", () => {
  const item = row("I9", "inject");
  const built = buildCoverageReviewRows({ rows: [item], review: { ids: ["I9"] }, samples: 1 }, [], { target: 1 });
  assert.match(built.rows[0].rowDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(built.rows[0].rowDigest, coverageRowDigest(built.rows[0]));
  const html = renderCoverageReviewForm(built.rows, { total: 1 });
  assert.ok(html.includes("rowDigest"));
});

test("digest binds context and selected-fact metadata, not just ids", () => {
  const base = row("D1", "inject");
  const changedContext = structuredClone(base);
  changedContext.task.context.nextDecision = "另一个下一步";
  assert.notEqual(coverageRowDigest(changedContext), coverageRowDigest(base));

  const changedFact = structuredClone(base);
  changedFact.inferred.selectedFacts[0].conditions.push("新条件");
  assert.notEqual(coverageRowDigest(changedFact), coverageRowDigest(base));

  const changedKnown = { ...base, task: { ...base.task, knownFacts: [{ id: "K1", statement: "已见事实" }] } };
  const changedKnownBody = structuredClone(changedKnown);
  changedKnownBody.task.knownFacts[0].statement = "已见事实（改）";
  assert.notEqual(coverageRowDigest(changedKnownBody), coverageRowDigest(changedKnown));
});

test("digest backfill stamps only rows that are unchanged", () => {
  const priorRow = row("B1", "inject");
  const changedRow = row("B2", "inject");
  const currentRow = row("B1", "inject");
  const changedCurrent = row("B2", "inject");
  changedCurrent.inferred.selectedFacts[0].statement = "正文变了";
  const answers = { labelSource: "human_review", reviewer: "human", answers: { B1: answerFor(priorRow), B2: answerFor(changedRow) } };
  const merged = backfillDigests({ rows: [priorRow, changedRow] }, { rows: [currentRow, changedCurrent] }, answers);
  assert.equal(merged.digestBackfill.matched, 1);
  assert.equal(merged.digestBackfill.stale, 1);
  assert.match(merged.answers.B1.rowDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(merged.answers.B2.rowDigest, undefined);
});

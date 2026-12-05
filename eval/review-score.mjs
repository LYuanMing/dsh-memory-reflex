import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, basename } from "node:path";
import { REVIEW_DIMENSIONS } from "./review-form.mjs";
import { assertLabelSource } from "./review-labels.mjs";

const DIM_BY_KEY = new Map(REVIEW_DIMENSIONS.map((d) => [d.key, d]));

function rate(n, d) {
  return d > 0 ? n / d : null;
}

function validValue(key, value) {
  const spec = DIM_BY_KEY.get(key);
  if (!spec) return false;
  return spec.options.includes(value);
}

function requiredKeys(row) {
  const keys = ["questionValid", "decisionUtility", "shouldAbstain", "confidence"];
  if (row.decided === "inject") keys.push("factNecessary", "dependencyComplete");
  return keys;
}

function tally(rows, key) {
  const out = { yes: 0, no: 0, uncertain: 0, not_applicable: 0, high: 0, medium: 0, low: 0 };
  for (const row of rows) {
    const value = row.answers[key];
    if (value in out) out[value]++;
  }
  return out;
}

export function scoreReview(rows, answersFile) {
  const answers = answersFile?.answers ?? {};
  const labelSource = answersFile?.labelSource ? assertLabelSource(answersFile.labelSource) : null;
  const missing = [];
  const malformed = [];
  const invalidSamples = [];
  const usable = [];
  for (const row of rows) {
    const a = answers[row.id];
    if (!a) { missing.push(row.id); continue; }
    if (a.sampleStatus === "invalid_sample") { invalidSamples.push(row.id); continue; }
    const keys = requiredKeys(row);
    const absent = keys.filter((k) => a[k] == null);
    if (absent.length) { missing.push(row.id + ":" + absent.join("+")); continue; }
    const applicable = [...DIM_BY_KEY.values()]
      .filter((d) => !d.injectOnly || row.decided === "inject")
      .map((d) => d.key);
    const bad = applicable.filter((k) => a[k] != null && !validValue(k, a[k]));
    if (bad.length) { malformed.push(row.id + ":" + bad.join("+")); continue; }
    usable.push({ row, answers: a });
  }

  const injected = usable.filter((x) => x.row.decided === "inject");
  const abstained = usable.filter((x) => x.row.decided === "abstain");
  const qv = tally(usable, "questionValid");
  const fc = tally(injected, "factCorrect");
  const fn = tally(injected, "factNecessary");
  const ak = tally(injected, "alreadyKnown");
  const dc = tally(injected, "dependencyComplete");
  const du = tally(usable, "decisionUtility");
  const sa = tally(usable, "shouldAbstain");
  const conf = tally(usable, "confidence");
  const injectSa = tally(injected, "shouldAbstain");
  const abstainSa = tally(abstained, "shouldAbstain");

  let comparable = 0;
  let agree = 0;
  for (const { row, answers: a } of usable) {
    if (a.shouldAbstain === "yes") { comparable++; if (row.decided === "abstain") agree++; }
    else if (a.shouldAbstain === "no") { comparable++; if (row.decided === "inject") agree++; }
  }

  return {
    schemaVersion: 2,
    labelSource,
    reviewer: answersFile?.reviewer ?? null,
    reviewedAt: answersFile?.reviewedAt ?? null,
    reviewMode: answersFile?.reviewMode ?? null,
    assistance: answersFile?.assistance ?? null,
    independent: answersFile?.independent ?? null,
    assistedBy: answersFile?.assistedBy ?? null,
    reviewProvenance: answersFile?.reviewProvenance ?? null,
    total: rows.length,
    reviewed: usable.length,
    missing,
    malformed,
    invalidSamples,
    injected: {
      reviewed: injected.length,
      factCorrectRate: rate(fc.yes, fc.yes + fc.no),
      necessaryRate: rate(fn.yes, fn.yes + fn.no),
      alreadyKnownRate: rate(ak.yes, ak.yes + ak.no),
      dependencyCompleteRate: rate(dc.yes, dc.yes + dc.no),
      wrongInjectionRate: rate(injectSa.yes, injectSa.yes + injectSa.no),
      utilityRate: rate(tally(injected, "decisionUtility").yes, tally(injected, "decisionUtility").yes + tally(injected, "decisionUtility").no)
    },
    abstain: {
      reviewed: abstained.length,
      correctRate: rate(abstainSa.yes, abstainSa.yes + abstainSa.no),
      utilityRate: rate(tally(abstained, "decisionUtility").yes, tally(abstained, "decisionUtility").yes + tally(abstained, "decisionUtility").no)
    },
    questionValidityRate: rate(qv.yes, qv.yes + qv.no),
    utilityRate: rate(du.yes, du.yes + du.no),
    agreement: rate(agree, comparable),
    lowConfidenceShare: rate(conf.low, conf.high + conf.medium + conf.low),
    counts: { questionValid: qv, factCorrect: fc, factNecessary: fn, alreadyKnown: ak, dependencyComplete: dc, decisionUtility: du, shouldAbstain: sa, confidence: conf }
  };
}

const pct = (v) => v == null ? "n/a" : (v * 100).toFixed(1) + "%";

export function renderScoreMarkdown(score, { sample = "eval/review/sample-v2.json" } = {}) {
  return [
    "# Review score (v2)",
    "",
    "- 样本：\`" + sample + "\`（" + score.total + " 条）",
    "- 标签来源：**" + (score.labelSource ?? "(未声明)") + "**",
    "- 复核人：" + (score.reviewer ?? "(未填)") + "；时间：" + (score.reviewedAt ?? "(未填)") + "",
    ...(score.reviewMode || score.assistance || score.independent === false
      ? ["- 复核方式：**" + (score.reviewMode ?? "unspecified") + "**；AI 辅助：" + (score.assistance ?? "none") + "；独立：" + (score.independent === null || score.independent === undefined ? "(未声明)" : String(score.independent)) + (score.assistedBy ? "；辅助模型：" + score.assistedBy : "")]
      : []),
    "- 有效复核：" + score.reviewed + "；缺失：" + score.missing.length + "；非法：" + score.malformed.length + "；声明无效样本：" + score.invalidSamples.length,
    "",
    "| 维度 | 指标 | 值 |",
    "|---|---|---|",
    "| 问题有效性 | 可回答率 | " + pct(score.questionValidityRate) + " |",
    "| 事实正确性 | 事实正确率（注入） | " + pct(score.injected.factCorrectRate) + " |",
    "| 事实必要性 | 必要率（注入） | " + pct(score.injected.necessaryRate) + " |",
    "| 上下文新颖性 | 已掌握率（注入，越低越好） | " + pct(score.injected.alreadyKnownRate) + " |",
    "| 依赖完整性 | 完整率（注入） | " + pct(score.injected.dependencyCompleteRate) + " |",
    "| 决策效用 | 有改善（全部） | " + pct(score.utilityRate) + " |",
    "| 弃权正确性 | 不应注入率（注入） | " + pct(score.injected.wrongInjectionRate) + " |",
    "| 弃权正确性 | 弃权正确率（弃权） | " + pct(score.abstain.correctRate) + " |",
    "| 标签可信度 | 低可信占比 | " + pct(score.lowConfidenceShare) + " |",
    "| 一致性 | 与系统决策一致率 | " + pct(score.agreement) + " |",
    "",
    "> 这是离线抽样复核，不是 Task Success；缺失、非法与声明无效的样本不进入分母。**只有 labelSource=human_review 才计为人工复核**，external_llm_review 不得冒充人工标注。",
    ...(score.independent === false
      ? ["> **注意**：本文件是 AI 辅助确认（assistance=" + String(score.assistance ?? "unknown") + "），不是独立盲审；不得表述为独立人工复核。"]
      : [])
  ].join("\n");
}

export function main() {
  const answerPath = process.argv[2];
  if (!answerPath) { console.error("usage: node eval/score-review.mjs <answers.json> [sample.json]"); process.exit(2); }
  const samplePath = process.argv[3]
    ? resolve(process.argv[3])
    : resolve(import.meta.dirname, "review/sample-v2.json");
  const rows = JSON.parse(readFileSync(samplePath, "utf8"));
  const answers = JSON.parse(readFileSync(answerPath, "utf8"));
  const score = scoreReview(rows, answers);
  const outDir = resolve(import.meta.dirname, "results");
  mkdirSync(outDir, { recursive: true });
  const name = basename(answerPath).replace(/\.json$/i, "");
  writeFileSync(resolve(outDir, "review-" + name + ".json"), JSON.stringify(score, null, 2) + "\n");
  writeFileSync(resolve(outDir, "review-" + name + ".md"), renderScoreMarkdown(score) + "\n");
  console.log(JSON.stringify({ labelSource: score.labelSource, reviewed: score.reviewed, missing: score.missing.length, malformed: score.malformed.length, invalidSamples: score.invalidSamples.length }));
  if (score.missing.length || score.malformed.length) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();

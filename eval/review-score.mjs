import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, basename } from "node:path";

const ENUM = new Set(["yes", "no", "unsure"]);

function rate(n, d) {
  return d > 0 ? n / d : null;
}

export function scoreReview(rows, answersFile) {
  const answers = answersFile?.answers ?? answersFile ?? {};
  const missing = [];
  const invalid = [];
  const injected = rows.filter((r) => r.decided === "inject");
  const abstained = rows.filter((r) => r.decided === "abstain");
  const counts = {
    injectedReviewed: 0, abstainReviewed: 0,
    injectedNecessaryYes: 0, injectedNecessaryNo: 0, injectedNecessaryUnsure: 0,
    injectedDependencyYes: 0, injectedDependencyNo: 0, injectedDependencyUnsure: 0,
    injectedShouldAbstainYes: 0, injectedShouldAbstainNo: 0, injectedShouldAbstainUnsure: 0,
    abstainShouldAbstainYes: 0, abstainShouldAbstainNo: 0, abstainShouldAbstainUnsure: 0,
    humanInject: 0, humanAbstain: 0, agreeWithSystem: 0, comparable: 0
  };
  for (const row of rows) {
    const a = answers[row.id];
    if (!a) { missing.push(row.id); continue; }
    const values = [a.necessary, a.dependencyComplete, a.shouldAbstain];
    if (values.some((v) => !ENUM.has(v))) { invalid.push(row.id); continue; }
    const bucket = row.decided === "inject" ? "injected" : "abstain";
    if (bucket === "injected") {
      counts.injectedReviewed++;
      counts["injectedNecessary" + cap(a.necessary)]++;
      counts["injectedDependency" + cap(a.dependencyComplete)]++;
      counts["injectedShouldAbstain" + cap(a.shouldAbstain)]++;
    } else {
      counts.abstainReviewed++;
      counts["abstainShouldAbstain" + cap(a.shouldAbstain)]++;
    }
    let human = null;
    if (a.shouldAbstain === "yes") human = "abstain";
    else if (a.shouldAbstain === "no") human = "inject";
    if (human) {
      counts.comparable++;
      if (human === row.decided) counts.agreeWithSystem++;
      if (human === "inject") counts.humanInject++;
      else counts.humanAbstain++;
    }
  }
  const reviewed = rows.length - missing.length - invalid.length;
  return {
    total: rows.length,
    reviewed,
    missing,
    invalid,
    reviewer: answersFile?.reviewer ?? null,
    reviewedAt: answersFile?.reviewedAt ?? null,
    injected: {
      reviewed: counts.injectedReviewed,
      necessaryRate: rate(counts.injectedNecessaryYes, counts.injectedNecessaryYes + counts.injectedNecessaryNo),
      dependencyCompleteRate: rate(counts.injectedDependencyYes, counts.injectedDependencyYes + counts.injectedDependencyNo),
      wrongInjectionRate: rate(counts.injectedShouldAbstainYes, counts.injectedShouldAbstainYes + counts.injectedShouldAbstainNo),
      counts
    },
    abstain: {
      reviewed: counts.abstainReviewed,
      correctRate: rate(counts.abstainShouldAbstainYes, counts.abstainShouldAbstainYes + counts.abstainShouldAbstainNo)
    },
    agreement: rate(counts.agreeWithSystem, counts.comparable),
    counts
  };
}

function cap(v) {
  return v.charAt(0).toUpperCase() + v.slice(1);
}

export function renderScoreMarkdown(score, { sample = "eval/review/sample.json" } = {}) {
  const pct = (v) => v == null ? "n/a" : (v * 100).toFixed(1) + "%";
  return [
    "# Review score",
    "",
    `- 样本：\`${sample}\`（${score.total} 条）`,
    `- 已复核：${score.reviewed}；缺失：${score.missing.length}；非法：${score.invalid.length}`,
    `- 复核人：${score.reviewer ?? "(未填)"}；时间：${score.reviewedAt ?? "(未填)"}`,
    "",
    "| 指标 | 值 |",
    "|---|---|",
    `| 注入事实必要率 | ${pct(score.injected.necessaryRate)} |`,
    `| 依赖完整率 | ${pct(score.injected.dependencyCompleteRate)} |`,
    `| 不应注入率 | ${pct(score.injected.wrongInjectionRate)} |`,
    `| 弃权正确率 | ${pct(score.abstain.correctRate)} |`,
    `| 与系统决策一致率 | ${pct(score.agreement)} |`,
    "",
    "> 这是离线抽样复核，不是 Task Success；缺失或非法答案不进入分母。"
  ].join("\n");
}

export function main() {
  const answerPath = process.argv[2];
  if (!answerPath) { console.error("usage: node eval/score-review.mjs <answers.json>"); process.exit(2); }
  const rows = JSON.parse(readFileSync(resolve(import.meta.dirname, "review/sample.json"), "utf8"));
  const answers = JSON.parse(readFileSync(answerPath, "utf8"));
  const score = scoreReview(rows, answers);
  const outDir = resolve(import.meta.dirname, "results");
  mkdirSync(outDir, { recursive: true });
  const name = basename(answerPath).replace(/\.json$/i, "");
  writeFileSync(resolve(outDir, `review-${name}.json`), JSON.stringify(score, null, 2) + "\n");
  writeFileSync(resolve(outDir, `review-${name}.md`), renderScoreMarkdown(score) + "\n");
  console.log(JSON.stringify({ reviewed: score.reviewed, missing: score.missing.length, invalid: score.invalid.length, agreement: score.agreement }));
  if (score.missing.length || score.invalid.length) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();

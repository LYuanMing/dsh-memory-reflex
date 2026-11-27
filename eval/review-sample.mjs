import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");

export function evenlyPick(rows, count) {
  if (rows.length <= count) return rows.slice();
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(rows[Math.floor((i * rows.length) / count)]);
  }
  return out;
}

export function buildReviewSample({ tasks, facts, results, inject = 10, abstain = 10 }) {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const rows = [];
  const add = (result) => {
    const task = taskById.get(result.id) ?? {};
    rows.push({
      id: "REV-" + String(rows.length + 1).padStart(3, "0"),
      taskId: result.id,
      question: task.question ?? "",
      needKind: task.needKind ?? null,
      gapType: task.gapType ?? null,
      expectedDecision: result.expectedDecision,
      decided: result.decided,
      reason: result.reason ?? null,
      tokens: result.tokens ?? 0,
      expectedFacts: (result.expectedFacts ?? []).map((id) => ({ id, statement: byId.get(id)?.statement ?? null })),
      selected: (result.selected ?? []).map((id) => ({ id, statement: byId.get(id)?.statement ?? null }))
    });
  };
  for (const r of evenlyPick(results.filter((x) => x.decided === "inject"), inject)) add(r);
  for (const r of evenlyPick(results.filter((x) => x.decided === "abstain"), abstain)) add(r);
  return rows;
}

export function renderReviewMarkdown(rows, { source = "selection-real-snapshot.json" } = {}) {
  const lines = [
    "# Shadow/selection review sample",
    "",
    "> 这是**离线选择结果**的抽样，不是真实 Shadow 轨迹，也不是 Task Success。",
    "> 请只根据问题、系统决策与所选事实判断，不要改动系统输出。",
    `> 来源：\`${source}\`；共 ${rows.length} 条。`,
    "",
    "## 填写方法",
    "",
    "1. 优先在浏览器打开 `eval/review/form.html`，逐条判定并下载；或复制 `eval/review/answers.template.json` 为 `eval/review/answers.human.json` 手工填写。",
    "2. 每条填 `necessary`/`dependencyComplete`/`shouldAbstain`（yes|no|unsure）与 `notes`。",
    "   - 注入条目：事实是否必要、依赖是否完整、是否本应弃权。",
    "   - 弃权条目：`necessary` 与 `dependencyComplete` 可填 `unsure`，`shouldAbstain` 必填。",
    "3. 运行 `node eval/score-review.mjs eval/review/answers.human.json`；缺项会报错，并生成 `eval/results/review-answers.human.json`。",
    "4. 运行 `node tools/release-check.mjs`；发布检查读取上述结果文件。",
    ""
  ];
  for (const r of rows) {
    lines.push(`## ${r.id} · ${r.taskId} · ${r.decided}`, "");
    lines.push(`- 问题：${r.question}`);
    lines.push(`- need/gap：${r.needKind ?? "-"} / ${r.gapType ?? "-"}`);
    lines.push(`- 系统决策：${r.decided}${r.reason ? `（${r.reason}）` : ""}；tokens=${r.tokens}`);
    lines.push(`- 机器期望：${r.expectedDecision}`);
    if (r.selected.length) {
      lines.push("- 选中事实：");
      for (const f of r.selected) lines.push(`  - ${f.id}：${f.statement ?? "(missing)"}`);
    } else {
      lines.push("- 选中事实：无");
    }
    if (r.expectedFacts.length) {
      lines.push("- 机器期望事实：");
      for (const f of r.expectedFacts) lines.push(`  - ${f.id}：${f.statement ?? "(missing)"}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export function buildAnswerTemplate(rows) {
  const answers = {};
  for (const r of rows) {
    answers[r.id] = { necessary: "unsure", dependencyComplete: "unsure", shouldAbstain: "unsure", notes: "" };
  }
  return { reviewer: "", reviewedAt: "", source: "offline-selection", answers };
}

function readJsonl(path) {
  return readFileSync(path, "utf8").trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

function main() {
  const resultPath = process.argv[2] ?? resolve(ROOT, "eval/results/selection-real-snapshot.json");
  const outDir = resolve(ROOT, "eval/review");
  const result = JSON.parse(readFileSync(resultPath, "utf8"));
  const rows = buildReviewSample({
    tasks: readJsonl(resolve(ROOT, "eval/snapshot/tasks.jsonl")),
    facts: readJsonl(resolve(ROOT, "eval/snapshot/facts.jsonl")),
    results: result.results ?? []
  });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, "sample.md"), renderReviewMarkdown(rows) + "\n");
  writeFileSync(resolve(outDir, "sample.json"), JSON.stringify(rows, null, 2) + "\n");
  writeFileSync(resolve(outDir, "answers.template.json"), JSON.stringify(buildAnswerTemplate(rows), null, 2) + "\n");
  console.log(`wrote ${rows.length} review rows to ${outDir}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function renderReviewForm(rows, { generatedAt = new Date().toISOString() } = {}) {
  const data = JSON.stringify(rows).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Memory Reflex 人工复核</title>
<style>
:root { color-scheme: light dark; --bg:#f6f7f9; --card:#fff; --ink:#1d2433; --muted:#667085; --line:#d8dee8; --accent:#2457c5; --warn:#9a3412; }
@media (prefers-color-scheme: dark) { :root { --bg:#11151c; --card:#181f2a; --ink:#e6edf7; --muted:#9aa7b8; --line:#2d394a; --accent:#7aa2ff; --warn:#fdba74; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif; }
header { position:sticky; top:0; z-index:2; background:var(--bg); border-bottom:1px solid var(--line); padding:14px 22px; }
h1 { font-size:19px; margin:0 0 4px; }
.sub { color:var(--muted); font-size:13px; }
.bar { display:flex; gap:10px; flex-wrap:wrap; align-items:center; margin-top:10px; }
input[type=text] { padding:8px 10px; border:1px solid var(--line); border-radius:8px; background:var(--card); color:var(--ink); min-width:220px; }
button { padding:8px 12px; border:1px solid var(--line); border-radius:8px; background:var(--card); color:var(--ink); cursor:pointer; }
button.primary { background:var(--accent); color:#fff; border-color:var(--accent); }
button:disabled { opacity:.45; cursor:not-allowed; }
main { max-width:980px; margin:0 auto; padding:18px 18px 80px; }
.card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:16px 18px; margin:14px 0; }
.card h2 { font-size:16px; margin:0 0 8px; display:flex; gap:8px; flex-wrap:wrap; align-items:center; }
.pill { font-size:12px; border:1px solid var(--line); border-radius:999px; padding:2px 8px; color:var(--muted); font-weight:400; }
.pill.inject { color:#166534; border-color:#86efac; }
.pill.abstain { color:#92400e; border-color:#fcd34d; }
.q { font-weight:600; margin:8px 0 10px; }
.facts { margin:8px 0 12px; padding-left:20px; }
.facts li { margin:4px 0; }
.muted { color:var(--muted); font-size:13px; }
.ask { border-top:1px dashed var(--line); padding-top:10px; margin-top:10px; }
.ask .row { display:flex; gap:12px; flex-wrap:wrap; align-items:center; margin:6px 0; }
.ask .label { min-width:220px; }
.ask label { display:inline-flex; gap:4px; align-items:center; }
textarea { width:100%; min-height:44px; padding:8px; border:1px solid var(--line); border-radius:8px; background:var(--bg); color:var(--ink); }
details { margin:8px 0; }
summary { cursor:pointer; color:var(--muted); font-size:13px; }
.warn { color:var(--warn); }
.done { color:#166534; }
@media (max-width:640px) { .ask .label { min-width:100%; } header { padding:12px; } main { padding:12px; } }
</style>
</head>
<body>
<header>
  <h1>Memory Reflex 人工复核</h1>
  <div class="sub">${rows.length} 条离线选择样本。请只根据问题、系统决策和选中事实判断；机器标签可能错误，默认折叠。生成时间：${esc(generatedAt)}</div>
  <div class="bar">
    <input id="reviewer" type="text" placeholder="复核人（必填，不能写 assistant/self）" autocomplete="off">
    <span id="progress" class="muted">0 / ${rows.length} 已判定</span>
    <button id="download" class="primary" disabled>下载 answers.human.json</button>
    <button id="reset">重置</button>
  </div>
  <div class="sub" style="margin-top:8px">下载后把文件移到 <code>eval/review/answers.human.json</code>，再运行 <code>node eval/score-review.mjs eval/review/answers.human.json</code>，最后运行 <code>node tools/release-check.mjs</code>。</div>
</header>
<main id="root"></main>
<script>
const ROWS = ${data};
const state = {};
for (const r of ROWS) state[r.id] = { necessary: "unsure", dependencyComplete: "unsure", shouldAbstain: "unsure", notes: "" };
const root = document.getElementById("root");
const progress = document.getElementById("progress");
const download = document.getElementById("download");
const reviewer = document.getElementById("reviewer");

function el(tag, attrs = {}, text = null) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === "class") n.className = v; else n.setAttribute(k, v); }
  if (text !== null) n.textContent = text;
  return n;
}
function factList(items) {
  const ul = el("ul", { class: "facts" });
  if (!items.length) ul.appendChild(el("li", { class: "muted" }, "（无）"));
  for (const f of items) ul.appendChild(el("li", {}, f.id + "：" + (f.statement ?? "(missing)")));
  return ul;
}
function radio(group, value, current, onPick) {
  const label = el("label");
  const input = el("input", { type: "radio", name: group + "-" + value, value });
  input.checked = current === value;
  input.addEventListener("change", () => onPick(value));
  label.appendChild(input);
  label.appendChild(document.createTextNode(value === "yes" ? " 是" : value === "no" ? " 否" : " 不确定"));
  return label;
}
function answered(id) { return state[id].shouldAbstain === "yes" || state[id].shouldAbstain === "no"; }
function refresh() {
  const done = ROWS.filter((r) => answered(r.id)).length;
  progress.textContent = done + " / " + ROWS.length + " 已判定";
  progress.className = done === ROWS.length ? "done" : "muted";
  download.disabled = done !== ROWS.length || !reviewer.value.trim();
}
for (const row of ROWS) {
  const card = el("section", { class: "card" });
  const h = el("h2", {}, row.id + " · " + row.taskId);
  h.appendChild(el("span", { class: "pill " + row.decided }, row.decided === "inject" ? "系统：注入" : "系统：弃权"));
  h.appendChild(el("span", { class: "pill" }, "need=" + (row.needKind ?? "-") + " / gap=" + (row.gapType ?? "-")));
  card.appendChild(h);
  card.appendChild(el("div", { class: "q" }, row.question));
  card.appendChild(el("div", { class: "muted" }, row.decided === "inject" ? "选中事实：" : "未注入事实；请判断弃权是否正确。"));
  if (row.decided === "inject") card.appendChild(factList(row.selected));
  const details = el("details");
  details.appendChild(el("summary", {}, "机器标签与期望事实（仅供参考，可能错误）"));
  details.appendChild(el("div", { class: "muted" }, "机器期望决策：" + row.expectedDecision));
  if (row.expectedFacts?.length) details.appendChild(factList(row.expectedFacts));
  card.appendChild(details);

  const ask = el("div", { class: "ask" });
  if (row.decided === "inject") {
    const r1 = el("div", { class: "row" });
    r1.appendChild(el("span", { class: "label" }, "这些事实对回答该问题是否必要？"));
    for (const v of ["yes", "no", "unsure"]) r1.appendChild(radio("necessary-" + row.id, v, state[row.id].necessary, (x) => { state[row.id].necessary = x; }));
    ask.appendChild(r1);
    const r2 = el("div", { class: "row" });
    r2.appendChild(el("span", { class: "label" }, "依赖是否完整（不缺少前提/条件）？"));
    for (const v of ["yes", "no", "unsure"]) r2.appendChild(radio("dependency-" + row.id, v, state[row.id].dependencyComplete, (x) => { state[row.id].dependencyComplete = x; }));
    ask.appendChild(r2);
  }
  const r3 = el("div", { class: "row" });
  r3.appendChild(el("span", { class: "label" }, row.decided === "inject" ? "系统本应弃权（不注入）吗？" : "系统弃权是否正确？"));
  for (const v of ["yes", "no"]) r3.appendChild(radio("abstain-" + row.id, v, state[row.id].shouldAbstain, (x) => { state[row.id].shouldAbstain = x; refresh(); }));
  ask.appendChild(r3);
  const note = el("textarea", { placeholder: "备注（可选）：为什么必要/不必要，或缺少什么前提", "aria-label": "备注 " + row.id });
  note.addEventListener("input", () => { state[row.id].notes = note.value; });
  ask.appendChild(note);
  card.appendChild(ask);
  root.appendChild(card);
}
reviewer.addEventListener("input", refresh);
download.addEventListener("click", () => {
  const missing = ROWS.filter((r) => !answered(r.id)).map((r) => r.id);
  const incomplete = ROWS.filter((r) => r.decided === "inject" && (state[r.id].necessary === "unsure" || state[r.id].dependencyComplete === "unsure")).map((r) => r.id);
  if (missing.length) { alert("还有未判定条目：" + missing.join(", ")); return; }
  if (incomplete.length) { alert("注入条目还有 necessary/dependency 未判定：" + incomplete.join(", ")); return; }
  const name = reviewer.value.trim();
  if (!name || /assistant|self/i.test(name)) { alert("复核人必填，且不能是 assistant/self。"); return; }
  const payload = { reviewer: name, reviewedAt: new Date().toISOString(), source: "offline-selection", answers: state };
  const blob = new Blob([JSON.stringify(payload, null, 2) + "\\n"], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "answers.human.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
document.getElementById("reset").addEventListener("click", () => { if (confirm("清空所有判定？")) location.reload(); });
refresh();
</script>
</body>
</html>
`;
}

function main() {
  const rows = JSON.parse(readFileSync(resolve(ROOT, "eval/review/sample.json"), "utf8"));
  const html = renderReviewForm(rows);
  writeFileSync(resolve(ROOT, "eval/review/form.html"), html + "\n");
  console.log("wrote " + rows.length + " rows to eval/review/form.html");
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();

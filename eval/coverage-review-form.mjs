/**
 * Self-contained human review form for the coverage comparison.
 *
 * The form shows the real retrieved candidate sample, the inferred / strict
 * decisions (and tier2 when available), but never the machine expectation or
 * the dataset label. The reviewer must declare human_review or
 * external_llm_review; only the former can unlock the release gate.
 */
export const COVERAGE_REVIEW_DIMENSIONS = Object.freeze([
  { key: "decisionAppropriate", label: "覆盖判定", help: "系统这条注入/弃权是否适合当前问题", options: ["yes", "no", "uncertain"], required: true },
  { key: "factsNecessary", label: "事实必要性", help: "注入的事实是否是当前决策真正需要的；弃权时选不适用", options: ["yes", "no", "uncertain", "not_applicable"], required: true, injectOnly: true },
  { key: "factsSufficient", label: "事实充分性", help: "注入的事实是否足以支撑回答；弃权时选不适用", options: ["yes", "no", "uncertain", "not_applicable"], required: true, injectOnly: true },
  { key: "modeChoice", label: "模式比较", help: "inferred 与 strict 决策不同时，哪个更合理；相同则选“相同”", options: ["same", "inferred", "strict", "uncertain"], required: true, disagreeOnly: true },
  { key: "confidence", label: "判断可信度", help: "复核人对本题判断的信心", options: ["high", "medium", "low"], required: true }
]);

const STYLE = [
  ":root{color-scheme:light dark;--bg:#f6f7f9;--card:#fff;--ink:#1d2433;--muted:#667085;--line:#d8dee8;--accent:#2457c5;--warn:#9a3412;--ok:#166534}",
  "@media (prefers-color-scheme:dark){:root{--bg:#11151c;--card:#181f2a;--ink:#e6edf7;--muted:#9aa7b8;--line:#2d394a;--accent:#7aa2ff;--warn:#fdba74;--ok:#86efac}}",
  "*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif}",
  "header{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line);padding:14px 22px}",
  "h1{font-size:19px;margin:0 0 4px}.sub{color:var(--muted);font-size:13px}",
  ".bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:10px}",
  "input[type=text],select,textarea{padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink)}",
  "button{padding:8px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);cursor:pointer}",
  "button.primary{background:var(--accent);color:#fff;border-color:var(--accent)}button:disabled{opacity:.45;cursor:not-allowed}",
  "main{max-width:1100px;margin:0 auto;padding:18px 18px 80px}.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin:14px 0}",
  ".card h2{font-size:16px;margin:0 0 8px;display:flex;gap:8px;flex-wrap:wrap;align-items:center}",
  ".pill{font-size:12px;border:1px solid var(--line);border-radius:999px;padding:2px 8px;color:var(--muted);font-weight:400}",
  ".pill.inject{color:var(--ok);border-color:#86efac}.pill.abstain{color:#92400e;border-color:#fcd34d}.pill.disagree{color:var(--warn);border-color:#fdba74}",
  ".q{font-weight:600;margin:8px 0 10px}.muted{color:var(--muted);font-size:13px}",
  ".facts{margin:8px 0 12px;padding-left:20px}.facts li{margin:6px 0}.facts .meta{color:var(--muted);font-size:12px}",
  ".askrow{display:flex;gap:12px;flex-wrap:wrap;align-items:baseline;border-top:1px dashed var(--line);padding-top:8px;margin-top:8px}",
  ".asklabel{min-width:112px;font-weight:600}.opts{display:flex;gap:10px;flex-wrap:wrap}.opt{display:inline-flex;gap:4px;align-items:center;font-size:14px}",
  ".help{color:var(--muted);font-size:12px;flex-basis:100%}.done{color:var(--ok)}.warn{color:var(--warn)}"
].join("\n");

const OPTION_LABEL = { yes: "是", no: "否", uncertain: "不确定", not_applicable: "不适用", high: "高", medium: "中", low: "低", same: "相同", inferred: "inferred", strict: "strict" };

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function embed(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export function selectCoverageReviewRows(rows, { target = 40 } = {}) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const selected = [];
  const add = (row) => { if (row && !selected.some((x) => x.id === row.id)) selected.push(row); };
  for (const row of rows) if (row.disagree) add(row);
  for (const row of rows) if (row.inferred?.decision === "inject") add(row);
  const abstains = rows.filter((row) => row.inferred?.decision !== "inject");
  const remaining = Math.max(0, target - selected.length);
  if (remaining > 0 && abstains.length) {
    const step = Math.max(1, Math.floor(abstains.length / remaining));
    for (let i = 0; i < abstains.length && selected.length < target; i += step) add(abstains[i]);
    for (const row of abstains) { if (selected.length >= target) break; add(row); }
  }
  return selected.map((row) => byId.get(row.id));
}

export function buildCoverageReviewRows(raw, tasks, options = {}) {
  const taskById = new Map((tasks ?? []).map((task) => [task.id, task]));
  const rows = selectCoverageReviewRows(raw.rows ?? [], options).map((row) => {
    const task = taskById.get(row.id) ?? {};
    return {
      id: row.id,
      question: task.question ?? row.question ?? row.id,
      needKind: task.needKind ?? null,
      gapType: task.gapType ?? null,
      candidates: row.candidates,
      candidateSample: row.candidateSample ?? [],
      inferred: row.inferred,
      strict: row.strict,
      tier2: row.tier2,
      disagree: Boolean(row.disagree)
    };
  });
  return { rows, total: raw.rows?.length ?? 0 };
}

const CLIENT = [
  "(function(){",
  "var ROWS=window.__COVERAGE_ROWS__||[];var SPECS=window.__COVERAGE_SPECS__||[];var META=window.__COVERAGE_META__||{};",
  "var LABEL=" + JSON.stringify(OPTION_LABEL) + ";",
  "var state={};ROWS.forEach(function(r){state[r.id]={sampleStatus:'valid',notes:'',decisionAppropriate:null,factsNecessary:null,factsSufficient:null,modeChoice:r.disagree?null:'same',confidence:null};});",
  "var byId={};ROWS.forEach(function(r){byId[r.id]=r;});",
  "function el(t,c,txt){var n=document.createElement(t);if(c)n.className=c;if(txt!=null)n.textContent=txt;return n;}",
  "function complete(id){var r=byId[id],s=state[id];if(s.sampleStatus==='invalid_sample')return true;if(!s.decisionAppropriate||!s.confidence)return false;if(r.inferred.decision==='inject'&&(!s.factsNecessary||!s.factsSufficient))return false;if(r.disagree&&!s.modeChoice)return false;return true;}",
  "var progress=document.getElementById('progress'),download=document.getElementById('download'),reviewer=document.getElementById('reviewer'),sourceSel=document.getElementById('labelSource');",
  "function refresh(){var done=ROWS.filter(function(r){return complete(r.id);}).length;progress.textContent=done+' / '+ROWS.length+' 已复核';progress.className=done===ROWS.length?'done':'muted';download.disabled=done!==ROWS.length||!reviewer.value.trim();}",
  "function radio(rowId,spec){var wrap=el('div','askrow');wrap.appendChild(el('span','asklabel',spec.label));var opts=el('span','opts');spec.options.forEach(function(v){var lab=el('label','opt');var input=document.createElement('input');input.type='radio';input.name=rowId+'-'+spec.key;input.value=v;input.checked=state[rowId][spec.key]===v;input.addEventListener('change',function(){state[rowId][spec.key]=v;refresh();});lab.appendChild(input);lab.appendChild(document.createTextNode(' '+LABEL[v]));opts.appendChild(lab);});wrap.appendChild(opts);if(spec.help)wrap.appendChild(el('span','help',spec.help));return wrap;}",
  "ROWS.forEach(function(r){var card=el('section','card');var h=el('h2',null,r.id);h.appendChild(el('span','pill '+r.inferred.decision,r.inferred.decision==='inject'?'inferred：注入':'inferred：弃权'));h.appendChild(el('span','pill '+(r.strict.decision==='inject'?'inject':'abstain'),'strict：'+(r.strict.decision==='inject'?'注入':'弃权')));if(r.disagree)h.appendChild(el('span','pill disagree','模式分歧'));card.appendChild(h);card.appendChild(el('div','q',r.question));card.appendChild(el('div','muted','候选 '+r.candidates+' 条；以下为真实 find 返回的前 '+r.candidateSample.length+' 条事实，不是期望标签。'));var ul=el('ul','facts');if(!r.candidateSample.length)ul.appendChild(el('li','muted','（候选样本为空）'));r.candidateSample.forEach(function(f){var li=el('li',null,f.id+'：'+(f.statement||'(missing)'));var meta=[];if(f.evidenceLevel)meta.push('证据='+f.evidenceLevel);if(f.conditions&&f.conditions.length)meta.push('条件='+f.conditions.join('；'));if(meta.length)li.appendChild(el('div','meta',meta.join(' · ')));ul.appendChild(li);});card.appendChild(ul);var sel=el('div','muted',r.inferred.decision==='inject'?'inferred 选中：'+r.inferred.selected.join(', '):'inferred 未注入任何事实。');card.appendChild(sel);var invalidWrap=el('div','askrow'),invalidLab=el('label','opt'),invalidInput=document.createElement('input');invalidInput.type='checkbox';invalidInput.addEventListener('change',function(){state[r.id].sampleStatus=invalidInput.checked?'invalid_sample':'valid';refresh();});invalidLab.appendChild(invalidInput);invalidLab.appendChild(document.createTextNode(' 此样本无效（问题、候选或事实本身不可判定）'));invalidWrap.appendChild(invalidLab);card.appendChild(invalidWrap);SPECS.forEach(function(spec){if(spec.injectOnly&&r.inferred.decision!=='inject')return;if(spec.disagreeOnly&&!r.disagree)return;card.appendChild(radio(r.id,spec));});var note=document.createElement('textarea');note.placeholder='备注（可选）';note.value=state[r.id].notes||'';note.addEventListener('input',function(){state[r.id].notes=note.value;});card.appendChild(note);document.getElementById('root').appendChild(card);});",
  "reviewer.addEventListener('input',refresh);sourceSel.addEventListener('change',refresh);",
  "download.addEventListener('click',function(){var answers={};ROWS.forEach(function(r){answers[r.id]=state[r.id];});var payload={schemaVersion:1,kind:'coverage-review-answers',labelSource:sourceSel.value,reviewer:reviewer.value.trim(),reviewedAt:new Date().toISOString(),source:META.rawPath,answers:answers};var blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});var a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=META.downloadName;document.body.appendChild(a);a.click();document.body.removeChild(a);});",
  "document.getElementById('reset').addEventListener('click',function(){if(confirm('清除本次填写？'))location.reload();});refresh();",
  "})();"
].join("\n");

export function renderCoverageReviewForm(rows, {
  generatedAt = new Date().toISOString(),
  title = "Coverage 三模式对照复核",
  downloadName = "answers.coverage.json",
  rawPath = "eval/results/coverage-comparison-raw.json",
  total = 100
} = {}) {
  const specs = COVERAGE_REVIEW_DIMENSIONS;
  return [
    "<!doctype html>",
    '<html lang="zh-CN">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<title>" + esc(title) + "</title>",
    "<style>" + STYLE + "</style>",
    "</head>",
    "<body>",
    "<header>",
    "  <h1>" + esc(title) + "</h1>",
    '  <div class="sub">本次复核 ' + rows.length + " 条（对照集共 " + total + " 条）。机器期望与数据集标签已隐藏；inferred/strict 同判时也必须确认。生成时间：" + esc(generatedAt) + "</div>",
    '  <div class="bar">',
    '    <input id="reviewer" type="text" placeholder="复核人（必填；模型复核请注明）" autocomplete="off">',
    '    <select id="labelSource">',
    '      <option value="human_review">human_review（人工独立复核）</option>',
    '      <option value="external_llm_review">external_llm_review（外部模型复核）</option>',
    "    </select>",
    '    <span id="progress" class="muted">0 / ' + rows.length + " 已复核</span>",
    '    <button id="download" class="primary" disabled>下载 ' + esc(downloadName) + "</button>",
    '    <button id="reset">重置</button>',
    "  </div>",
    "</header>",
    '<main id="root"></main>',
    "<script>",
    "window.__COVERAGE_ROWS__ = " + embed(rows) + ";",
    "window.__COVERAGE_SPECS__ = " + embed(specs) + ";",
    "window.__COVERAGE_META__ = " + embed({ generatedAt, rawPath, downloadName }) + ";",
    "</script>",
    "<script>" + CLIENT + "</script>",
    "</body>",
    "</html>"
  ].join("\n") + "\n";
}

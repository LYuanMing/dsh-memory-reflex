/**
 * Self-contained review material for the coverage comparison.
 *
 * This module only reshapes the recorded comparison into reviewable evidence.
 * It does not re-run retrieval or selection, and it never changes thresholds.
 *
 * Every sample exposes: the original task and context, known knowledge, the
 * complete selected-fact body (not just an id), fact provenance/evidence/
 * conditions/revision, the FULL candidate pool with lazy rendering, the exact
 * injection/abstention reason and gate diagnostics, and separate retrieval-miss
 * and selection-miss questions. Machine expectations and dataset labels are
 * never copied into the form.
 */
import { sha256 } from "../core/util/hash.mjs";

// The gate must bind a human answer to the exact row the reviewer saw. An id
// alone is not enough: regenerating the raw can change the decision, the
// selected fact, or the question while keeping the same id. This projection
// deliberately covers the judgement inputs (question, full context, known
// facts, selected-fact metadata, both reasons, checks, disagreement) and
// excludes volatile presentation fields.
function selectedIdsOf(row, mode) {
  const explicit = row?.modes?.[mode]?.selected;
  if (Array.isArray(explicit)) return explicit.map(String).sort();
  const facts = row?.[mode]?.selectedFacts ?? [];
  return facts.map((fact) => String(fact?.id ?? fact)).sort();
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
}

function factProjection(fact) {
  if (fact == null) return null;
  if (typeof fact !== "object") return String(fact);
  return stable({
    id: fact.id ?? null,
    nativeId: fact.nativeId ?? null,
    statement: fact.statement ?? null,
    sourceUri: fact.sourceUri ?? null,
    evidenceLevel: fact.evidenceLevel ?? null,
    assertionType: fact.assertionType ?? null,
    revision: fact.revision ?? null,
    docRevision: fact.docRevision ?? null,
    span: fact.span ?? null,
    conditions: fact.conditions ?? [],
    exceptions: fact.exceptions ?? [],
    tags: fact.tags ?? [],
    answersGap: fact.answersGap ?? [],
    negation: Boolean(fact.negation),
    hedge: Boolean(fact.hedge),
    lifecycleStatus: fact.lifecycleStatus ?? null
  });
}

function inferredFactsOf(row) {
  const facts = row?.selectedFacts ?? row?.modes?.inferred?.selectedFacts ?? row?.inferred?.selectedFacts ?? [];
  return facts
    .map(factProjection)
    .sort((left, right) => String(left?.id ?? "").localeCompare(String(right?.id ?? "")));
}

function knownFactsOf(row) {
  return (row?.knownFacts ?? row?.task?.knownFacts ?? [])
    .map(factProjection)
    .sort((left, right) => String(left?.id ?? left ?? "").localeCompare(String(right?.id ?? right ?? "")));
}

export function coverageRowDigest(row) {
  const payload = {
    id: row?.id ?? null,
    question: row?.question ?? row?.task?.question ?? null,
    context: stable(row?.context ?? row?.task?.context ?? {}),
    known: knownFactsOf(row),
    inferred: {
      decision: row?.modes?.inferred?.decision ?? row?.inferred?.decision ?? "abstain",
      facts: inferredFactsOf(row),
      reason: stable(row?.modes?.inferred?.reason ?? row?.inferred?.reason ?? null)
    },
    strict: {
      decision: row?.modes?.strict?.decision ?? row?.strict?.decision ?? "abstain",
      selected: selectedIdsOf(row, "strict"),
      reason: stable(row?.modes?.strict?.reason ?? row?.strict?.reason ?? null)
    },
    checks: (row?.checks ?? row?.review?.checks ?? []).map((check) => stable({ code: check?.code ?? String(check), prompt: check?.prompt ?? null })).sort((left, right) => String(left?.code ?? "").localeCompare(String(right?.code ?? ""))),
    disagree: Boolean(row?.disagree)
  };
  return "sha256:" + sha256(JSON.stringify(stable(payload)));
}

export const COVERAGE_REVIEW_DIMENSIONS = Object.freeze([
  { key: "questionValid", label: "问题有效性", help: "问题、任务背景与当前决策是否清楚且可回答", options: ["yes", "no", "uncertain"], required: true },
  { key: "contextSufficient", label: "上下文充分性", help: "展示的 Agent 上下文与已知知识是否足以判断该决策", options: ["yes", "no", "uncertain"], required: true },
  { key: "decisionAppropriate", label: "决策适当性", help: "系统这次注入或弃权本身是否适合当前决策", options: ["yes", "no", "uncertain"], required: true },
  { key: "factCorrect", label: "事实正确性", help: "选中事实本身是否正确、无条件/版本歪曲；弃权时选不适用", options: ["yes", "no", "uncertain", "not_applicable"], required: true, injectOnly: true },
  { key: "factsNecessary", label: "事实必要性", help: "选中的每一条事实是否都是当前决策真正需要的；弃权时选不适用", options: ["yes", "no", "uncertain", "not_applicable"], required: true, injectOnly: true },
  { key: "factsSufficient", label: "事实充分性", help: "选中事实是否足以支撑下一步决策；弃权时选不适用", options: ["yes", "no", "uncertain", "not_applicable"], required: true, injectOnly: true },
  { key: "retrievalMiss", label: "检索遗漏（独立判断）", help: "完整候选池里是否缺少回答所需的事实；是=存在检索遗漏", options: ["yes", "no", "uncertain"], required: true },
  { key: "selectionMiss", label: "选择遗漏（独立判断）", help: "候选池里是否有必要事实但系统没有选中；是=存在选择遗漏", options: ["yes", "no", "uncertain"], required: true },
  { key: "temporalValidity", label: "时效性", help: "选中事实是否为旧值、过时版本或已被取代；仅在本题时效检查出现时填写", options: ["current", "outdated", "uncertain", "not_applicable"], required: false, checkOnly: true },
  { key: "modeChoice", label: "模式比较", help: "inferred 与 strict 决策不同时哪个更合理；相同则选“相同”", options: ["same", "inferred", "strict", "uncertain"], required: true, disagreeOnly: true },
  { key: "confidence", label: "判断可信度", help: "复核人对本题判断的信心", options: ["high", "medium", "low"], required: true }
]);

const STYLE = [
  ":root{color-scheme:light dark;--bg:#f6f7f9;--card:#fff;--ink:#1d2433;--muted:#667085;--line:#d8dee8;--accent:#2457c5;--warn:#9a3412;--ok:#166534;--soft:#eef2f8}",
  "@media (prefers-color-scheme:dark){:root{--bg:#11151c;--card:#181f2a;--ink:#e6edf7;--muted:#9aa7b8;--line:#2d394a;--accent:#7aa2ff;--warn:#fdba74;--ok:#86efac;--soft:#1e2938}}",
  "*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif}",
  "header{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line);padding:14px 22px}",
  "h1{font-size:19px;margin:0 0 4px}.sub{color:var(--muted);font-size:13px}",
  ".bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:10px}",
  "input[type=text],select,textarea{padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);font:inherit}",
  "button{padding:8px 12px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);cursor:pointer}",
  "button.primary{background:var(--accent);color:#fff;border-color:var(--accent)}button:disabled{opacity:.45;cursor:not-allowed}",
  "main{max-width:1180px;margin:0 auto;padding:18px 18px 90px}.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 18px;margin:16px 0}",
  ".card h2{font-size:17px;margin:0 0 8px;display:flex;gap:8px;flex-wrap:wrap;align-items:center}",
  ".card h3{font-size:14px;margin:16px 0 6px;color:var(--accent)}",
  ".pill{font-size:12px;border:1px solid var(--line);border-radius:999px;padding:2px 8px;color:var(--muted);font-weight:400}",
  ".pill.inject{color:var(--ok);border-color:#86efac}.pill.abstain{color:#92400e;border-color:#fcd34d}.pill.disagree{color:var(--warn);border-color:#fdba74}.pill.na{color:#475569;border-color:#cbd5e1}",
  ".q{font-weight:600;margin:8px 0 10px;font-size:16px}.muted{color:var(--muted);font-size:13px}",
  ".grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media(max-width:820px){.grid{grid-template-columns:1fr}}",
  ".box{background:var(--soft);border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:8px 0}",
  ".box .k{font-weight:600}.mono{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;word-break:break-all}",
  ".facts{margin:8px 0 12px;padding-left:20px}.facts li{margin:8px 0}.facts .meta{color:var(--muted);font-size:12px}",
  ".reason{white-space:pre-wrap;background:var(--soft);border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:13px}",
  ".askrow{display:flex;gap:12px;flex-wrap:wrap;align-items:baseline;border-top:1px dashed var(--line);padding-top:8px;margin-top:8px}",
  ".asklabel{min-width:170px;font-weight:600}.opts{display:flex;gap:10px;flex-wrap:wrap}.opt{display:inline-flex;gap:4px;align-items:center;font-size:14px}",
  ".help{color:var(--muted);font-size:12px;flex-basis:100%}.done{color:var(--ok)}.warn{color:var(--warn)}",
  "details.pool{margin-top:8px}details.pool summary{cursor:pointer;color:var(--accent);font-weight:600}",
  ".poolbar{display:flex;gap:8px;align-items:center;margin:8px 0}.poolbar input{flex:1}",
  ".poollist{max-height:520px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:8px 10px}",
  ".poolitem{padding:6px 0;border-bottom:1px solid var(--line)}.poolitem:last-child{border-bottom:0}",
  ".tag{display:inline-block;font-size:11px;color:var(--muted);border:1px solid var(--line);border-radius:999px;padding:0 6px;margin-left:6px}",
  ".note{width:100%;min-height:54px;margin-top:8px}.invalid{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:10px 0}.invalid input[type=text]{flex:1;min-width:240px}"
].join("\n");

const OPTION_LABEL = { yes: "是", no: "否", uncertain: "不确定", not_applicable: "不适用", high: "高", medium: "中", low: "低", same: "相同", inferred: "inferred", strict: "strict", current: "当前有效", outdated: "过时/被取代" };

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function embed(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

function modeView(mode) {
  if (!mode || typeof mode !== "object") return { decision: "abstain", selected: [], tokens: 0, reason: null, gate: null, groups: [], abstained: [], rejectedGroups: [] };
  return {
    decision: mode.decision === "inject" ? "inject" : "abstain",
    selected: Array.isArray(mode.selected) ? mode.selected : [],
    tokens: Number(mode.tokens ?? 0),
    reason: mode.reason ?? null,
    gate: mode.gate ?? null,
    groups: Array.isArray(mode.groups) ? mode.groups : [],
    abstained: Array.isArray(mode.abstained) ? mode.abstained : [],
    rejectedGroups: Array.isArray(mode.rejectedGroups) ? mode.rejectedGroups : []
  };
}

export function selectCoverageReviewRows(raw, { target = 40 } = {}) {
  const rows = Array.isArray(raw?.rows) ? raw.rows : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  if (Array.isArray(raw?.review?.ids) && raw.review.ids.length) {
    return raw.review.ids.map((id) => byId.get(id)).filter(Boolean).slice(0, target);
  }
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
  return selected.slice(0, target);
}

function previewCandidates(row) {
  const pool = Array.isArray(row.review?.candidatePool) ? row.review.candidatePool : (row.candidateSample ?? []);
  const selectedIds = new Set((row.inferred?.selectedFacts ?? []).map((fact) => fact.id));
  const selected = pool.filter((fact) => selectedIds.has(fact.id));
  const rest = pool.filter((fact) => !selectedIds.has(fact.id));
  return [...selected, ...rest].slice(0, 8);
}

export function buildCoverageReviewRows(raw, tasks, options = {}) {
  const rows = selectCoverageReviewRows(raw, options);
  return {
    rows: rows.map((row) => {
      const task = row.task ?? {};
      const context = task.context ?? {};
      const selectedFacts = row.inferred?.selectedFacts ?? [];
      const built = {
        id: row.id,
        question: task.question ?? row.question ?? row.id,
        needKind: task.needKind ?? row.needKind ?? null,
        gapType: task.gapType ?? row.gapType ?? null,
        entities: task.entities ?? [],
        context: {
          taskSummary: context.taskSummary ?? task.question ?? row.question ?? "",
          nextDecision: context.nextDecision ?? null,
          recentTools: Array.isArray(context.recentTools) ? context.recentTools : [],
          lastError: context.lastError ?? null,
          knownFactIds: Array.isArray(context.knownFactIds) ? context.knownFactIds : []
        },
        knownFacts: Array.isArray(task.knownFacts) ? task.knownFacts : [],
        retrieval: row.retrieval ?? null,
        checks: Array.isArray(row.review?.checks) ? row.review.checks : [],
        candidatePreview: previewCandidates(row),
        candidatePoolCount: Array.isArray(row.review?.candidatePool) ? row.review.candidatePool.length : (row.candidateSample ?? []).length,
        selectedFacts,
        modes: { inferred: modeView(row.inferred), strict: modeView(row.strict) },
        tier2: { ...(row.tier2 ?? {}), decision: "unavailable", participated: false, label: "未参与对照" },
        disagree: Boolean(row.disagree)
      };
      return { ...built, rowDigest: coverageRowDigest(built) };
    }),
    total: raw.rows?.length ?? 0
  };
}

const CLIENT = "(function(){\nvar ROWS=window.__COVERAGE_ROWS__||[];var SPECS=window.__COVERAGE_SPECS__||[];var META=window.__COVERAGE_META__||{};var LABEL=window.__COVERAGE_LABELS__||{};\nvar state={};var view='focus';\nROWS.forEach(function(r){state[r.id]={sampleStatus:'valid',invalidReason:'',notes:'',questionValid:null,contextSufficient:null,factCorrect:null,decisionAppropriate:null,factsNecessary:null,factsSufficient:null,retrievalMiss:null,selectionMiss:null,temporalValidity:null,modeChoice:r.disagree?null:'same',confidence:null};});\nvar byId={};ROWS.forEach(function(r){byId[r.id]=r;});\nfunction rowsForView(){if(view==='all')return ROWS;if(view==='inject')return ROWS.filter(function(r){return r.modes.inferred.decision==='inject';});if(view==='abstain')return ROWS.filter(function(r){return r.modes.inferred.decision!=='inject';});return ROWS.slice(0,8);}\nfunction renderRows(){var root=document.getElementById('root');root.textContent='';rowsForView().forEach(function(r){root.appendChild(card(r));});}\nfunction el(t,c,txt){var n=document.createElement(t);if(c)n.className=c;if(txt!=null)n.textContent=txt;return n;}\nfunction specByKey(k){for(var i=0;i<SPECS.length;i++)if(SPECS[i].key===k)return SPECS[i];return null;}\nfunction applicable(spec,r){if(spec.injectOnly&&r.modes.inferred.decision!=='inject')return false;if(spec.disagreeOnly&&!r.disagree)return false;if(spec.checkOnly&&!(r.checks||[]).some(function(c){return c.code==='temporal_validity';}))return false;return true;}\nfunction requiredFor(r){var keys=['questionValid','contextSufficient','decisionAppropriate','retrievalMiss','selectionMiss','confidence'];if(r.modes.inferred.decision==='inject')keys.push('factCorrect','factsNecessary','factsSufficient');if(r.disagree)keys.push('modeChoice');if((r.checks||[]).some(function(c){return c.code==='temporal_validity';}))keys.push('temporalValidity');return keys;}\nfunction complete(id){var s=state[id];if(s.sampleStatus==='invalid_sample')return s.invalidReason.trim().length>0;var req=requiredFor(byId[id]);for(var i=0;i<req.length;i++)if(!s[req[i]])return false;return true;}\nvar progress=document.getElementById('progress'),download=document.getElementById('download'),reviewer=document.getElementById('reviewer'),sourceSel=document.getElementById('labelSource');\nfunction refresh(){var done=ROWS.filter(function(r){return complete(r.id);}).length;progress.textContent=done+' / '+ROWS.length+' 已填写';progress.className=done===ROWS.length?'done':'muted';download.disabled=done!==ROWS.length||!reviewer.value.trim();}\nfunction radio(rowId,spec){var wrap=el('div','askrow');wrap.appendChild(el('span','asklabel',spec.label));var opts=el('span','opts');spec.options.forEach(function(v){var lab=el('label','opt');var input=document.createElement('input');input.type='radio';input.name=rowId+'-'+spec.key;input.value=v;input.checked=state[rowId][spec.key]===v;input.addEventListener('change',function(){state[rowId][spec.key]=v;refresh();});lab.appendChild(input);lab.appendChild(document.createTextNode(' '+LABEL[v]));opts.appendChild(lab);});wrap.appendChild(opts);if(spec.help)wrap.appendChild(el('span','help',spec.help));return wrap;}\nfunction factMeta(f){var parts=[];if(f.sourceUri)parts.push('来源 '+f.sourceUri);if(f.evidenceLevel)parts.push('证据 '+f.evidenceLevel);if(f.assertionType)parts.push('类型 '+f.assertionType);if(f.revision)parts.push('revision '+f.revision);if(f.docRevision)parts.push('docRevision '+f.docRevision);if(f.span)parts.push('span '+f.span[0]+'-'+f.span[1]);if(f.conditions&&f.conditions.length)parts.push('条件 '+f.conditions.join('；'));if(f.exceptions&&f.exceptions.length)parts.push('例外 '+f.exceptions.join('；'));if(f.tags&&f.tags.length)parts.push('标签 '+f.tags.join('、'));if(f.answersGap&&f.answersGap.length)parts.push('answersGap '+f.answersGap.join('、'));if(f.negation)parts.push('否定');if(f.hedge)parts.push('不确定');if(f.lifecycleStatus)parts.push('生命周期 '+f.lifecycleStatus);return parts.join(' · ');}\nfunction factBlock(f,index){var box=el('div','box');var head=el('div',null,'#'+(index+1)+' '+f.id+(f.nativeId?' / '+f.nativeId:''));head.style.fontWeight='600';box.appendChild(head);box.appendChild(el('div',null,f.statement||'(missing statement)'));box.appendChild(el('div','muted',factMeta(f)));if(f.lifecycleEvidence)box.appendChild(el('div','muted',f.lifecycleEvidence));return box;}\nfunction gateBlock(gate){var box=el('div','box');if(!gate){box.appendChild(el('div','muted','未记录 gate 详情'));return box;}box.appendChild(el('div','k','必要性门：'+(gate.ok?'通过':'拒绝')));box.appendChild(el('div','muted','covered='+gate.coveredCount+' · rejected='+gate.rejectedCount+' · maxConfidence='+(gate.maxConfidence||0)));if(gate.covered&&gate.covered.length){var ul=el('ul','facts');gate.covered.forEach(function(c){var li=el('li',null,c.id+'：'+(c.statement||'').slice(0,180));li.appendChild(el('div','meta','confidence '+c.confidence+' · '+c.method));ul.appendChild(li);});box.appendChild(ul);}if(gate.rejectionReasons){box.appendChild(el('div','muted','拒绝原因：'+Object.keys(gate.rejectionReasons).map(function(k){return k+'×'+gate.rejectionReasons[k];}).join('，')));}return box;}\nfunction modeBlock(m,label){var box=el('div','box');box.appendChild(el('div','k',label+'：'+(m.decision==='inject'?'注入':'弃权')+' / '+m.tokens+' tokens'));box.appendChild(el('div','muted','选中 '+((m.selected&&m.selected.length)?m.selected.join(', '):'无')));if(m.reason)box.appendChild(el('div','reason','原因：'+(m.reason.code||'')+(m.reason.detail?' — '+m.reason.detail:'')));if(m.groups&&m.groups.length){box.appendChild(el('div','muted','组：'+m.groups.map(function(g){return '['+g.factIds.join(',')+'] '+(g.score&&g.score.tokens?g.score.tokens+'t':'');}).join('; ')));}box.appendChild(gateBlock(m.gate));return box;}\nfunction contextBlock(r){var box=el('div','box');var c=r.context||{};box.appendChild(el('div','k','当前认知上下文'));box.appendChild(el('div','muted','任务摘要：'+(c.taskSummary||'（空）')));box.appendChild(el('div','muted','下一步决策：'+(c.nextDecision||'（未记录）')));box.appendChild(el('div','muted','最近工具：'+((c.recentTools&&c.recentTools.length)?c.recentTools.join(' → '):'（无）')));box.appendChild(el('div','muted','最近错误：'+(c.lastError||'（无）')));if(r.knownFacts&&r.knownFacts.length){box.appendChild(el('div','k','已知知识（'+r.knownFacts.length+' 条）'));var ul=el('ul','facts');r.knownFacts.forEach(function(f){var li=el('li',null,f.id+'：'+(f.statement||''));li.appendChild(el('div','meta',factMeta(f)));ul.appendChild(li);});box.appendChild(ul);}else{box.appendChild(el('div','muted','已知知识：无（knownFactIds 为空）'));}return box;}\nfunction retrievalBlock(r){var box=el('div','box');var q=r.retrieval;if(!q){box.appendChild(el('div','muted','未记录检索详情'));return box;}box.appendChild(el('div','k','检索'));box.appendChild(el('div','muted','query：'+(q.query||'（空）')));box.appendChild(el('div','muted','route='+q.route+' · maxTopics='+q.maxTopics+' · scope='+q.scope+(q.error?' · 错误='+q.error:'')));if(q.topicUris&&q.topicUris.length){box.appendChild(el('div','muted','topic：'+q.topicUris.join(', ')));}return box;}\nfunction poolBlock(r){var box=el('div','box');box.appendChild(el('div','muted','候选池共 '+r.candidatePoolCount+' 条；页面只列 8 条预览（选中事实优先），完整池保存在 raw 审计 JSON。'));var list=el('div','poollist');if(!r.candidatePreview||!r.candidatePreview.length){list.appendChild(el('div','muted','无候选预览'));}else{r.candidatePreview.forEach(function(f){var item=el('div','poolitem');var head=el('div',null,f.id+'：'+(f.statement||'(missing)'));if((r.modes.inferred.selected||[]).indexOf(f.id)>=0)head.appendChild(el('span','pill inject','选中'));item.appendChild(head);item.appendChild(el('div','muted',factMeta(f)));list.appendChild(item);});}box.appendChild(list);return box;}\nfunction card(r){var c=el('section','card');var h=el('h2',null,r.id);h.appendChild(el('span','pill '+r.modes.inferred.decision,'inferred：'+(r.modes.inferred.decision==='inject'?'注入':'弃权')));h.appendChild(el('span','pill '+r.modes.strict.decision,'strict：'+(r.modes.strict.decision==='inject'?'注入':'弃权')));if(r.disagree)h.appendChild(el('span','pill disagree','模式分歧'));h.appendChild(el('span','pill na','Tier2：未参与对照'));c.appendChild(h);c.appendChild(el('div','q',r.question));c.appendChild(el('div','muted','needKind='+r.needKind+' · gapType='+r.gapType+' · entities='+((r.entities&&r.entities.length)?r.entities.join(', '):'（无）')));c.appendChild(el('h3',null,'1. 任务与当前决策'));c.appendChild(contextBlock(r));if(r.checks&&r.checks.length){var cb=el('div','box');cb.appendChild(el('div','k','本题专项检查'));r.checks.forEach(function(x){cb.appendChild(el('div',null,'• '+(x.prompt||x.code)));});c.appendChild(cb);}c.appendChild(el('h3',null,'2. 三种模式决策（Tier2 明确未参与）'));var grid=el('div','grid');grid.appendChild(modeBlock(r.modes.inferred,'inferred'));grid.appendChild(modeBlock(r.modes.strict,'strict'));c.appendChild(grid);c.appendChild(el('h3',null,'3. 实际选中的完整事实'));if(r.selectedFacts&&r.selectedFacts.length){r.selectedFacts.forEach(function(f,i){c.appendChild(factBlock(f,i));});}else{c.appendChild(el('div','box','未注入任何事实（弃权）。'));}c.appendChild(el('h3',null,'4. 注入/弃权原因'));var rb=el('div','reason');rb.textContent='inferred：'+(r.modes.inferred.reason?JSON.stringify(r.modes.inferred.reason,null,2):'未记录')+'\\n\\nstrict：'+(r.modes.strict.reason?JSON.stringify(r.modes.strict.reason,null,2):'未记录');c.appendChild(rb);c.appendChild(retrievalBlock(r));c.appendChild(el('h3',null,'5. 候选事实（8 条预览，选中优先）'));c.appendChild(poolBlock(r));c.appendChild(el('h3',null,'6. 独立复核（证据不足请选不确定或标记无效样本）'));var invalid=el('div','invalid');var cbx=document.createElement('input');cbx.type='checkbox';var lab=el('label','opt');lab.appendChild(cbx);lab.appendChild(document.createTextNode(' 此样本无效（问题/上下文/候选/事实本身不可判定）'));invalid.appendChild(lab);var reason=document.createElement('input');reason.type='text';reason.placeholder='标记无效时必须填写原因';reason.value=state[r.id].invalidReason||'';cbx.addEventListener('change',function(){state[r.id].sampleStatus=cbx.checked?'invalid_sample':'valid';reason.disabled=!cbx.checked;refresh();});reason.addEventListener('input',function(){state[r.id].invalidReason=reason.value;refresh();});reason.disabled=!cbx.checked;invalid.appendChild(reason);c.appendChild(invalid);SPECS.forEach(function(spec){if(!applicable(spec,r))return;c.appendChild(radio(r.id,spec));});var note=document.createElement('textarea');note.className='note';note.placeholder='备注（可选）';note.value=state[r.id].notes||'';note.addEventListener('input',function(){state[r.id].notes=note.value;});c.appendChild(note);return c;}\nrenderRows();\nvar viewSel=document.getElementById('view');viewSel.addEventListener('change',function(){view=viewSel.value;renderRows();});\nreviewer.addEventListener('input',refresh);sourceSel.addEventListener('change',refresh);\ndownload.addEventListener('click',function(){var answers={};ROWS.forEach(function(r){answers[r.id]=Object.assign({rowDigest:r.rowDigest},state[r.id]);});var payload={schemaVersion:2,kind:'coverage-review-answers',labelSource:sourceSel.value,reviewer:reviewer.value.trim(),reviewedAt:new Date().toISOString(),source:META.rawPath,answers:answers};var blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});var a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=META.downloadName;document.body.appendChild(a);a.click();document.body.removeChild(a);});\ndocument.getElementById('reset').addEventListener('click',function(){if(confirm('清除本次填写？'))location.reload();});refresh();\n})();";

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
    '  <div class="sub">本次复核 ' + rows.length + " 条（对照集共 " + total + " 条）。机器期望与数据集标签已隐藏；每条的选中事实正文、来源、证据、条件、8 条候选预览、决策原因与 gate 诊断均已附上；完整候选池保留在 raw 审计 JSON。页面默认只显示重点 8 条，切换“全部”可看完整 40 条（coverage 门禁需至少 30 条人工复核）。Tier2 未参与本次对照。外部模型复核不计入 human_review，不能放行 coverage-quality。生成时间：" + esc(generatedAt) + "</div>",
    '  <div class="bar">',
    '    <select id="view">',
    '      <option value="focus">重点 8 条（默认）</option>',
    '      <option value="all">全部 ' + rows.length + ' 条（coverage 门禁需至少 30 条）</option>',
    '      <option value="inject">仅注入 ' + rows.filter((r) => r.modes.inferred.decision === "inject").length + ' 条</option>',
    '      <option value="abstain">仅弃权 ' + rows.filter((r) => r.modes.inferred.decision !== "inject").length + ' 条</option>',
    "    </select>",
    '    <input id="reviewer" type="text" placeholder="复核人（必填；模型复核请注明）" autocomplete="off">',
    '    <select id="labelSource">',
    '      <option value="external_llm_review">external_llm_review（外部模型复核，不计 human）</option>',
    '      <option value="human_review">human_review（人工独立复核）</option>',
    "    </select>",
    '    <span id="progress" class="muted">0 / ' + rows.length + " 已填写</span>",
    '    <button id="download" class="primary" disabled>下载 ' + esc(downloadName) + "</button>",
    '    <button id="reset">重置</button>',
    "  </div>",
    "</header>",
    '<main id="root"></main>',
    "<script>",
    "window.__COVERAGE_ROWS__ = " + embed(rows) + ";",
    "window.__COVERAGE_SPECS__ = " + embed(specs) + ";",
    "window.__COVERAGE_LABELS__ = " + embed(OPTION_LABEL) + ";",
    "window.__COVERAGE_META__ = " + embed({ generatedAt, rawPath, downloadName }) + ";",
    "</script>",
    "<script>" + CLIENT + "</script>",
    "</body>",
    "</html>"
  ].join("\n") + "\n";
}

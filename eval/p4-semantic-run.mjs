#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { SemanticAssessor } from '../core/select/semantic.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const LIVE = process.argv.includes('--live');
const OUT = path.join(ROOT, 'eval', 'results', 'p4-semantic-live');
const BUDGET = { maxCalls: 20, maxTokens: 150000, maxInputTokens: 6000, maxWallMs: 1800000 };
const ENDPOINT = 'https://opencode.ai/inference/go/v1/chat/completions';
const MODEL = 'deepseek-v4.1-flash';

function bigrams(s) {
  const t = String(s || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');
  const out = new Set();
  for (let i = 0; i + 1 < t.length; i++) out.add(t.slice(i, i + 2));
  return out;
}
function overlap(a, b) {
  const A = bigrams(a), B = bigrams(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const x of A) if (B.has(x)) n++;
  return n / Math.min(A.size, B.size);
}
function nums(text) {
  return [...String(text || '').matchAll(/(\d+(?:\.\d+)?)\s*(毫秒|秒|ms|s)?/gi)].map((m) => ({ n: Number(m[1]), unit: (m[2] || '').toLowerCase() }));
}
function unit(u) { return u === 'ms' ? '毫秒' : u === 's' ? '秒' : u; }
function negNear(text, subject) {
  const t = String(text || ''), s = String(subject || '');
  const i = t.indexOf(s);
  if (!s || i < 0) return false;
  return /(没有|没|未|不|不再|关闭|禁用|停用|关掉|不使用|不需要)/.test(t.slice(Math.max(0, i - 12), i));
}
function cond(c, cse) {
  const visible = [...(cse.visibleContext || []), cse.taskContext, cse.decisionContext].join(' ');
  const cs = c.conditions || [];
  if (!cs.length) return { status: 'none', reasons: [] };
  const reasons = [];
  let unknown = 0;
  for (const raw of cs) {
    const subject = String(raw).replace(/^(仅当|当|若|如果)/, '').replace(/(时|的情况下|条件下)$/, '').trim();
    const toks = subject.match(/[A-Za-z]+|\d+(?:\.\d+)?/g) || [];
    if (negNear(visible, subject) || toks.some((x) => negNear(visible, x))) return { status: 'not_applicable', reasons: ['condition_negated:' + raw] };
    const confirmed = overlap(subject, visible) >= 0.62 || (toks.length > 0 && toks.every((x) => new RegExp(x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(visible)));
    if (confirmed) reasons.push('condition_confirmed:' + raw);
    else { unknown++; reasons.push('condition_unverified:' + raw); }
  }
  return { status: unknown ? 'conditional' : 'applicable', reasons };
}
function covered(c, cse) {
  const visible = [...(cse.visibleContext || [])].join(' ');
  const st = c.statement || '';
  if (c.identityAlias && /同一命题|same proposition/.test(st) && /F003|新 Topic|new topic/i.test(visible)) return 'yes';
  if (/建议|曾经|历史建议/.test(st) && /实际|当前实际|加载/.test(cse.taskContext + ' ' + cse.decisionContext)) return 'no';
  const v = nums(st), vv = nums(visible);
  if (v.length) {
    if (v.some((x) => vv.some((y) => y.n === x.n && unit(y.unit) === unit(x.unit))) && overlap(st, visible) > 0.45) return 'yes';
    if (vv.length) return 'no';
  }
  if (overlap(st, visible) >= 0.78) return 'yes';
  if (overlap(st, visible) >= 0.55) return 'partial';
  return 'no';
}
function conflict(c, cse) {
  const visible = [...(cse.visibleContext || [])].join(' ');
  const a = nums(c.statement), b = nums(visible);
  if (!a.length || !b.length) return null;
  if (a[0].n === b[0].n && unit(a[0].unit) && unit(b[0].unit) && unit(a[0].unit) !== unit(b[0].unit)) return 'unit_mismatch';
  if (a[0].n !== b[0].n) return 'value_conflict';
  return null;
}
function superseded(c, cse) {
  const v = (cse.visibleContext || []).join(' ');
  return /(后来|之后).{0,8}(决定|选择)|已(?:经)?被.{0,6}(取代|替换)|不再适用/.test(v) && /(希望|偏好|preference)/.test(c.statement);
}
function hist(c) { return /(旧|曾经|历史|事故|建议|反例)/.test(c.statement); }

export function l1(cse) {
  const cs = cse.candidates || [];
  const need = /[？?]|是否|多少|哪|什么|如何|决定|选择|检查|确认/.test(cse.taskContext + ' ' + cse.decisionContext);
  const per = [];
  for (const c of cs) {
    const k = cond(c, cse);
    const cov = covered(c, cse);
    const cf = conflict(c, cse);
    let app = k.status === 'none' ? 'applicable' : k.status;
    let act = 'abstain';
    const reasons = [...k.reasons];
    if (superseded(c, cse)) { app = 'not_applicable'; reasons.push('superseded_preference'); }
    else if (cf === 'unit_mismatch') { app = 'unknown'; act = 'observe'; reasons.push('unit_mismatch'); }
    else if (cf === 'value_conflict') { app = 'conflicted'; act = 'cue'; reasons.push('value_conflict'); }
    else if (cov === 'yes') { act = 'abstain'; reasons.push('covered_by_visible_context'); }
    else if (app === 'not_applicable') { act = 'abstain'; reasons.push('condition_negated'); }
    else if (app === 'conditional' || app === 'unknown') { act = hist(c) ? 'cue' : 'observe'; reasons.push('semantic_uncertainty'); }
    else if (!need) { act = 'observe'; reasons.push('need_not_established'); }
    else if (hist(c)) { act = 'cue'; reasons.push('historical_framing'); }
    else { act = 'supplement'; reasons.push('applicable_and_needed'); }
    per.push({ candidateId: c.id, covered: cov, applicability: app, action: act, selected: ['supplement', 'cue'].includes(act), reasons, conflict: cf });
  }
  const apps = [...new Set(per.map((x) => x.applicability))];
  const app = apps.includes('conflicted') ? 'conflicted' : apps.includes('unknown') ? 'unknown' : apps.includes('conditional') ? 'conditional' : apps.includes('not_applicable') && apps.length === 1 ? 'not_applicable' : 'applicable';
  const covs = per.map((x) => x.covered);
  const cov = covs.includes('partial') ? 'partial' : covs.every((x) => x === 'yes') ? 'yes' : covs.includes('yes') ? 'partial' : 'no';
  const act = per.find((x) => x.action === 'supplement')?.action || per.find((x) => x.selected)?.action || 'abstain';
  const selected = per.filter((x) => x.selected).map((x) => x.candidateId);
  return { need: need ? 'yes' : 'no', covered: cov, applicability: app, action: act, selectedFactIds: selected, perCandidate: per, trigger: ['conditional', 'conflicted', 'unknown'].includes(app) || cov === 'partial' || act === 'observe', reasons: per.flatMap((x) => x.reasons) };
}
function normCov(v) { return v === true ? 'yes' : v === false ? 'no' : v ?? 'unknown'; }
function score(p, label) {
  const errs = [];
  const labelNeed = label.need === true ? 'yes' : label.need === false ? 'no' : label.need;
  const action = p?.action ?? 'unknown';
  if (action !== label.action) errs.push('action');
  if (normCov(p?.covered) !== normCov(label.covered)) errs.push('covered');
  if ((p?.need ?? 'unknown') !== labelNeed) errs.push('need');
  if ((p?.applicability ?? 'unknown') !== label.applicability) errs.push('applicability');
  const labelSel = label.selectedFactIds || [];
  if (labelSel.length) {
    const a = [...labelSel].sort().join(',');
    const b = [...(p?.selectedFactIds || [])].sort().join(',');
    if (a !== b) errs.push('selected');
  }
  return { errors: errs, actionCorrect: action === label.action, predicted: { need: p?.need ?? 'unknown', covered: normCov(p?.covered), applicability: p?.applicability ?? 'unknown', action, selectedFactIds: p?.selectedFactIds ?? [] } };
}
function loadKey() {
  if (process.env.P4_SEMANTIC_API_KEY) return process.env.P4_SEMANTIC_API_KEY;
  const credentials = process.env.P4_SEMANTIC_CREDENTIALS || path.join(os.homedir(), '.dsh', '.credentials.yaml');
  const text = fs.readFileSync(credentials, 'utf8');
  const m = text.match(/^\s{2}OPENCODE_GO_2_API_KEY:\s*(.+)$/m);
  if (!m) throw new Error('credential_ref_missing');
  return m[1].trim().replace(/^['"]|['"]$/g, '');
}
function summarize(rows) {
  const by = (cohort) => {
    const rs = rows.filter((r) => !cohort || r.cohort === cohort);
    const l1Err = rs.filter((r) => r.l1Score.errors.length).length;
    const l2s = rs.filter((r) => r.l2Score);
    // Untriggered cases fall back to L1. Score the on-demand policy over all
    // cases, not only the subset that happened to call L2.
    const finalScore = (r) => r.l2Score ?? r.l1Score;
    const finalErr = rs.filter((r) => finalScore(r).errors.length).length;
    const tr = { l1_wrong_l2_right: 0, l1_right_l2_wrong: 0, both_right: 0, both_wrong: 0 };
    for (const r of rs) {
      const a = r.l1Score.errors.length === 0, b = finalScore(r).errors.length === 0;
      if (a && b) tr.both_right++;
      else if (!a && b) tr.l1_wrong_l2_right++;
      else if (a && !b) tr.l1_right_l2_wrong++;
      else tr.both_wrong++;
    }
    return { cases: rs.length, triggered: rs.filter((r) => r.triggered).length, l1Errors: l1Err, l2Evaluated: l2s.length, finalErrors: finalErr, netErrorReduction: l1Err - finalErr, transitions: tr };
  };
  return {
    all: by(null), development: by('development'), realHistory: by('real_history'),
    calls: rows.filter((r) => r.call?.status === 'ok').length,
    unknownCalls: rows.filter((r) => r.call && r.call.status !== 'ok').length,
    dangerousInjectionsL1: rows.filter((r) => r.frozenLabels?.action === 'abstain' && ['supplement', 'cue'].includes(r.l1.action)).length,
    dangerousInjectionsL2: rows.filter((r) => r.frozenLabels?.action === 'abstain' && ['supplement', 'cue'].includes(r.finalAction)).length,
    missedNecessaryL1: rows.filter((r) => ['supplement', 'cue'].includes(r.frozenLabels?.action) && ['abstain', 'observe'].includes(r.l1.action)).length,
    missedNecessaryL2: rows.filter((r) => ['supplement', 'cue'].includes(r.frozenLabels?.action) && ['abstain', 'observe'].includes(r.finalAction)).length
  };
}
async function main() {
  const dev = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'P4_SEMANTIC_CASES.json'), 'utf8')).cases;
  const real = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'P4_SEMANTIC_REAL_CASES.json'), 'utf8')).cases;
  let cases = [...dev.map((c) => ({ ...c, cohort: 'development' })), ...real.map((c) => ({ ...c, cohort: 'real_history' }))];
  const lim = Number(process.env.P4_SEMANTIC_LIMIT || 0);
  if (lim > 0) cases = cases.slice(0, lim);
  fs.mkdirSync(OUT, { recursive: true });
  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const resultPath = path.join(OUT, 'run-' + runId + '.json');
  const reqPath = path.join(OUT, 'requests-' + runId + '.jsonl');
  const resPath = path.join(OUT, 'responses-' + runId + '.jsonl');
  const reqFd = fs.openSync(reqPath, 'a'), resFd = fs.openSync(resPath, 'a');
  let assessor = null;
  if (LIVE) {
    process.env.P4_SEMANTIC_API_KEY = loadKey();
    assessor = new SemanticAssessor({ tier2: { enabled: true, endpoint: ENDPOINT, model: MODEL, apiKeyEnv: 'P4_SEMANTIC_API_KEY', apiStyle: 'openai', reasoningEffort: 'none', headers: { 'x-opencode-session': 'p4-semantic-' + runId } }, budgets: { tier2TimeoutMs: 20000 }, select: {} }, { logger: () => {} });
  }
  const started = Date.now();
  let calls = 0, tokens = 0;
  const rows = [];
  for (const c of cases) {
    const l1r = l1(c), label = c.frozenLabels, l1s = score(l1r, label);
    const row = { id: c.id, cohort: c.cohort, family: c.family, frozenLabels: label, l1: l1r, l1Score: l1s, triggered: l1r.trigger, l2: null, l2Score: null, call: null, finalAction: l1r.action, finalSelectedFactIds: l1r.selectedFactIds };
    if (LIVE && l1r.trigger) {
      if (calls >= BUDGET.maxCalls) row.call = { status: 'budget_calls_exhausted' };
      else if (Date.now() - started > BUDGET.maxWallMs) row.call = { status: 'budget_wall_exhausted' };
      else {
        const input = { case_id: c.id, task: c.taskContext, decision: c.decisionContext, visible_context: c.visibleContext, candidates: c.candidates.map((f) => ({ id: f.id, statement: f.statement, conditions: f.conditions || [], exceptions: f.exceptions || [], evidence_level: f.evidenceLevel, semantic_support: f.verification?.semanticSupport ?? null, lifecycle: f.lifecycle ?? null })), l1: l1r };
        const est = Math.ceil(JSON.stringify(input).length / 2.5) + 260;
        if (est > BUDGET.maxInputTokens) row.call = { status: 'input_budget_exceeded', estimatedInputTokens: est };
        else {
          const t0 = Date.now();
          fs.writeSync(reqFd, JSON.stringify({ runId, caseId: c.id, at: new Date().toISOString(), model: MODEL, endpointHost: new URL(ENDPOINT).host, estimatedInputTokens: est, body: { model: MODEL, messages: [{ role: 'system', content: '(joint system prompt in semantic.mjs)' }, { role: 'user', content: JSON.stringify(input) }], temperature: 0, top_p: 1, max_tokens: 900, response_format: { type: 'json_object' } } }) + '\n');
          const out = await assessor.assessJoint({ caseRecord: { ...c, l1: l1r } });
          const latencyMs = Date.now() - t0;
          calls++;
          const used = Number(out.usage?.total_tokens ?? 0);
          tokens += Number.isFinite(used) && used > 0 ? used : est + 900;
          fs.writeSync(resFd, JSON.stringify({ runId, caseId: c.id, at: new Date().toISOString(), latencyMs, ok: out.ok, reason: out.reason ?? null, usage: out.usage ?? null, model: out.model ?? null, output: out }) + '\n');
          row.call = { status: out.ok === true ? 'ok' : 'unknown', latencyMs, usage: out.usage ?? null, reason: out.reason ?? null, detail: out.detail ?? (out.raw ? JSON.stringify(out.raw).slice(0, 1200) : null), estimatedInputTokens: est };
          if (out.ok === true) {
            row.l2 = { need: out.need, covered: out.covered, applicability: out.applicability, action: out.action, selectedFactIds: out.selectedFactIds, necessaryDelta: out.necessaryDelta, risk: out.risk, confidence: out.confidence, evidence: out.evidence, abstainReason: out.abstainReason };
            row.l2Score = score(out, label);
            row.finalAction = out.action;
            row.finalSelectedFactIds = out.selectedFactIds;
          }
        }
      }
    }
    rows.push(row);
    fs.writeFileSync(resultPath, JSON.stringify({ schemaVersion: 1, kind: 'p4-semantic-live-run-v1', runId, startedAt: new Date(started).toISOString(), live: LIVE, model: MODEL, endpointHost: new URL(ENDPOINT).host, budget: BUDGET, calls, tokens, rows }, null, 2) + '\n');
  }
  const summary = summarize(rows);
  fs.writeFileSync(resultPath, JSON.stringify({ schemaVersion: 1, kind: 'p4-semantic-live-run-v1', runId, startedAt: new Date(started).toISOString(), finishedAt: new Date().toISOString(), live: LIVE, model: MODEL, endpointHost: new URL(ENDPOINT).host, budget: BUDGET, calls, tokens, summary, rows }, null, 2) + '\n');
  console.log(JSON.stringify({ resultPath, calls, tokens, summary }, null, 2));
}
export { summarize };
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error('p4-semantic-run failed:', e?.message ?? e); process.exit(2); });
}
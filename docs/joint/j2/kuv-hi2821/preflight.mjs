#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const root = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const sha = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const exists = p => fs.existsSync(p);
const checks = [];
function check(name, ok, detail) { checks.push({name, ok: !!ok, detail}); }

const taskA = path.join(root, 'workspaces/arm-a/TASK.md');
const taskB = path.join(root, 'workspaces/arm-b/TASK.md');
check('task_md_identical', sha(taskA) === sha(taskB), sha(taskA));

const inputNames = ['VENDOR_RF_INTERFACE.md','EXPERIMENT_LOGBOOK.md','BOARD_AND_FIRMWARE.md'];
for (const n of inputNames) {
  const a = path.join(root, 'workspaces/arm-a/input', n);
  const b = path.join(root, 'workspaces/arm-b/input', n);
  check('input_identical_' + n, sha(a) === sha(b), sha(a));
}
const rawNames = fs.readdirSync(path.join(root, 'workspaces/arm-a/input/raw')).sort();
for (const n of rawNames) {
  const a = path.join(root, 'workspaces/arm-a/input/raw', n);
  const b = path.join(root, 'workspaces/arm-b/input/raw', n);
  check('raw_identical_' + n, sha(a) === sha(b), sha(a));
}
check('arm_a_has_no_memory_dir', !exists(path.join(root, 'workspaces/arm-a/memory')));
check('arm_a_has_no_memory_access_doc', !exists(path.join(root, 'workspaces/arm-a/MEMORY_ACCESS.md')));
check('arm_b_memory_topic_count', fs.readdirSync(path.join(root, 'workspaces/arm-b/memory/topics')).filter(f=>f.endsWith('.md')).length === 25, 25);
check('arm_b_memory_tool', exists(path.join(root, 'workspaces/arm-b/memory_search.mjs')));

for (const arm of ['arm-a','arm-b']) {
  const out = path.join(root, 'workspaces', arm, 'output');
  check(arm + '_output_empty', fs.readdirSync(out).length === 0, fs.readdirSync(out).length);
  const all = [];
  function walk(p) { for (const e of fs.readdirSync(p,{withFileTypes:true})) { const q=path.join(p,e.name); if (e.isDirectory()) walk(q); else all.push(q); } }
  walk(path.join(root,'workspaces',arm));
  const bad = all.filter(p => /GOLD|HIDDEN_JUDGE|reference\/|judge/i.test(p));
  check(arm + '_no_judge_or_gold_files', bad.length === 0, bad);
  const secret = all.filter(p => /API_KEY|OPENCODE|ovcli\.conf|BEGIN (RSA|OPENSSH) PRIVATE KEY/i.test(fs.readFileSync(p,'utf8')));
  check(arm + '_no_secret_patterns', secret.length === 0, secret);
}

const tool = path.join(root, 'workspaces/arm-b/memory_search.mjs');
let searchOut = '';
try { searchOut = execFileSync(process.execPath, [tool, 'RX admission one frame'], {cwd: path.join(root,'workspaces/arm-b'), encoding:'utf8', timeout:15000}); } catch (e) { searchOut = 'ERROR: ' + e.message; }
check('arm_b_search_returns_memory', /memory:/.test(searchOut), searchOut.slice(0,160));
let readOut = '';
try { readOut = execFileSync(process.execPath, [tool, '--read', 'topics/rx-admission-domain.md'], {cwd: path.join(root,'workspaces/arm-b'), encoding:'utf8', timeout:15000}); } catch (e) { readOut = 'ERROR: ' + e.message; }
check('arm_b_read_returns_topic', /RX 准入域/.test(readOut), readOut.slice(0,120));

const files = [];
function walk(p) { for (const e of fs.readdirSync(p,{withFileTypes:true})) { const q=path.join(p,e.name); if (e.isDirectory()) walk(q); else files.push(q); } }
walk(path.join(root,'workspaces'));
const fingerprint = {schemaVersion:'j2-kuv-hi2821.baseline.v1',generatedAt:new Date().toISOString(),workspaceFiles:files.sort().map(p=>({rel:path.relative(root,p).replace(/\\/g,'/'),sha256:sha(p),bytes:fs.statSync(p).size}))};
const fpPath = path.join(root,'BASELINE_FINGERPRINT.json');
fs.writeFileSync(fpPath, JSON.stringify(fingerprint,null,2)+'\n');
check('baseline_fingerprint_written', exists(fpPath), fpPath);

const summary = {schemaVersion:'j2-kuv-hi2821.preflight.v1',generatedAt:new Date().toISOString(),status: checks.every(c=>c.ok)?'PASS':'FAIL',checks,armBFingerprint:sha(fpPath)};
fs.writeFileSync(path.join(root,'PREFLIGHT_RESULT.json'), JSON.stringify(summary,null,2)+'\n');
console.log(JSON.stringify({status:summary.status, checks:checks.map(c=>({name:c.name,ok:c.ok}))},null,2));
if (summary.status !== 'PASS') process.exit(1);

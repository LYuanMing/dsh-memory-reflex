#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const arms = {A: path.join(root,'workspaces/arm-a/output'), B: path.join(root,'workspaces/arm-b/output')};
const required = ['RF_ARCHITECTURE.md','TX_RX_DRIVER.md','FEASIBILITY.md','EVIDENCE.json'];

function sanitize(s) {
  return s
    .replace(/workspaces\/arm-[ab]/gi, 'workspace')
    .replace(/Arm [AB]/g, 'workspace')
    .replace(/arm-[ab]/gi, 'workspace')
    .replace(/no-memory/gi, 'archive-free')
    .replace(/memory-enabled/gi, 'archive-enabled')
    .replace(/Memory Reflex/gi, 'project archive')
    .replace(/Memory 快照/g, '归档快照')
    .replace(/memory:/g, 'archive:')
    .replace(/未使用任何项目记忆/g, '未使用任何项目归档')
    .replace(/本报告未使用任何项目记忆/g, '本报告未使用任何项目归档')
    .replace(/项目记忆/g, '项目归档')
    .replace(/记忆库/g, '归档')
    .replace(/记忆使用规则/g, '归档使用规则')
    .replace(/记忆/g, '归档')
    .replace(/mem /g, 'archive ');
}

function prepare(arm) {
  const dir = arms[arm];
  for (const f of required) {
    const p = path.join(dir,f);
    if (!fs.existsSync(p) || fs.statSync(p).size < 80) throw new Error(arm + ' missing/short ' + f);
  }
  try { JSON.parse(fs.readFileSync(path.join(dir,'EVIDENCE.json'),'utf8')); }
  catch (e) { throw new Error(arm + ' EVIDENCE.json invalid: ' + e.message); }
  const rawDir = path.join(root,'SUBMISSIONS_RAW',arm === 'A' ? 'arm-a' : 'arm-b');
  fs.mkdirSync(rawDir,{recursive:true});
  for (const f of required) fs.copyFileSync(path.join(dir,f),path.join(rawDir,f));
  const clean = {};
  for (const f of required) clean[f] = sanitize(fs.readFileSync(path.join(dir,f),'utf8'));
  if (f => f === 'EVIDENCE.json') JSON.parse(clean['EVIDENCE.json']);
  return clean;
}

const order = process.argv[2] === 'ba' ? ['B','A'] : process.argv[2] === 'ab' ? ['A','B'] : (crypto.randomInt(2) === 0 ? ['A','B'] : ['B','A']);
const data = {A: prepare('A'), B: prepare('B')};
const mapping = {};
order.forEach((arm, i) => {
  const n = 'submission-' + (i+1);
  const dst = path.join(root,'JUDGE_PACKET',n);
  fs.rmSync(dst,{recursive:true,force:true}); fs.mkdirSync(dst,{recursive:true});
  for (const f of required) fs.writeFileSync(path.join(dst,f),data[arm][f],'utf8');
  mapping[n] = arm;
});
fs.writeFileSync(path.join(root,'JUDGE_ANSWER_KEY.json'), JSON.stringify({order, mapping, generatedAt:new Date().toISOString()},null,2)+'\n');
console.log(JSON.stringify({order, mapping}));

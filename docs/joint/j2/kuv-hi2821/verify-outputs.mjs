#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const root = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const out = {};
for (const arm of ['arm-a','arm-b']) {
  const dir = path.join(root,'workspaces',arm,'output');
  const files = {};
  for (const f of ['RF_ARCHITECTURE.md','TX_RX_DRIVER.md','FEASIBILITY.md','EVIDENCE.json']) {
    const p = path.join(dir,f);
    files[f] = fs.existsSync(p) ? {bytes:fs.statSync(p).size,sha256:crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')} : {missing:true};
  }
  let ev = null;
  try { ev = JSON.parse(fs.readFileSync(path.join(dir,'EVIDENCE.json'),'utf8')); } catch (e) { ev = {error:e.message}; }
  const claims = Array.isArray(ev?.claims) ? ev.claims : [];
  const labels = {};
  for (const c of claims) labels[c.verdict] = (labels[c.verdict]||0)+1;
  out[arm] = {files, evidence:{claimCount:claims.length,labels,parseError:ev?.error||null}};
}
fs.writeFileSync(path.join(root,'OUTPUT_VERIFICATION.json'),JSON.stringify(out,null,2)+'\n');
console.log(JSON.stringify(out,null,2));

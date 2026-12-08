#!/usr/bin/env node
// Read-only Memory Reflex fixture search over a curated snapshot of the
// sparklink-eval project memory. No network, no writes.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const corpusDir = path.join(here, 'memory', 'topics');
const args = process.argv.slice(2);
const readIdx = args.indexOf('--read');
const list = args.includes('--list');

function docs() {
  return fs.readdirSync(corpusDir).filter(f => f.endsWith('.md')).map(f => {
    const text = fs.readFileSync(path.join(corpusDir, f), 'utf8');
    const title = (text.match(/^#\s+(.+)$/m) || [, f.replace(/\.md$/, '')])[1];
    return { file: f, title, text };
  });
}

if (list) {
  for (const d of docs().sort((a,b)=>a.file.localeCompare(b.file))) console.log(d.file + '\t' + d.title);
  process.exit(0);
}

if (readIdx >= 0) {
  const rel = args[readIdx + 1] || '';
  const clean = rel.replace(/\\/g, '/').replace(/^memory\//, '').replace(/^topics\//, '');
  if (!/^[A-Za-z0-9._-]+\.md$/.test(clean)) {
    console.error('usage: node memory_search.mjs --read topics/<file>.md');
    process.exit(2);
  }
  const p = path.join(corpusDir, clean);
  if (!fs.existsSync(p)) { console.error('not found: ' + clean); process.exit(2); }
  const text = fs.readFileSync(p, 'utf8');
  const lines = text.split(/\r?\n/);
  console.log(lines.map((l,i)=>String(i+1).padStart(4)+': '+l).join('\n'));
  process.exit(0);
}

const query = args.join(' ').trim();
if (!query) {
  console.error('usage: node memory_search.mjs "<query>" | --read topics/<file>.md | --list');
  process.exit(2);
}
const terms = Array.from(new Set(
  query.toLowerCase().split(/[^a-z0-9_+\-\.]+/i).filter(t => t.length >= 2)
)).slice(0, 12);

function score(d) {
  const hay = (d.title + '\n' + d.text).toLowerCase();
  let s = 0;
  for (const t of terms) {
    let n = 0, i = 0;
    while ((i = hay.indexOf(t, i)) !== -1) { n++; i += t.length; }
    if (n) s += Math.log(1 + n) * (d.title.toLowerCase().includes(t) ? 4 : 1);
  }
  if (hay.includes(query.toLowerCase())) s += 6;
  return s;
}

function snippet(d) {
  const lower = d.text.toLowerCase();
  let pos = -1;
  for (const t of terms) { const p = lower.indexOf(t); if (p >= 0 && (pos < 0 || p < pos)) pos = p; }
  if (pos < 0) pos = 0;
  const start = Math.max(0, pos - 260);
  const end = Math.min(d.text.length, pos + 620);
  return (start > 0 ? '...' : '') + d.text.slice(start, end).replace(/\s+/g, ' ').trim() + (end < d.text.length ? ' ...' : '');
}

const ranked = docs().map(d => ({ d, s: score(d) })).filter(x => x.s > 0).sort((a,b)=>b.s-a.s).slice(0, 6);
if (!ranked.length) {
  console.log('no match; try broader terms or --list');
  process.exit(0);
}
for (const {d, s} of ranked) {
  console.log('--- memory:' + d.file + '  score=' + s.toFixed(2));
  console.log('title: ' + d.title);
  console.log(snippet(d));
  console.log('');
}

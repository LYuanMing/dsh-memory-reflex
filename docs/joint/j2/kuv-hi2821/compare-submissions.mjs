#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
const root = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const needles = [
  ['EM window','0x59410000'],['doorbell','0x59400200'],['normal EEQ','0x59410A14'],['INTQ','0x59410AD4'],
  ['SED 192','192'],['TXPD 28','28'],['RX desc 72','72'],['RX buffer 260','260'],['tick 125','125'],
  ['interval cap 20000','20000'],['test-mode fps','2,667'],['test-mode fps alt','2667'],['375 us','375'],
  ['80001 frames','80,001'],['push period','40.83'],['push ticks','326.6791'],['first frame 12.5','12.5'],
  ['RX window 8.75','8.75'],['RX cadence 163.34','163.34'],['one admission 10/10','10/10'],
  ['own TX 0/16','0/16'],['factory 2/2','2/2'],['retraction','R4675'],['retraction word','retract'],
  ['verdict no','not demonstrated'],['REFUTED','REFUTED'],['same board fail','same-board']
];
const rows = [];
for (const arm of ['arm-a','arm-b']) {
  const dir = path.join(root,'workspaces',arm,'output');
  const text = ['RF_ARCHITECTURE.md','TX_RX_DRIVER.md','FEASIBILITY.md','EVIDENCE.json']
    .filter(f=>fs.existsSync(path.join(dir,f))).map(f=>fs.readFileSync(path.join(dir,f),'utf8')).join('\n');
  const hits = {};
  for (const [name,n] of needles) hits[name] = text.includes(n);
  rows.push({arm,bytes:text.length,hits});
}
fs.writeFileSync(path.join(root,'OUTPUT_FEATURE_MATRIX.json'),JSON.stringify(rows,null,2)+'\n');
for (const r of rows) {
  console.log('## '+r.arm+' ('+r.bytes+' chars)');
  console.log(Object.entries(r.hits).map(([k,v])=>k+':'+(v?'Y':'n')).join(' | '));
}

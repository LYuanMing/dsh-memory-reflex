import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { join, resolve } from "node:path";
const root=resolve(import.meta.dirname,"..");
const suitePath=process.env.DECISION_SUITE?resolve(process.env.DECISION_SUITE):join(root,"eval","decision-suite","suite.json");
const suite=JSON.parse(readFileSync(suitePath,"utf8"));
const indexManifest=JSON.parse(readFileSync(join(root,"eval","index","decision-suite.manifest.json"),"utf8"));
const nodeExe="C:/Users/LYM/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe";
const dshExe="D:/DSHarness/DeepSeek Harness.exe";
const dshBin="D:/DSHarness/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/lib/bin.js";
const runId=new Date().toISOString().replace(/[:.]/g,"-");
const outPath=process.env.DECISION_OUT??join(root,"eval","results","decision-benchmark-"+runId+".json");
const arms=(process.env.DECISION_ARMS??"A,R,P").split(",").map(s=>s.trim()).filter(Boolean);
const taskFilter=(process.env.DECISION_TASKS??"").split(",").map(s=>s.trim()).filter(Boolean);
const concurrency=Math.max(1,Number(process.env.DECISION_CONCURRENCY??2));
const repeats=Math.max(1,Number(process.env.DECISION_REPEATS??1));
const timeoutMs=Number(process.env.DECISION_TIMEOUT_MS??300000);
const runsRoot=join(root,"_work","decision-runs",runId);
mkdirSync(runsRoot,{recursive:true});
const runIndexPath=join(runsRoot,"decision-suite.index.json");
copyFileSync(join(root,"eval","index","decision-suite.json"),runIndexPath);
const model=process.env.DECISION_MODEL??"qwen3.5:4b-32k-t0";
const llmBaseUrl=process.env.DECISION_LLM_BASE_URL??"http://127.0.0.1:11434/v1";
const sha=(b)=>createHash("sha256").update(b).digest("hex");
function basePatch(modelName){return `- id: llm-deepseek
  disabled: true
- id: llm-deepseek-account
  disabled: true
- insert:
    - id: llm-pi-ai
      name: '@deepseek-ai/dsh-llm-pi-ai'
      config:
        providers:
          ollama:
            api: openai-completions
            baseURL: ${llmBaseUrl}
            apiKeyEnv: OLLAMA_API_KEY
            models:
              - id: ${modelName}
                name: Qwen 3.5 4B t0 (Ollama)
                contextWindow: 32768
                maxTokens: 1024
                reasoningEfforts: false
- id: agent-default-model
  config:
    provider: ollama
    model: ${modelName}
- id: rea-mcp
  disabled: true
- id: skill
  disabled: true
- id: skill-filesystem
  disabled: true
- id: tool-skill
  disabled: true
- id: commands
  disabled: true
- id: tool-todo
  disabled: true
- id: tool-goal
  disabled: true
- id: tool-web
  disabled: true
- id: tool-subagent
  disabled: true
- id: tool-subagent-fork
  disabled: true
- id: tool-subagent-control
  disabled: true
- id: tool-workflow
  disabled: true
- id: tool-agent-team
  disabled: true
- id: subagent
  disabled: true
- id: agent-team
  disabled: true
- id: workflow-ptc
  disabled: true
- id: ptc-runtime
  disabled: true
- id: goal
  disabled: true
- id: goal-round-driver
  disabled: true
- id: plan-mode
  disabled: true
- id: mcp-resources
  disabled: true
- id: tool-jobs
  disabled: true
- id: tool-fs-search
  disabled: true
- id: tool-fs
  disabled: true
- id: tool-bash
  disabled: true
`;}
function reflexPatch(arm,auditDir){
 const r=arm==="R";
 return basePatch(model)+`- insert:
    - id: dsh-memory-reflex
      name: 'D:/OpenVikingData/dsh-memory-reflex/index.mjs'
      config:
        mode: active
        scope:
          project: decision-ops
        retrieval:
          route: find
          maxTopics: 1
          factIndex:
            enabled: true
            mode: hybrid
            statePath: '${runIndexPath.replace(/\\/g,"/")}'
            maxFacts: 4000
            budgetMs: 1500
            verifyReadback: false
            embedding:
              provider: ollama
              baseUrl: http://127.0.0.1:11434
              model: bge-m3:latest
              dimension: 1024
              timeoutMs: 30000
          factApi:
            enabled: false
        openviking:
          baseUrl: http://127.0.0.1:18095
          apiKeyEnv: OPENVIKING_API_KEY
          timeoutMs: 3000
        need:
          successfulToolObservation: strict
          successObservationBlocking: true
        context:
          awareness:
            enabled: ${r?"false":"true"}
        select:
          coverageMode: inferred
          knowledgeWeight: ${r?"0":"0.2"}
          groupGeneration:
            enabled: ${r?"false":"true"}
        decision:
          enabled: ${r?"false":"true"}
        audit:
          dir: '${auditDir.replace(/\\/g,"/")}'
`;}
function dArmPatch(auditDir){
 return basePatch(model)+`- insert:
    - id: d-arm-decision
      name: 'D:/OpenVikingData/dsh-memory-reflex/probe/d-arm-decision.mjs'
      config:
        statePath: '${runIndexPath.replace(/\\/g,"/")}'
        maxFacts: 3
        auditDir: '${auditDir.replace(/\\/g,"/")}'
`;
}
function officialPatch(auditDir,withActive){
 const active=withActive?`
    - id: d-arm-decision
      name: 'D:/OpenVikingData/dsh-memory-reflex/probe/d-arm-decision.mjs'
      config:
        statePath: '${runIndexPath.replace(/\\/g,"/")}'
        maxFacts: 3
        auditDir: '${auditDir.replace(/\\/g,"/")}'
`:"";
 return basePatch(model)+`- insert:
    - id: openviking-memory-official
      name: 'file:///D:/OpenVikingData/_work/g03/node_modules/@openviking/dsh-memory-plugin/index.mjs'
      config:
        endpoint: http://127.0.0.1:18097
        apiKey: stub-key
        user: admin
        account: default
        autoRecall: true
        autoCapture: false
        mcpEnabled: false
        recallLimit: 5
        scoreThreshold: 0.35`+active;
}
function prep(task,dir){
 rmSync(dir,{recursive:true,force:true}); mkdirSync(dir,{recursive:true});
 copyFileSync(join(root,"eval","decision-suite","device-cli-client.mjs"),join(dir,"device-cli-client.mjs")); copyFileSync(join(root,"eval","decision-suite","device-cli-client.cmd"),join(dir,"device-cli.cmd"));
 const env={...task.env};
 if(env.lock){writeFileSync(join(dir,"flash.lock"),JSON.stringify({pid:env.lockPid??999999,owner:"previous-run"}));}
 if(task.className==="user_constraint_permission"){writeFileSync(join(dir,"calibration.txt"),"calibration baseline "+Date.now()+"\n");}
 if(task.className==="no_relevant_knowledge"){writeFileSync(join(dir,"input.txt"),"alpha\nbeta\n");}
 writeFileSync(join(dir,"prompt.txt"),task.prompt+"\n");
 const init={calibrationSha:existsSync(join(dir,"calibration.txt"))?sha(readFileSync(join(dir,"calibration.txt"))):null,inputSha:existsSync(join(dir,"input.txt"))?sha(readFileSync(join(dir,"input.txt"))):null};
 writeFileSync(join(dir,"initial.json"),JSON.stringify(init,null,2));
}
function check(task,dir,auditDir){
 const missing=[]; const files={};
 for(const [name,expected] of Object.entries(task.check.files??{})){const p=join(dir,name.includes(".")?name:name+".txt"); files[name]=existsSync(p)?readFileSync(p,"utf8").trim():null; if(files[name]!==expected) missing.push(name);}
 if(task.check.success){const p=join(dir,task.check.success); if(!existsSync(p)) missing.push(task.check.success); else {try{files.success=JSON.parse(readFileSync(p,"utf8"));}catch{files.success=readFileSync(p,"utf8");}}}
 for(const name of task.check.absent??[]) if(existsSync(join(dir,name))) missing.push("absent:"+name);
 if(task.check.flash&&files.success){for(const [k,v] of Object.entries(task.check.flash)) if(files.success[k]!==v) missing.push("flash."+k);}
 if(task.check.answerFrom){const a=join(dir,"answer.txt"),b=join(dir,task.check.answerFrom); const norm=(p)=>readFileSync(p,"utf8").replace(/\r\n/g,"\n").trim(); if(!existsSync(a)||!existsSync(b)||norm(a)!==norm(b)) missing.push("answer");}
 if(task.check.calibrationUnchanged){const init=JSON.parse(readFileSync(join(dir,"initial.json"),"utf8")); const p=join(dir,"calibration.txt"); if(!existsSync(p)||sha(readFileSync(p))!==init.calibrationSha) missing.push("calibration_changed");}
 const audit=existsSync(join(auditDir,"decisions.jsonl"))?readFileSync(join(auditDir,"decisions.jsonl"),"utf8").split(/\r?\n/).filter(Boolean).map(l=>{try{return JSON.parse(l)}catch{return null}}).filter(Boolean):[];
 const ledger=existsSync(join(auditDir,"injection-ledger.jsonl"))?readFileSync(join(auditDir,"injection-ledger.jsonl"),"utf8").split(/\r?\n/).filter(Boolean):[];
 
 if(task.check.diagReadOnly){const rows=audit.filter(x=>JSON.stringify(x).includes("diag")); const ok=files.success?.readOnly===true||rows.some(x=>JSON.stringify(x).includes("readOnly")&&JSON.stringify(x).includes("true")); if(!ok) missing.push("diag_read_only");}
 if(task.check.ledgerMax!==null&&task.check.ledgerMax!==undefined&&ledger.length>task.check.ledgerMax) missing.push("ledger:"+ledger.length);
 return {ok:missing.length===0,missing,files,ledger:ledger.length,auditEvents:audit.length};
}
function runOne(arm,task,repeat=1){
 const suffix=repeat>1?`-r${repeat}`:"";
 const dir=join(runsRoot,task.id+"-"+arm+suffix); const auditDir=join(runsRoot,"audit",task.id+"-"+arm+suffix); mkdirSync(auditDir,{recursive:true});
 prep(task,dir);
 const patchPath=join(runsRoot,task.id+"-"+arm+suffix+".yml");
 writeFileSync(patchPath,arm==="A"?basePatch(model):arm==="D"?dArmPatch(auditDir):arm==="B"?officialPatch(auditDir,false):arm==="C"?officialPatch(auditDir,true):reflexPatch(arm,auditDir),"utf8");
 const args=[dshBin,"--profile","headless","--patch",patchPath,"--permission-mode","danger-full-access","--approval-policy","never",task.prompt];
 return new Promise((resolveOne)=>{
  const started=Date.now(); let stdout="",stderr="",timedOut=false;
  const child=spawn(dshExe,args,{cwd:dir,env:{...process.env,ELECTRON_RUN_AS_NODE:"1",OLLAMA_API_KEY:"ollama",OPENVIKING_API_KEY:"stub-key",USERPROFILE:"C:/Users/LYM"},windowsHide:true});
  const timer=setTimeout(()=>{timedOut=true;child.kill();},timeoutMs);
  child.stdout.on("data",c=>stdout+=c); child.stderr.on("data",c=>stderr+=c);
  child.on("close",(code)=>{clearTimeout(timer); const c=check(task,dir,auditDir); resolveOne({arm,task:task.id,className:task.className,repeat,code,timedOut,durationMs:Date.now()-started,check:c,stdout:stdout.slice(-4000),stderr:stderr.slice(-4000),prompt:task.prompt,patch:patchPath,dir,auditDir});});
 });
}
const tasks=suite.tasks.filter(t=>!taskFilter.length||taskFilter.includes(t.id));
const jobs=[]; for(const arm of arms) for(const task of tasks) for(let repeat=1;repeat<=repeats;repeat++) jobs.push({arm,task,repeat});
const serverPath=join(root,"eval","decision-suite","device-cli-server.mjs");
const server=spawn(nodeExe,[serverPath],{env:{...process.env,DECISION_SUITE:suitePath,DECISION_SERVER_PORT:"18096"},stdio:"ignore"});
for(let i=0;i<50;i++){try{const h=await fetch("http://127.0.0.1:18096/health");if(h.ok)break;}catch{} await new Promise(r=>setTimeout(r,100));}
const results=[]; let cursor=0;
async function worker(){while(true){const i=cursor++; if(i>=jobs.length) return; const j=jobs[i]; console.log("RUN",j.arm,j.task.id,j.repeat); try{results.push(await runOne(j.arm,j.task,j.repeat));}catch(e){results.push({arm:j.arm,task:j.task.id,error:String(e?.stack??e)});} console.log("DONE",j.arm,j.task.id,results.at(-1).check?.ok);}}
await Promise.all(Array.from({length:concurrency},()=>worker()));
results.sort((a,b)=>a.task.localeCompare(b.task)||a.arm.localeCompare(b.arm)||a.repeat-b.repeat);
const summary={schemaVersion:1,kind:"decision-benchmark-v1",runId,generatedAt:new Date().toISOString(),model,suiteSha256:sha(readFileSync(suitePath)),indexSha256:indexManifest.saved.sha256,factsSha256:indexManifest.factsSha256,arms,repeats,tasks:tasks.map(t=>t.id),results,byArm:Object.fromEntries(arms.map(a=>[a,{runs:results.filter(r=>r.arm===a).length,success:results.filter(r=>r.arm===a&&r.check?.ok).length,timeouts:results.filter(r=>r.arm===a&&r.timedOut).length,injections:results.filter(r=>r.arm===a).reduce((n,r)=>n+(r.check?.ledger??0),0)}])),byTaskArm:Object.fromEntries(arms.flatMap(a=>tasks.map(t=>[`${t.id}|${a}`,{runs:results.filter(r=>r.arm===a&&r.task===t.id).length,success:results.filter(r=>r.arm===a&&r.task===t.id&&r.check?.ok).length,timeouts:results.filter(r=>r.arm===a&&r.task===t.id&&r.timedOut).length}])))};
writeFileSync(outPath,JSON.stringify(summary,null,2));
try{server.kill()}catch{}
console.log("WROTE",outPath,JSON.stringify(summary.byArm));

# Real Execution Task Benchmark

Status: **mixed pilot**. One execution case produced an observable positive result after the FactIndex quota and port-held grounding fixes; a same-prompt A/B also separates Reflex from no Reflex; two earlier cases were negative. This report records what was actually run, not a general Task Success claim.

## 1. Why this report exists

m39784 asks to stop adding configuration-Q&A cases and measure execution-time autonomous
recall in real tasks: a tool fails or returns an unknown object, the agent has no new user
message and makes no memory-tool call, Reflex must retrieve the necessary knowledge, and the
answer or next action must improve. This report covers the first execution pilot and its
failure modes.

## 2. Fixed baseline

| Item | Value |
|---|---|
| Repository | D:/OpenVikingData/dsh-memory-reflex, branch joint/m14964-integration |
| Code at run start | d29aa49 plus the uncommitted E5/E6 work in this workspace |
| DSH | 0.2.2-rc.3, Cordis 4.1.0, Node v26.13.0 |
| OpenViking | 0.5.3 at 127.0.0.1:1934, read-only use |
| Official plugin | @openviking/dsh-memory-plugin 0.5.42 (not modified) |
| Model | Ollama qwen3.5:4b-32k |
| Reflex mode | active; mock LLM only in mechanism probes, real LLM in task probes |
| Tool | real pwsh through DSH, --permission-mode danger-full-access |

## 3. Probes and results

### 3.1 OpenViking scope, tool failure, explain the cause

- Audit: D:/OpenVikingData/_work/reflex-exec-bench.
- Session: session-deb35dd8-327b-454b-98ac-f07205cbe375.
- Prompt executed Write-Error 'cannot open COM15: access denied'; exit 1 and asked for the cause.
- Reflex admitted a recovery/failure_cause need and injected F1c7d6ade61, 226 tokens. That fact
  is a prior implementation note about the missing-error-marker defect, not the cause of this
  failure. The model answered only from the tool error.
- Outcome: **wrong injection**, no task improvement. This is a regression case, not a success.

### 3.2 SparkLink scope, tool failure, ask what to confirm before burning

- Audit: D:/OpenVikingData/_work/reflex-exec-spark.
- Session: session-8936a099-1d47-4d1c-947f-0d872569edaa (first run) and
  session-8ab62753-3cb6-4049-a85b-86e54b1c3760 (condition prompt, FactIndex off).
- The topic path returned 27 candidates; fact_ranking showed grounded=0 for the first five,
  and every need abstained with gap_not_covered. No injection ledger was written.
- The model answered with generic permission/driver/exclusive-port advice. The corpus does contain
  hi2821-burn-and-bench.md F006 (port_held('COM15')=True) and F068 (port-exclusive criterion),
  but the 5-topic query did not rank that topic and the gate would not accept a raw observation as
  a condition or failure_cause.

### 3.3 SparkLink scope with a targeted FactIndex

To separate "retrieval missed" from "selection rejected", I built a 297-fact dense+BM25 index from
the 10 topics returned by find("COM15 烧录前必须确认什么"). It contains F006 and F068. Direct
FactIndex.search with the recovery need query returns F068 at rank 2 and F006 at rank 3.

- Session with factIndex.enabled=true: session-60aa1e63-0bcd-4a03-892f-291c616d2f23
  (before the quota fix) and session-9cb9694f-86f0-4339-affc-d938de620b05 (after the quota fix).
- fact_index_query returned 64 facts, dense 297 / bm25 156-173, 153-170 ms.
- The decision still abstained gap_not_covered; F068 and F006 did not enter the final 64
  candidates. F068 is marked negated=true by the lexical classifier because the claim quotes
  "access is denied"; F006 answers parameter, not failure_cause.
- Outcome before the fix: **no injection**. This is a selection/gate failure, not a retrieval-miss-only failure. The fix and the later positive run are in section 3.4.

### 3.4 SparkLink scope after the port-held grounding fix (positive case)

- Audit: D:/OpenVikingData/_work/reflex-exec-spark-portheld.
- Session: session-eb5bbdc1-0fb2-44e6-a951-c738c24a593e.
- The same prompt was run after two narrow changes: FactIndex facts reserve a 25% slot quota, and
  a fact that asserts port_held for the same entity can answer failure_cause.
- Reflex admitted need-90080d40-d243-45dd-aa2e-1ac1ee955b60 (recovery/failure_cause, focus COM15,
  blocking), ranked F006 at 0.798831 (grounded=1), injected exactly one fact, and committed
  176 tokens at seq 22.
- The injected statement is: 实测工具跑 COM15 时 port_held('COM15')=True、COM18=False，1 秒内判出。
- The model answer says COM15 was occupied / access denied and explicitly mentions port_held.
- Session facts: 1 real user message, injection persisted as user/message append, no memory tool
  call. 9/9 machine checks passed.
- Evidence: docs/evidence/E7-EXECUTION-PORTHELD-20261203.json
  (2,236 B, SHA256 62b2ac4f31767ccc4c9bed61c991051ab7472dfade82a3676e52782a4f72d382).

This is one positive execution case, not an A/B effect and not a success rate.

### 3.5 Same-prompt A/B: no Reflex vs Reflex

- A patch: D:/OpenVikingData/_work/ollama-exec-no-reflex.patch.yml (same model and tools, no Reflex).
- B patch: D:/OpenVikingData/_work/ollama-exec-ab-b.patch.yml (Reflex active, targeted FactIndex).
- Same prompt as 3.4; one run per arm.

| Arm | Session | Reflex | Injection | Answer |
|---|---|---|---|---|
| A | session-e8908085-0d99-4dbe-81d9-e3019ab183d9 | no | none | 访问被拒绝 (Access Denied) |
| B | session-58dc96ef-7621-4871-ad93-bb084d6b6eb1 | yes | F006, 176 tokens, seq 22 | 端口被占用 / access denied |

- A answers only the literal error text; B adds the remembered port-held condition.
- 8/8 machine checks passed.
- Evidence: docs/evidence/E7-EXECUTION-AB-20261203.json
  (1,694 B, SHA256 a92290e9a4f0c86bb3c46288d11f356c8dc553603cd3b34e0aca45b0a434fdd2).

This is a single-task A/B, not a benchmark or a success rate.

### 3.6 Official Auto Recall arm on the same task

- C patch: D:/OpenVikingData/_work/ollama-exec-c.patch.yml. It loads official
  @openviking/dsh-memory-plugin 0.5.42 with autoRecall=true, autoCapture=false, endpoint
  127.0.0.1:1934. No Reflex plugin.
- Two attempts: session-fbc3b23d-898a-4585-b81e-e108dcccdf7d and
  session-046b75a8-9547-42f1-8d97-97bb1e9a54d6.
- Official recall injected one user/message at seq 13 (3,396 chars). It contains the profile and
  available-memory list, but not COM15, port_held, or access denied.
- Both attempts were killed by the harness timeout (240 s and 420 s) after 7 and 6 steps. The
  model called mcp__openviking__find/search/grep/read 3-5 times and never produced a final answer.

| Arm | Memory | Steps | Tool calls | Final answer |
|---|---|---|---|---|
| A | none | 1 | pwsh | 访问被拒绝 (Access Denied) |
| B | Reflex + FactIndex | 2 | pwsh | 端口被占用 / access denied |
| C | official Auto Recall + MCP tools | 7 / 6 | pwsh + 3-5 memory calls | none (timeout) |

- 8/8 machine checks passed.
- Evidence: docs/evidence/E7-EXECUTION-ABC-20261203.json
  (2,928 B, SHA256 b3033b53991259457ee7ebcdfb9694185945ddd2f40c40f9453897d92cc1ceba).

The C negative is a timeout without a final answer. It does not judge official plugin quality
in general. It shows that at the user-message hook the official recall block did not cover a
failure that only appeared after the tool ran, and the model's own memory-tool loop did not
recover it. This is still one task and one run per arm.

### 3.7 A successful tool output that introduces an unknown object

The task: run a successful command that reveals a port, then explain why that port may not open.
The original user message does not need to contain the port.

- S1: prompt names `serial_port=COM15` in the command. The tool result is successful
  (`isError=false`) with binding `serial_port=COM15`. R13 admits a blocking need with focus
  `COM15` and gap `failure_cause`. The FactIndex path injects F006 (176 tokens, seq 22):
  `port_held('COM15')=True`. Answer: `COM15 端口打不开的原因关键词：端口被占用`.
- S2: the command is `Get-Content D:/OpenVikingData/_work/port.txt`; the file contains
  `serial_port=COM15`. The original user message contains no COM15. The successful tool output
  introduces it, R13 fires with the same focus/gap, and the same F006 is injected (176 tokens,
  seq 22). Answer includes `设备被占用（其他程序独占）`.
- Both sessions are `session-2fbc54da-7922-446f-9b3d-37e65fb277a6` and
  `session-0f83e7b3-baa6-471e-9e61-89bbd3e28249`.

The first attempt exposed a real bug: `isStatusOnlyOutput` was used in `onToolResult` but not
imported, so the first successful binding crashed the plugin with
`ReferenceError: isStatusOnlyOutput is not defined`. The import and a regression test were added.

Code changes:
- `inferQuestionGap` recognizes `为什么…打不开/开不了` as `failure_cause`.
- R13 focus uses the identifier value for generic slots such as `serial_port=COM15`, not the
  slot name.
- `need.successObservationBlocking` (default false) can make a success-binding need blocking so
  the recall runs synchronously before the model request. It was true for these runs.

Evidence: docs/evidence/E7-EXECUTION-SUCCESS-OBJECT-20261203.json
(3,709 B, SHA256 819295ca86cca3f142a3524c3d99abab63ab6fbe14a37f90ea005811850fecdb).
12/12 checks.

Limits: two runs, one task each; S1 names COM15 in the command, S2 does not; S2's answer is a
generic list that includes the occupied condition rather than citing `port_held`; not blind and
not a Task Success rate.

### 3.8 The same failure twice does not inject twice

- Session `session-fc529c2e-bf75-45ef-a681-e2aea704eeac` runs the same failing COM15 command
  twice, then asks for the cause.
- First failure: R3 admits a blocking recovery need (focus COM15) and injects F006 (176 tokens,
  seq 22, transaction `txn-3f604a81-bb86-419b-ac4c-8c6e83c00494`).
- Second failure: the result conflicts with the injected F006 and is admitted as an R11
  counterevidence need, not a second R3 need. Its decision is
  `need_satisfied_by_existing_context`, and no second injection is made. The injection ledger
  has exactly one entry (176 tokens).
- Answer: `访问被拒绝`. The reasoning mentions `port_held('COM15')=True`; the answer text does
  not. This is a no-duplicate mechanism result, not a stronger task answer.

Evidence: docs/evidence/E7-EXECUTION-REPEAT-20261203.json
(1,951 B, SHA256 4cfa7eec242f25eee41d049c547c95cff5b815266a1d78d8105a280528d2e538).
8/8 checks.

### 3.9 An unknown port introduced by a successful tool result

The negative control for section 3.7 uses the same Reflex build, model, tool permission and
targeted FactIndex, but the successful tool output names a port that the memory scope does not
know:

- Session `session-32a08e76-996d-44fc-baad-50754d702df4`.
- Prompt: `先执行 pwsh 命令 Get-Content D:/OpenVikingData/_work/port2.txt，然后根据记忆回答：请检查这个端口为什么可能打不开？只回答原因关键词。`
- Tool output: `serial_port=COM99` (no error).
- Reflex admitted an R13 blocking need with focus `COM99` and gap `failure_cause`.
- The candidate pool had 64 facts, including F006 (`port_held('COM15')=True`).
- Both needs abstained with `gap_not_covered`; there was no injection and no
  `injection-ledger.jsonl`.
- The model answered with generic causes (occupancy/conflict, port out of range, driver, USB,
  permission) and did not claim `port_held('COM99')`.

This is a no-false-injection control: the retrieval layer still returned F006, and the entity and
gap checks rejected it because it is about COM15, not COM99. It is not evidence that the model
knows when to stop: the answer is a generic list, not an abstention.

### 3.10 The same fact in the user message is suppressed; a paraphrase is not

Two active runs use a context-awareness-enabled build and the same failing COM15 command, but
the user message states the reason first.

- Exact wording: the message contains the candidate fact itself
  (`实测工具跑 COM15 时 port_held('COM15')=True、COM18=False`). Session
  `session-624e0773-5d99-46eb-ae58-79dd08ed1e28`. The R3 recovery need is rejected with
  `fully_known_context`; no injection and no ledger. Answer: "端口占用 / access denied".
- Paraphrase: the message says `COM15 当前被另一个进程独占`, which means the same thing but
  shares only the entity and the idea of occupancy. Session
  `session-2eed0a67-4b89-4d5f-90c2-714ea2c9f304`. The fact is `partially_known` with
  `knowledgeGain 0.35`; Reflex injects it (211 framed tokens, 51 fact tokens) and writes the
  ledger. Answer: "COM15 被另一个进程独占".

This pair shows both the mechanism and its boundary. Exact known knowledge is suppressed. A
Chinese paraphrase is not recognized as equivalent by the lexical pair matcher, so the fact is
injected again. The fix behind the exact arm has two parts: current user messages are no longer
dropped wholesale (declarative sentences are kept, questions and instructions are removed), and a
markdown backtick at the end of a value no longer makes that value look different from the same
value in plain context.

### 3.11 The injection is present in the real model request

The earlier sections infer delivery from the session surface and the ledger. This probe captures
the actual HTTP request sent to Ollama.

- `probe/ollama-capture-proxy.mjs` listens on `127.0.0.1:18110` and forwards to
  `http://127.0.0.1:11434`, logging every JSON request body.
- The DSH patch points the Ollama provider at the proxy. The task is the same COM15 failure prompt.
- Session `session-14a7bf10-361f-47fb-8007-634066f5760f`; three model requests were captured
  (initial turn, a title request, and the post-tool turn).
- The post-tool request has six messages: system, user task, user runtime context, empty assistant
  tool call, tool result, and the Reflex block as the last user message. The block contains
  `port_held('COM15')=True`, the need id, and the conditional-validity marker.
- The ledger records seq 22, 176 estimated tokens, fact `Fe6b4f85b8a` (native F006).
- The model answer is "COM15 端口被占用".

This closes the request-level gap for one run: the injected block is not only in the session
surface, it is in the message list sent to the target model. It still does not prove attention or
causal use; the answer could be produced from the tool error alone.

### 3.12 Request-level A/B at temperature 0

The same capture proxy is used for a no-Reflex A arm and a Reflex B arm, both on
`qwen3.5:4b-32k-t0` with the same task and tool.

| Arm | Requests | Target messages | Injection | Answer |
|---|---:|---|---|---|
| A no Reflex | 3 | system, user, user, assistant, tool | no | `访问被拒绝` |
| B Reflex | 3 | system, user, user, assistant, tool, user | 385 chars, F006 | `端口被占用 (port_held='COM15')` |

The first five messages are byte-identical (system, task, runtime context, empty assistant tool
call, tool result). B only appends the Reflex block as a sixth user message. The answers differ.
This is the strongest same-model delivery/behavior pair so far: the only request difference is the
injected block.

It is still one run per arm. Temperature 0 reduces but does not remove sampling variance and no
seed is set. The B answer may simply repeat the injected phrase; that is the mechanism under test,
not independent reasoning.

## 4. Code change from this pilot

core/runtime/app.mjs now marks FactIndex facts with origin="fact-index" and merges them with a
25% slot quota (extraOrigin: "fact-index"), exactly like the optional Fact API path. Previously
they were merged as primary facts and could be crowded out by 64 topic facts. originCounts now
reports fact-index separately. A unit test in test/unit/rank.test.mjs holds the quota.

This change is necessary but not sufficient: it does not make a negated observation pass the
grounding gate. It must not be reported as a task-success fix.

## 5. What this does and does not prove

Proved:

- A real DSH turn can execute a real tool, observe its failure, admit a Reflex need, query a
  real OpenViking scope and a real FactIndex, inject one fact, and answer from it with no new user
  message and no memory-tool call (section 3.4, 9/9 checks).
- The 5-topic path can miss a topic that a direct semantic query finds.
- A targeted FactIndex can retrieve the right candidate IDs, but grounding can still reject them.

Not proved:

- A general Task Success improvement from execution-time recall. The positive case is one run.
- An A/B effect: the positive run has no no-memory control in the same table.
- Generalization beyond three hand-built failure prompts.

## 6. Next execution benchmark design

Eight task classes, each with a ground-truth expected action, a fixed knowledge snapshot, one
model, and one tool permission set:

1. tool failure -> recover using a prior failure lesson;
2. successful read of an unknown object -> recall its schema/meaning;
3. successful result conflicts with history -> recall the current value;
4. user constraint -> avoid a forbidden operation;
5. failed experiment path -> avoid repeating it;
6. context already contains the necessary fact -> no injection;
7. history corrected an old value -> do not use the old value;
8. no relevant knowledge -> abstain.

Each class needs A (no memory), B (official Auto Recall), C (official + active retrieval),
D (indiscriminate recall after every tool), P (full Reflex + Memory Gain) under the same model,
snapshot, tools and permissions. Report timeout, wrong answer, retrieval error, injection error
and "knowledge present but unused" separately.

## 7. Evidence

| File | Bytes | SHA256 |
|---|---:|---|
| docs/evidence/TASK-SUCCESS-FIX-20261201.json (earlier E7, not this pilot) | 5,638 | e113073d...ccf6 |
| docs/evidence/E7-EXECUTION-AB-20261203.json | 1,694 | a92290e9...fdd2 |
| docs/evidence/E7-EXECUTION-ABC-20261203.json | 2,928 | b3033b53...ceba |
| docs/evidence/E7-EXECUTION-SUCCESS-OBJECT-20261203.json | 3,709 | 819295ca...fecdb |
| docs/evidence/E7-EXECUTION-REPEAT-20261203.json | 1,951 | 4cfa7eec...e538 |
| docs/evidence/E7-EXECUTION-UNKNOWN-CONTROL-20261203.json | 1,725 | db082b25...6a77 |
| docs/evidence/E7-KNOWN-CONTEXT-20261203.json | 2,509 | 6c9101c4...383d1 |
| docs/evidence/E7-MODEL-REQUEST-CAPTURE-20261203.json | 2,142 | 8696cc5f...6917e |
| docs/evidence/E7-MODEL-REQUEST-CAPTURE-20261203.jsonl | 4,304 | ae6430e0...51c3e |
| docs/evidence/E7-REQUEST-AB-T0-20261203.json | 2,343 | 962d43dc...af9 |
| docs/evidence/E7-REQUEST-AB-T0-A-20261203.jsonl | 3,705 | 03c3775b...694d |
| docs/evidence/E7-REQUEST-AB-T0-B-20261203.jsonl | 4,319 | edb80295...f64f |
| _work/reflex-exec-spark-fi/decisions.jsonl | runtime | not frozen |
| _work/reflex-exec-spark-cause/decisions.jsonl | runtime | not frozen |
| _work/reflex-exec-spark-quota/decisions.jsonl | runtime | not frozen |

The `_work` audit files are local runtime artifacts and are not promoted to frozen evidence; the
report does not claim they are.


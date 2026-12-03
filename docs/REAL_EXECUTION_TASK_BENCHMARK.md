# Real Execution Task Benchmark

Status: **partial / negative pilot**. This report records what was actually run, not a Task Success claim.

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
- Outcome: **no injection**. This is a selection/gate failure, not a retrieval-miss-only failure.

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
  real OpenViking scope and a real FactIndex, and produce a decision with no new user message and
  no memory-tool call.
- The 5-topic path can miss a topic that a direct semantic query finds.
- A targeted FactIndex can retrieve the right candidate IDs, but grounding can still reject them.

Not proved:

- Any Task Success improvement from execution-time recall.
- That the model used an injected fact. The two real runs either injected unrelated knowledge or
  did not inject at all.
- Generalization beyond two hand-built failure prompts.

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
| _work/reflex-exec-spark-fi/decisions.jsonl | runtime | not frozen |
| _work/reflex-exec-spark-cause/decisions.jsonl | runtime | not frozen |
| _work/reflex-exec-spark-quota/decisions.jsonl | runtime | not frozen |

The execution audit files are local runtime artifacts and are not yet promoted to docs/evidence;
the report does not claim they are frozen evidence.
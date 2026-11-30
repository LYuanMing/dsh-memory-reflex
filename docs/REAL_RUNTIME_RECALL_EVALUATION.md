# REAL_RUNTIME_RECALL_EVALUATION

**Status**: Real DSH execution observed; mock LLM; no Task Success claim.
**Date**: 2026-11-30
**Runtime**: DSH 0.2.2-rc.3, headless, Node 26.13, OpenViking 0.5.3, isolated Fact API v2 1943, mock LLM 18082
**Mode**: shadow plus one isolated active probe; production Active/Tier2 off
**Evidence**: `docs/evidence/KSC-V2-REAL-DSH-20261130.json`, `docs/evidence/KSC-V2-REAL-DSH-decisions-20261130.jsonl`, `docs/evidence/KSC-V2-CLIENT-HTTP-1943-20261130.json`, `docs/evidence/KSC-V2-REAL-TOOL-TRIGGER-20261130.json`, `docs/evidence/KSC-V2-REAL-ACTIVE-DELIVERY-20261130.json`

## 1. The v2 real-DSH case

Session `session-302255ea-aa96-4eeb-83ed-adb08645abde`, prompt `max_concurrent 的默认值是多少？`, `maxTopics=1`, `factApi.apiVersion=v2`, scope `viking://user/admin/memories/topics/openviking/`.

| Step | Event | Result |
|---|---|---|
| 1 | user message -> need admitted | `need-4bb33260-544c-43e5-bb1b-1fcbdf214f67`, knowledge/parameter, focus `max_concurrent` |
| 1 | async recall | 518 ms; Topic Top-1 + 2 v2 assertions; 10 candidates |
| 1 | ranking | `asrt-3be237853d0e0d3e1808` first, score 0.698737 |
| 2 | shadow decision | inject 1 group / 1 assertion, 173 framed tokens |
| 2 | validity | `conditional`, reason `evidence_not_current` |
| 3 | next pre-step | `needs=[]`, `known=1`, no duplicate injection |

The assertion's source topic `context-notes.md` was **not** in Topic Top-1; the Topic Top-1 was `dsh-runtime-and-mcp.md`. The selection therefore exercised the Fact API path, not a Topic duplicate. The step-2 decision arrived before the next model call; the async recall was ready at step 1 (518 ms), so this is an on-time recall for the following step.

The model was a mock, so the run proves the recall/selection/delivery mechanics and the decision trace, not that a real Agent made a better decision.

## 2. Other real runtime evidence already collected

| Case | Session / evidence | What it shows | What it does not show |
|---|---|---|---|
| Tool-triggered active recall | `session-69612397-ef16-430a-ae30-8fb3e4526e91`; `G14-tool-triggered-positive.txt` | a real `pwsh` failure triggered a recovery need; COM15 focus; active injection 157 tokens; no duplicate on repeat | production task benefit |
| Official recall dedupe | `session-9bc90258-1825-4668-a6bd-440591d7b7b4`; `G13-official-reflex-awareness.txt` | official block and Reflex did not double-inject the same fact | official autoRecall was disabled; one session only |
| Sync timeout fail-open | `session-4b457250-da01-4f9d-9e4f-0d69961fbbd0` | 523 ms sync attempt against a hung server, then fail-open | bounded by 500 ms sync budget |
| Compaction recovery | `session-f8c25bc6-79e6-457f-83fc-8390a7786d91` | after a real surface replace, a new need re-injected only conditions/evidence | one synthetic probe |
| Persistence / SIGKILL window | `session-acad81d1-fcc6-4cb6-9bdd-a10a1614d3fc`; `G04-sigkill-recovery.txt` | snapshot loss after publish was recovered from the session surface; no duplicate injection | deleting the snapshot models the window; it is not a real SIGKILL |


## 2.1 Tool-triggered autonomous recall probe (2026-11-30)

Two isolated active sessions used the same failing `pwsh` command (`Write-Error "cannot open COM15: access denied"; exit 1`) and a mock LLM. No new user message and no model-visible memory tool call occurred between the tool result and the recall. Scope was `viking://user/admin/memories/topics/sparklink-eval/`; Fact API v2 was 1943.

| Run | Session | maxTopics | Trigger | Recall | v2 result | Decision |
|---|---|---|---|---|---|---|
| COM15 top-5 | `session-5883735b-5d78-4d3e-b3dd-59b8e514d236` | 5 | tool result, R3 recovery/failure_cause, focus COM15 | 67 facts, 0 errors, 838 ms | 0 assertions | abstain `gap_not_covered`; no injection/ledger |
| COM15 top-14 diagnostic | `session-8dfd7af5-09e0-412d-9d2a-9500eb192afb` | 14 | same | 247 facts, 0 errors, 773 ms | 0 assertions | abstain `gap_not_covered`; no injection/ledger |

This is a **negative** result for delivery, not for the trigger: the tool result did autonomously admit a need and start recall, but the selected Topic set did not contain a fact that covered `failure_cause`, and the v2 lexical query returned 0. The corpus does contain a directly relevant assertion (`asrt-9e6ddf341878fc040574`: "port held -> Access is denied"), so the loss is in retrieval/query, not absence of knowledge. The top-14 run doubled candidates without changing the outcome, so the default `maxTopics=5` was not tuned to force an injection.

**Limit**: one synthetic failure string, mock LLM, isolated active; no Task Success and no production injection. The result must not be counted as evidence that tool-triggered recall improves decisions.


## 2.2 Isolated active delivery (2026-11-30)

Two isolated active sessions used the same prompt (`max_concurrent 的默认值是多少？`), `maxTopics=1`, Fact API v2 1943, scope `viking://user/admin/memories/topics/openviking/`, and a text/tool mock. The difference was whether the mock produced a second model step.

| Run | Session | Steps | v2 returned | Recall | Decision | Injection |
|---|---|---:|---:|---|---|---|
| one-step turn | `session-bb405cfe-5185-404b-8aa8-173640fbb966` | 1 | n/a (turn ended) | async scheduled, no next pre-step | step 1 abstain `no_candidates` | 0 |
| two-step turn | `session-1a660dbc-4c2c-4871-91c7-e83c9ebde038` | 2 | 2 | 10 candidates, 628 ms, 0 errors | step 2 inject `asrt-3be237853d0e0d3e1808` | 1, seq 25, 173 tokens, ledger `txn-65138b4d…` |

The two-step run is a real active delivery: the v2 assertion was selected at step 2, the message was appended (seq 25), and the injection ledger recorded 173 estimated tokens. The recall was ready at step 1 (628 ms), before the step-2 pre-step, so it is an on-time recall for the following model call.

The one-step run exposes a real limitation: a non-blocking need recalled asynchronously is only delivered if another model step occurs. When the model ends the turn after step 1, the async candidate is not injected. This is not a crash or a stale injection; it is a delivery-window loss.

**Limit**: mock LLM, isolated active, one prompt. The 173 tokens are estimated, not provider-billed. No Task Success is claimed.

## 3. What "autonomous" means here

The v2 case had no new user input between the need and the injection, and no active memory tool call. The COM15 probes had no new user input at all after the tool result; they admitted a need and recalled asynchronously, but abstained because no candidate covered the gap. The recall was triggered by the user question at step 1, completed asynchronously, and consumed at step 2. The tool-triggered G14 case was triggered by a tool result rather than a user message. Neither case used a model-visible "memory search" tool.

## 4. Honest limits

- Mock LLM: no Task Success, Wrong Decisions, or real decision-benefit measurement.
- Shadow mode: no injection was persisted; the evidence is the decision trace, not a changed model context.
- One v2 session is not a distribution. It does not prove v2 recall quality.
- The v2 corpus was `partial`; the selected assertion was conditional (weak evidence), not a verified current value.
- On-time recall is measured against the next pre-step, not against a real model's latency budget.
- The earlier 14-day Shadow window and 100-task human review remain separate blockers; this report does not change the production release state.

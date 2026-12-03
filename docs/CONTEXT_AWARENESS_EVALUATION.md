# CONTEXT_AWARENESS_EVALUATION

**Status**: Implemented / Tested / Synthetic-Validated; not production-enabled and not a real-context acceptance result.
**Date**: 2026-11-30
**Code**: `core/context/awareness.mjs`, `core/runtime/app.mjs`, `core/select/validity.mjs`
**Evidence**: `eval/results/context-states-v1.json` (SHA256 `85854C9D5A56B3B371FCB6667F484847211F82B0CD32B9A552B034426B9E4E2E`), `test/unit/awareness.test.mjs` 12/12, `docs/evidence/G13-official-reflex-awareness.txt`, `docs/evidence/CONTEXT-AWARENESS-REAL-ACTIVE-20261130.json`

## 1. Eight states

The awareness layer classifies a candidate against the knowledge actually visible in the session surface, not against fact ids, injection ledgers, or embedding similarity alone.

| State | Meaning | Increment |
|---|---|---:|
| `unknown` | no visible candidate | 1 |
| `fully_known` | the same assertion/value is visible | 0 |
| `partially_known` | the attribute is mentioned but the value is incomplete | 0.35 |
| `condition_missing` | the fact has conditions the context does not establish | 0.5 |
| `evidence_insufficient` | only a quotation/question/weak evidence is visible | 0.7 |
| `conflicted` | the same key has a different value | 1 |
| `outdated` | the context contains a newer version | 0 (old fact) / 1 (context older) |
| `visibility_unknown` | a compaction replace or summary makes visibility unprovable | 1 |

The classifier is deliberately conservative: same-version paraphrase is treated as `fully_known` only with a shared entity and lexical score >= 0.55. It is not a general semantic entailment claim.

## 2. Synthetic control result

`eval/context-states.mjs` runs eight independent synthetic scenarios. All eight matched the expected state: S1 unknown, S2 fully known, S3 semantic paraphrase, S4 partial, S5 conflict, S6 outdated, S7 compaction-only, S8 official recall already provided. This is a mechanism test, not a human-labelled real-context experiment.

The result hash is above. It is not the same as "0/8 real acceptance" from the earlier plan; that earlier count referred to the absence of a real 8-state evaluation set, which is still absent.

## 3. Official Auto Recall deduplication

The official 0.5.42 plugin writes several facts into one `user/message` (seq 13 in the observed session). The earlier conflict detector compared serialized value sets for exact equality, so one key with multiple values was falsely marked `conflicted`; Reflex then re-injected a fact already present in the official block.

Fix: a conflict requires the same key and **disjoint** value sets (`!fv.some(v => uv.includes(v))`). With the fix, the real session `session-9bc90258-1825-4668-a6bd-440591d7b7b4` marked `F343274549d` as `fully_known` and refused it with `fully_known_context`; no Reflex injection, ledger 0. The official capture payload did not contain the official recall block or the Reflex block.

## 4. What the v2 real-DSH session shows, and what it does not

Session `session-302255ea-aa96-4eeb-83ed-adb08645abde` step 3 shows `known=1`, `needs=[]`, and no duplicate injection after the step-2 v2 assertion was selected. This is **known-suppression through the need/satisfaction and injected-id path**, not through the eight-state classifier: the probe did not enable `context.awareness`, and shadow mode does not persist an injection. It is therefore not evidence for the eight-state mechanism in a real context.


## 4.1 Real active known suppression (2026-11-30)

Session `session-1a613bf9-0cf6-4daf-bd60-7935e0ecbec9` ran in isolated active mode with `maxTopics=1`, Fact API v2 1943, and a mock LLM that produced three model steps. This is a real persisted-context observation, not a shadow simulation:

| Step | Decision | known | needs | candidates | Injection |
|---|---|---:|---:|---:|---|
| 1 | abstain `no_candidates` | 0 | 1 | 0 | none |
| 2 | inject | 0 | 1 | 10 | `asrt-3be237853d0e0d3e1808`, seq 25, 173 tokens, ledger `txn-eb405828…` |
| 3 | abstain | 1 | 0 | 0 | none; no duplicate |

Because the injection was persisted at seq 25, step 3's pre-step ran with the fact actually visible in the session surface; it reported `known=1`, closed the need, and did not re-inject. This is real **known-suppression through need satisfaction and the injected-id path**, not through the eight-state classifier: `context.awareness.enabled` remained false, and step 2 recorded `contextStates[0].reason="no_context_awareness"`.

The v2 real-DSH shadow session (`session-302255ea…`) shows the same `known=1`/`needs=[]` pattern but did not persist the injection; it is weaker evidence and is not counted as a real context.

**Limit**: one active session, one prompt, mock LLM. It demonstrates the known-suppression path, not the eight-state classifier on a real context; the 8-state real evaluation set is still absent.

## 5. Honest limits

- No real-context eight-state dataset has been collected; the 8/8 result is synthetic. One real active fully_known observation exists, but it exercises need satisfaction, not the classifier.
- The semantic-equivalence guard is narrow and does not cover cross-language paraphrase.
- The official-recall dedupe was verified in one real session with a stub backend; it is not a production-wide measurement.
- `context.awareness.enabled` remains `false` by default. No production decision uses this classifier.
- Shadow mode does not persist its decision, so a shadow "known" state cannot be treated as a real context for a later turn.


## 4.2 Real active context conflict (2026-11-30)

Session `session-bbfb6725-58c7-422d-a373-d79d7e9da9c9` ran in isolated active mode with the official 0.5.42 plugin and Reflex in the same session. Two stub OpenViking endpoints were used to create a controlled conflict: the official plugin read `max_concurrent：4` (seq 13) and Reflex read `max_concurrent：2` from the same topic URI. The classifier returned `conflicted` / `value_conflict` against unit seq 13.

The first build dropped the group and abstained, which left the old value in context with no correction. The current build applies `context.awareness.conflictPolicy="annotate"` by default: `knowledge_revalidated {dropped:0, annotated:1}`, decision `inject`, seq 28, 213 tokens, ledger `txn-4096307c…`. The injected block carries:

```text
注：当前上下文含同一属性的不同取值（Facbd7afae7）；该事实与上下文冲突，请核对来源与时间后再采用。
```

This is a real DSH session surface (official context + Reflex injection) but a controlled stub conflict, not a production conflict. It demonstrates the conflict state, the annotate policy and the injection path; it does not establish conflict-handling accuracy. No version or time evidence was available, so the build does not claim that 2 supersedes 4.


## 4.3 Real active outdated context (2026-11-30)

Two isolated active sessions used the same topic with a versioned value and two stub endpoints, so the official plugin context and the Reflex candidate could differ in version.

| Direction | Official context (seq 13) | Reflex candidate | Classifier | Decision |
|---|---|---|---|---|
| Context older, fact newer | `max_concurrent：2（v1.0）` | `max_concurrent：4（v2.0）` | `outdated / context_has_older_value` | inject seq 28, 209 tokens, ledger `txn-04a2738e…` |
| Context newer, fact older | `max_concurrent：4（v2.0）` | `max_concurrent：2（v1.0）` | `outdated / fact_is_older_than_context` | abstain `outdated_context`, no ledger |

The correction direction previously would have been dropped because `revalidateGroups` treated every `outdated` state as stale. It now keeps the newer fact and writes `contextOutdated`; the block carries:

```text
注：当前上下文含较旧版本/旧值（Fd8f915678e:1.0:2.0）；以下事实为较新版本，请核对来源与时间。
```

The suppression direction still abstains, but the audit reason is now `outdated_context` rather than `fully_known_context`.

**Limit**: two controlled stub sessions, mock LLM, one prompt. Versions are text in the statement, not real KSC lifecycle records; this demonstrates direction handling, not version-semantics accuracy.


## 4.4 Real active partially_known and condition_missing (2026-11-30)

Two isolated active sessions used the same topic URI with two stub OpenViking endpoints. The official 0.5.42 plugin supplied a partial context and Reflex supplied the full fact; in the second scenario the context had a value without a condition and the Reflex fact carried "如果启用 VLM".

| State | Official context (seq 13) | Reflex fact | Classifier | Decision |
|---|---|---|---|---|
| `partially_known` | `OpenViking 的 max_concurrent 需要配置。` | `OpenViking 的 max_concurrent：2（默认值）。` | increment 0.35, similarity 0.846 | inject seq 28, 199 tokens, ledger `txn-ba9f1b10…` |
| `condition_missing` | `OpenViking 的 max_concurrent：2。` | `如果启用 VLM，OpenViking 的 max_concurrent：2（默认值）。` | increment 0.5, similarity 0.727 | inject seq 28, 221 tokens, ledger `txn-0d00d76b…` |

The blocks carry:

```text
注：当前上下文仅部分提及该事实；以下为完整事实，请补全缺失部分。
注：当前上下文缺少该事实的条件/前提；使用前请核对条件。
```

Two real bugs were fixed before these results: the current user question was being counted as visible context knowledge and classified `evidence_insufficient`; and `2（默认值）` was normalized to `2（` before the parenthetical was removed, producing a false `value_conflict`. `buildContextKnowledge` now filters current user messages and task questions, and `pairs()` removes the parenthetical before trailing punctuation.

**Limit**: stub backend, mock LLM, one prompt per state; official `autoCapture=false`; the annotation is present in the injected block but the experiment does not show that the model used it or improved a decision.


## 4.5 Real active semantic-equivalent context (2026-12-01)

One isolated active session used two stub endpoints with the same topic URI. The official 0.5.42 plugin put a paraphrase in the context (seq 13) and Reflex retrieved the original fact:

| Official context | Reflex fact | Classifier | Decision |
|---|---|---|---|
| `OpenViking 的 max_concurrent 默认值是 2。` | `OpenViking 的 max_concurrent：2（默认值）。` | `fully_known`, increment 0, `same_assertion_visible`, similarity 0.923 | abstain `fully_known_context`; no injection, no ledger |

This is the intended suppression behavior: the same knowledge is already visible, so a duplicate injection would add permanent context rent without adding information. The classifier guard is deliberately narrow (shared entity, equal version, similarity >= 0.55); this one machine-authored paraphrase does not establish broad or cross-language equivalence accuracy.

**Limit**: stub backend, mock LLM, one prompt, machine paraphrase; no model decision or task benefit is measured.

## 4.6 Real active compaction visibility_unknown (2026-12-01)

The first real compaction attempt exposed a state bug rather than the intended state. After the host replaced seq 11–30 (including the Reflex injection at seq 25), `recoverSurfaceInjections()` rebuilt the injection from its append event in the session log and put seq 25 back into `injectedSeqs`; every follow-up turn then abstained `already_injected` and never reached the classifier. The fix skips plugin blocks whose seq falls inside a later `surfaceOp.replace` range.

After the fix, the same session was resumed with a new user question after compaction:

| Item | Value |
|---|---|
| Session | `session-88f2f2eb-3620-447d-936f-246c88466478` |
| First injection | `Fc631569c41` (F006), seq 25, 180 tokens, `txn-e1e30894…` |
| Compaction | startSeq 11, endSeq 30, shadowed `[11,12,13,18,22,25,26,30]` |
| Follow-up | turn 6, step 2, prompt `COM15 打开失败的原因是什么？` |
| Classifier | `visibility_unknown`, increment 1, reason `context_visibility_unknown`, candidates 3 |
| Decision | inject `Fc631569c41`, seq 111, 180 tokens, `txn-f8986d72…` |
| Context units | 19 total, 12 visible, 1 summary, 6 unknown |

The block injected at seq 111 carried the fact and the validity marker. The `visibility_unknown` note in `format.mjs` was added after this run, so the captured block predates it; the note is covered by `test/unit/format.test.mjs`.

**Limit**: stub backend with one fact, mock summary deliberately unrelated to the fact, mock LLM; the follow-up question was issued by this investigation, not an independent user; the second compaction immediately shadowed seq 111, so the evidence is the step-2 decision and committed ledger row. A real summary that mentions COM15 would classify as `evidence_insufficient` or `fully_known` instead.


## 4.7 Request-level visibility

The eight-state tests above reconstruct visibility from the session log and the pre-step payload.
Section 3.11 of `REAL_EXECUTION_TASK_BENCHMARK.md` adds a raw request capture: the post-tool
Ollama request contains the Reflex block as its last user message, and the earlier current user
message is present as a plain user message. That confirms the two sources of "visible knowledge"
used by this report are actually in the target request for that run. It does not prove the model
attends to them.

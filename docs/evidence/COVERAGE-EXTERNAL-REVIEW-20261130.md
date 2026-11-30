# Coverage external model review summary (2026-11-30)

- **Source**: user-provided GPT review text in session message m21848. This file is a structured summary, not a verbatim copy; per-case tables remain in the session.
- **Label**: `external_llm_review` — **not human_review**, not counted toward the coverage-quality gate.
- **Scope**: 40 coverage-review cases selected from `eval/review/coverage-sample.json`; the reviewer states it did not receive the full raw audit JSON, so retrieval-miss and selection-miss judgments remain uncertain where the full pool was not shown.
- **Relation to the human review**: this text is archived separately. The file `eval/review/coverage-answers.human.json` is LYM's own answer file and is scored independently; the two are not merged or averaged.

## Reported summary

- All 40 cases reviewed; label must be `external_llm_review`.
- 8 priority abstentions: P022, P025, P029, P037, P040, P045, P052, P057.
  - P029 marked decisionAppropriate=no; most others uncertain.
  - P029 comment: F41849f5df6 records `recallCompressTimeoutMs=110000`, but its source topic was not retrieved; suspected retrieval miss.
  - P037/P040/P045/P052/P057 comments ask for clearer attribute binding, full pool, or knowledge increment.
- 15 injections:
  - P030/P031 accepted, but facts mix several config items (atomicity concern).
  - P035/P047 marked decisionAppropriate=no: selected Fcf1685def1 lacks an explicit `embedding` attribution; better candidates were Faf71fab7a3 / F3feeeb9ea8.
  - P036 marked no: injected historical `timeout=900` while later evidence records 300.
  - P048 uncertain: 277-token injection includes source signatures; `max_iterations=3` may be an ExtractLoop default rather than a schema limit.
  - P059 uncertain: explanation of cross-type duplicate extraction may already be implied by the task.
- Remaining abstentions:
  - REV-001/006/011, N066/071/076/081/086/091/096, REV-002 often judged invalid/ambiguous questions rather than evidence of correct abstention.
  - P021/P026/P042/P054 flagged as possible retrieval misses; P042 notes commitTokenThreshold=8000 evidence appears in another task but not this candidate set.
- The review still used `route=find, maxTopics=5`; it cannot validate the fact-level hybrid retrieval or the new fact index.

## Consolidated findings

1. **Entity/attribute binding**: P035/P047 selected a fact without explicit `embedding` attribution even though clearer candidates were in the pool.
2. **Temporal validity**: P036 injected an older `timeout=900` while later evidence says 300; lifecycle/supersedes/version checks are insufficient.
3. **Atomicity**: P030/P031 facts bundle multiple config keys; P048 injects a long source-signature block. Finding the answer is not the same as minimal necessary knowledge.
4. **Retrieval**: P029/P042 suggest topic top-5 misses; the review cannot distinguish retrieval miss from selection miss without the full raw pool.
5. **Known knowledge**: P059 needs a check whether the task context already contains the relevant decision knowledge.
6. **Question validity**: several negatives are ambiguous questions, not valid evidence for abstention precision.

## Use

These are improvement leads only. No production thresholds were changed to satisfy this review, and this document does not certify coverage quality. The human review score is recorded in `eval/review/coverage-comparison.json`; this external review is excluded from `tools/release-check.mjs`.

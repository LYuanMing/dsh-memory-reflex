# Context awareness semantic evaluation

Status: **partial**. The eight-state implementation is unchanged in shape; this evaluation tests whether it recognizes semantic equivalence, multi-message coverage, units, condition, negation, history, and compaction visibility. It is not a production Tier2 evaluation.

## 1. Method

- Runtime: Reflex HEAD 22076b2 plus the local changes in this round, DSH 0.2.2-rc.3, Node v26.13.0.
- Dataset: 20 assistant-curated cases in `eval/context-semantic-eval.mjs`, two per category:
  exact, Chinese paraphrase, English paraphrase, multi-message, unit equivalence, condition missing, negation, outdated, compaction visibility, conflict.
- Classifier: production `ContextKnowledge.classify` (no Tier2, no embeddings).
- Expected: `fully_known` suppresses; condition/conflict/outdated/visibility/partial inject.
- Label source: assistant_curated, not human review.
- Result: `eval/results/context-semantic-evaluation.json`, SHA256 `7e80acc118d698374726d1fe4fdf6c8054af0e4e194054fd7761aaaf3bdb16b8`, 8,525 B.

## 2. Result

| Metric | Value |
| --- | --- |
| Cases | 20 |
| State accuracy | 0.80 |
| Decision accuracy | 0.95 |
| Known suppression rate | 0.90 |
| Novel knowledge recall | 1.00 |
| False suppression rate | 0.00 |

| Category | Cases | State correct | Decision correct |
| --- | --- | --- | --- |
| exact | 2 | 2 | 2 |
| zh_paraphrase | 2 | 1 | 1 |
| en_paraphrase | 2 | 2 | 2 |
| multi_message | 2 | 2 | 2 |
| unit_equivalent | 2 | 2 | 2 |
| condition_missing | 2 | 2 | 2 |
| negation | 2 | 0 | 2 |
| outdated | 2 | 1 | 2 |
| visibility_unknown | 2 | 2 | 2 |
| conflicted | 2 | 2 | 2 |

## 3. What was changed to support semantics

The first run of these cases was worse: Chinese and English paraphrases, multi-message splits, and unit forms were all treated as partial or conflicting. The final run adds narrow, testable normalizations:

1. **Attribute aliases**: "并发上限/最大并发/并发数" canonicalize to `max_concurrent`; "超时/超时时间" to `timeout`; "最大 token/token 上限" to `max_tokens`.
2. **English separators**: `is/are/equals` are accepted in the key-value pattern.
3. **Adjacent user messages**: two consecutive visible user units are also considered as one joined unit, so "OpenViking 的 max_concurrent" + "为 2。" is complete.
4. **Equal-score preference**: when two units have the same score, the longer text is considered first, so a joined unit is not shadowed by a fragment.
5. **Value cleanup**: trailing periods and repeated modifiers are stripped before comparison.
6. **Duration units**: a numeric value followed by milliseconds, seconds, minutes, or hours is normalized to seconds, so "5 分钟" and "300 秒" are the same quantity. The matched quantity also counts as covered when deciding full knowledge.

These are generic normalizations, not per-case answers. They do not add a semantic model.

## 4. Remaining failures

- **One Chinese paraphrase**: "OpenViking 最多允许 2 个并发请求。" has the right meaning but no explicit key; it remains partially known. The alias layer does not parse this construction.
- **Negation state 0/2**: "不是 2，而是 4" is treated as `partially_known` rather than `conflicted`, although the decision is still to inject. The state label is wrong; the safety decision is right.
- **Outdated state 1/2**: "旧版本" is still `conflicted` rather than `outdated`; the decision to inject is right.
- **No false suppression**: all novel cases injected, so the errors are over-injection/state labels, not silent loss.
- Unit equivalence is now 2/2 after duration normalization; this is a narrow parser, not general unit semantics.

## 5. What this proves

- Exact known context is suppressed (2/2).
- Condition-missing, conflict, and compaction visibility are recognized (6/6).
- Multi-message coverage works after the join (2/2).
- Chinese paraphrase is only partially handled (1/2); English paraphrase is 2/2; unit equivalence is 2/2 for durations.
- Known suppression is 0.90, not 1.00. This is still below what a general "semantic awareness" claim would require.

## 6. Limits

- 20 synthetic cases, assistant labels, no human review.
- Lexical classifier with narrow aliases; no embedding, no model, no Tier2.
- The cases are development regression, not a held-out semantic benchmark.
- No real DSH model request context here; the request-level capture is in the E6/E7 reports.

## 7. Verdict

Context awareness remains **partial**. It is safe in the tested conflict/condition/compaction cases and does not falsely suppress novel facts; duration equivalence is now handled. It cannot yet be described as general semantic knowledge awareness: one Chinese paraphrase, the negation state label, and one outdated label remain wrong. General paraphrase parsing and a semantic model are the next concrete gaps.

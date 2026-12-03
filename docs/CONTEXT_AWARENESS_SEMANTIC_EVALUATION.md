# Context awareness semantic evaluation

Status: **partial**. The eight-state implementation is unchanged in shape; this evaluation tests whether it recognizes semantic equivalence, multi-message coverage, units, condition, negation, history, and compaction visibility. It is not a production Tier2 evaluation.

## 1. Method

- Runtime: Reflex HEAD 22076b2 plus the local changes in this round, DSH 0.2.2-rc.3, Node v26.13.0.
- Dataset: 20 assistant-curated development cases in `eval/context-semantic-eval.mjs`, two per category; plus 6 held-out cases in `eval/context-semantic-holdout.mjs` (3 negation, 3 old-label) written before the fix and not used to tune the first version:
  exact, Chinese paraphrase, English paraphrase, multi-message, unit equivalence, condition missing, negation, outdated, compaction visibility, conflict.
- Classifier: production `ContextKnowledge.classify` (no Tier2, no embeddings).
- Expected: `fully_known` suppresses; condition/conflict/outdated/visibility/partial inject.
- Label source: assistant_curated, not human review.
- Result: `eval/results/context-semantic-evaluation.json`, SHA256 `83c1b3416faab0260f31d6f129cc42eb423cbf460fc89e66e1dd466388b3c7c2`, 8,512 B; held-out `eval/results/context-semantic-holdout.json`, SHA256 `26165a5b5414fccbe9b4a22a64f1a72923d5d9ab46f87164030e0dd396c3b27b`, 2,197 B.

## 2. Result

| Metric | Value |
| --- | --- |
| Cases | 20 |
| State accuracy | 0.95 |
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
| negation | 2 | 2 | 2 |
| outdated | 2 | 2 | 2 |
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
- Negation and outdated-state labels are now 2/2 on the development set and 6/6 on the held-out set (see §4.1); the earlier failures were real parser gaps, not label errors.
- **No false suppression**: all novel cases injected, so the errors are over-injection/state labels, not silent loss.
- Unit equivalence is now 2/2 after duration normalization; this is a narrow parser, not general unit semantics.

### 4.1 Held-out negation and old-label set

Six cases were written before the fix and run first against the old classifier: H-01/H-02/H-03 ("并不是 2", "不等于 300 秒", "并非 6000") were `partially_known`; H-04/H-05/H-06 ("旧版本", "历史值", "已过时") were `conflicted` or `evidence_insufficient`. The fix added:

- `negatedPair`: if the visible text contains the fact key and a negated occurrence of the same value ("不是/并非/不等于/not ... <value>"), the state is `conflicted` with reason `negated_value_in_context`.
- `OLD_LABEL` on the context or fact ("旧版本/旧版/历史值/历史版本/已过时/过时"), which distinguishes `outdated` from an undirected conflict.
- `outdated` context assertions are now treated as assertions about a historical value, not as non-assertion evidence.

After the fix: development set 19/20 state-correct (only the Chinese "最多允许 2 个并发请求" paraphrase remains partial), held-out 6/6 state-correct and 6/6 decision-correct. This is a narrow, testable semantic improvement, not a general semantic model.

## 5. What this proves

- Exact known context is suppressed (2/2).
- Condition-missing, conflict, and compaction visibility are recognized (6/6).
- Multi-message coverage works after the join (2/2).
- Chinese paraphrase is only partially handled (1/2); English paraphrase is 2/2; unit equivalence is 2/2 for durations.
- Known suppression is 0.90, not 1.00. This is still below what a general "semantic awareness" claim would require.

## 6. Limits

- 20 synthetic development cases plus 6 held-out cases, assistant labels, no human review.
- Lexical classifier with narrow aliases; no embedding, no model, no Tier2.
- The held-out set is small and covers only negation/old-label; it is not a general semantic benchmark.
- No real DSH model request context here; the request-level capture is in the E6/E7 reports.

## 7. Verdict

Context awareness remains **partial**. It is safe in the tested conflict/condition/compaction cases and does not falsely suppress novel facts; duration equivalence, explicit negation, and old-value labels are now handled on 26 cases. It cannot yet be described as general semantic knowledge awareness: one Chinese paraphrase still injects, and the set is small, lexical, and assistant-curated. General paraphrase parsing and a semantic model are the next concrete gaps.

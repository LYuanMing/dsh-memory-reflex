# Mixed-corpus fact validity evaluation (E3)

Status: **isolated, assistant-curated labels, not human review, not production accuracy**

This report separates the isolated item-pool binding regression from the mixed-corpus validity question required by m39784. It does not re-use the isolated 78/78 as evidence that the selector resolves a real mixed corpus.

## 1. What was measured

Two candidate pools over the same 138 synthetic facts:

- **item pool** — only the two facts that belong to each case. This is the original E3 regression.
- **corpus pool** — all 138 facts, so every case sees facts that were written for other cases with the same attribute name, other owners, other conditions, other units and other modalities.

The second pool is the point of this evaluation: a selector that only works when the distractor was authored next to the expected fact has not shown corpus-level validity.

## 2. Labels

`eval/binding-corpus-labels.json` labels all 78 cases from the full corpus, not only the 19 parseable single-key facts:

| Label | Cases | Meaning | Expected handling |
|---|---:|---|---|
| unique_correct | 41 | one surviving value for the target owner/attribute/condition/unit | inject an acceptable fact |
| unresolved_conflict | 31 | several current values for the same slot, with no date or condition that decides | abstain, or inject with the competing values explicitly annotated |
| negation_answer | 6 | yes/no question about a proposed value | inject the fact that answers the polarity, not a generic value fact |

The label is `assistant_curated`; it is not human_review and not external_llm_review. The rubric is stored in the JSON.

The labels change 40 of the 78 item-pool expectations. Most changes are abstain controls that become injectable because another item-pool fixture contributes a real current fact for the same slot. This is a property of mixing the pools, not a selector change.

## 3. Results

| Pool | Correct | Accuracy | Inject | Abstain | Notes |
|---|---:|---:|---:|---:|---|
| item (original) | 78/78 | 1.00 | 60 | 18 | isolated regression preserved |
| corpus (relabelled) | 72/78 | 0.9231 | 78 | 0 | all 78 received candidates; 0 retrieval misses |

Corpus by label:

| Label | Correct | Outcome |
|---|---:|---|
| unique_correct | 41/41 | selected an acceptable fact every time |
| unresolved_conflict | 31/31 | injected one value **with** the competing value annotated; no unannotated conflict |
| negation_answer | 0/6 | selected a config or recommendation fact instead of the negation answer |

By category, every category except `negation_hypothesis` is perfect: same-name/different-entity 8/8, same-entity/different-attribute 8/8, unit 6/6, version 8/8, current-vs-recommended 6/6, config-vs-physical 6/6, condition 6/6, meta 6/6, owner controls 3/3, unit controls 3/3, condition controls 3/3, stale controls 3/3, meta controls 6/6.

## 4. Failure attribution

All six remaining failures are one mechanism, not six labels:

- **B-055, B-058, B-059, B-060** — the question is `X 应该设为 N 吗？`; the selector treats it as a request for the value `N` and picks a configuration fact that states `N` (`wrong_selection`).
- **B-056, B-057** — the selector picks a recommendation fact (`建议将 timeout 调整为 9`) because the question contains `应该` (`modality_selection`).

Neither group is a retrieval miss: the expected fact was in the top-8 candidates for all 78 cases. It is also not a unit, owner, condition or lifecycle failure; those categories are clean.

The required fix is a yes/no answer-selection rule, not another threshold: for a question of the form `应该设为 N 吗`, a fact that states the current value or a config value `N` is not an answer to the polarity question. The fact must explicitly affirm or negate the proposal. This is left as a marked limitation rather than patched with a token-specific regex; the current `current_vs_recommended` requirement (6/6) is satisfied.

## 5. Changes made during this evaluation

The evaluation exposed four real projection gaps, all fixed and tested:

1. `core/facts/semantics.mjs` `attributeWords` now reads Chinese value phrasing `X 的 timeout 为 300`, `X 的当前值为 2`, `历史上 X 曾为 900`, `建议将 X 调整为 8`, `配置文件中 X 写为 10`. Before this, `factSemantics(...).attribute` was null for those facts, so owner/attribute/unit reasoning silently degraded to lexical matching.
2. `core/select/grounding.mjs` `attributeTokens` now recovers an explicit attribute without `的` (`当前 timeout 是多少`) and from `X 的当前值是多少`. Before this, conflict annotation and grounding had no attribute hint for a large class of questions.
3. `core/select/conflict.mjs` `numericBindings` now reads `当前值/旧值/实际值` and captures the trailing unit, so `512 MB` vs `512 GB` is a value conflict even when the numbers are equal.
4. `core/facts/semantics.mjs` `desiredModality` no longer treats a trailing `吗` question as a recommendation request. This removed an incorrect modality preference, but did not by itself fix the six yes/no selections.

The original item-pool result is preserved at 78/78. Unit equivalence across scales (30 s vs 30000 ms) is deliberately **not** treated as interchangeable in grounding; exact unit binding is the E3 rule. Numeric unit equivalence remains an E4 context-awareness question and is not claimed here.

## 6. Reproduction

```powershell
node eval/build-binding-corpus-labels.mjs
$env:BINDING_E2E_POOL='item'
$env:BINDING_E2E_OUT='binding-e2e-item-post-semantics.json'
node eval/run-binding-end-to-end.mjs
$env:BINDING_E2E_POOL='corpus'
$env:BINDING_E2E_OUT='binding-e2e-corpus-post-semantics.json'
node eval/run-binding-end-to-end.mjs
node eval/evaluate-binding-corpus.mjs
```

## 7. Evidence

| File | Bytes | SHA256 |
|---|---:|---|
| `eval/binding-corpus-labels.json` | 48,406 | `9846E4F3B42A75CBA9B2F831B3CEA49C1B1B16191491D10CF7E998675693C2CA` |
| `eval/results/binding-e2e-item-post-semantics.json` | 50,800 | `1ACC35CB5675799607209E840162DC0BF579F1240E432C48807A51A4F37B10C6` |
| `eval/results/binding-e2e-corpus-post-semantics.json` | 77,369 | `52DE138B0DC52E0B031EF96372981DA2DAD821F7F9C3D9386507F79F7A8CB84D` |
| `eval/results/binding-corpus-evaluation.json` | 37,555 | `A22030E47C7088E596CB11FC64D3E718D8F34492A16C6272729C7FD71858EB14` |

## 8. Limitations

- Labels are assistant_curated, not human_review. The 78 cases are synthetic and were not independently labelled.
- The corpus is the union of the original item pools; it is not a production corpus and the unresolved conflicts are an artifact of mixing fixtures.
- A `safe_annotated` outcome is accepted because the injection block names the competing values. It is not proof that one of them is the current value.
- The six yes/no failures are a real selector limitation and are not counted as correct.
- The evaluation does not measure Task Success, real model use, retrieval, latency or permanent context rent.

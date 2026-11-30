# CONTEXT_AWARENESS_EVALUATION

**Status**: Implemented / Tested / Synthetic-Validated; not production-enabled and not a real-context acceptance result.
**Date**: 2026-11-30
**Code**: `core/context/awareness.mjs`, `core/runtime/app.mjs`, `core/select/validity.mjs`
**Evidence**: `eval/results/context-states-v1.json` (SHA256 `85854C9D5A56B3B371FCB6667F484847211F82B0CD32B9A552B034426B9E4E2E`), `test/unit/awareness.test.mjs` 12/12, `docs/evidence/G13-official-reflex-awareness.txt`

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

## 5. Honest limits

- No real-context eight-state dataset has been collected; the 8/8 result is synthetic.
- The semantic-equivalence guard is narrow and does not cover cross-language paraphrase.
- The official-recall dedupe was verified in one real session with a stub backend; it is not a production-wide measurement.
- `context.awareness.enabled` remains `false` by default. No production decision uses this classifier.
- Shadow mode does not persist its decision, so a shadow "known" state cannot be treated as a real context for a later turn.

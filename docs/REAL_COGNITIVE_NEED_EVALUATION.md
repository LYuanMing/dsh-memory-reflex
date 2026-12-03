# Real cognitive need evaluation (E1)

Status: **assistant-curated labels; holdout was frozen before the final guard; not human review; not Task Success**

## 1. Why the earlier E1 was not enough

The earlier real-workload E1 treated every successful tool result as having no knowledge need. That made the benchmark easy: a successful read of an unknown object could never be a false negative. It also reported one combined precision/recall, hiding detection, admission, duplicate suppression and retrieval failures.

This evaluation separates four decisions:

1. **detection** — was a real cognitive gap present?
2. **admission** — did the detector open a need for it?
3. **duplicate suppression** — was a repeated need suppressed?
4. **retrieval** — was a candidate fact available? (reported separately; not part of E1)

## 2. Dataset

`eval/cognitive-need-cases.json`: 64 cases / 72 decision points, 8 classes × 8.
`eval/cognitive-need-holdout.json`: 32 cases / 36 points, 8 classes × 4, frozen before the final guard and marked `heldOut: true`.

Classes:

| Class | Expected |
|---|---|
| tool_failure_recovery | recovery need after a failed tool |
| successful_unknown_object | knowledge need after a successful read of an unknown object |
| success_conflicts_history | need when a success contradicts prior knowledge |
| constraint_before_action | constraint need before a risky action |
| active_counterevidence | counterevidence need |
| known_or_ordinary_success | no need |
| existing_candidates_duplicate | first need admitted, second suppressed |
| unrelated_new_question | no need |

Labels are `assistant_curated`, rubric `cognitive-need-v2`. No human_review or external_llm_review is claimed.

## 3. Implementation under test

The default R13 safe configuration is `need.successfulToolObservation = "off"`. A new opt-in `strict` mode uses successful-result bindings/disclosures:

- `core/need/signals.mjs`: `successBindings` (key=value pairs in a successful result), `successDisclosure` (a named object with a numeric property, e.g. `session.v4.jsonl.zstd contains 9 ...`), `isNonMemoryQuery` (arithmetic, translation, UUID, formatting, date, summarize/polish this sentence).
- `core/need/detector.mjs`: R13 fires on `successNovelty` or `successBinding`; `strict` requires an investigative task **and** a concrete binding. Focus prefers the binding key or disclosed object. R1 is suppressed for non-memory questions. R2 does not fire on output/format instructions (`不要输出`, `只回答`).
- `core/runtime/app.mjs`: records `bindings`, `disclosure` and `successBinding` on the stimulus and `tool_result_observed`.

## 4. Results

### Development set (not held out)

| Mode | TP | FP | TN | FN | Precision | Recall | Accuracy |
|---|---:|---:|---:|---:|---:|---:|---:|
| strict | 48 | 0 | 24 | 0 | 1.00 | 1.00 | 1.00 |

Duplicate: 8/8 first admitted, 8/8 second suppressed.

### Frozen holdout — strict

| TP | FP | TN | FN | Precision | Recall | Accuracy |
|---:|---:|---:|---:|---:|---:|---:|
| 24 | 1 | 11 | 0 | 0.9600 | 1.0000 | 0.9722 |

The one false positive is `CH-032` — `今天是几号？` — admitted as a knowledge/definition need. `isNonMemoryQuery` covers `今天几号` but not `今天是几号`; the failure is kept rather than hidden by widening the regex after seeing the holdout. It is a real date/ordinary-question gap.

Duplicate: 4/4 first admitted, 4/4 second suppressed.

### Frozen holdout — off

| TP | FP | TN | FN | Precision | Recall | Accuracy |
|---:|---:|---:|---:|---:|---:|---:|
| 20 | 1 | 11 | 4 | 0.9524 | 0.8333 | 0.8611 |

All four false negatives are `successful_unknown_object` (0/4). This is the cost of the default-safe configuration: it does not see a successful read of an unknown object. `strict` recovers 4/4 of them, so the capability is not deleted; it is opt-in and must be validated before production.

### Duplicate and admission

- Development: 8/8 duplicates suppressed after first admission.
- Holdout: 4/4 duplicates suppressed.
- Detection recall in strict is 1.00; admission is reported separately in the JSON rows.

## 5. What this does and does not prove

**Proves:** on this frozen synthetic set, the detector can distinguish failure recovery, successful unknown-object disclosure, success/history conflicts, constraints, counterevidence, ordinary success, duplicate needs and unrelated questions. The strict mode recovers the successful-unknown-object class that `off` misses.

**Does not prove:** real terminal success, retrieval quality, injection value, task benefit, human agreement, or that the strict guard generalizes to another workload. The holdout is 36 points, not a production sample. The labels are assistant-curated.

## 6. Reproduction

```powershell
$env:EVAL_COGNITIVE_NEED_MODE='strict'
$env:EVAL_COGNITIVE_NEED_CASES='eval/cognitive-need-holdout.json'
$env:EVAL_COGNITIVE_NEED_RESULT='eval/results/cognitive-need-holdout-strict.json'
node eval/run-cognitive-need-benchmark.mjs
```

## 7. Evidence

| File | Bytes | SHA256 |
|---|---:|---|
| `eval/cognitive-need-cases.json` | 51,006 | `9017144991C4CE07AF07800D342690034CE5A3FAECC2FE1DD629B4BB9D1F872A` |
| `eval/cognitive-need-holdout.json` | 23,689 | `21195FCADF8E2CFBFBEBE6306AF64AD75E40BC3BC3EF22E7830430C1FD67C386` |
| `eval/results/cognitive-need-strict.json` | 134,002 | `996338CC138728A3B30526AABFC0C52BACC4CFDB48A80D678DC025239318CA7F` |
| `eval/results/cognitive-need-holdout-strict.json` | 66,749 | `E5BD40FB25EE0E9DF6E19099CE1BCC1007DDB5424583EC1BAF750F7D94CA9EFC` |
| `eval/results/cognitive-need-holdout-off.json` | 64,264 | `9E133ECEDA73899C59A5D4AB29CC5B1556D8B66A011178344F0D5C5CB1074354` |

## 8. Limitations

- Labels are assistant-curated; the corpus is synthetic.
- 36 holdout points and one false positive are not enough to estimate production precision.
- The strict mode is not enabled by default. R13 remains `off`.
- The benchmark runs the detector offline; it does not execute the Agent or measure retrieval, injection, OTR or Task Success.
- The false positive and the four `off` false negatives are retained, not patched after the fact.

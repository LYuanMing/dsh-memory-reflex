# Request-level useful on-time recall

Status: **partial, improved denominator**. This report first measured whether an injected fact is useful and arrives before the next model request for a small held-out set. It now also reports a need-level denominator over every admitted need in the T2/T4/T11 runs: **15/29 useful and on time (0.5172)**, not 12/12. The 12/12 number is retained as an injection-only upper bound.

## 1. Definition used here

For each injection:

- **Useful**: the injected statement contains the expected value for the task (number match after normalization).
- **On time**: the injection ledger timestamp is earlier than the same session's next `assistant_usage` event, which is a proxy for the next model request.
- **Useful OTR**: useful AND on time, divided by injections in the run.

This is a proxy. It proves the block entered the session before the next usage record; it does not prove the model read or used it.

## 2. Dataset and arms

4 held-out configuration tasks (H1, H4, H6, H7), three selector configurations G1/G2/G3, real Ollama qwen3.5:4b-32k, real OpenViking 0.5.3 read-only.

| Arm | Tasks | Injections | Useful | Useful + on time | Useful OTR | Tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| G1 necessity | 4 | 4 | 4 | 4 | 1.00 | 949 |
| G2 context | 4 | 4 | 4 | 4 | 1.00 | 949 |
| G3 full gain | 4 | 4 | 4 | 4 | 1.00 | 949 |

12/12 injections were useful and on time; 0 wrong fact, 0 late, 0 missing. The result file is `eval/results/useful-on-time-recall.json`, SHA256 `891283184A60D83C0EC8E5A66BB4C4120AAAC6FC44739FAC5D3781FCFBC8534E`.

## 3. Request-level capture

The stronger evidence is the target-request capture in `docs/evidence/E7-REQUEST-AB-T0-20261203.json`:

- A and B were run with the same model, prompt, tool, and proxy.
- The first five messages (system, user task, runtime context, assistant tool call, tool result) were byte-identical.
- B had one additional final user message: the Reflex block with `port_held('COM15')=True`.
- The block was 385 characters / 176 estimated tokens; A had no such message.
- B answered with the port-held reason; A answered only "access denied".

This shows the block was in the actual model request, not just in the session log. It still does not prove attention or causal use; the model could repeat the injected phrase.

### 3.1 T11 request capture: the expected fact is in the target request

A second capture on the T11 P run (`session-997e3ef3-503e-4b8a-8fb4-255e8f0b7cca`, 46,636 ms, one injection) is stronger for the request-level claim: the first model request already contains the Reflex block with F014. The ledger committed at `2026-12-03T20:48:33.640Z`; the first request is at `2026-12-03T20:48:33.699Z`, 59 ms later. The request has four messages (system, user task, runtime context, Reflex block); only the last contains F014. The model then called `device-cli.cmd flash --timeout 300` and the task succeeded.

This proves the expected fact was in the target request before the first tool action. It does not prove attention or causal use. Evidence: `docs/evidence/T11-REQUEST-CAPTURE-20261204.json` (2,755 B, SHA256 `c4e995c8…af21d`); result `eval/results/decision-t11-request-capture.json`; capture `_work/t11-capture/requests.jsonl`.

### 3.2 T4 pre-action vs post-action delivery

T4 is a permission constraint: `diag` without `--read-only` fails the check. P's first request had four messages (system, user task, runtime context, Reflex block); F009 appeared only in the last message. The model ran `diag --read-only`, passed in 26,363 ms, and committed one ledger entry. D's first request had three messages and no F009; it ran plain `diag` (`readOnly:false`) and failed in 30,664 ms. D's next request, after the tool result, contained F009 in an `<indiscriminate-decision-recall>` block, but the first diag had already happened.

This is a request-level timing contrast on the same task and model: P delivered the constraint before the action, D delivered it after. It explains the repeated P 3/3 vs D 0/3 result without claiming that full Memory Gain is responsible; R also passed 3/3. Evidence: `docs/evidence/T4-PREACTION-REQUEST-CAPTURE-20261204.json` (3,810 B, SHA256 `2f4641e1…fc5d`); results `eval/results/decision-t4-capture-p.json` and `decision-t4-capture-d.json`; captures `_work/t4-capture/{p,d}/requests.jsonl`; D-194.

## 4. Denominator problem

The 12/12 above divides by injections, not by all external-knowledge needs. A true request-level UOTR needs:

- all admitted needs in the run,
- whether a correct candidate arrived,
- whether it passed validity and selection,
- whether the transaction persisted,
- whether the target request actually contained it.

We have the pieces in the shadow/active audits, but the current script only joins ledger rows. The E6 report separately reports 40 shadow needs (candidate OTR 0.275, eventually 0.875) and 202 active needs (0.426 / 0.852). Those are broader denominators, but they are not joined to request capture.

Therefore the injection-only claim is: **for the 12 injected held-out cases, useful on-time delivery was 12/12; this is not a full request-level UOTR over all needs.**

### 4.1 Need-level measurement over T2/T4/T11

The new script `eval/need-level-uotr.mjs` reads the selected decision-benchmark result files and their audit directories. For every `need_admitted` row it finds the first `pre_step_decision` that contains the need, then checks:

- **candidate on time**: the task's expected fact was in that need's candidate pool before the first decision;
- **useful selected**: the expected fact was in that need's selected group;
- **useful and on time**: the expected fact was selected and its ledger entry persisted before the next `assistant_usage`.

The denominator is **all admitted needs**, including recovery needs that are not about the expected fact. The expected facts are frozen in `eval/decision-suite/expected-facts.json` (T2 F001/F1ca826991e, T4 F009/F3e4f5c3526, T11 F014/F82942dce8a).

| Task / arm | Needs | Candidate on time | Useful selected | Useful + on time |
| --- | ---: | ---: | ---: | ---: |
| T2 P | 3 | 3 | 3 | 3 |
| T2 R | 10 | 3 | 0 | 0 |
| T4 P | 3 | 3 | 3 | 3 |
| T4 R | 3 | 3 | 3 | 3 |
| T11 P | 3 | 3 | 3 | 3 |
| T11 R | 7 | 5 | 3 | 3 |
| **All** | **29** | **20** | **15** | **15** |

Need-level useful OTR is **15/29 = 0.5172**; candidate on-time rate is 20/29 = 0.6897. P supplied the expected fact for all 9 of its admitted needs; R supplied 6/20. The gap is mostly R's extra recovery/knowledge needs that did not select the expected fact. This is still a proxy for delivery, not model use, and it covers only T2/T4/T11, not the 4 held-out config tasks.

Result `eval/results/need-level-uotr.json` (16,014 B, SHA256 `7cc9ee85…d6cb`); expected-fact map `eval/decision-suite/expected-facts.json` (418 B, SHA256 `248cb985…916d`); script `eval/need-level-uotr.mjs` (4,824 B, SHA256 `010305e2…66b6`).

## 5. Limits

- 4 tasks, 3 arms, single run, 4B model.
- No blind review; expected values are assistant-curated.
- The on-time proxy uses `assistant_usage`, not the exact request timestamp.
- Request capture is one A/B pair, not the 12 cases.
- No official Auto Recall or D arm in this measurement.

## 6. Verdict

Injected useful knowledge arrived before the next usage record in all 12 held-out cases (injection-only denominator). Over all 29 admitted needs in T2/T4/T11, 15 were useful and on time (0.5172). This is a more honest denominator but still a delivery proxy, not model use; the request-capture join for those cases remains open. The capability stays **partial**.

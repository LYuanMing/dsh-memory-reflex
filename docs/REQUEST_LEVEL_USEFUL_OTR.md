# Request-level useful on-time recall

Status: **partial**. This report measures whether an injected fact is useful and arrives before the next model request for a small held-out set. It also records why the denominator is not yet "all real external-knowledge needs".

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

## 4. Denominator problem

The 12/12 above divides by injections, not by all external-knowledge needs. A true request-level UOTR needs:

- all admitted needs in the run,
- whether a correct candidate arrived,
- whether it passed validity and selection,
- whether the transaction persisted,
- whether the target request actually contained it.

We have the pieces in the shadow/active audits, but the current script only joins ledger rows. The E6 report separately reports 40 shadow needs (candidate OTR 0.275, eventually 0.875) and 202 active needs (0.426 / 0.852). Those are broader denominators, but they are not joined to request capture.

Therefore the correct claim is: **for the 12 injected held-out cases, useful on-time delivery was 12/12; this is not a full request-level UOTR over all needs.**

## 5. Limits

- 4 tasks, 3 arms, single run, 4B model.
- No blind review; expected values are assistant-curated.
- The on-time proxy uses `assistant_usage`, not the exact request timestamp.
- Request capture is one A/B pair, not the 12 cases.
- No official Auto Recall or D arm in this measurement.

## 6. Verdict

Injected useful knowledge arrived before the next usage record in all 12 held-out cases. The full denominator and request-capture join remain open; the capability stays **partial**.

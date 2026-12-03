# Useful on-time recall (E6)

Status: **proxy measurement, not request-payload proof**

## 1. Why candidate OTR is not enough

E6 already measured whether a candidate existed before a decision and whether an injection was committed before the next model request. That is necessary but not sufficient: an injected fact can be irrelevant, wrong, or committed too late for the decision that needed it.

`Useful On-time Recall Rate` adds two conditions:

1. the injected statement contains the value the task expects;
2. the ledger commit precedes the next `assistant_usage` for the same session.

This is still a proxy. DSH does not expose the exact model request payload in the audit log, so the report cannot claim the model actually read or used the fact. It can only claim the fact was persisted before the next model request.

## 2. Measurement

`eval/useful-on-time-recall.mjs` reads the E7 held-out result files and the corresponding audit directories:

- expected value from `eval/task-performance-heldout.json`;
- injection ledger entries for the exact session;
- `assistant_usage` after the ledger timestamp;
- useful = expected number/text appears in the injected statement;
- on time = ledger timestamp <= first later `assistant_usage` timestamp.

The audit directories are unique per run (`reflex-H1-g1`, `reflex-H1-g2`, `reflex-H1-g3`), so sessions are not mixed.

## 3. Result

Four held-out config tasks (H1, H4, H6, H7) × three config-level arms (G1 awareness off, G2 awareness on, G3 gain 0.2):

| Arm | Injections | Useful | Useful on time | Useful OTR | Wrong fact | Late | Tokens |
|---|---:|---:|---:|---:|---:|---:|---:|
| G1 | 4/4 | 4 | 4 | 1.0000 | 0 | 0 | 949 |
| G2 | 4/4 | 4 | 4 | 1.0000 | 0 | 0 | 949 |
| G3 | 4/4 | 4 | 4 | 1.0000 | 0 | 0 | 949 |

Each task received exactly one injection, the injection contained the expected value, and it was committed before the next assistant usage. The three arms are identical on these tasks because the question does not already contain the answer and the pool has no dependency chain.

**This is a ceiling result on four easy tasks, not a general useful-OTR estimate.** It shows the measurement path works and the injection transaction is timely; it does not show the fact changed a decision.

## 4. Related E6 measurements

| Measurement | Population | Result | Limit |
|---|---|---:|---|
| Shadow candidate OTR | 40 admitted needs | 0.275 on-time, 0.875 eventually available | candidate existence, not usefulness |
| Active candidate OTR | 202 admitted needs | 0.426 on-time, 0.852 eventually available | mixed active sessions, self-diagnostic traffic |
| Active injection OTR | 40 injections | 40/40 on time, p50 5 ms, p95 8 ms | conditional on candidate availability |
| Pinned Shadow window | 16 admitted needs | 14/16 candidate on time, 0 injections | new build not loaded by desktop |
| Useful OTR pilot | 12 injections | 12/12 useful and on time | four tasks, proxy timing |
| Need-level UOTR (T2/T4/T11) | 29 admitted needs | 15/29 useful and on time; 20/29 candidate on time | still a delivery proxy; no held-out config tasks |

The pinned Shadow window (since 2026-12-02T09:31:22Z, build `0a97b3c`) has 16 admitted needs, 14 candidates on time, 2 never available, 9 blocking (7 on time), 7 non-blocking (all on time), and zero injections because the mode is shadow.

## 5. What this proves

**Proves:** the useful-OTR metric can be computed end to end from real audit logs; on the tested tasks, every injection contained the expected value and was committed before the next model usage.

**Does not prove:** that the model used the fact, that the fact was necessary, that the injection changed the answer, or that useful OTR generalizes. The actual model request context is not captured; the timing is a proxy based on ledger and `assistant_usage` ordering.

## 6. Reproduction

```powershell
node eval/useful-on-time-recall.mjs
```

Inputs: `eval/results/task-performance-heldout-g{1,2,3}-20261203.json` and their `_work/task-performance/reflex-*-g*` audit directories.

## 7. Evidence

| File | Bytes | SHA256 |
|---|---:|---|
| `eval/results/useful-on-time-recall.json` | 20,847 | `891283184A60D83C0EC8E5A66BB4C4120AAAC6FC44739FAC5D3781FCFBC8534E` |
| `eval/results/runtime-delivery-pinned-20261202.json` | 11,999 | `84ADFAE9F9BEA5B60818B7EBA08E69B46C741F1C0076E823013394FFE7C9618C` |
| `eval/review/shadow-window.json` | current | 0.19/14 days, build `0a97b3c` |

## 7.1 Request-level check

Section 3.11 of `REAL_EXECUTION_TASK_BENCHMARK.md` captures the actual Ollama request with
`probe/ollama-capture-proxy.mjs`. The post-tool request contains the Reflex block as its last user
message, with the F006 statement and need id, and the ledger records seq 22 / 176 estimated tokens.
This upgrades delivery for that run from "ledger exists" to "the block is in the model request".
It still does not prove attention or use.

## 8. Limitations

- Useful is defined by the expected value in the statement, not by an independent judgment of necessity.
- Timing uses `assistant_usage`; one run now also has raw request capture, but the timing metric still uses usage events.
- Four tasks and one run per arm; no repeated seeds.
- G1/G2/G3 are config-level approximations, not the fixed-pool arms from E5.
- No human review; labels are assistant-curated.


## 7.2 Request-level A/B

Section 3.12 of `REAL_EXECUTION_TASK_BENCHMARK.md` captures A (no Reflex) and B (Reflex) on
`qwen3.5:4b-32k-t0`. The first five request messages are byte-identical; B adds only the Reflex
block. A answers "访问被拒绝"; B answers "端口被占用 (port_held='COM15')". This is the cleanest
delivery-to-behavior pair in the project so far, but it is one run per arm and the B answer may
simply repeat the injected phrase.

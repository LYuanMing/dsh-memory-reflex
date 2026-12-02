# E6 Runtime Delivery Report

Status: **Implemented / Tested / Runtime-audited** (not a controlled A/B, not Task Success).
Generated: 2026-12-01. Scope: m22514 E6 "Runtime Delivery（时间戳与 OTR）".

## 1. Scope and method

E6 asks whether recalled knowledge arrives **before the decision that needs it**, and how long delivery takes.
This report is built only from real DSH runtime audit logs that the plugin already writes
(`decisions.jsonl`, rotated segments, and `injection-ledger.jsonl`). No synthetic timestamps, no
offline replay is used as a substitute for a runtime observation, and no log was edited.

The analyzer is `eval/runtime-delivery.mjs`; metric aggregation is `eval/lib/delivery-metrics.mjs`.

## 2. Sources

### 2.1 Shadow (official gate window)

- Directory: `D:/OpenVikingData/_work/reflex-shadow-window/audit`
- Window: since `2026-11-29T11:12:08.000Z` (codeVersion 4ecc01b)
- 40 admitted needs, 0 real injections (shadow never writes the ledger).

### 2.2 Active probe runs (descriptive only)

| Directory | Log range (UTC) | Needs | Ledger rows | Ledger tokens |
|---|---|---|---|---|
| reflex-live-active | 2026-11-27T16:25 – 2026-11-28T08:52 | 27 | 5 | 1,164 |
| reflex-tool-positive | 2026-11-29T09:56 – 10:01 | 5 | 1 | 157 |
| reflex-context-state | 2026-11-30T16:00 – 16:38 | 6 | 5 | 1,041 |
| reflex-compact-awareness | 2026-11-30T16:49 – 17:20 | 55 | 12 | 2,152 |
| reflex-ollama-task | 2026-11-30T18:00 – 20:26 | 69 | 16 | 3,065 |
| **Total** | 2026-11-27 – 2026-11-30 | **202** | **39** | **7,579** |

These runs span **several commits** (the live-active directory predates the current build), so they are
not one homogeneous experiment. They are real delivery observations, not a controlled comparison.

## 3. Definitions

- **Candidate on-time**: at the need's first `pre_step_decision`, the audit recorded at least one
  candidate fact id for that need. `candidateTs <= firstDecisionTs`.
- **Late**: a candidate first appeared at a later step. **Never**: no candidate before the need left
  the open set.
- **Candidate eventually-available rate**: on-time + late, i.e. a candidate appeared at some point.
- **Injection on-time**: the ledger commit timestamp is not later than the first `assistant_usage`
  of the same session after the inject decision (fallback: within 5 s when usage is absent).
- **Injection latency**: ledger commit time minus the inject decision time.
- **OTR** = on-time count / admitted count. It is a timing ratio, not a correctness ratio.

## 4. Shadow results

| Group | Admitted | On-time | Late | Never | Candidate OTR | Eventually |
|---|---:|---:|---:|---:|---:|---:|
| All | 40 | 11 | 24 | 5 | 0.275 | 0.875 |
| Blocking | 20 | 10 | 8 | 2 | 0.500 | 0.900 |
| Non-blocking | 20 | 1 | 16 | 3 | 0.050 | 0.850 |

By need kind: recovery 17 (9/7/1), knowledge 18 (1/14/3), constraint 3 (1/1/1),
counterevidence 2 (0/2/0).

Candidate latency (35 samples with a candidate): p50 **20,643 ms**, p95 **2,424,581 ms**.
The tail is dominated by long desktop sessions where a need is admitted early and a candidate only
appears much later; the median already misses the decision by ~20 s.

## 5. Active results

| Directory | Needs | On-time | Late | Never | Candidate OTR | Eventually | Inject decisions | Injections | Injection OTR | Injection p50/p95 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| reflex-live-active | 27 | 2 | 10 | 15 | 0.074 | 0.444 | 6 | 6 | 1.000 | 6 / 14 ms |
| reflex-tool-positive | 5 | 5 | 0 | 0 | 1.000 | 1.000 | 1 | 1 | 1.000 | 5 / 5 ms |
| reflex-context-state | 6 | 0 | 6 | 0 | 0.000 | 1.000 | 5 | 5 | 1.000 | 8 / 8 ms |
| reflex-compact-awareness | 55 | 34 | 18 | 3 | 0.618 | 0.945 | 12 | 12 | 1.000 | 6 / 7 ms |
| reflex-ollama-task | 69 | 34 | 28 | 7 | 0.493 | 0.899 | 16 | 16 | 1.000 | 4 / 6 ms |
| **Total** | **202** | **86** | **86** | **30** | **0.426** | **0.852** | **40** | **40** | **1.000** | **5 / 8 ms** |

By blocking: blocking 102 needs (59 on-time, 30 late, 13 never; 13 injected); non-blocking 100 needs
(27 on-time, 56 late, 17 never; 27 injected).

By kind: recovery 67 (37/20/10, 12 injected), knowledge 83 (17/49/17, 27 injected),
constraint 23 (19/1/3, 1 injected), counterevidence 29 (13/16/0, 0 injected).

Candidate latency (172 samples): p50 **523 ms**, p95 **37,798 ms**. Injection latency (40 samples):
p50 **5 ms**, p95 **8 ms**; every injection landed before the next assistant usage.

## 6. Accounting correction (D-123)

The first pass reported 1 "missing injection": a 2026-11-27 transaction
`txn-10bbf8dd-2777-4a75-8e16-a6d92c18125c` (seq=12, 252 tokens) whose decision contained two groups
(`need-f966949d`, `need-3eaa6d1f`) but whose ledger row recorded only the primary need.

Root cause: `core/inject/controller.mjs` passed only `groups[0].need` to
`transactions.prepare`, and `core/inject/ledger.mjs` stored a single `needId`. This was an
accounting-granularity defect, not a delivery failure: the block was persisted once and served both needs.

Fix: transactions now carry `needIds` (primary `needId` kept for compatibility); the ledger,
persistence snapshot and surface recovery record `needIds`. The analyzer attributes old single-need rows
to every need of the decision that produced them. Result: 39 ledger rows covering 40 need-level
injections, `missingInjections = 0`, and the two-need row is counted once, not twice, in token rent.

## 7. Interpretation

1. **Injection OTR 1.0 is not recall success.** Injections only occur when a candidate is already
   available at the decision (sync recall or cached/prefetched); the 40 injected needs are therefore a
   selected sample. The same logs show candidate OTR 0.426.
2. **The binding constraint is candidate availability at decision time.** 86/202 active needs got a
   candidate on time, 86 late, 30 never; shadow is worse (11/40 on time, 24 late). Blocking needs do
   better (59/102 on time) because they may use the one synchronous backend call per turn; non-blocking
   needs mostly arrive late (27/100 on time).
3. **Eventually-available is high (0.85) while on-time is low (0.43).** The async recall path works but
   often misses the first decision. Treating eventually-available as OTR would overstate delivery.
4. **Once a candidate exists, persistence is fast and reliable**: injection latency p50 5 ms / p95 8 ms,
   and every injection preceded the next assistant usage. The transactional three-phase accounting is
   not the bottleneck.
5. **Shadow has no injection by design**, so its OTR is a pure candidate-timing measure; it should not be
   compared with active injection OTR as if they were the same metric.

## 8. Limitations

- Not a controlled A/B; active directories span multiple code versions and probe prompts.
- Several active runs are self-generated diagnostic traffic, not representative user workloads.
- Timestamps come from one host clock and from audit logging points; they measure plugin-observed time,
  not model token consumption or user-perceived latency.
- The injection deadline uses the next `assistant_usage` as a proxy for "request sent"; a missing usage
  row falls back to a 5 s bound.
- OTR says nothing about whether the delivered fact was correct, necessary, or used.
- Shadow window is still ~0.18/14 days; this report does not satisfy the release shadow gate.

## 9. Reproduction

```bash
node eval/runtime-delivery.mjs
node --test test/unit/delivery-metrics.test.mjs test/unit/transaction.test.mjs
```

Defaults: shadow dir `D:/OpenVikingData/_work/reflex-shadow-window/audit`, since
`2026-11-29T11:12:08.000Z`, the five active probe dirs listed in §2.2. Output:
`eval/results/runtime-delivery.json` and `.md`.

## 10. Evidence

| File | Bytes | SHA256 |
|---|---:|---|
| `eval/runtime-delivery.mjs` | 11,851 | `D713ACEBC491470402470C5D528598503A941BC20E7BC7F5745F8252E18F860E` |
| `eval/lib/delivery-metrics.mjs` | 2,796 | `7D10171A165C4255F7ADD4596B88CCD3E820BD2EA48B074E22A1D20D05AE82B5` |
| `eval/results/runtime-delivery.json` | 12,025 | `815079DE03DAF06C3E69236704C7F3AE18B65C5D160DA0972DC197652D92367B` |
| `eval/results/runtime-delivery.md` | 753 | `525EEC9AADE96A389336662AB3CF1FA0C68DE553C33BE225F20044FA7B01FCB2` |
| `test/unit/delivery-metrics.test.mjs` | 1,733 | `A01DED8CA500BDB4675C3220B2948AF888280AEF5EDB49095BDB68966FF3E6C3` |

Test evidence (this build) is recorded in `docs/evidence/tests-full-20261201aq.txt` (standard) and
`docs/evidence/tests-full-20261201ar.txt` (full live).

## 2026-12-03 held-out 复测

第 52 轮 held-out B 臂的 8 个真实审计目录（`_work/task-performance/reflex-H1`…`H8`）按同一口径重算：

| 指标 | 值 |
|---|---|
| admitted needs | 70 |
| 候选按时 / 迟到 / 从未 | 21 / 44 / 5 |
| candidate OTR / 最终可得 | 0.30 / 0.9286 |
| 注入决策 / 注入 / 缺失 | 8 / 8 / 0 |
| 注入按时 / 注入 OTR | 8 / 1.0 |
| 注入延迟 p50 / p95 | 5 ms / 10 ms |
| 候选延迟 p50 / p95 | 18,136 ms / 555,607 ms |

分类：knowledge 33 条 admitted / 8 注入；recovery 26 / 0；constraint 7 / 0；counterevidence 4 / 0。blocking 34 / 0，non-blocking 36 / 8。

解读：8 个答案事实全部在下一次模型请求前落账；候选 OTR 低来自每会话 `working_directory` 失败新建的 recovery/constraint need。限制：仅 B 臂、同一 8 条任务、非受控 A/B；注入 OTR 是候选已存在后的条件指标。证据 `eval/results/runtime-delivery-heldout-20261203.json`（14,968 B，SHA256 `24BC4C1A0E1719A36E25B835DCBB260A82F3F3756E8866AE53070D7F974FAB75`）；D-157。

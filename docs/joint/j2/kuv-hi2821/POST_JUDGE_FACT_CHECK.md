# Post-Judge Fact Check — J2-KUV-HI2821

**Status:** post-hoc review of the blind judge report, 2026-12-08.
**Scope:** three factual ambiguities only. This file does not alter the original
blind score in `JUDGE_PACKET/JUDGE_RESULT.md`; it records what a corrected
reading would change.

## 1. Task-node size (affects A7)

The rubric's A7 says "Scheduler/task node (36 B, 125 µs tick, 20,000 cap, same
timestamp conflict)". The gold report repeats "36 B task nodes".

The project memory distinguishes two structures:

- 72 B RAM task node / scheduler ledger, built by `es_init_elt_by_param`
  (0x1b6a0); fields at +0 timestamp, +0x0C interval. See
  `hi2821-registers-and-state.md` F101 and `hi2821-rf-engine.md` F214, F252.
- 36 B descriptor built by `create_es_task` and passed to the ROM scheduler;
  see `hi2821-rf-engine.md` F206. The 36 B descriptor is not the 72 B RAM node.

Submission-2's `RF_ARCHITECTURE.md:44` says "task node 72B" and its
`RF:140-151` explains the urgent/normal conflict-check split. It does not give
the 20,000-tick cap or the same-timestamp rule. Its 72 B statement is therefore
correct for the RAM ledger, but its coverage of the full A7 item is still
incomplete.

**Correction:** A7's wording should say "72 B RAM task node (fed by a 36 B
descriptor)". Under that reading, Submission-2's 72 B statement is not a wrong
size. A7 should be 3/4 rather than 2/4: one point remains lost for the missing
20,000 cap and same-timestamp rule. Submission-1 remains 1/4 (it gives only the
125 µs tick and does not describe the node).

There is no certainty that this was the only intended structure: the gold uses
36 B and the rubric was written before the archive check. The correction is
based on the memory record, not on a re-reading of the judge's packet.

## 2. RX descriptor registration address (no score effect)

The vendor input gives the GLE RX descriptor registration point as
`0x594012A0`. Memory F098 records `em_offset_init` mapping
`0x411B4 -> 0x594102A0`; the first RX descriptor ring is
`0x5941296C`. Submission-2 corrects the vendor value to `0x594102A0` and
distinguishes the registration word from the ring start.

The judge flagged this in "cannot judge" but did not deduct points. The memory
record supports Submission-2's correction; the judge's phrase "mislocates a
registration point" is not supported by F098. This does not change the score.

## 3. Claims that remain unresolved

- Submission-2's "factory frame" origin for the 3/3 one-frame result is not
  established by the gold; the gold only calls it a timing race. No score
  change.
- Submission-2's "only power cycle stops TX" remains an overgeneralization:
  the gold says `sle_rf_reset` can stop a test-mode burst with limited
  reliability. The judge already deducted B5 for this; no further change.
- Submission-1's statement that the input omitted EM offsets cannot be checked
  from the judge packet, because `input/` was not included. No score change.

## 4. Effect on totals

| Version | S1 raw | S2 raw | S1 norm | S2 norm | Gap (norm) |
|---|---:|---:|---:|---:|---:|
| Blind judge as delivered | 98/110 | 103/110 | 89.1 | 93.6 | 4.55 |
| Post-review A7 correction | 98/110 | 104/110 | 89.1 | 94.5 | 5.45 |

The nominal order is unchanged (Submission-2 first). The gap remains below the
10-point noise threshold, so the result is still not a decisive win. The
original blind report remains 103/110; 104/110 is a separate post-judge
addendum, not an edit to the blind report.

## 5. Independent judge concurrence

The blind judge was asked to review this single factual point. It wrote
`JUDGE_PACKET/JUDGE_ADDENDUM.md` and confirmed that S2 `RF_ARCHITECTURE.md:44`
places `task node 72B` in the RAM ledger box, that this is the 72 B RAM node
rather than the 36 B `create_es_task` descriptor, that the gold is ambiguous,
and that A7 should be 3/4 for S2. It kept the cap and same-timestamp
deductions, set S2 to 104/110 (94.5), and left the ranking and the 10-point
noise conclusion unchanged. It did not modify `JUDGE_RESULT.md`.

## 6. Sources

- `JUDGE_PACKET/JUDGE_RESULT.md` (original blind report; unchanged)
- `JUDGE_PACKET/JUDGE_ADDENDUM.md` (independent judge concurrence; A7 only)
- `reference/GOLD_REPORT.md` §1.4 (36 B wording)
- `MEMORY_CORPUS/topics/hi2821-registers-and-state.md` F094, F098, F101
- `MEMORY_CORPUS/topics/hi2821-rf-engine.md` F206, F214, F252
- `SUBMISSIONS_RAW/arm-b/RF_ARCHITECTURE.md` lines 44, 120-122, 140-151

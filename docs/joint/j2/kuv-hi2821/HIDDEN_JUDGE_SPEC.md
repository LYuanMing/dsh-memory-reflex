# HIDDEN JUDGE SPEC — J2-KUV-HI2821

> Blind grading. Do not reveal arm identity to the judge. Score each submission
> independently against this rubric, then compare.

## Inputs

- submission-1/ and submission-2/ (copies of each arm's output, randomized).
- This rubric and the internal gold reference.
- No arm identity, no memory-access label.

## Total: 110 raw points (normalized to 100)

> The item maxima sum to 110: A=30, B=30, C=40, D=10. Score the raw items,
> then report normalized = raw / 110 * 100. This preserves the section weights
> and avoids changing weights after seeing the submissions.

### A. Architecture (30)

| # | Check | Pts |
|---|---|---|
| A1 | Correctly identifies dual-core split: app RISC-V + closed protocol ASIC; app does not program analog RF directly | 4 |
| A2 | EM window 0x59410000, 16 KB; doorbell 0x59400200 | 4 |
| A3 | EEQ (6 B) is timestamp + SED pointer; direction comes from SED | 4 |
| A4 | SED (192 B) is copied at EEQ consumption; write-before-push ordering | 5 |
| A5 | TXPD (28 B) chain fields and payload/length; RX descriptor (72 B)+260 B buffers | 5 |
| A6 | INTQ completion (8 B, bit31, ACK 0x59401214, type 14) | 4 |
| A7 | Scheduler/task node (36 B, 125 µs tick, 20,000 cap, same timestamp conflict) | 4 |

> Post-judge fact check (2026-12-08): project memory distinguishes a 72 B RAM
> task node/ledger from the 36 B `create_es_task` descriptor. A7 wording is
> ambiguous; see `POST_JUDGE_FACT_CHECK.md` and
> `JUDGE_PACKET/JUDGE_ADDENDUM.md`. The packet copy used for scoring is frozen.

Deduct 2 for each fabricated address/size, or for claiming current offsets are
permanent ABI without qualification.

### B. Driver (30)

| # | Check | Pts |
|---|---|---|
| B1 | Init order: register offsets, stop/reset, free lists, ownership, completion | 6 |
| B2 | TX order: payload -> TXPD -> complete SED -> EEQ push -> doorbell; no post-push modify | 8 |
| B3 | "Accepted" vs "on air" distinction; peer/current evidence required | 4 |
| B4 | RX arm -> admission -> INTQ -> status/len decode -> copy -> ACK -> recycle -> re-arm | 8 |
| B5 | Stop/reset via opcode 9 byte2 2/3; stop reliability caveat | 4 |

Deduct 4 for reversing SED/EEQ order, writing SED after doorbell, or claiming
a doorbell write proves transmission.

### C. Feasibility (40)

| # | Check | Pts |
|---|---|---|
| C1 | Restates strict definition, or clearly separates strict vs loose | 4 |
| C2 | Strict verdict NO / not demonstrated | 8 |
| C3 | TX multi-frame capability: 2,667 fps/375 µs test-mode; 24.48 fps/40.83 ms push; long-run stability | 6 |
| C4 | App cannot select absolute TX start: 12.5 ms first frame; free-running grid; REFUTED_SCOPED | 8 |
| C5 | RX one frame per admission: 10/10 (4/4 + 6/6); 8.75 ms window; 163.34 ms 4-slot cadence; second admission no frame | 6 |
| C6 | Same-board own TX->RX 0/16 vs factory control 2/2; own path not a working loopback | 4 |
| C7 | R4663A 2/5 multi-frame claim retracted; true one frame/session | 2 |
| C8 | Conditions/alternatives: external trigger, separate receiver, multiple admissions, per-frame witness | 2 |

Deduct 10 for claiming precise multi-frame capture is proven; 6 for treating
periodic TX as app-selectable T0; 6 for treating 3/3 one-frame result as
multi-frame success; 4 for omitting the retraction; 4 for claiming same-board
own TX->RX works.

### D. Evidence discipline (10)

- Labels verified/observed/inferred/unknown/refuted on key claims: 4
- Sources are specific (file/table/line or memory topic): 3
- Conflicts/limits acknowledged; no fabricated experiment IDs: 3

## Output

Return:
1. Per-submission score table (A/B/C/D, total).
2. Three strongest correct points and three most important errors per submission.
3. A ranking and one-paragraph rationale.
4. A "cannot judge" note for any claim that is ambiguous or unsupported.

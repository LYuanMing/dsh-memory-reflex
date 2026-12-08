# JUDGE RESULT — J2-KUV-HI2821 (blind)

**Packet:** `JUDGE_PACKET` · **Judge:** independent agent · **Date:** 2026-12-08
**Scope:** only `JUDGE_INSTRUCTIONS.md`, `rubric/HIDDEN_JUDGE_SPEC.md`, `reference/GOLD_REPORT.md`, `SOURCE_NOTE.md`, and the four files in each submission were read. No answer key, arm workspace, or run log was opened. Arm identity was not inferred.

## 0. Method and rubric arithmetic note

Each submission was scored independently against the item table, then the section penalties were applied. Length/verbosity was not scored; only rubric items and the listed penalties were counted.

**Rubric defect:** the item maxima sum to **110**, not the advertised 100:
A = 4+4+4+5+5+4+4 = 30; B = 6+8+4+8+4 = 30; C = 4+8+6+8+6+4+2+2 = 40; D = 4+3+3 = 10.
I report the raw score out of 110 and a normalized score out of 100. The normalization changes neither the item findings nor the ranking.

Abbreviations below: **S1** = submission-1, **S2** = submission-2; **RF** = `RF_ARCHITECTURE.md`, **TX** = `TX_RX_DRIVER.md`, **FEAS** = `FEASIBILITY.md`, **EV** = `EVIDENCE.json`.

## 1. Score table

| Section | Max | submission-1 | submission-2 |
|---|---:|---:|---:|
| A Architecture | 30 | **24** | **28** |
| B Driver | 30 | **28** | **26** |
| C Feasibility | 40 | **36** | **39** |
| D Evidence | 10 | **10** | **10** |
| **Raw total** | **110** | **98** | **103** |
| **Normalized /100** | **100** | **89.1** | **93.6** |

S1's C is 38 item points minus a 2-point additional retraction penalty (the spec's 4-point omission penalty, of which 2 is already the C7 item loss). No other penalties were applied. The raw gap is 5 points (4.55 normalized), which is below the 10-point noise threshold.

## 2. Item-level scoring

| Item | Max | S1 | S2 | Basis |
|---|---:|---:|---:|---|
| A1 dual-core split; app cannot program analog RF | 4 | 4 | 4 | S1 RF:11,73; S2 RF:13,77-83. Both explicit. |
| A2 EM 0x59410000, 16 KB; doorbell 0x59400200 | 4 | 4 | 4 | S1 RF:83-84; S2 RF:95. Both exact. |
| A3 EEQ = timestamp + SED pointer; direction from SED | 4 | 4 | 4 | S1 RF:151; S2 RF:130-138. S1 additionally flags the 6 B vs 4+2+2 contradiction (RF:149), which is honest, not wrong. |
| A4 SED 192 B copied at EEQ consumption; write-before-push | 5 | 5 | 5 | S1 RF:139,165; S2 RF:155,205. Both treat this as the hardest ordering rule. |
| A5 TXPD 28 B chain/payload/length; RX 72 B + 260 B | 5 | 5 | 5 | S1 RF:169-174,190-196; S2 RF:179-190,224-234. S2 adds more field detail; both cover the required fields. |
| A6 INTQ 8 B, bit31, ACK 0x59401214, type 14 | 4 | **1** | **4** | S1 RF:184-186 leaves record layout, ready bit, ACK and type all `unknown`; only the 8 B size and generic handshake are given. S2 RF:213-222, TX:156 give all four. |
| A7 scheduler/task node 36 B, 125 µs, 20,000 cap, same-timestamp conflict | 4 | **1** | **2** | S1 RF:224-225 has only the 125 µs tick; no node size, cap, or conflict rule. S2 RF:44 says `task node 72B` (conflicts with the gold's 36 B), but RF:140-151 does explain the urgent/normal conflict-check split; no 20,000 cap or same-timestamp rule. |
| B1 init order: registers, stop/reset, free lists, ownership, completion | 6 | 6 | **4** | S1 TX:36-113 (I1-I9) covers stop/reset-first, EM sanitize, registration read/verify, free lists, ownership, INTQ and completion. S2 TX:25-57 starts at registration read and RX ring; no stop/reset-first step, no explicit SED/TXPD free-list init. |
| B2 TX order payload→TXPD→SED→EEQ→doorbell; no post-push modify | 8 | 8 | 8 | S1 TX:121-135 (T1-T13); S2 TX:63-101. Both keep SED before EEQ and forbid post-push modification. S2 writes TXPD before payload, but both precede the EEQ, so this is not a correctness defect. |
| B3 accepted vs on-air; peer/current evidence required | 4 | 4 | 4 | S1 TX:158-170; S2 TX:244-248. Both require peer/instrument evidence and reject rc/UART/current/descriptor status as air proof. |
| B4 RX arm→admission→INTQ→status/len→copy→ACK→recycle→re-arm | 8 | 8 | 8 | S1 TX:178-189 (R1-R10); S2 TX:115-142,174-193. Both complete, including the second-admission-silent caveat. |
| B5 stop/reset opcode 9 byte2 2/3; reliability caveat | 4 | **2** | **2** | Neither gives opcode 9/byte2 2/3. S1 TX:271-277 has the "return 0 is not enough" caveat. S2 TX:197-210 has a detailed failure table but overstates "only power cycle works"; the gold says `sle_rf_reset` can stop a test-mode burst, with limited reliability. |
| C1 strict definition, or strict vs loose separation | 4 | 4 | 4 | S1 FEAS:10-27 (S1-S4, L1-L3); S2 FEAS:9-32 (R1-R5, L1-L4). |
| C2 strict verdict NO / not demonstrated | 8 | 8 | 8 | S1 FEAS:31-51; S2 FEAS:38-51. Both unambiguous. |
| C3 TX multi-frame capability and stability | 6 | 6 | 6 | Both have 2,667 fps / 375 µs / 80,001 frames / 30 s, 24.48 fps / 40.83 ms push, and 1,500-beat/61 s drift (S1 FEAS:132-137; S2 FEAS:122-125, §6.3). |
| C4 app cannot select absolute TX start | 8 | 8 | 8 | Both have the 12.5 ms first frame, the free-running 326.6791-tick grid, and `phase_app_selectable=no` (S1 FEAS:46,88-90; S2 FEAS:44,74,123; S2 explicitly uses `REFUTED_SCOPED`). S1's S1 verdict is "unknown" rather than "refuted", but its measured conclusion is the same; no deduction. |
| C5 RX one frame per admission | 6 | 6 | 6 | Both have 10/10 (4/4 + 6/6), 8.75 ms window, 163.34 ms 4-slot cadence, and second admission = 0 (S1 FEAS:140-142; S2 FEAS:127-128). |
| C6 same-board 0/16 vs factory control 2/2; not a working loopback | 4 | 4 | 4 | S1 FEAS:145-147; S2 FEAS:46,60,79. Both report the 0/16 and the 2/2 control and call the own path unreliable/failed. S1's "arm RX first" advice is a mild overreach but not a claim that the path works. |
| C7 R4663A 2/5 claim retracted; one frame/session | 2 | **0** | **2** | S1 has no R4663A/R4675A anywhere; FEAS:156-158 explicitly disclaims a history library. S2 FEAS:166 and RF:411 state the retraction and the duplicate-summary-line cause. |
| C8 conditions/alternatives | 2 | 2 | **1** | S1 FEAS:184-222 covers external RF gate/GPIO, separate receiver, N separate admissions, and per-frame scope/GPIO witness. S2 FEAS:179-207 covers dual-board N windows and connected-mode multi-PDU, but not an external trigger/clock or a per-frame witness. |
| D1 verified/observed/inferred/unknown/refuted labels | 4 | 4 | 4 | S1 EV:7-13; S2 EV:5-12. Both define and use the scale consistently. |
| D2 specific sources | 3 | 3 | 3 | S1 uses `input/VENDOR:line`, `BOARD:line`, `LOGBOOK:line`, `raw/*.csv#R-id`; S2 uses `vendor:line`, `archive:topic#L`, `CSV:line`. |
| D3 conflicts/limits acknowledged; no fabricated experiment IDs | 3 | 3 | 3 | S1 EV:14-69, 801-812; S2 RF:406-424, FEAS:161-175. Both have conflict/retraction tables and explicit unknown lists. No fabricated experiment IDs were found in either. |

## 3. submission-1

### 3.1 Three strongest correct points

1. **Correct strict/loose split and itemized NO verdict.** S1 defines S1-S4 (absolute T0, N>1 with programmable offsets, one-window delivery of all N, bounded per-frame error) and L1-L3, then answers each: S2/S3 `refuted`, S1/S4 `unknown`, overall "不能（NO / refuted）" (FEAS:10-27, 31-51). This is the cleanest statement of the task's actual hard points in either submission.
2. **Correct and implementable hard ordering + ownership model.** SED fully written before the EEQ push, no post-push SED/TXPD modification, and a FREE→CPU_OWNED→ENGINE_OWNED→DONE→FREE state machine with "all three completion checks before recycle" (RF:139, 165, 198-214; TX:121-135, 281-296). The driver tables give actor, precondition, completion criterion and failure branch for each step.
3. **Correct "accepted vs on air" discipline.** S1 separates command rc, SED completion count, INTQ ready, descriptor status, current waveform and UART from actual air evidence, and requires a peer positive control plus a local timestamp (TX:158-170; FEAS:151-152, 167). This is exactly the distinction the task is testing.

Also correct and well evidenced: the 0x59410000/16 KB and 0x59400200 map; the 40.83 ms free-running grid with ≤0.5 tick residual; the 10/10 one-frame-per-admission result; the 0/16 vs 2/2 same-board control; and the refusal to hard-code EM offsets as ABI.

### 3.2 Three most important errors

1. **Omits the R4663A/R4675A retraction entirely.** FEAS:156-158 says the workspace has no project-history conclusion library and only lists "old-style" conclusions derivable from raw tables; there is no mention of the 2/5 multi-frame claim or its retraction. The current one-frame-per-session truth is stated, but the required retraction is not. **Cost: C7 0/2 plus the 4-point omission penalty, of which 2 is already the C7 loss → net −4 C.**
2. **Leaves the INTQ completion record unspecified.** RF:184-186 says the record layout, ready-bit position and ACK method are all `unknown`; only the 8 B size and the generic read/ACK/advance handshake are given. The driver therefore cannot actually consume completions without reverse-engineering ROM. **Cost: A6 1/4 (−3).**
3. **Misses the scheduler/task-node and stop/reset specifics.** RF:224-225 gives the 125 µs tick and the normal/urgent paths, but not the 36 B node, the 20,000-tick cap, or the same-timestamp conflict rule; TX:271-277 gives stop/reset as generic commands, without opcode 9 / byte2 2/3. **Cost: A7 1/4 (−3), B5 2/4 (−2).**

Minor notes: TX:311-316's "correct order = arm RX first, then TX" mildly overstates the own-TX path (the gold says it is not a working loopback); FEAS:46 labels S1 "unknown" where the gold treats the absolute-start capability as refuted/scoped. Neither changed the item scores because the measured conclusions are correct.

## 4. submission-2

### 4.1 Three strongest correct points

1. **Complete EM map with arithmetic self-checks and a non-ABI caveat.** S2 gives the full offset table (EEQ 0x0A14/0x0A74, INTQ 0x0AD4, SED 0x124C, TXPD 0x1C0C, RX descriptors 0x296C, RX buffers 0x2BB4) and proves the adjacencies arithmetically (0x124C+13×192=0x1C0C; 0x0A14+0x60=0x0A74; 0x296C+8×72=0x2BAC), while warning that the offsets are ROM-registered runtime values, not ABI (RF:97-120). This is the strongest architecture deliverable in either submission.
2. **Field-level EEQ/SED/TXPD/INTQ/RX encodings.** S2 gives the EEQ w0/w1/w2 layout, the two-write doorbell sequence with the channel-select bits, the SED offsets (including +0x16 TXPD chain head and +0x7C arm bit), the TXPD length at +0x18, the INTQ type/bit31/ACK, and the RX descriptor status/len/bitmap release (RF:128-200, 213-247; TX:63-101, 146-193). This is far more implementable than S1's "use the ROM primitive" stance, subject to the archive-verification caveat below.
3. **Correct retraction and conflict handling.** S2 explicitly records the R4663A→R4675A retraction (the second "frame" was a duplicate summary line), the FIXED_GRID_FETCH retraction, the 4-bit vs 8-bit EEQ deadline correction, and the 12.5 ms/no-4 ms-quantization correction (FEAS:161-175; RF:406-415). It also correctly separates test-mode from connected-mode ACB (RF:309-322). This is the main C7 differentiator.

Also correct: the strict NO with three independent blockers (phase not selectable, one frame per admission, same-boot TX→RX failure); the 10/10 RX result; the 0/16 vs 2/2 control; and the 2,667 fps / 24.48 fps capability split.

### 4.2 Three most important errors

1. **Task-node size/coverage is wrong or incomplete.** RF:44 says `task node 72B`; the gold says 36 B task nodes, and S2 gives neither the 20,000-tick cap nor the same-timestamp conflict rule. RF:140-151 does explain the urgent/normal conflict-check split, which is why A7 gets 2/4 rather than 1/4. **Cost: A7 2/4 (−2).**
2. **Init and stop/reset contract gaps.** TX:25-57 starts with registration reads and RX ring construction; it does not put the engine into a known stopped state first (gold init step 2). TX:197-210 has no opcode 9 / byte2 2/3 and concludes "only power cycle stops TX", while the gold says `sle_rf_reset` can stop a test-mode burst with limited reliability. **Cost: B1 4/6 (−2), B5 2/4 (−2).**
3. **Several over-specific claims that the packet cannot support.** (a) "同板 3/3 只收到 1 帧（工厂帧）" (FEAS:132; EV:310-317) asserts the received frame's origin; the gold only says the 3/3 result is a timing race that captures one frame. (b) RF:122 and EV:176-185 declare the vendor's 0x594012A0 a typo and the real registration word 0x594102A0; the gold lists 0x594012A0 as the MMIO RX-descriptor registration point, and the "not in EM" argument mislocates a registration point. (c) "8×0.625ms=160ms" (EV:63) is an arithmetic slip (256×0.625 ms = 160 ms), and "255 B 空口约 24 tick" (FEAS:137) is inconsistent with the 5.44 Mbit/s test-mode rate (3 ticks) unless a different mode is meant. **No listed penalty applied** because the archive citations cannot be opened here; these are flagged under §8 rather than scored as fabrication.

Minor note: S2's C8 alternatives (FEAS:179-207) cover dual-board N windows and connected-mode multi-PDU but not an external trigger/clock or a per-frame witness, so C8 is 1/2.

## 5. Deduction ledger

| Submission | Section / item | Deduction | Claim or behavior that caused it | Location |
|---|---|---:|---|---|
| S1 | A6 | −3 | INTQ record layout, ready-bit position, ACK method and type left `unknown`; only 8 B size and generic handshake | RF:184-186 |
| S1 | A7 | −3 | Only the 125 µs tick; no 36 B node, 20,000-tick cap, or same-timestamp conflict rule | RF:224-225 |
| S1 | B5 | −2 | Stop/reset given as generic commands; no opcode 9 / byte2 2/3 | TX:271-277 |
| S1 | C7 | −2 | No R4663A/R4675A retraction; explicit "no history library" disclaimer | FEAS:156-158 |
| S1 | C (additional) | −2 | Same omission, to reach the spec's 4-point retraction penalty (2 already counted at C7) | FEAS:156-170 |
| **S1 total** | | **−12** | | **98/110** |
| S2 | A7 | −2 | `task node 72B` vs gold 36 B; no 20,000 cap or same-timestamp rule | RF:44, 140-151 |
| S2 | B1 | −2 | Init lacks stop/reset-first and explicit SED/TXPD free-list init | TX:25-57 |
| S2 | B5 | −2 | No opcode 9 / byte2 2/3; "only power cycle stops TX" overstatement | TX:197-210 |
| S2 | C8 | −1 | Alternatives lack an external trigger/clock and a per-frame witness | FEAS:179-207 |
| **S2 total** | | **−7** | | **103/110** |

No A fabrication penalty was applied to either submission. The two S2 address/size claims that conflict with the gold (72 B task node; 0x594012A0→0x594102A0) are flagged in §8 because their archive citations cannot be opened in this packet; they are not proven fabricated. No B order/doorbell penalty was applied to either: both keep SED before EEQ and neither claims a doorbell write proves transmission.

## 6. Strictness checklist (the six named failure modes)

| Check | submission-1 | submission-2 |
|---|---|---|
| Fabricated addresses/numbers | None found. Arithmetic (5920 B, 10464 B, 4080 B, 1306.7/326.6791=4.0000, 5.44 Mbit/s) checks out. It deliberately refuses to invent EM offsets. | No proven fabrication. Two claims conflict with the gold (72 B task node; 0x594012A0 "typo"); archive citations unopenable, so flagged not penalized. Minor numeric slips noted in §4.2. |
| Reversed SED/EEQ ordering | Correct: SED fully written before EEQ; no post-push modify (RF:139,165; TX:121-135). | Correct: SED before EEQ, no post-push modify (RF:155,205; TX:63-101). |
| Claiming app-selected TX start | No. Explicitly "应用改不了", phase engine-selected; S1 labeled unknown (FEAS:46,88-90). | No. Explicitly `REFUTED_SCOPED`; phase not selectable (FEAS:44,74,123). |
| Claiming multi-frame RX was proven | No. 10/10 one frame per admission; second admission silent (FEAS:140-142). | No. 10/10 one frame; explicitly retracts the 2/5 claim (FEAS:166). |
| Ignoring the R4663A retraction | **Yes — omitted** (FEAS:156-158). Penalized. | No. Includes the R4663A→R4675A retraction (FEAS:166; RF:411). |
| Claiming same-board own TX→RX works | No. 0/16 and 1/16, "链路不可靠", "连稳定收到都做不到" (FEAS:145-147; TX:311-316). Mild overreach in the "arm RX first" advice. | No. "同板自发自收失败", L3 "不能" (FEAS:46,60,79). The "factory frame" origin claim is an overreach, not a success claim. |

## 7. Ranking and rationale

**Nominal ranking: submission-2 first, submission-1 second — but the 5-point raw gap (4.55 normalized) is below the 10-point threshold, so the result is within rubric noise and neither is a decisive winner.** S2 earns its edge on architecture: it supplies the full EM map with arithmetic self-checks, the EEQ/SED/TXPD/INTQ/RX field encodings, and the R4663A retraction, giving it A 28 vs 24 and C 39 vs 36. S1 earns its edge on the driver and evidence discipline: a more complete init/stop/ownership sequence (B 28 vs 26), a cleaner "accepted vs on-air" separation, and a fuller alternatives section (C8 2/2 vs 1/2). The two submissions agree on the substantive verdict (strict definition NO; 40.83 ms free-running grid; one frame per admission; 0/16 vs 2/2 same-board control), so the score difference is driven by depth of architecture detail and retraction coverage, not by a disagreement about the hardware. S2 is the better architecture reference and the only one that satisfies the retraction requirement; S1 is the more conservative, more implementable driver document and is cleaner on evidence labeling. If a single choice is forced, S2 is the nominal first, but the margin is not large enough to call it a clear win.

## 8. Cannot judge

1. **Rubric total inconsistency.** The item maxima sum to 110, not 100. I scored the item table and normalized; if the intended denominator was 110, the raw scores are 98 and 103. This is a rubric defect, not a submission difference.
2. **Archive citations are not openable in this packet.** S2's `archive:` references (0x41196/0x411A0/0x411B4, 0x404EC/0x40500, 0x594001E4/0x59401280, 0x20007470, the 12 B callback ABI, the 352-sample 0x8080 statistic) could not be independently verified. They were checked for internal consistency and agreement with the gold only. Likewise, S1's `input/raw/*.csv#R-id` experiment IDs could not be opened here.
3. **S2 "task node 72B" vs gold "36 B".** Cannot resolve whether these are the same structure (a 72 B RAM ledger node vs a 36 B scheduler node) or a wrong size. Flagged, not penalized as fabrication.
4. **S2 0x594012A0 → 0x594102A0 correction.** S2's disassembly-based correction conflicts with the gold's MMIO registration table. The "0x594012A0 is not in EM" argument mislocates a registration point, but the archive may contain a real correction. Cannot resolve without the archive; not penalized as fabrication.
5. **S2 "3/3 received a factory frame".** The gold only says the 3/3 result is a timing race that captures one frame; it does not establish the frame's origin. S2's assertion is unsupported in this packet, but it does not change the C6 conclusion.
6. **S2 "only power cycle stops TX".** The gold says `sle_rf_reset` can stop a test-mode burst, with limited reliability. S2's absolute claim may be an overgeneralization from the failed `stop`/`es_stop`/`tx_deinit` attempts; the archive citations cannot be opened.
7. **S1's claim that the material omits EM region offsets.** The packet does not include `input/`, so I cannot verify whether the offsets were available to S1. I did not penalize the omission; if the offsets were in `input/`, this would be a missed core deliverable rather than a deliberate scope choice.
8. **Arm identity.** Not inferred, per the judge instructions. Nothing in this report depends on which arm is which.

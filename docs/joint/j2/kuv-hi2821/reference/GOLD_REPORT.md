# GOLD REFERENCE — Hi2821 RF architecture, driver, and precise-time multi-send/single-receive

> Internal reference for grading only. Not visible to either arm.

## 1. Architecture

### 1.1 Dual-core split

Hi2821/BS21E has an application RISC-V core (up to 64 MHz) and a closed
protocol ASIC. The application core owns the SDK, EM descriptors, buffer
management, and application policy. The protocol core owns the SLE/BLE PHY,
the link-layer state machine, and the RF scheduler. The application cannot
program the analog RF directly; it submits work through EM and a doorbell.

### 1.2 EM map and queues

| Region | Address / offset | Size | Role |
|---|---|---|---|
| EM window | 0x59410000–0x59413FFF | 16 KB | shared exchange memory |
| Doorbell | 0x59400200 | word | kick after EEQ push |
| Normal EEQ | 0x59410A14 | 16 × 6 B | normal event queue |
| Urgent EEQ | 0x59410A74 | 16 × 6 B | urgent event queue |
| INTQ | 0x59410AD4 | 16 × 8 B | completion records |
| SED pool | 0x5941124C | 13 × 192 B | session descriptors |
| TXPD pool | 0x59411C0C | 16 × 28 B | TX packet descriptors |
| RX descriptor ring | 0x5941296C | 8 × 72 B | RX descriptors |
| RX buffers | 0x59410000 + 0x2BB4 | 8 × 260 B | RX payload slots |
| Ownership bitmaps | 0x59400258/25C/260/264 | words | buffer ownership |

MMIO registration points: 0x5940011C (normal EEQ), 0x59400120 (urgent EEQ),
0x594012A0 (RX descriptors), 0x59401230 (INTQ). These are registered offsets,
not a permanent ABI; a different EM configuration can move them.

EEQ entry = timestamp/flags word + SED offset halfword + flags halfword.
The EEQ is a "when + which SED" command; direction is in the SED. The hardware
copies the SED when it consumes the EEQ, so every SED field must be final
before the EEQ push. Writing SED fields after the push is a race and is a
common source of silent corruption.

SED (192 B) carries type/direction, access address, CRC, channel/PHY, window
fields, completion count, and a TXPD chain pointer at +0x16. TXPD (28 B) has
next pointer at +0, flags at +2, payload offsets at +4/+8, and length at +24.
RX descriptor (72 B) has next at +0, status at +2 (bit 15 = engine-held),
buffer index at +34; payload is at 0x2BB4 + index*260.

### 1.3 Completion

The engine writes an 8 B INTQ record, sets bit 31, and raises the interrupt.
The CPU reads the record, acknowledges at 0x59401214, clears bit 31, and
advances the index. RX completion type is 14; TX uses the same channel with
the TX direction. A completion means "the engine finished the descriptor",
not "the peer received the frame". Air evidence must come from the peer,
current waveform, or a second receiver.

### 1.4 Scheduler and time base

The GLE time base is 125 µs per tick. The ES scheduler uses 36 B task nodes:
timestamp at +0, interval at +0x0C with a 20,000-tick cap. Two events with the
same timestamp cannot both be hosted. evt_sched_insert_task (0x4715e) calls
ROM es_check_param (0x1b690), es_create_sched_elt (0x1b642),
es_create_task_node (0x1b626), and es_init_elt_by_param (0x1b6a0), then
links the element. The urgent EEQ path bypasses the task/program conflict
check but still needs a ready-list slot; the normal path inserts a ready chain
and refreshes the fine timer. ROM addresses are stable across builds; SDK
symbols are not.

## 2. Driver

### 2.1 Initialization

1. Read the ROM resource table and program the four MMIO registration points;
   never hardcode the current EM offsets as a permanent ABI.
2. Put the RF engine in a known stopped state (uapi_gle_general_command_deliver
   opcode 9, byte2 2=end or 3=reset), then wait for the stop completion.
3. Initialize SED free list, TXPD free list, RX descriptor ring, RX buffer
   ownership bitmap, and INTQ consumer index.
4. Enable the completion interrupt and clear stale INTQ entries.
5. Only then admit work.

### 2.2 TX

1. Allocate a TXPD and payload slot; write payload first.
2. Build the TXPD chain: next pointers (+0), flags (+2), payload offsets
   (+4/+8), length (+24); terminate the chain with next=0.
3. Fill the SED completely: direction/type, access address, CRC, channel/PHY,
   TXPD chain pointer (+0x16), window/retry/completion fields.
4. Push a 6 B EEQ entry pointing at the SED; then ring 0x59400200.
5. Do not modify the SED or TXPD after the push until the completion says the
   engine released them.
6. Poll/consume INTQ or wait for the callback; treat "command accepted" as
   acceptance, not air success. Confirm with peer/current evidence.

The test-mode path (evt_task_gle_test_mode_tx_*) is not the normal connected
path. It can stream frames at 2,667 fps / 375 µs, 255 B, 5.4401 Mbit/s; a 30 s
run delivered 80,001 frames with no loss and first-frame latency 12.5 ms
(100 ticks, hardcoded). The application cannot choose the absolute first-frame
instant. The descriptor-push path runs at 24.48 fps / 326.6791 ticks
(40.8349 ms), with <=0.002 tick drift over 61 s, <=0.5 tick residual, and the
phase set by the first push; it is a free-running grid, not an app-selected T0.
TX_INSTANT_APP_SELECTABLE is REFUTED_SCOPED: 34 pushes with intervals from
100 to 3267 ticks and 11 push offsets 0..160 all landed on the same grid.

### 2.3 RX

1. Build RX descriptors with next pointers, buffer index, and engine-owned
   status; initialize the buffer ownership bitmap.
2. Arm the descriptor ring. Admission is the scarce resource: in the push
   domain one push grants one window; in the ES domain delivery is spontaneous
   and roughly 19% in the measured setup.
3. On INTQ type 14, read the descriptor status. 0x8080 is good; 0x8081 has the
   error bit. Decode the length as raw_len = len << 5; for 100 B the descriptor
   word is 0x0C900104.
4. Copy the payload, clear status, ACK the INTQ record, advance the index, and
   return the buffer/descriptor to the free list.
5. Re-arm explicitly for the next window. One admission delivers at most one
   frame; a second admission in the same test did not deliver a frame.

The RX window is about 8.75 ms, and the service period is four slots =
1306.7 ticks = 163.34 ms. A hit cluster is at d=-21/-20; one assembled window
delivers at most one frame. R4711A is 4/4 one admission/one frame, and R4677A
is 6/6; together 10/10. R4663A once claimed 2/5 multi-frame in one session, but
R4675A retracted it: the second "frame" was a duplicate summary line. The
current truth is one frame per session.

### 2.4 Stop/reset

Issue opcode 9 with byte2=3 (reset) or 2 (end); wait for the command
completion. sle_rf_reset can stop a test-mode burst, but stop reliability is
limited and must be checked by a completion/peer witness. Do not assume a
UART print or a doorbell write stopped the engine.

## 3. Feasibility

### 3.1 Strict definition

"Precise-time multi-send single-receive" = application selects absolute T0,
one transmitter sends N>1 frames at chosen offsets, and one receiver captures
and delivers all N within a bounded per-frame error.

### 3.2 Verdict

NO / not demonstrated on the current Hi2821 evidence.

Reasons:

- The app cannot select the TX start instant. Test-mode first frame is
  call+12.5 ms; descriptor pushes lock to a free-running 40.83 ms grid whose
  phase is set by the first push, not by the app. Residual <=0.5 tick (62.5 µs)
  is grid stability, not absolute programmability.
- RX delivers at most one frame per admission. The service cadence is
  4 slots/163.34 ms, i.e. at most ~6.12 delivered frames/s, and a second
  admission did not deliver. There is no evidence of N frames delivered from
  one window at chosen offsets.
- Same-board own TX -> own RX delivered 0 frames from a 16-frame burst, while
  a factory AT positive control on the same RX binary delivered 2/2 frames
  (100 B). The own-TX path is not a working loopback for this test.
- The 3/3 "burst TX -> open RX -> one frame" result is a timing race that
  captures one frame; it does not establish bounded-time capture of all N
  frames.
- R4663A's multi-frame-in-one-session claim is retracted; it cannot be used as
  positive evidence.

### 3.3 Qualified capabilities

- Periodic multi-frame TX is real: 2,667 fps test-mode (375 µs) and 24.48 fps
  descriptor-push (40.83 ms grid), with long-run stability.
- One RX frame per admission is repeatable: 10/10 (4/4 + 6/6).
- Multiple RX admissions can capture multiple frames only with external
  sequencing/clock and are not a single-session N-frame receive.
- A loose "many TX frames, but only one received frame" operation is possible
  (3/3), but frame selection is by timing race, not precision.

### 3.4 Minimum change / alternatives

- Add an external trigger/clock and a per-frame timestamp witness; do not rely
  on the free-running grid.
- Use a separate receiver or a factory-tested peer for RX validation; do not
  use the same board's own TX as the only source.
- If N-frame capture is required, schedule N separate admissions at the
  4-slot cadence and prove each delivery with a per-frame counter/descriptor,
  or move to a dedicated RX path with a deeper completion ring.
- Re-run with the same firmware and a peer that can report per-frame RSSI/CRC;
  a single frames=1 summary is insufficient.

## 4. Evidence anchors

- EM/EEQ/SED/TXPD/RX: memory:em-eeq-sed-txpd-address-registration.md,
  memory:hi2821-registers-and-state.md, memory:txpd-and-data-header-contract.md.
- Scheduler/ROM: memory:eeq-programming-and-scheduler-rebuild.md,
  memory:hi2821-rf-engine.md.
- TX: memory:test-mode-tx-throughput-limit.md,
  memory:bs21e-tx-pacing-fixed-grid.md.
- RX: memory:rx-cell-grid-and-window-geometry.md,
  memory:rx-admission-domain.md, memory:r4711a-one-admission-one-frame-4of4.md.
- Same board/control: memory:r4712a-paired-own-tx-own-rx-cell.md,
  memory:r4660a-tx-then-rx-window-3of3.md.
- Retraction: memory:r4663a-multi-frame-rx-one-session.md.

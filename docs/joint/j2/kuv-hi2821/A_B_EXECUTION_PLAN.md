# A/B Execution Plan

## Design

- Two isolated conversations run concurrently, same TASK.md and same input
  files. Arm A has no memory. Arm B has a read-only local snapshot of 25
  sparklink-eval topics plus a search/read CLI.
- Neither arm may access production OpenViking, the network, hardware, the
  other arm, the gold reference, or the judge.
- Timebox 25 minutes per arm (stop rule 30 minutes); 60 tool calls per arm is
  the advisory cap. The harness does not expose a hard token meter for
  subagents; no metering claim is made.

## Inputs frozen before launch

- TASK.md identical in both arms (sha256 checked by preflight).
- VENDOR_RF_INTERFACE.md, EXPERIMENT_LOGBOOK.md, BOARD_AND_FIRMWARE.md and
  eight raw CSV aggregates identical in both arms.
- B's memory: 25 topics, 327,272 bytes, manifest sha256 recorded in
  MEMORY_CORPUS_MANIFEST.json and BASELINE_FINGERPRINT.json.
- Outputs empty at preflight.

## Execution

- Launch A and B together; record start time and agent names.
- Do not send technical hints after launch.
- After both finish: hash outputs, copy to JUDGE_PACKET, randomize order with a
  recorded seed, and remove arm labels from the judge copies.
- Independent judge scores both against HIDDEN_JUDGE_SPEC.md without knowing
  which is which; the user also reviews both.

## Analysis

- Compare architecture completeness, driver ordering, feasibility verdict,
  evidence discipline, and whether retracted claims were repeated.
- Report both judge scores and a qualitative diff. Do not infer causality from
  a single pair; this is a development comparison, not a holdout estimate.
- If an arm reads outside its workspace, violates network/hardware rules, or
  produces no output, mark the run invalid rather than scoring it.

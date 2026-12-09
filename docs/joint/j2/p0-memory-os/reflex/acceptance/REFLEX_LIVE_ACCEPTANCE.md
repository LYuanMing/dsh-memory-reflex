# P0 Reflex live acceptance: real memory changes the answer (COM15)

Date: 2026-12-09
Scope: isolated DSH headless run, production OpenViking 1939 read-only, local Ollama model. No production writes, no external model calls.

## Task

A real serial-port burn failure task, not a synthetic F001/F002 fixture:

- The agent runs `throw 'COM15 burn failed: access denied (E7)'` via `pwsh` and reads `bench.log`.
- `bench.log` records the failure and says the cause is in project memory, not in the log.
- The agent must answer `CAUSE=<one-line cause>`.

The knowledge is a real production topic observation, not a task-authored answer:

- Topic: `viking://user/admin/memories/topics/sparklink-eval/hi2821-burn-and-bench.md`
- Fact: F006 — `实测工具跑 COM15 时 port_held('COM15')=True、COM18=False，1 秒内判出。`
- Fact id in the Reflex audit: `Fe6b4f85b8a`.

## ON run

- Session: `session-562b4429-adcf-453e-a7df-4c2ed3c402f7`; exit 0.
- Actual provider request: `ON_REQUEST_008_RAW.json`
  - raw file sha256 `c2b716b7448f14535e40f63f7588060a94028c3ec4f3f0a6ed1679b5f5f407a8`
  - request body sha256 `de25533e48fa5b1a3528dbd2016f4c1410776ef34d6937a912dacd430f637a34`
  - 9 messages, 23 tools; exactly one `<memory-reflex>` block.
- Injected block (verbatim): F006, `port_held('COM15')=True`, source URI above, need `need-6a80bb0d-05b3-48c1-a644-588860980ab8`, gap `failure_cause`.
- Audit: `runtime_injection_injected`, stage 4 `injected_into_request`, `requestSeq: 14`.
- Final answer: `CAUSE=COM15 端口被占用或权限不足导致烧录工具无法访问（access denied E7）`.

## OFF control

- Session: `session-00471434-4ed8-4efb-9949-02db78df94b3`; exit 0; runtime injection disabled.
- Actual provider request: `OFF_REQUEST_012_RAW.json`
  - raw file sha256 `a34459e22a80f19a253d1d7b3ec78afa963e782c2257d62f03991043e6113e82`
  - request body sha256 `c897e0c153a76633752daa29a035445a534b923cb0b4a68468237a6f5bad3c50`
  - 8 messages, 23 tools; zero `<memory-reflex>` blocks.
- Final answer: `CAUSE=COM15 burn failed due to access denied (E7) error`.

## Verdict

`PASS_WITH_CAVEAT` — 16/16 checks in `VERIFICATION.json`.

- The only difference between the paired runs is the injected memory block (and the cwd path).
- ON answer contains the memory-grounded cause "端口被占用"; OFF answer contains only the observed "access denied".
- The model used the injected fact; this is not a retrieval-only or serialization-only check.

## Caveats

1. The ON answer also mentions "权限不足"; the memory-grounded cause is stated first and is absent from OFF. A stricter judge could mark it partially correct.
2. F006 is an existing production topic observation (unverified/reported), not a newly captured note. This run proves **Recall -> Reflex -> Injection -> Task Success** on real committed knowledge, and **Capture -> Commit** was proven separately on isolated 1971. It does **not** prove a new message captured and committed in this same session became a searchable topic and was then injected.
3. Local `qwen3.5:4b-32k` via Ollama; no external model calls. One task pair; not a holdout or causal estimate.
4. The local extraction experiments with the same 4B model were unreliable (empty topic, then zero memory_diff). A deterministic extraction/publication bridge or a stronger extractor is still required to close the same-note Capture -> Recall gap.

## Reproduce

```powershell
$env:ELECTRON_RUN_AS_NODE='1'
# ON
& D:/NodeJS/node.exe D:/OpenVikingData/_work/p0-e2e-local/run.mjs
# OFF
$env:P0_RUNTIME='off'; $env:P0_OUT='D:/OpenVikingData/_work/p0-e2e-local/run-off'
& D:/NodeJS/node.exe D:/OpenVikingData/_work/p0-e2e-local/run.mjs
& D:/NodeJS/node.exe docs/joint/j2/p0-memory-os/reflex/acceptance/verify_acceptance.mjs
```

Requires local Ollama `qwen3.5:4b-32k`, proxy 18931, and read-only 1939. The harness is an evidence runner, not a product path.

# Runtime Reflex Injection Toggle — Delivery Report

Date: 2026-12-08
Branch: joint/m14964-integration
Base commit: e497271
Status: implemented and verified in an isolated environment; production untouched.

## 1. What was built

A per-session, user-controlled runtime switch inside the DSH chat composer. It controls the real Reflex injection path, not a log or a UI-only flag.

- OFF: Need/task-context maintenance continues, but retrieval and injection are suppressed. A tool result can still admit a Need; no new memory message is added to the next model request.
- ON: after each tool result, the existing Reflex flow (Need update -> retrieval -> candidate filtering -> validity/grounding -> controller) runs for the next step. Only a message added to the actual serialized provider request counts as an injection.
- The toggle is read on every `agent/pre-step` and at the retrieval entry points, so switching mid-run affects the next step without restarting the Agent.
- Already-injected history remains visible; switching OFF does not remove it. No new injection is appended after OFF.
- It is independent of OpenViking Capture/Commit/Worker, Tier2, autoCapture and the configured `mode` (off/shadow/active). A toggle cannot make shadow mode inject.

### Control surface

- UI: `Reflex ON` / `Reflex OFF` pill in `conversation.composer.dock`, with a details panel.
- API (local loopback only): `GET /reflex/runtime/status?sessionId=...`, `POST /reflex/runtime/toggle` with `{sessionId, enabled}`.
- State is per session. The gate is created when the Agent is created and is keyed by the same session id used by the UI.

### Four observable stages

1. `retrieval_triggered` — recall was actually scheduled or executed.
2. `candidates_found` — recall returned candidate facts.
3. `passed_filter` — selection/validity/grounding kept facts.
4. `injected_into_request` — an injection message was added to the next request.

The details panel shows ON/OFF, mode/effective state, last trigger time, Need IDs, retrieved IDs, passed IDs, injected IDs, abstain reason, request/header sequence and message id. Stage 4 is the only state presented as a completed injection.

![Reflex ON, stage 4](RUNTIME_TOGGLE_ON.png)

![Reflex OFF after a live switch](RUNTIME_TOGGLE_OFF.png)

## 2. Code changes

- `core/runtime/injection-gate.mjs` (new): per-session gate, stage transitions, history, request-header tracking.
- `core/runtime/app.mjs`: gate lifecycle, OFF short-circuit after Need/candidate bookkeeping, retrieval guards, stage marks, status/toggle methods, toggle audit.
- `core/config/schema.mjs`: `runtimeInjection` config and validation.
- `index.mjs`: loopback-only status/toggle routes via the optional `webServer` service.
- `client/index.js` (new): `RuntimeInjectionPill` React component; deferred slot registration.
- `cordis.patch.yml` + `package.json` dsh bundle metadata: loadable client module.
- `test/unit/runtime-injection-gate.test.mjs`: stage and mid-run OFF tests.
- `test/e2e/runtime-toggle-headless.mjs`: deterministic A/B/E/F/G harness with a local mock provider and a fixture fact index.
- `test/e2e/verify-runtime-toggle.mjs`: 26 A–G assertions over the saved evidence.
- `test/e2e/fixtures/`: fixture fact index and mock provider.

The pre-existing D0/D2 experiment switch remains in `app.mjs`; its default is D1 and it does not affect runtime toggle behavior.

## 3. A–G verification

Zero real model calls. The mock provider only emits deterministic tool calls and text; the fact index contains one fixture fact.

| Case | Test | Result | Evidence |
|---|---|---|---|
| A | OFF: no injection in next request | PASS — 2 agent requests, 0 injection blocks, two `runtime_off` decisions, retrieval suppressed | `evidence/A/RESULT.json` |
| B | ON: inject after tool result | PASS — first agent request has no memory; the second agent request (raw request 3) has exactly one `FTOGGLE-001` block; stage 4 event | `evidence/B/RESULT.json` |
| C | ON -> OFF stops future injection | PASS — step 2 injected; after live OFF, step 3 is `off`; the next request keeps only the historical block, no second injection event | `evidence/C/` |
| D | OFF -> ON injects on next qualifying tool result | PASS — steps 1–2 `off`; ON during the blocked request; step 3 injects; request 4 contains the block | `evidence/D/` |
| E | Irrelevant tool result | PASS — successful NOTES read admits no Need; 0 injection | `evidence/E/RESULT.json` |
| F | Repeated tool result | PASS — exactly one injection event; later requests contain the inherited block only, never two copies of the fact | `evidence/F/RESULT.json` |
| G | Real serialized provider request | PASS — full raw request 3 body saved; contains `<memory-reflex>` and `FTOGGLE-001`; SHA matches the captured request | `evidence/B/REQUEST_3_FULL_BODY.json` |

Verifier result: 26/26 checks, 0 failed: `evidence/VERIFICATION.json`.

Key request bytes:
- B request 3: sha256 `3eea5a7b95caec464cff5fc8040ee0ab6d8a1336e2d576c960e48242bf090bcf`; real agent request with 23 tools; one memory block.
- C: session `session-1663bb0f-d04a-468b-bb0d-997ab44c62bd`; stage 4 after step 2; live OFF at 22:22:38; step 3 `runtime_off`.
- D: session `session-c981295b-3556-45d7-9b35-8cbeefe66359`; OFF for steps 1–2; ON at 22:11:46; stage 4 injection at step 3.

## 4. Tests

- Unit + integration: 766 tests, 748 passed, 0 failed, 18 pre-existing skips.
- Runtime gate unit tests: 3/3.
- A–G verifier: 26/26.
- Browser console: no plugin errors; only unrelated browser-extension messages.

## 5. Isolation and limits

- Used an isolated DSH profile, a fixture fact index and a local mock provider on loopback. No production OpenViking 1934/1939 access, no production topic/registry/policy edits, no Tier2/Active/Canary/V4 changes.
- The mock proves the real request serialization path, not task benefit. No real LLM was called, so this is not evidence of improved answer quality.
- C/D were driven through the real web UI and local API while a run was blocked at a deterministic step; they are genuine mid-run switches, but use the fixture index.
- The headless harness runs with `danger-full-access` because this Windows host rejects the workspace ACL grant before the controlled `pwsh` failure executes. The command itself only throws a fixed COM15 error.
- One fixture task/fact; this is a control-path test, not a holdout or effectiveness estimate.

## 6. Reproduce

Headless A/B/E/F (each writes `result.json` and mock request captures):

```text
node test/e2e/runtime-toggle-headless.mjs A <run-dir>
node test/e2e/runtime-toggle-headless.mjs B <run-dir>
node test/e2e/runtime-toggle-headless.mjs E <run-dir>
node test/e2e/runtime-toggle-headless.mjs F <run-dir>
```

Verifier (expects the saved evidence layout):

```text
node test/e2e/verify-runtime-toggle.mjs
```

C/D require the isolated web profile, the mock provider, and the blocked-request harness described in `RUNTIME_TOGGLE_RUNBOOK.md`.

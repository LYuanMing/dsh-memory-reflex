# J2 T3 zero-injection: correction to the causal report

Date: 2026-12-08. Scope: zero new model calls, zero new embeddings, no task rerun.

The earlier J2 report attributed the T3-C/D zero knowledge delivery to `Async recall did not become ready before decisions.` The preserved raw audit does not support that statement.

## What the trace shows

- T3-C: Need admitted 18:40:31.841Z; fact query at 18:40:31.979Z returned 3 candidates in 135 ms; recall_ready 18:40:32.080Z; the step-3 pre-step decision was 18:40:32.159Z. The candidates were ready 79 ms before the decision.
- T3-D: Need admitted 18:42:48.127Z; recall_ready 18:42:48.364Z; step-3 decision 18:42:48.438Z. Ready 74 ms before the decision.
- Both decisions were `abstain`; T3-D records `entity_mismatch` for all three candidates because the Need focus was `j2-isolated`.
- No injection event and `turn_stopping.injectedTokens=0` for T3-C.

## Why

The only admitted Need was a recovery/`failure_cause` Need caused by failed reads of README.md / tests, with focus `j2-isolated` and requiredAttribute `RouteRegistry`. The DAO-ACK parameter/definition Need was never constructed. Retrieval was timely, but the candidates could not cover that Need.

Initial Recall and Activation Pool did not rescue this: D's config has no `activationPool` or `initialRecall` block; schema defaults are disabled; D logged 38 `activation_discovery_skipped` events with reason `pool_disabled`; no `initial_recall_completed` event exists. The blocking Need did not use the bounded sync fallback because candidates were already present (though irrelevant).

The task contract and tools are a separate defect: the prompt did not define return fields/reasons/unknown-route/duplicate behavior or a public test command, and the agent had no list tool and repeatedly failed to read non-existent README/tests.

## What this does not prove

The replay fixes the observed Need/selection path with an analyst-corrected Need, but the later model response is fixed/absent. It cannot prove task success or memory benefit. The oracle case bypasses selection. The original T3 results remain historical and are not called a rerun.

See `J2_FAILURE_ATTRIBUTION.json`, `J2_REFLEX_TIMELINESS_TRACE.json`, `J2_ZERO_CALL_RUNTIME_REPLAY.json`, `J2_REQUEST_COST_BREAKDOWN.json`, and `J2_NEXT_PILOT_READY.json`.

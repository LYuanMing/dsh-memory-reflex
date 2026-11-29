# Phase 5.11 Handoff — Recall Proxy 1939 lifecycle (Reflex-owned reference)

Status: **REFERENCE ONLY — nothing here is activated.** No Windows Service, no Scheduled Task, no
boot/logon autostart, and no live process was started, stopped or restarted while producing this handoff.
Ownership intent: DSH/Reflex should own start/stop/restart of the OpenViking dependency chain; the
p5105-service working set is packaged here as a reference implementation and as deployment manifest input.

## Contents

| File | Purpose |
| --- | --- |
| README.md | This file: status, decision context, how to use, hard constraints |
| PROXY_LIFECYCLE_HANDOFF.md | Lifecycle contract: identity, start/stop/status/health, dependency order, failure recovery, known limitations |
| MANIFEST_INPUTS.json | Machine-readable deployment/lifecycle inputs (commands, ports, health expectations, timeouts, registry pins) |
| service_manager-prod.reference.json | Byte copy of service_manager/config/ov-services.prod.json (reference; never auto-loaded) |
| MANIFEST.json | File inventory with sizes and SHA256 (generated) |
| SHA256SUMS.txt | sha256sum-style checksums of the files above |

Evidence for every claim here (runtime PIDs, health payloads, registry switch record, traffic counts,
freshness audit) lives in D:/OpenVikingData/_work/p511-proxy/REPORT.md and its evidence/ directory.

## Decision context (2026-11-29)

- Lead decision: restart/startup capability is to be integrated into the DSH plugin / Reflex startup flow.
  Therefore **no Task Scheduler registration and no Windows Service installation** were performed.
- At the handoff moment (2026-11-29 03:1x) the live 1939 proxy was **not restarted** and still serves the
  pre-switch registry snapshot in memory (facts=9199, generated_at 2026-11-28T14:20:06Z), while the on-disk
  registry was switched to a new build (facts=9361, generated_at 2026-11-28T18:43:23Z) by the 5.11.1 rollout.
  Activating either the new registry or any revised recall_proxy code requires one authorized restart.
- DSH built-in memory plugin talks to http://127.0.0.1:1939 (capture/commit/MCP); the separate reflex plugin
  in cordis.patch.yml already points at http://127.0.0.1:1934 directly. Those are different channels.

## How Reflex should use this

1. Treat MANIFEST_INPUTS.json as the source of truth for command lines, ports, health expectations and pins.
2. Implement start/stop/status/health as described in PROXY_LIFECYCLE_HANDOFF.md; keep the reference
   service_manager CLI semantics (actions/exit codes) if a shared contract is useful.
3. Never start a second instance: check port + command-line matches first, refuse on conflict.
4. Never stop only the venv redirector PID: stop the process tree (see handoff §Stop).
5. Restarting 1939 needs an authorized window; DSH capture/commit falls back to ~/.openviking/pending and
   replays on the ~60s drainer, but this has not been live-verified (code reading only).

## Hard constraints (do not violate)

- Live 1934/1939/memory_worker must not be stopped or restarted without lead/user authorization.
- memory_ops 24h read-only observation is in progress; do not stop the shadow worker.
- Do not enable Admin Strict/Executor automatically; do not modify ovcli.conf without user authorization.
- Do not claim pre-login autostart: AtLogOn != Boot, and no boot/service autostart exists now.
- Windows Service mode is not feasible for the current non-admin user (no nssm/winsw); unimplemented.
- Prefer read-only verification; every restart must have a rollback path (registry rollback dir + baseline code).

## Known limitations (carry forward, do not silently upgrade claims)

- live process memory bytes cannot be proven identical to on-disk baseline by read-only means.
- DSH fail-open during a real 1939 outage (pending replay, MCP tool errors, capture latency) is code-read only.
- Real reboot / pre-login / Task Scheduler activation were not executed and are unverified.
- recall_proxy has no graceful-shutdown endpoint; tree kill is the only reliable stop.
- restart downtime is estimated (2-5 s) from component measurements, not measured end to end.

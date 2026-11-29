# Recall Proxy 1939 — Lifecycle Contract (reference for Reflex)

Derived from the p5105-service reference implementation and the 2026-11-29 read-only runtime audit.
All paths are absolute; all commands are the exact live command lines observed on this host.

## 1. Service identity

- id: recall_proxy
- display: Recall compatibility proxy (transitional shim; still carries DSH capture/commit/MCP)
- host/port: 127.0.0.1:1939 (loopback only)
- upstream: http://127.0.0.1:1934 (OpenViking; must be healthy first)
- cwd: D:/OpenVikingData
- command (argv):
  D:/OpenVikingData/venv/Scripts/python.exe -m recall_proxy.proxy --host 127.0.0.1 --port 1939 --upstream http://127.0.0.1:1934 --registry D:/OpenVikingData/_work/p59-registry/registry --max-projection-seconds 2
- environment: no extra env vars are required (do not inherit broken no_proxy/NO_PROXY; if launching from
  scripts that set proxies, ensure loopback is excluded: NO_PROXY=127.0.0.1,localhost).
- code tree: D:/OpenVikingData/recall_proxy (10 files, baseline 5.9.1; proxy.py SHA F5535E6E...3D78)
- runtime logs: D:/OpenVikingData/recall_proxy/logs/{proxy.out.log,proxy.err.log,requests.jsonl,proxy.pid}
- version reporting: /healthz version=5.9.1, phase=5.9.1, read_only=true (do not expect 5.10.x unless deployed)

## 2. Process model (critical)

Observed tree: venv redirector PID 23300 (pid file) -> real interpreter PID 5184 (owns the listener),
both with the same command line; the parent launcher that started 23300 has exited.
Consequences:
- pid file alone is NOT enough to identify the listener.
- stop = kill the whole tree: taskkill /PID <redirector_pid> /T /F, then verify port 1939 is closed.
- start = single instance only; refuse if port 1939 is occupied or a matching process exists.
- matching rule: Name=python.exe AND command line contains recall_proxy.proxy AND --port 1939 AND the
  process is not the manager itself (exclude own PID; production instances use 1939, other agents use 194x).

## 3. Start

Preconditions:
- OpenViking 1934 /ready is ready (status=ready and checks.agfs.status=ok); Ollama 11434 reachable is a
  dependency of OpenViking extraction (probe only, not managed here).
- port 1939 free; no matching process running.
Procedure:
1. truncate/rotate proxy.out.log, proxy.err.log (keep .prev.log).
2. Start-Process the exact command above with cwd D:/OpenVikingData, stdout/stderr redirected to the log
   files, hidden window; record the launcher PID in proxy.pid.
3. Poll GET http://127.0.0.1:1939/healthz until healthy=true AND upstream.reachable=true (timeout 60 s,
   poll 500 ms). Startup also loads the registry synchronously; proxy.err.log shows
   "loading Fact Registry V2" then "registry ready: <topics> topics / <facts> facts".
4. Verify registry identity matches the intended deployment pin (facts/generated_at; see MANIFEST_INPUTS).
5. Optional read-only smoke: POST /api/v1/search/find via 1939 and compare with direct 1934 response.

## 4. Stop

1. Prefer cooperative stop only if a stop endpoint exists in the deployed version (5.9.1 has none).
2. Write no STOP_REQUEST for proxy (that protocol is worker-only).
3. taskkill /PID <redirector_pid> /T /F (or kill the listener PID's tree).
4. Wait up to 10 s for port 1939 to close; if it stays open, find the listener PID (netstat -ano) and kill
   that tree; only then report stopped.
5. Do not use recall_proxy/stop_proxy.ps1 as-is: it kills only the pid-file PID and may leave the listener
   orphaned (code-inspection risk, not reproduced on live).

## 5. Status / health contract

- GET http://127.0.0.1:1939/healthz (no auth needed on loopback):
  expect HTTP 200, healthy=true, upstream.reachable=true, read_only=true; expose registry fields
  (loaded, path, registry_version, generated_at, topics, facts) and counters.
- GET http://127.0.0.1:1939/health -> transparent passthrough of OpenViking /health (200 when upstream ok).
- Status view should include: pid(s), port owned/free/conflict, health, mode, registry version/facts,
  uptime, requests_total / enhanced / fallback, last event; worker queue backlog if the manager also
  supervises the worker.
- Dependency gate: if 1934 is down, do not restart 1939 in a loop; mark dependency-blocked and wait
  (proxy will answer 502 on business endpoints while upstream is down).

## 6. Dependencies and ordering

Start order: openviking (1934) -> recall_proxy (1939) -> memory_worker (shadow worker, observe mode).
Stop order: memory_worker -> recall_proxy -> openviking.
- openviking command: D:/Python/python.exe -S D:/OpenVikingData/run_ov_server.py with env
  OPENVIKING_MEMORY_WRITE_MODE=observe and OPENVIKING_MEMORY_GUARD_AUDIT=... (see MANIFEST_INPUTS; env order
  matters: clear no_proxy then set NO_PROXY=127.0.0.1,localhost).
- memory_worker: venv python memory_ops/production_shadow_worker.py --daemon --poll-interval 10
  --state-dir D:/OpenVikingData/_work/p59-shadow; graceful stop via STOP_REQUEST file; health via
  _work/p59-shadow/status.json (state=running, pid, fresh within 180 s). Do not disturb during the 24h
  read-only observation window without owner approval.

## 7. Persistence / autostart options and limits

- Windows Service: NOT available for current non-admin user (no nssm/winsw installed; installing a service
  requires elevation). Unimplemented; do not claim it.
- Task Scheduler AtLogOn + watchdog: reference implementation exists in service_manager (task path
  \OpenViking\, names "OpenViking Services Supervisor" / "OpenViking Services Watchdog"), but it was
  never activated in production. AtLogOn is NOT boot persistence; pre-login autostart is unverified and cannot
  be provided without a service or boot-level trigger.
- Decision: integrate into DSH plugin / Reflex startup instead of OS autostart; this handoff carries the
  inputs needed to do so.

## 8. Failure recovery (reference supervisor semantics)

- supervisor poll 15 s; service is unhealthy after 3 consecutive failed health probes; backoff
  [5,10,30,60,120] s; max 12 restarts/hour; stable for 300 s resets backoff.
- startup_grace after launch (proxy 60 s) suppresses false health failures.
- a manual_stop marker suppresses auto-restart until a manual start clears it.
- a global MAINTENANCE marker pauses all restarts (used by stop-all).
- dependency gate: if upstream 1934 is unhealthy (proxy healthz upstream.reachable=false), do not restart
  proxy; resume when dependency recovers.
- crash loop -> suspension marker + CRITICAL event instead of unbounded restarts.
- proxy-specific: no checkpoint/queue of its own; persistence is OpenViking (1934) + requests.jsonl append.
  Worker/queue recovery belongs to the worker service, not proxy.

## 9. Registry lifecycle

- registry path: D:/OpenVikingData/_work/p59-registry/registry (V2 schema p58-fact-registry-v2).
- registry is a snapshot loaded once at proxy start; no hot reload, no watcher, no reload endpoint.
- disk switch alone does NOT change behavior; a restart is required. The 5.11.1 switch record
  (_work/p511-registry/evidence/switch_record.json) is the pattern: build to staging -> validate -> freshness
  audit -> preflight backup -> same-volume directory rename (old -> rollback, staged -> live) -> restart.
- current pins: on-disk registry facts=9361, generated_at=2026-11-28T18:43:23.828867Z, manifest SHA
  303aa36212858a00c8304bc2195e9674dcdec984c3eb4c1eb7cd78d8a147768e;
  rollback dir: D:/OpenVikingData/_work/p59-registry/registry.pre-p511.20261129T024813
  (facts=9199, manifest SHA 19cd4afe..., which is also what the running process currently serves).
- rollback: start with --registry pointing at the rollback dir; no data migration required.

## 10. Manifest inputs

See MANIFEST_INPUTS.json for the machine-readable list: service definitions, health expectations, timeouts,
supervisor policy, registry pins, DSH paths, and constraints. service_manager-prod.reference.json is a byte
copy of the reference config; useful for schema comparison only, never auto-applied.

## 11. Verification checklist for Reflex implementation

- [ ] start/status/stop round-trip on an isolated port with an isolated registry copy.
- [ ] duplicate start refused (port/process conflict) with nonzero exit and clear message.
- [ ] stop kills the whole tree; port closed; no orphan listener.
- [ ] health gate respects upstream 1934 reachability.
- [ ] restart on crash recovers within one poll+backoff interval; no duplicate processes.
- [ ] authorized live restart: post-restart /healthz registry fields equal the pin; capture traffic resumes;
      DSH pending drains (or at least does not grow) -- record as verified only if actually observed.
- [ ] rollback path rehearsed (registry pointer + baseline code).
- [ ] never claim boot/pre-login autostart unless a service is actually installed and tested.

Known limitations to keep documented: in-memory bytes vs disk unproven, DSH fail-open unverified live,
reboot/pre-login unverified, graceful shutdown absent, restart downtime estimated (2-5 s).

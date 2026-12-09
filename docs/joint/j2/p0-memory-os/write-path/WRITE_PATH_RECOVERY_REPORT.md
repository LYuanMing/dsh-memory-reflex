# P0 Write-Path Recovery Report

Generated: 2026-12-09T02:06:00Z (Asia/Shanghai 10:06)
Repository: D:/OpenVikingData/dsh-memory-reflex (branch joint/m14964-integration)
Scope: m15033 write-path recovery. No production Active/Tier2/V4, no new model calls, no production conflict-logic patch.

## Verdict

| Area | Status | Evidence |
| --- | --- | --- |
| Worker ownership and unique consumption | production-tested (read-only) | parent/child PID check, live lock probe, 23 tests, restart |
| Worker status/error observability | production-tested (read-only) | before/after status, fresh scan, second-instance hash unchanged |
| Capture -> auto commit threshold | isolated-tested | 1971 sessions A/B/C, archives, hashes |
| Candidate/event queue source anchors and dedupe | production-tested (read-only inspection) | 1,653 queue rows, 1,653 distinct event IDs |
| Session isolation in archive | isolated-tested | A archive has A1/A2/A3 only; B archive has B1 only |
| Conflict arbitration | isolated-tested | 8/8 resolver tests; production logic untouched |
| Real research task end-to-end | not yet started | requires a separate acceptance run |

The write path is diagnosed and the two code defects are fixed, but the full
Capture -> Commit -> Recall -> Reflex -> Injection -> Task Success loop is not yet
accepted. Do not describe this report as a completed write-path acceptance.

## 1. Worker stability

### Ownership

- PID 2680 is the venv launcher, PID 8060 was the actual worker; they share the
  same start time. PID 2680 is not a second consumer.
- The lock file is `D:/OpenVikingData/_work/p59-shadow/shadow.lock` and named
  the live worker PID 8060.
- A live second-instance probe exited 4 with
  `already running: another shadow worker is already running (pid 8060...)`.
- The queue has one row per `event_id = task_id:diff_sha256` and SQLite PRIMARY
  KEY uniqueness. 1,653 rows / 1,653 distinct IDs; all archive paths and
  memory_diff files exist; 19 sessions; 17 sessions have multiple archive
  versions. Source anchors are intact.

### Defects fixed (memory_ops/production_shadow_worker.py)

1. Historical `last_error` was never timestamped or scoped. It showed
   `tasks query failed with HTTP status 0` long after successful scans, while
   the transport detail had already been discarded by
   `list_completed_commits`.
   - Added `last_error_at`, `last_error_scope`, and `last_scan`
     (`at`, `ok`, `error`, `consecutive_failures`).
   - `list_completed_commits` now appends the transport detail.
   - Scan failures log a warning and increment consecutive failures; a success
     resets the counter but retains the historical error.
2. A second instance that lost the lock still wrote `status.json` as stopped
   before exiting, clobbering the live worker status.
   - `ShadowLock.acquire` rejects any live PID, including a same-process second
     worker.
   - Only the lock owner removes the pid file on shutdown.
   - A process that never acquired the lock publishes no status/metrics/evidence.

### Tests and live restart

- `D:/OpenVikingData/memory_ops/tests/test_production_shadow_worker.py`:
  23 tests, 0 failures. New tests cover transport detail preservation,
  timestamped scan errors, and a live second worker leaving status bytes
  unchanged.
- The old worker (PID 8060) was stopped gracefully, then the fixed worker
  started (launcher 27796, actual PID 36524).
- After restart: `state=running`, `last_error=null`, `last_scan.ok=true`,
  `consecutive_failures=0`, queue backlog 0, dead letters 0.
- Live second-instance probe after restart: exit 4, status SHA-256 unchanged
  (`3655FF2B...F39475`).
- Production is still read-only shadow. No production memory, topic, registry,
  or pending state was written by this work.

Evidence:
- `WORKER_STATUS_BEFORE_RESTART.json`
- `WORKER_RESTART_EVIDENCE.json`
- `WORKER_QUEUE_EVIDENCE.json`
- `production_shadow_worker.patch` (55-line focused diff against the last frozen worker copy)
- `test_production_shadow_worker.patch` (new tests only)

## 2. Capture -> Commit

### Production root cause

Production session `dsh-session-94ccb47f-38b9-4564-a806-cefa481eaa75`:

- `pending_tokens=2731`, `message_count=20`
- policy `pending_token_threshold=8000`, `message_count_threshold=0`,
  `idle_timeout_seconds=1800`, `keep_recent_count=0`,
  `min_commit_interval_seconds=0`
- no auto commit in the observed window

The message-write trigger is strict `pending_tokens > threshold`
(`session_service.py:747-760`). 2731 is below 8000. The idle trigger also
requires `memory.session_auto_commit.enabled`; `D:/OpenVikingData/ov.conf`
has no such section, so idle scanning is disabled even though the session
carries a 1800-second timeout. No compact/end boundary occurred. This is
expected policy behavior, not capture loss.

### Isolated evidence (OpenViking 1971)

Fresh throwaway user; extraction disabled; no production service contacted.

- Session A, threshold 1000: two messages, `pending_tokens=41`, 0 commits,
  0 completed commit tasks.
- Session B, threshold 1: one message, 1 completed `session_commit` task,
  `commit_count=1`, `pending_tokens=0`.
- Session A patched to threshold 1, one more message: 1 completed task,
  `pending_tokens=0`.
- A archive contains A1/A2/A3 and does not contain B1. B archive contains B1
  and does not contain A1/A2/A3.
- Duplicate probe C: identical content and identical `source_message_ids`
  sent twice with threshold 1 produced 2 commits, not 1. The session API
  accepts source anchors but does not dedupe them at this boundary; dedupe is
  a capture/hook-layer responsibility. This is documented as a limitation, not
  hidden.

### Important policy nuance

`pending_token_threshold=0` is normalized to `None` by
`get_token_threshold`; zero means "no token threshold", not "commit every
message". A positive threshold is required for message-write auto-commit.

Evidence:
- `CAPTURE_COMMIT_EVIDENCE.json`
- `capture_commit_evidence.mjs`

## 3. Conflict arbitration

Installed production code at
`D:/OpenVikingData/venv/Lib/site-packages/openviking/session/memory/streaming_memory_updater.py:608-655`
uses `_kind_priority={"update":3,"add":2,"delete":1}` and keeps one winner per
URI. Add-only content and delete intent are silently dropped; the warning
contains only kind and URI, with no payload or hash.

Isolated resolver `conflict_resolution_v2.py`:

- never uses kind priority;
- merges add+update only for deterministic cases (disjoint fields, equal
  values, list union, content containment);
- sends update+delete, add+delete, three-way, diverged content, scalar
  conflict, and old-content mismatch to review;
- excludes a conflicting URI from automatic apply while applying every
  non-conflicting URI;
- review records carry the full operation/file payloads and stable SHA-256.

Tests: 8/8 pass, including add-only preservation, delete-intent preservation,
three-way review, stable hashes, and non-conflicting apply. Production logic
was not patched. Integration requires a product decision on where review
records are persisted and who approves them.

## 4. Production safety

- No production 1934/1939/1940 memory write, pending deletion, replay, or
  registry change.
- The only production-touching action was stopping and restarting the
  read-only shadow worker, which already had a `production_read_only_shadow`
  guard. The restart cleared a stale historical error; it did not enable
  writes.
- No new model call was made.
- All capture/commit/conflict evidence comes from isolated 1971 or read-only
  inspection.

## 5. What remains

The user-requested real research task is still open. It must use real
knowledge (not synthetic F001/F002) and prove:

Capture -> Commit -> Recall -> Reflex -> Injection -> Task Success.

The next run should be isolated and declared before execution. It also needs a
decision on the "no new model calls" constraint: a deterministic/mock agent can
prove serialization and plumbing but not model-level task success; a real model
call would prove the latter but conflicts with the no-new-call instruction.

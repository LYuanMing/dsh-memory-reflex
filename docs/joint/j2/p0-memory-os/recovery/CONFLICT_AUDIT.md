# Streaming Memory Updater conflict audit (P0)

Date: 2026-12-08. Scope: installed production code and controlled probes only. No production patch or restart was performed for this audit.

## Code under test

- Installed: `D:/OpenVikingData/venv/Lib/site-packages/openviking/session/memory/streaming_memory_updater.py`
- Size 94,852 bytes; SHA-256 `0987A73E097D61987F16611445B08A5554D2EDA216A026E506C700D917029BE1`
- Conflict branch: lines 608-655. `_kind_priority = {update: 3, add: 2, delete: 1}`; one winner per URI; losing kind operations are dropped; warning lists kind and URI only.
- CAS in `memory_updater.py` lines 1422-1621 re-reads current disk content, captures `fetched_version`, and writes `expected_revision=fetched_version`. A stale revision raises `ConflictError`. This is code inspection, not a destructive live CAS probe.

## Controlled results

Probe: `CONFLICT_MATRIX_PROBE.json` (input `conflict_matrix_probe.py`), same URI, synthetic facts F900-F905.

| input kinds | result facts | dropped | knowledge effect |
|---|---|---|---|
| add + update | F901 only | add | add-only fact F900 silently lost |
| update + delete | F902 only | delete | existing/updated knowledge kept; delete intent lost |
| add + delete | F903 only | delete | add kept; delete intent lost |
| add + update + delete | F905 only | add + delete | update kept; add-only fact and delete intent lost |

Exact warning examples:

- `[MemoryUpdater] conflicting kinds for 1 URI(s); dropped add ops: viking://user/admin/memories/topics/probe/conflict.md`
- `[MemoryUpdater] conflicting kinds for 1 URI(s); dropped delete ops: viking://user/admin/memories/topics/probe/conflict.md`

The warnings contain no `memory_fields`, content hash, operation ID, or payload, so a discarded add cannot be reconstructed from the audit log.

## Answers to the required questions

1. **Can add/update conflicts preserve both independent knowledge?** No. Update wins; an add-only fact in the same batch is discarded. This is real data loss.
2. **Does update/delete protect existing knowledge?** It protects the updated content by dropping the delete, but the delete intent is lost and no review record is produced.
3. **Can an old snapshot overwrite newer content?** The CAS path compares `expected_revision` to the current version and raises `ConflictError` on mismatch, so the reviewed code prevents blind overwrite. Not exercised destructively on production.
4. **Is low-priority work dropped in a way that loses facts?** Yes: add is lower priority than update and is dropped; delete is always lowest and is dropped.
5. **Do warnings contain a complete audit of dropped work?** No: only kind and URI, not the operation payload or a content hash.

## Recovery batch check

Recovery archives 339-344 produced 10 adds, 7 updates, 1 delete with `skipped_operations=[]` and no conflict warnings. The delete was `dsh-memory-reflex/retrieval-clients.md`, replaced by four split retrieval-client topics in the same archive. This looks like deliberate consolidation, not conflict loss. Across the whole session, 10 historical deletes have empty `before` fields in their diffs, so their content cannot be proven from the diff alone.

## Verdict and safe next step

Verdict: the new conflict arbitration fixes commit-wide aborts but is **lossy for add-only knowledge and audit-incomplete**. Do not patch or restart production during recovery. Recommended controlled fix, after backup and with a separate approval:

- merge add facts into the winning update before writing, instead of dropping the add;
- record dropped delete intent as a review item with URI, operation payload, content hash and trace ID;
- add a regression test for add+update preserving both facts and for warning payload completeness;
- keep CAS as the last writer check.

No production schema, embedding, index or memory policy was changed.

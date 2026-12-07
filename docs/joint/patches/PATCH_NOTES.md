# Memory Ops / OpenViking source patches applied in J0/J1/P0-P1

No git repository exists for D:/OpenVikingData/memory_ops or the p510-cas OpenViking copy; the files here are exact copies of the tested sources.

## Memory Ops

1. common.py:18 - FACT_RE accepts an optional letter suffix and avoids consuming a following identifier:
   r"^\s*[-*]\s+(F\d+[A-Za-z]?)(?![A-Za-z0-9])\s*(.*)$"
   Effect: F001a/F001b remain distinct instead of collapsing to F001.

2. common.py:689 - fact_core no longer strips a leading cross-reference such as F024-1.

3. proposal_validator.py - ADD_EVIDENCE validation: fact exists, evidence_ref non-empty and single-line, quote occurs verbatim in target, ref not already present; target SHA may use the server-visible content without the managed-fields trailer.

4. executor.py - ADD_EVIDENCE appends an evidence marker; _verify compares the core after stripping evidence markers, so evidence-only changes are allowed while a value/core change is rejected.

5. event_worker.py - ADD_EVIDENCE is auto-eligible only for controlled_fixture + low risk + M-number ref + verbatim quote + ref absent. Authority preflight runs before execution; ApiBackend and isolated user are required for authoritative publication; FileBackend is fixture-only and non-authoritative. Completed transactions build an authority receipt and may call the unified publisher.

6. authority_gate.py - ISOLATED_USER_PREFIXES includes the isolated test user "joint"; production admin is never accepted as isolated.

7. registry_sync.py - sync_once accepts allowed_roots so the publication index can live outside a viking path while staying inside the isolation boundary.

## OpenViking

8. prewrite_guard.py + memory_updater.py - pre-write semantic/conservation gate. Strict mode rejects destructive core changes, identity migration/reuse, evidence removal, unbound delete, and stale-after-review writes. Positive controls allow independent add, evidence add, and epistemic-status update. The guard records the reviewed target sha/revision and the Executor compares the actual content before writing.

Verification: P0 native A/B/C completed; D and CAS refused; semantic guard 7/7; delete guard 4/4; P1 controlled ADD_EVIDENCE transaction completed with valid authority receipt, unified publication, Fact API reload and Reflex read. Production 1934/1939 not connected.

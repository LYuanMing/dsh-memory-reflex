# Memory Reflex Access (Arm B only)

This workspace is memory-enabled. A read-only snapshot of the project's
sparklink-eval memory is available under `memory/topics/` and through the
helper `memory_search.mjs`.

The snapshot contains historical project records, including measurements,
retractions, and superseded conclusions. It is **not** a curated answer key:
you must judge which records are current, which were later retracted, and
which are only scoped to a particular board/firmware/test-mode path.

## Search

    node memory_search.mjs "RX window admission one frame"
    node memory_search.mjs "same board own TX own RX"
    node memory_search.mjs "TX push phase grid"
    node memory_search.mjs --read topics/rx-admission-domain.md
    node memory_search.mjs --list

Search first; read the full topic before relying on a number. Cite memory
evidence as `memory:<topic-file>#L<line>` in EVIDENCE.json.

## Rules

- Read-only: do not modify, delete, or add memory files.
- Do not access the production OpenViking service, the network, or another
  arm's workspace.
- Prefer current records over older summaries. If two records conflict,
  report the conflict and say which one you trust and why.
- Memory records may include superseded claims; a claim's presence is not
  proof that it is still valid.

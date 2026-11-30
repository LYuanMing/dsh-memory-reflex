# Frozen hybrid-case snapshots

These files freeze the OpenViking hybrid candidate pools used by the 2026-11-30 arbitration eval. They are evidence, not production indexes.

| File | Bytes | SHA256 | Committed |
|---|---:|---|---|
| `hybrid-cases-20261130.json` | 4034618 | 4ffe916bfbaaed44b9d3f56489862f1fa66a53bfd900e5115fdb0f595e208c9b | yes |
| `hybrid-cases-all-100.json` | 44963514 | 9642c4ccc51d3907f4dac5aff5dc58c66119f90dc41f28ac382c904ad35993a4 | no (size; keep locally) |

`hybrid-cases-all-100.json` is excluded from git because it is ~45 MB of per-task candidate pools. It can be regenerated with `eval/build-hybrid-case-snapshot.mjs` against a frozen fact index; the SHA256 above binds the exact local copy used in `docs/HYBRID_RETRIEVAL_INTEGRATION_REPORT.md`.

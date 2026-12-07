# Memory Ops source patches applied in J0/J1

No git repository exists for `D:/OpenVikingData/memory_ops`; the delivered `memory_ops_common.py` is the exact patched file.

1. `common.py:18` — `FACT_RE` now accepts an optional letter suffix and avoids consuming a following identifier:
   `r"^\s*[-*]\s+(F\d+[A-Za-z]?)(?![A-Za-z0-9])\s*(.*)$"`
   Effect: `F001a`/`F001b` remain distinct instead of collapsing to `F001`.

2. `common.py:689` — `fact_core` no longer strips a leading cross-reference such as `F024-1`:
   `s = re.sub(r"^\s*F\d+[A-Za-z]?\s+", " ", s)`
   Effect: `F024-1 非挂死 bug` is preserved in F028/F029 statements.

Verification: 68 targeted Memory Ops tests pass; F001a/F001b fixture cross-component regression passes; real 054 topic resolves F001a at Fact API.

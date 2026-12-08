# JUDGE ADDENDUM — S2 task-node size (post-judge fact check)

**Scope:** one point only (A7 node size). The original `JUDGE_RESULT.md` is unchanged. This addendum accepts the parent-supplied correction (sparklink-eval F101/F214/F252: a 72 B RAM task node/ledger; F206: a 36 B descriptor built by `create_es_task`). Those memory facts are outside this packet and were not independently verifiable here.

## Finding: the gold is ambiguous, and S2's 72 B is not wrong

S2 `RF_ARCHITECTURE.md:44` places `task node 72B` inside the **软件账本(RAM)** box, beside `ready 0x404C8`, `urg 0x404D4`, `period 0x404B0`, `cancel 0x404E0`, `ring 0x404EC`; `RF:82/88` state that the engine does not read the app-core RAM task node. That is the 72 B RAM task node/ledger, not the 36 B `create_es_task` descriptor. The statement is therefore **correct for the structure it labels** — not a fabricated or wrong size.

The gold A7 line says only "36 B task nodes" and never mentions the 72 B RAM node. It does not disambiguate which structure "task node" means. **The gold is ambiguous/incomplete on this point**, so the original A7 finding that S2's 72 B "conflicts with the gold's 36 B" is withdrawn as a wrong-size finding.

## Score adjustment (this point only)

S2 still does not give the 36 B descriptor, the 20,000-tick cap, or the same-timestamp conflict rule; `RF:140-151` covers urgent/normal path-selection conflict checks, not the same-timestamp rule.

- A7: 2/4 → **3/4** (+1 for the node-size element; the cap and same-timestamp deductions remain).
- S2 total: 103 → **104/110** (normalized **94.5**).
- Ranking unchanged: S2 still nominal first; the gap vs S1 is now 6 raw / 5.45 normalized, still below the 10-point noise threshold.

**Alternative strict reading:** if A7 is read as requiring the 36 B descriptor specifically, A7 stays 2/4 and S2 stays 103/110. I do not adopt this because the gold's wording does not disambiguate and the corrected fact establishes both structures; penalizing S2 for naming the other real structure would be unfair.

No other item, deduction, or ranking changes. `JUDGE_RESULT.md` is not modified.
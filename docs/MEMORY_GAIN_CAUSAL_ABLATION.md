# Memory Gain causal ablation (E5)

Status: **fixed-pool causal ablation with assistant-curated labels; real-task pilot is a 4-task ceiling check, not a gain estimate**

## 1. Question

E7 compared B and P by changing only `select.knowledgeWeight` and found no difference. That cannot show whether the rest of Memory Gain — necessity, context awareness, dependency closure, multi-group generation and rent — contributes anything. This experiment separates those mechanisms on the same fixed candidate pools, then checks whether the same configurations change real task outcomes.

## 2. Arms

| Arm | What it adds | Implementation |
|---|---|---|
| G0 relevance | fixed relevance threshold only | `bigramContainment(need.question, statement) >= 0.25`, sort by relevance, pack until 600 tokens; no grounding, no context, no dependency, no value |
| G1 necessity | grounding/gap gate | production `necessityGate`; one fact per need; no context awareness, no dependency closure, no multi-group |
| G2 context | visible-context knowledge | G1 + `ContextKnowledge.classify`; drop `fully_known` and older `outdated`; keep partial/conditional/unknown |
| G3 gain | full production selector | `select()` with group generation (4 seeds / 2 seed facts / 8 groups), dependency closure, conflict annotation, rent and `knowledgeWeight=0.2` |

G0–G2 are evaluation arms, not production modes. G3 is the production selector. All four use the same 40 fixed pools from `eval/memory-gain-cases.json`.

The production value formula is unchanged:

```text
B    = 0.35*blocking + 0.25*evidence + 0.20*uniqueness + 0.20*gapCoverage
       + bindingWeight*binding
B'   = B * decisionFactor
rent = tokens * remainingRequests * 0.25 * lambdaToken
V    = B' - rent - risk
rank = V + knowledgeWeight * knowledgeGain
```

with `bindingWeight=0.18`, `knowledgeWeight=0.2` for G3, `lambdaToken=0.0002`, `remainingRequests=10`.

## 3. Fixed-pool results

40 cases, 35 necessary facts, 30 inject / 10 abstain.

| Arm | Pass | Minimal sufficient | Necessary facts retained | Tokens | Rent | Rent / success |
|---|---:|---:|---:|---:|---:|---:|
| G0 relevance | 20/40 | 10/30 | 30/35 (0.857) | 3,449 | 1.7245 | 0.0862 |
| G1 necessity | 32/40 | 22/30 | 27/35 (0.771) | 1,146 | 0.5730 | 0.0179 |
| G2 context | 35/40 | 25/30 | 30/35 (0.857) | 1,144 | 0.5720 | 0.0163 |
| G3 gain | **40/40** | **30/30** | **35/35 (1.00)** | 1,274 | 0.6370 | **0.0159** |

`minimal sufficient` = all expected facts selected and no extra fact selected. `rent` uses the production formula above.

### Category breakdown

| Category | G0 | G1 | G2 | G3 |
|---|---:|---:|---:|---:|
| multi_need_dedupe | 5/5 | 5/5 | 5/5 | 5/5 |
| tight_budget | 5/5 | 5/5 | 5/5 | 5/5 |
| known_overlap | 0/5 | 2/5 | 5/5 | 5/5 |
| dependency_closure | 0/5 | 0/5 | 0/5 | 5/5 |
| evidence_ordering | 0/5 | 5/5 | 5/5 | 5/5 |
| empty_set | 5/5 | 5/5 | 5/5 | 5/5 |
| rent_ordering | 0/5 | 5/5 | 5/5 | 5/5 |
| known_dependency | 5/5 | 5/5 | 5/5 | 5/5 |

What each step actually fixes:

- **Necessity** removes the known-overlap and evidence-ordering failures that relevance alone creates; G0 selects both the verified and the weakly-evidenced fact, and both the known and the new fact.
- **Context awareness** fixes the remaining known-overlap failures (2/5 → 5/5) at essentially no token cost (1,146 → 1,144).
- **Dependency closure** is the only step that solves the five dependency cases; G0–G2 all select the seed alone and fail 0/5. G3 pays 348 tokens for this category, but avoids failing the case.
- **Rent/value ranking** fixes the rent-ordering cases; G0's 2,116 tokens in that category is the direct cost of ignoring rent.

G3 uses 128 more tokens than G2 but converts five failures into passes, and its rent per successful case is lower than G1/G2 because the pass rate is higher. This is the causal contribution of the full selector, not of `knowledgeWeight` alone.

## 4. Real-task pilot

The same eight held-out configuration questions from E7 were used. G2 is the existing B arm; G3 is the existing P arm. G1 was run on four tasks (H1 recallCompressTimeoutMs, H4 captureToolMaxChars, H6 recallMaxTokens, H7 recallDedupTurns) with `context.awareness.enabled=false` and `knowledgeWeight=0`.

| Task | G1 (awareness off) | G2 (B) | G3 (P) |
|---|---|---|---|
| H1 | success, 1 injection, 196 tokens | success, 1 injection, 196 tokens | success, 1 injection, 196 tokens |
| H4 | success, 1 injection, 251 tokens | success, 1 injection, 251 tokens | success, 1 injection, 251 tokens |
| H6 | success, 1 injection, 251 tokens | success, 1 injection, 251 tokens | success, 1 injection, 251 tokens |
| H7 | success, 1 injection, 251 tokens | success, 1 injection, 251 tokens | success, 1 injection, 251 tokens |

All three arms answer all four tasks correctly with one injection. On simple single-fact configuration questions, context awareness and knowledge gain have no task-level effect and no token difference, because the prompt does not already contain the answer and the pool has no dependency chain. This is a ceiling effect, not evidence that Memory Gain is unnecessary. The fixed-pool experiment is where the mechanism is visible.

The G3 result file was reconstructed from completed process outputs and audit logs after the parent shell timed out; `durationMs` is null for those rows. Its answers and ledger entries are complete. The H6 G2 audit directory contains three ledger lines from earlier runs; the single-run value used here is 251 tokens.

## 5. What this proves

**Proves:** on the same candidate pools, the production selector's full chain (necessity → context → dependency → value/rent → multi-group) improves correct selection from 20/40 to 40/40, keeps all 35 necessary facts, and lowers rent per successful case from 0.0862 to 0.0159. Each step has a distinct, observable failure class it fixes.

**Does not prove:** production task benefit. The pools are synthetic, the labels are assistant-curated, the real-task pilot is four easy questions, and no known-context real task was run. G3's advantage in rent/success depends on the pass-rate denominator; absolute rent is slightly higher than G2.

## 6. Reproduction

```powershell
node eval/run-memory-gain-ablation.mjs
```

Real-task G1 pilot:

```powershell
$env:EVAL_TP_CASES='eval/task-performance-heldout.json'
$env:EVAL_TP_ARMS='B'
$env:EVAL_TP_TASKS='H1,H4,H6,H7'
$env:EVAL_TP_B_PATCH='_work/ollama-reflex-g1.patch.yml'
$env:EVAL_TP_RUN_TAG='g1'
$env:EVAL_TP_OUT='task-performance-heldout-g1-20261203.json'
node eval/task-performance.mjs
```

## 7. Evidence

| File | Bytes | SHA256 |
|---|---:|---|
| `eval/results/memory-gain-ablation.json` | 360,602 | `8F82EB6D302D7A746802EABC1057C037ACBB1954072966DECE79EEFEAC834D4A` |
| `eval/results/memory-gain-ablation.md` | 746 | `0ECE20D9D6E94DDE26A61284D613C6EFAE7E611A348911F7FE8FABCCC29A4EC9` |
| `eval/results/task-performance-heldout-g1-20261203.json` | 7,012 | `3997892C29EBEA9E25BD4DF69DC6EA42685B1447331B05F83F450E132A9786D4` |
| `eval/results/task-performance-heldout-g2-20261203.json` | 7,345 | `8AAA143062405059BE42F19ECCE9FE02A20FE1EDB62F83F3CB73B1408FA7E8AE` |
| `eval/results/task-performance-heldout-g3-20261203.json` | 2,369 | `E09F886690AD55CC52EBB56DFA0C4F5C26F1C577CF10FE53CC0DAF6DFB245BBF` |

## 8. Limitations

- G0–G2 are harness arms; they are not selectable in the plugin.
- The fixed pools are synthetic and assistant-curated; no human review.
- One fact per need in G1/G2 is a deliberate ablation simplification, not a production strategy.
- The real-task pilot is four config questions with no known-context case; it is a ceiling check.
- No Task Success statistics, no repeated seeds, no independent labels.

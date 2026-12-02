# Binding cases under real retrieval ranking

Top-8 retrieval over 138 benchmark facts (hybrid), then the production selector.

| metric | value |
|---|---|
| cases | 78 |
| correct | 32 |
| inject | 78 |
| abstain | 0 |
| expectedHit | 50 |
| distractorHit | 46 |
| retrievedExpected | 78 |
| retrievalMiss | 0 |
| selectionMiss | 28 |
| valueConflictAnnotated | 33 |

| category | cases | correct | inject | abstain | retrieval miss | selection miss |
|---|---|---|---|---|---|---|
| same_name_diff_entity | 8 | 8 | 8 | 0 | 0 | 0 |
| same_entity_diff_attribute | 8 | 0 | 8 | 0 | 0 | 8 |
| unit_mismatch | 6 | 6 | 6 | 0 | 0 | 0 |
| version_current_vs_old | 8 | 4 | 8 | 0 | 0 | 4 |
| current_vs_recommended | 6 | 0 | 6 | 0 | 0 | 6 |
| config_vs_physical_capability | 6 | 2 | 6 | 0 | 0 | 4 |
| condition_missing | 6 | 6 | 6 | 0 | 0 | 0 |
| meta_fact | 6 | 2 | 6 | 0 | 0 | 4 |
| negation_hypothesis | 6 | 4 | 6 | 0 | 0 | 2 |
| owner_abstain | 3 | 0 | 3 | 0 | 0 | 0 |
| unit_abstain | 3 | 0 | 3 | 0 | 0 | 0 |
| condition_abstain | 3 | 0 | 3 | 0 | 0 | 0 |
| stale_abstain | 3 | 0 | 3 | 0 | 0 | 0 |
| meta_hypothesis_abstain | 6 | 0 | 6 | 0 | 0 | 0 |

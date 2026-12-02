# Binding cases under real retrieval ranking

Top-8 retrieval over 138 benchmark facts (hybrid), then the production selector.

| metric | value |
|---|---|
| cases | 78 |
| correct | 78 |
| inject | 60 |
| abstain | 18 |
| expectedHit | 78 |
| distractorHit | 0 |
| retrievedExpected | 78 |
| retrievalMiss | 0 |
| selectionMiss | 0 |
| valueConflictAnnotated | 1 |

| category | cases | correct | inject | abstain | retrieval miss | selection miss |
|---|---|---|---|---|---|---|
| same_name_diff_entity | 8 | 8 | 8 | 0 | 0 | 0 |
| same_entity_diff_attribute | 8 | 8 | 8 | 0 | 0 | 0 |
| unit_mismatch | 6 | 6 | 6 | 0 | 0 | 0 |
| version_current_vs_old | 8 | 8 | 8 | 0 | 0 | 0 |
| current_vs_recommended | 6 | 6 | 6 | 0 | 0 | 0 |
| config_vs_physical_capability | 6 | 6 | 6 | 0 | 0 | 0 |
| condition_missing | 6 | 6 | 6 | 0 | 0 | 0 |
| meta_fact | 6 | 6 | 6 | 0 | 0 | 0 |
| negation_hypothesis | 6 | 6 | 6 | 0 | 0 | 0 |
| owner_abstain | 3 | 3 | 0 | 3 | 0 | 0 |
| unit_abstain | 3 | 3 | 0 | 3 | 0 | 0 |
| condition_abstain | 3 | 3 | 0 | 3 | 0 | 0 |
| stale_abstain | 3 | 3 | 0 | 3 | 0 | 0 |
| meta_hypothesis_abstain | 6 | 6 | 0 | 6 | 0 | 0 |

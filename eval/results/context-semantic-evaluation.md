# Context semantic evaluation

Cases: 20

| metric | value |
| --- | --- |
| state accuracy | 0.8000 |
| decision accuracy | 0.9500 |
| known suppression | 0.9000 |
| novel recall | 1.0000 |
| false suppression | 0.0000 |

| id | category | expected | actual | reason |
| --- | --- | --- | --- | --- |
| S-01 | exact | fully_known | fully_known | same_assertion_visible |
| S-02 | exact | fully_known | fully_known | same_assertion_visible |
| S-03 | zh_paraphrase | fully_known | fully_known | same_assertion_visible |
| S-04 | zh_paraphrase | fully_known | partially_known | partial_assertion_visible |
| S-05 | en_paraphrase | fully_known | fully_known | same_assertion_visible |
| S-06 | en_paraphrase | fully_known | fully_known | same_assertion_visible |
| S-07 | multi_message | fully_known | fully_known | same_assertion_visible |
| S-08 | multi_message | fully_known | fully_known | same_assertion_visible |
| S-09 | unit_equivalent | fully_known | fully_known | same_assertion_visible |
| S-10 | unit_equivalent | fully_known | fully_known | same_assertion_visible |
| S-11 | condition_missing | condition_missing | condition_missing | condition_not_visible |
| S-12 | condition_missing | condition_missing | condition_missing | condition_not_visible |
| S-13 | negation | conflicted | partially_known | partial_assertion_visible |
| S-14 | negation | conflicted | partially_known | partial_assertion_visible |
| S-15 | outdated | outdated | outdated | context_has_older_value |
| S-16 | outdated | outdated | conflicted | value_conflict |
| S-17 | visibility_unknown | visibility_unknown | visibility_unknown | knowledge_only_in_compaction_summary |
| S-18 | visibility_unknown | visibility_unknown | visibility_unknown | knowledge_only_in_compaction_summary |
| S-19 | conflicted | conflicted | conflicted | value_conflict |
| S-20 | conflicted | conflicted | conflicted | value_conflict |

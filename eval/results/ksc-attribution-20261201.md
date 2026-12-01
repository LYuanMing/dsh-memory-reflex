# KSC v2 backend vs Reflex attribution

| path | tasks | inject | expected hit | notes |
|---|---|---|---|---|
| ideal frozen facts | 41 | 41 | 41 | oracle candidates |
| exact KSC resolve | 41 | 35 | 35 | 37/41 fully resolved; 37 conditional; 0 invalid |
| KSC search top64 | 41 | 1 | 1 in candidates | backend miss 40, reflex miss 0 |

Negatives: 59 tasks; false injections 0, abstentions with candidates 7, backend-empty abstentions 52.

Backend states on exactly resolved positive facts: lifecycle {"unknown":36,"current":1}; eligibility {"conditional":36,"eligible":1}; resolution {"conditions_unknown":25,"registry_incomplete":11,"resolved":1}.

Limit: assistant_curated labels; isolated KSC snapshot; search is lexical; exact resolve is an oracle path, not retrieval quality.

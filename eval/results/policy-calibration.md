# Offline Policy Calibration (real snapshot)

> Machine-labelled snapshot; proxy objective, not human Task Success. Test set reported once; no production online update.

| split | tasks | decision | expected-fact | precision | abstain | false injections | tokens | utility |
|---|---|---|---|---|---|---|---|---|
| train | 60 | 0.8667 | 0.8167 | 1 | 1 | 0 | 6436 | 1.6812 |
| validation | 20 | 0.95 | 0.8 | 1 | 1 | 0 | 2180 | 1.7478 |
| test | 20 | 1 | 0.9 | 1 | 1 | 0 | 2538 | 1.8975 |

Selected weights: {"blockingWeight":0.3333,"evidenceWeight":0.2667,"uniquenessWeight":0.1333,"gapWeight":0.2667}; maxTokensPerInjection=400; seedCap=1. Grid size 243. Test set reported once.
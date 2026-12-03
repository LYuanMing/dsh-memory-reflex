# Memory Gain causal ablation (E5)

Fixed 40-case candidate pools; assistant_curated labels; not Task Success.

| arm | pass | inject | minimal | necessary retained | tokens | rent | rent/success |
|---|---:|---:|---:|---:|---:|---:|---:|
| G0_relevance | 20/40 | 30 | 10 | 30/35 | 3449 | 1.7245 | 0.0862 |
| G1_necessity | 32/40 | 30 | 22 | 27/35 | 1146 | 0.5730 | 0.0179 |
| G2_context | 35/40 | 30 | 25 | 30/35 | 1144 | 0.5720 | 0.0163 |
| G3_gain | 40/40 | 30 | 30 | 35/35 | 1274 | 0.6370 | 0.0159 |

G0 uses a fixed relevance threshold; G1 adds the necessity/grounding gate and picks one fact per need; G2 adds visible-context classification; G3 is the production selector with dependency closure, multi-group generation and knowledge gain.

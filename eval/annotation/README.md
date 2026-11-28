# Real-workload annotation set (unlabelled)

Source: `eval/results/workload-replay-v9.json` — the repaired-state
current-memory counterfactual, 24 real sessions, 29 admitted needs and 527
silent steps.

This is **not** a human-labelled set yet. The template deliberately excludes
the detector decision, candidate count, gate reason and selected facts, so a
reviewer cannot copy the plugin's answer. A row becomes human evidence only
when a person sets `annotation.labelSource="human_review"`, fills the
judgement fields and records a reviewer identity.

## Build

```powershell
node eval/annotation/build-annotation-set.mjs
```

Output: `eval/annotation/real-workload-20261129.json` (59 rows: 29 admitted,
30 silent). Sampling is deterministic and stratified; silent rows include
successful tool results, failed results and delegated/checkpoint prompts.

## Review fields

- `needPresent`: yes / no / uncertain / invalid_sample
- `expectedNeedKind`: one of the five Needs, none, uncertain
- `expectedGap`: one of the seven gaps, none, uncertain
- `necessaryFactsHint`: free text naming the missing knowledge or useful fact
- `labelSource`: human_review for human labels; external_llm_review and
  assistant_curated are kept distinct and never count as human review
- `confidence`: high / medium / low / uncertain

## Intended use

1. Measure miss rate on the 30 silent steps (need present but not admitted).
2. Measure false-admission rate on the 29 admitted needs.
3. Compare before/after repair states with the same sampling frame.
4. Never relabel this template with the plugin's own output. Never call an
   assistant-filled template human review.

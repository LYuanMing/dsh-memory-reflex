# Tier-2 three-task pilot

{
  "generatedAt": "2026-11-28T18:47:55.321Z",
  "kind": "tier2-three-task-pilot",
  "endpoint": "http://127.0.0.1:11434/api/chat",
  "model": "qwen3.5:4b",
  "limit": 5,
  "timeoutMs": 30000,
  "tasks": 5,
  "decisionUnderstanding": {
    "producedPending": 4,
    "producedMissing": 4,
    "rate": 0.8
  },
  "needRefinement": {
    "gapCorrect": 1,
    "focusCorrect": 1
  },
  "factSet": {
    "tp": 0,
    "tn": 2,
    "fp": 0,
    "fn": 3,
    "unknown": 0,
    "accuracy": 0.4,
    "selectedExpected": 0.2
  },
  "latency": {
    "p50": 4707,
    "p95": 8366,
    "n": 15
  },
  "note": "20/10 tasks from verified-anchored-v2; labels are external_llm/assistant, not human_review; no Task Success"
}

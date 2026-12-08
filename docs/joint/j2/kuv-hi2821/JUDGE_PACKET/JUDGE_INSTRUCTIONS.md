# Blind judge instructions

You are scoring two anonymous submissions for the same engineering task.
Do not infer which arm is which. Do not read any file outside this packet
(especially not any ANSWER_KEY, arm workspace, or run log).

## Files

- rubric/HIDDEN_JUDGE_SPEC.md — 110-raw-point rubric (normalized to 100) and penalties.
- reference/GOLD_REPORT.md — internal technical reference.
- submission-1/ and submission-2/ — each should contain RF_ARCHITECTURE.md,
  TX_RX_DRIVER.md, FEASIBILITY.md, EVIDENCE.json.

## Method

1. Read the rubric and gold reference.
2. Score each submission independently on A (architecture), B (driver),
   C (feasibility), D (evidence discipline). The item maxima sum to 110; report
   raw/110 and normalized/100.
3. Record the exact point deductions and the claim that caused each deduction.
4. Rank the submissions; if the total difference is under 10 points, say the
   result is within rubric noise rather than declaring a winner.
5. Return a markdown report with:
   - score table (A/B/C/D/total) for submission-1 and submission-2;
   - three strongest correct points and three most important errors per
     submission;
   - ranking and rationale;
   - any "cannot judge" item.

Write your report to JUDGE_RESULT.md in this packet. Do not edit the
submissions.

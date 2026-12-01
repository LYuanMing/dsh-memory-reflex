# Purpose-specific knowledge eligibility

| state | current | procedure | historical | definition |
|---|---|---|---|---|
| eligible_current | valid | valid | valid | valid |
| unknown_conditional | conditional | conditional | conditional | conditional |
| unknown_unflagged | conditional | conditional | conditional | conditional |
| superseded | invalid | invalid | historical | invalid |
| ineligible | invalid | invalid | invalid | invalid |
| risk_blocked | invalid | invalid | invalid | invalid |
| expired | invalid | invalid | historical | invalid |
| source_backed_current | conditional | valid | valid | valid |

Cases 32, correct 32, failures 0.
Unknown lifecycle is never returned as valid; historical facts are allowed only for historical questions; ineligible/risk-blocked facts are rejected for every purpose.

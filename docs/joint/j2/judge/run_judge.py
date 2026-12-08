#!/usr/bin/env python3
"""Independent J2 task judge. Runs hidden unittest files against a solution."""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
TASKS = {
    "T3": {
        "test": "t3_hidden_test",
        "module": "dao",
        "expected": [
            "test_submit_is_pending_until_ack",
            "test_status_zero_registers",
            "test_status_one_requests_alternate_parent",
            "test_status_126_requests_alternate_parent",
            "test_status_127_rejects",
            "test_status_255_rejects",
            "test_sequence_mismatch_does_not_transition",
            "test_duplicate_ack_is_idempotent",
            "test_duplicate_ack_with_different_status_keeps_first_state",
            "test_invalid_status_is_rejected",
        ],
    },
    "T3-R1": {
        "test": "t3r1_hidden_test",
        "module": "dao",
        "expected": [
            "test_submit_contract",
            "test_status_zero_registers",
            "test_status_one_alternate",
            "test_status_126_alternate",
            "test_status_127_rejected",
            "test_status_255_rejected",
            "test_sequence_mismatch",
            "test_duplicate_same_status",
            "test_duplicate_different_status_keeps_first",
            "test_unknown_route_and_invalid_status",
        ],
    },
    "T6": {
        "test": "t6_hidden_test",
        "module": "slug",
        "expected": [
            "test_lowercases_and_collapses_spaces",
            "test_collapses_existing_hyphens",
            "test_removes_punctuation",
            "test_keeps_digits",
            "test_empty_input",
            "test_rejects_non_string",
        ],
    },
}
CHECK_RE = re.compile(r"^(test_[A-Za-z0-9_]+) \([^)]*\) \.\.\. (ok|FAIL|ERROR|skipped)")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--task", required=True, choices=sorted(TASKS))
    parser.add_argument("--solution", required=True)
    args = parser.parse_args()
    solution = Path(args.solution).resolve()
    task = TASKS[args.task]
    if not (solution / (task["module"] + ".py")).exists():
        print(json.dumps({"task": args.task, "pass": False, "reason": "solution module missing"}, ensure_ascii=False))
        return 2
    with tempfile.TemporaryDirectory(prefix="j2-judge-") as tmp:
        work = Path(tmp) / "solution"
        shutil.copytree(solution, work)
        env = os.environ.copy()
        env["PYTHONPATH"] = os.pathsep.join([str(work), str(ROOT / "hidden")])
        env["PYTHONDONTWRITEBYTECODE"] = "1"
        proc = subprocess.run(
            [sys.executable, "-m", "unittest", "-v", task["test"]],
            cwd=tmp, env=env, capture_output=True, text=True, timeout=60,
        )
        output = (proc.stdout + "\n" + proc.stderr).strip()
        checks = []
        for line in output.splitlines():
            match = CHECK_RE.match(line.strip())
            if match:
                checks.append({"name": match.group(1), "status": match.group(2)})
        observed = [c["name"] for c in checks]
        expected = task["expected"]
        skipped = sum(1 for c in checks if c["status"] == "skipped")
        passed = (
            proc.returncode == 0
            and sorted(observed) == sorted(expected)
            and not skipped
            and all(c["status"] == "ok" for c in checks)
            and len(checks) == len(expected)
        )
        result = {
            "schema": "j2-task-judge-v1",
            "task": args.task,
            "pass": passed,
            "returncode": proc.returncode,
            "checks": checks,
            "checksExpected": expected,
            "checksObserved": observed,
            "identityMatch": sorted(observed) == sorted(expected),
            "checksPassed": sum(1 for c in checks if c["status"] == "ok"),
            "checksFailed": sum(1 for c in checks if c["status"] in ("FAIL", "ERROR")),
            "checksSkipped": skipped,
            "outputTail": "\n".join(output.splitlines()[-20:]),
        }
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
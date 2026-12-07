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
    "T3": {"test": "t3_hidden_test", "module": "dao"},
    "T6": {"test": "t6_hidden_test", "module": "slug"},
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
        passed = proc.returncode == 0 and bool(checks) and all(c["status"] in ("ok", "skipped") for c in checks)
        result = {
            "schema": "j2-task-judge-v1",
            "task": args.task,
            "pass": passed,
            "returncode": proc.returncode,
            "checks": checks,
            "checksPassed": sum(1 for c in checks if c["status"] == "ok"),
            "checksFailed": sum(1 for c in checks if c["status"] in ("FAIL", "ERROR")),
            "outputTail": "\n".join(output.splitlines()[-20:]),
        }
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit(main())

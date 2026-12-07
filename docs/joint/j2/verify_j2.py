#!/usr/bin/env python3
"""Deterministic J2 package verification. No model or network calls."""
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    checks = []
    manifest = json.loads((ROOT / "frozen_corpus/manifest.json").read_text(encoding="utf-8"))
    for entry in manifest["files"]:
        path = ROOT / "frozen_corpus" / entry["path"]
        actual = sha(path)
        checks.append({
            "name": "corpus:" + entry["path"],
            "pass": actual == entry["sha256"] and path.stat().st_size == entry["bytes"],
            "expected": entry["sha256"],
            "actual": actual,
        })
    preflight = json.loads((ROOT / "J2_PREFLIGHT.json").read_text(encoding="utf-8"))
    for task in ("T3", "T6"):
        item = preflight["tasks"][task]
        checks.append({"name": task + ":seed_fails", "pass": item["seedPass"] is False})
        checks.append({"name": task + ":reference_passes", "pass": item["referencePass"] is True})
    checks.append({"name": "semantic_index_is_not_claimed", "pass": preflight["frozenCorpus"]["lexicalIndexIsSemantic"] is False})
    budget_log = (ROOT / "evidence/J2_BUDGET_SELFTEST.txt").read_text(encoding="utf-8")
    checks.append({"name": "budget_selftest", "pass": "J2_BUDGET_SELFTEST_PASS" in budget_log})
    c = json.loads((ROOT / "C_BASELINE.json").read_text(encoding="utf-8"))
    checks.append({"name": "c_baseline_tests", "pass": c["tests"]["fail"] == 0 and c["tests"]["total"] == 605})
    checks.append({"name": "c_baseline_is_pre_p0", "pass": c["commit"].startswith("2ad8d3e")})
    result = {
        "schema": "j2-verify-v1",
        "checks": checks,
        "pass": all(item["pass"] for item in checks),
        "passed": sum(1 for item in checks if item["pass"]),
        "total": len(checks),
        "modelCalls": 0,
    }
    (ROOT / "J2_VERIFY.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["pass"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

# -*- coding: utf-8 -*-
"""Isolated risk-revocation probe.

Builds two conflicting owned assertions (vlm.max_concurrent=2 and =4) in the
non-production topic-verify user space, then resolves the conflict through the
real Executor by superseding alpha F001 with beta F001.  The caller rebuilds
the registry and KSC snapshot from the same directory and checks that the
confirmed unresoled-conflict risk disappears.

Never touches production memories, OpenViking, or the network.
"""
from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from memory_ops import sources  # noqa: E402
from memory_ops.consolidator import make_proposal  # noqa: E402
from memory_ops.executor import Executor, FileBackend  # noqa: E402
from memory_ops.fact_registry import FactRegistry  # noqa: E402
from memory_ops.proposal_validator import ProposalValidator  # noqa: E402

ALPHA = """# Alpha

Schema-Version: topic-v1
Project: ovtest

## 观察与证据

- F001 [观察；用户报告，未独立核验] vlm.max_concurrent=2
"""

BETA = """# Beta

Schema-Version: topic-v1
Project: ovtest
Related: ovtest/alpha

## 观察与证据

- F001 [观察；用户报告，未独立核验] vlm.max_concurrent=4
"""

PREFIX = "viking://user/topic-verify/memories"


def build_env(base: Path):
    cfg = {
        "paths": {"state_dir": str(base / "state"), "reports_dir": str(base / "reports")},
        "openviking": {"user_space": "topic-verify"},
        "execution": {"enabled": True, "isolated_only": True, "lock_timeout_seconds": 10, "stale_lock_seconds": 60},
        "consolidation": {"max_llm_pairs": 0, "near_pair_max": 300},
        "correction": {"max_llm_calls": 0, "migration_jaccard": 0.75},
    }
    store = sources.MemoryStore(str(base / "memories"), "topic-verify")
    registry = FactRegistry(str(base / "state" / "registry.json"))
    registry.build(store)
    backend = FileBackend(str(base / "memories"), PREFIX)
    validator = ProposalValidator(store, registry, cfg)
    executor = Executor(cfg, backend, validator)
    return store, backend, executor


def doc(store, name):
    return next(d for d in store.docs if d["path"].endswith(name))


def fact(doc_obj, fact_id):
    return next(x for x in doc_obj["facts"] if x["fact_id"] == fact_id)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", required=True)
    args = parser.parse_args()
    base = Path(args.base).resolve()
    if base.exists():
        shutil.rmtree(base)
    topics = base / "memories" / "topics" / "ovtest"
    topics.mkdir(parents=True)
    (topics / "alpha.md").write_text(ALPHA, encoding="utf-8")
    (topics / "beta.md").write_text(BETA, encoding="utf-8")

    store, backend, executor = build_env(base)
    alpha = doc(store, "alpha.md")
    beta = doc(store, "beta.md")
    old = fact(alpha, "F001")
    new = fact(beta, "F001")
    evidence = [
        {"uri": alpha["uri"], "location": alpha["uri"] + "#F001", "quote": old["raw"], "sha256": alpha["sha256"]},
        {"uri": beta["uri"], "location": beta["uri"] + "#F001", "quote": new["raw"], "sha256": beta["sha256"]},
    ]
    proposal = make_proposal(
        "SUPERSEDE_FACT", alpha["uri"], alpha["sha256"], evidence,
        {"old_fact": "F001", "replacement_uri": beta["uri"], "replacement_fact": "F001"},
        "r47 risk revocation probe", 0.9, "high", requires_review=True,
    )
    out = executor.execute(proposal)
    report = {
        "ok": out.get("status") == "completed",
        "status": out.get("status"),
        "tx_id": out.get("tx_id"),
        "old_uri": alpha["uri"],
        "new_uri": beta["uri"],
        "texts": {"alpha.md": backend.read(alpha["uri"]), "beta.md": backend.read(beta["uri"])}
    }
    print(json.dumps(report, ensure_ascii=False))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

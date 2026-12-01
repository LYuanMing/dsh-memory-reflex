# -*- coding: utf-8 -*-
"""Isolated evolution probe: execute consolidation/correction operations through
the Phase 5.5 Executor and print one JSON report.

Never touches production memories, OpenViking, or network. The caller supplies
an empty base directory under the repository _work tree.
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

from memory_ops import common, sources  # noqa: E402
from memory_ops.consolidator import make_proposal  # noqa: E402
from memory_ops.executor import Executor, FileBackend  # noqa: E402
from memory_ops.fact_registry import FactRegistry  # noqa: E402
from memory_ops.proposal_validator import ProposalValidator  # noqa: E402

ALPHA = """# Alpha

Schema-Version: topic-v1
Project: ovtest

## 观察与证据

- F001 [观察；用户报告，未独立核验] 控制周期为 137 ms。
- F002 [观察；用户报告，未独立核验] 控制周期为 137 ms。
- F003 [结论；未独立核验] 队列长度为 32。
"""

BETA = """# Beta

Schema-Version: topic-v1
Project: ovtest
Related: ovtest/alpha

## 观察与证据

- F001 [观察；用户报告，未独立核验] 控制周期为 137 ms。
- F002 [观察；用户报告，未独立核验] 控制周期为 200 ms。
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


def evidence(doc_obj, *fact_ids):
    return [
        {"uri": doc_obj["uri"], "location": doc_obj["uri"] + "#" + fid,
         "quote": fact(doc_obj, fid)["raw"], "sha256": doc_obj["sha256"]}
        for fid in fact_ids
    ]


def fact_count(backend, uri):
    return len(common.parse_facts(backend.read(uri)))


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

    operations = []

    def run(name, op, target, change, evidence_list):
        store, backend, executor = build_env(base)
        d = doc(store, target)
        before = fact_count(backend, d["uri"])
        proposal = make_proposal(op, d["uri"], d["sha256"], evidence_list, change,
                                 "isolated propagation probe", 0.9, "high", requires_review=True)
        out = executor.execute(proposal)
        after = fact_count(backend, d["uri"])
        operations.append({
            "name": name,
            "operation": op,
            "status": out.get("status"),
            "tx_id": out.get("tx_id"),
            "target_uri": d["uri"],
            "pre_sha256": d["sha256"],
            "fact_count_before": before,
            "fact_count_after": after,
            "text": backend.read(d["uri"]),
        })
        return proposal, out

    store, backend, executor = build_env(base)
    alpha = doc(store, "alpha.md")
    beta = doc(store, "beta.md")
    run("same-topic dedup", "DEDUP_FACT", "alpha.md",
        {"scope": "same_topic", "keep_fact": "F001", "remove_facts": ["F002"]},
        evidence(alpha, "F001", "F002"))
    run("cross-topic dedup", "CROSS_TOPIC_DEDUP", "beta.md",
        {"scope": "cross_topic", "canonical_uri": alpha["uri"], "canonical_fact": "F001",
         "duplicate_uri": beta["uri"], "duplicate_fact": "F001"},
        evidence(alpha, "F001") + evidence(beta, "F001"))
    proposal3, _ = run("same-subject supersede", "SUPERSEDE_FACT", "alpha.md",
                       {"old_fact": "F001", "replacement_uri": beta["uri"], "replacement_fact": "F002"},
                       evidence(alpha, "F001"))

    # Reusing a proposal whose target SHA is now stale must not be applied.
    store, backend, executor = build_env(base)
    stale = executor.execute(proposal3)
    final = {name: backend.read(doc(store, name)["uri"]) for name in ("alpha.md", "beta.md")}
    report = {
        "ok": True,
        "fact_count_before": operations[0]["fact_count_before"] if operations else 0,
        "operations": operations,
        "stale_reuse_status": stale.get("status"),
        "final_texts": final,
    }
    print(json.dumps(report, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

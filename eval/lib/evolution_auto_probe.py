# -*- coding: utf-8 -*-
"""Automatically consolidate an isolated fixture and report the proposals.

No network, no LLM, no production writes. The consolidator runs with
max_llm_pairs=0 so only exact/near deterministic rules are exercised.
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
from memory_ops.consolidator import Consolidator  # noqa: E402
from memory_ops.executor import Executor, FileBackend  # noqa: E402
from memory_ops.fact_registry import FactRegistry  # noqa: E402
from memory_ops.proposal_validator import ProposalValidator  # noqa: E402
from memory_ops.semantic_judge import DeterministicJudge  # noqa: E402

ALPHA = """# Alpha 调度机制

Schema-Version: topic-v1
Project: ovtest
话题边界：测试用话题。状态：active。

## 观察与证据

- F001 [观察；用户报告，未独立核验] 控制周期为 137 ms。
- F002 [观察；用户报告，未独立核验] 控制周期为 137 ms。
- F003 [观察；用户报告，未独立核验] 温度 25°C 时唤醒耗时 460 µs。
- F004 [观察；用户报告，未独立核验] 队列长度为 32。
"""

BETA = """# Beta 时钟同步

Schema-Version: topic-v1
Project: ovtest
Related: ovtest/alpha

## 观察与证据

- F001 [观察；用户报告，未独立核验] 控制周期为 137 ms。
- F002 [观察；用户报告，未独立核验] 温度 -20°C 时唤醒耗时 980 µs。
- F003 [观察；用户报告，未独立核验] 队列长度为 32。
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
    return cfg, store, registry, backend, validator, executor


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

    cfg, store, registry, backend, validator, executor = build_env(base)
    before = {name: backend.read(next(d["uri"] for d in store.docs if d["path"].endswith(name)))
              for name in ("alpha.md", "beta.md")}
    before_counts = {name: len(common.parse_facts(text)) for name, text in before.items()}

    rounds = []
    all_executed = []
    for round_index in range(1, 6):
        cfg, store, registry, backend, validator, executor = build_env(base)
        out = Consolidator(cfg, store, registry, DeterministicJudge(cfg)).run()
        proposals = out.get("proposals", [])
        if not proposals:
            rounds.append({"round": round_index, "proposals": 0, "executed": [], "stop": "no_proposals"})
            break
        executed = []
        for p in proposals:
            op = p.get("operation")
            validation = validator.validate(p)
            status = "not_executed_manual_review"
            result = None
            if op in ("DEDUP_FACT", "CROSS_TOPIC_DEDUP", "SUPERSEDE_FACT"):
                result = executor.execute(p)
                status = result.get("status")
            row = {
                "round": round_index,
                "operation": op,
                "target_uri": p.get("target_uri"),
                "proposed_change": p.get("proposed_change"),
                "confidence": p.get("confidence"),
                "validation_valid": validation.get("valid"),
                "status": status,
                "tx_id": result.get("tx_id") if result else None,
            }
            executed.append(row)
            all_executed.append(row)
        rounds.append({"round": round_index, "proposals": len(proposals), "executed": executed,
                       "stop": "executed" if any(x["status"] == "completed" for x in executed) else "no_progress"})
        if not any(x["status"] == "completed" for x in executed):
            break

    cfg2, store2, registry2, backend2, validator2, executor2 = build_env(base)
    after = {name: backend2.read(next(d["uri"] for d in store2.docs if d["path"].endswith(name)))
             for name in ("alpha.md", "beta.md")}
    after_counts = {name: len(common.parse_facts(text)) for name, text in after.items()}
    report = {
        "ok": True,
        "rounds": rounds,
        "proposal_count": len(all_executed),
        "proposal_operations": sorted({x["operation"] for x in all_executed}),
        "executed": all_executed,
        "fact_count_before": before_counts,
        "fact_count_after": after_counts,
        "final_texts": after,
    }
    print(json.dumps(report, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

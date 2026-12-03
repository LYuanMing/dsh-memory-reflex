# -*- coding: utf-8 -*-
"""Isolated probe: can Memory Ops automatically correct a generic stale fact?

Builds a two-topic fixture under topic-verify, asks the Auditor to find a
newer contradiction, runs the Corrector twice:
  1. with the Auditor's own generic proposal;
  2. with an audited single/composite classification injected.
It never writes production memory and never executes a proposal.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import time
from pathlib import Path

from memory_ops import sources
from memory_ops.audit import Auditor
from memory_ops.corrector import Corrector
from memory_ops.fact_registry import FactRegistry
from memory_ops.semantic_judge import DeterministicJudge


OLD = "测试条件：温度 25°C；Ollama 服务端 timeout 为 900 s。"
NEW = "测试条件：温度 25°C；Ollama 服务端 timeout 为 300 s。"


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default="D:/OpenVikingData/_work/e8-correction-boundary")
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    base = Path(args.root)
    if base.exists():
        shutil.rmtree(base)
    topics = base / "memories" / "topics" / "ovtest"
    topics.mkdir(parents=True)
    for name in ("sessions", "state", "reports"):
        (base / name).mkdir()
    alpha = topics / "alpha.md"
    beta = topics / "beta.md"
    alpha.write_text(
        "# Alpha 配置\n\nSchema-Version: topic-v1\nProject: ovtest\n\n## 观察与证据\n\n"
        "- F001 [观察；用户报告，未独立核验] " + OLD + "\n",
        encoding="utf-8",
    )
    time.sleep(0.2)
    beta.write_text(
        "# Beta 配置\n\nSchema-Version: topic-v1\nProject: ovtest\n\n## 观察与证据\n\n"
        "- F001 [观察；用户报告，未独立核验] " + NEW + "\n",
        encoding="utf-8",
    )
    before = {p.name: sha(p) for p in (alpha, beta)}
    cfg = {
        "paths": {
            "memories_root": str(base / "memories"),
            "sessions_root": str(base / "sessions"),
            "state_dir": str(base / "state"),
            "reports_dir": str(base / "reports"),
        },
        "openviking": {"user_space": "topic-verify"},
        "audit": {"stale_min_age_seconds": 0},
        "correction": {"max_llm_calls": 0},
        "execution": {"enabled": True, "isolated_only": True},
    }
    auditor = Auditor(cfg)
    auditor.check_conflicts()
    findings = [f for f in auditor.findings if f.get("type") == "STALE_FACT"]
    finding = findings[0] if findings else None

    store = sources.MemoryStore(str(base / "memories"), "topic-verify")
    registry = FactRegistry(str(base / "state" / "registry.json"))
    registry.build(store)
    generic_corrector = Corrector(cfg, store, registry, DeterministicJudge(cfg))
    generic = generic_corrector.run(json.loads(json.dumps(findings))) if findings else {"proposals": [], "decisions": []}

    forced = {"proposals": [], "decisions": []}
    if finding:
        copy = json.loads(json.dumps(finding))
        copy["proposal"]["proposed_change"]["partial_expected"] = True
        forced_corrector = Corrector(cfg, store, registry, DeterministicJudge(cfg))
        forced = forced_corrector.run([copy])

    after = {p.name: sha(p) for p in (alpha, beta)}
    payload = {
        "schema": "e8-correction-boundary-v1",
        "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "namespace": "viking://user/topic-verify/memories/topics/ovtest/",
        "oldFact": OLD,
        "newFact": NEW,
        "auditor": {
            "findings": len(findings),
            "finding": finding,
        },
        "correctorGeneric": {
            "proposals": generic.get("proposals") or [],
            "decisions": generic.get("decisions") or [],
        },
        "correctorForcedClassification": {
            "proposals": forced.get("proposals") or [],
            "decisions": forced.get("decisions") or [],
        },
        "filesUnchanged": before == after,
        "before": before,
        "after": after,
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({
        "findings": len(findings),
        "genericProposals": [p.get("operation") for p in generic.get("proposals") or []],
        "genericDecisions": generic.get("decisions") or [],
        "forcedProposals": [p.get("operation") for p in forced.get("proposals") or []],
        "forcedDecisions": forced.get("decisions") or [],
        "filesUnchanged": before == after,
    }, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

# -*- coding: utf-8 -*-
"""Phase 5.8.5 event-driven maintenance worker (isolated environments only).

Design reference: memory_ops/EVENT_DRIVEN_MAINTENANCE_DESIGN.md.

This module is the offline, isolated half of the Phase 5.7.6 event design.
It watches SessionCommit archive directories (read-only), registers one event
per task_id + memory_diff.json SHA256 in a persistent SQLite queue, leases
events to one worker, scopes analysis to the changed Topic files plus locally
related Topics, runs the existing proposal pipeline (Consolidator / Corrector /
ProposalValidator) and executes only a small allow-list of operations through
the existing transactional Executor.

Hard safety boundaries kept by this module (Phase 5.8.5):
- production memory store, production OpenViking user (admin), the production
  state directory and any production backend are refused;
- the worker never creates a session / commit and never calls a session API;
- writes carry a maintenance ledger entry (tx_id / event_id / post SHA), so the
  worker recognises and skips its own generated content, and the event scan
  also recognises explicit source=memory-ops diff markers;
- every executed write goes through the Phase 5.5 Executor (snapshot +
  append-only transaction log + target SHA precondition + post-write read-back
  + rollback on failure);
- no new proposal type is introduced and no existing memory_ops module is
  modified. Operations the existing Executor classifies as
  MANUAL_REVIEW_OPERATIONS (MERGE_TOPICS / LINK_TOPICS / FLAG_CONFLICT / ...)
  stay manual in this phase even where the design calls them "allowed in
  isolated mode"; see REPORT.md (section "gaps").
"""
from __future__ import annotations

import argparse
import copy
import datetime as _dt
import json
import os
import platform
import re
import shutil
import sqlite3
import tempfile
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from . import common, registry_sync, sources
from .consolidator import ALLOWED_OPERATIONS, FORBIDDEN_OPERATIONS, Consolidator
from .corrector import Corrector, split_claims
from .executor import Executor, FileBackend
from .fact_view import build_scoped_view
from .proposal_validator import ProposalValidator
from .rollback import RollbackManager
from .semantic_judge import DeterministicJudge
from .ksc import authority_gate

PHASE = "5.8.5"
WORKER_VERSION = 1
QUEUE_SCHEMA_VERSION = 1

DEFAULT_STATE_DIR = "D:/OpenVikingData/_work/p58-worker/state"
DEFAULT_PRODUCTION_ROOT = "D:/OpenVikingData/viking/default/user/admin"
DEFAULT_PRODUCTION_STATE_DIR = "D:/OpenVikingData/memory_ops/state"

#: Operations this module may execute automatically in isolated mode.  Cross-topic
#: link, duplicate-title merge and every FLAG/manual operation are deliberately
#: excluded: the existing Phase 5.5 Executor classifies them as manual review and
#: Phase 5.8.5 keeps that boundary.  This is the intersection of the task's
#: isolated allow-list with Executor.SUPPORTED_OPERATIONS.
AUTO_OPERATIONS: Tuple[str, ...] = ("ADD_EVIDENCE", "DEDUP_FACT", "PARTIAL_SUPERSEDE", "RESTORE_FACT")
OPERATION_PRIORITY = {"ADD_EVIDENCE": 0, "DEDUP_FACT": 1, "RESTORE_FACT": 2, "PARTIAL_SUPERSEDE": 3}

TERMINAL_EVENT_STATUSES = {
    "done", "done_no_actions", "empty_diff_observed", "no_topic_changes",
    "skipped_self_generated", "failed", "dead", "refused",
}
FAILED_EVENT_STATUSES = {"failed", "dead"}

#: Marker values that identify a maintenance-originated diff when the service
#: keeps the worker's provenance tags.  Only marker *fields* are inspected,
#: never the after/before body text, so a Topic that merely mentions
#: "memory-ops" can never be misclassified as self-generated.
SELF_TRIGGER_MARKER_VALUES = (
    "memory-ops", "memory_ops", "memoryops",
    "openviking-memory-ops", "memory-evolution-engine",
)
MARKER_FIELD_NAMES = {
    "source", "generated_by", "writer", "producer", "origin", "created_by",
    "maintenance", "telemetry", "tags", "trace", "event_source", "metadata",
}
SELF_TRIGGER_TRACE_RE = re.compile(r"^(tx-|evo-|p58-|memory-ops|maintenance)", re.IGNORECASE)


class WorkerError(RuntimeError):
    """Base error for the Phase 5.8.5 worker."""


class WorkerIsolationError(WorkerError):
    """Raised when the worker is pointed at production state / backend."""


class EmergencyStopError(WorkerError):
    """Raised when the EMERGENCY_STOP flag is present."""


class BudgetYield(WorkerError):
    """Raised to give the current event back to the queue because a per-run
    budget (writes / target reanalysis) is exhausted."""


class StaleTargetError(WorkerError):
    """Raised when the executor refuses a proposal because the target SHA256
    changed between analysis and write; the event is reanalyzed once."""


class EventProcessingError(WorkerError):
    """Raised when one event cannot be completed; the queue retries it."""


def _iso(dt: Optional[Any] = None) -> str:
    return common.iso(dt if dt is not None else common.now_utc()) or ""


def _add_seconds(dt: Any, seconds: float) -> str:
    return common.iso(dt + _dt.timedelta(seconds=float(seconds))) or ""


def _path_norm(value: Any) -> str:
    return str(value or "").replace("\\", "/").rstrip("/").lower()


def _under_any(path: Path, roots: Iterable[str]) -> bool:
    target = _path_norm(path.resolve())
    for root in roots:
        if not root:
            continue
        resolved = Path(root).resolve()
        hit = _path_norm(resolved)
        if target == hit or target.startswith(hit + "/"):
            return True
    return False


def _canonical(value: Any) -> str:
    return os.path.normcase(os.path.realpath(os.path.abspath(str(value))))


def _same_or_under(path: str, root: str) -> bool:
    try:
        return os.path.commonpath([path, root]) == root
    except ValueError:
        return False


def _truncate(value: Any, limit: int = 600) -> str:
    text = str(value if value is not None else "")
    return text if len(text) <= limit else text[:limit] + "...[truncated]"


def _count_by(items: Iterable[Dict[str, Any]], key: str) -> Dict[str, int]:
    out: Dict[str, int] = {}
    for item in items:
        value = str(item.get(key) or "unknown")
        out[value] = out.get(value, 0) + 1
    return out


def compute_event_id(task_id: str, diff_sha256: str) -> str:
    """Event identity = task_id + ':' + memory_diff SHA256."""
    tid = str(task_id or "").strip()
    sha = str(diff_sha256 or "").strip()
    if not sha:
        raise ValueError("diff_sha256 is required for event identity")
    if not tid:
        raise ValueError("task_id is required for event identity")
    return tid + ":" + sha


def topic_after_shas(diff: Dict[str, Any]) -> List[Tuple[str, str]]:
    """(topic_uri, sha256(full after text)) for every topic add/update."""
    out: List[Tuple[str, str]] = []
    ops = (diff or {}).get("operations") or {}
    for kind in ("updates", "adds"):
        for item in ops.get(kind) or []:
            if item.get("memory_type") != "topics":
                continue
            after = item.get("after")
            uri = item.get("uri")
            if isinstance(after, str) and uri:
                out.append((str(uri), common.sha256_text(after)))
    return out


def _scan_marker_values(value: Any, path: str, depth: int, found: List[str]) -> None:
    if depth > 3:
        return
    if isinstance(value, str):
        low = value.lower()
        for marker in SELF_TRIGGER_MARKER_VALUES:
            if marker in low:
                found.append(path + "=" + _truncate(value, 120))
                return
    elif isinstance(value, dict):
        for key, item in value.items():
            _scan_marker_values(item, path + "/" + str(key), depth + 1, found)
    elif isinstance(value, list):
        for index, item in enumerate(value[:20]):
            _scan_marker_values(item, path + "[%d]" % index, depth + 1, found)


def detect_self_generated_markers(diff: Dict[str, Any]) -> List[str]:
    """Return marker strings proving a diff was produced by this worker.

    Only dedicated provenance fields are inspected; Topic body text
    (after / before / deleted_content) is never treated as a marker.
    """
    found: List[str] = []
    if not isinstance(diff, dict):
        return found
    for key, item in diff.items():
        key_low = str(key).lower()
        if key_low in ("after", "before", "deleted_content"):
            continue
        if key_low in MARKER_FIELD_NAMES:
            _scan_marker_values(item, "$/" + str(key), 0, found)
    ops = diff.get("operations") or {}
    if isinstance(ops, dict):
        for kind in ("adds", "updates", "deletes"):
            for index, op in enumerate(ops.get(kind) or []):
                if not isinstance(op, dict):
                    continue
                for op_key, op_value in op.items():
                    if str(op_key).lower() in MARKER_FIELD_NAMES:
                        _scan_marker_values(
                            op_value, "$/operations/%s[%d]/%s" % (kind, index, op_key), 0, found)
    trace_id = diff.get("trace_id")
    if isinstance(trace_id, str) and SELF_TRIGGER_TRACE_RE.match(trace_id.strip()):
        found.append("trace_id=" + _truncate(trace_id, 120))
    deduped: List[str] = []
    for item in found:
        if item not in deduped:
            deduped.append(item)
    return deduped[:10]


def changed_topic_operations(diff: Dict[str, Any]) -> Dict[str, Any]:
    """Topic-only view of one memory_diff (non-topic operations are counted only)."""
    ops = (diff or {}).get("operations") or {}
    updates = [item for item in (ops.get("updates") or []) if item.get("memory_type") == "topics"]
    adds = [item for item in (ops.get("adds") or []) if item.get("memory_type") == "topics"]
    deletes = [item for item in (ops.get("deletes") or []) if item.get("memory_type") == "topics"]
    changed_uris: List[str] = []
    for item in updates + adds:
        uri = item.get("uri")
        if uri and uri not in changed_uris:
            changed_uris.append(str(uri))
    skipped_other_type = sum(
        1 for kind in ("adds", "updates", "deletes")
        for item in (ops.get(kind) or [])
        if item.get("memory_type") != "topics"
    )
    return {
        "changed_uris": changed_uris,
        "updates": updates,
        "adds": adds,
        "delete_evidence": deletes,
        "skipped_other_type": skipped_other_type,
        "skipped_operations": len((diff or {}).get("skipped_operations") or []),
        "counts": {
            "adds": len(ops.get("adds") or []),
            "updates": len(ops.get("updates") or []),
            "deletes": len(ops.get("deletes") or []),
            "topic_adds": len(adds),
            "topic_updates": len(updates),
            "topic_deletes": len(deletes),
        },
    }


@dataclass
class WorkerConfig:
    """Validated configuration for one isolated worker instance.

    from_dict() accepts the memory_ops-style config object plus a nested
    "worker" section.  state_dir intentionally does NOT default to
    cfg["paths"]["state_dir"] because that path is the production memory_ops
    state directory.
    """

    mode: str = "isolated"
    sessions_root: str = ""
    memories_root: str = ""
    user_space: str = "admin"
    uri_prefix: str = "viking://user/admin/memories"
    state_dir: str = DEFAULT_STATE_DIR
    isolation_boundary: str = ""
    db_path: Optional[str] = None
    owner: str = ""

    lease_seconds: float = 120.0
    max_attempts: int = 5
    backoff_base_seconds: float = 5.0
    backoff_max_seconds: float = 300.0

    max_events_per_run: int = 20
    max_writes_per_run: int = 10
    max_llm_calls: int = 20
    max_tokens: int = 60000
    max_runtime_seconds: Optional[float] = 120.0
    max_consecutive_failures: int = 5
    breaker_cooldown_seconds: float = 300.0
    max_local_topics: int = 40
    max_proposals_per_event: int = 40
    max_reanalysis: int = 1
    max_scan_archives: int = 5000
    min_auto_confidence: float = 0.5
    local_pair_jaccard: float = 0.5
    ledger_window_seconds: float = 86400.0
    keep_scoped: bool = False
    use_llm: bool = False
    allow_api_backend: bool = False
    # Test-fixture only: FileBackend has conditional_write=false and cannot
    # produce an authoritative receipt.  The default is fail-closed; unit
    # fixtures may opt in explicitly and the run records fixture_only=true.
    fixture_allow_unreceipted: bool = False
    auto_publish: bool = False
    publish_index: str = ""
    publish_root: str = ""
    isolated_user_prefixes: Tuple[str, ...] = (
        "topic-verify", "p53-", "p54-", "p57-", "p58-", "ovtest-")

    emergency_stop_paths: List[str] = field(default_factory=list)
    production_roots: List[str] = field(default_factory=lambda: [DEFAULT_PRODUCTION_ROOT])
    production_state_roots: List[str] = field(
        default_factory=lambda: [DEFAULT_PRODUCTION_STATE_DIR])
    allowed_auto_operations: Tuple[str, ...] = AUTO_OPERATIONS
    raw_cfg: Dict[str, Any] = field(default_factory=dict)

    @classmethod
    def from_dict(cls, cfg: Optional[Dict[str, Any]] = None,
                  overrides: Optional[Dict[str, Any]] = None) -> "WorkerConfig":
        cfg = dict(cfg or {})
        worker = dict(cfg.get("worker") or {})
        if overrides:
            worker.update({k: v for k, v in overrides.items() if v is not None})
        paths = cfg.get("paths") or {}
        openviking = cfg.get("openviking") or {}

        def pick(key: str, default: Any) -> Any:
            return worker[key] if key in worker else default

        out = cls()
        out.raw_cfg = copy.deepcopy(cfg)
        out.mode = str(pick("mode", "isolated"))
        out.sessions_root = str(pick("sessions_root", paths.get("sessions_root") or ""))
        out.memories_root = str(pick("memories_root", paths.get("memories_root") or ""))
        out.user_space = str(pick("user_space", openviking.get("user_space") or "admin"))
        uri_prefix = str(pick("uri_prefix", "viking://user/%s/memories" % out.user_space))
        out.uri_prefix = uri_prefix.rstrip("/")
        out.state_dir = str(pick("state_dir", DEFAULT_STATE_DIR))
        out.isolation_boundary = str(pick("isolation_boundary", "") or "")
        db_path = pick("db_path", "")
        out.db_path = str(db_path) if db_path else None
        out.owner = str(pick("owner", ""))

        def num(key: str, default: Any, cast: Any = float) -> Any:
            value = pick(key, default)
            try:
                return cast(value)
            except (TypeError, ValueError):
                return default

        out.lease_seconds = num("lease_seconds", 120.0)
        out.max_attempts = num("max_attempts", 5, int)
        out.backoff_base_seconds = num("backoff_base_seconds", 5.0)
        out.backoff_max_seconds = num("backoff_max_seconds", 300.0)
        out.max_events_per_run = num("max_events_per_run", 20, int)
        out.max_writes_per_run = num("max_writes_per_run", 10, int)
        out.max_llm_calls = num("max_llm_calls", 20, int)
        out.max_tokens = num("max_tokens", 60000, int)
        runtime = pick("max_runtime_seconds", 120.0)
        out.max_runtime_seconds = None if runtime is None else num("max_runtime_seconds", 120.0)
        out.max_consecutive_failures = num("max_consecutive_failures", 5, int)
        out.breaker_cooldown_seconds = num("breaker_cooldown_seconds", 300.0)
        out.max_local_topics = num("max_local_topics", 40, int)
        out.max_proposals_per_event = num("max_proposals_per_event", 40, int)
        out.max_reanalysis = num("max_reanalysis", 1, int)
        out.max_scan_archives = num("max_scan_archives", 5000, int)
        out.min_auto_confidence = num("min_auto_confidence", 0.5)
        out.local_pair_jaccard = num("local_pair_jaccard", 0.5)
        out.ledger_window_seconds = num("ledger_window_seconds", 86400.0)
        out.keep_scoped = bool(pick("keep_scoped", False))
        out.use_llm = bool(pick("use_llm", False))
        out.allow_api_backend = bool(pick("allow_api_backend", False))
        out.fixture_allow_unreceipted = bool(pick("fixture_allow_unreceipted", False))
        out.auto_publish = bool(pick("auto_publish", False))
        out.publish_index = str(pick("publish_index", ""))
        out.publish_root = str(pick("publish_root", ""))
        prefixes = pick("isolated_user_prefixes", None)
        if prefixes:
            out.isolated_user_prefixes = tuple(str(x) for x in prefixes)
        stops = pick("emergency_stop_paths", None)
        out.emergency_stop_paths = [str(x) for x in (stops or [])]
        prod_roots = pick("production_roots", None)
        if prod_roots:
            out.production_roots = [str(x) for x in prod_roots]
        prod_state = pick("production_state_roots", None)
        if prod_state:
            out.production_state_roots = [str(x) for x in prod_state]
        auto_ops = pick("allowed_auto_operations", None)
        if auto_ops:
            out.allowed_auto_operations = tuple(str(x) for x in auto_ops)
        return out

    @property
    def state_path(self) -> Path:
        return Path(self.state_dir).resolve()

    @property
    def queue_db_path(self) -> Path:
        if self.db_path:
            return Path(self.db_path).resolve()
        return self.state_path / "p58-worker.sqlite3"

    @property
    def work_root(self) -> Path:
        return self.state_path / "scoped"

    @property
    def runs_dir(self) -> Path:
        return self.state_path / "runs"

    @property
    def executor_state_dir(self) -> Path:
        return self.state_path / "executor"

    def emergency_stop_hits(self) -> List[str]:
        paths = list(self.emergency_stop_paths)
        paths.append(str(self.state_path / "EMERGENCY_STOP"))
        # Read-only check of the production flag: Phase 5.8.5 never creates it.
        paths.append(str(Path(DEFAULT_PRODUCTION_STATE_DIR) / "EMERGENCY_STOP"))
        hits: List[str] = []
        for item in paths:
            if not item:
                continue
            try:
                if Path(item).exists():
                    hits.append(str(Path(item)))
            except OSError:
                continue
        return hits

    def validate_isolation(self) -> None:
        if str(self.mode).strip().lower() != "isolated":
            raise WorkerIsolationError(
                "Phase 5.8.5 worker only runs in mode='isolated'; refusing mode=%r. "
                "Production auto-write/correction is closed." % (self.mode,))
        if not self.state_dir:
            raise WorkerIsolationError("state_dir is required")
        state = self.state_path
        if _under_any(state, self.production_state_roots):
            raise WorkerIsolationError(
                "state_dir %s is inside a production state directory %s; refusing"
                % (state, self.production_state_roots))
        if _under_any(state, self.production_roots):
            raise WorkerIsolationError(
                "state_dir %s is inside the production memory store; refusing" % (state,))
        if not self.isolation_boundary:
            raise WorkerIsolationError(
                "isolation_boundary is required: declare the workspace root that contains "
                "the isolated state and memory copy")
        boundary = Path(self.isolation_boundary).resolve()
        if _under_any(boundary, self.production_roots):
            raise WorkerIsolationError(
                "isolation_boundary %s is inside the production memory store; refusing"
                % boundary)
        if not _same_or_under(_canonical(state), _canonical(boundary)):
            raise WorkerIsolationError(
                "state_dir %s is outside the declared isolation_boundary %s; refusing"
                % (state, boundary))
        if not str(self.uri_prefix).startswith("viking://"):
            raise WorkerIsolationError("uri_prefix must be a viking:// URI: %r" % (self.uri_prefix,))
        if str(self.uri_prefix).startswith("viking://user/admin/"):
            raise WorkerIsolationError(
                "uri_prefix points at the production admin user space; refusing")

    def assert_execution_ready(self) -> None:
        self.validate_isolation()
        if not self.memories_root:
            raise WorkerIsolationError("memories_root is required for execution")
        memroot = Path(self.memories_root).resolve()
        if not memroot.is_dir():
            raise WorkerIsolationError("memories_root does not exist: %s" % memroot)
        if _under_any(memroot, self.production_roots):
            raise WorkerIsolationError(
                "memories_root %s is the production memory store; execution must target an "
                "isolated copy" % memroot)
        boundary = Path(self.isolation_boundary).resolve()
        if not _same_or_under(_canonical(memroot), _canonical(boundary)):
            raise WorkerIsolationError(
                "memories_root %s is outside the declared isolation_boundary %s; refusing"
                % (memroot, boundary))
        sessions = Path(self.sessions_root).resolve()
        if not _same_or_under(_canonical(sessions), _canonical(boundary)):
            raise WorkerIsolationError(
                "sessions_root %s is outside the declared isolation_boundary %s; refusing"
                % (sessions, boundary))
        if not str(self.sessions_root or "").strip():
            raise WorkerIsolationError("sessions_root is required to scan commit events")
        if self.auto_publish:
            if not self.publish_index or not self.publish_root:
                raise WorkerIsolationError(
                    "auto_publish requires publish_index and publish_root")
            for label, value in (("publish_index", self.publish_index),
                                 ("publish_root", self.publish_root)):
                if not _same_or_under(_canonical(value), _canonical(boundary)):
                    raise WorkerIsolationError(
                        "%s %s is outside the declared isolation_boundary %s; refusing"
                        % (label, value, boundary))


def assert_isolated_backend(backend: Any, cfg: WorkerConfig) -> None:
    """Refuse production / unknown write backends (defense in depth)."""
    if backend is None:
        raise WorkerIsolationError("worker requires an isolated write backend")
    if bool(getattr(backend, "is_production", True)):
        raise WorkerIsolationError("refusing a backend that reports production")
    kind = str(getattr(backend, "kind", "") or "")
    if kind == "api":
        if not cfg.allow_api_backend:
            raise WorkerIsolationError("api write backend is disabled in Phase 5.8.5")
        user_id = str(getattr(backend, "user_id", "") or "")
        if user_id in ("", "admin"):
            raise WorkerIsolationError("refusing admin/empty api user")
        if not any(user_id.startswith(prefix) for prefix in cfg.isolated_user_prefixes):
            raise WorkerIsolationError("api user %r is not an isolated test user" % (user_id,))
        return
    if kind != "file":
        raise WorkerIsolationError("unsupported backend kind: %r" % (kind,))
    root = Path(getattr(backend, "root", "")).resolve()
    if _under_any(root, cfg.production_roots):
        raise WorkerIsolationError("backend root %s is inside the production store" % root)
    backend_boundary = getattr(backend, "isolation_boundary", None)
    if not backend_boundary:
        raise WorkerIsolationError(
            "file backend declares no isolation_boundary; refusing an unbounded write root")
    boundary = Path(cfg.isolation_boundary).resolve()
    if _canonical(backend_boundary) != _canonical(boundary):
        raise WorkerIsolationError(
            "backend isolation_boundary %s does not match worker boundary %s"
            % (backend_boundary, boundary))
    if not _same_or_under(_canonical(root), _canonical(boundary)):
        raise WorkerIsolationError("backend root %s is outside the isolation boundary" % root)


@dataclass
class Budget:
    """Per-run resource budget (events, writes, LLM calls, tokens, wall time)."""
    max_events: int = 20
    max_writes: int = 10
    max_llm_calls: int = 20
    max_tokens: int = 60000
    max_runtime_seconds: Optional[float] = 120.0
    started: float = field(default_factory=time.monotonic)
    events: int = 0
    writes: int = 0
    llm_calls: int = 0
    tokens: int = 0

    @classmethod
    def from_config(cls, cfg: WorkerConfig, started: Optional[float] = None) -> "Budget":
        return cls(max_events=int(cfg.max_events_per_run),
                   max_writes=int(cfg.max_writes_per_run),
                   max_llm_calls=int(cfg.max_llm_calls),
                   max_tokens=int(cfg.max_tokens),
                   max_runtime_seconds=cfg.max_runtime_seconds,
                   started=started if started is not None else time.monotonic())

    @property
    def elapsed(self) -> float:
        return time.monotonic() - self.started

    def runtime_exhausted(self) -> bool:
        if self.max_runtime_seconds is None:
            return False
        return self.elapsed > float(self.max_runtime_seconds)

    def can_process_event(self) -> bool:
        if self.max_events is not None and self.events >= max(0, int(self.max_events)):
            return False
        return not self.runtime_exhausted()

    def can_write(self) -> bool:
        return (not self.runtime_exhausted()) and self.writes < max(0, int(self.max_writes))

    def can_call_llm(self) -> bool:
        if self.runtime_exhausted():
            return False
        if self.llm_calls >= max(0, int(self.max_llm_calls)):
            return False
        if self.max_tokens is not None and int(self.max_tokens) > 0 \
                and self.tokens >= int(self.max_tokens):
            return False
        return True

    def spend_event(self) -> None:
        self.events += 1

    def spend_write(self) -> None:
        self.writes += 1

    def spend_llm(self, calls: int = 1, tokens: int = 0) -> None:
        self.llm_calls += int(calls)
        self.tokens += max(0, int(tokens))

    def summary(self) -> Dict[str, Any]:
        return {
            "events": self.events, "max_events": self.max_events,
            "writes": self.writes, "max_writes": self.max_writes,
            "llm_calls": self.llm_calls, "max_llm_calls": self.max_llm_calls,
            "tokens": self.tokens, "max_tokens": self.max_tokens,
            "elapsed_seconds": round(self.elapsed, 3),
            "max_runtime_seconds": self.max_runtime_seconds,
        }


class BudgetedJudge:
    """Semantic judge wrapper that enforces the per-run LLM/token budget.

    When the budget is exhausted the deterministic offline judge is used, so
    analysis never fails merely because the model quota ran out; the downgrade
    is recorded in usage["fallback_calls"].
    """

    def __init__(self, primary: Any, fallback: Any, budget: Budget):
        self.primary = primary
        self.fallback = fallback
        self.budget = budget
        self.usage = {"calls": 0, "fallback_calls": 0, "prompt_tokens": 0,
                      "completion_tokens": 0, "total_tokens": 0, "cost_usd": 0.0}
        self.errors: List[str] = []

    @property
    def available(self) -> bool:
        if self.primary is None:
            return False
        try:
            return bool(getattr(self.primary, "available", False)) and self.budget.can_call_llm()
        except Exception:
            return False

    def _snapshot(self) -> Dict[str, float]:
        usage = getattr(self.primary, "usage", None) or {}
        return {
            "total_tokens": float(usage.get("total_tokens") or 0),
            "prompt_tokens": float(usage.get("prompt_tokens") or 0),
            "completion_tokens": float(usage.get("completion_tokens") or 0),
            "cost_usd": float(usage.get("cost_usd") or 0),
        }

    def _delegate(self, name: str, *args: Any, **kwargs: Any) -> Dict[str, Any]:
        if self.available:
            before = self._snapshot()
            try:
                result = getattr(self.primary, name)(*args, **kwargs)
            finally:
                after = self._snapshot()
                delta_tokens = max(0.0, after["total_tokens"] - before["total_tokens"])
                self.budget.spend_llm(1, int(round(delta_tokens)))
                self.usage["calls"] += 1
                self.usage["total_tokens"] += int(round(delta_tokens))
                self.usage["prompt_tokens"] += int(
                    max(0.0, after["prompt_tokens"] - before["prompt_tokens"]))
                self.usage["completion_tokens"] += int(
                    max(0.0, after["completion_tokens"] - before["completion_tokens"]))
                self.usage["cost_usd"] += max(0.0, after["cost_usd"] - before["cost_usd"])
            return result
        self.usage["fallback_calls"] += 1
        return getattr(self.fallback, name)(*args, **kwargs)

    def judge_pair(self, left: Dict[str, Any], right: Dict[str, Any],
                   scope: str = "same_topic") -> Dict[str, Any]:
        return self._delegate("judge_pair", left, right, scope=scope)

    def judge_correction(self, old: Dict[str, Any], new: Dict[str, Any],
                         context: str = "") -> Dict[str, Any]:
        return self._delegate("judge_correction", old, new, context=context)


QUEUE_SCHEMA = """
CREATE TABLE IF NOT EXISTS schema_meta (
    key TEXT PRIMARY KEY,
    value TEXT
);
CREATE TABLE IF NOT EXISTS commit_events (
    event_id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    session_id TEXT,
    archive_uri TEXT NOT NULL,
    archive_path TEXT NOT NULL,
    diff_uri TEXT,
    diff_sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    lease_owner TEXT,
    lease_until TEXT,
    next_attempt_at TEXT,
    last_error TEXT,
    self_generated_reason TEXT,
    tx_ids TEXT,
    scope_json TEXT,
    result_json TEXT,
    enqueued_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_commit_events_status ON commit_events(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_commit_events_lease ON commit_events(lease_until);
CREATE TABLE IF NOT EXISTS manual_proposals (
    proposal_id TEXT PRIMARY KEY,
    event_id TEXT,
    operation TEXT,
    target_uri TEXT,
    target_sha256 TEXT,
    risk TEXT,
    reason TEXT,
    classification TEXT,
    proposal_json TEXT,
    created_at TEXT,
    status TEXT NOT NULL DEFAULT 'pending'
);
CREATE INDEX IF NOT EXISTS idx_manual_event ON manual_proposals(event_id);
CREATE TABLE IF NOT EXISTS maintenance_writes (
    tx_id TEXT PRIMARY KEY,
    event_id TEXT,
    operation TEXT,
    target_uri TEXT NOT NULL,
    pre_sha256 TEXT,
    post_sha256 TEXT,
    proposal_id TEXT,
    owner TEXT,
    written_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_maint_lookup ON maintenance_writes(target_uri, post_sha256);
CREATE TABLE IF NOT EXISTS worker_state (
    key TEXT PRIMARY KEY,
    value TEXT,
    updated_at TEXT
);
CREATE TABLE IF NOT EXISTS event_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT,
    at TEXT NOT NULL,
    status TEXT,
    message TEXT
);
"""


class EventQueue:
    """SQLite-backed persistent event queue (one DB, safe across processes)."""

    def __init__(self, db_path: str):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.initialize()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=30.0, isolation_level=None)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA busy_timeout=30000")
            conn.execute("PRAGMA synchronous=NORMAL")
        except sqlite3.DatabaseError:
            pass
        return conn

    def initialize(self) -> None:
        conn = self._connect()
        try:
            conn.executescript(QUEUE_SCHEMA)
            row = conn.execute(
                "SELECT value FROM schema_meta WHERE key='schema_version'").fetchone()
            if row is None:
                conn.execute("INSERT INTO schema_meta(key, value) VALUES('schema_version', ?)",
                             (str(QUEUE_SCHEMA_VERSION),))
            elif str(row["value"]) != str(QUEUE_SCHEMA_VERSION):
                raise WorkerError("unsupported queue schema version: %s" % (row["value"],))
        finally:
            conn.close()

    def _log(self, conn: sqlite3.Connection, event_id: Optional[str], status: str,
             message: str) -> None:
        try:
            conn.execute("INSERT INTO event_log(event_id, at, status, message) VALUES(?,?,?,?)",
                         (event_id, _iso(), status, _truncate(message, 2000)))
        except sqlite3.DatabaseError:
            pass

    def enqueue_event(self, record: Dict[str, Any]) -> Dict[str, Any]:
        now = _iso()
        conn = self._connect()
        try:
            cur = conn.execute(
                "INSERT OR IGNORE INTO commit_events("
                " event_id, task_id, session_id, archive_uri, archive_path, diff_uri,"
                " diff_sha256, created_at, status, attempts, self_generated_reason,"
                " enqueued_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (record["event_id"], record["task_id"], record.get("session_id"),
                 record["archive_uri"], record["archive_path"], record.get("diff_uri"),
                 record["diff_sha256"], record["created_at"], record.get("status", "pending"),
                 int(record.get("attempts") or 0), record.get("self_generated_reason"),
                 now, now))
            inserted = cur.rowcount == 1
            if inserted:
                self._log(conn, record["event_id"],
                          record.get("status", "pending"), "enqueued")
                return {"inserted": True, "status": record.get("status", "pending")}
            existing = conn.execute("SELECT status FROM commit_events WHERE event_id=?",
                                    (record["event_id"],)).fetchone()
            return {"inserted": False, "status": existing["status"] if existing else None}
        finally:
            conn.close()

    def _candidate_rows(self, conn: sqlite3.Connection, now: Any,
                        limit: int = 25) -> List[sqlite3.Row]:
        rows = list(conn.execute(
            "SELECT * FROM commit_events WHERE status IN ('pending','failed') "
            "ORDER BY created_at ASC, event_id ASC LIMIT ?", (limit,)))
        due: List[sqlite3.Row] = []
        for row in rows:
            next_at = common.parse_iso(row["next_attempt_at"])
            if next_at and next_at > now:
                continue
            due.append(row)
        expired = list(conn.execute(
            "SELECT * FROM commit_events WHERE status IN ('leased','analyzing') "
            "ORDER BY lease_until ASC LIMIT ?", (limit,)))
        for row in expired:
            lease = common.parse_iso(row["lease_until"])
            if lease is None or lease <= now:
                due.append(row)
        return due

    def claim_next(self, owner: str, lease_seconds: float, max_attempts: int,
                   now: Optional[Any] = None) -> Optional[Dict[str, Any]]:
        """Atomically lease one due event (BEGIN IMMEDIATE + optimistic guard)."""
        now_dt = now or common.now_utc()
        now_iso = common.iso(now_dt) or ""
        conn = self._connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            try:
                claimed: Optional[Dict[str, Any]] = None
                for _round in range(3):
                    candidates = self._candidate_rows(conn, now_dt)
                    if not candidates:
                        break
                    for row in candidates:
                        event_id = row["event_id"]
                        attempts = int(row["attempts"] or 0) + 1
                        prior_status = row["status"]
                        if attempts > int(max_attempts):
                            conn.execute(
                                "UPDATE commit_events SET status='dead', lease_owner=NULL,"
                                " lease_until=NULL,"
                                " last_error=COALESCE(last_error, 'max attempts exceeded'),"
                                " updated_at=? WHERE event_id=?",
                                (now_iso, event_id))
                            self._log(conn, event_id, "dead",
                                      "max attempts exceeded while claiming")
                            continue
                        lease_until = _add_seconds(now_dt, lease_seconds)
                        cur = conn.execute(
                            "UPDATE commit_events SET status='leased', lease_owner=?,"
                            " lease_until=?, attempts=?, updated_at=?"
                            " WHERE event_id=? AND status=?",
                            (owner, lease_until, attempts, now_iso, event_id, prior_status))
                        if cur.rowcount == 1:
                            self._log(conn, event_id, "leased",
                                      "attempt %d (prev=%s)" % (attempts, prior_status))
                            claimed = dict(row)
                            claimed.update({"status": "leased", "attempts": attempts,
                                            "lease_owner": owner, "lease_until": lease_until,
                                            "previous_status": prior_status})
                            break
                    if claimed:
                        break
                conn.execute("COMMIT")
                return claimed
            except Exception:
                try:
                    conn.execute("ROLLBACK")
                except sqlite3.DatabaseError:
                    pass
                raise
        finally:
            conn.close()

    def mark_analyzing(self, event_id: str, owner: str) -> bool:
        conn = self._connect()
        try:
            cur = conn.execute(
                "UPDATE commit_events SET status='analyzing', updated_at=?"
                " WHERE event_id=? AND status='leased' AND lease_owner=?",
                (_iso(), event_id, owner))
            if cur.rowcount == 1:
                self._log(conn, event_id, "analyzing", "analysis started")
            return cur.rowcount == 1
        finally:
            conn.close()

    def renew_lease(self, event_id: str, owner: str, lease_seconds: float) -> bool:
        conn = self._connect()
        try:
            cur = conn.execute(
                "UPDATE commit_events SET lease_until=?, updated_at=?"
                " WHERE event_id=? AND status IN ('leased','analyzing') AND lease_owner=?",
                (_add_seconds(common.now_utc(), lease_seconds), _iso(), event_id, owner))
            return cur.rowcount == 1
        finally:
            conn.close()

    def complete(self, event_id: str, owner: str, status: str,
                 result: Optional[Dict[str, Any]] = None) -> bool:
        if status not in TERMINAL_EVENT_STATUSES:
            raise WorkerError("invalid terminal status: %r" % (status,))
        payload = result or {}
        tx_ids = json.dumps([op.get("tx_id") for op in payload.get("operations") or []
                             if op.get("tx_id")], ensure_ascii=False)
        conn = self._connect()
        try:
            cur = conn.execute(
                "UPDATE commit_events SET status=?, result_json=?, tx_ids=?, scope_json=?,"
                " lease_owner=NULL, lease_until=NULL, next_attempt_at=NULL, last_error=NULL,"
                " updated_at=? WHERE event_id=? AND lease_owner=?",
                (status, json.dumps(payload, ensure_ascii=False, sort_keys=True)[:200000],
                 tx_ids, json.dumps(payload.get("scope") or {}, ensure_ascii=False)[:20000],
                 _iso(), event_id, owner))
            if cur.rowcount == 1:
                self._log(conn, event_id, status, "completed")
            return cur.rowcount == 1
        finally:
            conn.close()

    def release(self, event_id: str, owner: str, reason: str = "") -> bool:
        conn = self._connect()
        try:
            cur = conn.execute(
                "UPDATE commit_events SET status='pending', lease_owner=NULL,"
                " lease_until=NULL,"
                " attempts=CASE WHEN attempts>0 THEN attempts-1 ELSE 0 END, updated_at=?"
                " WHERE event_id=? AND status IN ('leased','analyzing') AND lease_owner=?",
                (_iso(), event_id, owner))
            if cur.rowcount == 1:
                self._log(conn, event_id, "pending", "released: " + _truncate(reason, 200))
            return cur.rowcount == 1
        finally:
            conn.close()

    def mark_failed(self, event_id: str, owner: str, error: str, max_attempts: int,
                    backoff_base: float, backoff_max: float) -> Dict[str, Any]:
        now_dt = common.now_utc()
        conn = self._connect()
        try:
            row = conn.execute("SELECT attempts FROM commit_events WHERE event_id=?",
                               (event_id,)).fetchone()
            attempts = int(row["attempts"] or 1) if row else 1
            if attempts >= int(max_attempts):
                conn.execute(
                    "UPDATE commit_events SET status='dead', lease_owner=NULL,"
                    " lease_until=NULL, last_error=?, updated_at=? WHERE event_id=?",
                    (_truncate(error, 4000), _iso(now_dt), event_id))
                self._log(conn, event_id, "dead", _truncate(error, 300))
                return {"status": "dead", "attempts": attempts, "next_attempt_at": None}
            backoff = min(float(backoff_max), float(backoff_base) * (2 ** max(0, attempts - 1)))
            next_at = _add_seconds(now_dt, backoff)
            conn.execute(
                "UPDATE commit_events SET status='failed', lease_owner=NULL,"
                " lease_until=NULL, next_attempt_at=?, last_error=?, updated_at=?"
                " WHERE event_id=?",
                (next_at, _truncate(error, 4000), _iso(now_dt), event_id))
            self._log(conn, event_id, "failed",
                      "backoff %.1fs: %s" % (backoff, _truncate(error, 200)))
            return {"status": "failed", "attempts": attempts,
                    "backoff_seconds": backoff, "next_attempt_at": next_at}
        finally:
            conn.close()

    def get_event(self, event_id: str) -> Optional[Dict[str, Any]]:
        conn = self._connect()
        try:
            row = conn.execute("SELECT * FROM commit_events WHERE event_id=?",
                               (event_id,)).fetchone()
            return dict(row) if row else None
        finally:
            conn.close()

    def list_events(self, status: Optional[str] = None,
                    limit: int = 100) -> List[Dict[str, Any]]:
        conn = self._connect()
        try:
            if status:
                rows = conn.execute(
                    "SELECT * FROM commit_events WHERE status=?"
                    " ORDER BY created_at DESC LIMIT ?", (status, int(limit)))
            else:
                rows = conn.execute(
                    "SELECT * FROM commit_events ORDER BY created_at DESC LIMIT ?",
                    (int(limit),))
            return [dict(r) for r in rows]
        finally:
            conn.close()

    def list_dead(self, limit: int = 100) -> List[Dict[str, Any]]:
        return self.list_events(status="dead", limit=limit)

    def add_manual(self, proposal: Dict[str, Any], event_id: str,
                   classification: str = "manual", reason: str = "") -> bool:
        conn = self._connect()
        try:
            proposal_id = proposal.get("proposal_id") or (
                "manual-" + common.sha256_text(
                    json.dumps(proposal, ensure_ascii=False, sort_keys=True))[:16])
            cur = conn.execute(
                "INSERT OR IGNORE INTO manual_proposals("
                " proposal_id, event_id, operation, target_uri, target_sha256, risk,"
                " reason, classification, proposal_json, created_at, status)"
                " VALUES(?,?,?,?,?,?,?,?,?,?, 'pending')",
                (proposal_id, event_id, proposal.get("operation"),
                 proposal.get("target_uri"), proposal.get("target_sha256"),
                 proposal.get("risk"), _truncate(reason, 600), classification,
                 json.dumps(proposal, ensure_ascii=False, sort_keys=True)[:60000], _iso()))
            return cur.rowcount == 1
        finally:
            conn.close()

    def list_manual(self, status: str = "pending",
                    limit: int = 100) -> List[Dict[str, Any]]:
        conn = self._connect()
        try:
            rows = conn.execute(
                "SELECT proposal_id, event_id, operation, target_uri, risk, reason,"
                " classification, created_at, status FROM manual_proposals"
                " WHERE status=? ORDER BY created_at DESC LIMIT ?", (status, int(limit)))
            return [dict(r) for r in rows]
        finally:
            conn.close()

    def record_maintenance_write(self, tx_id: str, event_id: str, operation: str,
                                 target_uri: str, pre_sha256: Optional[str],
                                 post_sha256: Optional[str], proposal_id: str,
                                 owner: str = "") -> bool:
        conn = self._connect()
        try:
            cur = conn.execute(
                "INSERT OR IGNORE INTO maintenance_writes("
                " tx_id, event_id, operation, target_uri, pre_sha256, post_sha256,"
                " proposal_id, owner, written_at) VALUES(?,?,?,?,?,?,?,?,?)",
                (tx_id, event_id, operation, target_uri, pre_sha256, post_sha256,
                 proposal_id, owner, _iso()))
            return cur.rowcount == 1
        finally:
            conn.close()

    def find_maintenance_write(self, target_uri: str, post_sha256: str,
                               window_seconds: Optional[float] = None,
                               now: Optional[Any] = None) -> Optional[Dict[str, Any]]:
        if not target_uri or not post_sha256:
            return None
        now_dt = now or common.now_utc()
        conn = self._connect()
        try:
            rows = conn.execute(
                "SELECT * FROM maintenance_writes WHERE target_uri=? AND post_sha256=?"
                " ORDER BY written_at DESC LIMIT 5", (target_uri, post_sha256))
            for row in rows:
                written = common.parse_iso(row["written_at"])
                if window_seconds is None or written is None or \
                        (now_dt - written).total_seconds() <= float(window_seconds):
                    return dict(row)
            return None
        finally:
            conn.close()

    def get_state(self, key: str, default: Optional[str] = None) -> Optional[str]:
        conn = self._connect()
        try:
            row = conn.execute("SELECT value FROM worker_state WHERE key=?",
                               (key,)).fetchone()
            return row["value"] if row else default
        finally:
            conn.close()

    def set_state(self, key: str, value: Any) -> None:
        conn = self._connect()
        try:
            conn.execute(
                "INSERT INTO worker_state(key, value, updated_at) VALUES(?,?,?)"
                " ON CONFLICT(key) DO UPDATE SET value=excluded.value,"
                " updated_at=excluded.updated_at",
                (key, "" if value is None else str(value), _iso()))
        finally:
            conn.close()

    def event_log(self, limit: int = 100) -> List[Dict[str, Any]]:
        conn = self._connect()
        try:
            rows = conn.execute("SELECT * FROM event_log ORDER BY seq DESC LIMIT ?",
                                (int(limit),))
            return [dict(r) for r in rows]
        finally:
            conn.close()

    def status(self) -> Dict[str, Any]:
        conn = self._connect()
        try:
            counts = {row["status"]: row["n"] for row in conn.execute(
                "SELECT status, COUNT(*) AS n FROM commit_events GROUP BY status")}
            total = conn.execute("SELECT COUNT(*) AS n FROM commit_events").fetchone()["n"]
            manual = conn.execute(
                "SELECT COUNT(*) AS n FROM manual_proposals WHERE status='pending'"
            ).fetchone()["n"]
            writes = conn.execute("SELECT COUNT(*) AS n FROM maintenance_writes").fetchone()["n"]
            return {
                "db_path": str(self.db_path),
                "total_events": int(total),
                "by_status": counts,
                "pending": int(counts.get("pending", 0)),
                "failed": int(counts.get("failed", 0)),
                "dead": int(counts.get("dead", 0)),
                "manual_pending": int(manual),
                "maintenance_writes": int(writes),
                "dead_letters": self._dead_preview(conn),
            }
        finally:
            conn.close()

    def _dead_preview(self, conn: sqlite3.Connection) -> List[Dict[str, Any]]:
        rows = conn.execute(
            "SELECT event_id, task_id, attempts, last_error, updated_at FROM commit_events"
            " WHERE status='dead' ORDER BY updated_at DESC LIMIT 10")
        return [dict(r) for r in rows]


@dataclass
class ScopedStore:
    """Temporary local copy of the changed Topics and locally related Topics."""
    work_dir: Path
    root: Path
    store: sources.MemoryStore
    changed_uris: List[str]
    related_uris: List[str]
    known_changed_uris: List[str]
    missing_uris: List[str]
    truncated: bool
    projects: List[str]
    copied_files: int

    def cleanup(self) -> None:
        try:
            shutil.rmtree(self.work_dir)
        except OSError:
            pass

    def summary(self) -> Dict[str, Any]:
        return {
            "changed_uris": list(self.changed_uris),
            "related_uris": list(self.related_uris),
            "known_changed_uris": list(self.known_changed_uris),
            "missing_uris": list(self.missing_uris),
            "truncated": self.truncated,
            "projects": list(self.projects),
            "topics_loaded": len(self.store.docs),
            "copied_files": self.copied_files,
        }


class MaintenanceWorker:
    """One isolated event-driven maintenance worker (no daemon, no scheduler)."""

    def __init__(self, cfg: Optional[Dict[str, Any]] = None,
                 backend: Any = None,
                 judge: Any = None,
                 queue: Optional[EventQueue] = None,
                 require_backend: bool = True,
                 overrides: Optional[Dict[str, Any]] = None):
        self.cfg = WorkerConfig.from_dict(cfg, overrides)
        self.cfg.validate_isolation()
        self.child_cfg = copy.deepcopy(self.cfg.raw_cfg)
        self.child_cfg.setdefault("consolidation", {})
        self.child_cfg.setdefault("correction", {})
        self.require_backend = bool(require_backend)
        self.backend = backend
        if self.backend is None and require_backend:
            self.backend = FileBackend(str(Path(self.cfg.memories_root).resolve()),
                                       self.cfg.uri_prefix,
                                       isolation_boundary=self.cfg.isolation_boundary)
        if require_backend:
            self.cfg.assert_execution_ready()
            assert_isolated_backend(self.backend, self.cfg)
        self.judge_override = judge
        self.queue = queue or EventQueue(str(self.cfg.queue_db_path))
        self.owner = self.cfg.owner or "%s-%d-%s" % (
            platform.node(), os.getpid(), uuid.uuid4().hex[:8])
        self.analysis_hook = None  # deterministic test/ops seam, called after analysis
        self._run_judge: Optional[BudgetedJudge] = None
        self._last_run: Optional[Dict[str, Any]] = None
        self.state_dir = self.cfg.state_path
        self.state_dir.mkdir(parents=True, exist_ok=True)
        self.cfg.runs_dir.mkdir(parents=True, exist_ok=True)
        self.cfg.executor_state_dir.mkdir(parents=True, exist_ok=True)

    # -- safety -------------------------------------------------------------
    def emergency_stop_active(self) -> Optional[str]:
        hits = self.cfg.emergency_stop_hits()
        return hits[0] if hits else None

    def _check_emergency_stop(self) -> None:
        hit = self.emergency_stop_active()
        if hit:
            raise EmergencyStopError("EMERGENCY_STOP present: " + hit)

    def _breaker_snapshot(self) -> Dict[str, Any]:
        until_raw = self.queue.get_state("circuit_open_until") or ""
        until = common.parse_iso(until_raw)
        now = common.now_utc()
        failures = int(self.queue.get_state("consecutive_failures") or 0)
        if until and until > now:
            return {"open": True, "open_until": until_raw,
                    "reason": self.queue.get_state("circuit_reason") or "",
                    "consecutive_failures": failures}
        return {"open": False, "open_until": None, "consecutive_failures": failures}

    def _note_event_success(self) -> None:
        self.queue.set_state("consecutive_failures", "0")
        self.queue.set_state("circuit_open_until", "")
        self.queue.set_state("circuit_reason", "")

    def _note_event_failure(self, error: str) -> bool:
        failures = int(self.queue.get_state("consecutive_failures") or 0) + 1
        self.queue.set_state("consecutive_failures", str(failures))
        if failures >= max(1, int(self.cfg.max_consecutive_failures)):
            open_until = _add_seconds(common.now_utc(),
                                      float(self.cfg.breaker_cooldown_seconds))
            self.queue.set_state("circuit_open_until", open_until)
            self.queue.set_state("circuit_reason", _truncate(error, 400))
            return True
        return False

    def reset_breaker(self) -> None:
        self.queue.set_state("consecutive_failures", "0")
        self.queue.set_state("circuit_open_until", "")
        self.queue.set_state("circuit_reason", "")

    def _assert_runtime_isolation(self) -> None:
        self.cfg.validate_isolation()
        if self.require_backend:
            self.cfg.assert_execution_ready()
            assert_isolated_backend(self.backend, self.cfg)

    # -- judge --------------------------------------------------------------
    def _make_judge(self, budget: Budget) -> BudgetedJudge:
        primary = self.judge_override
        if primary is None and self.cfg.use_llm:
            try:
                from .semantic_judge import SemanticJudge
                primary = SemanticJudge(self.child_cfg, enabled=True)
            except Exception:
                primary = None
        return BudgetedJudge(primary, DeterministicJudge(self.child_cfg), budget)

    # -- event source -------------------------------------------------------
    def scan_and_enqueue(self) -> Dict[str, Any]:
        cfg = self.cfg
        stats: Dict[str, Any] = {
            "sessions_root": cfg.sessions_root, "archives": 0, "terminal_archives": 0,
            "incomplete_archives": 0, "invalid": 0, "duplicates": 0, "enqueued": 0,
            "enqueued_pending": 0, "enqueued_self_generated": 0,
            "finished_at": _iso(),
        }
        if not cfg.sessions_root or not Path(cfg.sessions_root).exists():
            stats["error"] = "sessions_root missing: %r" % (cfg.sessions_root,)
            return stats
        try:
            archives = sources.list_archives(cfg.sessions_root, cfg.user_space)
        except Exception as exc:
            stats["error"] = "archive scan failed: " + _truncate(exc, 300)
            return stats
        stats["archives"] = len(archives)
        for archive in archives[:max(0, int(cfg.max_scan_archives))]:
            if not archive.terminal_success:
                stats["incomplete_archives"] += 1
                continue
            stats["terminal_archives"] += 1
            diff_sha = archive.diff_sha256
            if not diff_sha:
                stats["invalid"] += 1
                continue
            task_id = str(archive.task_id or "").strip()
            if not task_id:
                # Archives without queue metadata: derive a stable local identity.
                task_id = "archive:" + archive.key
            try:
                event_id = compute_event_id(task_id, diff_sha)
            except ValueError:
                stats["invalid"] += 1
                continue
            markers = detect_self_generated_markers(archive.diff or {})
            ledger = None if markers else self._ledger_self_generated(archive.diff or {})
            status = "skipped_self_generated" if (markers or ledger) else "pending"
            reason = None
            if status == "skipped_self_generated":
                reason = json.dumps({"markers": markers, "ledger": ledger},
                                    ensure_ascii=False)
            record = {
                "event_id": event_id,
                "task_id": task_id,
                "session_id": archive.session_id,
                "archive_uri": archive.archive_uri,
                "archive_path": str(archive.path),
                "diff_uri": archive.archive_uri.rstrip("/") + "/memory_diff.json",
                "diff_sha256": diff_sha,
                "created_at": common.iso(archive.created_at) or _iso(),
                "status": status,
                "self_generated_reason": reason,
            }
            result = self.queue.enqueue_event(record)
            if result["inserted"]:
                stats["enqueued"] += 1
                if status == "pending":
                    stats["enqueued_pending"] += 1
                else:
                    stats["enqueued_self_generated"] += 1
            else:
                stats["duplicates"] += 1
        stats["queue"] = self.queue.status()
        stats["finished_at"] = _iso()
        return stats

    def _ledger_self_generated(self, diff: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        for uri, after_sha in topic_after_shas(diff):
            hit = self.queue.find_maintenance_write(
                uri, after_sha, window_seconds=self.cfg.ledger_window_seconds)
            if hit:
                return {"uri": uri, "after_sha256": after_sha, "tx_id": hit.get("tx_id"),
                        "event_id": hit.get("event_id"), "written_at": hit.get("written_at")}
        return None

    # -- scoped store -------------------------------------------------------
    def _uri_to_rel(self, uri: str) -> Optional[str]:
        prefix = self.cfg.uri_prefix + "/"
        if not str(uri or "").startswith(prefix):
            return None
        rel = str(uri)[len(prefix):].replace("\\", "/").strip("/")
        if not rel or ".." in rel.split("/"):
            return None
        return rel

    def _remap_admin_uri(self, uri: str) -> str:
        """Remap a relation target written with the default admin space.

        parse docs are normally produced for the admin user, so a relative
        Related value such as "project/topic" resolves to
        viking://user/admin/memories/...; in an isolated copy that must be
        remapped to the isolated URI prefix to stay readable.
        """
        admin_prefix = "viking://user/admin/memories/"
        if uri.startswith(admin_prefix) and not self.cfg.uri_prefix.startswith(
                "viking://user/admin/"):
            return self.cfg.uri_prefix + "/" + uri[len(admin_prefix):]
        return uri

    def _build_scoped_store(self, event_id: str, changed_uris: Sequence[str]) -> ScopedStore:
        cfg = self.cfg
        memroot = Path(cfg.memories_root).resolve()
        cfg.work_root.mkdir(parents=True, exist_ok=True)
        work_dir = Path(tempfile.mkdtemp(prefix="evt-", dir=str(cfg.work_root)))
        scoped_root = work_dir / "memories"
        scoped_root.mkdir(parents=True, exist_ok=True)
        cap = max(1, int(cfg.max_local_topics))

        selected: Dict[str, str] = {}
        missing: List[str] = []
        skipped_due_cap = False

        def add_uri(uri: str) -> bool:
            if uri in selected:
                return True
            rel = self._uri_to_rel(uri)
            if rel is None:
                return False
            if not (memroot / rel).is_file():
                return False
            selected[uri] = rel
            return True

        for uri in changed_uris:
            if not add_uri(str(uri)):
                missing.append(str(uri))

        changed_docs: List[Dict[str, Any]] = []
        for uri in list(selected.keys()):
            rel = selected[uri]
            try:
                doc = common.parse_topic_doc(memroot / rel, memroot, cfg.user_space)
            except Exception:
                continue
            changed_docs.append(doc)

        for doc in changed_docs:
            for related in doc.get("related") or []:
                target = common.normalize_related_target(related)
                if not target:
                    continue
                target = self._remap_admin_uri(target)
                if target in selected:
                    continue
                if len(selected) >= cap:
                    skipped_due_cap = True
                    continue
                add_uri(target)

        projects: List[str] = []
        for doc in changed_docs:
            rel = doc.get("rel_path") or ""
            parent = rel.rsplit("/", 1)[0] if "/" in rel else ""
            if parent and parent not in projects:
                projects.append(parent)
        changed_tokens = [set(common.tokenize(doc.get("h1") or ""))
                          for doc in changed_docs if doc.get("h1")]
        for project_rel in projects:
            project_dir = memroot / project_rel
            if not project_dir.is_dir():
                continue
            candidates: List[Tuple[float, str, str]] = []
            for candidate_path in sorted(project_dir.glob("*.md")):
                if candidate_path.name.startswith("."):
                    continue
                rel = candidate_path.relative_to(memroot).as_posix()
                uri = cfg.uri_prefix + "/" + rel
                if uri in selected:
                    continue
                try:
                    head = candidate_path.read_text(encoding="utf-8", errors="replace")[:4000]
                except OSError:
                    continue
                title = ""
                for line in head.splitlines():
                    if line.startswith("# "):
                        title = line[2:].strip()
                        break
                tokens = set(common.tokenize(title))
                score = 0.0
                for changed in changed_tokens:
                    score = max(score, common.jaccard(tokens, changed))
                candidates.append((score, rel, uri))
            candidates.sort(key=lambda item: (-item[0], item[1]))
            for _score, rel, uri in candidates:
                if len(selected) >= cap:
                    skipped_due_cap = True
                    break
                if uri in selected:
                    continue
                selected[uri] = rel

        for uri, rel in list(selected.items()):
            dst = scoped_root / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(memroot / rel, dst)

        store = sources.MemoryStore(str(scoped_root), cfg.user_space)
        found_changed = [uri for uri in changed_uris if uri in store.by_uri]
        for uri in changed_uris:
            if uri not in store.by_uri and str(uri) not in missing:
                missing.append(str(uri))
        related = [uri for uri in selected if uri not in found_changed]
        return ScopedStore(work_dir=work_dir, root=scoped_root, store=store,
                           changed_uris=found_changed, related_uris=related,
                           known_changed_uris=[str(uri) for uri in changed_uris],
                           missing_uris=missing, truncated=skipped_due_cap,
                           projects=projects, copied_files=len(selected))

    # -- analysis -----------------------------------------------------------
    def _load_archive(self, event: Dict[str, Any]) -> Optional[sources.Archive]:
        path = Path(str(event.get("archive_path") or ""))
        if not path.exists():
            return None
        try:
            return sources.Archive(path, Path(self.cfg.sessions_root), self.cfg.user_space)
        except Exception:
            return None

    def _analyze_event(self, event: Dict[str, Any], archive: sources.Archive,
                       budget: Budget) -> Dict[str, Any]:
        diff = archive.diff or {}
        ops = diff.get("operations") or {}
        if not (ops.get("adds") or ops.get("updates") or ops.get("deletes")) \
                and not (diff.get("skipped_operations") or []):
            return {"kind": "terminal", "status": "empty_diff_observed",
                    "metrics": {"counts": common.diff_operation_counts(diff),
                                "note": "empty diff recorded, not treated as NOOP"}}
        markers = detect_self_generated_markers(diff)
        ledger = None if markers else self._ledger_self_generated(diff)
        if markers or ledger:
            return {"kind": "terminal", "status": "skipped_self_generated",
                    "metrics": {"self_trigger": {"markers": markers, "ledger": ledger}}}
        changed = changed_topic_operations(diff)
        if not changed["changed_uris"]:
            return {"kind": "terminal", "status": "no_topic_changes",
                    "metrics": {"changed": changed,
                                "note": "diff has no topic add/update; non-topic operations "
                                        "are never acted on"}}
        scoped = self._build_scoped_store(event["event_id"], changed["changed_uris"])
        if scoped.missing_uris:
            scoped.cleanup()
            raise EventProcessingError(
                "changed topic(s) not present in the isolated memory store: %s"
                % ", ".join(scoped.missing_uris[:5]))
        bundle = self._propose(event, archive, scoped, changed, budget)
        bundle.update({"kind": "run", "scoped": scoped, "changed": changed})
        return bundle


    def _propose(self, event: Dict[str, Any], archive: sources.Archive,
                 scoped: ScopedStore, changed: Dict[str, Any],
                 budget: Budget) -> Dict[str, Any]:
        judge = self._run_judge or BudgetedJudge(
            None, DeterministicJudge(self.child_cfg), budget)
        # Phase 5.10.3: the scoped registry is a projection of the unified
        # Fact Registry V2 definition, not a separate V1 knowledge store.
        registry = build_scoped_view(scoped.store)
        consolidator = Consolidator(self.child_cfg, scoped.store, registry, judge)
        consolidation = consolidator.run()
        corrector = Corrector(self.child_cfg, scoped.store, registry, judge)
        findings, finding_stats = self._derive_findings(archive, scoped, changed)
        correction = corrector.run(findings)
        raw = list(consolidation.get("proposals") or []) + list(
            correction.get("proposals") or [])
        dropped: List[Dict[str, Any]] = []
        kept: List[Dict[str, Any]] = []
        for proposal in raw:
            target = proposal.get("target_uri")
            if proposal.get("operation") == "REFRESH_DIRECTORY_METADATA":
                dropped.append({"proposal_id": proposal.get("proposal_id"),
                                "reason": "directory_sidecar_not_in_scope"})
                continue
            if target not in scoped.store.by_uri:
                dropped.append({"proposal_id": proposal.get("proposal_id"),
                                "reason": "target_not_in_local_scope"})
                continue
            kept.append(proposal)
        unique = {p.get("proposal_id"): p for p in kept if p.get("proposal_id")}
        proposals = sorted(unique.values(),
                           key=lambda p: (str(p.get("operation")),
                                          str(p.get("target_uri")),
                                          str(p.get("proposal_id"))))
        validator = ProposalValidator(scoped.store, registry, self.child_cfg)
        return {
            "proposals": proposals,
            "validator": validator,
            "proposal_stats": {
                "raw_proposals": len(raw),
                "scope_kept": len(kept),
                "dropped_out_of_scope": dropped[:20],
                "by_operation": _count_by(proposals, "operation"),
            },
            "analysis_stats": {
                "consolidation": consolidation.get("stats") or {},
                "correction": correction.get("stats") or {},
                "consolidation_errors": (consolidation.get("errors") or [])[:5],
                "correction_decisions": (correction.get("decisions") or [])[:10],
                "findings": finding_stats,
                "changed": {
                    "topic_updates": len(changed.get("updates") or []),
                    "topic_adds": len(changed.get("adds") or []),
                    "topic_deletes_evidence_only": len(changed.get("delete_evidence") or []),
                    "skipped_other_type_operations": changed.get("skipped_other_type"),
                },
                "scope": scoped.summary(),
                "registry": registry.summary(),
            },
            "judge_usage": dict(getattr(judge, "usage", {}) or {}),
        }

    # -- local findings -----------------------------------------------------
    def _derive_findings(self, archive: sources.Archive, scoped: ScopedStore,
                         changed: Dict[str, Any]) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
        findings: List[Dict[str, Any]] = []
        stats = {"stale_candidates": 0, "fact_loss_candidates": 0,
                 "condition_unknown_skipped": 0, "evidence_incompatible_skipped": 0,
                 "numbers_compatible_skipped": 0}
        new_facts: List[Tuple[str, Dict[str, Any]]] = []
        for item in list(changed.get("updates") or []) + list(changed.get("adds") or []):
            uri = str(item.get("uri") or "")
            after = item.get("after")
            if not uri or not isinstance(after, str):
                continue
            for fact in common.parse_facts(after):
                new_facts.append((uri, fact))

        seen_pairs = set()
        for new_uri, new_fact in new_facts:
            for doc in scoped.store.docs:
                doc_uri = doc.get("uri") or ""
                for old in doc.get("facts") or []:
                    if old.get("superseded") or old.get("hypothesis"):
                        continue
                    key = (doc_uri, old.get("fact_id"), new_uri, new_fact.get("fact_id"))
                    if key in seen_pairs:
                        continue
                    if doc_uri == new_uri and old.get("fact_id") == new_fact.get("fact_id"):
                        continue
                    gate = common.semantic_pair_gate(old, new_fact)
                    if gate.get("condition_unknown"):
                        stats["condition_unknown_skipped"] += 1
                        continue
                    if not gate.get("conditions_compatible") \
                            or not gate.get("evidence_compatible") \
                            or not gate.get("polarity_compatible"):
                        stats["evidence_incompatible_skipped"] += 1
                        continue
                    if gate.get("numbers_compatible"):
                        # Equal/absent numbers is near-duplicate territory handled by
                        # the Consolidator; never a correction candidate here.
                        stats["numbers_compatible_skipped"] += 1
                        continue
                    match = self._match_stale(old, new_fact)
                    if not match:
                        continue
                    seen_pairs.add(key)
                    stats["stale_candidates"] += 1
                    findings.append({
                        "type": "STALE_FACT",
                        "target_uri": doc_uri,
                        "evidence": [
                            {"uri": doc_uri,
                             "location": "%s#%s" % (doc_uri, old.get("fact_id")),
                             "quote": old.get("raw") or old.get("core"),
                             "sha256": doc.get("sha256")},
                            {"uri": new_uri,
                             "location": "%s#%s" % (new_uri, new_fact.get("fact_id")),
                             "quote": new_fact.get("raw") or new_fact.get("core"),
                             "sha256": None},
                        ],
                        "proposal": {
                            "operation": "PARTIAL_SUPERSEDE"
                            if match.get("composite_partial") else "SUPERSEDE_FACT",
                            "proposed_change": {
                                "replacement": "%s#%s" % (new_uri, new_fact.get("fact_id")),
                                "partial_expected": bool(match.get("composite_partial")),
                            },
                        },
                        "reason": match.get("reason") or "local stale candidate",
                    })

        # Fact loss from topic updates: before-only facts absent from the after state.
        for item in changed.get("updates") or []:
            uri = str(item.get("uri") or "")
            before_text = item.get("before")
            after_text = item.get("after")
            if not uri or not isinstance(before_text, str) \
                    or not isinstance(after_text, str):
                continue
            before_facts = common.parse_facts(before_text)
            after_facts = common.parse_facts(after_text)
            after_cores = {common.normalize_space(f.get("core") or "") for f in after_facts}
            after_by_id = {f.get("fact_id"): f for f in after_facts}
            for fact in before_facts:
                if fact.get("superseded") or fact.get("hypothesis"):
                    continue
                core = common.normalize_space(fact.get("core") or "")
                if not core or core in after_cores:
                    continue
                same_id = after_by_id.get(fact.get("fact_id"))
                if same_id is not None \
                        and common.normalize_space(same_id.get("core") or "") != core:
                    # Updated in place, not a fact loss.
                    continue
                if len(core) < 12:
                    continue
                stats["fact_loss_candidates"] += 1
                findings.append({
                    "type": "FACT_LOSS",
                    "target_uri": uri,
                    "evidence": [
                        {"uri": uri, "location": uri + "#before",
                         "quote": fact.get("raw") or core, "sha256": None,
                         "statement": "更新前存在的事实"},
                        {"uri": archive.archive_uri,
                         "location": archive.archive_uri + "/memory_diff.json",
                         "quote": fact.get("raw") or core, "sha256": None,
                         "statement": "来源 archive"},
                    ],
                    "proposal": {
                        "operation": "RESTORE_FACT",
                        "proposed_change": {"from_archive": archive.archive_uri,
                                            "partial_expected": False},
                    },
                    "reason": "fact present before the commit update but absent after; "
                              "evidence label: %s" % _truncate(fact.get("label"), 80),
                })
        return findings, stats

    def _match_stale(self, old: Dict[str, Any],
                     new: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """Conservative deterministic local match between one old and one new fact.

        A match requires a strong lexical relation plus the semantic gates already
        checked by the caller.  Composite facts (two or more claims) are marked
        partial_expected so the Corrector never falls back to whole-fact
        supersession for them.
        """
        old_core = common.normalize_space(old.get("core") or "")
        new_core = common.normalize_space(new.get("core") or "")
        if not old_core or not new_core or old_core == new_core:
            return None
        new_tokens = set(common.tokenize(new_core))
        if not new_tokens:
            return None
        claims = split_claims(old.get("raw") or old_core)
        best = (0.0, None)
        for claim in claims:
            claim_tokens = set(common.tokenize(claim))
            if not claim_tokens:
                continue
            overlap = len(claim_tokens & new_tokens) / float(len(claim_tokens))
            if overlap > best[0]:
                best = (overlap, claim)
        if best[1] is not None and best[0] >= 0.75 and len(claims) >= 2:
            return {"composite_partial": True, "matched_claim": best[1],
                    "overlap": round(best[0], 3),
                    "reason": "composite fact sub-claim matches newer local fact with "
                              "different numbers under compatible conditions"}
        similarity = common.jaccard(common.tokenize(old_core), common.tokenize(new_core))
        if similarity >= float(self.cfg.local_pair_jaccard):
            return {"composite_partial": len(claims) >= 2,
                    "similarity": round(similarity, 3),
                    "reason": "token similarity %.2f with different numbers under "
                              "compatible conditions" % similarity}
        return None

    # -- classification -----------------------------------------------------
    @staticmethod
    def _fact_by_id(doc: Dict[str, Any], fact_id: Any) -> Optional[Dict[str, Any]]:
        return next((f for f in doc.get("facts") or []
                     if f.get("fact_id") == fact_id), None)

    @staticmethod
    def _quote_in(text: str, quote: Any) -> bool:
        normalized_quote = common.normalize_space(quote or "")
        return len(normalized_quote) >= 4 and \
            normalized_quote in common.normalize_space(text or "")

    @staticmethod
    def _is_archive_location(evidence: Dict[str, Any]) -> bool:
        location = str(evidence.get("location") or "").lower()
        return "archive" in location or "/sessions/" in location

    def classify_proposal(self, proposal: Dict[str, Any],
                          scoped: ScopedStore) -> Tuple[str, str]:
        """Return (classification, reason) with classification in
        auto / manual / rejected."""
        op = str(proposal.get("operation") or "")
        if op in FORBIDDEN_OPERATIONS:
            return "rejected", "forbidden_operation"
        if op not in ALLOWED_OPERATIONS:
            return "rejected", "operation_not_in_proposal_pipeline"
        if op not in self.cfg.allowed_auto_operations:
            return "manual", "operation_not_in_phase_5_8_5_auto_allowlist"
        target = proposal.get("target_uri")
        doc = scoped.store.by_uri.get(target)
        if not doc:
            return "manual", "target_not_in_local_scope"
        try:
            confidence = float(proposal.get("confidence") or 0.0)
        except (TypeError, ValueError):
            confidence = -1.0
        if confidence < float(self.cfg.min_auto_confidence):
            return "manual", "confidence_below_auto_threshold"
        if proposal.get("risk") not in ("low", "medium", "high"):
            return "rejected", "invalid_risk"
        evidence = proposal.get("evidence") or []
        if not evidence:
            return "manual", "evidence_is_empty"
        change = proposal.get("proposed_change") or {}

        if op == "ADD_EVIDENCE":
            # Controlled fixtures may exercise this path; a natural-language
            # model output is never auto-promoted to evidence on its own.
            if proposal.get("source") != "controlled_fixture":
                return "manual", "add_evidence_not_controlled_fixture"
            fid = str(change.get("fact_id") or "")
            ref = str(change.get("evidence_ref") or "").strip()
            fact = self._fact_by_id(doc, fid) if fid else None
            if fact is None:
                return "manual", "add_evidence_fact_missing"
            if proposal.get("risk") != "low":
                return "manual", "add_evidence_risk_not_low"
            if not re.match(r"^M\d+\.P1$", ref):
                return "manual", "add_evidence_ref_not_controlled"
            if ref in (fact.get("raw") or ""):
                return "manual", "add_evidence_ref_already_present"
            quote = str(change.get("evidence_quote") or evidence[0].get("quote") or "")
            if not self._quote_in(doc.get("text") or "", quote):
                return "manual", "add_evidence_quote_not_verbatim"
            return "auto", "controlled_non_destructive_evidence_addition"

        if op == "DEDUP_FACT":
            if change.get("scope") != "same_topic":
                return "manual", "dedup_not_same_topic"
            keep = change.get("keep_fact")
            removes = change.get("remove_facts") or (
                [change.get("remove_fact")] if change.get("remove_fact") else [])
            if not keep or not removes:
                return "manual", "dedup_missing_keep_or_remove"
            if change.get("merge_basis") != "semantic_signature_exact":
                return "manual", "dedup_not_exact_semantic_signature"
            if proposal.get("risk") != "low":
                return "manual", "dedup_risk_not_low"
            if self._fact_by_id(doc, keep) is None:
                return "manual", "dedup_keep_fact_missing"
            for fid in removes:
                if fid == keep or self._fact_by_id(doc, fid) is None:
                    return "manual", "dedup_remove_fact_invalid"
            if not all(self._quote_in(doc.get("text") or "", ev.get("quote"))
                       for ev in evidence):
                return "manual", "dedup_evidence_quote_not_verbatim"
            return "auto", "same_topic_exact_semantic_duplicate"

        if op == "PARTIAL_SUPERSEDE":
            partial = change.get("partial") or {}
            superseded = partial.get("superseded_claims") or []
            preserved = partial.get("preserved_claims") or []
            if not superseded or not preserved:
                return "manual", "partial_claim_sets_incomplete"
            old = self._fact_by_id(doc, change.get("old_fact"))
            if old is None:
                return "manual", "partial_old_fact_missing"
            old_raw = old.get("raw") or old.get("core") or ""
            for item in list(superseded) + list(preserved):
                quote = item.get("old_quote") or item.get("claim") or ""
                if not self._quote_in(old_raw, quote):
                    return "manual", "partial_claim_quote_not_verbatim"
            old_count = int(partial.get("old_claim_count") or 0)
            if old_count and len(superseded) >= old_count:
                return "manual", "partial_would_invalidate_all_claims"
            repl_uri = change.get("replacement_uri")
            repl_doc = scoped.store.by_uri.get(repl_uri)
            if repl_doc is None or self._fact_by_id(
                    repl_doc, change.get("replacement_fact")) is None:
                return "manual", "partial_replacement_fact_missing"
            for ev in evidence:
                ev_doc = scoped.store.by_uri.get(ev.get("uri"))
                if ev_doc is None:
                    if not self._is_archive_location(ev):
                        return "manual", "partial_evidence_uri_out_of_scope"
                    continue
                if not self._quote_in(ev_doc.get("text") or "", ev.get("quote")):
                    return "manual", "partial_evidence_quote_not_verbatim"
            return "auto", "evidence_backed_partial_supersede"

        if op == "RESTORE_FACT":
            if not change.get("requires_evidence_confirmation"):
                return "manual", "restore_lacks_evidence_confirmation"
            restore_text = common.normalize_space(change.get("restore_text") or "")
            if len(restore_text) < 12:
                return "manual", "restore_text_too_short"
            before_quotes = [ev.get("quote") for ev in evidence
                             if "#before" in str(ev.get("location") or "")]
            if not before_quotes:
                return "manual", "restore_missing_before_revision_evidence"
            if min(len(common.normalize_space(q or "")) for q in before_quotes) < 12:
                return "manual", "restore_evidence_too_short"
            if not any(self._is_archive_location(ev) for ev in evidence):
                return "manual", "restore_missing_archive_evidence"
            if restore_text in common.normalize_space(doc.get("text") or ""):
                return "manual", "restore_text_already_present"
            return "auto", "evidence_confirmed_restore"

        return "manual", "operation_not_auto_executable_in_phase_5_8_5"


    # -- execution ----------------------------------------------------------
    def _executor_config(self) -> Dict[str, Any]:
        exec_cfg = dict(self.child_cfg.get("execution") or {})
        # Phase 5.8.5 forces this isolated executor on; isolation itself is
        # enforced by validate_isolation()/assert_isolated_backend().
        exec_cfg.update({"enabled": True, "isolated_only": True})
        exec_cfg.setdefault("lock_timeout_seconds", 10)
        exec_cfg.setdefault("stale_lock_seconds", 120)
        child = copy.deepcopy(self.child_cfg)
        child["execution"] = exec_cfg
        paths = dict(child.get("paths") or {})
        paths["state_dir"] = str(self.cfg.executor_state_dir)
        paths["reports_dir"] = str(self.state_dir / "reports")
        child["paths"] = paths
        return child

    def _executor(self, validator: ProposalValidator) -> Executor:
        return Executor(self._executor_config(), self.backend, validator,
                        state_dir=str(self.cfg.executor_state_dir))

    def _authority_preflight(self, proposal: Dict[str, Any]) -> List[str]:
        """Reject an authoritative write before it happens when the backend
        cannot produce a verifiable receipt.  FileBackend fixtures may opt in
        explicitly through fixture_allow_unreceipted; the default is closed."""
        if self.cfg.fixture_allow_unreceipted and str(getattr(self.backend, "kind", "")) == "file":
            return []
        errors: List[str] = []
        caps = dict(getattr(self.backend, "capabilities", {}) or {})
        if str(getattr(self.backend, "kind", "")) != "api":
            errors.append("backend_not_api")
        if not caps.get("conditional_write"):
            errors.append("conditional_write_unavailable")
        if bool(getattr(self.backend, "is_production", True)):
            errors.append("backend_is_production")
        user = str(getattr(self.backend, "user_id", "") or "")
        if not authority_gate.user_is_isolated(user):
            errors.append("user_not_isolated")
        target = str(proposal.get("target_uri") or "")
        if authority_gate.uri_is_production(target):
            errors.append("target_is_production")
        if not target:
            errors.append("target_missing")
        return errors

    def _execute_proposals(self, event: Dict[str, Any], scoped: ScopedStore,
                           proposals: List[Dict[str, Any]], budget: Budget,
                           validator: ProposalValidator) -> Dict[str, Any]:
        event_id = event["event_id"]
        classified: List[Tuple[Dict[str, Any], str, str]] = []
        for proposal in proposals:
            cls, reason = self.classify_proposal(proposal, scoped)
            classified.append((proposal, cls, reason))
        auto = [item for item in classified if item[1] == "auto"]
        manual = [item for item in classified if item[1] == "manual"]
        rejected = [item for item in classified if item[1] == "rejected"]
        for proposal, _cls, reason in manual:
            self.queue.add_manual(proposal, event_id, "manual", reason)
        auto.sort(key=lambda item: (
            OPERATION_PRIORITY.get(str(item[0].get("operation")), 9),
            str(item[0].get("target_uri")), str(item[0].get("proposal_id"))))
        operations: List[Dict[str, Any]] = []
        written_targets: set = set()
        if self.cfg.auto_publish and str(getattr(self.backend, "kind", "")) != "api":
            raise EventProcessingError(
                "auto_publish requires ApiBackend authoritative receipts")
        for index, (proposal, _cls, _reason) in enumerate(auto):
            if index >= max(1, int(self.cfg.max_proposals_per_event)):
                self.queue.add_manual(proposal, event_id, "deferred",
                                      "proposal_limit_reached")
                continue
            target = proposal.get("target_uri")
            if target in written_targets:
                # The same document was already modified by this event; give the
                # event back so the next analysis round sees the new revision.
                raise BudgetYield("target_updated_reanalyze:" + str(target))
            if not budget.can_write():
                if int(budget.max_writes) <= 0:
                    self.queue.add_manual(proposal, event_id, "deferred",
                                          "auto_writes_disabled")
                    continue
                raise BudgetYield("write_budget_exhausted")
            self._check_emergency_stop()
            preflight_errors = self._authority_preflight(proposal)
            if preflight_errors:
                self.queue.add_manual(
                    proposal, event_id, "manual",
                    "authority_preflight_rejected:" + ";".join(preflight_errors))
                operations.append({
                    "proposal_id": proposal.get("proposal_id"),
                    "operation": proposal.get("operation"),
                    "status": "refused_authority",
                    "errors": preflight_errors})
                continue
            validation = validator.validate(proposal)
            if not validation.get("valid"):
                self.queue.add_manual(
                    proposal, event_id, "manual",
                    "validator_rejected:" + "; ".join(
                        str(err) for err in (validation.get("errors") or [])[:3]))
                operations.append({
                    "proposal_id": proposal.get("proposal_id"),
                    "operation": proposal.get("operation"),
                    "status": "refused_validation",
                    "errors": validation.get("errors")})
                continue
            try:
                outcome = self._executor(validator).execute(proposal)
            except Exception as exc:
                raise EventProcessingError(
                    "executor raised for %s: %s"
                    % (proposal.get("proposal_id"), _truncate(exc, 400)))
            status = str(outcome.get("status") or "")
            if status == "completed":
                budget.spend_write()
                written_targets.add(target)
                tx = outcome.get("transaction") or {}
                self.queue.record_maintenance_write(
                    tx_id=str(outcome.get("tx_id") or tx.get("tx_id") or ""),
                    event_id=event_id, operation=str(proposal.get("operation")),
                    target_uri=str(target), pre_sha256=tx.get("pre_sha256"),
                    post_sha256=tx.get("post_sha256"),
                    proposal_id=str(proposal.get("proposal_id")), owner=self.owner)
                fixture_only = (self.cfg.fixture_allow_unreceipted
                                and str(getattr(self.backend, "kind", "")) == "file")
                receipt = None
                if not fixture_only:
                    receipt = authority_gate.build_receipt(
                        outcome, proposal, backend=self.backend,
                        user_id=str(getattr(self.backend, "user_id", "") or ""))
                    if not receipt.get("valid"):
                        raise EventProcessingError(
                            "authority receipt rejected: "
                            + "; ".join(str(err) for err in receipt.get("errors") or [])
                            + " / checks="
                            + "; ".join("%s=%s" % (c.get("name"), c.get("status"))
                                        for c in receipt.get("checks") or []
                                        if c.get("status") != "pass"))
                operations.append({
                    "proposal_id": proposal.get("proposal_id"),
                    "operation": proposal.get("operation"), "status": "executed",
                    "tx_id": outcome.get("tx_id"), "target_uri": target,
                    "fixture_only": bool(fixture_only),
                    "authoritative": not bool(fixture_only),
                    "authority_receipt": receipt})
            elif status in ("noop", "idempotent_existing"):
                operations.append({
                    "proposal_id": proposal.get("proposal_id"),
                    "operation": proposal.get("operation"),
                    "status": status, "tx_id": outcome.get("tx_id")})
            elif status == "refused_stale":
                raise StaleTargetError(
                    "target SHA256 changed: " + str(
                        outcome.get("reason") or outcome.get("expected_sha256")))
            elif status in ("refused_validation", "refused_manual_review"):
                self.queue.add_manual(proposal, event_id, "manual",
                                      "executor_" + status)
                operations.append({
                    "proposal_id": proposal.get("proposal_id"),
                    "operation": proposal.get("operation"), "status": status})
            else:
                raise EventProcessingError(
                    "executor transaction failed for %s: status=%s error=%s"
                    % (proposal.get("proposal_id"), status,
                       _truncate(outcome.get("error"), 400)))
        executed = [op for op in operations if op.get("status") == "executed"]
        publication = None
        if executed and self.cfg.auto_publish:
            publication = registry_sync.sync_once(
                Path(self.cfg.memories_root), Path(self.cfg.publish_index),
                Path(self.cfg.publish_root), publisher="memory_ops.event_worker",
                user_space=self.cfg.user_space,
                allowed_roots=[self.cfg.isolation_boundary])
            if not publication.get("ok"):
                raise EventProcessingError("automatic registry publication failed")
        return {
            "status": "done" if executed else "done_no_actions",
            "publication": publication,
            "operations": operations,
            "executed": len(executed),
            "manual": len(manual),
            "rejected": len(rejected),
            "auto_candidates": len(auto),
            "written_targets": sorted(written_targets),
        }

    # -- event processing ---------------------------------------------------
    def _event_payload(self, event: Dict[str, Any], status: str,
                       analysis: Dict[str, Any], outcome: Optional[Dict[str, Any]],
                       analysis_round: int = 0) -> Dict[str, Any]:
        payload: Dict[str, Any] = {
            "event_id": event.get("event_id"),
            "task_id": event.get("task_id"),
            "diff_sha256": event.get("diff_sha256"),
            "archive_uri": event.get("archive_uri"),
            "status": status,
            "attempts": event.get("attempts"),
            "analysis_round": analysis_round,
            "worker": {"phase": PHASE, "version": WORKER_VERSION, "owner": self.owner},
            "finished_at": _iso(),
        }
        if analysis.get("metrics"):
            payload["metrics"] = analysis["metrics"]
        if outcome:
            scoped = analysis.get("scoped")
            payload.update({
                "scope": scoped.summary() if scoped is not None else {},
                "operations": outcome.get("operations") or [],
                "executed": outcome.get("executed", 0),
                "manual": outcome.get("manual", 0),
                "rejected": outcome.get("rejected", 0),
                "auto_candidates": outcome.get("auto_candidates", 0),
                "publication": outcome.get("publication"),
            })
        if analysis.get("proposal_stats"):
            payload["proposal_stats"] = analysis["proposal_stats"]
        if analysis.get("analysis_stats"):
            payload["analysis_stats"] = analysis["analysis_stats"]
        if analysis.get("judge_usage"):
            payload["judge_usage"] = analysis["judge_usage"]
        return payload

    def _process_event(self, event: Dict[str, Any], budget: Budget) -> Dict[str, Any]:
        event_id = event["event_id"]
        archive = self._load_archive(event)
        if archive is None or archive.diff is None:
            raise EventProcessingError(
                "archive or memory_diff is no longer available: %s"
                % event.get("archive_path"))
        self.queue.mark_analyzing(event_id, self.owner)
        analysis_round = 0
        while True:
            analysis = self._analyze_event(event, archive, budget)
            if analysis.get("kind") == "terminal":
                payload = self._event_payload(event, analysis["status"], analysis, None,
                                              analysis_round=analysis_round)
                self.queue.complete(event_id, self.owner, analysis["status"], payload)
                return payload
            scoped: ScopedStore = analysis["scoped"]
            proposals = analysis.get("proposals") or []
            self.queue.renew_lease(event_id, self.owner, self.cfg.lease_seconds)
            if self.analysis_hook:
                self.analysis_hook({"event": dict(event), "round": analysis_round,
                                    "scoped": scoped, "proposals": proposals,
                                    "worker": self})
            try:
                outcome = self._execute_proposals(
                    event, scoped, proposals, budget, analysis["validator"])
            except StaleTargetError as exc:
                if analysis_round >= max(0, int(self.cfg.max_reanalysis)):
                    raise EventProcessingError(
                        "target stayed stale after %d reanalysis round(s): %s"
                        % (analysis_round, _truncate(exc, 300)))
                analysis_round += 1
                continue
            finally:
                if not self.cfg.keep_scoped:
                    scoped.cleanup()
            payload = self._event_payload(event, outcome["status"], analysis, outcome,
                                          analysis_round=analysis_round)
            self.queue.complete(event_id, self.owner, outcome["status"], payload)
            return payload

    # -- run orchestration --------------------------------------------------
    def _finish_run(self, run_id: str, payload: Dict[str, Any],
                    started: float) -> Dict[str, Any]:
        payload = dict(payload)
        payload.setdefault("run_id", run_id)
        payload.setdefault("phase", PHASE)
        payload.setdefault("worker_version", WORKER_VERSION)
        payload.setdefault("owner", self.owner)
        payload.setdefault("started_at", _iso())
        payload["finished_at"] = _iso()
        payload["elapsed_seconds"] = round(time.monotonic() - started, 3)
        payload.setdefault("queue", self.queue.status())
        payload.setdefault("breaker", self._breaker_snapshot())
        payload.setdefault("emergency_stop", self.emergency_stop_active())
        payload["production_write"] = False
        self._last_run = payload
        try:
            report_path = self.cfg.runs_dir / (run_id + ".json")
            common.write_json_atomic(report_path, payload, [str(self.state_dir)])
            payload["run_report_path"] = str(report_path)
        except Exception as exc:
            payload["run_report_error"] = _truncate(exc, 300)
        try:
            log_path = self.state_dir / "worker_log.jsonl"
            with open(log_path, "a", encoding="utf-8", newline="\n") as handle:
                handle.write(json.dumps({
                    "run_id": run_id, "status": payload.get("status"),
                    "processed": payload.get("processed"),
                    "writes": (payload.get("budget") or {}).get("writes"),
                    "scan": {k: v for k, v in (payload.get("scan") or {}).items()
                             if k in ("archives", "enqueued", "duplicates")},
                    "at": payload["finished_at"]}, ensure_ascii=False) + "\n")
        except OSError:
            pass
        return payload

    def run_once(self) -> Dict[str, Any]:
        started = time.monotonic()
        run_id = "run-%s-%d-%s" % (
            common.now_utc().strftime("%Y%m%dT%H%M%SZ"), os.getpid(),
            uuid.uuid4().hex[:6])
        try:
            self._assert_runtime_isolation()
        except WorkerIsolationError as exc:
            return self._finish_run(
                run_id, {"status": "refused_production",
                         "error": _truncate(exc, 600), "processed": 0}, started)
        stop = self.emergency_stop_active()
        if stop:
            return self._finish_run(
                run_id, {"status": "emergency_stop", "emergency_stop": stop,
                         "processed": 0}, started)
        breaker = self._breaker_snapshot()
        if breaker["open"]:
            return self._finish_run(
                run_id, {"status": "circuit_open", "breaker": breaker,
                         "processed": 0}, started)
        scan = self.scan_and_enqueue()
        budget = Budget.from_config(self.cfg, started=started)
        self._run_judge = self._make_judge(budget)
        results: List[Dict[str, Any]] = []
        run_status = "ok"
        while budget.can_process_event():
            try:
                self._check_emergency_stop()
            except EmergencyStopError as exc:
                run_status = "emergency_stop"
                results.append({"status": "emergency_stop", "reason": str(exc)})
                break
            breaker = self._breaker_snapshot()
            if breaker["open"]:
                run_status = "circuit_open"
                results.append({"status": "circuit_open", "breaker": breaker})
                break
            try:
                self._assert_runtime_isolation()
            except WorkerIsolationError as exc:
                run_status = "refused_production"
                results.append({"status": "refused_production",
                                "error": _truncate(exc, 400)})
                break
            event = self.queue.claim_next(
                self.owner, lease_seconds=self.cfg.lease_seconds,
                max_attempts=self.cfg.max_attempts)
            if event is None:
                break
            budget.spend_event()
            try:
                outcome = self._process_event(event, budget)
            except BudgetYield as exc:
                self.queue.release(event["event_id"], self.owner, reason=str(exc))
                results.append({"event_id": event["event_id"],
                                "status": "released_for_reanalysis",
                                "reason": _truncate(exc, 300)})
                break
            except EmergencyStopError as exc:
                self.queue.release(event["event_id"], self.owner,
                                   reason="emergency_stop")
                run_status = "emergency_stop"
                results.append({"event_id": event["event_id"],
                                "status": "emergency_stop",
                                "reason": _truncate(exc, 300)})
                break
            except Exception as exc:  # noqa: BLE001 - per-event isolation boundary
                fail = self.queue.mark_failed(
                    event["event_id"], self.owner, _truncate(exc, 4000),
                    max_attempts=self.cfg.max_attempts,
                    backoff_base=self.cfg.backoff_base_seconds,
                    backoff_max=self.cfg.backoff_max_seconds)
                results.append({"event_id": event["event_id"],
                                "status": fail["status"],
                                "attempts": fail["attempts"],
                                "next_attempt_at": fail.get("next_attempt_at"),
                                "error": _truncate(exc, 600)})
                if self._note_event_failure(str(exc)):
                    run_status = "circuit_open"
                    results.append({"status": "circuit_open",
                                    "reason": _truncate(exc, 300)})
                    break
                continue
            results.append(outcome)
            if str(outcome.get("status")) in FAILED_EVENT_STATUSES:
                if self._note_event_failure(str(outcome.get("error") or "")):
                    run_status = "circuit_open"
                    break
            else:
                self._note_event_success()
        payload = {
            "status": run_status,
            "processed": len([r for r in results if r.get("event_id")]),
            "events": results,
            "scan": scan,
            "budget": budget.summary(),
            "llm_usage": (self._run_judge.usage if self._run_judge else {}),
            "queue": self.queue.status(),
            "breaker": self._breaker_snapshot(),
        }
        return self._finish_run(run_id, payload, started)

    # -- operations ---------------------------------------------------------
    def status(self) -> Dict[str, Any]:
        return {
            "phase": PHASE,
            "worker_version": WORKER_VERSION,
            "owner": self.owner,
            "mode": self.cfg.mode,
            "isolation": {
                "state_dir": str(self.cfg.state_path),
                "queue_db": str(self.cfg.queue_db_path),
                "sessions_root": self.cfg.sessions_root,
                "memories_root": self.cfg.memories_root,
                "uri_prefix": self.cfg.uri_prefix,
                "backend_kind": getattr(self.backend, "kind", None),
                "backend_root": str(getattr(self.backend, "root", ""))
                if self.backend else None,
                "production_write": False,
            },
            "emergency_stop": self.emergency_stop_active(),
            "breaker": self._breaker_snapshot(),
            "queue": self.queue.status(),
            "last_run": ({"run_id": self._last_run.get("run_id"),
                          "status": self._last_run.get("status"),
                          "processed": self._last_run.get("processed")}
                         if self._last_run else None),
        }

    def rollback(self, tx_id: str, force: bool = False) -> Dict[str, Any]:
        if not self.require_backend:
            raise WorkerIsolationError("rollback requires an isolated write backend")
        manager = RollbackManager(self._executor_config(), self.backend,
                                  state_dir=str(self.cfg.executor_state_dir))
        return manager.rollback(tx_id, force=force)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="memory_ops.event_worker",
        description="Phase 5.8.5 event-driven maintenance worker (isolated mode only). "
                    "Production mode is refused; no scheduler/daemon is created.")
    parser.add_argument("--mode", default=None,
                        help="must be 'isolated' (required; production is refused)")
    parser.add_argument("--state-dir", default=None,
                        help="isolated worker state directory (default: %s)"
                             % DEFAULT_STATE_DIR)
    parser.add_argument("--isolation-boundary", default=None,
                        help="canonical workspace root containing state, sessions and the "
                             "isolated memory copy; required for isolated runs")
    parser.add_argument("--sessions-root", default=None,
                        help="read-only sessions root to scan")
    parser.add_argument("--memories-root", default=None,
                        help="isolated memory store root (execution) or read-only source")
    parser.add_argument("--user-space", default=None, help="user space for URI mapping")
    parser.add_argument("--config", default=None,
                        help="optional memory_ops config json (read-only) for default paths")
    parser.add_argument("--once", action="store_true",
                        help="run exactly one bounded maintenance run")
    parser.add_argument("--max-runs", type=int, default=1,
                        help="bounded number of runs when --once is not given (max 10)")
    parser.add_argument("--scan-only", action="store_true",
                        help="scan and enqueue events only")
    parser.add_argument("--status", action="store_true", help="print worker/queue status")
    parser.add_argument("--list-dead", action="store_true", help="list dead-letter events")
    parser.add_argument("--list-manual", action="store_true",
                        help="list pending manual/FLAG proposals")
    parser.add_argument("--json", action="store_true", help="print machine-readable JSON")
    return parser


def _load_cli_config(args: argparse.Namespace) -> Dict[str, Any]:
    cfg: Dict[str, Any] = {}
    if args.config:
        cfg = common.read_json(args.config)
    overrides: Dict[str, Any] = {"mode": args.mode}
    if args.state_dir:
        overrides["state_dir"] = args.state_dir
    if args.isolation_boundary:
        overrides["isolation_boundary"] = args.isolation_boundary
    if args.sessions_root:
        overrides["sessions_root"] = args.sessions_root
    if args.memories_root:
        overrides["memories_root"] = args.memories_root
    if args.user_space:
        overrides["user_space"] = args.user_space
    cfg = dict(cfg)
    worker = dict(cfg.get("worker") or {})
    worker.update({k: v for k, v in overrides.items() if v is not None})
    cfg["worker"] = worker
    return cfg


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    def emit(obj: Any) -> None:
        print(json.dumps(obj, ensure_ascii=False, indent=2, sort_keys=True))

    if not args.mode or str(args.mode).strip().lower() != "isolated":
        emit({"status": "refused",
              "reason": "Phase 5.8.5 worker requires --mode isolated; production "
                        "auto-write/correction is CLOSED and the production worker must "
                        "not be started."})
        return 2
    read_only = bool(args.status or args.list_dead or args.list_manual)
    run_command = bool(args.scan_only or args.once or args.max_runs)
    if not read_only and not run_command:
        emit({"status": "refused",
              "reason": "no command given; use --scan-only/--once/--status/"
                        "--list-dead/--list-manual"})
        return 2
    try:
        cfg = _load_cli_config(args)
        worker = MaintenanceWorker(cfg, require_backend=not (args.scan_only or read_only))
    except WorkerError as exc:
        emit({"status": "refused", "reason": _truncate(exc, 800)})
        return 2
    if args.status:
        emit(worker.status())
        return 0
    if args.list_dead:
        emit({"dead": worker.queue.list_dead(limit=200)})
        return 0
    if args.list_manual:
        emit({"manual": worker.queue.list_manual(limit=200)})
        return 0
    if args.scan_only:
        emit({"status": "scan_only", "scan": worker.scan_and_enqueue()})
        return 0
    runs: List[Dict[str, Any]] = []
    count = 1 if args.once else max(1, min(int(args.max_runs or 1), 10))
    overall_ok = True
    for _ in range(count):
        result = worker.run_once()
        runs.append({"run_id": result.get("run_id"),
                     "status": result.get("status"),
                     "processed": result.get("processed"),
                     "budget": result.get("budget"),
                     "queue": {k: v for k, v in (result.get("queue") or {}).items()
                               if k in ("pending", "failed", "dead", "manual_pending")},
                     "run_report_path": result.get("run_report_path")})
        if result.get("status") == "refused_production":
            overall_ok = False
            break
    emit({"status": "ok" if overall_ok else "refused", "runs": runs})
    return 0 if overall_ok else 2


if __name__ == "__main__":
    raise SystemExit(main())

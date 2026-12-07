# -*- coding: utf-8 -*-
"""Phase 5.5 Transactional Executor (isolated environments only).

The executor can apply a small, explicitly supported set of consolidation and
correction operations to an *isolated* memory store.  It never touches the
production memory tree and it refuses to run when the backend is production or
the target user is not an isolated test user.

Safety properties:
- proposal must pass ProposalValidator against the current target SHA256;
- an executor-local lock serializes read/verify/write for this worker;
- the target is re-read immediately before writing; stale proposals are refused;
- pre-change snapshot and append-only transaction log are persisted;
- post-write read-back and integrity checks must pass;
- any write failure is rolled back from the snapshot;
- no operation deletes a fact line (dedup/supersede mark it instead).
"""
from __future__ import annotations

import json
import os
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from . import common
from .ksc import conservation_gate, status_transition
from .proposal_validator import ProposalValidator

SUPPORTED_OPERATIONS = {
    "DEDUP_FACT", "CROSS_TOPIC_DEDUP", "SUPERSEDE_FACT", "PARTIAL_SUPERSEDE",
    "RESTORE_FACT", "UPDATE_STATUS", "ADD_EVIDENCE",
}
MANUAL_REVIEW_OPERATIONS = {
    "REPAIR_PROVENANCE", "REFRESH_ABSTRACT", "FLAG_CONFLICT", "RESOLVE_CONFLICT",
    "CORRECT_FACT", "REFINE_FACT", "LINK_TOPICS",
    "MERGE_TOPICS", "SPLIT_TOPIC", "NOOP",
}


DEFAULT_PRODUCTION_ROOT = r"D:/OpenVikingData/viking/default/user/admin"


def _canonical_path(value: Any) -> str:
    """Realpath + normcase, so junctions/symlinks, case and slash style cannot
    change the boundary decision."""
    return os.path.normcase(os.path.realpath(os.path.abspath(str(value))))


def _same_or_under(path: str, root: str) -> bool:
    try:
        return os.path.commonpath([path, root]) == root
    except ValueError:
        return False


class ExecutorError(RuntimeError):
    pass


class IsolationViolation(ExecutorError):
    pass


class BackendConflict(ExecutorError):
    """The backend rejected a conditional write because the revision moved."""

    def __init__(self, message: str, status_code: int = 409):
        super().__init__(message)
        self.status_code = status_code


class FileBackend:
    """Isolated fixture backend.  Not OpenViking storage, used only for tests."""
    kind = "file"

    def __init__(self, root: str, uri_prefix: str = "viking://user/topic-verify/memories",
                 is_production: bool = False, isolation_boundary: Optional[str] = None):
        self.root = Path(root).resolve()
        self.uri_prefix = uri_prefix.rstrip("/")
        self.isolation_boundary = (
            str(Path(isolation_boundary).resolve()) if isolation_boundary else None)
        # Defense in depth: compare canonical paths.  A substring such as
        # "/viking/default/user/" is not a boundary: an isolated copy of the
        # OpenViking tree lives under that suffix too.  Production is the real
        # production root (or admin URI), and a declared boundary must contain
        # the root.  Unknown/unbounded paths are not silently trusted.
        root_c = _canonical_path(self.root)
        production_c = _canonical_path(DEFAULT_PRODUCTION_ROOT)
        if _same_or_under(root_c, production_c):
            is_production = True
        if self.uri_prefix.startswith("viking://user/admin/"):
            is_production = True
        if self.isolation_boundary:
            boundary_c = _canonical_path(self.isolation_boundary)
            if _same_or_under(boundary_c, production_c):
                is_production = True
            if not _same_or_under(root_c, boundary_c):
                is_production = True
        self.is_production = bool(is_production)
        self.requests: List[str] = []
        self.capabilities = {
            "backend": "file", "conditional_write": False, "atomic_write": True,
            "server_path_lock": False, "isolation": "fixture",
        }

    def _path(self, uri: str) -> Path:
        if not uri.startswith(self.uri_prefix + "/"):
            raise IsolationViolation(f"uri outside isolated prefix: {uri}")
        rel = uri[len(self.uri_prefix) + 1:]
        p = (self.root / rel).resolve()
        if self.root not in p.parents and p != self.root:
            raise IsolationViolation(f"path escape: {p}")
        return p

    def read(self, uri: str) -> str:
        self.requests.append("READ " + uri)
        return self._path(uri).read_text(encoding="utf-8")

    def write(self, uri: str, text: str) -> None:
        self.requests.append("WRITE " + uri)
        p = self._path(uri)
        p.parent.mkdir(parents=True, exist_ok=True)
        common.write_text_atomic(p, text, [str(self.root)])

    def exists(self, uri: str) -> bool:
        return self._path(uri).exists()

    def ensure_directory_index(self, uri: str) -> Dict[str, Any]:
        self.requests.append("ENSURE_INDEX " + uri)
        return {"status": "fixture_noop"}


class ApiBackend:
    """Isolated OpenViking user backend using supported HTTP APIs.

    Only content/read (GET), content/write (POST) and ensure_directory_index
    (POST) are allowed.  No fs delete/move, no direct storage/sidecar access.
    """
    kind = "api"

    def __init__(self, base_url: str, api_key: str, user_id: str,
                 isolated_prefixes: Tuple[str, ...] = ("topic-verify", "p53-", "ovtest-"),
                 timeout: float = 60.0):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.user_id = user_id
        self.timeout = timeout
        self.requests: List[str] = []
        self.is_production = not any(user_id.startswith(p) for p in isolated_prefixes)
        self.capabilities = {
            "backend": "api", "conditional_write": True,
            "atomic_write": "server_expected_revision",
            "server_path_lock": True, "snapshot_api": "/api/v1/content/read_snapshot",
            "concurrency_control": "executor_local_lock + target_sha_precondition + "
                                   "server expected_revision CAS + post_write_readback",
            # OpenViking 0.5.x stores and returns memory content without one
            # trailing newline.  The planned document text always ends with a
            # newline; the difference is server display normalization, never a
            # content loss, and is accepted only for this declared capability.
            "trailing_newline_stripped": True,
            "isolation": "isolated_user" if not self.is_production else "production",
        }

    def _request(self, method: str, path: str, payload: Optional[Dict[str, Any]] = None) -> Any:
        if method not in ("GET", "POST"):
            raise IsolationViolation(f"method not allowed: {method}")
        if method == "POST" and not path.startswith("/api/v1/content/"):
            raise IsolationViolation(f"POST path not allowed: {path}")
        url = self.base_url + path
        data = None
        headers = {"X-API-Key": self.api_key}
        if payload is not None:
            data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
        self.requests.append(f"{method} {path}")
        req = urllib.request.Request(url, data=data, method=method, headers=headers)
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with opener.open(req, timeout=self.timeout) as resp:
                body = resp.read().decode("utf-8", errors="replace")
                return json.loads(body) if body else {}
        except urllib.error.HTTPError as exc:
            body = ""
            try:
                body = exc.read().decode("utf-8", errors="replace")
            except Exception:
                pass
            message = f"HTTP {exc.code} {method} {path}: {body[:500]}"
            conflict = exc.code == 409 or "WRITE_CONFLICT" in body
            if conflict:
                raise BackendConflict(message, exc.code) from exc
            raise ExecutorError(message) from exc

    def read_snapshot(self, uri: str) -> Dict[str, Any]:
        """Atomic read: visible content plus the server-side revision."""
        q = urllib.parse.urlencode({"uri": uri, "offset": 0, "limit": -1,
                                    "raw": "false"})
        data = self._request("GET", f"/api/v1/content/read_snapshot?{q}")
        result = data.get("result") if isinstance(data, dict) else data
        if not isinstance(result, dict):
            raise ExecutorError(f"unexpected content/read_snapshot result shape for {uri}")
        content = result.get("content")
        if not isinstance(content, str):
            for key in ("text", "raw"):
                if isinstance(result.get(key), str):
                    content = result[key]
                    break
        if not isinstance(content, str):
            raise ExecutorError(f"content/read_snapshot has no content for {uri}")
        return {
            "uri": uri,
            "content": conservation_gate.strip_managed_fields(content),
            "revision": result.get("revision"),
            "generation": result.get("generation"),
            "content_sha256": result.get("content_sha256"),
            "raw_sha256": result.get("raw_sha256"),
            "managed": result.get("managed"),
        }

    def read(self, uri: str) -> str:
        # content/read_snapshot returns the visible body and its revision in the
        # same snapshot; the legacy content/read response still carries the
        # server-managed MEMORY_FIELDS trailer, which is stripped here so that
        # read/write round-trips are content-preserving.
        if getattr(self, "capabilities", {}).get("snapshot_api", True):
            try:
                return self.read_snapshot(uri)["content"]
            except BackendConflict:
                raise
            except Exception:
                pass
        q = urllib.parse.urlencode({"uri": uri, "raw": "true", "limit": "-1"})
        data = self._request("GET", f"/api/v1/content/read?{q}")
        result = data.get("result") if isinstance(data, dict) else data
        if isinstance(result, str):
            return conservation_gate.strip_managed_fields(result)
        if isinstance(result, dict):
            for key in ("content", "text", "raw"):
                if isinstance(result.get(key), str):
                    return conservation_gate.strip_managed_fields(result[key])
        raise ExecutorError(f"unexpected content/read result shape for {uri}")

    def write(self, uri: str, text: str,
              expected_revision: Optional[int] = None) -> None:
        payload: Dict[str, Any] = {"uri": uri, "content": text,
                                   "mode": "replace", "wait": True}
        if expected_revision is not None:
            payload["expected_revision"] = int(expected_revision)
        self._request("POST", "/api/v1/content/write", payload)
        self.requests.append("WRITE " + uri +
                             ("" if expected_revision is None
                              else " @rev=%s" % expected_revision))

    def exists(self, uri: str) -> bool:
        try:
            self.read(uri)
            return True
        except Exception:
            return False

    def ensure_directory_index(self, uri: str, fallback_abstract: str = "维护刷新") -> Dict[str, Any]:
        return self._request("POST", "/api/v1/content/ensure_directory_index",
                             {"uri": uri, "fallback_abstract": fallback_abstract, "wait": True})


def _fact_line_re(fid: str) -> re.Pattern:
    return re.compile(r"^(\s*[-*]\s*)" + re.escape(fid) + r"\b(.*)$")


def _find_fact_line(text: str, fid: str) -> Optional[Tuple[int, str]]:
    pat = _fact_line_re(fid)
    for i, line in enumerate(text.splitlines()):
        if pat.match(line):
            return i, line
    return None


def _next_fact_id(text: str) -> str:
    nums = [int(m.group(1)) for m in re.finditer(r"\bF(\d+)\b", text or "")]
    return f"F{(max(nums) if nums else 0) + 1:03d}"


def _strip_fact_prefix(text: str) -> str:
    s = (text or "").strip()
    s = re.sub(r"^\s*[-*]\s*F\d+\s*", "", s)
    s = re.sub(r"^\[[^\]]*\]\s*", "", s)
    return s.strip()


def _append_history(text: str, line: str) -> str:
    lines = text.rstrip("\n").splitlines()
    for i, ln in enumerate(lines):
        if re.match(r"^#{1,6}\s*(已取代的历史|历史|已取代)", ln.strip()):
            insert = i + 1
            while insert < len(lines) and not lines[insert].strip():
                insert += 1
            lines.insert(insert, line)
            return "\n".join(lines) + "\n"
    lines.extend(["", "## 已取代的历史", "", line])
    return "\n".join(lines) + "\n"


def _append_active(text: str, line: str) -> str:
    lines = text.rstrip("\n").splitlines()
    for i, ln in enumerate(lines):
        if re.match(r"^#{1,6}\s*(观察与证据|技术结论|配置与约束)", ln.strip()):
            insert = i + 1
            while insert < len(lines) and not lines[insert].strip():
                insert += 1
            lines.insert(insert, line)
            return "\n".join(lines) + "\n"
    lines.extend(["", "## 观察与证据", "", line])
    return "\n".join(lines) + "\n"


def _mark_line(line: str, marker: str) -> str:
    if marker in line:
        return line
    return line.rstrip() + " " + marker


class Executor:
    def __init__(self, cfg: Dict[str, Any], backend: Any, validator: ProposalValidator,
                 state_dir: Optional[str] = None):
        self.cfg = cfg
        self.backend = backend
        self.validator = validator
        paths = cfg.get("paths") or {}
        self.state_dir = Path(state_dir or paths.get("state_dir") or "D:/OpenVikingData/memory_ops/state")
        self.tx_log = self.state_dir / "transactions.jsonl"
        self.rollback_log = self.state_dir / "rollbacks.jsonl"
        self.snapshot_dir = self.state_dir / "snapshots"
        self.lock_dir = self.state_dir / "locks"
        self.exec_cfg = cfg.get("execution") or {}
        self.state_dir.mkdir(parents=True, exist_ok=True)
        self.snapshot_dir.mkdir(parents=True, exist_ok=True)
        self.lock_dir.mkdir(parents=True, exist_ok=True)
        self.max_lock_wait = float(self.exec_cfg.get("lock_timeout_seconds", 30))

    # ---------- safety ----------
    def _check_isolation(self) -> None:
        if not self.exec_cfg.get("enabled", False):
            raise ExecutorError("execution.enabled is false; executor is disabled")
        if self.exec_cfg.get("isolated_only", True):
            if getattr(self.backend, "is_production", True):
                raise IsolationViolation("refusing to write production memory")
            if getattr(self.backend, "kind", "") == "api" and getattr(self.backend, "user_id", "") in ("admin", ""):
                raise IsolationViolation("refusing to write the admin user")
        if getattr(self.backend, "is_production", True):
            raise IsolationViolation("backend reports production")

    def _lock(self, target_uri: str) -> Path:
        name = common.sha256_text(target_uri)[:24] + ".lock"
        path = self.lock_dir / name
        deadline = time.time() + self.max_lock_wait
        while True:
            try:
                fd = os.open(str(path), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.write(fd, json.dumps({"pid": os.getpid(), "target": target_uri,
                                         "created_at": common.iso(common.now_utc())}).encode("utf-8"))
                os.close(fd)
                return path
            except FileExistsError:
                try:
                    age = time.time() - path.stat().st_mtime
                    if age > float(self.exec_cfg.get("stale_lock_seconds", 120)):
                        path.unlink()
                        continue
                except FileNotFoundError:
                    continue
                if time.time() >= deadline:
                    raise ExecutorError(f"lock timeout for {target_uri}")
                time.sleep(0.05)

    def _unlock(self, path: Path) -> None:
        try:
            path.unlink()
        except FileNotFoundError:
            pass

    # ---------- transactions ----------
    def _load_tx(self, tx_id: str) -> Optional[Dict[str, Any]]:
        if not self.tx_log.exists():
            return None
        latest = None
        for line in self.tx_log.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            try:
                rec = json.loads(line)
            except Exception:
                continue
            if rec.get("tx_id") == tx_id:
                latest = rec
        return latest

    def _append_tx(self, rec: Dict[str, Any]) -> None:
        self.state_dir.mkdir(parents=True, exist_ok=True)
        with open(self.tx_log, "a", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(rec, ensure_ascii=False, sort_keys=True) + "\n")

    # ---------- backend reads / conservation gate ----------
    def _read_target(self, uri: str) -> Tuple[str, Optional[Dict[str, Any]]]:
        if hasattr(self.backend, "read_snapshot"):
            try:
                snap = self.backend.read_snapshot(uri)
            except Exception:
                snap = None
            if isinstance(snap, dict) and isinstance(snap.get("content"), str):
                return snap["content"], snap
        text = self.backend.read(uri)
        return text, None

    def _validator_guard(self) -> None:
        if not isinstance(self.validator, ProposalValidator):
            raise ExecutorError(
                "executor requires the proposal validator conservation gate; a "
                "custom or stub validator cannot be used to call the executor directly")

    def _gate_verify(self, proposal: Dict[str, Any], current_text: str,
                     successor_text: str) -> Dict[str, Any]:
        change = proposal.get("proposed_change") or {}
        if "require_conservation" in change and change.get("require_conservation") is not True:
            raise ExecutorError(
                "require_conservation must not be omitted or disabled; "
                "the KSC conservation gate is mandatory")
        report = change.get("conservation")
        if not isinstance(report, dict):
            raise ExecutorError("KSC partial supersede requires a conservation report")
        result = conservation_gate.verify_report_texts(
            report, current_text, successor_text, proposal)
        if not result.get("valid"):
            raise ExecutorError("KSC conservation gate refused the write: "
                                + "; ".join(result.get("errors") or []))
        planned = conservation_gate.plan_from_report(report, current_text)["planned_new_text"]
        post = conservation_gate.verify_post_write(current_text, planned, report)
        if not post.get("ok"):
            raise ExecutorError("KSC conservation gate plan check failed: "
                                + "; ".join(post.get("errors") or []))
        return report

    # ---------- content transforms ----------
    def _apply(self, proposal: Dict[str, Any], text: str) -> Tuple[str, Dict[str, Any]]:
        op = proposal["operation"]
        change = proposal.get("proposed_change") or {}
        details: Dict[str, Any] = {}
        if op in ("DEDUP_FACT", "CROSS_TOPIC_DEDUP"):
            if op == "DEDUP_FACT":
                keep = str(change.get("keep_fact") or "")
                removes = change.get("remove_facts")
                if not removes and change.get("remove_fact"):
                    removes = [change.get("remove_fact")]
                marker = f"[已合并；与 {keep} 重复]"
            else:
                keep = str(change.get("canonical_fact") or "")
                removes = [str(change.get("duplicate_fact") or change.get("remove_fact") or "")]
                marker = f"[已合并；见 {change.get('canonical_uri')}#{change.get('canonical_fact')}]"
            removes = [str(x) for x in (removes or []) if x]
            if not keep or not removes:
                raise ExecutorError("dedup requires keep_fact and remove_fact(s)")
            lines = text.splitlines()
            changed = []
            for fid in removes:
                found = _find_fact_line("\n".join(lines), fid)
                if not found:
                    raise ExecutorError(f"remove fact not found: {fid}")
                idx, line = found
                lines[idx] = _mark_line(line, marker)
                changed.append(fid)
            details["marked_facts"] = changed
            details["keep_fact"] = keep
            return "\n".join(lines) + ("\n" if text.endswith("\n") else ""), details
        if op == "SUPERSEDE_FACT":
            old = str(change.get("old_fact") or "")
            repl_uri = change.get("replacement_uri") or ""
            repl_fid = change.get("replacement_fact") or ""
            found = _find_fact_line(text, old)
            if not found:
                raise ExecutorError(f"old fact not found: {old}")
            idx, line = found
            lines = text.splitlines()
            lines[idx] = _mark_line(line, f"[已取代；由 {repl_uri}#{repl_fid} 取代]")
            details["superseded_fact"] = old
            details["replacement"] = f"{repl_uri}#{repl_fid}"
            return "\n".join(lines) + ("\n" if text.endswith("\n") else ""), details
        if op == "PARTIAL_SUPERSEDE":
            if "require_conservation" in change and change.get("require_conservation") is not True:
                raise ExecutorError(
                    "require_conservation must not be omitted or disabled; "
                    "the KSC conservation gate is mandatory")
            report = change.get("conservation")
            if not isinstance(report, dict):
                raise ExecutorError("KSC partial supersede requires a conservation report")
            # require_conserved() re-checks the artifact id, status, sub-claim
            # identities and the embedded transform hashes; plan_from_report()
            # then refuses unless the rewrite matches the current document.
            conservation_gate.require_conserved(report)
            plan = conservation_gate.plan_from_report(report, text)
            details.update({
                "preserved_fact": plan["old_fact_id"],
                "history_fact": plan["history_fact_id"],
                "preserved_claims": len(plan.get("preserved_claims") or []),
                "superseded_claims": len(plan.get("superseded_claims") or []),
                "conservation_relation_id": (report.get("relation") or {}).get("relation_id"),
                "conservation_artifact": report.get("artifact"),
                "transform_version": plan.get("version"),
            })
            return plan["planned_new_text"], details
        if op == "UPDATE_STATUS":
            new_text, report = status_transition.apply_proposal(proposal, text)
            details.update({
                "status_old_fact": report["old_fact_id"],
                "status_new_fact": report["new_fact_id"],
                "status": report["status"],
                "status_label": report["status_label"],
                "status_conservation": report.get("status_conservation"),
                "status_report_sha256": common.sha256_text(
                    json.dumps(report, ensure_ascii=False, sort_keys=True)),
            })
            return new_text, details
        if op == "ADD_EVIDENCE":
            fid = str(change.get("fact_id") or "")
            ref = str(change.get("evidence_ref") or "").strip()
            if not fid or not ref or any(ch in ref for ch in "\n\r<>"):
                raise ExecutorError("add-evidence requires fact_id and a safe evidence_ref")
            found = _find_fact_line(text, fid)
            if not found:
                raise ExecutorError(f"fact not found: {fid}")
            idx, line = found
            if ref in line:
                details["noop_reason"] = "evidence_ref already present"
                return text, details
            marker = f"〈证据：{ref}〉"
            lines = text.splitlines()
            lines[idx] = line.rstrip() + " " + marker
            details.update({"fact_id": fid, "evidence_ref": ref})
            return "\n".join(lines) + ("\n" if text.endswith("\n") else ""), details
        if op == "RESTORE_FACT":
            restore = _strip_fact_prefix(change.get("restore_text") or "")
            if not restore:
                raise ExecutorError("restore_text empty")
            if common.normalize_space(restore) in common.normalize_space(text):
                details["noop_reason"] = "restore_text already present"
                return text, details
            new_id = _next_fact_id(text)
            line = f"- {new_id} [恢复；来源 {change.get('source_archive') or 'archive'}] {restore}"
            details.update({"restored_fact": new_id, "restore_text": restore})
            return _append_active(text, line), details
        raise ExecutorError(f"operation not executable in isolated executor: {op}")

    # ---------- verification ----------
    def _verify(self, before: str, after: str, proposal: Dict[str, Any]) -> Dict[str, Any]:
        bf = {f["fact_id"]: f for f in common.parse_facts(before)}
        af = {f["fact_id"]: f for f in common.parse_facts(after)}
        removed = sorted(set(bf) - set(af))
        if removed:
            raise ExecutorError(f"integrity failure: facts removed: {removed}")
        if before.splitlines()[:1] != after.splitlines()[:1]:
            raise ExecutorError("integrity failure: H1 changed")
        if proposal.get("operation") == "ADD_EVIDENCE":
            change = proposal.get("proposed_change") or {}
            fid = str(change.get("fact_id") or "")
            before_fact = bf.get(fid)
            after_fact = af.get(fid)
            if before_fact is None or after_fact is None:
                raise ExecutorError("add-evidence fact missing after write")
            # The proposition must be unchanged: only the evidence marker may differ.
            def _proposition(core: str) -> str:
                return common.normalize_space(
                    re.sub(r"\s*〈证据：[^〉]*〉", "", core or ""))
            if _proposition(before_fact.get("core") or "") != _proposition(after_fact.get("core") or ""):
                raise ExecutorError("add-evidence changed the proposition core")
        if proposal.get("operation") == "UPDATE_STATUS":
            report = status_transition.build_from_proposal(proposal, before)
            post = status_transition.verify_post_write(before, after, report)
            if not post.get("ok"):
                raise ExecutorError("status transition integrity failure: "
                                    + "; ".join(post.get("errors") or []))
        # Preserved claims for partial supersession must remain verbatim.
        partial = (proposal.get("proposed_change") or {}).get("partial") or {}
        for item in partial.get("preserved_claims") or []:
            q = common.normalize_space(item.get("claim") or item.get("old_quote") or "")
            if q and q not in common.normalize_space(after):
                raise ExecutorError(f"integrity failure: preserved claim lost: {q[:80]}")
        return {"facts_before": len(bf), "facts_after": len(af), "removed_facts": removed,
                "h1_unchanged": True}

    # ---------- execute ----------
    def _readback_match(self, planned: str, readback: str) -> Any:
        """Compare planned text with the backend read-back.

        File backends must match byte-for-byte.  API backends are allowed to
        strip exactly one trailing newline (OpenViking stores the visible body
        that way); that declared normalization is recorded in the transaction
        instead of being treated as a content mismatch.
        """
        if readback == planned:
            return True, readback
        caps = getattr(self.backend, "capabilities", {}) or {}
        if caps.get("trailing_newline_stripped"):
            if planned.endswith("\n") and readback == planned[:-1]:
                return True, planned
        return False, readback

    def execute(self, proposal: Dict[str, Any]) -> Dict[str, Any]:
        self._check_isolation()
        self._validator_guard()
        op = proposal.get("operation")
        if op in MANUAL_REVIEW_OPERATIONS or op not in SUPPORTED_OPERATIONS:
            return {"tx_id": None, "status": "refused_manual_review", "operation": op,
                    "reason": "operation is proposal-only in this phase or not implemented in isolated executor"}
        target_uri = proposal["target_uri"]
        tx_id = "tx-" + proposal["proposal_id"]
        existing = self._load_tx(tx_id)
        if existing and existing.get("status") in ("completed", "rolled_back"):
            return {"tx_id": tx_id, "status": "idempotent_existing", "transaction": existing}
        # Stale-target check before full validation: the target may have changed
        # since the proposal was produced, in which case the proposal must be
        # re-analyzed even if its evidence text happens to survive.
        try:
            current_pre = self.backend.read(target_uri)
        except Exception:
            current_pre = None
        if current_pre is not None and proposal.get("target_sha256"):
            current_pre_sha = common.sha256_text(current_pre)
            if current_pre_sha != proposal["target_sha256"]:
                return {"tx_id": tx_id, "status": "refused_stale",
                        "reason": "target SHA256 changed before validation/write",
                        "expected_sha256": proposal.get("target_sha256"),
                        "current_sha256": current_pre_sha}
        validation = self.validator.validate(proposal)
        if not validation.get("valid"):
            return {"tx_id": None, "status": "refused_validation", "operation": op,
                    "errors": validation.get("errors"), "warnings": validation.get("warnings")}
        lock = self._lock(target_uri)
        try:
            current, current_snapshot = self._read_target(target_uri)
            current_sha = common.sha256_text(current)
            if current_sha != proposal.get("target_sha256"):
                return {"tx_id": tx_id, "status": "refused_stale",
                        "reason": "target SHA256 changed before write",
                        "expected_sha256": proposal.get("target_sha256"),
                        "current_sha256": current_sha}
            expected_revision = None
            if getattr(self.backend, "capabilities", {}).get("conditional_write"):
                expected_revision = (current_snapshot or {}).get("revision")
                if not isinstance(expected_revision, int):
                    raise ExecutorError(
                        "CAS backend did not expose an integer revision; refusing "
                        "to claim a conditional transaction")
            gate_report = None
            if op == "PARTIAL_SUPERSEDE":
                change = proposal.get("proposed_change") or {}
                succ_uri = str(change.get("replacement_uri") or target_uri)
                if succ_uri == target_uri:
                    successor_text = current
                else:
                    successor_text, _ = self._read_target(succ_uri)
                gate_report = self._gate_verify(proposal, current, successor_text)
            elif op == "UPDATE_STATUS":
                gate_report = status_transition.build_from_proposal(proposal, current)
                status_check = status_transition.verify_report(gate_report, current)
                if not status_check.get("valid"):
                    raise ExecutorError("status conservation gate refused the write: "
                                        + "; ".join(status_check.get("errors") or []))
                planned = status_transition.plan_transform(current, gate_report)
                post = status_transition.verify_post_write(current, planned, gate_report)
                if not post.get("ok"):
                    raise ExecutorError("status conservation plan check failed: "
                                        + "; ".join(post.get("errors") or []))
            new_text, details = self._apply(proposal, current)
            if new_text == current:
                rec = {"tx_id": tx_id, "status": "noop", "operation": op,
                       "target_uri": target_uri, "proposal_id": proposal["proposal_id"],
                       "pre_sha256": current_sha, "post_sha256": current_sha,
                       "details": details, "finished_at": common.iso(common.now_utc())}
                self._append_tx(rec)
                return {"tx_id": tx_id, "status": "noop", "transaction": rec}
            verification = self._verify(current, new_text, proposal)
            snapshot = self.snapshot_dir / f"{tx_id}.md"
            common.write_text_atomic(snapshot, current, [str(self.state_dir)])
            started = common.iso(common.now_utc())
            rec = {"tx_id": tx_id, "status": "writing", "operation": op,
                   "target_uri": target_uri, "proposal_id": proposal["proposal_id"],
                   "pre_sha256": current_sha, "snapshot_path": str(snapshot),
                   "started_at": started, "details": details,
                   "pre_snapshot": current_snapshot,
                   "expected_revision": expected_revision,
                   "backend": getattr(self.backend, "kind", "unknown"),
                   "capabilities": getattr(self.backend, "capabilities", {})}
            self._append_tx(rec)
            try:
                if expected_revision is not None:
                    self.backend.write(target_uri, new_text,
                                       expected_revision=expected_revision)
                else:
                    self.backend.write(target_uri, new_text)
                readback = self.backend.read(target_uri)
                readback_sha = common.sha256_text(readback)
                matched, verified_text = self._readback_match(new_text, readback)
                if not matched:
                    raise ExecutorError("post-write read-back mismatch")
                if gate_report is not None:
                    if op == "UPDATE_STATUS":
                        post = status_transition.verify_post_write(
                            current, verified_text, gate_report)
                    else:
                        post = conservation_gate.verify_post_write(
                            current, verified_text, gate_report)
                    if not post.get("ok"):
                        raise ExecutorError(
                            "KSC conservation post-write verification failed: "
                            + "; ".join(post.get("errors") or []))
                # Re-check immediately after write; a concurrent external writer
                # could still change it afterwards, which the next audit detects.
                verification["post_write_readback"] = True
                verification["post_sha256"] = readback_sha
                if gate_report is not None:
                    if op == "UPDATE_STATUS":
                        verification["status_verified"] = True
                        verification["status_report"] = gate_report
                    else:
                        verification["conservation_verified"] = True
                        verification["conservation_relation_id"] = (
                            gate_report.get("relation") or {}).get("relation_id")
                rec.update({"status": "completed", "post_sha256": readback_sha,
                            "finished_at": common.iso(common.now_utc()),
                            "verification": verification})
                self._append_tx(rec)
                return {"tx_id": tx_id, "status": "completed", "transaction": rec}
            except BackendConflict as exc:
                # Conditional write rejected by the server: the revision moved,
                # so nothing was applied and no rollback is needed.
                rec.update({"status": "refused_conflict", "error": str(exc),
                            "finished_at": common.iso(common.now_utc()),
                            "verification": verification})
                self._append_tx(rec)
                return {"tx_id": tx_id, "status": "refused_conflict",
                        "error": str(exc), "transaction": rec}
            except Exception as exc:
                try:
                    self.backend.write(target_uri, current)
                    restored = self.backend.read(target_uri)
                    rolled = common.sha256_text(restored) == current_sha
                except Exception:
                    rolled = False
                rec.update({"status": "failed_rolled_back" if rolled else "failed_rollback_error",
                            "error": str(exc), "finished_at": common.iso(common.now_utc()),
                            "verification": verification})
                self._append_tx(rec)
                return {"tx_id": tx_id, "status": rec["status"], "error": str(exc),
                        "transaction": rec}
        finally:
            self._unlock(lock)

    def execute_many(self, proposals: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        out = []
        for p in proposals:
            try:
                out.append(self.execute(p))
            except Exception as exc:
                out.append({"tx_id": None, "status": "error", "operation": p.get("operation"),
                            "error": str(exc)})
        return out

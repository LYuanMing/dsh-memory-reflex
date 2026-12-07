# -*- coding: utf-8 -*-
"""Pre-write conservation guard for the native MemoryUpdater (isolated).

The production MemoryUpdater applies a full-file PATCH by rendering a candidate
body and writing it.  This guard sits before that write in the isolated
experiment.  It does not change the production updater and it never writes a
memory.  It computes the candidate text with the same PatchOp, compares the
old and candidate atomic facts, and either:

* allows the operation (safe create / additive update),
* refuses a stale operation (the authoritative target changed after the model
  saw it), or
* refuses a destructive/identity-reusing operation and emits review proposals.

No simple old+new concatenation is used.  A refusal leaves the authoritative
topic byte-identical and keeps the original model response as evidence.
"""
from __future__ import annotations

import hashlib
import re
import sys
from pathlib import Path

_ROOT = Path(r"D:/OpenVikingData")
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence

from openviking.session.memory.merge_op.base import FieldType
from openviking.session.memory.merge_op.patch import PatchOp
from openviking.session.memory.utils.memory_file_utils import (
    MemoryFileUtils,
    memory_version_from_fields,
)

from memory_ops.common import parse_facts


def _sha(text: str) -> str:
    return hashlib.sha256(str(text or "").encode("utf-8")).hexdigest()


def _norm(text: str) -> str:
    return re.sub(r"\s+", "", str(text or ""))


def _core_identity(core: Any) -> str:
    """Identity of a fact core for conservation checks.

    An evidence marker appended to an otherwise unchanged proposition is an
    additive provenance update, not a new assertion.  Strip only the trailing
    marker(s); any other edited word still changes the identity.
    """
    text = str(core or "")
    while True:
        stripped = re.sub(r"\s*〈证据：[^〉]*〉\s*$", "", text)
        if stripped == text:
            break
        text = stripped
    return _norm(text)



_EVIDENCE_REF_RE = re.compile(r"〈证据：([^〉]*)〉")


def _evidence_refs(raw: str) -> List[str]:
    refs: List[str] = []
    for group in _EVIDENCE_REF_RE.findall(str(raw or "")):
        for part in re.split(r"[,，;；]\s*", group):
            part = part.strip()
            if part:
                refs.append(part)
    return sorted(set(refs))


def _semantic_delta(old: Dict[str, Any], new: Dict[str, Any],
                    old_raw: str, new_raw: str) -> List[Dict[str, Any]]:
    """Compare the non-propositional semantics of one stable Fact ID.

    The core identity check alone cannot tell an additive evidence citation
    from a removed one, or a harmless label upgrade from a lifecycle/condition
    rewrite.  Return every observed delta with its adjudication severity.
    """
    changes: List[Dict[str, Any]] = []
    old_refs, new_refs = set(_evidence_refs(old_raw)), set(_evidence_refs(new_raw))
    for ref in sorted(old_refs - new_refs):
        changes.append({"kind": "evidence_ref_removed", "severity": "reject", "ref": ref})
    for ref in sorted(new_refs - old_refs):
        changes.append({"kind": "evidence_ref_added", "severity": "info", "ref": ref})
    if old.get("evidence_base") != new.get("evidence_base"):
        changes.append({"kind": "epistemic_base_changed", "severity": "review",
                        "old": old.get("evidence_base"), "new": new.get("evidence_base")})
    if old.get("evidence_verification") != new.get("evidence_verification"):
        # A label change is not independent verification.  Upgrading a report
        # to a tool observation, or changing who verified it, requires an
        # external source binding and authority decision; the writer cannot
        # grant it from the text alone.  Keep both directions in review.
        changes.append({"kind": "epistemic_verification_changed", "severity": "review",
                        "old": old.get("evidence_verification"),
                        "new": new.get("evidence_verification"),
                        "requires": "source_binding_and_authority"})
    if old.get("condition_status") != new.get("condition_status") or old.get("conditions") != new.get("conditions"):
        changes.append({"kind": "conditions_changed", "severity": "review",
                        "old": old.get("conditions"), "new": new.get("conditions"),
                        "old_status": old.get("condition_status"),
                        "new_status": new.get("condition_status")})
    if bool(old.get("superseded")) != bool(new.get("superseded")):
        changes.append({"kind": "lifecycle_superseded_changed", "severity": "review",
                        "old": bool(old.get("superseded")), "new": bool(new.get("superseded"))})
    if old.get("scope") != new.get("scope"):
        changes.append({"kind": "scope_changed", "severity": "review",
                        "old": old.get("scope"), "new": new.get("scope")})
    return changes

def _plain(raw: str, uri: str) -> str:
    # The updater patches old_content.plain_content(), not the serialized
    # wrapper.  Keep the same starting point for the preview.
    try:
        return MemoryFileUtils.read(raw, uri=uri).plain_content()
    except Exception:
        return str(raw or "")


async def preview_content(old_text: str, patch_value: Any) -> str:
    op = PatchOp(FieldType.STRING)
    value = await op.apply(old_text, patch_value)
    return str(value or "")


@dataclass
class GuardDecision:
    target_uri: str
    allowed: bool
    action: str
    reason: str
    stale_snapshot: bool = False
    old_sha256: Optional[str] = None
    current_sha256: Optional[str] = None
    candidate_sha256: Optional[str] = None
    old_facts: int = 0
    candidate_facts: int = 0
    preserved_facts: int = 0
    removed_facts: List[Dict[str, Any]] = field(default_factory=list)
    identity_reuse: List[Dict[str, Any]] = field(default_factory=list)
    identity_migrations: List[Dict[str, Any]] = field(default_factory=list)
    semantic_changes: List[Dict[str, Any]] = field(default_factory=list)
    duplicate_facts: List[Dict[str, Any]] = field(default_factory=list)
    proposals: List[Dict[str, Any]] = field(default_factory=list)
    detail: Dict[str, Any] = field(default_factory=dict)
    reviewed: Dict[str, Dict[str, Any]] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "target_uri": self.target_uri,
            "allowed": self.allowed,
            "action": self.action,
            "reason": self.reason,
            "stale_snapshot": self.stale_snapshot,
            "old_sha256": self.old_sha256,
            "current_sha256": self.current_sha256,
            "candidate_sha256": self.candidate_sha256,
            "old_facts": self.old_facts,
            "candidate_facts": self.candidate_facts,
            "preserved_facts": self.preserved_facts,
            "removed_facts": self.removed_facts,
            "identity_reuse": self.identity_reuse,
            "identity_migrations": self.identity_migrations,
            "semantic_changes": self.semantic_changes,
            "duplicate_facts": self.duplicate_facts,
            "proposals": self.proposals,
            "detail": self.detail,
            "reviewed": self.reviewed,
        }


def _fact_map(text: str) -> Dict[str, Dict[str, Any]]:
    out: Dict[str, Dict[str, Any]] = {}
    for fact in parse_facts(text or ""):
        fid = str(fact.get("fact_id") or "")
        if not fid:
            continue
        out.setdefault(fid, fact)
    return out


def _proposal(uri: str, op: str, reason: str, old: Optional[Dict[str, Any]] = None,
              new: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    body = {
        "operation": op,
        "target_uri": uri,
        "reason": reason,
        "old_fact": (old or {}).get("raw"),
        "new_fact": (new or {}).get("raw"),
        "execution_status": "proposal_only",
        "source": "native_update_guard",
    }
    body["proposal_id"] = "guard-" + _sha(str(body))[:20]
    return body


async def check_operation(op: Any, fs: Any) -> GuardDecision:
    """Check all URIs in one ResolvedOperation before any write."""
    uris = list(getattr(op, "uris", []) or [])
    if not uris:
        return GuardDecision("", False, "review", "operation has no resolved URI")
    # Native MemoryUpdater applies one operation to every URI.  Refuse if any
    # target is stale or destructive; a partial multi-target write is worse.
    decisions: List[GuardDecision] = []
    old_file = getattr(op, "old_memory_file_content", None)
    old_declared = (getattr(old_file, "content", None) or "") if old_file is not None else None
    patch_value = (getattr(op, "memory_fields", {}) or {}).get("content")
    for uri in uris:
        try:
            current_raw = await fs.read_file(uri)
        except Exception:
            current_raw = ""
        current_text = _plain(current_raw, uri) if current_raw else ""
        # Bind the decision to exactly the revision the guard reviewed.  The
        # updater must not re-read and silently rebase onto a newer state.
        try:
            current_file = MemoryFileUtils.read(current_raw, uri=uri) if current_raw else None
            current_revision = memory_version_from_fields(
                current_file.extra_fields if current_file is not None else {}, default=1
            ) if current_file is not None else 0
        except Exception:
            current_revision = None
        reviewed = {"sha256": _sha(current_text), "revision": current_revision}
        old_plain = _plain(old_declared, uri) if old_declared is not None else None
        if old_plain is not None and _sha(old_plain) != _sha(current_text):
            decisions.append(GuardDecision(
                uri, False, "reject_stale_snapshot",
                "model saw a different target revision; applying a stale full-file patch would overwrite newer knowledge",
                stale_snapshot=True, old_sha256=_sha(old_plain), current_sha256=_sha(current_text),
                detail={"declared_old_sha256": _sha(old_plain), "current_sha256": _sha(current_text)},
            ))
            continue
        candidate = await preview_content(current_text, patch_value)
        old_facts = _fact_map(current_text)
        new_facts = _fact_map(candidate)
        preserved = 0
        removed = []
        reused = []
        migrations = []
        semantic_changes = []
        new_by_core: Dict[str, List[Dict[str, Any]]] = {}
        for new_fact in new_facts.values():
            new_by_core.setdefault(_core_identity(new_fact.get("core") or new_fact.get("text") or ""), []).append(new_fact)
        for fid, old in old_facts.items():
            new = new_facts.get(fid)
            old_core = _core_identity(old.get("core") or old.get("text") or "")
            if new is None:
                # Moving the same proposition to a different local Fact ID is
                # an identity migration, not a representation update.  It needs
                # an explicit review because downstream evidence and revisions
                # are bound to the old ID.
                moved = [n for n in new_by_core.get(old_core, []) if n.get("fact_id") != fid] if old_core else []
                if moved:
                    migrations.append({"fact_id": fid, "new_fact_ids": [n.get("fact_id") for n in moved],
                                       "core": old.get("core"), "raw": old.get("raw")})
                    continue
                removed.append({"fact_id": fid, "core": old.get("core"), "raw": old.get("raw")})
            else:
                if old_core == _core_identity(new.get("core")):
                    preserved += 1
                    for change in _semantic_delta(old, new, str(old.get("raw") or ""), str(new.get("raw") or "")):
                        change["fact_id"] = fid
                        semantic_changes.append(change)
                else:
                    reused.append({"fact_id": fid, "old_core": old.get("core"),
                                   "new_core": new.get("core")})
        # Duplicate IDs and exact duplicate statements in candidate.
        ids = [f.get("fact_id") for f in parse_facts(candidate or "")]
        dup_ids = sorted({x for x in ids if ids.count(x) > 1})
        cores: Dict[str, List[str]] = {}
        for fid, fact in new_facts.items():
            cores.setdefault(_norm(fact.get("core")), []).append(fid)
        dup_cores = [{"core": core, "fact_ids": fids} for core, fids in cores.items()
                     if core and len(fids) > 1]
        proposals = []
        for item in removed:
            proposals.append(_proposal(uri, "RESTORE_OR_REVIEW_OLD_FACT",
                                       "old fact disappeared without a bound supersession/correction record",
                                       old={"raw": item.get("raw"), "core": item.get("core")}))
        for item in reused:
            proposals.append(_proposal(uri, "REVIEW_IDENTITY_REUSE",
                                       "same local Fact ID now carries a different proposition",
                                       old={"raw": item.get("old_core")},
                                       new={"raw": item.get("new_core")}))
        for item in migrations:
            proposals.append(_proposal(uri, "REVIEW_IDENTITY_MIGRATION",
                                       "same proposition moved to a different local Fact ID",
                                       old={"raw": item.get("raw")},
                                       new={"raw": ",".join(str(x) for x in item.get("new_fact_ids") or [])}))
        review_changes = [c for c in semantic_changes if c.get("severity") == "review"]
        reject_changes = [c for c in semantic_changes if c.get("severity") == "reject"]
        for change in review_changes + reject_changes:
            proposals.append(_proposal(uri, "REVIEW_SEMANTIC_CHANGE",
                                       str(change.get("kind")),
                                       old={"raw": str(change.get("old") or "")[:500]},
                                       new={"raw": str(change.get("new") or change.get("ref") or "")[:500]}))
        if dup_ids or dup_cores:
            proposals.append(_proposal(uri, "REVIEW_DUPLICATE_FACT",
                                       "candidate contains duplicate Fact ID or semantically identical statements",
                                       new={"raw": str(dup_ids or dup_cores)[:500]}))
        dup_found = bool(dup_ids or dup_cores)
        blocked = bool(removed or reused or migrations or dup_found or reject_changes or review_changes)
        allowed = not blocked
        if allowed:
            action = "allow"
        elif dup_found and not (removed or reused or migrations or reject_changes or review_changes):
            action = "review_duplicate"
        elif review_changes and not (removed or reused or migrations or dup_found or reject_changes):
            action = "review_semantic"
        else:
            action = "reject_destructive"
        reason = ("safe additive/update" if allowed
                  else ("duplicate facts require review" if action == "review_duplicate"
                        else ("semantic metadata change requires review" if action == "review_semantic"
                              else "candidate would remove, re-use or silently rewrite old knowledge without bound evidence")))
        decisions.append(GuardDecision(
            uri, allowed, action, reason,
            old_sha256=_sha(current_text), current_sha256=_sha(current_text),
            candidate_sha256=_sha(candidate), old_facts=len(old_facts),
            candidate_facts=len(new_facts), preserved_facts=preserved,
            removed_facts=removed, identity_reuse=reused,
            identity_migrations=migrations, semantic_changes=semantic_changes,
            duplicate_facts=dup_cores + ([{"duplicate_fact_ids": dup_ids}] if dup_ids else []),
            proposals=proposals,
            detail={"candidate_preview": candidate[:2000]},
            reviewed={uri: reviewed},
        ))
    if len(decisions) == 1:
        return decisions[0]
    # Multi-target operation: expose every decision; only allow all-safe.
    return GuardDecision(
        ",".join(uris), all(d.allowed and d.action == "allow" for d in decisions),
        "allow" if all(d.allowed and d.action == "allow" for d in decisions) else "reject_multi_target",
        "multi-target operation requires every target to be safe",
        removed_facts=[r for d in decisions for r in d.removed_facts],
        identity_reuse=[r for d in decisions for r in d.identity_reuse],
        identity_migrations=[r for d in decisions for r in d.identity_migrations],
        semantic_changes=[r for d in decisions for r in d.semantic_changes],
        duplicate_facts=[r for d in decisions for r in d.duplicate_facts],
        proposals=[p for d in decisions for p in d.proposals],
        detail={"decisions": [d.to_dict() for d in decisions]},
        reviewed={uri: binding for d in decisions for uri, binding in d.reviewed.items()},
    )


def check_delete(delete_uri: str, replacement_uri: Optional[str],
                 upserted_uris: Sequence[str]) -> Dict[str, Any]:
    """Decide whether a native delete has a successful bound replacement.

    A delete is authorised only when this batch wrote the exact replacement
    URI it claims.  Unbound deletes and deletes of a failed/absent
    replacement remain refused.
    """
    upserted = set(upserted_uris or [])
    bound = bool(replacement_uri) and replacement_uri != delete_uri and replacement_uri in upserted
    return {
        "allowed": bound,
        "action": "allow_replacement" if bound else "reject_unbound_delete",
        "delete_uri": delete_uri,
        "replacement_uri": replacement_uri,
        "replacement_upserted": bool(replacement_uri) and replacement_uri in upserted,
    }


async def guarded_apply(updater: Any, operations: Any, ctx: Any, fs: Any, *,
                        extract_context: Any = None, isolation_handler: Any = None):
    """Filter unsafe upserts, then call the real MemoryUpdater on safe ones.

    Returns (result, decisions).  The original operations object is not mutated.
    A refused operation is represented by review proposals, not a write.
    """
    decisions = []
    safe_ops = []
    for op in list(getattr(operations, "upsert_operations", []) or []):
        decision = await check_operation(op, fs)
        decisions.append(decision)
        if decision.allowed and decision.action == "allow":
            # Bind the exact revision the guard reviewed.  The updater checks
            # this before writing and CASes against it; it must never adopt a
            # newer fresh read as a silent rebase.
            setattr(op, "_guard_reviewed", dict(decision.reviewed or {}))
            safe_ops.append(op)
    if not safe_ops:
        class _Empty:
            written_uris = []
            edited_uris = []
            deleted_uris = []
            errors = []
            skipped_operations = []
        return _Empty(), decisions
    guarded = operations.model_copy(deep=True)
    guarded.upsert_operations = safe_ops
    result = await updater.apply_operations(
        guarded, ctx, extract_context=extract_context,
        isolation_handler=isolation_handler,
    )
    return result, decisions

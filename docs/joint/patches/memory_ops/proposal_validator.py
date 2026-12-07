# -*- coding: utf-8 -*-
"""Validation for Phase 5.3-5.5 proposals.

Validation is intentionally strict: a proposal is accepted only when its
target still exists at the recorded SHA256, every current-fact quote is
verbatim, partial supersession preserves at least one claim, and no operation
can delete a fact.
"""
from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any, Dict, List, Optional

from . import common
from .consolidator import ALLOWED_OPERATIONS, FORBIDDEN_OPERATIONS
from .ksc import conservation_gate, status_transition

RISK_BY_OPERATION = {
    "NOOP": "low", "DEDUP_FACT": "low", "CROSS_TOPIC_DEDUP": "medium",
    "REFINE_FACT": "medium", "RESTORE_FACT": "high", "FLAG_CONFLICT": "medium",
    "LINK_TOPICS": "low", "MERGE_TOPICS": "high", "SPLIT_TOPIC": "high",
    "SUPERSEDE_FACT": "high", "CORRECT_FACT": "high", "PARTIAL_SUPERSEDE": "high",
    "UPDATE_STATUS": "medium", "RESOLVE_CONFLICT": "high",
    "REPAIR_PROVENANCE": "low", "REFRESH_ABSTRACT": "medium",
    "REFRESH_DIRECTORY_METADATA": "low", "ADD_EVIDENCE": "low",
}


class ProposalValidator:
    def __init__(self, store: Any, registry: Any, cfg: Dict[str, Any]):
        self.store = store
        self.registry = registry
        self.cfg = cfg

    def _current_doc(self, uri: str) -> Optional[Dict[str, Any]]:
        doc = self.store.doc_for_uri(uri)
        if not doc:
            return None
        path = doc.get("path")
        if path and Path(path).exists():
            text = Path(path).read_text(encoding="utf-8")
            doc = dict(doc)
            doc["sha256"] = common.sha256_text(text)
            doc["text"] = text
        return doc

    def _fact(self, doc: Dict[str, Any], fid: str) -> Optional[Dict[str, Any]]:
        return next((f for f in doc.get("facts") or [] if f.get("fact_id") == fid), None)

    def _quote_ok(self, quote: str, *texts: str) -> bool:
        q = common.normalize_space(quote or "")
        return len(q) >= 4 and any(q in common.normalize_space(t or "") for t in texts)

    def _dir_exists(self, uri: str) -> bool:
        prefix = f"viking://user/{self.store.user_space}/memories/"
        if not (uri or "").startswith(prefix):
            return False
        rel = uri[len(prefix):].strip("/")
        if not rel:
            return False
        return (Path(self.store.root) / rel).is_dir()

    def validate(self, proposal: Dict[str, Any]) -> Dict[str, Any]:
        errors: List[str] = []
        warnings: List[str] = []
        op = proposal.get("operation")
        if op in FORBIDDEN_OPERATIONS:
            errors.append("DELETE_FACT is forbidden")
        if op not in ALLOWED_OPERATIONS:
            errors.append(f"operation not allowed: {op}")
        if proposal.get("execution_status") != "proposal_only":
            errors.append("execution_status must be proposal_only")
        target_uri = proposal.get("target_uri") or ""
        if op == "REFRESH_DIRECTORY_METADATA":
            # Directory sidecars are not topic documents; validate that the
            # directory exists and that the proposal only routes the refresh
            # through a supported maintenance API.  Never edit sidecars directly.
            if not self._dir_exists(target_uri):
                errors.append("target directory not found")
            evidence = proposal.get("evidence") or []
            if not evidence:
                errors.append("evidence is empty")
            change = proposal.get("proposed_change") or {}
            if not change.get("refresh_via") or not change.get("do_not_edit_sidecar_directly"):
                errors.append("directory refresh must name supported API and forbid direct sidecar edits")
            if proposal.get("risk") not in ("low", "medium", "high"):
                errors.append("invalid risk")
            try:
                conf = float(proposal.get("confidence") or 0)
            except Exception:
                conf = -1
            if not (0.0 <= conf <= 1.0):
                errors.append("confidence must be within [0,1]")
            return {"valid": not errors, "errors": errors, "warnings": warnings,
                    "current_sha256": None}
        doc = self._current_doc(target_uri)
        if not doc:
            errors.append("target_uri not found")
            return {"valid": False, "errors": errors, "warnings": warnings}
        current_sha = doc.get("sha256")
        if proposal.get("target_sha256") and proposal["target_sha256"] != current_sha:
            # The OpenViking API exposes the visible knowledge body while the
            # stored file may also carry a server-managed MEMORY_FIELDS trailer.
            # ADD_EVIDENCE does not alter that trailer, so the executor binds
            # the visible-content SHA.  Accept exactly that second identity for
            # ADD_EVIDENCE; all other operations keep the strict raw-file SHA.
            visible_sha = common.sha256_text(
                conservation_gate.strip_managed_fields(doc.get("text") or ""))
            if not (op == "ADD_EVIDENCE"
                    and proposal["target_sha256"] == visible_sha):
                errors.append("target SHA256 changed; proposal is stale")
        evidence = proposal.get("evidence") or []
        if not evidence:
            errors.append("evidence is empty")
        for ev in evidence:
            q = ev.get("quote") or ""
            loc = ev.get("location") or ""
            if "#before" in loc or "archive" in loc.lower():
                continue
            ev_uri = ev.get("uri") or target_uri
            ev_doc = doc if ev_uri == target_uri else self._current_doc(ev_uri)
            if not ev_doc:
                errors.append(f"evidence uri not found: {ev_uri}")
                continue
            if not self._quote_ok(q, ev_doc.get("text") or ""):
                errors.append(f"evidence quote not found in target: {loc}")
        change = proposal.get("proposed_change") or {}
        if op == "ADD_EVIDENCE":
            fid = str(change.get("fact_id") or "")
            ref = str(change.get("evidence_ref") or "").strip()
            fact = self._fact(doc, fid) if fid else None
            if fact is None:
                errors.append("add-evidence fact_id not found")
            if not ref or any(ch in ref for ch in "\n\r<>"):
                errors.append("add-evidence evidence_ref is missing or unsafe")
            elif fact is not None and ref in (fact.get("raw") or ""):
                errors.append("add-evidence evidence_ref already present")
            quote = str(change.get("evidence_quote") or evidence[0].get("quote") or "")
            if not self._quote_ok(quote, doc.get("text") or ""):
                errors.append("add-evidence quote not found in target")
        elif op in ("DEDUP_FACT", "CROSS_TOPIC_DEDUP"):
            if op == "DEDUP_FACT":
                keep = change.get("keep_fact")
                remove = change.get("remove_fact") or change.get("remove_facts")
                if not keep:
                    errors.append("keep_fact missing")
                if not remove:
                    errors.append("remove_fact(s) missing")
                for fid in ([remove] if isinstance(remove, str) else (remove or [])):
                    if self._fact(doc, str(fid)) is None:
                        errors.append(f"remove fact not found: {fid}")
            else:
                # Cross-topic proposals name the duplicate on the target and the
                # canonical fact on another topic; keep_fact/remove_fact are not used.
                duplicate_fid = str(change.get("duplicate_fact") or change.get("remove_fact") or "")
                if not duplicate_fid:
                    errors.append("duplicate_fact missing")
                elif self._fact(doc, duplicate_fid) is None:
                    errors.append(f"duplicate fact not found: {duplicate_fid}")
                cdoc = self._current_doc(change.get("canonical_uri") or "")
                if not cdoc:
                    errors.append("canonical_uri not found")
                elif self._fact(cdoc, str(change.get("canonical_fact"))) is None:
                    errors.append("canonical_fact not found")
        elif op == "SUPERSEDE_FACT":
            old_fid = str(change.get("old_fact") or "")
            old = self._fact(doc, old_fid)
            if not old:
                errors.append("old_fact not found")
            repl_uri = change.get("replacement_uri") or ""
            repl_doc = self._current_doc(repl_uri)
            if not repl_doc or self._fact(repl_doc, str(change.get("replacement_fact") or "")) is None:
                errors.append("replacement fact not found")
        elif op == "PARTIAL_SUPERSEDE":
            old_fid = str(change.get("old_fact") or "")
            old = self._fact(doc, old_fid)
            if not old:
                errors.append("old_fact not found")
                partial = {}
            else:
                partial = change.get("partial") or {}
                sup = partial.get("superseded_claims") or []
                pres = partial.get("preserved_claims") or []
                if not sup:
                    errors.append("partial supersession has no superseded_claims")
                if not pres:
                    errors.append("partial supersession has no preserved_claims")
                for item in sup + pres:
                    q = item.get("old_quote") or item.get("claim") or ""
                    if not self._quote_ok(q, old.get("raw") or "", old.get("core") or ""):
                        errors.append("partial claim quote not found in old fact")
                if len(pres) == 0 and len(sup) == 1 and len(common.fact_core(old.get("raw") or "")) <= 30:
                    warnings.append("single-claim fact marked PARTIAL_SUPERSEDE; whole-fact SUPERSEDE_FACT may be more appropriate")
                if partial.get("old_claim_count") and len(sup) >= int(partial.get("old_claim_count")):
                    errors.append("partial supersession would invalidate all claims")
            # KSC conservation gate: always mandatory for PARTIAL_SUPERSEDE.
            # There is no require_conservation bypass and a caller-supplied
            # report is re-derived from the current store revision, so a
            # fabricated or stale "conserved" report fails validation.
            gate_result = conservation_gate.validate_proposal_conservation(
                self.store, proposal, registry=self.registry)
            errors.extend(gate_result.get("errors") or [])
            warnings.extend(gate_result.get("warnings") or [])
            repl_uri = change.get("replacement_uri") or ""
            if repl_uri and not self._current_doc(repl_uri):
                errors.append("replacement_uri not found")
        elif op == "UPDATE_STATUS":
            st = status_transition.validate_proposal(proposal, doc.get("text") or "")
            errors.extend(st.get("errors") or [])
        elif op == "RESTORE_FACT":
            if not change.get("restore_text"):
                errors.append("restore_text missing")
            if not change.get("requires_evidence_confirmation"):
                warnings.append("restore lacks explicit evidence-confirmation flag")
        elif op in ("REPAIR_PROVENANCE", "REFRESH_ABSTRACT", "REFRESH_DIRECTORY_METADATA"):
            if not change.get("requires_human_confirmation") and not change.get("do_not_edit_sidecar_directly"):
                warnings.append("repair proposal lacks explicit review flag")
        if proposal.get("risk") not in ("low", "medium", "high"):
            errors.append("invalid risk")
        try:
            conf = float(proposal.get("confidence") or 0)
        except Exception:
            conf = -1
        if not 0 <= conf <= 1:
            errors.append("confidence out of range")
        if not proposal.get("reason"):
            errors.append("reason missing")
        return {"valid": not errors, "errors": errors, "warnings": warnings,
                "current_sha256": current_sha, "validated_at": common.iso(common.now_utc())}

    def validate_all(self, proposals: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        out = []
        for p in proposals:
            v = self.validate(p)
            q = dict(p)
            q["validation"] = v
            out.append(q)
        return out

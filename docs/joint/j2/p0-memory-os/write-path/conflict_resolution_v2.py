# -*- coding: utf-8 -*-
"""Safe conflict arbitration for streaming memory updates.

This module is an isolated, reviewable replacement for the
`_kind_priority = {"update": 3, "add": 2, "delete": 1}` block in
`openviking/session/memory/streaming_memory_updater.py`.

Policy
------
* No conflicting URI is silently assigned to one kind.
* `add + update` is merged only when the merge is deterministic:
  disjoint fields, equal values, list unions, or content containment.
  Anything ambiguous becomes a review item.
* `update + delete`, `add + delete` and any three-way conflict always
  become review items; the delete intent and both payloads are preserved.
* A conflicting URI is excluded from automatic apply, while every
  non-conflicting URI in the same commit still applies.
* Each review item carries the full operation/file payload and a stable
  SHA-256 of that payload, so a later operator or reviewer can reproduce the
  decision without relying on a lossy warning string.

The caller is expected to persist `reviews` (the full payloads) somewhere
that is appropriate for the deployment; this module only builds the records.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Tuple

from openviking.session.memory.dataclass import (
    MemoryFile,
    ResolvedOperation,
    ResolvedOperations,
)


def _canonical(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str)


def _hash(value: Any) -> str:
    return hashlib.sha256(_canonical(value).encode("utf-8")).hexdigest()


def _dump(value: Any) -> Any:
    dump = getattr(value, "model_dump", None)
    if callable(dump):
        return dump()
    if isinstance(value, dict):
        return {key: _dump(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_dump(item) for item in value]
    return value


def _merge_value(key: str, left: Any, right: Any) -> Tuple[Any, Optional[str]]:
    """Return (merged, reason-if-ambiguous)."""
    if left == right:
        return left, None
    if left in (None, "", [], {}):
        return right, None
    if right in (None, "", [], {}):
        return left, None
    if key in {"content", "abstract", "overview"} and isinstance(left, str) and isinstance(right, str):
        # A whole-document rewrite may contain the other version. Anything else
        # is a semantic edit that must not be guessed by line concatenation.
        if left in right:
            return right, None
        if right in left:
            return left, None
        return None, "content_diverged"
    if isinstance(left, list) and isinstance(right, list):
        merged: List[Any] = []
        seen = set()
        for item in list(left) + list(right):
            marker = _canonical(item)
            if marker not in seen:
                seen.add(marker)
                merged.append(item)
        return merged, None
    if isinstance(left, dict) and isinstance(right, dict):
        merged = dict(left)
        for key2, value2 in right.items():
            if key2 not in merged:
                merged[key2] = value2
                continue
            value, reason = _merge_value(key2, merged[key2], value2)
            if reason:
                return None, reason
            merged[key2] = value
        return merged, None
    return None, "scalar_conflict"


def _merge_add_update(
    add: ResolvedOperation,
    update: ResolvedOperation,
) -> Tuple[Optional[ResolvedOperation], Optional[str]]:
    if add.memory_type and update.memory_type and add.memory_type != update.memory_type:
        return None, "memory_type_conflict"
    old_add = add.old_memory_file_content
    old_update = update.old_memory_file_content
    if old_add is not None and old_update is not None:
        if old_add.content != old_update.content:
            return None, "old_content_conflict"
    old = old_update if old_update is not None else old_add
    fields: Dict[str, Any] = dict(update.memory_fields or {})
    for key, value in (add.memory_fields or {}).items():
        if key not in fields:
            fields[key] = value
            continue
        merged, reason = _merge_value(key, fields[key], value)
        if reason:
            return None, reason
        fields[key] = merged
    tags: List[str] = []
    for item in list(add.search_tags or []) + list(update.search_tags or []):
        if item not in tags:
            tags.append(item)
    merged_op = update.model_copy(deep=True)
    merged_op.memory_fields = fields
    merged_op.old_memory_file_content = old
    merged_op.uris = list(dict.fromkeys(list(add.uris or []) + list(update.uris or [])))
    merged_op.memory_type = update.memory_type or add.memory_type
    merged_op.search_tags = tags or None
    return merged_op, None


@dataclass
class ConflictResolution:
    operations: ResolvedOperations
    reviews: List[Dict[str, Any]] = field(default_factory=list)
    merged_uris: List[str] = field(default_factory=list)
    reviewed_uris: List[str] = field(default_factory=list)
    stats: Dict[str, int] = field(default_factory=dict)

    def has_reviews(self) -> bool:
        return bool(self.reviews)


def _split_upsert(op: ResolvedOperation) -> List[ResolvedOperation]:
    uris = [uri for uri in (op.uris or []) if uri]
    if len(uris) <= 1:
        return [op]
    out: List[ResolvedOperation] = []
    for uri in uris:
        clone = op.model_copy(deep=True)
        clone.uris = [uri]
        out.append(clone)
    return out


def _delete_record(file: MemoryFile) -> Dict[str, Any]:
    payload = _dump(file)
    return {
        "kind": "delete",
        "sha256": _hash(payload),
        "file": payload,
    }


def _op_record(kind: str, op: ResolvedOperation) -> Dict[str, Any]:
    payload = _dump(op)
    return {
        "kind": kind,
        "sha256": _hash(payload),
        "operation": payload,
    }


def resolve_kind_conflicts(
    groups: Sequence[Tuple[str, ResolvedOperations]],
) -> ConflictResolution:
    """Resolve one commit's per-kind operation batches without silent loss.

    `groups` is `[(kind, ResolvedOperations), ...]` in the same order the
    caller would otherwise merge. Returns a merged `ResolvedOperations` plus
    the full review records for every ambiguous URI.
    """
    upserts: Dict[str, List[Tuple[str, ResolvedOperation]]] = {}
    deletes: Dict[str, List[Tuple[str, MemoryFile]]] = {}
    passthrough: List[ResolvedOperation] = []
    errors: List[str] = []
    links: List[Any] = []
    replacements: Dict[str, str] = {}

    for kind, batch in groups:
        errors.extend(list(batch.errors or []))
        links.extend(list(batch.resolved_links or []))
        replacements.update(dict(batch.delete_replacements or {}))
        for op in list(batch.upsert_operations or []):
            if not op.uris:
                passthrough.append(op)
                continue
            for split in _split_upsert(op):
                for uri in split.uris:
                    upserts.setdefault(uri, []).append((kind, split))
        for file in list(batch.delete_file_contents or []):
            uri = str(file.uri or "")
            if uri:
                deletes.setdefault(uri, []).append((kind, file))

    all_uris = set(upserts) | set(deletes)
    conflicting: Dict[str, List[str]] = {}
    for uri in sorted(all_uris):
        kinds = {kind for kind, _ in upserts.get(uri, [])}
        kinds |= {kind for kind, _ in deletes.get(uri, [])}
        if len(kinds) > 1:
            conflicting[uri] = sorted(kinds)

    merged_ops: List[ResolvedOperation] = list(passthrough)
    merged_deletes: List[MemoryFile] = []
    reviews: List[Dict[str, Any]] = []
    merged_uris: List[str] = []
    reviewed_uris: List[str] = []

    for uri in sorted(all_uris):
        if uri not in conflicting:
            continue
        kinds = conflicting[uri]
        records: List[Dict[str, Any]] = []
        for kind, op in upserts.get(uri, []):
            records.append(_op_record(kind, op))
        for kind, file in deletes.get(uri, []):
            records.append(_delete_record(file))
        merged: Optional[ResolvedOperation] = None
        reason = "conflicting_kinds"
        if kinds == ["add", "update"] and len(upserts.get(uri, [])) == 2 and not deletes.get(uri):
            add_ops = [op for kind, op in upserts[uri] if kind == "add"]
            update_ops = [op for kind, op in upserts[uri] if kind == "update"]
            if len(add_ops) == 1 and len(update_ops) == 1:
                merged, merge_reason = _merge_add_update(add_ops[0], update_ops[0])
                if merge_reason:
                    reason = merge_reason
        if merged is not None:
            merged_ops.append(merged)
            merged_uris.append(uri)
            continue
        reviewed_uris.append(uri)
        reviews.append({
            "uri": uri,
            "kinds": kinds,
            "reason": reason,
            "requires_review": True,
            "payloads": records,
        })

    for uri in sorted(all_uris):
        if uri in conflicting:
            continue
        for _kind, op in upserts.get(uri, []):
            merged_ops.append(op)
        for _kind, file in deletes.get(uri, []):
            merged_deletes.append(file)

    deduped: List[ResolvedOperation] = []
    seen_ops = set()
    for op in merged_ops:
        marker = (_hash(_dump(op)), tuple(op.uris or []))
        if marker in seen_ops:
            continue
        seen_ops.add(marker)
        deduped.append(op)

    return ConflictResolution(
        operations=ResolvedOperations(
            upsert_operations=deduped,
            delete_file_contents=merged_deletes,
            errors=errors,
            resolved_links=links,
            delete_replacements=replacements,
        ),
        reviews=reviews,
        merged_uris=merged_uris,
        reviewed_uris=reviewed_uris,
        stats={
            "conflicting_uris": len(conflicting),
            "merged_uris": len(merged_uris),
            "reviewed_uris": len(reviewed_uris),
            "review_records": len(reviews),
        },
    )

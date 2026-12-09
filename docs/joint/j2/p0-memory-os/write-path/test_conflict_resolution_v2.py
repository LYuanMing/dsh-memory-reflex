# -*- coding: utf-8 -*-
"""Isolated tests for conflict_resolution_v2; no production writes."""
from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from openviking.session.memory.dataclass import (  # noqa: E402
    MemoryFile,
    ResolvedOperation,
    ResolvedOperations,
)
from conflict_resolution_v2 import resolve_kind_conflicts  # noqa: E402

URI = "viking://user/admin/memories/topics/probe/conflict.md"


def make_op(uri=URI, content="", old_content=None, **fields):
    payload = {"content": content}
    payload.update(fields)
    if old_content is None:
        old_content = content or ""
    return ResolvedOperation(
        memory_fields=payload,
        memory_type="topics",
        uris=[uri],
        old_memory_file_content=MemoryFile(uri=uri, content=old_content),
    )


def make_batch(kind_ops, deletes=None):
    return ResolvedOperations(
        upsert_operations=list(kind_ops),
        delete_file_contents=list(deletes or []),
        errors=[],
        resolved_links=[],
        delete_replacements={},
    )


class ConflictResolverTests(unittest.TestCase):
    def test_disjoint_add_update_merges_without_losing_add_only_field(self):
        add = make_op(content="same", add_only="kept")
        update = make_op(content="same", update_only="also")
        result = resolve_kind_conflicts([
            ("add", make_batch([add])),
            ("update", make_batch([update])),
        ])
        self.assertFalse(result.reviews)
        self.assertEqual(len(result.operations.upsert_operations), 1)
        merged = result.operations.upsert_operations[0]
        self.assertEqual(merged.memory_fields["add_only"], "kept")
        self.assertEqual(merged.memory_fields["update_only"], "also")
        self.assertEqual(result.merged_uris, [URI])

    def test_diverged_content_goes_to_review_with_full_hashes(self):
        add = make_op(content="alpha", old_content="base")
        update = make_op(content="beta", old_content="base")
        result = resolve_kind_conflicts([
            ("add", make_batch([add])),
            ("update", make_batch([update])),
        ])
        self.assertEqual(len(result.operations.upsert_operations), 0)
        self.assertEqual(result.reviewed_uris, [URI])
        self.assertEqual(len(result.reviews), 1)
        review = result.reviews[0]
        self.assertEqual(review["reason"], "content_diverged")
        self.assertEqual(len(review["payloads"]), 2)
        self.assertEqual({item["kind"] for item in review["payloads"]}, {"add", "update"})
        self.assertTrue(all(len(item["sha256"]) == 64 for item in review["payloads"]))
        self.assertIn("alpha", json.dumps(review, ensure_ascii=False))
        self.assertIn("beta", json.dumps(review, ensure_ascii=False))

    def test_update_delete_preserves_delete_intent(self):
        update = make_op(content="new")
        delete = MemoryFile(uri=URI, content="old", memory_type="topics")
        result = resolve_kind_conflicts([
            ("update", make_batch([update])),
            ("delete", make_batch([], [delete])),
        ])
        self.assertEqual(len(result.operations.upsert_operations), 0)
        self.assertEqual(len(result.operations.delete_file_contents), 0)
        review = result.reviews[0]
        self.assertEqual(review["kinds"], ["delete", "update"])
        self.assertEqual(review["reason"], "conflicting_kinds")
        self.assertIn("delete", {item["kind"] for item in review["payloads"]})

    def test_add_delete_preserves_both_payloads(self):
        add = make_op(content="new")
        delete = MemoryFile(uri=URI, content="old", memory_type="topics")
        result = resolve_kind_conflicts([
            ("add", make_batch([add])),
            ("delete", make_batch([], [delete])),
        ])
        self.assertEqual(len(result.reviews), 1)
        self.assertEqual(result.reviews[0]["kinds"], ["add", "delete"])
        self.assertEqual(len(result.reviews[0]["payloads"]), 2)

    def test_three_way_conflict_always_reviews(self):
        add = make_op(content="same", add_only="a")
        update = make_op(content="same", update_only="u")
        delete = MemoryFile(uri=URI, content="old", memory_type="topics")
        result = resolve_kind_conflicts([
            ("add", make_batch([add])),
            ("update", make_batch([update])),
            ("delete", make_batch([], [delete])),
        ])
        self.assertEqual(result.reviews[0]["kinds"], ["add", "delete", "update"])
        self.assertEqual(len(result.reviews[0]["payloads"]), 3)

    def test_nonconflicting_uris_still_apply(self):
        other = "viking://user/admin/memories/topics/probe/other.md"
        result = resolve_kind_conflicts([
            ("add", make_batch([make_op(uri=URI, content="a")])),
            ("update", make_batch([make_op(uri=other, content="b")])),
        ])
        self.assertFalse(result.reviews)
        self.assertEqual({op.uris[0] for op in result.operations.upsert_operations}, {URI, other})

    def test_identical_add_update_is_deduped(self):
        add = make_op(content="same", x="1")
        update = make_op(content="same", x="1")
        result = resolve_kind_conflicts([
            ("add", make_batch([add])),
            ("update", make_batch([update])),
        ])
        self.assertFalse(result.reviews)
        self.assertEqual(len(result.operations.upsert_operations), 1)
        self.assertEqual(result.operations.upsert_operations[0].memory_fields["x"], "1")

    def test_review_payload_hashes_are_stable(self):
        groups = [
            ("update", make_batch([make_op(content="new")])),
            ("delete", make_batch([], [MemoryFile(uri=URI, content="old", memory_type="topics")])),
        ]
        first = resolve_kind_conflicts(groups)
        second = resolve_kind_conflicts(groups)
        self.assertEqual(
            [item["sha256"] for item in first.reviews[0]["payloads"]],
            [item["sha256"] for item in second.reviews[0]["payloads"]],
        )


if __name__ == "__main__":
    unittest.main()

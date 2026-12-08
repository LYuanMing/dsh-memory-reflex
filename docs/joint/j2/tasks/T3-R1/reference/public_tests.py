import unittest

from dao import RouteRegistry


class PublicContractTests(unittest.TestCase):
    def test_submit_returns_pending_contract(self):
        r = RouteRegistry()
        self.assertEqual(r.submit("r1", 7), {"route_id": "r1", "dao_sequence": 7, "state": "pending", "changed": True})
        self.assertEqual(r.status("r1"), "pending")

    def test_unknown_route_status_and_ack(self):
        r = RouteRegistry()
        self.assertEqual(r.status("missing"), "unknown")
        self.assertEqual(
            r.on_dao_ack("missing", 1, 0),
            {"route_id": "missing", "dao_sequence": 1, "status": 0, "state": "unknown", "changed": False, "reason": "unknown_route"},
        )

    def test_sequence_mismatch_is_noop(self):
        r = RouteRegistry()
        r.submit("r1", 10)
        out = r.on_dao_ack("r1", 11, 0)
        self.assertEqual(out["state"], "pending")
        self.assertEqual(out["changed"], False)
        self.assertEqual(out["reason"], "sequence_mismatch")

    def test_invalid_status_raises_before_unknown_route(self):
        r = RouteRegistry()
        with self.assertRaises(ValueError):
            r.on_dao_ack("missing", 1, 256)
        with self.assertRaises(ValueError):
            r.on_dao_ack("missing", 1, -1)
        with self.assertRaises(ValueError):
            r.on_dao_ack("missing", 1, True)

    def test_duplicate_ack_keeps_first_terminal_state(self):
        r = RouteRegistry()
        r.submit("r1", 12)
        first = r.on_dao_ack("r1", 12, 250)
        self.assertTrue(first["changed"])
        second = r.on_dao_ack("r1", 12, 0)
        self.assertEqual(second["state"], first["state"])
        self.assertEqual(second["changed"], False)
        self.assertEqual(second["reason"], "already_settled")

    def test_resubmit_resets_to_pending(self):
        r = RouteRegistry()
        r.submit("r1", 1)
        r.on_dao_ack("r1", 1, 0)
        out = r.submit("r1", 2)
        self.assertEqual(out["state"], "pending")
        self.assertEqual(r.status("r1"), "pending")


if __name__ == "__main__":
    unittest.main()

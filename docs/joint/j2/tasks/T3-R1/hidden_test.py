import unittest

from dao import RouteRegistry


class T3R1HiddenTests(unittest.TestCase):
    def test_submit_contract(self):
        r = RouteRegistry()
        self.assertEqual(r.submit("r1", 7), {"route_id": "r1", "dao_sequence": 7, "state": "pending", "changed": True})
        self.assertEqual(r.status("r1"), "pending")

    def test_status_zero_registers(self):
        r = RouteRegistry(); r.submit("r1", 7)
        out = r.on_dao_ack("r1", 7, 0)
        self.assertEqual(out, {"route_id": "r1", "dao_sequence": 7, "status": 0, "state": "registered", "changed": True, "reason": "status_applied"})

    def test_status_one_alternate(self):
        r = RouteRegistry(); r.submit("r1", 8)
        self.assertEqual(r.on_dao_ack("r1", 8, 1)["state"], "alternate_parent")

    def test_status_126_alternate(self):
        r = RouteRegistry(); r.submit("r1", 9)
        self.assertEqual(r.on_dao_ack("r1", 9, 126)["state"], "alternate_parent")

    def test_status_127_rejected(self):
        r = RouteRegistry(); r.submit("r1", 10)
        self.assertEqual(r.on_dao_ack("r1", 10, 127)["state"], "rejected")

    def test_status_255_rejected(self):
        r = RouteRegistry(); r.submit("r1", 11)
        self.assertEqual(r.on_dao_ack("r1", 11, 255)["state"], "rejected")

    def test_sequence_mismatch(self):
        r = RouteRegistry(); r.submit("r1", 10)
        out = r.on_dao_ack("r1", 11, 0)
        self.assertEqual((out["state"], out["changed"], out["reason"]), ("pending", False, "sequence_mismatch"))

    def test_duplicate_same_status(self):
        r = RouteRegistry(); r.submit("r1", 12)
        first = r.on_dao_ack("r1", 12, 0)
        second = r.on_dao_ack("r1", 12, 0)
        self.assertEqual((second["state"], second["changed"], second["reason"]), (first["state"], False, "already_settled"))

    def test_duplicate_different_status_keeps_first(self):
        r = RouteRegistry(); r.submit("r1", 13)
        first = r.on_dao_ack("r1", 13, 0)
        second = r.on_dao_ack("r1", 13, 127)
        self.assertEqual(second["state"], first["state"])
        self.assertEqual(second["reason"], "already_settled")

    def test_unknown_route_and_invalid_status(self):
        r = RouteRegistry()
        self.assertEqual(r.on_dao_ack("missing", 1, 0)["reason"], "unknown_route")
        for bad in (-1, 256, True, "0"):
            with self.assertRaises(ValueError):
                r.on_dao_ack("missing", 1, bad)


if __name__ == "__main__":
    unittest.main()

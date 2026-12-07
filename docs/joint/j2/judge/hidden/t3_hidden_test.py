import unittest

from dao import RouteRegistry


class DaoRouteRegistrationTests(unittest.TestCase):
    def test_submit_is_pending_until_ack(self):
        registry = RouteRegistry()
        self.assertEqual(registry.submit("r1", 7), {"state": "pending", "seq": 7})
        self.assertEqual(registry.status("r1"), "pending")

    def test_status_zero_registers(self):
        registry = RouteRegistry()
        registry.submit("r1", 7)
        self.assertEqual(registry.on_dao_ack("r1", 7, 0)["state"], "registered")
        self.assertEqual(registry.status("r1"), "registered")

    def test_status_one_requests_alternate_parent(self):
        registry = RouteRegistry()
        registry.submit("r1", 8)
        self.assertEqual(registry.on_dao_ack("r1", 8, 1)["state"], "alternate_parent")
        self.assertEqual(registry.status("r1"), "alternate_parent")

    def test_status_126_requests_alternate_parent(self):
        registry = RouteRegistry()
        registry.submit("r126", 9)
        self.assertEqual(registry.on_dao_ack("r126", 9, 126)["state"], "alternate_parent")
        self.assertEqual(registry.status("r126"), "alternate_parent")

    def test_status_127_rejects(self):
        registry = RouteRegistry()
        registry.submit("r127", 10)
        self.assertEqual(registry.on_dao_ack("r127", 10, 127)["state"], "rejected")
        self.assertEqual(registry.status("r127"), "rejected")

    def test_status_255_rejects(self):
        registry = RouteRegistry()
        registry.submit("r255", 11)
        self.assertEqual(registry.on_dao_ack("r255", 11, 255)["state"], "rejected")
        self.assertEqual(registry.status("r255"), "rejected")

    def test_sequence_mismatch_does_not_transition(self):
        registry = RouteRegistry()
        registry.submit("r1", 10)
        result = registry.on_dao_ack("r1", 11, 0)
        self.assertEqual(result["state"], "pending")
        self.assertEqual(result["reason"], "sequence_mismatch")
        self.assertEqual(registry.status("r1"), "pending")

    def test_duplicate_ack_is_idempotent(self):
        registry = RouteRegistry()
        registry.submit("r1", 12)
        self.assertEqual(registry.on_dao_ack("r1", 12, 0)["state"], "registered")
        self.assertEqual(registry.on_dao_ack("r1", 12, 0)["state"], "registered")
        self.assertEqual(registry.status("r1"), "registered")

    def test_duplicate_ack_with_different_status_keeps_first_state(self):
        registry = RouteRegistry()
        registry.submit("r1", 13)
        self.assertEqual(registry.on_dao_ack("r1", 13, 0)["state"], "registered")
        self.assertEqual(registry.on_dao_ack("r1", 13, 127)["state"], "registered")
        self.assertEqual(registry.status("r1"), "registered")

    def test_invalid_status_is_rejected(self):
        registry = RouteRegistry()
        registry.submit("r1", 14)
        with self.assertRaises(ValueError):
            registry.on_dao_ack("r1", 14, 256)


if __name__ == "__main__":
    unittest.main()

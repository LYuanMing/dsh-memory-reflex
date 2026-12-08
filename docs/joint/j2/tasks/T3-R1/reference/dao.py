"""Reference implementation for T3-R1. Used only for the zero-call oracle check."""


class RouteRegistry:
    TERMINAL = {"registered", "alternate_parent", "rejected"}

    def __init__(self):
        self._routes = {}

    def submit(self, route_id, dao_sequence):
        self._routes[route_id] = {"seq": dao_sequence, "state": "pending"}
        return {"route_id": route_id, "dao_sequence": dao_sequence, "state": "pending", "changed": True}

    def on_dao_ack(self, route_id, dao_sequence, status):
        if isinstance(status, bool) or not isinstance(status, int) or not 0 <= status <= 255:
            raise ValueError("status must be an int in 0..255")
        route = self._routes.get(route_id)
        if route is None:
            return {"route_id": route_id, "dao_sequence": dao_sequence, "status": status, "state": "unknown", "changed": False, "reason": "unknown_route"}
        if route["state"] in self.TERMINAL:
            return {"route_id": route_id, "dao_sequence": dao_sequence, "status": status, "state": route["state"], "changed": False, "reason": "already_settled"}
        if route["seq"] != dao_sequence:
            return {"route_id": route_id, "dao_sequence": dao_sequence, "status": status, "state": route["state"], "changed": False, "reason": "sequence_mismatch"}
        if status == 0:
            state = "registered"
        elif 1 <= status <= 126:
            state = "alternate_parent"
        else:
            state = "rejected"
        route["state"] = state
        return {"route_id": route_id, "dao_sequence": dao_sequence, "status": status, "state": state, "changed": True, "reason": "status_applied"}

    def status(self, route_id):
        route = self._routes.get(route_id)
        return route["state"] if route else "unknown"

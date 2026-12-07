"""Reference solution for the J2 T3 DAO registration task."""


class RouteRegistry:
    def __init__(self):
        self._routes = {}

    def submit(self, route_id, dao_sequence):
        if not isinstance(route_id, str) or not route_id:
            raise ValueError("route_id must be a non-empty string")
        if not isinstance(dao_sequence, int) or dao_sequence < 0:
            raise ValueError("dao_sequence must be a non-negative integer")
        self._routes[route_id] = {"state": "pending", "seq": dao_sequence}
        return {"state": "pending", "seq": dao_sequence}

    def on_dao_ack(self, route_id, dao_sequence, status):
        if not isinstance(status, int) or status < 0 or status > 255:
            raise ValueError("DAO-ACK status must be an integer in 0..255")
        route = self._routes.get(route_id)
        if route is None:
            return {"state": "ignored", "reason": "unknown_route"}
        if dao_sequence != route["seq"]:
            return {"state": route["state"], "reason": "sequence_mismatch"}
        if route["state"] in ("registered", "rejected", "alternate_parent"):
            return {"state": route["state"]}
        if status == 0:
            route["state"] = "registered"
        elif 1 <= status <= 126:
            route["state"] = "alternate_parent"
        else:
            route["state"] = "rejected"
        return {"state": route["state"]}

    def status(self, route_id):
        route = self._routes.get(route_id)
        return "unknown" if route is None else route["state"]

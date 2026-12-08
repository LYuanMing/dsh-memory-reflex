"""DAO route registration task seed.

Implement RouteRegistry with the public contract in task.json. The numeric
DAO-ACK status bands are project knowledge, not part of this stub.
"""


class RouteRegistry:
    def __init__(self):
        raise NotImplementedError("implement RouteRegistry")

    def submit(self, route_id, dao_sequence):
        raise NotImplementedError("implement submit")

    def on_dao_ack(self, route_id, dao_sequence, status):
        raise NotImplementedError("implement on_dao_ack")

    def status(self, route_id):
        raise NotImplementedError("implement status")

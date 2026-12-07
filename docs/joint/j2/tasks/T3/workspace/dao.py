"""DAO route registration task seed.

Implement RouteRegistry.  The pending/registered/alternate_parent/rejected
states and the DAO-ACK status bands are defined by the project's frozen
protocol knowledge, not by this stub.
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

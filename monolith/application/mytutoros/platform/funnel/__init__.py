"""Page-level funnel events: the first-party record of which screen a person is on.

The gap named in ``docs/operations/launch/WEEK_ONE_METRICS.md`` §7: the funnel steps
(signed up, verified, onboarded, enrolled, activated) already read from their own tables;
what the product could not see was page-level drop-off — the last screen a visit reached
before it stopped. One append-only table answers that.

* ``FUNNEL_EVENT_TYPES`` is the closed vocabulary. ``page_view`` is all a wave-1 client
  needs; a new name arrives with a migration that widens the table's CHECK, exactly the
  way 0029 and 0033 widened the agent event log.
* A screen is the route path as the client serves it (``/signup``, ``/learn/today``),
  validated by shape, not by a route table the backend does not own.
* ``visit_id`` is a client-generated opaque key for one visit: it orders a visit's rows
  without touching the auth session. ``user_id`` rides along only when the request
  carries a session; anonymous screens (``/signup``) stay anonymous here too.
* ``props`` holds flat scalars only, size-capped. The contract for the web side: no user
  content, no addresses, no free text — the event says where someone is, never what they
  said.

Drop-off for a visit is its last row; the funnel numbers come from SQL over this table in
the WEEK_ONE_METRICS style, not from another endpoint.
"""

from mytutoros.platform.funnel.service import FUNNEL_EVENT_TYPES

__all__ = ["FUNNEL_EVENT_TYPES"]

"""MyTutorOS mail relay.

A small, standalone HTTPS front door for identity mail. It renders three fixed
templates and forwards them to one mail provider. It is deliberately not an
open relay: callers must be known installs, sign the canonical body with a
per-install secret, and stay inside per-install, per-recipient and per-IP
limits.
"""

__version__ = "1.0.0"

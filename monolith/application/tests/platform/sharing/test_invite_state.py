"""Invite state is a pure function of the row and the clock. No database is needed."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from mytutoros.platform.sharing.invites import invite_state

NOW = datetime(2026, 11, 10, 12, 0, tzinfo=timezone.utc)


def _invite(**fields):
    base = {"revoked_at": None, "accepted_at": None, "expires_at": NOW + timedelta(days=1)}
    return SimpleNamespace(**{**base, **fields})


@pytest.mark.parametrize(
    ("invite", "state"),
    [
        (None, "invalid"),
        (_invite(), "valid"),
        (_invite(expires_at=NOW + timedelta(seconds=1)), "valid"),
        # expires_at == now is already expired: accept_invite refuses the same boundary.
        (_invite(expires_at=NOW), "expired"),
        (_invite(expires_at=NOW - timedelta(seconds=1)), "expired"),
        (_invite(accepted_at=NOW - timedelta(hours=1)), "accepted"),
        # Accepted is reported before expiry, so a used link reads as used.
        (_invite(accepted_at=NOW, expires_at=NOW - timedelta(days=1)), "accepted"),
        (_invite(revoked_at=NOW - timedelta(hours=1)), "invalid"),
        # Revocation wins over acceptance and expiry, and reads the same as an unknown token.
        (_invite(revoked_at=NOW, accepted_at=NOW), "invalid"),
        (_invite(revoked_at=NOW, expires_at=NOW - timedelta(days=1)), "invalid"),
    ],
)
def test_invite_state_maps_each_row_to_one_public_state(invite, state):
    assert invite_state(invite, NOW) == state

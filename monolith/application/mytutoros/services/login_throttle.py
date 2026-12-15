"""Failed-login throttling for the password login endpoint (audit #103).

Counted in the login path itself, independent of the opt-in security_guard:
bcrypt cost alone leaves online guessing and credential spraying unbounded.

Two budgets, both fixed-window:

- **Pair budget** ``(source, username)``: stops guessing one account from one
  source. Failures from one IP never lock the account for other IPs, so there
  is no global victim-account lockout to weaponize.
- **Source budget**: failures across *all* usernames from one source, which
  catches spraying one breached password across many accounts. A success
  clears only the pair entry - refunding the source budget on success would
  let an attacker who knows one valid pair reset their spray budget at will.

Unknown usernames are counted identically to known ones (the endpoint records
a failure for every rejected attempt), so the refusal carries no
account-existence oracle.

Thresholds are pilot defaults, named here rather than buried at call sites:
5 pair failures / 15 min tolerates fat-fingered passwords while bounding
single-source guessing; 30 source failures / 15 min bounds spraying.

Storage is **in-process state only**: counters reset on restart and are not
shared across workers/processes, so the effective budget is per-process (the
same limitation the opt-in guard documents for its own counters). The
platform identity stack has durable Redis/Postgres limiters, but those are
wired into the platform app, not this API app; swapping this store for a
shared one later keeps the endpoint contract (check / record_failure /
record_success) unchanged.
"""

from __future__ import annotations

import ipaddress
import threading
import time

PAIR_LIMIT = 5
IP_LIMIT = 30
WINDOW_SECONDS = 15 * 60

# Bound lazy-expiry memory: sweeps run when a bucket dict grows past this.
_MAX_TRACKED_SOURCES = 10_000


def _source_key(address: str) -> str:
    """Rate-limit source for a client address.

    Mirrors `mytutoros.platform.clientip.source_key` (the platform identity
    stack's rule, kept identical so both login surfaces key IPv6 sources the
    same way): IPv6 addresses key on their /64 network so one /64 cannot mint
    a fresh budget per address; IPv4-mapped addresses key on the IPv4 form;
    anything else is unchanged.
    """
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return address
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return str(ip.ipv4_mapped)
        return str(ipaddress.ip_network(f"{ip}/64", strict=False).network_address)
    return str(ip)


class LoginThrottle:
    """Fixed-window failure counters for password login attempts."""

    def __init__(self, clock=time.monotonic) -> None:
        self._clock = clock
        self._lock = threading.Lock()
        self._pairs: dict[tuple[str, str], list] = {}
        self._sources: dict[str, list] = {}

    def _live(self, entry: list | None, now: float) -> list | None:
        if entry is None or now - entry[1] >= WINDOW_SECONDS:
            return None
        return entry

    def _sweep(self, now: float) -> None:
        if len(self._sources) <= _MAX_TRACKED_SOURCES:
            return
        self._sources = {
            key: entry for key, entry in self._sources.items() if now - entry[1] < WINDOW_SECONDS
        }
        self._pairs = {
            key: entry for key, entry in self._pairs.items() if now - entry[1] < WINDOW_SECONDS
        }

    def retry_after(self, source: str, username: str) -> int:
        """Seconds until attempts may resume, or 0 when an attempt may proceed.

        Checked *before* credentials are verified, so a refused attempt costs
        the attacker visibility into whether the password was right and costs
        the server no bcrypt work.
        """
        now = self._clock()
        source_key = _source_key(source)
        pair_key = (source_key, (username or "").strip().casefold())
        with self._lock:
            pair = self._live(self._pairs.get(pair_key), now)
            ip_entry = self._live(self._sources.get(source_key), now)
        retry = 0
        if pair is not None and pair[0] >= PAIR_LIMIT:
            retry = max(retry, int(WINDOW_SECONDS - (now - pair[1])) + 1)
        if ip_entry is not None and ip_entry[0] >= IP_LIMIT:
            retry = max(retry, int(WINDOW_SECONDS - (now - ip_entry[1])) + 1)
        return retry

    def record_failure(self, source: str, username: str) -> None:
        now = self._clock()
        source_key = _source_key(source)
        pair_key = (source_key, (username or "").strip().casefold())
        with self._lock:
            self._sweep(now)
            pair = self._live(self._pairs.get(pair_key), now)
            if pair is None:
                self._pairs[pair_key] = [1, now]
            else:
                pair[0] += 1
            ip_entry = self._live(self._sources.get(source_key), now)
            if ip_entry is None:
                self._sources[source_key] = [1, now]
            else:
                ip_entry[0] += 1

    def record_success(self, source: str, username: str) -> None:
        """Clear only the pair budget; the source spray budget deliberately
        survives successes (see module docstring) and decays with its window."""
        pair_key = (
            _source_key(source),
            (username or "").strip().casefold(),
        )
        with self._lock:
            self._pairs.pop(pair_key, None)

    def reset(self) -> None:
        with self._lock:
            self._pairs.clear()
            self._sources.clear()


login_throttle = LoginThrottle()

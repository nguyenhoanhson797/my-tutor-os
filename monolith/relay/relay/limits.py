"""In-memory replay cache and sliding-window rate limits.

One process only: the nonce cache and counters live in this worker's memory, so
the relay must run as a single instance. A second replica would not see the
first one's nonces or counters. Moving to shared state (Redis) is a deliberate
later step, not an accident of this module.
"""

import math
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass


@dataclass(frozen=True)
class RateRefusal:
    scope: str
    retry_after_seconds: int


class SlidingWindow:
    """At most ``limit`` events in the last ``window_seconds``."""

    def __init__(self, limit: int, window_seconds: int, clock: Callable[[], float]):
        self.limit = limit
        self.window_seconds = window_seconds
        self.clock = clock
        self._events: deque[float] = deque()

    def _prune(self, now: float) -> None:
        cutoff = now - self.window_seconds
        while self._events and self._events[0] <= cutoff:
            self._events.popleft()

    def retry_after(self, now: float) -> int:
        self._prune(now)
        if len(self._events) < self.limit or not self._events:
            return 0
        return max(1, math.ceil(self._events[0] + self.window_seconds - now))

    def try_add(self, now: float) -> int:
        """Add one event if allowed; return 0 on success, else the wait in seconds."""
        self._prune(now)
        if len(self._events) >= self.limit:
            return self.retry_after(now)
        self._events.append(now)
        return 0

    def empty(self, now: float) -> bool:
        self._prune(now)
        return not self._events


class RateLimiter:
    """Per-install, per-recipient, per-IP and global limits, checked before a send."""

    def __init__(
        self,
        *,
        clock: Callable[[], float] = time.time,
        install_hourly: int = 5,
        install_daily: int = 20,
        recipient_hourly: int = 3,
        ip_hourly: int = 20,
        global_hourly: int = 100,
        global_daily: int = 250,
    ):
        self.clock = clock
        self.install_hourly = install_hourly
        self.install_daily = install_daily
        self.recipient_hourly = recipient_hourly
        self.ip_hourly = ip_hourly
        self.global_hourly = global_hourly
        self.global_daily = global_daily
        self._install_hour: dict[str, SlidingWindow] = {}
        self._install_day: dict[str, SlidingWindow] = {}
        self._recipient_hour: dict[str, SlidingWindow] = {}
        self._ip_hour: dict[str, SlidingWindow] = {}
        # One bucket for every install together, so a crowd cannot exceed the
        # provider plan even when each install stays within its own limits.
        self._global_hour = SlidingWindow(global_hourly, 3600, clock)
        self._global_day = SlidingWindow(global_daily, 86400, clock)
        self._calls = 0

    def _window(
        self, store: dict[str, SlidingWindow], key: str, limit: int, seconds: int
    ):
        window = store.get(key)
        if window is None:
            window = SlidingWindow(limit, seconds, self.clock)
            store[key] = window
        return window

    def _sweep(self, now: float) -> None:
        for store in (
            self._install_hour,
            self._install_day,
            self._recipient_hour,
            self._ip_hour,
        ):
            for key in [key for key, window in store.items() if window.empty(now)]:
                del store[key]

    def check(self, install_id: str, recipient: str, ip: str) -> RateRefusal | None:
        """Check every limit first, then consume all of them. No partial counting."""
        now = self.clock()
        windows = [
            (
                "install",
                self._window(self._install_hour, install_id, self.install_hourly, 3600),
            ),
            (
                "install",
                self._window(self._install_day, install_id, self.install_daily, 86400),
            ),
            (
                "recipient",
                self._window(
                    self._recipient_hour, recipient, self.recipient_hourly, 3600
                ),
            ),
            ("ip", self._window(self._ip_hour, ip, self.ip_hourly, 3600)),
            ("global", self._global_hour),
            ("global", self._global_day),
        ]
        for scope, window in windows:
            wait = window.retry_after(now)
            if wait:
                return RateRefusal(scope, wait)
        for _scope, window in windows:
            window.try_add(now)
        self._calls += 1
        if self._calls % 256 == 0:
            self._sweep(now)
        return None


class RegistrationLimiter:
    """In-memory limits on first-run registration. Never touches the provider."""

    MONTH_SECONDS = 30 * 86400

    def __init__(
        self,
        *,
        clock: Callable[[], float] = time.time,
        per_ip_daily: int = 3,
        per_ip_monthly: int = 10,
        gap_seconds: int = 60,
        global_daily: int = 50,
    ):
        self.clock = clock
        self.per_ip_daily = per_ip_daily
        self.per_ip_monthly = per_ip_monthly
        self.gap_seconds = gap_seconds
        self.global_daily = global_daily
        self._ip_day: dict[str, SlidingWindow] = {}
        self._ip_month: dict[str, SlidingWindow] = {}
        self._global_day = SlidingWindow(global_daily, 86400, clock)
        self._last: dict[str, float] = {}
        self._calls = 0

    def _window(
        self, store: dict[str, SlidingWindow], key: str, limit: int, seconds: int
    ) -> SlidingWindow:
        window = store.get(key)
        if window is None:
            window = SlidingWindow(limit, seconds, self.clock)
            store[key] = window
        return window

    def _windows(self, ip: str) -> list[tuple[str, SlidingWindow]]:
        return [
            (
                "registration_ip",
                self._window(self._ip_day, ip, self.per_ip_daily, 86400),
            ),
            (
                "registration_ip",
                self._window(
                    self._ip_month, ip, self.per_ip_monthly, self.MONTH_SECONDS
                ),
            ),
            ("registration_global", self._global_day),
        ]

    def _touch(self, now: float) -> None:
        self._calls += 1
        if self._calls % 256:
            return
        cutoff = now - self.MONTH_SECONDS
        for store in (self._ip_day, self._ip_month):
            for key in [key for key, window in store.items() if window.empty(now)]:
                del store[key]
        for key in [key for key, seen in self._last.items() if seen <= cutoff]:
            del self._last[key]

    def try_register(self, ip: str) -> RateRefusal | None:
        """One registration attempt from *ip*: check every limit, then consume all."""
        now = self.clock()
        self._touch(now)
        last = self._last.get(ip)
        if last is not None and self.gap_seconds > 0 and now - last < self.gap_seconds:
            wait = math.ceil(self.gap_seconds - (now - last))
            return RateRefusal("registration_gap", max(1, wait))
        windows = self._windows(ip)
        for scope, window in windows:
            wait = window.retry_after(now)
            if wait:
                return RateRefusal(scope, wait)
        for _scope, window in windows:
            window.try_add(now)
        self._last[ip] = now
        return None

    def note_duplicate(self, ip: str) -> None:
        """An idempotent repeat still counts against the daily/monthly allowances.

        The repeat never consumes the gap: it is the same registration arriving
        twice (a lost response), not a second one, and must not lock another
        install behind the same address out of its 60 s window.
        """
        now = self.clock()
        for _scope, window in self._windows(ip):
            window.try_add(now)


class NonceCache:
    """A nonce may be used once per install until its TTL expires."""

    def __init__(self, ttl_seconds: int = 600, clock: Callable[[], float] = time.time):
        self.ttl_seconds = ttl_seconds
        self.clock = clock
        self._seen: dict[str, float] = {}

    def _prune(self, now: float) -> None:
        if len(self._seen) < 1024:
            return
        for key in [key for key, expiry in self._seen.items() if expiry <= now]:
            del self._seen[key]

    def claim(self, install_id: str, nonce: str) -> bool:
        """True when this nonce is fresh; it is then remembered."""
        now = self.clock()
        self._prune(now)
        key = install_id + "\x00" + nonce
        expiry = self._seen.get(key)
        if expiry is not None and expiry > now:
            return False
        self._seen[key] = now + self.ttl_seconds
        return True

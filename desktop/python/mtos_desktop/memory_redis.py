"""An in-process stand-in for the Redis commands the rate limiter uses.

The desktop has one learner on one machine, so the rate limits only need to hold for the life of
the process. This is the same choice the legacy desktop made with REDIS_URL=memory://. The
product's RateLimiter (mytutoros/platform/ratelimit.py) is unchanged; it receives this object in
place of a redis.Redis client. Only the methods that RateLimiter calls are implemented.
"""

import math
import threading
import time


class _Pipeline:
    def __init__(self, store):
        self._store = store
        self._calls = []

    def incr(self, name, amount=1):
        self._calls.append(("incr", name, amount))
        return self

    def expire(self, name, seconds, nx=False):
        self._calls.append(("expire", name, seconds, nx))
        return self

    def execute(self):
        results = []
        for call in self._calls:
            if call[0] == "incr":
                results.append(self._store.incr(call[1], call[2]))
            else:
                results.append(self._store.expire(call[1], call[2], nx=call[3]))
        self._calls = []
        return results


class MemoryRedis:
    """Counters and expiring keys held in a dict, guarded by a lock."""

    def __init__(self, clock=time.monotonic):
        self._clock = clock
        self._lock = threading.Lock()
        # name -> [value, expires_at or None]
        self._data = {}

    def _live(self, name):
        entry = self._data.get(name)
        if entry is None:
            return None
        expires_at = entry[1]
        if expires_at is not None and expires_at <= self._clock():
            del self._data[name]
            return None
        return entry

    def ping(self):
        return True

    def pipeline(self, transaction=True):
        return _Pipeline(self)

    def incr(self, name, amount=1):
        with self._lock:
            entry = self._live(name)
            if entry is None:
                entry = [0, None]
                self._data[name] = entry
            entry[0] = int(entry[0]) + amount
            return entry[0]

    def expire(self, name, seconds, nx=False):
        with self._lock:
            entry = self._live(name)
            if entry is None:
                return False
            if nx and entry[1] is not None:
                return False
            entry[1] = self._clock() + int(seconds)
            return True

    def ttl(self, name):
        with self._lock:
            entry = self._live(name)
            if entry is None:
                return -2
            if entry[1] is None:
                return -1
            return max(0, math.ceil(entry[1] - self._clock()))

    def set(self, name, value, ex=None):
        with self._lock:
            expires_at = None if ex is None else self._clock() + int(ex)
            self._data[name] = [value, expires_at]
            return True

    def delete(self, *names):
        with self._lock:
            removed = 0
            for name in names:
                if self._live(name) is not None:
                    del self._data[name]
                    removed += 1
            return removed

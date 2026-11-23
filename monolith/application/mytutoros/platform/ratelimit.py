"""Redis fixed-window rate limits for authentication and invitation endpoints."""

from dataclasses import dataclass
import time

import redis

from mytutoros.platform.config import ConfigError
from mytutoros.platform.errors import PlatformError

KEY_PREFIX = "mt:rl:"
SIGN_IN_FAILURES_BEFORE_LOCK = 10
SIGN_IN_LOCK_CAP_SECONDS = 30


def lock_seconds(failures):
    """Delay set by the failure that reaches the lock: 1, 2, 4 ... seconds, capped at 30."""
    return min(SIGN_IN_LOCK_CAP_SECONDS, 2 ** (failures - SIGN_IN_FAILURES_BEFORE_LOCK - 1))


@dataclass(frozen=True)
class RateDecision:
    allowed: bool
    retry_after: int = 0
    unavailable: bool = False


class RateLimiter:
    def __init__(self, redis_client, *, fail_closed=True):
        self.redis = redis_client
        self.fail_closed = fail_closed

    def require_ready(self, *, attempts=5, delay_seconds=1.0):
        """Raise ConfigError unless Redis answers PING.

        Called at startup for the free and scale profiles: a rate-limit store that is
        configured but unreachable must fail the boot, not leave a container that
        reports healthy while every sign-in answers 503. The Redis URL and the
        provider error are left out of the message, because both can carry credentials.
        """
        last_error = None
        for _ in range(max(1, attempts)):
            try:
                self.redis.ping()
                return
            except redis.RedisError as exc:
                last_error = exc
                if delay_seconds:
                    time.sleep(delay_seconds)
        raise ConfigError(
            "PLATFORM_REDIS_URL is set but Redis does not answer PING; refusing to start"
        ) from last_error

    def hit(self, key, limit, window_seconds):
        name = KEY_PREFIX + key
        try:
            pipe = self.redis.pipeline(transaction=True)
            pipe.incr(name)
            pipe.expire(name, window_seconds, nx=True)
            count, _ = pipe.execute()
            if count <= limit:
                return RateDecision(allowed=True)
            ttl = self.redis.ttl(name)
        except redis.RedisError:
            return RateDecision(
                allowed=not self.fail_closed,
                retry_after=window_seconds,
                unavailable=self.fail_closed,
            )
        return RateDecision(allowed=False, retry_after=max(int(ttl), 1))

    def count_failure(self, name, window_seconds):
        try:
            pipe = self.redis.pipeline(transaction=True)
            pipe.incr(KEY_PREFIX + name)
            pipe.expire(KEY_PREFIX + name, window_seconds, nx=True)
            failures, _ = pipe.execute()
        except redis.RedisError:
            self._store_error()
            return 0
        return int(failures)

    def lock_remaining(self, name):
        try:
            ttl = self.redis.ttl(KEY_PREFIX + name)
        except redis.RedisError:
            self._store_error()
            return 0
        return max(int(ttl), 0)

    def start_lock(self, name, seconds):
        try:
            self.redis.set(KEY_PREFIX + name, 1, ex=seconds)
        except redis.RedisError:
            self._store_error()

    def clear(self, *names):
        try:
            self.redis.delete(*(KEY_PREFIX + name for name in names))
        except redis.RedisError:
            self._store_error()

    def _store_error(self):
        if self.fail_closed:
            raise PlatformError("service_unavailable", "Rate limit store unavailable")


def enforce(limiter, key, limit, window_seconds):
    decision = limiter.hit(key, limit, window_seconds)
    if decision.allowed:
        return
    if decision.unavailable:
        raise PlatformError("service_unavailable", "Rate limit store unavailable")
    raise PlatformError(
        "rate_limited",
        "Too many attempts. Try again later.",
        details={"retry_after_seconds": decision.retry_after},
    )

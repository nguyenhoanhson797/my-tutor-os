import os
import time
from uuid import uuid4

import pytest
import redis

from mytutoros.platform.clientip import source_key
from mytutoros.platform.errors import PlatformError
from mytutoros.platform.ratelimit import KEY_PREFIX, RateLimiter, enforce, lock_seconds


def test_source_key_shares_an_ipv6_slash_64_and_keeps_ipv4():
    # Two addresses in one /64 share a sign-in source; another /64 is independent.
    assert source_key("2001:db8:1:2:3:4:5:6") == source_key("2001:db8:1:2:9:9:9:9")
    assert source_key("2001:db8:1:2::1") != source_key("2001:db8:1:3::1")
    # IPv4 is unchanged, and a non-address passes through untouched.
    assert source_key("198.51.100.7") == "198.51.100.7"
    assert source_key("unknown") == "unknown"
    # An IPv4-mapped IPv6 literal is still that IPv4 source, not one shared /64.
    assert source_key("::ffff:198.51.100.7") == "198.51.100.7"


@pytest.fixture
def redis_client():
    url = os.environ.get("PLATFORM_REDIS_URL")
    if not url:
        pytest.skip("Explicit Redis test URL required")
    client = redis.Redis.from_url(url)
    yield client
    client.close()


@pytest.fixture
def key(redis_client):
    subject = "test:" + uuid4().hex
    yield subject
    redis_client.delete(KEY_PREFIX + subject)


def test_fourth_hit_in_window_is_denied(redis_client, key):
    limiter = RateLimiter(redis_client)
    decisions = [limiter.hit(key, 3, 60) for _ in range(3)]
    assert all(decision.allowed for decision in decisions)
    denied = limiter.hit(key, 3, 60)
    assert denied.allowed is False
    assert denied.retry_after > 0


def test_window_resets(redis_client, key):
    limiter = RateLimiter(redis_client)
    assert limiter.hit(key, 1, 1).allowed is True
    assert limiter.hit(key, 1, 1).allowed is False
    time.sleep(1.5)
    assert limiter.hit(key, 1, 1).allowed is True


class UnavailableRedis:
    def pipeline(self, transaction=True):
        raise redis.ConnectionError("unavailable")

    def ttl(self, name):
        raise redis.ConnectionError("unavailable")


def test_redis_unavailable_fails_closed():
    decision = RateLimiter(UnavailableRedis()).hit("any", 10, 60)
    assert decision.allowed is False
    assert decision.unavailable is True


def test_redis_unavailable_can_fail_open_when_configured():
    decision = RateLimiter(UnavailableRedis(), fail_closed=False).hit("any", 10, 60)
    assert decision.allowed is True


def test_enforce_raises_rate_limited_without_echoing_key(redis_client, key):
    limiter = RateLimiter(redis_client)
    enforce(limiter, key, 1, 60)
    with pytest.raises(PlatformError) as raised:
        enforce(limiter, key, 1, 60)
    assert raised.value.code == "rate_limited"
    assert raised.value.status_code == 429
    assert raised.value.details["retry_after_seconds"] > 0
    assert "retry_after" not in raised.value.details
    assert key not in raised.value.message


def test_enforce_reports_unavailable_store_as_service_unavailable():
    with pytest.raises(PlatformError) as raised:
        enforce(RateLimiter(UnavailableRedis()), "any", 10, 60)
    assert raised.value.code == "service_unavailable"
    assert raised.value.status_code == 503


def test_sign_in_lock_doubles_from_one_second_and_caps_at_thirty():
    assert [lock_seconds(failures) for failures in (11, 12, 13, 14, 15, 16, 40)] == [
        1,
        2,
        4,
        8,
        16,
        30,
        30,
    ]

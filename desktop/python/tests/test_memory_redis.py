import unittest

from mtos_desktop.memory_redis import MemoryRedis


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


class MemoryRedisTests(unittest.TestCase):
    def setUp(self):
        self.clock = Clock()
        self.redis = MemoryRedis(clock=self.clock)

    def test_pipeline_counts_and_sets_window_once(self):
        pipe = self.redis.pipeline(transaction=True)
        pipe.incr("mt:rl:a")
        pipe.expire("mt:rl:a", 60, nx=True)
        count, _ = pipe.execute()
        self.assertEqual(count, 1)
        pipe = self.redis.pipeline(transaction=True)
        pipe.incr("mt:rl:a")
        pipe.expire("mt:rl:a", 60, nx=True)
        count, expired = pipe.execute()
        self.assertEqual(count, 2)
        self.assertFalse(expired, "nx must not extend an existing window")
        self.assertEqual(self.redis.ttl("mt:rl:a"), 60)

    def test_window_expires_and_counter_restarts(self):
        self.redis.pipeline().incr("k").expire("k", 10, nx=True).execute()
        self.clock.now += 11
        self.assertEqual(self.redis.ttl("k"), -2)
        self.assertEqual(self.redis.incr("k"), 1)

    def test_set_with_ttl_and_delete(self):
        self.redis.set("lock", 1, ex=5)
        self.assertEqual(self.redis.ttl("lock"), 5)
        self.assertEqual(self.redis.delete("lock", "missing"), 1)
        self.assertEqual(self.redis.ttl("lock"), -2)

    def test_ttl_without_expiry_is_minus_one(self):
        self.redis.incr("plain")
        self.assertEqual(self.redis.ttl("plain"), -1)

    def test_ping_answers(self):
        self.assertTrue(self.redis.ping())


if __name__ == "__main__":
    unittest.main()

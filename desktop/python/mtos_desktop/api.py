"""Uvicorn factory for the desktop API: the product's platform app with in-process rate limits.

Started as `uvicorn mtos_desktop.api:create_app --factory`. Everything else (routes, policy, the
agent gateway) comes from mytutoros.app.platform_agent, exactly as in the product.
"""

from mtos_desktop.memory_redis import MemoryRedis


def create_app():
    from mytutoros.app.platform_agent import create_app as create_platform_app
    from mytutoros.platform.ratelimit import RateLimiter

    return create_platform_app(rate_limiter=RateLimiter(MemoryRedis()))

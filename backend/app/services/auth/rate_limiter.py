from __future__ import annotations

import logging
import math
import threading
import time
import uuid
from collections import defaultdict, deque
from typing import Protocol

from fastapi import HTTPException, Request, status
from redis import Redis
from redis.exceptions import RedisError

from app.config import Settings

logger = logging.getLogger("evolv.rate_limiter")

# Atomic Redis sliding-window script:
# KEYS[1] = sorted-set key
# ARGV[1] = now_ms, ARGV[2] = window_ms, ARGV[3] = max_attempts, ARGV[4] = unique_member
# Returns: {allowed (1|0), retry_after_seconds}
_SLIDING_WINDOW_LUA = """
local key = KEYS[1]
local now_ms = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local max_attempts = tonumber(ARGV[3])
local member = ARGV[4]
local cutoff = now_ms - window_ms

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
local count = redis.call('ZCARD', key)
if count >= max_attempts then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retry_ms = window_ms
  if oldest[2] then
    retry_ms = math.max(1000, (tonumber(oldest[2]) + window_ms) - now_ms)
  end
  return {0, math.ceil(retry_ms / 1000)}
end

redis.call('ZADD', key, now_ms, member)
redis.call('PEXPIRE', key, window_ms)
return {1, 0}
"""


class RateLimiterBackend(Protocol):
    """Abstract rate-limiter backend contract."""

    def check(self, key: str, *, max_attempts: int, window_seconds: int) -> None: ...

    def ping(self) -> bool: ...

    def reset(self) -> None: ...


class InMemorySlidingWindowRateLimiter:
    """
    Thread-safe in-process sliding-window rate limiter for local development and unit tests.

    Never permitted in APP_ENV='production'.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str, *, max_attempts: int, window_seconds: int) -> None:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            bucket = self._buckets[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= max_attempts:
                retry_after = max(1, math.ceil(bucket[0] + window_seconds - now))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many authentication attempts. Please try again later.",
                    headers={"Retry-After": str(retry_after)},
                )
            bucket.append(now)

    def ping(self) -> bool:
        return True

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


class RedisSlidingWindowRateLimiter:
    """
    Atomic Redis-backed sliding-window rate limiter safe across multiple workers/instances.

    Fail-closed policy: when `fail_closed=True` and Redis is unreachable, protected
    auth endpoints return HTTP 503 rather than silently bypassing rate limits.
    """

    def __init__(self, redis_url: str, *, fail_closed: bool = True) -> None:
        self._client = Redis.from_url(
            redis_url,
            decode_responses=True,
            socket_connect_timeout=2,
            socket_timeout=2,
        )
        self._fail_closed = fail_closed
        self._script = self._client.register_script(_SLIDING_WINDOW_LUA)

    def check(self, key: str, *, max_attempts: int, window_seconds: int) -> None:
        now_ms = int(time.time() * 1000)
        window_ms = int(window_seconds * 1000)
        member = f"{now_ms}:{uuid.uuid4().hex}"
        namespaced_key = f"evolv:rl:{key}"
        try:
            result = self._script(
                keys=[namespaced_key],
                args=[now_ms, window_ms, max_attempts, member],
            )
            allowed = int(result[0])
            retry_after = max(1, int(result[1])) if len(result) > 1 else window_seconds
        except (RedisError, OSError, ValueError) as exc:
            logger.error("Redis rate-limiter failure (%s)", type(exc).__name__)
            if self._fail_closed:
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail="Authentication rate limiter is temporarily unavailable.",
                ) from exc
            return

        if allowed == 0:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many authentication attempts. Please try again later.",
                headers={"Retry-After": str(retry_after)},
            )

    def ping(self) -> bool:
        try:
            return bool(self._client.ping())
        except (RedisError, OSError):
            return False

    def reset(self) -> None:
        # Only used in isolated test environments.
        for key in self._client.scan_iter(match="evolv:rl:*"):
            self._client.delete(key)


auth_rate_limiter = InMemorySlidingWindowRateLimiter()
_redis_limiters_lock = threading.Lock()
_redis_limiters: dict[tuple[str, bool], RedisSlidingWindowRateLimiter] = {}


def get_rate_limiter(settings: Settings) -> RateLimiterBackend:
    """Resolve configured rate limiter without allowing in-memory fallback in production."""
    if settings.RATE_LIMIT_BACKEND == "redis":
        if not settings.REDIS_URL:
            raise RuntimeError("REDIS_URL must be configured for Redis rate limiting.")
        cache_key = (settings.REDIS_URL, settings.RATE_LIMIT_FAIL_CLOSED)
        with _redis_limiters_lock:
            limiter = _redis_limiters.get(cache_key)
            if limiter is None:
                limiter = RedisSlidingWindowRateLimiter(
                    settings.REDIS_URL,
                    fail_closed=settings.RATE_LIMIT_FAIL_CLOSED,
                )
                _redis_limiters[cache_key] = limiter
            return limiter

    if settings.APP_ENV == "production":
        raise RuntimeError("In-memory rate limiting is forbidden in production.")
    return auth_rate_limiter


def extract_client_ip(request: Request, settings: Settings) -> str:
    """
    Extract client IP safely.

    Only trusts X-Forwarded-For when `AUTH_TRUST_PROXY_HEADERS` is explicitly True.
    """
    if settings.AUTH_TRUST_PROXY_HEADERS:
        forwarded_for = request.headers.get("X-Forwarded-For")
        if forwarded_for:
            first_hop = forwarded_for.split(",")[0].strip()
            if first_hop:
                return first_hop
    if request.client and request.client.host:
        return request.client.host
    return "unknown"

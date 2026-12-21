"""Simple in-memory sliding-window rate limiter for auth endpoints."""

from __future__ import annotations

from collections import deque
import time


class SlidingWindowRateLimiter:
    """Per-key sliding-window request limiter."""

    def __init__(self, max_attempts: int = 10, window_seconds: int = 60) -> None:
        self._max_attempts = max_attempts
        self._window_seconds = window_seconds
        self._buckets: dict[str, deque[float]] = {}

    def check(self, key: str) -> tuple[bool, int]:
        """Return ``(allowed, retry_after_seconds)`` and record the attempt."""
        now = time.monotonic()
        cutoff = now - self._window_seconds
        bucket = self._buckets.setdefault(key, deque())
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if len(bucket) >= self._max_attempts:
            retry_after = max(1, int(bucket[0] + self._window_seconds - now) + 1)
            return False, retry_after
        bucket.append(now)
        # Keep memory bounded if many distinct IPs appear
        if len(self._buckets) > 4096:
            stale = [k for k, v in self._buckets.items() if not v or v[-1] <= cutoff]
            for k in stale:
                self._buckets.pop(k, None)
        return True, 0

    def reset(self, key: str | None = None) -> None:
        if key is None:
            self._buckets.clear()
        else:
            self._buckets.pop(key, None)

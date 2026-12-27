"""Shared dependency injection modules for FastAPI."""

from __future__ import annotations

from datetime import datetime, timezone

import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer

from app.database import execute_query, fetch_one
from app.services.aria2 import Aria2Client
from app.services.auth import AuthService

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")
auth_service = AuthService()

_LAST_USED_THROTTLE_SECONDS = 60.0


def _should_update_last_used(raw_ts: str | None, now: datetime) -> bool:
    if not raw_ts:
        return True
    try:
        prev = datetime.fromisoformat(raw_ts)
    except ValueError:
        return True
    if prev.tzinfo is None:
        prev = prev.replace(tzinfo=timezone.utc)
    return (now - prev).total_seconds() >= _LAST_USED_THROTTLE_SECONDS


async def get_current_user(token: str = Depends(oauth2_scheme)) -> str:
    """Decode and validate a JWT from the request header, honoring token revocation."""
    try:
        payload = AuthService.decode_token(token)
        username: str | None = payload.get("sub")
        if not username:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid token: missing subject",
                headers={"WWW-Authenticate": "Bearer"},
            )
        jti = payload.get("jti")
        if jti:
            row = await fetch_one(
                "SELECT id, revoked_at, last_used_at FROM api_tokens WHERE jti = ?", (jti,)
            )
            if row is None or row["revoked_at"] is not None:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="API token has been revoked",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            now = datetime.now(timezone.utc)
            if _should_update_last_used(row.get("last_used_at"), now):
                await execute_query(
                    "UPDATE api_tokens SET last_used_at = ? WHERE id = ?",
                    (now.isoformat(), row["id"]),
                )
        return username
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token has expired",
            headers={"WWW-Authenticate": "Bearer"},
        )
    except jwt.InvalidTokenError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )

def get_auth_service() -> AuthService:
    """Get the AuthService instance."""
    return auth_service

def get_aria2_client(request: Request) -> Aria2Client:
    """Get the active Aria2Client from application state."""
    client = getattr(request.app.state, "aria2", None)
    if client is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Aria2 client not initialized",
        )
    return client

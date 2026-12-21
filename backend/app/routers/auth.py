"""FastAPI router for authentication and setup."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from app.database import execute_query, fetch_all, fetch_one
from app.schemas.auth import (
    LoginRequest,
    TokenResponse,
    UserResponse,
    SetupRequest,
    ChangePasswordRequest,
)
from app.services.auth import AuthService
from app.services.rate_limit import SlidingWindowRateLimiter
from app.dependencies import get_current_user, get_auth_service

router = APIRouter(prefix="/auth", tags=["auth"])
login_limiter = SlidingWindowRateLimiter(max_attempts=10, window_seconds=60)
setup_limiter = SlidingWindowRateLimiter(max_attempts=5, window_seconds=60)


class CreateApiTokenRequest(BaseModel):
    label: str = Field(default="Browser Extension", min_length=1, max_length=64)
    expires_in_days: int = Field(default=30, ge=1, le=365)


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


@router.get("/setup-status")
async def get_setup_status(auth: AuthService = Depends(get_auth_service)):
    """Check if first-run setup is complete."""
    return {"setup_complete": await auth.is_setup_complete()}


@router.post("/setup", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
async def setup_first_run(
    req: SetupRequest,
    request: Request,
    auth: AuthService = Depends(get_auth_service),
):
    """First-run setup.  Creates the first admin account if none exists."""
    allowed, retry_after = setup_limiter.check(_client_ip(request))
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many setup attempts; try again later",
            headers={"Retry-After": str(retry_after)},
        )
    if await auth.is_setup_complete():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Setup already complete. Use standard login.",
        )
    user = await auth.create_user(req.username, req.password)
    return UserResponse(username=user.username, created_at=user.created_at)


@router.post("/login", response_model=TokenResponse)
async def login(
    req: LoginRequest,
    request: Request,
    auth: AuthService = Depends(get_auth_service),
):
    """Authenticate credentials and return an access token (rate limited per IP)."""
    client_ip = _client_ip(request)
    allowed, retry_after = login_limiter.check(client_ip)
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many login attempts; try again later",
            headers={"Retry-After": str(retry_after)},
        )
    user = await auth.authenticate(req.username, req.password)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        )
    login_limiter.reset(client_ip)
    token = AuthService.create_token(user.username)
    return TokenResponse(access_token=token, token_type="bearer")


@router.get("/me", response_model=UserResponse)
async def get_me(
    username: str = Depends(get_current_user),
    auth: AuthService = Depends(get_auth_service),
):
    """Get the currently logged-in user profile details."""
    user = await auth.get_user(username)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )
    return UserResponse(username=user.username, created_at=user.created_at)


@router.post("/change-password")
async def change_password(
    req: ChangePasswordRequest,
    username: str = Depends(get_current_user),
    auth: AuthService = Depends(get_auth_service),
):
    """Change the password for the current user."""
    success = await auth.change_password(
        username, req.current_password, req.new_password
    )
    if not success:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Incorrect current password",
        )
    return {"detail": "Password updated successfully"}


@router.post("/api-token")
async def generate_api_token(
    req: CreateApiTokenRequest | None = None,
    username: str = Depends(get_current_user),
) -> dict:
    """Generate a revocable API token stored hashed in SQLite."""
    body = req or CreateApiTokenRequest()
    jti = uuid.uuid4().hex
    expire_minutes = body.expires_in_days * 1440
    token = AuthService.create_token(
        username, expire_minutes=expire_minutes, extra_claims={"jti": jti}
    )
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    expires_at = (
        datetime.now(timezone.utc) + timedelta(minutes=expire_minutes)
    ).isoformat()
    row_id = await execute_query(
        """
        INSERT INTO api_tokens (jti, label, token_hash, expires_at)
        VALUES (?, ?, ?, ?)
        """,
        (jti, body.label.strip(), token_hash, expires_at),
    )
    return {
        "id": row_id,
        "label": body.label.strip(),
        "token": token,
        "expires_in_days": body.expires_in_days,
        "expires_at": expires_at,
    }


@router.get("/api-tokens")
async def list_api_tokens(
    username: str = Depends(get_current_user),
) -> list[dict]:
    """List active issued API tokens without exposing secret values or hashes."""
    return await fetch_all(
        "SELECT id, label, created_at, expires_at, last_used_at, revoked_at "
        "FROM api_tokens WHERE revoked_at IS NULL ORDER BY id DESC"
    )


@router.delete("/api-tokens/{token_id}")
async def revoke_api_token(
    token_id: int,
    username: str = Depends(get_current_user),
) -> dict[str, str]:
    """Revoke and permanently delete an API token by ID.

    Both HTTP and WebSocket auth fail closed when a JWT's ``jti`` is absent from ``api_tokens``.
    """
    row = await fetch_one("SELECT id FROM api_tokens WHERE id = ?", (token_id,))
    if row is None:
        raise HTTPException(status_code=404, detail="Token not found")
    await execute_query("DELETE FROM api_tokens WHERE id = ?", (token_id,))
    await execute_query("DELETE FROM api_tokens WHERE revoked_at IS NOT NULL")
    return {"status": "deleted", "id": str(token_id)}

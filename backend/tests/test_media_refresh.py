"""Tests for Plex (GET) and Jellyfin (POST) media server library refresh."""

from __future__ import annotations

import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from pydantic import ValidationError

from app.routers.automation import _EXPORT_BLOCKED_KEYS
from app.schemas.settings import AppSettings
from app.services.notifications import _resolve_media_server_type, trigger_media_refresh


def _mock_session(status: int = 200):
    resp = MagicMock()
    resp.status = status
    resp.__aenter__ = AsyncMock(return_value=resp)
    resp.__aexit__ = AsyncMock(return_value=None)

    session = MagicMock()
    session.request = MagicMock(return_value=resp)
    session.__aenter__ = AsyncMock(return_value=session)
    session.__aexit__ = AsyncMock(return_value=None)
    return session


class MediaRefreshTests(unittest.IsolatedAsyncioTestCase):
    def test_resolve_media_server_type(self) -> None:
        self.assertEqual(
            _resolve_media_server_type("http://192.0.2.100:32400/library/sections/1/refresh", "auto"),
            "plex",
        )
        self.assertEqual(
            _resolve_media_server_type("https://plex.example.com/library/sections/2/refresh", ""),
            "plex",
        )
        self.assertEqual(
            _resolve_media_server_type("http://example.com/refresh?X-Plex-Token=abc", None),
            "plex",
        )
        self.assertEqual(
            _resolve_media_server_type("http://jellyfin.local:8096/Library/Refresh", "auto"),
            "jellyfin",
        )
        self.assertEqual(
            _resolve_media_server_type("http://example.com/hook", "plex"),
            "plex",
        )
        self.assertEqual(
            _resolve_media_server_type("http://192.0.2.100:32400/custom", "jellyfin"),
            "jellyfin",
        )

    def test_settings_schema_and_export_blocklist(self) -> None:
        AppSettings(media_server_type="plex")
        AppSettings(media_server_type="jellyfin")
        AppSettings(media_server_type="auto")
        AppSettings(media_server_type="")
        with self.assertRaises(ValidationError):
            AppSettings(media_server_type="kodi")
        self.assertIn("media_server_token", _EXPORT_BLOCKED_KEYS)

    async def test_plex_sends_get_with_x_plex_token_header(self) -> None:
        session = _mock_session(200)
        with patch("app.services.notifications.aiohttp.ClientSession", return_value=session):
            ok = await trigger_media_refresh(
                "http://192.0.2.100:32400/library/sections/1/refresh",
                server_type="auto",
                token="plex-secret",
            )
        self.assertTrue(ok)
        session.request.assert_called_once()
        args, kwargs = session.request.call_args
        self.assertEqual(args[0], "GET")
        self.assertEqual(args[1], "http://192.0.2.100:32400/library/sections/1/refresh")
        self.assertEqual(kwargs["headers"], {"X-Plex-Token": "plex-secret"})

    async def test_plex_does_not_duplicate_query_token(self) -> None:
        session = _mock_session(200)
        with patch("app.services.notifications.aiohttp.ClientSession", return_value=session):
            ok = await trigger_media_refresh(
                "http://192.0.2.100:32400/library/sections/1/refresh?X-Plex-Token=inline",
                server_type="plex",
                token="plex-secret",
            )
        self.assertTrue(ok)
        args, kwargs = session.request.call_args
        self.assertEqual(args[0], "GET")
        self.assertEqual(kwargs["headers"], {})

    async def test_jellyfin_sends_post_with_x_emby_token_header(self) -> None:
        session = _mock_session(204)
        with patch("app.services.notifications.aiohttp.ClientSession", return_value=session):
            ok = await trigger_media_refresh(
                "http://jellyfin.local:8096/Library/Refresh",
                server_type="jellyfin",
                token="jf-secret",
            )
        self.assertTrue(ok)
        args, kwargs = session.request.call_args
        self.assertEqual(args[0], "POST")
        self.assertEqual(args[1], "http://jellyfin.local:8096/Library/Refresh")
        self.assertEqual(kwargs["headers"], {"X-Emby-Token": "jf-secret"})

    async def test_reads_media_server_config_from_db(self) -> None:
        rows = [
            {"key": "jellyfin_webhook_url", "value": "http://192.0.2.100:32400/library/sections/3/refresh"},
            {"key": "media_server_type", "value": "plex"},
            {"key": "media_server_token", "value": "db-plex-token"},
        ]
        session = _mock_session(200)
        with patch("app.services.notifications.fetch_all", AsyncMock(return_value=rows)), \
             patch("app.services.notifications.aiohttp.ClientSession", return_value=session):
            ok = await trigger_media_refresh()
        self.assertTrue(ok)
        args, kwargs = session.request.call_args
        self.assertEqual(args[0], "GET")
        self.assertEqual(kwargs["headers"], {"X-Plex-Token": "db-plex-token"})


if __name__ == "__main__":
    unittest.main()

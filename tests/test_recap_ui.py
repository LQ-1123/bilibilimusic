"""Tests for the 回顾 recap view, pink activity heatmap, insights, and avatar settings popover."""
import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from sqlmodel import Session
from starlette.requests import Request

from app.config import settings
from app.db import session as dbs
from app.db.models import PlayLog
from app.services import stats


@pytest.fixture
def db_env(tmp_path, monkeypatch):
    for name, value in {
        "data_dir": tmp_path,
        "db_path": tmp_path / "library.db",
        "cookie_path": tmp_path / "cookies.json",
        "music_dir": tmp_path / "music",
        "cover_dir": tmp_path / "covers",
        "api_token": "",
    }.items():
        monkeypatch.setattr(settings, name, value)
    monkeypatch.setattr(dbs, "_engines", {})
    monkeypatch.setattr(dbs, "_current_mid", None)
    dbs.init_db()
    yield
    for engine in dbs._engines.values():
        engine.dispose()


def _req(path: str, logged_in: bool = True) -> Request:
    class _Cookies:
        def __init__(self, ok: bool):
            self.logged_in = ok

        def get(self, key: str, default: str = "") -> str:
            return {"uname": "测试听众", "face": "https://i0.hdslb.com/bfs/face/test.jpg"}.get(key, default)

    req = Request({"type": "http", "headers": [], "query_string": b"", "path": path})
    req.state.cookies = _Cookies(logged_in)
    req.state.mid = "12345" if logged_in else ""
    req.state.bili = None
    return req


def test_history_builds_heatmap_styles_artists_and_monthly_keywords(db_env):
    now = datetime.now(timezone.utc)
    yesterday = now - timedelta(days=1)
    prev_month = (now.replace(day=15) - timedelta(days=32))

    with Session(dbs._get_engine(None)) as session:
        session.add_all([
            PlayLog(
                bvid="BVrnb0000001", cid=1,
                title="《一半一半》Neo-Soul/R&B改编", artist="Kellen_W",
                duration=200, listened=180, played_at=now,
                cover="https://i0.hdslb.com/bfs/archive/rnb1.jpg",
            ),
            PlayLog(
                bvid="BVrnb0000001", cid=1,
                title="《一半一半》Neo-Soul/R&B改编", artist="Kellen_W",
                duration=200, listened=160, played_at=now,
                cover="https://i0.hdslb.com/bfs/archive/rnb1.jpg",
            ),
            PlayLog(
                bvid="BVsuno000002", cid=2,
                title="【SUNO V5】陶喆-爱我还是他-黑人福音Soul", artist="阿德托昆博带件衣服",
                duration=240, listened=240, played_at=yesterday,
                cover="https://i0.hdslb.com/bfs/archive/suno1.jpg",
            ),
            PlayLog(
                bvid="BVrock000003", cid=3,
                title="【Live现场】张震岳 摇滚", artist="摇滚驿站",
                duration=220, listened=210, played_at=prev_month,
                cover="https://i0.hdslb.com/bfs/archive/rock1.jpg",
            ),
        ])
        session.commit()

    h = stats.history()
    assert h["total"]["plays"] == 4
    assert h["total"]["artists"] == 3

    hm = h["heatmap"]
    assert len(hm["weeks"]) == 53
    assert all(len(wk) == 7 for wk in hm["weeks"])
    assert hm["active_days"] == 3
    assert hm["streak"] >= 2
    assert hm["best_day"] is not None
    levels = [cell["level"] for wk in hm["weeks"] for cell in wk if not cell["future"]]
    assert any(lv >= 1 for lv in levels)

    assert h["styles"][0]["name"] == "R&B / Soul"
    assert h["styles"][0]["plays"] == 3
    assert h["top_artists"][0]["artist"] == "Kellen_W"
    assert h["top_artists"][0]["plays"] == 2

    assert len(h["monthly_keywords"]) >= 2
    newest_kw_words = {k["word"] for k in h["monthly_keywords"][0]["keywords"]}
    assert "Neo-Soul" in newest_kw_words or "R&B" in newest_kw_words


def test_stats_view_partial_renders_recap_components(db_env):
    from app.web.routes import stats_view_partial

    with Session(dbs._get_engine(None)) as session:
        session.add(
            PlayLog(
                bvid="BVrnb0000001", cid=1,
                title="《一半一半》Neo-Soul/R&B改编", artist="Kellen_W",
                duration=200, listened=180, played_at=datetime.now(timezone.utc),
                cover="https://i0.hdslb.com/bfs/archive/rnb1.jpg",
            )
        )
        session.commit()

    resp = asyncio.run(stats_view_partial(_req("/partials/stats-view")))
    body = resp.body.decode("utf-8")
    assert resp.status_code == 200
    assert "听歌活跃度" in body
    assert "最喜欢的风格" in body
    assert "每月听歌关键词" in body
    assert "最喜欢的 UP 主" in body
    assert "听得最多的歌" in body
    assert "播放历史" in body
    assert "hm-lv" in body
    assert "Kellen_W" in body


def test_home_renames_tab_to_recap_and_moves_settings_to_avatar_pop(db_env):
    from app.web.routes import home

    resp = asyncio.run(home(_req("/", logged_in=True)))
    body = resp.body.decode("utf-8")
    assert resp.status_code == 200
    assert 'data-mtab="recap"' in body
    assert "<span>回顾</span>" in body
    assert 'data-mtab="account"' not in body
    assert 'id="view-account"' not in body
    assert "data-crossfade-seconds" in body
    assert "导出歌单链接" in body
    assert "听歌缓存" in body

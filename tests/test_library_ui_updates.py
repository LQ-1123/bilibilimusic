"""Tests for album clean covers, blank playlist auto-naming, and library playlist shelf."""
import asyncio

import pytest
from sqlmodel import Session
from starlette.requests import Request

from app.config import settings
from app.db import session as dbs
from app.db.models import Album, Playlist
from app.services import playlists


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


def _req(path: str, bili=None) -> Request:
    class _Cookies:
        logged_in = True

    req = Request({"type": "http", "headers": [], "query_string": b"", "path": path})
    req.state.cookies = _Cookies()
    req.state.bili = bili
    return req


def test_next_untitled_name_increments_and_reuses_gaps(db_env):
    assert playlists.next_untitled_name() == "新建播放列表1"
    with Session(dbs._get_engine(None)) as session:
        session.add(Playlist(name="新建播放列表1", folder_ids="[1]"))
        session.add(Playlist(name="新建播放列表3", folder_ids="[3]"))
        session.commit()
    assert playlists.next_untitled_name() == "新建播放列表2"
    with Session(dbs._get_engine(None)) as session:
        session.add(Playlist(name="新建播放列表2", folder_ids="[2]"))
        session.commit()
    assert playlists.next_untitled_name() == "新建播放列表4"


def test_web_playlist_create_blank_creates_numbered_playlist(db_env):
    from app.web.routes import web_playlist_create

    created_titles: list[str] = []

    class _StubBili:
        async def create_fav_folder(self, title: str) -> int:
            created_titles.append(title)
            return 100 + len(created_titles)

    bili = _StubBili()
    resp1 = asyncio.run(web_playlist_create(_req("/web/playlists/create", bili=bili), name=""))
    assert resp1.status_code == 200
    assert resp1.body.decode("utf-8") == "新建播放列表1"

    resp2 = asyncio.run(web_playlist_create(_req("/web/playlists/create", bili=bili), name="   "))
    assert resp2.status_code == 200
    assert resp2.body.decode("utf-8") == "新建播放列表2"
    assert created_titles == ["bilimusic- 新建播放列表1", "bilimusic- 新建播放列表2"]


def test_playlists_partial_library_mode_renders_shelf_without_all_songs(db_env):
    from app.web.routes import playlists_partial

    playlists.ensure_default()
    with Session(dbs._get_engine(None)) as session:
        session.add(Playlist(name="新建播放列表1", folder_ids="[11]"))
        session.commit()

    resp = playlists_partial(_req("/partials/playlists"), mode="library")
    body = resp.body.decode("utf-8")
    assert resp.status_code == 200
    assert "mlib-pl-rack" in body
    assert "mlib-pl-card" in body
    assert "我的曲库" in body
    assert "新建播放列表1" in body
    assert "全部歌曲" not in body


def test_albums_partial_puts_title_below_clean_cover(db_env):
    from app.web.routes import albums_partial

    with Session(dbs._get_engine(None)) as session:
        session.add(
            Album(
                kind="paged",
                source_bvid="BV1albTest01",
                title="超长标题合集名称测试",
                artist="UP测试",
                cover_url="https://i0.hdslb.com/bfs/archive/test.jpg",
                total_pages=12,
                materialized_pages=12,
            )
        )
        session.commit()

    resp = albums_partial(_req("/partials/albums"))
    body = resp.body.decode("utf-8")
    assert resp.status_code == 200
    assert "alb-cov" in body
    assert "alb-t1" in body
    assert "alb-t2" in body
    assert "超长标题合集名称测试" in body
    assert body.index("alb-cov") < body.index("alb-t1") < body.index("alb-t2")
    assert 'class="pc' not in body
    assert 'class="nm"' not in body

import json
import types

from app.api.routes import PlaybackStatePayload, get_playback_state, save_playback_state
from app.db import session as dbs


def _req(mid: str | None):
    return types.SimpleNamespace(state=types.SimpleNamespace(mid=mid))


def test_playback_state_roundtrip_and_account_isolation(tmp_path, monkeypatch):
    monkeypatch.setattr(dbs.settings, "data_dir", tmp_path)

    empty = get_playback_state(_req("1001"))
    assert empty == {"state": None}

    payload = PlaybackStatePayload(
        mode="trial",
        updatedAt=1700000000000,
        position=84.5,
        duration=215.0,
        songId=0,
        song={
            "bvid": "BV1yN4y1H7XX",
            "cid": 1405147297,
            "title": "爱的初体验",
            "artist": "张震岳",
            "coverUrl": "https://i0.hdslb.com/bfs/archive/test.jpg",
            "duration": 215,
        },
        queue=[
            {
                "bvid": "BV1yN4y1H7XX",
                "cid": 1405147297,
                "title": "爱的初体验",
                "artist": "张震岳",
                "duration": 215,
            },
            {
                "bvid": "",  # invalid item should be stripped
                "title": "bad",
            },
        ],
        queueIndex=0,
        searchRadio=True,
    )
    res = save_playback_state(payload, _req("1001"))
    assert res == {"ok": True}

    got = get_playback_state(_req("1001"))["state"]
    assert got is not None
    assert got["mode"] == "trial"
    assert got["position"] == 84.5
    assert got["duration"] == 215.0
    assert got["song"]["bvid"] == "BV1yN4y1H7XX"
    assert got["song"]["audioUrl"] == "/api/stream/BV1yN4y1H7XX?cid=1405147297"
    assert len(got["queue"]) == 1
    assert got["searchRadio"] is True

    # Different account must not see 1001's state
    assert get_playback_state(_req("2002")) == {"state": None}


def test_playback_state_handles_corrupt_file_and_sanitizes_limits(tmp_path, monkeypatch):
    monkeypatch.setattr(dbs.settings, "data_dir", tmp_path)
    path = dbs.account_playback_state_path("9001")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("{broken json", encoding="utf-8")
    assert get_playback_state(_req("9001")) == {"state": None}

    payload = PlaybackStatePayload(
        mode="unexpected",
        position=0.0,
        duration=123.4,
        queueIds=list(range(2500)),
    )
    assert save_playback_state(payload, _req("9001")) == {"ok": True}
    saved = json.loads(path.read_text(encoding="utf-8"))
    assert saved["mode"] == "library"
    assert saved["position"] == 0.0
    assert saved["duration"] == 123.4
    assert len(saved["queueIds"]) == 2000


def test_playback_state_concurrent_writes_do_not_collide(tmp_path, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor

    monkeypatch.setattr(dbs.settings, "data_dir", tmp_path)

    def _write(i: int):
        payload = PlaybackStatePayload(
            mode="library",
            updatedAt=1700000000000 + i,
            position=float(i),
            duration=180.0,
            songId=i,
        )
        return save_playback_state(payload, _req("7777"))

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(_write, range(32)))

    assert all(r == {"ok": True} for r in results)
    got = get_playback_state(_req("7777"))["state"]
    assert got is not None
    assert 0 <= got["songId"] < 32
    assert list(dbs.account_playback_state_path("7777").parent.glob("*.tmp")) == []

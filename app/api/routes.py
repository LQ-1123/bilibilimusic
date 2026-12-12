"""REST API：导入任务、曲库、媒体流、扫码登录。

契约同时服务于 Web 页与二期 Flutter 安卓端，字段变更需同步 README.md 的契约文档。
"""

import asyncio
import hashlib
import json
import logging
import os
import platform
import re
import threading
import urllib.parse
import uuid
from datetime import datetime, timezone
from pathlib import Path

import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field
from sqlmodel import select

from app import events
from app.bili.client import (
    BILIBILI_REFERER,
    BiliClient,
    BiliApiError,
    VideoRef,
    https_media_url,
)
from app.bili.quality import TIER_ALLOWED, pick_best_audio, quality_label
from app.config import settings
from app.core.cookies import CookieStore
from app.core.share_links import album_share_url
from app.core.url_guard import UnsafeUrlError, validate_bilibili_url
from app.db.models import Album, ImportTask, LoudnessRow, PlayLog, Song
from app.db.session import account_playback_state_path, new_session
from app.services import library, playlists, radio, recs, stats
from app.services.importer import ImportService, part_display_title
from app.services.session_bus import bus as session_bus
from app.storage import cache
from app.storage.files import FileStore

log = logging.getLogger(__name__)

def _require_token(request: Request) -> None:
    token = settings.api_token
    if not token:
        return
    auth = request.headers.get("Authorization", "")
    provided = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
    if not provided:
        provided = request.query_params.get("token", "")
    if provided != token:
        raise HTTPException(status_code=401, detail="无效的 API Token")


def _require_login(request: Request) -> None:
    """强制登录：除登录流程外的所有 API 都要求已扫码登录。"""
    store: CookieStore = request.state.cookies
    if not store.logged_in:
        raise HTTPException(status_code=401, detail="需要先扫码登录 B 站账号")


router = APIRouter(
    prefix="/api", dependencies=[Depends(_require_token), Depends(_require_login)]
)
# 登录流程自身不能被登录门禁挡住
auth_router = APIRouter(prefix="/api/auth", dependencies=[Depends(_require_token)])
# #26 局域网发现：手机端扫到约定端口后用 /ping 识别「这是 BiliMusic 后端」。
# 不设登录门禁（探测发生在选定后端之前、对方账号未知），但保留 token 门禁：
# 配了 BM_API_TOKEN 的后端不会被同网段陌生设备发现。
discovery_router = APIRouter(prefix="/api/discovery", dependencies=[Depends(_require_token)])


@discovery_router.get("/ping")
def discovery_ping(request: Request) -> dict:
    store: CookieStore = request.state.cookies
    mid = store.get("mid") or ""
    busy = False
    if mid:
        snap = session_bus.snapshot(str(mid))
        busy = bool((snap.get("session") or {}).get("playing"))
    return {
        "app": "bilimusic",
        "name": platform.node() or "BiliMusic",
        "loggedIn": bool(store.logged_in),
        # #29：手机端自动连接用——busy 让「正在放歌的那台」优先被选中；
        # account 是与 Android 侧 BackendDiscovery.accountHash 同口径的账号指纹
        # （sha256("bilimusic-lan:" + mid) 前 6 字节 hex），不传明文 mid。
        "busy": busy,
        "account": _account_hash(str(mid)) if mid else "",
    }


def _account_hash(mid: str) -> str:
    return hashlib.sha256(("bilimusic-lan:" + mid).encode("utf-8")).hexdigest()[:12]

STATUS_LABELS = {
    "pending": "排队中",
    "resolving": "解析中",
    "downloading": "下载中",
    "ready": "已完成",
    "failed": "失败",
}


# ---- 依赖 ----

def _bili(request: Request) -> BiliClient:
    return request.state.bili


async def _login_bili(request: Request):
    accounts = request.app.state.accounts
    candidate = accounts.login_client()
    try:
        yield candidate
    finally:
        if accounts.current.bili is not candidate:
            await candidate.aclose()


def _files(request: Request) -> FileStore:
    return request.state.files


def _media_token_suffix() -> str:
    if settings.api_token:
        return "?token=" + urllib.parse.quote(settings.api_token)
    return ""


# ---- 序列化 ----

def _fallback_color(bvid: str) -> str:
    """无封面主色时的稳定兜底色（由 bvid 哈希派生，同一首歌颜色恒定）。"""
    h = int(hashlib.sha256(bvid.encode()).hexdigest()[:6], 16)
    r, g, b = h >> 16 & 0xFF, h >> 8 & 0xFF, h & 0xFF
    return f"#{r:02x}{g:02x}{b:02x}"


def song_out(s: Song) -> dict:
    cover = s.cover_path or ""
    return {
        "id": s.id,
        "bvid": s.bvid,
        "cid": s.cid,  # #44：前端按 bvid+cid 判收藏状态（多分 P 各分集独立）
        "title": s.title,
        "artist": s.artist,
        "duration": s.duration,
        "qualityId": s.quality_id,
        "qualityLabel": "在线" if not s.quality_id else quality_label(s.quality_id),
        # 多分 P 视频按导入时存的 cid 路由（p>1 的歌曲不再播成第一分 P）
        "audioUrl": f"/api/stream/{s.bvid}" + (f"?cid={s.cid}" if s.cid else ""),
        "coverUrl": https_media_url(cover) if cover.startswith("http") else f"/api/songs/{s.id}/cover" + _media_token_suffix(),
        "coverColor": s.cover_color or _fallback_color(s.bvid),
        "aid": s.aid,
        "playlistId": s.playlist_id,
        "favFolderId": s.fav_folder_id,
        "albumId": s.album_id,  # #37：前端据此给曲库行加「进专辑」入口
        "collected": bool(s.collected),  # #37：合集子作品默认未收藏
        "createdAt": s.created_at.isoformat(),
    }


def task_out(t: ImportTask) -> dict:
    song = library.get_song(t.song_id) if t.song_id else None
    return {
        "id": t.id,
        "sourceUrl": t.source_url,
        "status": t.status,
        "statusLabel": STATUS_LABELS.get(t.status, t.status),
        "progress": t.progress,
        "error": t.error,
        "songId": t.song_id,
        "song": song_out(song) if song else None,
        "createdAt": t.created_at.isoformat(),
    }


# ---- 收藏（导入） ----

class ImportCreate(BaseModel):
    url: str = Field(min_length=1, max_length=2000, description="B 站链接或完整分享文本")
    playlistId: int = Field(default=0, description="目标歌单；0 = 默认歌单")


@router.post("/imports", status_code=202)
async def create_import(body: ImportCreate, request: Request) -> dict:
    task = request.state.importer.submit(body.url, playlist_id=body.playlistId)
    recs.dismiss_for_text(body.url)  # 发现页收藏转正：出池
    return {"importId": task.id}


@router.post("/imports/batch", status_code=202)
async def create_batch_import(body: ImportCreate, request: Request) -> dict:
    """智能提交：收藏夹链接批量导入，否则单视频导入（响应含 mode 区分）。"""
    from app.services.batch import submit_any

    try:
        return await submit_any(
            request.state.importer, request.state.bili, body.url,
            playlist_id=body.playlistId,
        )
    except (ValueError, BiliApiError, httpx.HTTPError) as exc:
        # #25 反向分享：外部分享文本形态多样，必须回可读原因而不是 500
        raise HTTPException(status_code=400, detail=str(exc) or "无法识别的分享内容") from exc


@router.get("/imports")
def list_imports() -> dict:
    return {"tasks": [task_out(t) for t in ImportService.recent_tasks(50)]}


@router.get("/imports/{task_id}")
def get_import(task_id: str) -> dict:
    task = ImportService.get_task(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    return task_out(task)


# ---- 曲库 ----

@router.get("/songs")
def list_songs(q: str = "", playlist_id: int = 0) -> dict:
    return {"songs": [song_out(s) for s in library.list_songs(q, playlist_id=playlist_id)]}


def _album_out(album: Album) -> dict:
    return {"id": album.id, "kind": album.kind, "sourceBvid": album.source_bvid,
            "mid": album.mid,
            "title": album.title, "artist": album.artist, "coverUrl": https_media_url(album.cover_url),
            "totalPages": album.total_pages, "materializedPages": album.materialized_pages,
            "collected": bool(album.collected),
            # #25：分享链接随容器一起下发（系列缺 mid 时为空串，前端再走 share-link 懒回填）
            "shareUrl": album_share_url(album.kind, album.source_bvid, album.mid)}


@router.get("/albums")
def list_albums() -> dict:
    return {"albums": [_album_out(a) for a in library.list_albums(only_collected=True)]}


@router.get("/albums/{album_id}")
def get_album(album_id: int) -> dict:
    with new_session() as session:
        album = session.get(Album, album_id)
        if album is None:
            raise HTTPException(status_code=404, detail="专辑不存在")
        return _album_out(album)


@router.get("/albums/{album_id}/share-link")
async def album_share_link(album_id: int, request: Request) -> dict:
    """#25：专辑/合集详情页「分享」→ 真实 B 站链接。

    系列合集需要来源 UP 的 mid（`collectiondetail?sid=` 的路径参数），老容器
    mid=0 时用合集中任一曲目的 bvid 反查一次并回填；仍拿不到就明确报 409，
    绝不下发拼了一半的链接。
    """
    with new_session() as session:
        album = session.get(Album, album_id)
        if album is None:
            raise HTTPException(status_code=404, detail="专辑不存在")
        kind, source_bvid, mid, title = album.kind, album.source_bvid, album.mid, album.title

    link = album_share_url(kind, source_bvid, mid)
    if not link and kind == "series":
        mid = await _backfill_series_mid(album_id, request)
        link = album_share_url(kind, source_bvid, mid)
    if not link:
        raise HTTPException(status_code=409, detail="拿不到合集来源 UP，暂时拼不出分享链接")
    return {"name": title, "kind": kind, "link": link}


async def _backfill_series_mid(album_id: int, request: Request) -> int:
    """用容器内任一曲目的 bvid 反查 UP mid 并回填（一次网络调用，失败静默）。"""
    with new_session() as session:
        album = session.get(Album, album_id)
        if album is None:
            return 0
        if album.mid:
            return album.mid  # 已回填过：不再打接口
        row = session.exec(
            select(Song).where(Song.album_id == album_id, Song.bvid != "").limit(1)
        ).first()
    bvid = row.bvid if row is not None else ""
    if not bvid:
        return 0
    mid = await request.state.bili.video_owner_mid(bvid)
    if mid:
        with new_session() as session:
            album = session.get(Album, album_id)
            if album is not None and not album.mid:
                album.mid = mid
                session.add(album)
                session.commit()
    return mid


@router.get("/albums/{album_id}/songs")
def list_album_songs(album_id: int) -> dict:
    with new_session() as session:
        album = session.get(Album, album_id)
        if album is None:
            raise HTTPException(status_code=404, detail="专辑不存在")
        return _album_songs_payload(album, session)


@router.post("/albums/{album_id}/materialize")
async def materialize_album(album_id: int, request: Request) -> dict:
    """懒物化（#14）：按需补建专辑缺失的分 P 曲目行（超大合集导入时只建起始分 P）。"""
    with new_session() as session:
        album = session.get(Album, album_id)
        if album is None:
            raise HTTPException(status_code=404, detail="专辑不存在")
        if album.kind == "series" or album.materialized_pages >= album.total_pages:
            # 系列容器不懒物化（v0.5.0）：导入任务是唯一的补齐来源，进度随任务推进
            return _album_songs_payload(album, session)
        source_bvid, album_title = album.source_bvid, album.title

    bili: BiliClient = request.state.bili
    info = await bili.get_video_info(VideoRef(bvid=source_bvid))

    with new_session() as session:
        album = session.get(Album, album_id)
        if album is None:
            raise HTTPException(status_code=404, detail="专辑不存在")
        existing_cids = {s.cid for s in session.exec(
            select(Song).where(Song.album_id == album_id)).all()}
        for index, page in enumerate(info.pages, start=1):
            if page.cid in existing_cids:
                continue
            session.add(Song(bvid=source_bvid, aid=info.avid, cid=page.cid,
                             title=part_display_title(album_title, page.part),
                             artist=info.artist, duration=page.duration,
                             audio_path="", cover_path=info.cover_url,
                             source_url="", playlist_id=0,
                             album_id=album_id, track_no=index, collected=False))
        album.materialized_pages = min(album.total_pages, len(info.pages))
        session.add(album)
        session.commit()
        return _album_songs_payload(album, session)


def _album_songs_payload(album: Album, session) -> dict:
    """前端契约（playAlbum）：{songs, hasMore, materializedPages}，只返回已物化的分 P。

    系列（v0.5.0）：track_no 按分 P 累计而 total_pages 是视频数，两者不同刻度；
    已导入的行全量可见（导入任务持续推进），不做懒物化分页。
    """
    songs = session.exec(
        select(Song).where(Song.album_id == album.id).order_by(Song.track_no)  # type: ignore[attr-defined]
    ).all()
    if album.kind == "series":
        return {"songs": [song_out(s) for s in songs], "hasMore": False,
                "materializedPages": len(songs)}
    limit = album.materialized_pages or 0
    visible = [s for s in songs if s.track_no <= limit]
    return {"songs": [song_out(s) for s in visible], "hasMore": limit < album.total_pages,
            "materializedPages": album.materialized_pages}


async def _purge_album(album_id: int, request: Request) -> None:
    """删除专辑/合集容器与全部曲目行，并按语义矩阵取消 B 站收藏。

    paged：整视频一条收藏，取消一次即可；series（v0.5.0）：逐视频批量取消
    （失败登记 syncer 自愈）。删除专辑与「取消收藏 paged 子作品」共用（v2.0.1）。
    """
    with new_session() as session:
        album = session.get(Album, album_id)
        if album is None:
            raise HTTPException(status_code=404, detail="专辑不存在")
        kind = album.kind
        songs = session.exec(select(Song).where(Song.album_id == album_id)).all()
        song_ids = [s.id for s in songs]
        fav_targets = {(s.aid, s.fav_folder_id) for s in songs if s.aid}

    bili: BiliClient = request.state.bili
    if kind == "series":
        await request.state.importer.unfavorite_series_songs(
            songs, on_defer=request.state.syncer.defer_unfav
        )
    else:
        for aid, folder_id in fav_targets:  # 全部分 P 共用一个视频：取消收藏一次即可
            try:
                if folder_id:
                    await bili.unfavorite_song(aid, folder_id=folder_id)
                else:
                    await bili.unfavorite_song(aid)
            except (BiliApiError, httpx.HTTPError):  # 尽力而为：B 站失败不阻塞本地删除
                pass

    with new_session() as session:
        for sid in song_ids:
            song = session.get(Song, sid)
            if song is not None:
                session.delete(song)
        album_row = session.get(Album, album_id)
        if album_row is not None:
            session.delete(album_row)
        session.commit()


@router.post("/albums/{album_id}/collect")
async def collect_album_api(album_id: int, request: Request) -> dict:
    """显式收藏整张专辑/合集到「资料库 › 专辑」（不影响内部单曲的独立收藏状态）。"""
    album = library.set_album_collected(album_id, True)
    if album is None:
        raise HTTPException(status_code=404, detail="专辑不存在")
    importer = getattr(request.state, "importer", None)
    if importer is not None and album.kind == "paged" and not library.find_fav_folder_by_bvid(album.source_bvid):
        with new_session() as session:
            first_song = session.exec(
                select(Song).where(Song.album_id == album_id).order_by(Song.track_no)  # type: ignore[attr-defined]
            ).first()
        if first_song is not None and first_song.id is not None:
            asyncio.create_task(importer.favorite_series_song(first_song.id))
    return {"ok": True, "album": _album_out(album)}


@router.post("/albums/{album_id}/uncollect")
def uncollect_album_api(album_id: int) -> dict:
    """从「资料库 › 专辑」移除专辑（保留用户在里面单独点星收藏过的单曲）。"""
    album = library.set_album_collected(album_id, False)
    if album is None:
        raise HTTPException(status_code=404, detail="专辑不存在")
    return {"ok": True, "album": _album_out(album)}


@router.delete("/albums/{album_id}")
async def delete_album(album_id: int, request: Request) -> dict:
    await _purge_album(album_id, request)
    return {"ok": True}


@router.delete("/albums/{album_id}/songs/{song_id}")
def remove_album_song(album_id: int, song_id: int) -> dict:
    """专辑内移除单曲：仅本地删除，不动 B 站收藏（全部分 P 与该视频收藏共用）。"""
    with new_session() as session:
        song = session.get(Song, song_id)
        if song is None or song.album_id != album_id:
            raise HTTPException(status_code=404, detail="曲目不在该专辑中")
        session.delete(song)
        session.commit()
    return {"ok": True}

def playlist_out(p) -> dict:
    from app.services.playlists import folder_ids

    return {"id": p.id, "name": p.name, "folderIds": folder_ids(p)}


# ---- 歌单（每歌单对应收藏夹 bilimusic- <歌单名>） ----

class PlaylistBody(BaseModel):
    name: str = Field(min_length=1, max_length=16)


@router.get("/playlists")
def list_playlists_api() -> dict:
    return {"playlists": [playlist_out(p) for p in playlists.list_playlists()]}


@router.post("/playlists", status_code=201)
async def create_playlist_api(body: PlaylistBody, request: Request) -> dict:
    p = await playlists.create(body.name, request.state.bili)
    return playlist_out(p)


@router.patch("/playlists/{playlist_id}")
async def rename_playlist_api(
    playlist_id: int, body: PlaylistBody, request: Request
) -> dict:
    """改歌单名；B 站收藏夹名同步更新（bilimusic- <新名字>）。"""
    if playlists.get_playlist(playlist_id) is None:
        raise HTTPException(status_code=404, detail="歌单不存在")
    await playlists.rename(playlist_id, body.name, request.state.bili)
    return playlist_out(playlists.get_playlist(playlist_id))


@router.delete("/playlists/{playlist_id}", status_code=202)
async def delete_playlist_api(playlist_id: int, request: Request) -> dict:
    """删除歌单：歌曲移入默认歌单（解放），B 站收藏夹一并删除；收藏转移后台执行。"""
    try:
        return await playlists.delete(playlist_id, request.state.bili)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/songs/{song_id}")
def get_song_api(song_id: int) -> dict:
    song = library.get_song(song_id)
    if song is None:
        raise HTTPException(status_code=404, detail="歌曲不存在")
    return song_out(song)


@router.get("/songs/{song_id}/cover")
def song_cover(song_id: int, files: FileStore = Depends(_files)):
    song = library.get_song(song_id)
    if song is None:
        raise HTTPException(status_code=404, detail="歌曲不存在")
    if (song.cover_path or "").startswith("http"):  # 在线封面：直接重定向 CDN
        return RedirectResponse(https_media_url(song.cover_path))
    return files.cover_response(Path(song.cover_path))


@router.get("/songs/{song_id}/lyrics")
async def song_lyrics(song_id: int, request: Request, force: int = 0) -> dict:
    """歌词（带轴 LRC 或无轴纯文本）；未抓取过则现场懒抓（B站字幕+LRCLIB）并缓存。

    存量歌曲无需回填脚本：首次打开歌词面板时由此端点自动补齐。
    取不到返回 {"lyrics": null}，已标记不再重复请求外部接口。
    """
    song = library.get_song(song_id)
    if song is None:
        raise HTTPException(status_code=404, detail="歌曲不存在")
    if force:
        song.lyrics_checked = 0
        library.update_lyrics(song_id, "", "")
    if not song.lyrics_checked:
        await request.state.lyrics.ensure_for_song(song_id, force=bool(force))
        song = library.get_song(song_id) or song
    return {"lyrics": song.lyrics or None, "source": song.lyrics_source or None}


@router.post("/lyrics/preview")
async def lyrics_preview(request: Request, payload: dict) -> dict:
    """实时流试听歌取词（不落库）：按 bvid 现解析 cid/aid，走同一套字幕+LRCLIB 链路。"""
    bvid = str(payload.get("bvid") or "")
    if not re.fullmatch(r"BV[0-9A-Za-z]{10}", bvid):
        raise HTTPException(status_code=400, detail="bvid 格式错误")
    result = await request.state.lyrics.fetch_preview(
        bvid,
        title=str(payload.get("title") or ""),
        artist=str(payload.get("artist") or ""),
        duration=max(0, int(payload.get("duration") or 0)),
    )
    return {"lyrics": result[0] if result else None, "source": result[1] if result else None}


def _album_of(song) -> Album | None:
    if not song.album_id:
        return None
    return library.get_album(song.album_id)


async def _remove_series_song_from_bili(request: Request, song) -> None:
    """系列子作品移出曲库后的 B 站侧：取消该视频收藏（视频级，一次）。

    失败登记到 syncer 自愈，期间该 bvid 压制拉取（不会删完又被拉回）。
    """
    if not song.aid:
        return
    folder_id = song.fav_folder_id or library.find_fav_folder_by_bvid(song.bvid)
    try:
        if folder_id:
            await request.state.bili.unfavorite_song(song.aid, folder_id=folder_id)
        else:
            await request.state.bili.unfavorite_song(song.aid)
    except (BiliApiError, httpx.HTTPError):
        request.state.syncer.defer_unfav(song.bvid, song.aid, folder_id)


@router.post("/songs/{song_id}/collect")
async def collect_song_api(song_id: int, request: Request, playlist_id: int = 0) -> dict:
    """把合集里的某个子作品收藏进曲库（可指定歌单）。

    paged：只点亮这一行（B 站视频收藏导入时已成立，本地挑歌标记，逐分 P 星标）。
    series（v0.5.0）：星标 = 该视频在 B 站收藏一次（后台尽力而为，失败由对账补收藏）。
    """
    song = library.collect_song(song_id, playlist_id)
    if song is None:
        raise HTTPException(status_code=404, detail="歌曲不存在")
    album = _album_of(song)
    importer = getattr(request.state, "importer", None)
    if importer is not None and album is not None and (
        album.kind == "series"
        or (album.kind == "paged" and not library.find_fav_folder_by_bvid(song.bvid))
    ):
        asyncio.create_task(importer.favorite_series_song(song_id))
    return {"ok": True, "song": song_out(song)}


@router.post("/songs/{song_id}/uncollect")
async def uncollect_song_api(song_id: int, request: Request) -> dict:
    """取消收藏：三处入口（播放条星/歌词页星/行内星）共用这一份语义。

    单视频：删除本行 + 取消 B 站收藏（与 DELETE /songs/{id} 一致；星=B站收藏，
    不留「应用里没了、收藏夹还在」的幽灵态——v2.0.1 修正）。
    paged：仅该行退出曲库（目录态），B 站视频级收藏与专辑容器都不动——
    逐分 P 挑歌是刻意设计（用户验收口径：「收藏的才星星」），可再点星收回。
    series：该视频全部行退回目录态（容器保留）+ 取消该视频收藏。
    """
    song = library.get_song(song_id)
    if song is None:
        raise HTTPException(status_code=404, detail="歌曲不存在")
    album = _album_of(song)
    if album is not None and album.kind == "series":
        library.uncollect_bvid_rows(song.bvid, album.id or 0)
        asyncio.create_task(_remove_series_song_from_bili(request, song))
    elif album is not None:  # paged：仅退这一行
        if not library.uncollect_song(song_id):
            raise HTTPException(status_code=404, detail="歌曲不存在")
    else:
        fids = library.song_fav_folders(song_id)
        if not library.delete_song(song_id, request.state.files):
            raise HTTPException(status_code=404, detail="歌曲不存在")
        bili: BiliClient = request.state.bili
        if song.aid:
            if fids:
                for fid in fids:
                    try:
                        await bili.unfavorite_song(song.aid, folder_id=fid)
                    except BiliApiError:
                        pass
            else:
                try:
                    asyncio.create_task(bili.unfavorite_song(song.aid))  # 旧数据：后台有界查找
                except BiliApiError:
                    pass
    return {"ok": True}


@router.delete("/songs/{song_id}")
async def delete_song_api(
    song_id: int, request: Request, files: FileStore = Depends(_files)
) -> dict:
    song = library.get_song(song_id)
    if song is None:
        raise HTTPException(status_code=404, detail="歌曲不存在")
    # 系列子作品：删除 = 退出曲库 + 取消该视频收藏；目录行保留（系列其余不受影响）
    album = _album_of(song)
    if album is not None and album.kind == "series":
        library.uncollect_bvid_rows(song.bvid, album.id or 0)
        asyncio.create_task(_remove_series_song_from_bili(request, song))
        return {"ok": True}
    fids = library.song_fav_folders(song_id)
    if not library.delete_song(song_id, files):
        raise HTTPException(status_code=404, detail="歌曲不存在")
    # 删歌即取消收藏（夹池强关联曲库）；失败不影响本地删除
    bili: BiliClient = request.state.bili
    if song.aid:
        if fids:
            for fid in fids:
                try:
                    await bili.unfavorite_song(song.aid, folder_id=fid)
                except BiliApiError:
                    pass
        else:
            try:
                asyncio.create_task(bili.unfavorite_song(song.aid))  # 旧数据：后台有界查找
            except BiliApiError:
                pass
    return {"ok": True}


# ---- 曲库同步（账号 ⇆ 收藏夹池） ----

@router.post("/sync", status_code=202)
async def create_sync(request: Request) -> dict:
    """双向对账：拉取（夹→本地导入）+ 推送（本地→补收藏）。已有进行中的同步则幂等返回。"""
    state = request.state.syncer.submit()
    return state.out()


@router.get("/sync/{sync_id}")
def get_sync(sync_id: str, request: Request) -> dict:
    state = request.state.syncer.get(sync_id)
    if state is None:
        raise HTTPException(status_code=404, detail="同步任务不存在")
    return state.out()


@router.get("/events")
async def library_events(request: Request) -> StreamingResponse:
    """SSE：曲库/歌单变更实时推给浏览器（EventSource），前端免手动刷新。

    事件按账号 mid 过滤（导入入库、对账删除发布时携带）；15 秒无事件发
    心跳注释行保活，断开由连接取消触发 finally 退订。
    """
    mid = request.state.mid
    queue = events.subscribe(mid)

    async def stream():
        try:
            yield "retry: 3000\n\n"
            while True:
                try:
                    name, data = await asyncio.wait_for(queue.get(), timeout=15)
                except asyncio.TimeoutError:
                    yield ": ping\n\n"
                    continue
                payload = json.dumps(data, ensure_ascii=False) if data is not None else name
                yield f"event: {name}\ndata: {payload}\n\n"
        finally:
            events.unsubscribe(queue)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ---- #23 跨端播放会话（Phase 1：设备注册 / 状态上报 / 只读快照） ----
# 详见 docs/issue-ledger.md §2：搬的是会话状态不是音频，接收端自己取流并 seek。
# Phase 2 再加命令通道（play/pause/next/seek）与移交握手。

_DEVICE_ID = Field(min_length=6, max_length=64)   # 字符白名单由 session_bus 清洗（v1/v2 都稳）


class DeviceHello(BaseModel):
    deviceId: str = _DEVICE_ID
    name: str = Field(default="", max_length=40)
    kind: str = Field(default="browser", max_length=16)


class SessionReport(BaseModel):
    deviceId: str = _DEVICE_ID
    name: str = Field(default="", max_length=40)
    kind: str = Field(default="browser", max_length=16)
    queue: list[dict] = Field(default_factory=list)   # 上限由 session_bus 截断（pydantic v1 不支持 list 上的 max_length）
    index: int = Field(default=0, ge=0)
    position: float = Field(default=0.0, ge=0)
    playing: bool = False
    volume: int = Field(default=100, ge=0, le=100)   # 本机音量：其他设备据此显示/改写
    repeat: str = Field(default="off", max_length=8)
    shuffle: bool = False


@router.post("/devices/hello")
def devices_hello(body: DeviceHello, request: Request) -> dict:
    """设备注册 + 拉会话快照（页面打开时调一次）。"""
    return session_bus.hello(request.state.mid, body.deviceId, body.name, body.kind)


@router.get("/devices")
def list_devices(request: Request) -> dict:
    return {"devices": session_bus.devices(request.state.mid)}


@router.get("/session")
def get_playback_session(request: Request) -> dict:
    """会话快照（含队列）——「从别台设备的进度继续」时按需拉取。"""
    return session_bus.snapshot(request.state.mid)


@router.put("/session")
def report_playback_session(body: SessionReport, request: Request) -> dict:
    """本机上报播放状态；被抢走的设备经 sessionChanged 事件收到提示（Phase 2 做显式移交）。"""
    mid = request.state.mid
    result = session_bus.report(
        mid, body.deviceId,
        (body.model_dump() if hasattr(body, "model_dump") else body.dict()),   # v2 / v1 都支持
        name=body.name, kind=body.kind
    )
    light = session_bus.summary(mid)          # 摘要不含队列，避免每 5 秒推几十 KB
    events.publish(mid, "sessionChanged", {
        "session": light["session"],
        "devices": light["devices"],
        "preemptedDeviceId": result["preemptedDeviceId"],
        "queueChanged": result["queueChanged"],
    })
    return result


class SessionCommand(BaseModel):
    deviceId: str = _DEVICE_ID
    type: str = Field(min_length=3, max_length=16)
    payload: dict = Field(default_factory=dict)
    revision: int | None = Field(default=None, ge=0)


class TransferStart(BaseModel):
    fromDeviceId: str = Field(default="", max_length=64)
    toDeviceId: str = _DEVICE_ID


class TransferPosition(BaseModel):
    deviceId: str = _DEVICE_ID
    position: float = Field(default=0.0, ge=0)


class TransferClaimed(BaseModel):
    deviceId: str = _DEVICE_ID
    position: float | None = Field(default=None, ge=0)
    release: bool = False


@router.post("/session/command", status_code=202)
def session_command(body: SessionCommand, request: Request) -> dict:
    """控制器 → active 设备的命令（pause/next/seek…）。服务端只转发，不碰播放。"""
    mid = request.state.mid
    result = session_bus.command(mid, body.deviceId, body.type, body.payload, body.revision)
    if not result.get("accepted"):
        if result.get("reason") == "stale-revision":
            raise HTTPException(status_code=409, detail={"reason": "stale-revision",
                                                         "revision": result.get("revision")})
        if result.get("reason") == "bad-command":
            raise HTTPException(status_code=400, detail="不支持的命令")
        return result   # self-active / no-session / target-offline：客户端据此直接本地执行或提示
    events.publish(mid, "sessionCommand", {"targetDeviceId": result["targetDeviceId"],
                                           **result["command"]})
    return result


@router.post("/session/transfer", status_code=202)
def session_transfer(body: TransferStart, request: Request) -> dict:
    """发起移交：广播给发送端（现报进度）与接收端（预加载）。"""
    mid = request.state.mid
    result = session_bus.start_transfer(mid, body.fromDeviceId, body.toDeviceId)
    if not result.get("ok"):
        code = 409 if result.get("reason") in ("no-session", "source-offline", "target-offline") else 400
        raise HTTPException(status_code=code, detail=result.get("reason", "transfer-failed"))
    session = result["session"]
    transfer = result["transfer"]
    events.publish(mid, "transferRequest", {"toDeviceId": transfer["toDeviceId"],
                                            "fromDeviceId": transfer["fromDeviceId"],
                                            "position": transfer["position"]})
    # 接收端要队列才能预加载；队列表在这里一次性给全
    full = session_bus.snapshot(mid)["session"] or {}
    events.publish(mid, "transferIn", {
        "fromDeviceId": transfer["fromDeviceId"],
        "toDeviceId": transfer["toDeviceId"],
        "queue": full.get("queue", []),
        "index": full.get("index", 0),
        "position": transfer["position"],
        "revision": full.get("revision", 0),
    })
    return result


@router.post("/session/position")
def session_position(body: TransferPosition, request: Request) -> dict:
    """发送端现报精确进度（规则①：现场读 currentTime，不用缓存心跳）。"""
    mid = request.state.mid
    result = session_bus.live_position(mid, body.deviceId, body.position)
    if not result.get("ok"):
        raise HTTPException(status_code=409, detail="没有进行中的移交")
    events.publish(mid, "transferPosition", {"position": result["transfer"]["position"],
                                             "fromDeviceId": body.deviceId})
    return result


@router.post("/session/claimed")
def session_claimed(body: TransferClaimed, request: Request) -> dict:
    """接收端 canplay 就绪 → 正式接管（规则②：到这一步发送端才淡出）；release=True 时同步释放跨端串流。"""
    mid = request.state.mid
    result = session_bus.claim(mid, body.deviceId, body.position, release=body.release)
    if not result.get("ok"):
        raise HTTPException(status_code=409, detail="没有进行中的移交")
    light = session_bus.summary(mid)
    events.publish(mid, "sessionChanged", {
        "session": light["session"], "devices": light["devices"],
        "transfer": light["transfer"], "queueChanged": False,
        "claimedBy": body.deviceId, "fromDeviceId": result["fromDeviceId"],
        "released": bool(result.get("released")),
    })
    return result


class PlaybackStatePayload(BaseModel):
    version: int = 2
    mode: str = Field(default="library", max_length=16)
    updatedAt: int = Field(default=0, ge=0)
    position: float = Field(default=0.0, ge=0)
    duration: float = Field(default=0.0, ge=0)
    songId: int = 0
    albumId: str | None = Field(default=None, max_length=64)
    song: dict | None = None
    queue: list[dict] = Field(default_factory=list)
    queueIndex: int = Field(default=0, ge=0)
    queueIds: list[int] = Field(default_factory=list)
    searchRadio: bool = False


def _clean_playback_song(raw: dict | None) -> dict | None:
    if not isinstance(raw, dict):
        return None
    bvid = str(raw.get("bvid") or "")[:20]
    if not bvid:
        return None
    try:
        song_id = int(raw.get("id") or raw.get("songId") or 0)
    except (TypeError, ValueError):
        song_id = 0
    try:
        cid = max(0, int(raw.get("cid") or 0))
    except (TypeError, ValueError):
        cid = 0
    try:
        duration = max(0, int(round(float(raw.get("duration") or 0))))
    except (TypeError, ValueError):
        duration = 0
    cover = str(raw.get("coverUrl") or raw.get("cover") or "")[:400]
    audio_url = str(raw.get("audioUrl") or "")[:300]
    out = {
        "id": song_id,
        "songId": song_id,
        "bvid": bvid,
        "cid": cid,
        "title": str(raw.get("title") or "")[:200],
        "artist": str(raw.get("artist") or "")[:120],
        "coverUrl": cover,
        "cover": cover,
        "duration": duration,
        "audioUrl": audio_url or (f"/api/stream/{bvid}" + (f"?cid={cid}" if cid else "")),
        "qualityLabel": str(raw.get("qualityLabel") or "在线")[:32],
    }
    if raw.get("albumId") is not None:
        out["albumId"] = str(raw.get("albumId"))[:64]
    if raw.get("radio"):
        out["radio"] = True
    return out


@router.get("/playback/state")
def get_playback_state(request: Request) -> dict:
    """读取上次保存的播放进度与队列，供打开应用时一键继续播放。"""
    path = account_playback_state_path(request.state.mid)
    if not path.exists():
        return {"state": None}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return {"state": data if isinstance(data, dict) else None}
    except (OSError, ValueError):
        return {"state": None}


_PLAYBACK_STATE_LOCK = threading.Lock()


@router.put("/playback/state")
def save_playback_state(body: PlaybackStatePayload, request: Request) -> dict:
    """持久化当前播放状态（曲目、进度、队列），切歌/暂停/退出时保存。"""
    raw = body.model_dump() if hasattr(body, "model_dump") else body.dict()
    mode = raw.get("mode") if raw.get("mode") in ("library", "album", "trial") else "library"
    clean_queue = []
    for item in (raw.get("queue") or [])[:200]:
        cleaned = _clean_playback_song(item)
        if cleaned:
            clean_queue.append(cleaned)
    clean_ids = []
    for x in (raw.get("queueIds") or [])[:2000]:
        try:
            clean_ids.append(int(x))
        except (TypeError, ValueError):
            continue
    data = {
        "version": 2,
        "mode": mode,
        "updatedAt": max(0, int(raw.get("updatedAt") or 0)),
        "position": max(0.0, float(raw.get("position") or 0.0)),
        "duration": max(0.0, float(raw.get("duration") or 0.0)),
        "songId": int(raw.get("songId") or 0),
        "albumId": str(raw["albumId"])[:64] if raw.get("albumId") is not None else None,
        "song": _clean_playback_song(raw.get("song")),
        "queue": clean_queue,
        "queueIndex": max(0, int(raw.get("queueIndex") or 0)),
        "queueIds": clean_ids,
        "searchRadio": bool(raw.get("searchRadio")),
    }
    path = account_playback_state_path(request.state.mid)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.stem}.{uuid.uuid4().hex}.tmp")
    with _PLAYBACK_STATE_LOCK:
        try:
            tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, path)
        finally:
            if tmp.exists():
                try:
                    tmp.unlink()
                except OSError:
                    pass
    return {"ok": True}


# ---- B 站搜索 ----

def _fmt_duration(seconds: int) -> str:
    h, rem = divmod(max(0, int(seconds or 0)), 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def search_out(h) -> dict:
    return {
        "bvid": h.bvid,
        "avid": h.avid,
        "title": h.title,
        "artist": h.artist,
        "duration": h.duration,
        "durationText": _fmt_duration(h.duration),
        "coverUrl": h.cover_url,
        "play": h.play,
        "importUrl": f"https://www.bilibili.com/video/{h.bvid}",
    }


@router.get("/search")
async def search_bili(
    q: str = "", keyword: str = "", page: int = 1, bili: BiliClient = Depends(_bili)
) -> dict:
    """B 站站内搜索（WBI 签名综合搜索，仅视频分区），找到后可直接把 importUrl 提交导入。

    兼容 q / keyword 两种参数名（q 与曲库搜索框一致）。
    """
    kw = (keyword or q).strip()
    hits = await bili.search_videos(kw, page=page)
    return {"keyword": kw, "results": [search_out(h) for h in hits]}


# ---- 导出（曲库 → B 站收藏夹） ----

@router.get("/playlists/{pid}/covers")
def playlist_covers(pid: int) -> dict:
    """用户歌单详情封面素材：取歌单内最新的 4 首视频封面（前端做 mosaic 艺术化）。"""
    covers = [song_out(s)["coverUrl"] for s in library.list_songs(limit=4, playlist_id=pid)]
    return {"covers": [c for c in covers if c]}


@router.get("/playlists/{pid}/share-link")
async def playlist_share_link(pid: int, request: Request) -> dict:
    """歌单详情页「分享」：返回该歌单对应 B 站收藏夹的首夹链接。"""
    bili = request.state.bili
    mid = int(bili.store.get("mid") or await bili.get_my_mid())
    if pid == 0:  # 全部歌曲 = 主夹（bilimusic）
        main_id = await bili.ensure_fav_folder()
        return {"name": "我的曲库", "link": f"https://space.bilibili.com/{mid}/favlist?fid={main_id}", "folderCount": 1}
    p = playlists.get_playlist(pid)
    if p is None:
        raise HTTPException(status_code=404, detail="歌单不存在")
    ids = playlists.folder_ids(p)
    if not ids:  # 本地还没记到夹 id：现场比对一次 B 站收藏夹（按标题认领）
        await playlists.adopt_folders(bili)
        ids = playlists.folder_ids(p)
    if not ids:
        raise HTTPException(status_code=409, detail="该歌单还没有同步到 B 站收藏夹，先收藏几首歌")
    return {"name": p.name, "link": f"https://space.bilibili.com/{mid}/favlist?fid={ids[0]}", "folderCount": len(ids)}


@router.post("/exports", status_code=202)
async def create_export(request: Request) -> dict:
    state = request.state.exporter.submit()
    return {"exportId": state.id, "total": state.total, "status": state.status}


@router.get("/exports/{export_id}")
def get_export(export_id: str, request: Request) -> dict:
    state = request.state.exporter.get(export_id)
    if state is None:
        raise HTTPException(status_code=404, detail="导出任务不存在")
    return state.out()


class ExportPoll(BaseModel):
    exportId: str = Field(min_length=12, max_length=12, pattern=r"^[0-9a-f]{12}$")


@router.post("/exports/status")
def poll_export(body: ExportPoll, request: Request) -> dict:
    """Web 端轮询用（静态路径 + 请求体传 id）。"""
    state = request.state.exporter.get(body.exportId)
    if state is None:
        raise HTTPException(status_code=404, detail="导出任务不存在")
    return state.out()


# ---- 推荐池（滚动链接组，不落音频） ----

def rec_out(i) -> dict:
    return {
        "bvid": i.bvid,
        "title": i.title,
        "artist": i.artist,
        "duration": i.duration,
        "durationText": _fmt_duration(i.duration),
        "coverUrl": i.cover_url,
        "genre": i.genre,
        "seedBvid": i.seed_bvid,
        "expiresAt": i.expires_at.isoformat(),
    }


class RecSeed(BaseModel):
    songId: int = Field(gt=0)


@router.post("/recs/seed", status_code=202)
async def recs_seed(body: RecSeed, request: Request) -> dict:
    """播放起播时搭车调用：以当前歌为种子采集相关推荐（服务端频控，幂等）。"""
    song = library.get_song(body.songId)
    if song is None:
        raise HTTPException(status_code=404, detail="歌曲不存在")
    bili: BiliClient = request.state.bili
    asyncio.create_task(recs.collect_for_song(bili, song))
    return {"queued": True}


@router.get("/recs")
def recs_list(genre: str = "", mode: str = "") -> dict:
    """mode=today 返回今日推荐；否则按 genre 过滤（空 = 全部）。"""
    if mode == "today":
        items = recs.daily_items()
    else:
        items = recs.list_items(genre=genre)
    return {"items": [rec_out(i) for i in items]}


@router.delete("/recs/{bvid}")
def recs_dismiss(bvid: str) -> dict:
    recs.dismiss(bvid)
    return {"ok": True}


# ---- 漫游电台（v2.1 A5：池子只读消费；跳过走 DELETE /recs/{bvid} 出池即负反馈） ----

class RadioBody(BaseModel):
    seedBvid: str
    exclude: list[str] = Field(default_factory=list)
    seedTitle: str = ""
    count: int = Field(default=3, ge=1, le=3)
    seedOnly: bool = False


@router.post("/radio/next")
async def radio_next(body: RadioBody, request: Request) -> dict:
    if not re.fullmatch(r"BV[0-9A-Za-z]{10}", body.seedBvid):
        raise HTTPException(status_code=400, detail="bvid 格式错误")
    items = radio.next_batch(body.seedBvid, body.exclude, body.count,
                             title=body.seedTitle, strict=body.seedOnly)
    if body.seedOnly and not items:
        return {"songs": await radio.related_batch(
            request.state.bili, body.seedBvid, body.exclude, body.count
        )}
    return {"songs": [rec_out(i) for i in items]}


# ---- 实时流代理（推荐试听：解析直链后边下边转发，不落盘） ----

def _pick_stream_cid(cids: list[int], cid: int | None) -> int:
    """流路由分 P 选择：默认第一分 P；显式 cid 必须属于该视频（防串 P），否则 400。"""
    picked = cids[0]
    if cid is not None and cid > 0:
        if cid not in cids:
            raise HTTPException(status_code=400, detail="cid 与该视频不匹配")
        picked = cid
    return picked


@router.get("/stream/{bvid}")
async def stream_bvid(
    bvid: str,
    request: Request,
    cid: int | None = None,
    tier: str = "best",
    range_header: str | None = Header(default=None, alias="Range"),
):
    """推荐歌曲实时播放：现解析 playurl → 代理 CDN 音频流（支持 Range/206）。

    直链域名经 url_guard 白名单校验，仅放行 B 站 CDN。
    cid：可选分 P 指定（曲库多分 P 歌曲按导入时存的 Song.cid 路由，避免播成 P1）；
    必须属于该视频，否则 400 而不是静默播错。
    tier：source 先解析当前账号可用的最高音轨，再使用该音轨专属的缓存。
    旧客户端仍可传 best/192/132/64 档位帽，非法值按 best。
    v2.2 T1 轻缓存：播放穿写落盘（只缓存听过的），重听直接回本地；
    解析或取流全挂时，兜底回放缓存里听过的部分——「听歌不被打断」。
    """
    if not re.fullmatch(r"BV[0-9A-Za-z]{10}", bvid):
        raise HTTPException(status_code=400, detail="bvid 格式错误")
    source = tier == "source"
    tier = tier if tier in TIER_ALLOWED else "best"
    bili: BiliClient = request.state.bili

    # 显式 cid（曲库歌）：先于任何网络请求查缓存——离线时这是唯一能出声的路径
    direct_key = cache.cache_key(bvid, cid, tier) if cid and not source else None
    if direct_key:
        cached = cache.get(direct_key)
        if cached:
            return _file_response(cached, range_header)

    try:
        cids = await bili.video_page_cids(bvid)
    except BiliApiError as exc:
        if direct_key:
            hit = _cache_fallback(direct_key, range_header)
            if hit:
                return hit
        raise HTTPException(status_code=502, detail=exc.message)
    picked = _pick_stream_cid(cids, cid)
    key = None if source else cache.cache_key(bvid, picked, tier)
    if key and key != direct_key:
        cached = cache.get(key)
        if cached:
            return _file_response(cached, range_header)
    try:
        streams = await bili.get_audio_streams(bvid, picked)
    except BiliApiError as exc:
        hit = _cache_fallback(key, range_header) if key else None
        if hit:
            return hit
        raise HTTPException(status_code=502, detail=exc.message)
    best = pick_best_audio(streams, tier)
    candidates = bili.candidate_urls(best)
    if source:
        # 直链签名会刷新，媒体路径和档位才是缓存身份。旧档位缓存不参与原音播放。
        path = urllib.parse.urlsplit(best.base_url).path
        media_id = hashlib.sha256(path.encode()).hexdigest()[:24]
        key = cache.cache_key(bvid, picked, f"source_{best.quality_id}_{media_id}")
    response_headers = {"cache-control": "no-store"} if source else {}

    # 完整缓存直出（探针之前：重放零 CDN 请求）
    cached = cache.get(key)
    if cached:
        response = _file_response(cached, range_header)
        response.headers.update(response_headers)
        return response

    # ---------- v2.2 中继模式：起播即后台整曲预取，播放只吃本地磁盘 ----------
    # 对应成熟流媒体方案里的「提高水位预缓冲 / 本地磁盘级分片缓存」：锁屏、切应用、
    # 网络瞬断只影响后台预取任务（可重试续传），客户端永远在跟 localhost 说话，
    # CDN 抖动不再打进播放流。探不到全长或预取额满时，落回旧的实时代理路径。
    total = await _probe_total(bili, best)
    if total and total > 64 * 1024:

        async def relay_fetch(w, start):
            pos = start
            try:
                for attempt in range(max(4, len(candidates) * 2)):
                    url = candidates[attempt % len(candidates)]
                    try:
                        validate_bilibili_url(url)
                    except UnsafeUrlError:
                        continue
                    try:
                        async with bili.http.stream(
                            "GET", url,
                            headers={"Referer": BILIBILI_REFERER, "Range": f"bytes={pos}-"},
                        ) as resp:
                            if resp.status_code >= 400:
                                raise httpx.HTTPStatusError(
                                    f"HTTP {resp.status_code}", request=resp.request, response=resp)
                            if source:
                                partial = resp.status_code == 206 and resp.headers.get(
                                    "content-range", ""
                                ).lower() == f"bytes {pos}-{total - 1}/{total}"
                                full = pos == 0 and resp.status_code == 200 and (
                                    resp.headers.get("content-length") == str(total)
                                )
                                if not (partial or full):
                                    raise httpx.ReadError("CDN 返回的续传范围与音轨不一致")
                            async for chunk in resp.aiter_bytes(64 * 1024):
                                if source and pos + len(chunk) > total:
                                    raise httpx.ReadError("CDN 返回的音轨超出声明长度")
                                if not await w.append(chunk):
                                    return  # 磁盘写失败：append 已标记失败，播放走兜底
                                pos = w.pos
                            if source and pos != total:
                                raise httpx.ReadError("CDN 返回的音轨未传完")
                        await w.finish(ok=True)  # 整曲下载完成，落 meta（complete）
                        return
                    except (httpx.HTTPError, OSError) as exc:
                        log.info("relay %s 第 %d 次预取失败：%s", key, attempt + 1, exc)
                        pos = w.pos
                        await asyncio.sleep(0.3 * (attempt + 1))
                await w.finish(ok=False)  # 候选轮转两圈仍失败：标记失败，播放落回旧代理
            except asyncio.CancelledError:
                await w.finish(ok=False)  # 取消（清缓存/停服）也要收口，别留僵尸条目
                raise

        writer, _task = cache.start_relay(key, total, relay_fetch)
        if writer is not None:
            bounds = _range_bounds(range_header, total)
            if bounds is not None:
                start, end = bounds
                response = _relay_response(writer, start, total, range_header, end=end)
                response.headers.update(response_headers)
                return response
            # Range 头解析不了（异常客户端）：落回旧代理，不影响播放

    headers = {"Referer": BILIBILI_REFERER}
    if range_header:
        headers["Range"] = range_header

    # #45 弱网：B 站同一路音频会给多个 CDN 镜像（base_url + backup_url），
    # 以前只用 base_url，首选节点拥塞/故障就直接 502。这里按候选顺序换源重试，
    # 每次之间留一点退避，全失败才报错（只在首字节之前换源，已经开始推流就不再切）。
    upstream = None
    for idx, url in enumerate(candidates):
        try:
            validate_bilibili_url(url)
        except UnsafeUrlError:
            continue
        try:
            resp = await bili.http.send(
                bili.http.build_request("GET", url, headers=headers), stream=True
            )
        except (httpx.HTTPError, OSError) as exc:  # 连接层失败 → 换下一个镜像
            log.info("stream %s 取流失败（%s）：%s", bvid, idx, exc)
            if idx + 1 < len(candidates):
                await asyncio.sleep(0.3 * (idx + 1))
            continue
        if resp.status_code < 400:
            upstream = resp
            if idx:
                log.info("stream %s 已切到备用 CDN #%d", bvid, idx)
            break
        await resp.aclose()
        if idx + 1 < len(candidates):
            await asyncio.sleep(0.3 * (idx + 1))

    if upstream is None:
        hit = _cache_fallback(key, range_header) if not source else None
        if hit:
            return hit
        raise HTTPException(status_code=502, detail="B 站 CDN 拒绝了播放请求（已尝试全部镜像）")

    out_headers = response_headers
    for h in ("content-length", "content-range", "accept-ranges"):
        if h in upstream.headers:
            out_headers[h] = upstream.headers[h]

    # T1 穿写：只有从头读（无 Range 或 start=0）才有资格写——
    # 中途 seek 拿到的是残段，拼不回完整文件。Writer 惰性创建：响应体没被
    # 消费（测试/HEAD 类场景）就绝不碰磁盘。
    # 同 key 已有中继在写最终文件时不再穿写：旧 Writer 的 tmp+rename 会截断它。
    can_cache = not source and (
        not range_header or str(range_header).startswith("bytes=0")
    ) and cache.relay_active(key) is None
    total = _upstream_total(upstream) if can_cache else None
    writer = None

    async def gen():
        nonlocal writer
        try:
            async for chunk in upstream.aiter_bytes(64 * 1024):
                if can_cache and writer is None:
                    writer = cache.Writer(key)
                if writer:
                    writer.write(chunk)
                yield chunk
        finally:
            if writer is not None:
                # 客户端跳歌/断开也照常收尾：听过的那部分就是「听过的」，留作兜底
                writer.finish(total)
                writer = None
            await upstream.aclose()

    return StreamingResponse(
        gen(), status_code=upstream.status_code, media_type="audio/mp4", headers=out_headers
    )


async def _probe_total(bili: BiliClient, best) -> int | None:
    """bytes=0-0 探整曲全长（playurl 有 600s 缓存，近乎零成本）；失败返回 None。"""
    for url in bili.candidate_urls(best):
        try:
            validate_bilibili_url(url)
        except UnsafeUrlError:
            continue
        try:
            resp = await bili.http.send(
                bili.http.build_request("GET", url, headers={"Referer": BILIBILI_REFERER, "Range": "bytes=0-0"}),
                stream=True,
            )
        except (httpx.HTTPError, OSError):
            continue
        try:
            if resp.status_code == 206:
                m = re.search(r"/(\d+)\s*$", resp.headers.get("content-range", ""))
                if m:
                    return int(m.group(1))
            if resp.status_code == 200:
                try:
                    return int(resp.headers.get("content-length") or 0) or None
                except ValueError:
                    return None
        finally:
            await resp.aclose()
    return None


def _range_start(range_header: str | None, total: int) -> int | None:
    """解析客户端 Range 起点为绝对字节；无 Range = 0；解析不了返回 None。"""
    if not range_header:
        return 0
    m = re.match(r"bytes=(\d*)-(\d*)$", range_header.strip())
    if not m or (not m.group(1) and not m.group(2)):
        return 0 if not range_header.strip() else None
    if m.group(1):
        return min(int(m.group(1)), total - 1)
    return max(0, total - int(m.group(2)))  # bytes=-N：末尾 N 字节


def _range_bounds(range_header: str | None, total: int) -> tuple[int, int] | None:
    """解析客户端 Range 起止字节 [start, end]（闭区间）；无 Range 返回整文件。"""
    if not range_header or not range_header.strip():
        return (0, total - 1)
    m = re.match(r"bytes=(\d*)-(\d*)$", range_header.strip())
    if not m or (not m.group(1) and not m.group(2)):
        return None
    if m.group(1):
        s = min(int(m.group(1)), total - 1)
        e = min(int(m.group(2)), total - 1) if m.group(2) else total - 1
        if e < s:
            return None
        return (s, e)
    n = int(m.group(2))
    if n <= 0:
        return None
    return (max(0, total - n), total - 1)


def _read_at(path: Path, offset: int, length: int) -> bytes:
    try:
        with open(path, "rb") as fh:
            fh.seek(offset)
            return fh.read(length)
    except OSError:
        return b""


def _relay_response(
    writer,
    start: int,
    total: int,
    range_header: str | None,
    end: int | None = None,
):
    """本地中继响应：客户端按 Range 读「正在增长的缓存文件」。

    预取落后于播放位置时空转等待（12s 预算），耗尽即断流——浏览器会以新
    Range 重进（届时预取多半已续上），仍失败则由旧代理路径接管。
    """
    last = total - 1 if end is None else min(end, total - 1)
    limit = last + 1
    headers = {"accept-ranges": "bytes"}
    if range_header:
        status = 206
        headers["content-range"] = f"bytes {start}-{last}/{total}"
        headers["content-length"] = str(limit - start)
    else:
        status = 200
        headers["content-length"] = str(total)

    async def gen():
        offset = start
        budget = 12.0
        while offset < limit:
            if writer.done:
                pos = writer.pos
                if offset >= pos:
                    break  # 预取已结束且没有更多字节：交给浏览器重进/自愈
            else:
                pos = await writer.wait_pos(offset, 2.0)
            if offset >= pos:
                budget -= 2.0
                if budget <= 0:
                    log.info("relay %s 预取持续滞后，断流让客户端自愈重进", writer.key)
                    break
                continue
            chunk = _read_at(writer.path, offset, min(256 * 1024, pos - offset, limit - offset))
            if not chunk:
                break
            yield chunk
            offset += len(chunk)

    return StreamingResponse(gen(), status_code=status, media_type="audio/mp4", headers=headers)


def _upstream_total(resp) -> int | None:
    """上游声明的全长：200 看 content-length，206 看 content-range 末段。"""
    m = re.search(r"/(\d+)\s*$", resp.headers.get("content-range", ""))
    if m:
        return int(m.group(1))
    if resp.status_code == 200:
        try:
            return int(resp.headers.get("content-length") or 0) or None
        except ValueError:
            return None
    return None


def _file_response(path: Path, range_header: str | None) -> Response:
    """本地音频按 Range 语义回源（缓存命中直出 / 断网兜底共用）。"""
    size = path.stat().st_size
    headers = {"accept-ranges": "bytes"}
    m = re.match(r"bytes=(\d*)-(\d*)$", (range_header or "").strip())
    if m and (m.group(1) or m.group(2)):
        if m.group(1):
            start = int(m.group(1))
            end = int(m.group(2)) if m.group(2) else size - 1
        else:  # bytes=-N：末尾 N 字节
            start = max(0, size - int(m.group(2)))
            end = size - 1
        end = min(end, size - 1)
        if start >= size or start > end:
            return Response(status_code=416, headers={"content-range": f"bytes */{size}"})
        with open(path, "rb") as fh:
            fh.seek(start)
            body = fh.read(end - start + 1)
        headers["content-range"] = f"bytes {start}-{end}/{size}"
        headers["content-length"] = str(len(body))
        return Response(body, status_code=206, media_type="audio/mp4", headers=headers)
    body = path.read_bytes()
    headers["content-length"] = str(size)
    return Response(body, status_code=200, media_type="audio/mp4", headers=headers)


def _cache_fallback(key: str, range_header: str | None):
    """在线路径全挂时的兜底：完整缓存优先，其次已听过的部分；都没有返回 None。"""
    full = cache.get(key)
    if full:
        return _file_response(full, range_header)
    partial = cache.get_partial(key)
    if partial:
        return _file_response(partial[0], range_header)
    return None


class LoudnessIn(BaseModel):
    bvid: str
    cid: int = 0
    db: float
    duration: float = 0


@router.get("/cache/stats")
async def cache_stats() -> dict:
    """T1 轻缓存：账号页展示用（多少首、多大）。无管理界面，只有这一行状态。"""
    return cache.stats()


@router.post("/cache/clear")
async def cache_clear() -> dict:
    """T1 轻缓存：一键清空（T1 裁决的唯一管理动作）。"""
    return cache.clear()


class PlayLogIn(BaseModel):
    bvid: str = ""
    cid: int = 0
    title: str
    artist: str = ""
    duration: int = 0
    listened: int = 0
    cover: str = ""  # v2.3 播放历史页行级封面（起播时的封面直链）


@router.post("/stats/play")
async def log_play(payload: PlayLogIn) -> dict:
    """B6 听歌统计：一次有效收听（客户端听满 30s 或自然播完）记一行流水。

    只收必要字段并截断长度——统计是本地的，别让它变成第二条上传通道。
    封面只收 http(s) 直链，其余一律置空。
    """
    title = payload.title.strip()[:120]
    if not title:
        raise HTTPException(status_code=422, detail="缺少曲名")
    cover = payload.cover.strip()[:500]
    if not (cover.startswith("http://") or cover.startswith("https://")):
        cover = ""
    with new_session() as session:
        session.add(
            PlayLog(
                bvid=payload.bvid.strip()[:16],
                cid=payload.cid,
                title=title,
                artist=payload.artist.strip()[:80],
                duration=max(0, min(payload.duration, 86400)),
                listened=max(0, min(payload.listened, 86400)),
                cover=cover,
            )
        )
        session.commit()
    return {"ok": True}


@router.get("/stats/summary")
async def stats_summary() -> dict:
    """B6 听歌统计汇总：本周/今日/累计、近 7 天、本周最常听。"""
    return stats.summary()


class StallIn(BaseModel):
    """卡顿自愈取证（#45 后续：锁屏/开屏/切应用瞬间的断流排查）。"""

    phase: str = ""
    tries: int = 0
    ready_state: int = 0
    network_state: int = 0
    current: float = 0
    duration: float = 0
    buffered_ahead: float = 0
    hidden: bool = False
    tier: str = ""
    src: str = ""


@router.post("/debug/stall")
async def debug_stall(payload: StallIn) -> dict:
    """前端每次卡顿自愈动作记一条。只进日志不落库：这是排查证据，不是业务数据。"""
    log.warning(
        "stall-heal phase=%s tries=%s readyState=%s networkState=%s at=%.1f/%.1f bufAhead=%.1fs hidden=%s tier=%s src=%s",
        payload.phase, payload.tries, payload.ready_state, payload.network_state,
        payload.current, payload.duration, payload.buffered_ahead,
        payload.hidden, payload.tier, payload.src,
    )
    return {"ok": True}


@router.get("/loudness")
async def get_loudness(bvid: str, cid: int = 0) -> dict:
    """A4 音量均衡：取某曲已学到的整曲响度（RMS dBFS，负值）；没学过返回 null。

    纯在线模式没有本地音频文件，响度只能播放时由客户端实测；
    这里是跨设备共享点——一台设备学过，其余设备首播即对齐。
    """
    if not re.fullmatch(r"BV[0-9A-Za-z]{10}", bvid):
        raise HTTPException(status_code=400, detail="bvid 格式错误")
    with new_session() as session:
        row = session.get(LoudnessRow, (bvid, cid))
    return {"db": row.db if row else None}


@router.post("/loudness")
async def save_loudness(payload: LoudnessIn) -> dict:
    """A4 音量均衡：落库客户端实测响度。越界值拒收（防脏数据把增益算上天）。"""
    if not re.fullmatch(r"BV[0-9A-Za-z]{10}", payload.bvid):
        raise HTTPException(status_code=400, detail="bvid 格式错误")
    if not -60.0 <= payload.db <= 0.0:
        raise HTTPException(status_code=422, detail="响度超出合理范围")
    with new_session() as session:
        row = session.get(LoudnessRow, (payload.bvid, payload.cid))
        if row is None:
            row = LoudnessRow(bvid=payload.bvid, cid=payload.cid)
        row.db = payload.db
        row.duration = payload.duration
        row.updated_at = datetime.now(timezone.utc)
        session.add(row)
        session.commit()
    return {"ok": True}


@router.get("/stream/{bvid}/quality")
async def stream_quality(
    bvid: str,
    request: Request,
    cid: int | None = None,
    tier: str = "best",
) -> dict:
    """探测某视频在某档位帽下实际会选中的音质（v2.1：播放条档位标签 + 降档决策用）。

    走 get_audio_streams 的 playurl 缓存（600s），起播后调用近乎零成本；
    不发起任何 CDN 取流。
    """
    if not re.fullmatch(r"BV[0-9A-Za-z]{10}", bvid):
        raise HTTPException(status_code=400, detail="bvid 格式错误")
    tier = tier if tier in TIER_ALLOWED else "best"
    bili: BiliClient = request.state.bili
    try:
        cids = await bili.video_page_cids(bvid)
        streams = await bili.get_audio_streams(bvid, _pick_stream_cid(cids, cid))
    except BiliApiError as exc:
        raise HTTPException(status_code=502, detail=exc.message)
    best = pick_best_audio(streams, tier)
    return {"qualityId": best.quality_id, "qualityLabel": quality_label(best.quality_id)}


# ---- 登录（免登录门禁） ----

@auth_router.post("/qrcode")
async def create_qrcode(bili: BiliClient = Depends(_login_bili)) -> dict:
    qr = await bili.qrcode_generate()
    return {
        "qrContent": qr.url,
        "qrPngDataUrl": qr.png_data_url,
        "qrcodeKey": qr.qrcode_key,
        "matrix": qr.matrix,
        "modules": qr.modules,
    }


@auth_router.get("/captcha")
async def get_captcha(bili: BiliClient = Depends(_login_bili)) -> dict:
    """短信登录用的极验参数（gt/challenge/token），前端 initGeetest 弹滑块。"""
    try:
        return await bili.captcha_get()
    except BiliApiError as exc:
        raise HTTPException(status_code=502, detail=exc.message) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=502, detail=f"验证服务连不上（{type(exc).__name__}），请检查网络后重试"
        ) from exc


@auth_router.post("/sms/send")
async def sms_send(payload: dict, bili: BiliClient = Depends(_login_bili)) -> dict:
    tel = str(payload.get("tel") or "").strip()
    if not (tel.isdigit() and len(tel) == 11):
        raise HTTPException(status_code=400, detail="手机号格式不对")
    try:
        data = await bili.sms_send(
            tel, str(payload.get("cid") or "86"),
            token=str(payload.get("token") or ""),
            challenge=str(payload.get("challenge") or ""),
            validate=str(payload.get("validate") or ""),
            seccode=str(payload.get("seccode") or ""),
        )
    except BiliApiError as exc:
        raise HTTPException(status_code=400, detail=exc.message)
    return {"ok": True, "captchaKey": data.get("captcha_key") or ""}


@auth_router.post("/sms/login")
async def sms_login(payload: dict, request: Request, bili: BiliClient = Depends(_login_bili)) -> dict:
    tel = str(payload.get("tel") or "").strip()
    code = str(payload.get("code") or "").strip()
    if not (tel.isdigit() and len(tel) == 11) or not (code.isdigit() and len(code) == 6):
        raise HTTPException(status_code=400, detail="手机号或验证码格式不对")
    try:
        await bili.sms_login(tel, code, str(payload.get("captchaKey") or ""), str(payload.get("cid") or "86"))
    except BiliApiError as exc:
        raise HTTPException(status_code=400, detail=exc.message)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="连接 B 站登录服务失败，请稍后重试") from exc
    await _activate_account_for(request, bili)
    return {"ok": True}


async def _activate_account_for(request: Request, bili: BiliClient) -> None:
    try:
        await request.app.state.accounts.activate(bili, generation=request.state.account_generation)
    except BiliApiError as exc:
        raise HTTPException(status_code=400, detail=exc.message) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="无法确认 B 站登录态，请稍后重试") from exc
    except Exception as exc:
        log.error("账号激活失败（%s）", type(exc).__name__)
        raise HTTPException(status_code=500, detail="账号数据保存失败，登录未完成，请稍后重试") from exc


@auth_router.get("/qrcode/{qrcode_key}")
async def poll_qrcode(qrcode_key: str, request: Request, bili: BiliClient = Depends(_login_bili)) -> dict:
    try:
        poll = await bili.qrcode_poll(qrcode_key)
    except BiliApiError as exc:
        raise HTTPException(status_code=400, detail=exc.message) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="连接 B 站登录服务失败，请稍后重试") from exc
    if poll.status == "confirmed":
        await _activate_account_for(request, bili)
    return {"status": poll.status}


@auth_router.get("/status")
async def auth_status(bili: BiliClient = Depends(_bili)) -> dict:
    status = await bili.login_status()
    return {
        "loggedIn": status.get("loggedIn", False),
        "username": status.get("username", ""),
        "maxQuality": "192K" if status.get("loggedIn") else "64K",
    }


@auth_router.delete("")
async def logout(request: Request) -> dict:
    await request.app.state.accounts.logout()
    return {"ok": True}


@auth_router.post("/logout")
async def logout_post(request: Request) -> dict:
    """Web 页用（静态路径 + POST）。"""
    await request.app.state.accounts.logout()
    return {"ok": True}

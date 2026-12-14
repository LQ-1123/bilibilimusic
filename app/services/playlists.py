"""歌单 ⇆ 收藏夹：每个歌单对应 B 站账号下的公开收藏夹「bilimusic-<歌单名>」。

- 默认歌单「我的曲库」对应主夹「bilimusic」（历史溢出夹 bilimusic2… 也归它）
- B 站支持一个视频同时放入多个收藏夹，因此一首歌可同时属于多个歌单
- 歌单改名 → 收藏夹同步改名（首夹用新名，溢出夹追加编号）
- 账号下未被认领的 bilimusic 系夹由同步自动收养为歌单（换设备即恢复歌单结构）
"""

import asyncio
import json

from sqlmodel import select

from app.bili.client import (
    BiliApiError,
    BiliClient,
    FAV_FOLDER_NAME,
    _DEFAULT_OVERFLOW_RE,
    next_folder_title,
    playlist_folder_title,
    playlist_name_from_title,
)
from app.db.models import Playlist, PlaylistSong, Song
from app.db.session import new_session
from app.services import library

DEFAULT_NAME = "我的曲库"


# ---- 纯 helpers（单测覆盖） ----

def decode_folder_ids(raw: str) -> list[int]:
    try:
        ids = json.loads(raw or "[]")
    except ValueError:
        return []
    return [int(i) for i in ids] if isinstance(ids, list) else []


def encode_folder_ids(ids: list[int]) -> str:
    return json.dumps([int(i) for i in ids])


def playlist_folder_titles(name: str, count: int) -> list[str]:
    """歌单的夹名列表：首夹用歌单名，溢出夹追加编号（2 起）。"""
    base = playlist_folder_title(name)
    return [base] + [f"{base}{i}" for i in range(2, count + 1)]


def next_title_maker(name: str):
    """生成该歌单「全满时建新夹」的命名函数（闭包给 client.favorite_into）。"""
    if name == DEFAULT_NAME:
        return next_folder_title
    base = playlist_folder_title(name)

    def _next(existing: list[str]) -> str:
        taken = {t.strip().lower() for t in existing}
        n = 2
        while f"{base}{n}".lower() in taken:
            n += 1
        return f"{base}{n}"

    return _next


# ---- 查询/维护 ----

def list_playlists() -> list[Playlist]:
    with new_session() as session:
        return list(
            session.exec(select(Playlist).order_by(Playlist.created_at, Playlist.id)).all()
        )


def next_untitled_name(prefix: str = "新建播放列表") -> str:
    """生成不重名的空白播放列表默认名：新建播放列表1、新建播放列表2…"""
    existing = {p.name.strip() for p in list_playlists()}
    n = 1
    while f"{prefix}{n}" in existing:
        n += 1
    return f"{prefix}{n}"


def get_playlist(pid: int) -> Playlist | None:
    with new_session() as session:
        return session.get(Playlist, pid)


def get_default() -> Playlist | None:
    with new_session() as session:
        return session.exec(select(Playlist).where(Playlist.name == DEFAULT_NAME)).first()


def ensure_default() -> Playlist:
    """确保默认歌单存在，并把无主歌曲（playlist_id=0）归入其中。"""
    row = get_default()
    if row is None:
        with new_session() as session:
            row = Playlist(name=DEFAULT_NAME, folder_ids="[]")
            session.add(row)
            session.commit()
            session.refresh(row)
    _adopt_orphan_songs(row.id or 0)
    return row


def _adopt_orphan_songs(default_id: int) -> None:
    with new_session() as session:
        orphans = session.exec(select(Song).where(Song.playlist_id == 0)).all()  # type: ignore[attr-defined]
        if orphans:
            for song in orphans:
                song.playlist_id = default_id
                session.add(song)
            session.commit()
    library.ensure_playlist_links()


def folder_ids(p: Playlist) -> list[int]:
    return decode_folder_ids(p.folder_ids)


def set_folder_ids(pid: int, ids: list[int]) -> None:
    with new_session() as session:
        row = session.get(Playlist, pid)
        if row is not None:
            row.folder_ids = encode_folder_ids(ids)
            session.add(row)
            session.commit()


def remove_row(pid: int) -> None:
    """对账专用：B 站侧夹已消失，仅移除本地歌单行（歌曲已另行处理，不做 B 站操作）。"""
    with new_session() as session:
        row = session.get(Playlist, pid)
        if row is not None:
            session.delete(row)
            session.commit()


# ---- B 站联动操作 ----

async def create(name: str, bili: BiliClient, folder_id: int = 0) -> Playlist:
    """新建歌单：同步创建同名收藏夹（folder_id>0 供收养场景免建夹）。"""
    name = (name or "").strip()
    if not name:
        raise ValueError("歌单名不能为空")
    with new_session() as session:
        exists = session.exec(select(Playlist).where(Playlist.name == name)).first()
        if exists:
            raise ValueError(f"歌单「{name}」已存在")
    if folder_id == 0:
        folder_id = await bili.create_fav_folder(playlist_folder_title(name))
    with new_session() as session:
        row = Playlist(name=name, folder_ids=encode_folder_ids([folder_id]))
        session.add(row)
        session.commit()
        session.refresh(row)
        return row


async def add_song(pid: int, song_id: int, bili: BiliClient) -> dict:
    """把曲库内已有歌曲加入歌单（pid=0 → 默认歌单），保留原有歌单归属（支持多歌单并存）。

    B 站允许同一视频同时加入多个收藏夹，因此不再从原收藏夹取消收藏；
    只把该视频追加收藏进目标歌单的 `bilimusic-<歌单名>` 收藏夹。
    """
    song = library.get_song(song_id)
    if song is None:
        raise ValueError("歌曲不存在")
    if pid:
        target = get_playlist(pid)
        if target is None:
            raise ValueError("歌单不存在")
    else:
        target = ensure_default()
    target_pid = target.id or 0
    library.ensure_playlist_links()
    existing_links = library.list_playlist_links(playlist_id=target_pid, song_id=song_id)
    if existing_links or song.playlist_id == target_pid:
        if not existing_links or not song.collected:
            library.add_song_to_playlist(song_id, target_pid, song.fav_folder_id)
        return {"moved": False, "added": False, "name": target.name}

    # 先写待推送关联（fav_folder_id=0），若 B 站接口暂时失败，同步对账会自动补收藏
    library.add_song_to_playlist(song_id, target_pid, fav_folder_id=0)

    aid = song.aid or (await bili.bvid_to_aid(song.bvid) or 0)
    if aid and not song.aid:
        library.update_aid(song.id, aid)
    folder_id = 0
    if aid:
        ids = folder_ids(target)
        if not ids and target.name != DEFAULT_NAME:
            fid_new = await bili.create_fav_folder(playlist_folder_title(target.name))
            ids = [fid_new]
            set_folder_ids(target_pid, ids)
        folder_id = (
            await bili.favorite_into(aid, ids, next_title_maker(target.name))
            if ids
            else await bili.favorite_song(aid)  # 默认夹池（含收养）
        )
    if folder_id:
        library.set_playlist_fav_folder(song.id, target_pid, folder_id)
        cur_ids = folder_ids(target)
        if folder_id not in cur_ids:
            set_folder_ids(target_pid, [*cur_ids, folder_id])
    return {"moved": True, "added": True, "name": target.name}


async def remove_song(pid: int, song_id: int, bili: BiliClient) -> dict:
    """仅从指定歌单移除歌曲，并只取消该歌单对应 B 站收藏夹内的收藏（不影响其他歌单）。"""
    song = library.get_song(song_id)
    if song is None:
        raise ValueError("歌曲不存在")
    target = get_playlist(pid) if pid else ensure_default()
    if target is None:
        raise ValueError("歌单不存在")
    target_pid = target.id or 0
    removed_fid = library.remove_song_from_playlist(song_id, target_pid)
    if song.aid and removed_fid:
        try:
            await bili.unfavorite_song(song.aid, folder_id=removed_fid)
        except Exception:  # noqa: BLE001
            pass
    return {"removed": True, "name": target.name}


async def rename(pid: int, new_name: str, bili: BiliClient) -> None:
    """改歌单名，收藏夹名同步更新（首夹新名，溢出夹追加编号）。"""
    new_name = (new_name or "").strip()
    if not new_name:
        raise ValueError("歌单名不能为空")
    row = get_playlist(pid)
    if row is None or row.name == new_name:
        return
    ids = folder_ids(row)
    titles = playlist_folder_titles(new_name, len(ids))
    for fid, title in zip(ids, titles):
        await bili.rename_folder(fid, title)
    with new_session() as session:
        dbrow = session.get(Playlist, pid)
        if dbrow is not None:
            dbrow.name = new_name
            session.add(dbrow)
            session.commit()


# ---- 删除歌单（解放歌曲） ----

_move_jobs: set[int] = set()  # 正在后台转移收藏的歌单，防重复提交


async def delete(pid: int, bili: BiliClient) -> dict:
    """删除歌单：歌曲全部移入默认歌单（解放），对应 B 站收藏夹一并删除。

    本地移动立即生效；B 站侧的收藏转移（逐首补收藏进默认池）在后台按频控
    执行，中断由同步推送自愈。先删夹再转移，避免对账期间把歌单复活。
    返回 {"moved": 歌曲数, "folders": 删除的夹数}。
    """
    row = get_playlist(pid)
    if row is None:
        raise ValueError("歌单不存在")
    if row.name == DEFAULT_NAME:
        raise ValueError("默认歌单不能删除")
    if pid in _move_jobs:
        raise ValueError("该歌单正在删除中")
    _move_jobs.add(pid)
    try:
        default = ensure_default()
        default_id = default.id or 0
        ids = folder_ids(row)
        songs = library.list_songs(limit=5000, playlist_id=pid)

        # 删除该歌单的关联边：仍属于其他歌单的歌直接保留；仅在当前歌单的歌解放入默认歌单
        to_transfer: list[int] = []
        with new_session() as session:
            links_del = session.exec(select(PlaylistSong).where(PlaylistSong.playlist_id == pid)).all()
            for lk in links_del:
                session.delete(lk)
            session.flush()
            for s in songs:
                if s.id is None:
                    continue
                other = session.exec(
                    select(PlaylistSong)
                    .where(PlaylistSong.song_id == s.id)
                    .order_by(PlaylistSong.id)
                ).first()
                dbrow = session.get(Song, s.id)
                if dbrow is None:
                    continue
                if other is not None:
                    if dbrow.playlist_id == pid:
                        dbrow.playlist_id = other.playlist_id
                        dbrow.fav_folder_id = other.fav_folder_id
                        session.add(dbrow)
                else:
                    dbrow.playlist_id = default_id
                    dbrow.fav_folder_id = 0
                    session.add(dbrow)
                    session.add(PlaylistSong(playlist_id=default_id, song_id=s.id, fav_folder_id=0))
                    to_transfer.append(s.id)
            folder_row = session.get(Playlist, pid)
            if folder_row is not None:
                session.delete(folder_row)
            session.commit()

        # B 站：先删夹（空了收藏语义由转移补上），避免对账复活歌单
        for fid in ids:
            try:
                await bili.delete_folder(fid)
            except BiliApiError:
                pass  # 夹可能已被手动删除

        # 后台把歌曲的收藏逐首转移进默认池（频控），不阻塞删除响应
        if to_transfer:
            asyncio.create_task(_transfer_favorites(bili, to_transfer))
        return {"moved": len(to_transfer), "folders": len(ids)}
    finally:
        _move_jobs.discard(pid)


async def _transfer_favorites(bili: BiliClient, song_ids: list[int]) -> None:
    """把解放的歌曲收藏逐首转移到默认池（主夹 bilimusic）。单首失败由同步自愈。"""
    for sid in song_ids:
        song = library.get_song(sid)
        if song is None:
            continue
        try:
            aid = song.aid
            if not aid:
                aid = await bili.bvid_to_aid(song.bvid) or 0
                if aid:
                    library.update_aid(song.id, aid)
            if not aid:
                continue
            fid = await bili.favorite_song(aid)
            library.update_fav_folder(song.id, fid)
        except Exception:  # noqa: BLE001
            pass
        await asyncio.sleep(1.2)


async def adopt_folders(
    bili: BiliClient, *, refresh: bool = True, folders: list[dict] | None = None
) -> int:
    """收养账号下未被认领的 bilimusic 系收藏夹（换设备恢复歌单结构），并同步远端改名。

    「bilimusic-<歌单名>」→ 建歌单；「bilimusic」与其编号溢出夹 → 归默认歌单。
    默认强制刷新夹池缓存（refresh=True），避免 60s TTL 吞掉另一端刚新建的歌单夹。
    返回收养的夹数。
    """
    ensure_default()
    if folders is None:
        folders = await bili.list_library_folders(refresh=refresh)
    existing_pls = list_playlists()
    by_name = {p.name.strip(): p for p in existing_pls}
    known: set[int] = set()
    primary_owner: dict[int, Playlist] = {}
    for p in existing_pls:
        p_ids = folder_ids(p)
        known |= set(p_ids)
        if p_ids and p.name != DEFAULT_NAME:
            primary_owner[p_ids[0]] = p

    adopted = 0
    default = get_default()
    default_ids = folder_ids(default)
    for f in folders:
        fid = f["id"]
        title = str(f.get("title") or "").strip()
        if fid in known:
            owner = primary_owner.get(fid)
            if owner is not None:
                remote_name = playlist_name_from_title(title)
                if (
                    remote_name
                    and remote_name != owner.name
                    and remote_name != DEFAULT_NAME
                    and remote_name not in by_name
                ):
                    old_name = owner.name.strip()
                    with new_session() as session:
                        dbrow = session.get(Playlist, owner.id)
                        if dbrow is not None:
                            dbrow.name = remote_name
                            session.add(dbrow)
                            session.commit()
                    by_name.pop(old_name, None)
                    owner.name = remote_name
                    by_name[remote_name] = owner
            continue
        name = playlist_name_from_title(title)
        if name:
            existing_pl = by_name.get(name.strip())
            if existing_pl is not None:
                cur = folder_ids(existing_pl)
                if fid not in cur:
                    updated_ids = [*cur, fid]
                    set_folder_ids(existing_pl.id or 0, updated_ids)
                    existing_pl.folder_ids = encode_folder_ids(updated_ids)
                    if not cur and existing_pl.name != DEFAULT_NAME:
                        primary_owner[fid] = existing_pl
                    adopted += 1
                known.add(fid)
                continue
            try:
                created = await create(name, bili, folder_id=fid)
                by_name[created.name.strip()] = created
                primary_owner[fid] = created
                known.add(fid)
                adopted += 1
            except ValueError:
                continue  # 同名歌单已存在
        elif title.lower() == FAV_FOLDER_NAME:
            if fid not in default_ids:
                default_ids.insert(0, fid)
                adopted += 1
        elif _DEFAULT_OVERFLOW_RE.match(title):  # 编号溢出夹 → 默认歌单
            if fid not in default_ids:
                default_ids.append(fid)
                adopted += 1
    if default is not None and default_ids != folder_ids(default):
        set_folder_ids(default.id, default_ids)
    return adopted

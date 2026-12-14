"""曲库查询与删除。"""

from sqlmodel import or_, select

from app.db.models import Album, PlaylistSong, Song, utc_now
from app.db.session import new_session
from app.storage.files import FileStore


def list_songs(
    q: str = "", limit: int = 500, playlist_id: int = 0, only_collected: bool = True
) -> list[Song]:
    """playlist_id>0 时只返回该歌内的歌；0 返回全部。

    only_collected=True（默认）只返回真正「在曲库」的歌——#37 之后，多 P 合集的
    子作品默认 collected=False，只在合集容器里逐个收藏，不污染曲库。
    """
    with new_session() as session:
        stmt = select(Song).order_by(Song.created_at.desc())
        if limit > 0:
            stmt = stmt.limit(limit)
        if only_collected:
            stmt = stmt.where(Song.collected == True)  # noqa: E712
        if playlist_id:
            sub = select(PlaylistSong.song_id).where(PlaylistSong.playlist_id == playlist_id)
            stmt = stmt.where(or_(Song.playlist_id == playlist_id, Song.id.in_(sub)))  # type: ignore[attr-defined]
        if q.strip():
            kw = f"%{q.strip()}%"
            stmt = stmt.where(or_(Song.title.like(kw), Song.artist.like(kw)))
        return list(session.exec(stmt).all())


def list_albums(only_collected: bool = True) -> list[Album]:
    """列出专辑/合集容器；默认只返回已显式收藏的专辑（collected=True）。"""
    with new_session() as session:
        stmt = select(Album).order_by(Album.created_at.desc())  # type: ignore[attr-defined]
        if only_collected:
            stmt = stmt.where(Album.collected == True)  # noqa: E712
        return list(session.exec(stmt).all())


def set_album_collected(album_id: int, collected: bool) -> Album | None:
    """设置专辑/合集自身的收藏状态（与内部单曲收藏相互独立）。"""
    with new_session() as session:
        album = session.get(Album, album_id)
        if album is None:
            return None
        album.collected = collected
        if collected:
            album.created_at = utc_now()
        session.add(album)
        session.commit()
        session.refresh(album)
        return album


def get_album_by_source(bvid: str) -> Album | None:
    """#37：按源视频找已存在的合集容器（导入幂等，避免重复建容器）。

    v0.5.0：系列容器的 source_bvid 是 "sid:<id>" 前缀，与 bvid 天然不冲突。
    """
    with new_session() as session:
        return session.exec(select(Album).where(Album.source_bvid == bvid)).first()


def get_album(album_id: int) -> Album | None:
    with new_session() as session:
        return session.get(Album, album_id)


def rows_by_bvid(bvid: str) -> list[Song]:
    """该视频的全部分 P 行（系列导入幂等/认领散曲用）。"""
    with new_session() as session:
        return list(session.exec(select(Song).where(Song.bvid == bvid)))


def find_fav_folder_by_bvid(bvid: str) -> int:
    """同视频已有行记录过收藏位置 → 复用该夹 id（B 站收藏是视频级的，不重复请求）。"""
    with new_session() as session:
        row = session.exec(
            select(Song).where(Song.bvid == bvid, Song.fav_folder_id > 0)  # type: ignore[attr-defined]
        ).first()
        return row.fav_folder_id if row else 0


def claim_song_to_album(song_id: int, album_id: int, track_no: int, *,
                         title: str = "", duration: int = 0) -> None:
    """v0.5.0：把已存在的行（散曲/上次导入）挂进系列容器——收藏状态与歌单不动。

    换设备场景：sync 拉回的视频是散曲（album_id=0）；用户重建系列容器时
    这里把它们「认领」回容器（PRD 的 sid 重建 + 与收藏夹合并）。
    """
    with new_session() as session:
        song = session.get(Song, song_id)
        if song is None:
            return
        song.album_id = album_id
        song.track_no = track_no
        if title:
            song.title = title
        if duration:
            song.duration = duration
        session.add(song)
        session.commit()


def _upsert_playlist_link(
    session, song_id: int, playlist_id: int, fav_folder_id: int | None = None
) -> PlaylistSong | None:
    if not song_id or not playlist_id:
        return None
    link = session.exec(
        select(PlaylistSong).where(
            PlaylistSong.playlist_id == playlist_id,
            PlaylistSong.song_id == song_id,
        )
    ).first()
    if link is None:
        link = PlaylistSong(
            playlist_id=playlist_id,
            song_id=song_id,
            fav_folder_id=int(fav_folder_id or 0),
        )
        session.add(link)
    elif fav_folder_id is not None and link.fav_folder_id != fav_folder_id:
        link.fav_folder_id = int(fav_folder_id)
        session.add(link)
    return link


def _delete_song_links(session, song_id: int) -> None:
    links = session.exec(select(PlaylistSong).where(PlaylistSong.song_id == song_id)).all()
    for lk in links:
        session.delete(lk)


def list_playlist_links(playlist_id: int = 0, song_id: int = 0) -> list[PlaylistSong]:
    with new_session() as session:
        stmt = select(PlaylistSong)
        if playlist_id:
            stmt = stmt.where(PlaylistSong.playlist_id == playlist_id)
        if song_id:
            stmt = stmt.where(PlaylistSong.song_id == song_id)
        return list(session.exec(stmt).all())


def ensure_playlist_links() -> None:
    """把存量/未同步的 Song.playlist_id 补齐为 PlaylistSong 关联行（幂等）。"""
    with new_session() as session:
        songs = session.exec(select(Song).where(Song.playlist_id > 0)).all()  # type: ignore[attr-defined]
        existing = {
            (lk.playlist_id, lk.song_id)
            for lk in session.exec(select(PlaylistSong)).all()
        }
        changed = False
        for s in songs:
            if s.id is None:
                continue
            key = (s.playlist_id, s.id)
            if key not in existing:
                session.add(
                    PlaylistSong(
                        playlist_id=s.playlist_id,
                        song_id=s.id,
                        fav_folder_id=s.fav_folder_id,
                    )
                )
                existing.add(key)
                changed = True
        if changed:
            session.commit()


def add_song_to_playlist(song_id: int, playlist_id: int, fav_folder_id: int = 0) -> bool:
    """把歌曲加入指定歌单（保留原歌单归属，支持一首歌同属多个歌单）。返回是否新增了关联。"""
    with new_session() as session:
        song = session.get(Song, song_id)
        if song is None or not playlist_id:
            return False
        existing = session.exec(
            select(PlaylistSong).where(
                PlaylistSong.playlist_id == playlist_id,
                PlaylistSong.song_id == song_id,
            )
        ).first()
        if existing is not None:
            changed = False
            if fav_folder_id and existing.fav_folder_id != fav_folder_id:
                existing.fav_folder_id = fav_folder_id
                session.add(existing)
                changed = True
            if not song.collected:
                song.collected = True
                song.created_at = utc_now()
                session.add(song)
                changed = True
            if changed:
                session.commit()
            return False
        if song.playlist_id and song.playlist_id != playlist_id and song.id is not None:
            _upsert_playlist_link(session, song.id, song.playlist_id, song.fav_folder_id)
        session.add(
            PlaylistSong(
                playlist_id=playlist_id,
                song_id=song_id,
                fav_folder_id=int(fav_folder_id or 0),
            )
        )
        if not song.collected:
            song.collected = True
            song.created_at = utc_now()
        if not song.playlist_id:
            song.playlist_id = playlist_id
        if fav_folder_id and not song.fav_folder_id:
            song.fav_folder_id = fav_folder_id
        session.add(song)
        session.commit()
        return True


def set_playlist_fav_folder(song_id: int, playlist_id: int, fav_folder_id: int) -> None:
    """记录某首歌在指定歌单对应 B 站收藏夹的 media_id。"""
    with new_session() as session:
        song = session.get(Song, song_id)
        if song is None or not playlist_id:
            return
        _upsert_playlist_link(session, song_id, playlist_id, fav_folder_id)
        if song.playlist_id == playlist_id or (fav_folder_id and not song.fav_folder_id):
            if not song.playlist_id:
                song.playlist_id = playlist_id
            if song.playlist_id == playlist_id or not song.fav_folder_id:
                song.fav_folder_id = fav_folder_id
            session.add(song)
        session.commit()


def remove_song_from_playlist(song_id: int, playlist_id: int) -> int:
    """仅把歌曲从指定歌单移除，保留它在其他歌单的归属；返回该歌单曾记录的 fav_folder_id。"""
    with new_session() as session:
        song = session.get(Song, song_id)
        link = session.exec(
            select(PlaylistSong).where(
                PlaylistSong.playlist_id == playlist_id,
                PlaylistSong.song_id == song_id,
            )
        ).first()
        removed_fid = link.fav_folder_id if link is not None else 0
        if link is not None:
            session.delete(link)
            session.flush()
        if song is not None and song.playlist_id == playlist_id:
            other = session.exec(
                select(PlaylistSong)
                .where(PlaylistSong.song_id == song_id)
                .order_by(PlaylistSong.id)
            ).first()
            if other is not None:
                song.playlist_id = other.playlist_id
                song.fav_folder_id = other.fav_folder_id
            else:
                song.playlist_id = 0
                song.fav_folder_id = 0
            session.add(song)
        session.commit()
        return removed_fid


def song_fav_folders(song_id: int) -> list[int]:
    """返回歌曲在所有 bilimusic 系收藏夹中记录过的 media_id（去重保序）。"""
    with new_session() as session:
        fids: list[int] = []
        links = session.exec(
            select(PlaylistSong).where(PlaylistSong.song_id == song_id).order_by(PlaylistSong.id)
        ).all()
        for lk in links:
            if lk.fav_folder_id and lk.fav_folder_id not in fids:
                fids.append(lk.fav_folder_id)
        song = session.get(Song, song_id)
        if song is not None and song.fav_folder_id and song.fav_folder_id not in fids:
            fids.append(song.fav_folder_id)
        return fids


def uncollect_bvid_rows(bvid: str, album_id: int) -> list[int]:
    """把某视频在指定容器内的全部分 P 行退回「目录态」（collected=False）。

    系列的 B 站收藏是视频级的：取消收藏时同一视频的所有分 P 行要一起移出曲库，
    并清掉收藏位置记录（收藏已随之取消）。
    """
    with new_session() as session:
        rows = session.exec(
            select(Song).where(Song.bvid == bvid, Song.album_id == album_id)  # type: ignore[attr-defined]
        ).all()
        changed = []
        for song in rows:
            if song.collected or song.playlist_id or song.fav_folder_id:
                song.collected = False
                song.playlist_id = 0
                song.fav_folder_id = 0
                session.add(song)
                if song.id is not None:
                    _delete_song_links(session, song.id)
                    changed.append(song.id)
        session.commit()
        return changed


def collect_song(song_id: int, playlist_id: int = 0) -> Song | None:
    """#37：把合集里的某个子作品收藏进曲库。

    playlist_id 缺省时进默认歌单（「我的曲库」）——与普通导入一致，否则会落在
    「待归入」桶（playlist_id=0）里，侧栏「我的曲库」计数不涨。
    """
    if not playlist_id:
        from app.services import playlists as _pl  # 懒导入，避免与本模块的调用循环

        playlist_id = _pl.ensure_default().id or 0
    with new_session() as session:
        song = session.get(Song, song_id)
        if song is None:
            return None
        song.collected = True
        song.created_at = utc_now()
        if not song.playlist_id:
            song.playlist_id = playlist_id
        session.add(song)
        _upsert_playlist_link(session, song_id, playlist_id, song.fav_folder_id if song.playlist_id == playlist_id else None)
        session.commit()
        session.refresh(song)
        return song


def get_song(song_id: int) -> Song | None:
    with new_session() as session:
        return session.get(Song, song_id)


def get_songs_by_ids(ids: list[int]) -> list[Song]:
    if not ids:
        return []
    with new_session() as session:
        return list(session.exec(select(Song).where(Song.id.in_(ids))))  # type: ignore[attr-defined]


def update_aid(song_id: int, aid: int) -> None:
    with new_session() as session:
        song = session.get(Song, song_id)
        if song is not None and aid:
            song.aid = aid
            session.add(song)
            session.commit()


def update_fav_folder(song_id: int, folder_id: int) -> None:
    """记录歌曲所在的曲库夹；删歌取消收藏时直接定位。"""
    with new_session() as session:
        song = session.get(Song, song_id)
        if song is not None and folder_id:
            song.fav_folder_id = folder_id
            session.add(song)
            if song.playlist_id:
                _upsert_playlist_link(session, song_id, song.playlist_id, folder_id)
            session.commit()


def clear_fav_folder(song_id: int) -> None:
    """清零 fav_folder_id（收藏转移中标记）：对账据此区分「待推送」与「B 站已取消收藏」。"""
    with new_session() as session:
        song = session.get(Song, song_id)
        if song is not None:
            song.fav_folder_id = 0
            session.add(song)
            session.commit()


def uncollect_song(song_id: int) -> bool:
    """把 paged 子作品移出曲库（仅退这一行；B 站视频级收藏与容器不动，可再点星收回）。"""
    with new_session() as session:
        song = session.get(Song, song_id)
        if song is None:
            return False
        song.collected = False
        song.playlist_id = 0
        session.add(song)
        _delete_song_links(session, song_id)
        session.commit()
        return True


def update_playlist(song_id: int, playlist_id: int) -> None:
    with new_session() as session:
        song = session.get(Song, song_id)
        if song is not None and playlist_id:
            old_pid = song.playlist_id
            if old_pid and old_pid != playlist_id:
                old_link = session.exec(
                    select(PlaylistSong).where(
                        PlaylistSong.playlist_id == old_pid,
                        PlaylistSong.song_id == song_id,
                    )
                ).first()
                if old_link is not None:
                    session.delete(old_link)
            song.playlist_id = playlist_id
            session.add(song)
            _upsert_playlist_link(session, song_id, playlist_id, song.fav_folder_id)
            session.commit()


def update_lyrics(song_id: int, lyrics: str, source: str) -> None:
    """写入歌词与来源，并置已尝试标记（lyrics 为空 = 取过但没取到，不再重试）。"""
    with new_session() as session:
        song = session.get(Song, song_id)
        if song is None:
            return
        song.lyrics = lyrics
        song.lyrics_source = source
        song.lyrics_checked = 1
        session.add(song)
        session.commit()


def get_by_bvid(bvid: str) -> Song | None:
    with new_session() as session:
        return session.exec(select(Song).where(Song.bvid == bvid)).first()


def delete_song(song_id: int, files: FileStore | None) -> bool:
    with new_session() as session:
        song = session.get(Song, song_id)
        if song is None:
            return False
        session.delete(song)
        _delete_song_links(session, song_id)
        # 清理关联的分析缓存
        from app.db.models import TrackAnalysisRow

        row = session.get(TrackAnalysisRow, song_id)
        if row is not None:
            session.delete(row)
        session.commit()
        if files is not None:
            files.delete_song_files(song.audio_path, song.cover_path)
        return True

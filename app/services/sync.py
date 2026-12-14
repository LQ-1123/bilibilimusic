"""歌单 ⇆ B 站收藏夹近实时双向对账（B 站云端为准，一切跟随 B 站）。

事实源在 B 站侧：每个歌单对应「bilimusic- <歌单名>」公开收藏夹
（默认歌单「我的曲库」对应主夹 bilimusic 及其编号溢出夹）。
- 收养：账号下未被认领的 bilimusic 系夹 → 自动建成歌单（换设备恢复歌单结构）
- 夹级删除：歌单的夹在 B 站侧全部消失 → 删除整个歌单（默认歌单兜底保留）
- 拉取：夹里有、本地没有 → 提交导入流水线（已知所在夹与歌单，不重复收藏）
- 删除：夹里消失、且本地记录过收藏位置 → B 站侧已取消收藏 → 本地整首删除
- 转移：收藏被移进另一歌单的夹 → 本地歌随收藏转移到对应歌单
- 推送：夹里没有、且从未成功收藏（fav_folder_id=0，本地刚加或转移中）→ 补收藏进该歌单的夹

「fav_folder_id 是否记录」区分两种缺失：本地加歌/转移会先清零再补收藏，
因此非零而缺席 = B 站侧变动（删），零 = 待推送（补）。单曲删除前逐首回查
收藏夹内是否真的没有，避免对账窗口期误删。

心跳：登录后常驻轮询，每 15 秒单请求比对各收藏夹条目数（夹增删与条目
增减都会变化），有变化立即全量对账；每 5 分钟兜底一次全量（捕获数量
不变的内容互换）。B 站没有变更推送接口，这是近实时的最低成本方案。
手动入口：顶栏「同步」按钮 / POST /api/sync、登录成功、应用启动。
同步状态在内存（服务重启即失效），个人规模场景可接受。
"""

import asyncio
import random
import time
import uuid
from dataclasses import dataclass, field

from app.bili.client import (
    BiliApiError,
    BiliClient,
    FAV_FOLDER_NAME,
    playlist_folder_title,
    playlist_name_from_title,
)
from app.db.models import Playlist
from app.db.session import context_mid
from app import events
from app.services import library, playlists
from app.services.importer import ImportService
from app.storage.files import FileStore

_PUSH_INTERVAL = (1.0, 1.5)  # 补收藏频控间隔（秒）
_VERIFY_INTERVAL = (0.3, 0.8)  # 删除前回查收藏状态的频控间隔（秒）
_POLL_INTERVAL = 15  # 心跳间隔（秒）：单次请求比对夹数量
_DEEP_INTERVAL = 300  # 兜底全量对账间隔（秒）：捕获数量不变的内容互换
_PULL_TTL = 900  # 拉取去重窗口（秒）：导入未完成前不重复提交


@dataclass
class SyncState:
    id: str
    status: str = "running"  # running / done / failed
    folders: int = 0  # 收养的收藏夹总数
    adopted: int = 0  # 本次新收养的歌单夹数
    pulled: int = 0  # 从 B 站拉回导入的数量
    pushed: int = 0  # 补收藏上 B 站的数量
    removed: int = 0  # 因 B 站侧取消收藏而删除本地的数量
    dropped: int = 0  # 因 B 站侧删夹而删除的歌单数
    backfilled: int = 0  # 回填 fav_folder_id 的数量
    error: str | None = None
    failures: list[dict] = field(default_factory=list)

    def out(self) -> dict:
        return {
            "id": self.id,
            "status": self.status,
            "folders": self.folders,
            "adopted": self.adopted,
            "pulled": self.pulled,
            "pushed": self.pushed,
            "removed": self.removed,
            "dropped": self.dropped,
            "backfilled": self.backfilled,
            "error": self.error,
            "failures": self.failures,
        }


class SyncService:
    def __init__(
        self, bili: BiliClient, importer: ImportService,
        files: FileStore | None = None,
    ) -> None:
        self.bili = bili
        self.importer = importer
        self.files = files
        self._tasks: dict[str, SyncState] = {}
        self._current: SyncState | None = None
        self._jobs: dict[str, asyncio.Task] = {}
        self._folder_counts: dict[int, int] = {}  # 上次全量对账时的夹 → 条目数
        self._folder_titles: dict[int, str] = {}  # 上次全量对账时的夹 → 标题（捕获改名）
        self._recent_pulls: dict[str, float] = {}  # bvid → 上次提交导入的时刻
        # v0.5.0：删除系列容器时取消收藏失败的登记处（下次对账重试自愈），
        # 等待期间这些 bvid 压制拉取——本地已删、B 站还没删，不拉回才对。
        self._unfav_pending: dict[str, tuple[int, int]] = {}  # bvid → (aid, folder_id)
        self._pull_suppressed: set[str] = set()

    def defer_unfav(self, bvid: str, aid: int, folder_id: int = 0) -> None:
        """取消收藏失败 → 登记待自愈；对应 bvid 在成功取消前不再被拉取导入。"""
        if aid:
            self._unfav_pending[bvid] = (aid, folder_id)
            self._pull_suppressed.add(bvid)

    async def _drain_unfav(self) -> None:
        """自愈重试：清空「取消收藏失败」的登记（失败留到下轮对账再试）。"""
        for bvid, (aid, folder_id) in list(self._unfav_pending.items()):
            try:
                if folder_id:
                    await self.bili.unfavorite_song(aid, folder_id=folder_id)
                else:
                    await self.bili.unfavorite_song(aid)
            except Exception:  # noqa: BLE001  接口抖动：下轮再试
                continue
            self._unfav_pending.pop(bvid, None)
            self._pull_suppressed.discard(bvid)
            await asyncio.sleep(random.uniform(*_VERIFY_INTERVAL))

    def get(self, sync_id: str) -> SyncState | None:
        return self._tasks.get(sync_id)

    def submit(self) -> SyncState:
        """提交同步；已有进行中的同步则直接复用（幂等）。"""
        if self._current is not None and self._current.status == "running":
            return self._current
        state = SyncState(id=uuid.uuid4().hex[:12])
        self._tasks[state.id] = state
        self._current = state
        self._jobs[state.id] = asyncio.create_task(self._run(state))
        return state

    async def shutdown(self) -> None:
        jobs = list(self._jobs.values())
        for job in jobs:
            job.cancel()
        if jobs:
            await asyncio.gather(*jobs, return_exceptions=True)
        self._jobs.clear()

    async def _run(self, state: SyncState) -> None:
        try:
            await self._reconcile(state)
            state.status = "done"
        except asyncio.CancelledError:
            state.status, state.error = "failed", "账号切换或服务关闭，同步已停止"
            raise
        except BiliApiError as exc:
            state.status, state.error = "failed", exc.message
        except Exception as exc:  # noqa: BLE001
            state.status, state.error = "failed", str(exc) or repr(exc)

    async def reconcile_quietly(self) -> None:
        """后台尽力而为的对账（登录/启动/轮询用），异常只记日志。"""
        try:
            state = self.submit()
            await self._jobs[state.id]
        except Exception:  # noqa: BLE001
            pass

    async def poll_forever(self) -> None:
        """登录后常驻心跳：单请求比对夹数量，变化或到期即全量对账。

        B 站没有变更推送，数量比对是近实时的最低成本方案（取消收藏/新增/
        删夹建夹都会改变 media_count 或夹列表）；内容互换数量不变，由兜底
        全量对账捕获。
        """
        last_deep = time.monotonic()
        while True:
            await asyncio.sleep(_POLL_INTERVAL + random.uniform(0.0, 3.0))
            try:
                if time.monotonic() - last_deep >= _DEEP_INTERVAL or await self._counts_changed():
                    await self.reconcile_quietly()
                    last_deep = time.monotonic()
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001  接口抖动下轮再试
                pass

    async def _counts_changed(self) -> bool:
        folders = await self.bili.list_library_folders(refresh=True)
        counts = {f["id"]: f["count"] for f in folders}
        titles = {f["id"]: f["title"] for f in folders}
        return counts != self._folder_counts or titles != self._folder_titles

    async def _reconcile(self, state: SyncState) -> None:
        await self._drain_unfav()  # 先清「取消收藏失败」的欠账，再对账
        playlists.ensure_default()
        # 先强刷再收养：避免 60s 夹池缓存导致收养错过另一端刚新建的歌单夹
        folders_all = await self.bili.list_library_folders(refresh=True)
        before_names = {p.id: p.name for p in playlists.list_playlists()}
        state.adopted = await playlists.adopt_folders(self.bili, folders=folders_all)
        after_names = {p.id: p.name for p in playlists.list_playlists()}
        playlists_renamed = any(
            before_names.get(pid) != name
            for pid, name in after_names.items()
            if pid in before_names
        )
        library.ensure_playlist_links()
        by_id = {f["id"]: f for f in folders_all}
        state.folders = len(folders_all)
        # 空夹列表视为接口异常（抖动/风控）：跳过删除类对齐，防止误删整库
        healthy = bool(folders_all)
        now = time.monotonic()
        self._recent_pulls = {
            b: t for b, t in self._recent_pulls.items() if now - t < _PULL_TTL
        }

        # 第一遍：各歌单夹内清单 + 跨歌单聚合（bvid → 所在夹 → 夹属歌单）。
        # 聚合先行才能正确处理「删夹」和「收藏移入另一歌单的夹」。
        plans: list[tuple[Playlist, list[int], list[dict], dict[str, tuple[int, int]]]] = []
        for p in playlists.list_playlists():
            ids = playlists.folder_ids(p)
            if not ids:
                # 夹池还没建立：默认歌单与普通新建歌单均按名认领或懒建对应 B 站收藏夹
                if p.name == playlists.DEFAULT_NAME:
                    base = next(
                        (
                            f["id"]
                            for f in folders_all
                            if f["title"].strip().lower() == FAV_FOLDER_NAME
                        ),
                        0,
                    )
                    target_title = FAV_FOLDER_NAME
                else:
                    base = next(
                        (
                            f["id"]
                            for f in folders_all
                            if (playlist_name_from_title(f["title"]) or "").strip() == p.name.strip()
                        ),
                        0,
                    )
                    target_title = playlist_folder_title(p.name)
                if not base:
                    try:
                        base = await self.bili.create_fav_folder(target_title)
                    except BiliApiError as exc:
                        if p.name == playlists.DEFAULT_NAME:
                            raise
                        state.failures.append({"bvid": p.name, "error": exc.message})
                        plans.append((p, [], [], {}))
                        continue
                    folders_all = await self.bili.list_library_folders(refresh=True)
                    by_id = {f["id"]: f for f in folders_all}
                playlists.set_folder_ids(p.id or 0, [base])
                ids = [base]
            live = [by_id[i] for i in ids if i in by_id]
            contents: dict[str, tuple[int, int]] = {}
            for f in live:
                for v in await self.bili.get_fav_videos(f["id"], cap=2000):
                    contents.setdefault(v["bvid"], (int(v.get("aid") or 0), f["id"]))
            plans.append((p, ids, live, contents))

        bvid_to_live_owners: dict[str, list[tuple[Playlist, int]]] = {}
        for p, _ids, _live, cts in plans:
            for bvid, (_aid, fid) in cts.items():
                bvid_to_live_owners.setdefault(bvid, []).append((p, fid))

        # 「已在本地」按全量行判断（only_collected=False，不设行数上限）：合集容器里只有
        # 未收藏子作品的视频也算已导入，否则对账会把它们反复提交导入（v0.5.0 修复）。
        all_songs = library.list_songs(limit=0, only_collected=False)
        songs_by_bvid: dict[str, list] = {}
        songs_by_id: dict[int, object] = {}
        for s in all_songs:
            songs_by_bvid.setdefault(s.bvid, []).append(s)
            if s.id is not None:
                songs_by_id[s.id] = s

        memberships_changed = False
        submitted_this_pass: set[str] = set()

        for p, ids, live, contents in plans:
            pid = p.id or 0
            links = {
                lk.song_id: lk
                for lk in library.list_playlist_links(playlist_id=pid)
            }
            local_ids = list(links.keys())

            # 夹级删除：配置过夹池的歌单，夹在 B 站侧全部消失 → 删歌单随夹走。
            # 歌还在另一歌单夹里的保留其在另一歌单的归属；默认歌单兜底保留、清空夹池。
            if healthy and ids and not live:
                for song_id in local_ids:
                    library.remove_song_from_playlist(song_id, pid)
                    s = songs_by_id.get(song_id)
                    if s is None:
                        continue
                    other_live = next(
                        (
                            (op, ofid)
                            for op, ofid in bvid_to_live_owners.get(s.bvid, [])
                            if (op.id or 0) != pid
                        ),
                        None,
                    )
                    if other_live is not None:
                        library.set_playlist_fav_folder(s.id, other_live[0].id or 0, other_live[1])
                        continue
                    if library.list_playlist_links(song_id=s.id):
                        continue
                    if library.delete_song(s.id, self.files):
                        state.removed += 1
                if p.name == playlists.DEFAULT_NAME:
                    playlists.set_folder_ids(pid, [])
                else:
                    playlists.remove_row(pid)
                    state.dropped += 1
                continue

            # 夹内视频对账：已在本地且 collected → 关联入该歌单并回填 fav_folder_id；
            # 本地全库完全没有 → 导入流水线。
            for bvid, (_aid, folder_id) in contents.items():
                existing_rows = songs_by_bvid.get(bvid)
                if existing_rows:
                    for s in existing_rows:
                        if not s.collected or s.id is None:
                            continue
                        lk = links.get(s.id)
                        if lk is None:
                            library.add_song_to_playlist(s.id, pid, fav_folder_id=folder_id)
                            state.backfilled += 1
                            memberships_changed = True
                        elif lk.fav_folder_id != folder_id:
                            library.set_playlist_fav_folder(s.id, pid, folder_id)
                            state.backfilled += 1
                    continue
                if bvid in self._pull_suppressed or bvid in submitted_this_pass:
                    continue
                targets: list[tuple[int, int]] = []
                seen_pids: set[int] = set()
                for op, ofid in bvid_to_live_owners.get(bvid, []):
                    opid = op.id or 0
                    if opid and opid not in seen_pids:
                        seen_pids.add(opid)
                        targets.append((opid, ofid))
                if not targets:
                    targets = [(pid, folder_id)]
                if now - self._recent_pulls.get(bvid, 0.0) < _PULL_TTL:
                    if hasattr(self.importer, "add_pending_memberships"):
                        if self.importer.add_pending_memberships(bvid, targets):
                            memberships_changed = True
                    continue
                submitted_this_pass.add(bvid)
                self._recent_pulls[bvid] = now
                if len(targets) > 1 and hasattr(self.importer, "submit_bvid_memberships"):
                    self.importer.submit_bvid_memberships(bvid, targets)
                else:
                    self.importer.submit_bvid(
                        bvid, fav_folder_id=targets[0][1], playlist_id=targets[0][0]
                    )
                state.pulled += 1

            # 删除 / 脱离当前歌单 / 推送：本地属于该歌单但 B 站该夹里没有的歌
            for song_id, lk in list(links.items()):
                s = songs_by_id.get(song_id)
                if s is None or s.bvid in contents:
                    continue
                lk_fid = lk.fav_folder_id or 0
                if lk_fid and healthy:
                    # 记录过该夹的收藏位置却消失：B 站侧已从该夹移除或夹被删。
                    if lk_fid in by_id:
                        await asyncio.sleep(random.uniform(*_VERIFY_INTERVAL))
                        aid = s.aid or (await self.bili.bvid_to_aid(s.bvid) or 0)
                        if not aid:
                            state.failures.append({"bvid": s.bvid, "error": "视频已下架，无法核实收藏状态，保留本地"})
                            continue
                        try:
                            if await self.bili.find_in_folder(lk_fid, aid):
                                continue
                        except BiliApiError:
                            continue  # 核实不了：本轮不删，下轮再判
                    library.remove_song_from_playlist(s.id, pid)
                    memberships_changed = True
                    other_live = next(
                        (
                            (op, ofid)
                            for op, ofid in bvid_to_live_owners.get(s.bvid, [])
                            if (op.id or 0) != pid
                        ),
                        None,
                    )
                    if other_live is not None:
                        library.set_playlist_fav_folder(s.id, other_live[0].id or 0, other_live[1])
                        continue
                    if library.list_playlist_links(song_id=s.id):
                        continue
                    if library.delete_song(s.id, self.files):
                        state.removed += 1
                    continue
                if not live:
                    continue  # 没有可用的夹池（接口异常/新歌单未建夹）：不推送
                # 该歌单下从未收藏成功（fav_folder_id=0）：补收藏进该歌单的夹（频控）
                aid = s.aid
                if not aid:
                    aid = await self.bili.bvid_to_aid(s.bvid) or 0
                    if aid:
                        library.update_aid(s.id, aid)
                if not aid:
                    state.failures.append({"bvid": s.bvid, "error": "视频可能已下架，无法收藏"})
                    continue
                try:
                    folder_id = await self.bili.favorite_into(
                        aid, ids, playlists.next_title_maker(p.name)
                    )
                    library.set_playlist_fav_folder(s.id, pid, folder_id)
                    if folder_id not in ids:  # 溢出/懒建的新夹记入夹池
                        ids.append(folder_id)
                        playlists.set_folder_ids(pid, ids)
                    state.pushed += 1
                except BiliApiError as exc:
                    state.failures.append({"bvid": s.bvid, "error": exc.message})
                await asyncio.sleep(random.uniform(*_PUSH_INTERVAL))

        # 全量对账后的夹快照：只记录本轮实际参与对账的夹，避免吞掉对账中途新建的夹
        reconciled_ids = {
            fid
            for p in playlists.list_playlists()
            for fid in playlists.folder_ids(p)
        }
        folders_now = await self.bili.list_library_folders(refresh=True)
        self._folder_counts = {
            f["id"]: f["count"] for f in folders_now if f["id"] in reconciled_ids
        }
        self._folder_titles = {
            f["id"]: f["title"] for f in folders_now if f["id"] in reconciled_ids
        }
        if state.removed or state.dropped or memberships_changed:  # SSE：B 站侧变动已落到本地，推前端刷新
            events.publish(context_mid(), "libraryChanged")
        if state.dropped or state.adopted or memberships_changed or playlists_renamed:
            events.publish(context_mid(), "playlistsChanged")

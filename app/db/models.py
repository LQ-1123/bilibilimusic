"""数据库模型与引擎（SQLite + SQLModel）。"""

from datetime import datetime, timezone

from sqlmodel import Field, SQLModel, UniqueConstraint


def utc_now() -> datetime:
    """Return current UTC timestamp with tzinfo for SQLModel UTCDateTime."""
    return datetime.now(timezone.utc)


class Playlist(SQLModel, table=True):
    """歌单：每个歌单对应 B 站账号下的公开收藏夹「bilimusic-<歌单名>」。

    folder_ids 为 JSON 数组文本：[主夹 media_id, 溢出夹…]；
    主夹名随歌单改名同步更新，溢出夹在主夹满 2000 条后自动创建。
    """

    id: int | None = Field(default=None, primary_key=True)
    name: str = Field(unique=True)
    folder_ids: str = "[]"
    created_at: datetime = Field(default_factory=utc_now)


class PlaylistSong(SQLModel, table=True):
    """歌单 ⇆ 歌曲多对多关联：B 站支持同一视频同时放入多个 bilimusic-* 收藏夹。"""

    __table_args__ = (UniqueConstraint("playlist_id", "song_id", name="uq_playlist_song"),)
    id: int | None = Field(default=None, primary_key=True)
    playlist_id: int = Field(index=True)
    song_id: int = Field(index=True)
    fav_folder_id: int = 0  # 该歌单对应的 B 站收藏夹 media_id；0 = 待推送
    created_at: datetime = Field(default_factory=utc_now)


class Album(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    kind: str = "paged"
    source_bvid: str = Field(index=True)
    # #25：系列合集的来源 UP mid——拼分享链接（collectiondetail?sid=）需要它；
    # 老数据为 0，分享时用合集中任一曲目的 bvid 反查回填。
    mid: int = 0
    title: str
    artist: str = ""
    cover_url: str = ""
    total_pages: int = 0
    materialized_pages: int = 0
    collected: bool = Field(default=True, index=True)
    created_at: datetime = Field(default_factory=utc_now)


class Song(SQLModel, table=True):
    __table_args__ = (UniqueConstraint("bvid", "cid", name="uq_song_bvid_cid"),)
    id: int | None = Field(default=None, primary_key=True)
    bvid: str
    aid: int = 0  # av 号：收藏夹导出（fav/deal）需要；旧数据在导出时懒补
    cid: int
    title: str
    artist: str
    duration: int = 0  # 秒
    quality_id: int = 0
    audio_path: str
    cover_path: str
    cover_color: str = ""  # 封面主色（#rrggbb），球海 UI 的球体颜色
    source_url: str = ""
    lyrics: str = ""  # 歌词文本：带 [mm:ss.xx] 时间轴的 LRC，或无轴纯文本；空 = 未取到
    lyrics_source: str = ""  # 歌词来源：cc（B站人工字幕）/ lrclib / ai（B站AI字幕）
    lyrics_checked: int = 0  # 已尝试取词标记：取不到也置 1，避免反复打外部接口
    fav_folder_id: int = 0  # 所在曲库夹（bilimusic 系）的 media_id；删歌取消收藏用
    playlist_id: int = 0  # 所属歌单；0 表示待归入默认歌单
    album_id: int = Field(default=0, index=True)
    track_no: int = 0
    # #37：多 P「合集」的子作品默认不入曲库（collected=False），在合集容器里逐个收藏才置 1
    collected: bool = Field(default=True, index=True)
    created_at: datetime = Field(default_factory=utc_now)


class RecPool(SQLModel, table=True):
    """推荐池：滚动链接组。只存元数据不下载音频，过期即删（懒清理）。

    采集搭车在听歌上——播放器起播后以当前歌为种子拉 B 站相关视频，
    频控（同种子未过期不重复、全局最小间隔、每日上限）在 service 层。
    """

    id: int | None = Field(default=None, primary_key=True)
    bvid: str = Field(unique=True, index=True)
    title: str
    artist: str = ""
    duration: int = 0  # 秒
    cover_url: str = ""
    seed_bvid: str = ""  # 由哪首歌推荐而来
    genre: str = ""  # 风格分类：摇滚/R&B/流行/民谣/说唱/电子/古风/爵士；空 = 未归类
    added_at: datetime = Field(default_factory=utc_now)
    expires_at: datetime = Field(default_factory=utc_now, index=True)


class ImportTask(SQLModel, table=True):
    id: str = Field(primary_key=True)
    source_url: str = ""
    status: str = "pending"  # pending / resolving / downloading / ready / failed
    progress: int = 0  # 0-100
    error: str | None = None
    song_id: int | None = None
    created_at: datetime = Field(default_factory=utc_now)


class TrackAnalysisRow(SQLModel, table=True):
    """Smart Transition 的分析缓存；version/duration 变化即失效重分析。"""

    song_id: int = Field(primary_key=True)
    bvid: str = Field(index=True)
    duration: float = 0
    version: int = 0
    data: str  # TrackAnalysis JSON
    created_at: datetime = Field(default_factory=utc_now)


class LoudnessRow(SQLModel, table=True):
    """A4 音量均衡的响度缓存：客户端播放时实测（纯在线模式没有本地文件可分析），
    按 bvid+cid 键跨设备共享——一台设备学过的响度，其余设备首播即对齐。"""

    bvid: str = Field(primary_key=True)
    cid: int = Field(default=0, primary_key=True)
    db: float = -16.0  # 整曲响度（RMS dBFS，负值）
    duration: float = 0
    updated_at: datetime = Field(default_factory=utc_now)


class PlayLog(SQLModel, table=True):
    """B6 听歌统计的播放流水：一次有效收听一行（客户端听满 30s 或自然播完时上报）。

    本地数据、零算法——统计就是流水聚合，没有任何推荐语义。
    """

    id: int | None = Field(default=None, primary_key=True)
    bvid: str = Field(default="", index=True)
    cid: int = 0
    title: str
    artist: str = ""
    duration: int = 0  # 歌曲时长（秒）
    listened: int = 0  # 实际收听秒数（分钟统计用真实值，不是拿时长凑）
    cover: str = ""  # 播放历史页封面（v2.3：起播时随流水落账；老流水由 view 接口懒补回写）
    played_at: datetime = Field(default_factory=utc_now, index=True)

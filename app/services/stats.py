"""B6 轻量听歌统计：播放流水的纯聚合。本地数据、零算法。

口径：一次「有效收听」= 客户端实际听满 30s 或自然播完（跳过不计）；
分钟数用真实收听秒数（listened）累加，不拿歌曲时长凑数。
"""

import re
from collections import Counter
from datetime import date, datetime, timedelta, timezone

from sqlmodel import select

from app.db.models import PlayLog, RecPool
from app.db.session import new_session

# 汇总上限：个人应用一年流水也就几万行，够用了
_MAX_ROWS = 50000
_TOP_SONGS = 10
_TOP_ARTISTS = 8
_HISTORY_TOP = 10   # 「听得最多的歌」曲目数（全量口径，不限本周）
_HISTORY_RECENT = 60  # 「播放历史」流水条数
_HEATMAP_WEEKS = 53

_RECPool_STYLE_MAP = {
    "R&B": "R&B / Soul",
    "蓝调": "爵士 / 蓝调",
    "华语流行": "华语流行",
    "摇滚金属": "摇滚 / 金属",
    "hiphop": "说唱 / Hip-Hop",
    "古风": "国风 / 古风",
    "古典": "古典 / 交响",
    "静心": "纯音乐 / 助眠",
    "力量": "燃曲 / 原声",
    "网络音乐": "热歌流行",
}

_STYLE_RULES: list[tuple[str, tuple[str, ...]]] = [
    ("R&B / Soul", ("r&b", "rnb", "neo-soul", "neosoul", "灵魂", "soul", "福音", "gospel", "节奏布鲁斯", "方大同", "陶喆", "丁世光")),
    ("爵士 / 蓝调", ("爵士", "jazz", "蓝调", "blues", "布鲁斯", "bossa", "swing")),
    ("说唱 / Hip-Hop", ("hiphop", "hip-hop", "hip hop", "说唱", "rap", "嘻哈", "trap", "freestyle", "热狗", "mchotdog")),
    ("摇滚 / 金属", ("摇滚", "rock", "metal", "金属", "朋克", "punk", "乐队", "band", "张震岳", "纵贯线")),
    ("国风 / 古风", ("古风", "国风", "民乐", "戏腔", "古筝", "琵琶", "二胡")),
    ("纯音乐 / 助眠", ("纯音乐", "轻音乐", "助眠", "入眠", "睡眠", "冥想", "治愈", "放松", "白噪音", "钢琴", "piano", "lo-fi", "lofi")),
    ("电子 / 舞曲", ("电音", "电子", "edm", "synth", "citypop", "city pop", "house", "techno", "remix")),
    ("古典 / 交响", ("古典", "classical", "交响", "协奏", "奏鸣", "肖邦", "贝多芬", "莫扎特", "巴赫")),
    ("华语流行", ("华语", "流行", "pop", "国语", "金曲", "情歌", "周杰伦", "陈奕迅", "林俊杰", "王力宏", "邓紫棋", "萧亚轩", "老歌")),
    ("AI 改编 / Suno", ("suno", "ai翻唱", "ai老歌", "ai改编", "ai音乐", "ai")),
]

# 关键词词典：(匹配关键字集合, 标准展示词)
_KEYWORD_PATTERNS: list[tuple[tuple[str, ...], str]] = [
    (("neo-soul", "neosoul"), "Neo-Soul"),
    (("r&b", "rnb", "节奏布鲁斯"), "R&B"),
    (("黑人福音", "福音", "gospel"), "黑人福音"),
    (("soul", "灵魂乐", "灵魂爵士"), "Soul"),
    (("citypop", "city pop"), "CityPop"),
    (("爵士", "jazz"), "Jazz"),
    (("blues", "蓝调", "布鲁斯"), "Blues"),
    (("hip-hop", "hiphop", "hip hop", "说唱", "rap", "嘻哈"), "Hip-Hop"),
    (("lo-fi", "lofi"), "Lo-Fi"),
    (("funk",), "Funk"),
    (("摇滚", "rock"), "摇滚"),
    (("live", "现场", "演唱会"), "Live 现场"),
    (("hi-res", "无损", "hifi"), "无损音质"),
    (("suno",), "Suno"),
    (("ai老歌新编", "老歌新编", "老歌"), "老歌新编"),
    (("ai改编", "ai翻唱", "ai音乐", "ai "), "AI 改编"),
    (("吉他", "弹唱"), "吉他弹唱"),
    (("钢琴", "piano"), "钢琴"),
    (("古风", "国风"), "国风"),
    (("民谣",), "民谣"),
    (("助眠", "入眠", "轻音乐", "治愈"), "治愈助眠"),
    (("陶喆",), "陶喆"),
    (("方大同",), "方大同"),
    (("周杰伦",), "周杰伦"),
    (("张震岳",), "张震岳"),
    (("陈奕迅",), "陈奕迅"),
    (("林俊杰",), "林俊杰"),
    (("王力宏",), "王力宏"),
    (("邓紫棋",), "邓紫棋"),
    (("萧亚轩",), "萧亚轩"),
    (("丁世光",), "丁世光"),
    (("热狗", "mchotdog"), "热狗"),
    (("纵贯线",), "纵贯线"),
]

_STOP_WORDS = {
    "官方", "完整版", "高清", "音乐", "歌曲", "视频", "合集", "精选",
    "纯享", "原唱", "版本", "翻唱", "改编", "歌词", "动态", "无损",
    "后台播放", "录播", "伴奏", "demo", "ver", "version", "mv",
}
_QUOTE_RE = re.compile(r"《([^》]{1,14})》")


def _fmt_day(d: datetime) -> str:
    return f"{d.month}/{d.day}"


def _classify_play_style(title: str, artist: str, pool_genre: str) -> str:
    """结合推荐池流派与标题/UP 特征归类听歌风格（优先音乐流派，AI 作为兜底）。"""
    if pool_genre and pool_genre in _RECPool_STYLE_MAP:
        return _RECPool_STYLE_MAP[pool_genre]
    text = f"{title} {artist}".lower()
    best_name, best_hits = "", 0
    for style_name, keys in _STYLE_RULES:
        if style_name == "AI 改编 / Suno":
            continue
        hits = sum(1 for k in keys if k in text)
        if hits > best_hits:
            best_name, best_hits = style_name, hits
    if best_name:
        return best_name
    ai_keys = _STYLE_RULES[-1][1]
    if any(k in text for k in ai_keys):
        return "AI 改编 / Suno"
    return "华语流行"


def _extract_row_keywords(title: str, artist: str, style: str) -> list[str]:
    """从单条播放记录提取标准化的音乐风格 / 主题 / 代表歌手关键词。"""
    text = f" {title} {artist} ".lower()
    found: list[str] = []
    seen: set[str] = set()
    for needles, label in _KEYWORD_PATTERNS:
        if label not in seen and any(n in text for n in needles):
            seen.add(label)
            found.append(label)
    if len(found) < 2:
        for m in _QUOTE_RE.findall(title):
            w = m.strip()
            if w and w.lower() not in _STOP_WORDS and w not in seen:
                seen.add(w)
                found.append(w)
                if len(found) >= 3:
                    break
    if not found and style:
        found.append(style.split("/")[0].strip())
    return found


def _build_heatmap(day_stats: dict[date, dict], today_local: date) -> dict:
    """构建近 53 周 GitHub 风格日活跃热力图（周日到周六，粉色 0..4 档）。"""
    sun_offset = (today_local.weekday() + 1) % 7
    end_sat = today_local + timedelta(days=6 - sun_offset)
    start_sun = end_sat - timedelta(days=_HEATMAP_WEEKS * 7 - 1)

    scores: list[int] = []
    for d, st in day_stats.items():
        if start_sun <= d <= today_local and st["plays"] > 0:
            scores.append(max(st["plays"], round(st["seconds"] / 180)))
    peak = max(scores) if scores else 0

    def _level(plays: int, seconds: int) -> int:
        if plays <= 0 and seconds <= 0:
            return 0
        score = max(plays, round(seconds / 180))
        if peak <= 4:
            return max(1, min(4, score))
        ratio = score / peak
        if ratio <= 0.25:
            return 1
        if ratio <= 0.50:
            return 2
        if ratio <= 0.75:
            return 3
        return 4

    weeks: list[list[dict]] = []
    months: list[dict] = []
    seen_ym: set[tuple[int, int]] = set()
    last_label_col = -10
    active_days = 0
    best_day: dict | None = None

    for col in range(_HEATMAP_WEEKS):
        col_cells: list[dict] = []
        col_month: tuple[int, int] | None = None
        for row in range(7):
            d = start_sun + timedelta(days=col * 7 + row)
            future = d > today_local
            if not future and d.day <= 7 and (d.year, d.month) not in seen_ym and col_month is None:
                col_month = (d.year, d.month)
            st = day_stats.get(d)
            plays = st["plays"] if (st and not future) else 0
            secs = st["seconds"] if (st and not future) else 0
            mins = secs // 60
            lv = 0 if future else _level(plays, secs)
            if plays > 0 and not future:
                active_days += 1
                if best_day is None or (plays, secs) > (best_day["plays"], best_day["_secs"]):
                    best_day = {
                        "date": f"{d.month}月{d.day}日",
                        "plays": plays,
                        "minutes": mins,
                        "_secs": secs,
                    }
            col_cells.append({
                "date": d.isoformat(),
                "label": f"{d.month}月{d.day}日",
                "plays": plays,
                "minutes": mins,
                "level": lv,
                "future": future,
            })
        weeks.append(col_cells)
        if col == 0 and col_month is None:
            col_month = (start_sun.year, start_sun.month)
        if col_month is not None:
            seen_ym.add(col_month)
            if col - last_label_col >= 3:
                months.append({"col": col, "label": f"{col_month[1]}月"})
                last_label_col = col

    streak = 0
    cursor = today_local
    if not (day_stats.get(cursor) and day_stats[cursor]["plays"] > 0):
        cursor = today_local - timedelta(days=1)
    while day_stats.get(cursor) and day_stats[cursor]["plays"] > 0:
        streak += 1
        cursor -= timedelta(days=1)

    if best_day is not None:
        best_day = {k: v for k, v in best_day.items() if k != "_secs"}

    return {
        "weeks": weeks,
        "months": months,
        "active_days": active_days,
        "streak": streak,
        "best_day": best_day,
    }


def summary() -> dict:
    """全量聚合：本周/今日/累计、近 7 天条形、本周最常听。"""
    with new_session() as session:
        rows = session.exec(
            select(PlayLog).order_by(PlayLog.played_at.desc()).limit(_MAX_ROWS)
        ).all()

    now = datetime.now(timezone.utc)
    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    week_start = today_start - timedelta(days=now.weekday())  # 本周一（UTC，与全库口径一致）

    week_plays = week_minutes = 0
    week_songs: set[str] = set()
    today_plays = today_minutes = 0
    total_plays = total_minutes = 0
    total_songs: set[str] = set()
    day_buckets: dict[str, dict] = {}
    song_buckets: dict[str, dict] = {}
    artist_buckets: dict[str, dict] = {}

    for i in range(7):
        d = today_start - timedelta(days=i)
        day_buckets[d.strftime("%Y-%m-%d")] = {"label": _fmt_day(d), "plays": 0, "minutes": 0}

    for r in rows:
        at = r.played_at if r.played_at.tzinfo else r.played_at.replace(tzinfo=timezone.utc)
        seconds = max(0, r.listened)
        total_plays += 1
        total_minutes += seconds
        total_songs.add(r.bvid or r.title)
        if at >= week_start:
            week_plays += 1
            week_minutes += seconds
            week_songs.add(r.bvid or r.title)
            skey = r.bvid or f"t:{r.title}"
            bucket = song_buckets.setdefault(
                skey, {"title": r.title, "artist": r.artist, "plays": 0, "seconds": 0,
                       "bvid": r.bvid, "cid": r.cid}
            )
            bucket["plays"] += 1
            bucket["seconds"] += seconds
            if r.artist:
                ab = artist_buckets.setdefault(r.artist, {"artist": r.artist, "plays": 0})
                ab["plays"] += 1
        if at >= today_start:
            today_plays += 1
            today_minutes += seconds
        dkey = at.strftime("%Y-%m-%d")
        if dkey in day_buckets:
            day_buckets[dkey]["plays"] += 1
            day_buckets[dkey]["minutes"] += seconds // 60

    top_songs = sorted(song_buckets.values(), key=lambda x: -x["plays"])[:_TOP_SONGS]
    for t in top_songs:
        t["minutes"] = t["seconds"] // 60
        del t["seconds"]

    return {
        "week": {
            "plays": week_plays,
            "minutes": week_minutes // 60,
            "songs": len(week_songs),
        },
        "today": {"plays": today_plays, "minutes": today_minutes // 60},
        "total": {
            "plays": total_plays,
            "minutes": total_minutes // 60,
            "songs": len(total_songs),
        },
        "days": [day_buckets[k] for k in sorted(day_buckets.keys())],
        "topSongs": top_songs,
        "topArtists": sorted(artist_buckets.values(), key=lambda x: -x["plays"])[:_TOP_ARTISTS],
    }


def history() -> dict:
    """回顾与播放历史（全量聚合）：
    - total: 累计播放、真实收听分钟、曲目数、UP 主数
    - heatmap: 近 53 周 GitHub 风格日活跃热力图（粉色 0..4 档）
    - styles: 听歌风格分布（最喜欢的风格 + 占比）
    - monthly_keywords: 按月聚合听歌关键词、主力风格与最爱 UP 主
    - top_artists: 全量最喜欢的 UP 主排行
    - top: 全量听得最多的歌 Top N
    - recent: 最近播放按天分组流水
    """
    with new_session() as session:
        rows = session.exec(
            select(PlayLog).order_by(PlayLog.played_at.desc()).limit(_MAX_ROWS)
        ).all()
        rec_genres = {
            r.bvid: r.genre
            for r in session.exec(select(RecPool)).all()
            if r.bvid and r.genre
        }

    now_local = datetime.now(timezone.utc).astimezone()
    today_local = now_local.date()

    total_seconds = 0
    total_songs: set[str] = set()
    distinct_artists: set[str] = set()
    song_buckets: dict[str, dict] = {}
    artist_buckets: dict[str, dict] = {}
    day_stats: dict[date, dict] = {}
    style_buckets: dict[str, dict] = {}
    month_buckets: dict[str, dict] = {}

    for r in rows:
        seconds = max(0, r.listened)
        total_seconds += seconds
        total_songs.add(r.bvid or r.title)
        if r.artist:
            distinct_artists.add(r.artist)

        at = r.played_at if r.played_at.tzinfo else r.played_at.replace(tzinfo=timezone.utc)
        local = at.astimezone()
        d_local = local.date()

        dst = day_stats.setdefault(d_local, {"plays": 0, "seconds": 0})
        dst["plays"] += 1
        dst["seconds"] += seconds

        style = _classify_play_style(r.title, r.artist, rec_genres.get(r.bvid, ""))
        sb = style_buckets.setdefault(style, {"name": style, "plays": 0, "seconds": 0})
        sb["plays"] += 1
        sb["seconds"] += seconds

        ym = local.strftime("%Y-%m")
        mb = month_buckets.get(ym)
        if mb is None:
            mb = {
                "month": ym,
                "label": f"{local.year}年{local.month}月",
                "short_label": f"{local.month}月" if local.year == today_local.year else f"{str(local.year)[2:]}年{local.month}月",
                "plays": 0,
                "seconds": 0,
                "styles": Counter(),
                "artists": Counter(),
                "songs": Counter(),
                "keywords": Counter(),
            }
            month_buckets[ym] = mb
        mb["plays"] += 1
        mb["seconds"] += seconds
        mb["styles"][style] += 1
        if r.artist:
            mb["artists"][r.artist] += 1
        if r.title:
            mb["songs"][r.title] += 1
        for kw in _extract_row_keywords(r.title, r.artist, style):
            mb["keywords"][kw] += 1

        if r.bvid:
            bucket = song_buckets.setdefault(r.bvid, {
                "title": r.title, "artist": r.artist, "bvid": r.bvid, "cid": r.cid,
                "plays": 0, "seconds": 0, "cover": r.cover or "",
            })
            bucket["plays"] += 1
            bucket["seconds"] += seconds
            if not bucket["cover"] and r.cover:
                bucket["cover"] = r.cover

        if r.artist:
            ab = artist_buckets.get(r.artist)
            if ab is None:
                ab = {
                    "artist": r.artist,
                    "plays": 0,
                    "seconds": 0,
                    "songs": set(),
                    "bvid": r.bvid or "",
                    "cid": r.cid or 0,
                    "cover": r.cover or "",
                }
                artist_buckets[r.artist] = ab
            ab["plays"] += 1
            ab["seconds"] += seconds
            ab["songs"].add(r.bvid or r.title)
            if not ab["bvid"] and r.bvid:
                ab["bvid"] = r.bvid
                ab["cid"] = r.cid or 0
            if not ab["cover"] and r.cover:
                ab["cover"] = r.cover

    top = sorted(song_buckets.values(), key=lambda x: (-x["plays"], -x["seconds"]))[:_HISTORY_TOP]
    for t in top:
        t["minutes"] = t["seconds"] // 60
        del t["seconds"]

    top_artists_sorted = sorted(
        artist_buckets.values(),
        key=lambda x: (-x["plays"], -x["seconds"]),
    )[:_TOP_ARTISTS]
    top_artists = [
        {
            "artist": a["artist"],
            "plays": a["plays"],
            "minutes": a["seconds"] // 60,
            "songs": len(a["songs"]),
            "bvid": a["bvid"],
            "cid": a["cid"],
            "cover": a["cover"],
        }
        for a in top_artists_sorted
    ]

    total_plays = len(rows)
    styles = []
    for st in sorted(style_buckets.values(), key=lambda x: (-x["plays"], -x["seconds"]))[:6]:
        pct = round(st["plays"] * 100 / total_plays) if total_plays else 0
        styles.append({
            "name": st["name"],
            "plays": st["plays"],
            "minutes": st["seconds"] // 60,
            "pct": max(1, pct) if total_plays else 0,
        })

    monthly_keywords = []
    for ym in sorted(month_buckets.keys(), reverse=True)[:12]:
        mb = month_buckets[ym]
        kws = [{"word": w, "count": c} for w, c in mb["keywords"].most_common(6)]
        if not kws and mb["artists"]:
            kws = [{"word": a, "count": c} for a, c in mb["artists"].most_common(4)]
        monthly_keywords.append({
            "month": mb["month"],
            "label": mb["label"],
            "short_label": mb["short_label"],
            "plays": mb["plays"],
            "minutes": mb["seconds"] // 60,
            "top_style": mb["styles"].most_common(1)[0][0] if mb["styles"] else "",
            "top_artist": mb["artists"].most_common(1)[0][0] if mb["artists"] else "",
            "top_song": mb["songs"].most_common(1)[0][0] if mb["songs"] else "",
            "keywords": kws,
        })

    # 最近播放：新→旧逐条入组；同一天自然聚在一起（rows 已按时间倒序）
    groups: list[dict] = []
    by_label: dict[str, dict] = {}
    for r in rows[:_HISTORY_RECENT]:
        at = r.played_at if r.played_at.tzinfo else r.played_at.replace(tzinfo=timezone.utc)
        local = at.astimezone()
        d = local.date()
        if d == today_local:
            label = "今天"
        elif d == today_local - timedelta(days=1):
            label = "昨天"
        else:
            label = f"{d.month}月{d.day}日"
        item = {
            "title": r.title, "artist": r.artist, "bvid": r.bvid, "cid": r.cid,
            "cover": r.cover or "", "at": local.strftime("%H:%M"),
        }
        if label in by_label:
            by_label[label]["items"].append(item)
        else:
            group = {"label": label, "items": [item]}
            by_label[label] = group
            groups.append(group)

    return {
        "total": {
            "plays": total_plays,
            "minutes": total_seconds // 60,
            "songs": len(total_songs),
            "artists": len(distinct_artists),
        },
        "heatmap": _build_heatmap(day_stats, today_local),
        "styles": styles,
        "monthly_keywords": monthly_keywords,
        "top_artists": top_artists,
        "top": top,
        "recent": groups,
    }


def backfill_covers(covers: dict[str, str]) -> None:
    """把懒取的封面写回流水（按 bvid 只补空值行）：第一次出页外呼一次，此后零外呼。"""
    if not covers:
        return
    with new_session() as session:
        for bvid, cover in covers.items():
            if not cover:
                continue
            rows = session.exec(
                select(PlayLog).where(PlayLog.bvid == bvid, PlayLog.cover == "")  # type: ignore[arg-type]
            ).all()
            for r in rows:
                r.cover = cover
        session.commit()

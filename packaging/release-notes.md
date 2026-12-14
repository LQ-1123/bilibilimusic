## BiliMusic v2.8.1: 移动端曲目手势交互优化与多歌单同步修复 / Mobile Track Gestures & Multi-Playlist Sync Fixes

本次更新为 **v2.8.1（Android `versionCode 24`）**，聚焦移动端曲目列表防误触手势交互、歌单菜单体验打磨以及 B 站多歌单双向同步稳定性修复：

- **移动端曲目滑动与长按手势（`≤ 900px`）**：
  - 隐藏列表行内「下一首 / 加入歌单 / 删除」按钮以防止滑动误触（专辑与迷你行保留收藏星标）。 / Hid inline action buttons on mobile track rows to prevent accidental taps while keeping album/mini star buttons.
  - 支持左右滑动曲目行触发「下一首播放」并吞掉幽灵点击，纵向滚动不误触发；长按曲目行即可弹出「加入歌单」菜单（`#pl-menu`）。 / Added horizontal swipe-to-play-next (with ghost-click suppression and vertical-scroll guard) and long-press to open the `#pl-menu` playlist popover.
- **歌单菜单（`#pl-menu`）与交互防穿透**：
  - 支持在菜单内直接「移出曲库 / 删除歌曲」；打开后拦截外部点击穿透、外部滑动自动收起（菜单内滚动不误关），并接入 Android 系统返回键返回栈。 / Added remove/uncollect actions inside `#pl-menu`, outside-tap click-through prevention, outside-scroll dismissal, and Android back-stack integration.
  - 歌单详情页在 HTMX 刷新后实时同步标题、眉标与曲目数；修复行内操作按钮点击穿透触发整行播放的问题。 / Synced detail header metadata after HTMX playlist swaps and prevented row action clicks from bubbling into playback.
- **B 站多歌单同步与导入导出修复**：
  - 规范化多歌单成员关系并在拉取与导入时完整保留多对多归属；导出时自动创建缺失的 `bilimusic-<歌单名>` B 站收藏夹。 / Preserved many-to-many playlist memberships across sync pulls/imports and auto-created missing `bilimusic-<name>` Bilibili folders on export.
  - 修复收藏夹名称解析正则、`list_songs(limit=0)` 全量对账、歌单重命名同步事件通知以及仅记录本轮参与对账的夹快照。 / Fixed folder title parsing, unlimited `list_songs` reconciliation, playlist rename SSE notifications, and scoped folder snapshots.
- **安装包**：Android APK（`versionCode 24`）、Windows x64 EXE、macOS Apple Silicon 和 Intel DMG，附 SHA-256 校验文件。 / Android, Windows x64, and macOS Apple Silicon and Intel installers with SHA-256 checksums.

---

## BiliMusic v2.8.0: Apple 设计语言双端重塑与单曲/专辑双轨收藏 / Apple Design Studio Redesign & Independent Single/Album Collection

本次更新为 **v2.8.0（Android `versionCode 23`）**，基于 Apple Human Interface Guidelines (HIG) 完成移动端与桌面端工作室级视觉重塑，并重构合集/单曲独立收藏模型：

- **双端 Apple Music / Liquid Glass 视觉重塑**：
  - **移动端（`≤ 900px`）**：OLED 纯黑深色与通透浅白双基底、34px 大标题页首、竖向编辑海报卡、iOS 26 折射玻璃悬浮底座与激活态玻璃胶囊、资料库粉图标与居中大封面详情页、全屏播放页顶部抓手与暂停缩封动效，并同步修复曲目行 `48px` 封面与标题间距。 / Mobile studio redesign with OLED dark / luminous light surfaces, Large Title headers, editorial vertical posters, iOS 26 Liquid Glass dock & active tab pill, centered album hero, and dynamic paused artwork scale.
  - **桌面端（`≥ 901px`）**：macOS 26 半透明毛玻璃侧栏与右队列抽屉、悬浮折射玻璃搜索胶囊与播放岛、编辑级留白与 `50px` 每日精选行、`224px` 详情大封面与严格对齐的 `48px` 曲目表、macOS 风格细柱滚动条、全屏播放页动态封面，以及朝上展开的侧栏账号箭头方向修正。 / Desktop studio redesign with translucent macOS 26 sidebar & queue drawer, Liquid Glass search & player island, editorial spacing, aligned 48px track table, subtle overlay scrollbars, and upward-pointing account chevron.
- **单曲 / 专辑双轨独立收藏模型**：彻底移除歌单与专辑详情页残留的「合集」栏（`#dt-collections`）；为专辑新增独立收藏状态与详情页星标按钮（`#dt-collect-album`），单曲点星直接置顶进「我的曲库」并计入歌单总数，不再连带将未收藏合集塞入「专辑」栏；取消专辑收藏时保留内部已点星的单曲。 / Decoupled album vs. single-track collection with dedicated `#dt-collect-album` button, removed leaked `#dt-collections` shelf, and floated starred album tracks to the top of playlists.
- **「加入歌单（`≡+`）」全量常驻**：专辑页未点星曲目与「B站热歌榜」等推荐歌单行现均常驻显示 `≡+` 按钮，无需先点收藏即可直接加入任意歌单。 / Made the `≡+` add-to-playlist button permanently visible on album and recommendation rows without requiring prior starring.
- **无障碍与桌面快捷交互**：全面提升深浅色三级文本与品牌粉实心按钮对比度至 WCAG 2.1 `≥ 4.5:1`，移除搜索框内层焦点矩形框，补全 `aria-label` 与 `prefers-contrast: more` 回退，并新增 `Ctrl/Cmd+F` 搜索、`Ctrl/Cmd+←/→` 切歌与 `Esc` 收起弹层快捷键。 / Upgraded WCAG 2.1 contrast (`≥ 4.5:1`), removed inner focus box on search inputs, added `prefers-contrast: more`, ARIA labels, and desktop keyboard shortcuts.
- **安装包**：Android APK（`versionCode 23`）、Windows x64 EXE、macOS Apple Silicon 和 Intel DMG，附 SHA-256 校验文件。 / Android, Windows x64, and macOS Apple Silicon and Intel installers with SHA-256 checksums.

---

## BiliMusic v2.7.0: 下一首播放、队列拖拽排序与原生硬件加速开屏 / Play Next, Queue Reordering & Native Splash

本次更新为 **v2.7.0（Android `versionCode 22`）**，带来「下一首播放」与队列拖拽排序、重构 Android 原生硬件加速开屏并精简锁屏架构、彻底修复头像弹层闪回，并重写双语文档与实机界面截图：

- **下一首播放（`+`）与防幽灵起播**：首页每日精选、专辑、资料库、搜索、歌单、UP 主主页与回顾页的每首歌曲均新增 `+` 按钮，一键插入当前曲目下一首；修复空队列状态下点 `+` 触发幽灵起播的问题，并修复 `__playNextFromBtn` 在带 `data-bvid` 的按钮上误读自身属性导致队列显示「下一首播放」的问题。 / Added `+` Play Next buttons across all song lists and cards, fixed empty-queue ghost playback, and fixed `__playNextFromBtn` resolving the button itself instead of the parent track row.
- **播放队列长按拖拽排序**：手机端播放列表与桌面端右侧队列抽屉均支持长按拖拽调整曲目顺序，兼容顺序、随机与漫游电台队列，并同步更新当前曲目游标。 / Added long-press drag-to-reorder in both mobile and desktop queues across sequential, shuffle, and radio modes.
- **Android 原生硬件加速 `SplashView` 开屏重构**：移除旧版 GIF 开屏资源，改为原生硬件加速绘制的 `SplashView` 图标与脉冲动画，WebView 首帧就绪后平滑淡出。 / Replaced animated GIF splash assets with a hardware-accelerated native `SplashView` that cross-fades cleanly into the first WebView frame.
- **移除独立锁屏页 & 彻底修复头像弹窗闪回**：移除 `LockScreenActivity`（保留系统锁屏媒体通知与后台播放保活），并完善头像设置弹层与 Android 返回栈交互。 / Removed standalone `LockScreenActivity` (keeping system media notifications & background audio) and stabilized avatar popover / back-stack dismissal.
- **全新双语 README 与实机截图**：使用 Playwright 重新抓取深浅色云母雾面桌面端与手机端 9 张界面截图，重写 [README.md](README.md) 与 [README.en.md](README.en.md)。 / Rewrote bilingual READMEs with 9 fresh Playwright screenshots under `docs/shots/`.
- **安装包**：Android APK（`versionCode 22`）、Windows x64 EXE、macOS Apple Silicon 和 Intel DMG，附 SHA-256 校验文件。 / Android, Windows x64, and macOS Apple Silicon and Intel installers with SHA-256 checksums.

---

## BiliMusic v2.6.1: 修复头像弹层自动收回 / Fix avatar popup auto-dismissal

本次更新为 **v2.6.1（Android `versionCode 21`）**，修复点击头像弹出设置框后约 0.5 秒自动收回的问题：

- **修复头像弹层自动收回**：`#m-avatar-pop` 与 `#user-pop` 的捕获阶段全局 `scroll` 监听器原先会拦截播放器标题走马灯（`BiliTicker` 逐帧更新 `scrollLeft`）、回顾页热力图自动右滑、歌词/队列自动滚动等程序化滚动，导致 550ms fling 保护窗一过即误关弹窗；现统一过滤这些非页面滚动目标，同时忽略 350ms 保护窗内对同一触发器的重复点击。 / Ignored marquee (`BiliTicker`) and programmatic scroll targets in `#m-avatar-pop` / `#user-pop` capture-phase `scroll` listeners so popups stay open while tracks with long titles play, and prevented duplicate trigger taps within 350ms from re-animating.
- **静态资源缓存刷新**：更新 [base.html](app/web/templates/base.html) 静态脚本版本参数（`ticker.js?v=4`、`app.js?v=137`、`v3.js?v=150`、`back-stack.js?v=12`），确保 Service Worker 客户端立即拉取最新修复。 / Bumped static asset query versions for Service Worker cache invalidation.
- **安装包**：Android APK（`versionCode 21`）、Windows x64 EXE、macOS Apple Silicon 和 Intel DMG，附 SHA-256 校验文件。 / Android, Windows x64, and macOS Apple Silicon and Intel installers with SHA-256 checksums.

---

## BiliMusic V2.6.0: 串流交互重做与新图标 / Streaming controls and new icons

本次更新为 **v2.6.0（Android `versionCode 20`）**，聚焦跨端串流体验重构与全新品牌图标：

- **串流 UX 状态机重写**：将 `streamEnabled`/`discovering` 两个布尔量合并为三态状态机（`idle → discovering → active`），手势即开关——长按播放条拖到设备球开启串流，下拉播放条回到本机并释放双端串流；移除设备浮层内的「回到本机」按钮，改为粉色动画下拉提示；串流推出后下拉手势立刻生效（不再等 SSE 回包）；修复接收端在未收到中间快照时收到 `released:true` 仍不停播的 bug。 / Streaming is now a three-state machine (`idle → discovering → active`); gesture-only open/close, removed in-panel button, fixed receiver not stopping on release.
- **深浅色双套图标**：浅色模式使用浅色背景图标，深色模式切换为深色背景图标，浏览器标签页、Android 启动器、PWA manifest 全部跟随系统主题自动切换。 / Light and dark icon variants that follow the system theme across browser tabs, Android launcher, and PWA.
- **Android 弹层**：修复滑动后打开弹层立即收起的问题，支持通过系统返回键关闭头像设置弹层。 / Fixed popovers closing immediately after opening during a fling. Android Back now dismisses the profile popover.
- **安装包**：Android APK（`versionCode 20`）、Windows x64 EXE、macOS Apple Silicon 和 Intel DMG，附 SHA-256 校验文件。 / Android, Windows x64, and macOS Apple Silicon and Intel installers with SHA-256 checksums.

---



本次更新为 **v2.5.1（Android `versionCode 19`）**，聚焦独立本机播放、B 站同步与取流稳定性及日常操作细节优化：

- **跨端串流改为长按播放条可选开启（并隔离电脑 VPN 影响）**：Android 默认使用独立本机页面与音视频流，不再将 WebView 页面切到局域网电脑端（电脑开启 TUN 模式 VPN 时手机仍可正常联网听歌）；跨端串流仅通过长按播放条开启，且远端处于暂停状态时本机点歌直接在当前设备播放。 / Cross-device LAN streaming is opt-in only via long-pressing the player bar, keeping phone playback isolated from PC TUN VPNs.
- **修复 B 站收藏夹同步与 TUN Fake-IP 下播放失败**：修复 `add_song_to_playlist()` 对新建歌单关联行重复插入导致 `UNIQUE constraint failed` 进而同步/入库失败的问题；兼容 TUN 模式 VPN（`198.18.0.0/15` 等 Fake-IP 网段）对 B 站白名单域名的流媒体代理校验，并优先选择官方 UPOS CDN 节点以提升起播成功率。 / Fixed duplicate `PlaylistSong` insertion during Bilibili sync/import, allowed TUN Fake-IP resolution for allowlisted Bilibili domains, and prioritized official UPOS CDN mirrors over third-party PCDN.
- **修复锁屏后退出与后台播放**：为播放期 `WebView` 增加可见性保活、将高频进度/状态同步改为进程内直调通知刷新避免触发 Android 后台启动限制、移除与 Chromium 冲突的原生音频焦点抢占、默认关闭易抢占任务栈的独立锁屏 Activity（保留系统锁屏媒体卡控制，仍可在设置开启），并在播放中按返回键切入后台而非退出应用。 / Fixed lock-screen playback termination with `BackgroundAudioWebView`, in-process notification updates, `moveTaskToBack` on Back while playing, and Chromium-compatible audio focus behavior.
- **头像小窗随主界面滑动自动关闭**：点击头像弹出设置小窗后，在主界面上下滑动自动收起小窗，弹窗内部滚动与系统返回键均可正常处理。 / Dismisses `#m-avatar-pop` and `#user-pop` automatically when scrolling the main view while preserving internal popup scrolling.
- **记忆上次播放数据与一键续播**：Android 内嵌后端固定本地端口以保持同源存储，配合后端按账号持久化的 `/api/playback/state`，完整记住曲库、专辑及推荐试听流曲目与进度；重启应用后直接还原播放栏，点一下播放键即可从上次位置续播。 / Persists and restores library, album, and trial/stream playback state across restarts (`BM_LOCAL_PORT=18123` + `/api/playback/state`) for one-tap resume.
- **产物**：`BiliMusic-2.5.1-android.apk`（`versionCode 19`）。

---

## BiliMusic v2.5.0: 多歌单同步 + 原生锁屏全屏封面 + 动态 GIF 开屏 + 纯净光球串流 / Multi-playlist sync, Lock Screen Cover, Animated Splash & Orb Streaming

本次为 **Android 端专属发布版（v2.5.0 / versionCode 18）**：涵盖多歌单 B 站双向同步、Android 原生锁屏全屏专辑封面、冷启动无缝循环 GIF 开屏动画、移动端搜索与专辑/详情视觉焕新、高灵敏度无卡片光球串流以及桌面端侧栏精简。

- **多歌单 ⇆ B 站 `bilimusic-<播放列表名>` 收藏夹**：支持同一视频同时存在于多个 B 站收藏夹，本地新增 `PlaylistSong` 多对多关联表；加歌入新列表不再移出原列表与「我的曲库」，双向同步自动收养全部 `bilimusic-*` 收藏夹且不重复计数。 / Multi-playlist support backed by Bilibili `bilimusic-<name>` folders via a many-to-many `PlaylistSong` table.
- **搜索体验与收球动画**：支持搜索浏览页下滑收起底部展开搜索条；修复「热门搜索」标签点击拦截问题并直达搜索结果页；从搜索结果切换回其他 Tab 时，顶部搜索胶囊通过 rAF 连续收缩成右下角搜索球并顺滑将导航栏挤回左侧。 / Scroll-collapse on Browse, instant hot-tag search navigation, and continuous rAF search-to-orb exit choreography.
- **专辑识别与详情页操作栏重做**：专辑与合集封面增加顶部双层叠放封套及右下角磨砂角标以清晰区分单曲；详情页头部操作栏重做为无描边的主次色调按钮与紧凑圆形图标按钮。 / Layered sleeve stacks & frosted badges on Album cards; redesigned borderless detail hero actions.
- **纯净光球串流与播放条交互**：上滑播放条跟手展开播放页；长按进入零解释文案、零卡片框的纯净悬浮光球舞台，支持高灵敏度轻滑下拖回到本机播放，并修复紧致态回弹卡顿、每秒刷新闪烁与长按未拖动卡死问题；统一弹层弹性缩放与切歌光晕过渡。 / Sensitive swipe-down to return local playback, jitter-free 1Hz sync, tap-anywhere dismiss, and a clean text-free orb streaming stage.
- **Android 原生锁屏全屏封面**：新增原生 `LockScreenActivity`，播放音乐锁屏亮屏时展示全屏虚化专辑底图、大号时间与日期、居中大图封面（带播放/暂停弹性缩放）、底部磨砂播放控制卡与可拖动进度条及上滑解锁；可在右上角头像菜单开关。 / Native Android full-screen lock screen album cover with blurred backdrop, clock, frosted playback/seek card, swipe-up unlock, and avatar menu toggle.
- **冷启动动态 GIF 开屏动画**：新增简约无缝循环动态 GIF 开屏（浅色/深色主题双版自适应，WebView 首帧就绪后平滑淡出），彻底消除冷启动白屏体验。 / Minimal seamless-loop animated GIF splash screen (light & dark themes) replacing the cold-start white screen.
- **桌面端侧栏精简**：移除桌面端左侧与「首页」重复的「推荐」导航项及冗余视图。 / Removed redundant desktop sidebar "推荐" entry.
- **产物**：仅构建并发布 Android APK：`BiliMusic-2.5.0-android.apk`（`versionCode 18`）。

---

## BiliMusic v2.4.0: 云母雾面 UI 焕新 + 回顾 + 直接进入 / Smoked Mica redesign + Recap + no splash

v2.4 主题「去塑料味」：整套界面换成云母雾面质感，新增「回顾」听歌洞察页，并砍掉开屏页直接进入。

- **云母雾面界面**：纯净白 / 石墨底色，去掉背景晕染与拟玻璃高光；首页大图暗色蒙版歌单、可左右横滑的每日精选、顶部/底部渐进虚化；下滑时导航缩成小球，播放条嵌在导航球与搜索球之间。 / Clean mica surfaces, dark-scrimmed poster cards, swipeable daily picks, progressive edge blur, and a scroll-driven compact dock.
- **回顾（原「账号」/「播放历史」）**：粉色 GitHub 风格每日听歌活跃图、最喜欢的风格、每月听歌关键词、最喜欢的 UP 主、听得最多的歌与播放历史。 / New Recap tab: pink daily listening heatmap, favorite styles, monthly keywords, favorite creators, top songs and history.
- **系统设置收进头像弹层**：外观、淡入淡出（分段选择器）、同步、导出、听歌缓存、退出登录统一在右上角头像菜单。 / All settings live in the avatar popover.
- **资料库**：专辑改为封面大图 + 标题在封面下；资料库首页新增「播放列表」横架；新建歌单一键生成「新建播放列表N」；各子页顶部补齐渐进虚化。 / Library: clean album covers with titles below, playlist shelf, one-tap blank playlists, top blur everywhere.
- **探索与分类**：14 张真实封面分类卡 + 热门搜索标签；移除搜索框无效的清除按钮。 / Browse: 14 photographic category cards and hot-search tags.
- **砍掉开屏页**：Android 与桌面端不再显示启动插画，窗口直接进入（深浅色底色跟随系统，后端就绪后淡入）；启动失败改为弹窗/状态行提示。 / Splash removed on Android and desktop.
- 版本号：android 2.4.0(17)、desktop 2.4.0
- 已知：`tests/test_stream_cache.py`、`tests/test_stream_fallback.py` 在 Windows 本地有 10 个既有失败（与本版无关）。
## BiliMusic v2.3.0: 鎾斁鍘嗗彶 + 闊宠川璁剧疆 + 涓婚璺熼殢淇 / play history + quality setting + theme-follow fix

v2.3 涓婚銆屾妸鍙嶉娓呭崟娓呭畬銆嶏細鎾斁鍘嗗彶閲嶈璁℃垚鐙珛椤甸潰銆侀煶璐ㄥ彲鏄惧紡閫夋。銆佹繁娴呰壊璺熼殢绯荤粺淇锛屽鍔犳挱鏀句腑缁т笌澶氬垎 P 璺敱涓ゅ潡搴曞眰鍔犲浐銆?

- **鎾斁鍘嗗彶锛堝叏鏂伴〉闈級**锛氭闈晶鏍忋€屾挱鏀惧巻鍙层€? 鎵嬫満搴曢儴鏂板銆屾渶杩戞挱鏀俱€峊ab 鍏辩敤鍚屼竴瑙嗗浘鈥斺€旂疮璁℃敹鍚ぇ瀛楁椂闀裤€佹渶甯稿惉鍏ㄩ噺 Top 10 缁勬垚鍙繛鎾殑姝屽崟锛堚柖 鎾斁鍏ㄩ儴锛夈€佹渶杩戞祦姘存寜澶╁垎缁勶紱鍏ㄩ儴涓烘í婊戝ぇ灏侀潰鍗＄墖锛堝悕娆″窘绔?/ 鏃跺埢瑙掓爣锛夛紝鏃犲浘琛ㄣ€傛墜鏈鸿处鍙烽〉鐨勭粺璁″崱锛堟煴鐘跺浘锛夊凡绉婚櫎銆?/ A redesigned play-history page (desktop sidebar + new mobile tab): total listening time, all-time top-10 playlist, and day-grouped recent plays as horizontal card racks 鈥?no charts.
- **灏侀潰淇濈湡**锛氭挱鏀炬祦姘磋惤璐﹀嵆甯﹀皝闈紱鑰佹祦姘存寜鏇插簱鍥炲～锛屼粛缂虹殑缁?B 绔?view 鎺ュ彛涓€娆℃€ф噿琛ュ苟鍥炲啓搴撯€斺€旀鍚庨浂澶栧懠锛屾瘡涓€琛岄兘鏈夌湡瀹炲皝闈€?/ Covers are written into play logs at playback time, backfilled from the library, then lazily fetched once from bilibili and persisted 鈥?every row has a real cover.
- **闊宠川璁剧疆**锛氫晶鏍忓脊灞備笌璐﹀彿椤垫柊澧炪€岄煶璐ㄣ€嶉€夐」锛堣嚜鍔?/ 鏈€楂?/ 192K / 132K / 64K锛夛紝鍒囨崲绔嬪嵆瀵规鍦ㄦ斁鐨勬瓕鐢熸晥锛堜繚杩涘害鎹㈡祦锛夈€傝嚜鍔?= 姣忛閮藉彇褰撳墠鍙敤鏈€楂樻。锛圚i-Res 闅忎細鍛樻潈鐩婏級锛涚Щ闄や簡铚傜獫鑷姩闄?192K 涓庡急缃戦潤榛?64K 涓や釜绯婇煶鏉ユ簮锛堟樉寮忛€夋。鍚庡急缃戣嚜鎰堜笉鍐嶉檷妗ｏ級銆?/ Explicit quality setting that re-streams the current song in place; auto now means always-best (cellular 192K cap and silent 64K downgrade removed).
- **涓婚璺熼殢淇**锛氶《鏍忓渾閽敼浼氳瘽绾у垏鎹紙涓嶅啀姘镐箙閽夋鍋忓ソ锛夛紝鎸佷箙鍖栧叆鍙ｆ敹鏁涘埌涓夋€佸惊鐜紙鑷姩/娴呰壊/娣辫壊锛夛紱瀛樺偍閿縼绉昏鑰佺敤鎴疯嚜鐒跺洖鍒般€岃窡闅忕郴缁熴€嶏紱Android 澹?uiMode 宸插叆 configChanges锛岀郴缁熷垏鎹㈠疄鏃舵帹閫併€?/ Theme toggle is now session-scoped so manual toggles can no longer pin the app away from system theme; storage-key migration resets everyone back to "follow system".
- **鎾斁涓户锛坴2.2 閬椾骇锛?*锛氳捣鎾嵆鍚庡彴鏁存洸棰勫彇杈逛笅杈硅锛屽鎴风鍏ㄧ▼鍙悆鏈湴纾佺洏鈥斺€旈攣灞?鍒囧簲鐢?缃戠粶鐬柇涓嶅啀鎵撹繘鎾斁娴併€?/ Relay mode: full-track background prefetch on play start; playback only ever reads local disk.
- **澶氬垎 P 璺敱锛?44锛?*锛氭洸搴撴瓕鎸夊鍏ユ椂瀛樼殑 cid 璺敱锛堜笉鍐嶄竴寰嬫挱 P1锛夛紝鎾斁鍘嗗彶/璇曞惉鍚屾牱甯?cid锛涘搷搴︿笌缁熻鎸夋纭敭钀借处銆?/ Multi-part songs route by stored cid everywhere, including history playback.
- **CI**锛歵ag 椹卞姩涓夊钩鍙版瀯寤?+ 妯℃嫙鍣ㄥ啋鐑熶笉鍙橈紱APK 浜х墿鍚嶉殢 tag銆?
- 鐗堟湰鍙凤細android 2.3.0(16)銆乨esktop 2.3.0
- 鍥炲綊锛歱ytest 252 杩?/ node --test 64 杩?

## BiliMusic v2.2.0: 闊抽噺鍧囪　 + 杞荤紦瀛?+ 鍚瓕缁熻 / loudness normalization + listen cache + listening report

v2.2 涓婚銆岃儗鏅煶鐨勬渶鍚庝竴鍧楁嫾鍥俱€嶏細鍝嶅害涓嶅啀蹇藉ぇ蹇藉皬銆佹柇缃戞湁鍏滃簳銆侀厤鑹叉暣浣撻噸鍋氾紝澶栧姞鏈湴鍚瓕鎶ュ憡銆?

- **闊抽噺鍧囪　锛圓4锛?*锛氭挱鏀炬椂瀹㈡埛绔疄娴嬫暣鏇插搷搴﹀苟瀵归綈鍒?-16dB锛堝鐩婁笂闄?+9/-12dB锛岄槻搴曞櫔鏀惧ぇ涓庡墛娉級锛涘疄娴嬬粨鏋滄寜鏇茶惤搴撱€佽法璁惧鍏变韩鈥斺€旂數鑴戝杩囩殑姝屾墜鏈洪鎾嵆瀵归綈锛涢棬鍐呭惉婊?20 绉掓墠瀛︿範锛岃烦杩囦笉姹℃煋缁熻锛涜处鍙烽〉寮€鍏筹紙榛樿寮€锛夛紝璇曞惉/鐢靛彴娴佸悓鏍疯繘鍧囪　銆?/ Loudness is measured client-side while playing and aligned to -16dB; learned values sync via backend so every device starts aligned. Toggle on the account page.
- **gapless**锛氳窛缁撳熬 7 绉掗杞戒笅涓€棣栧埌鍙︿竴杞紝鎾畬鐬棿鎹㈣建闆剁瓑寰咃紱闃熷垪閲嶆帓銆佸急缃戦檷妗ｃ€佹嫋杩涘害鏃堕杞借嚜鍔ㄤ綔搴熷洖閫€銆?/ Next track is preloaded 7s before the end for a gapless handover.
- **杞荤紦瀛橈紙T1锛?*锛氭挱鏀剧┛鍐欒惤鐩樷€斺€斿彧缂撳瓨鍚繃鐨勶紝姹犱笂闄?500MB銆佹弧鍒欐窐姹版渶涔呮湭鍚紱閲嶆挱鐩村嚭鏈湴涓嶇 CDN锛涜В鏋愭垨 CDN 鍏ㄦ寕鏃跺洖鏀剧紦瀛橀噷鍚繃鐨勯儴鍒嗭紙鍚埌涓€鍗婃柇缃戯紝涔熻兘鏀惧畬閭ｅ崐棣栵級锛涜处鍙烽〉涓€琛岀姸鎬?+ 涓€閿竻绌猴紝鏃犵鐞嗙晫闈€?/ A 500MB write-through cache of what you actually listened to: replays never touch the CDN, and offline fallback serves the heard part.
- **鏆楄壊閰嶈壊鏁翠綋閲嶅仛**锛堝寳鏋佹槦 Apple Music锛夛細涓€х煶澧ㄤ綋绯绘浛鎹㈡棫鐗堣摑绱亸鑹诧紝鏂囨湰璧?Apple 娣辫壊璇箟锛?f5f5f7 / 60% / 30%锛夛紱鎾斁鑳跺泭涓?UP 涓婚潰鏉跨殑纭紪鐮佺传榛戜竴骞?token 鍖栵紱浜壊涓婚涓嶅姩銆?/ Dark palette rebuilt on neutral graphite with Apple dark text semantics.
- **鍚瓕缁熻锛圔6锛?*锛氭湰鍦版挱鏀炬祦姘达紝鍒囨瓕/鎾畬/鍋滆瘯鍚?鍏抽〉鍥涗釜钀借处鐐癸紱鍒嗛挓鐢ㄧ湡瀹炴敹鍚鏁般€佽烦杩囦笉璁★紱鏈懆鍒嗛挓 + 杩?7 澶╂煴鐘?+ 鏈懆鏈€甯稿惉 + 鏈懆姝屾墜銆傛墜鏈哄湪璐﹀彿椤碉紝妗岄潰鍦ㄧ敤鎴峰脊灞傘€屽惉姝岀粺璁°€嶏紝涓ゅ鍏辩敤涓€浠芥ā鏉裤€?/ A local, algorithm-free listening report: weekly minutes, 7-day bars, top songs and artists.
- **閿佸睆/鍒囧悗鍙扮灛鍗′笁杩炰慨**锛?45 鍚庣画锛夛細鍋滈】鑷剤鏀广€屽厛杞悗纭€嶁€斺€斿厛鍘熷湴寰€€ 0.25s 閲嶅彂 Range 璇锋眰锛堝悗绔噸鏂拌В鏋愭崲鏂?CDN 鑺傜偣锛屾棤鎰熸帴涓婏級锛?.5s 浠嶅仠鎵嶆暣娈甸噸寮€锛汚udioContext 琚?WebView 鍚庡彴鎸傝捣鏃跺湪鍥炲墠鍙?鎾斁浜嬩欢鑷姩 resume锛汚ndroid renderer 鍥哄畾 IMPORTANT 浼樺厛绾?+ 鐢垫睜浼樺寲鐧藉悕鍗曞紩瀵硷紙璐﹀彿椤点€岄槻鍗￠】 路 鍔犲叆鐢垫睜鐧藉悕鍗曘€嶏級銆傛瘡娆¤嚜鎰堝悜鏈嶅姟绔棩蹇楀彂涓€鏉″彇璇侊紙鍏冪礌鐘舵€?缂撳啿/鍓嶅悗鍙?妗ｄ綅锛夛紝澶嶇幇鏈夊疄閿ゃ€?/ Tiered stall recovery, AudioContext auto-resume, background renderer kept alive, battery-optimization whitelist prompt.
- **CI**锛欰PK 浜х墿鍚嶉殢 tag 鍔ㄦ€佺敓鎴愶紙淇?v2.1.0 浜х墿鍚嶉敊鐗堬級锛涘垎娈典笅杞?`os.pwrite` 鏀硅法骞冲彴 `lseek+write`锛圵indows 娴嬭瘯鐪熷疄璺戠豢锛夈€?
- 鐗堟湰鍙凤細android 2.2.0(15)銆乨esktop 2.2.0
- 鍥炲綊锛歱ytest 246 杩?/ node --test 61 杩?

## BiliMusic v2.1.0: 涓嶆柇鎾?+ 鐢靛彴 / never-ending playback + radio

v2.1 涓婚銆屼笉鏂挱 + 鐢靛彴銆嶈惤鍦帮細鍙戠幇鐨勬椿澶栧寘缁?B 绔欑浉鍏虫帹鑽愶紝鑷繁鍙璋冨害锛涙挱鏀剧殑搴曠嚎鏄笉鏂€?

- **婕父鐢靛彴锛圓5锛?*锛氶槦鍒楅潰鏉?鈭?寮€鍏筹紙鎴栬鎯呴〉銆岀數鍙般€嶆寜閽級鎵撳紑鍚庯紝闃熷垪瑙佸簳鑷姩浠ュ綋鍓嶆瓕涓虹瀛愪粠鎺ㄨ崘姹犵画姝岋紙璇曞惉娴侊紝涓嶈惤鐩橈級锛涜烦杩囩數鍙版瓕锛濆嚭姹犺礋鍙嶉銆傛帹鑽愭睜闈犺捣鎾惌杞﹂噰闆嗙淮鎸侊紝棰戞帶涓夐噸闂革紙鍚岀瀛愬幓閲?/ 鍏ㄥ眬 10 鍒嗛挓 / 姣忔棩 20 娆★級锛岄浂鍚庡彴浠诲姟銆?
- **闊宠川鏀惧紑锛圓3锛?*锛歠nval 甯?Hi-Res/鏉滄瘮浣嶏紝best/192/132/64 妗ｄ綅甯界敱鍚庣娑堣垂锛?*淇 Hi-Res 姘歌繙鎷夸笉鍒扮殑瑙ｆ瀽 bug**鈥斺€擿dash.flac` 鏄?`{display, audio}` 鍖呰灞傦紝娴佸湪 `flac.audio` 涔嬩笅锛屾棫浠ｇ爜鎶婂寘瑁呭眰鐩存帴鍠傝В鏋愬櫒瀵艰嚧鏃犳崯琚潤榛樹涪寮冿紙鎭板ソ琚€岄潪浼氬憳涓嶄笅鍙戙€嶆帺鐩栵紝浼氬憳鍒版湡澶嶅厖鍚庣湡鏈烘毚闇诧級锛涘惈涓ょ鍝嶅簲褰㈡€佺殑鍥炲綊娴嬭瘯銆?
- **寮辩綉鑷姩闄嶆。锛圓6锛?*锛歐i-Fi/妗岄潰璧版渶楂樻。锛圚i-Res 闅忎細鍛樻潈鐩婏級銆佽渹绐濋檺 192K銆佸急缃戦檷 64K 鍚?10 鍒嗛挓绐楀彛鑷劧鍥炲崌銆?
- **闃熷垪绋冲畾锛圓1锛?*锛歱layurl 澶氬€欓€夎妭鐐规寜搴忔崲婧愰噸璇曪紙棣栧瓧鑺傚墠锛夛紝CDN 鍗曠偣鏁呴殰涓嶅啀 502锛屽洖褰掕鐩栥€?
- **鎾斁椤垫。浣嶅皬瀛?*锛氬疄闄呴煶璐紙Hi-Res/192K/鏉滄瘮鈥︼級鏄剧ず鍦ㄨ繘搴︽潯涓嬫柟灞呬腑锛涢暅鍍忔€佷笉鏄剧ず鏈満鎺㈡祴鍊笺€傝处鍙烽〉鍐欐鐨勩€岄煶璐ㄦ渶楂?192K銆嶆枃妗堢Щ闄ゃ€?
- **鏀惰棌鏄熻韩浠藉綊涓€**锛氭洸搴撶储寮曟寜 bvid 娉ㄥ唽鍒悕鈥斺€斿悓涓€棣栨瓕浠?UP 涓婚〉锛堣瘯鍚祦锛変笌浠庢瓕鍗曪紙鏇插簱琛岋級杩涙潵鏄熺姸鎬佷竴鑷达紱璇曞惉鎬佺偣鏄熷彇娑堟敹钘忎笉鍐嶈蛋閲嶅鍏ュ厹搴曘€?
- **闃熷垪婊戝姩绐楀彛**锛氫笁鑳跺泭锛堥殢鏈?寰幆/鈭烇級涓庛€屾挱鏀鹃槦鍒椼€嶈〃澶村浐瀹氾紝婊氬姩鍙彂鐢熷湪鍒楄〃绐楀彛鍐咃紝涓?涓嬭竟缂?mask 娓愰殣杞敹锛屼笉纭埅鏂€?
- **鏇插簱姝ｅ湪鎾斁鏍囪**锛氬綋鍓嶆挱鏀捐搴忓彿浣嶆樉绀虹矇鑹查煶璋卞姩鐢伙紙鏆傚仠鏃跺喕缁擄級锛屾墦寮€璇︽儏椤?鍒楄〃閲嶆覆鏌撳悗鑷姩琛ユ墦鏍囪銆?
- **Windows 婊氳疆 鈫?妯帓**锛氭偓鍋滃湪涓撹緫鏋?/ UP 鐑棬 / 椋庢牸鑳跺泭绛夋í鎺掍笂鏃跺瀭鐩存粴杞钩绉讳负妯悜婊氬姩锛屾粴鍒板ご鑷劧浜ょ粰椤甸潰銆?
- 鐗堟湰鍙凤細android 2.1.0(14)銆乨esktop 2.1.0
- 鍥炲綊锛歱ytest 219 杩囷紙1 椤瑰け璐ヤ负 Windows 缂?`os.pwrite` 鐨勬棦鏈夊钩鍙伴檺鍒讹紝涓庢湰鐗堟棤鍏筹級/ node --test 53

## BiliMusic v2.0.1: 鏀惰棌璇箟瀹氱涓庝綋楠屼慨缂?/ star semantics settled, polish release

v2.0.1 鏄?v2.0.0 璺ㄧ涓叉祦涔嬪悗鐨勭涓€涓墦纾ㄧ増锛氭病鏈夋柊鍔熻兘锛屽叏鏄€岀敤璧锋潵鍒壄銆嶇殑娓呯畻銆?
/ v2.0.1 is a polish release on top of the v2.0.0 streaming rework 鈥?no new features, just clearing everything that felt off.

### 鏀惰棌鏄熻涔夊畾绋?/ Star semantics, settled

- **涓夊鍏ュ彛锛堟挱鏀炬潯鏄?/ 姝岃瘝椤垫槦 / 姝屽崟琛屽唴鏄燂級鍙栨秷琛屼负瀹屽叏涓€鑷?*锛屾湇鍔＄鎸夋瓕鏇叉墍鍦ㄥ鍣ㄥ垎娴侊細鍗曡棰戯紳绉诲嚭鏇插簱骞跺彇娑?B 绔欐敹钘忥紱澶?P 涓撹緫锛濅粎璇ュ垎 P 閫€鍑烘洸搴擄紙B 绔欒棰戠骇鏀惰棌涓庝笓杈戝鍣ㄩ兘涓嶅姩锛屽彲鍐嶇偣鏄熸敹鍥烇級锛涚郴鍒楀悎闆嗭紳璇ヨ棰戣閫€鍑哄苟鍙栨秷鍏?B 绔欐敹钘忋€?/ The three star buttons now share one semantics, dispatched by container type on the server.
- **淇帀骞界伒鏀惰棌**锛氭鍓嶅崟鏇插彇娑堝彧鍔ㄦ湰鍦扳€斺€旀瓕鍦ㄥ簲鐢ㄩ噷娑堝け銆丅 绔欐敹钘忓す閲屽嵈杩樺湪锛屼笖鍚屾姘歌繙涓嶅啀绠″畠銆傜幇鍦ㄥ彇娑堝嵆鐪熸鍙栨秷銆?/ Uncollecting a single video now actually unfavorites it on Bilibili instead of leaving a ghost.
- **澶?P 涓撹緫淇濇寔銆岄€愬垎 P 鎸戞瓕銆?*锛氬鍏ュ悗鏇茬洰榛樿涓嶈繘鏇插簱锛堟槦鏄伆鐨勶級锛岀偣鏄熸墠鏀惰繘鏇插簱锛涖€屾暣寮犱笓杈戠Щ闄ゃ€嶅彧淇濈暀鍦ㄤ笓杈戣鎯呴〉鐨勫垹闄ゆ寜閽€?/ Multi-P albums keep per-track picking; whole-album removal lives only on the album page.

### 闊宠川涓庢挱鏀?/ Audio & playback

- **淇闊宠川閫夋。閫昏緫**锛氭鍓嶆寜銆屾。浣?id 鏁板瓧鏈€澶с€嶉€夋祦锛岃€?B 绔?id 鏁板瓧澶у皬涓庨煶璐ㄦ棤鍏筹紙Hi-Res 鐨?id 灏忎簬 192K锛夛紱鐜版寜甯﹀鍙栨渶楂樸€佸悓甯﹀鎸夋劅鐭ヤ紭鍏堢骇鍐宠儨銆傚綋鍓嶆。浣嶄笉鍙橈紙192K锛夛紝浣嗕负鍚庣画鏀惧紑楂橀煶璐ㄦ壂娓呬簡鍦伴浄銆?/ Stream selection now picks by bandwidth with perceptual tie-break, not by id.

### 鐣岄潰 / UI

- **涓婚璺熼殢绯荤粺**锛氱郴缁熸繁娴呰壊鑷姩鍒囨崲锛堝惈鏃ヨ惤瀹氭椂鍒囨崲锛夋椂搴旂敤瀹炴椂璺熼殢锛涙鍓嶉娆″惎鍔ㄥ氨鎶婃娴嬪埌鐨勪富棰樺啓姝诲湪鏈湴銆佹案涓嶈窡闅忋€傛墜鍔ㄥ垏鎹粛鐒舵湁鏁堛€?/ The app theme now follows the OS in real time until you override it manually.
- **鐭瓕鍚嶄笉鍐嶈纾ㄧ爞鍚冩帀**锛氭挱鏀炬潯/姝岃瘝椤垫爣棰樼殑涓や晶缇藉寲鏀规寕鍦ㄣ€岀湡婧㈠嚭鎵嶅惎鐢ㄣ€嶇殑璧伴┈鐏姸鎬佷笂锛屼竴琛屾斁寰椾笅鐨勬瓕鍚嶅畬鏁存竻鏅版樉绀恒€?/ Title edge-fade now applies only when the marquee actually overflows.
- **鐧诲綍浜岀淮鐮?*锛氫繚瀛樺埌鐩稿唽鍚庝笉鍐嶈嚜鍔ㄨ烦璧?B 绔?App锛涜Е灞忔祻瑙堝櫒鏀逛负鎻愮ず闀挎寜淇濆瓨锛堜笉鍐嶄笅杞芥棤鐢ㄧ殑鏂囦欢锛夈€?/ QR save no longer yanks you into the Bilibili app; touch browsers get a long-press hint instead of a file download.

### 鍏跺畠 / Other

- Android versionCode 13锛?.0.1锛夛紝瑕嗙洊瀹夎涓嶄涪鏁版嵁銆?
- 鍙拌处閬楃暀锛?24 澶?P 鏇茬洰鍚嶅啑浣欏凡鐢便€屽彧淇濈暀鍒?P 鍚?+ 瀛橀噺涓€娆℃€ф敹鏁涜縼绉汇€嶈В鍐筹紙闅忔湰鐗堝彂璐х‘璁わ級锛?28 瑙佷笂銆?

### 瀹夎 / Installers

- macOS: `BiliMusic-2.0.1-mac-arm64.dmg` / `BiliMusic-2.0.1-mac-x64.dmg`
- Windows: `BiliMusic-2.0.1-win-x64.exe`
- Android: `BiliMusic-2.0.1-android.apk` (arm64-v8a / x86_64)
- `SHA256SUMS.txt` for verification

> 鏁版嵁鐩綍娌跨敤鏃х増鏈紝鍗囩骇闆惰縼绉汇€?/ Data directories are reused; no migration on upgrade.

---

## BiliMusic v2.0.0: 璺ㄧ涓叉祦閲嶅仛鈥斺€旀墜鏈轰竴鐐瑰氨璧?/ streaming, reimagined

Desktop v2.0.0 and Android v2.0.0 are a major feature release on top of v1.3.0.

v2.0.0 鎶?v1.3.0 鐨勩€岃法绔帴鍔涖€嶅仛鎴愪簡涓€濂?*涓嶇敤瀛︾殑鎵嬪娍**锛氭墜鏈烘墦寮€灏辫嚜鍔ㄨ繛涓婂悓涓€璐﹀彿鐨勭數鑴戯紝
鎾斁鏉℃湰韬氨鏄姸鎬佹樉绀哄拰閬ユ帶鍣紝寰€涓婁竴鎷栧氨鑳芥妸澹伴煶涓㈢粰鍙︿竴鍙拌澶囥€?

### 涓叉祦 / Streaming

- **闆剁偣鍑昏嚜鍔ㄨ繛鎺?*锛氭墜鏈哄喎鍚姩 1.5s 鍚庤嚜鍔ㄦ壂灞€鍩熺綉锛屾寜璐﹀彿鎸囩汗锛坄sha256("bilimusic-lan:" + mid)`锛屼笉浼犳槑鏂?mid锛夊懡涓悓涓€璐﹀彿鐨勭數鑴戝氨鑷姩鍒囪繃鍘伙紱姝ｅ湪鏀炬瓕鐨勯偅鍙颁細琚紭鍏堥€変腑銆傛壘涓嶅埌灏卞畨闈欏湴鐢ㄦ湰鏈猴紝涓嶅脊閿欍€佷笉鍗°€?/ Zero-tap auto-connect: the phone finds the machine on the same account, preferring the one currently playing.
- **鎾斁鏉″嵆閬ユ帶鍣?*锛氭墦寮€浠绘剰璁惧锛屾挱鏀炬潯鐩存帴鏄剧ず鍙︿竴鍙版鍦ㄦ斁鐨勯偅棣栵紙灏侀潰/姝屽悕/姝屾墜 + 杩涘害瀹炴椂杩介殢锛夈€備腑閿?*鐭寜锛濋仴鎺у闈?*鎾斁/鏆傚仠锛屼笂涓€棣?涓嬩竴棣栥€佹嫋杩涘害銆佹嫋闊抽噺鍏ㄩ儴浣滅敤鍦?*鍦ㄦ斁鐨勯偅鍙?*涓娿€?/ The player bar mirrors the other device and becomes its remote.
- **鎵嬪娍涓叉祦锛堟墜鏈猴級**锛氭妸鎾斁鏉?*寰€涓婃嫋**鈥斺€旀潯瀛愮缉鎴愪竴棰楀皬鍥㈣窡鎵嬨€佹暣灞忚儗鏅硦鎺夈€佽澶囧彉鎴愰〉闈腑澶殑**鐞冮樀**锛堝湪鏀剧殑閭ｅ彴鏄矇鍦堢悆 + 杩滅闊抽噺鏉★級锛涙墜鎸囦涪鍒板摢棰楃悆灏变覆鍒板摢鍙般€?*寰€涓嬫媺**锛濆洖鍒版湰鏈烘挱鏀俱€傝澶囦笉鍦ㄥ垪琛ㄩ噷灏卞彇娑堬紝鏉″瓙褰掍綅銆?/ Drag the bar up to grab a device out of the orb field; drag down to bring playback home.
- **妗岄潰绔?*锛氭挱鏀炬潯涓婄殑**璁惧鍥炬爣**鎵撳紑璁惧鍒楄〃锛堢偣涓€琛屽嵆鍒囨崲锛夛紱闀挎寜鍦ㄦ闈笉缁戙€?/ Desktop keeps an explicit device list.
- **涓叉祦鎬佺偣姝岋紳瀵归潰鎹㈡瓕**锛氭墜鏈哄綋閬ユ帶鏃剁偣姝岋紙鍚?*鏈敹钘忕殑璇曞惉**銆佷富椤垫帹鑽愩€佹渶杩戞挱鏀撅級锛屽０闊冲湪鐢佃剳閭ｈ竟鍝嶏紝鎵嬫満鑷繁涓嶅嚭澹扳€斺€斾笉浼氫袱澶翠竴璧锋斁銆?/ Tapping a song while mirroring hands the queue to the active device.
- **璇︽儏椤?姝岃瘝椤佃窡鐫€杩滅璧?*锛氶暅鍍忔€佽繘姝屾洸璇︽儏椤电湅鍒扮殑鏄?*杩滅姝ｅ湪鏀剧殑閭ｉ**锛堟瓕璇嶃€佽繘搴︺€佹挱鏀鹃敭銆佷笂涓嬫洸鍏ㄩ儴閬ユ帶瀵归潰锛夛紝涓嶅啀鏄┖鐧芥垨涓婁竴棣栥€?/ Song detail follows the remote track.
- **绮夎壊鍏夋檿 = 涓叉祦鏍囪瘑**锛氶暅鍍忔€佹挱鏀炬潯璧颁竴鍦堟部杈规父璧扮殑绮夎壊鍏夌偣锛涙瓕鎵嬩綅鍥炲綊**姝屾墜鍚?*锛堣澶囧悕鍙斁鍦?hover 閲岋級锛岀偣姝屾墜锛濊烦杩滅閭ｉ鐨?UP 涓婚〉銆?/ A pink rim-light marks mirror mode; the artist slot shows the artist again.
- **涓叉祦闆舵彁绀?*锛氬垏鎹㈣澶囩殑鎴愬姛涓庤繘搴?*鍏ㄩ儴涓嶅脊鑳跺泭**鈥斺€旂粨鏋滃彧鐢辨挱鏀炬潯锛堥暅鍍?+ 绮夊厜锛変綋鐜帮紱鍙湁澶辫触鎵嶅嚭澹帮紙璁惧鏈搷搴?/ 鎷夸笉鍒伴槦鍒?/ 鎺ョ澶辫触 / 娴忚鍣ㄦ嫤浜嗚嚜鍔ㄦ挱鏀撅級銆?/ No toasts for successful streaming actions.

### 鍏跺畠 / Other

- 鎵嬫満搴曢儴瀵艰埅鐨勩€岃澶囥€嶆暣椤靛凡鍒犻櫎锛圱ab锛? + 鎼滅储鍦嗛挳锛夛紝璺ㄧ鍏ュ彛鍏ㄩ儴鏀惰繘鎾斁鏉℃墜鍔?鍥炬爣锛涙挱鏀炬潯涓庡簳鏍忎弗鏍肩瓑闀裤€?
- 鎵嬫満绔瓕鏇茶鎯呴〉鐨勬瓕鎵嬬偣鍑诲垽瀹氳寖鍥存敹鍥炲埌**鏂囧瓧鏈韩**锛?90px 涓嬬害 97px锛夛紝涓嶅啀鏁磋鍙偣銆?
- 淇帀銆屽湪閫旀棫蹇収鎶婂垰鎺ョ鐨勮澶囨墦鍥炴殏鍋溿€嶏紙鐐逛簡涓叉祦鍗翠笉鍑哄０锛変笌銆屼覆娴佸洖鏉ュ悗鍐嶇偣鍙︿竴棣栵紳涓ら涓€璧锋斁銆嶃€?
- Android 渚у唴宓屽悗绔慨鎺?pydantic v1 涓嶅吋瀹癸紙v1.3.0 鐨?CI 閲?android job 鎸傚湪杩欓噷锛夈€?

> 宸茬煡闂锛堝凡璁板綍銆佹湰鏈熶笉淇級锛歅C 鎾斁鏉℃瓕鍚?鈮?5 瀛楃鏃朵袱渚х（鐮傞伄缃╀粛浼氬悆鎺夐灏撅紙鍙拌处 #28锛夈€?

### 瀹夎 / Installers

- macOS: `BiliMusic-2.0.0-mac-arm64.dmg` / `BiliMusic-2.0.0-mac-x64.dmg`
- Windows: `BiliMusic-2.0.0-win-x64.exe`
- Android: `BiliMusic-2.0.0-android.apk` (arm64-v8a / x86_64)
- `SHA256SUMS.txt` for verification

> 鏁版嵁鐩綍娌跨敤鏃х増鏈紱璺ㄧ浼氳瘽涓鸿繘绋嬪唴鐘舵€侊紝鍚庣閲嶅惎鍗抽噸寤猴紙瀹㈡埛绔細鑷姩閲嶆柊娉ㄥ唽璁惧锛夈€傝嚜鍔ㄨ繛鎺ヨ姹備袱绔湪**鍚屼竴灞€鍩熺綉**涓旂櫥褰?*鍚屼竴涓?B 绔欒处鍙?*銆?/ Data directories are reused. Sessions live in memory and rebuild themselves after a restart.


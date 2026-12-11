<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="app/web/static/icon-512-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="app/web/static/icon-512.png">
    <img src="app/web/static/icon-512.png" width="108" alt="BiliMusic">
  </picture>
</p>
<h1 align="center">BiliMusic</h1>
<p align="center">把 B 站里的音乐，放进自己的播放器。</p>
<p align="center"><strong>简体中文</strong> · <a href="README.en.md">English</a></p>
<p align="center"><code>v2.7.0</code> · macOS · Windows · Android · FastAPI + Tauri 2 + Chaquopy</p>

BiliMusic 是基于 Bilibili 的跨端个人音乐播放器：搜索、发现、多歌单同步、下一首插队、队列拖拽、听歌回顾与局域网跨端串流，全部收进一套云母雾面界面里。后端使用 FastAPI + SQLite，界面服务端渲染，无需前端构建。

<p align="center">
  <img src="docs/shots/desktop-home-dark.png" width="840" alt="BiliMusic 桌面端深色云母雾面主页">
</p>

---

## 界面一览

<p align="center">
  <img src="docs/shots/desktop-home-light.png" width="840" alt="BiliMusic 桌面端浅色云母雾面主页">
</p>

<p align="center">
  <img src="docs/shots/mobile-home.png" width="200" alt="手机端云母雾面主页与三球底栏">
  <img src="docs/shots/mobile-player.png" width="200" alt="手机端全屏播放页与封面虚化底图">
  <img src="docs/shots/mobile-queue.png" width="200" alt="手机端播放队列与模式胶囊">
  <img src="docs/shots/mobile-recap.png" width="200" alt="手机端听歌回顾与热力图">
</p>

---

## 核心能力

### 1. 云母雾面双端界面

- **深浅双色自适应**：深色石墨与纯净浅白两套云母雾面主题，搭配随系统主题自动切换的深浅色双套图标，覆盖浏览器标签页、PWA 与 Android 启动器。
- **桌面端极简侧栏**：保留「首页 / UP 主 / 回顾 / 全部歌曲 / 我的歌单」主干路径，侧栏支持拖拽调宽，底部悬浮播放条居中收窄。
- **手机端三球底栏与三段式搜索**：底部保留「主页 / 资料库 / 回顾」三枚 Tab 与独立搜索圆钮；滑动时导航丝滑收束为紧凑圆球，搜索退出时通过连续 rAF 动效收缩回右下角。
- **Android 原生硬件加速开屏**：冷启动直接渲染原生 `SplashView` 图标与波纹动画，WebView 首帧就绪后平滑淡出，告别冷启动白屏。

### 2. 播放、下一首插队与队列编排

<p align="center">
  <img src="docs/shots/desktop-queue-playnext.png" width="840" alt="桌面端资料库、下一首播放与右侧播放队列抽屉">
</p>

- **下一首播放（`+`）**：主页、每日精选、专辑、搜索结果、歌单、UP 主主页与回顾页的每首歌曲均提供 `+` 按钮，点击直接插队到当前曲目下一首；空队列状态下点 `+` 仅插入队列首位，不触发幽灵起播。
- **长按拖动调整队列顺序**：无论手机端播放列表还是桌面端右侧队列抽屉，均支持长按拖拽自由重排顺序（含顺序、随机与试听电台队列）。
- **漫游电台（`∞`）**：开启后在队列见底时以当前曲目为种子，从 B 站相关推荐自动续播，不断档。
- **高音质与不中断体验**：支持 Hi-Res / 杜比 / 192K / 132K / 64K 显式选档、提前 7 秒 Gapless 预加载、跨设备 `-16dB` 响度均衡、500MB 听歌轻缓存（断网或弱网可回放已听部分）、多 P 精准路由、时间轴滚动歌词与断点记忆续播。

### 3. 局域网跨端串流

<p align="center">
  <img src="docs/shots/mobile-streaming-orbs.png" width="260" alt="手机端纯净光球串流舞台">
</p>

同一局域网下的手机与电脑登录同一 B 站账号即可共享播放会话：

- **三态手势状态机（`idle → discovering → active`）**：Android 端默认保持本机独立播放，不受电脑 TUN 模式 VPN 干扰；需要串流时才通过手势主动开启。
- **纯净光球舞台**：手机端长按播放条或向上拖动，进入零卡片、零干扰文案的悬浮设备球阵，松手落在目标设备上即刻切换；向下轻滑播放条立即回到本机并释放双端串流。
- **桌面端设备列表**：点击播放条上的设备图标即可展开当前在线设备与实时音量，点选即切。
- **全量遥控与粉光标识**：镜像态播放条沿边游走粉色光晕，点击任意切歌、拖进度、调音量、打开歌词与队列均作用于正在出声的远端设备。

| 想做的事 | 操作 |
| --- | --- |
| 手机 → 电脑 | 手机上长按或上拖播放条，松手落在电脑球上；或在桌面端设备列表点选「在此设备播放」。 |
| 从电脑拿回手机 | 手机把播放条向下轻滑，回到本机播放。 |
| 电脑 → 手机 | 电脑端打开播放条设备列表，点击对应手机即可串流过去。 |
| 遥控正在放歌的一台 | 任意设备上直接操作播放键、上下曲、进度条或音量滑块。 |

**前提与边界**：
- 跨端串流需要两端处于**同一局域网**（无 AP 隔离）、登录**同一 B 站账号**，且电脑端正在运行；若设置了 `BM_API_TOKEN`，两端需保持一致。
- 跨公网使用可通过 Tailscale 等组网工具按局域网方式连接。

### 4. 多歌单双向同步与专辑管理

- **多歌单 ⇆ B 站 `bilimusic-*` 收藏夹**：基于多对多关联，同一首歌可同时加入多个本地歌单并与 B 站公开收藏夹双向同步，支持一键生成分享链接。
- **专辑识别与逐分 P 挑歌**：多 P 合集自动呈现叠层封套与 `专辑` 磨砂角标，支持逐分 P 试听与收藏。

### 5. 回顾 · 本地听歌报告

<p align="center">
  <img src="docs/shots/desktop-recap.png" width="840" alt="桌面端回顾页：累计收听、粉色热力图、风格与关键词统计">
</p>

- 完全基于本机播放流水的无算法回顾页：累计收听时长、一年期 5 阶粉色 GitHub 风格活跃度热力图、最喜欢的风格占比、每月听歌关键词、最喜欢的 UP 主与历史榜单。

---

## 快速开始

### 安装独立客户端（推荐）

前往 [GitHub Releases](https://github.com/LQ-1123/bilibilimusic/releases) 下载对应平台安装包（内置 Python 后端，无需手动启动服务）：

| 系统 | 安装包 | 说明 |
| --- | --- | --- |
| macOS 14+ Apple Silicon | `*-mac-arm64.dmg` | Tauri 2 + 系统 WebView |
| macOS 14+ Intel | `*-mac-x64.dmg` | Tauri 2 + 系统 WebView |
| Windows 64 位 | `*-win-x64.exe` | Tauri 2 + WebView2 离线支持 |
| Android 8+ (ARM64 / x86_64) | `*-android.apk` | 原生 WebView + Chaquopy + 后台播放保活 |

桌面端安装包暂未做商业签名或公证，首次运行可能弹出系统安全提示；Android 使用项目固定签名。所有平台均需联网访问 B 站。详细构建说明见 [打包说明](docs/packaging.md)。

### 从源码启动

推荐 Python 3.11+（开发验证使用 3.13 / 3.14），需可访问 Bilibili API 与音频 CDN：

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
source .venv/bin/activate
pip install -r requirements.txt
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

浏览器打开 **http://127.0.0.1:8000**，扫码登录 B 站即可使用。

如需同一局域网手机访问或体验跨端串流，监听 `0.0.0.0:8000` 启动：

```bash
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

手机浏览器访问 `http://电脑局域网IP:8000`，或直接使用 Android App 在同一 Wi-Fi 下自动发现连接。

---

## 配置与数据

| 环境变量 | 默认值 | 用途 |
| --- | --- | --- |
| `BM_DATA_DIR` | 项目下 `data/` | 数据库、账号凭据与听歌缓存目录 |
| `BM_API_TOKEN` | 空 | `/api/*` 可选 Bearer Token 鉴权（媒体流支持 `?token=`） |
| `BM_ALLOW_ORIGINS` | `*` | CORS 允许来源，逗号分隔 |
| `BM_HOST` / `BM_PORT` | `0.0.0.0` / `8000` | `python -m app.main` 启动时的监听地址与发现端口 |

- 备份时请保留 `data/` 目录，切勿将数据库或登录 Cookie 提交到版本库。
- 最近听过的歌曲会自动写入 `data/audio-cache/` 轻缓存（上限 500MB，超出自动淘汰最久未听曲目，可在头像菜单一键清空）。

---

## 开发与测试

技术栈：Python · FastAPI · SQLite / SQLModel · httpx · Jinja2 · htmx · 原生 JavaScript · Tauri 2 · Android (Chaquopy)。

```text
app/
  api/          REST / SSE 接口、音频流代理与局域网发现
  bili/         B 站客户端、WBI 签名与分享链接解析
  db/           SQLite / SQLModel 数据模型
  services/     账号、导入、同步、电台推荐、歌词、统计与跨端会话
  web/          页面路由、Jinja2 模板、CSS 与原生 JS
android/        Android 原生壳、SplashView 与后台播放保活服务
desktop/        Tauri 2 桌面端壳
tests/          Python 与 Node.js 回归测试
docs/shots/     界面实机截图
```

运行全部回归测试：

```bash
python -m pytest -q
node --test tests/test_*.js
```

服务启动后可访问 **http://127.0.0.1:8000/docs** 查看交互式 API 文档。

---

## 常见问题

- **手机没有自动连上电脑？** 确认同一 Wi-Fi（无 AP 隔离）、电脑端后端监听 `8000` 端口、两端已登录同一 B 站账号且 `BM_API_TOKEN` 配置一致。
- **视频在 B 站能播，这里提示失效？** 先确认后端运行正常及网络连接可用，部分版权/地区受限或 CDN 临时波动会导致取流失败。
- **部分歌曲没有歌词？** 歌词按内置源与 B 站字幕匹配，纯音乐或无字幕视频可能暂无歌词。

## 使用说明

本项目与 Bilibili 无官方关联，仅供个人学习与使用。音视频与封面版权归各自权利人所有，请遵守平台规则与内容授权。

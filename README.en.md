<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="app/web/static/icon-512-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="app/web/static/icon-512.png">
    <img src="app/web/static/icon-512.png" width="108" alt="BiliMusic">
  </picture>
</p>
<h1 align="center">BiliMusic</h1>
<p align="center">Your personal cross-device player for music on Bilibili.</p>
<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>
<p align="center"><code>v2.7.0</code> · macOS · Windows · Android · FastAPI + Tauri 2 + Chaquopy</p>

BiliMusic is a personal cross-device music player powered by Bilibili. Search, discovery, multi-playlist sync, play-next queuing, drag-to-reorder queues, listening recap reports, and LAN cross-device streaming all live inside a clean Smoked Mica interface. Built on FastAPI + SQLite with server-rendered templates — no frontend build step required. (The in-app UI is in Simplified Chinese.)

<p align="center">
  <img src="docs/shots/desktop-home-dark.png" width="840" alt="BiliMusic desktop dark Smoked Mica home">
</p>

---

## Interface Showcase

<p align="center">
  <img src="docs/shots/desktop-home-light.png" width="840" alt="BiliMusic desktop light Smoked Mica home">
</p>

<p align="center">
  <img src="docs/shots/mobile-home.png" width="200" alt="Mobile Smoked Mica home and compact dock">
  <img src="docs/shots/mobile-player.png" width="200" alt="Mobile full-screen player with blurred artwork backdrop">
  <img src="docs/shots/mobile-queue.png" width="200" alt="Mobile play queue and mode pills">
  <img src="docs/shots/mobile-recap.png" width="200" alt="Mobile listening recap and pink heatmap">
</p>

---

## Highlights

### 1. Smoked Mica Dual-Platform UI

- **Adaptive Dark & Light Themes**: Deep Graphite dark and crisp white light Smoked Mica themes, paired with light/dark app icons that follow your OS theme across browser tabs, PWA, and the Android launcher.
- **Streamlined Desktop Sidebar**: Focused navigation (`Home / Creators / Recap / All Songs / Playlists`) with a resizable sidebar and a centered floating player bar.
- **Mobile 3-Orb Dock & 3-Stage Search**: Keeps 3 core tabs plus a dedicated search orb at the bottom; compresses smoothly into compact orbs on scroll and collapses back via continuous `requestAnimationFrame` choreography when exiting search.
- **Hardware-Accelerated Android Splash**: Native Android `SplashView` renders the brand mark and ripple animation at 120Hz on cold start and cross-fades cleanly into the first WebView frame.

### 2. Playback, Play-Next (`+`) & Queue Reordering

<p align="center">
  <img src="docs/shots/desktop-queue-playnext.png" width="840" alt="Desktop library view, play-next buttons, and right-side queue drawer">
</p>

- **Play Next (`+`) Everywhere**: Every track row across Home, Daily Picks, Albums, Search, Playlists, Creator pages, and Recap includes a `+` button to insert tracks right after the current song; tapping `+` on an empty queue inserts at index 0 without ghost playback.
- **Long-Press Drag-to-Reorder**: Reorder tracks freely by long-pressing and dragging in both the mobile queue view and the desktop queue drawer (works across sequential, shuffle, and radio queues).
- **Infinity Radio (`∞`)**: Automatically continues playback with Bilibili-related recommendations seeded from the active track when the queue finishes.
- **High-Quality & Uninterrupted Audio**: Explicit quality tiers (Hi-Res / Dolby / 192K / 132K / 64K), 7s-ahead gapless preloading, cross-device `-16dB` loudness normalization, a 500MB write-through listen cache for offline/flaky-network fallback, multi-part (`分P`) routing, synced scrolling lyrics, and persistent playback state restore.

### 3. Cross-Device LAN Streaming

<p align="center">
  <img src="docs/shots/mobile-streaming-orbs.png" width="260" alt="Mobile clean orb streaming stage">
</p>

Devices on the same LAN signed in to the same Bilibili account share a live playback session:

- **Three-State Gesture Machine (`idle → discovering → active`)**: Android stays on independent local playback by default (isolated from PC TUN-mode VPNs) and enters LAN streaming only when triggered by gesture.
- **Clean Text-Free Orb Stage**: Long-press or drag the mobile player bar upward to enter the blurred circular device-orb picker; drop onto a target device to hand off playback, or swipe down to return sound locally and release both devices.
- **Desktop Device Picker**: Click the device icon on the desktop player bar to view online devices, adjust remote volume, and switch playback in one click.
- **Full Remote Control & Pink Rim**: In mirror mode, a pink light orbits the player bar; scrubbing, play/pause, track skips, volume, lyrics, and queue edits all control the active sounding device.

| Goal | Action |
| --- | --- |
| Phone → Computer | Long-press or drag the mobile player bar up onto the computer orb, or select "Play on this device" on desktop. |
| Bring back to Phone | Swipe down on the mobile player bar to return to local playback. |
| Computer → Phone | Open the device list on desktop and click the phone entry. |
| Control active device | Use transport, seek, volume, lyrics, or queue controls on either device. |

**Requirements & Limits**:
- Requires both devices on the **same LAN** (no AP isolation), signed in to the **same Bilibili account**, with the desktop backend running (and matching `BM_API_TOKEN` if configured).
- For remote access across networks, connect both devices via a mesh VPN such as Tailscale.

### 4. Multi-Playlist Sync & Album Recognition

- **Two-Way `bilimusic-*` Folder Sync**: Many-to-many playlist membership backed by Bilibili public favorites folders, with one-click share link export.
- **Layered Album Cards & Per-Part Picking**: Multi-part videos display layered album sleeves and frosted `Album` badges, allowing individual part preview and collection.

### 5. Recap · Local Listening Report

<p align="center">
  <img src="docs/shots/desktop-recap.png" width="840" alt="Desktop Recap view with listening total, pink heatmap, genres, and keywords">
</p>

- Algorithm-free local analytics built strictly from your playback log: total listening time, a 5-level pink GitHub-style daily heatmap, favorite genres, monthly listening keywords, favorite UP creators, and all-time top tracks.

---

## Quick Start

### Standalone Installers (Recommended)

Download installers from [GitHub Releases](https://github.com/LQ-1123/bilibilimusic/releases). Each package bundles Python and the backend so no manual server setup is required:

| Platform | Installer | Notes |
| --- | --- | --- |
| macOS 14+ Apple Silicon | `*-mac-arm64.dmg` | Tauri 2 + system WebView |
| macOS 14+ Intel | `*-mac-x64.dmg` | Tauri 2 + system WebView |
| Windows 64-bit | `*-win-x64.exe` | Tauri 2 + offline WebView2 support |
| Android 8+ (ARM64 / x86_64) | `*-android.apk` | Native WebView + Chaquopy + background playback |

Desktop installers are not developer-signed or notarized and may show an OS security prompt on first launch. Android uses a persistent project signing key. Internet access to Bilibili is required on all platforms. See [packaging instructions](docs/packaging.md) for build details.

### Run from Source

Python 3.11+ is recommended (tested on 3.13 / 3.14), with network access to Bilibili APIs and audio CDNs:

```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
source .venv/bin/activate
pip install -r requirements.txt
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Open **http://127.0.0.1:8000** and sign in via Bilibili QR code.

To access from a phone on the same LAN or use cross-device streaming, bind to `0.0.0.0:8000`:

```bash
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

---

## Configuration & Data

| Environment Variable | Default | Purpose |
| --- | --- | --- |
| `BM_DATA_DIR` | `data/` | SQLite database, account credentials, and audio cache |
| `BM_API_TOKEN` | Empty | Optional Bearer token for `/api/*` (media also accepts `?token=`) |
| `BM_ALLOW_ORIGINS` | `*` | Comma-separated CORS allowed origins |
| `BM_HOST` / `BM_PORT` | `0.0.0.0` / `8000` | Listen address & discovery port when running `python -m app.main` |

- Back up `data/`, but never commit databases or login cookies.
- Played tracks are automatically cached in `data/audio-cache/` up to 500MB (LRU eviction, clearable from the avatar menu).

---

## Development & Testing

Stack: Python · FastAPI · SQLite / SQLModel · httpx · Jinja2 · htmx · Vanilla JavaScript · Tauri 2 · Android (Chaquopy).

```text
app/
  api/          REST / SSE routes, audio stream proxy, LAN discovery
  bili/         Bilibili client, WBI signing, link parser
  db/           SQLite / SQLModel schemas
  services/     Accounts, import, sync, radio, lyrics, stats, cross-device session
  web/          Routes, Jinja2 templates, CSS, vanilla JS
android/        Native Android wrapper, SplashView, background playback service
desktop/        Tauri 2 desktop shell
tests/          Python and Node.js regression suites
docs/shots/     UI screenshots
```

Run the test suites:

```bash
python -m pytest -q
node --test tests/test_*.js
```

Interactive API documentation is available at **http://127.0.0.1:8000/docs** while running.

---

## Troubleshooting

- **Phone cannot auto-connect to PC?** Verify both are on the same Wi-Fi (no AP isolation), PC backend is listening on port `8000`, both are signed in to the same Bilibili account, and `BM_API_TOKEN` matches.
- **Track plays on Bilibili but fails here?** Check backend logs and internet connectivity; regional locks, deleted videos, or temporary CDN hiccups can block streaming.
- **Missing lyrics?** Lyrics come from built-in sources and Bilibili subtitles; instrumental or unsubtitled uploads may not have lyrics.

## Disclaimer

This project is not affiliated with Bilibili and is intended for personal study and use only. All audio, video, and artwork rights belong to their respective owners.

/* #23 Phase 1：跨端播放会话（只读展示 + 打开即续播）
 *
 * 服务端（app/services/session_bus.py）维护一份按账号隔离的权威会话快照：谁在放、
 * 放到哪、队列是什么。本文件负责：
 *   - 设备注册（localStorage.bmDeviceId，同浏览器多标签算一台）；
 *   - 上报本机状态（切歌/播放暂停/每 5 秒心跳/切回前台）；
 *   - 「设备」页（#view-devices）实时渲染：各设备在放什么、遥控在放的设备、
 *     把播放串流到本机（#26：设备 UI 已从播放队列面板迁到独立页）；
 *   - Android 端展示局域网内可连接的电脑后端（扫描/连接/断开）。
 */
(function () {
  "use strict";

  var DEVICE_KEY = "bmDeviceId";
  var STREAM_KEY = "bmStreamEnabled";
  var HEARTBEAT_MS = 5000;
  var HANDOFF_FADE_MS = 350;   // #23 Phase 3：交接交叉淡入淡出时长（两端同一窗口，中间不留静音缝）
  var $ = function (id) { return document.getElementById(id); };

  /** 音量线性淡入/淡出，返回 Promise（交叉淡入用；比 WebAudio 简单，够用且不影响既有的本地交叉淡入）。 */
  function fade(media, to, ms) {
    return new Promise(function (resolve) {
      if (!media || typeof media.volume !== "number") { resolve(); return; }
      var from = media.volume, steps = Math.max(4, Math.round(ms / 40)), i = 0;
      var timer = setInterval(function () {
        i += 1;
        try { media.volume = Math.max(0, Math.min(1, from + (to - from) * (i / steps))); } catch (e) {}
        if (i >= steps) {
          clearInterval(timer);
          try { media.volume = to; } catch (e) {}
          resolve();
        }
      }, Math.max(16, Math.round(ms / steps)));
    });
  }

  function uuid() {
    try {
      if (window.crypto && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, "").slice(0, 24);
    } catch (e) {}
    return "d" + Math.random().toString(36).slice(2, 12) + Date.now().toString(36).slice(-6);
  }
  function deviceId() {
    var v = null;
    try { v = localStorage.getItem(DEVICE_KEY); } catch (e) {}
    if (!v || !/^[A-Za-z0-9_-]{6,64}$/.test(v)) {
      v = uuid();
      try { localStorage.setItem(DEVICE_KEY, v); } catch (e) {}
    }
    return v;
  }
  function deviceKind() {
    if (window.BiliMusicNative) return "android";           // Android 壳（含 Chaquopy 后端）
    if (window.__TAURI__ || window.__TAURI_INTERNALS__) return "tauri";
    return "browser";
  }
  function deviceName() {
    var ua = navigator.userAgent || "";
    if (/Android/i.test(ua)) return "Android";
    if (/iPhone/i.test(ua)) return "iPhone";
    if (/iPad/i.test(ua)) return "iPad";
    if (/Mac OS X|Macintosh/i.test(ua)) return "Mac";
    if (/Windows/i.test(ua)) return "Windows";
    if (/Linux/i.test(ua)) return "Linux";
    return "浏览器";
  }

  var MID = document.body.dataset.mid || "";
  var ME = deviceId();
  var NAME = deviceName();
  var KIND = deviceKind();
  var NATIVE = window.BiliMusicNative || null;   // Android 原生桥（#26 局域网发现只有手机端有）
  var REMOTE_BACKEND = false;
  // 串流状态机（三态）：
  //   'idle'       — 默认，各设备各自独立播放，不参与跨端会话
  //   'discovering'— 长按播放条进入预览态，扫描设备但不上报会话（取消→idle，拖到设备→active）
  //   'active'     — 串流会话激活（本机可能是发送端、控制器或接收端）
  // 唯两个手势可切换：长按拖到设备 → active；下拉播放条 → idle。
  var STREAM = 'idle';
  var sessionBase = "";     // Android 跨端串流对端地址（仅会话信令走电脑端，WebView 页面与音频始终在本机）
  var peerName = "";
  var remoteEs = null;      // 连接对端后端时的独立 SSE（EventSource）
  var snapshot = null;      // 最近一次快照 {session, devices}
  var lastReport = "";      // 上次上报指纹（去重）
  var lastReportAt = 0;
  var wasActive = false;    // 上一次快照里本机是否 active（判断「被接管」）
  var pending = null;       // 进行中的移交 {queue,index,position,startedAt,live}
  var liveTransferAt = 0;   // 收到发送端「现报进度」的时刻
  var needGesture = false;  // 需要用户点一下才能出声（自动播放被拦 / canplay 失败）
  var yielding = false;     // 正在把播放让给别的设备（淡出期间不能再说自己在播）
  var claimFrom = 0;        // 本机这次接管的起点（快照不带版本号时的兜底宽限窗用）
  var claimRev = 0;         // 接管成功时会话的 revision：比它更旧的快照都是「接管之前生成的」
  var CLAIM_GRACE_MS = 8000; // 兜底宽限窗：接管（含预加载）期间的旧快照一律作废

  function apiUrl(path) {
    return (sessionBase || "") + path;
  }

  function isStreamEnabled() {
    return STREAM === 'active';
  }

  function closeRemoteEs() {
    if (remoteEs) {
      try { remoteEs.close(); } catch (e) {}
      remoteEs = null;
    }
  }

  function connectRemoteEs() {
    if (!sessionBase || !isStreamEnabled() || typeof EventSource === "undefined") return;
    if (remoteEs) return;
    try {
      var es = new EventSource(apiUrl("/api/events"));
      es.addEventListener("sessionChanged", function (e) {
        try { applySnapshot(JSON.parse(e.data || "{}")); } catch (err) {}
      });
      es.addEventListener("sessionCommand", function (e) {
        try { handleSessionCommand(JSON.parse(e.data || "{}")); } catch (err) {}
      });
      es.addEventListener("transferRequest", function (e) {
        try { if (isStreamEnabled()) onTransferRequest(JSON.parse(e.data || "{}")); } catch (err) {}
      });
      es.addEventListener("transferIn", function (e) {
        try {
          var d = JSON.parse(e.data || "{}");
          if (d && d.toDeviceId === ME) {
            activateStreaming();
            onTransferIn(d);
          } else if (isStreamEnabled()) {
            onTransferIn(d);
          }
        } catch (err) {}
      });
      es.addEventListener("transferPosition", function (e) {
        try { handleTransferPosition(JSON.parse(e.data || "{}")); } catch (err) {}
      });
      remoteEs = es;
    } catch (e) {}
  }

  function connectPeer(url, name) {
    var nextUrl = String(url || "").replace(/\/+$/, "");
    if (!nextUrl || STREAM === 'idle') {
      disconnectPeer();
      return;
    }
    var changed = sessionBase !== nextUrl;
    sessionBase = nextUrl;
    peerName = name || peerName || "";
    if (changed) closeRemoteEs();
    if (isStreamEnabled()) connectRemoteEs();
    hello().then(function () { if (isStreamEnabled()) report(true); });
    if (pickOpen()) renderPick();
  }

  function disconnectPeer() {
    closeRemoteEs();
    sessionBase = "";
    peerName = "";
    snapshot = null;
    wasActive = false;
    needGesture = false;
    pending = null;
    if (window.BiliBarMirror) BiliBarMirror.off();
    if (pickOpen()) renderPick();
  }

  window.__bmStreamPeer = function (info) {
    var url = info && info.url ? String(info.url) : "";
    var name = info && info.name ? String(info.name) : "";
    if (url && STREAM !== 'idle') connectPeer(url, name);
    else if (!url) disconnectPeer();
  };

  /** 串流激活的本地效果（进入 'active' 态）。 */
  function activateStreaming() {
    STREAM = 'active';
    if (NATIVE) {
      if (NATIVE.setLanStreamingEnabled) {
        try { NATIVE.setLanStreamingEnabled(true); } catch (e) {}
      }
      if (sessionBase) connectRemoteEs();
      else if (NATIVE.discoverPeer) {
        try { NATIVE.discoverPeer(MID); } catch (e) {}
      }
    }
    if (pickOpen()) renderPick();
  }

  /** 长按进入预览态（'discovering'）：只扫描不上报。已激活串流时保持 active 只补扫描。 */
  function beginDiscovery() {
    if (STREAM === 'discovering') return;
    if (STREAM === 'idle') STREAM = 'discovering';
    if (NATIVE) {
      if (sessionBase) hello();
      else if (NATIVE.discoverPeer) {
        try { NATIVE.discoverPeer(MID); } catch (e) {}
      }
    } else {
      hello();
    }
    if (pickOpen()) renderPick();
  }

  /** 关浮层时若仍在预览态（没拖到设备），退回 idle 并停扫描。 */
  function stopDiscoveryIfIdle() {
    if (STREAM !== 'discovering') return;
    STREAM = 'idle';
    if (NATIVE) {
      if (NATIVE.stopStreaming) {
        try { NATIVE.stopStreaming(); } catch (e) {}
      }
      disconnectPeer();
    }
  }

  /** 释放串流（→ 'idle'）：不再上报会话，对端从此完全独立播放。 */
  function releaseStreamingLocal() {
    STREAM = 'idle';
    wasActive = false;
    needGesture = false;
    pending = null;
    lastReport = "";
    if (NATIVE) {
      if (NATIVE.stopStreaming) {
        try { NATIVE.stopStreaming(); } catch (e) {}
      } else if (NATIVE.setLanStreamingEnabled) {
        try { NATIVE.setLanStreamingEnabled(false); } catch (e) {}
      }
      disconnectPeer();
    } else {
      snapshot = snapshot ? { session: null, transfer: null, devices: snapshot.devices || [] } : null;
      if (window.BiliBarMirror) BiliBarMirror.off();
      if (pickOpen()) renderPick();
    }
  }

  function enableStreaming() {
    activateStreaming();
    hello().then(function () { report(true); });
  }

  function disableStreaming() {
    releaseStreamingLocal();
    closePick();
  }
  function post(path, body) {
    return fetch(apiUrl(path), {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}), cache: "no-store",
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (r.ok) return d;
        return { __err: r.status, detail: (d && d.detail) || "" };
      });
    });
  }

  // ---------- 本机状态 ----------

  function localState() {
    var P = window.BiliPlayer;
    if (!P) return null;
    // #29 第二轮：试听（未收藏的推荐/最近播放）也当成一套队列上报，否则「未收藏的歌」在别台设备上
    // 看不到、也接不走（用户实测：串流态点推荐歌本机自己响、电脑那边毫无反应）。
    var trial = P.trialState ? P.trialState() : null;
    var song = trial ? trial.items[trial.index] : (P.currentSong ? P.currentSong() : null);
    if (!song) return null;
    var media = P.activeMedia ? P.activeMedia() : null;
    var pos = trial ? null : (P.position ? P.position() : null);
    var q = trial ? trial.items : (P.queue ? P.queue() : []);
    return {
      deviceId: ME, name: NAME, kind: KIND,
      playing: yielding ? false : (trial ? !!trial.playing : !!(P.isPlaying && P.isPlaying())),
      position: trial ? Math.max(0, Number(trial.position) || 0)
                      : (media && isFinite(media.currentTime) ? Math.max(0, media.currentTime) : 0),
      volume: P.getVolume ? Math.round(P.getVolume() * 100) : 100,
      index: trial ? trial.index : (pos && pos.index ? pos.index - 1 : 0),
      queue: q,
      repeat: (function () { var v = localStorage.getItem("bmLoop"); return (v === "all" || v === "one") ? v : "off"; })(),
      shuffle: localStorage.getItem("bmShuffle") === "1",
    };
  }

  function report(force) {
    if (!isStreamEnabled()) return Promise.resolve(null);
    if (NATIVE && !sessionBase) return Promise.resolve(null);
    var state = localState();
    if (!state) return Promise.resolve(null);
    var fp = JSON.stringify([state.playing, state.index, state.queue.length,
      state.queue[state.index] ? state.queue[state.index].bvid : "", Math.round(state.position), state.volume]);
    var now = Date.now();
    if (!force && fp === lastReport && now - lastReportAt < HEARTBEAT_MS) return Promise.resolve(null);
    lastReport = fp;
    lastReportAt = now;
    return fetch(apiUrl("/api/session"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state),
      cache: "no-store",
    })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (data && data.preemptedDeviceId) {
          // 本机把别台设备挤下去了：对端会收到 sessionChanged 提示一次
        }
        if (data && data.session) applySnapshot({ session: data.session, devices: snapshot ? snapshot.devices : [] });
        return data;
      })
      .catch(function () { return null; });
  }

  // ---------- 远端快照 ----------

  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + ":" + (s < 10 ? "0" + s : s);
  }

  function livePosition(session) {
    if (!session) return 0;
    var pos = Number(session.position) || 0;
    if (session.playing && session.updatedAgo != null) pos += Number(session.updatedAgo) || 0;
    return pos;
  }

  function applySnapshot(snap) {
    if (!snap) return;
    if (snap.released) {
      // 对端把音乐接走了：若本机还在播（串流接收端），直接停播；
      // 不走淡出动画——对端已经在淡入，本机停得越快过渡越自然。
      var media = window.BiliPlayer && BiliPlayer.activeMedia ? BiliPlayer.activeMedia() : null;
      if (snap.claimedBy !== ME && (wasActive || (isStreamEnabled() && media && !media.paused))) {
        try { if (media && !media.paused) { media.pause(); } } catch (e) {}
        // 音量归位（静默：用 fade 而不是 setInterval，仅在真实环境有效）
        fade(media, 1, Math.round(HANDOFF_FADE_MS * 0.4)).catch(function () {});
      }
      releaseStreamingLocal();
      if (!NATIVE) {
        snapshot = { session: null, transfer: null, devices: snap.devices || (snapshot && snapshot.devices) || [] };
      }
      if (pickOpen()) renderPick();
      return;
    }
    if (!isStreamEnabled()) {
      wasActive = false;
      needGesture = false;
      pending = null;
      snapshot = { session: null, transfer: null, devices: snap.devices || (snapshot && snapshot.devices) || [] };
      if (window.BiliBarMirror) BiliBarMirror.off();
      if (pickOpen()) renderPick();
      return;
    }
    var session = snap.session || null;
    var nowActive = !!(session && session.activeDeviceId === ME);
    if (!nowActive) {
      // 接管期间 SSE 与上报响应是两条独立通道，会送来「接管之前生成」的旧快照（active 仍指着上一台
      // 设备）。照单全收会让刚出声的设备误判「我被抢走了」→ 淡出暂停，表现为「点了串流到本设备，
      // 本机却没声音」（#27 端到端 ④ 的真凶）。判据用会话版本号：比接管时更旧的一律作废；
      // 快照不带版本号（或会话已清空）时用接管宽限窗兜底。
      var rev = session && session.revision != null ? Number(session.revision) : null;
      var stale = (rev != null && claimRev > 0) ? (rev < claimRev) : (Date.now() - claimFrom < CLAIM_GRACE_MS);
      if (stale) return;
    }
    // 本机原本在放、现在会话归别人了（被移交走 或 被抢占）→ 淡出暂停，别两头出声
    if (wasActive && !nowActive) handOverLocally(session);
    wasActive = nowActive;
    snapshot = { session: session, transfer: snap.transfer || null,
                 devices: snap.devices || (snapshot && snapshot.devices) || [] };
    syncBar();
    if (pickOpen()) renderPick();
  }

  /** 播放条：别人在放→镜像它（中键=⇢ 串流到本设备）；否则回到本机态。 */
  function syncBar() {
    if (!window.BiliBarMirror) return;
    var remote = remoteActive();
    if (remote && remote.song && remote.song.bvid) {
      BiliBarMirror.on(remote);
      BiliBarMirror.setAction(needGesture ? "resume" : "toggle");
    } else {
      // 本机已是 active（或没有会话）：接管手势态作废，中键回到普通播放/暂停
      if (!pending) needGesture = false;
      BiliBarMirror.off();
    }
  }

  /** 让出播放（点移交 / 被抢占都走这里）：#23 Phase 3 交叉淡出——接收端此时正好在淡入，
   *  两端的音量斜坡落在同一个窗口里，中间不留静音缝。 */
  function handOverLocally(session) {
    var media = window.BiliPlayer && BiliPlayer.activeMedia ? BiliPlayer.activeMedia() : null;
    if (!media || media.paused) return;
    yielding = true;   // 立刻对自己的上报口径生效：淡出期间别再声明 playing（否则会把会话抢回来）
    var back = typeof media.volume === "number" ? media.volume : 1;
    fade(media, 0, HANDOFF_FADE_MS).then(function () {
      try { media.pause(); media.volume = back; } catch (e) {}
      yielding = false;
      // 用户口径「串流我不要任何提示」（#29 第三轮）：让出播放不再弹 toast——播放条会立刻切成镜像 + 粉光，
      // 状态变化本身就是反馈。只有**失败**（对面没接、队列拿不到、自动播放被拦）才出声。
    });
  }

  function pct(session) {
    var dur = Number(session && session.song && session.song.duration) || 0;
    if (!dur) return 0;
    return Math.min(100, Math.max(0, Math.round((livePosition(session) / dur) * 100)));
  }

  /** 会话 active 在别的设备上（在放或暂停都算）→ 本机是控制器态。 */
  function remoteActive() {
    if (!isStreamEnabled()) return null;
    var s = snapshot && snapshot.session;
    if (!s || !s.activeDeviceId || s.activeDeviceId === ME) return null;
    return s;
  }

  function adopting() { return !!(window.BiliPlayer && BiliPlayer.isPlaying && BiliPlayer.isPlaying()); }

  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  var esc = escapeHtml;

  // ---------- 串流浮层（#29）：长按播放条中键弹出 → 手指滑到哪台设备，松手就串流到哪台 ----------
  // 交互定稿：
  //   手机 —— ① 中键短按＝那台设备的播放/暂停；② 长按中键＝本浮层（按住滑动跟手高亮，松手即切）；
  //          ③ 把播放条往上拖＝条子缩成一颗小团跟手、背景糊掉、松手落在哪台就串到哪台；往下拉＝回到本机播放。
  //   桌面 —— 点播放条上的设备图标打开同一份设备列表（长按在桌面不合理，不绑）。
  // 点空白或 Esc 关闭。
  var LONG_PRESS_MS = 380;  // 长按多少毫秒进入串流态
  var ARM_SLOP = 8;         // 长按等待期横向/上滑超过该阈值＝点/滑，取消长按
  var DOWN_START = 8;       // 镜像串流态下直接下滑多少像素即判定「回到本机」起手
  var DRAG_START = 8;       // 长按触发后再拖动超过该阈值＝形变为封面光球串流
  var DRAG_DOWN = 14;       // 下拉多少像素松手即「回到本机播放」
  var DOWN_FLICK_VEL = 0.30; // 轻快下 flick 速度阈值 (px/ms)
  var MOBILE = null;        // 手机布局（<=900px，与 style.css 的断点同口径）；initMobile() 里算
  var slidingDev = "";      // 滑动中高亮的设备 id（按 id 记：快照重绘会换掉行元素，重绘后要能复原）
  var volTouchAt = 0;       // 拖远端音量时别让快照重绘把滑条换掉
  var pickAnchor = null;    // 桌面列表由谁发起（设备图标）——> 浮层从它上方冒出来
  var ballMode = false;     // 手机端：纯净悬浮球阵（无文案无卡片），不是列表

  var closePickTimer = 0;
  var lastPickSig = "";
  var puckBaseTitle = "";

  function initMobile() {
    try { MOBILE = window.matchMedia("(max-width: 900px)").matches; } catch (e) { MOBILE = window.innerWidth <= 900; }
  }
  initMobile();

  function pickOpen() { var s = $("dev-pick"); return !!(s && !s.hidden && !s.classList.contains("closing")); }
  function openPick(anchor) {
    var s = $("dev-pick");
    if (!s) return;
    if (closePickTimer) { clearTimeout(closePickTimer); closePickTimer = 0; }
    s.classList.remove("closing", "no-enter");
    lastPickSig = "";
    initMobile();
    ballMode = !!MOBILE;                        // 手机＝球阵；桌面＝列表
    pickAnchor = anchor || $("btn-toggle");
    s.hidden = false;
    s.classList.toggle("balls", ballMode);
    if (!ballMode) positionPick();
    renderPick();
    beginDiscovery();
  }
  function closePick(instant) {
    var s = $("dev-pick");
    if (!s || s.hidden) return;
    if (closePickTimer) { clearTimeout(closePickTimer); closePickTimer = 0; }
    lastPickSig = "";
    clearHi();
    var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (instant || reduced) {
      s.classList.remove("closing", "blur", "no-enter");
      s.hidden = true;
      stopDiscoveryIfIdle();
      return;
    }
    if (s.classList.contains("closing")) return;
    s.classList.add("closing");
    closePickTimer = setTimeout(function () {
      closePickTimer = 0;
      s.classList.remove("closing", "blur", "no-enter");
      s.hidden = true;
      stopDiscoveryIfIdle();
    }, 190);
  }

  /** 浮层从「发起的那颗键」位置冒出来：横向锚它、纵向贴它的上沿；四周留 10px 不越出屏幕。 */
  function positionPick() {
    var s = $("dev-pick"), bar = $("player-bar"), btn = pickAnchor || $("btn-toggle");
    if (!s) return;
    var vw = window.innerWidth || document.documentElement.clientWidth || 390;
    var w = Math.min(320, Math.max(200, vw - 28));   // 与 .dp-panel 的 width 同口径
    var cx = vw / 2, bottom = 96;
    if (bar && !bar.classList.contains("hidden")) {
      bottom = Math.max(80, Math.round(window.innerHeight - bar.getBoundingClientRect().top + 10));
    }
    var b = btn ? btn.getBoundingClientRect() : null;
    if (b && b.width) {
      cx = b.left + b.width / 2;
      bottom = Math.max(80, Math.round(window.innerHeight - b.top + 8));   // 紧贴播放键上沿
    }
    var left = Math.min(Math.max(cx, w / 2 + 10), Math.max(w / 2 + 10, vw - w / 2 - 10));
    s.style.setProperty("--dp-bottom", bottom + "px");
    s.style.setProperty("--dp-left", Math.round(left) + "px");
    s.style.setProperty("--dp-origin-x", Math.round(((cx - (left - w / 2)) / w) * 100) + "%");
  }

  function isActiveDevice(d) {
    var s = snapshot && snapshot.session;
    return !!(s && s.activeDeviceId === d.id && s.song && s.song.bvid);
  }
  function devState(d) {
    var s = snapshot && snapshot.session;
    if (isActiveDevice(d)) return s.playing ? "正在播放" : "已暂停";
    if (d.playing) return "在线 · 未接管";
    if (d.online) return "空闲";
    return d.idleFor != null ? "离线 · " + Math.round(d.idleFor / 60) + " 分钟前" : "离线";
  }
  /** 排序：在放的 → 本机 → 在线 → 离线（手指往下滑的距离最短）。 */
  function devRank(d) {
    if (isActiveDevice(d)) return 0;
    if (d.id === ME) return 1;
    return d.online ? 2 : 3;
  }
  function sortedDevices() {
    return ((snapshot && snapshot.devices) || []).slice().sort(function (a, b) {
      return devRank(a) - devRank(b) || String(a.name || "").localeCompare(String(b.name || ""));
    });
  }
  function pickRow(d) {
    var me = d.id === ME;
    return '<button type="button" class="dp-row' + (me ? " me" : "") + (isActiveDevice(d) ? " cur" : "") +
      (d.online ? "" : " off") + '" data-dev="' + esc(d.id) + '">' +
      '<span class="dot' + (isActiveDevice(d) ? " on" : "") + '"></span>' +
      '<span class="nm">' + esc(d.name || d.kind || "设备") + (me ? "（本机）" : "") + "</span>" +
      '<span class="st">' + esc(devState(d)) + "</span></button>";
  }
  function deviceIconSvg(d) {
    var k = String((d && d.kind) || "").toLowerCase();
    var n = String((d && d.name) || "");
    if (k === "tauri" || /mac|windows|linux/i.test(n)) {
      return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M8 20.5h8M12 16.5v4"/></svg>';
    }
    if (/ipad|tablet/i.test(n)) {
      return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="2.5" width="14" height="19" rx="2.2"/><circle cx="12" cy="18" r=".7" fill="currentColor" stroke="none"/></svg>';
    }
    if (k === "android" || /android|iphone/i.test(n)) {
      return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M10.5 18.2h3"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4.5" width="18" height="15" rx="2.4"/><path d="M3 9h18"/><circle cx="6.2" cy="6.8" r=".7" fill="currentColor" stroke="none"/><circle cx="8.6" cy="6.8" r=".7" fill="currentColor" stroke="none"/></svg>';
  }
  /** 手机端纯净悬浮球阵：零解释文案、零卡片；本机不出现（「回到本机」是往下拉）。 */
  function ballHtml(devs) {
    if (!devs.length) {
      return '<div class="dp-empty">' +
        '<div class="dp-radar">' +
        '<span class="dp-radar-wave w1"></span><span class="dp-radar-wave w2"></span>' +
        '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18.5H4.5A2.5 2.5 0 0 1 2 16V7.5A2.5 2.5 0 0 1 4.5 5h15A2.5 2.5 0 0 1 22 7.5V16a2.5 2.5 0 0 1-2.5 2.5H18"/><path d="m12 13.5-4.2 6h8.4z" fill="currentColor" stroke="none"/></svg>' +
        "</div></div>";
    }
    return '<div class="dp-balls">' + devs.map(function (d, i) {
      var cur = isActiveDevice(d);
      return '<button type="button" class="dp-ball' + (cur ? " cur" : "") + (d.online ? "" : " off") +
        '" data-dev="' + esc(d.id) + '" style="--bi:' + i + '">' +
        '<span class="bc">' + deviceIconSvg(d) + '<span class="dp-dot"></span></span>' +
        '<span class="bn">' + esc(d.name || d.kind || "设备") + "</span></button>";
    }).join("") + "</div>";
  }
  function volHtml(remote) {
    if (!remote) return "";
    var vol = Number(remote.volume);
    return '<div class="dp-volrow"><span class="lb">' + esc(remote.activeDeviceName || "远端") +
      ' 的音量</span><input type="range" id="dp-vol" min="0" max="100" step="1" value="' +
      (isFinite(vol) ? Math.round(vol) : 100) + '" aria-label="远端音量"></div>';
  }
  function bareVolHtml(remote) {
    if (!remote) return "";
    var vol = Number(remote.volume);
    return '<div class="dp-vol-bare"><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-vol"/></svg>' +
      '<input type="range" id="dp-vol" min="0" max="100" step="1" value="' +
      (isFinite(vol) ? Math.round(vol) : 100) + '" aria-label="音量"></div>';
  }

  function renderPick() {
    var body = $("dev-body");
    if (!body || !pickOpen()) return;
    if (Date.now() - volTouchAt < 900 && $("dp-vol")) return;   // 拖远端音量中：先不重画
    var pick = $("dev-pick");
    var remote = remoteActive();
    var streamOn = isStreamEnabled();
    if (ballMode) {
      var devs = sortedDevices().filter(function (d) { return d.id !== ME; });
      var sig = "b|" + (streamOn ? 1 : 0) + "|" + devs.map(function (d) {
        return d.id + ":" + (d.name || "") + ":" + (isActiveDevice(d) ? 1 : 0) + ":" + (d.online ? 1 : 0);
      }).join(",") + "|r" + (remote ? 1 : 0) + "|s" + (sessionBase ? 1 : 0);
      if (sig === lastPickSig && body.childElementCount > 0) {
        var dv = $("dp-vol");
        if (dv && remote && isFinite(Number(remote.volume))) {
          dv.value = String(Math.round(Number(remote.volume)));
        }
        return;
      }
      if (pick) pick.classList.toggle("no-enter", lastPickSig !== "");
      lastPickSig = sig;
      var tail = bareVolHtml(remote);
      body.innerHTML = ballHtml(devs) + tail;
      restoreHi();
      bindPick(body);
      return;
    }
    var hint = $("dp-hint");
    if (hint) hint.textContent = remote ? "点一台设备切换，或回到本机结束串流" : "点一台设备开始跨端串流";
    var devices = sortedDevices();
    var title = $("dp-title");
    if (title) title.textContent = remote ? "正在 " + (remote.activeDeviceName || "另一台设备") + " 上播放" : "串流到";
    var dsig = "d|" + (streamOn ? 1 : 0) + "|" + devices.map(function (d) {
      return d.id + ":" + (d.name || "") + ":" + (isActiveDevice(d) ? 1 : 0) + ":" + (d.online ? 1 : 0) + ":" + (d.playing ? 1 : 0);
    }).join(",") + "|r" + (remote ? (remote.activeDeviceId || 1) : 0) + "|" + (autoState ? (autoState.enabled + ":" + (autoState.msg || "")) : "");
    if (dsig === lastPickSig && body.childElementCount > 0) {
      var dv2 = $("dp-vol");
      if (dv2 && remote && isFinite(Number(remote.volume))) {
        dv2.value = String(Math.round(Number(remote.volume)));
      }
      return;
    }
    if (pick) pick.classList.toggle("no-enter", lastPickSig !== "");
    lastPickSig = dsig;
    var html = devices.length ? devices.map(pickRow).join("")
      : '<div class="dp-status"><span class="txt">还没发现别的设备——同一账号的设备打开后会自动出现在这里。</span></div>';
    if (remote) {
      html += '<div class="dp-sep"></div>' + volHtml(remote) +
        '<div class="dp-sep"></div><div class="dp-pull-hint"><span class="dp-pull-arrow">↓</span><span class="txt">下拉播放条回到本机</span></div>';
    }
    body.innerHTML = html;
    restoreHi();          // 拖拽中重绘：把跟手高亮按设备 id 补回来
    bindPick(body);
  }

  function bindPick(body) {
    [].slice.call(body.querySelectorAll("[data-dev]")).forEach(function (row) {
      row.addEventListener("click", function () { pickTo(row.dataset.dev); });
    });
    var dv = $("dp-vol");
    if (dv) dv.addEventListener("input", function () { volTouchAt = Date.now(); setRemoteVolume(Number(dv.value)); });
  }

  /** 点/滑到某台设备：本机＝把播放拉回并释放串流，别的设备＝开启串流并把本机播放推过去。 */
  function pickTo(id) {
    if (!id) return Promise.resolve(null);
    var s = snapshot && snapshot.session;
    if (id === ME) {
      closePick();
      return pullBackAndRelease();
    }
    if (s && s.activeDeviceId === id && !needGesture && isStreamEnabled()) {
      closePick();   // #29 第三轮：丢回正在播放的那台＝静默收起（用户口径：串流时不要弹提示）
      return Promise.resolve(null);
    }
    var req = transferTo(id);
    closePick();
    return req;
  }

  /** 连续弹簧形变引擎：把 #player-bar 无重排、纯 GPU 地缩进手指下的专辑封面光球，取消则弹回原位，命中则磁吸汇入目标设备。 */
  var PuckMorph = (function () {
    var CLONE_PROPS = [
      "display", "gridTemplateColumns", "gridTemplateAreas", "gridArea",
      "alignItems", "justifyContent", "flexDirection", "flex", "minWidth",
      "gap", "padding", "width", "height", "minHeight", "boxSizing",
      "borderRadius", "backgroundColor", "color", "fontSize", "fontWeight",
      "lineHeight", "overflow", "textOverflow", "whiteSpace"
    ];
    var SVG_PROPS = ["display", "width", "height", "color", "fill", "stroke"];
    var st = {
      active: false, bar: null, host: null, pill: null, inner: null,
      orbShell: null, bezel: null, covWrap: null, covImg: null, rings: null, cap: null,
      barRect: null, barCx: 0, barCy: 0,
      covCx: 0, covCy: 0, scale0: 0.57, rad0: 17.5,
      pos: 0, vel: 0, target: 1, mode: "",
      followX: 0, followY: 0, ptrX: 0, ptrY: 0, lastPtrX: 0, tiltDeg: 0,
      targetScale: 1, hasTarget: false,
      dockStartX: 0, dockStartY: 0, dockEndX: 0, dockEndY: 0, dockStartTs: 0,
      raf: 0, lastTs: 0, startTs: 0, lastHitTs: 0, onDone: null
    };

    function reducedMotion() {
      return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    }
    function smoothstep(a, b, x) {
      var t = Math.max(0, Math.min(1, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    }
    function syncNodeStyles(src, dst, isRoot) {
      if (!src || !dst || src.nodeType !== 1) return;
      dst.removeAttribute("id");
      var cs = getComputedStyle(src);
      var tag = src.tagName ? src.tagName.toLowerCase() : "";
      if (tag === "svg") {
        for (var k = 0; k < SVG_PROPS.length; k++) dst.style[SVG_PROPS[k]] = cs[SVG_PROPS[k]];
        dst.style.visibility = "visible";
        return;
      }
      for (var i = 0; i < CLONE_PROPS.length; i++) dst.style[CLONE_PROPS[i]] = cs[CLONE_PROPS[i]];
      dst.style.visibility = (!isRoot && src.id === "player-cover") ? "hidden" : "visible";
      var sc = src.children, dc = dst.children;
      for (var j = 0; j < sc.length && j < dc.length; j++) syncNodeStyles(sc[j], dc[j], false);
    }
    function measureTargets(bar) {
      var br = bar.getBoundingClientRect();
      st.barRect = br;
      st.barCx = br.left + br.width / 2;
      st.barCy = br.top + br.height / 2;
      var barCov = $("player-cover");
      var cr = barCov ? barCov.getBoundingClientRect() : null;
      if (cr && cr.width > 4) {
        st.covCx = cr.left + cr.width / 2;
        st.covCy = cr.top + cr.height / 2;
        st.scale0 = Math.max(0.25, Math.min(1.2, cr.width / 70));
        var rad = parseFloat(getComputedStyle(barCov).borderRadius) || 10;
        st.rad0 = rad / st.scale0;
      } else {
        st.covCx = br.left + Math.min(36, br.width * 0.14);
        st.covCy = st.barCy;
        st.scale0 = 0.57;
        st.rad0 = 17.5;
      }
      if (st.pill) {
        st.pill.style.width = br.width.toFixed(1) + "px";
        st.pill.style.height = br.height.toFixed(1) + "px";
        st.pill.style.marginLeft = (-br.width / 2).toFixed(1) + "px";
        st.pill.style.marginTop = (-br.height / 2).toFixed(1) + "px";
      }
    }
    function buildDOM(bar) {
      var host = document.createElement("div");
      host.className = "puck-morph-host";

      var pill = document.createElement("div");
      pill.className = "puck-pill-shell";
      var inner = document.createElement("div");
      inner.className = "puck-pill-inner";
      var clone = bar.cloneNode(true);
      var staleHalo = clone.querySelector(".pb-halo-layer");
      if (staleHalo) staleHalo.remove();
      syncNodeStyles(bar, clone, true);
      clone.style.position = "relative";
      clone.style.inset = "auto";
      clone.style.left = "auto";
      clone.style.right = "auto";
      clone.style.top = "auto";
      clone.style.bottom = "auto";
      clone.style.margin = "0";
      clone.style.width = "100%";
      clone.style.height = "100%";
      clone.style.background = "none";
      clone.style.backgroundColor = "transparent";
      clone.style.backdropFilter = "none";
      clone.style.webkitBackdropFilter = "none";
      clone.style.border = "none";
      clone.style.boxShadow = "none";
      clone.style.transform = "none";
      clone.style.visibility = "visible";
      clone.style.opacity = "1";
      inner.appendChild(clone);
      pill.appendChild(inner);

      var orbShell = document.createElement("div");
      orbShell.className = "puck-orb-shell";
      var bezel = document.createElement("div");
      bezel.className = "puck-orb-bezel";
      var covWrap = document.createElement("div");
      covWrap.className = "puck-cover-wrap";
      var barCov = $("player-cover");
      var covSrc = (barCov && (barCov.currentSrc || barCov.getAttribute("src"))) || "";
      var covImg = document.createElement("img");
      covImg.className = "puck-cover-img";
      covImg.alt = "";
      covImg.setAttribute("referrerpolicy", "no-referrer");
      covImg.onerror = function () { orbShell.classList.add("no-cover"); };
      if (covSrc) covImg.src = covSrc;
      else orbShell.classList.add("no-cover");
      var fallback = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      fallback.setAttribute("class", "puck-fallback");
      fallback.setAttribute("viewBox", "0 0 24 24");
      var use = document.createElementNS("http://www.w3.org/2000/svg", "use");
      use.setAttribute("href", "#i-lib-song");
      fallback.appendChild(use);
      var shine = document.createElement("span");
      shine.className = "puck-shine";
      covWrap.appendChild(covImg);
      covWrap.appendChild(fallback);
      covWrap.appendChild(shine);

      var rings = document.createElement("div");
      rings.className = "puck-rings";
      var r1 = document.createElement("span"); r1.className = "puck-ring r1";
      var r2 = document.createElement("span"); r2.className = "puck-ring r2";
      rings.appendChild(r1);
      rings.appendChild(r2);

      orbShell.appendChild(rings);
      orbShell.appendChild(bezel);
      orbShell.appendChild(covWrap);

      var cap = document.createElement("div");
      cap.className = "puck-caption";
      var titleEl = $("player-title");
      puckBaseTitle = titleEl ? titleEl.textContent : "";
      cap.textContent = puckBaseTitle;

      host.appendChild(pill);
      host.appendChild(orbShell);
      host.appendChild(cap);

      st.host = host; st.pill = pill; st.inner = inner;
      st.orbShell = orbShell; st.bezel = bezel; st.covWrap = covWrap;
      st.covImg = covImg; st.rings = rings; st.cap = cap;
    }
    function paint(p, dockFrac) {
      if (!st.host || !st.barRect) return;
      var pClamped = Math.max(0, Math.min(1, p));
      var br = st.barRect;

      // 1) 胶囊壳层（由原播放条平滑收缩消融）
      var sx = 1 + (76 / Math.max(76, br.width) - 1) * pClamped;
      var sy = 1 + (76 / Math.max(58, br.height) - 1) * pClamped;
      var px = st.barCx + (st.followX - st.barCx) * p;
      var py = st.barCy + (st.followY - st.barCy) * p;
      st.pill.style.transform = "translate3d(" + px.toFixed(1) + "px," + py.toFixed(1) + "px,0) scale(" + sx.toFixed(4) + "," + sy.toFixed(4) + ")";
      st.pill.style.opacity = (1 - smoothstep(0.38, 0.80, pClamped)).toFixed(3);
      st.inner.style.opacity = (1 - smoothstep(0.0, 0.34, pClamped)).toFixed(3);

      // 2) 专辑封面光球（由小圆角封面平滑滑行至手指并绽放成光球）
      var ox = st.covCx + (st.followX - st.covCx) * p;
      var oy = st.covCy + (st.followY - st.covCy) * p;
      var osc = st.scale0 + (st.targetScale - st.scale0) * p;
      var dockFade = 1;
      if (dockFrac > 0) {
        var ease = 1 - Math.pow(1 - dockFrac, 3);
        ox = st.dockStartX + (st.dockEndX - st.dockStartX) * ease;
        oy = st.dockStartY + (st.dockEndY - st.dockStartY) * ease;
        osc = st.targetScale * (1 - 0.66 * ease);
        dockFade = 1 - ease;
      }
      var rot = st.tiltDeg * pClamped * (1 - dockFrac);
      st.orbShell.style.transform = "translate3d(" + ox.toFixed(1) + "px," + oy.toFixed(1) + "px,0) rotate(" + rot.toFixed(2) + "deg) scale(" + osc.toFixed(4) + ")";
      st.orbShell.style.opacity = dockFade.toFixed(3);
      st.orbShell.classList.toggle("is-orb", pClamped > 0.78);

      var curRad = st.rad0 + (35 - st.rad0) * pClamped;
      st.covWrap.style.borderRadius = pClamped >= 0.995 ? "50%" : curRad.toFixed(1) + "px";
      st.bezel.style.opacity = smoothstep(0.16, 0.68, pClamped).toFixed(3);
      st.rings.style.opacity = (smoothstep(0.62, 1.0, pClamped) * dockFade).toFixed(3);

      // 3) 底部歌名/目标提示胶囊
      var capY = oy + 38 * osc + 12;
      var capSc = (0.86 + 0.14 * pClamped) * (1 - 0.14 * dockFrac);
      st.cap.style.transform = "translate3d(" + ox.toFixed(1) + "px," + capY.toFixed(1) + "px,0) translateX(-50%) scale(" + capSc.toFixed(3) + ")";
      st.cap.style.opacity = (smoothstep(0.50, 0.94, pClamped) * dockFade).toFixed(3);
    }
    function finishAnim() {
      var cb = st.onDone;
      var bar = st.bar;
      destroy(bar);
      if (cb) cb();
    }
    function tick(ts) {
      st.raf = 0;
      if (!st.active) return;
      if (!st.startTs) st.startTs = ts;
      var dtMs = st.lastTs ? Math.min(32, Math.max(1, ts - st.lastTs)) : 16;
      st.lastTs = ts;
      var dt = dtMs / 1000;

      if (st.mode === "dock") {
        if (!st.dockStartTs) st.dockStartTs = ts;
        var df = Math.min(1, (ts - st.dockStartTs) / 180);
        paint(1, df);
        if (df >= 1) { finishAnim(); return; }
        st.raf = requestAnimationFrame(tick);
        return;
      }

      var k = st.target === 1 ? 340 : 380;
      var c = st.target === 1 ? 25.5 : 31;
      var steps = Math.max(1, Math.ceil(dt / 0.004));
      var h = dt / steps;
      for (var i = 0; i < steps; i++) {
        var a = k * (st.target - st.pos) - c * st.vel;
        st.vel += a * h;
        st.pos += st.vel * h;
      }

      if (st.mode === "morph") {
        var followAlpha = 1 - Math.exp(-28 * dt);
        st.followX += (st.ptrX - st.followX) * followAlpha;
        st.followY += (st.ptrY - st.followY) * followAlpha;
      }
      st.tiltDeg *= Math.exp(-10 * dt);
      var goalScale = st.hasTarget ? 0.90 : 1.0;
      st.targetScale += (goalScale - st.targetScale) * (1 - Math.exp(-20 * dt));

      paint(st.pos, 0);

      if (st.mode === "return") {
        if ((Math.abs(st.pos) < 0.008 && Math.abs(st.vel) < 0.04) || (ts - st.startTs > 380)) {
          finishAnim();
          return;
        }
      } else {
        if (Math.abs(st.target - st.pos) < 0.004 && Math.abs(st.vel) < 0.02 &&
            Math.abs(st.ptrX - st.followX) < 0.3 && Math.abs(st.ptrY - st.followY) < 0.3 &&
            Math.abs(st.tiltDeg) < 0.1 && Math.abs(goalScale - st.targetScale) < 0.004) {
          st.pos = 1; st.vel = 0; st.followX = st.ptrX; st.followY = st.ptrY;
          st.tiltDeg = 0; st.targetScale = goalScale;
          paint(1, 0);
          return; // 跟手稳定后暂停 rAF，移动时再唤醒，省电不掉帧
        }
      }
      st.raf = requestAnimationFrame(tick);
    }
    function ensureTick() {
      if (st.active && !st.raf && !reducedMotion()) {
        st.lastTs = 0;
        st.raf = requestAnimationFrame(tick);
      }
    }
    function destroy(bar) {
      if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
      var b = bar || st.bar;
      var hadDrag = !!(b && b.classList.contains("dragging"));
      if (hadDrag) {
        b.style.transition = "none";
        b.classList.remove("dragging", "has-target", "docking", "stream-armed");
      } else if (b) {
        b.classList.remove("has-target", "docking", "stream-armed");
      }
      if (st.host && st.host.parentNode) st.host.remove();
      if (hadDrag) {
        void b.offsetWidth;
        var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
        raf(function () { if (b) b.style.transition = ""; });
      }
      st.active = false; st.bar = null; st.host = null; st.pill = null; st.inner = null;
      st.orbShell = null; st.bezel = null; st.covWrap = null; st.covImg = null; st.rings = null; st.cap = null;
      st.mode = ""; st.onDone = null; st.hasTarget = false; st.targetScale = 1; st.tiltDeg = 0;
    }
    function start(bar, x, y) {
      destroy(bar);
      bar.style.transition = "none";
      bar.classList.remove("stream-armed");
      void bar.offsetWidth;
      buildDOM(bar);
      measureTargets(bar);
      bar.classList.add("dragging");
      bar.style.transition = "";
      document.body.appendChild(st.host);
      st.active = true; st.bar = bar; st.mode = "morph"; st.target = 1;
      st.pos = reducedMotion() ? 1 : 0; st.vel = reducedMotion() ? 0 : 0.6;
      st.followX = x; st.followY = y; st.ptrX = x; st.ptrY = y; st.lastPtrX = x;
      st.tiltDeg = 0; st.targetScale = 1; st.hasTarget = false;
      st.startTs = 0; st.lastTs = 0; st.lastHitTs = 0;
      paint(st.pos, 0);
      ensureTick();
      highlightAt(x, y);
    }
    function move(x, y) {
      if (!st.active || st.mode !== "morph") return;
      var vx = x - st.lastPtrX;
      st.lastPtrX = x;
      st.ptrX = x; st.ptrY = y;
      st.tiltDeg = st.tiltDeg * 0.7 + Math.max(-12, Math.min(12, vx * 0.9)) * 0.3;
      if (reducedMotion()) {
        st.followX = x; st.followY = y;
        paint(1, 0);
      } else {
        ensureTick();
      }
      var now = performance.now();
      if (now - st.lastHitTs >= 40) {
        st.lastHitTs = now;
        highlightAt(x, y);
      }
    }
    function setTarget(targetName) {
      var has = !!targetName;
      st.hasTarget = has;
      if (st.orbShell) st.orbShell.classList.toggle("has-target", has);
      if (st.cap) {
        st.cap.classList.toggle("has-target", has);
        st.cap.textContent = has ? targetName : (puckBaseTitle || (($("player-title") || {}).textContent || ""));
      }
      if (st.active && !reducedMotion()) ensureTick();
    }
    function releaseToBar(bar, onDone) {
      if (!st.active) { if (onDone) onDone(); return; }
      if (reducedMotion()) { destroy(bar); if (onDone) onDone(); return; }
      measureTargets(bar);
      st.mode = "return";
      st.target = 0;
      st.vel = Math.min(st.vel, -0.6);
      st.startTs = 0;
      st.onDone = onDone || null;
      ensureTick();
    }
    function dockInto(targetBall, onDone) {
      if (!st.active || !targetBall || reducedMotion()) {
        destroy(st.bar);
        if (onDone) onDone();
        return;
      }
      var bc = targetBall.querySelector(".bc") || targetBall;
      var br = bc.getBoundingClientRect();
      targetBall.classList.add("docked");
      st.mode = "dock";
      st.dockStartX = st.followX;
      st.dockStartY = st.followY;
      st.dockEndX = br.left + br.width / 2;
      st.dockEndY = br.top + br.height / 2;
      st.dockStartTs = 0;
      st.onDone = onDone || null;
      ensureTick();
    }
    return {
      start: start, move: move, setTarget: setTarget,
      releaseToBar: releaseToBar, dockInto: dockInto, destroy: destroy,
      isActive: function () { return st.active; },
      isMorphingOut: function () { return st.active && (st.mode === "return" || st.mode === "dock"); }
    };
  })();

  function syncStageHint(targetName) {
    var bar = $("player-bar");
    var has = !!targetName;
    if (bar) bar.classList.toggle("has-target", has);
    PuckMorph.setTarget(targetName);
  }
  function clearHi() {
    [].slice.call(document.querySelectorAll(".dp-row.hi, .dp-ball.hi")).forEach(function (r) { r.classList.remove("hi"); });
    slidingDev = "";
    syncStageHint("");
  }
  /** 重绘设备行后把高亮补回来（拖拽期间快照刷新不能把跟手高亮刷掉）。 */
  function restoreHi() {
    if (!slidingDev) return;
    var rows = document.querySelectorAll("#dev-body .dp-row,#dev-body .dp-ball");
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].dataset.dev === slidingDev) {
        rows[i].classList.add("hi");
        var lbl = rows[i].querySelector(".bn, .nm");
        syncStageHint(lbl ? lbl.textContent.trim() : "");
        return;
      }
    }
  }
  function highlightAt(x, y) {
    var el = document.elementFromPoint(x, y);
    var row = el && el.closest ? el.closest(".dp-row,.dp-ball") : null;
    var dev = row ? row.dataset.dev : "";
    if (dev === slidingDev) return;
    clearHi();
    if (row) {
      row.classList.add("hi");
      slidingDev = dev;
      var lbl = row.querySelector(".bn, .nm");
      syncStageHint(lbl ? lbl.textContent.trim() : "");
    }
  }

  /** 串流态下直接下滑 / 长按后下拉＝回到本机；长按后拖动＝形变为封面光球，直接上滑留给展开播放页。 */
  function bindBarDrag() {
    var bar = $("player-bar");
    if (!bar) return;
    var start = null, armedPos = null, mode = "", pid = null, lpTimer = 0, downCommitted = false;

    function clearTimer() {
      if (lpTimer) { clearTimeout(lpTimer); lpTimer = 0; }
    }
    function reset(keepMorph) {
      clearTimer();
      bar.classList.remove("want-local", "stream-armed");
      bar.style.removeProperty("--drag-down");
      if (!keepMorph) {
        PuckMorph.destroy(bar);
        var p = $("dev-pick");
        if (p) p.classList.remove("blur");
      }
      clearHi();
      if (pid != null) { try { bar.releasePointerCapture(pid); } catch (e) {} }
      pid = null; start = null; armedPos = null; mode = ""; downCommitted = false;
    }
    function enter(ev) {
      var p = $("dev-pick");
      if (p) p.classList.add("blur");
      if (!pickOpen()) openPick($("btn-toggle"));
      PuckMorph.start(bar, ev.clientX, ev.clientY);
      syncStageHint("");
      if (pid != null) { try { bar.setPointerCapture(pid); } catch (e) {} }
    }
    function follow(ev) {
      PuckMorph.move(ev.clientX, ev.clientY);
    }
    function armStreaming() {
      lpTimer = 0;
      var ly = $("lyrics-panel");
      if (!start || mode || (ly && !ly.classList.contains("hidden"))) return;
      mode = "armed";
      armedPos = { x: start.lastX, y: start.lastY };
      bar.classList.remove("bar-pressing");
      bar.classList.add("stream-armed");
      bar.dataset.dragAt = String(Date.now());
      try { if (navigator.vibrate) navigator.vibrate(14); } catch (e) {}
      beginDiscovery();
      openPick($("btn-toggle"));
      if (pid != null) { try { bar.setPointerCapture(pid); } catch (e) {} }
    }
    bar.addEventListener("contextmenu", function (ev) {
      if (!ev.target.closest("button,input")) ev.preventDefault();
    });
    bar.addEventListener("pointerdown", function (ev) {
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      if (ev.target.closest("button,input,.p-acts,.p-time,.volhost,.p-prog")) return;   // 控件自己的手势不抢
      var ly = $("lyrics-panel");
      if (ly && !ly.classList.contains("hidden")) return;
      if (PuckMorph.isActive()) PuckMorph.destroy(bar);
      clearTimer();
      var now = Date.now();
      start = { x: ev.clientX, y: ev.clientY, lastX: ev.clientX, lastY: ev.clientY, t: now, lastT: now, vy: 0 };
      armedPos = null;
      pid = ev.pointerId;
      mode = "";
      downCommitted = false;
      lpTimer = setTimeout(armStreaming, LONG_PRESS_MS);
    });
    window.addEventListener("pointermove", function (ev) {
      if (!start || ev.pointerId !== pid) return;
      var now = Date.now();
      var dt = Math.max(1, now - start.lastT);
      var instVy = (ev.clientY - start.lastY) / dt;
      start.vy = start.vy * 0.5 + instVy * 0.5;
      start.lastX = ev.clientX;
      start.lastY = ev.clientY;
      start.lastT = now;
      var isStreaming = bar.classList.contains("mirror") || !!remoteActive() || isStreamEnabled();
      if (!mode) {
        var dx0 = ev.clientX - start.x, dy0 = ev.clientY - start.y;
        if (isStreaming && dy0 >= DOWN_START && dy0 > Math.abs(dx0) * 1.1) {
          clearTimer();
          mode = "down";
          armedPos = { x: start.x, y: start.y };
          downCommitted = dy0 >= DRAG_DOWN || (dy0 >= 9 && start.vy >= DOWN_FLICK_VEL);
          bar.classList.remove("bar-pressing", "stream-armed");
          bar.classList.add("want-local");
          bar.dataset.dragAt = String(now);
          bar.style.setProperty("--drag-down", Math.min(18, Math.max(4, Math.round(dy0 * 0.55))) + "px");
          if (pid != null) { try { bar.setPointerCapture(pid); } catch (e) {} }
          return;
        }
        if (Math.hypot(dx0, dy0) >= ARM_SLOP) {
          clearTimer();
          start = null;
          pid = null;
        }
        return;
      }
      if (mode === "armed") {
        var adx = ev.clientX - armedPos.x, ady = ev.clientY - armedPos.y;
        if (Math.hypot(adx, ady) >= DRAG_START) {
          if (isStreaming && ady > 0 && ady > Math.abs(adx) * 1.05) {
            mode = "down";
            downCommitted = ady >= DRAG_DOWN || (ady >= 9 && start.vy >= DOWN_FLICK_VEL);
            closePick(true);
            bar.classList.remove("stream-armed");
            bar.classList.add("want-local");
            bar.style.setProperty("--drag-down", Math.min(18, Math.max(4, Math.round(ady * 0.55))) + "px");
          } else {
            mode = "drag";
            enter(ev);
          }
        }
        return;
      }
      if (mode === "drag") { ev.preventDefault(); follow(ev); }
      else if (mode === "down") {
        var dy = ev.clientY - armedPos.y;
        if (dy < 4) {
          downCommitted = false;
          bar.classList.remove("want-local");
          bar.style.removeProperty("--drag-down");
        } else {
          if (dy >= DRAG_DOWN || (dy >= 9 && start.vy >= DOWN_FLICK_VEL)) downCommitted = true;
          bar.classList.toggle("want-local", dy >= 6);
          bar.style.setProperty("--drag-down", Math.min(18, Math.max(4, Math.round(dy * 0.55))) + "px");
        }
      }
    });
    window.addEventListener("pointerup", function (ev) {
      if (!start || ev.pointerId !== pid) return;
      clearTimer();
      var m = mode, dev = mode === "drag" ? slidingDev : "";
      var dyEnd = armedPos ? (ev.clientY - armedPos.y) : 0;
      var shouldLocal = (m === "down") && (downCommitted || dyEnd >= DRAG_DOWN || (dyEnd >= 9 && start.vy >= DOWN_FLICK_VEL));
      if (m === "armed" || m === "drag" || m === "down") bar.dataset.dragAt = String(Date.now());
      if (m === "drag") {
        highlightAt(ev.clientX, ev.clientY);
        dev = slidingDev;
        if (dev && ballMode) {
          var targetBall = document.querySelector('#dev-body .dp-ball[data-dev="' + dev.replace(/"/g, '\\"') + '"]');
          reset(true);
          PuckMorph.dockInto(targetBall, function () {
            var p = $("dev-pick");
            if (p) p.classList.remove("blur");
            pickTo(dev);
          });
          return;
        }
        if (!dev) {
          reset(true);
          closePick();
          PuckMorph.releaseToBar(bar, function () {
            var p = $("dev-pick");
            if (p) p.classList.remove("blur");
          });
          return;
        }
      }
      reset();
      if (m === "drag") pickTo(dev);
      else if (shouldLocal) {
        try { if (navigator.vibrate) navigator.vibrate(10); } catch (e) {}
        pullBackAndRelease();          // 往下拉＝把歌拉回本机播放并关闭串流
      }
    });
    function cancelBarDrag(ev) {
      if (!start || (ev && ev.pointerId != null && ev.pointerId !== pid)) return;
      var wasDrag = mode === "drag";
      if (mode === "drag" || mode === "armed") closePick();
      if (wasDrag && PuckMorph.isActive()) {
        reset(true);
        PuckMorph.releaseToBar(bar, function () {
          var p = $("dev-pick");
          if (p) p.classList.remove("blur");
        });
        return;
      }
      reset();
    }
    window.addEventListener("pointercancel", cancelBarDrag);
    window.addEventListener("blur", cancelBarDrag);
  }

  /** 浮层打开时每秒只轻刷状态（避免无意义的 innerHTML 全量重绘导致画面重播闪烁/卡顿）。 */
  function tickPick() {
    if (!pickOpen()) return;
    var body = $("dev-body");
    if (!body || !snapshot) return;
    var devices = sortedDevices();
    var shown = ballMode ? devices.filter(function (d) { return d.id !== ME; }) : devices;
    var rows = body.querySelectorAll("[data-dev]");
    if (rows.length !== shown.length) { renderPick(); return; }
    for (var i = 0; i < rows.length; i++) {
      var dev = shown[i];
      if (!dev || rows[i].dataset.dev !== dev.id) { renderPick(); return; }
      rows[i].classList.toggle("cur", isActiveDevice(dev));
      rows[i].classList.toggle("off", !dev.online);
      var st = rows[i].querySelector(".st");
      if (st) st.textContent = devState(dev);
    }
  }

  // ---------- Android：自动发现并连接「同一账号」的电脑后端（#29，取代手动扫描 + 点连接） ----------
  // 手机内置后端与电脑后端各自独立，只有连到同一后端才会共享播放会话。这里交给原生扫局域网：
  // 命中同一 mid 的后端就自动切过去；本机正在出声时不切（避免打断）；可在浮层里关掉。

  var autoState = null;     // 原生回报 {enabled, connected, name, found, msg}
  var autoAt = 0;           // 上次触发扫描的时刻（节流）

  function autoTick(force) {
    if (!NATIVE) return;
    if (!isStreamEnabled()) return;
    if (sessionBase) return;
    var now = Date.now();
    if (!force && now - autoAt < 15000) return;
    autoAt = now;
    try {
      if (NATIVE.discoverPeer) NATIVE.discoverPeer(MID);
      else if (NATIVE.autoConnect) NATIVE.autoConnect(MID);
    } catch (e) {}
  }

  function renderLink() {
    return "";
  }

  /** 原生回报自动连接状态（MainActivity.pushAutoState）。 */
  window.__bmAutoState = function (o) { autoState = o || {}; if (pickOpen()) renderPick(); };

  /** 控制器：把命令发给当前 active 的那台设备（经服务端 SSE 转发）。 */
  function sendCommand(type, payload) {
    var s = snapshot && snapshot.session;
    if (!s || !s.activeDeviceId || s.activeDeviceId === ME) return Promise.resolve(null);
    return post("/api/session/command", {
      deviceId: ME, type: type, payload: payload || {}, revision: s.revision,
    }).then(function (res) {
      if (res && res.__err === 409) return hello();               // 版本过期：拉最新快照
      if (res && res.accepted === false && res.reason === "target-offline" && window.__toast) {
        window.__toast("设备未响应");
      }
      return res;
    });
  }

  function remoteCommand(type) { return sendCommand(type); }
  function remoteSeek(seconds) { return sendCommand("seek", { position: Math.max(0, Math.round(seconds || 0)) }); }

  /** 串流态点歌（#29 第二轮）：本机只是控制器时，点歌＝把「这套队列 + 这首」推给在放的那台设备，
   *  由它 adopt 并上报会话；本机不出声、不抢会话。返回 null＝不在串流态（调用方照常本地播）；
   *  返回 Promise<boolean>：true＝对面接了，false＝对面不可用（调用方回退本地播放）。 */
  function playOnRemote(queue, index, position) {
    if (!isStreamEnabled()) return null;
    var s = snapshot && snapshot.session;
    if (!s || !s.activeDeviceId || s.activeDeviceId === ME) return null;
    if (!s.playing) return null;                               // 对面没在播放（已暂停）：点歌在本机自己放
    if (!s.song || !s.song.bvid) return null;                 // 对面没歌：没什么可推的
    if (!queue || !queue.length) return null;
    var body = { queue: queue, index: Math.max(0, index | 0), position: Math.max(0, Number(position) || 0) };
    function attempt(retry) {
      var rev = snapshot && snapshot.session ? snapshot.session.revision : undefined;
      return post("/api/session/command", { deviceId: ME, type: "play", payload: body, revision: rev })
        .then(function (res) {
          if (res && res.accepted) return true;   // 静默：串流态点歌是常规操作，不弹提示
          if (res && res.__err === 409 && retry > 0) return hello().then(function () { return attempt(retry - 1); });
          if (res && res.reason === "target-offline") {
            window.__toast && window.__toast("在放的那台设备没响应，改在本机播放");
          }
          return false;
        });
    }
    return attempt(1);
  }

  /** 播放条中键（#29）：短按＝遥控对面播放/暂停；自动播放被拦时＝补一次手势把播放接过来。 */
  function barAction() {
    if (needGesture) return claimNow();
    return sendCommand("toggle");
  }

  // 远端音量：拖滑条会连发，250ms 合并一次（服务端不因音量改动 revision）
  var volPending = null, volTimer = 0, volLastSent = -1;
  function setRemoteVolume(v) {
    volPending = Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
    if (volTimer) return;
    flushVolume();
    volTimer = setTimeout(function () {
      volTimer = 0;
      if (volPending != null && volPending !== volLastSent) flushVolume();
    }, 250);
  }
  function flushVolume() {
    if (volPending == null) return;
    var v = volPending; volPending = null;
    if (v === volLastSent) return;
    volLastSent = v;
    sendCommand("volume", { volume: v });
  }

  /** 把在放的那台设备的声音搬到 target（拖放到别的设备＝先激活串流、登记本机曲目再移交）。 */
  function transferTo(targetId) {
    if (!targetId) return Promise.resolve(null);
    if (targetId === ME) return pullBackAndRelease();
    if (NATIVE && !sessionBase) {
      window.__toast && window.__toast("尚未发现同账号的电脑端");
      return Promise.resolve(null);
    }
    var remote = remoteActive();
    if (!remote) {
      var st = localState();
      if (!st || !st.queue || !st.queue.length) {
        window.__toast && window.__toast("当前没有可串流的歌曲");
        return Promise.resolve(null);
      }
      activateStreaming();
      needGesture = false;
      pending = null;
      return hello().then(function () {
        return report(true);
      }).then(function (rep) {
        if (rep && rep.session && rep.session.activeDeviceId && rep.session.activeDeviceId !== ME) {
          wasActive = false;
          // 对面此前恰好有活跃会话，而本机处于暂停态未能抢占：按「把本机播放推过去」走 playOnRemote 兼容
          return playOnRemote(st.queue, st.index, st.position);
        }
        wasActive = true;
        return post("/api/session/transfer", { fromDeviceId: ME, toDeviceId: targetId }).then(function (res) {
          if (res && res.__err) {
            releaseStreamingLocal();
            window.__toast && window.__toast("设备未响应，串流未开启");
            return null;
          }
          setTimeout(closePick, 400);
          return res;
        });
      });
    }
    var active = remote.activeDeviceId;
    if (active === targetId) return Promise.resolve(null);
    activateStreaming();
    needGesture = false; pending = null;   // 把播放推去别台：本机这次「点一下继续播放」作废
    return post("/api/session/transfer", { fromDeviceId: active, toDeviceId: targetId }).then(function (res) {
      if (res && res.__err) { window.__toast && window.__toast("设备未响应或没有可播会话"); return null; }
      setTimeout(closePick, 400);   // 静默成功：切换结果由播放条（镜像 + 粉光）体现
      return res;
    });
  }

  /** 串流：请对方把播放交到本机（对方现报进度 → 本机预加载 → canplay → claimed）。 */
  function startTransfer(opts) {
    opts = opts || {};
    var s = snapshot && snapshot.session;
    if (pending) return Promise.resolve(null);   // 已在接管中：静默忽略（串流不弹提示）
    needGesture = false;   // 新的一次接管请求：旧的「点一下继续播放」作废
    pending = {
      queue: null, index: 0, position: s ? livePosition(s) : 0,
      startedAt: Date.now(), live: false, releaseAfter: !!opts.releaseAfter,
    };
    return post("/api/session/transfer", {
      fromDeviceId: (s && s.activeDeviceId) || "", toDeviceId: ME,
    }).then(function (res) {
      if (res && res.__err) {
        pending = null;
        if (opts.releaseAfter) {
          return resumeHere({ releaseAfter: true });
        }
        window.__toast && window.__toast(res.__err === 409 ? "设备未响应或没有可播会话" : "发起移交失败");
      }
      return res;
    });
  }

  /** 下拉回到本机：把当前串流歌曲/进度拉回本机播放，同时通知对端停播并释放串流状态。 */
  function pullBackAndRelease() {
    var remote = remoteActive();
    if (!remote) {
      releaseStreamingLocal();
      return Promise.resolve(null);
    }
    if (needGesture && pending) {
      pending.releaseAfter = true;
      return claimNow();
    }
    return startTransfer({ releaseAfter: true });
  }

  /** 我是发送端：现场读进度现报（规则①），并**先不暂停**——等 claimed（规则②）。 */
  function onTransferRequest(d) {
    if (!d || d.toDeviceId === ME) return;
    var media = window.BiliPlayer && BiliPlayer.activeMedia ? BiliPlayer.activeMedia() : null;
    var pos = media && isFinite(media.currentTime) ? Math.max(0, media.currentTime) : 0;
    post("/api/session/position", { deviceId: ME, position: pos }).catch(function () {});
  }

  /** 我是接收端（#23 Phase 2+3）：**立刻开始预加载**（用已知进度），canplay 后把落点纠到发送端
   *  现报的精确进度 → 音量从 0 淡入并 claimed（与发送端淡出同一窗口，消除交接那不到 1 秒的缝）。 */
  function onTransferIn(d) {
    if (!d || d.toDeviceId !== ME || !window.BiliPlayer || !BiliPlayer.prepare) return;
    claimFrom = Date.now();   // 宽限窗从「开始接管」就生效：在途的旧快照不能把这次接管打断
    var releaseAfter = !!(pending && pending.releaseAfter);
    pending = pending || { startedAt: Date.now(), releaseAfter: releaseAfter };
    pending.queue = d.queue || [];
    pending.index = d.index || 0;
    pending.position = Math.max(pending.position || 0, Number(d.position) || 0);
    if (pending.preparing) return;
    pending.preparing = true;
    BiliPlayer.prepare(pending.queue, pending.index, pending.position)
      .then(function () {
        // 预加载期间现报的精确进度通常已经到了；没到就再等一会儿（最多 600ms）
        var t0 = Date.now();
        return new Promise(function (res) {
          (function poll() {
            if (!pending || pending.live || Date.now() - t0 > 600) return res();
            setTimeout(poll, 40);
          })();
        });
      })
      .then(function () {
        var media = BiliPlayer.activeMedia ? BiliPlayer.activeMedia() : null;
        var at = pending ? pending.position : 0;
        if (media && at > 1) {
          // 只在偏差明显时纠偏（缓冲区里的 seek 很快，±0.7s 以内不值得再动一次）
          try { if (Math.abs((media.currentTime || 0) - at) > 0.7) media.currentTime = at; } catch (e) {}
        }
        if (media && typeof media.volume === "number") media.volume = 0;   // 从静音起步，交给淡入
        return BiliPlayer.resume();      // 用户点按钮触发 → 算手势
      })
      .then(function () {
        var shouldRelease = Boolean(pending && pending.releaseAfter);
        return post("/api/session/claimed", {
          deviceId: ME,
          position: pending ? pending.position : 0,
          release: shouldRelease,
        }).then(function (res) { return { res: res, shouldRelease: shouldRelease }; });
      })
      .then(function (pack) {
        var res = pack && pack.res;
        var shouldRelease = pack && pack.shouldRelease;
        if (res && res.__err) {
          window.__toast && window.__toast("接管失败，请重试");
          pending = null;
          needGesture = false;
          if (shouldRelease) releaseStreamingLocal();
          return;
        }
        var media = BiliPlayer.activeMedia ? BiliPlayer.activeMedia() : null;
        // 接管成功：记下此刻的会话版本号，比它旧的快照都当作「接管之前生成的」
        claimFrom = Date.now();
        if (res && res.session && res.session.revision != null) claimRev = Number(res.session.revision);
        fade(media, 1, HANDOFF_FADE_MS);   // #23 Phase 3：交叉淡入
        pending = null;
        needGesture = false;
        if (shouldRelease || (res && res.released)) {
          releaseStreamingLocal();
        }
      })
      .catch(function () {
        // canplay 超时 / 自动播放被拦：发送端继续播，这里给一个「点一下继续」
        if (pending) pending.preparing = false;
        showResumeFallback();
      });
  }

  function showResumeFallback() {
    needGesture = true;
    syncBar();           // 播放条中键变成「点一下继续播放」（浏览器要求手势才能出声）
    renderPick();
    window.__toast && window.__toast("浏览器拦了自动播放，点一下播放键继续");
  }

  /** 用户点「点一下继续播放」：这一次点击就是手势，play 与 claimed 一起完成。 */
  function claimNow() {
    var at = pending ? pending.position : 0;
    var shouldRelease = Boolean(pending && pending.releaseAfter);
    claimFrom = Date.now();                // 补手势这条路径同理：从现在起旧快照作废
    var media = BiliPlayer.activeMedia ? BiliPlayer.activeMedia() : null;
    if (media && typeof media.volume === "number") media.volume = 0;
    return BiliPlayer.resume().then(function () {
      return post("/api/session/claimed", { deviceId: ME, position: at, release: shouldRelease });
    }).then(function (res) {
      if (res && res.__err) {
        needGesture = false; pending = null;
        if (shouldRelease) releaseStreamingLocal();
        else { syncBar(); renderPick(); }
        window.__toast && window.__toast("接管已超时，请再试一次");
        return;
      }
      needGesture = false;
      pending = null;
      claimFrom = Date.now();                // 接管成功：记下版本号（旧快照作废的判据）
      if (res && res.session && res.session.revision != null) claimRev = Number(res.session.revision);
      fade(media, 1, HANDOFF_FADE_MS);
      if (shouldRelease || (res && res.released)) {
        releaseStreamingLocal();
      } else {
        syncBar(); renderPick();
      }
    }).catch(function () { window.__toast && window.__toast("仍然无法播放，请重试"); });
  }

  /** 打开即续播：把远端队列搬到本机，从同一进度开始（点击即用户手势，不会被拦自动播放）。 */
  function resumeHere(opts) {
    opts = opts || {};
    var remote = remoteActive();
    if (!remote || !window.BiliPlayer || !BiliPlayer.adopt) {
      if (opts.releaseAfter) releaseStreamingLocal();
      return Promise.resolve(null);
    }
    return fetch(apiUrl("/api/session"), { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        var s = data && data.session;
        if (!s || !s.queue || !s.queue.length) {
          if (opts.releaseAfter) releaseStreamingLocal();
          else window.__toast && window.__toast("拿不到对方的播放队列");
          return;
        }
        var ok = BiliPlayer.adopt(s.queue, s.index || 0, livePosition(s));
        if (!ok) {
          if (opts.releaseAfter) releaseStreamingLocal();
          else window.__toast && window.__toast("接续失败，请重试");
          return;
        }
        if (opts.releaseAfter) {
          releaseStreamingLocal();
          return;
        }
        setTimeout(function () { report(true); }, 800);
      })
      .catch(function () {
        if (opts.releaseAfter) releaseStreamingLocal();
        else window.__toast && window.__toast("网络错误，接续失败");
      });
  }

  function handleSessionCommand(d) {
    if (!isStreamEnabled()) return;
    d = d || {};
    if (d.targetDeviceId !== ME) return;                 // 命令是给 active 那台设备的
    var P = window.BiliPlayer;
    if (!P) return;
    if (d.type === "toggle") P.toggle();
    else if (d.type === "play") {
      // 控制器点歌：带队列的 play＝把这套队列搬过来从这首开始放（#29 第二轮）；否则就是「继续播放」
      var pl = d.payload || {};
      if (pl.queue && pl.queue.length && P.adopt) { needGesture = false; P.adopt(pl.queue, pl.index | 0, pl.position || 0); }
      else if (!P.isPlaying()) P.toggle();
    }
    else if (d.type === "pause") { if (P.isPlaying()) P.toggle(); }
    else if (d.type === "next") P.skip(1);
    else if (d.type === "prev") P.skip(-1);
    else if (d.type === "seek") {
      var media = P.activeMedia ? P.activeMedia() : null;
      if (media && d.payload && isFinite(d.payload.position)) media.currentTime = Math.max(0, d.payload.position);
    }
    else if (d.type === "volume") {
      // #27 别的设备在调「我这台」的音量：落到播放器与音量条上
      var v = d.payload && Number(d.payload.volume);
      if (isFinite(v)) {
        var m2 = P.activeMedia ? P.activeMedia() : null;
        if (m2 && P.setVolume) P.setVolume(Math.max(0, Math.min(1, v / 100)));
        var volEl = $("vol");
        if (volEl) { volEl.value = String(v); volEl.style.setProperty("--p", v + "%"); }
      }
    }
    setTimeout(function () { report(true); }, 400);
  }

  function handleTransferPosition(d) {
    if (isStreamEnabled() && pending && d && isFinite(d.position)) {
      pending.position = d.position;
      pending.live = true;
    }
  }

  // ---------- 启动 ----------

  function hello() {
    if (NATIVE && !sessionBase) return Promise.resolve(null);
    if (NATIVE && STREAM === 'idle') return Promise.resolve(null);
    return fetch(apiUrl("/api/devices/hello"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId: ME, name: NAME, kind: KIND }),
      cache: "no-store",
    })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (snap) { applySnapshot(snap); return snap; })
      .catch(function () { return null; });
  }

  function start() {
    if (!document.body.dataset.auth || document.body.dataset.auth !== "1") return; // 未登录不参与
    if (NATIVE && NATIVE.lanStreamingEnabled) {
      try { if (NATIVE.lanStreamingEnabled()) STREAM = 'active'; } catch (e) {}
      if (isStreamEnabled() && NATIVE.streamPeerUrl) {
        try {
          var existingPeer = NATIVE.streamPeerUrl();
          if (existingPeer) connectPeer(existingPeer, NATIVE.streamPeerName ? NATIVE.streamPeerName() : "");
        } catch (e) {}
      }
    }
    if (!NATIVE) hello();
    else if (isStreamEnabled() && sessionBase) hello().then(function () { report(true); });
    var idleTick = 0;
    setInterval(function () {
      if (!isStreamEnabled()) {
        if (!NATIVE && (idleTick = (idleTick + 1) % 4) === 0) hello(); // 桌面端保持在线，等待手机长按发现
        return;
      }
      var s = localState();
      if (s && s.playing) report(false);
      // #26 设备页主界面化：空闲（未播放）也要保活在位状态，否则 30s 后其他端把本机显示成离线
      else if ((idleTick = (idleTick + 1) % 4) === 0) report(false);
    }, HEARTBEAT_MS);
    ["audio", "audio2"].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      ["play", "pause", "ended", "seeked"].forEach(function (ev) {
        el.addEventListener(ev, function () { if (isStreamEnabled()) report(true); });
      });
    });
    var titleEl = $("player-title");
    if (titleEl && window.MutationObserver) {
      new MutationObserver(function () { if (isStreamEnabled()) report(true); }).observe(titleEl, { childList: true, characterData: true, subtree: true });
    }
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && isStreamEnabled()) { hello().then(function () { report(true); }); }   // 回前台补报 + 拉最新
      else if (!document.hidden && !NATIVE) { hello(); }
    });
    window.addEventListener("beforeunload", function () { if (isStreamEnabled()) report(true); });
    // 远端变化：v3.js 把 SSE 的 sessionChanged 转成 DOM 事件（避免第二条 EventSource）
    document.addEventListener("bm:sessionChanged", function (e) {
      if (NATIVE && sessionBase) return;
      applySnapshot(e.detail || {});
    });
    document.addEventListener("bm:sessionCommand", function (e) {
      if (NATIVE && sessionBase) return;
      handleSessionCommand(e.detail || {});
    });
    document.addEventListener("bm:transferRequest", function (e) {
      if (NATIVE && sessionBase) return;
      if (isStreamEnabled()) onTransferRequest(e.detail || {});
    });
    document.addEventListener("bm:transferIn", function (e) {
      if (NATIVE && sessionBase) return;
      var d = e.detail || {};
      if (d && d.toDeviceId === ME) {
        activateStreaming();
        onTransferIn(d);
      } else if (isStreamEnabled()) {
        onTransferIn(d);
      }
    });
    document.addEventListener("bm:transferPosition", function (e) {
      if (NATIVE && sessionBase) return;
      handleTransferPosition(e.detail || {});
    });
    // #29：手机＝把播放条往上拖（缩成球、球阵选设备）／往下拉（回到本机）；中键就是普通播放/暂停。
    //      桌面＝播放条上的设备图标打开设备列表。
    bindBarDrag();
    var pick = $("dev-pick");
    if (pick) pick.addEventListener("click", function (ev) {
      if (ev.target.closest("[data-dp-close]")) { closePick(); return; }
      if (ballMode && !ev.target.closest(".dp-ball, .dp-vol-bare, .dp-float-act, button, input")) {
        closePick();
      }
    });
    var devBtn = $("btn-device");
    if (devBtn) devBtn.addEventListener("click", function (ev) { ev.stopPropagation(); openPick(devBtn); });
    window.__closeDevPick = closePick;
    window.__isDevPickOpen = pickOpen;
    window.addEventListener("resize", function () { initMobile(); if (pickOpen()) positionPick(); });
    // Android：仅在长按播放条进入串流态且尚未连上对端时才周期补充扫描
    if (NATIVE) {
      setInterval(function () { if (isStreamEnabled() && !sessionBase) autoTick(); }, 20000);
      document.addEventListener("visibilitychange", function () {
        if (!document.hidden && isStreamEnabled() && !sessionBase) autoTick();
      });
    }
    // 本机音量的变化（用户拖动音量条 / 系统音量）也上报，别的设备才看得到
    ["audio", "audio2"].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener("volumechange", function () { report(true); });
    });
    // 抽屉可见时每秒只刷新进度（整块重画会打断拖拽）
    setInterval(tickPick, 1000);
    window.__sessionSync = {
      deviceId: ME, name: NAME, snapshot: function () { return snapshot; },
      isStreamEnabled: isStreamEnabled, enableStreaming: enableStreaming, disableStreaming: disableStreaming,
      beginDiscovery: beginDiscovery, pullBackAndRelease: pullBackAndRelease, releaseStreaming: releaseStreamingLocal,
      sessionBase: function () { return sessionBase; },
      report: report, hello: hello, resumeHere: resumeHere,
      sendCommand: sendCommand, startTransfer: startTransfer, pending: function () { return pending; },
      needGesture: function () { return needGesture; },
      barAction: barAction, remoteCommand: remoteCommand, remoteSeek: remoteSeek,
      playOnRemote: playOnRemote,
      setRemoteVolume: setRemoteVolume, transferTo: transferTo,
      openPick: openPick, closePick: closePick, pickTo: pickTo, syncBar: syncBar,
      mobile: function () { return MOBILE; },
    };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();

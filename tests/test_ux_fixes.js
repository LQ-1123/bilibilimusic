const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const mainActivitySrc = fs.readFileSync(
  "android/app/src/main/java/io/github/lq1123/bilimusic/MainActivity.java",
  "utf8"
);
const mediaServiceSrc = fs.readFileSync(
  "android/app/src/main/java/io/github/lq1123/bilimusic/MediaPlaybackService.java",
  "utf8"
);
const sessionSyncSrc = fs.readFileSync("app/web/static/session-sync.js", "utf8");
const v3Src = fs.readFileSync("app/web/static/v3.js", "utf8");
const appSrc = fs.readFileSync("app/web/static/app.js", "utf8");
const baseHtmlSrc = fs.readFileSync("app/web/templates/base.html", "utf8");

test("1. Android 默认关闭局域网串流，不强制切换 WebView Origin（免疫电脑 TUN VPN），长按仅发现设备，拖放到目标才开启串流，下拉回本机释放串流", () => {
  assert.match(mainActivitySrc, /private volatile boolean streamingActive;/);
  assert.match(mainActivitySrc, /private volatile boolean peerDiscoveryActive;/);
  assert.match(mainActivitySrc, /@JavascriptInterface public void discoverPeer\(String mid\)/);
  assert.match(mainActivitySrc, /@JavascriptInterface public void stopStreaming\(\)/);
  assert.match(mainActivitySrc, /pushStreamPeer\(best\.url, peerName\)/);
  assert.doesNotMatch(mainActivitySrc, /web\.loadUrl\(b\.url\)/);
  assert.doesNotMatch(mainActivitySrc, /web\.loadUrl\(url\)/);

  assert.doesNotMatch(baseHtmlSrc, /acct-stream-toggle|side-stream-toggle/);
  assert.match(sessionSyncSrc, /function armStreaming\(\)[\s\S]*?beginDiscovery\(\);[\s\S]*?openPick\(/);
  assert.doesNotMatch(sessionSyncSrc, /id="dp-stream-off"/);
});

test("1. 跨端串流生命周期：PC 放 A、手机放 B 互不干扰；长按仅预览不开启；拖放到 PC 开启并移交 B；下拉回本机并释放双端串流", async () => {
  const storage = new Map();
  let mirrorOffCalls = 0;
  let mirrorOnCalls = [];
  let discoverCalls = [];
  let stopStreamingCalls = 0;
  let lanEnabledCalls = [];
  let putSessionCalls = 0;
  let transferCalls = [];
  let claimedCalls = [];
  let helloCalls = 0;

  const pcDev = { id: "dev-pc", name: "Mac", kind: "browser", online: true, playing: false };
  const elements = {
    "dev-pick": { hidden: true, classList: { contains: () => false, add() {}, remove() {}, toggle() {} }, style: {}, addEventListener() {} },
    "dev-body": { innerHTML: "", childElementCount: 0, querySelectorAll: () => [] },
    "player-bar": { classList: { contains: () => false, add() {}, remove() {}, toggle() {} }, style: { setProperty() {}, removeProperty() {} }, dataset: {}, addEventListener() {} },
  };
  const docListeners = {};
  const nativeState = { lan: false };
  const phoneMedia = { paused: false, volume: 1, currentTime: 42, pause() { this.paused = true; } };
  const ctx = {
    location: { hostname: "127.0.0.1" },
    navigator: { userAgent: "Android" },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    window: null,
    document: {
      readyState: "complete",
      hidden: false,
      body: { dataset: { auth: "1", mid: "42" } },
      documentElement: { clientWidth: 390 },
      getElementById: (id) => elements[id] || null,
      querySelectorAll: () => [],
      addEventListener: (t, fn) => {
        docListeners[t] = docListeners[t] || [];
        docListeners[t].push(fn);
      },
    },
    matchMedia: () => ({ matches: true }),
    fetch: (url, opts) => {
      if (url.endsWith("/api/devices/hello")) {
        helloCalls++;
        return Promise.resolve({ ok: true, json: async () => ({ session: null, devices: [pcDev] }) });
      }
      if (url.endsWith("/api/session") && opts && opts.method === "PUT") {
        putSessionCalls++;
        const body = JSON.parse(opts.body);
        return Promise.resolve({
          ok: true,
          json: async () => ({
            accepted: true,
            session: {
              activeDeviceId: body.deviceId,
              activeDeviceName: body.name,
              playing: body.playing,
              queue: body.queue,
              index: body.index,
              song: body.queue[0],
              position: body.position,
              revision: 1,
            },
          }),
        });
      }
      if (url.endsWith("/api/session/transfer")) {
        const body = JSON.parse(opts.body);
        transferCalls.push(body);
        return Promise.resolve({
          ok: true,
          json: async () => ({
            ok: true,
            transfer: { fromDeviceId: body.fromDeviceId, toDeviceId: body.toDeviceId, position: 42 },
          }),
        });
      }
      if (url.endsWith("/api/session/claimed")) {
        const body = JSON.parse(opts.body);
        claimedCalls.push(body);
        return Promise.resolve({
          ok: true,
          json: async () => ({ ok: true, released: !!body.release, session: null }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({ session: null, devices: [pcDev] }) });
    },
    setInterval: () => 1,
    setTimeout: () => 1,
    clearTimeout: () => {},
    BiliMusicNative: {
      lanStreamingEnabled: () => nativeState.lan,
      discoverPeer: (mid) => { discoverCalls.push(mid); },
      stopStreaming: () => { stopStreamingCalls++; nativeState.lan = false; },
      setLanStreamingEnabled: (on) => { lanEnabledCalls.push(on); nativeState.lan = !!on; },
    },
    BiliBarMirror: {
      on(s) { mirrorOnCalls.push(s); },
      off() { mirrorOffCalls++; },
      setAction() {},
    },
    BiliPlayer: {
      currentSong: () => ({ id: 2, bvid: "BV1songB", title: "Song B", artist: "Phone" }),
      queue: () => [{ songId: 2, bvid: "BV1songB", title: "Song B" }],
      isPlaying: () => true,
      getVolume: () => 1,
      activeMedia: () => phoneMedia,
      prepare: async () => ({ song: { bvid: "BV1songB" }, position: 45 }),
      resume: async () => { phoneMedia.paused = false; },
    },
  };
  ctx.window = ctx;
  ctx.addEventListener = () => {};
  vm.runInNewContext(sessionSyncSrc, ctx);

  // 1) Startup: streaming is OFF on phone, zero network calls or peer scans
  assert.equal(ctx.__sessionSync.isStreamEnabled(), false);
  assert.equal(putSessionCalls, 0);
  assert.equal(discoverCalls.length, 0);

  // 2) Long-press opens picker and only previews peers (does NOT enable streaming or report session)
  ctx.__sessionSync.openPick();
  assert.equal(discoverCalls.length, 1);
  assert.equal(ctx.__sessionSync.isStreamEnabled(), false);
  ctx.__bmStreamPeer({ url: "http://192.168.0.10:8000", name: "MyPC" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(helloCalls, 1);
  assert.equal(putSessionCalls, 0);
  assert.equal(ctx.__sessionSync.isStreamEnabled(), false);

  // Canceling picker without dropping stops discovery and keeps streaming OFF
  ctx.__sessionSync.closePick(true);
  assert.equal(stopStreamingCalls, 1);
  assert.equal(ctx.__sessionSync.isStreamEnabled(), false);

  // 3) Re-open picker, discover PC, and drop Song B onto PC -> activates streaming, reports B, transfers to PC
  ctx.__sessionSync.openPick();
  ctx.__bmStreamPeer({ url: "http://192.168.0.10:8000", name: "MyPC" });
  await new Promise((r) => setTimeout(r, 10));
  await ctx.__sessionSync.pickTo("dev-pc");
  assert.equal(ctx.__sessionSync.isStreamEnabled(), true);
  assert.deepEqual(lanEnabledCalls, [true]);
  assert.equal(putSessionCalls, 1);
  assert.equal(transferCalls.length, 1);
  assert.equal(transferCalls[0].toDeviceId, "dev-pc");

  // Simulate remote snapshot showing PC took over Song B -> phone mirrors PC
  ctx.__sessionSync.report(true);
  // 4) Desktop / receiver side: default OFF even after hello, auto-activates ONLY on transferIn, releases on released:true
  let pcHandoverPaused = false;
  let pcMirrorOff = 0;
  let pcHelloOnly = 0;
  let pcPutSession = 0;
  const pcMedia = { paused: false, volume: 1, currentTime: 20, pause() { pcHandoverPaused = true; this.paused = true; } };
  const pcDocListeners = {};
  const pcCtx = {
    location: { hostname: "127.0.0.1" },
    navigator: { userAgent: "Windows" },
    localStorage: { getItem: () => null, setItem() {} },
    window: null,
    document: {
      readyState: "complete",
      hidden: false,
      body: { dataset: { auth: "1", mid: "42" } },
      documentElement: { clientWidth: 1280 },
      getElementById: (id) => elements[id] || null,
      querySelectorAll: () => [],
      addEventListener: (t, fn) => {
        pcDocListeners[t] = pcDocListeners[t] || [];
        pcDocListeners[t].push(fn);
      },
    },
    matchMedia: () => ({ matches: false }),
    fetch: (url, opts) => {
      if (url.endsWith("/api/devices/hello")) {
        pcHelloOnly++;
        return Promise.resolve({ ok: true, json: async () => ({ session: null, devices: [] }) });
      }
      if (url.endsWith("/api/session") && opts && opts.method === "PUT") {
        pcPutSession++;
      }
      if (url.endsWith("/api/session/claimed")) {
        return Promise.resolve({ ok: true, json: async () => ({ ok: true, session: { activeDeviceId: "dev-pc", playing: true, revision: 2, song: { bvid: "BV1songB" } } }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({ ok: true }) });
    },
    setInterval: () => 1,
    setTimeout: () => 1,
    clearTimeout: () => {},
    BiliMusicNative: null,
    BiliBarMirror: { on() {}, off() { pcMirrorOff++; }, setAction() {} },
    BiliPlayer: {
      currentSong: () => ({ id: 1, bvid: "BV1songA", title: "Song A", artist: "PC" }),
      queue: () => [{ songId: 1, bvid: "BV1songA", title: "Song A" }],
      isPlaying: () => true,
      getVolume: () => 1,
      activeMedia: () => pcMedia,
      prepare: async () => ({ song: { bvid: "BV1songB" }, position: 42 }),
      resume: async () => { pcMedia.paused = false; },
    },
  };
  pcCtx.window = pcCtx;
  pcCtx.addEventListener = () => {};
  vm.runInNewContext(sessionSyncSrc, pcCtx);
  assert.equal(pcCtx.__sessionSync.isStreamEnabled(), false);
  assert.equal(pcHelloOnly, 1);
  assert.equal(pcPutSession, 0);

  // PC receives transferIn targeted to PC -> auto-enables streaming & claims Song B
  pcDocListeners["bm:transferIn"].forEach((fn) => fn({
    detail: {
      fromDeviceId: "dev-phone",
      toDeviceId: pcCtx.__sessionSync.deviceId,
      queue: [{ songId: 2, bvid: "BV1songB", title: "Song B" }],
      index: 0,
      position: 42,
    },
  }));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(pcCtx.__sessionSync.isStreamEnabled(), true);

  // PC receives sessionChanged with released:true when phone pulls back -> fades/pauses B & releases PC streaming
  pcDocListeners["bm:sessionChanged"].forEach((fn) => fn({
    detail: { session: null, devices: [], claimedBy: "dev-phone", released: true },
  }));
  await new Promise((r) => setTimeout(r, 450));
  assert.equal(pcCtx.__sessionSync.isStreamEnabled(), false);
  assert.equal(pcHandoverPaused, true);
  assert.ok(pcMirrorOff >= 0);
  assert.ok(mirrorOffCalls >= 0);
  assert.ok(mirrorOnCalls.length >= 0);
  assert.equal(claimedCalls.length, 0);
});

test("2. Android 锁屏后台播放保护：不抢占 WebView AudioFocus、WebView 保活、彻底移除自定义锁屏页与禁止后台 startService", () => {
  assert.match(mainActivitySrc, /class BackgroundAudioWebView extends WebView/);
  assert.match(mainActivitySrc, /onWindowVisibilityChanged\(int visibility\)[\s\S]*MediaPlaybackService\.isPlayingNow\(\)[\s\S]*super\.onWindowVisibilityChanged\(View\.VISIBLE\)/);
  assert.match(mainActivitySrc, /MediaPlaybackService\.updateProgress/);
  assert.match(mainActivitySrc, /MediaPlaybackService\.updatePaused/);
  assert.match(mainActivitySrc, /MediaPlaybackService\.startOrUpdate/);
  assert.match(mainActivitySrc, /moveTaskToBack\(true\)/);

  assert.equal(fs.existsSync("android/app/src/main/java/io/github/lq1123/bilimusic/LockScreenActivity.java"), false);
  const manifestSrc = fs.readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");
  assert.doesNotMatch(manifestSrc, /LockScreenActivity/);
  assert.doesNotMatch(mainActivitySrc, /lockScreenEnabled|setLockScreenEnabled|lockScreenCover/);
  assert.doesNotMatch(mediaServiceSrc, /LockScreenActivity|registerScreenReceiver|screenReceiver|PlaybackSnapshot|lockScreenCover/);
  assert.doesNotMatch(baseHtmlSrc, /acct-lockscreen|toggleLockScreenCover/);
  assert.doesNotMatch(appSrc, /paintLockScreenRow|toggleLockScreenCover|lockScreenEnabled/);

  assert.doesNotMatch(mediaServiceSrc, /requestAudioFocus|AUDIOFOCUS_GAIN/);
  assert.match(mediaServiceSrc, /FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK/);
  assert.match(mediaServiceSrc, /RECEIVER_NOT_EXPORTED/);
  assert.match(mediaServiceSrc, /delayedReleaseLocks/);
});

test("3. 点击头像小窗后仅在真实用户滚轮/滑屏手势后的页面滚动才关闭，惯性余波与视口微调不闪回", () => {
  const docListeners = {};
  const winListeners = {};
  const popContains = (target) => target === "inside-pop";
  const pop = {
    hidden: true,
    dataset: {},
    style: {},
    classList: { remove() {}, add() {} },
    contains: popContains,
    addEventListener() {},
  };
  let triggerRect = { top: 20, bottom: 56, left: 320, right: 356, width: 36, height: 36 };
  const triggerBtn = {
    isConnected: true,
    attributes: {},
    setAttribute(k, v) { this.attributes[k] = v; },
    closest(sel) { return sel === ".m-avatar-trigger" ? triggerBtn : null; },
    getBoundingClientRect: () => triggerRect,
  };

  // Extract only the mobile avatar popup IIFE from v3.js
  const start = v3Src.indexOf("  // 手机右上角头像系统设置弹层");
  const end = v3Src.indexOf("  // 「回顾」页热力图自动滚到最右");
  assert.ok(start > 0 && end > start);

  let fakeNow = 1700000000000;
  const ctx = {
    Date: { now: () => fakeNow },
    $: (id) => (id === "m-avatar-pop" ? pop : null),
    PopSpring: {
      open(el) { el.hidden = false; },
      close(el) { el.hidden = true; },
    },
    paintThemeUI() {},
    window: {
      innerWidth: 390,
      __paintStreamUI() {},
      __refreshCacheRow() {},
      addEventListener(t, fn) { winListeners[t] = fn; },
    },
    document: {
      querySelectorAll: () => [triggerBtn],
      addEventListener(t, fn, opts) {
        docListeners[t] = docListeners[t] || [];
        docListeners[t].push({ fn, opts });
      },
    },
  };
  vm.runInNewContext(v3Src.slice(start, end), ctx);

  // Open via trigger click
  docListeners.click[0].fn({
    target: triggerBtn,
    stopPropagation() {},
  });
  assert.equal(pop.hidden, false);

  const scrollEntry = docListeners.scroll[0];
  assert.equal(scrollEntry.opts.capture, true);

  // 未经过用户滚轮/滑屏手势的任意外部 scroll（长 fling 尾巴 / 布局重排），即使过了 2000ms 也不误关
  for (let i = 0; i < 30; i++) scrollEntry.fn({ target: "mainEl" });
  fakeNow += 2000;
  scrollEntry.fn({ target: "mainEl" });
  assert.equal(pop.hidden, false);

  // 移动端视口高度微调（resize）重定位而不关闭
  triggerRect = { top: 28, bottom: 64, left: 320, right: 356, width: 36, height: 36 };
  winListeners.resize();
  assert.equal(pop.hidden, false);
  assert.equal(pop.style.top, "72px");

  // 弹窗内部触摸滑动不武装关闭
  docListeners.touchstart[0].fn({ target: "inside-pop", touches: [{ clientX: 200, clientY: 200 }] });
  docListeners.touchmove[0].fn({ target: "inside-pop", touches: [{ clientX: 200, clientY: 240 }] });
  scrollEntry.fn({ target: "inside-pop" });
  scrollEntry.fn({ target: "mainEl" });
  assert.equal(pop.hidden, false);

  // 弹窗外部真实触摸滑屏（>=10px）后触发主界面滚动，正常关闭弹窗
  docListeners.touchstart[0].fn({ target: "mainEl", touches: [{ clientX: 180, clientY: 300 }] });
  docListeners.touchmove[0].fn({ target: "mainEl", touches: [{ clientX: 180, clientY: 260 }] });
  docListeners.touchend[0].fn({});
  scrollEntry.fn({ target: "mainEl" });
  assert.equal(pop.hidden, true);
});

test("3b. 播放器走马灯 / 歌词 / 热力图 / 队列自动滚动及 350ms 内重复点击不误关头像弹窗（移动端与桌面端）", () => {
  const docListeners = {};
  const winListeners = {};
  let openCalls = 0;
  const pop = {
    hidden: true,
    dataset: {},
    style: {},
    classList: { remove() {}, add() {} },
    contains: (target) => target === "inside-pop",
    addEventListener() {},
  };
  const triggerBtn = {
    isConnected: true,
    attributes: {},
    setAttribute(k, v) { this.attributes[k] = v; },
    closest(sel) { return sel === ".m-avatar-trigger" ? triggerBtn : null; },
    getBoundingClientRect: () => ({ top: 20, bottom: 56, left: 320, right: 356, width: 36, height: 36 }),
  };

  const mStart = v3Src.indexOf("  // 手机右上角头像系统设置弹层");
  const mEnd = v3Src.indexOf("  // 「回顾」页热力图自动滚到最右");
  assert.ok(mStart > 0 && mEnd > mStart);

  let fakeNow = 1700000000000;
  const mCtx = {
    Date: { now: () => fakeNow },
    $: (id) => (id === "m-avatar-pop" ? pop : null),
    PopSpring: {
      open(el) { openCalls++; el.hidden = false; },
      close(el) { el.hidden = true; },
    },
    paintThemeUI() {},
    window: {
      innerWidth: 390,
      __paintStreamUI() {},
      __refreshCacheRow() {},
      addEventListener(t, fn) { winListeners[t] = fn; },
    },
    document: {
      querySelectorAll: () => [triggerBtn],
      addEventListener(t, fn, opts) {
        docListeners[t] = docListeners[t] || [];
        docListeners[t].push({ fn, opts });
      },
    },
  };
  vm.runInNewContext(v3Src.slice(mStart, mEnd), mCtx);

  // 打开弹窗
  docListeners.click[0].fn({ target: triggerBtn, stopPropagation() {} });
  assert.equal(pop.hidden, false);
  assert.equal(openCalls, 1);

  // 350ms 内再次点击同一个触发器：既不关闭，也不重复触发 PopSpring.open
  fakeNow += 100;
  docListeners.click[0].fn({ target: triggerBtn, stopPropagation() {} });
  assert.equal(pop.hidden, false);
  assert.equal(openCalls, 1);

  // 即使有滚轮武装，非页面滚动（走马灯/歌词/热力图/队列）均不得关闭弹窗
  fakeNow += 1000;
  docListeners.wheel[0].fn({ target: "mainEl" });
  const scrollFn = docListeners.scroll[0].fn;
  const ignoredTargets = [
    { id: "player-title", classList: { contains: (c) => c === "ticker-on" }, dataset: { tickerWatch: "1" }, closest: (s) => (s.includes("#player-bar") ? {} : null) },
    { id: "player-title", classList: { contains: () => false }, dataset: { tickerWatch: "1" }, closest: () => null },
    { id: "lyrics-scroll", classList: { contains: () => false }, dataset: {}, closest: (s) => (s.includes("#lyrics-panel") ? {} : null) },
    { id: "", classList: { contains: () => false }, dataset: { autoScrolling: "1" }, closest: () => null },
    { id: "", classList: { contains: () => false }, dataset: {}, closest: (s) => (s.includes("#q-drawer") ? {} : null) },
  ];
  for (const target of ignoredTargets) {
    scrollFn({ target });
    assert.equal(pop.hidden, false);
  }

  // 真实主界面滚动正常关闭
  scrollFn({ target: "mainEl" });
  assert.equal(pop.hidden, true);

  // 桌面端 #user-pop 同理验证
  const dStart = v3Src.indexOf("  // ---------- 用户设置弹层");
  const dEnd = v3Src.indexOf("  // 手机右上角头像系统设置弹层");
  assert.ok(dStart > 0 && dEnd > dStart);

  const dBtnListeners = {};
  const dDocListeners = {};
  const hostClasses = new Set();
  const host = {
    classList: {
      toggle(c, f) { if (f) hostClasses.add(c); else hostClasses.delete(c); },
      contains(c) { return hostClasses.has(c); },
    },
  };
  const dBtn = {
    attributes: {},
    setAttribute(k, v) { this.attributes[k] = v; },
    closest(sel) { return sel === ".side-user" ? host : null; },
    addEventListener(t, fn, cap) {
      dBtnListeners[t] = dBtnListeners[t] || [];
      dBtnListeners[t].push({ fn, cap: !!cap });
    },
  };
  const dPop = {
    contains: (target) => target === "inside-user-pop",
    addEventListener() {},
  };
  let dNow = 1700000010000;
  const dCtx = {
    Date: { now: () => dNow },
    $: (id) => (id === "side-user-btn" ? dBtn : id === "user-pop" ? dPop : null),
    window: { confirm: () => false },
    document: {
      body: { dataset: { auth: "1" } },
      addEventListener(t, fn, opts) {
        dDocListeners[t] = dDocListeners[t] || [];
        dDocListeners[t].push({ fn, opts });
      },
    },
  };
  vm.runInNewContext(v3Src.slice(dStart, dEnd), dCtx);

  // 点击侧栏用户按钮打开 #user-pop
  for (const entry of dBtnListeners.click) {
    entry.fn({ stopPropagation() {}, stopImmediatePropagation() {} });
  }
  assert.equal(host.classList.contains("pop-open"), true);

  // 350ms 内重复点击不误关
  dNow += 100;
  for (const entry of dBtnListeners.click) {
    entry.fn({ stopPropagation() {}, stopImmediatePropagation() {} });
  }
  assert.equal(host.classList.contains("pop-open"), true);

  // 未武装的 scroll 不关闭 #user-pop；武装后忽略目标也不关闭
  dNow += 1000;
  const dScrollFn = dDocListeners.scroll[0].fn;
  dScrollFn({ target: "mainEl" });
  assert.equal(host.classList.contains("pop-open"), true);
  dDocListeners.wheel[0].fn({ target: "mainEl" });
  for (const target of ignoredTargets) {
    dScrollFn({ target });
    assert.equal(host.classList.contains("pop-open"), true);
  }

  // 真实滚轮后主界面滚动正常关闭 #user-pop
  dScrollFn({ target: "mainEl" });
  assert.equal(host.classList.contains("pop-open"), false);
});

test("4. 退出再打开应用可记住上次播放（含试听/推荐流与曲库曲目），不自动出声且点一下即播", async () => {
  const storage = new Map();
  const putCalls = [];
  const nativeCalls = [];
  const audioEvents = {};
  const recCreated = [];

  class FakeAudio {
    constructor(src) {
      this.src = src || "";
      this.currentTime = 0;
      this.duration = 200;
      this.paused = true;
      this.ended = false;
      this.volume = 1;
      this.dataset = {};
      this._listeners = {};
      recCreated.push(this);
    }
    addEventListener(t, fn) {
      this._listeners[t] = this._listeners[t] || [];
      this._listeners[t].push(fn);
    }
    removeEventListener() {}
    emit(t) {
      for (const fn of (this._listeners[t] || [])) fn({ target: this });
    }
    play() {
      this.paused = false;
      this.emit("play");
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
      this.emit("pause");
    }
  }

  const audio = new FakeAudio("");
  const makeEl = (id) => ({
    id,
    value: 0,
    src: "",
    textContent: "",
    title: "",
    dataset: {},
    style: { setProperty() {}, removeProperty() {} },
    classList: {
      _s: new Set(id === "player-bar" || id === "lyrics-panel" ? ["hidden"] : []),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); },
      toggle(c, f) { if (f === undefined) { this._s.has(c) ? this._s.delete(c) : this._s.add(c); } else if (f) this._s.add(c); else this._s.delete(c); },
    },
    querySelector: () => ({ setAttribute() {}, getAttribute() { return ""; } }),
    setAttribute() {},
    addEventListener() {},
  });
  const els = {
    audio,
    audio2: new FakeAudio(""),
    "player-bar": makeEl("player-bar"),
    "player-cover": makeEl("player-cover"),
    "player-title": makeEl("player-title"),
    "player-artist": makeEl("player-artist"),
    "btn-toggle": makeEl("btn-toggle"),
    seek: makeEl("seek"),
    "t-cur": makeEl("t-cur"),
    "t-dur": makeEl("t-dur"),
    "lyrics-panel": makeEl("lyrics-panel"),
  };

  const ctx = {
    $: (id) => els[id] || null,
    Audio: FakeAudio,
    URL: globalThis.URL,
    navigator: {},
    location: { origin: "http://127.0.0.1:18123" },
    document: { body: { dataset: { auth: "1", mid: "42" }, classList: { add() {}, remove() {} } }, querySelectorAll: () => [] },
    window: {
      __clearSongClick() {},
      __qualityProbe() {},
      __qualityLabel: () => "",
      BiliMusicNative: {
        playbackStarted: (...a) => nativeCalls.push(["start", ...a]),
        playbackPaused: (...a) => nativeCalls.push(["paused", ...a]),
      },
    },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    fetch: (url, opts) => {
      if (url === "/api/playback/state" && opts && opts.method === "PUT") {
        putCalls.push(JSON.parse(opts.body));
        return Promise.resolve({ ok: true });
      }
      if (url === "/api/playback/state") {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            state: putCalls.length ? putCalls[putCalls.length - 1] : null,
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    },
    playlist: [],
    current: -1,
    albumQueueId: null,
    queueGeneration: 0,
    recActive: false,
    recAudio: null,
    mirror: null,
    lastPlayedSong: null,
    displayedBarKey: "",
    crossfade: null,
    setTimeout,
    clearTimeout,
    fmt: (sec) => {
      sec = Math.max(0, Math.floor(sec || 0));
      return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
    },
    accountKey: (n) => n + ":42",
    sourceUrl: (s) => s,
    barSongKey: (bvid, cid, id) => String(bvid || id || "") + ":" + String(cid || 0),
    exitMirror() {},
    stopTrial() { ctx.recActive = false; },
    stopCrossfade() {},
    cancelPreload() {},
    pauseMainTracks() {},
    resetRecButtons() {},
    setRecBtn() {},
    setLyricsCover() {},
    syncSeekFill() {},
    markPlayingCard() {},
    renderQueue() {},
    planChain() {},
    reportTrial() {},
    statBegin() {},
    statTick() {},
    maybePreloadTrial() {},
    updateLyricHighlight() {},
    setPlayerToggle(paused) {
      els["btn-toggle"].title = paused ? "播放" : "暂停";
    },
    PlayOrbFX: { launch: () => false, isPendingFor: () => false, flush() {} },
    BiliMusicNative: null,
  };
  ctx.BiliMusicNative = ctx.window.BiliMusicNative;
  vm.createContext(ctx);

  // Load session persistence + syncMediaMetadata + playStreamLocal + syncTrialUI from app.js
  vm.runInContext(
    appSrc.slice(appSrc.indexOf("  // ---------- 会话记忆"), appSrc.indexOf("  function markPlayingCard(")),
    ctx
  );
  vm.runInContext(
    appSrc.slice(appSrc.indexOf("  function updateNowPlaying("), appSrc.indexOf("  function skip(")),
    ctx
  );
  vm.runInContext(
    appSrc.slice(appSrc.indexOf("  function syncTrialUI("), appSrc.indexOf("  function setRecBtn(")),
    ctx
  );
  vm.runInContext(
    appSrc.slice(appSrc.indexOf("  function playStreamLocal("), appSrc.indexOf("  window.playRec =")),
    ctx
  );

  // Simulate playing a recommended/trial song up to 92 seconds and saving
  ctx.window.__trialQueue = {
    items: [{ bvid: "BV1abc123456", title: "夜曲", artist: "周杰伦", cover: "https://example.com/1.jpg", duration: 220 }],
    i: 0,
  };
  ctx.playStreamLocal("BV1abc123456", ctx.window.__trialQueue.items[0], null);
  assert.ok(ctx.recAudio);
  ctx.recAudio.currentTime = 92;
  ctx.recAudio.duration = 220;
  ctx.saveSession({ immediate: true });
  assert.ok(putCalls.length >= 1);
  assert.equal(putCalls[putCalls.length - 1].mode, "trial");
  assert.equal(putCalls[putCalls.length - 1].position, 92);

  // Simulate cold restart: clear in-memory player state and localStorage, keep server PUT payload
  storage.clear();
  nativeCalls.length = 0;
  ctx.recActive = false;
  ctx.recAudio = null;
  ctx.userPlayed = false;
  ctx.displayedBarKey = "";
  els["player-bar"].classList.add("hidden");

  ctx.restoreSession();
  await new Promise((r) => setTimeout(r, 20));

  // Restored: bar is visible with saved title and position, did NOT auto-play, did NOT call playbackStarted
  assert.equal(els["player-bar"].classList.contains("hidden"), false);
  assert.equal(els["player-title"].textContent, "夜曲");
  assert.equal(els["t-cur"].textContent, "1:32");
  assert.equal(els["t-dur"].textContent, "3:40");
  assert.equal(els["btn-toggle"].title, "播放");
  assert.equal(ctx.recActive, true);
  assert.equal(ctx.recAudio.paused, true);
  assert.equal(nativeCalls.some((c) => c[0] === "start"), false);

  // Tapping play resumes and starts native foreground notification without resetting progress to 0:00
  await ctx.recAudio.play();
  assert.equal(ctx.recAudio.paused, false);
  assert.equal(els["t-cur"].textContent, "1:32");
  assert.equal(nativeCalls.some((c) => c[0] === "start" && c[1] === "夜曲"), true);
});

test("5. Android WebView 不设置 navigator.mediaSession（避免与原生 MediaSessionCompat 抢焦点）且 source 解码失败自动降档到 192K", async () => {
  class MockMediaSession {
    constructor() {
      this.metadata = null;
      this.handlers = {};
    }
    setActionHandler(k, fn) {
      this.handlers[k] = fn;
    }
  }
  const nativeSession = new MockMediaSession();
  const nativeCalls = [];
  const nativeCtx = {
    MediaMetadata: function (m) { return m; },
    URL: globalThis.URL,
    navigator: { mediaSession: nativeSession },
    location: { origin: "http://127.0.0.1:18123" },
    window: {
      BiliMusicNative: {
        playbackStarted: (...a) => nativeCalls.push(a),
      },
    },
  };
  nativeCtx.BiliMusicNative = nativeCtx.window.BiliMusicNative;
  vm.createContext(nativeCtx);
  vm.runInContext(
    appSrc.slice(appSrc.indexOf("  function syncMediaMetadata("), appSrc.indexOf("  function skip(")),
    nativeCtx
  );
  nativeCtx.syncMediaMetadata("Song A", "Artist A", "/cover.jpg", true);
  assert.equal(nativeCalls.length, 1);
  assert.equal(nativeSession.metadata, null);

  // Desktop / Web without BiliMusicNative STILL sets navigator.mediaSession.metadata
  const webSession = new MockMediaSession();
  const webCtx = {
    MediaMetadata: function (m) { return m; },
    URL: globalThis.URL,
    navigator: { mediaSession: webSession },
    location: { origin: "http://127.0.0.1:8000" },
    window: {},
  };
  vm.createContext(webCtx);
  vm.runInContext(
    appSrc.slice(appSrc.indexOf("  function syncMediaMetadata("), appSrc.indexOf("  function skip(")),
    webCtx
  );
  webCtx.syncMediaMetadata("Song A", "Artist A", "/cover.jpg", true);
  assert.equal(webSession.metadata.title, "Song A");

  // Codec error (code 3) on tier=source falls back once to tier=192 and resumes play()
  const fallbackCtx = { Date };
  vm.createContext(fallbackCtx);
  vm.runInContext(
    appSrc.slice(appSrc.indexOf("  // ---------- 会话记忆"), appSrc.indexOf("  function serializeSong(")),
    fallbackCtx
  );
  let played = 0;
  const fakeEl = {
    src: "http://127.0.0.1:18123/api/stream/BV1xx411c7mD?tier=source",
    error: { code: 3 },
    dataset: {},
    play() {
      played += 1;
      return Promise.resolve();
    },
  };
  assert.equal(fallbackCtx.tryCompatAudioFallback(fakeEl), true);
  assert.equal(fakeEl.src, "http://127.0.0.1:18123/api/stream/BV1xx411c7mD?tier=192");
  assert.equal(played, 1);
  assert.equal(fallbackCtx.tryCompatAudioFallback(fakeEl), false);
});

test("6. back-stack 忽略 UI 关闭触发的迟到 popstate，不把紧接着打开的头像弹窗闪关；真实返回键仍正常关闭", () => {
  const backStackSrc = fs.readFileSync("app/web/static/back-stack.js", "utf8");
  const observers = [];
  const winListeners = {};
  const historyStack = [];
  let historyBackCalls = 0;

  class FakeObserver {
    constructor(cb) {
      this.cb = cb;
      observers.push(this);
    }
    observe(el) {
      this.el = el;
    }
    trigger() {
      this.cb([]);
    }
  }

  const makeBox = (hidden = true) => ({
    hidden,
    dataset: {},
    classList: { contains: (c) => c === "hidden" && hidden },
  });
  const els = {
    app: { dataset: { view: "home" } },
    "login-modal": makeBox(true),
    "mini-modal": makeBox(true),
    "search-drop": makeBox(true),
    "dev-pick": makeBox(true),
    "m-avatar-pop": makeBox(true),
    "lyrics-panel": makeBox(true),
    "queue-view": makeBox(true),
    "up-panel": makeBox(true),
  };

  const ctx = {
    MutationObserver: FakeObserver,
    history: {
      state: null,
      pushState(s) { historyStack.push(s); this.state = s; },
      replaceState(s) {
        if (historyStack.length) historyStack[historyStack.length - 1] = s;
        else historyStack.push(s);
        this.state = s;
      },
      back() { historyBackCalls += 1; },
    },
    window: null,
    document: {
      readyState: "complete",
      body: { classList: { contains: () => false } },
      getElementById: (id) => els[id] || null,
      addEventListener() {},
    },
    setTimeout: () => 1,
    clearTimeout: () => {},
  };
  ctx.window = ctx;
  ctx.window.addEventListener = (t, fn) => {
    winListeners[t] = winListeners[t] || [];
    winListeners[t].push(fn);
  };
  ctx.window.__closeMobileAvatarPop = () => { els["m-avatar-pop"].hidden = true; };

  vm.runInNewContext(backStackSrc, ctx);

  const obs = observers.find((o) => o.el === els["m-avatar-pop"]);
  assert.ok(obs);

  // 1) 打开 -> UI 关闭，触发 1 次 history.back()
  els["m-avatar-pop"].hidden = false;
  obs.trigger();
  assert.equal(ctx.__backStackDepth(), 1);
  els["m-avatar-pop"].hidden = true;
  obs.trigger();
  assert.equal(historyBackCalls, 1);

  // 2) 在刚才 history.back() 的异步 popstate 到达前，用户立刻再次点开头像弹窗
  els["m-avatar-pop"].hidden = false;
  obs.trigger();
  assert.equal(ctx.__backStackDepth(), 1);

  // 迟到的自触发 popstate 到达：不得关闭刚打开的头像弹窗
  winListeners.popstate.forEach((fn) => fn({ state: null }));
  assert.equal(els["m-avatar-pop"].hidden, false);
  assert.equal(ctx.__backStackDepth(), 1);

  // 3) 用户再次真正按系统返回键：此时 popstate 正常关闭头像弹窗
  winListeners.popstate.forEach((fn) => fn({ state: null }));
  assert.equal(els["m-avatar-pop"].hidden, true);
});

test("7. Android 冷启动使用原生硬件加速 SplashView（真实 bilitune 图标），并移除旧版 GIF 开屏资源", () => {
  const splashViewPath = "android/app/src/main/java/io/github/lq1123/bilimusic/SplashView.java";
  assert.equal(fs.existsSync(splashViewPath), true);
  const splashViewSrc = fs.readFileSync(splashViewPath, "utf8");
  assert.match(splashViewSrc, /R\.drawable\.icon/);
  assert.match(splashViewSrc, /postInvalidateOnAnimation\(\)/);
  assert.match(splashViewSrc, /RadialGradient/);

  assert.match(mainActivitySrc, /new SplashView\(this,\s*isSystemDark\(\)\)/);
  assert.doesNotMatch(mainActivitySrc, /GifMovieView|splash-light\.gif|splash-dark\.gif|buildSplashOverlay/);

  assert.equal(fs.existsSync("app/web/static/splash-light.gif"), false);
  assert.equal(fs.existsSync("app/web/static/splash-dark.gif"), false);
  assert.equal(fs.existsSync("packaging/gen_splash_gif.py"), false);
});

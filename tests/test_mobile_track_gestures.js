const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const v3Src = fs.readFileSync("app/web/static/v3.js", "utf8");
const appSrc = fs.readFileSync("app/web/static/app.js", "utf8");
const cssSrc = fs.readFileSync("app/web/static/style.css", "utf8");
const backStackSrc = fs.readFileSync("app/web/static/back-stack.js", "utf8");

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add(...cls) { cls.forEach((c) => set.add(c)); },
    remove(...cls) { cls.forEach((c) => set.delete(c)); },
    contains(c) { return set.has(c); },
    toggle(c, force) {
      if (force === undefined) {
        if (set.has(c)) { set.delete(c); return false; }
        set.add(c); return true;
      }
      if (force) set.add(c); else set.delete(c);
      return !!force;
    },
    values: () => Array.from(set),
  };
}

function makePlMenuAndGestureHarness({ innerWidth = 390 } = {}) {
  const docListeners = [];
  let fakeNow = 1700000000000;
  let timerSeq = 1;
  const timers = new Map();
  let ghostSwallowed = [];
  let playNextCalls = [];
  let openPlMenuExternal = null;
  let fetchCalls = [];
  let closeCalls = 0;

  const menu = {
    id: "pl-menu",
    hidden: true,
    dataset: {},
    style: {},
    innerHTML: "",
    offsetWidth: 200,
    offsetHeight: 180,
    classList: makeClassList(),
    contains(target) { return target === menu || (target && target._insideMenu === true); },
  };
  const songMenu = { id: "song-menu", hidden: true, dataset: {} };
  const avatarPop = { id: "m-avatar-pop", hidden: true, dataset: {} };

  const sidePls = [
    { dataset: { pl: "1", name: "我的曲库" } },
    { dataset: { pl: "2", name: "粤语" } },
  ];

  const ctx = {
    Date: { now: () => fakeNow },
    Math,
    URLSearchParams,
    encodeURIComponent,
    escapeHtml: (s) => String(s || ""),
    dtState: { kind: "user", id: "1" },
    albumDetailGeneration: 1,
    loadAlbumTracks: async () => {},
    $: (id) => ({ "pl-menu": menu, "song-menu": songMenu, "m-avatar-pop": avatarPop }[id] || null),
    PopSpring: {
      open(el) { el.hidden = false; delete el.dataset.popClosing; },
      close(el) { el.hidden = true; delete el.dataset.popClosing; closeCalls++; },
    },
    swallowNextGhostClick(ms) { ghostSwallowed.push(ms); },
    setTimeout(fn, ms) {
      const id = timerSeq++;
      timers.set(id, { fn, at: fakeNow + (ms || 0) });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    fetch(url, opts) {
      fetchCalls.push({ url, opts });
      return Promise.resolve({ ok: true, text: async () => "ok" });
    },
    navigator: { vibrate() {} },
    document: {
      body: {},
      querySelectorAll(sel) {
        if (sel === "#playlists-bar .side-pl") return sidePls;
        return [];
      },
      querySelector() { return null; },
      createElement(tag) {
        return {
          tagName: tag.toUpperCase(),
          className: "",
          textContent: "",
          innerHTML: "",
          style: {},
          parentNode: null,
          classList: makeClassList(),
          setAttribute() {},
          querySelector() { return { textContent: "" }; },
        };
      },
      addEventListener(type, fn, opts) {
        const capture = typeof opts === "boolean" ? opts : !!(opts && opts.capture);
        docListeners.push({ type, fn, capture });
      },
    },
    window: null,
  };
  ctx.window = {
    innerWidth,
    innerHeight: 844,
    __toast() {},
    __playNextFromBtn(btn) { playNextCalls.push(btn); },
    htmx: { ajax() {}, trigger() {} },
  };

  const start = v3Src.indexOf('  // ---------- 行内"加入歌单"菜单 ----------');
  const end = v3Src.indexOf("  // ---------- 移动端 Tab / 搜索圆钮 ----------");
  assert.ok(start > 0 && end > start, "无法定位 v3.js 中 #pl-menu 与移动端手势区块");

  vm.createContext(ctx);
  vm.runInContext(v3Src.slice(start, end), ctx);

  function dispatch(type, ev) {
    // 先跑 capture，再跑 bubble（若被 stopImmediatePropagation 则立刻终止）
    let stopped = false;
    let prevented = false;
    const wrapped = Object.assign({
      cancelable: true,
      preventDefault() { prevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() { stopped = true; },
    }, ev);
    for (const phase of [true, false]) {
      for (const l of docListeners) {
        if (l.type !== type || l.capture !== phase) continue;
        l.fn(wrapped);
        if (stopped) return { stopped, prevented };
      }
    }
    return { stopped, prevented };
  }

  function advance(ms) {
    fakeNow += ms;
    for (const [id, t] of Array.from(timers.entries())) {
      if (t.at <= fakeNow) {
        timers.delete(id);
        t.fn();
      }
    }
  }

  return {
    ctx,
    menu,
    dispatch,
    advance,
    setWidth(w) { ctx.window.innerWidth = w; },
    stats: () => ({ ghostSwallowed, playNextCalls, fetchCalls, closeCalls, openPlMenuExternal }),
  };
}

function makeTrackRow({ play = "42", bvid = "BV1test12345", album = "", del = "42", uncollect = "" } = {}) {
  const children = [];
  const host = {
    children: [],
    appendChild(el) { el.parentNode = host; host.children.push(el); },
    removeChild(el) {
      const i = host.children.indexOf(el);
      if (i >= 0) host.children.splice(i, 1);
      el.parentNode = null;
    },
  };
  const qBtn = {
    dataset: { songId: play, bvid },
    classList: makeClassList(["q-next-btn"]),
    parentElement: null,
  };
  const delBtn = (del || uncollect) ? {
    dataset: uncollect ? { uncollect } : { del },
    classList: makeClassList(["del"]),
  } : null;
  const row = {
    dataset: Object.assign({}, play ? { play } : {}, bvid ? { bvid } : {}, album ? { album } : {}),
    style: {},
    offsetTop: 120,
    offsetHeight: 66,
    parentElement: host,
    classList: makeClassList(["trk", "card"]),
    getBoundingClientRect: () => ({ top: 200, bottom: 266, left: 12, right: 378, width: 366, height: 66 }),
    closest(sel) {
      if (sel === ".trk") return row;
      if (sel === ".tracklist") return host;
      return null;
    },
    querySelector(sel) {
      if (sel === ".q-next-btn") return qBtn;
      if (sel.includes(".del")) return delBtn;
      if (sel === ".trk-next-badge") return children.find((c) => c.className === "trk-next-badge") || null;
      return null;
    },
    appendChild(el) { el.parentNode = row; children.push(el); },
    removeChild(el) {
      const i = children.indexOf(el);
      if (i >= 0) children.splice(i, 1);
      el.parentNode = null;
    },
  };
  qBtn.parentElement = row;
  return { row, host, qBtn, delBtn };
}

test("app.js 点击 .addto / .q-next-btn / #pl-menu 绝不穿透到 [data-play] 触发播放", () => {
  let handler;
  let played = 0;
  let albumPlayed = 0;
  const playRow = { dataset: { play: "12" } };
  const ctx = vm.createContext({
    document: { addEventListener: (_, fn) => { handler = fn; }, body: {} },
    window: { __toast() {}, BiliPlayRoute: { findSong: () => ({ id: 12 }) } },
    playlist: [{ id: 12 }],
    albumQueueId: null,
    queueGeneration: 0,
    playSong() { played++; },
    playAlbum() { albumPlayed++; },
    refreshPlaylist: () => Promise.resolve(),
  });
  const start = appSrc.indexOf('  document.addEventListener("click"');
  const end = appSrc.indexOf("\n  });", start) + 6;
  vm.runInContext(appSrc.slice(start, end), ctx);

  // 点击加入歌单按钮：不触发播放
  handler({
    target: {
      closest(sel) {
        if (sel.includes(".addto")) return { dataset: { add: "12" } };
        if (sel === "[data-play]") return playRow;
        return null;
      },
    },
  });
  assert.equal(played, 0);
  assert.equal(albumPlayed, 0);

  // 点击下一首播放按钮：不触发播放
  handler({
    target: {
      closest(sel) {
        if (sel.includes(".q-next-btn")) return { dataset: { playNext: "" } };
        if (sel === "[data-play]") return playRow;
        return null;
      },
    },
  });
  assert.equal(played, 0);
  assert.equal(albumPlayed, 0);
});

test("#pl-menu 打开后点击外界被拦截无穿透，滑动外界屏幕立刻关闭，内部滚动不关闭", () => {
  const h = makePlMenuAndGestureHarness({ innerWidth: 390 });
  h.ctx.window.__openPlMenu({ top: 200, bottom: 266, left: 100, right: 200, centerX: 150 }, "song", { song: "42" });
  assert.equal(h.menu.hidden, false);

  // 保护窗内（< 280ms）点击外界：吞掉事件不穿透，菜单保持打开
  const earlyTap = h.dispatch("click", { target: { closest: () => null } });
  assert.equal(earlyTap.stopped, true);
  assert.equal(earlyTap.prevented, true);
  assert.equal(h.menu.hidden, false);

  // 内部触摸滑动不关闭菜单
  h.advance(400);
  const insideTarget = { _insideMenu: true, closest: () => h.menu };
  h.dispatch("touchstart", { target: insideTarget, touches: [{ clientX: 150, clientY: 220 }] });
  h.dispatch("touchmove", { target: insideTarget, touches: [{ clientX: 150, clientY: 280 }] });
  h.dispatch("touchend", { target: insideTarget, touches: [] });
  assert.equal(h.menu.hidden, false);

  // 外部触摸滑动 ≥ 10px 立刻关闭菜单（即使页面短到没有 scroll 事件）
  const outsideTarget = { closest: () => null };
  h.dispatch("touchstart", { target: outsideTarget, touches: [{ clientX: 50, clientY: 600 }] });
  h.dispatch("touchmove", { target: outsideTarget, touches: [{ clientX: 50, clientY: 575 }] });
  assert.equal(h.menu.hidden, true);

  // 重新打开并过保护窗后点击外界：拦截穿透并关闭
  h.ctx.window.__openPlMenu({ top: 200, bottom: 266, left: 100, right: 200, centerX: 150 }, "song", { song: "42" });
  h.advance(350);
  const outsideTap = h.dispatch("click", { target: outsideTarget });
  assert.equal(outsideTap.stopped, true);
  assert.equal(outsideTap.prevented, true);
  assert.equal(h.menu.hidden, true);
});

test("手机端左右滑动曲目行触发下一首播放并吞掉幽灵点击，纵向滚动不误触发", () => {
  const h = makePlMenuAndGestureHarness({ innerWidth: 390 });
  const { row, qBtn } = makeTrackRow({ play: "55", bvid: "BV1swipe5555" });

  // 向右滑 80px → 触发下一首播放
  h.dispatch("touchstart", { target: row, touches: [{ clientX: 60, clientY: 230 }] });
  h.dispatch("touchmove", { target: row, touches: [{ clientX: 140, clientY: 232 }] });
  assert.equal(row.classList.contains("trk-swiping"), true);
  assert.equal(row.classList.contains("trk-swipe-armed"), true);
  h.dispatch("touchend", { target: row, touches: [] });
  assert.equal(h.stats().playNextCalls.length, 1);
  assert.equal(h.stats().playNextCalls[0], qBtn);
  assert.ok(h.stats().ghostSwallowed.length >= 1);

  // 向左滑 75px → 同样触发下一首播放
  h.dispatch("touchstart", { target: row, touches: [{ clientX: 300, clientY: 230 }] });
  h.dispatch("touchmove", { target: row, touches: [{ clientX: 225, clientY: 232 }] });
  assert.equal(row.classList.contains("trk-swipe-armed"), true);
  h.dispatch("touchend", { target: row, touches: [] });
  assert.equal(h.stats().playNextCalls.length, 2);

  // 滑距不足阈值（30px）→ 回弹不触发
  h.dispatch("touchstart", { target: row, touches: [{ clientX: 100, clientY: 230 }] });
  h.dispatch("touchmove", { target: row, touches: [{ clientX: 130, clientY: 232 }] });
  h.dispatch("touchend", { target: row, touches: [] });
  assert.equal(h.stats().playNextCalls.length, 2);

  // 纵向滚动 → 锁为 scroll，不触发滑动也不触发长按
  h.dispatch("touchstart", { target: row, touches: [{ clientX: 120, clientY: 230 }] });
  h.dispatch("touchmove", { target: row, touches: [{ clientX: 125, clientY: 270 }] });
  h.advance(600);
  h.dispatch("touchend", { target: row, touches: [] });
  // 桌面端（> 900px）不触发手机端滑动与长按手势
  h.setWidth(1280);
  h.dispatch("touchstart", { target: row, touches: [{ clientX: 60, clientY: 230 }] });
  h.dispatch("touchmove", { target: row, touches: [{ clientX: 160, clientY: 232 }] });
  h.dispatch("touchend", { target: row, touches: [] });
  assert.equal(h.stats().playNextCalls.length, 2);
});

test("手机端长按曲目行打开加入歌单菜单，点击专辑收藏按钮不误触手势", () => {
  const h = makePlMenuAndGestureHarness({ innerWidth: 390 });
  const { row } = makeTrackRow({ play: "88", bvid: "BV1longp8888", del: "88" });

  // 长按 460ms 打开加入歌单（库内歌曲含删除选项）
  h.dispatch("touchstart", { target: row, touches: [{ clientX: 180, clientY: 230 }] });
  h.advance(470);
  assert.equal(h.menu.hidden, false);
  assert.equal(h.menu.dataset.mode, "song");
  assert.equal(h.menu.dataset.song, "88");
  assert.match(h.menu.innerHTML, /data-pm-remove="del"/);
  assert.ok(h.stats().ghostSwallowed.length >= 1);
  h.dispatch("touchend", { target: row, touches: [] });
  h.ctx.window.__hidePlMenu(true);

  // 专辑页曲目行长按：不含删除歌曲选项
  const albumRow = makeTrackRow({ play: "99", bvid: "BV1alb999999", album: "7", del: "" }).row;
  h.dispatch("touchstart", { target: albumRow, touches: [{ clientX: 180, clientY: 230 }] });
  h.advance(470);
  assert.equal(h.menu.hidden, false);
  assert.doesNotMatch(h.menu.innerHTML, /data-pm-remove/);
  h.dispatch("touchend", { target: albumRow, touches: [] });
  h.ctx.window.__hidePlMenu(true);

  // 按住专辑行内的收藏按钮：不触发长按弹窗
  const starBtn = {
    closest(sel) {
      if (sel.includes("button")) return starBtn;
      if (sel === ".trk") return albumRow;
      return null;
    },
  };
  h.dispatch("touchstart", { target: starBtn, touches: [{ clientX: 340, clientY: 230 }] });
  h.advance(600);
  assert.equal(h.menu.hidden, true);
  h.dispatch("touchend", { target: starBtn, touches: [] });

  // 推荐歌单行长按：mode="url"
  const recRow = makeTrackRow({ play: "", bvid: "BV1rec777777", del: "" }).row;
  h.dispatch("touchstart", { target: recRow, touches: [{ clientX: 180, clientY: 230 }] });
  h.advance(470);
  assert.equal(h.menu.hidden, false);
  assert.equal(h.menu.dataset.mode, "url");
  assert.equal(h.menu.dataset.bvid, "BV1rec777777");
});

test("back-stack 支持系统返回键关闭 #pl-menu，且移动端 CSS 隐藏防误触按钮并仅在专辑行保留收藏星标", () => {
  // 1) back-stack 集成验证
  const elements = {};
  for (const id of ["app", "login-modal", "mini-modal", "search-drop", "lyrics-panel", "queue-view", "q-drawer", "dev-pick", "up-panel", "pl-menu"]) {
    elements[id] = {
      dataset: { view: "home" },
      hidden: true,
      classList: makeClassList(["hidden"]),
    };
  }
  const observers = [], events = {}, entries = [null];
  let plClosed = 0;
  const ctx = {
    history: {
      state: null,
      pushState(s) { entries.push(s); this.state = s; },
      replaceState(s) { entries[entries.length - 1] = s; this.state = s; },
      back() { entries.pop(); this.state = entries.at(-1); events.popstate({ state: this.state }); },
    },
    document: {
      readyState: "complete",
      body: { classList: makeClassList() },
      getElementById: (id) => elements[id],
    },
    MutationObserver: class { constructor(cb) { observers.push(cb); } observe() {} },
    addEventListener: (name, fn) => { events[name] = fn; },
    __hidePlMenu() { plClosed++; elements["pl-menu"].hidden = true; },
  };
  ctx.window = ctx;
  vm.runInNewContext(backStackSrc, ctx);

  elements["pl-menu"].hidden = false;
  observers[0]();
  assert.equal(ctx.__backStackDepth(), 1);
  ctx.history.back();
  observers[0]();
  assert.equal(plClosed, 1);
  assert.equal(ctx.__backStackDepth(), 0);

  // 2) 移动端防误触 CSS 契约（兼容 CRLF / LF）
  const mobileIdx = cssSrc.indexOf("移动端工作室级 Apple 重塑");
  assert.ok(mobileIdx > 0);
  const desktopIdx = cssSrc.indexOf("桌面端工作室级 Apple 重塑", mobileIdx);
  const mobileBlock = cssSrc.slice(mobileIdx, desktopIdx > mobileIdx ? desktopIdx : undefined);
  assert.match(mobileBlock, /\.trk \.q-next-btn,\.trk \.addto,\.trk \.del\{display:none !important\}/);
  assert.match(mobileBlock, /\.trk:not\(\[data-album\]\):not\(\.trk-mini\) \.row-acts\{display:none !important\}/);
  assert.match(mobileBlock, /\.trk\[data-album\] \.row-acts \.star,\.trk\.trk-mini \.row-acts \.star\{display:grid;opacity:1\}/);
});

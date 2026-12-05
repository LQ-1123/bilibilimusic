const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const src = fs.readFileSync("app/web/static/v3.js", "utf8");

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add(...names) { names.forEach((n) => set.add(n)); },
    remove(...names) { names.forEach((n) => set.delete(n)); },
    toggle(name, force) {
      if (force === undefined) {
        if (set.has(name)) { set.delete(name); return false; }
        set.add(name); return true;
      }
      if (force) set.add(name);
      else set.delete(name);
      return !!force;
    },
    contains(name) { return set.has(name); },
  };
}

function makeElement(tag, { id = "", classes = [], rect = { left: 0, top: 0, width: 390, height: 844, right: 390, bottom: 844 }, parent = null, hidden = false } = {}) {
  const listeners = { capture: new Map(), bubble: new Map() };
  const children = [];
  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id,
    hidden,
    dataset: {},
    style: {
      _props: Object.create(null),
      setProperty(k, v) { this._props[k] = String(v); },
      removeProperty(k) { delete this._props[k]; },
    },
    classList: makeClassList(classes),
    children,
    parentNode: parent,
    scrollTop: 0,
    get offsetWidth() { return rect.width; },
    getAttribute(name) {
      if (name === "src") return this.src || "";
      return null;
    },
    setAttribute(name, val) { this[name] = val; },
    removeAttribute(name) { delete this[name]; },
    appendChild(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    remove() {
      if (this.parentNode && this.parentNode.children) {
        const i = this.parentNode.children.indexOf(this);
        if (i !== -1) this.parentNode.children.splice(i, 1);
      }
      this.parentNode = null;
    },
    cloneNode() {
      const c = makeElement(tag, { classes: [] });
      c.children = children.map((ch) => ch.cloneNode(true));
      c.children.forEach((ch) => { ch.parentNode = c; });
      return c;
    },
    getBoundingClientRect() { return { ...rect }; },
    querySelector(sel) {
      const list = this.querySelectorAll(sel);
      return list[0] || null;
    },
    querySelectorAll(sel) {
      const selectors = sel.split(",").map((s) => s.trim()).filter(Boolean);
      const out = [];
      const walk = (node) => {
        for (const ch of node.children || []) {
          if (selectors.some((s) => matchesSimple(ch, s))) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    },
    closest(sel) {
      const selectors = sel.split(",").map((s) => s.trim()).filter(Boolean);
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (selectors.some((s) => matchesSimple(cur, s))) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    addEventListener(type, fn, opts) {
      const cap = opts === true || !!(opts && opts.capture);
      const map = cap ? listeners.capture : listeners.bubble;
      if (!map.has(type)) map.set(type, []);
      map.get(type).push(fn);
    },
    _listeners: listeners,
  };
  if (parent && parent.children) parent.children.push(el);
  return el;
}

function matchesSimple(el, sel) {
  if (!el || el.nodeType !== 1) return false;
  if (sel.startsWith("#")) return el.id === sel.slice(1);
  if (sel.startsWith(".")) return el.classList.contains(sel.slice(1));
  return el.tagName.toLowerCase() === sel.toLowerCase();
}

function setup({ reducedMotion = false, initialOpen = false, scrollTop = 0 } = {}) {
  let now = 10000;
  let nextRafId = 1;
  const rafQueue = new Map();
  const timers = new Map();
  let nextTimerId = 1;

  const body = makeElement("body", { classes: initialOpen ? ["ly-open"] : [] });
  const app = makeElement("div", { id: "app", rect: { left: 0, top: 0, width: 390, height: 844, right: 390, bottom: 844 }, parent: body });
  const underItem = makeElement("div", { id: "underlying-song", rect: { left: 16, top: 700, width: 358, height: 60, right: 374, bottom: 760 }, parent: app });

  const playerBar = makeElement("footer", { id: "player-bar", rect: { left: 12, top: 704, width: 366, height: 58, right: 378, bottom: 762 }, parent: app });
  const playerCover = makeElement("img", { id: "player-cover", rect: { left: 26, top: 713, width: 40, height: 40, right: 66, bottom: 753 }, parent: playerBar });
  playerCover.src = "https://example.com/cover.jpg";
  const btnToggle = makeElement("button", { id: "btn-toggle", rect: { left: 300, top: 714, width: 38, height: 38, right: 338, bottom: 752 }, parent: playerBar });

  const lyricsPanel = makeElement("div", {
    id: "lyrics-panel",
    classes: initialOpen ? [] : ["hidden"],
    rect: { left: 0, top: 0, width: 390, height: 844, right: 390, bottom: 844 },
    parent: app,
  });
  const closeBtn = makeElement("button", { id: "btn-lyrics-close", parent: lyricsPanel });
  const coverBig = makeElement("img", { id: "lyrics-cover-big", rect: { left: 45, top: 120, width: 300, height: 300, right: 345, bottom: 420 }, parent: lyricsPanel });
  coverBig.src = "https://example.com/cover.jpg";
  const coverSmall = makeElement("img", { id: "lyrics-cover", rect: { left: 24, top: 44, width: 54, height: 54, right: 78, bottom: 98 }, parent: lyricsPanel });
  coverSmall.src = "https://example.com/cover.jpg";
  const herosong = makeElement("div", { classes: ["l-herosong"], rect: { left: 45, top: 436, width: 300, height: 50, right: 345, bottom: 486 }, parent: lyricsPanel });
  const lBottom = makeElement("div", { classes: ["l-bottom"], rect: { left: 45, top: 560, width: 300, height: 220, right: 345, bottom: 780 }, parent: lyricsPanel });
  const lyricsScroll = makeElement("div", { id: "lyrics-scroll", rect: { left: 45, top: 110, width: 300, height: 430, right: 345, bottom: 540 }, parent: lyricsPanel });
  lyricsScroll.scrollTop = scrollTop;
  const btnLyrics = makeElement("button", { id: "btn-lyrics", classes: initialOpen ? ["on"] : [] });

  const byId = {
    app,
    "underlying-song": underItem,
    "player-bar": playerBar,
    "player-cover": playerCover,
    "btn-toggle": btnToggle,
    "lyrics-panel": lyricsPanel,
    "btn-lyrics-close": closeBtn,
    "lyrics-cover-big": coverBig,
    "lyrics-cover": coverSmall,
    "lyrics-scroll": lyricsScroll,
    "btn-lyrics": btnLyrics,
  };

  const windowListeners = { capture: new Map(), bubble: new Map() };
  const docListeners = { capture: new Map(), bubble: new Map() };

  function dispatch(target, type, init = {}) {
    const path = [];
    let cur = target;
    while (cur) { path.unshift(cur); cur = cur.parentNode; }
    const ev = {
      type,
      target,
      currentTarget: null,
      pointerId: init.pointerId ?? 1,
      pointerType: init.pointerType ?? "touch",
      button: init.button ?? 0,
      clientX: init.clientX ?? 0,
      clientY: init.clientY ?? 0,
      touches: init.touches || [{ clientX: init.clientX ?? 0, clientY: init.clientY ?? 0 }],
      cancelable: init.cancelable ?? true,
      defaultPrevented: false,
      propagationStopped: false,
      immediateStopped: false,
      preventDefault() { if (this.cancelable) this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
      stopImmediatePropagation() { this.propagationStopped = true; this.immediateStopped = true; },
    };
    const invoke = (holder, phaseMap) => {
      const fns = (phaseMap.get(type) || []).slice();
      for (const fn of fns) {
        if (ev.immediateStopped) break;
        ev.currentTarget = holder;
        fn.call(holder, ev);
      }
    };
    // Capture: window -> document -> ancestors -> target
    invoke(context.window, windowListeners.capture);
    if (!ev.propagationStopped) invoke(context.document, docListeners.capture);
    for (let i = 0; i < path.length && !ev.propagationStopped; i++) {
      invoke(path[i], path[i]._listeners.capture);
    }
    // Bubble: target -> ancestors -> document -> window
    for (let i = path.length - 1; i >= 0 && !ev.propagationStopped; i--) {
      invoke(path[i], path[i]._listeners.bubble);
    }
    if (!ev.propagationStopped) invoke(context.document, docListeners.bubble);
    if (!ev.propagationStopped) invoke(context.window, windowListeners.bubble);
    return ev;
  }

  let toggleLyricsCalls = 0;
  let closeBtnClicks = 0;
  let resetQueueCalls = 0;

  closeBtn.addEventListener("click", () => {
    closeBtnClicks++;
    context.__hidePanel(lyricsPanel);
    btnLyrics.classList.remove("on");
  });

  const context = vm.createContext({
    Date: { now: () => now },
    performance: { now: () => now },
    Math,
    Number,
    String,
    Array,
    Object,
    isFinite,
    innerWidth: 390,
    innerHeight: 844,
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timers.set(id, { fn, at: now + (ms || 0) });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    requestAnimationFrame(fn) {
      const id = nextRafId++;
      rafQueue.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) { rafQueue.delete(id); },
    matchMedia(q) {
      return {
        matches: q.includes("prefers-reduced-motion") ? reducedMotion : (q.includes("max-width: 900px") ? true : false),
      };
    },
    getComputedStyle(el) {
      return {
        display: el && el.hidden ? "none" : "block",
        borderRadius: el && el.id === "player-cover" ? "10px" : "16px",
        gridTemplateColumns: "", gridTemplateAreas: "", gridArea: "",
        alignItems: "", justifyContent: "", flexDirection: "", flex: "", minWidth: "",
        gap: "", padding: "", width: "40px", height: "40px", minHeight: "",
        backgroundColor: "", color: "", fontSize: "", fontWeight: "", lineHeight: "",
        overflow: "", textOverflow: "", whiteSpace: "",
      };
    },
    document: {
      body,
      createElement(tag) { return makeElement(tag); },
      getElementById(id) { return byId[id] || null; },
      querySelector(sel) { return sel === ".l-herosong" ? herosong : (sel === ".l-bottom" ? lBottom : null); },
      addEventListener(type, fn, opts) {
        const cap = opts === true || !!(opts && opts.capture);
        const map = cap ? docListeners.capture : docListeners.bubble;
        if (!map.has(type)) map.set(type, []);
        map.get(type).push(fn);
      },
    },
    $: (id) => byId[id] || null,
    reduceMotion: () => reducedMotion,
    syncUpOpen: () => {},
    toggleLyrics() {
      toggleLyricsCalls++;
      const opening = lyricsPanel.classList.contains("hidden") || context.__isLyricsClosing();
      if (opening) context.__showPanel(lyricsPanel);
      else context.__hidePanel(lyricsPanel);
      body.classList.toggle("ly-open", opening);
      btnLyrics.classList.toggle("on", opening);
    },
    __resetQueueView() { resetQueueCalls++; },
    addEventListener(type, fn, opts) {
      const cap = opts === true || !!(opts && opts.capture);
      const map = cap ? windowListeners.capture : windowListeners.bubble;
      if (!map.has(type)) map.set(type, []);
      map.get(type).push(fn);
    },
  });
  context.window = context;

  const morphStart = src.indexOf("  // ---------- 手机端穿透点击抑制");
  const morphEnd = src.indexOf("  // ---------- UP 主作品页");
  const barTapStart = src.indexOf("  // ---------- 点播放胶囊 → 跟手按下反馈");
  const barTapEnd = src.indexOf("  // ---------- 手机端播放页：封面 ↔ 歌词 ↔ 队列");
  const pullStart = src.indexOf("    // 手机端在播放页空白/顶部/未滚动到顶的列表处下滑时");
  const pullEnd = src.indexOf("  })();\r\n\r\n  // ---------- 歌词页控制条", pullStart) !== -1
    ? src.indexOf("  })();\r\n\r\n  // ---------- 歌词页控制条", pullStart)
    : src.indexOf("  })();\n\n  // ---------- 歌词页控制条", pullStart);

  assert.notEqual(morphStart, -1, "morphStart slice marker found");
  assert.notEqual(morphEnd, -1, "morphEnd slice marker found");
  assert.notEqual(barTapStart, -1, "barTapStart slice marker found");
  assert.notEqual(barTapEnd, -1, "barTapEnd slice marker found");
  assert.notEqual(pullStart, -1, "pullStart slice marker found");
  assert.notEqual(pullEnd, -1, "pullEnd slice marker found");

  const code = [
    src.slice(morphStart, morphEnd),
    src.slice(barTapStart, barTapEnd),
    "(function () { var panel = $('lyrics-panel'); function clearFly() {}",
    src.slice(pullStart, pullEnd),
    "})();",
  ].join("\n");

  vm.runInContext(code, context);

  return {
    context,
    body,
    underItem,
    playerBar,
    btnToggle,
    lyricsPanel,
    lyricsScroll,
    coverBig,
    btnLyrics,
    dispatch,
    advance(ms) {
      now += ms;
      for (const [id, t] of Array.from(timers.entries())) {
        if (t.at <= now) { timers.delete(id); t.fn(); }
      }
    },
    stepRaf(steps = 1, dt = 16) {
      for (let i = 0; i < steps; i++) {
        now += dt;
        const batch = Array.from(rafQueue.entries());
        rafQueue.clear();
        for (const [, fn] of batch) fn(now);
      }
    },
    counts: () => ({ toggleLyricsCalls, closeBtnClicks, resetQueueCalls }),
  };
}

test("tapping #player-bar opens #lyrics-panel and blocks mobile click-through to underlying item", () => {
  const s = setup();
  let underClicks = 0;
  s.underItem.addEventListener("click", () => { underClicks++; });

  s.dispatch(s.playerBar, "touchstart", { clientX: 150, clientY: 730 });
  s.dispatch(s.playerBar, "pointerdown", { clientX: 150, clientY: 730 });
  const upEv = s.dispatch(s.playerBar, "pointerup", { clientX: 150, clientY: 730 });
  const touchEndEv = s.dispatch(s.playerBar, "touchend", { clientX: 150, clientY: 730 });
  // Browser fallback click hits underlying element because player-bar & lyrics-panel.morphing have pointer-events:none
  const ghostClickEv = s.dispatch(s.underItem, "click", { clientX: 150, clientY: 730 });

  assert.equal(s.counts().toggleLyricsCalls, 1);
  assert.equal(upEv.propagationStopped, true);
  assert.equal(touchEndEv.defaultPrevented, true);
  assert.equal(ghostClickEv.defaultPrevented, true);
  assert.equal(underClicks, 0);
  assert.equal(s.lyricsPanel.classList.contains("hidden"), false);
});

test("tapping a control button inside #player-bar does not open lyrics or swallow button click", () => {
  const s = setup();
  let btnClicks = 0;
  s.btnToggle.addEventListener("click", () => { btnClicks++; });

  s.dispatch(s.btnToggle, "touchstart", { clientX: 315, clientY: 730 });
  s.dispatch(s.btnToggle, "pointerdown", { clientX: 315, clientY: 730 });
  s.dispatch(s.btnToggle, "pointerup", { clientX: 315, clientY: 730 });
  const touchEndEv = s.dispatch(s.btnToggle, "touchend", { clientX: 315, clientY: 730 });
  const clickEv = s.dispatch(s.btnToggle, "click", { clientX: 315, clientY: 730 });

  assert.equal(s.counts().toggleLyricsCalls, 0);
  assert.equal(touchEndEv.defaultPrevented, false);
  assert.equal(clickEv.defaultPrevented, false);
  assert.equal(btnClicks, 1);
});

test("a brand-new pointerdown clears the ghost-click guard so the next tap works immediately", () => {
  const s = setup();
  let underClicks = 0;
  s.underItem.addEventListener("click", () => { underClicks++; });

  s.dispatch(s.playerBar, "pointerdown", { clientX: 150, clientY: 730 });
  s.dispatch(s.playerBar, "pointerup", { clientX: 150, clientY: 730 });

  // New genuine user tap starts with pointerdown
  s.dispatch(s.underItem, "pointerdown", { clientX: 150, clientY: 730, pointerId: 2 });
  s.dispatch(s.underItem, "pointerup", { clientX: 150, clientY: 730, pointerId: 2 });
  const clickEv = s.dispatch(s.underItem, "click", { clientX: 150, clientY: 730 });

  assert.equal(clickEv.defaultPrevented, false);
  assert.equal(underClicks, 1);
});

test("holding partial downward drag scrubs morph proportionally and moving back up reverses progress", () => {
  const s = setup({ initialOpen: true });

  s.dispatch(s.lyricsPanel, "pointerdown", { clientX: 180, clientY: 200 });
  // Move past lock threshold (dy = 12)
  s.dispatch(s.lyricsPanel, "pointermove", { clientX: 180, clientY: 212 });
  assert.equal(s.lyricsPanel.classList.contains("morphing"), true);
  assert.equal(s.body.classList.contains("ly-morphing"), true);
  assert.equal(s.lyricsPanel.style.clipPath, "inset(0.0px 0.0px 0.0px 0.0px round 0.0px)");

  // Drag downward halfway across span (~405px * 0.5 = 202px)
  s.advance(16);
  s.dispatch(s.lyricsPanel, "pointermove", { clientX: 180, clientY: 414 });
  const clipMid = s.lyricsPanel.style.clipPath;
  assert.match(clipMid, /^inset\([1-9]\d*\.\dpx /);
  const midInsetTop = parseFloat(clipMid.match(/^inset\(([\d.]+)px /)[1]);
  assert.ok(midInsetTop > 100 && midInsetTop < 600, `expected partial inset top, got ${midInsetTop}`);
  assert.ok(parseFloat(s.coverBig.parentNode ? s.lyricsPanel.querySelector(".l-herosong").style.opacity : "0") < 1);

  // Drag back upward toward origin -> morph opens back up proportionally
  s.advance(16);
  s.dispatch(s.lyricsPanel, "pointermove", { clientX: 180, clientY: 260 });
  const backInsetTop = parseFloat(s.lyricsPanel.style.clipPath.match(/^inset\(([\d.]+)px /)[1]);
  assert.ok(backInsetTop < midInsetTop, `expected inset top to decrease (${backInsetTop} < ${midInsetTop})`);
});

test("releasing a small downward drag after pausing springs smoothly back open and suppresses trailing click", () => {
  const s = setup({ initialOpen: true });
  let coverClicks = 0;
  s.coverBig.addEventListener("click", () => { coverClicks++; });

  s.dispatch(s.lyricsPanel, "pointerdown", { clientX: 180, clientY: 200 });
  s.dispatch(s.lyricsPanel, "pointermove", { clientX: 180, clientY: 212 });
  s.advance(16);
  s.dispatch(s.lyricsPanel, "pointermove", { clientX: 180, clientY: 252 }); // 40px < 28% of 405px
  s.advance(120); // finger paused -> velocity decays to 0
  s.dispatch(s.lyricsPanel, "pointerup", { clientX: 180, clientY: 252 });

  const touchEndEv = s.dispatch(s.lyricsPanel, "touchend", { clientX: 180, clientY: 252 });
  const clickEv = s.dispatch(s.coverBig, "click", { clientX: 180, clientY: 252 });
  assert.equal(touchEndEv.defaultPrevented, true);
  assert.equal(clickEv.defaultPrevented, true);
  assert.equal(coverClicks, 0);

  // Step RAF until spring settles back open
  s.stepRaf(50, 16);
  assert.equal(s.lyricsPanel.classList.contains("hidden"), false);
  assert.equal(s.lyricsPanel.classList.contains("morphing"), false);
  assert.equal(s.body.classList.contains("ly-open"), true);
});

test("releasing past threshold or brisk flick finishes morph to hidden and blocks underlying click-through", () => {
  const s = setup({ initialOpen: true });
  let underClicks = 0;
  s.underItem.addEventListener("click", () => { underClicks++; });

  s.dispatch(s.lyricsPanel, "pointerdown", { clientX: 180, clientY: 200 });
  s.dispatch(s.lyricsPanel, "pointermove", { clientX: 180, clientY: 212 });
  s.advance(16);
  s.dispatch(s.lyricsPanel, "pointermove", { clientX: 180, clientY: 360 }); // 148px > 28% of 405px
  s.dispatch(s.lyricsPanel, "pointerup", { clientX: 180, clientY: 360 });

  // Synthesized click landing underneath while panel is morphing closed
  const clickEv = s.dispatch(s.underItem, "click", { clientX: 180, clientY: 360 });
  assert.equal(clickEv.defaultPrevented, true);
  assert.equal(underClicks, 0);

  // Step RAF until morph finishes closing
  s.stepRaf(50, 16);
  assert.equal(s.lyricsPanel.classList.contains("hidden"), true);
  assert.equal(s.lyricsPanel.classList.contains("morphing"), false);
  assert.equal(s.body.classList.contains("ly-open"), false);
  assert.equal(s.btnLyrics.classList.contains("on"), false);
  assert.equal(s.counts().resetQueueCalls, 1);
});

test("pointercancel mid-drag springs back open and clears morphing state", () => {
  const s = setup({ initialOpen: true });

  s.dispatch(s.lyricsPanel, "pointerdown", { clientX: 180, clientY: 200 });
  s.dispatch(s.lyricsPanel, "pointermove", { clientX: 180, clientY: 212 });
  s.advance(16);
  s.dispatch(s.lyricsPanel, "pointermove", { clientX: 180, clientY: 320 });
  assert.equal(s.lyricsPanel.classList.contains("morphing"), true);

  s.dispatch(s.lyricsPanel, "pointercancel", { clientX: 180, clientY: 320 });
  s.stepRaf(50, 16);
  assert.equal(s.lyricsPanel.classList.contains("hidden"), false);
  assert.equal(s.lyricsPanel.classList.contains("morphing"), false);
});

test("dragging down inside scrolled lyrics list (scrollTop > 2) does not initiate morph dismiss", () => {
  const s = setup({ initialOpen: true, scrollTop: 80 });

  s.dispatch(s.lyricsScroll, "pointerdown", { clientX: 180, clientY: 200 });
  s.dispatch(s.lyricsScroll, "pointermove", { clientX: 180, clientY: 320 });
  s.dispatch(s.lyricsScroll, "pointerup", { clientX: 180, clientY: 320 });

  assert.equal(s.lyricsPanel.classList.contains("morphing"), false);
  assert.equal(s.lyricsPanel.classList.contains("hidden"), false);
});

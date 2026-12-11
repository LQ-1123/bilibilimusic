const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const appSrc = fs.readFileSync("app/web/static/app.js", "utf8");

function buildQueueHarness(init = {}) {
  const storage = new Map(Object.entries(init.storage || {}));
  let cancelPreloadCount = 0;
  let saveCalls = 0;
  let renderCount = 0;
  const playedLocal = [];
  const playedStreams = [];

  const ctx = {
    playlist: (init.playlist || []).slice(),
    current: init.current === undefined ? -1 : init.current,
    albumQueueId: init.albumQueueId === undefined ? null : init.albumQueueId,
    chainOrder: [],
    queueDisplayItems: [],
    extQueueSeq: 0,
    recActive: !!init.recActive,
    mixedRadio: !!init.mixedRadio,
    recAudio: init.recAudio || null,
    audio: init.audio || { src: init.audioSrc || "" },
    crossfade: init.crossfade || null,
    trialPreload: init.trialPreload || { song: { bvid: "OLD" } },
    plannedRadioSlots: [],
    plannedContinueRadio: [],
    radioLoading: false,
    radioMode: () => "0",
    radioOn: () => false,
    escapeHtml: (s) => String(s || ""),
    fmt: () => "3:00",
    _qRowCover: () => "",
    _qRowMore: () => "",
    syncQueuePills() {},
    closeQueueMenu() {},
    cancelPreload() { cancelPreloadCount++; },
    saveSession() { saveCalls++; },
    playSong(s) { playedLocal.push(s); },
    fetchSongs: async () => [],
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    window: {
      __trialQueue: init.trialQueue || null,
      BiliPlayRoute: {
        findSong: (arr, id) => arr.find((s) => String(s.id) === String(id)) || null,
      },
      playStream(bvid, meta) { playedStreams.push({ bvid, meta }); },
    },
    document: {
      body: { classList: { add() {}, remove() {}, contains: () => false } },
      querySelectorAll: (sel) => (sel === '[data-qlist="main"]' ? [{ innerHTML: "" }] : []),
      addEventListener() {},
    },
    navigator: {},
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => fn(),
    cancelAnimationFrame() {},
  };
  ctx.window.addEventListener = () => {};

  vm.createContext(ctx);
  vm.runInContext(
    appSrc.slice(appSrc.indexOf("  function queueEntryKey("), appSrc.indexOf("  function syncTrialShuffle(")),
    ctx
  );
  vm.runInContext(
    appSrc.slice(appSrc.indexOf("  function renderQueue()"), appSrc.indexOf("  function _qRowMore()")),
    ctx
  );
  vm.runInContext(
    appSrc.slice(appSrc.indexOf("  function planChain()"), appSrc.indexOf("  // ---------- 会话记忆")),
    ctx
  );
  vm.runInContext(
    appSrc.slice(appSrc.indexOf("  // ---------- 下一首播放（＋）"), appSrc.indexOf('  var qdClose = $("q-drawer-close");')),
    ctx
  );

  const origRender = ctx.renderQueue;
  ctx.renderQueue = function () {
    renderCount++;
    return origRender.apply(this, arguments);
  };
  ctx.planChain();

  return {
    ctx,
    stats: () => ({ cancelPreloadCount, saveCalls, renderCount, playedLocal, playedStreams }),
  };
}

test("下一首播放：顺序模式插入到当前曲目之后，支持在线新曲与连续插队", () => {
  const s1 = { id: 1, bvid: "BV1", title: "A" };
  const s2 = { id: 2, bvid: "BV2", title: "B" };
  const s3 = { id: 3, bvid: "BV3", title: "C" };
  const { ctx, stats } = buildQueueHarness({
    playlist: [s1, s2, s3],
    current: 0,
    audioSrc: "http://127.0.0.1/stream/1",
  });

  // 把已在队尾的 C 移到下一首播放
  assert.equal(ctx.playNextSong(s3), "queued");
  assert.deepEqual(ctx.playlist.map((s) => s.id), [1, 3, 2]);
  assert.equal(ctx.current, 0);
  assert.equal(ctx.chainNextIndex(1), 1); // 下一首是 C
  assert.equal(stats().cancelPreloadCount, 1);

  // 再把一首未收藏的在线曲目插到下一首播放（应挤在 C 前面，即 current + 1）
  assert.equal(ctx.playNextSong({ bvid: "BV999", title: "Online Track", artist: "UP" }), "queued");
  assert.equal(ctx.playlist.length, 4);
  assert.equal(ctx.playlist[1].bvid, "BV999");
  assert.ok(ctx.playlist[1]._qkey);
  assert.equal(ctx.chainNextIndex(1), 1);
  assert.equal(ctx.playlist[ctx.chainNextIndex(1)].bvid, "BV999");
  assert.equal(ctx.queueDisplayItems[1].bvid, "BV999");

  // 正在播放的当前曲点击＋不重排
  assert.equal(ctx.playNextSong(s1), "current");
});

test("下一首播放：随机模式不打乱其余随机链，直接插在当前歌后一位", () => {
  const songs = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }];
  const { ctx } = buildQueueHarness({
    playlist: songs.slice(),
    current: 2,
    audioSrc: "http://127.0.0.1/stream/3",
    storage: { bmShuffle: "1" },
  });

  const beforeOrder = ctx.chainOrder.slice();
  assert.equal(beforeOrder[0], 3);
  const lastId = beforeOrder[beforeOrder.length - 1];
  assert.equal(ctx.playNextSong({ id: lastId }), "queued");
  assert.equal(ctx.chainOrder[0], 3);
  assert.equal(ctx.chainOrder[1], lastId);
  assert.equal(ctx.playlist[ctx.chainNextIndex(1)].id, lastId);
});

test("下一首播放：试听队列模式下插入到 q.i + 1 并使 trialPreload 失效；空队列/空闲态仅入队不幽灵起播", () => {
  const items = [{ bvid: "BV1", title: "1" }, { bvid: "BV2", title: "2" }];
  const tq = { items, i: 0 };
  const { ctx } = buildQueueHarness({
    recActive: true,
    trialQueue: tq,
    trialPreload: { song: items[1] },
  });

  assert.equal(ctx.playNextSong({ bvid: "BV3", title: "3" }), "queued");
  assert.deepEqual(tq.items.map((x) => x.bvid), ["BV1", "BV3", "BV2"]);
  assert.equal(ctx.trialPreload, null);

  // 空队列/空闲态点＋：只插入队列首位，绝不自动出声或幽灵播放
  const idle = buildQueueHarness({ playlist: [], current: -1 });
  assert.equal(idle.ctx.playNextSong({ bvid: "BV10", title: "IdleSong" }), "queued");
  assert.equal(idle.ctx.playlist.length, 1);
  assert.equal(idle.ctx.playlist[0].bvid, "BV10");
  assert.equal(idle.ctx.current, -1);
  assert.equal(idle.ctx.queueDisplayItems.length, 1);
  assert.equal(idle.stats().playedLocal.length, 0);
  assert.equal(idle.stats().playedStreams.length, 0);
});

test("队列拖动重排：顺序、随机与试听队列均可调整顺序并保持当前曲游标准确", () => {
  const songs = [{ id: 1, title: "A" }, { id: 2, title: "B" }, { id: 3, title: "C" }, { id: 4, title: "D" }];
  const { ctx } = buildQueueHarness({
    playlist: songs.slice(),
    current: 0,
    audioSrc: "http://127.0.0.1/stream/1",
  });

  // 拖动第 4 首 D(idx 3) 到第 2 首 B(idx 1) 位置
  assert.equal(ctx.reorderQueueItem(3, 1), true);
  assert.deepEqual(Array.from(ctx.playlist, (s) => s.id), [1, 4, 2, 3]);
  assert.equal(ctx.current, 0);
  assert.equal(ctx.playlist[ctx.chainNextIndex(1)].id, 4);

  // 正在播放行不允许被拖动
  assert.equal(ctx.reorderQueueItem(0, 2), false);

  // 随机模式拖动重排
  const shuf = buildQueueHarness({
    playlist: songs.slice(),
    current: 0,
    audioSrc: "http://127.0.0.1/stream/1",
    storage: { bmShuffle: "1" },
  });
  const targetId = shuf.ctx.queueDisplayItems[3].id;
  assert.equal(shuf.ctx.reorderQueueItem(3, 1), true);
  assert.equal(shuf.ctx.chainOrder[1], targetId);
  assert.equal(shuf.ctx.playlist[shuf.ctx.chainNextIndex(1)].id, targetId);

  // 试听队列拖动重排（保留末尾电台条目）
  const tItems = [
    { bvid: "A", title: "A" },
    { bvid: "B", title: "B" },
    { bvid: "C", title: "C" },
    { bvid: "R", title: "R", radio: true },
  ];
  const tq = { items: tItems, i: 0 };
  const trial = buildQueueHarness({ recActive: true, trialQueue: tq });
  assert.equal(trial.ctx.reorderQueueItem(2, 1), true);
  assert.deepEqual(tq.items.map((x) => x.bvid), ["A", "C", "B", "R"]);
  assert.equal(tq.i, 0);
});

test("所有歌曲列表与卡片模板均包含＋（下一首播放）按钮，且加入歌单按钮不再使用纯 ＋ 文字", () => {
  const templates = [
    "app/web/templates/partials/songs.html",
    "app/web/templates/partials/album_tracks.html",
    "app/web/templates/partials/daily_columns.html",
    "app/web/templates/partials/rec_genre_tracks.html",
    "app/web/templates/partials/search_detail.html",
    "app/web/templates/partials/web_search.html",
    "app/web/templates/partials/artist_songs.html",
    "app/web/templates/partials/up_videos.html",
    "app/web/templates/partials/history_view.html",
    "app/web/templates/partials/recent_rack.html",
    "app/web/templates/partials/recommend_shelves.html",
    "app/web/templates/partials/genre_shelves.html",
  ];
  for (const path of templates) {
    const src = fs.readFileSync(path, "utf8");
    assert.match(src, /class="q-next-btn/, `${path} 缺少 .q-next-btn`);
    assert.match(src, /data-play-next/, `${path} 缺少 data-play-next`);
    assert.match(src, /__playNextFromBtn/, `${path} 缺少 __playNextFromBtn`);
  }
  const songsSrc = fs.readFileSync("app/web/templates/partials/songs.html", "utf8");
  const albumSrc = fs.readFileSync("app/web/templates/partials/album_tracks.html", "utf8");
  assert.doesNotMatch(songsSrc, /data-add="[^"]*">＋</);
  assert.doesNotMatch(albumSrc, /data-add="[^"]*">＋</);
});

test("__playNextFromBtn 从父级行读取标题与封面，不误读自身 data-bvid / title", () => {
  const { ctx } = buildQueueHarness({
    recActive: true,
    trialQueue: { items: [{ bvid: "BV0", title: "PlayingNow" }], i: 0 },
  });
  const row = {
    dataset: { bvid: "BV123" },
    title: "Real Song Title",
    closest(sel) { return sel.includes("[data-bvid]") ? row : null; },
    querySelector(sel) {
      if (sel.includes(".t1")) return { textContent: "Real Song Title" };
      if (sel.includes(".t2")) return { textContent: "Real Artist" };
      if (sel === "img") return { src: "https://i0.hdslb.com/cover.jpg" };
      return null;
    },
  };
  const btn = {
    dataset: { bvid: "BV123", artist: "Real Artist" },
    title: "下一首播放",
    classList: { remove() {}, add() {} },
    innerHTML: "",
    parentElement: row,
    closest() { return btn; },
  };
  ctx.window.__playNextFromBtn(btn);
  const queued = ctx.window.__trialQueue.items[1];
  assert.equal(queued.title, "Real Song Title");
  assert.equal(queued.artist, "Real Artist");
  assert.equal(queued.cover, "https://i0.hdslb.com/cover.jpg");
});

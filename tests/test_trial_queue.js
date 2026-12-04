const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const ui = fs.readFileSync("app/web/static/v3.js", "utf8");
const player = fs.readFileSync("app/web/static/app.js", "utf8");

function setup(search, hasQueue = true) {
  const rows = ["BV1", "BV2", "BV3"].map((bvid, i) => ({
    dataset: { bvid, artist: "Artist " + i },
    querySelector(selector) {
      if (selector === "img") return { src: "cover" + i };
      return selector.split(",").some(s => s.trim() === (search ? ".sd-t" : ".t1"))
        ? { textContent: "Song " + i } : null;
    },
    closest() { return scope; },
  }));
  const scope = { querySelectorAll: () => rows };
  const context = vm.createContext({
    window: { __hasPlaybackQueue: () => hasQueue }, recActive: true, recAudio: {},
    mixedRadio: false, radioRequest: 0, radioOn: () => false,
    trialPreload: null,
    mirror: null,   // app.js 的镜像态开关（#29）；skip() 切片执行时需要这个初始值
    stopTrial() { throw new Error("Unexpected switch to library"); },
  });
  context.window.playStream = (bvid, meta) => { context.playing = { bvid, ...meta }; };
  context.playStream = context.window.playStream;
  vm.runInContext(ui.slice(ui.indexOf("  window.__trialQueue = null;"), ui.indexOf("  // 歌单增删改后")), context);
  const skipStart = player.indexOf("  function skip(");
  vm.runInContext(player.slice(skipStart, player.indexOf('  document.addEventListener("click"', skipStart)), context);
  return { context, rows };
}

for (const search of [false, true]) {
  test((search ? "search" : "recommendation") + " queue supports next, previous and wraparound", () => {
    const { context, rows } = setup(search);
    context.window.playRecRow(rows[0]);
    context.skip(1);
    assert.equal(context.playing.bvid, "BV2");
    assert.equal(context.playing.title, "Song 1");
    assert.equal(context.playing.artist, "Artist 1");
    context.skip(-1);
    assert.equal(context.playing.bvid, "BV1");
    context.skip(-1);
    assert.equal(context.playing.bvid, "BV3");
  });
}

test("search dropdown clicks establish their own queue", () => {
  const { context, rows } = setup(true);
  context.window.playRecRow(rows[2]);
  context.playRecRow = context.window.playRecRow;
  context.close = () => {};
  context.web = { addEventListener: (_, fn) => { context.click = fn; } };
  const start = ui.indexOf('    web.addEventListener("click"');
  vm.runInContext(ui.slice(start, ui.indexOf('    document.addEventListener("click"', start)), context);
  context.click({ target: { closest: selector => selector === ".sd-row" ? rows[0] : null } });
  context.skip(1);
  assert.equal(context.playing.bvid, "BV2");
});

test("online track ending advances the active queue", () => {
  const { context, rows } = setup(false);
  context.window.playRecRow(rows[0]);
  context.recAudio.dataset = { bvid: "BV1" };
  context.bvid = "BV1";
  context.resetRecButtons = () => {};
  context.setPlayerToggle = () => {};
  context.audioA = context.audioB = { paused: true };
  context.document = { body: { classList: { remove() {} } } };
  context.recAudio.addEventListener = (_, fn) => { context.ended = fn; };
  const start = player.indexOf('    var startedAudio = recAudio;');
  vm.runInContext(player.slice(start, player.indexOf('    recAudio.addEventListener("error"', start)), context);
  context.ended();
  assert.equal(context.playing.bvid, "BV2");
});

test("search without a playback queue starts a single-track radio seed", () => {
  const { context, rows } = setup(true, false);
  context.window.playRecRow(rows[1], true);
  assert.equal(context.playing.bvid, "BV2");
  assert.equal(context.window.__trialQueue.items.length, 1);
  assert.equal(context.window.__trialQueue.searchRadio, true);
  context.recAudio.dataset = { bvid: "BV2" };
  context.recAudio.addEventListener = (_, fn) => { context.ended = fn; };
  context.stopTrialPlayback = () => {};
  context.radioContinue = (_, fromTrial) => {
    assert.equal(fromTrial, true);
    context.seed = context.recAudio.dataset.bvid;
  };
  const start = player.indexOf('    var startedAudio = recAudio;');
  vm.runInContext(player.slice(start, player.indexOf('    recAudio.addEventListener("error"', start)), context);
  assert.equal(context.seed, undefined);
  context.ended();
  assert.equal(context.seed, "BV2");
});

test("manually skipping the only search track cancels the radio seed", () => {
  const { context, rows } = setup(true, false);
  context.window.playRecRow(rows[0], true);
  context.stopTrial = () => { context.recActive = false; };
  context.stopTrialPlayback = () => {};
  context.skip(1);
  assert.equal(context.recActive, false);
  assert.equal(context.window.__trialQueue.searchRadio, false);
});

test("mixed radio inserts one recommendation and resumes the library queue", async () => {
  const playlist = ["A", "B", "C", "D"].map(bvid => ({ bvid, title: bvid }));
  const context = vm.createContext({
    window: { playStream(bvid) { context.playing = bvid; } },
    playlist, current: 0, mirror: null, queueGeneration: 0,
    Math: Object.assign(Object.create(Math), { random: () => 0 }),
    lsGet: () => "mixed",
    AbortController, setTimeout, clearTimeout,
    fetch: async (_, options) => {
      context.request = JSON.parse(options.body);
      return { ok: true, json: async () => ({ songs: [{ bvid: "R" }] }) };
    },
    stopTrial() { context.mixedRadio = false; },
    chainNextIndex: () => context.current + 1,
    playSong(song) { context.playing = song.bvid; },
  });
  const start = player.indexOf("  var radioPlayed");
  vm.runInContext(player.slice(start, player.indexOf("  function radioDismiss", start)), context);
  const resume = () => assert.fail("Unexpected fallback with a recommendation");
  assert.equal(context.maybeMixRadio(1, resume), false);
  context.current = 1;
  assert.equal(context.maybeMixRadio(2, resume), false);
  context.current = 2;
  assert.equal(context.maybeMixRadio(3, resume), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(context.request, {
    seedBvid: "C", seedTitle: "C", count: 1, seedOnly: true, exclude: ["A", "B", "C", "D"],
  });
  assert.equal(context.playing, "R");
  context.finishMixedRadio(1);
  assert.equal(context.playing, "D");
  assert.equal(context.mixedRadio, false);
});

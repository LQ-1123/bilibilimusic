const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync("app/web/static/app.js", "utf8");

function harness(seconds = "1.5", rejectPlay = false) {
  const makeTrack = (currentTime, volume) => ({
    currentTime, volume, duration: 120, paused: false, readyState: 4,
    play() {
      if (rejectPlay) return Promise.reject(new Error("Cannot play"));
      this.paused = false;
      return Promise.resolve();
    },
    pause() { this.paused = true; },
  });
  const outgoing = makeTrack(118.5, 0.8);
  const incoming = makeTrack(0, 0.8);
  incoming.paused = true;
  const context = vm.createContext({
    lsGet: () => seconds,
    setInterval(fn) { context.tick = fn; return 1; },
    clearInterval() { context.tick = null; },
  });
  const start = source.indexOf("  var crossfade = null;");
  const end = source.indexOf("  function cancelPreload()", start);
  assert.ok(start >= 0 && end > start, "Player provides crossfade controls");
  vm.runInContext(source.slice(start, end), context);
  return { context, outgoing, incoming };
}

test("crossfade starts the next song early and blends both media clocks", async () => {
  const { context, outgoing, incoming } = harness();
  assert.equal(context.startCrossfade(outgoing, incoming), true);
  await Promise.resolve();
  assert.equal(outgoing.paused, false);
  assert.equal(incoming.paused, false);
  assert.equal(incoming.volume, 0);
  outgoing.currentTime = 119.25;
  incoming.currentTime = 0.75;
  context.tick();
  assert.ok(Math.abs(outgoing.volume - 0.4) < 1e-9);
  assert.ok(Math.abs(incoming.volume - 0.4) < 1e-9);
  context.stopCrossfade(incoming);
  assert.equal(outgoing.paused, true);
  assert.equal(incoming.paused, false);
  assert.equal(incoming.volume, 0.8);
  assert.equal(incoming.currentTime, 0.75);
});

test("a rejected next track restores the outgoing volume", async () => {
  const { context, outgoing, incoming } = harness("1.5", true);
  context.startCrossfade(outgoing, incoming);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(context.crossfade, null);
  assert.equal(outgoing.volume, 0.8);
  assert.equal(outgoing.paused, false);
  assert.equal(incoming.paused, true);
});

test("fading is skipped when disabled or the next track is still buffering", () => {
  const disabled = harness("0");
  assert.equal(disabled.context.startCrossfade(disabled.outgoing, disabled.incoming), false);
  const { context, outgoing, incoming } = harness();
  incoming.readyState = 2;
  assert.equal(context.startCrossfade(outgoing, incoming), false);
  assert.equal(outgoing.volume, 0.8);
});

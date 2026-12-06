const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

const syncSrc = fs.readFileSync("app/web/static/session-sync.js", "utf8");
const cssSrc = fs.readFileSync("app/web/static/style.css", "utf8");

test("tickPick 按 ballMode 过滤本机后再比对，避免每秒重绘造成卡顿", () => {
  assert.match(
    syncSrc,
    /var shown = ballMode \? devices\.filter\(function \(d\) \{ return d\.id !== ME; \}\) : devices;/
  );
  assert.match(syncSrc, /if \(rows\.length !== shown\.length\) \{ renderPick\(\); return; \}/);
});

test("renderPick 具备结构签名去重与 no-enter，相同快照不再重复重建 DOM", () => {
  assert.match(syncSrc, /var lastPickSig = "";/);
  assert.match(syncSrc, /if \(sig === lastPickSig && body\.childElementCount > 0\)/);
  assert.match(syncSrc, /pick\.classList\.toggle\("no-enter", lastPickSig !== ""\)/);
  assert.match(cssSrc, /#dev-pick\.no-enter \.dp-ball,#dev-pick\.no-enter \.dp-empty/);
});

test("手机串流舞台空白处可点击关闭且舞台不带解释文案与卡片", () => {
  assert.match(cssSrc, /#dev-pick\.balls \.dp-panel\{[\s\S]*?pointer-events:none;touch-action:auto\}/);
  assert.match(
    syncSrc,
    /if \(ballMode && !ev\.target\.closest\("\.dp-ball, \.dp-vol-bare, \.dp-float-act, button, input"\)\) \{\s*closePick\(\);\s*\}/
  );
  assert.doesNotMatch(syncSrc, /dp-stage-head|dp-stage-sub|dp-empty-title|dp-low/);
  assert.doesNotMatch(syncSrc, /正在等待同账号设备|拖到目标设备松手|暂未发现可串流设备/);
});

test("串流态向下轻滑回到本机具备高灵敏度与速度阈值支持", () => {
  assert.match(syncSrc, /var DOWN_START = 8;/);
  assert.match(syncSrc, /var DRAG_DOWN = 14;/);
  assert.match(syncSrc, /var DOWN_FLICK_VEL = 0\.30;/);
  assert.match(
    syncSrc,
    /if \(isStreaming && dy0 >= DOWN_START && dy0 > Math\.abs\(dx0\) \* 1\.1\)/
  );
  assert.match(
    syncSrc,
    /if \(isStreaming && ady > 0 && ady > Math\.abs\(adx\) \* 1\.05\)/
  );
});

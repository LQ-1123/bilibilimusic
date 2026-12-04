/**
 * pb-viz.js — 播放条封面取色渐变 + 呼吸动效
 *
 * 原理：
 * 1. 每首歌用 song.id / bvid 哈希出一个基准色相 h
 * 2. 三个渐变色 (h, h+28, h+56) 随着三路独立正弦波轻柔波动
 * 3. 渐变中点位置 --pb-mid 也做缓慢漂移，整个条子像熔岩灯
 * 4. body.playing 时动画更快更活跃；暂停 / 无歌时放慢
 *
 * 只写 CSS 自定义属性，不碰 DOM 结构。
 */
(function () {
  "use strict";

  var bar = document.getElementById("player-bar");
  if (!bar) return;

  /* ---- 状态 ---- */
  var H = 220;         // 基准色相（0–359）
  var rafId = null;
  var t = 0;
  var FAST = 0.014;    // 播放时每帧步进
  var SLOW = 0.003;    // 暂停 / 无歌时步进

  /* ---- 色相哈希：song id/bvid/title 映射到固定色相 ---- */
  function hashHue(str) {
    var h = 5381;
    str = str || "";
    for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return ((h >>> 0) % 360);
  }

  /* ---- 更新 CSS 变量 ---- */
  function tick() {
    var playing = document.body.classList.contains("playing");
    t += playing ? FAST : SLOW;

    var w1 = 0.5 + 0.5 * Math.sin(t * 0.90);
    var w2 = 0.5 + 0.5 * Math.sin(t * 1.27 + 1.4);
    var w3 = 0.5 + 0.5 * Math.sin(t * 0.68 + 2.9);

    /* 亮度范围：暗色主题 18–34%，让渐变在深色 bar 里有层次但不刺眼 */
    var l1 = Math.round(18 + w1 * 16);
    var l2 = Math.round(14 + w2 * 12);
    var l3 = Math.round(16 + w3 * 14);
    var mid = Math.round(28 + w1 * 44); /* 渐变中点：28%–72% */

    bar.style.setProperty("--pb-g1", "hsl(" + H           + ",72%," + l1 + "%)");
    bar.style.setProperty("--pb-g2", "hsl(" + (H + 28) % 360 + ",68%," + l2 + "%)");
    bar.style.setProperty("--pb-g3", "hsl(" + (H + 56) % 360 + ",60%," + l3 + "%)");
    bar.style.setProperty("--pb-mid", mid + "%");

    rafId = requestAnimationFrame(tick);
  }

  function start() { if (!rafId) tick(); }

  /* ---- 对外接口：app.js 切歌时调用 ---- */
  window.__pbviz = {
    setSong: function (song) {
      if (!song) return;
      H = hashHue(song.id || song.bvid || song.title || "");
    }
  };

  start();
})();

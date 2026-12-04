/**
 * pb-viz.js — 播放条封面真实取色渐变
 *
 * 原理：
 * 1. 用 crossOrigin="anonymous" 加载封面图到 32×32 canvas
 * 2. 遍历像素，按色相分 36 个桶（每桶 10°），按饱和度×亮度加权
 * 3. 取权重最大的 3 个色桶作为渐变颜色
 * 4. 切歌时在 JS 里缓慢插值过渡（~1.5s），三路正弦波持续轻柔波动
 * 5. CORS 失败时用 id/bvid 哈希兜底（颜色固定但至少每首不同）
 */
(function () {
  "use strict";

  var bar = document.getElementById("player-bar");
  if (!bar) return;

  /* ---- 状态 ---- */
  var curH = [220, 248, 276];   // 当前正在渲染的色相（插值中间值）
  var tgtH = [220, 248, 276];   // 目标色相（切歌后写入）
  var t = 0;
  var FAST = 0.014;
  var SLOW = 0.003;
  var LERP = 0.045;             // 色相插值速度（每帧，0.045 ≈ 1.4s 到位）
  var rafId = null;

  /* ---- 角度插值（走最短路径，避免 350°→10° 绕一大圈） ---- */
  function lerpAngle(a, b, k) {
    var diff = ((b - a + 540) % 360) - 180;
    return (a + diff * k + 360) % 360;
  }

  /* ---- 从封面图提取 3 个主色相 ---- */
  function extractHues(url, cb) {
    if (!url) { cb(null); return; }
    var img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = function () {
      try {
        var sz = 32;
        var cv = document.createElement("canvas");
        cv.width = sz; cv.height = sz;
        var ctx = cv.getContext("2d");
        ctx.drawImage(img, 0, 0, sz, sz);
        var d = ctx.getImageData(0, 0, sz, sz).data;
        var bins = new Float32Array(36);
        for (var i = 0; i < d.length; i += 4) {
          var r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
          var mx = Math.max(r, g, b), mn = Math.min(r, g, b), delta = mx - mn;
          if (delta < 0.15 || mx < 0.10) continue; /* 跳过近灰色 / 极暗 */
          var h;
          if (mx === r)      h = ((g - b) / delta % 6 + 6) % 6;
          else if (mx === g) h = (b - r) / delta + 2;
          else               h = (r - g) / delta + 4;
          h = (h * 60 + 360) % 360;
          bins[Math.floor(h / 10) % 36] += (delta / mx) * mx;
        }
        /* 合并相邻桶（防止同色系被拆成两个桶） */
        var smooth = new Float32Array(36);
        for (var j = 0; j < 36; j++) {
          smooth[j] = bins[(j + 35) % 36] * 0.25 + bins[j] * 0.5 + bins[(j + 1) % 36] * 0.25;
        }
        /* 找权重最高的 3 个非相邻色桶（间距 ≥ 3 桶 = 30°） */
        var used = new Uint8Array(36);
        var hues = [];
        for (var k = 0; k < 3; k++) {
          var best = -1, bestV = -1;
          for (var m = 0; m < 36; m++) {
            if (!used[m] && smooth[m] > bestV) { bestV = smooth[m]; best = m; }
          }
          if (best < 0) break;
          hues.push(best * 10 + 5);
          for (var n = -3; n <= 3; n++) used[(best + n + 36) % 36] = 1; /* 屏蔽邻近 */
        }
        /* 补足 3 个 */
        while (hues.length < 3) hues.push((hues[0] + hues.length * 40) % 360);
        cb(hues);
      } catch (e) {
        cb(null); /* canvas 被 CORS 污染时走兜底 */
      }
    };
    img.onerror = function () { cb(null); };
    img.src = url;
  }

  /* ---- CORS 失败的兜底哈希 ---- */
  function hashHues(str) {
    var h = 5381;
    str = str || "";
    for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    var base = (h >>> 0) % 360;
    return [base, (base + 110) % 360, (base + 220) % 360];
  }

  /* ---- rAF 主循环 ---- */
  function tick() {
    var playing = document.body.classList.contains("playing");
    t += playing ? FAST : SLOW;

    /* 色相缓慢插值到目标值 */
    for (var i = 0; i < 3; i++) curH[i] = lerpAngle(curH[i], tgtH[i], LERP);

    var w1 = 0.5 + 0.5 * Math.sin(t * 0.90);
    var w2 = 0.5 + 0.5 * Math.sin(t * 1.27 + 1.4);
    var w3 = 0.5 + 0.5 * Math.sin(t * 0.68 + 2.9);

    /* 亮度：暗色主题 16–34%，让色彩可见但不抢内容 */
    var l1 = Math.round(16 + w1 * 18);
    var l2 = Math.round(13 + w2 * 16);
    var l3 = Math.round(15 + w3 * 16);
    var mid = Math.round(26 + w1 * 48);

    bar.style.setProperty("--pb-g1", "hsl(" + Math.round(curH[0]) + ",75%," + l1 + "%)");
    bar.style.setProperty("--pb-g2", "hsl(" + Math.round(curH[1]) + ",70%," + l2 + "%)");
    bar.style.setProperty("--pb-g3", "hsl(" + Math.round(curH[2]) + ",65%," + l3 + "%)");
    bar.style.setProperty("--pb-mid", mid + "%");

    rafId = requestAnimationFrame(tick);
  }

  /* ---- 对外接口 ---- */
  window.__pbviz = {
    setSong: function (song) {
      if (!song) return;
      var fb = hashHues(song.id || song.bvid || song.title || "");
      tgtH = fb.slice(); /* 先设成哈希值，让颜色立刻开始过渡 */

      if (!song.coverUrl) return;
      extractHues(song.coverUrl, function (hues) {
        if (hues) tgtH = hues; /* 取色成功：覆盖目标，插值自动平滑过渡 */
      });
    }
  };

  if (!rafId) tick();

  /* ---- 页面已有封面时立即取色（刷新恢复场景） ---- */
  var existing = document.getElementById("player-cover");
  if (existing && existing.src && !existing.src.endsWith("/")) {
    extractHues(existing.src, function (hues) {
      if (hues) { tgtH = hues; curH = hues.slice(); }
    });
  }
})();

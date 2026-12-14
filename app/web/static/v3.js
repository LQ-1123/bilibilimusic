/* BiliMusic v3 交互层：视图/主题/侧栏拖宽/链接收藏/移动端 Tab（依赖 app.js 全局） */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // Tauri 桌面端（#20/#24）：macOS Overlay 标题栏——红绿灯由系统画。
  // 拖动改由 Tauri 内置的 data-tauri-drag-region 处理（见 base.html 的 #topbar 与 .tb-drag），
  // 这里只负责给 macOS 加 html.tauri —— CSS 侧栏顶部 40px 让位依赖它。
  (function () {
    var api = window.__TAURI__ && window.__TAURI__.window;
    if (!api || !api.getCurrentWindow) return;
    // 侧栏顶部 40px 让位只对 macOS Overlay 标题栏有意义；Windows/Linux 保留系统装饰，不额外留白。
    if (/Mac OS X|Macintosh/.test(navigator.userAgent || "")) {
      document.documentElement.classList.add("tauri");
    }
  }());

  // ---------- 主题（深/浅切换：顶栏圆钮 / 侧栏设置弹层 / 手机账号 Tab 三处入口共享） ----------
  // v2.3 重构（用户反馈「还是不随手机切换」的主因是顶栏圆钮把手动切换永久落盘）：
  //  · 跟随系统是默认且唯一「无需操作」的行为；顶栏圆钮＝会话级快速切换，不落盘，
  //    重载后自动回到跟随系统——手动玩过一轮也不会把系统跟随「冻死」。
  //  · 弹层/账号页的三态循环（自动/浅色/深色）是唯一持久化入口，选「自动」即恢复跟随。
  //  · 存储键换 bmThemePref：bmThemeChoice 时代被顶栏钮钉死的存量值整体作废，
  //    所有人升级后自然回到「跟随系统」（bmTheme→bmThemeChoice 已作废过一轮，同法）。
  var systemDark = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  // v2.2 验收反馈②：部分 ROM/WebView 的 matchMedia 不随系统实时更新（用户实测「自动」恒黑）。
  // Android 壳把真实 uiMode 推过来（启动/回前台/系统切换时），有桥优先用桥，浏览器退回 matchMedia。
  var shellDark = null;
  var sessionTheme = null; // 顶栏圆钮的会话级覆盖：重载即弃，不写盘
  window.__bmSystemDark = function (dark) {
    shellDark = !!dark;
    applyTheme();
    paintThemeUI();
  };
  function systemDarkNow() {
    if (window.BiliMusicNative && BiliMusicNative.systemDark) {
      try { return !!BiliMusicNative.systemDark(); } catch (e) {}
    }
    if (shellDark !== null) return shellDark;
    return !!(systemDark && systemDark.matches);
  }
  function storedTheme() {
    try { return localStorage.getItem("bmThemePref") || ""; } catch (e) { return ""; }
  }
  var setTheme = function (t) {
    document.documentElement.dataset.theme = t;
    // 原生壳跟随：系统栏图标明暗（#2 方案 B；桌面/浏览器无此桥自动跳过）
    try { if (window.BiliMusicNative && BiliMusicNative.setTheme) BiliMusicNative.setTheme(t); } catch (e) {}
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", t === "light" ? "#f0f1f5" : "#0b0b10");
  };
  // 优先级：会话覆盖 > 显式持久选择 > 系统当前偏好。
  var applyTheme = function () {
    var saved = storedTheme();
    var t = sessionTheme || (saved === "light" || saved === "dark" ? saved : (systemDarkNow() ? "dark" : "light"));
    setTheme(t);
  };
  window.toggleTheme = function () {
    sessionTheme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    setTheme(sessionTheme);
  };
  // 外观三态循环 自动 → 浅色 → 深色 → 自动（弹层/账号页）：唯一持久化入口。
  function themeMode() {
    if (sessionTheme) return sessionTheme;
    var saved = storedTheme();
    return saved === "light" || saved === "dark" ? saved : "auto";
  }
  function paintThemeUI() {
    var mode = themeMode();
    var text = "外观 · " + (mode === "auto" ? "自动" : mode === "light" ? "浅色" : "深色");
    var mobile = $("acct-theme-label");
    if (mobile) mobile.textContent = text;
    var pop = $("pop-theme-label");
    if (pop) pop.textContent = text;
    var mpop = $("m-pop-theme-label");
    if (mpop) mpop.textContent = text;
  }
  window.cycleTheme = function () {
    sessionTheme = null; // 显式三态选择接管：会话覆盖让位
    var order = ["auto", "light", "dark"];
    var next = order[(order.indexOf(themeMode()) + 1) % 3];
    if (next === "auto") {
      try { localStorage.removeItem("bmThemePref"); } catch (e) {}
      applyTheme();
    } else {
      try { localStorage.setItem("bmThemePref", next); } catch (e) {}
      setTheme(next);
    }
    paintThemeUI();
  };
  if (systemDark && systemDark.addEventListener) {
    systemDark.addEventListener("change", function () { applyTheme(); paintThemeUI(); });
  }
  applyTheme();
  paintThemeUI();

  // ---------- 侧栏主导航：首页=返回主页；其余跳转 ----------
  window.navGo = function (btn) {
    var nav = btn.dataset.nav;
    if (nav === "home") {
      if (window.goHome) goHome();
    } else if (nav === "up") {
      collapseOverlays();
      $("app").dataset.view = "up";
      document.body.classList.remove("in-detail");
      if (window.switchView) switchView("up");
      if (mainEl) mainEl.scrollTop = 0;
    } else if (nav === "stats") {
      // B6 听歌统计：桌面独立视图；内容由 bm-stats 事件驱动 htmx 重拉（进页即最新）
      collapseOverlays();
      $("app").dataset.view = "stats";
      document.body.classList.remove("in-detail");
      if (window.htmx) htmx.trigger(document.body, "bm-stats");
      if (mainEl) mainEl.scrollTop = 0;
    } else {
      return; // 未接行为的导航项
    }
    document.querySelectorAll(".side-nav .side-item").forEach(function (b) {
      b.classList.toggle("on", b === btn);
    });
    detailOrigin = "home";
    syncMobileTabs(nav === "stats" ? "recap" : "home");
  };

  // ---------- UP 主视图：左列表（拼音排序/头像懒解析）+ 右详情 ----------
  function escUp(s) {
    return String(s || "").replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function sortUpRows() {
    var box = $("upv-rows");
    if (!box) return;
    var rows = Array.prototype.slice.call(box.querySelectorAll(".upv-row"));
    rows.sort(function (a, b) {
      try { return a.dataset.artist.localeCompare(b.dataset.artist, "zh-Hans-CN"); }
      catch (e) { return a.dataset.artist.localeCompare(b.dataset.artist); }
    });
    rows.forEach(function (r) { box.appendChild(r); });
  }
  document.body.addEventListener("htmx:afterSwap", function (e) {
    if (e.target.id === "upv-rows") { sortUpRows(); renderUpAvatars(); }
  });

  function upFaceCache() {
    try { return JSON.parse(sessionStorage.getItem("bmUpFaces") || "{}"); } catch (e) { return {}; }
  }
  // 列表头像立即全量渲染：逐行解析（bvid → face），命中期内缓存跳过请求；失败保留渐变字头占位
  async function renderUpAvatars() {
    var rows = document.querySelectorAll("#upv-rows .upv-row");
    var cache = upFaceCache();
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var name = row.dataset.artist, bvid = row.dataset.bvid;
      var ava = row.querySelector(".upv-ava");
      if (!ava || ava.dataset.done) continue;
      var info = cache[name];
      if (!info && bvid) {
        try {
          var r = await fetch("/web/up/resolve?bvid=" + encodeURIComponent(bvid));
          cache = upFaceCache();
          if (r.ok) {
            info = await r.json();
            cache[name] = info;
          } else {
            info = { failed: true };
            cache[name] = info;
          }
          try { sessionStorage.setItem("bmUpFaces", JSON.stringify(cache)); } catch (e) {}
        } catch (e) {}
      }
      ava.dataset.done = "1";
      if (info && !info.failed && info.face) {
        ava.innerHTML = '<img src="' + escUp(info.face) + '" alt="" referrerpolicy="no-referrer">';
      }
    }
  }
  document.addEventListener("click", function (e) {
    var row = e.target.closest("#upv-rows .upv-row");
    if (row) window.selectUpArtist(row);
  });

  window.selectUpArtist = async function (row) {
    document.querySelectorAll("#upv-rows .upv-row").forEach(function (b) {
      b.classList.toggle("on", b === row);
    });
    var name = row.dataset.artist, bvid = row.dataset.bvid, count = row.dataset.count;
    var main = $("upv-main");
    if (!main) return;
    main.innerHTML = '<div class="empty">加载中…</div>';
    // 头像懒解析（bvid → face），sessionStorage 按 UP 名缓存；列表头像已由 renderUpAvatars 预热
    var info = upFaceCache()[name];
    if (!info && bvid) {
      try {
        var r = await fetch("/web/up/resolve?bvid=" + encodeURIComponent(bvid));
        var cache = upFaceCache();
        if (r.ok) {
          info = await r.json();
          cache[name] = info;
        } else {
          info = { failed: true };
          cache[name] = info;
        }
        try { sessionStorage.setItem("bmUpFaces", JSON.stringify(cache)); } catch (e) {}
      } catch (e) {}
    }
    var face = (info && !info.failed) ? info.face || "" : "";
    var hue = (info && !info.failed) ? info.hue : null;
    var avaHtml = face
      ? '<img class="upv-face" src="' + escUp(face) + '" alt="" referrerpolicy="no-referrer">'
      : '<div class="upv-face"></div>';
    main.innerHTML =
      '<div class="upv-head"' + (hue ? ' style="--uph:' + hue + '"' : "") + ">" + avaHtml +
      '<div><div class="upv-title" id="upv-title" title="查看 UP 主作品页">' + escUp(name) + "</div>" +
      '<div class="upv-meta">' + escUp(count) + " 首 · 收藏的歌曲</div></div></div>" +
      // #43：PC 端这一栏只要「歌名 + 收藏」，表头跟着收窄（手机端维持原样）
      (window.matchMedia("(min-width: 901px)").matches
        ? '<div class="list-head list-head-mini"><span></span><span>歌名</span><span class="r">收藏</span></div>'
        : '<div class="list-head"><span style="text-align:center">#</span><span></span><span>标题</span><span>歌单</span><span>音质</span><span class="r">时长</span><span></span></div>') +
      '<div id="upv-songs"></div>';
    var titleEl = $("upv-title"); // 点姓名 → 打开该 UP 主的沉浸式作品页（复用 openUp）
    if (titleEl && bvid && window.openUp) {
      titleEl.addEventListener("click", function () { openUp(bvid); });
    }
    // 行头像回填（列表里的占位字头换成真头像）
    var ava = row.querySelector(".upv-ava");
    if (face && ava && !ava.querySelector("img")) {
      ava.innerHTML = '<img src="' + escUp(face) + '" alt="" referrerpolicy="no-referrer">';
    }
    if (window.htmx) {
      htmx.ajax("GET", "/partials/songs?artist=" + encodeURIComponent(name) +
        (window.matchMedia("(min-width: 901px)").matches ? "&compact=1" : ""), {
        target: "#upv-songs", swap: "innerHTML",
      });
    }
  };

  var mainEl = $("mainEl");

  // 滚动检测：顶底渐进虚化 + 下滑紧致态（导航缩球、播放条居中嵌合）
  if (mainEl) {
    var topBlur = $("edge-blur-top");
    var lastScrollY = 0, downAccum = 0, upAccum = 0;
    function clearMobileCompact() {
      downAccum = 0; upAccum = 0;
      lastScrollY = mainEl ? mainEl.scrollTop : 0;
      document.body.classList.remove("m-compact");
      if (mainEl) mainEl.classList.toggle("scrolled", lastScrollY > 64);
      if (topBlur) topBlur.classList.toggle("scrolled", lastScrollY > 14);
    }
    window.__clearMobileCompact = clearMobileCompact;

    mainEl.addEventListener("scroll", function () {
      var y = mainEl.scrollTop;
      mainEl.classList.toggle("scrolled", y > 64);
      if (topBlur) topBlur.classList.toggle("scrolled", y > 14);
      var pb = $("player-bar");
      var inBrowse = document.body.classList.contains("msearch-browse");
      var hasPlayer = !!(pb && !pb.classList.contains("hidden"));
      var compactAllowed = document.documentElement.clientWidth <= 900 &&
        (hasPlayer || inBrowse) &&
        !document.body.classList.contains("msearch-input") &&
        !document.body.classList.contains("msearch-results") &&
        !document.body.classList.contains("ly-open") &&
        !document.body.classList.contains("up-open");
      if (!compactAllowed) {
        lastScrollY = y;
        if (document.documentElement.clientWidth > 900 || (!hasPlayer && !inBrowse)) {
          document.body.classList.remove("m-compact");
        }
        return;
      }
      var maxY = Math.max(0, mainEl.scrollHeight - mainEl.clientHeight);
      var clampedY = Math.max(0, Math.min(y, maxY));
      var dy = clampedY - lastScrollY;
      lastScrollY = clampedY;
      if (clampedY <= 24) {
        downAccum = 0; upAccum = 0;
        document.body.classList.remove("m-compact");
        return;
      }
      if (dy > 0) {
        downAccum += dy; upAccum = 0;
        if (clampedY > 48 && downAccum >= 18) document.body.classList.add("m-compact");
      } else if (dy < 0) {
        upAccum += -dy; downAccum = 0;
        if (upAccum >= 24) document.body.classList.remove("m-compact");
      }
    }, { passive: true });

    // 移动端主页/曲库顶部下拉刷新；详情、弹层和输入控件不抢占手势。
    var pullStartY = 0, pullDistance = 0, pulling = false, refreshing = false;
    var pullIndicator = document.createElement("div");
    pullIndicator.className = "pull-refresh-indicator";
    pullIndicator.setAttribute("aria-live", "polite");
    pullIndicator.textContent = "下拉刷新";
    mainEl.prepend(pullIndicator);
    function pullEnabled(target) {
      var view = $("app").dataset.view;
      return window.matchMedia("(pointer: coarse)").matches &&
        (view === "home" || view === "library") && !document.body.classList.contains("in-detail") &&
        !target.closest("input,textarea,select,button,[contenteditable=true]");
    }
    mainEl.addEventListener("touchstart", function (e) {
      if (mainEl.scrollTop !== 0 || !e.touches[0] || !pullEnabled(e.target)) return;
      pullStartY = e.touches[0].clientY; pullDistance = 0; pulling = true;
    }, { passive: true });
    mainEl.addEventListener("touchmove", function (e) {
      if (!pulling || !e.touches[0]) return;
      pullDistance = Math.max(0, Math.min(96, e.touches[0].clientY - pullStartY));
      pullIndicator.style.setProperty("--pull-distance", pullDistance + "px");
      pullIndicator.classList.toggle("ready", pullDistance >= 64);
      if (pullDistance > 8 && e.cancelable) e.preventDefault();
    }, { passive: false });
    mainEl.addEventListener("touchend", function () {
      if (!pulling) return;
      pulling = false;
      if (pullDistance >= 64 && !refreshing) {
        refreshing = true; pullIndicator.classList.add("loading"); pullIndicator.textContent = "正在刷新…";
        if (window.htmx) htmx.trigger(document.body, "refreshSongs");
        setTimeout(function () {
          refreshing = false; pullIndicator.classList.remove("loading", "ready");
          pullIndicator.style.removeProperty("--pull-distance"); pullIndicator.textContent = "下拉刷新";
        }, 900);
      } else {
        pullIndicator.classList.remove("ready"); pullIndicator.style.removeProperty("--pull-distance");
      }
      pullDistance = 0;
    }, { passive: true });
  }

  // ---------- 侧栏拖宽（仅桌面有意义；范围 200–420） ----------
  (function () {
    var handle = $("side-handle"), app = $("app");
    if (!handle || !app) return;
    var sidebar = handle.closest(".sidebar");
    var dragging = false;
    function setWidth(width) {
      var w = Math.min(420, Math.max(200, width));
      // 放在 html 上，让主区与全屏覆盖层沿用同一侧栏宽度。
      document.documentElement.style.setProperty("--side", w + "px");
      handle.setAttribute("aria-valuenow", String(Math.round(w)));
    }
    handle.addEventListener("pointerdown", function (e) {
      if (e.button !== 0) return;
      e.preventDefault();
      dragging = true;
      if (sidebar) sidebar.classList.add("is-resizing");
      handle.setPointerCapture(e.pointerId);
      document.body.style.cursor = "col-resize";
    });
    handle.addEventListener("pointermove", function (e) {
      if (!dragging) return;
      setWidth(e.clientX);
    });
    var up = function () {
      dragging = false;
      if (sidebar) sidebar.classList.remove("is-resizing");
      document.body.style.cursor = "";
    };
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
    handle.addEventListener("lostpointercapture", up);
    handle.addEventListener("keydown", function (e) {
      if (!sidebar || ["ArrowLeft", "ArrowRight", "Home", "End"].indexOf(e.key) === -1) return;
      e.preventDefault();
      var width = sidebar.getBoundingClientRect().width;
      setWidth(e.key === "Home" ? 200 : e.key === "End" ? 420 : width + (e.key === "ArrowRight" ? 8 : -8));
    });
  })();

  // ---------- 浮层菜单统一弹性缩放（头像设置框 / ··· / 歌单菜单 / 队列菜单） ----------
  var PopSpring = (function () {
    function open(el, anchorRect) {
      if (!el) return;
      if (el._popCloseTimer) { clearTimeout(el._popCloseTimer); el._popCloseTimer = 0; }
      el.classList.remove("pop-anim-out");
      delete el.dataset.popClosing;
      if (anchorRect) {
        var er = el.getBoundingClientRect();
        if (er.width > 0 && er.height > 0) {
          var ox = Math.max(0, Math.min(er.width, (anchorRect.left + anchorRect.width / 2) - er.left));
          var oy = Math.max(0, Math.min(er.height, (anchorRect.top + anchorRect.height / 2) - er.top));
          el.style.setProperty("--pop-ox", Math.round(ox) + "px");
          el.style.setProperty("--pop-oy", Math.round(oy) + "px");
        }
      }
      if (reduceMotion()) {
        el.classList.remove("pop-anim-in");
        return;
      }
      el.classList.remove("pop-anim-in");
      void el.offsetWidth;
      el.classList.add("pop-anim-in");
    }
    function close(el, instant) {
      if (!el) return;
      if (el._popCloseTimer) { clearTimeout(el._popCloseTimer); el._popCloseTimer = 0; }
      if (el.hidden) {
        el.classList.remove("pop-anim-in", "pop-anim-out");
        delete el.dataset.popClosing;
        return;
      }
      if (instant || reduceMotion()) {
        el.classList.remove("pop-anim-in", "pop-anim-out");
        delete el.dataset.popClosing;
        el.hidden = true;
        return;
      }
      if (el.dataset.popClosing === "1") return;
      el.classList.remove("pop-anim-in");
      el.dataset.popClosing = "1";
      el.classList.add("pop-anim-out");
      el._popCloseTimer = setTimeout(function () {
        el._popCloseTimer = 0;
        el.classList.remove("pop-anim-out");
        delete el.dataset.popClosing;
        el.hidden = true;
      }, 175);
    }
    return { open: open, close: close };
  })();
  window.__popSpringOpen = PopSpring.open;
  window.__popSpringClose = PopSpring.close;

  // ---------- 用户设置弹层（侧栏点头像：外观/同步/退出登录）；未登录则弹登录窗 ----------
  (function () {
    var btn = $("side-user-btn"), pop = $("user-pop");
    var host = btn && btn.closest(".side-user");
    if (!btn || !pop || !host) return;
    btn.addEventListener("click", function (e) {
      if (document.body.dataset.auth === "0") {
        e.stopImmediatePropagation();
        if (window.openLogin) openLogin();
        return;
      }
    }, true);
    var userPopOpenedAt = 0;
    var userScrollArmed = false;
    var userScrollArmAt = 0;
    var userTouchStart = null;
    function isIgnoredScrollTarget(target) {
      if (!target) return true;
      if (target === pop || (pop.contains && pop.contains(target))) return true;
      if (target.classList && target.classList.contains("ticker-on")) return true;
      if (target.dataset && (target.dataset.tickerWatch === "1" || target.dataset.autoScrolling === "1")) return true;
      if (target.id === "player-title" || target.id === "lyrics-scroll") return true;
      if (target.closest && target.closest("#player-bar, #lyrics-panel, #q-drawer, #queue-view")) return true;
      return false;
    }
    var setOpen = function (v) {
      host.classList.toggle("pop-open", v);
      btn.setAttribute("aria-expanded", String(v));
      userScrollArmed = false;
      userScrollArmAt = 0;
      userTouchStart = null;
      if (v) {
        userPopOpenedAt = Date.now();
      }
    };
    window.__closeUserPop = function () { setOpen(false); };
    btn.addEventListener("click", function (e) {
      e.stopPropagation();
      if (host.classList.contains("pop-open") && Date.now() - userPopOpenedAt <= 350) return;
      setOpen(!host.classList.contains("pop-open"));
    });
    pop.addEventListener("click", function (e) { e.stopPropagation(); });
    document.addEventListener("click", function (e) {
      if (!(e.target && e.target.closest && e.target.closest(".user-pop, #side-user-btn")) && Date.now() - userPopOpenedAt > 350) setOpen(false);
    });
    document.addEventListener("wheel", function (e) {
      if (!host.classList.contains("pop-open")) return;
      if (e.target === pop || (pop.contains && pop.contains(e.target))) return;
      userScrollArmed = true;
      userScrollArmAt = Date.now();
    }, { capture: true, passive: true });
    document.addEventListener("touchstart", function (e) {
      if (!host.classList.contains("pop-open")) return;
      if (e.target === pop || (pop.contains && pop.contains(e.target))) return;
      if (e.target && e.target.closest && e.target.closest("#side-user-btn")) return;
      if (e.touches && e.touches[0]) {
        userTouchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }
    }, { capture: true, passive: true });
    document.addEventListener("touchmove", function (e) {
      if (!host.classList.contains("pop-open") || !userTouchStart || !e.touches || !e.touches[0]) return;
      var dx = e.touches[0].clientX - userTouchStart.x;
      var dy = e.touches[0].clientY - userTouchStart.y;
      if (Math.hypot(dx, dy) >= 10) {
        userScrollArmed = true;
        userScrollArmAt = Date.now();
      }
    }, { capture: true, passive: true });
    var clearUserTouch = function () { userTouchStart = null; };
    document.addEventListener("touchend", clearUserTouch, { capture: true, passive: true });
    document.addEventListener("touchcancel", clearUserTouch, { capture: true, passive: true });
    document.addEventListener("scroll", function (e) {
      if (!host.classList.contains("pop-open")) return;
      if (isIgnoredScrollTarget(e.target)) return;
      // 仅在弹窗打开后确认过真实用户滚轮/滑屏手势时才关闭，屏蔽惯性余波/程序化滚动
      if (!userScrollArmed || Date.now() - userScrollArmAt > 1500) return;
      setOpen(false);
    }, { capture: true, passive: true });
    // #41 退出登录：桌面侧栏弹层与手机账号页共用一份逻辑（带二次确认，避免误触清掉凭据）
    window.logoutNow = function () {
      var ask = window.__confirmModal
        ? window.__confirmModal("退出登录", "本机保存的 B 站凭据会被清除。曲库仍在 B 站收藏夹里，重新登录即可同步回来。", { okText: "退出登录" })
        : Promise.resolve(window.confirm("退出登录？"));
      ask.then(function (ok) {
        if (!ok) return;
        fetch("/api/auth/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
          .then(function () { location.href = "/"; });
      });
    };
    var sync = $("side-sync"), quit = $("side-logout");
    if (sync) sync.addEventListener("click", function () { setOpen(false); syncNow(); });
    if (quit) quit.addEventListener("click", function () { setOpen(false); window.logoutNow(); });
  })();

  // 手机右上角头像系统设置弹层（主页与回顾页共用触发器）
  (function () {
    var pop = $("m-avatar-pop");
    if (!pop) return;
    var activeBtn = null;
    var openedAt = 0;
    var scrollArmed = false;
    var scrollArmAt = 0;
    var touchStart = null;
    function isIgnoredScrollTarget(target) {
      if (!target) return true;
      if (target === pop || (pop.contains && pop.contains(target))) return true;
      if (target.classList && target.classList.contains("ticker-on")) return true;
      if (target.dataset && (target.dataset.tickerWatch === "1" || target.dataset.autoScrolling === "1")) return true;
      if (target.id === "player-title" || target.id === "lyrics-scroll") return true;
      if (target.closest && target.closest("#player-bar, #lyrics-panel, #q-drawer, #queue-view")) return true;
      return false;
    }
    function closePop(instant) {
      scrollArmed = false;
      scrollArmAt = 0;
      touchStart = null;
      PopSpring.close(pop, instant);
      document.querySelectorAll(".m-avatar-trigger").forEach(function (t) {
        t.setAttribute("aria-expanded", "false");
      });
      activeBtn = null;
    }
    window.__closeMobileAvatarPop = closePop;
    document.addEventListener("click", function (e) {
      var trigger = e.target.closest && e.target.closest(".m-avatar-trigger");
      if (trigger) {
        e.stopPropagation();
        if (!pop.hidden && !pop.dataset.popClosing && activeBtn === trigger) {
          if (Date.now() - openedAt > 350) closePop();
          return;
        }
        paintThemeUI();
        if (window.__refreshCacheRow) window.__refreshCacheRow();
        var r = trigger.getBoundingClientRect();
        pop.style.top = Math.round(r.bottom + 8) + "px";
        pop.style.right = Math.max(12, Math.round(window.innerWidth - r.right)) + "px";
        pop.hidden = false;
        openedAt = Date.now();
        scrollArmed = false;
        scrollArmAt = 0;
        touchStart = null;
        PopSpring.open(pop, r);
        document.querySelectorAll(".m-avatar-trigger").forEach(function (t) {
          t.setAttribute("aria-expanded", t === trigger ? "true" : "false");
        });
        activeBtn = trigger;
        return;
      }
      if (!pop.hidden && !pop.dataset.popClosing && !pop.contains(e.target) && Date.now() - openedAt > 350) closePop();
    });
    pop.addEventListener("click", function (e) { e.stopPropagation(); });
    document.addEventListener("wheel", function (e) {
      if (pop.hidden || pop.dataset.popClosing) return;
      if (e.target === pop || (pop.contains && pop.contains(e.target))) return;
      scrollArmed = true;
      scrollArmAt = Date.now();
    }, { capture: true, passive: true });
    document.addEventListener("touchstart", function (e) {
      if (pop.hidden || pop.dataset.popClosing) return;
      if (e.target === pop || (pop.contains && pop.contains(e.target))) return;
      if (e.target && e.target.closest && e.target.closest(".m-avatar-trigger")) return;
      if (e.touches && e.touches[0]) {
        touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }
    }, { capture: true, passive: true });
    document.addEventListener("touchmove", function (e) {
      if (pop.hidden || pop.dataset.popClosing || !touchStart || !e.touches || !e.touches[0]) return;
      var dx = e.touches[0].clientX - touchStart.x;
      var dy = e.touches[0].clientY - touchStart.y;
      if (Math.hypot(dx, dy) >= 10) {
        scrollArmed = true;
        scrollArmAt = Date.now();
      }
    }, { capture: true, passive: true });
    var clearTouch = function () { touchStart = null; };
    document.addEventListener("touchend", clearTouch, { capture: true, passive: true });
    document.addEventListener("touchcancel", clearTouch, { capture: true, passive: true });
    document.addEventListener("scroll", function (e) {
      if (pop.hidden || pop.dataset.popClosing) return;
      if (isIgnoredScrollTarget(e.target)) return;
      // 仅在弹窗打开后确认过真实用户滚轮/滑屏手势时才关闭，屏蔽安卓长 fling 尾巴与程序化滚动
      if (!scrollArmed || Date.now() - scrollArmAt > 1500) return;
      closePop();
    }, { capture: true, passive: true });
    window.addEventListener("resize", function () {
      if (pop.hidden || pop.dataset.popClosing) return;
      if (window.innerWidth > 900) {
        closePop(true);
        return;
      }
      if (activeBtn && activeBtn.isConnected !== false && activeBtn.getBoundingClientRect) {
        var r = activeBtn.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          pop.style.top = Math.round(r.bottom + 8) + "px";
          pop.style.right = Math.max(12, Math.round(window.innerWidth - r.right)) + "px";
        }
      }
    });
    window.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !pop.hidden && !pop.dataset.popClosing) closePop();
    });
  })();

  // 「回顾」页热力图自动滚到最右（最近日期）与交互（热力格提示 / 月度关键词切换）
  function scrollRecapHeatmapToLatest() {
    requestAnimationFrame(function () {
      document.querySelectorAll("[data-hm-scroll]").forEach(function (el) {
        if (el.scrollWidth > el.clientWidth) {
          el.dataset.autoScrolling = "1";
          el.scrollLeft = el.scrollWidth;
          if (el._autoScrollTimer) clearTimeout(el._autoScrollTimer);
          el._autoScrollTimer = setTimeout(function () {
            el._autoScrollTimer = 0;
            delete el.dataset.autoScrolling;
          }, 120);
        }
      });
    });
  }
  document.body.addEventListener("htmx:afterSwap", function (e) {
    if (e.target && e.target.closest && e.target.closest("#view-stats")) {
      scrollRecapHeatmapToLatest();
    }
  });
  document.addEventListener("click", function (e) {
    var cell = e.target.closest && e.target.closest("[data-hm-tip]");
    if (cell) {
      var box = cell.closest(".hv-hm-box");
      if (box) {
        box.querySelectorAll(".hm-cell.is-picked").forEach(function (c) { c.classList.remove("is-picked"); });
        cell.classList.add("is-picked");
        var readout = box.querySelector("[data-hm-readout]");
        if (readout) readout.textContent = cell.dataset.hmTip || "";
      }
      return;
    }
    var mktab = e.target.closest && e.target.closest(".mk-tab");
    if (mktab) {
      var mbox = mktab.closest(".hv-mk-box");
      if (!mbox) return;
      var idx = mktab.dataset.mkIdx;
      mbox.querySelectorAll(".mk-tab").forEach(function (b) {
        var on = b.dataset.mkIdx === idx;
        b.classList.toggle("on", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
      });
      mbox.querySelectorAll(".mk-panel").forEach(function (p) {
        p.hidden = p.dataset.mkPanel !== idx;
      });
    }
  });

  // ---------- 导航 ----------
  var searchReturnTab = "home";
  var searchReturnView = "home";
  var SEARCH_TAB_ICONS = {
    home: { out: "#i-tab-home-out", fill: "#i-tab-home-fill" },
    library: { out: "#i-tab-lib-out", fill: "#i-tab-lib-fill" },
    recap: { out: "#i-tab-recap-out", fill: "#i-tab-recap-fill" },
    history: { out: "#i-tab-recap-out", fill: "#i-tab-recap-fill" },
  };
  function syncNavOrbIcon(tabName) {
    var name = (tabName && SEARCH_TAB_ICONS[tabName]) ? tabName : (document.body.dataset.mtab || "home");
    var pair = SEARCH_TAB_ICONS[name] || SEARCH_TAB_ICONS.home;
    var outUse = $("m-nav-orb-out"), fillUse = $("m-nav-orb-fill");
    if (outUse) outUse.setAttribute("href", pair.out);
    if (fillUse) fillUse.setAttribute("href", pair.fill);
  }
  function reduceMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }
  function syncMobileSearchPill(q) {
    var val = typeof q === "string" ? q : (($("search") && $("search").value.trim()) || "");
    var ph = $("m-orb-ph"), clr = $("m-orb-clr"), tbSearch = $("tbSearch");
    if (ph) {
      ph.textContent = val || "搜索曲库 / B 站";
      ph.classList.toggle("has-q", !!val);
    }
    if (clr) clr.hidden = !val;
    if (tbSearch) tbSearch.classList.toggle("has-q", !!val);
  }
  function clearMobileSearchState() {
    var input = $("search"), drop = $("search-drop"), tb = $("topbar"), bd = $("m-search-backdrop"), sr = $("sr-body");
    var quick = $("sd-quick");
    if (window.__resetMobileSearchDrop) window.__resetMobileSearchDrop();
    if (drop) { drop.hidden = true; drop.style.bottom = ""; drop.classList.remove("link-mode"); }
    if (quick) quick.hidden = true;
    if (bd) bd.hidden = true;
    if (tb) { tb.classList.remove("searching"); tb.style.bottom = ""; }
    document.body.classList.remove("msearch-input", "msearch-has-q", "msearch-results", "msearch-browse", "msearching");
    if (window.__clearMobileCompact) window.__clearMobileCompact();
    if (window.__searchBarPortal) window.__searchBarPortal(false);
    if (input) { input.value = ""; input.blur(); }
    if (sr) sr.innerHTML = "";
    syncMobileSearchPill("");
  }
  function syncMobileTabs(tabName) {
    if (!tabName) return;
    document.body.dataset.mtab = tabName;
    document.querySelectorAll(".m-tab").forEach(function (b) {
      b.classList.toggle("on", b.dataset.mtab === tabName);
    });
    if (SEARCH_TAB_ICONS[tabName]) syncNavOrbIcon(tabName);
  }
  function collapseOverlays() {
    var up = $("up-panel"), ly = $("lyrics-panel");
    if (up) window.__hidePanel(up);
    if (ly) { window.__hidePanel(ly); ly.classList.remove("showlyrics"); document.body.classList.remove("ly-open"); var bl = $("btn-lyrics"); if (bl) bl.classList.remove("on"); }
    if (window.__closeUserPop) window.__closeUserPop();
    if (window.__closeMobileAvatarPop) window.__closeMobileAvatarPop();
  }
  syncNavOrbIcon("home");

  // 主页 htmx 区段兜底重拉（幂等：仅容器空时拉，#17——隐藏期间 load/revealed 触发器可能没跑过）
  function rehydrateHome() {
    if (!window.htmx) return;
    [
      ["recpl-rack", "/partials/rec-playlists"],
      ["home-daily", "/partials/rec-genre-tracks?genre=daily&layout=dcols"],
      ["recent-rack", "/partials/recent"],
      ["zone-shelves", "/partials/recommend-shelves?only=zone"],
      ["genre-shelves", "/partials/genre-shelves"],
    ].forEach(function (it) {
      var box = $(it[0]);
      if (box && !box.children.length) {
        htmx.ajax("GET", it[1], { target: "#" + it[0], swap: "innerHTML" });
      }
    });
  }

  // 详情态统一出口（#17）：view 还原 home、清 detail 标记；Tab 切换共用（未在详情态时空操作）
  // #34：关闭详情页时按来源回到原视图（从「资料库」及其子页进的详情，返回应回来源页而不是主页）
  window.closeDetailTo = function () {
    var cur = $("app").dataset.view;
    if (cur === "search-browse") {
      if (window.exitMobileSearch) window.exitMobileSearch();
      return;
    }
    if (cur === "detail" && detailOrigin === "search") {
      $("app").dataset.view = "search";
      document.body.classList.remove("in-detail");
      if (window.switchView) switchView("search");
      if (mainEl) mainEl.scrollTop = 0;
      return;
    }
    if (cur === "search" && document.body.classList.contains("msearch-results")) {
      if (window.__exitMobileSearchResults) window.__exitMobileSearchResults();
      else if (window.goHome) goHome();
      return;
    }
    if (cur === "search" && document.body.classList.contains("msearch-browse")) {
      $("app").dataset.view = "search-browse";
      document.body.classList.remove("in-detail");
      if (window.switchView) switchView("search-browse");
      document.body.dataset.mtab = "search";
      if (mainEl) mainEl.scrollTop = 0;
      return;
    }
    if (cur === "detail" && detailOrigin === "search-browse") {
      $("app").dataset.view = "search-browse";
      document.body.classList.remove("in-detail");
      if (window.switchView) switchView("search-browse");
      document.body.dataset.mtab = "search";
      if (mainEl) mainEl.scrollTop = 0;
      return;
    }
    if (cur === "lib-playlists" || cur === "lib-albums") {
      detailOrigin = "library";
      $("app").dataset.view = "library";
      document.body.classList.remove("in-detail");
      if (window.switchView) switchView("library");
      syncMobileTabs("library");
      if (mainEl) mainEl.scrollTop = 0;
      if (window.__clearMobileCompact) window.__clearMobileCompact();
      return;
    }
    if (cur === "detail" && (detailOrigin === "library" || detailOrigin === "lib-playlists" || detailOrigin === "lib-albums")) {
      var backTo = detailOrigin;
      $("app").dataset.view = backTo;
      document.body.classList.remove("in-detail");
      if (window.switchView) switchView(backTo);
      syncMobileTabs("library");
      if (mainEl) mainEl.scrollTop = 0;
      if (window.__clearMobileCompact) window.__clearMobileCompact();
      return;
    }
    if (window.goHome) goHome();
  };

  var libPlSort = "default";
  function applyLibPlaylistSort() {
    var box = $("mlib-pls");
    if (!box) return;
    var rows = Array.prototype.slice.call(box.querySelectorAll(".side-pl:not(.side-pl-library)"));
    if (!rows.length) return;
    rows.sort(function (a, b) {
      if (libPlSort === "count") {
        var diff = Number(b.dataset.count || 0) - Number(a.dataset.count || 0);
        if (diff) return diff;
      } else if (libPlSort === "name") {
        try { return (a.dataset.name || "").localeCompare(b.dataset.name || "", "zh-Hans-CN"); }
        catch (e) { return (a.dataset.name || "").localeCompare(b.dataset.name || ""); }
      } else {
        var ad = a.dataset.default === "1" ? 0 : 1;
        var bd = b.dataset.default === "1" ? 0 : 1;
        if (ad !== bd) return ad - bd;
        return Number(a.dataset.pl || 0) - Number(b.dataset.pl || 0);
      }
      return 0;
    });
    rows.forEach(function (r) { box.appendChild(r); });
  }
  window.filterLibPlaylists = function () {
    var input = $("mlib-pl-search"), box = $("mlib-pls"), empty = $("mlib-pls-empty"), clr = $("mlib-pl-clear");
    if (!box) return;
    var q = input ? input.value.trim().toLowerCase() : "";
    if (clr) clr.hidden = !q;
    var shown = 0;
    box.querySelectorAll(".side-pl:not(.side-pl-library)").forEach(function (el) {
      var name = (el.dataset.name || "").toLowerCase();
      var match = !q || name.indexOf(q) !== -1;
      el.hidden = !match;
      if (match) shown++;
    });
    if (empty) empty.hidden = shown > 0;
  };
  window.clearLibPlaylistSearch = function () {
    var input = $("mlib-pl-search");
    if (input) { input.value = ""; input.focus(); }
    window.filterLibPlaylists();
  };
  window.cycleLibPlaylistSort = function () {
    var order = ["default", "count", "name"];
    var labels = { default: "默认", count: "曲目数", name: "名称" };
    libPlSort = order[(order.indexOf(libPlSort) + 1) % order.length];
    applyLibPlaylistSort();
    var btn = $("mlib-pl-sort");
    if (btn) {
      btn.classList.toggle("on", libPlSort !== "default");
      btn.title = "排序方式：" + labels[libPlSort];
    }
  };
  document.body.addEventListener("htmx:afterSwap", function (e) {
    if (e.target && e.target.id === "mlib-pls") {
      if (libPlSort !== "default") applyLibPlaylistSort();
      window.filterLibPlaylists();
    }
  });

  window.openLibSection = function (kind) {
    collapseOverlays();
    detailOrigin = "library";
    var viewName = "lib-" + kind;
    $("app").dataset.view = viewName;
    document.body.classList.remove("in-detail");
    syncMobileTabs("library");
    if (window.switchView) switchView(viewName);
    if (window.htmx) {
      if (kind === "playlists") {
        var pls = $("mlib-pls");
        if (pls && !pls.children.length) htmx.ajax("GET", "/partials/playlists", { target: "#mlib-pls", swap: "innerHTML" });
        else window.filterLibPlaylists();
      } else if (kind === "albums") {
        var albs = $("mlib-albums");
        if (albs && !albs.children.length) htmx.ajax("GET", "/partials/albums", { target: "#mlib-albums", swap: "innerHTML" });
      }
    }
    if (mainEl) mainEl.scrollTop = 0;
    if (window.__clearMobileCompact) window.__clearMobileCompact();
  };

  window.openAllSongsFromLibrary = function () {
    var el = document.querySelector('#playlists-bar .side-pl[data-pl="0"]') ||
             document.querySelector('#mlib-pls .side-pl[data-pl="0"]') ||
             { dataset: { pl: "0", name: "全部歌曲", count: "0", hue: "340" } };
    if (window.openDetailFrom) window.openDetailFrom(el);
  };

  // #34：手机端「资料库」Tab —— Apple Music 风格资料库首页
  window.openLibraryTab = function () {
    clearMobileSearchState();
    collapseOverlays();
    detailOrigin = "library";
    $("app").dataset.view = "library";
    document.body.classList.remove("in-detail");
    syncMobileTabs("library");
    if (window.switchView) switchView("library");
    var homePls = $("mlib-home-pls");
    if (homePls && !homePls.children.length && window.htmx) {
      htmx.ajax("GET", "/partials/playlists?mode=library", { target: "#mlib-home-pls", swap: "innerHTML" });
    }
    var rec = $("mlib-recent");
    if (rec && !rec.children.length && window.htmx) {
      htmx.ajax("GET", "/partials/library-recent", { target: "#mlib-recent", swap: "innerHTML" });
    }
    if (mainEl) mainEl.scrollTop = 0;
    if (window.__clearMobileCompact) window.__clearMobileCompact();
  };

  function closeDetail() {
    // #32：原来只认 "detail"，搜索详情态（data-view="search"）会被整段跳过 → 泛化为「非 home 即退」
    if ($("app").dataset.view === "home") return;
    $("app").dataset.view = "home";
    document.body.classList.remove("in-detail");
    if (window.switchView) switchView("home");
  }
  window.goHome = function () {
    clearMobileSearchState();
    collapseOverlays();
    detailOrigin = "home";
    $("app").dataset.view = "home"; // 无条件回主页：详情/搜索/推荐视图都由此退出
    document.body.classList.remove("in-detail");
    var sr = $("sr-body"); // #32：清掉搜索详情结果，避免退回主页后残留
    if (sr) sr.innerHTML = "";
    syncMobileTabs("home");
    if (window.switchView) switchView("home");
    rehydrateHome();
    var nav = $("navHome");
    if (nav) nav.classList.add("on");
  };
  window.jumpDiscover = function () {
    goHome();
    var sec = document.getElementById("sec-discover");
    if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  window.focusSearchBar = function () {
    goHome();
    var s = $("search");
    if (s) { s.focus(); }
  };
  window.syncNow = function () {
    var b = $("btn-sync");
    if (b) b.click();
  };

  // ---------- 歌单详情（user = 曲库歌单 / rec = 线上推荐歌单） ----------
  var dtState = { kind: "user", id: "0", name: "全部歌曲", hue: 340 };
  var detailOrigin = "home"; // #34：详情页从哪来（home/library），返回时回到原处而不是一律回主页

  // 侧栏标记正在看的页面；收藏目标仍由 app.js 的歌单选择状态管理。
  // 使用独立的 is-current，避免回到首页后旧歌单继续高亮，或异步刷新后丢失位置。
  function syncSidebar() {
    var app = $("app");
    if (!app) return;
    var view = app.dataset.view;
    var nav = view === "detail" ? (dtState.kind === "rec" ? "home" : "") : view;
    if (document.activeElement === $("search")) nav = "search";
    var playlist = nav !== "search" && view === "detail" && dtState.kind === "user" ? String(dtState.id) : null;
    document.querySelectorAll(".side-nav [data-nav]").forEach(function (button) {
      var selected = button.dataset.nav === nav;
      button.classList.toggle("on", selected);
      if (selected) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    document.querySelectorAll("#playlists-bar [data-pl]").forEach(function (button) {
      var selected = playlist !== null && button.dataset.pl === playlist;
      button.classList.toggle("is-current", selected);
      if (selected) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
  }
  if ($("app") && window.MutationObserver) {
    new MutationObserver(syncSidebar).observe($("app"), { attributes: true, attributeFilter: ["data-view"] });
  }
  if ($("search")) {
    $("search").addEventListener("focus", syncSidebar);
    $("search").addEventListener("blur", syncSidebar);
  }
  document.body.addEventListener("htmx:afterSwap", function (e) {
    if (e.target && e.target.id === "playlists-bar") {
      syncSidebar();
      if ($("app").dataset.view === "detail" && dtState.kind === "user") {
        var curPl = document.querySelector('#playlists-bar .side-pl[data-pl="' + dtState.id + '"]');
        if (curPl) {
          var d = curPl.dataset;
          dtState.name = d.name || dtState.name;
          var ey = document.getElementById("dt-eyebrow");
          if (ey) ey.textContent = d.pl === "0" ? "ALL · 全部收藏" :
            d.default === "1" ? "MAIN · 默认歌单 · bilimusic 夹" : "PLAYLIST · bilimusic-" + d.name + " 夹";
          var tt = document.getElementById("dt-title");
          if (tt) tt.textContent = d.name;
          var metaEl = document.getElementById("dt-meta");
          if (metaEl) metaEl.innerHTML = "<b>" + escapeHtml(d.count) + " 首</b><span>·</span><span>已同步 B 站收藏夹</span>";
          var cr = document.getElementById("dt-crumb");
          if (cr) cr.textContent = (detailOrigin.indexOf("lib") === 0 ? "资料库 / " : "主页 / ") + d.name;
        }
      }
    }
  });
  syncSidebar();

  var albumDetailGeneration = 0;
  document.body.addEventListener("htmx:beforeSwap", function (event) {
    if (!event.detail || !event.detail.target || event.detail.target.id !== "dt-songs") return;
    var path = event.detail.requestConfig && event.detail.requestConfig.path || "";
    if ($("app").dataset.view !== "detail" || dtState.kind === "album") event.detail.shouldSwap = false;
    else if (path.indexOf("/partials/songs?") === 0 && (dtState.kind !== "user" || new URL(path, location.origin).searchParams.get("playlist_id") !== String(dtState.id))) event.detail.shouldSwap = false;
    else if (path.indexOf("/partials/rec-genre-tracks?") === 0 && dtState.kind !== "rec") event.detail.shouldSwap = false;
  });
  function isAlbumDetail(id, generation) {
    return $("app").dataset.view === "detail" && dtState.kind === "album" && dtState.id === String(id) && generation === albumDetailGeneration;
  }
  async function loadAlbumTracks(id, generation) {
    var response = await fetch("/partials/album-tracks?album_id=" + encodeURIComponent(id), { cache: "no-store" });
    if (!response.ok) throw new Error("专辑曲目加载失败，请重试");
    var html = await response.text();
    if (!isAlbumDetail(id, generation)) return;
    $("dt-songs").innerHTML = html;
    if (window.htmx) htmx.process($("dt-songs"));
  }
  function setDetailAlbumCollected(isCollected) {
    var btn = $("dt-collect-album");
    if (!btn) return;
    btn.classList.toggle("on", !!isCollected);
    btn.setAttribute("aria-pressed", isCollected ? "true" : "false");
    var label = isCollected ? "已收藏专辑（点击取消）" : "收藏整张专辑到资料库";
    btn.title = label;
    btn.setAttribute("aria-label", label);
  }
  async function fillAlbumDetail(el) {
    var id = String(el.dataset.album), generation = ++albumDetailGeneration;
    dtState = { kind: "album", id: id, name: el.dataset.name || "专辑", albumCollected: false };
    $("app").dataset.view = "detail";
    document.body.classList.add("in-detail");
    $("dt-delete-album").hidden = false;
    var collectBtn = $("dt-collect-album");
    if (collectBtn) collectBtn.hidden = true;
    $("dt-eyebrow").textContent = "专辑";
    $("dt-title").textContent = dtState.name;
    $("dt-crumb").textContent = (detailOrigin.indexOf("lib") === 0 ? "资料库 / " : "主页 / ") + dtState.name;
    $("dt-meta").textContent = "正在加载专辑…";
    var cover = document.querySelector("#dt-hero .dt-cvr");
    cover.classList.remove("mosaic-host"); cover.replaceChildren();
    $("dt-songs").innerHTML = '<div class="empty" role="status">正在加载曲目…</div>';
    if (mainEl) mainEl.scrollTop = 0;
    try {
      var response = await fetch("/api/albums/" + encodeURIComponent(id), { cache: "no-store" });
      if (!response.ok) throw new Error("专辑加载失败，请重试");
      var album = await response.json();
      if (!isAlbumDetail(id, generation)) return;
      var isSeries = album.kind === "series";
      dtState.name = album.title; dtState.bvid = album.sourceBvid || album.bvid; dtState.albumKind = album.kind;
      dtState.albumCollected = !!album.collected;
      dtState.shareUrl = album.shareUrl || "";  // #25：后端已拼好的真实 B 站链接（系列缺 mid 时为空）
      if (collectBtn) {
        collectBtn.hidden = false;
        setDetailAlbumCollected(dtState.albumCollected);
      }
      $("dt-title").textContent = album.title;
      $("dt-crumb").textContent = (detailOrigin.indexOf("lib") === 0 ? "资料库 / " : "主页 / ") + album.title;
      $("dt-eyebrow").textContent = isSeries ? "合集" : "专辑";
      $("dt-meta").textContent = album.artist + " · " + album.totalPages + (isSeries ? " 个作品" : " 首 · 按分 P 顺序");
      var img = document.createElement("img"); img.src = album.coverUrl; img.alt = ""; img.referrerPolicy = "no-referrer";
      cover.classList.add("album-cover"); cover.replaceChildren(img);
      await loadAlbumTracks(id, generation);
    } catch (error) {
      if (!isAlbumDetail(id, generation)) return;
      $("dt-meta").textContent = "专辑暂时无法加载";
      $("dt-songs").innerHTML = '<div class="empty" role="alert">专辑加载失败。<button class="btn-share" type="button" onclick="retryAlbumDetail()">重试</button></div>';
    }
  }
  window.retryAlbumDetail = function () { if (dtState.kind === "album") fillAlbumDetail({ dataset: { album: dtState.id, name: dtState.name } }); };
  window.loadMoreAlbum = async function (button) {
    if (dtState.kind !== "album") return;
    var id = dtState.id, generation = albumDetailGeneration;
    button.disabled = true; button.textContent = "正在加载…";
    try {
      var response = await fetch("/api/albums/" + encodeURIComponent(id) + "/materialize", { method: "POST" });
      if (!response.ok) throw new Error("加载失败");
      await loadAlbumTracks(id, generation);
    } catch (error) {
      if (isAlbumDetail(id, generation)) { button.disabled = false; button.textContent = "加载失败，点击重试"; }
    }
  };
  window.deleteDetailAlbum = async function () {
    if (dtState.kind !== "album") return;
    var id = dtState.id, generation = albumDetailGeneration;
    var isSeries = dtState.albumKind === "series";
    var confirmed = await window.__confirmModal(
      (isSeries ? "删除合集「" : "删除专辑「") + dtState.name + "」？",
      isSeries
        ? "将取消这些视频的 B 站收藏（失败会稍后自动重试），并删除整个合集容器及其本地曲目。"
        : "将取消这个视频的 B 站收藏，并删除整张专辑及其本地曲目。仅移除一首歌请使用曲目行的隐藏按钮。",
      { okText: "删除" }
    );
    if (!confirmed) return;
    try {
      var response = await fetch("/api/albums/" + encodeURIComponent(id), { method: "DELETE" });
      if (!response.ok) throw new Error("删除失败，专辑仍保留，请重试");
      if (isAlbumDetail(id, generation)) goHome();
      if (window.htmx) htmx.trigger(document.body, "refreshSongs");
    } catch (error) { window.__toast(error.message); }
  };

  window.toggleDetailAlbumCollect = async function () {
    if (dtState.kind !== "album") return;
    var id = dtState.id, generation = albumDetailGeneration;
    var next = !dtState.albumCollected;
    var btn = $("dt-collect-album");
    if (btn) btn.disabled = true;
    try {
      var response = await fetch(
        "/api/albums/" + encodeURIComponent(id) + (next ? "/collect" : "/uncollect"),
        { method: "POST" }
      );
      if (!response.ok) throw new Error("操作失败，请重试");
      var data = await response.json();
      if (!isAlbumDetail(id, generation)) return;
      dtState.albumCollected = !!(data && data.album ? data.album.collected : next);
      setDetailAlbumCollected(dtState.albumCollected);
      window.__toast && window.__toast(
        dtState.albumCollected ? "已收藏到资料库 › 专辑" : "已从专辑栏移除（单曲收藏保留）"
      );
      if (window.htmx) htmx.trigger(document.body, "refreshSongs");
    } catch (error) {
      window.__toast && window.__toast((error && error.message) || "操作失败，请重试");
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  function fillUserDetail(el) {
    $("dt-delete-album").hidden = true;
    var collectBtn = $("dt-collect-album");
    if (collectBtn) collectBtn.hidden = true;
    document.querySelector("#dt-hero .dt-cvr").classList.remove("album-cover");
    var d = el.dataset;
    dtState = { kind: "user", id: d.pl, name: d.name, hue: d.hue || 340 };
    $("app").dataset.view = "detail";
    document.body.classList.add("in-detail");
    var hero = document.getElementById("dt-hero");
    if (hero) hero.style.setProperty("--dh", dtState.hue);
    document.getElementById("dt-eyebrow").textContent =
      d.pl === "0" ? "ALL · 全部收藏" :
      d.default === "1" ? "MAIN · 默认歌单 · bilimusic 夹" : "PLAYLIST · bilimusic-" + d.name + " 夹";
    document.getElementById("dt-title").textContent = d.name;
    var metaEl = document.getElementById("dt-meta");
    metaEl.innerHTML =
      "<b>" + escapeHtml(d.count) + " 首</b><span>·</span><span>已同步 B 站收藏夹</span>";
    document.getElementById("dt-crumb").textContent = (detailOrigin.indexOf("lib") === 0 ? "资料库 / " : "主页 / ") + d.name;
    // 封面：取歌单内真实视频封面做艺术化拼贴（无封面/请求失败回退渐变底）
    var cvr0 = document.querySelector("#dt-hero .dt-cvr");
    if (cvr0) { cvr0.classList.remove("mosaic-host"); cvr0.innerHTML = ""; }
    fetch("/api/playlists/" + encodeURIComponent(d.pl) + "/covers")
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !Array.isArray(data.covers) || !data.covers.length) return;
        if ($("app").dataset.view !== "detail" || dtState.kind !== "user" || dtState.id !== d.pl) return; // 请求期间已切走
        var c = document.querySelector("#dt-hero .dt-cvr");
        var mos = mosaicHtml(data.covers.join("|"));
        if (c && mos) { c.classList.add("mosaic-host"); c.innerHTML = mos; }
      })
      .catch(function () {});
    if (window.htmx) {
      htmx.ajax("GET", "/partials/songs?playlist_id=" + encodeURIComponent(d.pl), {
        target: "#dt-songs",
        swap: "innerHTML",
      });
    }
    if (mainEl) mainEl.scrollTop = 0;
    if (window.__clearMobileCompact) window.__clearMobileCompact();
  }

  function mosaicHtml(covers) {
    var esc = function (s) {
      return String(s || "").replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
    };
    var urls = (covers || "").split("|").filter(Boolean);
    if (!urls.length) return "";
    if (urls.length >= 4) {
      var imgs = urls.slice(0, 4).map(function (u) {
        return '<img src="' + esc(u) + '" alt="" referrerpolicy="no-referrer">';
      }).join("");
      return '<span class="mosaic">' + imgs + "</span>";
    }
    return '<span class="mosaic one"><img src="' + esc(urls[0]) + '" alt="" referrerpolicy="no-referrer"></span>';
  }

  function fillRecDetail(el, autoplay) {
    $("dt-delete-album").hidden = true;
    var collectBtn = $("dt-collect-album");
    if (collectBtn) collectBtn.hidden = true;
    document.querySelector("#dt-hero .dt-cvr").classList.remove("album-cover");
    var d = el.dataset;
    dtState = { kind: "rec", id: "rec:" + d.rgenre, name: d.name, hue: d.hue || 340 };
    $("app").dataset.view = "detail";
    document.body.classList.add("in-detail");
    var hero = document.getElementById("dt-hero");
    if (hero) hero.style.setProperty("--dh", dtState.hue);
    var cvr = document.querySelector("#dt-hero .dt-cvr");
    var mos = mosaicHtml(d.covers);
    if (cvr) {
      cvr.classList.toggle("mosaic-host", !!mos);
      cvr.innerHTML = mos;
    }
    document.getElementById("dt-eyebrow").textContent =
      d.rgenre === "daily" ? "REC · 每日轮换推荐" : "REC · 线上推荐歌单";
    document.getElementById("dt-title").textContent = d.name;
    document.getElementById("dt-meta").innerHTML =
      "<b>" + d.count + " 首</b><span>·</span><span>来自 B 站推荐池</span><span>·</span><span>实时流试听 · 不下载</span>";
    document.getElementById("dt-crumb").textContent = "主页 / " + d.name;
    if (window.htmx) {
      htmx.ajax("GET", "/partials/rec-genre-tracks?genre=" + encodeURIComponent(d.rgenre), {
        target: "#dt-songs",
        swap: "innerHTML",
      });
    }
    if (mainEl) mainEl.scrollTop = 0;
    if (autoplay) setTimeout(window.playDetailFirst, 900); // 等曲目列表加载
  }

  window.openDetailFrom = function (el, autoplay) {
    collapseOverlays(); // 侧栏常驻后：进详情前收起全屏覆盖层（艺术家页/歌词页）
    var cur = $("app").dataset.view;
    detailOrigin = (cur === "library" || cur === "lib-playlists" || cur === "lib-albums" || cur === "search-browse" || cur === "search") ? cur : "home"; // #34：记来源
    if (el.dataset.album !== undefined) { fillAlbumDetail(el); return; }
    // 先选中歌单（决定收藏目标 + 主页列表联动），再进详情
    if (el.dataset.rgenre === undefined && window.selectPlaylist) selectPlaylist(el.dataset.pl, el);
    if (el.dataset.rgenre !== undefined) fillRecDetail(el, autoplay);
    else fillUserDetail(el);
  };
  window.openSearchCategory = function (el) {
    if (window.openDetailFrom) window.openDetailFrom(el);
  };
  window.searchTag = function (el, ev) {
    if (ev && ev.stopPropagation) ev.stopPropagation();
    var tag = el && el.dataset ? (el.dataset.tag || el.textContent || "").trim() : "";
    if (!tag) return;
    if (window.__submitSearchDetail) {
      window.__submitSearchDetail(tag);
    } else if (window.editSearchQuery) {
      window.editSearchQuery(tag);
    }
  };

  function firstRecRow() { return document.querySelector('#dt-songs .trk-rec'); }

  // 曲目列表由 htmx 异步装载：点得早时轮询等待（~4s），不再静默吞掉点击
  function whenDetailRows(cb) {
    var tries = 0;
    (function poll() {
      if (document.querySelector("#dt-songs [data-play], #dt-songs .trk-rec")) { cb(); return; }
      if (++tries > 40) { window.__toast("曲目还在加载，稍后再试"); return; }
      setTimeout(poll, 100);
    })();
  }

  window.playDetailFirst = function () {
    if (dtState.kind === "album") { window.__toast("正在准备整张专辑播放队列…"); BiliPlayer.playAlbum(dtState.id); return; }
    whenDetailRows(function () {
      if (dtState.kind === "rec") {
        var r = firstRecRow();
        if (r) r.click();
        return;
      }
      var row = document.querySelector("#dt-songs [data-play]");
      // 走真实点击：行上若带 data-album 会被委托进 playAlbum（专辑详情行为不变，
      // 专辑 kind 在上面已短路走 playAlbum）；playById 本体已不再按 albumId 展开接管队列。
      if (row) row.click();
    });
  };
  // 详情页从第一首开始播放混合电台。
  window.playDetailRadio = function () {
    window.__setRadioMode("mixed");
    window.playDetailFirst();
  };
  // 分享该歌单/专辑/合集：真实 B 站链接（#25 统一走 __share 的降级链：原生面板 → 系统分享 → 复制 → 弹窗）
  window.shareDetail = function () {
    if (dtState.kind === "album") {
      var kindLabel = dtState.albumKind === "series" ? "合集" : "专辑";
      if (dtState.shareUrl) {
        window.__share({ title: dtState.name, text: kindLabel + "「" + dtState.name + "」", url: dtState.shareUrl });
        return;
      }
      // 系列合集缺 mid 时 shareUrl 为空：让后端反查来源 UP 再拼链接
      fetch("/api/albums/" + String(dtState.id) + "/share-link")
        .then(function (r) { return r.text().then(function (t) { return { ok: r.ok, t: t }; }); })
        .then(function (res) {
          var data = null;
          try { data = JSON.parse(res.t); } catch (e) {}
          if (!res.ok || !data || !data.link) {
            window.__toast((data && data.detail) || "拿不到分享链接");
            return;
          }
          window.__share({ title: dtState.name, text: kindLabel + "「" + dtState.name + "」", url: data.link });
        })
        .catch(function () { window.__toast("网络错误，请重试"); });
      return;
    }
    if (dtState.kind === "rec") { window.__toast("线上推荐歌单不支持分享"); return; }
    fetch("/api/playlists/" + String(dtState.id) + "/share-link")
      .then(function (r) { return r.text().then(function (t) { return { ok: r.ok, t: t }; }); })
      .then(function (res) {
        var data = null;
        try { data = JSON.parse(res.t); } catch (e) {}
        if (!res.ok) { window.__toast((data && data.detail) || "获取分享链接失败"); return; }
        var link = (data && data.link) || "";
        if (!link) { window.__toast("这个歌单还没有可分享的链接"); return; }
        var extra = (data && data.folderCount > 1) ? "（共 " + data.folderCount + " 夹，链接为首夹）" : "";
        window.__share({
          title: (data && data.name) || dtState.name,
          text: "歌单「" + ((data && data.name) || dtState.name) + "」" + extra,
          url: link,
        });
      })
      .catch(function () { window.__toast("网络错误，请重试"); });
  };

  // 推荐行点击 → 实时流试听（胶囊接管）；同列表的歌组成试听队列（上一首/下一首在队列内切换）
  window.__trialQueue = null;

  // 播放历史「最常听 · 播放全部」：把榜单行组成试听队列，从第一首开跑（上一首/下一首在榜单内切换）
  window.hvPlayAll = function (btn) {
    if (!window.playStream) return;
    var sec = btn.closest(".hv-sec");
    var rows = sec ? sec.querySelectorAll("li[data-bvid]") : [];
    var items = [];
    rows.forEach(function (r) {
      if (!r.dataset.bvid) return;
      items.push({
        bvid: r.dataset.bvid, title: r.dataset.title || "", artist: r.dataset.artist || "",
        cover: r.dataset.cover || "", cid: Number(r.dataset.cid) || 0,
      });
    });
    if (!items.length) return;
    window.__trialQueue = { items: items, i: 0 };
    window.playStream(items[0].bvid, items[0], null);
  };

  window.playRecRow = function (row, fromSearch) {
    var ev = window.event;
    if (ev && ev.target && ev.target.closest && ev.target.closest(".addto, .q-next-btn")) return;
    if (!window.playStream) return;
    var img = row.querySelector("img");
    var song = {
      bvid: row.dataset.bvid,
      title: (row.querySelector(".t1,.sd-t") || {}).textContent || "",
      artist: row.dataset.artist || (row.querySelector(".t2") || {}).textContent || "",
      cover: img ? img.src : "",
    };
    if (fromSearch && window.__hasPlaybackQueue && !window.__hasPlaybackQueue()) {
      window.__trialQueue = { items: [song], i: 0, searchRadio: true };
      window.playStream(song.bvid, song, null);
      return;
    }
    var scope = row.closest(
      ".rack,.tracklist,.dc-track,.sr-grid,.rec-grid,.up-songs,.up-videos,#sd-web"
    ) || row.parentElement;
    if (scope) {
      var items = [], seen = {};
      scope.querySelectorAll("[data-bvid]").forEach(function (el) {
        if (!el.dataset.bvid || seen[el.dataset.bvid]) return;
        seen[el.dataset.bvid] = 1;
        var im2 = el.querySelector("img");
        items.push({
          bvid: el.dataset.bvid,
          title: (el.querySelector(".t1,.sd-t") || {}).textContent || el.title || "",
          artist: el.dataset.artist || (el.querySelector(".t2") || {}).textContent || "",
          cover: im2 ? im2.src : "",
        });
      });
      for (var qi = 0; qi < items.length; qi++) {
        if (items[qi].bvid === row.dataset.bvid) { window.__trialQueue = { items: items, i: qi }; break; }
      }
    }
    window.playStream(song.bvid, song, null);
  };

  // 歌单增删改后：刷新侧栏；正在看的用户歌单没了就回主页（推荐歌单详情不受影响）
  document.body.addEventListener("playlistsChanged", function () {
    if ($("app").dataset.view !== "detail" || dtState.kind !== "user") return;
    var el = document.querySelector('.side-pl[data-pl="' + dtState.id + '"]');
    if (el) fillUserDetail(el);
    else goHome();
  });

  // ---------- 轻提示已停用：全部操作反馈不再弹胶囊，调用点保留为空实现 ----------
  window.__toast = function () {};

  // ---------- 界面切换过渡：覆盖层开（淡入上浮）/ 关（淡出后隐藏） ----------
  // #30：UP 详情页全屏不透明层会盖住底部 dock；`:has()` 在 minSdk 26 的老 WebView 里整条被丢弃，
  //      所以用 body.up-open 这个显式 class 兜底（CSS 里两套规则都写）。
  function syncUpOpen() {
    var up = $("up-panel");
    document.body.classList.toggle("up-open", !!up && !up.classList.contains("hidden"));
  }
  // ---------- 手机端穿透点击抑制（#player-bar 展开 / #lyrics-panel 下滑收起后的幽灵 click） ----------
  var ghostClickUntil = 0, ghostClickTimer = 0;
  function clearGhostClick() {
    ghostClickUntil = 0;
    if (ghostClickTimer) { clearTimeout(ghostClickTimer); ghostClickTimer = 0; }
  }
  function swallowNextGhostClick(ms) {
    clearGhostClick();
    var dur = Math.max(120, Number(ms) || 500);
    ghostClickUntil = Date.now() + dur;
    ghostClickTimer = setTimeout(clearGhostClick, dur);
  }
  function closeLyricsMenus() {
    if (window.__closeSongMenu) window.__closeSongMenu();
    else { var sm = $("song-menu"); if (sm) sm.hidden = true; }
    if (window.__hidePlMenu) window.__hidePlMenu();
    if (window.__closeQueueMenu) window.__closeQueueMenu();
  }
  window.addEventListener("pointerdown", function () { clearGhostClick(); }, true);
  window.addEventListener("click", function (ev) {
    if (ghostClickUntil && Date.now() <= ghostClickUntil) {
      clearGhostClick();
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
    }
  }, true);

  // ---------- 播放胶囊 ⇄ 播放详情页：零重排 GPU 弹簧形变引擎 ----------
  var PlayerPillMorph = (function () {
    var FRAME_CLS = "ly-pill-frame", COVER_CLS = "ly-morph-cover";
    var STYLE_PROPS = [
      "display", "gridTemplateColumns", "gridTemplateAreas", "gridArea",
      "alignItems", "justifyContent", "flexDirection", "flex", "minWidth",
      "gap", "padding", "width", "height", "minHeight",
      "boxSizing", "borderRadius", "backgroundColor", "color", "fontSize", "fontWeight",
      "lineHeight", "overflow", "textOverflow", "whiteSpace"
    ];
    var SVG_PROPS = ["display", "width", "height", "color", "fill", "stroke"];
    var state = {
      active: false, scrubbing: false, target: 0, pos: 0, vel: 0, raf: 0, lastTs: 0, startTs: 0,
      panel: null, frame: null, surface: null, ghostWrap: null, coverFly: null,
      toCoverEl: null, contentEls: [], fadeOnlyEls: [],
      pillInsets: null, pillRad: 29,
      fromCoverRect: null, fromCoverRad: 10, toCoverRect: null, toCoverRad: 16,
      baseW: 40, baseH: 40
    };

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
        return; // <use> 继承 currentColor，无需递归内部路径
      }
      for (var i = 0; i < STYLE_PROPS.length; i++) {
        var prop = STYLE_PROPS[i];
        dst.style[prop] = cs[prop];
      }
      // 不继承外部 hidden capsule 的 visibility: hidden；仅封面由共享飞行图接管
      dst.style.visibility = (!isRoot && src.id === "player-cover") ? "hidden" : "visible";
      var sc = src.children, dc = dst.children;
      for (var j = 0; j < sc.length && j < dc.length; j++) syncNodeStyles(sc[j], dc[j], false);
    }

    function buildGhostLayers(panel, bar, barRect, pillInsets) {
      var frame = document.createElement("div");
      frame.className = FRAME_CLS;
      frame.style.left = barRect.left.toFixed(1) + "px";
      frame.style.top = barRect.top.toFixed(1) + "px";
      frame.style.width = barRect.width.toFixed(1) + "px";
      frame.style.height = barRect.height.toFixed(1) + "px";
      document.body.appendChild(frame);

      var surface = document.createElement("div");
      surface.className = "ly-pill-surface";

      var ghostWrap = document.createElement("div");
      ghostWrap.className = "ly-pill-ghost-wrap";
      ghostWrap.style.left = pillInsets.left.toFixed(1) + "px";
      ghostWrap.style.top = pillInsets.top.toFixed(1) + "px";
      ghostWrap.style.width = barRect.width.toFixed(1) + "px";
      ghostWrap.style.height = barRect.height.toFixed(1) + "px";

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

      ghostWrap.appendChild(clone);
      panel.appendChild(surface);
      panel.appendChild(ghostWrap);
      return { frame: frame, surface: surface, ghostWrap: ghostWrap };
    }

    function collectContent(panel) {
      var list = [], fadeOnly = [];
      [".l-herosong", ".l-bottom", "#lyrics-scroll", "#queue-view", "#btn-lyrics-close", ".l-song", ".ly-morerow"]
        .forEach(function (sel) {
          var el = panel.querySelector(sel);
          if (el && getComputedStyle(el).display !== "none") list.push(el);
        });
      var posEl = $("ly-pos");
      if (posEl && !posEl.hidden && getComputedStyle(posEl).display !== "none") fadeOnly.push(posEl);
      return { list: list, fadeOnly: fadeOnly };
    }

    function pickPanelCover(panel) {
      if (window.innerWidth <= 900 && !panel.classList.contains("showlyrics")) {
        return $("lyrics-cover-big") || $("lyrics-cover");
      }
      return $("lyrics-cover") || $("lyrics-cover-big");
    }

    function cleanupVisuals() {
      if (state.frame && state.frame.parentNode) state.frame.remove();
      if (state.surface && state.surface.parentNode) state.surface.remove();
      if (state.ghostWrap && state.ghostWrap.parentNode) state.ghostWrap.remove();
      if (state.coverFly && state.coverFly.parentNode) state.coverFly.remove();
      if (state.toCoverEl) state.toCoverEl.style.visibility = "";
      if (state.panel) {
        state.panel.style.clipPath = "";
        state.panel.classList.remove("morphing");
      }
      for (var i = 0; i < state.contentEls.length; i++) {
        state.contentEls[i].style.opacity = "";
        state.contentEls[i].style.transform = "";
      }
      for (var j = 0; j < state.fadeOnlyEls.length; j++) {
        state.fadeOnlyEls[j].style.opacity = "";
      }
      document.body.classList.remove("ly-morphing");
      state.frame = null; state.surface = null; state.ghostWrap = null;
      state.coverFly = null; state.toCoverEl = null;
      state.contentEls = []; state.fadeOnlyEls = [];
    }

    function setupSession(panel) {
      cleanupVisuals();
      var bar = $("player-bar"), app = $("app"), barCover = $("player-cover");
      if (!bar || !app || bar.classList.contains("hidden")) return false;
      bar.classList.remove("bar-pressing");
      var barRect = bar.getBoundingClientRect();
      var appRect = app.getBoundingClientRect();
      if (barRect.width < 16 || barRect.height < 16 || appRect.width < 40 || appRect.height < 40) return false;

      panel.classList.remove("hidden", "opening", "closing");
      panel.classList.add("morphing");
      document.body.classList.add("ly-morphing");
      void panel.offsetWidth;

      var toCoverEl = pickPanelCover(panel);
      var toCoverRect = toCoverEl ? toCoverEl.getBoundingClientRect() : null;
      var fromCoverRect = barCover ? barCover.getBoundingClientRect() : null;

      state.panel = panel;
      state.pillInsets = {
        top: Math.max(0, barRect.top - appRect.top),
        right: Math.max(0, appRect.right - barRect.right),
        bottom: Math.max(0, appRect.bottom - barRect.bottom),
        left: Math.max(0, barRect.left - appRect.left)
      };
      state.pillRad = Math.min(barRect.width, barRect.height) / 2;

      var built = buildGhostLayers(panel, bar, barRect, state.pillInsets);
      state.frame = built.frame;
      state.surface = built.surface;
      state.ghostWrap = built.ghostWrap;

      var content = collectContent(panel);
      state.contentEls = content.list;
      state.fadeOnlyEls = content.fadeOnly;

      var coverSrc = (toCoverEl && (toCoverEl.currentSrc || toCoverEl.getAttribute("src"))) ||
                     (barCover && (barCover.currentSrc || barCover.getAttribute("src"))) || "";
      if (coverSrc && fromCoverRect && fromCoverRect.width > 4 && toCoverRect && toCoverRect.width > 4) {
        state.toCoverEl = toCoverEl;
        state.fromCoverRect = fromCoverRect;
        state.toCoverRect = toCoverRect;
        state.fromCoverRad = parseFloat(getComputedStyle(barCover).borderRadius) || 10;
        state.toCoverRad = parseFloat(getComputedStyle(toCoverEl).borderRadius) || 16;
        state.baseW = Math.max(fromCoverRect.width, toCoverRect.width);
        state.baseH = Math.max(fromCoverRect.height, toCoverRect.height);
        toCoverEl.style.visibility = "hidden";
        var fly = document.createElement("img");
        fly.className = COVER_CLS;
        fly.alt = "";
        fly.setAttribute("referrerpolicy", "no-referrer");
        fly.src = coverSrc;
        fly.style.width = state.baseW.toFixed(1) + "px";
        fly.style.height = state.baseH.toFixed(1) + "px";
        document.body.appendChild(fly);
        state.coverFly = fly;
      }
      return true;
    }

    function paintFrame(p) {
      var pClamped = Math.max(0, Math.min(1, p));
      var e = state.target === 0 ? Math.max(-0.02, Math.min(1, p)) : Math.max(0, Math.min(1, p));
      var ins = state.pillInsets;
      var t = Math.max(0, ins.top * (1 - e));
      var r = Math.max(0, ins.right * (1 - e));
      var b = Math.max(0, ins.bottom * (1 - e));
      var l = Math.max(0, ins.left * (1 - e));
      var rad = e <= 0 ? state.pillRad : (e >= 1 ? 0 : state.pillRad * Math.pow(1 - e, 0.55));

      state.panel.style.clipPath = "inset(" + t.toFixed(1) + "px " + r.toFixed(1) + "px " +
        b.toFixed(1) + "px " + l.toFixed(1) + "px round " + rad.toFixed(1) + "px)";

      if (state.frame) {
        state.frame.style.opacity = (1 - smoothstep(0.0, 0.30, pClamped)).toFixed(3);
      }
      if (state.surface) {
        state.surface.style.opacity = (1 - smoothstep(0.04, 0.45, pClamped)).toFixed(3);
      }
      if (state.ghostWrap) {
        state.ghostWrap.style.opacity = (1 - smoothstep(0.0, 0.28, pClamped)).toFixed(3);
        var gScale = 1 + 0.03 * pClamped;
        var gLift = -8 * pClamped;
        state.ghostWrap.style.transform = "translate3d(0," + gLift.toFixed(1) + "px,0) scale(" + gScale.toFixed(4) + ")";
      }
      if (state.coverFly && state.fromCoverRect && state.toCoverRect) {
        var fc = state.fromCoverRect, tc = state.toCoverRect;
        var fcCx = fc.left + fc.width / 2, fcCy = fc.top + fc.height / 2;
        var tcCx = tc.left + tc.width / 2, tcCy = tc.top + tc.height / 2;
        var cx = fcCx + (tcCx - fcCx) * p;
        var cy = fcCy + (tcCy - fcCy) * p;
        var cw = Math.max(8, fc.width + (tc.width - fc.width) * p);
        var ch = Math.max(8, fc.height + (tc.height - fc.height) * p);
        var sx = cw / state.baseW, sy = ch / state.baseH;
        var cr = Math.max(0, state.fromCoverRad + (state.toCoverRad - state.fromCoverRad) * pClamped);
        state.coverFly.style.transform = "translate3d(" + (cx - state.baseW / 2).toFixed(1) + "px," +
          (cy - state.baseH / 2).toFixed(1) + "px,0) scale(" + sx.toFixed(4) + "," + sy.toFixed(4) + ")";
        state.coverFly.style.borderRadius = (cr / Math.max(0.08, Math.min(sx, sy))).toFixed(1) + "px";
      }
      var cOp = smoothstep(0.20, 0.78, pClamped);
      var cSc = 0.94 + 0.06 * p;
      var cDy = (1 - p) * 24;
      var cTr = "translate3d(0," + cDy.toFixed(1) + "px,0) scale(" + cSc.toFixed(4) + ")";
      for (var i = 0; i < state.contentEls.length; i++) {
        state.contentEls[i].style.opacity = cOp.toFixed(3);
        state.contentEls[i].style.transform = cTr;
      }
      for (var j = 0; j < state.fadeOnlyEls.length; j++) {
        state.fadeOnlyEls[j].style.opacity = cOp.toFixed(3);
      }
    }

    function finish() {
      state.active = false;
      state.scrubbing = false;
      state.raf = 0;
      state.lastTs = 0;
      state.startTs = 0;
      var target = state.target, panel = state.panel;
      cleanupVisuals();
      if (panel && target === 0) {
        panel.classList.add("hidden");
        document.body.classList.remove("ly-open");
        if (window.__resetQueueView) window.__resetQueueView();
        panel.classList.remove("showlyrics", "queue-mode");
      }
    }

    function tick(ts) {
      state.raf = 0;
      if (!state.active) return;
      if (!state.startTs) state.startTs = ts;
      var dtMs = state.lastTs ? Math.min(32, Math.max(1, ts - state.lastTs)) : 16;
      state.lastTs = ts;
      var dt = dtMs / 1000;
      var steps = Math.max(1, Math.ceil(dt / 0.004));
      var h = dt / steps;
      var k = state.target === 1 ? 320 : 400;
      var c = state.target === 1 ? 25.5 : 33;
      for (var i = 0; i < steps; i++) {
        var a = k * (state.target - state.pos) - c * state.vel;
        state.vel += a * h;
        state.pos += state.vel * h;
      }
      var maxMs = state.target === 1 ? 560 : 400;
      if ((Math.abs(state.target - state.pos) < 0.005 && Math.abs(state.vel) < 0.025) || (ts - state.startTs > maxMs)) {
        state.pos = state.target;
        state.vel = 0;
        finish();
        return;
      }
      paintFrame(state.pos);
      state.raf = requestAnimationFrame(tick);
    }

    function start(panel, toTarget) {
      if (!panel) return;
      state.scrubbing = false;
      if (reduceMotion()) {
        if (state.raf) { cancelAnimationFrame(state.raf); state.raf = 0; }
        state.active = false;
        cleanupVisuals();
        panel.classList.remove("opening", "closing");
        if (toTarget === 1) {
          panel.classList.remove("hidden");
          document.body.classList.add("ly-open");
        } else {
          panel.classList.add("hidden");
          document.body.classList.remove("ly-open");
          if (window.__resetQueueView) window.__resetQueueView();
          panel.classList.remove("showlyrics", "queue-mode");
        }
        return;
      }
      // 中断反向：如果形变还在进行，只翻目标值并继续从当前进度/速度衔接
      if (state.active && state.panel === panel) {
        state.target = toTarget;
        state.startTs = performance.now();
        document.body.classList.toggle("ly-open", toTarget === 1);
        if (!state.raf) { state.lastTs = 0; state.raf = requestAnimationFrame(tick); }
        return;
      }
      if (!setupSession(panel)) {
        // 无胶囊坐标兜底（例如胶囊本身未显示）
        panel.classList.remove("opening", "closing");
        if (toTarget === 1) panel.classList.remove("hidden");
        else {
          panel.classList.add("hidden");
          document.body.classList.remove("ly-open");
          if (window.__resetQueueView) window.__resetQueueView();
          panel.classList.remove("showlyrics", "queue-mode");
        }
        return;
      }
      state.active = true;
      state.target = toTarget;
      state.pos = toTarget === 1 ? 0 : 1;
      state.vel = toTarget === 1 ? 0.8 : -0.5;
      state.lastTs = 0;
      state.startTs = 0;
      paintFrame(state.pos);
      state.raf = requestAnimationFrame(tick);
    }

    function beginDrag(panel) {
      if (!panel || panel.classList.contains("hidden") || reduceMotion()) return false;
      closeLyricsMenus();
      if (state.active && state.panel === panel) {
        if (state.raf) { cancelAnimationFrame(state.raf); state.raf = 0; }
        state.scrubbing = true;
        state.target = 0;
        state.vel = 0;
        return true;
      }
      if (!setupSession(panel)) return false;
      state.active = true;
      state.scrubbing = true;
      state.target = 0;
      state.pos = 1;
      state.vel = 0;
      state.lastTs = 0;
      state.startTs = 0;
      paintFrame(1);
      return true;
    }

    function beginOpenDrag(panel) {
      if (!panel || !panel.classList.contains("hidden") || reduceMotion()) return false;
      if (window.__flushPlayOrbFX) window.__flushPlayOrbFX();
      var upp = $("up-panel");
      if (upp && !upp.classList.contains("hidden") && window.__hidePanel) window.__hidePanel(upp);
      if (window.__prepareLyricsOpen) window.__prepareLyricsOpen();
      if (!setupSession(panel)) return false;
      document.body.classList.add("ly-open");
      state.active = true;
      state.scrubbing = true;
      state.target = 1;
      state.pos = 0;
      state.vel = 0;
      state.lastTs = 0;
      state.startTs = 0;
      paintFrame(0);
      return true;
    }

    function scrubDrag(progress) {
      if (!state.active || !state.scrubbing) return;
      var p = Math.max(0, Math.min(1, progress));
      state.pos = p;
      paintFrame(p);
    }

    function endDrag(shouldClose, releaseVel) {
      if (!state.active || !state.scrubbing) return;
      state.scrubbing = false;
      state.target = shouldClose ? 0 : 1;
      state.startTs = 0;
      state.lastTs = 0;
      if (shouldClose) {
        state.vel = Math.min(-0.6, Math.max(-7, typeof releaseVel === "number" && isFinite(releaseVel) ? releaseVel : -0.8));
      } else {
        state.vel = Math.max(-1.5, Math.min(7, typeof releaseVel === "number" && isFinite(releaseVel) ? releaseVel : 0.6));
        if (state.pos < 0.99 && state.vel < 0.6) state.vel = Math.max(state.vel, 0.6);
      }
      if (Math.abs(state.target - state.pos) < 0.004 && Math.abs(state.vel) < 0.05) {
        state.pos = state.target;
        state.vel = 0;
        finish();
        return;
      }
      state.raf = requestAnimationFrame(tick);
    }

    return {
      open: function (panel) {
        if (window.__flushPlayOrbFX) window.__flushPlayOrbFX();
        start(panel, 1);
      },
      close: function (panel) { start(panel, 0); },
      beginDrag: beginDrag,
      beginOpenDrag: beginOpenDrag,
      scrubDrag: scrubDrag,
      endDrag: endDrag,
      isClosing: function () { return state.active && !state.scrubbing && state.target === 0; },
      isScrubbing: function () { return state.active && state.scrubbing; }
    };
  })();

  window.__isLyricsClosing = function () { return PlayerPillMorph.isClosing(); };

  window.__showPanel = function (el) {
    if (!el) return;
    if (el.id === "lyrics-panel") {
      PlayerPillMorph.open(el);
      return;
    }
    if (el._hideTimer) { clearTimeout(el._hideTimer); el._hideTimer = 0; }
    el.classList.remove("hidden", "closing");
    el.classList.add("opening");
    if (el.id === "up-panel") syncUpOpen();
    void el.offsetWidth;
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { el.classList.remove("opening"); });
    });
  };
  window.__hidePanel = function (el) {
    if (!el || el.classList.contains("hidden")) return;
    if (el.id === "lyrics-panel") {
      closeLyricsMenus();
      PlayerPillMorph.close(el);
      return;
    }
    if (el._hideTimer) { clearTimeout(el._hideTimer); el._hideTimer = 0; }
    el.classList.remove("opening");
    el.classList.add("closing");
    var ms = reduceMotion() ? 0 : 300;
    el._hideTimer = setTimeout(function () {
      el._hideTimer = 0;
      el.classList.add("hidden");
      el.classList.remove("closing");
      if (el.id === "up-panel") syncUpOpen(); // 动画结束再降回 dock
    }, ms);
  };

  // ---------- UP 主作品页（Apple Music 沉浸式艺术家页） ----------
  window.openUp = async function (bvid) {
    if (!bvid) return;
    await __resolveUp("/web/up/resolve?bvid=" + encodeURIComponent(bvid));
  };
  window.openUpByMid = async function (mid, name) {
    if (!mid) return;
    await __resolveUp("/web/up/resolve?mid=" + encodeURIComponent(mid));
  };
  async function __resolveUp(url) {
    var p = $("up-panel");
    if (!p) return;
    // 歌词页还开着时进 UP 页：先收歌词页（其全屏沉浸态会隐藏侧栏，且面板层级在 UP 之下）
    var ly = $("lyrics-panel");
    if (ly && !ly.classList.contains("hidden")) {
      window.__hidePanel(ly);
      var bl = $("btn-lyrics");
      if (bl) bl.classList.remove("on");
    }
    try {
      var r = await fetch(url);
      var owner = await r.json();
      if (!r.ok || !owner.mid) { window.__toast(owner.error || "未找到 UP 主"); return; }
      window.__showPanel(p);
      p.dataset.name = owner.name || "";
      p.dataset.mid = owner.mid;
      p.style.setProperty("--uph", owner.hue != null ? owner.hue : 340);
      p.style.setProperty("--upfog", 0);
      lastUpFog = -1;
      $("up-bg").src = owner.face || "";
      $("up-bg-blur").src = owner.face || "";
      $("up-ambient").src = owner.face || "";
      $("up-name").textContent = owner.name || "UP 主";
      $("up-space").href = "https://space.bilibili.com/" + owner.mid;
      $("up-body").innerHTML = '<div class="empty">加载中…</div>';
      var list = $("up-list");
      if (list) list.scrollTop = 0;
      if (window.htmx) {
        htmx.ajax("GET", upUrl(owner.mid, 1), { target: "#up-body", swap: "innerHTML" });
      }
    } catch (e) { window.__toast("网络错误，请重试"); }
  }
  function upUrl(mid, pn) {
    var p = $("up-panel");
    var name = p && p.dataset.name ? "&name=" + encodeURIComponent(p.dataset.name) : "";
    return "/partials/up?mid=" + mid + "&pn=" + pn + name;
  }
  function upFirstSong() {
    return document.querySelector("#up-body .up-song") || document.querySelector("#up-body .up-video");
  }
  var lastUpFog = -1; // 上次设置的 --upfog，避免滚动中高频写样式
  (function () {
    var p = $("up-panel");
    if (!p) return;
    var close = $("up-close");
    if (close) close.addEventListener("click", function () { window.__hidePanel(p); });
    var list = $("up-list");
    if (list) {
      // 滚动：hero 随页离开视口，头像背景渐虚化融入环境背景
      list.addEventListener("scroll", function () {
        if (p.classList.contains("hidden")) return;
        var fog = Math.min(1, list.scrollTop / 240);
        if (Math.abs(fog - lastUpFog) > 0.02) {
          lastUpFog = fog;
          p.style.setProperty("--upfog", fog.toFixed(2));
        }
      }, { passive: true });
      // 加载更多（委托）
      list.addEventListener("click", function (e) {
        var more = e.target.closest(".up-more");
        if (!more || !window.htmx) return;
        var mid = more.dataset.mid, pn = more.dataset.pn;
        var loading = document.createElement("div");
        loading.className = "empty";
        loading.textContent = "加载中…";
        more.replaceWith(loading);
        htmx.ajax("GET", upUrl(mid, pn), { target: "#up-body", swap: "beforeend" });
      });
    }
    // Hero 操作行：播放热门 / 分享主页 / 随机播放
    var playBtn = $("up-play");
    if (playBtn) playBtn.addEventListener("click", function () {
      if (window.BiliPlayer && (document.body.classList.contains("playing"))) { BiliPlayer.toggle(); return; }
      var first = upFirstSong();
      if (first) playRecRow(first); else window.__toast("作品加载中…");
    });
    var shareBtn = $("up-share");
    if (shareBtn) shareBtn.addEventListener("click", function () {
      var link = "https://space.bilibili.com/" + (p.dataset.mid || "");
      var upName = ($("up-name") || {}).textContent || "";
      window.__share({ title: upName || "UP 主页", text: upName ? upName + " 的 B 站主页" : "", url: link });
    });
    var shufBtn = $("up-shuffle");
    if (shufBtn) shufBtn.addEventListener("click", function () {
      var rows = document.querySelectorAll("#up-body .up-song, #up-body .up-video");
      if (!rows.length) { window.__toast("作品加载中…"); return; }
      playRecRow(rows[Math.floor(Math.random() * rows.length)]);
    });
    // 曲目行里点 UP 名（.t2）：进作品页而非播放（捕获阶段拦截，抢在行 onclick 之前）
    document.addEventListener("click", function (e) {
      var t2 = e.target.closest(".t2");
      if (!t2 || t2.closest("#up-panel") || t2.closest(".search-drop")) return;
      var row = t2.closest(".trk");
      if (!row) return;
      var bvid = row.dataset.bvid;
      if (!bvid) return;
      e.stopPropagation();
      e.preventDefault();
      openUp(bvid);
    }, true);
    // 歌词页 / 播放条的 UP 名点击
    function upFromPlayer(e) {
      // 手机端底部胶囊区域狭窄：点歌曲/作者文字统一展开播放详情页，进 UP 主页留给大页内歌手行
      if (e && e.currentTarget && e.currentTarget.id === "player-artist" && window.innerWidth <= 900) return;
      if (e && e.stopPropagation) e.stopPropagation();
      // #29 第二轮：串流态播放条上写的是「远端那首」的作者 → 点开也得是那首的 up 主页
      if (window.BiliBarMirror && BiliBarMirror.isOn && BiliBarMirror.isOn()) {
        var ms = BiliBarMirror.song ? BiliBarMirror.song() : null;
        if (ms && ms.bvid) { openUp(ms.bvid); return; }
      }
      var t = window.BiliPlayer && BiliPlayer.trialInfo ? BiliPlayer.trialInfo() : null;
      var s = window.BiliPlayer && BiliPlayer.currentSong ? BiliPlayer.currentSong() : null;
      var bvid = t ? t.bvid : (s ? s.bvid : null);
      if (bvid) openUp(bvid); else window.__toast("当前没有播放的歌");
    }
    // 歌词页顶栏 / 播放条 / 手机播放页大封面下的 UP 名，点它进 UP 主页（#38 补上第三种）
    ["lyrics-artist", "player-artist", "ly-artist-big"].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener("click", upFromPlayer);
    });
  })();

  // ---------- 已收藏状态：播放条星星（灰=未收藏，粉=已在曲库）；#33 点已收藏 = 取消收藏 ----------
  // #44：收藏按「bvid + cid」记，**不能只按 bvid** —— 多分 P 视频里每个分集是不同歌曲，
  // 只按 bvid 记会让「收藏了第 3 分集」把同视频的第 7 分集也点亮（用户实测报的 bug）。
  var collected = {}, collectedIds = {}, pendingCollect = {}, starBusy = false;
  function songKey(bvid, cid) { return String(bvid || "") + ":" + String(cid || 0); }
  function currentRef() {
    if (window.BiliBarMirror && BiliBarMirror.isOn && BiliBarMirror.isOn()) {
      var ms = BiliBarMirror.song ? BiliBarMirror.song() : null;
      if (ms && ms.bvid) return { bvid: ms.bvid, cid: 0, id: 0 };
    }
    var t = window.BiliPlayer && BiliPlayer.trialInfo ? BiliPlayer.trialInfo() : null;
    if (t && t.bvid) return { bvid: t.bvid, cid: t.cid || 0, id: 0 };   // 试听/推荐流：没有本地曲库行
    var s = window.BiliPlayer && BiliPlayer.currentSong ? BiliPlayer.currentSong() : null;
    return s && s.bvid ? { bvid: s.bvid, cid: s.cid || 0, id: s.id || 0 } : null;
  }
  function currentBvid() {
    var r = currentRef();
    return r ? r.bvid : null;
  }
  function currentKey() {
    var r = currentRef();
    return r ? songKey(r.bvid, r.cid) : null;
  }
  function isRefCollected(ref) {
    if (!ref) return false;
    return !!(collected[songKey(ref.bvid, ref.cid)] || (!ref.cid && collected[songKey(ref.bvid, 0)]));
  }
  function markStar() {
    var r = currentRef();
    var on = isRefCollected(r);
    document.querySelectorAll("#btn-star, #ly-star, #ly-star-big").forEach(function (star) {
      star.classList.toggle("on", on);
      star.setAttribute("aria-pressed", on ? "true" : "false");
      star.title = on ? "已收藏 · 点击取消收藏" : "收藏到我的曲库（同步 B 站收藏夹）";
    });
  }
  window.__syncStar = markStar;
  function markOne(ref) {
    var k = songKey(ref.bvid, ref.cid);
    collected[k] = 1;
    if (ref.id) collectedIds[k] = ref.id;
    collected[songKey(ref.bvid, 0)] = 1;
    if (ref.id) collectedIds[songKey(ref.bvid, 0)] = ref.id;
    markStar();
  }
  function loadCollected() {
    if (!window.BiliPlayer || !BiliPlayer.songs) return Promise.resolve();
    return BiliPlayer.songs("").then(function (songs) {
      collected = {};
      collectedIds = {};
      (songs || []).forEach(function (s) {
        if (!s.collected) return; // 以服务端 collected 为准（合集子作品可能未收藏）
        var k = songKey(s.bvid, s.cid);
        collected[k] = 1;
        if (s.id) collectedIds[k] = s.id; // #33：取消收藏要按 song.id 调 DELETE
        // bvid 别名：UP 主页/推荐页的试听流没有 cid（键 bvid:0）
        collected[songKey(s.bvid, 0)] = 1;
        if (s.id) collectedIds[songKey(s.bvid, 0)] = s.id;
      });
      var now = Date.now(), curRef = currentRef();
      Object.keys(pendingCollect).forEach(function (bvid) {
        if (collected[songKey(bvid, 0)] || pendingCollect[bvid] <= now) {
          delete pendingCollect[bvid];
          return;
        }
        collected[songKey(bvid, 0)] = 1;
        if (curRef && curRef.bvid === bvid) collected[songKey(curRef.bvid, curRef.cid)] = 1;
      });
      markStar();
    }).catch(function () {});
  }
  window.__markCollected = function (bvid, id) {
    // 整视频收藏（发现页收藏卡 / 导入完成）：把当前正在播的同 bvid 那一首一并点亮
    if (bvid) {
      var r = currentRef();
      if (r && r.bvid === bvid) {
        var k = songKey(r.bvid, r.cid);
        collected[k] = 1;
        if (id || r.id) collectedIds[k] = id || r.id;
      }
      collected[songKey(bvid, 0)] = 1; // 试听流（无 cid）也认
      if (id) collectedIds[songKey(bvid, 0)] = id;
    }
    markStar();
  };
  document.body.addEventListener("refreshSongs", loadCollected);
  loadCollected();

  // 取消收藏（v2.0.1 三处入口统一走 /uncollect，服务端按容器分流）：
  // 单视频＝删行并取消 B 站收藏；paged＝仅该行退出曲库（逐分 P 挑歌，B 站与容器不动）；
  // series＝该视频行退出并取消其 B 站收藏。整张专辑的移除走专辑详情页的删除按钮。
  async function uncollectCurrent(ref) {
    delete pendingCollect[ref.bvid];
    var key = songKey(ref.bvid, ref.cid);
    var aliasKey = songKey(ref.bvid, 0);
    var id = collectedIds[key] || (!ref.cid ? collectedIds[aliasKey] : 0) || ref.id;
    if (!id) {
      await loadCollected();
      id = collectedIds[key] || (!ref.cid ? collectedIds[aliasKey] : 0);
    }
    if (!id) {
      delete collected[key];
      delete collectedIds[key];
      if (!ref.cid || collectedIds[aliasKey] === ref.id) {
        delete collected[aliasKey];
        delete collectedIds[aliasKey];
      }
      markStar();
      starBusy = false;
      window.__toast("这首还没入库");
      return;
    }
    fetch("/api/songs/" + id + "/uncollect", { method: "POST" })
      .then(function (r) {
        if (r.status === 401) { if (window.openLogin) window.openLogin(); throw new Error("auth"); }
        if (!r.ok) throw new Error("uncollect");
      })
      .then(function () {
        delete collected[key];
        delete collectedIds[key];
        if (!ref.cid || collectedIds[aliasKey] === id) {
          delete collected[aliasKey];
          delete collectedIds[aliasKey];
        }
        markStar();
        window.__toast("已移出曲库");
        if (window.htmx) htmx.trigger(document.body, "refreshSongs");
        loadCollected();
      })
      .catch(function (err) {
        if (err && err.message !== "auth") window.__toast("取消收藏失败，请稍后重试");
      })
      .then(function () { starBusy = false; });
  }

  function importByBvid(ref) {
    return fetch("/web/import", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ url: "https://www.bilibili.com/video/" + ref.bvid, playlist_id: "0" }),
    })
      .then(function (r) {
        if (r.status === 401) { if (window.openLogin) window.openLogin(); return { ok: false, auth: true }; }
        return r.text().then(function (t) { return { ok: r.ok, t: t }; });
      })
      .then(function (res) {
        if (res.auth) return;
        if (!res.ok) { window.__toast("收藏失败，请稍后重试"); return; }
        pendingCollect[ref.bvid] = Date.now() + 15000;
        window.__markCollected(ref.bvid);
        window.__toast("已收藏 · 已同步 B 站收藏夹");
        if (window.htmx) htmx.trigger(document.body, "refreshSongs");
        [700, 1800, 3500].forEach(function (delay) {
          setTimeout(function () {
            if (!pendingCollect[ref.bvid]) return;
            loadCollected().then(function () {
              if (collectedIds[songKey(ref.bvid, 0)]) {
                delete pendingCollect[ref.bvid];
                if (window.htmx) htmx.trigger(document.body, "refreshSongs");
              }
            });
          }, delay);
        });
      })
      .catch(function () { window.__toast("网络错误，请重试"); });
  }

  // 星星点击：未收藏 → 收藏当前播放的歌；已收藏 → 取消收藏（#33 / #44）
  function collectCurrent(e) {
    if (e && e.stopPropagation) e.stopPropagation();
    if (window.__closeSongMenu) window.__closeSongMenu();
    else { var sm = $("song-menu"); if (sm) sm.hidden = true; }
    if (window.__hidePlMenu) window.__hidePlMenu();
    var ref = currentRef();
    if (!ref) { window.__toast("当前没有播放的歌"); return; }
    if (starBusy) return;
    starBusy = true;
    if (isRefCollected(ref)) { uncollectCurrent(ref); return; }
    // 曲库内已知行（含合集子作品）：精确认领这一首——多分 P 只收藏当前分集
    if (ref.id) {
      fetch("/api/songs/" + ref.id + "/collect", { method: "POST" })
        .then(function (r) {
          if (r.status === 401) { if (window.openLogin) window.openLogin(); throw new Error("auth"); }
          if (r.status === 404) return importByBvid(ref);
          if (!r.ok) throw new Error("collect");
          markOne(ref);
          window.__toast("已收藏 · 已加入我的曲库");
          if (window.htmx) htmx.trigger(document.body, "refreshSongs");
          return loadCollected();
        })
        .catch(function (err) {
          if (err && err.message !== "auth") window.__toast("收藏失败，请稍后重试");
        })
        .then(function () { starBusy = false; });
      return;
    }
    importByBvid(ref).then(function () { starBusy = false; });
  }
  ["btn-star", "ly-star", "ly-star-big"].forEach(function (id) {
    var el = $(id);
    if (el) el.addEventListener("click", collectCurrent);
  });
  // 切歌（曲库歌 ⇄ 试听流）时歌名变化 → 星星跟随当前歌刷新
  (function () {
    var titleEl = $("player-title");
    if (titleEl && window.MutationObserver) {
      new MutationObserver(markStar).observe(titleEl, { childList: true, characterData: true, subtree: true });
    }
  })();

  // ---------- #37：搜索结果里的「合集」卡 → 收藏为容器并打开 ----------
  // 已是容器（data-album-id）直接进；否则先 POST /web/collect-album 建容器再进
  document.addEventListener("click", function (e) {
    var card = e.target.closest(".sr-coll");
    if (!card) return;
    e.preventDefault();
    var open = function (albumId, name) {
      window.openDetailFrom({ dataset: { album: String(albumId), name: name || "合集" } });
    };
    if (card.dataset.albumId) { open(card.dataset.albumId, card.dataset.albumName); return; }
    if (card.dataset.busy) return;
    card.dataset.busy = "1";
    card.style.opacity = ".55";
    fetch("/web/collect-album", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "HX-Request": "true" },
      body: new URLSearchParams({ bvid: card.dataset.bvid }),
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (res) {
        if (!res.ok || !res.d.ok) throw new Error((res.d && res.d.error) || "收藏失败");
        card.dataset.albumId = String(res.d.albumId);
        if (!res.d.collected && window.__toast) {
          window.__toast("已展开合集 · 可收藏整张专辑或单曲");
        }
        if (window.htmx) htmx.trigger(document.body, "refreshSongs");
        open(res.d.albumId, res.d.title);
      })
      .catch(function (err) {
        window.__toast && window.__toast((err && err.message) || "收藏失败，请稍后重试");
      })
      .then(function () {
        delete card.dataset.busy;
        card.style.opacity = "";
      });
  }, true);

  // ---------- 搜索下拉：曲库命中（点击即播）+ B 站结果（♥ 收藏） ----------
  (function () {
    var input = $("search"), drop = $("search-drop"), lib = $("sd-lib"), web = $("sd-web");
    if (!input || !drop) return;
    var LINK = /^\s*(https?:\/\/|b23\.|bv|av)/i;
    var timer = null, lastQ = null;

    // 面板贴住搜索框：不再依赖 CSS 里的固定 top（62px 会盖住输入框 9px），
    // 滚动、改窗口、侧栏宽度变化都重新量一次；搜索框滚出视口时面板一并收起，
    // 免得它孤零零钉在页面上、跟输入框脱节。
    var wantOpen = false;

    // 手机端：点底部展开的搜索条 → 从底栏 FLIP 飞升到顶部并同步唤起输入法与面板（State 1 → State 2）
    function liftPlayerBar() {
      var pb = $("player-bar");
      if (pb) pb.style.bottom = "";
    }
    window.__liftPlayerBar = liftPlayerBar;

    function place() {
      if (!wantOpen) return;
      if (document.documentElement.clientWidth <= 900) {
        // 手机端搜索条在顶部，面板紧贴顶部搜索条下方，定位交由 CSS
        drop.style.top = ""; drop.style.left = ""; drop.style.width = ""; drop.style.maxHeight = "";
        drop.hidden = false;
        return;
      }
      var bar = $("tbSearch") || input;
      var r = bar.getBoundingClientRect();
      if (!r.width) { drop.hidden = true; return; }
      if (r.bottom < 4 || r.top > window.innerHeight - 4) { drop.hidden = true; return; } // 搜索框滚出视口
      drop.hidden = false;
      drop.style.left = r.left + "px";
      drop.style.width = r.width + "px";
      drop.style.top = (r.bottom + 8) + "px";
      drop.style.maxHeight = Math.max(160, Math.min(560, window.innerHeight - r.bottom - 32)) + "px";
    }
    var placeRaf = 0;
    function placeSoon() {
      if (placeRaf) return;
      placeRaf = requestAnimationFrame(function () { placeRaf = 0; place(); });
    }
    var mainScrollEl = $("mainEl");
    if (mainScrollEl) mainScrollEl.addEventListener("scroll", placeSoon, { passive: true });
    window.addEventListener("scroll", placeSoon, { passive: true });
    window.addEventListener("resize", placeSoon);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", placeSoon);

    function open() { wantOpen = true; place(); }
    function setMobileSearchTab(tab) {
      var t = tab === "lib" ? "lib" : "web";
      drop.dataset.sdActive = t;
      drop.querySelectorAll(".sd-tab").forEach(function (btn) {
        var on = btn.dataset.sdTab === t;
        btn.classList.toggle("on", on);
        btn.setAttribute("aria-selected", on ? "true" : "false");
      });
    }
    function syncQuickRow(q) {
      var quick = $("sd-quick"), txt = $("sd-quick-txt");
      var show = !!q && !LINK.test(q);
      if (quick) quick.hidden = !show;
      if (txt) txt.textContent = q || "";
    }
    function enterMobileInput() {
      var tb = $("topbar"), tbSearch = $("tbSearch"), orb = $("m-orb"), bd = $("m-search-backdrop");
      if (!tb || !tbSearch) return;
      var q = input.value.trim();
      if (document.body.classList.contains("msearch-input")) {
        try { input.focus({ preventScroll: true }); } catch (err) { input.focus(); }
        if (q) {
          document.body.classList.add("msearch-has-q");
          syncQuickRow(q);
          open();
        }
        return;
      }
      var alreadyAtTop = tb.classList.contains("searching") && document.body.classList.contains("msearch-results");
      var fromRect = (!alreadyAtTop && orb) ? orb.getBoundingClientRect() : null;
      document.body.classList.add("msearch-input");
      if (window.__searchBarPortal) window.__searchBarPortal(true);
      tb.classList.add("searching");
      if (bd) bd.hidden = false;
      syncMobileSearchPill(q);
      // 同步 focus：保留点击手势上下文，移动端才稳定唤起系统输入法
      try { input.focus({ preventScroll: true }); } catch (err) { input.focus(); }
      if (q) {
        try { var len = input.value.length; input.setSelectionRange(len, len); } catch (err) {}
        document.body.classList.add("msearch-has-q");
        drop.classList.toggle("link-mode", LINK.test(q));
        syncQuickRow(q);
        open();
        if (q !== lastQ) scheduleSearch();
      } else {
        // 没输入关键词时不显示下拉面板，仅停留顶部搜索栏与输入法
        lastQ = null;
        wantOpen = false;
        drop.hidden = true;
        drop.classList.remove("link-mode");
        document.body.classList.remove("msearch-has-q");
        syncQuickRow("");
        lib.innerHTML = "";
        web.innerHTML = "";
      }
      if (fromRect && fromRect.width && !reduceMotion()) {
        var toRect = tbSearch.getBoundingClientRect();
        if (toRect.width) {
          var dx = (fromRect.left + fromRect.width / 2) - (toRect.left + toRect.width / 2);
          var dy = (fromRect.top + fromRect.height / 2) - (toRect.top + toRect.height / 2);
          var sx = Math.max(0.5, Math.min(1.5, fromRect.width / toRect.width));
          var sy = Math.max(0.5, Math.min(1.5, fromRect.height / toRect.height));
          tbSearch.style.transition = "none";
          tbSearch.style.transformOrigin = "center center";
          tbSearch.style.transform = "translate3d(" + dx + "px," + dy + "px,0) scale(" + sx + "," + sy + ")";
          void tbSearch.offsetWidth;
          tbSearch.style.transition = "transform .36s cubic-bezier(.22,1,.36,1)";
          tbSearch.style.transform = "";
          var cleanIn = function () {
            tbSearch.style.transition = "";
            tbSearch.style.transformOrigin = "";
            tbSearch.style.transform = "";
          };
          tbSearch.addEventListener("transitionend", cleanIn, { once: true });
          setTimeout(cleanIn, 420);
        }
      }
    }
    function exitMobileInput(opts) {
      var tb = $("topbar"), tbSearch = $("tbSearch"), orb = $("m-orb"), bd = $("m-search-backdrop");
      var wasOpen = document.body.classList.contains("msearch-input") || (tb && tb.classList.contains("searching"));
      wantOpen = false;
      drop.hidden = true;
      drop.style.bottom = "";
      drop.classList.remove("link-mode");
      document.body.classList.remove("msearch-has-q");
      if (bd) bd.hidden = true;
      if (!wasOpen) {
        if (window.__searchBarPortal) window.__searchBarPortal(false);
        return;
      }
      input.blur();
      // 若底层已是搜索结果页（State 3），退出键盘输入时保持顶部单条搜索胶囊不变
      if (document.body.classList.contains("msearch-results")) {
        document.body.classList.remove("msearch-input", "msearching");
        syncMobileSearchPill(input.value.trim());
        return;
      }
      var fromRect = (tb && tb.classList.contains("searching") && tbSearch) ? tbSearch.getBoundingClientRect() : null;
      document.body.classList.remove("msearch-input", "msearching");
      if (tb) { tb.classList.remove("searching"); tb.style.bottom = ""; }
      if (window.__searchBarPortal) window.__searchBarPortal(false);
      syncMobileSearchPill(input.value.trim());
      if (!(opts && opts.skipFlip) && fromRect && fromRect.width && orb && document.body.classList.contains("msearch-browse") && !reduceMotion()) {
        var toRect = orb.getBoundingClientRect();
        if (toRect.width) {
          var dx = (fromRect.left + fromRect.width / 2) - (toRect.left + toRect.width / 2);
          var dy = (fromRect.top + fromRect.height / 2) - (toRect.top + toRect.height / 2);
          var sx = Math.max(0.5, Math.min(1.5, fromRect.width / toRect.width));
          var sy = Math.max(0.5, Math.min(1.5, fromRect.height / toRect.height));
          orb.style.transition = "none";
          orb.style.transformOrigin = "center center";
          orb.style.transform = "translate3d(" + dx + "px," + dy + "px,0) scale(" + sx + "," + sy + ")";
          void orb.offsetWidth;
          orb.style.transition = "transform .34s cubic-bezier(.22,1,.36,1)";
          orb.style.transform = "";
          var cleanOut = function () {
            orb.style.transition = "";
            orb.style.transformOrigin = "";
            orb.style.transform = "";
          };
          orb.addEventListener("transitionend", cleanOut, { once: true });
          setTimeout(cleanOut, 400);
        }
      }
    }
    window.__enterMobileSearchInput = enterMobileInput;
    window.__exitMobileSearchInput = exitMobileInput;
    window.__resetMobileSearchDrop = function () { wantOpen = false; lastQ = null; clearTimeout(timer); };

    function close() {
      if (document.documentElement.clientWidth <= 900) {
        exitMobileInput();
        return;
      }
      wantOpen = false;
      drop.hidden = true;
      var tb = $("topbar");
      if (tb) { tb.classList.remove("searching"); tb.style.bottom = ""; }
      document.body.classList.remove("msearching", "msearch-input");
      var bd = $("m-search-backdrop"); if (bd) bd.hidden = true;
      var d = $("search-drop"); if (d) d.style.bottom = "";
      var pb = $("player-bar"); if (pb) pb.style.bottom = "";
      if (window.__searchBarPortal) window.__searchBarPortal(false);
    }
    window.__closeSearchDrop = close;
    window.__isSearchDropOpen = function () {
      return !drop.hidden || document.body.classList.contains("msearch-input");
    };
    window.editSearchQuery = function (q) {
      if (typeof q === "string") input.value = q;
      lastQ = null;
      syncMobileSearchPill(input.value.trim());
      if (document.documentElement.clientWidth <= 900) {
        enterMobileInput();
      } else {
        input.focus();
      }
      if (input.value.trim()) scheduleSearch();
    };

    function esc(s) {
      return String(s || "").replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
    }

    function renderLib(songs) {
      var libTab = drop.querySelector('.sd-tab[data-sd-tab="lib"]');
      if (libTab) libTab.textContent = songs.length ? "我的资料库 (" + songs.length + ")" : "我的资料库";
      if (!songs.length) {
        lib.innerHTML = '<div class="sd-sec">曲库</div><div class="sd-empty">资料库中没有匹配歌曲</div>';
        return;
      }
      lib.innerHTML = '<div class="sd-sec">曲库 · 点击播放</div>' + songs.map(function (s) {
        return '<div class="sd-row" data-song="' + s.id + '">' +
          '<img class="sd-cov" src="' + s.coverUrl + '" alt="" referrerpolicy="no-referrer">' +
          '<div class="sd-meta"><div class="sd-t">' + esc(s.title) + '</div>' +
          '<div class="sd-s">' + esc(s.artist) + '</div></div>' +
          '<span class="sd-play">▶</span></div>';
      }).join("");
    }

    function renderLinkCard(url) {
      // 系列明链给「收藏为合集」的专门文案（v0.5.0）；短链/其余按视频收藏
      var series = /space\.bilibili\.com\/\d+\/channel\/collectiondetail/i.test(url);
      lib.innerHTML = '<div class="sd-collect">' +
        '<span style="font-size:24px;flex:none">' + (series ? "📚" : "🎬") + '</span>' +
        '<div class="sd-meta"><div class="sd-t">' + (series ? "识别到系列（合集）链接" : "识别到视频链接") + '</div>' +
        '<div class="sd-s">' + (series ? "收藏为合集容器 · 点开逐个收藏" : esc(url)) + '</div></div>' +
        '<button class="sd-go" type="button">' + (series ? "♥ 收藏合集" : "♥ 收藏") + '</button></div>';
      var btn = lib.querySelector(".sd-go");
      btn.addEventListener("click", function () {
        var pid = document.getElementById("collect-playlist-id");
        var body = new URLSearchParams({ url: url, playlist_id: pid ? pid.value : "0" });
        btn.disabled = true;
        btn.textContent = "收藏中…";
        fetch("/web/import", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: body,
        })
          .then(function (r) { return r.text().then(function (t) { return { ok: r.ok, t: t }; }); })
          .then(function (res) {
            btn.disabled = false;
            btn.textContent = "♥ 收藏";
            if (!res.ok) { window.__toast(res.t || "收藏失败"); return; }
            window.__toast("已提交收藏 · 完成后自动入库");
            input.value = "";
            close();
            if (window.htmx) {
              htmx.ajax("GET", "/partials/tasks", { target: "#task-list", swap: "innerHTML" });
              htmx.trigger(document.body, "refreshSongs");
            }
          })
          .catch(function () {
            btn.disabled = false;
            btn.textContent = "♥ 收藏";
            window.__toast("网络错误，请重试");
          });
      });
    }

    function run(q) {
      if (q === lastQ) return;
      lastQ = q;
      var libTab = drop.querySelector('.sd-tab[data-sd-tab="lib"]');
      if (LINK.test(q)) { // 粘贴链接 / BV 号：仅显示收藏卡
        drop.classList.add("link-mode");
        if (libTab) libTab.textContent = "我的资料库";
        renderLinkCard(q);
        web.innerHTML = "";
        return;
      }
      drop.classList.remove("link-mode");
      if (!web.children.length) web.innerHTML = '<div class="sd-empty">搜索中…</div>';
      if (window.BiliPlayer && BiliPlayer.songs) {
        BiliPlayer.songs(q).then(function (songs) { renderLib((songs || []).slice(0, 8)); })
          .catch(function () { renderLib([]); });
      }
      if (window.htmx) {
        htmx.ajax("GET", "/partials/web-search?q=" + encodeURIComponent(q), { target: "#sd-web", swap: "innerHTML" });
      }
    }

    var closeBtn = $("search-close"), backBtn = $("search-back"), backdrop = $("m-search-backdrop"),
        sdTabs = $("sd-tabs"), sdQuick = $("sd-quick");
    var suppressFocusUntil = 0;
    var syncClose = function () { // 桌面端：有输入才显示 ✕（点击清空）；手机端搜索态由 .tb-search.has-q 接管
      if (closeBtn) closeBtn.style.display = (input.value.trim() && !drop.hidden) ? "grid" : "";
    };
    function submitSearchDetail(q) {
      if (!q) return;
      clearTimeout(timer);
      suppressFocusUntil = Date.now() + 300;
      if (document.documentElement.clientWidth <= 900) {
        var tb = $("topbar"), bd = $("m-search-backdrop");
        wantOpen = false;
        drop.hidden = true;
        drop.style.bottom = "";
        drop.classList.remove("link-mode");
        if (bd) bd.hidden = true;
        input.blur();
        input.value = q;
        document.body.classList.remove("msearch-input", "msearch-has-q", "msearch-browse", "msearching");
        if (window.__clearMobileCompact) window.__clearMobileCompact();
        document.body.classList.add("msearch-results");
        document.body.dataset.mtab = "search";
        if (window.__searchBarPortal) window.__searchBarPortal(true);
        if (tb) tb.classList.add("searching");
        syncMobileSearchPill(q);
      } else {
        input.value = q;
        syncClose();
        close();
        input.blur();
      }
      var app = $("app");
      if (!app || !window.htmx) return;
      app.dataset.view = "search";
      if (window.switchView) switchView("search");
      document.body.classList.remove("in-detail");
      var body = $("sr-body");
      if (body) body.innerHTML = '<div class="empty">搜索中…</div>';
      if (mainEl) mainEl.scrollTop = 0;
      htmx.ajax("GET", "/partials/search-detail?q=" + encodeURIComponent(q), { target: "#sr-body", swap: "innerHTML" });
    }
    window.__submitSearchDetail = submitSearchDetail;
    // #27 关键：中文输入法组合期间**绝不重渲染下拉**。
    function scheduleSearch() {
      clearTimeout(timer);
      var q = input.value.trim();
      syncMobileSearchPill(q);
      syncQuickRow(q);
      if (!q) {
        lastQ = null;
        lib.innerHTML = "";
        web.innerHTML = "";
        drop.classList.remove("link-mode");
        document.body.classList.remove("msearch-has-q");
        wantOpen = false;
        drop.hidden = true;
        var libTab = drop.querySelector('.sd-tab[data-sd-tab="lib"]');
        if (libTab) libTab.textContent = "我的资料库";
        if (document.documentElement.clientWidth > 900) close();
      } else {
        document.body.classList.add("msearch-has-q");
        drop.classList.toggle("link-mode", LINK.test(q));
        open();
        timer = setTimeout(function () { run(q); }, 350);
      }
      syncClose();
    }
    input.addEventListener("input", function (e) {
      if (e.isComposing || imeActive) { clearTimeout(timer); return; }
      scheduleSearch();
    });
    input.addEventListener("compositionend", function () { scheduleSearch(); });
    // 回车 → 搜索详情页（上排 UP 主圆形卡、下方歌曲方形网格）
    input.addEventListener("keydown", function (e) {
      if (e.key !== "Enter") return;
      e.preventDefault();
      submitSearchDetail(input.value.trim());
    });
    input.addEventListener("focus", function () {
      if (Date.now() < suppressFocusUntil) { input.blur(); return; }
      if (document.documentElement.clientWidth <= 900) {
        if (document.body.classList.contains("msearch-results") && !document.body.classList.contains("msearch-input")) {
          enterMobileInput();
        }
        return;
      }
      if (input.value.trim()) open();
    });
    if (closeBtn) closeBtn.addEventListener("click", function () {
      if (document.documentElement.clientWidth <= 900 &&
          (document.body.classList.contains("msearch-input") || document.body.classList.contains("msearch-results"))) {
        var wasResultsOnly = document.body.classList.contains("msearch-results") && !document.body.classList.contains("msearch-input");
        input.value = "";
        lastQ = null;
        clearTimeout(timer);
        syncMobileSearchPill("");
        syncQuickRow("");
        drop.classList.remove("link-mode");
        document.body.classList.remove("msearch-has-q", "msearch-results");
        document.body.classList.add("msearch-browse", "msearch-input");
        wantOpen = false;
        drop.hidden = true;
        lib.innerHTML = "";
        web.innerHTML = "";
        var libTab = drop.querySelector('.sd-tab[data-sd-tab="lib"]');
        if (libTab) libTab.textContent = "我的资料库";
        if (wasResultsOnly) {
          var bdEl = $("m-search-backdrop");
          if (bdEl) bdEl.hidden = false;
          var srEl = $("sr-body");
          if (srEl) srEl.innerHTML = "";
          var appEl = $("app");
          if (appEl) {
            appEl.dataset.view = "search-browse";
            document.body.classList.remove("in-detail");
            if (window.switchView) switchView("search-browse");
            document.body.dataset.mtab = "search";
          }
        }
        try { input.focus({ preventScroll: true }); } catch (err) { input.focus(); }
        return;
      }
      input.value = "";
      close();
      input.blur();
      syncClose();
      // 搜索详情页点 ✕：清空并返回主页
      if ($("app").dataset.view === "search" && window.goHome) goHome();
    });
    if (backBtn) backBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      if (document.body.classList.contains("msearch-input")) {
        exitMobileInput();
      } else if (document.body.classList.contains("msearch-results") && window.__exitMobileSearchResults) {
        window.__exitMobileSearchResults();
      }
    });
    if (backdrop) backdrop.addEventListener("click", function () {
      exitMobileInput();
    });
    if (sdTabs) {
      sdTabs.addEventListener("mousedown", function (e) { e.preventDefault(); }); // 点分栏保持输入法焦点不闪
      sdTabs.addEventListener("click", function (e) {
        var btn = e.target.closest(".sd-tab");
        if (btn && btn.dataset.sdTab) setMobileSearchTab(btn.dataset.sdTab);
      });
    }
    if (sdQuick) sdQuick.addEventListener("click", function () {
      submitSearchDetail(input.value.trim());
    });
    lib.addEventListener("click", function (e) {
      var row = e.target.closest("[data-song]");
      if (row && window.BiliPlayer) { BiliPlayer.playById(Number(row.dataset.song)); close(); }
    });
    // B 站结果：UP 主行进作品页；视频行在线试听（收藏走播放条星星）
    web.addEventListener("click", function (e) {
      var upRow = e.target.closest(".sd-up");
      if (upRow) {
        close();
        if (window.openUpByMid) openUpByMid(upRow.dataset.mid, upRow.dataset.name);
        return;
      }
      var row = e.target.closest(".sd-row");
      if (!row || !row.dataset.bvid || !window.playStream) return;
      window.playRecRow(row, true);
      close();
    });
    document.addEventListener("click", function (e) {
      if (e.target.closest("#m-orb, #m-nav-exit, #search-back, #m-search-backdrop, .msb-tag")) return;
      if (document.body.classList.contains("msearch-results") && !document.body.classList.contains("msearch-input")) return;
      if (!e.target.closest("#search-drop") && !e.target.closest("#tbSearch") && !e.target.closest(".sr-query-pill")) close();
    });
  })();

  (function () {
    var VALID_CF = ["0", "0.5", "1", "1.5", "2"];
    function normalizeCf(v) {
      var s = String(v || "0");
      return VALID_CF.indexOf(s) !== -1 ? s : "0";
    }
    function paintCrossfadeUI(val) {
      var v = normalizeCf(val);
      document.querySelectorAll("[data-crossfade-seconds]").forEach(function (box) {
        box.querySelectorAll("[data-cf-val]").forEach(function (btn) {
          var on = btn.dataset.cfVal === v;
          btn.classList.toggle("on", on);
          btn.setAttribute("aria-checked", on ? "true" : "false");
        });
        var lb = box.querySelector("[data-cf-label]");
        if (lb) {
          lb.textContent = v === "0" ? "关闭" : v + " 秒";
          lb.classList.toggle("is-on", v !== "0");
        }
      });
    }
    var savedCf = "0";
    try { savedCf = localStorage.getItem("bmCrossfade") || "0"; } catch (e) {}
    paintCrossfadeUI(savedCf);
    document.addEventListener("click", function (e) {
      var btn = e.target.closest && e.target.closest(".cf-opt[data-cf-val]");
      if (!btn) return;
      var v = normalizeCf(btn.dataset.cfVal);
      try { localStorage.setItem("bmCrossfade", v); } catch (e) {}
      paintCrossfadeUI(v);
    }, true);
  })();

  // ---------- 音量（双 audio 元素同步；--p 驱动滑条粉色填充；歌词页 ly-vol 双向同步） ----------
  (function () {
    var vol = $("vol"), lyVol = $("ly-vol");
    var apply = function (v) {
      if (window.BiliPlayer) window.BiliPlayer.setVolume(v);
    };
    var syncLy = function (v) {
      if (!lyVol) return;
      lyVol.value = Math.round(v * 100);
    };
    // #19 音量条粉色填充：--p 由 JS 同步（CSS 渐变消费；#vol 旋转后自下而上填充）
    var syncFill = function (el) {
      if (el) el.style.setProperty("--p", el.value + "%");
    };
    syncFill(vol); syncFill(lyVol);
    if (lyVol) syncLy(vol.value / 100);
    vol.addEventListener("input", function () {
      // #27 镜像态：这条音量条 = 在放的那台设备的音量（不是本机的）
      if (window.BiliBarMirror && BiliBarMirror.isOn()) {
        syncFill(vol);
        if (window.__sessionSync) window.__sessionSync.setRemoteVolume(Number(vol.value));
        return;
      }
      var v = vol.value / 100;
      apply(v);
      syncLy(v);
      syncFill(vol); syncFill(lyVol);
    });
    if (lyVol) lyVol.addEventListener("input", function () {
      var v = lyVol.value / 100;
      apply(v);
      syncLy(v);
      syncFill(vol); syncFill(lyVol);
      vol.value = lyVol.value;
    });
  })();

  // ---------- 点播放胶囊 → 跟手按下反馈 + 点按/上滑跟手形变展开播放详情页 ----------
  (function () {
    var bar = $("player-bar");
    if (!bar || !window.toggleLyrics) return;
    var gesture = null, lastPointerTapAt = 0, swallowBarTouchEnd = false;
    var clearPress = function () { bar.classList.remove("bar-pressing"); };
    var computeSpan = function () {
      return Math.max(240, Math.min(440, (window.innerHeight || 760) * 0.48));
    };
    var isControlTarget = function (t) {
      if (!t || !t.closest) return false;
      if (t.closest("button, input, .p-acts, .volhost, .p-prog")) return true;
      if (window.innerWidth > 900 && t.closest("#player-artist")) return true;
      return false;
    };
    bar.addEventListener("touchstart", function () { swallowBarTouchEnd = false; }, { passive: true });
    bar.addEventListener("pointerdown", function (e) {
      swallowBarTouchEnd = false;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (isControlTarget(e.target)) return;
      var panel = $("lyrics-panel");
      if (panel && !panel.classList.contains("hidden")) return;
      if (window.__isDevPickOpen && window.__isDevPickOpen()) return;
      gesture = {
        pid: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        dragOriginY: e.clientY,
        lastY: e.clientY,
        lastT: performance.now(),
        vy: 0,
        span: computeSpan(),
        mode: "tap",
        scrubbing: false
      };
      bar.classList.add("bar-pressing");
    });
    window.addEventListener("pointermove", function (e) {
      if (!gesture || e.pointerId !== gesture.pid) return;
      if (bar.classList.contains("stream-armed") || bar.classList.contains("dragging") || bar.classList.contains("want-local")) {
        gesture = null;
        clearPress();
        return;
      }
      if (gesture.mode === "tap") {
        var dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
        if (dy <= -8 && -dy > Math.abs(dx) * 1.15) {
          clearPress();
          gesture.mode = "swipeup";
          gesture.dragOriginY = e.clientY;
          gesture.lastY = e.clientY;
          gesture.lastT = performance.now();
          gesture.vy = 0;
          gesture.scrubbing = PlayerPillMorph.beginOpenDrag($("lyrics-panel"));
        } else if (Math.hypot(dx, dy) >= 12) {
          gesture = null;
          clearPress();
        }
        return;
      }
      if (gesture.scrubbing && !PlayerPillMorph.isScrubbing()) {
        gesture = null;
        return;
      }
      var now = performance.now();
      var dt = now - gesture.lastT;
      if (dt > 0) {
        var instVy = (e.clientY - gesture.lastY) / Math.max(8, dt);
        gesture.vy = gesture.vy * 0.45 + instVy * 0.55;
        gesture.lastY = e.clientY;
        gesture.lastT = now;
      }
      if (gesture.scrubbing) {
        var effectiveDy = Math.max(0, gesture.dragOriginY - e.clientY);
        var progress = Math.min(1, effectiveDy / gesture.span);
        PlayerPillMorph.scrubDrag(progress);
      }
    });
    function finishBarTap(g, e, onBar) {
      if (bar.classList.contains("dragging") || bar.classList.contains("want-local") || bar.classList.contains("stream-armed")) {
        if (g.mode === "swipeup" && g.scrubbing && PlayerPillMorph.isScrubbing()) PlayerPillMorph.endDrag(true, -0.8);
        return;
      }
      if (g.mode === "tap") {
        if (Date.now() - Number(bar.dataset.dragAt || 0) < 350) return;
        var dx = e.clientX - g.x, dy = e.clientY - g.y;
        if (Math.hypot(dx, dy) >= 12) return;
        lastPointerTapAt = Date.now();
        swallowBarTouchEnd = true;
        swallowNextGhostClick(500);
        if (onBar) e.stopPropagation();
        toggleLyrics();
        return;
      }
      lastPointerTapAt = Date.now();
      swallowBarTouchEnd = true;
      swallowNextGhostClick(500);
      var effectiveDy = Math.max(0, g.dragOriginY - e.clientY);
      var dragFraction = effectiveDy / g.span;
      var staleMs = performance.now() - g.lastT;
      var upVy = -(staleMs > 80 ? 0 : g.vy * Math.max(0, 1 - staleMs / 100));
      var shouldOpen = (dragFraction >= 0.24 && upVy >= -0.25) || (effectiveDy >= 40 && upVy >= 0.45);
      if (g.scrubbing && PlayerPillMorph.isScrubbing()) {
        var releaseVel = (upVy * 1000) / g.span;
        PlayerPillMorph.endDrag(!shouldOpen, releaseVel);
        var btnLy = $("btn-lyrics");
        if (btnLy) btnLy.classList.toggle("on", shouldOpen);
      } else if (shouldOpen) {
        toggleLyrics();
      }
    }
    bar.addEventListener("pointerup", function (e) {
      clearPress();
      if (!gesture || e.pointerId !== gesture.pid) return;
      var g = gesture;
      gesture = null;
      finishBarTap(g, e, true);
    });
    window.addEventListener("pointerup", function (e) {
      clearPress();
      if (!gesture || e.pointerId !== gesture.pid) return;
      var g = gesture;
      gesture = null;
      finishBarTap(g, e, false);
    });
    function cancelBarGesture(e) {
      if (!gesture) return;
      if (e && e.pointerId != null && e.pointerId !== gesture.pid) return;
      var g = gesture;
      gesture = null;
      swallowBarTouchEnd = false;
      clearPress();
      if (g.mode === "swipeup" && g.scrubbing && PlayerPillMorph.isScrubbing()) {
        PlayerPillMorph.endDrag(true, -0.8);
      }
    }
    window.addEventListener("pointercancel", cancelBarGesture);
    window.addEventListener("blur", cancelBarGesture);
    bar.addEventListener("touchend", function (e) {
      if (!swallowBarTouchEnd) return;
      swallowBarTouchEnd = false;
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
    bar.addEventListener("click", function (e) {
      if (Date.now() - lastPointerTapAt < 450) return;
      if (Date.now() - Number(bar.dataset.dragAt || 0) < 350) return;
      if (isControlTarget(e.target)) return;
      e.stopPropagation();
      toggleLyrics();
    });
  })();

  // ---------- 手机端播放页：封面 ↔ 歌词 ↔ 队列 三视图切换（含共享封面飞行与渐入过渡） ----------
  (function () {
    var panel = $("lyrics-panel");
    if (!panel) return;
    var activeFly = null;
    function clearFly() {
      if (activeFly) {
        if (activeFly.cleanup) activeFly.cleanup();
        activeFly = null;
      }
      var s = $("lyrics-cover"), b = $("lyrics-cover-big");
      if (s) s.style.visibility = "";
      if (b) b.style.visibility = "";
    }
    function pulseFade(el) {
      if (!el || reduceMotion()) return;
      el.classList.remove("ly-fade-in");
      void el.offsetWidth;
      el.classList.add("ly-fade-in");
    }
    function flyCover(fromEl, toEl, applySwitch) {
      clearFly();
      var mobile = window.innerWidth <= 900;
      if (!mobile || reduceMotion() || !fromEl || !toEl) {
        applySwitch();
        return;
      }
      var fromRect = fromEl.getBoundingClientRect();
      var fromRadius = getComputedStyle(fromEl).borderRadius;
      var src = fromEl.currentSrc || fromEl.getAttribute("src") || toEl.currentSrc || toEl.getAttribute("src") || "";
      applySwitch();
      var toRect = toEl.getBoundingClientRect();
      var toRadius = getComputedStyle(toEl).borderRadius;
      if (!src || fromRect.width < 4 || fromRect.height < 4 || toRect.width < 4 || toRect.height < 4) return;
      toEl.style.visibility = "hidden";
      var fly = document.createElement("img");
      fly.className = "ly-cover-fly";
      fly.alt = "";
      fly.setAttribute("referrerpolicy", "no-referrer");
      fly.src = src;
      fly.style.left = fromRect.left + "px";
      fly.style.top = fromRect.top + "px";
      fly.style.width = fromRect.width + "px";
      fly.style.height = fromRect.height + "px";
      fly.style.borderRadius = fromRadius;
      document.body.appendChild(fly);
      void fly.offsetWidth;
      fly.style.transition = "left .36s cubic-bezier(.32,.72,0,1),top .36s cubic-bezier(.32,.72,0,1),width .36s cubic-bezier(.32,.72,0,1),height .36s cubic-bezier(.32,.72,0,1),border-radius .36s cubic-bezier(.32,.72,0,1)";
      fly.style.left = toRect.left + "px";
      fly.style.top = toRect.top + "px";
      fly.style.width = toRect.width + "px";
      fly.style.height = toRect.height + "px";
      fly.style.borderRadius = toRadius;
      var done = false;
      var cleanup = function () {
        if (done) return;
        done = true;
        toEl.style.visibility = "";
        if (fly.parentNode) fly.remove();
        if (activeFly && activeFly.el === fly) activeFly = null;
      };
      activeFly = { el: fly, cleanup: cleanup };
      fly.addEventListener("transitionend", cleanup, { once: true });
      setTimeout(cleanup, 400);
    }
    function scrollQueueNowIntoView() {
      var scrollBox = document.querySelector("#queue-view .q-scroll");
      var nowRow = document.querySelector("#queue-view .q-now");
      if (scrollBox && nowRow) {
        scrollBox.scrollTop = Math.max(0, nowRow.offsetTop - 8);
      }
    }
    function queueViewActive() { var qv = $("queue-view"); return !!qv && !qv.hidden; }
    function goCover() { // 任意视图 → 播放页（大封面视图，封面从左上角放大飞回中央）
      var wasLyrics = panel.classList.contains("showlyrics");
      var big = $("lyrics-cover-big"), small = $("lyrics-cover");
      var apply = function () {
        panel.classList.remove("showlyrics", "queue-mode");
        var qv = $("queue-view"); if (qv) qv.hidden = true;
        var ls = $("lyrics-scroll"); if (ls) ls.hidden = false;
        pulseFade(document.querySelector(".l-herosong"));
      };
      if (wasLyrics) flyCover(small, big, apply);
      else apply();
    }
    function goLyrics() { // 播放页/队列 → 歌词页
      if (panel.classList.contains("hidden")) window.__showPanel(panel);
      var fromCover = !panel.classList.contains("showlyrics");
      var big = $("lyrics-cover-big"), small = $("lyrics-cover");
      var apply = function () {
        panel.classList.add("showlyrics");
        panel.classList.remove("queue-mode");
        var qv = $("queue-view"); if (qv) qv.hidden = true;
        var ls = $("lyrics-scroll"); if (ls) ls.hidden = false;
        pulseFade($("lyrics-scroll"));
        if (fromCover) pulseFade(document.querySelector(".l-songrow"));
      };
      if (fromCover) flyCover(big, small, apply);
      else { clearFly(); apply(); }
    }
    function goQueue() { // 任意视图 → 播放列表页
      if (panel.classList.contains("hidden")) window.__showPanel(panel);
      var fromCover = !panel.classList.contains("showlyrics");
      var big = $("lyrics-cover-big"), small = $("lyrics-cover");
      var apply = function () {
        panel.classList.add("showlyrics", "queue-mode");
        var qv = $("queue-view"); if (qv) qv.hidden = false;
        var ls = $("lyrics-scroll"); if (ls) ls.hidden = true;
        if (window.__renderQueueView) window.__renderQueueView();
        scrollQueueNowIntoView();
        pulseFade($("queue-view"));
        if (fromCover) pulseFade(document.querySelector(".l-songrow"));
      };
      if (fromCover) flyCover(big, small, apply);
      else { clearFly(); apply(); }
    }
    window.__goQueueView = goQueue;
    window.__goCoverView = goCover;
    window.__toggleQueueView = function () { queueViewActive() ? goCover() : goQueue(); };
    var big = $("lyrics-cover-big");
    if (big) big.addEventListener("click", function () { goLyrics(); });
    var small = $("lyrics-cover");
    if (small) small.addEventListener("click", function () {
      if (panel.classList.contains("showlyrics") && matchMedia("(max-width: 900px)").matches) { goCover(); return; }
      BiliPlayer.toggle();
    });
    var bubble = $("ly-bubble");
    if (bubble) bubble.addEventListener("click", function () {
      if (queueViewActive()) { goLyrics(); return; } // 队列态 → 直接切歌词
      panel.classList.contains("showlyrics") ? goCover() : goLyrics();
    });
    // 播放列表：桌面=右侧栏抽屉，手机=播放页内视图（队列态再按 = 回播放页）
    var lq = $("ly-queue");
    if (lq) lq.addEventListener("click", function () {
      if (window.__isDesktop && window.__isDesktop()) { window.__toggleQueueDrawer(); return; }
      if (window.__toggleQueueView) window.__toggleQueueView();
    });
    // 手机端在播放页空白/顶部/未滚动到顶的列表处下滑时，形变进度实时跟手缩回播放胶囊
    var pull = null, touchPull = null, swallowPanelTouchEnd = false;
    function computeDragSpan() {
      return Math.max(240, Math.min(440, (window.innerHeight || 760) * 0.48));
    }
    panel.addEventListener("touchstart", function (e) {
      swallowPanelTouchEnd = false;
      touchPull = null;
      if (window.innerWidth > 900) return;
      if (panel.classList.contains("hidden") || panel.classList.contains("morphing")) return;
      if (e.target.closest("button, input, a, #song-menu, #pl-menu, #q-menu")) return;
      var scroller = e.target.closest("#lyrics-scroll, #queue-view .q-scroll");
      if (scroller && scroller.scrollTop <= 2 && e.touches && e.touches[0]) {
        touchPull = { x: e.touches[0].clientX, y: e.touches[0].clientY, scroller: scroller, mode: "" };
      }
    }, { passive: true });
    panel.addEventListener("touchmove", function (e) {
      if (document.body.classList.contains("q-dragging")) { touchPull = null; return; }
      if (!touchPull || !e.touches || !e.touches[0]) return;
      if (touchPull.mode === "scroll") return;
      if (touchPull.mode === "drag") {
        if (e.cancelable) e.preventDefault();
        return;
      }
      var dx = e.touches[0].clientX - touchPull.x;
      var dy = e.touches[0].clientY - touchPull.y;
      if (touchPull.scroller.scrollTop > 2 || dy < -3 || (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy))) {
        touchPull.mode = "scroll";
        return;
      }
      if (dy > 3 && dy >= Math.abs(dx)) {
        touchPull.mode = "drag";
        if (e.cancelable) e.preventDefault();
      }
    }, { passive: false });
    panel.addEventListener("touchend", function (e) {
      var lockedPull = pull && pull.locked;
      touchPull = null;
      if (!swallowPanelTouchEnd && !lockedPull) return;
      swallowPanelTouchEnd = false;
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
    panel.addEventListener("touchcancel", function () {
      touchPull = null;
      swallowPanelTouchEnd = false;
    });
    panel.addEventListener("pointerdown", function (e) {
      swallowPanelTouchEnd = false;
      if (window.innerWidth > 900) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (panel.classList.contains("hidden") || panel.classList.contains("morphing")) return;
      if (e.target.closest("button, input, a, #song-menu, #pl-menu, #q-menu")) return;
      var scroller = e.target.closest("#lyrics-scroll, #queue-view .q-scroll");
      if (scroller && scroller.scrollTop > 2) return;
      pull = {
        pid: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        dragOriginY: e.clientY,
        lastY: e.clientY,
        lastT: performance.now(),
        vy: 0,
        span: computeDragSpan(),
        scroller: scroller,
        locked: false,
        scrubbing: false
      };
    });
    window.addEventListener("pointermove", function (e) {
      if (document.body.classList.contains("q-dragging")) { pull = null; return; }
      if (!pull || e.pointerId !== pull.pid) return;
      var dx = e.clientX - pull.x, dy = e.clientY - pull.y;
      if (!pull.locked) {
        if (pull.scroller && pull.scroller.scrollTop > 2) { pull = null; return; }
        if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy)) { pull = null; return; }
        if (dy < -8) { pull = null; return; }
        if (dy >= 8 && dy > Math.abs(dx) * 1.15) {
          pull.locked = true;
          pull.dragOriginY = e.clientY;
          pull.lastY = e.clientY;
          pull.lastT = performance.now();
          pull.vy = 0;
          clearFly();
          pull.scrubbing = PlayerPillMorph.beginDrag(panel);
        } else {
          return;
        }
      }
      if (pull.scrubbing && !PlayerPillMorph.isScrubbing()) {
        pull = null;
        return;
      }
      var now = performance.now();
      var dt = now - pull.lastT;
      if (dt > 0) {
        var instVy = (e.clientY - pull.lastY) / Math.max(8, dt);
        pull.vy = pull.vy * 0.45 + instVy * 0.55;
        pull.lastY = e.clientY;
        pull.lastT = now;
      }
      if (pull.scrubbing) {
        var effectiveDy = Math.max(0, e.clientY - pull.dragOriginY);
        var progress = 1 - Math.min(1, effectiveDy / pull.span);
        PlayerPillMorph.scrubDrag(progress);
      }
    });
    window.addEventListener("pointerup", function (e) {
      if (!pull || e.pointerId !== pull.pid) return;
      var p = pull;
      pull = null;
      if (!p.locked) return;
      swallowPanelTouchEnd = true;
      swallowNextGhostClick(500);
      var effectiveDy = Math.max(0, e.clientY - p.dragOriginY);
      var dragFraction = effectiveDy / p.span;
      var staleMs = performance.now() - p.lastT;
      var vy = staleMs > 80 ? 0 : p.vy * Math.max(0, 1 - staleMs / 100);
      var shouldClose = (dragFraction >= 0.28 && vy >= -0.25) || (effectiveDy >= 44 && vy >= 0.48);
      if (p.scrubbing) {
        if (PlayerPillMorph.isScrubbing()) {
          var releaseVel = -(vy * 1000) / p.span;
          PlayerPillMorph.endDrag(shouldClose, releaseVel);
          if (shouldClose) {
            var btnLy = $("btn-lyrics");
            if (btnLy) btnLy.classList.remove("on");
          }
        }
      } else if (shouldClose) {
        var closeBtn = $("btn-lyrics-close");
        if (closeBtn) closeBtn.click();
      }
    });
    function cancelPanelPull(e) {
      if (!pull) return;
      if (e && e.pointerId != null && e.pointerId !== pull.pid) return;
      var p = pull;
      pull = null;
      touchPull = null;
      if (p.scrubbing && PlayerPillMorph.isScrubbing()) {
        PlayerPillMorph.endDrag(false, 0);
      }
    }
    window.addEventListener("pointercancel", cancelPanelPull);
    window.addEventListener("blur", cancelPanelPull);
  })();

  // ---------- 歌词页控制条：进度/时间跟随当前媒体（曲库歌或试听流），seek 双向 ----------
  (function () {
    var seekEl = $("ly-seek");
    if (!seekEl || !window.BiliPlayer) return;
    var dragging = false;
    var panelOpen = function () { return !$("lyrics-panel").classList.contains("hidden"); };
    var syncFill = function () { seekEl.style.setProperty("--p", (seekEl.value / 10) + "%"); };
    function fmtTime(s) {
      s = Math.max(0, Math.floor(s || 0));
      return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
    }
    function syncLyProgress() {
      if (remote()) return;   // 串流态：进度由远端会话驱动（app.js 的镜像绘制负责），别读本机 audio
      var m = BiliPlayer.activeMedia();
      if (!m || !m.duration || !isFinite(m.duration)) return;
      if (!dragging) {
        seekEl.value = Math.round((m.currentTime / m.duration) * 1000);
        syncFill();
      }
      $("ly-cur").textContent = fmtTime(m.currentTime);
      $("ly-rem").textContent = "-" + fmtTime(Math.max(0, m.duration - m.currentTime));
      window.__paintLyQuality && window.__paintLyQuality(); // 进度条下方档位小字（探测结果异步到达后跟随出现）
    }
    window.__syncLyProgress = syncLyProgress;
    syncFill();

    setInterval(function () {
      if (!panelOpen()) return;
      syncLyProgress();
    }, 500);
    seekEl.addEventListener("input", function () {
      dragging = true;
      window.__lySeekDragging = true;   // app.js 镜像绘制据此别抢滑条
      syncFill();
      var m = BiliPlayer.activeMedia();
      if (m && m.duration) $("ly-cur").textContent = fmtTime((seekEl.value / 1000) * m.duration);
    });
    seekEl.addEventListener("change", function () {
      if (remote()) {   // 串流态：拖的是远端的进度
        var lv = BiliBarMirror && BiliBarMirror.live ? BiliBarMirror.live() : null;
        if (lv && lv.duration && window.__sessionSync) {
          window.__sessionSync.remoteSeek((seekEl.value / 1000) * lv.duration);
        }
      } else {
        var m = BiliPlayer.activeMedia();
        if (m && m.duration) {
          try { m.currentTime = (seekEl.value / 1000) * m.duration; } catch (e) {}
        }
      }
      syncFill();
      dragging = false;
      window.__lySeekDragging = false;
    });
    // #29 第二轮：串流态下详情页的控制条＝遥控「在放的那台」（本机不出声、不改本机状态）
    var remote = function () { return window.BiliBarMirror && BiliBarMirror.isOn && BiliBarMirror.isOn(); };
    var lt = $("ly-toggle");
    if (lt) lt.addEventListener("click", function () {
      if (remote() && window.__sessionSync) { window.__sessionSync.barAction(); return; }
      BiliPlayer.toggle();
    });
    var lp = $("ly-prev");
    if (lp) lp.addEventListener("click", function () {
      if (remote() && window.__sessionSync) { window.__sessionSync.remoteCommand("prev"); return; }
      BiliPlayer.skip(-1);
    });
    var ln = $("ly-next");
    if (ln) ln.addEventListener("click", function () {
      if (remote() && window.__sessionSync) { window.__sessionSync.remoteCommand("next"); return; }
      BiliPlayer.skip(1);
    });

    // 循环钮：顺序 → 列表循环 → 单曲循环。只管 bmLoop 一条轴——随机与电台在队列面板里各自
    // 独立开关，不再像旧版那样和循环挤在同一个 bmPlayMode 枚举里互相顶掉（引擎见 app.js）。
    var LOOPS = [
      { k: "off", name: "顺序播放" },
      { k: "all", name: "列表循环" },
      { k: "one", name: "单曲循环" },
    ];
    var lm = $("ly-mode"), lsh = $("ly-shuffle");
    var curLoop = function () {
      var cur = localStorage.getItem("bmLoop") || "off";
      return LOOPS.filter(function (x) { return x.k === cur; })[0] || LOOPS[0];
    };
    var toggleAxis = function (kind) {   // app.js 未就绪时兜底：只翻本地开关
      if (window.__togglePlayAxis) { window.__togglePlayAxis(kind); return; }
      if (kind === "shuffle") localStorage.setItem("bmShuffle", localStorage.getItem("bmShuffle") === "1" ? "0" : "1");
      else { var cur = localStorage.getItem("bmLoop") || "off"; localStorage.setItem("bmLoop", cur === "off" ? "all" : (cur === "all" ? "one" : "off")); }
    };
    var applyShuffle = function () {
      if (!lsh) return;
      var on = localStorage.getItem("bmShuffle") === "1";
      lsh.classList.toggle("on", on);
      lsh.setAttribute("aria-pressed", on ? "true" : "false");
      lsh.title = on ? "随机播放：开（点按恢复原顺序）" : "随机播放：关（点按打乱播放顺序）";
    };
    var applyMode = function () {
      if (lm) {
        var m = curLoop();
        lm.title = "循环：" + m.name + (m.k === "off" ? "（点按开启列表循环）" : "（点按切换）");
        lm.classList.toggle("on", m.k !== "off");
        lm.classList.toggle("one", m.k === "one");
      }
      applyShuffle();
    };
    if (lm) lm.addEventListener("click", function () {
      toggleAxis("loop");
      applyMode();
      if (window.__toast) window.__toast("循环模式：" + curLoop().name);
    });
    if (lsh) lsh.addEventListener("click", function () {
      toggleAxis("shuffle");
      applyShuffle();
      if (window.__toast) window.__toast("随机播放：" + (localStorage.getItem("bmShuffle") === "1" ? "开" : "关"));
    });
    applyMode();
    window.__syncLyMode = applyMode; // 队列面板改了循环 / 随机 → 这边跟着刷新

    // ＋ 添加至歌单（当前歌）
    var la = $("ly-add");
    if (la) la.addEventListener("click", function (e) {
      e.stopPropagation();
      if (!window.__openPlMenu) return;
      var trial = window.BiliPlayer && BiliPlayer.trialInfo();
      if (trial) __openPlMenu(la.getBoundingClientRect(), "url", {
        bvid: trial.bvid, url: "https://www.bilibili.com/video/" + trial.bvid,
      });
      else {
        var song = BiliPlayer.currentSong();
        if (!song) { window.__toast("当前没有播放的歌"); return; }
        if (song.id) __openPlMenu(la.getBoundingClientRect(), "song", { song: song.id });
        else if (song.bvid) __openPlMenu(la.getBoundingClientRect(), "url", {
          bvid: song.bvid, url: "https://www.bilibili.com/video/" + song.bvid,
        });
      }
    });

    // ··· 详情菜单：加入歌单 / 查看 UP 主 / 复制链接(分享歌曲) / 在 B 站打开
    // 歌词视图顶栏的 ··· 与播放页歌名右侧的 ··· 共用这一份逻辑
    var lastMoreAnchor = null, songMenuCloseTimer = 0, songMenuOpenedAt = 0;
    function syncMoreExpanded(activeAnchor) {
      ["ly-more", "ly-more-big"].forEach(function (id) {
        var b = $(id);
        if (b) b.setAttribute("aria-expanded", b === activeAnchor ? "true" : "false");
      });
    }
    function closeSongMenu(instant) {
      if (songMenuCloseTimer) { clearTimeout(songMenuCloseTimer); songMenuCloseTimer = 0; }
      var sm = $("song-menu");
      PopSpring.close(sm, instant);
      syncMoreExpanded(null);
    }
    window.__closeSongMenu = closeSongMenu;
    function visibleMoreAnchor() {
      if (lastMoreAnchor) {
        var lr = lastMoreAnchor.getBoundingClientRect();
        if (lr.width > 0 && lr.height > 0) return lastMoreAnchor;
      }
      var ids = ["ly-more-big", "ly-more"];
      for (var i = 0; i < ids.length; i++) {
        var el = $(ids[i]);
        if (el) {
          var r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) return el;
        }
      }
      return $("ly-more-big") || $("ly-more");
    }
    function currentSongMenuMeta() {
      if (window.BiliBarMirror && BiliBarMirror.isOn && BiliBarMirror.isOn()) {
        var ms = BiliBarMirror.song ? BiliBarMirror.song() : null;
        if (ms && ms.bvid) return { bvid: ms.bvid, title: ms.title || "", artist: ms.artist || "", id: "", trial: "1" };
      }
      var trial = window.BiliPlayer && BiliPlayer.trialInfo ? BiliPlayer.trialInfo() : null;
      if (trial && trial.bvid) return { bvid: trial.bvid, title: trial.title || "", artist: trial.artist || "", id: "", trial: "1" };
      var song = window.BiliPlayer && BiliPlayer.currentSong ? BiliPlayer.currentSong() : null;
      if (song && song.bvid) {
        var sid = song.id ? String(song.id) : "";
        return { bvid: song.bvid, title: song.title || "", artist: song.artist || "", id: sid, trial: sid ? "" : "1" };
      }
      return null;
    }
    function openSongMenu(anchor) {
      var sm = $("song-menu");
      if (!sm) return;
      if (songMenuCloseTimer) { clearTimeout(songMenuCloseTimer); songMenuCloseTimer = 0; }
      if (!sm.hidden && !sm.dataset.popClosing && lastMoreAnchor === anchor) { closeSongMenu(); return; }
      if (window.__hidePlMenu) window.__hidePlMenu(true);
      if (window.__closeQueueMenu) window.__closeQueueMenu(true);
      var meta = currentSongMenuMeta();
      if (!meta || !meta.bvid) { window.__toast("当前没有播放的歌"); return; }
      var url = "https://www.bilibili.com/video/" + meta.bvid;
      var hasNativeShare = !!((window.BiliMusicNative && typeof window.BiliMusicNative.shareText === "function") || navigator.share);
      var shareBtn = hasNativeShare
        ? '<button type="button" class="pm-item" data-act="share"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M12 3l-4.5 4.5M12 3l4.5 4.5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg><span>分享歌曲</span></button>'
        : '<button type="button" class="pm-item" data-act="share"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg><span>复制链接</span></button>';
      var items = [
        '<button type="button" class="pm-item" data-act="pl"><svg aria-hidden="true"><use href="#i-lib-addpl"/></svg><span>加入歌单</span></button>',
        '<button type="button" class="pm-item" data-act="up"><svg aria-hidden="true"><use href="#i-user"/></svg><span>查看 UP 主</span></button>',
        shareBtn,
        '<button type="button" class="pm-item" data-act="bili"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M10 14L20 4M19 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h6"/></svg><span>在 B 站打开</span></button>',
      ];
      sm.innerHTML = items.join("");
      sm.hidden = false;
      songMenuOpenedAt = Date.now();
      lastMoreAnchor = anchor;
      syncMoreExpanded(anchor);
      var r = anchor.getBoundingClientRect();
      var mh = sm.offsetHeight, mw = sm.offsetWidth;
      sm.style.left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw)) + "px";
      var top = r.bottom + 8;
      if (top + mh > window.innerHeight - 12 && r.top - mh - 8 > 8) top = r.top - mh - 8;
      sm.style.top = Math.max(8, Math.min(window.innerHeight - mh - 8, top)) + "px";
      PopSpring.open(sm, r);
      sm.dataset.bvid = meta.bvid;
      sm.dataset.url = url;
      sm.dataset.trial = meta.trial;
      sm.dataset.songid = meta.id;
      sm.dataset.title = meta.title;
      sm.dataset.artist = meta.artist;
    }
    ["ly-more", "ly-more-big"].forEach(function (id) {
      var btn = $(id);
      if (btn) btn.addEventListener("click", function (e) { e.stopPropagation(); openSongMenu(btn); });
    });
    var sm2 = $("song-menu");
    if (sm2) sm2.addEventListener("click", function (e) {
      e.stopPropagation(); // 防止选动作的点击冒泡到 document 误关刚打开的 pl-menu
      var act = e.target.closest("[data-act]");
      if (!act) return;
      var kind = act.dataset.act;
      var anchorForPl = visibleMoreAnchor();
      var bvid = sm2.dataset.bvid;
      if (kind === "share") {
        var link = "https://www.bilibili.com/video/" + bvid;
        var st = sm2.dataset.title || "", sa = sm2.dataset.artist || "";
        // 歌名里常已含 UP 名（「UP - 歌名」），重复就不再拼一遍
        var line = st && sa && st.indexOf(sa) < 0 ? st + " - " + sa : st;
        Promise.resolve(window.__share({ title: st || "分享一首歌", text: line, url: link }))
          .then(function (mode) {
            if (mode === "copy" && !sm2.hidden) {
              act.classList.add("is-copied");
              var label = act.querySelector("span");
              if (label) label.textContent = "已复制链接";
              if (songMenuCloseTimer) clearTimeout(songMenuCloseTimer);
              songMenuCloseTimer = setTimeout(closeSongMenu, 650);
            } else {
              closeSongMenu();
            }
          });
        return;
      }
      closeSongMenu(kind === "pl");
      if (kind === "up") { if (bvid && window.openUp) window.openUp(bvid); return; }
      if (kind === "bili") { window.open("https://www.bilibili.com/video/" + bvid, "_blank", "noopener"); return; }
      // 加入歌单：复用 pl-menu（锚定当前可见的 ··· 按钮）
      if (anchorForPl && window.__openPlMenu) {
        var rect = anchorForPl.getBoundingClientRect();
        if (sm2.dataset.trial) __openPlMenu(rect, "url", { bvid: bvid, url: "https://www.bilibili.com/video/" + bvid });
        else {
          var sid2 = Number(sm2.dataset.songid);
          if (sid2) __openPlMenu(rect, "song", { song: sid2 });
        }
      }
    });
    document.addEventListener("click", function (e) {
      var sm = $("song-menu");
      if (sm && !sm.hidden && !sm.dataset.popClosing && !e.target.closest("#song-menu") && !e.target.closest("#ly-more") && !e.target.closest("#ly-more-big") && Date.now() - songMenuOpenedAt > 350) closeSongMenu();
    });
  })();

  // ---------- 播放状态 → 全局均衡器动画 ----------
  (function () {
    ["audio", "audio2"].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.addEventListener("play", function () { document.body.classList.add("playing"); });
      el.addEventListener("pause", function () {
        var a = $("audio"), b = $("audio2");
        if (a && b && a.paused && b.paused) document.body.classList.remove("playing");
      });
    });
  })();

  // ---------- 统一 Esc 分发器：每次按 Esc 只关闭最顶层 1 个浮层/视图 ----------
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    var mm = $("mini-modal");
    if (mm && !mm.classList.contains("hidden")) {
      e.preventDefault();
      var mc = $("mm-cancel");
      if (mc) mc.click();
      return;
    }
    var lm = $("login-modal");
    if (lm && !lm.classList.contains("hidden")) {
      e.preventDefault();
      if (window.closeLogin) window.closeLogin();
      return;
    }
    var em = $("export-modal");
    if (em && !em.classList.contains("hidden")) {
      e.preventDefault();
      var ec = $("btn-export-close");
      if (ec) ec.click();
      return;
    }
    var pm = $("pl-menu");
    if (pm && !pm.hidden && !pm.dataset.popClosing) {
      e.preventDefault();
      if (window.__hidePlMenu) window.__hidePlMenu();
      else pm.hidden = true;
      return;
    }
    var sm = $("song-menu");
    if (sm && !sm.hidden && !sm.dataset.popClosing) {
      e.preventDefault();
      if (window.__closeSongMenu) window.__closeSongMenu();
      else sm.hidden = true;
      return;
    }
    if (window.__isQueueMenuOpen && window.__isQueueMenuOpen()) {
      e.preventDefault();
      if (window.__closeQueueMenu) window.__closeQueueMenu();
      return;
    }
    var upPop = document.querySelector(".side-user.pop-open");
    if (upPop) {
      e.preventDefault();
      if (window.__closeUserPop) window.__closeUserPop();
      return;
    }
    if (window.__isDevPickOpen && window.__isDevPickOpen()) {
      e.preventDefault();
      if (window.__closeDevPick) window.__closeDevPick();
      return;
    }
    if (window.__isSearchDropOpen && window.__isSearchDropOpen()) {
      e.preventDefault();
      if (window.__closeSearchDrop) window.__closeSearchDrop();
      return;
    }
    if (document.body.classList.contains("qside-open")) {
      e.preventDefault();
      if (window.__toggleQueueDrawer) window.__toggleQueueDrawer(false);
      return;
    }
    var up = $("up-panel");
    if (up && !up.classList.contains("hidden")) {
      e.preventDefault();
      window.__hidePanel(up);
      return;
    }
    var lp = $("lyrics-panel");
    if (lp && !lp.classList.contains("hidden")) {
      e.preventDefault();
      var qv = $("queue-view");
      if (qv && !qv.hidden && window.__setQueueView) {
        window.__setQueueView(false);
        return;
      }
      var bc = $("btn-lyrics-close");
      if (bc) bc.click();
      return;
    }
    var curView = $("app") ? $("app").dataset.view : "home";
    if (curView === "detail" || curView === "search" || curView === "search-browse" || curView === "lib-playlists" || curView === "lib-albums") {
      e.preventDefault();
      if (window.closeDetailTo) window.closeDetailTo();
      else if (window.goHome) window.goHome();
    }
  });

  // ---------- 手机端曲目行删除防误触二次确认（桌面保持即时操作） ----------
  document.addEventListener("click", function (e) {
    if (document.documentElement.clientWidth > 900) return;
    var btn = e.target.closest("[data-del]");
    if (!btn) return;
    if (btn.dataset.confirmed === "1") {
      delete btn.dataset.confirmed;
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (!window.__confirmModal) return;
    window.__confirmModal("删除歌曲？", "将从曲库移除并取消 B 站收藏。", { okText: "删除" })
      .then(function (ok) {
        if (!ok) return;
        btn.dataset.confirmed = "1";
        btn.click();
      });
  }, true);

  // ---------- 全局 HTMX 网络/服务端错误兜底与重试 ----------
  function renderHtmxError(detail) {
    var target = detail && detail.target;
    if (!target || target.id === "task-list") return;
    var xhr = detail.xhr;
    if (xhr && xhr.status === 401) return; // 401 由全局登录拦截器弹扫码窗
    var cfg = detail.requestConfig || {};
    var verb = (cfg.verb || "GET").toUpperCase();
    var path = cfg.path || "";
    var wrap = document.createElement("div");
    wrap.className = "htmx-err";
    wrap.setAttribute("role", "alert");
    var msg = document.createElement("span");
    msg.textContent = "内容加载失败，请稍后重试";
    wrap.appendChild(msg);
    if (path && window.htmx) {
      var retry = document.createElement("button");
      retry.type = "button";
      retry.className = "btn-share";
      retry.textContent = "重试";
      retry.addEventListener("click", function () {
        wrap.innerHTML = '<div class="empty">正在重试…</div>';
        htmx.ajax(verb, path, { target: target, swap: "innerHTML" });
      });
      wrap.appendChild(retry);
    }
    target.replaceChildren(wrap);
  }
  document.body.addEventListener("htmx:responseError", function (e) { renderHtmxError(e.detail); });
  document.body.addEventListener("htmx:sendError", function (e) { renderHtmxError(e.detail); });
  document.body.addEventListener("htmx:timeout", function (e) { renderHtmxError(e.detail); });

  // ---------- 空格 = 全局播放/暂停（#8；#27 修 IME 劫持） ----------
  // 输入场景（输入框/可编辑区）与弹窗打开时不接管；capture + preventDefault：
  // 页面不滚动，聚焦按钮也不会被空格误触（统一走播放开关，含试听态）
  // #27：macOS WKWebView 组合态下 isComposing 常为 false、target 也未必是输入框，
  //      只靠这两道判断会吞掉输入法的空格选词 → 再补三重防线（组合标志 / keyCode 229 / activeElement）
  var imeActive = false;
  document.addEventListener("compositionstart", function () { imeActive = true; }, true);
  document.addEventListener("compositionend", function () {
    // 组合结束后仍可能补发一个 keydown（keyCode 229 / 空格选词），延迟一小段再复位
    setTimeout(function () { imeActive = false; }, 60);
  }, true);
  function inEditable(el) {
    if (!el) return false;
    var tag = el.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
  }
  document.addEventListener("keydown", function (e) {
    if (e.key !== " " || !window.BiliPlayer) return;
    if (e.isComposing || e.keyCode === 229 || imeActive) return;
    if (inEditable(e.target) || inEditable(document.activeElement)) return;
    if (e.target && e.target.closest && e.target.closest("#tbSearch, #search-drop")) return;
    // #27 硬保险：搜索下拉开着 = 用户正在搜索（含 WKWebView 组合态下 activeElement 变 body 的情况），不抢空格
    var sd = $("search-drop");
    if (sd && !sd.hidden) return;
    var login = $("login-modal"), modal = $("mini-modal");
    if ((login && !login.classList.contains("hidden")) || (modal && !modal.classList.contains("hidden"))) return;
    e.preventDefault();
    BiliPlayer.toggle();
  }, true);

  // ---------- 桌面标准快捷键（Ctrl/Cmd+F 搜索、Ctrl/Cmd+←/→ 切歌、Esc 收起弹层） ----------
  document.addEventListener("keydown", function (e) {
    if (e.isComposing || e.keyCode === 229 || imeActive) return;
    var mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && !e.shiftKey && (e.key === "f" || e.key === "F")) {
      var searchInput = $("search");
      if (searchInput && window.innerWidth > 900) {
        e.preventDefault();
        searchInput.focus();
        if (searchInput.select) searchInput.select();
      }
      return;
    }
    if (mod && !e.altKey && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      if (inEditable(e.target) || inEditable(document.activeElement)) return;
      var btn = $(e.key === "ArrowRight" ? "btn-next" : "btn-prev");
      if (btn && !btn.disabled) {
        e.preventDefault();
        btn.click();
      }
      return;
    }
    if (e.key === "Escape") {
      var sideUser = document.querySelector(".side-user.pop-open");
      if (sideUser) {
        sideUser.classList.remove("pop-open");
        var suBtn = $("side-user-btn");
        if (suBtn) suBtn.setAttribute("aria-expanded", "false");
        return;
      }
      var qd = $("q-drawer");
      if (qd && qd.classList.contains("open")) {
        var qClose = $("q-drawer-close");
        if (qClose) qClose.click();
      }
    }
  });

  // ---------- 任务轮询：按需启动，空闲零请求 ----------
  (function () {
    var box = $("task-list");
    if (!box || !box.hasAttribute("hx-get")) return; // 未登录：任务区不轮询
    var busy = false, timer = 0;
    function hasActiveTasks() {
      var marker = box.querySelector("[data-active-tasks]");
      if (marker) return Number(marker.dataset.activeTasks || 0) > 0;
      return !!box.querySelector(".task:not(.st-ready):not(.st-failed):not(.summary)");
    }
    function stopPoll() {
      if (!timer) return;
      clearInterval(timer);
      timer = 0;
    }
    function poll() {
      if (document.hidden || busy || !window.htmx) return;
      var r = htmx.ajax("GET", "/partials/tasks", { target: "#task-list", swap: "innerHTML" });
      if (r && r.then) {
        busy = true;
        r.then(function () { busy = false; }, function () { busy = false; });
      }
    }
    function startPoll() {
      if (timer) return;
      timer = setInterval(function () {
        if (!hasActiveTasks()) { stopPoll(); return; }
        poll();
      }, 2000);
    }
    window.__startTaskPoll = function () { startPoll(); };
    document.body.addEventListener("htmx:afterSwap", function (e) {
      if (!e.target || e.target.id !== "task-list") return;
      if (hasActiveTasks()) startPoll();
      else stopPoll();
    });
    document.body.addEventListener("htmx:afterRequest", function (e) {
      var path = e.detail && e.detail.pathInfo && e.detail.pathInfo.requestPath || "";
      if (path.indexOf("/web/sync") === 0 || path.indexOf("/web/import") === 0) {
        startPoll();
      }
    });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && timer) poll();
    });
  })();

  // ---------- 轻量弹窗（in-app 浏览器常拦截 prompt/confirm，改用页面内弹窗） ----------
  window.__promptModal = function (title, opts) {
    opts = opts || {};
    if (window.__closeUserPop) window.__closeUserPop();
    return new Promise(function (resolve) {
      var box = $("mini-modal-box"), wrap = $("mini-modal");
      box.innerHTML =
        '<h3 style="margin-bottom:12px">' + escapeHtml(title) + "</h3>" +
        '<input id="mm-input" type="text" style="width:100%;height:42px;border-radius:12px;background:var(--card);' +
        'border:1px solid var(--stroke);padding:0 14px;font-size:14px" placeholder="' + escapeHtml(opts.placeholder || "") + '" ' +
        'value="' + escapeHtml(opts.value || "") + '">' +
        '<div class="modal-actions"><button id="mm-cancel" type="button">取消</button><button id="mm-ok" type="button">确定</button></div>';
      wrap.classList.remove("hidden");
      var input = $("mm-input");
      input.focus();
      input.select();
      var done = function (val) {
        wrap.classList.add("hidden");
        document.removeEventListener("keydown", onKey, true);
        resolve(val);
      };
      var onKey = function (ev) {
        if (ev.key === "Enter") { ev.preventDefault(); done(input.value.trim() || null); }
      };
      document.addEventListener("keydown", onKey, true);
      $("mm-ok").addEventListener("click", function () { done(input.value.trim() || null); });
      $("mm-cancel").addEventListener("click", function () { done(null); });
    });
  };
  window.__confirmModal = function (title, text, opts) {
    opts = opts || {};
    if (window.__closeUserPop) window.__closeUserPop();
    var okText = opts.okText || "确定";
    var okStyle = opts.danger === false ? "" : ' style="background:#e05252;color:#fff"';
    return new Promise(function (resolve) {
      var box = $("mini-modal-box"), wrap = $("mini-modal");
      box.innerHTML =
        '<h3 style="margin-bottom:10px">' + escapeHtml(title) + "</h3>" +
        '<p style="font-size:12.5px;color:var(--txt2);line-height:1.8">' + escapeHtml(text) + "</p>" +
        '<div class="modal-actions"><button id="mm-cancel" type="button">取消</button>' +
        '<button id="mm-ok" type="button"' + okStyle + ">" + escapeHtml(okText) + "</button></div>";
      wrap.classList.remove("hidden");
      var done = function (val) { wrap.classList.add("hidden"); resolve(val); };
      $("mm-ok").addEventListener("click", function () { done(true); });
      $("mm-cancel").addEventListener("click", function () { done(false); });
    });
  };

  // ---------- 行内"加入歌单"菜单 ----------
  (function () {
    var menu = $("pl-menu");
    if (!menu) return;
    var plMenuOpenedAt = 0;
    var activeAnchor = null;
    var plTouchStart = null;
    var plScrollArmed = false;
    var plScrollArmAt = 0;

    function isPlMenuOpen() {
      return !menu.hidden && !menu.dataset.popClosing;
    }
    function isIgnoredPlScrollTarget(target) {
      if (!target) return true;
      if (target === menu || (menu.contains && menu.contains(target))) return true;
      if (target.classList && target.classList.contains("ticker-on")) return true;
      if (target.dataset && (target.dataset.tickerWatch === "1" || target.dataset.autoScrolling === "1")) return true;
      if (target.id === "player-title" || target.id === "lyrics-scroll") return true;
      if (target.closest && target.closest("#player-bar, #lyrics-panel, #q-drawer, #queue-view")) return true;
      return false;
    }
    function hide(instant) {
      plTouchStart = null;
      plScrollArmed = false;
      plScrollArmAt = 0;
      activeAnchor = null;
      PopSpring.close(menu, instant);
    }
    window.__hidePlMenu = hide;
    function collectPlaylists() {
      var nodes = document.querySelectorAll("#playlists-bar .side-pl");
      if (!nodes.length) nodes = document.querySelectorAll("#mlib-pls .side-pl");
      var items = [], seen = {};
      nodes.forEach(function (el) {
        var pid = el.dataset.pl;
        if (!pid || pid === "0" || seen[pid]) return;
        seen[pid] = 1;
        items.push({ id: pid, name: el.dataset.name || "" });
      });
      return items;
    }
    function renderPlMenu(mode, data) {
      var items = collectPlaylists();
      var extra = "";
      if (mode === "song" && data && data.removeId && data.removeKind) {
        var rmLabel = data.removeKind === "uncollect" ? "移出曲库" : "删除歌曲";
        extra = '<button type="button" class="pm-item pm-danger" data-pm-remove="' +
          escapeHtml(data.removeKind) + '" data-pm-song="' + escapeHtml(data.removeId) + '">' +
          '<span class="nm">' + rmLabel + "</span></button>";
      }
      return '<div class="pm-title">' + (mode === "url" ? "加入歌单（收藏入库）" : "加入歌单") + "</div>" +
        items.map(function (p) {
          var safeId = escapeHtml(p.id), safeName = escapeHtml(p.name);
          return '<button type="button" class="pm-item" data-pm="' + safeId + '" data-name="' + safeName + '">' +
            '<span class="nm">' + safeName + "</span></button>";
        }).join("") +
        '<button type="button" class="pm-item pm-new" data-new="1">＋ 新建歌单</button>' +
        extra;
    }
    function positionMenu(rect) {
      var mw = menu.offsetWidth || 200, mh = menu.offsetHeight || 160;
      var isMobile = window.innerWidth <= 900;
      var pad = isMobile ? 12 : 8;
      var bottomPad = isMobile ? 96 : 8;
      var anchorRight = rect && typeof rect.right === "number" ? rect.right : window.innerWidth / 2 + mw / 2;
      var anchorTop = rect && typeof rect.top === "number" ? rect.top : window.innerHeight / 2;
      var anchorBottom = rect && typeof rect.bottom === "number" ? rect.bottom : anchorTop;
      var desiredLeft = (rect && rect.centerX != null) ? (rect.centerX - mw / 2) : (anchorRight - mw);
      var left = Math.max(pad, Math.min(window.innerWidth - mw - pad, desiredLeft));
      var top = anchorBottom + 6;
      if (top + mh > window.innerHeight - bottomPad && anchorTop - mh - 6 >= pad) {
        top = anchorTop - mh - 6; // 放锚点上方，避开手机底栏
      }
      top = Math.max(pad, Math.min(window.innerHeight - mh - pad, top));
      menu.style.left = Math.round(left) + "px";
      menu.style.top = Math.round(top) + "px";
    }

    // 供歌词页 ＋/···、桌面行内按钮与手机长按共用：rect=锚点，mode="song"(data.song)|"url"(data.bvid/url)
    window.__openPlMenu = function (rect, mode, data, anchorEl) {
      if (window.__closeSongMenu) window.__closeSongMenu(true);
      else { var sm = $("song-menu"); if (sm) sm.hidden = true; }
      if (window.__closeMobileAvatarPop) window.__closeMobileAvatarPop(true);
      menu.innerHTML = renderPlMenu(mode, data);
      menu.hidden = false;
      plMenuOpenedAt = Date.now();
      activeAnchor = anchorEl || null;
      plTouchStart = null;
      plScrollArmed = false;
      plScrollArmAt = 0;
      positionMenu(rect);
      PopSpring.open(menu, rect);
      menu.dataset.mode = mode;
      if (mode === "url") {
        menu.dataset.bvid = (data && data.bvid) || "";
        menu.dataset.url = (data && data.url) || "";
        delete menu.dataset.song;
      } else {
        menu.dataset.song = (data && data.song) || "";
        delete menu.dataset.bvid;
        delete menu.dataset.url;
      }
    };

    // 捕获阶段拦截：菜单打开期间点击外界一律吞掉，彻底杜绝点击穿透到底下歌曲行
    document.addEventListener("click", function (e) {
      if (!isPlMenuOpen()) return;
      if (e.target && menu.contains && menu.contains(e.target)) return;
      var desktopOtherBtn = window.innerWidth > 900 && e.target && e.target.closest &&
        e.target.closest(".addto[data-add], .addto[data-rec]");
      if (desktopOtherBtn && desktopOtherBtn !== activeAnchor) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      if (Date.now() - plMenuOpenedAt > 280) hide();
    }, true);

    // 滑动 / 滚动外界屏幕时立刻关闭菜单（菜单内部滚动不受影响）
    document.addEventListener("wheel", function (e) {
      if (!isPlMenuOpen()) return;
      if (e.target === menu || (menu.contains && menu.contains(e.target))) return;
      plScrollArmed = true;
      plScrollArmAt = Date.now();
      hide();
    }, { capture: true, passive: true });
    document.addEventListener("touchstart", function (e) {
      if (!isPlMenuOpen()) return;
      if (e.target === menu || (menu.contains && menu.contains(e.target))) {
        plTouchStart = null;
        return;
      }
      if (e.touches && e.touches[0]) {
        plTouchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      }
    }, { capture: true, passive: true });
    document.addEventListener("touchmove", function (e) {
      if (!isPlMenuOpen() || !plTouchStart || !e.touches || !e.touches[0]) return;
      var dx = e.touches[0].clientX - plTouchStart.x;
      var dy = e.touches[0].clientY - plTouchStart.y;
      if (Math.hypot(dx, dy) >= 10) {
        plScrollArmed = true;
        plScrollArmAt = Date.now();
        plTouchStart = null;
        hide();
      }
    }, { capture: true, passive: true });
    var clearPlTouch = function () { plTouchStart = null; };
    document.addEventListener("touchend", clearPlTouch, { capture: true, passive: true });
    document.addEventListener("touchcancel", clearPlTouch, { capture: true, passive: true });
    document.addEventListener("scroll", function (e) {
      if (!isPlMenuOpen()) return;
      if (isIgnoredPlScrollTarget(e.target)) return;
      if (!plScrollArmed || Date.now() - plScrollArmAt > 1500) return;
      hide();
    }, { capture: true, passive: true });

    document.addEventListener("click", function (e) {
      var songBtn = e.target.closest && e.target.closest(".addto[data-add]");
      var recBtn = e.target.closest && e.target.closest(".addto[data-rec]");
      if (songBtn || recBtn) {
        e.stopPropagation();
        var anchor = recBtn || songBtn;
        if (isPlMenuOpen() && activeAnchor === anchor && Date.now() - plMenuOpenedAt > 280) {
          hide();
          return;
        }
        var mode = recBtn ? "url" : "song";
        var data = recBtn
          ? { bvid: recBtn.dataset.rec, url: recBtn.dataset.url }
          : { song: songBtn.dataset.add };
        window.__openPlMenu(anchor.getBoundingClientRect(), mode, data, anchor);
        return;
      }
      var pick = e.target.closest && e.target.closest("[data-pm]");
      if (pick && isPlMenuOpen()) {
        e.stopPropagation();
        var pid = pick.dataset.pm, name = pick.dataset.name;
        hide();
        swallowNextGhostClick(280);
        if (menu.dataset.mode === "url") {
          // 推荐卡：收藏入库到所选歌单（转正出池）
          fetch("/web/import", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ url: menu.dataset.url, playlist_id: pid }),
          })
            .then(function (r) { return r.text().then(function (t) { return { ok: r.ok, t: t }; }); })
            .then(function (res) {
              if (!res.ok) { window.__toast(res.t || "加入失败"); return; }
              window.__markCollected && window.__markCollected(menu.dataset.bvid);
              window.__toast("已加入「" + name + "」· B 站收藏夹已同步");
              var card = document.querySelector('.reccard .addto[data-rec="' + menu.dataset.bvid + '"]');
              var rc = card ? card.closest(".reccard") : null;
              if (rc) {
                rc.classList.add("gone");
                setTimeout(function () { if (rc.parentNode) rc.remove(); }, 450);
              }
              if (window.htmx) htmx.trigger(document.body, "refreshSongs");
            })
            .catch(function () { window.__toast("网络错误，请重试"); });
          return;
        }
        var songId = menu.dataset.song;
        fetch("/web/playlists/add-song", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ song_id: songId, playlist_id: pid }),
        })
          .then(function (r) { return r.text().then(function (t) { return { ok: r.ok, t: t }; }); })
          .then(function (res) {
            if (!res.ok) { window.__toast(res.t || "加入失败"); return; }
            window.__toast("已加入「" + name + "」· B 站收藏夹已同步");
            if (window.htmx) {
              htmx.ajax("GET", "/partials/playlists", { target: "#playlists-bar", swap: "innerHTML" });
              htmx.trigger(document.body, "refreshSongs");
              htmx.trigger(document.body, "playlistsChanged");
            }
            if (dtState.kind === "album" && dtState.id) {
              loadAlbumTracks(dtState.id, albumDetailGeneration).catch(function () {});
            }
          })
          .catch(function () { window.__toast("网络错误，请重试"); });
        return;
      }
      var rm = e.target.closest && e.target.closest("[data-pm-remove]");
      if (rm && isPlMenuOpen()) {
        e.stopPropagation();
        var rmKind = rm.dataset.pmRemove, rmSongId = rm.dataset.pmSong;
        hide();
        swallowNextGhostClick(280);
        if (rmSongId) {
          var rowEl = document.querySelector('.trk[data-play="' + rmSongId + '"]');
          if (rowEl) rowEl.hidden = true;
          var req = rmKind === "uncollect"
            ? fetch("/api/songs/" + encodeURIComponent(rmSongId) + "/uncollect", { method: "POST" })
            : fetch("/api/songs/" + encodeURIComponent(rmSongId), { method: "DELETE" });
          req.then(function (r) {
            if (!r.ok) throw new Error("remove failed");
            if (window.htmx) {
              htmx.trigger(document.body, "refreshSongs");
              htmx.trigger(document.body, "playlistsChanged");
            }
          }).catch(function () {
            if (rowEl) rowEl.hidden = false;
            window.__toast && window.__toast("操作失败，请重试");
          });
        }
        return;
      }
      if (e.target.closest && e.target.closest("[data-new]") && isPlMenuOpen()) {
        e.stopPropagation();
        hide();
        swallowNextGhostClick(280);
        if (window.createPlaylist) createPlaylist();
        return;
      }
    });
  })();

  // ---------- 手机端曲目行手势：左右滑动=下一首播放，长按=加入歌单（防误触） ----------
  (function () {
    var LONG_PRESS_MS = 460;
    var PRESS_HINT_MS = 130;
    var SWIPE_LOCK_X = 14;
    var SWIPE_COMMIT_X = 62;
    var SWIPE_MAX_OFFSET = 92;
    var state = null;
    var activeCue = null;

    function isMobileViewport() {
      return window.innerWidth <= 900;
    }
    function anyPopupOpen() {
      var ids = ["pl-menu", "song-menu", "m-avatar-pop"];
      for (var i = 0; i < ids.length; i++) {
        var el = $(ids[i]);
        if (el && !el.hidden && !el.dataset.popClosing) return true;
      }
      return false;
    }
    function clearTimers(st) {
      if (!st) return;
      if (st.hintTimer) { clearTimeout(st.hintTimer); st.hintTimer = 0; }
      if (st.lpTimer) { clearTimeout(st.lpTimer); st.lpTimer = 0; }
    }
    function removeCue() {
      if (activeCue && activeCue.parentNode) activeCue.parentNode.removeChild(activeCue);
      activeCue = null;
    }
    function ensureCue(row, dir) {
      var host = row.closest ? row.closest(".tracklist") : row.parentElement;
      if (!host) return null;
      if (!activeCue || activeCue.parentNode !== host) {
        removeCue();
        var cue = document.createElement("div");
        cue.className = "trk-swipe-cue";
        cue.setAttribute("aria-hidden", "true");
        cue.innerHTML =
          '<span class="tsc-pill">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>' +
            '<span class="tsc-txt">下一首播放</span>' +
          "</span>";
        host.appendChild(cue);
        activeCue = cue;
      }
      activeCue.style.top = (row.offsetTop || 0) + "px";
      activeCue.style.height = (row.offsetHeight || 66) + "px";
      activeCue.classList.toggle("from-left", dir > 0);
      activeCue.classList.toggle("from-right", dir < 0);
      return activeCue;
    }
    function flashNextConfirm(row) {
      if (!row || !row.appendChild) return;
      var old = row.querySelector && row.querySelector(".trk-next-badge");
      if (old && old.parentNode) old.parentNode.removeChild(old);
      var badge = document.createElement("span");
      badge.className = "trk-next-badge";
      badge.textContent = "下一首播放";
      row.appendChild(badge);
      row.classList.add("trk-next-flash");
      setTimeout(function () {
        if (row.classList) row.classList.remove("trk-next-flash");
        if (badge.parentNode) badge.parentNode.removeChild(badge);
      }, 950);
    }
    function triggerPlayNext(row) {
      var btn = row.querySelector ? row.querySelector(".q-next-btn") : null;
      if (btn && window.__playNextFromBtn) {
        window.__playNextFromBtn(btn);
      } else if (window.__playNextFromBtn) {
        window.__playNextFromBtn({
          dataset: { songId: row.dataset.play || "", bvid: row.dataset.bvid || "", artist: row.dataset.artist || "" },
          parentElement: row,
          classList: { remove: function () {}, add: function () {} },
        });
      }
      flashNextConfirm(row);
    }
    function openMenuForRow(row, touchX) {
      if (!window.__openPlMenu) return;
      var r = row.getBoundingClientRect();
      var anchorRect = {
        left: touchX - 24,
        right: touchX + 24,
        centerX: touchX,
        top: r.top,
        bottom: r.bottom,
        width: 48,
        height: r.height,
      };
      if (row.dataset.play) {
        var delBtn = row.querySelector ? row.querySelector(".del[data-del], .del[data-uncollect]") : null;
        var data = { song: row.dataset.play };
        if (delBtn && delBtn.dataset) {
          if (delBtn.dataset.uncollect) {
            data.removeKind = "uncollect";
            data.removeId = delBtn.dataset.uncollect;
          } else if (delBtn.dataset.del) {
            data.removeKind = "del";
            data.removeId = delBtn.dataset.del;
          }
        }
        window.__openPlMenu(anchorRect, "song", data);
      } else if (row.dataset.bvid) {
        window.__openPlMenu(anchorRect, "url", {
          bvid: row.dataset.bvid,
          url: "https://www.bilibili.com/video/" + row.dataset.bvid,
        });
      }
    }
    function snapBack(row) {
      if (!row) return;
      row.classList.remove("trk-swiping", "trk-swipe-armed");
      row.classList.add("trk-swipe-snap");
      row.style.transform = "";
      var cue = activeCue;
      if (cue) cue.classList.add("fading");
      setTimeout(function () {
        row.classList.remove("trk-swipe-snap");
        if (cue && cue === activeCue) removeCue();
        else if (cue && cue.parentNode) cue.parentNode.removeChild(cue);
      }, 260);
    }
    function resetState() {
      if (!state) return;
      clearTimers(state);
      if (state.row) state.row.classList.remove("trk-pressing");
      if (state.mode === "swipe") snapBack(state.row);
      state = null;
    }

    document.addEventListener("touchstart", function (e) {
      if (!isMobileViewport() || anyPopupOpen()) return;
      if (!e.touches || e.touches.length !== 1) { resetState(); return; }
      var target = e.target;
      if (!target || !target.closest) return;
      if (target.closest("button, a, input")) return;
      var row = target.closest(".trk");
      if (!row || (!row.dataset.play && !row.dataset.bvid)) return;
      resetState();
      var t = e.touches[0];
      var st = {
        row: row,
        startX: t.clientX,
        startY: t.clientY,
        lastX: t.clientX,
        mode: "pending",
        armed: false,
        hintTimer: 0,
        lpTimer: 0,
      };
      st.hintTimer = setTimeout(function () {
        if (state === st && st.mode === "pending") row.classList.add("trk-pressing");
      }, PRESS_HINT_MS);
      st.lpTimer = setTimeout(function () {
        if (state !== st || st.mode !== "pending") return;
        st.mode = "longpress";
        row.classList.remove("trk-pressing");
        if (navigator.vibrate) try { navigator.vibrate(14); } catch (err) {}
        swallowNextGhostClick(550);
        openMenuForRow(row, st.lastX);
      }, LONG_PRESS_MS);
      state = st;
    }, { capture: true, passive: true });

    document.addEventListener("touchmove", function (e) {
      if (!state || !e.touches || e.touches.length !== 1) { resetState(); return; }
      var t = e.touches[0];
      var dx = t.clientX - state.startX;
      var dy = t.clientY - state.startY;
      var absX = Math.abs(dx), absY = Math.abs(dy);
      state.lastX = t.clientX;
      if (state.mode === "longpress") return;
      if (state.mode === "scroll") return;
      if (state.mode === "pending") {
        if (absX >= 10 || absY >= 10) {
          clearTimers(state);
          state.row.classList.remove("trk-pressing");
        }
        if (absY >= 10 && absY > absX * 0.85) {
          state.mode = "scroll";
          return;
        }
        if (absX >= SWIPE_LOCK_X && absX > absY * 1.35) {
          state.mode = "swipe";
          state.row.classList.add("trk-swiping");
          state.row.classList.remove("trk-swipe-snap");
        } else {
          return;
        }
      }
      if (state.mode === "swipe") {
        if (e.cancelable) e.preventDefault();
        var dir = dx >= 0 ? 1 : -1;
        var dist = absX <= SWIPE_COMMIT_X
          ? absX * 0.85
          : SWIPE_COMMIT_X * 0.85 + (absX - SWIPE_COMMIT_X) * 0.25;
        var offset = dir * Math.min(SWIPE_MAX_OFFSET, dist);
        state.row.style.transform = "translate3d(" + offset.toFixed(1) + "px,0,0)";
        var nowArmed = absX >= SWIPE_COMMIT_X;
        if (nowArmed && !state.armed && navigator.vibrate) {
          try { navigator.vibrate(10); } catch (err) {}
        }
        state.armed = nowArmed;
        state.row.classList.toggle("trk-swipe-armed", nowArmed);
        var cue = ensureCue(state.row, dir);
        if (cue) {
          cue.classList.toggle("armed", nowArmed);
          var txt = cue.querySelector(".tsc-txt");
          if (txt) txt.textContent = nowArmed ? "松手 · 下一首" : "下一首播放";
        }
      }
    }, { capture: true, passive: false });

    function finishTouch(cancelled) {
      if (!state) return;
      var st = state;
      state = null;
      clearTimers(st);
      if (st.row) st.row.classList.remove("trk-pressing");
      if (st.mode === "swipe") {
        swallowNextGhostClick(450);
        snapBack(st.row);
        if (!cancelled && st.armed) triggerPlayNext(st.row);
      }
    }
    document.addEventListener("touchend", function () { finishTouch(false); }, { capture: true, passive: true });
    document.addEventListener("touchcancel", function () { finishTouch(true); }, { capture: true, passive: true });
    document.addEventListener("contextmenu", function (e) {
      if (isMobileViewport() && e.target && e.target.closest && e.target.closest(".trk")) {
        e.preventDefault();
      }
    }, true);
  })();
  // ---------- 移动端 Tab / 搜索圆钮 ----------
  var searchFlyCancel = null;
  function captureSearchExitState() {
    if (document.documentElement.clientWidth > 900 || !document.body.classList.contains("msearch-results")) return null;
    var tb = $("topbar"), tbSearch = $("tbSearch"), mTabs = $("m-tabs"), input = $("search");
    if (!tb || !tb.classList.contains("searching") || !tbSearch) return null;
    var barRect = tbSearch.getBoundingClientRect();
    if (!barRect || !barRect.width) return null;
    var tabsRect = mTabs ? mTabs.getBoundingClientRect() : null;
    var query = (input && input.value || "").trim();
    return { barRect: barRect, tabsRect: tabsRect, query: query };
  }
  function flyTopBarToOrb(state) {
    if (!state || !state.barRect || !state.barRect.width || reduceMotion()) return;
    if (searchFlyCancel) { searchFlyCancel(); searchFlyCancel = null; }
    var dock = $("m-dock"), orb = $("m-orb"), mTabs = $("m-tabs");
    if (!dock || !orb) return;
    var dockRect = dock.getBoundingClientRect();
    if (!dockRect || !dockRect.width) return;

    // 冻结原位过渡，测量目标圆球与左侧导航栏的最终布局坐标（仅一次重排读值）
    orb.style.transition = "none";
    orb.style.visibility = "hidden";
    if (mTabs) mTabs.style.transition = "none";
    void dock.offsetWidth;

    var orbSize = parseFloat(getComputedStyle(document.body).getPropertyValue("--nav-orb")) || 58;
    var rawOrbRect = orb.getBoundingClientRect();
    var toOrbRect = (rawOrbRect && rawOrbRect.width >= 10) ? rawOrbRect : {
      left: dockRect.right - orbSize,
      top: dockRect.top + (dockRect.height - orbSize) / 2,
      width: orbSize,
      height: orbSize,
    };
    var toTabsRect = mTabs ? mTabs.getBoundingClientRect() : null;
    var tabsDx = (mTabs && state.tabsRect && toTabsRect && toTabsRect.width)
      ? (state.tabsRect.left - toTabsRect.left) : 0;
    if (mTabs && tabsDx) {
      mTabs.style.transform = "translate3d(" + tabsDx.toFixed(2) + "px, 0, 0)";
    }

    var fromRect = state.barRect;
    var fly = document.createElement("div");
    fly.className = "m-search-fly";
    fly.innerHTML = '<span class="msf-q"></span><svg class="msf-ico" aria-hidden="true"><use href="#i-search"/></svg>';
    var qEl = fly.querySelector(".msf-q");
    var icoEl = fly.querySelector(".msf-ico");
    if (qEl) qEl.textContent = state.query || "";
    fly.style.width = fromRect.width.toFixed(2) + "px";
    fly.style.height = fromRect.height.toFixed(2) + "px";
    fly.style.transform = "translate3d(" + fromRect.left.toFixed(2) + "px," + fromRect.top.toFixed(2) + "px,0)";
    document.body.appendChild(fly);

    var fromCx = fromRect.left + fromRect.width / 2;
    var fromCy = fromRect.top + fromRect.height / 2;
    var toCx = toOrbRect.left + toOrbRect.width / 2;
    var toCy = toOrbRect.top + toOrbRect.height / 2;
    var minH = Math.min(fromRect.height, toOrbRect.height);

    var springRaw = function (x, decay, freq) {
      return 1 - Math.exp(-decay * x) * Math.cos(freq * x);
    };
    var springNorm = function (x, decay, freq) {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      return springRaw(x, decay, freq) / springRaw(1, decay, freq);
    };

    var DURATION = 440;
    var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
    var caf = window.cancelAnimationFrame || clearTimeout;
    var start = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
    var rafId = 0, finished = false;

    var cleanup = function () {
      if (finished) return;
      finished = true;
      if (rafId) caf(rafId);
      searchFlyCancel = null;
      orb.style.visibility = "";
      if (mTabs) mTabs.style.transform = "";
      if (fly.parentNode) fly.remove();
      raf(function () {
        orb.style.transition = "";
        if (mTabs) mTabs.style.transition = "";
      });
    };
    searchFlyCancel = cleanup;

    var tick = function (now) {
      if (finished) return;
      var ts = typeof now === "number" ? now : ((typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now());
      var p = Math.max(0, Math.min(1, (ts - start) / DURATION));

      // 顶部搜索条更快收缩为圆球（72% 时收完宽），随后作为完整圆球轻柔落入右下角
      var wP = Math.min(1, p / 0.72);
      var wEase = 1 - Math.pow(1 - wP, 3);
      var posT = springNorm(p, 7.2, 3.6);
      var w = fromRect.width + (toOrbRect.width - fromRect.width) * wEase;
      var h = Math.max(minH, fromRect.height + (toOrbRect.height - fromRect.height) * wEase);
      var cx = fromCx + (toCx - fromCx) * posT;
      var cy = fromCy + (toCy - fromCy) * posT;

      fly.style.width = w.toFixed(2) + "px";
      fly.style.height = h.toFixed(2) + "px";
      fly.style.transform = "translate3d(" + (cx - w / 2).toFixed(2) + "px," + (cy - h / 2).toFixed(2) + "px,0)";

      if (qEl) qEl.style.opacity = Math.max(0, 1 - p / 0.34).toFixed(3);
      if (icoEl) {
        var iP = Math.max(0, Math.min(1, (p - 0.30) / 0.42));
        var iEase = 1 - Math.pow(1 - iP, 3);
        icoEl.style.opacity = iEase.toFixed(3);
        icoEl.style.transform = "scale(" + (0.65 + 0.35 * iEase).toFixed(3) + ")";
      }

      // 下落到接近底栏时（p >= 0.18），导航栏被圆球顺滑挤向左侧并带轻微弹性缩放
      if (mTabs && tabsDx) {
        var tp = Math.max(0, Math.min(1, (p - 0.18) / 0.82));
        var tEase = springNorm(tp, 6.6, 4.2);
        var curDx = tabsDx * (1 - tEase);
        var sx = 1 - 0.018 * Math.sin(Math.PI * Math.min(1, tp * 1.4)) * (1 - tp);
        mTabs.style.transform = "translate3d(" + curDx.toFixed(2) + "px,0,0) scaleX(" + sx.toFixed(4) + ")";
      }

      if (p < 1) {
        rafId = raf(tick);
      } else {
        cleanup();
      }
    };
    rafId = raf(tick);
  }
  function restoreFromSearchOrigin() {
    var backTab = searchReturnTab || "home";
    var backView = searchReturnView || "home";
    collapseOverlays();
    if (backTab === "library") {
      if (backView === "lib-playlists" || backView === "lib-albums") {
        window.openLibSection(backView.slice(4));
      } else {
        window.openLibraryTab();
      }
      return;
    }
    if (backTab === "recap" || backTab === "history" || backTab === "account") {
      detailOrigin = "home";
      $("app").dataset.view = "stats";
      document.body.classList.remove("in-detail");
      syncMobileTabs("recap");
      if (window.htmx) htmx.trigger(document.body, "bm-stats");
      if (mainEl) mainEl.scrollTop = 0;
      if (window.__clearMobileCompact) window.__clearMobileCompact();
      scrollRecapHeatmapToLatest();
      return;
    }
    goHome();
  }
  window.mTab = function (name, btn) {
    var flyState = captureSearchExitState();
    if (window.__clearMobileCompact) window.__clearMobileCompact();
    // Tab 切换不压栈且清空已压栈（#1）；任何 Tab 都先退出详情态与手机搜索态
    if (name === "library") {
      window.openLibraryTab();
    } else if (name === "recap" || name === "history" || name === "account") {
      clearMobileSearchState();
      // 「回顾」：与桌面侧栏「回顾」共用 #view-stats（热力图 + 风格/关键词 + UP + 历史）
      collapseOverlays();
      detailOrigin = "home";
      $("app").dataset.view = "stats";
      document.body.classList.remove("in-detail");
      syncMobileTabs("recap");
      if (window.htmx) htmx.trigger(document.body, "bm-stats");
      if (mainEl) mainEl.scrollTop = 0;
      if (window.__clearMobileCompact) window.__clearMobileCompact();
      scrollRecapHeatmapToLatest();
    } else {
      goHome();
      if (mainEl) mainEl.scrollTop = 0;
    }
    if (flyState) flyTopBarToOrb(flyState);
  };
  // #38b：`.main` 带 position:absolute + z-index:0，**自成层叠上下文**，所以搜索胶囊待在
  // .main 里时无论 z-index 写多高，都压不过 .main(0) 之上的 #up-panel(90)——UP 作品页里
  // 表现为「结果面板出来了、搜索框却看不见」。搜索态时把胶囊临时挂到 #app 下（这时它是
  // position:fixed，视觉位置不变，节点搬家不丢事件），关掉搜索再放回 .main 首位。
  window.__searchBarPortal = function (on) {
    var tb = $("topbar"), app = $("app"), main = $("mainEl");
    if (!tb || !app || !main) return;
    if (on) {
      if (tb.parentElement !== app) app.appendChild(tb);
    } else if (tb.parentElement !== main) {
      main.insertBefore(tb, main.firstChild);
    }
  };
  function enterMobileSearchBrowse() {
    var app = $("app");
    if (!app) return;
    if (document.body.classList.contains("msearch-browse")) {
      if (app.dataset.view !== "search-browse") {
        app.dataset.view = "search-browse";
        document.body.classList.remove("in-detail");
        if (window.switchView) switchView("search-browse");
      }
      document.body.dataset.mtab = "search";
      var catsOpen = $("msb-cats");
      if (catsOpen && !catsOpen.children.length && window.htmx) {
        htmx.ajax("GET", "/partials/search-categories", { target: "#msb-cats", swap: "innerHTML" });
      }
      if (mainEl) mainEl.scrollTop = 0;
      return;
    }
    var curTab = document.body.dataset.mtab || "home";
    if (!SEARCH_TAB_ICONS[curTab]) curTab = "home";
    searchReturnTab = curTab;
    searchReturnView = app.dataset.view || "home";
    syncNavOrbIcon(searchReturnTab);
    collapseOverlays();
    if (window.__clearMobileCompact) window.__clearMobileCompact();
    document.body.classList.add("msearch-browse");
    document.body.dataset.mtab = "search";
    app.dataset.view = "search-browse";
    document.body.classList.remove("in-detail");
    if (window.switchView) switchView("search-browse");
    var cats = $("msb-cats");
    if (cats && !cats.children.length && window.htmx) {
      htmx.ajax("GET", "/partials/search-categories", { target: "#msb-cats", swap: "innerHTML" });
    }
    if (mainEl) mainEl.scrollTop = 0;
  }
  window.exitMobileSearch = function (e) {
    if (e) e.stopPropagation();
    if (!document.body.classList.contains("msearch-browse") &&
        !document.body.classList.contains("msearch-results") &&
        !document.body.classList.contains("msearch-input")) {
      if (document.body.classList.contains("m-compact") && window.__clearMobileCompact) {
        window.__clearMobileCompact();
      }
      return;
    }
    if (document.body.classList.contains("msearch-input") && window.__exitMobileSearchInput) {
      window.__exitMobileSearchInput({ skipFlip: true });
    }
    clearMobileSearchState();
    restoreFromSearchOrigin();
  };
  window.__exitMobileSearchResults = function (opts) {
    var flyState = (opts && opts.skipFly) ? null : captureSearchExitState();
    clearMobileSearchState();
    if (!(opts && opts.skipRestore)) restoreFromSearchOrigin();
    if (flyState) flyTopBarToOrb(flyState);
  };
  window.clearMobileSearchQuery = function (e) {
    if (e) e.stopPropagation();
    var input = $("search");
    if (input) input.value = "";
    if (window.__resetMobileSearchDrop) window.__resetMobileSearchDrop();
    syncMobileSearchPill("");
    var app = $("app");
    if (app && app.dataset.view === "search") {
      var sr = $("sr-body");
      if (sr) sr.innerHTML = "";
      app.dataset.view = "search-browse";
      document.body.classList.remove("in-detail");
      if (window.switchView) switchView("search-browse");
      document.body.dataset.mtab = "search";
      if (mainEl) mainEl.scrollTop = 0;
    }
  };
  window.orbSearch = function (e) {
    if (e) e.stopPropagation(); // 防止点击冒泡触发外层关闭
    if (document.documentElement.clientWidth > 900) {
      focusSearchBar();
      return;
    }
    // State 0 → State 1：单击搜索球 → 导航栏挤成左侧圆球，搜索球展开，展示分类浏览（不弹输入法）
    if (!document.body.classList.contains("msearch-browse")) {
      enterMobileSearchBrowse();
      return;
    }
    // State 1 → State 2：再次点击下方展开（或已收起）的搜索条 → 取消紧致态并飞升唤出输入法
    if (!document.body.classList.contains("msearch-input") && window.__enterMobileSearchInput) {
      if (window.__clearMobileCompact) window.__clearMobileCompact();
      window.__enterMobileSearchInput();
    }
  };
  window.addEventListener("resize", function () {
    if (document.documentElement.clientWidth > 900) {
      if (window.__clearMobileCompact) window.__clearMobileCompact();
      if (document.body.classList.contains("msearch-browse") || document.body.classList.contains("msearch-results")) {
        var wasBrowse = $("app") && $("app").dataset.view === "search-browse";
        clearMobileSearchState();
        if (wasBrowse) goHome();
      }
    }
  });

  // #38 键盘弹起：把输入法占位高度写成 --kb，CSS 里的搜索胶囊/结果面板据此整体上移。
  // 原来只在已进入搜索态时改行内 bottom——结果面板往往是「后出现」的（要等接口返回），
  // 那时早已错过了 resize 事件，于是列表落在键盘下面。改成变量后，谁看谁生效。
  (function () {
    var vv = window.visualViewport;
    if (!vv) return;
    function syncKeyboard() {
      var overlap = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      document.documentElement.style.setProperty("--kb", overlap + "px");
      var tb = $("topbar");
      if (tb) tb.style.bottom = ""; // 清掉旧版写法留下的行内值，统一交给 CSS
      var d = $("search-drop");
      if (d) d.style.bottom = "";
      if (window.__liftPlayerBar) window.__liftPlayerBar(); // 键盘一变，面板高度跟着变，播放条要重算（#39b）
    }
    syncKeyboard();
    vv.addEventListener("resize", syncKeyboard);
    vv.addEventListener("scroll", syncKeyboard);
    window.addEventListener("orientationchange", function () { setTimeout(syncKeyboard, 120); });
  })();

  // ---------- 收藏任务浮片：完成态（已收藏/失败）只短暂提示，不常驻 ----------
  (function () {
    var TOAST_MS = 5200, MAX = 40;
    var toasted = {};
    try { toasted = JSON.parse(sessionStorage.getItem("bmToastedTasks") || "{}") || {}; } catch (e) { toasted = {}; }
    var persist = function () {
      try { sessionStorage.setItem("bmToastedTasks", JSON.stringify(toasted)); } catch (e) {}
    };
    var sweep = function () {
      var rows = document.querySelectorAll("#task-list .task[data-tid]");
      rows.forEach(function (row) {
        var id = row.dataset.tid;
        var finished = row.classList.contains("st-ready") || row.classList.contains("st-failed");
        if (!finished) return; // 进行中（下载/解析）的常驻显示
        if (toasted[id]) { row.remove(); return; } // 提示过一次：不再出现
        toasted[id] = 1;
        setTimeout(function () {
          var el = document.querySelector('#task-list .task[data-tid="' + id + '"]');
          if (!el) return;
          el.classList.add("bye");
          setTimeout(function () { if (el.parentNode) el.remove(); }, 450);
        }, TOAST_MS);
      });
      var keys = Object.keys(toasted);
      if (keys.length > MAX) {
        keys.slice(0, keys.length - MAX).forEach(function (k) { delete toasted[k]; });
      }
      persist();
    };
    document.body.addEventListener("htmx:afterSwap", function (e) {
      if (e.target && e.target.id === "task-list") sweep();
    });
  })();

  // ---------- 智能过渡 / 单曲循环 开关样式联动 ----------
  document.querySelectorAll(".smart-toggle input").forEach(function (box) {
    var sync = function () {
      box.closest(".smart-toggle").classList.toggle("checked", box.checked);
    };
    box.addEventListener("change", sync);
    sync();
  });

  // 搜索详情页：UP 主圆卡进作品页（歌曲卡 onclick=playRecRow 内联）
  document.addEventListener("click", function (e) {
    var up = e.target.closest(".sr-up");
    if (up && window.openUpByMid) openUpByMid(up.dataset.mid, up.dataset.name);
  });

  // ---------- SSE：曲库变更实时推送（收藏入库完成 / B 站同步删除）----------
  // 后端 /api/events 推 libraryChanged / playlistsChanged → 防抖后自动刷新
  // 各视图（最近收藏架、推荐架、侧栏计数、详情页曲目表），免手动刷新页面。
  if (window.EventSource) {
    var libEs = new EventSource("/api/events");
    var libEsTimer = null;
    var libRefresh = function () {
      clearTimeout(libEsTimer);
      libEsTimer = setTimeout(function () {
        if (!window.htmx) return;
        htmx.trigger(document.body, "refreshSongs"); // 最近收藏/推荐架/播放队列/已收藏心
        htmx.ajax("GET", "/partials/playlists", { target: "#playlists-bar", swap: "innerHTML" });
        if ($("app").dataset.view === "detail" && dtState.kind === "user") {
          htmx.ajax("GET", "/partials/songs?playlist_id=" + encodeURIComponent(dtState.id), {
            target: "#dt-songs", swap: "innerHTML",
          });
        }
      }, 600);
    };
    // #23：跨端会话事件（Phase 1 快照 / Phase 2 命令与移交）转成 DOM 事件给 session-sync.js，
    // 复用这一条 SSE，不再开第二条连接
    ["sessionChanged", "sessionCommand", "transferRequest", "transferIn", "transferPosition"]
      .forEach(function (evName) {
        libEs.addEventListener(evName, function (e) {
          var detail = {};
          try { detail = JSON.parse(e.data || "{}"); } catch (err) {}
          document.dispatchEvent(new CustomEvent("bm:" + evName, { detail: detail }));
        });
      });
    libEs.addEventListener("libraryChanged", libRefresh);
    libEs.addEventListener("playlistsChanged", libRefresh);
    // （重）连上即全量刷新：断线/服务重启期间错过的推送事件用一次拉取补齐
    libEs.onopen = libRefresh;
  }

  // ---------- v0.5.0：打开 App 即同步一次 ----------
  // 让本地曲库以 B 站收藏夹为准并跨设备对齐；每次打开只触发一次（sessionStorage 计数）。
  if (document.body && document.body.dataset.auth === "1" && !sessionStorage.getItem("bm_synced_open")) {
    sessionStorage.setItem("bm_synced_open", "1");
    setTimeout(function () { if (window.syncNow) syncNow(); }, 1200);
  }
})();

// ---------- Windows 滚轮 ↔ 横排：悬停在「只能横向滚」的容器上时，垂直滚轮平移为横向滚动 ----------
// 覆盖专辑架 / UP 热门 / 风格胶囊 / 每日纵列等所有 overflow-x 横排；shift+滚轮留给浏览器
// 原生横滚，触摸板双指横滚自带 deltaX 不碰；滚到头后不拦，让外层页面/面板自然接手（滚动链）。
(function () {
  var SEL = ".rack,.rec-grid,.rec-genres,.chips,.dc-track,.sr-ups,.up-hots";
  document.addEventListener("wheel", function (e) {
    if (!e.deltaY || e.deltaX || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    var t = e.target;
    var el = t && t.closest ? t.closest(SEL) : null;
    if (!el) return;
    var cs = getComputedStyle(el);
    if (cs.overflowX !== "auto" && cs.overflowX !== "scroll") return;
    if (el.scrollHeight > el.clientHeight + 1) return; // 纵向也可滚的容器：不抢，交给浏览器
    var step = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY; // Firefox 行模式换算像素
    var before = el.scrollLeft;
    el.scrollLeft += step;
    if (el.scrollLeft !== before) e.preventDefault();
  }, { passive: false });
})();

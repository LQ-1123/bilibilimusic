/* BiliMusic 返回语义统一层（#1）：应用内浮层 ⇆ 浏览器历史一一对齐。
   Android 物理返回 / 桌面浏览器后退 / iOS 侧滑 = 关闭栈顶浮层；根态返回 = 离开应用。
   不侵入各开合函数：MutationObserver 观察 DOM 状态统一对账——
   UI 关闭 → history.back() 同步弹出历史；popstate 关闭 → 走 silent 关层不再回退，
   保证「UI 按钮」与「系统返回」走同一条状态路径不分叉。 */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };

  var layers = []; // 注册表 [{id, el, isOpen(), close()}]
  var open = [];   // 当前记录为打开的层 id（LIFO）
  var silent = {}; // popstate 触发的关闭：observer 对账时不再 history.back()
  var pendingBacks = 0; // UI 主动调用 history.back() 尚未收到对应 popstate 的次数
  var pendingBackTimer = 0;

  function noteSelfBack(n) {
    pendingBacks += n;
    if (pendingBackTimer) clearTimeout(pendingBackTimer);
    pendingBackTimer = setTimeout(function () {
      pendingBacks = 0;
      pendingBackTimer = 0;
    }, 600);
  }

  function byId(id) {
    for (var i = 0; i < layers.length; i++) if (layers[i].id === id) return layers[i];
    return null;
  }

  function reg(id, el, isOpen, close, attrFilter) {
    layers.push({ id: id, isOpen: isOpen, close: close });
    if (el) {
      new MutationObserver(sync).observe(el, {
        attributes: true, attributeFilter: attrFilter || ["class", "hidden"],
      });
    }
  }

  function sync() {
    var backs = 0;
    var added = [];
    layers.forEach(function (l) {
      var now;
      try { now = l.isOpen(); } catch (e) { return; }
      var tracked = open.indexOf(l.id) !== -1;
      if (now) {
        // 若层在关闭动画期间被重新打开，清掉陈旧的 silent 标记
        if (silent[l.id]) delete silent[l.id];
        // tracked && silent = 系统返回触发的关闭动画进行中（hidden 延迟 300~420ms）：
        // DOM 还开着也不能再推历史，否则一次返回会凭空多出一条记录
        if (!tracked) {
          open.push(l.id);
          added.push(l.id);
        }
      } else if (tracked) {
        open.splice(open.indexOf(l.id), 1);
        if (silent[l.id]) delete silent[l.id]; // popstate 已出栈：不再回退
        else backs++;                          // UI 关闭：历史同步出栈
      }
    });
    added.forEach(function (id) {
      var state = { bm: "layer", id: id, depth: open.indexOf(id) + 1 };
      // Closing a dropdown while opening its result page replaces the same entry.
      if (backs) { history.replaceState(state, ""); backs--; }
      else history.pushState(state, "");
    });
    if (backs > 0) {
      noteSelfBack(backs);
      for (var i = 0; i < backs; i++) history.back();
    }
  }

  function popTo(depth) {
    open.slice(depth).forEach(function (id) {
      var l = byId(id);
      if (!l) return;
      silent[id] = true; // open[] 交给 sync 在 DOM 实际关闭时出账
      try { l.close(); } catch (e) {}
    });
  }

  window.addEventListener("popstate", function (e) {
    var depth = e.state && e.state.bm === "layer" ? e.state.depth : 0;
    if (pendingBacks > 0) {
      pendingBacks--;
      if (pendingBacks === 0 && pendingBackTimer) {
        clearTimeout(pendingBackTimer);
        pendingBackTimer = 0;
      }
      // 若自触发的 history.back() 异步到达前又打开了新层（如立即点开头像弹窗），补回栈顶历史项而不是把新层关掉
      if (open.length > depth) {
        try {
          history.pushState({ bm: "layer", id: open[open.length - 1], depth: open.length }, "");
        } catch (err) {}
      }
      return;
    }
    popTo(depth); // 系统返回：严格 LIFO 逐层关
  });

  // 壳层桥（Android onBackPressed）：返回值>0 表示页面内有层开着，壳应走 history.back()
  window.__backStackDepth = function () { return open.length; };

  // 底部 Tab 切换/主导航：不压栈且清空已压栈（历史回根；层 DOM 交给调用方收口）
  window.__backStackReset = function () {
    open = [];
    silent = {};
    pendingBacks = 0;
    if (pendingBackTimer) {
      clearTimeout(pendingBackTimer);
      pendingBackTimer = 0;
    }
    try { history.replaceState(null, ""); } catch (e) {}
  };

  function init() {
    // 刷新/恢复会话时当前条目可能残留 layer 状态（SPA 初始全关）：
    // 归一化回根态，避免之后 popstate 的 depth 与实际栈对不上
    try { if (history.state && history.state.bm === "layer") history.replaceState(null, ""); } catch (e) {}
    var app = $("app");
    reg("login", $("login-modal"),
      function () { return !$("login-modal").classList.contains("hidden"); },
      function () { if (window.closeLogin) closeLogin(); });
    reg("modal", $("mini-modal"),
      function () { return !$("mini-modal").classList.contains("hidden"); },
      function () { var c = $("mm-cancel"); if (c) c.click(); }); // 返回 = 取消弹窗
    reg("search", $("search-drop"),
      function () {
        return !$("search-drop").hidden || !!(document.body && document.body.classList && document.body.classList.contains("msearch-input"));
      },
      function () {
        if (window.__closeSearchDrop) window.__closeSearchDrop();
        else { var c = $("search-close"); if (c) c.click(); }
      });
    reg("devpick", $("dev-pick"),
      function () { var dp = $("dev-pick"); return !!dp && !dp.hidden; },
      function () { if (window.__closeDevPick) window.__closeDevPick(); },
      ["hidden"]);
    if ($("m-avatar-pop")) {
      reg("avatarpop", $("m-avatar-pop"),
        function () { var ap = $("m-avatar-pop"); return !!ap && !ap.hidden && !ap.dataset.popClosing; },
        function () { if (window.__closeMobileAvatarPop) window.__closeMobileAvatarPop(); },
        ["hidden"]);
    }
    if ($("pl-menu")) {
      reg("plmenu", $("pl-menu"),
        function () { var pm = $("pl-menu"); return !!pm && !pm.hidden && !pm.dataset.popClosing; },
        function () { if (window.__hidePlMenu) window.__hidePlMenu(); },
        ["hidden"]);
    }
    reg("lyrics", $("lyrics-panel"),
      function () { return !$("lyrics-panel").classList.contains("hidden"); },
      function () { var c = $("btn-lyrics-close"); if (c) c.click(); });
    reg("queue", $("queue-view"),
      function () {
        var lp = $("lyrics-panel"), qv = $("queue-view");
        return !!lp && !lp.classList.contains("hidden") && !!qv && !qv.hidden;
      },
      function () { if (window.__setQueueView) window.__setQueueView(false); },
      ["hidden"]); // 队列视图的返回 = 退回歌词视图
    reg("qdrawer", (typeof document !== "undefined" && document.body) || $("q-drawer"), // v2.1 桌面右侧栏抽屉：返回键/Esc 语义与 UI 关闭一致
      function () { return !!(document.body && document.body.classList && document.body.classList.contains("qside-open")); },
      function () { if (window.__toggleQueueDrawer) window.__toggleQueueDrawer(false); },
      ["class"]);
    reg("up", $("up-panel"),
      function () { return !$("up-panel").classList.contains("hidden"); },
      function () { var c = $("up-close"); if (c) c.click(); });
    if (app) {
      // #32：不只认 "detail"——搜索详情（search）也是同一层语义；推荐/UP 视图同样可返回。
      // 但 Tab 拥有的视图（library，见 #34）不算层：Tab 切换按 #1 设计不压栈。
      reg("detail", app,
        function () {
          var v = app.dataset.view;
          return !!v && v !== "home" && v !== "library";
        },
        function () {
          if (window.closeDetailTo) closeDetailTo();
          else if (window.goHome) goHome();
        },
        ["data-view"]);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

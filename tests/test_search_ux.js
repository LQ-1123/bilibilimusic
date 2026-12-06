const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const v3Src = fs.readFileSync("app/web/static/v3.js", "utf8");
const cssSrc = fs.readFileSync("app/web/static/style.css", "utf8");
const libHtml = fs.readFileSync("app/web/templates/library.html", "utf8");

test("热门搜索标签阻止冒泡并直达搜索详情页", () => {
  assert.match(libHtml, /class="msb-tag" data-tag="陶喆" onclick="searchTag\(this, event\)"/);
  assert.match(v3Src, /#m-orb, #m-nav-exit, #search-back, #m-search-backdrop, \.msb-tag/);

  const start = v3Src.indexOf("  window.searchTag = function");
  const end = v3Src.indexOf("  function firstRecRow", start);
  assert.ok(start > 0 && end > start, "应能定位 window.searchTag 定义");

  const calls = [];
  let stopped = false;
  const ctx = {
    window: {
      __submitSearchDetail(q) { calls.push(["detail", q]); },
      editSearchQuery(q) { calls.push(["edit", q]); },
    },
  };
  vm.runInNewContext(v3Src.slice(start, end), ctx);

  ctx.window.searchTag(
    { dataset: { tag: "陶喆" }, textContent: "陶喆" },
    { stopPropagation() { stopped = true; } }
  );

  assert.equal(stopped, true);
  assert.deepEqual(calls, [["detail", "陶喆"]]);
});

test("搜索浏览页允许下滑收起底部展开搜索条", () => {
  assert.match(
    v3Src,
    /var inBrowse = document\.body\.classList\.contains\("msearch-browse"\);[\s\S]*?\(hasPlayer \|\| inBrowse\)/
  );
  assert.match(
    cssSrc,
    /body\.msearch-browse\.m-compact \.m-orb\{width:var\(--nav-orb\);padding:0 var\(--orb-ico-pad\);gap:0\}/
  );
});

test("退出搜索结果页时使用 rAF 连续动效并同步把导航栏挤回左侧", () => {
  assert.match(v3Src, /function captureSearchExitState\(\)/);
  assert.match(v3Src, /tabsRect = mTabs \? mTabs\.getBoundingClientRect\(\) : null/);
  assert.match(v3Src, /mTabs\.style\.transform = "translate3d\(" \+ curDx\.toFixed\(2\) \+ "px,0,0\) scaleX\(" \+ sx\.toFixed\(4\) \+ "\)"/);
});

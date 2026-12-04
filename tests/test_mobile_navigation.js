const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup() {
  const elements = {};
  for (const id of ['app', 'login-modal', 'mini-modal', 'search-drop', 'lyrics-panel', 'queue-view', 'q-drawer', 'dev-pick', 'up-panel']) {
    elements[id] = {
      dataset: { view: 'home' },
      hidden: true,
      classList: {
        _set: new Set(['hidden']),
        contains(k) { return this._set.has(k); },
        add(k) { this._set.add(k); },
        remove(k) { this._set.delete(k); },
        toggle(k, force) { force ? this._set.add(k) : this._set.delete(k); },
      },
    };
  }
  const observers = [], events = {}, entries = [null];
  const bodyClassList = {
    _set: new Set(),
    contains(k) { return this._set.has(k); },
    add(k) { this._set.add(k); },
    remove(k) { this._set.delete(k); },
    toggle(k, force) { force ? this._set.add(k) : this._set.delete(k); },
  };
  const history = {
    state: null,
    pushState(s) { entries.push(s); this.state = s; },
    replaceState(s) { entries[entries.length - 1] = s; this.state = s; },
    back() { entries.pop(); this.state = entries.at(-1); events.popstate({ state: this.state }); },
  };
  const context = {
    history,
    document: {
      readyState: 'complete',
      body: { classList: bodyClassList },
      getElementById: id => elements[id],
    },
    MutationObserver: class { constructor(cb) { observers.push(cb); } observe() {} },
    addEventListener: (name, fn) => { events[name] = fn; },
    goHome() { elements.app.dataset.view = 'home'; },
  };
  context.window = context;
  vm.runInNewContext(fs.readFileSync('app/web/static/back-stack.js', 'utf8'), context);
  return { elements, bodyClassList, context, history, entries, sync: () => observers[0]() };
}

test('search results replace the dropdown and system back returns home', () => {
  const s = setup();
  s.elements['search-drop'].hidden = false;
  s.sync();
  s.elements['search-drop'].hidden = true;
  s.elements.app.dataset.view = 'search';
  s.sync();
  assert.equal(s.context.__backStackDepth(), 1);
  assert.equal(s.elements.app.dataset.view, 'search');
  s.history.back();
  s.sync();
  assert.equal(s.elements.app.dataset.view, 'home');
  assert.equal(s.context.__backStackDepth(), 0);
});

test('#34 detail layer close prefers closeDetailTo (returns to the origin view)', () => {
  const s = setup();
  let toCalled = 0, homeCalled = 0;
  s.context.goHome = () => { homeCalled++; s.elements.app.dataset.view = 'home'; };
  s.context.closeDetailTo = () => { toCalled++; s.elements.app.dataset.view = 'library'; };
  s.elements.app.dataset.view = 'detail';
  s.sync();
  assert.equal(s.context.__backStackDepth(), 1);
  s.history.back();
  s.sync();
  assert.equal(toCalled, 1);
  assert.equal(homeCalled, 0);
  assert.equal(s.elements.app.dataset.view, 'library');
});

test('#34 the library tab view is not a back-stack layer', () => {
  const s = setup();
  s.elements.app.dataset.view = 'library';
  s.sync();
  assert.equal(s.context.__backStackDepth(), 0);
});

test('q-drawer, queue-view and dev-pick participate in LIFO back stack', () => {
  const s = setup();
  let drawerClosed = 0, queueClosed = 0, pickClosed = 0;
  s.context.__toggleQueueDrawer = v => { if (v === false) { drawerClosed++; s.bodyClassList.remove('qside-open'); } };
  s.context.__setQueueView = v => { if (v === false) { queueClosed++; s.elements['queue-view'].hidden = true; } };
  s.context.__closeDevPick = () => { pickClosed++; s.elements['dev-pick'].hidden = true; };

  s.bodyClassList.add('qside-open');
  s.sync();
  assert.equal(s.context.__backStackDepth(), 1);
  s.history.back();
  s.sync();
  assert.equal(drawerClosed, 1);
  assert.equal(s.context.__backStackDepth(), 0);

  s.elements['lyrics-panel'].classList.remove('hidden');
  s.elements['queue-view'].hidden = false;
  s.sync();
  assert.equal(s.context.__backStackDepth(), 2);
  s.history.back();
  s.sync();
  assert.equal(queueClosed, 1);
  assert.equal(s.context.__backStackDepth(), 1);

  s.elements['dev-pick'].hidden = false;
  s.sync();
  assert.equal(s.context.__backStackDepth(), 2);
  s.history.back();
  s.sync();
  assert.equal(pickClosed, 1);
  assert.equal(s.context.__backStackDepth(), 1);
});

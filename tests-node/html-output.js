// View > HTML Output: one radio group for where 3500⌶ pages are shown, kept in
// the preference htmlOutput. The real cmds.js, prf.js, prf_menu.js, km.js and
// menu.js run against a stand-in DOM (tests-node/support/dom.js).
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { loadFrontend, root } = require('./support/frontend');
const { createJQuery } = require('./support/dom');

const plain = (x) => JSON.parse(JSON.stringify(x));
const files = [
  'src/cmds.js', 'src/prf_core.js', 'src/menu_dsl.js', 'src/prf.js', 'src/prf_menu.js',
  'src/kbds.js', 'src/prf_shc_core.js', 'src/prf_shc.js', 'src/km.js',
];
const PLACES = {
  HTW: 'window', HTM: 'windows', HTP: 'pane', HTS: 'session',
};
const LABELS = {
  window: 'Single Window', windows: 'Multiple Windows', pane: 'Pane', session: 'Session',
};

function setup({ saved = {}, tauri = true } = {}) {
  const dom = createJQuery();
  const $ = Object.assign(dom.$, { extend: Object.assign, err: () => {} });
  // electron: false keeps km.js off os-locale.
  const { D, context, store } = loadFrontend({
    electron: false, tauri, files, extra: { $, document: dom.document, J: {} },
  });
  Object.assign(store, saved);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/menu.js'), 'utf8'), context, { filename: 'src/menu.js' });
  const api = {
    D,
    rebuilds: 0,
    // What src/ide.js does: a change of the preference rebuilds the menu.
    install() {
      D.ide = {
        focusedWin: {},
        updMenu: () => { api.rebuilds += 1; D.installMenu(D.parseMenuDSL(D.prf.menu())); },
      };
      D.prf.htmlOutput(() => D.ide.updMenu());
      D.installMenu(D.parseMenuDSL(D.prf.menu()));
    },
    view: () => dom.doc('.menu > .m-sub').toArray()
      .find((el) => dom.doc(el).find('> .m-opener').text() === 'View'),
    item: (label) => {
      const sub = dom.doc(api.view()).find('.m-sub').toArray()
        .find((el) => dom.doc(el).children('a').first().children('span')
          .first()
          .text() === 'HTML Output');
      return dom.doc(sub).find('a').toArray()
        .find((el) => dom.doc(el).children('span').first().text() === label);
    },
    checked: () => Object.values(LABELS)
      .filter((label) => dom.doc(api.item(label)).hasClass('m-checked')),
    choose(label) {
      dom.click(dom.doc(api.view()).find('> .m-opener')[0]);
      dom.click(api.item(label));
    },
  };
  return api;
}

test('View > HTML Output offers one or several windows, the pane and the Session as one radio group, also in a browser', () => {
  [true, false].forEach((tauri) => {
    const { D } = setup({ tauri });
    const view = D.parseMenuDSL(D.prf.menu()).find((x) => x[''] === '&View');
    const output = view.items.find((x) => x[''].replace('&', '') === 'HTML Output');
    assert.ok(output, 'the View menu has the submenu');
    assert.deepEqual(plain(output.items.map((x) => [x[''].replace('&', ''), x.cmd])), [
      ['Single Window', 'HTW'], ['Multiple Windows', 'HTM'], ['Pane', 'HTP'], ['Session', 'HTS'],
    ]);
    const groups = new Set(output.items.map((x) => x.group));
    assert.equal(groups.size, 1);
    assert.ok([...groups][0], 'the items share a group');
  });
});

test('Single Window is chosen by default', () => {
  const api = setup();
  api.install();
  assert.equal(api.D.prf.htmlOutput(), 'window');
  assert.deepEqual(api.checked(), ['Single Window']);
});

test('exactly the chosen place is marked', () => {
  Object.entries(LABELS).forEach(([place, label]) => {
    const api = setup({ saved: { htmlOutput: place } });
    api.install();
    assert.deepEqual(api.checked(), [label]);
  });
});

test('a saved value that names no place is marked as Single Window', () => {
  const api = setup({ saved: { htmlOutput: 'elsewhere' } });
  api.install();
  assert.deepEqual(api.checked(), ['Single Window']);
});

test('choosing a place saves it and moves the mark', () => {
  const api = setup();
  api.install();
  ['Session', 'Pane', 'Multiple Windows', 'Single Window'].forEach((label) => {
    api.choose(label);
    assert.equal(LABELS[api.D.prf.htmlOutput()], label);
    assert.deepEqual(api.checked(), [label]);
  });
});

test('choosing the place already set rebuilds the menu, since a native radio item unchecks itself', () => {
  Object.entries(PLACES).forEach(([cmd, place]) => {
    const api = setup({ saved: { htmlOutput: place } });
    api.install();
    api.D.commands[cmd]();
    assert.equal(api.rebuilds, 1, cmd);
    assert.equal(api.D.prf.htmlOutput(), place);
  });
});

test('the commands are listed for the Shortcuts preference and have no default keys', () => {
  const { D } = setup();
  const described = D.cmds.filter(([c]) => c in PLACES);
  assert.deepEqual(plain(described), [
    ['HTM', 'HTML output: multiple windows', []],
    ['HTP', 'HTML output: pane', []],
    ['HTS', 'HTML output: Session', []],
    ['HTW', 'HTML output: single window', []],
  ]);
});

// src/html_output.js with stand-ins for the desktop app's windows and files.
function severalWindows() {
  const kept = new Set();
  const open = [];
  const api = { open, created: 0 };
  const context = vm.createContext({
    crypto: webcrypto,
    document: { addEventListener() {} },
    window: { addEventListener() {} },
    nodeRequire: (name) => ({
      path,
      fs: {
        existsSync: (f) => kept.has(f),
        rmSync: (f) => { kept.delete(f); },
        writeFileSync: (f) => { kept.add(f); },
      },
    }[name]),
    D: {
      ide: {},
      el: { app: { getPath: () => 'config' } },
      wm: {
        create: (options, url) => {
          let closed;
          const w = {
            url,
            ready: new Promise((resolve) => { setImmediate(resolve); }),
            setTitle(title) { w.title = title; },
            onClosed(f) { closed = f; },
            close() { open.splice(open.indexOf(w), 1); closed(); },
          };
          open.push(w);
          api.created += 1;
          return w;
        },
      },
    },
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'src/html_output.js'), 'utf8'), context);
  return Object.assign(api, {
    D: context.D,
    files: () => [...kept],
    shown: () => open.map((w) => w.url.replace('file://', '')),
    titles: () => open.map((w) => w.title),
    async show(first, last) {
      for (let i = first; i <= last; i += 1) api.D.showHtmlWindow('page', `${i}`, true);
      for (let i = first; i <= last + 1; i += 1) {
        await new Promise((resolve) => { setImmediate(resolve); });
      }
    },
  });
}
const numbers = (first, last) => Array(last - first + 1).fill().map((_, i) => `${first + i}`);

test('the desktop app keeps the latest 50 of several windows, not counting closed ones', async () => {
  const api = severalWindows();
  await api.show(1, 51);
  assert.deepEqual(api.titles(), numbers(2, 51), 'the oldest window closed');
  assert.deepEqual(api.files(), api.shown());
  api.open[0].close();
  await api.show(52, 52);
  assert.deepEqual(api.titles(), numbers(3, 52), 'the closed window made room');
  assert.deepEqual(api.files(), api.shown());
});

test('a loop does not open windows that it would close again', async () => {
  const api = severalWindows();
  await api.show(1, 1000);
  assert.deepEqual(api.titles(), numbers(951, 1000));
  assert.ok(api.created <= 51, `${api.created} windows were opened`);
  assert.deepEqual(api.files(), api.shown());
});

test('no more windows open once the session closes', async () => {
  const api = severalWindows();
  const shown = api.show(1, 10);
  api.D.closeHtmlWindows();
  await shown;
  assert.deepEqual([api.open.length, api.files()], [0, []]);
});

test('browser-only Ride connects once the frame page and the APLcart table have loaded, as Dyalog serves no files after that', async () => {
  const init = fs.readFileSync(path.join(root, 'src/init.js'), 'utf8');
  const start = init.indexOf('      let ws;');
  let sockets = 0;
  const loaded = [];
  const load = () => new Promise((resolve) => { loaded.push(resolve); });
  const context = vm.createContext({
    D: {
      IDE: function IDE() {},
      loadHtmlFrame: load,
      aplcart: { load },
    },
    WebSocket: function WebSocket() { sockets += 1; },
    loc: { protocol: 'http:', host: 'localhost' },
    document: { fonts: [], styleSheets: [] },
    setTimeout() {},
  });
  vm.runInContext(`(() => {${init.slice(start, init.indexOf('\n    }\n    // Tauri', start))}})()`, context);
  const settle = () => new Promise((resolve) => { setImmediate(resolve); });
  await settle();
  assert.equal(sockets, 0);
  loaded[0]();
  await settle();
  assert.equal(sockets, 0);
  loaded[1]();
  await settle();
  assert.equal(sockets, 1);
});

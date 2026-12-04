// The Integration menu: one radio group for the port's level (Off, Read Only,
// Full Control) kept in the preferences agent and agentControl, and the
// Confirm Each Action checkbox. The real cmds.js, prf.js, prf_menu.js, km.js
// and menu.js run against a stand-in DOM (tests-node/support/dom.js).
const assert = require('node:assert/strict');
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
const LEVELS = [null, 'observe', 'control'];
const RADIO = { AGN: null, AGR: 'observe', AGF: 'control' };

function setup({ platform = 'linux', saved = {} } = {}) {
  const dom = createJQuery();
  const $ = Object.assign(dom.$, { extend: Object.assign, err: () => {} });
  const timers = [];
  // electron: false keeps km.js off os-locale; the Tauri shim (window.__RIDE__) stays.
  const frontend = loadFrontend({
    platform,
    electron: false,
    files,
    extra: {
      $, document: dom.document, J: {}, setTimeout: (fn) => timers.push(fn),
    },
  });
  timers.forEach((fn) => fn());
  const { D, context, store } = frontend;
  Object.assign(store, saved);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/menu.js'), 'utf8'), context, { filename: 'src/menu.js' });
  const api = {
    D,
    dom,
    store,
    rebuilds: 0,
    // What src/ide.js does: every level or confirm change rebuilds the menu.
    install() {
      D.ide = {
        focusedWin: {},
        updMenu: () => { api.rebuilds += 1; D.installMenu(D.parseMenuDSL(D.prf.menu())); },
      };
      ['agent', 'agentControl', 'agentConfirm'].forEach((k) => D.prf[k](() => D.ide.updMenu()));
      D.installMenu(D.parseMenuDSL(D.prf.menu()));
    },
    menu: () => dom.doc('.menu > .m-sub').toArray()
      .find((el) => dom.doc(el).find('> .m-opener').text() === 'Integration'),
    item: (label) => dom.doc(api.menu()).find('a').toArray()
      .find((el) => dom.doc(el).children('span').first().text() === label),
    checked: () => ['Off', 'Read Only', 'Full Control']
      .filter((label) => dom.doc(api.item(label)).hasClass('m-checked')),
    choose(label) {
      dom.click(dom.doc(api.menu()).find('> .m-opener')[0]);
      dom.click(api.item(label));
    },
    prefs: () => [D.prf.agent(), D.prf.agentControl()],
  };
  return api;
}

test('the default Integration menu holds the level radio group and Confirm Each Action', () => {
  const { D } = setup();
  const menu = D.parseMenuDSL(D.prf.menu()).find((x) => x[''] === '&Integration');
  assert.ok(menu, 'the menu is titled Integration');
  const items = plain(menu.items.filter((x) => ['AGN', 'AGR', 'AGF', 'AGK', '-'].includes(x.cmd || x[''])));
  assert.deepEqual(items.map((x) => x['']), ['Off', 'Read Only', 'Full Control', '-', 'Confirm Each Action']);
  assert.deepEqual(items.slice(0, 3).map((x) => x.group), ['integration', 'integration', 'integration']);
  assert.ok(!menu.items.some((x) => ['AGO', 'AGC'].includes(x.cmd)), 'the old checkboxes are not in the default menu');
  assert.equal(items[4].group, undefined, 'Confirm Each Action is a checkbox, not part of the group');
  assert.equal(typeof menu.items.find((x) => x.cmd === 'AGK').checkBoxPref, 'function');
});

test('the saved preferences map onto exactly one level', () => {
  const cases = [
    [{}, 'Off'],
    [{ agent: '1' }, 'Read Only'],
    [{ agent: '1', agentControl: '1' }, 'Full Control'],
    [{ agentControl: '1' }, 'Full Control'],
  ];
  cases.forEach(([saved, label]) => {
    const api = setup({ saved });
    api.install();
    assert.deepEqual(api.checked(), [label], JSON.stringify(saved));
  });
});

test('choosing a level writes both preferences and moves the check', () => {
  const api = setup();
  api.install();
  api.choose('Full Control');
  assert.deepEqual(api.prefs(), [1, 1]);
  assert.deepEqual(api.checked(), ['Full Control']);
  api.choose('Read Only');
  assert.deepEqual(api.prefs(), [1, 0]);
  assert.deepEqual(api.checked(), ['Read Only']);
  api.choose('Off');
  assert.deepEqual(api.prefs(), [0, 0]);
  assert.deepEqual(api.checked(), ['Off']);
});

test('every change of level passes only through the old level and the new one', () => {
  const starts = [[0, 0], [1, 0], [1, 1], [0, 1]];
  starts.forEach(([agent, control]) => {
    LEVELS.forEach((target) => {
      const { D } = setup({ saved: { ...(agent ? { agent: '1' } : {}), ...(control ? { agentControl: '1' } : {}) } });
      const before = D.integrationLevel();
      const seen = [];
      D.prf.agent(() => seen.push(D.integrationLevel()));
      D.prf.agentControl(() => seen.push(D.integrationLevel()));
      D.setIntegrationLevel(target);
      assert.equal(D.integrationLevel(), target);
      seen.forEach((level) => assert.ok(
        level === before || level === target,
        `from ${JSON.stringify([agent, control])} to ${target}: passed through ${level}`,
      ));
    });
  });
});

test('choosing the level already set rebuilds the menu, since a native radio item unchecks itself', () => {
  Object.entries(RADIO).forEach(([cmd, level]) => {
    const api = setup();
    api.install();
    api.D.setIntegrationLevel(level);
    const before = api.rebuilds;
    api.D.commands[cmd]();
    assert.equal(api.rebuilds, before + 1, `${cmd} with the level already ${level}`);
    assert.equal(api.D.integrationLevel(), level);
  });
});

test('Confirm Each Action is enabled under Full Control only and mirrors its preference', () => {
  const api = setup();
  api.install();
  const confirm = () => api.dom.doc(api.item('Confirm Each Action'));
  assert.equal(confirm().attr('aria-disabled'), 'true');
  api.choose('Confirm Each Action');
  assert.equal(api.D.prf.agentConfirm(), 0, 'a disabled item does nothing');
  api.D.commands.AGK();
  assert.equal(api.D.prf.agentConfirm(), 0, 'nor does its command outside Full Control');
  api.choose('Full Control');
  assert.equal(confirm().attr('aria-disabled'), 'false');
  api.choose('Confirm Each Action');
  assert.equal(api.D.prf.agentConfirm(), 1);
  assert.ok(confirm().hasClass('m-checked'));
  api.choose('Read Only');
  assert.equal(confirm().attr('aria-disabled'), 'true');
  assert.ok(confirm().hasClass('m-checked'), 'the preference is kept for the next time control is chosen');
});

test('a menu saved with the old Observe Session and Allow Control items still works', () => {
  const api = setup();
  api.D.prf.menu('&Agent {tauri}\n  Observe Session =AGO\n  Allow Control =AGC\n&Help\n  Preferences =PRF');
  api.install();
  const menu = () => api.dom.doc('.menu > .m-sub').toArray()
    .find((el) => api.dom.doc(el).find('> .m-opener').text() === 'Agent');
  const item = (label) => api.dom.doc(menu()).find('a').toArray()
    .find((el) => api.dom.doc(el).children('span').first().text() === label);
  const pick = (label) => { api.dom.click(api.dom.doc(menu()).find('> .m-opener')[0]); api.dom.click(item(label)); };
  pick('Observe Session');
  assert.equal(api.D.integrationLevel(), 'observe');
  assert.ok(api.dom.doc(item('Observe Session')).hasClass('m-checked'));
  pick('Allow Control');
  assert.equal(api.D.integrationLevel(), 'control');
  pick('Allow Control');
  pick('Observe Session');
  assert.equal(api.D.integrationLevel(), null, 'unticking both turns the port off');
});

test('the commands are listed for the Shortcuts preference with Integration wording', () => {
  const { D } = setup();
  const described = Object.fromEntries(D.cmds.filter(([c]) => /^AG[NRFKOC]$/.test(c)).map(([c, d]) => [c, d]));
  assert.deepEqual(plain(described), {
    AGC: 'Integration: toggle control',
    AGF: 'Integration: full control',
    AGK: 'Integration: confirm each action',
    AGN: 'Integration: off',
    AGO: 'Integration: toggle read only',
    AGR: 'Integration: read only',
  });
  Object.keys(described).forEach((c) => assert.equal(typeof D.commands[c], 'function', c));
});

test('a level set by RIDE_AGENT shows in the menu, and choosing another level reaches the port', () => {
  const api = setup();
  let want = 'control'; // RIDE_AGENT=control with nothing saved
  const calls = [];
  api.D.agent = {
    level: () => want,
    setLevel(observe, control) {
      calls.push([observe, control]);
      if (control) want = 'control';
      else want = observe ? 'observe' : null;
    },
  };
  api.install();
  assert.deepEqual(api.checked(), ['Full Control']);
  assert.equal(api.dom.doc(api.item('Confirm Each Action')).attr('aria-disabled'), 'false');
  api.choose('Off');
  assert.equal(want, null, 'Off closes the port although no preference changed');
  assert.deepEqual(calls, [[false, false]]);
  assert.deepEqual(api.checked(), ['Off']);
  assert.equal(api.dom.doc(api.item('Confirm Each Action')).attr('aria-disabled'), 'true');
  api.choose('Read Only');
  assert.equal(want, 'observe');
  assert.deepEqual(api.checked(), ['Read Only']);
});

test('a floating window hands the Integration commands to its session', () => {
  const api = setup();
  const sent = [];
  api.D.ide = { floating: 1, focusedWin: {}, ipc: { emit: (x) => sent.push(x) } };
  ['AGN', 'AGR', 'AGF', 'AGK'].forEach((cmd) => api.D.commands[cmd]());
  assert.deepEqual(sent, ['AGN', 'AGR', 'AGF', 'AGK']);
  assert.deepEqual(api.prefs(), [0, 0], 'the floating window writes no preference itself');
  assert.equal(api.D.prf.agentConfirm(), 0);
});

test('the session server runs the Integration commands a floating window sends', () => {
  const source = fs.readFileSync(path.join(root, 'src/ipc.js'), 'utf8');
  const handlers = {};
  const srv = { on: (name, f) => { handlers[name] = f; } };
  // Only the registration line is run: the rest of the server needs a socket.
  const line = source.split('\n').find((l) => l.includes("['AGN', 'AGR', 'AGF', 'AGK']"));
  assert.ok(line, 'src/ipc.js registers the Integration commands');
  const ran = [];
  const D = { commands: Object.fromEntries(['AGN', 'AGR', 'AGF', 'AGK'].map((c) => [c, () => ran.push(c)])) };
  vm.runInNewContext(line, { srv, D });
  ['AGN', 'AGR', 'AGF', 'AGK'].forEach((c) => handlers[c]());
  assert.deepEqual(ran, ['AGN', 'AGR', 'AGF', 'AGK']);
});

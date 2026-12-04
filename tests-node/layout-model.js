// npm run test:unit
// The pure layout model of the UI tests (test/_layout.js): the seeded
// generator, the state transitions and the invariant checks, without a display.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../test/_layout');
const D = require('../test/_layout_driver');

const rect = (left, top, width, height) => ({
  left, top, width, height,
});
const pane = (id, kind, r, over) => ({
  id, kind, active: true, display: 'block', rect: r, monaco: null, text: '', selection: null, ...over,
});
const win = (over, ide) => ({
  label: 'main',
  visible: true,
  focused: null,
  pooled: false,
  width: 1000,
  height: 700,
  ide: {
    gl: [],
    panes: [],
    wins: [],
    activeElementPane: null,
    chrome: {
      lbar: true, sbar: true, menuBar: false, wse: false, dbg: false,
    },
    ...ide,
  },
  ...over,
});
const snapshot = (windows, platform) => ({ platform: platform || 'darwin', windows });
const baseSession = () => pane('session', 'session', rect(0, 0, 1000, 700));
const tb = {
  lbar: true, sbar: true, menuBar: false, wse: false, dbg: false,
};
const baseModel = (over) => ({
  ...L.initialModel({ floating: false, floatSingle: false }),
  ...over,
});
const messages = (s, m, p) => L.check(s, m || baseModel(), p);

test('rng is deterministic', () => {
  const run = (seed) => { const r = L.rng(seed); return [1, 2, 3, 4, 5].map(() => r()); };
  assert.deepEqual(run(7), run(7));
  assert.notDeepEqual(run(7), run(8));
  for (const v of run(7)) assert.ok(v >= 0 && v < 1);
});

test('the preference matrix covers every pair of its factors', () => {
  const rows = L.matrixRows();
  assert.ok(rows.length <= 14, `${rows.length} rows`);
  const names = Object.keys(L.MATRIX_FACTORS);
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      for (const a of L.MATRIX_FACTORS[names[i]]) {
        for (const b of L.MATRIX_FACTORS[names[j]]) {
          assert.ok(
            rows.some((r) => r[names[i]] === a && r[names[j]] === b),
            `${names[i]}=${a} ${names[j]}=${b} missing`,
          );
        }
      }
    }
  }
});

test('each matrix row closes the first editor by its route and opens one more', () => {
  for (const row of L.matrixRows()) {
    const actions = L.matrixScript(row);
    let m = L.initialModel(L.matrixPrefs(row));
    for (const action of actions) m = L.apply(m, action);
    const close = actions[actions.length - 2];
    assert.equal(close.type, 'close');
    assert.equal(close.via, row.via);
    assert.equal(close.id, 'ed0');
    const kinds = actions.filter((x) => x.type.startsWith('open')).map((x) => x.type);
    assert.deepEqual(kinds, ['openEditor', 'openTracer', 'openEditor', 'openEditor']);
    assert.equal(m.maximised, null);
    // CAW closes every pane; the other routes close only the first editor.
    assert.deepEqual(m.panes.map((p) => p.id), row.via === 'CAW' ? ['ed8'] : ['tr1', 'ed2', 'ed8']);
    assert.equal(m.prefs.floating, row.mode !== 'docked');
    assert.equal(m.prefs.editWinsRememberPos, !!row.editWinsRememberPos);
    const resize = actions.find((x) => x.type === 'resize');
    const min = L.minSize(m);
    assert.ok(resize.width >= min.width && resize.height >= min.height, JSON.stringify(row));
  }
});

test('coveringArray covers every pair', () => {
  const factors = {
    mode: L.MODES, wse: [0, 1], dbg: [0, 1], lbar: [0, 1], sbar: [0, 1], showEditorToolbar: [0, 1],
  };
  const rows = L.coveringArray(factors);
  assert.ok(rows.length <= 10, `${rows.length} rows`);
  assert.deepEqual(rows, L.coveringArray(factors));
  const names = Object.keys(factors);
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      for (const a of factors[names[i]]) {
        for (const b of factors[names[j]]) {
          assert.ok(
            rows.some((r) => r[names[i]] === a && r[names[j]] === b),
            `${names[i]}=${a} ${names[j]}=${b} missing`,
          );
        }
      }
    }
  }
});

test('modePrefs maps each mode to floating and floatSingle', () => {
  assert.deepEqual(L.modePrefs('docked'), { floating: false, floatSingle: false });
  assert.deepEqual(L.modePrefs('floatSingle'), { floating: true, floatSingle: true });
  assert.deepEqual(L.modePrefs('floatMany'), { floating: true, floatSingle: false });
});

test('walk is reproducible', () => {
  assert.deepEqual(L.walk(3, 25), L.walk(3, 25));
  assert.equal(L.walk(3, 25).length, 25);
});

test('walk never resizes below minSize', () => {
  for (let seed = 0; seed < 200; seed++) {
    let model = L.initialModel(L.modePrefs('docked'));
    const random = L.rng(seed);
    for (let i = 0; i < 25; i++) {
      const action = L.nextAction(model, random);
      if (action.type === 'resize') {
        const min = L.minSize(model);
        assert.ok(action.width >= min.width && action.height >= min.height, `seed ${seed} step ${i}`);
      }
      model = L.apply(model, action);
    }
  }
});

test('minSize counts panels and docked editor columns', () => {
  let m = L.initialModel({ floating: false, wse: true, dbg: true });
  assert.deepEqual(L.minSize(m), { width: 200 + 300 + 220, height: 520 });
  m = L.apply(m, { type: 'openEditor', name: 'e' });
  assert.equal(L.minSize(m).width, 200 + 300 + 440);
  m = L.apply(m, { type: 'openTracer' });
  assert.equal(L.minSize(m).width, 200 + 300 + 440);
});

test('floating toggle does not move open panes', () => {
  let m = L.initialModel({ floating: false });
  m = L.apply(m, { type: 'openEditor', name: 'e' });
  m = L.apply(m, { type: 'togglePref', name: 'floating' });
  assert.equal(m.prefs.floating, true);
  assert.equal(m.panes[0].floating, false);
  m = L.apply(m, { type: 'openEditor', name: 'f' });
  assert.equal(m.panes[1].floating, true);
  m = L.apply(m, { type: 'togglePref', name: 'floating' });
  assert.equal(m.panes[1].floating, true);
});

test('SINGLETRACE reuses tracer', () => {
  let m = L.initialModel({});
  m = L.apply(m, { type: 'openTracer' });
  m = L.apply(m, { type: 'openTracer' });
  assert.equal(m.panes.filter((p) => p.kind === 'tracer').length, 1);
  assert.equal(m.si, 2);
  const { id } = m.panes[0];
  m = L.apply(m, { type: 'close', id, via: 'EP' });
  assert.equal(m.si, 2);
  assert.equal(m.panes.length, 0);
});

test('reconnect clears panes', () => {
  let m = L.initialModel({});
  m = L.apply(m, { type: 'openEditor', name: 'e' });
  m = L.apply(m, { type: 'openTracer' });
  m = L.apply(m, { type: 'reconnect' });
  assert.deepEqual(m.panes, []);
  assert.equal(m.si, 0);
  assert.equal(m.maximised, null);
});

test('apply does not mutate its input', () => {
  const m = L.apply(L.initialModel({}), { type: 'openEditor', name: 'e' });
  const copy = JSON.parse(JSON.stringify(m));
  for (const a of [{ type: 'togglePref', name: 'wse' }, { type: 'maximise', id: m.panes[0].id },
    { type: 'close', id: m.panes[0].id, via: 'QT' }, { type: 'reconnect' }]) {
    L.apply(m, a);
    assert.deepEqual(m, copy);
  }
});

test('heavyStep marks layout changes and every fifth step', () => {
  assert.equal(L.heavyStep({ type: 'openEditor' }, 0), true);
  assert.equal(L.heavyStep({ type: 'togglePref', name: 'dbg' }, 0), true);
  assert.equal(L.heavyStep({ type: 'togglePref', name: 'lbar' }, 0), false);
  assert.equal(L.heavyStep({ type: 'togglePref', name: 'lbar' }, 4), true);
  assert.equal(L.heavyStep({ type: 'focus', id: 'session' }, 3), false);
});

test('check accepts a consistent snapshot', () => {
  assert.deepEqual(messages(snapshot([win({}, { panes: [baseSession()], gl: ['session'] })])), []);
});

test('check flags overlap of visible panes', () => {
  const a = pane('a', 'editor', rect(0, 0, 1000, 700));
  const b = pane('b', 'editor', rect(400, 0, 600, 700));
  const s = snapshot([win({}, { panes: [a, b], gl: ['a', 'b'], chrome: tb })]);
  assert.ok(messages(s).some((m) => m.includes('overlap')));
  assert.deepEqual(messages(s, baseModel({ maximised: 'a' })), []);
});

test('check ignores inactive tabs but requires them hidden', () => {
  const a = pane('a', 'editor', rect(0, 0, 1000, 700));
  const hidden = pane('b', 'editor', rect(0, 0, 0, 0), { active: false, display: 'none' });
  assert.deepEqual(messages(snapshot([win({}, { panes: [a, hidden], gl: ['a', 'b'], chrome: tb })])), []);
  const shown = pane('b', 'editor', rect(0, 0, 1000, 700), { active: false, display: 'block' });
  const out = messages(snapshot([win({}, { panes: [a, shown], gl: ['a', 'b'], chrome: tb })]));
  assert.ok(out.some((m) => m.includes('inactive tab visible')));
});

test('check exempts wse/dbg from 100px minimum', () => {
  const session = pane('session', 'session', rect(60, 0, 940, 700));
  const wse = pane('wse', 'wse', rect(0, 0, 60, 700));
  const m = baseModel({ prefs: { ...baseModel().prefs, wse: true } });
  const chrome = {
    lbar: true, sbar: true, menuBar: false, wse: true, dbg: false,
  };
  assert.deepEqual(messages(snapshot([win({}, { panes: [wse, session], gl: ['wse', 'session'], chrome })]), m), []);
  const narrow = pane('a', 'editor', rect(0, 0, 60, 700));
  const rest = pane('session', 'session', rect(60, 0, 940, 700));
  const out = messages(snapshot([win({}, { panes: [narrow, rest], gl: ['a', 'session'], chrome: tb })]));
  assert.ok(out.some((x) => x.includes('too small')));
});

test('check finds an empty column and an IDE short of the viewport', () => {
  const left = pane('a', 'editor', rect(0, 0, 400, 700));
  const right = pane('session', 'session', rect(600, 0, 400, 700));
  assert.ok(messages(snapshot([win({}, { panes: [left, right], gl: ['a', 'session'] })]))
    .some((m) => m.includes('empty column')));
  const short = pane('session', 'session', rect(0, 0, 700, 700));
  assert.ok(messages(snapshot([win({}, { panes: [short], gl: ['session'] })]))
    .some((m) => m.includes('viewport')));
});

test('check requires monaco to match its parent', () => {
  const ed = pane('e', 'editor', rect(0, 0, 1000, 700), { monaco: { width: 900, height: 700 } });
  assert.ok(messages(snapshot([win({}, { panes: [ed], gl: ['e'], chrome: tb })])).some((m) => m.includes('monaco')));
});

test('check requires pooled windows to be empty', () => {
  const main = win({}, { panes: [baseSession()], gl: ['session'] });
  const pooled = win({ label: 'p0', visible: false, pooled: true }, { gl: ['x'] });
  assert.ok(messages(snapshot([main, pooled])).some((m) => m.includes('pooled')));
  const empty = win({ label: 'p0', visible: false, pooled: true }, {});
  assert.deepEqual(messages(snapshot([main, empty])), []);
});

test('check chrome per platform', () => {
  const s = (platform) => snapshot([win({}, { panes: [baseSession()], gl: ['session'] })], platform);
  assert.deepEqual(messages(s('darwin')), []);
  assert.ok(messages(s('linux')).some((m) => m.includes('menu bar')));
});

test('check finds status bar and panels that disagree with preferences', () => {
  const chrome = {
    lbar: true, sbar: false, menuBar: false, wse: true, dbg: false,
  };
  const out = messages(snapshot([win({}, { panes: [baseSession()], gl: ['session'], chrome })]));
  assert.ok(out.some((m) => m.includes('status bar')));
  assert.ok(out.some((m) => m.includes('workspace explorer')));
});

test('check bookkeeping for open panes', () => {
  let m = L.initialModel({ floating: false });
  m = L.apply(m, { type: 'openEditor', name: 'e' });
  const { id } = m.panes[0];
  const ed = pane(id, 'editor', rect(500, 0, 500, 700));
  const session = pane('session', 'session', rect(0, 0, 500, 700));
  const chrome = {
    lbar: true, sbar: true, menuBar: false, wse: false, dbg: false,
  };
  const ok = snapshot([win({}, {
    panes: [session, ed], gl: ['session', id], wins: [id], activeElementPane: id, chrome,
  })]);
  assert.deepEqual(messages(ok, m), []);
  const noWins = snapshot([win({}, {
    panes: [session, ed], gl: ['session', id], wins: [], chrome,
  })]);
  assert.ok(messages(noWins, m).some((x) => x.includes('wins')));
  const noGl = snapshot([win({}, {
    panes: [session, ed], gl: ['session'], wins: [id], chrome,
  })]);
  assert.ok(messages(noGl, m).some((x) => x.includes('GoldenLayout')));
  const noToolbar = snapshot([win({}, {
    panes: [session, { ...ed, toolbar: false }], gl: ['session', id], wins: [id], chrome,
  })]);
  assert.ok(messages(noToolbar, m).some((x) => x.includes('toolbar')));
});

test('check floating panes need a visible floating window', () => {
  let m = L.initialModel({ floating: true });
  m = L.apply(m, { type: 'openEditor', name: 'e' });
  const { id } = m.panes[0];
  const chrome = {
    lbar: true, sbar: true, menuBar: false, wse: false, dbg: false,
  };
  const main = win({}, {
    panes: [baseSession()], gl: ['session'], wins: [id], chrome,
  });
  const fl = (visible) => win({
    label: 'f0', visible, pooled: true, width: 600, height: 400,
  }, {
    panes: [pane(id, 'editor', rect(0, 0, 600, 400))], gl: [id], activeElementPane: id, chrome,
  });
  assert.deepEqual(messages(snapshot([main, fl(true)]), m), []);
  assert.ok(messages(snapshot([main, fl(false)]), m).length > 0);
  // No floating pane open: a visible floating window is left behind.
  const stray = win({
    label: 'f0', visible: true, pooled: true, width: 600, height: 400,
  }, {});
  assert.ok(messages(snapshot([main, stray])).some((x) => x.includes('floating window')));
});

test('check focus follows the model', () => {
  let m = L.initialModel({ floating: false });
  m = L.apply(m, { type: 'openEditor', name: 'e' });
  const { id } = m.panes[0];
  const chrome = {
    lbar: true, sbar: true, menuBar: false, wse: false, dbg: false,
  };
  const mk = (active, focused) => snapshot([win({ focused }, {
    panes: [pane('session', 'session', rect(0, 0, 500, 700)), pane(id, 'editor', rect(500, 0, 500, 700))],
    gl: ['session', id],
    wins: [id],
    activeElementPane: active,
    chrome,
  })]);
  assert.deepEqual(messages(mk(id, null), m), []);
  assert.ok(messages(mk('session', null), m).some((x) => x.includes('focus')));
  assert.ok(messages(mk(id, false), m).some((x) => x.includes('focus')));
  assert.deepEqual(messages(mk(id, true), m), []);
});

test('check flags editor text that changed without an action', () => {
  let m = L.initialModel({ floating: false });
  m = L.apply(m, { type: 'openEditor', name: 'e' });
  const { id } = m.panes[0];
  const chrome = {
    lbar: true, sbar: true, menuBar: false, wse: false, dbg: false,
  };
  const mk = (text) => snapshot([win({}, {
    panes: [pane('session', 'session', rect(0, 0, 500, 700)),
      pane(id, 'editor', rect(500, 0, 500, 700), { text, selection: [1, 1, 1, 1] })],
    gl: ['session', id],
    wins: [id],
    activeElementPane: id,
    chrome,
  })]);
  assert.deepEqual(messages(mk('a'), m, mk('a')), []);
  assert.ok(messages(mk('b'), m, mk('a')).some((x) => x.includes('text')));
});

test('reconnect order', async () => {
  const calls = [];
  const client = {
    newSession: async () => { calls.push('newSession'); return 'w2000001'; },
    ready: async (label) => { calls.push(`ready ${label}`); },
    close: async (label) => { calls.push(`close ${label}`); },
    switchTo: async (label) => { calls.push(`switchTo ${label}`); },
    assertNoModal: async () => { calls.push('assertNoModal'); },
  };
  const app = { refreshOwned: async () => { calls.push('refreshOwned'); } };
  let m = L.initialModel({ floating: false });
  m = L.apply(m, { type: 'openEditor', name: 'e' });
  await D.perform(app, m, { type: 'reconnect' }, client);
  assert.deepEqual(calls, [
    'newSession', 'ready w2000001', 'close main', 'switchTo w2000001', 'refreshOwned', 'assertNoModal',
  ]);
});

test('a tracer opened by a stop leaves focus in the session', () => {
  // The stop raises HadError, and Ride returns focus to the session once the tracer has mounted.
  const m = L.apply(L.initialModel({}), { type: 'openTracer' });
  assert.equal(m.focus, 'session');
});

test('check allows a tab header, splitter and toolbar between stacked panes, no more', () => {
  // Pane rects are content elements; `above` is the stack chrome over the lower pane
  // (tab header 25 px, plus the toolbar when it is on) and a splitter is 7 px.
  const sbarOff = {
    lbar: true, sbar: false, menuBar: false, wse: false, dbg: false,
  };
  const m = baseModel({ prefs: { ...baseModel().prefs, sbar: false } });
  const stacked = (above, gap) => snapshot([win({}, {
    panes: [pane('session', 'session', rect(0, 0, 1000, 300)),
      pane('tr1', 'tracer', rect(0, 300 + gap, 1000, 700 - 300 - gap), { above })],
    gl: ['session', 'tr1'],
    chrome: sbarOff,
  })]);
  const empty = (above, gap) => messages(stacked(above, gap), m).some((x) => x.includes('empty row'));
  // Toolbar off: header 25 + splitter 7.
  assert.equal(empty(25, 25 + 7), false);
  assert.equal(empty(25, 25 + 8), false);
  assert.equal(empty(25, 25 + 9), true);
  // Toolbar on adds its height.
  assert.equal(empty(56, 56 + 7), false);
  assert.equal(empty(56, 56 + 8), false);
  assert.equal(empty(56, 56 + 9), true);
  // Without stack chrome the same gap is stale space.
  assert.equal(empty(0, 40), true);
});

test('a lone pane with chrome above it is not an empty row', () => {
  const only = pane('session', 'session', rect(0, 56, 1000, 600), { above: 56 });
  assert.equal(messages(snapshot([win({}, { panes: [only], gl: ['session'] })])).some((x) => x.includes('empty row')), false);
});

test('a failing action reports the dialog that blocks it', async () => {
  const fake = (assertNoModal) => ({
    newSession: async () => 'w2000001',
    ready: async () => {},
    close: async () => { throw new Error('panes did not close'); },
    switchTo: async () => {},
    assertNoModal,
  });
  const app = { refreshOwned: async () => {} };
  const m = L.initialModel({});
  const action = { type: 'reconnect' };
  await assert.rejects(
    D.perform(app, m, action, fake(async () => { throw new Error('Unexpected dialog: Save?'); })),
    /Unexpected dialog: Save\?\nThe action failed with: panes did not close/,
  );
  await assert.rejects(D.perform(app, m, action, fake(async () => {})), /panes did not close/);
});

test('check reads the toolbar per pane, for editors and tracers', () => {
  // The toolbar is measured only in the active tab: the inactive pane has none to measure.
  let m = L.initialModel({ floating: true });
  m = L.apply(m, { type: 'openEditor', name: 'e' });
  m = L.apply(m, { type: 'openTracer' });
  const [ed, tr] = m.panes.map((p) => p.id);
  const mk = (edTool, trTool, edActive) => snapshot([
    win({ focused: null }, {
      panes: [baseSession()], gl: ['session'], wins: [], chrome: tb,
    }),
    win({ label: 'w1' }, {
      panes: [pane(ed, 'editor', rect(0, 25, 1000, 600), { active: edActive, display: edActive ? 'block' : 'none', toolbar: edActive ? edTool : null }),
        pane(tr, 'tracer', rect(0, 25, 1000, 600), { active: !edActive, display: edActive ? 'none' : 'block', toolbar: edActive ? null : trTool })],
      gl: [ed, tr],
      wins: [ed, tr],
      chrome: tb,
    }),
  ]);
  const toolbarMessages = (s, model = m) => messages(s, model).filter((x) => x.includes('toolbar'));
  assert.deepEqual(toolbarMessages(mk(true, true, true)), []);
  assert.deepEqual(toolbarMessages(mk(true, true, false)), []);
  assert.deepEqual(toolbarMessages(mk(false, true, true)), [`window w1: toolbar missing in ${ed}`]);
  assert.deepEqual(toolbarMessages(mk(true, false, false)), [`window w1: toolbar missing in ${tr}`]);
  const off = { ...m, prefs: { ...m.prefs, showEditorToolbar: false } };
  assert.deepEqual(toolbarMessages(mk(false, false, true), off), []);
  assert.deepEqual(toolbarMessages(mk(true, false, true), off), [`window w1: toolbar present but disabled in ${ed}`]);
  assert.deepEqual(toolbarMessages(mk(false, true, false), off), [`window w1: toolbar present but disabled in ${tr}`]);
});

test('check fails one pane missing its toolbar while another pane has one', () => {
  let m = L.initialModel({});
  m = L.apply(m, { type: 'openEditor', name: 'a' });
  m = L.apply(m, { type: 'openTracer' });
  const [ed, tr] = m.panes.map((p) => p.id);
  const s = snapshot([win({}, {
    panes: [pane('session', 'session', rect(0, 0, 400, 700)),
      pane(ed, 'editor', rect(400, 25, 300, 675), { toolbar: true }),
      pane(tr, 'tracer', rect(700, 25, 300, 675), { toolbar: false })],
    gl: ['session', ed, tr],
    wins: [ed, tr],
    chrome: tb,
  })]);
  assert.deepEqual(messages(s, m).filter((x) => x.includes('toolbar')), [`window main: toolbar missing in ${tr}`]);
});

test('the model latches the trigger of bug 222 and the filter drops only session size symptoms', () => {
  const prefs = { wse: true, dbg: true };
  const tracer = L.apply(L.initialModel(prefs), { type: 'openTracer' });
  const opened = L.apply(tracer, { type: 'openEditor', name: 'e' });
  assert.deepEqual(opened.bugLatch, { 222: true });
  assert.deepEqual(L.apply(opened, { type: 'openEditor', name: 'f' }).bugLatch, { 222: true });
  assert.deepEqual(L.apply(opened, { type: 'reconnect' }).bugLatch, {});
  const no = (m) => L.apply(m, { type: 'openEditor', name: 'e' }).bugLatch;
  assert.deepEqual(no(L.initialModel(prefs)), {}, 'no tracer');
  assert.deepEqual(no(L.apply(L.initialModel({ wse: true }), { type: 'openTracer' })), {}, 'no debug panel');
  assert.deepEqual(no(L.apply(L.initialModel({ dbg: true }), { type: 'openTracer' })), {}, 'no explorer');
  const second = L.apply(L.apply(L.initialModel(prefs), { type: 'openEditor', name: 'a' }), { type: 'openTracer' });
  assert.deepEqual(no(second), {}, 'an editor is already docked');
  const small = 'window main: pane session too small (12x289)';
  const fill = 'window main: IDE does not fill the viewport 811x584 (panes span 0,67 to 292,310)';
  const overlap = 'window main: panes wse and session overlap';
  const other = 'window main: pane ed0 too small (12x289)';
  assert.deepEqual(L.withoutKnownBugs([small, fill, overlap], opened), []);
  assert.deepEqual(L.withoutKnownBugs([other, 'window main: panes wse and ed0 overlap'], opened), [other, 'window main: panes wse and ed0 overlap']);
  assert.deepEqual(L.withoutKnownBugs([small], tracer), [small]);
});

test('check tells a lost OS focus from focus in another window', () => {
  let m = L.initialModel({ floating: false });
  m = L.apply(m, { type: 'openEditor', name: 'e' });
  const { id } = m.panes[0];
  const chrome = {
    lbar: true, sbar: true, menuBar: false, wse: false, dbg: false,
  };
  const mk = (mainFocused, otherFocused) => snapshot([
    win({ focused: mainFocused }, {
      panes: [pane('session', 'session', rect(0, 0, 500, 700)), pane(id, 'editor', rect(500, 0, 500, 700))],
      gl: ['session', id],
      wins: [id],
      activeElementPane: id,
      chrome,
    }),
    win({
      label: 'w9', visible: true, pooled: true, focused: otherFocused, width: 600, height: 600,
    }, {}),
  ]);
  const focusMessages = (s) => messages(s, m).filter((x) => /focus/.test(x));
  assert.ok(focusMessages(mk(false, false)).every((x) => x.startsWith('os focus lost')) && focusMessages(mk(false, false)).length === 1);
  assert.ok(focusMessages(mk(false, true)).every((x) => x.startsWith('focus: window main is not focused')) && focusMessages(mk(false, true)).length === 1);
});

test('focusing a pane outside the maximised stack restores the layout', () => {
  let m = L.initialModel({});
  m = L.apply(m, { type: 'openEditor', name: 'a' });
  const ed = m.panes[0].id;
  m = L.apply(m, { type: 'maximise', id: 'session' });
  assert.equal(L.apply(m, { type: 'openEditor', name: 'b' }).maximised, null);
  assert.equal(L.apply(m, { type: 'focus', id: ed }).maximised, null);
  assert.equal(L.apply(m, { type: 'focus', id: 'session' }).maximised, 'session');
  // A stop focuses only the session, so a maximised session stays maximised.
  assert.equal(L.apply(m, { type: 'openTracer' }).maximised, 'session');
  const onEditor = L.apply(L.apply(L.initialModel({}), { type: 'openEditor', name: 'a' }), { type: 'maximise', id: 'ed0' });
  assert.equal(L.apply(onEditor, { type: 'openTracer' }).maximised, null);
  // A new docked editor joins the maximised editor stack.
  const inStack = L.apply(L.apply(m, { type: 'restore' }), { type: 'maximise', id: ed });
  assert.equal(L.apply(inStack, { type: 'openEditor', name: 'c' }).maximised, ed);
  assert.equal(L.apply(inStack, { type: 'focus', id: 'session' }).maximised, null);
});

test('a gesture sets the expected focus', () => {
  const m = L.apply(L.initialModel({}), { type: 'openEditor', name: 'e' });
  const { id } = m.panes[0];
  assert.equal(L.apply(m, { type: 'gesture', focus: id }).focus, id);
  assert.equal(L.apply(m, { type: 'gesture' }).focus, null);
});

test('the model latches the trigger of bug 248 and the filter drops only floating fill symptoms', () => {
  const floating = L.initialModel({ floating: true });
  const opened = L.apply(floating, { type: 'openEditor', name: 'e' });
  const maxed = L.apply(opened, { type: 'maximise', id: 'ed0' });
  for (const via of ['EP', 'CAW']) {
    assert.deepEqual(L.apply(maxed, { type: 'close', id: 'ed0', via }).bugLatch, { 248: true }, via);
  }
  const single = L.apply(L.apply(L.initialModel({ floating: true, floatSingle: true }), { type: 'openEditor', name: 'e' }), { type: 'maximise', id: 'ed0' });
  assert.deepEqual(L.apply(single, { type: 'close', id: 'ed0', via: 'EP' }).bugLatch, { 248: true }, 'floatSingle');
  const restored = L.apply(maxed, { type: 'restore' });
  assert.deepEqual(L.apply(restored, { type: 'close', id: 'ed0', via: 'EP' }).bugLatch, {}, 'restored first');
  const docked = L.apply(L.apply(L.initialModel(), { type: 'openEditor', name: 'd' }), { type: 'maximise', id: 'ed0' });
  assert.deepEqual(L.apply(docked, { type: 'close', id: 'ed0', via: 'EP' }).bugLatch, {}, 'docked');
  const latched = L.apply(maxed, { type: 'close', id: 'ed0', via: 'EP' });
  const fill = 'window w1000002: IDE does not fill the viewport 800x568 (panes span 0,591 to 800,1053)';
  const mainFill = 'window main: IDE does not fill the viewport 811x584 (panes span 0,67 to 292,310)';
  assert.deepEqual(L.withoutKnownBugs([fill, mainFill], latched), [mainFill]);
  assert.deepEqual(L.withoutKnownBugs([fill], opened), [fill]);
  assert.deepEqual(L.apply(latched, { type: 'reconnect' }).bugLatch, {});
});

test('the model latches the trigger of bug 249 and the filter drops only the floating BXQ check', () => {
  const single = L.initialModel({ floating: true, floatSingle: true });
  const both = L.apply(L.apply(single, { type: 'openEditor', name: 'e' }), { type: 'openTracer' });
  for (const via of ['EP', 'QT', 'button']) {
    assert.deepEqual(L.apply(both, { type: 'close', id: 'ed0', via }).bugLatch, { 249: true }, via);
  }
  assert.deepEqual(L.apply(both, { type: 'close', via: 'CAW' }).bugLatch, {}, 'CAW');
  const many = L.apply(L.apply(L.initialModel({ floating: true }), { type: 'openEditor', name: 'e' }), { type: 'openTracer' });
  assert.deepEqual(L.apply(many, { type: 'close', id: 'ed0', via: 'EP' }).bugLatch, {}, 'one window per pane');
  const alone = L.apply(single, { type: 'openEditor', name: 'e' });
  assert.deepEqual(L.apply(alone, { type: 'close', id: 'ed0', via: 'EP' }).bugLatch, {}, 'no tracer');
  const latched = L.apply(both, { type: 'close', id: 'ed0', via: 'EP' });
  const bxq = 'session check: BXQ from a floating window did not print in the session';
  const sum = 'session check: 1+1 did not print 2 in the session';
  assert.deepEqual(L.withoutKnownBugs([bxq, sum], latched), [sum]);
  assert.deepEqual(L.withoutKnownBugs([bxq], both), [bxq]);
});

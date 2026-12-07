const test = require('ava');
const { TauriApplication } = require('./_tauri');
const {
  initialModel, apply, check, withoutKnownBugs, walk, heavyStep, modePrefs,
} = require('./_layout');
const {
  perform, settle, sessionCheck, setPrefs, checkSnapshot,
} = require('./_layout_driver');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'floating windows');

// One budget per action, for the smoke steps and for every walk seed.
const STEP_BUDGET = 10000;

tauriTest('smoke: each action type passes the checks', async (t) => {
  t.timeout(STEP_BUDGET * 19);
  const app = new TauriApplication({ src: 'se', interpreter: true });
  t.teardown(() => app.stop());
  await app.start();
  await app.client.execute(() => D.prf.indentOnOpen(0));
  let m = initialModel();
  let prev = null;
  const steps = [
    () => ({ type: 'openEditor', name: 'Docked1' }),
    () => ({ type: 'openTracer' }),
    () => ({ type: 'maximise', id: m.panes[0].id }),
    () => ({ type: 'restore' }),
    () => ({
      type: 'resize', target: 'main', width: 1100, height: 760,
    }),
    () => ({ type: 'togglePref', name: 'wse' }),
    () => ({ type: 'togglePref', name: 'wse' }),
    () => ({ type: 'focus', id: 'session' }),
    () => ({ type: 'close', id: m.panes[0].id, via: 'EP' }),
    () => ({ type: 'close', id: m.panes[0].id, via: 'QT' }),
    () => ({ type: 'togglePref', name: 'floating' }),
    () => ({ type: 'openEditor', name: 'Float1' }),
    () => ({
      type: 'resize', target: m.panes[0].id, width: 700, height: 500,
    }),
    () => ({ type: 'close', id: m.panes[0].id, via: 'button' }),
    () => ({ type: 'openEditor', name: 'Float2' }),
    () => ({ type: 'openEditor', name: 'Float3' }),
    () => ({ type: 'close', id: m.panes[0].id, via: 'CAW' }),
    () => ({ type: 'togglePref', name: 'floating' }),
    () => ({ type: 'reconnect' }),
  ];
  for (const make of steps) {
    const action = make();
    await perform(app, m, action);
    const next = apply(m, action);
    const snap = await settle(app);
    t.deepEqual(check(snap, next, prev), [], JSON.stringify(action));
    t.deepEqual(await sessionCheck(app, next), [], `session after ${JSON.stringify(action)}`);
    m = next;
    prev = snap;
  }
});

tauriTest('a modified editor closed by its button reports the Save? dialog', async (t) => {
  const app = new TauriApplication({ src: 'se', interpreter: true });
  t.teardown(() => app.stop());
  await app.start();
  await app.client.execute(() => D.prf.indentOnOpen(0));
  let m = initialModel();
  await perform(app, m, { type: 'openEditor', name: 'Dirty1' });
  m = apply(m, { type: 'openEditor', name: 'Dirty1' });
  await app.client.execute(() => { const w = D.ide.wins[Object.keys(D.ide.wins).find((k) => +k)]; w.me.setValue(`${w.me.getValue()}\n⍝ edited`); });
  await t.throwsAsync(
    perform(app, m, { type: 'close', id: m.panes[0].id, via: 'button' }),
    { message: /Unexpected dialog: Save\?/ },
  );
});

const DEFAULT_PREFS = {
  wse: 0, dbg: 0, lbar: 1, sbar: 1, showEditorToolbar: 1, floating: 0, floatSingle: 0,
};
const SEEDS = [1, 2, 3, 5, 8, 13];
const STEPS = 25;

const until = (app, fn, message, ...args) => app.client.waitUntil(
  () => app.client.execute(fn, ...args),
  { timeout: 10000, interval: 100, timeoutMsg: message },
);

const startApp = async (t) => {
  const app = new TauriApplication({ src: 'se', interpreter: true });
  t.teardown(() => app.stop());
  await app.start();
  await app.client.execute(() => D.prf.indentOnOpen(0));
  await setPrefs(app, DEFAULT_PREFS);
  return app;
};

const describe = (seed, i, actions, messages) => `seed=${seed} step=${i} actions=${JSON.stringify(actions.slice(0, i + 1))}\n${messages.join('\n')}`;

async function runWalk(t, seed) {
  const app = await startApp(t);
  const actions = walk(seed, STEPS);
  let m = initialModel(modePrefs('docked'));
  let prev = null;
  for (let i = 0; i < actions.length; i++) {
    const action = actions[i];
    let messages;
    try {
      await perform(app, m, action);
      m = apply(m, action);
      const checked = await checkSnapshot(app, m, prev, await settle(app));
      ({ messages } = checked);
      if (heavyStep(action, i)) messages.push(...withoutKnownBugs(await sessionCheck(app, m), m));
      prev = checked.snap;
    } catch (e) {
      messages = [`error: ${e.message}`];
    }
    if (messages.length) {
      t.fail(describe(seed, i, actions, messages));
      return;
    }
  }
  t.pass();
}

for (const seed of SEEDS) {
  tauriTest(`walk seed ${seed}`, async (t) => {
    t.timeout(STEP_BUDGET * STEPS);
    await runWalk(t, seed);
  });
}
const extra = +process.env.RIDE_LAYOUT_WALK || 0;
for (let k = 0; k < extra; k++) {
  tauriTest(`walk seed ${100 + k}`, async (t) => {
    t.timeout(STEP_BUDGET * STEPS);
    await runWalk(t, 100 + k);
  });
}

tauriTest('remembered position', async (t) => {
  t.timeout(60000);
  const app = await startApp(t);
  const c = app.client;
  await setPrefs(app, { floating: 1, floatSingle: 1 });
  const defaults = await c.execute(() => D.prf.editWins.getDefault());
  // editWins holds content bounds, as D.wm's contentBounds reports them;
  // WebDriver's window rect is the frame's.
  const rect = () => c.execute(() => D.wm.get(D.pwins[0].bwId).contentBounds());
  const frame = async () => {
    const label = await c.execute(() => D.wm.get(D.pwins[0].bwId).label);
    await c.switchToWindow(label);
    try {
      return await c.getWindowRect();
    } finally { await c.switchToWindow('main'); }
  };
  const near = (r, want) => ['x', 'y', 'width', 'height'].every((k) => Math.abs(r[k] - want[k]) <= 5);
  const waitNear = async (get, want, message) => {
    let last;
    try {
      await c.waitUntil(
        async () => { last = await get(); return near(last, want); },
        { timeout: 10000, interval: 100, timeoutMsg: message },
      );
    } catch (error) {
      error.message += `; wanted ${JSON.stringify(want)}, got ${JSON.stringify(last)}`;
      throw error;
    }
  };
  const rectIs = (want, message) => waitNear(rect, want, message);
  for (const on of [1, 0]) {
    await c.execute((v) => {
      D.prf.editWins(D.prf.editWins.getDefault());
      D.prf.editWinsRememberPos(v);
    }, on);
    let m = initialModel({ floating: 1, floatSingle: 1, editWinsRememberPos: on });
    const open = { type: 'openEditor', name: `Pos${on}` };
    await perform(app, m, open);
    m = apply(m, open);
    await rectIs(defaults, 'first window did not open at the default rect');
    // Showing the window pins its size for a moment (src/wm.js), and a pinned
    // window keeps its size whatever the test sets.
    await c.execute(() => D.wm.get(D.pwins[0].bwId).settled());
    const label = await c.execute(() => D.wm.get(D.pwins[0].bwId).label);
    await c.switchToWindow(label);
    try { await c.setWindowRect(300, 250, 700, 500); } finally { await c.switchToWindow('main'); }
    await waitNear(frame, {
      x: 300, y: 250, width: 700, height: 500,
    }, 'window did not take the new rect');
    const want = await rect();
    const close = { type: 'close', id: m.panes[0].id, via: 'EP' };
    await perform(app, m, close);
    m = apply(m, close);
    if (!on) {
      // Closing a window does not update the stored rect while the preference is off.
      t.deepEqual(await c.execute(() => D.prf.editWins()), defaults);
    } else {
      await until(
        app,
        (w) => {
          const e = D.prf.editWins();
          return ['x', 'y', 'width', 'height'].every((k) => Math.abs(e[k] - w[k]) <= 1);
        },
        'editWins did not take the moved position and size',
        want,
      );
    }
    await perform(app, m, { type: 'openEditor', name: `Again${on}` });
    await rectIs(
      on ? want : defaults,
      on ? 'window did not return to its saved rect' : 'window did not open at the stored rect',
    );
    t.pass();
    const again = apply(m, { type: 'openEditor', name: `Again${on}` });
    await perform(app, again, { type: 'close', id: again.panes[0].id, via: 'EP' });
  }
});

const test = require('ava');
const { TauriApplication } = require('./_tauri');
const {
  initialModel, apply, matrixRows, matrixPrefs, matrixScript, withoutKnownBugs,
} = require('./_layout');
const {
  perform, settle, sessionCheck, setPrefs, clearStack, checkSnapshot,
} = require('./_layout_driver');
const { tauriOnly } = require('./_target');

// The pairwise preference matrix (matrixRows in test/_layout.js). Every row runs in one app:
// it sets the row's preferences, runs matrixScript(row) with the layout checks after each
// action, and then returns the app to the defaults for the next row.

const DEFAULT_PREFS = {
  wse: 0,
  dbg: 0,
  lbar: 1,
  sbar: 1,
  showEditorToolbar: 1,
  floating: 0,
  floatSingle: 0,
  editWinsRememberPos: 0,
};
// Per action, including the cleanup after the row.
const STEP_BUDGET = 10000;

let app;

// Closes every pane, clears the stack and restores the default preferences, main window size
// and editor window rect, whatever state a row left.
const reset = async () => {
  const c = app.client;
  const open = await c.execute(() => Object.keys(D.ide.wins).some((k) => +k));
  if (open) await perform(app, initialModel(), { type: 'close', via: 'CAW' });
  await clearStack(app);
  await c.execute(() => D.prf.editWins(D.prf.editWins.getDefault()));
  await setPrefs(app, DEFAULT_PREFS);
  await c.setWindowRect(null, null, 1000, 700);
  await settle(app);
};

test.before(async () => {
  app = new TauriApplication({ src: 'se', interpreter: true });
  await app.start();
  await app.client.execute(() => D.prf.indentOnOpen(0));
  // The model starts every row at 1000x700, also when --match runs a single row.
  await reset();
});

test.after.always(async () => { if (app) await app.stop(); });

const runRow = async (t, row) => {
  const actions = matrixScript(row);
  t.timeout(STEP_BUDGET * (actions.length + 4));
  const prefs = { ...DEFAULT_PREFS, ...matrixPrefs(row) };
  let m = initialModel(prefs);
  try {
    await setPrefs(app, prefs);
    let prev = null;
    for (let i = 0; i < actions.length; i++) {
      const action = actions[i];
      await perform(app, m, action);
      m = apply(m, action);
      const checked = await checkSnapshot(app, m, prev, await settle(app));
      t.deepEqual(checked.messages, [], `step ${i} ${JSON.stringify(action)}`);
      prev = checked.snap;
    }
    t.deepEqual(withoutKnownBugs(await sessionCheck(app, m), m), [], 'the session after the row');
  } finally {
    // A floating window closed while maximised stays broken in the pool (KNOWN_BUGS), so a row
    // that stopped with a pane maximised restores it before the reset closes it.
    if (m.maximised) await perform(app, m, { type: 'restore' });
    await reset();
  }
};

for (const row of matrixRows()) {
  const name = Object.entries(row).map(([k, v]) => `${k}=${v}`).join(' ');
  tauriOnly(test.serial, 'floating windows')(`matrix ${name}`, (t) => runRow(t, row));
}

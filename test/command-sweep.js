const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('ava');
const { TauriApplication } = require('./_tauri');
const { tauriOnly } = require('./_target');

// Runs each command in D.commands from a ready Session prompt, as the Session's
// keyboard does, dismisses what it opened, and checks that the Session still
// executes a line: no command may leave it blocked.

// Commands that cannot run unattended, with the reason.
const EXCLUDED = {
  CT: 'uses the system clipboard; the clipboard tests cover it',
  CP: 'uses the system clipboard; the clipboard tests cover it',
  PT: 'pastes whatever is on the system clipboard into the Session',
  QIT: 'quits Tauride',
  CLS: 'closes the Session window on macOS',
  CNC: 'opens the connection screen for a new session',
  NEW: 'starts a new session',
  CNNW: 'acts on the connection screen',
  CNCL: 'acts on the connection screen',
  CNDL: 'acts on the connection screen',
  CNCP: 'acts on the connection screen',
  OWS: 'opens a file picker',
  LNK: 'opens a folder picker',
  ONB: 'opens a file picker',
  DMR: 'opens a file picker',
  DHI: 'opens a URL',
  RHP: 'opens a URL',
  DOX: 'opens a URL',
  EMD: 'opens a mail client',
  ENH: 'opens a URL',
  LEL: 'opens a URL',
  RME: 'opens a URL',
  TPL: 'opens a URL',
  HLP: 'opens a URL',
  JSC: 'opens the devtools',
};

// The integration port exists in Tauride only.
const TAURI_ONLY = {
  AGO: 'integration port',
  AGC: 'integration port',
  AGN: 'integration port',
  AGR: 'integration port',
  AGF: 'integration port',
  AGK: 'integration port',
};

const SWEPT = [
  ...`TB BT SA CVH RDO UND PRF ABT CAM CAW NWI DK QCP ASW LBR RBN TTB SBR SSW WI SI FUL
  EXP LL RL LOG TIP SC RP PV NX TGC AO DO DBG THR SIS WSE GST APC POE AGO AGC AGN AGR AGF AGK HTW HTM HTP HTS PAT UAT ZM ZMI
  ZMO ZMR RLB DMN DMP IT ITL ITF ITR ITA ITRES ITPL ITPF ITPR ITPA CBP EMI MA
  AC VAL indentOrComplete indentMoreOrAutocomplete STL TVO TVB JBK QT ER EP UC DC RC LC US DS
  RS LS UL DL HO IN II DI DP DB RD TG OP MV FD BK RT RA ED TC NB NS ST EN IF HK FX LN MC MR JP
  D1 D2 D3 D4 D5 U1 U2 U3 U4 U5 Lc Rc LW RW Lw Rw Uc Dc Ll Rl Ul Dl Us Ds DD DH BH BP AB HT TH
  RM CB PR SR IS TL UA GL CH PU PA RZ OF FS FA TT FT PL TO MO S1 S2 OS IG`.split(/\s+/),
  ...Array.from({ length: 48 }, (_, i) => `PF${i + 1}`),
];

// The window modes the sweep runs in. Floating Edit and Trace windows exist in
// Tauride only.
const MODES = {
  docked: { sqp: '0' },
  floating: { sqp: '0', floating: '1', floatSingle: '1' },
  'floating, a window per editor': { sqp: '0', floating: '1', floatSingle: '0' },
};

let app;
let appMode;

// Dialogs answer as a person would, a moment later: a name, the first choice,
// OK. They stay stubbed for the life of the page. sweepUnanswered counts those
// that wait for their answer.
const stubDialogs = () => app.client.execute(() => {
  window.sweepUnanswered = 0;
  const later = (f) => {
    window.sweepUnanswered += 1;
    setTimeout(() => { try { f(); } finally { window.sweepUnanswered -= 1; } }, 300);
  };
  D.util.stringDialog = (x, f) => later(() => f('sweepItem'));
  D.util.taskDialog = (x, f) => later(() => f(100));
  D.util.queueDialog = (x, f) => later(() => f(100));
  D.util.optionsDialog = (x, f) => later(() => f(-1));
  $.alert = (m, t, f) => later(() => f && f());
  $.err = (m, t, f) => later(() => (typeof t === 'function' ? t() : f && f()));
  $.confirm = (m, t, f) => later(() => f && f(0));
  window.alert = () => {};
  window.confirm = () => false;
  window.sweepPrefs = Object.fromEntries(Object.keys(D.prf)
    .filter((k) => typeof D.prf[k] === 'function').map((k) => [k, JSON.stringify(D.prf[k]())]));
});

const start = async (mode) => {
  app = new TauriApplication({ src: 'se', interpreter: true, prefs: MODES[mode] });
  appMode = mode;
  await app.start();
  await stubDialogs();
};

// The tests of a mode share its app; fresh asks for an app of its own.
const use = async (mode, { fresh = false } = {}) => {
  if (app && appMode === mode && !fresh) return;
  if (app) await app.stop();
  app = null;
  await start(mode);
};

const ready = () => app.client.execute(() => D.ide.promptType === 1 && D.ide.canRunOutputCommand());

// What a command can leave open: windows, the quick command palette, About,
// the protocol log, full screen, an edited input line.
const leftOpen = () => app.client.execute(() => {
  const se = D.ide.wins[0];
  const lines = se.me.getModel().getLinesContent();
  return [
    Object.keys(D.ide.wins).some((k) => +k) && 'windows',
    [...document.querySelectorAll('.quick-input-widget')].some((e) => e.offsetParent) && 'quick input',
    D.abtw && 'About',
    (D.logw || D.ide.gl.root.getComponentsByName('log').length) && 'protocol log',
    (document.fullscreenElement || document.webkitFullscreenElement) && 'full screen',
    (Object.keys(se.dirty).length || !/^\s*$/.test(lines[lines.length - 1])) && 'input line',
  ].filter(Boolean);
});

test.after.always(async () => { if (app) await app.stop(); });
test.afterEach.always(async () => {
  if (!app) return;
  // Reused only when it is ready and nothing was left open, or a row that
  // failed would fail the rows after it too.
  const clean = await ready().catch(() => false)
    && !(await leftOpen().catch(() => ['unknown'])).length;
  if (!clean) await use(appMode, { fresh: true });
});

test.serial('every command is swept or excluded', async (t) => {
  await use('docked');
  const commands = await app.client.execute(() => Object.keys(D.commands));
  t.deepEqual([...commands].sort(), [...SWEPT, ...Object.keys(EXCLUDED)].sort());
});

// Closes what the command opened and restores the preferences it changed.
const dismiss = (command) => app.client.execute((cmd) => {
  const se = D.ide.wins[0];
  se.me.trigger('sweep', 'closeFindWidget');
  [...document.querySelectorAll('.quick-input-widget input')].forEach((e) => e.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true,
  })));
  if (document.fullscreenElement || document.webkitFullscreenElement) D.commands.FUL();
  se.undoChanges();
  se.setDecorations();
  if (cmd === 'PAT') D.send('PauseAllThreads', { pause: 0 });
  if (cmd === 'GST') D.ide.hideGettingStarted();
  if (cmd === 'APC') D.commands.APC();
  if (D.abtw) D.abtw.close();
  else if (window.I && I.abt && !I.abt.hidden) I.abt_close.click();
  if (D.logw) D.logw.close();
  else if (D.ide.gl.root.getComponentsByName('log').length) D.commands.LOG();
  if (cmd === 'PRF' && D.ensureHelper) D.ensureHelper('prf').then((helper) => helper.win.hide());
  else if (window.I && I.prf_dlg && !I.prf_dlg.hidden) I.prf_dlg_cancel.click();
  if (Object.keys(D.ide.wins).some((k) => +k)) D.send('CloseAllWindows', {});
  Object.entries(window.sweepPrefs).forEach(([k, v]) => {
    if (JSON.stringify(D.prf[k]()) !== v) D.prf[k](JSON.parse(v));
  });
}, command);

// The Session is at a ready prompt, executes 2+2 and returns to it.
const answers = async (command, when) => {
  const c = app.client;
  await c.waitUntil(ready, { timeout: 10000, timeoutMsg: `the Session was not ready ${when} ${command}` });
  const before = await c.execute(() => {
    D.ide.exec(['      2+2'], 0);
    return D.ide.wins[0].me.getModel().getLineCount();
  });
  await c.waitUntil(
    () => c.execute((n) => D.ide.wins[0].me.getModel().getLinesContent().slice(n).includes('4'), before),
    { timeout: 10000, timeoutMsg: `2+2 gave no result ${when} ${command}` },
  );
  await c.waitUntil(ready, { timeout: 10000, timeoutMsg: `the Session stayed busy after 2+2 ${when} ${command}` });
};

const dialogsAnswered = (command) => app.client.waitUntil(
  () => app.client.execute(() => !window.sweepUnanswered),
  { timeout: 10000, timeoutMsg: `a dialog of ${command} got no answer` },
);

// Checks the Session twice, since a command can hold it only while what it
// opened stays open: with that still open, and after closing it.
const sweep = async (t, command, mode) => {
  await use(mode);
  const c = app.client;
  await c.waitUntil(ready, { timeout: 10000, timeoutMsg: `the Session was not ready before ${command}` });
  t.deepEqual(await leftOpen(), [], `open before ${command}`);
  const thrown = await c.execute((cmd) => {
    try {
      D.commands[cmd](D.ide.wins[0].me);
      return '';
    } catch (e) {
      return e.message;
    }
  }, command);
  if (thrown) t.log(`${command} threw: ${thrown}`);
  if (command === 'NWI') {
    await c.waitUntil(
      () => c.execute(() => Object.keys(D.ide.wins).some((k) => +k > 0)),
      { timeout: 10000, timeoutMsg: 'New item did not open an editor' },
    );
  }
  // A dialog opens at once, or when the interpreter replies to what the command
  // sent, which it does before it runs the line of answers.
  await dialogsAnswered(command);
  await answers(command, 'while open after');
  await dialogsAnswered(command);
  await dismiss(command);
  await c.waitUntil(async () => !(await leftOpen()).length, { timeout: 10000 }).catch(async () => {
    throw new Error(`still open after closing what ${command} opened: ${await leftOpen()}`);
  });
  await answers(command, 'after closing what was opened by');
  t.pass();
};

Object.keys(MODES).forEach((mode) => {
  const docked = mode === 'docked';
  SWEPT.forEach((command) => {
    const reason = TAURI_ONLY[command] || (!docked && 'floating windows');
    const declare = reason ? tauriOnly(test.serial, reason) : test.serial;
    declare(`${command} leaves the Session ready${docked ? '' : ` (${mode})`}`, sweep, command, mode);
  });
});

// Link folder runs ⎕SE.Link.Create as a silent execute, which would hold the
// Session if Link waited for an answer. The folder picker answers with dir.
const link = async (dir) => {
  const c = app.client;
  await c.waitUntil(ready, { timeout: 10000, timeoutMsg: 'the Session was not ready before Link folder' });
  await c.execute((d) => {
    document.querySelectorAll('#toast-container .toast').forEach((e) => e.remove());
    D.el.dialog.showOpenDialog = () => new Promise((resolve) => {
      setTimeout(() => resolve({ canceled: false, filePaths: [d] }), 300);
    });
    D.commands.LNK();
  }, dir);
  let toast;
  await c.waitUntil(async () => {
    toast = await c.execute(() => {
      const e = document.querySelector('#toast-container .toast');
      return e && { kind: e.className, text: e.textContent };
    });
    return toast;
  }, { timeout: 20000, timeoutMsg: 'Link folder showed no result' });
  await answers('LNK', 'after');
  return toast;
};

const folder = (files = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-link-'));
  Object.entries(files).forEach(([name, text]) => fs.writeFileSync(path.join(dir, name), text));
  return dir;
};

const linkTest = tauriOnly(test.serial, 'native file dialog');

linkTest('Link folder with an empty folder leaves the Session ready', async (t) => {
  await use('docked', { fresh: true });
  const dir = folder();
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }));
  const toast = await link(dir);
  t.regex(toast.kind, /toast-info/, toast.text);
});

linkTest('Link folder with a function in it defines the function and leaves the Session ready', async (t) => {
  await use('docked', { fresh: true });
  const dir = folder({ 'sweepLinked.aplf': 'sweepLinked←{⍵+1}\n' });
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }));
  const toast = await link(dir);
  t.regex(toast.kind, /toast-info/, toast.text);
  const c = app.client;
  const before = await c.execute(() => {
    D.ide.exec(['      sweepLinked 41'], 0);
    return D.ide.wins[0].me.getModel().getLineCount();
  });
  await c.waitUntil(
    () => c.execute((n) => D.ide.wins[0].me.getModel().getLinesContent().slice(n).includes('42'), before),
    { timeout: 10000, timeoutMsg: 'sweepLinked 41 did not give 42' },
  );
});

linkTest('Link folder with a folder already linked leaves the Session ready', async (t) => {
  await use('docked', { fresh: true });
  const dir = folder({ 'sweepLinked.aplf': 'sweepLinked←{⍵+1}\n' });
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }));
  t.regex((await link(dir)).kind, /toast-info/);
  const again = await link(dir);
  t.regex(again.kind, /toast-error/, again.text);
});

linkTest('Link folder into a workspace that defines the same name differently leaves the Session ready', async (t) => {
  await use('docked', { fresh: true });
  const dir = folder({ 'sweepLinked.aplf': 'sweepLinked←{⍵+1}\n' });
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }));
  await app.client.execute(() => D.ide.exec(['      sweepLinked←{⍵+2}'], 0));
  const toast = await link(dir);
  t.regex(toast.kind, /toast-error/, toast.text);
});

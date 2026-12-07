const test = require('ava');
const { TauriApplication } = require('./_tauri');
const { tauriOnly } = require('./_target');

// Runs each command in D.commands from a ready Session prompt, as the Session's
// keyboard does, dismisses what it opened, and checks that the Session still
// executes a line: no command may leave it blocked.

// Commands that cannot run unattended, with the reason.
const EXCLUDED = {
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

// The integration port and the protocol log window exist in Tauride only.
const TAURI_ONLY = {
  AGO: 'integration port',
  AGC: 'integration port',
  AGN: 'integration port',
  AGR: 'integration port',
  AGF: 'integration port',
  AGK: 'integration port',
  LOG: 'native windows',
};

const SWEPT = [
  ...`TB BT CT CP PT SA CVH RDO UND PRF ABT CAM CAW NWI DK QCP ASW LBR TTB SBR SSW WI SI FUL
  EXP LL RL LOG TIP SC RP PV NX TGC AO DO DBG WSE POE AGO AGC AGN AGR AGF AGK PAT UAT ZM ZMI
  ZMO ZMR RLB DMN DMP IT ITL ITF ITR ITA ITRES ITPL ITPF ITPR ITPA BXQ BXH RWQ RWH CBP EMI MA
  AC VAL indentOrComplete indentMoreOrAutocomplete STL TVO TVB JBK QT ER EP UC DC RC LC US DS
  RS LS UL DL HO IN II DI DP DB RD TG OP MV FD BK RT RA ED TC NB NS ST EN IF HK FX LN MC MR JP
  D1 D2 D3 D4 D5 U1 U2 U3 U4 U5 Lc Rc LW RW Lw Rw Uc Dc Ll Rl Ul Dl Us Ds DD DH BH BP AB HT TH
  RM CB PR SR IS TL UA GL CH PU PA RZ OF FS FA TT FT PL TO MO S1 S2 OS IG`.split(/\s+/),
  ...Array.from({ length: 48 }, (_, i) => `PF${i + 1}`),
];

let app;

// Dialogs answer as a person would, a moment later: a name, the first choice,
// OK. They stay stubbed for the life of the page.
const stubDialogs = () => app.client.execute(() => {
  const later = (f) => setTimeout(f, 300);
  D.util.stringDialog = (x, f) => later(() => f('sweepItem'));
  D.util.taskDialog = (x, f) => later(() => f(100));
  D.util.queueDialog = (x, f) => later(() => f(100));
  D.util.optionsDialog = (x, f) => later(() => f(-1));
  $.alert = (m, t, f) => later(() => f && f());
  $.err = (m, t, f) => later(() => (typeof t === 'function' ? t() : f && f()));
  $.confirm = (m, t, f) => later(() => f && f(0));
  window.alert = () => {};
  window.confirm = () => false;
  // PT pastes the OS clipboard into the input line, which ER, TC and IT would execute.
  navigator.clipboard.writeText('⍝ pasted by the command sweep').catch(() => {});
  window.sweepPrefs = Object.fromEntries(Object.keys(D.prf)
    .filter((k) => typeof D.prf[k] === 'function').map((k) => [k, JSON.stringify(D.prf[k]())]));
});

const start = async () => {
  app = new TauriApplication({ src: 'se', interpreter: true });
  await app.start();
  await stubDialogs();
};

const ready = () => app.client.execute(() => D.ide.promptType === 1 && D.ide.canRunOutputCommand());

// What a command can leave open: windows, the quick command palette, About,
// the protocol log, an edited input line.
const leftOpen = () => app.client.execute(() => {
  const se = D.ide.wins[0];
  const lines = se.me.getModel().getLinesContent();
  return [
    Object.keys(D.ide.wins).some((k) => +k) && 'windows',
    [...document.querySelectorAll('.quick-input-widget')].some((e) => e.offsetParent) && 'quick input',
    D.abtw && 'About', D.logw && 'protocol log',
    (Object.keys(se.dirty).length || !/^\s*$/.test(lines[lines.length - 1])) && 'input line',
  ].filter(Boolean);
});

test.before(start);
test.after.always(async () => { if (app) await app.stop(); });
// A command that broke the Session would fail every later one, so the next
// one gets a new app.
test.afterEach.always(async () => {
  if (await ready().catch(() => false)) return;
  await app.stop();
  await start();
});

test.serial('every command is swept or excluded', async (t) => {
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
  if (D.abtw) D.abtw.close();
  else if (window.I && I.abt && !I.abt.hidden) I.abt_close.click();
  if (D.logw) D.logw.close();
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

// Checks the Session twice, since a command can hold it only while what it
// opened stays open: with that still open, and after closing it.
const sweep = async (t, command) => {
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
      () => c.execute(() => Object.values(D.ide.wins).some((w) => w.name === 'sweepItem')),
      { timeout: 10000, timeoutMsg: 'New item did not open an editor' },
    );
  }
  // Long enough for a stubbed dialog's answer and what it starts.
  await new Promise((resolve) => { setTimeout(resolve, 600); });
  await answers(command, 'while open after');
  await dismiss(command);
  await c.waitUntil(async () => !(await leftOpen()).length, { timeout: 10000 }).catch(async () => {
    throw new Error(`still open after closing what ${command} opened: ${await leftOpen()}`);
  });
  await answers(command, 'after closing what was opened by');
  t.pass();
};

// Commands that leave the Session busy, with the issue.
const FAILING = { TC: 271, IT: 271 };

SWEPT.forEach((command) => {
  let declare = FAILING[command] ? test.serial.failing : test.serial;
  if (TAURI_ONLY[command]) declare = tauriOnly(declare, TAURI_ONLY[command]);
  declare(`${command} leaves the Session ready`, sweep, command);
});

const test = require('ava');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Key } = require('webdriverio');
const processes = require('./_processes');
const { TauriApplication, resolveDyalog } = require('./_tauri');
const { focusObservable } = require('./_layout_driver');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'process control');

// The process-group probe spawns /bin/sh and relies on POSIX process groups.
const posixTest = process.platform === 'win32' ? test.skip : tauriOnly(test, 'process control');
const macTest = process.platform === 'darwin' ? tauriOnly(test, 'process control') : test.skip;
// Quit is a physical Cmd-Q or Ctrl-Q, so the window must hold the OS focus.
const quitTest = process.platform === 'darwin'
  || (process.platform === 'linux' && focusObservable()) ? tauriOnly(test, 'process control') : test.skip;
const quitChord = [process.platform === 'darwin' ? Key.Command : Key.Control, 'q'];
// The wrapper test needs a launcher that runs the interpreter as its child,
// as mapl does; RIDE_TEST_DYALOG may name the interpreter itself.
const launched = (() => {
  try {
    const head = Buffer.alloc(2);
    const fd = fs.openSync(resolveDyalog(), 'r');
    try { fs.readSync(fd, head, 0, 2, 0); } finally { fs.closeSync(fd); }
    return head.toString() === '#!';
  } catch (_) { return false; }
})();
const wrapperTest = launched ? quitTest : test.skip;
// Closing a Session ends what it spawned through process groups, which
// Windows does not have.
const launcherTest = launched && process.platform !== 'win32' ? tauriOnly(test, 'process control') : test.skip;
const wait = (c, predicate, ...args) => c.waitUntil(
  () => c.execute(predicate, ...args),
  { timeout: 10000 },
);

async function ready(c) {
  await wait(c, () => D.ide && D.ide.connected && D.ide.promptReceived && D.ide.promptType === 1
    && !D.ide.inputOperation && D.ide.quiescent());
}

async function track(t) {
  const c = t.context.app.client;
  const pid = await c.execute(() => {
    if (!D.spawned) throw new Error('Lifecycle test requires a locally spawned interpreter');
    return Number(D.remoteIdentification.pid);
  });
  const owned = await processes.track(pid);
  t.false(t.context.owned.some((p) => p.pid === pid), 'each Session owns a distinct interpreter');
  t.context.owned.push(owned);
  return { label: await c.getWindowHandle(), owned };
}

async function sibling(t) {
  const c = t.context.app.client;
  const id = await c.execute(() => D.wm.newSession({ RIDE_SPAWN: D.lastSpawnedExe }));
  await c.switchToWindow(`w${id}`);
  await ready(c);
  return track(t);
}

async function survivor(t, session, marker) {
  const c = t.context.app.client;
  await c.switchToWindow(session.label);
  t.true(await processes.alive(session.owned), 'surviving Session interpreter is still running');
  await c.execute((tag) => D.ide.exec([`⎕←'${tag}=',⍕2+2`], 0), marker);
  await wait(c, (tag) => D.ide.wins[0].me.getValue().includes(`${tag}=4`), marker);
  await ready(c);
}

async function close(t, observer, target, command = false) {
  const c = t.context.app.client;
  await c.switchToWindow(observer.label);
  if (command) {
    await c.execute(async (label) => {
      const win = await window.__TAURI__.webviewWindow.WebviewWindow.getByLabel(label);
      await win.setFocus();
    }, target.label);
    await c.execute((label, chord) => window.__TAURI_INTERNALS__.invoke(
      'ui_test_keys',
      { keys: chord, targetLabel: label },
    ), target.label, [Key.Command, 'w']);
  } else {
    // Native close() uses the same CloseRequested path as the title bar close button.
    await c.execute(async (label) => {
      const win = await window.__TAURI__.webviewWindow.WebviewWindow.getByLabel(label);
      await win.close();
    }, target.label);
  }
  await c.waitUntil(
    async () => !(await c.getWindowHandles()).includes(target.label),
    { timeout: 10000, timeoutMsg: `Session ${target.label} did not close` },
  );
  await processes.waitForExit(target.owned);
  t.pass(`interpreter ${target.owned.pid} exited before harness teardown`);
}

test.beforeEach(async (t) => {
  t.context.owned = [];
  t.context.app = new TauriApplication({ src: 'se', interpreter: true });
  await t.context.app.start();
});

test.afterEach.always(async (t) => {
  try {
    if (t.context.app) await t.context.app.stop();
  } finally {
    await Promise.all(t.context.owned.map(processes.cleanup));
  }
});

tauriTest('repeated native Session closes reap their interpreters and preserve the sibling', async (t) => {
  const first = await track(t);
  const keeper = await sibling(t);
  await close(t, keeper, first);
  await survivor(t, keeper, '#lifecycle131a');
  for (let i = 0; i < 3; i += 1) {
    const fresh = await sibling(t);
    await close(t, keeper, fresh);
    await survivor(t, keeper, `#lifecycle131b${i}`);
  }
});

macTest('Cmd-W reaps only the focused local Session interpreter', async (t) => {
  const first = await track(t);
  const keeper = await sibling(t);
  const c = t.context.app.client;
  await c.switchToWindow(first.label);
  await c.execute(() => D.ide.wins[0].focus());
  await close(t, keeper, first, true);
  await survivor(t, keeper, '#lifecycle131cmd');
});

macTest('Mac Cmd-Q reaps multiple local interpreters including a busy Session', async (t) => {
  await track(t);
  await sibling(t);
  await sibling(t);
  const { app } = t.context;
  const c = app.client;
  await wait(c, async () => {
    const win = window.__TAURI__.webviewWindow.getCurrentWebviewWindow();
    await win.setFocus();
    D.ide.wins[0].focus();
    return (await window.__TAURI_INTERNALS__.invoke('ui_test_window_state', { label: win.label })).focused;
  });
  await c.execute(() => D.ide.exec(["⎕←'#busy131' ⋄ ⎕DL 30"], 0));
  await wait(c, () => D.ide.wins[0].me.getValue().includes('#busy131') && D.ide.promptType === 0);
  try {
    await c.execute((chord) => window.__TAURI_INTERNALS__.invoke('ui_test_keys', { keys: chord }), [Key.Command, 'q']);
  } catch (_) { /* App quit can end the RPC; bounded exit checks below must still pass. */ }
  await Promise.all(t.context.owned.map((p) => processes.waitForExit(p, 15000)));
  await c.waitUntil(() => !app.isRunning(), { timeout: 15000, timeoutMsg: 'Tauride did not exit after Quit' });
  t.is(app.child.exitCode, 0, 'Cmd-Q exits Tauride successfully');
  t.is(app.child.signalCode, null, 'Cmd-Q does not terminate Tauride by a signal');
  t.pass('app and all recorded interpreters exited before harness teardown');
});

wrapperTest('an interpreter whose wrapper was killed is reaped when Tauride quits', async (t) => {
  const session = await track(t);
  const { app } = t.context;
  const c = app.client;
  const wrapper = Number(execFileSync('ps', ['-p', String(session.owned.pid), '-o', 'ppid=']).toString().trim());
  // A launcher that ends in `exec` leaves Tauride as the interpreter's parent;
  // there is no wrapper to kill, and the signal would go to Tauride.
  if (wrapper <= 1 || wrapper === app.child.pid) {
    t.fail(`the interpreter's parent is ${wrapper === app.child.pid ? 'Tauride' : `pid ${wrapper}`}, `
      + `not a launcher; ${resolveDyalog()} must run the interpreter as its child without exec`);
    return;
  }
  const wrapperProcess = await processes.track(wrapper);
  process.kill(wrapper, 'SIGTERM');
  await processes.waitForExit(wrapperProcess, 5000);
  t.true(await processes.alive(session.owned), 'the interpreter outlives its wrapper, as Dyalog ignores SIGTERM');
  await c.waitUntil(
    () => /\[ui-test-dialog\] .*Interpreter received SIGTERM/.test(app.output),
    { timeout: 10000, timeoutMsg: 'the ended wrapper is not reported' },
  );
  await c.execute((chord) => window.__TAURI_INTERNALS__.invoke('ui_test_keys', { keys: chord }), [Key.Enter]);
  await wait(c, async () => {
    const win = window.__TAURI__.webviewWindow.getCurrentWebviewWindow();
    await win.setFocus();
    return (await window.__TAURI_INTERNALS__.invoke('ui_test_window_state', { label: win.label })).focused;
  });
  try {
    await c.execute((chord) => window.__TAURI_INTERNALS__.invoke('ui_test_keys', { keys: chord }), quitChord);
  } catch (_) { /* App quit can end the RPC; bounded exit checks below must still pass. */ }
  await processes.waitForExit(session.owned, 15000);
  await c.waitUntil(() => !app.isRunning(), { timeout: 15000, timeoutMsg: 'Tauride did not exit after Quit' });
  t.is(app.child.exitCode, 0, 'Quit exits Tauride successfully');
});

launcherTest('closing a Session whose launcher was killed reaps its interpreter and preserves the sibling', async (t) => {
  const first = await track(t);
  const keeper = await sibling(t);
  const { app } = t.context;
  const c = app.client;
  const wrapper = Number(execFileSync('ps', ['-p', String(first.owned.pid), '-o', 'ppid=']).toString().trim());
  if (wrapper <= 1 || wrapper === app.child.pid) {
    t.fail(`the interpreter's parent is pid ${wrapper}, not a launcher`);
    return;
  }
  const wrapperProcess = await processes.track(wrapper);
  process.kill(wrapper, 'SIGTERM');
  await processes.waitForExit(wrapperProcess, 5000);
  t.true(await processes.alive(first.owned), 'the interpreter outlives its wrapper, as Dyalog ignores SIGTERM');
  await c.waitUntil(
    () => /\[ui-test-dialog\] .*Interpreter received SIGTERM/.test(app.output),
    { timeout: 10000, timeoutMsg: 'the ended wrapper is not reported' },
  );
  await c.switchToWindow(first.label);
  // macOS has no direct answer to a native box for tests; Enter dismisses it.
  if (process.platform === 'darwin') {
    await c.execute((chord) => window.__TAURI_INTERNALS__.invoke('ui_test_keys', { keys: chord }), [Key.Enter]);
  } else {
    await c.execute(() => window.__TAURI_INTERNALS__.invoke('ui_test_answer_message', { response: 0 }));
  }
  await close(t, keeper, first);
  await survivor(t, keeper, '#lifecycle259');
});

posixTest('killing a detached spawn ends its whole process group', async (t) => {
  const c = t.context.app.client;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tauride group '));
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pidFile = path.join(dir, 'member');
  // The member ignores SIGTERM, as a Dyalog serving RIDE does.
  const script = `sh -c 'trap "" TERM; echo $$ > "${pidFile}"; while :; do sleep 1; done' & wait`;
  await c.execute((s) => {
    window.groupProbe = nodeRequire('child_process').spawn('/bin/sh', ['-c', s], { detached: true, stdio: ['ignore', 'ignore', 'ignore'] });
  }, script);
  await c.waitUntil(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim() !== '', { timeout: 5000 });
  const member = await processes.track(Number(fs.readFileSync(pidFile, 'utf8').trim()));
  t.context.owned.push(member);
  await c.execute(() => window.groupProbe.kill('SIGKILL'));
  await processes.waitForExit(member, 5000);
  t.pass('the member that ignores SIGTERM ended with its leader');
});

tauriTest('closing a busy local Session reaps its interpreter and preserves the sibling', async (t) => {
  const first = await track(t);
  const keeper = await sibling(t);
  const c = t.context.app.client;
  await c.switchToWindow(first.label);
  await c.execute(() => D.ide.exec(["⎕←'#busyclose131' ⋄ ⎕DL 30"], 0));
  await wait(c, () => D.ide.wins[0].me.getValue().includes('#busyclose131') && D.ide.promptType === 0);
  await close(t, keeper, first);
  await survivor(t, keeper, '#lifecycle131busy');
});

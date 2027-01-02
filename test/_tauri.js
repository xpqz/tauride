const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { StringDecoder } = require('node:string_decoder');
const processes = require('./_processes');
const { DesktopLock } = require('./_desktop_lock');
const { target: testTarget } = require('./_target');
const { freePort } = require('../tools/free-port');

const root = path.resolve(__dirname, '..');
const delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const active = new Set();

function resolveDyalog(env = process.env) {
  const name = env.RIDE_TEST_DYALOG || 'dyalog';
  const candidates = path.isAbsolute(name) || name.includes(path.sep)
    ? [path.resolve(root, name)]
    : (env.PATH || '').split(path.delimiter).flatMap((dir) => (process.platform === 'win32' ? [path.join(dir, name), path.join(dir, `${name}.exe`)] : [path.join(dir, name)]));
  const executable = candidates.find((candidate) => {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return fs.statSync(candidate).isFile();
    } catch (_) { return false; }
  });
  if (!executable) throw new Error(`Dyalog executable not found: ${name}; set RIDE_TEST_DYALOG`);
  return executable;
}

function binaryPath(env = process.env) {
  if (env.RIDE_TEST_BINARY) return path.resolve(root, env.RIDE_TEST_BINARY);
  const target = env.CARGO_TARGET_DIR
    ? path.resolve(root, env.CARGO_TARGET_DIR) : path.join(root, 'src-tauri', 'target', 'ui-tests');
  return path.join(target, 'debug', process.platform === 'win32' ? 'tauride.exe' : 'tauride');
}

// RIDE_TEST_BINARY_ARGS (a JSON array of strings) lets a test substitute an interpreter
// and script for the app binary, which works where a shebang script cannot be executed.
function binaryArgs(env = process.env) {
  if (!env.RIDE_TEST_BINARY_ARGS) return [];
  const args = JSON.parse(env.RIDE_TEST_BINARY_ARGS);
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) {
    throw new Error('RIDE_TEST_BINARY_ARGS must be a JSON array of strings');
  }
  return args;
}

// The app output kept for diagnostics; debug logging needs more room.
const OUTPUT_LIMIT = process.env.RIDE_TAURI_DEBUG ? 4000000 : 24000;

// The file in which the ui-tests build records what it spawned:
// {"pids": [...], "groups": [...]}, the groups being process groups it created.
function spawnedRecord(userData) { return path.join(userData, 'spawned.json'); }

function isolatedEnv(userData, port, options = {}, inherited = process.env) {
  const env = Object.fromEntries(Object.entries(inherited).filter(([key]) => !key.startsWith('RIDE_')));
  Object.assign(env, {
    XDG_CONFIG_HOME: userData,
    APPDATA: userData,
    ENABLE_CEF: inherited.ENABLE_CEF === undefined ? '0' : inherited.ENABLE_CEF,
    LOG_FILE: path.join(userData, 'dyalog*.dlf'),
    // The tracer tests suspend with ⎕STOP and expect a tracer window, which
    // the interpreter opens only with TRACE_ON_ERROR set. The environment
    // overrides the user's dyalog.dcfg, which may not set it.
    TRACE_ON_ERROR: '1',
    TAURI_WEBDRIVER_PORT: String(port),
    TAURI_UI_TEST_STDIN: '1',
    TAURI_UI_TEST_SPAWNED: spawnedRecord(userData),
  });
  if (options.interpreter || options.RIDE_SPAWN) env.RIDE_SPAWN = resolveDyalog(inherited);
  // RIDE_TAURI_DEBUG in the runner's environment reaches every app the suite starts.
  if (inherited.RIDE_TAURI_DEBUG) env.RIDE_TAURI_DEBUG = inherited.RIDE_TAURI_DEBUG;
  ['RIDE_CONNECT', 'RIDE_LISTEN', 'RIDE_CONNECT_TIMEOUT']
    .filter((key) => options[key] !== undefined)
    .forEach((key) => { env[key] = String(options[key]); });
  return env;
}

// The pids in a spawned record, with every member of its recorded groups.
async function recordedPids(file, run = promisify(execFile)) {
  let record;
  try { record = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const pids = new Set(record.pids || []);
  const groups = new Set(record.groups || []);
  if (groups.size && process.platform !== 'win32') {
    const { stdout } = await run('ps', ['-A', '-o', 'pid=', '-o', 'pgid=']);
    for (const line of stdout.split('\n')) {
      const [pid, pgid] = line.trim().split(/\s+/).map(Number);
      if (groups.has(pgid)) pids.add(pid);
    }
  }
  return [...pids].filter((pid) => Number.isSafeInteger(pid) && pid > 1 && pid !== process.pid);
}

async function waitForStatus(port, child, timeout = 30000, checkFailure = () => {}) {
  const deadline = Date.now() + timeout;
  let lastStatus = 'no status response';
  while (Date.now() < deadline) {
    checkFailure();
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Tauride exited before WebDriver became ready');
    try {
      const response = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(1000) });
      const body = await response.text();
      lastStatus = `HTTP ${response.status}: ${body.slice(0, 500)}`;
      if (response.ok && JSON.parse(body).value.ready) { checkFailure(); return; }
    } catch (error) {
      const cause = error.cause || error;
      lastStatus = `${error.message}${cause.code ? ` (${cause.code})` : ''}`;
    }
    checkFailure();
    await delay(100);
  }
  checkFailure();
  throw new Error(`Tauride WebDriver did not become ready on port ${port}; build with --features ui-tests; last status: ${lastStatus}`);
}

async function sampleNativeProcess(
  child,
  directory,
  { platform = process.platform, run = promisify(execFile) } = {},
) {
  if (platform !== 'darwin') return { status: 'skipped', reason: 'native sampling requires macOS' };
  if (!child || !Number.isSafeInteger(child.pid) || child.pid <= 1 || child.pid === process.pid
    || child.exitCode !== null || child.signalCode !== null) {
    return { status: 'skipped', reason: 'owned app process is not running' };
  }
  const file = path.join(directory, 'native-sample.txt');
  let result;
  try {
    await run(
      '/usr/bin/sample',
      [String(child.pid), '1', '1', '-file', file],
      { timeout: 4000, maxBuffer: 131072, encoding: 'utf8' },
    );
    result = { status: 'captured', file: path.basename(file) };
  } catch (error) {
    result = { status: 'failed', error: String(error.message).slice(0, 2000) };
  }
  if (fs.existsSync(file)) {
    const fd = fs.openSync(file, 'r');
    const text = Buffer.alloc(131072);
    let length;
    try { length = fs.readSync(fd, text, 0, text.length, 0); } finally { fs.closeSync(fd); }
    fs.writeFileSync(file, text.subarray(0, length));
    result.file = path.basename(file);
  }
  return result;
}

function frontendSnapshot() {
  const visible = (element) => !!element && !element.hidden && getComputedStyle(element).display !== 'none'
    && getComputedStyle(element).visibility !== 'hidden' && !!element.getClientRects().length;
  const ide = window.D && window.D.ide;
  const session = ide && ide.wins && ide.wins[0];
  const model = session && session.me && typeof session.me.getModel === 'function' && session.me.getModel();
  const layout = session && session.me && typeof session.me.getLayoutInfo === 'function' && session.me.getLayoutInfo();
  return {
    documentReady: document.readyState,
    timeOrigin: performance.timeOrigin,
    ride: !!window.__RIDE__,
    windowManager: !!(window.D && window.D.wm),
    splashVisible: visible(document.getElementById('splash')),
    connectionVisible: visible(document.getElementById('cn')),
    visibleDialogs: [...document.querySelectorAll('.dlg')].filter(visible).slice(0, 20).map((element) => element.id || null),
    activeTabs: document.querySelectorAll('#ide .lm_tab.lm_active').length,
    session: session ? {
      promptType: session.promptType,
      model: !!model,
      connected: !!ide.connected,
      dead: !!ide.dead,
      layout: layout && { width: layout.width, height: layout.height },
    } : null,
  };
}

// The WebDriver plugin's execute stores a script's result on the page's
// window and polls for it there. A new webview starts on about:blank and then
// navigates to its page, so a script run before that navigation never
// returns. Scripts run only once the webview has a URL other than
// about:blank.
async function waitForDocument(client, timeout = 10000) {
  await client.waitUntil(async () => !['', 'about:blank'].includes(await client.getUrl()), {
    timeout, interval: 25, timeoutMsg: 'Webview did not leave about:blank',
  });
}

async function directEval(port, script, scriptTimeoutMs, requestTimeoutMs) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('No owned driver port');
  const response = await fetch(`http://127.0.0.1:${port}/wdio/eval`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(requestTimeoutMs),
    body: JSON.stringify({ script, window_label: 'main', timeout_ms: scriptTimeoutMs }),
  });
  const text = await response.text();
  if (text.length > 16384) throw new Error('DirectEval response exceeded 16 KiB');
  const result = JSON.parse(text);
  if (!response.ok || result.error) throw new Error(`DirectEval HTTP ${response.status}: ${String(result.error || 'no snapshot').slice(0, 1000)}`);
  return result.value;
}

// The probe also lists the execute results still on the page's window: one
// that is settled was never collected by the plugin's polling, and none at all
// means the script never ran in this document or never settled.
function snapshotScript() {
  return `const done = arguments[arguments.length - 1];
    const wdioResults = Object.keys(window).filter((key) => key.startsWith('__wdio_exec_')).slice(0, 10)
      .map((key) => ({ key, settled: !!window[key] && '__wd_success' in window[key] }));
    try { done({ ok: true, value: { ...(${frontendSnapshot.toString()})(), wdioResults } }); }
    catch (error) { done({ ok: false, error: error.message || String(error) }); }`;
}

function validateStartupSnapshot(snapshot) {
  if (!snapshot || typeof snapshot.documentReady !== 'string' || typeof snapshot.ride !== 'boolean'
    || typeof snapshot.windowManager !== 'boolean' || typeof snapshot.splashVisible !== 'boolean'
    || typeof snapshot.connectionVisible !== 'boolean'
    || !Number.isSafeInteger(snapshot.activeTabs) || snapshot.activeTabs < 0
    || !(snapshot.session === null || (snapshot.session && typeof snapshot.session.promptType === 'number'
      && typeof snapshot.session.model === 'boolean'))) {
    throw new Error('Invalid startup snapshot from WebDriver');
  }
  return snapshot;
}

async function readStartupProbe(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { status: 'skipped', reason: 'no owned driver port' };
  const started = Date.now();
  try {
    const snapshot = await directEval(port, snapshotScript(), 1500, 2000);
    if (!snapshot) throw new Error('DirectEval returned no diagnostic snapshot');
    return { status: 'captured', durationMs: Date.now() - started, snapshot };
  } catch (error) {
    return { status: 'failed', durationMs: Date.now() - started, error: String(error.message).slice(0, 1000) };
  }
}

class TauriApplication {
  constructor(options = {}) {
    this.options = options;
    this.output = '';
    this.client = null;
    this.child = null;
    this.owned = [];
    this.exitTimeout = 10000;
    this.startupStartedAt = Date.now();
    this.startupStderr = '';
    this.snapshotTimeouts = [];
    this.startupStderrDecoder = new StringDecoder('utf8');
    this.nativeDialogSignal = new Promise((resolve) => { this.reportNativeDialog = resolve; });
    this.markStartupPhase('not started');
  }

  isRunning() {
    return !!this.child
      && !!this.child.pid
      && this.child.exitCode === null
      && this.child.signalCode === null;
  }

  markStartupPhase(phase) {
    this.startupPhase = phase;
    this.startupPhaseAt = Date.now();
  }

  startupState() {
    return {
      phase: this.startupPhase,
      elapsedMs: Date.now() - this.startupStartedAt,
      phaseElapsedMs: Date.now() - this.startupPhaseAt,
      pid: (this.child && this.child.pid) || null,
      running: this.isRunning(),
      exitCode: this.child && this.child.exitCode,
      signalCode: this.child && this.child.signalCode,
      nativeDialog: this.nativeDialog || null,
      lastFrontendAtMs: this.lastFrontendAtMs ?? null,
      lastFrontend: this.lastFrontend || null,
      snapshotTimeouts: this.snapshotTimeouts,
    };
  }

  observeStartupStderr(data) {
    if (this.startupPhase === 'ready' || this.nativeDialog) return;
    this.startupStderr += this.startupStderrDecoder.write(data);
    let newline;
    while ((newline = this.startupStderr.indexOf('\n')) >= 0) {
      const line = this.startupStderr.slice(0, newline);
      this.startupStderr = this.startupStderr.slice(newline + 1);
      let dialog = null;
      if (line.length <= 20000 && line.startsWith('[ui-test-dialog] ')) {
        try { dialog = JSON.parse(line.slice('[ui-test-dialog] '.length)); } catch (_) { dialog = null; }
      }
      if (dialog && typeof dialog.message === 'string') {
        this.nativeDialog = dialog;
        // A test that provokes a startup dialog names the one it expects.
        const expected = this.options.expectStartupDialog;
        if (!(expected && expected.test(dialog.message))) {
          this.nativeDialogError = new Error(`Unexpected native dialog during startup: ${dialog.message}${
            dialog.detail ? `\n${dialog.detail}` : ''}`);
          this.reportNativeDialog(this.nativeDialogError);
        }
        this.startupStderr = '';
        return;
      }
    }
    this.startupStderr = this.startupStderr.slice(-20000);
  }

  // Waits for a native dialog whose message matches `pattern` to be shown, and
  // returns its parsed description. The dialog is then accounted for, so that
  // teardown ends the app through its stdin rather than through the webview a
  // modal dialog may be blocking.
  async waitForDialog(pattern, timeout = 15000) {
    const deadline = Date.now() + timeout;
    const prefix = '[ui-test-dialog] ';
    const parse = (line) => {
      try { return JSON.parse(line.slice(prefix.length)); } catch (_) { return null; }
    };
    const poll = async () => {
      const dialog = this.output.split('\n')
        .filter((line) => line.startsWith(prefix))
        .map(parse)
        .find((d) => d && pattern.test(d.message));
      if (dialog) { this.nativeDialog = dialog; return dialog; }
      if (Date.now() > deadline) {
        throw new Error(`No native dialog matching ${pattern} was shown; output:\n${this.output.slice(-2000)}`);
      }
      await delay(50);
      return poll();
    };
    return poll();
  }

  checkStartupDialog() {
    if (this.nativeDialogError) throw this.nativeDialogError;
  }

  async startupRead(read) {
    this.checkStartupDialog();
    return Promise.race([Promise.resolve().then(read), this.nativeDialogSignal.then((error) => {
      throw error;
    })]);
  }

  async readFrontendSnapshot() {
    const snapshot = validateStartupSnapshot(
      await this.startupRead(() => this.client.execute(frontendSnapshot)),
    );
    this.lastFrontend = snapshot;
    this.lastFrontendAtMs = Date.now() - this.startupStartedAt;
    return snapshot;
  }

  // A snapshot request that times out while the app is still running is
  // retried until the deadline. Each one is probed through DirectEval,
  // recorded in the startup state and reported on stderr, so it is counted
  // rather than hidden.
  async waitForFrontend(predicate, message, timeout = 30000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      this.checkStartupDialog();
      const snapshot = await this.readFrontendSnapshot()
        .catch((error) => this.snapshotTimedOut(error, deadline));
      if (snapshot) {
        if (Date.now() < deadline && predicate(snapshot)) return;
        await delay(Math.max(0, Math.min(100, deadline - Date.now())));
      }
    }
    throw new Error(message);
  }

  // Rethrows anything but a request timeout of a running app. A timeout is
  // always recorded; it returns null, so that the caller reads again, only
  // when the deadline is still ahead once the probe is done, and rethrows
  // otherwise. A timeout at the deadline is not probed here because the
  // startup failure capture probes it.
  async snapshotTimedOut(error, deadline) {
    if (!/Request timed out/.test(error.message) || !this.isRunning()) throw error;
    const timedOut = { phase: this.startupPhase, atMs: Date.now() - this.startupStartedAt };
    this.snapshotTimeouts.push(timedOut);
    if (Date.now() < deadline) timedOut.probe = await readStartupProbe(this.driverPort);
    timedOut.retrying = Date.now() < deadline;
    const label = timedOut.retrying ? '; retrying' : ' at the deadline';
    process.stderr.write(`[ui-harness] startup snapshot request timed out${label}: ${JSON.stringify(timedOut)}\n`);
    if (!timedOut.retrying) throw error;
    return null;
  }

  sampleNativeProcess(directory) { return sampleNativeProcess(this.child, directory); }

  async captureStartupFailure(error) {
    const state = this.startupState();
    this.diagnosticDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'tauride-startup-diagnostics-'));
    state.directProbe = this.isRunning() ? await readStartupProbe(this.driverPort)
      : { status: 'skipped', reason: 'owned app process is not running' };
    try {
      state.sample = await this.sampleNativeProcess(this.diagnosticDirectory);
    } catch (failure) {
      state.sample = { status: 'failed', error: String(failure.message).slice(0, 2000) };
    }
    fs.writeFileSync(path.join(this.diagnosticDirectory, 'startup.json'), JSON.stringify(state, null, 2));
    fs.writeFileSync(path.join(this.diagnosticDirectory, 'app-output.txt'), Buffer.from(this.output).subarray(-OUTPUT_LIMIT));
    error.startupDiagnosticsDirectory = this.diagnosticDirectory;
    error.message += `\nStartup phase: ${state.phase}; elapsed=${state.elapsedMs}ms; phase elapsed=${state.phaseElapsedMs}ms; PID ${state.pid}; running=${state.running}`
      + `\nLast successful frontend snapshot: ${JSON.stringify(state.lastFrontend)}`
      + `\nFailure-only direct probe: ${JSON.stringify(state.directProbe)}`
      + `\nStartup diagnostics: ${this.diagnosticDirectory}`;
  }

  setupProfile() {
    this.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'tauride-test-'));
    const prefs = path.join(this.userData, 'Ride-4.8');
    fs.mkdirSync(prefs);
    // options.prefs is the profile's prefs.json; null starts without one, as
    // a first run does.
    const stored = this.options.prefs === undefined ? { sqp: '0' } : this.options.prefs;
    if (stored) fs.writeFileSync(path.join(prefs, 'prefs.json'), JSON.stringify(stored));
    if (this.options.winstate) fs.writeFileSync(path.join(prefs, 'winstate.json'), JSON.stringify(this.options.winstate));
    if (this.options.connections) fs.writeFileSync(path.join(prefs, 'connections.json'), JSON.stringify(this.options.connections));
  }

  // Stopping while start() has not yet spawned the app makes start() reject
  // without spawning; stop() waits until that can no longer change.
  // One startup per instance: a repeated call shares the first one's outcome.
  start() {
    if (this.starting) return this.starting;
    this.spawnSettled = new Promise((resolve) => { this.markSpawned = resolve; });
    this.starting = this.startApp().finally(() => this.markSpawned());
    return this.starting;
  }

  stoppedBeforeSpawn() {
    if (!this.stopRequested) return false;
    TauriApplication.desktopLock.release(this);
    return true;
  }

  async startApp() {
    await TauriApplication.desktopLock.acquire(this);
    if (this.stoppedBeforeSpawn()) throw new Error('The app was stopped before it started');
    this.startupStartedAt = Date.now();
    this.markStartupPhase('profile setup');
    // Nothing is running yet, so a failure here frees the lock at once.
    try { this.setupProfile(); } catch (error) {
      if (this.userData) fs.rmSync(this.userData, { recursive: true, force: true });
      TauriApplication.desktopLock.release(this);
      throw error;
    }
    active.add(this);
    try {
      this.markStartupPhase('spawn app');
      const port = await freePort();
      if (this.stoppedBeforeSpawn()) throw new Error('The app was stopped before it started');
      this.driverPort = port;
      this.child = spawn(binaryPath(), binaryArgs(), {
        cwd: root,
        env: isolatedEnv(this.userData, port, this.options),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.markSpawned();
      const spawnedAt = Date.now();
      this.child.once('exit', (code, signal) => {
        // The harness ends the app through its page or its stdin first, so a
        // signal it did not send is the app crashing.
        if (!signal || this.signalSent) return;
        const report = {
          test: this.testTitle || null,
          signal,
          lifeMs: Date.now() - spawnedAt,
          stopRequested: !!this.stopRequested,
          sinceQuitMs: this.quitAskedAt ? Date.now() - this.quitAskedAt : null,
        };
        const line = `[ui-test-crash] ${JSON.stringify(report)}\n`;
        process.stderr.write(line);
        const log = process.env.RIDE_TEST_CRASH_LOG;
        if (log) fs.appendFileSync(log, line);
      });
      let spawnError;
      this.child.once('error', (error) => { spawnError = error; });
      for (const stream of [this.child.stdout, this.child.stderr]) {
        stream.on('data', (data) => {
          this.output = (this.output + data).slice(-OUTPUT_LIMIT);
          if (stream === this.child.stderr) this.observeStartupStderr(data);
        });
      }
      await delay(0);
      if (spawnError) throw spawnError;
      this.markStartupPhase('WebDriver status readiness');
      await waitForStatus(port, this.child, this.options.timeout, () => this.checkStartupDialog());
      // eslint-disable-next-line global-require -- webdriverio is loaded only when a session starts
      const { remote } = require('webdriverio');
      this.markStartupPhase('WebDriver session creation');
      this.client = await this.startupRead(() => remote({
        hostname: '127.0.0.1',
        port,
        path: '/',
        capabilities: { browserName: 'wry', 'wdio:tauriServiceOptions': { windowLabel: 'main' } },
        connectionRetryCount: 0,
        connectionRetryTimeout: this.options.requestTimeout || 10000,
        waitforTimeout: 10000,
        logLevel: 'silent',
      }));
      this.client.overwriteCommand('switchToWindow', async (switchToWindow, handle) => {
        const result = await switchToWindow(handle);
        await waitForDocument(this.client);
        return result;
      });
      this.markStartupPhase('document load');
      await this.startupRead(() => waitForDocument(this.client));
      this.markStartupPhase('frontend readiness');
      await this.waitForFrontend(
        (state) => state.ride && state.windowManager && state.documentReady === 'complete',
        'Tauride main webview did not load',
      );
      if (this.options.noSession) {
        // The caller drives the connection; no IDE tab is expected yet.
      } else if (this.options.src === 'cn') {
        this.markStartupPhase('connection readiness');
        await this.waitForFrontend((state) => state.connectionVisible, 'Tauride connection screen did not appear');
      } else {
        this.markStartupPhase('IDE tab readiness');
        await this.waitForFrontend((state) => state.activeTabs > 0, 'Tauride IDE tab did not appear');
        this.markStartupPhase('session prompt readiness');
        await this.waitForFrontend(
          (state) => !!state.session && state.session.promptType === 1 && state.session.model,
          'Dyalog session did not become ready for input',
        );
      }
      await this.refreshOwned();
      this.markStartupPhase('ready');
      return this;
    } catch (cause) {
      this.markSpawned(); // the stop() below must not wait for a spawn
      const originalMessage = String(cause.message || cause);
      const error = new Error(originalMessage, { cause });
      error.name = cause.name || 'Error';
      if (cause.stack) error.stack = cause.stack;
      try { await this.captureStartupFailure(error); } catch (failure) {
        error.message += `\nStartup diagnostics failed: ${String(failure.message).slice(0, 2000)}`;
      }
      try { await this.stop(); } catch (failure) {
        error.message += `\nStartup cleanup failed: ${String(failure.message).slice(0, 2000)}`;
      }
      if (this.diagnosticDirectory) {
        // The app's last output, including what it printed while stopping.
        fs.writeFileSync(path.join(this.diagnosticDirectory, 'app-output.txt'), Buffer.from(this.output).subarray(-OUTPUT_LIMIT));
      }
      error.message += `\n${this.output.slice(-24000)}`;
      error.stack += error.message.slice(originalMessage.length);
      throw error;
    }
  }

  // Records the interpreters the app has spawned, so teardown checks exactly
  // those. Already-tracked processes stay tracked after they exit; one that
  // has exited before it can be recorded is skipped. The app's record file is
  // read without the page, so a hung page still leaves its interpreters known;
  // it is read only while the app runs, so its groups are still the app's.
  async refreshOwned() {
    await this.refreshRecorded();
    await this.refreshFromPage();
  }

  async refreshRecorded() {
    if (!this.isRunning() || !this.userData) return;
    await this.track(await recordedPids(spawnedRecord(this.userData)));
  }

  async refreshFromPage() {
    if (!this.isRunning() || !this.client) return;
    await this.track(await this.client.execute(
      async () => window.__TAURI_INTERNALS__.invoke('ui_test_spawned_pids'),
    ));
  }

  async track(pids) {
    for (const pid of pids.filter((id) => !this.owned.some((owned) => owned.pid === id))) {
      try { this.owned.push(await processes.track(pid)); } catch (error) {
        if (!/exited before it could be tracked/.test(error.message)) throw error;
      }
    }
  }

  async verifyOwnedExited() {
    // Every survivor is cleaned up before one error names them all.
    const survivors = [];
    const failures = [];
    for (const owned of this.owned) {
      try { await processes.waitForExit(owned, this.exitTimeout); } catch (_) {
        survivors.push(owned.pid);
        try { await processes.cleanup(owned); } catch (failure) { failures.push(`${owned.pid}: ${failure.message}`); }
      }
    }
    if (survivors.length) {
      throw new Error(`Interpreter${survivors.length > 1 ? 's' : ''} ${survivors.join(', ')} outlived the app${failures.length ? `; ${failures.join('; ')}` : ''}`);
    }
  }

  async getWindowState() {
    return this.client.execute(async () => {
      const windows = await window.__TAURI__.webviewWindow.getAllWebviewWindows();
      return Promise.all(windows.map((w) => window.__TAURI_INTERNALS__.invoke('ui_test_window_state', { label: w.label })));
    });
  }

  async stop() {
    if (this.stopping) return this.stopping;
    this.stopRequested = true;
    const spawned = this.spawnSettled || Promise.resolve();
    this.stopping = spawned.then(() => this.cleanup()).finally(() => {
      if (!this.isRunning()) TauriApplication.desktopLock.release(this);
    });
    return this.stopping;
  }

  async cleanup() {
    // A page that does not answer within the limit is taken to be hung; the
    // app is then ended through its stdin.
    let pageHung = false;
    try { await this.refreshRecorded(); } catch (_) { /* The page may still answer. */ }
    if (this.isRunning() && this.client && !this.nativeDialog) {
      let timer;
      try {
        pageHung = await Promise.race([
          this.refreshFromPage().then(() => false),
          new Promise((resolve) => { timer = setTimeout(() => resolve(true), 3000); }),
        ]);
      } catch (_) { /* Teardown still checks what was recorded earlier. */ }
      clearTimeout(timer);
    }
    const pageUnusable = this.nativeDialog || pageHung;
    if (this.isRunning() && pageUnusable && this.child.stdin) this.child.stdin.end();
    if (this.isRunning() && this.client && !pageUnusable) {
      this.quitAskedAt = Date.now();
      // The pointer stays where a test leaves it, and the window of the next test opens under it.
      // On its maximise button, Windows shows the snap layouts, which take the next click, and on
      // the busy icon it changes the icon. The middle of the page has neither.
      try {
        await this.client.execute(async () => {
          const { invoke } = window.__TAURI_INTERNALS__;
          const middle = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
          await invoke('ui_test_move_to', middle).catch(() => {}); // a hidden window has no pointer
          await invoke('quit_all');
        });
      } catch (_) { /* Closing the webview can end the command. */ }
    }
    const wait = async (ms) => {
      const deadline = Date.now() + ms;
      while (this.isRunning() && Date.now() < deadline) await delay(50);
    };
    if (this.client) await wait(pageUnusable ? 2000 : 5000);
    if (this.isRunning() && this.child.stdin) {
      this.child.stdin.end();
      await wait(2000);
    }
    if (this.isRunning()) {
      if (process.platform === 'win32') {
        try { await promisify(execFile)('taskkill', ['/PID', String(this.child.pid), '/T', '/F']); } catch (_) { /* The app may have exited during taskkill. */ }
      } else { this.signalSent = true; this.child.kill('SIGTERM'); }
      await wait(3000);
    }
    if (this.isRunning()) { this.signalSent = true; this.child.kill('SIGKILL'); await wait(2000); }
    if (this.isRunning()) throw new Error(`Tauride test process ${this.child.pid} did not stop`);
    if (this.client) {
      try { await this.client.deleteSession(); } catch (_) { /* The app owns the server. */ }
    }
    active.delete(this);
    // An interpreter keeps its session log in the profile open until it
    // exits, and one ended with the app's job object exits after the app, so
    // the profile is removed only once they are gone. Windows may still hold a
    // closed file briefly; rmSync retries EBUSY and EPERM.
    try { await this.verifyOwnedExited(); } finally {
      if (this.userData) {
        fs.rmSync(this.userData, {
          recursive: true, force: true, maxRetries: 10, retryDelay: 100,
        });
      }
    }
  }
}

// One app at a time on this desktop, across every harness process.
TauriApplication.desktopLock = new DesktopLock();

// Under the zero-footprint target only test/_zf.js handles signals.
if (testTarget !== 'zf') {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, async () => {
      await Promise.all([...active].map((app) => app.stop()));
      process.exit(signal === 'SIGINT' ? 130 : 143);
    });
  }
}

async function readClipboard() {
  const run = promisify(execFile);
  if (process.platform === 'darwin') return (await run('pbpaste')).stdout;
  if (process.platform === 'win32') return (await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new(); [Console]::Write((Get-Clipboard -Raw))'])).stdout;
  return (await run(process.env.WAYLAND_DISPLAY ? 'wl-paste' : 'xclip', process.env.WAYLAND_DISPLAY ? ['--no-newline'] : ['-selection', 'clipboard', '-o'])).stdout;
}
TauriApplication.prototype.readClipboard = readClipboard;

let Application = TauriApplication;
if (testTarget === 'zf') {
  // eslint-disable-next-line global-require -- only the zero-footprint target loads it
  ({ ZfApplication: Application } = require('./_zf'));
  // Chrome would keep the AVA process alive after the last test.
  try {
    // eslint-disable-next-line global-require -- AVA is absent outside a test run
    require('ava').after.always(() => Application.shutdown());
  } catch (_) { /* not inside an AVA test file */ }
}

module.exports = {
  TauriApplication: Application,
  resolveDyalog,
  binaryPath,
  binaryArgs,
  isolatedEnv,
  recordedPids,
  waitForStatus,
  readClipboard,
  sampleNativeProcess,
  frontendSnapshot,
  readStartupProbe,
};

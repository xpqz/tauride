/* eslint-disable max-len */
// Headless Chrome for the zero-footprint smokes (zf-ws-smoke.js and
// zf-real-smoke.js), driven over the DevTools protocol. It needs a global
// WebSocket (Node 22 or later). CHROME=<binary> overrides the browser.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const chrome = process.env.CHROME
  || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
const WAIT_MS = 20000;

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

// Minimal DevTools protocol client over the page's WebSocket.
const connectCdp = (url) => new Promise((resolve, reject) => {
  const ws = new WebSocket(url);
  let id = 0;
  const calls = new Map();
  const listeners = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && calls.has(msg.id)) {
      const { ok, no } = calls.get(msg.id);
      calls.delete(msg.id);
      if (msg.error) no(new Error(`${msg.error.message}`)); else ok(msg.result);
    } else if (msg.method) listeners.forEach((l) => { l(msg.method, msg.params); });
  };
  ws.onerror = () => { reject(new Error('cannot connect to Chrome DevTools')); };
  ws.onopen = () => {
    resolve({
      send: (method, params = {}) => new Promise((ok, no) => {
        id += 1;
        const mine = id;
        const t = setTimeout(() => { calls.delete(mine); no(new Error(`${method} did not answer (a blocking dialog?)`)); }, WAIT_MS);
        calls.set(mine, { ok: (r) => { clearTimeout(t); ok(r); }, no: (e) => { clearTimeout(t); no(e); } });
        ws.send(JSON.stringify({ id: mine, method, params }));
      }),
      on: (l) => { listeners.push(l); },
      close: () => { ws.close(); },
    });
  };
});

// Starts Chrome on about:blank and returns the page's helpers. Uncaught
// exceptions and console.error calls are collected in `problems`; `close()`
// ends Chrome and removes its profile. `onStart(close)` is called as soon as
// Chrome is spawned, so a caller can end it while it is still starting.
const launch = async ({ onStart } = {}) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-chrome-'));
  const cp = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--no-first-run', `--user-data-dir=${profile}`,
    '--remote-debugging-port=0', '--remote-allow-origins=*', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const problems = [];
  let cdp;
  let err = '';
  cp.stderr.on('data', (x) => { err += x; });
  // Settles once, when Chrome has ended or could not be started.
  const exited = new Promise((r) => {
    cp.once('error', (e) => { err += `cannot run ${chrome}: ${e.message}\n`; r(); });
    cp.once('close', () => { r(); });
  });
  const running = () => cp.exitCode === null && cp.signalCode === null && cp.pid !== undefined;
  const close = async () => {
    if (cdp) cdp.close();
    if (running()) {
      cp.kill();
      const t = setTimeout(() => { if (running()) cp.kill('SIGKILL'); }, 5000);
      await exited;
      clearTimeout(t);
    }
    fs.rmSync(profile, {
      recursive: true, force: true, maxRetries: 10, retryDelay: 100,
    });
  };
  if (onStart) onStart(close);
  try {
    const wsUrl = await new Promise((ok, no) => {
      const t = setTimeout(() => { no(new Error(`Chrome did not announce DevTools\n${err}`)); }, WAIT_MS);
      const look = () => {
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
        if (m) { clearTimeout(t); ok(m[1]); }
      };
      cp.stderr.on('data', look);
      exited.then(() => { clearTimeout(t); no(new Error(`Chrome ended before DevTools was available\n${err}`)); });
      look();
    });
    const { port } = new URL(wsUrl);
    let page;
    for (let end = Date.now() + WAIT_MS; !page; await sleep(50)) {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      page = targets.find((t) => t.type === 'page');
      if (!page && Date.now() > end) throw new Error('Chrome has no page target');
    }
    cdp = await connectCdp(page.webSocketDebuggerUrl);
  } catch (e) {
    await close();
    throw e;
  }
  cdp.on((method, p) => {
    if (method === 'Runtime.exceptionThrown') {
      const d = p.exceptionDetails;
      const where = d.url ? ` at ${d.url}:${d.lineNumber + 1}:${d.columnNumber + 1}` : '';
      const frames = ((d.stackTrace && d.stackTrace.callFrames) || []).slice(0, 4)
        .map((f) => `${f.functionName || '?'} ${f.url}:${f.lineNumber + 1}`).join(' < ');
      problems.push(`uncaught: ${(d.exception && d.exception.description) || d.text}${where}${frames ? ` (${frames})` : ''}`);
    } else if (method === 'Runtime.consoleAPICalled' && p.type === 'error') {
      problems.push(`console.error: ${p.args.map((a) => a.value || a.description).join(' ')}`);
    }
  });
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');

  const evaluate = async (expression) => {
    const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.text} ${(r.exceptionDetails.exception || {}).description || ''}`);
    return r.result.value;
  };
  // Polls `expression` until it is truthy; returns its value.
  const until = async (what, expression, ms = WAIT_MS) => {
    const end = Date.now() + ms;
    let last;
    for (;;) {
      try { last = await evaluate(expression); if (last) return last; } catch (e) { last = e.message; }
      if (Date.now() > end) throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
      await sleep(50);
    }
  };
  const key = async (k, code, vk, modifiers, text) => {
    const common = {
      key: k, code, windowsVirtualKeyCode: vk, modifiers,
    };
    await cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...common });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...common });
  };
  const enter = (modifiers = 0) => key('Enter', 'Enter', 13, modifiers, '\r');
  const escape = () => key('Escape', 'Escape', 27, 0);
  return {
    cdp, problems, evaluate, until, key, enter, escape, close,
  };
};

module.exports = {
  launch, sleep, WAIT_MS, chrome,
};

#!/usr/bin/env node
/* eslint-disable max-len */
// Drives the zero-footprint bundle (node mk zf) in headless Chrome against a
// real Dyalog interpreter that serves it over HTTP (RIDE_INIT=HTTP:*:<port>).
// The interpreter serves [DYALOG]/RIDEapp and resolves [DYALOG] from the real
// path of its binary, so the installation is copied without RIDEapp into a
// temporary directory and RIDEapp there points at the bundle.
//
//   node tools/zf-real-smoke.js [dir]  dir defaults to _/zf
//   RIDE_TEST_DYALOG=<dyalog>          the interpreter's launcher; else dyalog on PATH
//   CHROME=/path/to/chrome             as for zf-smoke.js
//
// It fails on a step that times out, an uncaught page error, a console error
// or a request the server could not answer.
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { launch, sleep, WAIT_MS } = require('./zf-chrome');

const dir = path.resolve(process.argv[2] || path.join(__dirname, '..', '_', 'zf'));

const launcher = () => {
  const named = process.env.RIDE_TEST_DYALOG
    || execFileSync(process.platform === 'win32' ? 'where' : 'which', ['dyalog']).toString().split(/\r?\n/)[0].trim();
  return fs.realpathSync(named);
};

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen({ host: '127.0.0.1', port: 0 }, () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});

const main = async () => {
  const real = launcher();
  const install = path.dirname(real);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-real-'));
  const copy = path.join(tmp, 'dyalog');
  fs.cpSync(install, copy, { recursive: true, filter: (src) => src !== path.join(install, 'RIDEapp') });
  fs.symlinkSync(dir, path.join(copy, 'RIDEapp'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}/`;
  console.log(`serving ${dir} from a copy of ${install} at ${base}`);
  const apl = spawn(path.join(copy, path.basename(real)), ['+s', '-q'], {
    env: {
      ...process.env, ENABLE_CEF: '0', RIDE_INIT: `HTTP:*:${port}`, TRACE_ON_ERROR: '1',
    },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let aplOut = '';
  apl.stdout.on('data', (d) => { aplOut += d; });
  apl.stderr.on('data', (d) => { aplOut += d; });
  // The launcher and the interpreter share the group the detached spawn leads.
  const endApl = () => { try { process.kill(-apl.pid, 'SIGKILL'); } catch (_) { /* ended */ } };
  process.once('exit', endApl);

  const problems = [];
  const failed = [];
  let browser;
  try {
    for (let end = Date.now() + WAIT_MS; ; await sleep(200)) {
      try { if ((await fetch(base)).ok) break; } catch (_) { /* not serving yet */ }
      if (Date.now() > end) throw new Error(`the interpreter did not serve ${base}\n${aplOut}`);
    }
    browser = await launch();
    const {
      cdp, evaluate, until, enter, escape,
    } = browser;
    cdp.on((method, p) => {
      if (method === 'Network.responseReceived' && p.response.status >= 400) failed.push(`${p.response.status} ${p.response.url}`);
    });
    await cdp.send('Network.enable');
    const se = '(D.ide.wins[0].me.getValue())';
    const ready = 'D.ide && D.ide.connected && D.ide.promptType === 1';
    const step = (s) => { console.log(`ok: ${s}`); };
    const type = async (text) => {
      await until('the session prompt', ready);
      await evaluate('D.ide.wins[0].me.focus()');
      await cdp.send('Input.insertText', { text });
      await enter();
    };
    const win = (tracer) => `Object.keys(D.ide.wins).find((k) => +k > 0 && D.ide.wins[k] && !!D.ide.wins[k].tc === ${tracer})`;

    await cdp.send('Page.navigate', { url: base });
    await until('connection and session prompt', `${ready} && !!D.ide.wins[0]`);
    await until('the banner', `/Dyalog APL/.test(${se})`);
    step('connected and showed the banner');

    await type('⍳5');
    await until('the result of ⍳5', `${se}.includes("1 2 3 4 5")`);
    step('executed a line');

    await type('÷0');
    await until('DOMAIN ERROR', `${se}.includes("DOMAIN ERROR")`);
    step('reported an error');

    await type(')wsid');
    await until('the workspace name', `/CLEAR WS/.test(${se})`);
    step('ran a system command');

    await type(')ed foo');
    const ed = await until('an editor', win(false));
    await until('the editor text', `D.ide.wins[${ed}].me.getValue().includes("foo")`);
    // Ride sets an editor's text again shortly after it opens; edit only once
    // the text has held still for 500 ms.
    for (let last = null, since = Date.now(), end = Date.now() + WAIT_MS; ; await sleep(50)) {
      const now = await evaluate(`D.ide.wins[${ed}].me.getValue()`);
      if (now !== last) { last = now; since = Date.now(); } else if (Date.now() - since >= 500) break;
      if (Date.now() > end) throw new Error('the editor text did not settle');
    }
    await evaluate(`D.ide.wins[${ed}].me.setValue("r←foo x\\nr←x+41")`);
    await evaluate(`D.ide.wins[${ed}].me.focus()`);
    await escape();
    await until('the editor to close', `!D.ide.wins[${ed}]`);
    await type('foo 1');
    await until('foo 1 to give 42', `/\\n42\\n/.test(${se})`);
    step('created, saved and ran a function in the editor');

    await type("1 ⎕STOP 'foo'");
    await type('foo 1');
    const tr = await until('the tracer', win(true));
    await evaluate(`D.ide.wins[${tr}].me.focus()`);
    await escape();
    await until('the tracer to close', `!D.ide.wins[${tr}]`);
    await type(')reset');
    await type("0 ⎕STOP 'foo'");
    await type('foo 2');
    await until('foo 2 to give 43', `/\\n43\\n/.test(${se})`);
    step('opened the tracer on a stop, closed it and reset');
  } catch (e) {
    problems.push(e.message);
    if (browser) {
      try {
        problems.push(`page state: ${await browser.evaluate(`JSON.stringify({
          connected: D.ide && D.ide.connected, promptType: D.ide && D.ide.promptType,
          wins: D.ide ? Object.keys(D.ide.wins).map((k) => [k, !!(D.ide.wins[k] || {}).tc]) : null,
          session: D.ide && D.ide.wins[0] ? D.ide.wins[0].me.getValue().slice(-300) : null })`)}`);
      } catch (x) { problems.push(`no page state: ${x.message}`); }
    }
  }
  if (browser) {
    problems.unshift(...browser.problems);
    await browser.close();
  }
  failed.forEach((f) => { problems.push(`not served: ${f}`); });
  endApl();
  fs.rmSync(tmp, {
    recursive: true, force: true, maxRetries: 10, retryDelay: 100,
  });
  problems.forEach((p) => { console.error(p); });
  console.log(problems.length ? 'FAIL' : 'ok');
  process.exit(problems.length ? 1 : 0);
};

main().catch((e) => { console.error(e.message); process.exit(1); });

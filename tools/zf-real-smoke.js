#!/usr/bin/env node
/* eslint-disable max-len */
// Drives the zero-footprint bundle (node mk zf) in headless Chrome against a
// real Dyalog interpreter that serves it over HTTP on loopback
// (RIDE_INIT=HTTP:127.0.0.1:<port>).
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

// One cleanup owns everything the run creates, from the moment it exists:
// the browser, the interpreter's process group and the installation copy. It
// runs on success, on failure and on SIGINT or SIGTERM, and only once.
const owned = {
  closeBrowser: null, apl: null, tmp: null,
};
let cleaned;
const cleanup = () => {
  if (!cleaned) {
    cleaned = (async () => {
      if (owned.closeBrowser) await owned.closeBrowser().catch(() => {});
      // The launcher and the interpreter share the group the detached spawn leads.
      if (owned.apl) { try { process.kill(-owned.apl.pid, 'SIGKILL'); } catch (_) { /* ended */ } }
      if (owned.tmp) {
        fs.rmSync(owned.tmp, {
          recursive: true, force: true, maxRetries: 10, retryDelay: 100,
        });
      }
    })();
  }
  return cleaned;
};
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { cleanup().then(() => process.exit(130)); });
}

const main = async () => {
  const problems = [];
  const failed = [];
  let browser;
  try {
    const real = launcher();
    const install = path.dirname(real);
    owned.tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-real-'));
    const copy = path.join(owned.tmp, 'dyalog');
    fs.cpSync(install, copy, { recursive: true, filter: (src) => src !== path.join(install, 'RIDEapp') });
    fs.symlinkSync(dir, path.join(copy, 'RIDEapp'));
    const port = await freePort();
    const base = `http://127.0.0.1:${port}/`;
    console.log(`serving ${dir} from a copy of ${install} at ${base}`);
    owned.apl = spawn(path.join(copy, path.basename(real)), ['+s', '-q'], {
      env: {
        ...process.env, ENABLE_CEF: '0', RIDE_INIT: `HTTP:127.0.0.1:${port}`, TRACE_ON_ERROR: '1',
      },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let aplOut = '';
    owned.apl.stdout.on('data', (d) => { aplOut += d; });
    owned.apl.stderr.on('data', (d) => { aplOut += d; });
    // A launcher that cannot be run reports it here, inside the try, so the
    // copy is still removed.
    await new Promise((ok, no) => {
      owned.apl.once('spawn', ok);
      owned.apl.once('error', (e) => no(new Error(`cannot run the interpreter: ${e.message}`)));
    });
    for (let end = Date.now() + WAIT_MS; ; await sleep(200)) {
      try { if ((await fetch(base)).ok) break; } catch (_) { /* not serving yet */ }
      if (Date.now() > end) throw new Error(`the interpreter did not serve ${base}\n${aplOut}`);
    }
    browser = await launch({ onStart: (close) => { owned.closeBrowser = close; } });
    const {
      cdp, evaluate, until, enter, escape,
    } = browser;
    cdp.on((method, p) => {
      if (method === 'Network.responseReceived' && p.response.status >= 400) failed.push(`${p.response.status} ${p.response.url}`);
    });
    await cdp.send('Network.enable');
    const se = '(D.ide.wins[0].me.getValue())';
    // Ready for input: the prompt has arrived for the line before and nothing is pending.
    const ready = 'D.ide && D.ide.connected && D.ide.promptReceived && D.ide.promptType === 1 && !D.ide.inputOperation && D.ide.quiescent()';
    const step = (s) => { console.log(`ok: ${s}`); };
    // Submits `line` and waits until the Session shows its echo followed by
    // output matching `reply`, in what was added after the line was sent.
    const run = async (line, reply, what) => {
      await until('the session prompt', ready);
      const from = await evaluate(`${se}.length`);
      await evaluate('D.ide.wins[0].me.focus()');
      await cdp.send('Input.insertText', { text: line });
      await enter();
      // The prompt's indent is already on screen when the line is typed.
      const echo = JSON.stringify(`${line}\n`);
      const after = `${se}.slice(${from})`;
      await until(what, `${after}.includes(${echo}) && new RegExp(${JSON.stringify(reply)}).test(${after}.slice(${after}.indexOf(${echo}) + ${echo}.length))`);
      await until('the session prompt', ready);
    };
    const win = (tracer) => `Object.keys(D.ide.wins).find((k) => +k > 0 && D.ide.wins[k] && !!D.ide.wins[k].tc === ${tracer})`;

    await cdp.send('Page.navigate', { url: base });
    await until('connection and session prompt', `${ready} && !!D.ide.wins[0]`);
    await until('the banner', `/Dyalog APL/.test(${se})`);
    step('connected and showed the banner');

    await run('⍳5', '^1 2 3 4 5\\n', 'the result of ⍳5');
    step('executed a line');

    await run('÷0', '^DOMAIN ERROR', 'DOMAIN ERROR');
    step('reported an error');

    await run(')wsid', '^is CLEAR WS\\n', 'the workspace name');
    step('ran a system command');

    await until('the session prompt', ready);
    await evaluate('D.ide.wins[0].me.focus()');
    await cdp.send('Input.insertText', { text: ')ed foo' });
    await enter();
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
    await run('foo 1', '^42\\n', 'foo 1 to give 42');
    step('created, saved and ran a function in the editor');

    await run("1 ⎕STOP 'foo'", '', 'the stop to be set');
    await evaluate('D.ide.wins[0].me.focus()');
    await cdp.send('Input.insertText', { text: 'foo 1' });
    await enter();
    const tr = await until('the tracer', win(true));
    await evaluate(`D.ide.wins[${tr}].me.focus()`);
    await escape();
    await until('the tracer to close', `!D.ide.wins[${tr}]`);
    await run(')reset', '', 'the reset');
    await run("⍬ ⎕STOP 'foo'", '', 'the stop to be cleared');
    await run('foo 2', '^43\\n', 'foo 2 to give 43');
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
  if (browser) problems.unshift(...browser.problems);
  failed.forEach((f) => { problems.push(`not served: ${f}`); });
  await cleanup();
  problems.forEach((p) => { console.error(p); });
  console.log(problems.length ? 'FAIL' : 'ok');
  process.exit(problems.length ? 1 : 0);
};

main().catch(async (e) => { console.error(e.message); await cleanup(); process.exit(1); });

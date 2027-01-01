#!/usr/bin/env node
/* eslint-disable max-len */
// Drives the zero-footprint bundle (node mk zf) in headless Chrome against a
// fake RIDE WebSocket server (fake-ride.js, scripted by fake-ride-script.js),
// covering what zf-smoke.js cannot: the WebSocket queue in src/init.js, a line
// executed from the session, an editor round trip and a preference persisted
// in localStorage across a reload. Every wait is a poll of a DOM or protocol
// condition with a timeout.
//
//   node tools/zf-ws-smoke.js [dir]  dir defaults to _/zf
//   CHROME=/path/to/chrome           as for zf-smoke.js
//
// Needs a global WebSocket (Node 22 or later) to speak the DevTools protocol.
const path = require('path');
const fakeRide = require('./fake-ride');
const script = require('./fake-ride-script');
const { launch } = require('./zf-chrome');

const dir = path.resolve(process.argv[2] || path.join(__dirname, '..', '_', 'zf'));

const main = async () => {
  const srv = await fakeRide.listen({ dir, script });
  const base = `http://127.0.0.1:${srv.port}/`;
  console.log(`serving ${dir} at ${base}`);
  const problems = [];
  let browser;
  try {
    browser = await launch();
    const {
      cdp, evaluate, until, key, enter,
    } = browser;
    const sessionText = '(D.ide.wins[0].me.getValue())';
    const step = (s) => { console.log(`ok: ${s}`); };

    // Each connection greets the page the same way: wait for the prompt.
    const connected = (what) => until(what, 'D.ide && D.ide.connected && D.ide.promptType === 1 && !!D.ide.wins[0]');

    await cdp.send('Page.navigate', { url: base });
    await connected('connection and session prompt');
    await srv.waitFor((m) => m.command === 'Connect');
    await until('banner in session', `${sessionText}.includes("Fake Dyalog APL")`);
    step('handshake, identification and session prompt');

    // Execute a line typed into the session.
    await evaluate('D.ide.wins[0].me.focus()');
    await cdp.send('Input.insertText', { text: '1+1' });
    await enter();
    const ex = await srv.waitFor((m) => m.command === 'Execute');
    if (ex.payload.text !== '      1+1\n') throw new Error(`Execute sent ${JSON.stringify(ex.payload.text)}`);
    await until('result in session', `${sessionText}.includes("canned result 2")`);
    // The Session takes no text before the prompt that follows the result.
    await until('the prompt after the result', 'D.ide.promptType === 1 && !D.ide.inputOperation');
    step('executed a line and saw the canned result');

    // Open an editor from the session (Shift+Enter on a name), edit and save.
    await evaluate('D.ide.wins[0].me.focus()');
    await cdp.send('Input.insertText', { text: 'foo' });
    await enter(8);
    await srv.waitFor((m) => m.command === 'Edit' && m.payload.text === '      foo');
    await until('editor text', 'D.ide.wins[1] && D.ide.wins[1].me.getValue() === "r←foo x\\nr←x+41"');
    step('opened an editor and saw its text');
    await evaluate('D.ide.wins[1].me.focus()');
    await cdp.send('Input.insertText', { text: '⍝ ' });
    const edited = await evaluate('D.ide.wins[1].me.getValue()');
    await key('Escape', 'Escape', 27, 0);
    const sv = await srv.waitFor((m) => m.command === 'SaveChanges');
    if (sv.payload.win !== 1 || sv.payload.text.join('\n') !== edited) {
      throw new Error(`SaveChanges sent ${JSON.stringify(sv.payload)}, expected the edited text ${JSON.stringify(edited)}`);
    }
    await srv.waitFor((m) => m.command === 'CloseWindow' && m.payload.win === 1);
    await until('editor closed', '!D.ide.wins[1]');
    step('saved the edit and closed the editor');

    // A preference persists in localStorage across a reload.
    const before = await evaluate('D.prf.indent()');
    const next = before === 2 ? 3 : 2;
    await evaluate(`D.prf.indent(${next})`);
    const stored = await evaluate('JSON.stringify(Object.keys(localStorage))');
    await until('preference in localStorage', `Object.keys(localStorage).some((k) => localStorage[k] === ${JSON.stringify(`${next}`)} && /indent/.test(k))`);
    const mark = srv.received.length;
    // A connected page treats leaving as ending the session and closes its
    // tab (src/init.js); drop that handler so the reload is only a reload.
    await evaluate('window.onbeforeunload = null');
    await cdp.send('Page.reload');
    await srv.waitFor((m) => m.command === 'Connect' && srv.received.indexOf(m) >= mark);
    await connected('session prompt after the reload');
    const after = await evaluate('D.prf.indent()');
    if (after !== next) throw new Error(`indent was ${after} after the reload, expected ${next} (localStorage keys ${stored})`);
    step('preference survived a reload');
  } catch (e) {
    problems.push(e.message);
  }
  if (browser) problems.unshift(...browser.problems);
  if (problems.length) console.error(JSON.stringify(srv.received.map((m) => [m.command, m.payload])).slice(-1500));
  srv.notServed.forEach((p) => { problems.push(`not served: ${p}`); });
  if (browser) await browser.close();
  await srv.close();
  problems.forEach((p) => { console.error(p); });
  console.log(`${srv.received.length} protocol message(s) received: ${problems.length ? 'FAIL' : 'ok'}`);
  process.exit(problems.length ? 1 : 0);
};

main().catch((e) => { console.error(e.message); process.exit(1); });

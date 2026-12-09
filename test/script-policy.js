// The pages forbid inline script, so markup that reaches a page cannot run
// any, whatever built it.
const test = require('ava');
const { tfw } = require('./_utils');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'helper windows');

tfw.init({ src: 'se', interpreter: true });

// Adds a script element with text and an element with an event handler
// attribute to the page; reports what ran and what the policy refused.
const inject = (c) => c.executeAsync((done) => {
  window.inlineRan = [];
  const refused = [];
  document.addEventListener('securitypolicyviolation', (e) => refused.push(e.effectiveDirective));
  const script = document.createElement('script');
  script.textContent = 'window.inlineRan.push("script")';
  document.body.appendChild(script);
  const holder = document.createElement('div');
  holder.innerHTML = '<img src="missing-image.png" onerror="window.inlineRan.push(\'handler\')">';
  document.body.appendChild(holder);
  setTimeout(() => done({ ran: window.inlineRan, refused }), 1000);
});

const expectRefused = (t, result) => {
  t.deepEqual(result.ran, []);
  t.is(result.refused.length, 2, JSON.stringify(result.refused));
  t.true(result.refused.every((d) => /^script-src/.test(d)), JSON.stringify(result.refused));
};

tauriTest('inline script does not run in the session window', async (t) => {
  expectRefused(t, await inject(t.context.app.client));
});

tauriTest('inline script does not run in the dialog window', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => {
    D.send = () => undefined;
    D.ide.handlers.StringDialog({
      title: 'Short', text: 'Name:', initialValue: '', defaultValue: null, token: 28601,
    });
  });
  await c.waitUntil(
    () => c.execute(() => !!(D.dlg_bw && D.dlg_bw.socket)),
    { timeout: 15000, timeoutMsg: 'Dialog helper did not connect' },
  );
  await c.switchToWindow(await c.execute(() => D.dlg_bw.win.label));
  await c.waitUntil(
    () => c.execute(() => document.getElementById('gd_content').textContent.includes('Name:')),
    { timeout: 10000, timeoutMsg: 'The dialog did not show its text' },
  );
  expectRefused(t, await inject(c));
});

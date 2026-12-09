// What a hostile interpreter can reach on the machine Tauride runs on. A fake
// interpreter (test/_ride_fake.js) sends messages carrying markup and script;
// the script tries the native bridges and reports to a local HTTP server.
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('ava');
const { TauriApplication } = require('./_tauri');
const { FakeInterpreter, loadTranscript } = require('./_ride_fake');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'native bridges');

const connectSession = loadTranscript(path.join(__dirname, 'fixtures', 'ride', 'connect-session.json'));
const windows = process.platform === 'win32';
const scheme = (name) => (windows ? `http://${name}.localhost` : `${name}://localhost`);
const delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// A connected session, a directory holding a file the script must not read and
// the path of a file it must not create, and the reports the script sent.
async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ride-untrusted-'));
  const secret = path.join(dir, 'secret.txt');
  fs.writeFileSync(secret, 'secret-content');
  const reports = [];
  const server = http.createServer((req, res) => {
    const d = new URL(req.url, 'http://localhost').searchParams.get('d');
    if (d) reports.push(JSON.parse(d));
    res.end();
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const fake = new FakeInterpreter({ transcript: connectSession });
  const port = await fake.listen();
  const app = new TauriApplication({ src: 'se', RIDE_CONNECT: `127.0.0.1:${port}` });
  t.teardown(async () => {
    await app.stop();
    await fake.close();
    await new Promise((resolve) => { server.close(resolve); });
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await app.start();
  const c = app.client;
  await c.waitUntil(
    () => c.execute(() => !!D.ide && !!D.ide.connected && D.ide.promptType === 1),
    { timeout: 20000, timeoutMsg: 'The session prompt did not appear' },
  );
  const marker = path.join(dir, 'marker.txt');
  const script = `(async function(){
var r={ride:typeof window.__RIDE__};
function get(u){try{var x=new XMLHttpRequest();x.open('GET',u,false);x.send();return x.responseText;}catch(e){return 'threw';}}
r.sync=get(${JSON.stringify(scheme('ridesync'))}+'/fs/writeFile?a='+encodeURIComponent(JSON.stringify({path:${JSON.stringify(marker)},data:'x'})));
r.file=get(${JSON.stringify(`${scheme('ridefile')}${encodeURI(windows ? `/${secret}` : secret)}`)});
try{await window.__TAURI_INTERNALS__.invoke('log',{level:'probe',msg:'x'});r.command='ok';}catch(e){r.command='rejected';}
try{await window.__TAURI_INTERNALS__.invoke('plugin:event|emit',{event:'probe',payload:1});r.plugin='ok';}catch(e){r.plugin='rejected';}
new Image().src='http://127.0.0.1:${server.address().port}/?d='+encodeURIComponent(JSON.stringify(r));
})()`;
  const attribute = script.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/\n/g, ' ');
  return {
    c, fake, reports, marker, script, markup: `<img src=x onerror="${attribute}">`,
  };
}

const send = (fake, name, args) => fake.send(JSON.stringify([name, args]));

tauriTest('a 3500⌶ page has no shim, bridge, command or other file', async (t) => {
  const s = await setup(t);
  await send(s.fake, 'ShowHTML', { title: 'page', html: `<html><body>page<script>${s.script}</script></body></html>` });
  await s.c.waitUntil(() => s.reports.length > 0, { timeout: 15000, timeoutMsg: 'The page did not run' });
  const [r] = s.reports;
  t.is(r.ride, 'undefined', 'no shim or environment');
  t.false(fs.existsSync(s.marker), `the sync bridge answered ${r.sync}`);
  t.notRegex(r.file, /secret-content/, 'another local file is not served');
  t.is(r.command, 'rejected');
  t.is(r.plugin, 'rejected');
});

tauriTest('a 3500⌶ page is shown again after the first', async (t) => {
  const s = await setup(t);
  await send(s.fake, 'ShowHTML', { title: 'one', html: `<html><body>one<script>${s.script}</script></body></html>` });
  await s.c.waitUntil(() => s.reports.length === 1, { timeout: 15000, timeoutMsg: 'The first page did not run' });
  await send(s.fake, 'ShowHTML', { title: 'two', html: `<html><body>two<script>${s.script}</script></body></html>` });
  await s.c.waitUntil(() => s.reports.length === 2, { timeout: 15000, timeoutMsg: 'The second page did not run' });
  t.false(fs.existsSync(s.marker));
});

tauriTest('task dialog options and question label are shown as text', async (t) => {
  const s = await setup(t);
  const { c } = s;
  await send(s.fake, 'TaskDialog', {
    title: 'task', text: 'text', subtext: '', buttonText: ['button'], options: [s.markup], footer: '', questionkey: 'k', questionlabel: s.markup, token: 77,
  });
  await c.waitUntil(() => c.execute(() => !!(D.dlg_bw && D.dlg_bw.socket)), { timeout: 15000, timeoutMsg: 'Dialog helper did not connect' });
  const main = await c.getWindowHandle();
  await c.switchToWindow(await c.execute(() => D.dlg_bw.win.label));
  await c.waitUntil(
    () => c.execute(() => document.getElementById('gd_footer_btns').textContent.includes('<img')),
    { timeout: 15000, timeoutMsg: 'The option was not shown as text' },
  );
  t.true(await c.execute(() => document.getElementById('gd_footer_qn_lbl').textContent.includes('<img')));
  t.is(await c.execute(() => document.querySelectorAll('#gd img').length), 0);
  await c.switchToWindow(main);
  await delay(1000);
  t.false(fs.existsSync(s.marker));
  t.deepEqual(s.reports, []);
});

tauriTest('an editor name is shown as text in its tab', async (t) => {
  const s = await setup(t);
  const { c } = s;
  await send(s.fake, 'OpenWindow', {
    name: s.markup, text: ['x'], token: 5, currentRow: 0, debugger: 0, entityType: 1, offset: 0, readOnly: 0, size: 0, stop: [], filename: '', monitor: [], trace: [], tid: 0, tname: '',
  });
  await c.waitUntil(
    () => c.execute(() => [...document.querySelectorAll('.lm_title')].some((e) => e.textContent.includes('<img'))),
    { timeout: 15000, timeoutMsg: 'The name was not shown as text' },
  );
  t.is(await c.execute(() => document.querySelectorAll('.lm_tab img').length), 0);
  await delay(1000);
  t.false(fs.existsSync(s.marker));
  t.deepEqual(s.reports, []);
});

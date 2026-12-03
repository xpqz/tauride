// Connection, TLS and framing tests against a fake interpreter that replays a
// recorded transcript (test/_ride_fake.js). No Dyalog is involved, so these run
// wherever Tauride itself does.
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('ava');
const { TauriApplication } = require('./_tauri');
const {
  FakeInterpreter, chunking, commandName, loadTranscript,
} = require('./_ride_fake');
const { makeCertificate } = require('./_certs');

const fixtures = path.join(__dirname, 'fixtures', 'ride');
const connectSession = loadTranscript(path.join(fixtures, 'connect-session.json'));
const listenSession = loadTranscript(path.join(fixtures, 'listen-session.json'));

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

// Owns what a test starts so that teardown closes it however the test ended.
function resources(t) {
  const made = { dirs: [] };
  t.teardown(async () => {
    for (const app of made.apps || []) await app.stop();
    for (const fake of made.fakes || []) await fake.close();
    for (const dir of made.dirs) fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    fake: async (options) => {
      const fake = new FakeInterpreter({ transcript: connectSession, ...options });
      (made.fakes = made.fakes || []).push(fake);
      return fake;
    },
    app: (options) => {
      const app = new TauriApplication(options);
      (made.apps = made.apps || []).push(app);
      return app;
    },
    dir: () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ride-fake-')); made.dirs.push(d); return d; },
  };
}

const sessionReady = (c) => c.waitUntil(
  () => c.execute(() => !!D.ide && !!D.ide.connected && D.ide.promptType === 1),
  { timeout: 20000, timeoutMsg: 'The session prompt did not appear' },
);

const sessionLines = (c) => c.execute(() => D.ide.wins[0].me.getModel().getLinesContent());

const sent = (fake, name) => fake.received
  .filter((text) => commandName(text) === name)
  .map((text) => JSON.parse(text)[1]);

async function executeOnePlusOne(t, c, fake) {
  await c.execute(() => D.ide.exec(['1+1']));
  await c.waitUntil(
    async () => (await sessionLines(c)).includes('2'),
    { timeout: 10000, timeoutMsg: 'The reply to 1+1 did not reach the session' },
  );
  t.deepEqual(sent(fake, 'Execute').map((x) => x.text), ['1+1\n']);
}

async function connectFavourite(app) {
  const c = app.client;
  await (await c.$('#cn_favs .name')).click();
  await c.execute(() => document.getElementById('cn_go').click());
}

const HANDSHAKE = ['SupportedProtocols', 'UsingProtocol', 'Identify', 'Connect', 'GetWindowLayout'];

test('connects over TCP, shows the session prompt and round-trips an execute', async (t) => {
  const r = resources(t);
  const fake = await r.fake();
  const port = await fake.listen();
  const app = r.app({ src: 'se', RIDE_CONNECT: `127.0.0.1:${port}` });
  await app.start();
  const c = app.client;
  await sessionReady(c);
  t.deepEqual(fake.received.slice(0, 5).map(commandName), HANDSHAKE);
  t.is(await c.execute(() => D.remoteIdentification.version), connectSession.interpreter);
  await executeOnePlusOne(t, c, fake);
  t.deepEqual(fake.unexpected.map(commandName), []);
  t.is(fake.framingError, undefined);
});

// A transcript's frames reach the client however the network cuts the stream.
const framings = {
  'one byte per write across the whole handshake': { chunking: chunking.bytewise, byteFrames: 6 },
  'all replies of a batch coalesced into one write': { chunking: chunking.coalesced },
  'every 7 bytes, splitting headers and payloads at moving offsets': { chunking: chunking.every(7) },
  'a cut inside the 4-byte length field': { chunking: chunking.at(2) },
};
for (const [name, options] of Object.entries(framings)) {
  test(`handles frames delivered as ${name}`, async (t) => {
    const r = resources(t);
    const fake = await r.fake(options);
    const port = await fake.listen();
    const app = r.app({ src: 'se', RIDE_CONNECT: `127.0.0.1:${port}` });
    await app.start();
    const c = app.client;
    await sessionReady(c);
    await executeOnePlusOne(t, c, fake);
    t.is(await c.execute(() => D.remoteIdentification.version), connectSession.interpreter);
  });
}

test('reports a disconnect from the interpreter', async (t) => {
  const r = resources(t);
  const fake = await r.fake();
  const port = await fake.listen();
  const app = r.app({ src: 'se', RIDE_CONNECT: `127.0.0.1:${port}` });
  await app.start();
  const c = app.client;
  await sessionReady(c);
  fake.dropConnections();
  await c.waitUntil(
    () => c.execute(() => D.ide.dead === 1 && D.ide.connected === 0
    && document.getElementById('ide').classList.contains('disconnected')),
    { timeout: 10000, timeoutMsg: 'The disconnect was not reported' },
  );
  t.pass();
});

test('refuses a peer that closes before the handshake and says so', async (t) => {
  const r = resources(t);
  const fake = await r.fake({ greet: false });
  const port = await fake.listen();
  fake.server.on('connection', (socket) => socket.end());
  const app = r.app({
    src: 'cn',
    connections: [{
      name: 'fake', type: 'connect', host: '127.0.0.1', port: String(port),
    }],
  });
  await app.start();
  await connectFavourite(app);
  const dialog = await app.waitForDialog(/no interpreter is listening|already serving/);
  t.is(dialog.title, 'Connection rejected');
});

test('rejects an interpreter that speaks another protocol version', async (t) => {
  const r = resources(t);
  const transcript = { greeting: ['SupportedProtocols=1'], exchanges: [{ expect: 'UsingProtocol', replies: ['UsingProtocol=1'] }] };
  const fake = await r.fake({ transcript });
  const port = await fake.listen();
  const app = r.app({ noSession: true, expectStartupDialog: /Unsupported/, RIDE_CONNECT: `127.0.0.1:${port}` });
  await app.start();
  const dialog = await app.waitForDialog(/Unsupported Ride protocol version/);
  t.is(dialog.type, 'error');
});

test('reports a refused connection', async (t) => {
  const r = resources(t);
  const port = await freePort();
  const app = r.app({ noSession: true, expectStartupDialog: new RegExp(`127\\.0\\.0\\.1:${port}`), RIDE_CONNECT: `127.0.0.1:${port}` });
  await app.start();
  const dialog = await app.waitForDialog(new RegExp(`127\\.0\\.0\\.1:${port}`));
  t.is(dialog.type, 'error');
});

// Listen mode: the interpreter connects to Tauride.
test('Listen mode accepts the interpreter, which dials in', async (t) => {
  const r = resources(t);
  const port = await freePort();
  const fake = await r.fake({ transcript: listenSession });
  const app = r.app({ noSession: true, RIDE_LISTEN: `127.0.0.1:${port}` });
  await app.start();
  await fake.dial('127.0.0.1', port);
  const c = app.client;
  await sessionReady(c);
  t.deepEqual(fake.received.slice(0, 5).map(commandName), HANDSHAKE);
  await executeOnePlusOne(t, c, fake);
});

test('Listen mode with respawn keeps listening on the port for the next interpreter', async (t) => {
  const r = resources(t);
  const port = await freePort();
  const first = await r.fake({ transcript: listenSession });
  const app = r.app({ noSession: true, RIDE_LISTEN: `127.0.0.1:${port}+` });
  await app.start();
  await first.dial('127.0.0.1', port);
  await sessionReady(app.client);
  const second = await r.fake({ transcript: listenSession });
  await second.dial('127.0.0.1', port);
  await second.waitForMessage('GetWindowLayout');
  t.deepEqual(second.received.slice(0, 5).map(commandName), HANDSHAKE);
});

// TLS: Tauride reaches the interpreter through a saved connection with `ssl`
// set, the fields the connection screen stores.
function tlsFavourite(port, extra) {
  return [{
    name: 'fake', type: 'connect', host: '127.0.0.1', port: String(port), ssl: true, ...extra,
  }];
}

// The certificates a TLS test needs, written where the connection settings point.
function tlsFiles(r, { server, trusted = [], client }) {
  const dir = r.dir();
  const roots = path.join(dir, 'roots');
  fs.mkdirSync(roots);
  trusted.forEach((cert, i) => fs.writeFileSync(path.join(roots, `root${i}.pem`), cert.cert));
  const files = { rootcertsdir: roots };
  if (client) {
    files.cert = path.join(dir, 'client.pem');
    files.key = path.join(dir, 'client-key.pem');
    fs.writeFileSync(files.cert, client.cert);
    fs.writeFileSync(files.key, client.key);
  }
  return { dir, server, ...files };
}

async function tlsApp(r, {
  server, trusted, client, extra, requireClient,
}) {
  const files = tlsFiles(r, { server, trusted, client });
  const fake = await r.fake({
    tls: {
      cert: server.cert,
      key: server.key,
      ca: requireClient && requireClient.cert,
      requestCert: !!requireClient,
    },
  });
  const port = await fake.listen();
  const settings = { rootcertsdir: files.rootcertsdir, ...extra };
  if (client) Object.assign(settings, { cert: files.cert, key: files.key });
  const app = r.app({ src: 'cn', connections: tlsFavourite(port, settings) });
  await app.start();
  return { app, fake, port };
}

test('TLS connects to a server certificate pinned in the trusted directory', async (t) => {
  const r = resources(t);
  const server = makeCertificate({ cn: '127.0.0.1', sans: ['127.0.0.1'] });
  const { app, fake } = await tlsApp(r, { server, trusted: [server] });
  await connectFavourite(app);
  await sessionReady(app.client);
  await executeOnePlusOne(t, app.client, fake);
});

test('TLS connects to a certificate issued by a trusted authority', async (t) => {
  const r = resources(t);
  const authority = makeCertificate({ cn: 'Test Authority', ca: true });
  const server = makeCertificate({ cn: '127.0.0.1', issuer: authority, sans: ['127.0.0.1'] });
  const { app } = await tlsApp(r, { server, trusted: [authority] });
  await connectFavourite(app);
  await sessionReady(app.client);
  t.pass();
});

test('TLS refuses a certificate that is not trusted and shows the error', async (t) => {
  const r = resources(t);
  const trusted = makeCertificate({ cn: '127.0.0.1', sans: ['127.0.0.1'] });
  const server = makeCertificate({ cn: '127.0.0.1', sans: ['127.0.0.1'] });
  const { app, fake } = await tlsApp(r, { server, trusted: [trusted] });
  await connectFavourite(app);
  const dialog = await app.waitForDialog(/TLS handshake with 127\.0\.0\.1:\d+/);
  t.is(dialog.type, 'error');
  t.regex(dialog.message, /certificate/i);
  t.deepEqual(fake.received, [], 'no RIDE message reaches an untrusted server');
});

test('TLS refuses an expired certificate from a trusted authority', async (t) => {
  const r = resources(t);
  const authority = makeCertificate({ cn: 'Test Authority', ca: true });
  const server = makeCertificate({
    cn: '127.0.0.1', issuer: authority, sans: ['127.0.0.1'], expired: true,
  });
  const { app, fake } = await tlsApp(r, { server, trusted: [authority] });
  await connectFavourite(app);
  const dialog = await app.waitForDialog(/TLS handshake with 127\.0\.0\.1:\d+/);
  t.regex(dialog.message, /expired/i);
  t.deepEqual(fake.received, []);
});

test('TLS with subject validation refuses a certificate named for another host', async (t) => {
  const r = resources(t);
  const server = makeCertificate({ cn: 'ride.example.test', sans: ['127.0.0.1'] });
  const { app, fake } = await tlsApp(r, { server, trusted: [server], extra: { subj: '1' } });
  await connectFavourite(app);
  const dialog = await app.waitForDialog(/Wrong server certificate name/);
  t.is(dialog.message, 'Wrong server certificate name. Expected:"127.0.0.1", actual:"ride.example.test"');
  t.deepEqual(fake.received, []);
});

test('TLS with subject validation accepts a certificate named for the host', async (t) => {
  const r = resources(t);
  const server = makeCertificate({ cn: '127.0.0.1', sans: ['127.0.0.1'] });
  const { app } = await tlsApp(r, { server, trusted: [server], extra: { subj: '1' } });
  await connectFavourite(app);
  await sessionReady(app.client);
  t.pass();
});

test('TLS presents the user certificate to a server that requires one', async (t) => {
  const r = resources(t);
  const authority = makeCertificate({ cn: 'Client Authority', ca: true });
  const client = makeCertificate({ cn: 'ride-user', issuer: authority });
  const server = makeCertificate({ cn: '127.0.0.1', sans: ['127.0.0.1'] });
  const { app, fake } = await tlsApp(r, {
    server, trusted: [server], client, requireClient: authority,
  });
  await connectFavourite(app);
  await sessionReady(app.client);
  t.is(fake.clientCertificates.length, 1);
  t.is(fake.clientCertificates[0].subject.CN, 'ride-user');
});

// The connection screen's "via TLS/SSL" choice stores subtype 'ssl', but
// src/cn.js connects with TLS only when the saved connection has `ssl` set, which
// nothing in the screen does. This test describes the intended behaviour and is
// expected to fail until that is fixed; ava then reports it, and `failing` is
// removed.
test.failing('#210: the connection screen choice "via TLS/SSL" connects with TLS', async (t) => {
  const r = resources(t);
  const server = makeCertificate({ cn: '127.0.0.1', sans: ['127.0.0.1'] });
  const files = tlsFiles(r, { server, trusted: [server] });
  const fake = await r.fake({ tls: { cert: server.cert, key: server.key } });
  const port = await fake.listen();
  const app = r.app({
    src: 'cn',
    connections: [{
      name: 'fake', type: 'connect', subtype: 'ssl', host: '127.0.0.1', port: String(port), rootcertsdir: files.rootcertsdir,
    }],
  });
  await app.start();
  await connectFavourite(app);
  await app.client.waitUntil(
    () => fake.connections > 0 || fake.tlsErrors.length > 0,
    { timeout: 10000 },
  );
  // Without TLS the peer's close raises a modal dialog; accounting for it lets
  // teardown quit through stdin instead of waiting out the blocked webview.
  if (fake.tlsErrors.length) await app.waitForDialog(/./, 5000).catch(() => {});
  t.is(fake.tlsErrors.length, 0, 'the client spoke TLS');
});

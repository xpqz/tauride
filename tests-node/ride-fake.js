const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const test = require('node:test');
const tls = require('node:tls');
const {
  FakeInterpreter, FrameReader, Replay, chunking, commandName, frame, loadTranscript,
} = require('../test/_ride_fake');
const { makeCertificate } = require('../test/_certs');
const { buildTranscript, machineSpecific, scrubMessage } = require('../tools/record-ride-fixtures');

const fixtures = path.join(__dirname, '..', 'test', 'fixtures', 'ride');
const fixtureFiles = fs.readdirSync(fixtures).filter((f) => f.endsWith('.json'));

const transcript = {
  greeting: ['SupportedProtocols=2'],
  exchanges: [
    { expect: 'UsingProtocol', replies: ['UsingProtocol=2'] },
    { expect: 'Identify', replies: ['["ReplyIdentify",{"version":"1"}]'] },
    { expect: 'Execute', replies: ['["SetPromptType",{"type":0}]', '["SetPromptType",{"type":1}]'] },
    { expect: 'Execute', replies: ['["AppendSessionOutput",{"result":"again\\n"}]'] },
  ],
};

test('frames carry a big-endian length that includes the 8-byte header, the RIDE magic and UTF-8 text', () => {
  const f = frame('é[1]');
  assert.equal(f.readUInt32BE(0), f.length);
  assert.equal(f.toString('latin1', 4, 8), 'RIDE');
  assert.equal(f.toString('utf8', 8), 'é[1]');
  assert.equal(f.length, 8 + 5);
});

test('command names come from JSON arrays and handshake texts', () => {
  assert.equal(commandName('["Execute",{"text":"1+1\\n"}]'), 'Execute');
  assert.equal(commandName('UsingProtocol=2'), 'UsingProtocol');
  assert.equal(commandName('SupportedProtocols=2'), 'SupportedProtocols');
  assert.equal(commandName('[not json'), '[not json');
});

test('a reader reassembles messages cut at every byte boundary of a stream', () => {
  const texts = ['SupportedProtocols=2', '["Identify",{"apiVersion":1}]', '["Echo",{"text":"ü→é"}]', 'x'];
  const stream = Buffer.concat(texts.map(frame));
  for (let cut = 0; cut <= stream.length; cut += 1) {
    const reader = new FrameReader();
    const got = [...reader.push(stream.subarray(0, cut)), ...reader.push(stream.subarray(cut))];
    assert.deepEqual(got, texts, `cut at ${cut}`);
    assert.equal(reader.pending, 0);
  }
  const reader = new FrameReader();
  assert.deepEqual(Array.from(stream, (b) => reader.push(Buffer.from([b]))).flat(), texts);
});

test('a reader splits a chunk that holds several messages and keeps a partial one', () => {
  const reader = new FrameReader();
  const a = frame('one');
  const b = frame('two');
  assert.deepEqual(reader.push(Buffer.concat([a, b.subarray(0, 5)])), ['one']);
  assert.equal(reader.pending, 5);
  assert.deepEqual(reader.push(b.subarray(5)), ['two']);
});

test('a reader rejects a frame without the RIDE magic or with a length below the header', () => {
  assert.throws(() => new FrameReader().push(Buffer.from('\0\0\0\x10XXXXhello world!')), /Bad RIDE frame header/);
  assert.throws(() => new FrameReader().push(Buffer.from('\0\0\0\x04RIDEabcd')), /Bad RIDE frame header/);
});

test('every chunking policy delivers exactly the bytes of the frames', () => {
  const frames = ['a', 'bb', '["Identify",{"apiVersion":1}]', ''].map(frame);
  const all = Buffer.concat(frames);
  const policies = {
    whole: chunking.whole,
    coalesced: chunking.coalesced,
    bytewise: chunking.bytewise,
    every3: chunking.every(3),
    every1: chunking.every(1),
    every2near4: chunking.every(2, 4),
    at2: chunking.at(2),
    at0and99: chunking.at(0, 99, 11),
  };
  for (const [name, policy] of Object.entries(policies)) {
    const chunks = policy(frames, {});
    assert.deepEqual(Buffer.concat(chunks), all, name);
    assert.ok(chunks.every((c) => c.length > 0), `${name}: no empty chunks`);
  }
  assert.equal(chunking.coalesced(frames).length, 1);
  assert.equal(chunking.whole(frames).length, frames.length);
  assert.equal(chunking.every(1)(frames).length, all.length);
  assert.deepEqual(chunking.at(2)(frames).map((c) => c.length), [2, all.length - 2]);
  assert.deepEqual(chunking.at(20, 5, 5)(frames).map((c) => c.length), [5, 15, all.length - 20]);
  assert.deepEqual(chunking.at(3)([]), []);
});

test('every with a window cuts only near the start of each frame', () => {
  const frames = ['x'.repeat(40), 'y'.repeat(40)].map(frame);
  // Frames start at 0 and 48; cuts at multiples of 5 less than 12 bytes away.
  let offset = 0;
  const ends = chunking.every(5, 12)(frames).map((c) => { offset += c.length; return offset; });
  assert.deepEqual(ends, [5, 10, 40, 45, 50, 55, 96]);
});

test('bytewise splits only the first frames of a connection', () => {
  const frames = ['abc', 'def', 'ghi'].map(frame);
  const chunks = chunking.bytewise(frames, { sent: 1, first: 2 });
  assert.equal(chunks.length, frames[0].length + 2);
  assert.ok(chunks.slice(0, frames[0].length).every((c) => c.length === 1));
  assert.deepEqual(chunks.slice(frames[0].length), frames.slice(1));
});

test('a replay greets, then answers each command from its own exchange', () => {
  const replay = new Replay(transcript);
  assert.deepEqual(replay.greeting(), ['SupportedProtocols=2']);
  assert.deepEqual(replay.reply('UsingProtocol=2'), ['UsingProtocol=2']);
  assert.deepEqual(replay.reply('["Identify",{"apiVersion":1,"identity":1}]'), ['["ReplyIdentify",{"version":"1"}]']);
  assert.deepEqual(replay.unanswered, ['Execute', 'Execute']);
});

test('repeated commands consume their exchanges in recorded order and then go unanswered', () => {
  const replay = new Replay(transcript);
  assert.deepEqual(replay.reply('["Execute",{"text":"a\\n"}]'), transcript.exchanges[2].replies);
  assert.deepEqual(replay.reply('["Execute",{"text":"b\\n"}]'), transcript.exchanges[3].replies);
  assert.deepEqual(replay.reply('["Execute",{"text":"c\\n"}]'), []);
  assert.deepEqual(replay.unexpected, ['["Execute",{"text":"c\\n"}]']);
});

test('commands arriving in a different order than recorded still match by name', () => {
  const replay = new Replay(transcript);
  assert.deepEqual(replay.reply('["Identify",{}]'), ['["ReplyIdentify",{"version":"1"}]']);
  assert.deepEqual(replay.reply('UsingProtocol=2'), ['UsingProtocol=2']);
});

test('a command the transcript does not record is kept for the test to inspect', () => {
  const replay = new Replay(transcript);
  assert.deepEqual(replay.reply('["GetLog",{}]'), []);
  assert.deepEqual(replay.unexpected, ['["GetLog",{}]']);
  assert.deepEqual(replay.received, ['["GetLog",{}]']);
});

test('a replay does not share state with the transcript it was built from', () => {
  new Replay(transcript).reply('UsingProtocol=2');
  assert.deepEqual(new Replay(transcript).reply('UsingProtocol=2'), ['UsingProtocol=2']);
  assert.throws(() => new Replay({}), /Invalid RIDE transcript/);
});

// A client that reads RIDE frames from a socket.
function client(socket) {
  const reader = new FrameReader();
  const messages = [];
  const waiting = [];
  socket.on('data', (chunk) => {
    messages.push(...reader.push(chunk));
    for (const check of waiting.splice(0)) check();
  });
  const until = (n) => new Promise((resolve) => {
    const check = () => (messages.length >= n ? resolve(messages.slice()) : waiting.push(check));
    check();
  });
  return { messages, until, send: (text) => socket.write(frame(text)) };
}

async function withFake(options, run) {
  const fake = new FakeInterpreter({ transcript, ...options });
  await fake.listen();
  try { await run(fake); } finally { await fake.close(); }
}

const connect = (port) => new Promise((resolve, reject) => {
  const socket = net.connect(port, '127.0.0.1', () => resolve(socket));
  socket.once('error', reject);
});

for (const [name, options] of Object.entries({
  whole: { chunking: chunking.whole },
  coalesced: { chunking: chunking.coalesced },
  bytewise: { chunking: chunking.bytewise, byteFrames: 100 },
  every5: { chunking: chunking.every(5) },
})) {
  test(`the fake serves a transcript over TCP with ${name} chunking`, async () => {
    await withFake(options, async (fake) => {
      const socket = await connect(fake.port);
      const c = client(socket);
      c.send('UsingProtocol=2');
      c.send('["Identify",{"apiVersion":1}]');
      c.send('["Execute",{"text":"1+1\\n"}]');
      c.send('["Surprise",{}]');
      const got = await c.until(5);
      assert.deepEqual(got, ['SupportedProtocols=2', 'UsingProtocol=2', '["ReplyIdentify",{"version":"1"}]',
        '["SetPromptType",{"type":0}]', '["SetPromptType",{"type":1}]']);
      await fake.waitForMessage('Surprise');
      assert.deepEqual(fake.unexpected, ['["Surprise",{}]']);
      assert.deepEqual(fake.received.map(commandName), ['UsingProtocol', 'Identify', 'Execute', 'Surprise']);
      socket.destroy();
    });
  });
}

test('the fake can stay silent until spoken to and can drop the connection', async () => {
  await withFake({ greet: false }, async (fake) => {
    const socket = await connect(fake.port);
    const c = client(socket);
    c.send('UsingProtocol=2');
    assert.deepEqual(await c.until(1), ['UsingProtocol=2']);
    const closed = new Promise((resolve) => { socket.once('end', resolve); });
    fake.dropConnections();
    await closed;
  });
});

test('the fake reports a malformed frame instead of replaying', async () => {
  await withFake({}, async (fake) => {
    const socket = await connect(fake.port);
    socket.on('error', () => {});
    socket.resume();
    const closed = new Promise((resolve) => { socket.once('close', resolve); });
    socket.write(Buffer.from('\0\0\0\x20NOPEhello'));
    socket.write(Buffer.alloc(32));
    await closed;
    assert.match(fake.framingError.message, /Bad RIDE frame header/);
  });
});

test('in Listen mode the fake dials a client that starts listening late', async () => {
  const probe = net.createServer();
  await new Promise((resolve) => { probe.listen(0, '127.0.0.1', resolve); });
  const { port } = probe.address();
  await new Promise((resolve) => { probe.close(resolve); });
  const fake = new FakeInterpreter({ transcript });
  const dialled = fake.dial('127.0.0.1', port, { timeout: 5000 });
  const received = new Promise((resolve) => {
    setTimeout(() => {
      const server = net.createServer((socket) => {
        const c = client(socket);
        c.until(1).then((m) => { resolve(m); socket.destroy(); server.close(); });
      });
      server.listen(port, '127.0.0.1');
    }, 400);
  });
  await dialled;
  assert.deepEqual(await received, ['SupportedProtocols=2']);
  await fake.close();
});

test('generated certificates parse, chain and carry the requested names', () => {
  const ca = makeCertificate({ cn: 'Test CA', ca: true });
  const leaf = makeCertificate({ cn: 'host.test', issuer: ca, sans: ['127.0.0.1', 'host.test'] });
  const x = new crypto.X509Certificate(leaf.cert);
  assert.equal(x.subject, 'CN=host.test');
  assert.equal(x.issuer, 'CN=Test CA');
  assert.equal(x.ca, false);
  assert.match(x.subjectAltName, /IP Address:127\.0\.0\.1/);
  assert.match(x.subjectAltName, /DNS:host\.test/);
  assert.ok(x.verify(new crypto.X509Certificate(ca.cert).publicKey));
  assert.equal(new crypto.X509Certificate(ca.cert).ca, true);
  const old = new crypto.X509Certificate(makeCertificate({ cn: 'old', expired: true }).cert);
  assert.ok(new Date(old.validTo) < new Date());
});

test('the fake serves over TLS and a client trusting the certificate gets the transcript', async () => {
  const server = makeCertificate({ cn: '127.0.0.1', sans: ['127.0.0.1'] });
  await withFake({ tls: { cert: server.cert, key: server.key } }, async (fake) => {
    const socket = tls.connect({
      host: '127.0.0.1', port: fake.port, ca: server.cert, checkServerIdentity: () => undefined,
    });
    await new Promise((resolve, reject) => { socket.once('secureConnect', resolve); socket.once('error', reject); });
    const c = client(socket);
    c.send('UsingProtocol=2');
    assert.deepEqual(await c.until(2), ['SupportedProtocols=2', 'UsingProtocol=2']);
    socket.destroy();
  });
});

test('a TLS client that does not trust the certificate is refused and the fake records it', async () => {
  const server = makeCertificate({ cn: '127.0.0.1', sans: ['127.0.0.1'] });
  const other = makeCertificate({ cn: '127.0.0.1', sans: ['127.0.0.1'] });
  await withFake({ tls: { cert: server.cert, key: server.key } }, async (fake) => {
    const socket = tls.connect({
      host: '127.0.0.1', port: fake.port, ca: other.cert, checkServerIdentity: () => undefined,
    });
    const error = await new Promise((resolve) => { socket.once('error', resolve); });
    assert.match(error.code, /DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED|UNABLE_TO_VERIFY/);
    assert.deepEqual(fake.received, []);
  });
});

test('with requestCert the fake demands a client certificate from the right authority', async () => {
  const authority = makeCertificate({ cn: 'Client CA', ca: true });
  const user = makeCertificate({ cn: 'ride-user', issuer: authority });
  const server = makeCertificate({ cn: '127.0.0.1', sans: ['127.0.0.1'] });
  await withFake({
    tls: {
      cert: server.cert, key: server.key, ca: authority.cert, requestCert: true,
    },
  }, async (fake) => {
    const socket = tls.connect({
      host: '127.0.0.1', port: fake.port, ca: server.cert, cert: user.cert, key: user.key, checkServerIdentity: () => undefined,
    });
    await new Promise((resolve, reject) => { socket.once('secureConnect', resolve); socket.once('error', reject); });
    client(socket).send('UsingProtocol=2');
    await fake.waitForMessage('UsingProtocol');
    assert.equal(fake.clientCertificates[0].subject.CN, 'ride-user');
    socket.destroy();
  });
});

test('recording attaches the handshake texts by role and replies to the client message they followed', () => {
  const events = [
    { from: 'client', text: 'SupportedProtocols=2' },
    { from: 'server', text: 'SupportedProtocols=2' },
    { from: 'client', text: 'UsingProtocol=2' },
    { from: 'client', text: '["Identify",{"apiVersion":1}]' },
    { from: 'server', text: 'UsingProtocol=2' },
    { from: 'server', text: '["ReplyIdentify",{"Machine":"my-laptop","pid":4242,"User":"alice","IPAddress":"10.0.0.5","version":"21"}]' },
  ];
  const built = buildTranscript(events, { mode: 'connect' });
  assert.deepEqual(built.greeting, ['SupportedProtocols=2']);
  assert.deepEqual(built.exchanges.map((e) => [e.expect, e.replies.length]), [['SupportedProtocols', 0], ['UsingProtocol', 1], ['Identify', 1]]);
  assert.equal(
    built.exchanges[2].replies[0],
    '["ReplyIdentify",{"Machine":"test-host","pid":1,"User":"test-user","IPAddress":"127.0.0.1","version":"21"}]',
  );
  assert.equal(built.exchanges[2].request, '["Identify",{"apiVersion":1}]');
  assert.throws(() => buildTranscript([{ from: 'server', text: 'UsingProtocol=2' }], {}), /never sent UsingProtocol/);
});

test('scrubbing leaves messages without identity fields unchanged', () => {
  assert.equal(scrubMessage('SupportedProtocols=2'), 'SupportedProtocols=2');
  assert.equal(scrubMessage('["SetPromptType",{"type":1}]'), '["SetPromptType",{"type":1}]');
});

test('the machine-specific check names what it finds', () => {
  const who = { user: 'alice', host: 'laptop.example.com', home: '/Users/alice' };
  assert.deepEqual(machineSpecific('nothing here', who), []);
  assert.deepEqual(machineSpecific('{"User":"Alice"}', who), ['user name']);
  assert.deepEqual(machineSpecific('on LAPTOP', who), ['host name']);
  assert.deepEqual(machineSpecific('/Users/alice/x', who), ['user name', 'home directory']);
});

for (const file of fixtureFiles) {
  test(`fixture ${file} is a well-formed transcript free of machine-specific text`, () => {
    const text = fs.readFileSync(path.join(fixtures, file), 'utf8');
    const t = loadTranscript(path.join(fixtures, file));
    assert.equal(t.format, 1);
    assert.match(t.interpreter, /^\d+\.\d+\.\d+$/);
    assert.deepEqual(t.greeting, ['SupportedProtocols=2']);
    const all = [...t.greeting, ...t.exchanges.flatMap((e) => [e.request, ...e.replies])];
    for (const message of all) {
      assert.doesNotThrow(() => new FrameReader().push(frame(message)));
      if (message.startsWith('[')) assert.ok(Array.isArray(JSON.parse(message)), message.slice(0, 80));
    }
    for (const e of t.exchanges) assert.equal(commandName(e.request), e.expect);
    assert.deepEqual(
      t.exchanges.slice(0, 5).map((e) => e.expect),
      ['SupportedProtocols', 'UsingProtocol', 'Identify', 'Connect', 'GetWindowLayout'],
    );
    assert.ok(t.exchanges.some((e) => e.expect === 'Execute' && e.replies.some((r) => r.includes('"result":"2\\n"'))));
    // The recorder checks the recording machine's own names; here only what
    // identifies any machine's paths and domain.
    assert.doesNotMatch(text, /\/Users\/|\/home\/|[A-Z]:\\\\/);
    const identify = JSON.parse(all.find((m) => m.startsWith('["ReplyIdentify"')))[1];
    assert.deepEqual([identify.Machine, identify.User, identify.pid, identify.IPAddress], ['test-host', 'test-user', 1, '127.0.0.1']);
  });
}

test('there is one transcript for connect mode and one for Listen mode', () => {
  assert.deepEqual(fixtureFiles.sort(), ['connect-session.json', 'listen-session.json']);
});

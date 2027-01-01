#!/usr/bin/env node
/* eslint-disable global-require */
// Records the RIDE transcripts that test/_ride_fake.js replays.
//
//   npm run record:ride-fixtures
//
// A real Dyalog interpreter serves RIDE and a real Tauride connects to it
// through a recording proxy, once in connect mode and once in Listen mode,
// and executes `1+1`. Every message in each direction is captured whole (the
// RIDE_LOG protocol log truncates long messages), reduced to a transcript and
// scrubbed of anything specific to this machine.
//
// Re-record when the Dyalog version used by the tests changes, or when Ride's
// protocol messages change. It needs a built Tauride (npm run test:build), a
// Dyalog interpreter (RIDE_TEST_DYALOG or `dyalog` on PATH) and an unlocked
// desktop; macOS and Linux only.
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { FrameReader, commandName } = require('../test/_ride_fake');
const { freePort } = require('./free-port');

const outDir = path.join(__dirname, '..', 'test', 'fixtures', 'ride');

// Replacements for the values an interpreter reports about the machine it runs on.
const IDENTITY = {
  IPAddress: '127.0.0.1', Machine: 'test-host', pid: 1, Port: 0, User: 'test-user',
};

function scrubValue(value, key) {
  if (Array.isArray(value)) return value.map((v) => scrubValue(v));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubValue(v, k)]));
  }
  if (key in IDENTITY) return typeof value === typeof IDENTITY[key] ? IDENTITY[key] : value;
  return value;
}

// Text a transcript must not contain: this machine's user, host and home.
function machineSpecific(text, {
  user = os.userInfo().username, host = os.hostname(), home = os.homedir(),
} = {}) {
  const lower = text.toLowerCase();
  return [['user name', user], ['host name', host.split('.')[0]], ['home directory', home]]
    .filter(([, needle]) => needle && needle.length > 2 && lower.includes(needle.toLowerCase()))
    .map(([label]) => label);
}

// A message with its machine-specific identity fields replaced.
function scrubMessage(text) {
  if (!text.startsWith('[')) return text;
  const [name, payload] = JSON.parse(text);
  return JSON.stringify([name, scrubValue(payload)]);
}

// Reduces the captured events [{ from: 'client' | 'server', text }] to a transcript.
// Replies are attached to the client message they followed on the wire, which
// depends on how the client's messages were batched. The two handshake texts
// are the exception: the interpreter announces SupportedProtocols before it
// hears anything, and answers the client's UsingProtocol with its own, whatever
// order the packets crossed in.
function buildTranscript(events, meta) {
  const transcript = {
    format: 1, ...meta, greeting: [], exchanges: [],
  };
  const handshake = [];
  for (const { from, text } of events) {
    const message = scrubMessage(text);
    if (from === 'client') {
      transcript.exchanges.push({ expect: commandName(message), request: message, replies: [] });
    } else if (/^(SupportedProtocols|UsingProtocol)=/.test(message)) {
      handshake.push(message);
    } else if (transcript.exchanges.length) {
      transcript.exchanges[transcript.exchanges.length - 1].replies.push(message);
    } else transcript.greeting.push(message);
  }
  for (const message of handshake) {
    if (message.startsWith('SupportedProtocols=')) transcript.greeting.push(message);
    else {
      const using = transcript.exchanges.find((e) => e.expect === 'UsingProtocol');
      if (!using) throw new Error('The client never sent UsingProtocol');
      using.replies.push(message);
    }
  }
  return transcript;
}

async function connectWhenServing(port, timeout = 30000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    try {
      return await new Promise((resolve, reject) => {
        const socket = net.connect(port, '127.0.0.1', () => resolve(socket));
        socket.once('error', reject);
      });
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => { setTimeout(resolve, 200); });
    }
  }
}

// Forwards bytes between two sockets, recording the messages each side sends.
function tap(client, server, events) {
  const readers = { client: new FrameReader(), server: new FrameReader() };
  const side = (from, source, sink) => {
    source.on('data', (chunk) => {
      for (const text of readers[from].push(chunk)) events.push({ from, text });
      sink.write(chunk);
    });
    source.on('end', () => sink.end());
    source.on('error', () => sink.destroy());
  };
  side('client', client, server);
  side('server', server, client);
}

// The session log (GetLog) is replayed to every client, so the interpreter
// keeps its log in a scratch directory instead of the user's own.
function startInterpreter(dyalog, init, scratch) {
  return spawn(dyalog, ['+s', '-q', '-nokbd'], {
    detached: true,
    stdio: 'ignore',
    cwd: scratch,
    env: {
      ...process.env,
      RIDE_INIT: init,
      ENABLE_CEF: '0',
      SINGLETRACE: '1',
      CLASSICMODE: '1',
      LOG_FILE: path.join(scratch, 'dyalog*.dlf'),
    },
  });
}

async function record(mode) {
  const { TauriApplication, resolveDyalog } = require('../test/_tauri');
  const dyalog = resolveDyalog();
  const events = [];
  const proxyPort = await freePort();
  const interpreterPort = await freePort();
  const listenPort = await freePort();
  const proxy = net.createServer();
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ride-record-'));
  // Holds the accepted socket until the upstream connection exists, so that
  // bytes sent in the meantime are read after the tap is attached.
  const relay = (accepted, upstreamPort, acceptedIsServer = false) => {
    accepted.pause();
    connectWhenServing(upstreamPort).then((upstream) => {
      if (acceptedIsServer) tap(upstream, accepted, events);
      else tap(accepted, upstream, events);
    }, () => accepted.destroy());
  };
  let wrapper;
  let app;
  try {
    if (mode === 'connect') {
      wrapper = startInterpreter(dyalog, `SERVE:127.0.0.1:${interpreterPort}`, scratch);
      proxy.on('connection', (client) => relay(client, interpreterPort));
    } else {
      proxy.on('connection', (interpreter) => relay(interpreter, listenPort, true));
    }
    await new Promise((resolve) => { proxy.listen(proxyPort, '127.0.0.1', resolve); });
    const options = mode === 'connect'
      ? { src: 'se', RIDE_CONNECT: `127.0.0.1:${proxyPort}` }
      : { noSession: true, RIDE_LISTEN: `127.0.0.1:${listenPort}` };
    app = new TauriApplication(options);
    await app.start();
    if (mode === 'listen') {
      wrapper = startInterpreter(dyalog, `CONNECT:127.0.0.1:${proxyPort}`, scratch);
      await app.waitForFrontend((s) => !!s.session && s.session.promptType === 1, 'Interpreter did not connect');
    }
    const c = app.client;
    await c.execute(() => D.ide.exec(['1+1']));
    await c.waitUntil(() => c.execute(() => D.ide.promptType === 1
      && D.ide.wins[0].me.getModel().getLinesContent().some((l) => l === '2')), { timeout: 15000 });
    await app.stop();
    app = null;
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    const version = events.map((e) => e.text).find((t) => t.startsWith('["ReplyIdentify"'));
    return buildTranscript(events, {
      mode,
      interpreter: version ? JSON.parse(version)[1].version : 'unknown',
      description: mode === 'connect'
        ? 'Tauride connects to an interpreter serving RIDE, then executes 1+1.'
        : 'An interpreter connects to Tauride in Listen mode, then Tauride executes 1+1.',
    });
  } finally {
    if (app) await app.stop().catch(() => {});
    proxy.close();
    fs.rmSync(scratch, { recursive: true, force: true });
    // The interpreter was started detached, so it leads a process group of its own
    // that holds the wrapper script and the interpreter.
    if (wrapper) { try { process.kill(-wrapper.pid, 'SIGKILL'); } catch (_) { /* Already gone. */ } }
  }
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  for (const mode of ['connect', 'listen']) {
    const transcript = await record(mode);
    const text = `${JSON.stringify(transcript, null, 1)}\n`;
    const leaks = machineSpecific(text);
    if (leaks.length) {
      const lines = text.split('\n').filter((l) => machineSpecific(l).length).map((l) => l.slice(0, 300));
      throw new Error(`The ${mode} transcript still contains the ${leaks.join(', ')}; extend IDENTITY in ${path.basename(__filename)}:\n${lines.join('\n')}`);
    }
    fs.writeFileSync(path.join(outDir, `${mode}-session.json`), text);
    console.log(`${mode}: ${transcript.exchanges.length} exchanges, interpreter ${transcript.interpreter}`);
  }
}

module.exports = { buildTranscript, machineSpecific, scrubMessage };

if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });

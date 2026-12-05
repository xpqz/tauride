// Fake RIDE interpreter for connection, TLS and framing tests that must run
// without Dyalog. It replays a transcript recorded from a real interpreter
// (tools/record-ride-fixtures.js): the interpreter's opening messages, then,
// for each client message, the messages the interpreter sent in reply.
//
// Wire format: every message is a 4-byte big-endian total length, the ASCII
// magic "RIDE", then the UTF-8 payload. The length counts the 8 header bytes.
// Chunks of one batch are written one after another by design, and the
// reader, replay and fake interpreter belong together.
/* eslint-disable max-classes-per-file */
const fs = require('node:fs');
const net = require('node:net');
const tls = require('node:tls');

const HEADER = 8;
const MAGIC = 'RIDE';
const delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
// Timers run at the OS timer resolution, about 15 ms on Windows, which would stretch
// a batch cut into thousands of chunks past the test timeouts. A pause of 1 ms or
// less yields to the event loop instead; each chunk is still a separate write.
const pause = (ms) => (ms > 1 ? delay(ms) : new Promise((resolve) => { setImmediate(resolve); }));

function frame(text) {
  const body = Buffer.from(text, 'utf8');
  const out = Buffer.alloc(HEADER + body.length);
  out.writeUInt32BE(out.length, 0);
  out.write(MAGIC, 4, 'latin1');
  body.copy(out, HEADER);
  return out;
}

// Reassembles messages from arbitrarily chunked input.
class FrameReader {
  constructor() { this.buffer = Buffer.alloc(0); }

  // Returns the payload texts completed by `chunk`.
  push(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const messages = [];
    while (this.buffer.length >= HEADER) {
      const length = this.buffer.readUInt32BE(0);
      if (length < HEADER || this.buffer.toString('latin1', 4, HEADER) !== MAGIC) {
        throw new Error(`Bad RIDE frame header: ${this.buffer.subarray(0, HEADER).toString('hex')}`);
      }
      if (this.buffer.length < length) break;
      messages.push(this.buffer.toString('utf8', HEADER, length));
      this.buffer = this.buffer.subarray(length);
    }
    return messages;
  }

  get pending() { return this.buffer.length; }
}

// The command a message carries: the first element of a JSON array message,
// else the text before "=" of a handshake message.
function commandName(text) {
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed) && typeof parsed[0] === 'string') return parsed[0];
    } catch (_) { /* Not JSON: fall through to the textual form. */ }
  }
  return text.split('=')[0];
}

// A chunking policy turns the frames of one batch of messages into the byte
// chunks written to the socket, in order. The chunks always concatenate to the
// frames' bytes.
const chunking = {
  whole: (frames) => frames,
  coalesced: (frames) => (frames.length ? [Buffer.concat(frames)] : []),
  // The first `frames` frames of a connection, one byte per write; the rest whole.
  bytewise: (frames, { sent = 0, first = Infinity } = {}) => frames.flatMap((f, i) => (
    sent + i < first ? Array.from(f, (byte) => Buffer.from([byte])) : [f])),
  // The batch's bytes cut at every multiple of `size` that lies less than
  // `near` bytes from the start of a frame. The app emits one webview event
  // per read; on WebView2 a flood of them makes the WebDriver plugin miss the
  // result of a script it ran, so a large payload is cut only around
  // its header.
  every: (size, near = Infinity) => (frames) => {
    const all = Buffer.concat(frames);
    const starts = [];
    frames.reduce((offset, f) => { starts.push(offset); return offset + f.length; }, 0);
    const cuts = [0];
    for (let i = size; i < all.length; i += size) {
      if (starts.some((s) => Math.abs(i - s) < near)) cuts.push(i);
    }
    cuts.push(all.length);
    return cuts.slice(1).map((end, i) => all.subarray(cuts[i], end)).filter((c) => c.length);
  },
  // The batch's bytes cut once at each of `offsets`.
  at: (...offsets) => (frames) => {
    const all = Buffer.concat(frames);
    if (!all.length) return [];
    const inside = offsets.filter((o) => o > 0 && o < all.length).sort((a, b) => a - b);
    const cuts = [0, ...new Set(inside), all.length];
    return cuts.slice(1).map((end, i) => all.subarray(cuts[i], end));
  },
};

// Replays a transcript: { greeting: [text], exchanges: [{ expect, request, replies: [text] }] }.
class Replay {
  constructor(transcript) {
    const valid = transcript && Array.isArray(transcript.greeting)
      && Array.isArray(transcript.exchanges);
    if (!valid) throw new Error('Invalid RIDE transcript');
    this.transcript = transcript;
    this.pending = transcript.exchanges.map((exchange) => ({ ...exchange }));
    this.received = [];
    this.unexpected = [];
  }

  // The messages the interpreter sends before the client has said anything.
  greeting() { return [...this.transcript.greeting]; }

  // The messages sent in reply to a client message. A message is matched by
  // command name to the earliest unanswered exchange recording that command;
  // one the transcript has no exchange for is kept in `unexpected` and gets no reply.
  reply(text) {
    const name = commandName(text);
    this.received.push(text);
    const index = this.pending.findIndex((exchange) => exchange.expect === name);
    if (index < 0) { this.unexpected.push(text); return []; }
    const [exchange] = this.pending.splice(index, 1);
    return [...exchange.replies];
  }

  // Commands the transcript records that the client has not sent.
  get unanswered() { return this.pending.map((exchange) => exchange.expect); }
}

function loadTranscript(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

// A fake interpreter. Options:
//   transcript  the transcript object to replay
//   tls         { cert, key, ca?, requestCert? } PEM texts: serve over TLS
//   chunking    policy for outgoing bytes (see `chunking`), default whole frames
//   byteFrames  with `chunking.bytewise`: how many opening frames to split
//   chunkDelay  ms between chunks of one batch (default 1), so that the
//               receiver is likely to see them as separate reads
//   greet       send the greeting on connection (default true)
class FakeInterpreter {
  constructor(options) {
    this.options = {
      chunking: chunking.whole, chunkDelay: 1, greet: true, ...options,
    };
    this.replays = [];
    this.sockets = new Set();
    this.tlsErrors = [];
    this.clientCertificates = [];
    this.waiters = [];
    this.connections = 0;
    this.server = null;
  }

  get replay() { return this.replays[this.replays.length - 1]; }

  get received() { return this.replays.flatMap((r) => r.received); }

  get unexpected() { return this.replays.flatMap((r) => r.unexpected); }

  // Resolves with the port the fake serves on.
  async listen(host = '127.0.0.1', port = 0) {
    const accept = (socket) => this.accept(socket);
    this.server = this.options.tls
      ? tls.createServer({
        cert: this.options.tls.cert,
        key: this.options.tls.key,
        ca: this.options.tls.ca,
        requestCert: !!this.options.tls.requestCert,
        rejectUnauthorized: !!this.options.tls.requestCert,
      }, accept)
      : net.createServer(accept);
    this.server.on('tlsClientError', (error) => this.tlsErrors.push(error));
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, host, resolve);
    });
    this.port = this.server.address().port;
    return this.port;
  }

  // Listen mode: the interpreter connects to the client, retrying while the
  // client is not yet listening.
  async dial(host, port, { timeout = 30000 } = {}) {
    const deadline = Date.now() + timeout;
    for (;;) {
      try {
        const socket = await new Promise((resolve, reject) => {
          const s = this.options.tls
            ? tls.connect({
              host, port, ca: this.options.tls.ca, rejectUnauthorized: false,
            })
            : net.connect({ host, port });
          s.once(this.options.tls ? 'secureConnect' : 'connect', () => resolve(s));
          s.once('error', reject);
        });
        this.accept(socket);
        return socket;
      } catch (error) {
        if (Date.now() > deadline) throw new Error(`Could not connect to ${host}:${port}: ${error.message}`);
        await delay(100);
      }
    }
  }

  accept(socket) {
    this.connections += 1;
    this.sockets.add(socket);
    socket.setNoDelay(true);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => {});
    if (socket.getPeerCertificate && this.options.tls && this.options.tls.requestCert) {
      this.clientCertificates.push(socket.getPeerCertificate());
    }
    const replay = new Replay(this.options.transcript);
    this.replays.push(replay);
    const reader = new FrameReader();
    const state = { sent: 0 };
    let queue = Promise.resolve();
    const emit = (texts) => {
      queue = queue.then(() => this.write(socket, texts, state));
      return queue;
    };
    socket.on('data', (chunk) => {
      let texts;
      try {
        texts = reader.push(chunk);
      } catch (error) {
        this.framingError = error;
        socket.destroy();
        return;
      }
      texts.forEach((text) => {
        emit(replay.reply(text));
        this.notify();
      });
    });
    if (this.options.greet) emit(replay.greeting());
    return replay;
  }

  async write(socket, texts, state) {
    if (!texts.length) return;
    const frames = texts.map(frame);
    const chunks = this.options.chunking(frames, {
      sent: state.sent,
      first: this.options.byteFrames,
    });
    state.sent += frames.length;
    for (let i = 0; i < chunks.length; i += 1) {
      if (socket.destroyed) return;
      if (i > 0 && this.options.chunkDelay) await pause(this.options.chunkDelay);
      await new Promise((resolve) => { socket.write(chunks[i], resolve); });
    }
  }

  // Sends messages that are not part of the transcript, on the newest connection.
  async send(...texts) {
    const socket = [...this.sockets].pop();
    if (!socket) throw new Error('No client is connected');
    await this.write(socket, texts, { sent: Infinity });
  }

  // Resolves once the client has sent a message of the given command.
  waitForMessage(name, { timeout = 15000 } = {}) {
    const seen = () => this.received.some((text) => commandName(text) === name);
    if (seen()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Client did not send ${name}; received: ${this.received.map(commandName)}`));
      }, timeout);
      this.waiters.push(() => {
        if (!seen()) return false;
        clearTimeout(timer);
        resolve();
        return true;
      });
    });
  }

  notify() { this.waiters = this.waiters.filter((check) => !check()); }

  // Ends the connection from the interpreter's side.
  dropConnections() { this.sockets.forEach((socket) => socket.end()); }

  async close() {
    this.sockets.forEach((socket) => socket.destroy());
    if (this.server) await new Promise((resolve) => { this.server.close(resolve); });
  }
}

module.exports = {
  FakeInterpreter, FrameReader, Replay, chunking, commandName, frame, loadTranscript,
};

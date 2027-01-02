// Starts the Dyalog interpreter many times as Ride does, and counts the starts that it does not
// survive. Needs only Node 22 and an interpreter.
//   node start.js <connect|http> <seconds> <parallel> [interpreter]
// FILES=0: request no files but the page itself. SHORT=1: send only the five opening messages.
// connect: RIDE_INIT=CONNECT, as the desktop app starts it. http: RIDE_INIT=HTTP, with a page's
// requests for files before and while its WebSocket opens.
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const [mode, seconds, parallel, exe = 'dyalog'] = process.argv.slice(2);
const until = Date.now() + seconds * 1000;
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const count = { starts: 0, ready: 0, silent: 0, silentBeforeIdentify: 0, portTaken: 0 };
const crashes = [];
const FIRST = [
  'SupportedProtocols=2', 'UsingProtocol=2', '["Identify",{"apiVersion":1,"identity":1}]',
  '["Connect",{"remoteId":2}]', '["GetWindowLayout",{}]',
];
const NEXT = [
  '["GetSyntaxInformation",{}]', '["GetLanguageBar",{}]',
  '["GetConfiguration",{"names":["AUTO_PAUSE_THREADS"]}]',
  '["Subscribe",{"status":["statusfields"]}]', '["GetLog",{"format":"json"}]',
  '["Subscribe",{"status":["statusfields","stack"]}]',
  '["Subscribe",{"status":["statusfields","stack","threads"]}]',
  '["Execute",{"trace":0,"text":"      1+1\\n"}]', '["GetSIStack",{}]', '["GetThreads",{}]',
];
const freePort = () => new Promise((ok) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});
const frame = (text) => {
  const body = Buffer.from(`RIDE${text}`);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(body.length + 4);
  return Buffer.concat([head, body]);
};

async function once(n) {
  count.starts += 1;
  const t0 = Date.now();
  const log = [];
  const note = (x) => { log.push(`${Date.now() - t0} ${x.slice(0, 120)}`); };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'start-'));
  let prompt;
  const ready = new Promise((ok) => { prompt = ok; });
  let inbox = '';
  const got = (x) => {
    note(`recv ${x}`);
    inbox += x;
    if (/\["SetPromptType",\{"type":1\}\]/.test(x)) prompt('ready');
  };
  const gap = [0, 0, 20, 100][n % 4]; // the longest pause between two messages
  const talk = async (send) => {
    FIRST.forEach((x) => { note(`send ${x}`); send(x); });
    for (const x of process.env.SHORT === '1' ? [] : NEXT) { if (gap) await sleep(Math.random() * gap); note(`send ${x}`); send(x); }
  };
  const port = await freePort();
  let server;
  if (mode === 'connect') {
    server = net.createServer((s) => {
      let buf = Buffer.alloc(0);
      s.on('error', () => {});
      s.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        while (buf.length >= 4 && buf.length >= buf.readUInt32BE(0)) {
          const size = buf.readUInt32BE(0);
          got(buf.subarray(8, size).toString());
          buf = buf.subarray(size);
        }
      });
      talk((x) => { if (!s.destroyed) s.write(frame(x)); });
    });
    await new Promise((ok) => { server.listen(port, '127.0.0.1', ok); });
  }
  const child = spawn(exe, mode === 'connect' ? ['+s', '-q', '-nokbd'] : ['+s', '-q'], {
    cwd: dir,
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      LOG_FILE: path.join(dir, 'dyalog*.dlf'),
      SINGLETRACE: '1',
      TRACE_ON_ERROR: '1',
      ENABLE_CEF: '0',
      DYALOG_LINEEDITOR_MODE: '1',
      RIDE_INIT: mode === 'connect' ? `CONNECT:127.0.0.1:${port}` : `HTTP:127.0.0.1:${port}`,
    },
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const ended = new Promise((ok) => { child.on('exit', (code, signal) => ok({ code, signal })); child.on('error', (e) => ok({ code: e.message })); });
  let ws;
  if (mode === 'http') {
    (async () => {
      const base = `http://127.0.0.1:${port}/`;
      const get = (x) => fetch(base + x).then((r) => r.arrayBuffer()).catch(() => null);
      while (!await get('') && Date.now() - t0 < 20000) await sleep(20);
      note('serving');
      const files = process.env.FILES === '0' ? [] : ['index.html', 'style/ride.css', 'lib/jquery.min.js', 'src/init.js', 'src/ide.js', 'style/fonts/APL387.woff'];
      const loads = Promise.all(files.map(get));
      if (n % 2) await loads;
      ws = new WebSocket(`ws://127.0.0.1:${port}`);
      ws.onmessage = (x) => got(x.data);
      ws.onerror = () => {};
      ws.onopen = () => talk((x) => { if (ws.readyState === 1) ws.send(x); });
    })();
  }
  const first = await Promise.race([ready, ended, sleep(30000).then(() => 'silent')]);
  // It can also end just after the first prompt.
  const last = first === 'ready' ? await Promise.race([ended, sleep(400).then(() => 'ready')]) : first;
  if (typeof last === 'string') count[last] += 1;
  else if (/port \(\d+\) is not available/.test(out)) count.portTaken += 1;
  else {
    crashes.push(last);
    console.log(`#### CRASH start ${n}, gap ${gap}, after ${Date.now() - t0} ms: ${JSON.stringify(last)}\n${log.join('\n')}\n${out.slice(-300)}`);
  }
  if (last === 'silent' && !/ReplyIdentify/.test(inbox)) count.silentBeforeIdentify += 1;
  if (last === 'silent') console.log(`#### SILENT start ${n}, gap ${gap}\n${log.join('\n')}`);
  try { process.kill(-child.pid, 'SIGKILL'); } catch { /* ended */ }
  await ended;
  ws && ws.close();
  server && server.close();
  if (typeof last === 'string') fs.rmSync(dir, { recursive: true, force: true });
}

(async () => {
  let n = 0;
  await Promise.all(Array.from({ length: +parallel }, async () => { while (Date.now() < until) { n += 1; await once(n); } }));
  console.log(`#### TOTAL ${mode} parallel=${parallel} ${JSON.stringify(count)} crashes=${crashes.length}`);
  process.exit(0);
})();

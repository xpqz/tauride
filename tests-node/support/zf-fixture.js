// A stand-in for the Dyalog launcher in zero-footprint tests. Like the
// interpreter, it serves HTTP on the port RIDE_INIT names, from the RIDEapp
// directory beside it; without that directory every request gets 'ok'. It
// prints its pid and working directory on stdout.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const LAUNCHER = `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const port = +process.env.RIDE_INIT.split(':').pop();
require('http').createServer((q, r) => {
  const file = path.join(__dirname, 'RIDEapp', q.url === '/' ? 'index.html' : q.url);
  fs.readFile(file, (e, body) => {
    if (e) { r.end('ok'); return; }
    if (file.endsWith('.html')) r.setHeader('Content-Type', 'text/html');
    r.end(body);
  });
}).listen(port, '127.0.0.1');
console.log('fixture pid ' + process.pid);
console.log('fixture cwd ' + process.cwd());
`;

// Writes the launcher as <dir>/dyalog and returns its path; mode 0o644 makes
// it one that cannot be run.
const writeLauncher = (dir, mode = 0o755) => {
  const launcher = path.join(dir, 'dyalog');
  fs.writeFileSync(launcher, LAUNCHER, { mode });
  return launcher;
};

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen({ host: '127.0.0.1', port: 0 }, () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

module.exports = { writeLauncher, freePort };

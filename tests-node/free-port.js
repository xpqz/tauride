const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const net = require('node:net');
const { execFileSync } = require('node:child_process');
const { freePort, FIRST, LAST } = require('../tools/free-port');

const listen = (port) => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(port, '127.0.0.1', () => resolve(server));
});

test('a free port is one that the system does not give to other programs', async () => {
  const port = await freePort();
  assert.ok(port >= FIRST && port <= LAST);
  let first;
  if (process.platform === 'linux') {
    first = +fs.readFileSync('/proc/sys/net/ipv4/ip_local_port_range', 'utf8').split(/\s+/)[0];
  } else if (process.platform === 'darwin') {
    first = +execFileSync('/usr/sbin/sysctl', ['-n', 'net.inet.ip.portrange.first']);
  } else first = 49152;
  assert.ok(LAST < first, `the system gives out ports from ${first}`);
});

test('a port in use is passed over', async (t) => {
  const port = await freePort();
  // The next port in turn, unless another program has it already, which serves as well.
  const server = await listen(port === LAST ? FIRST : port + 1).catch(() => null);
  if (server) t.after(() => server.close());
  const other = await freePort();
  assert.notStrictEqual(other, port === LAST ? FIRST : port + 1);
  (await listen(other)).close();
});

test('ports asked for together differ', async () => {
  const ports = await Promise.all(Array.from({ length: 20 }, freePort));
  assert.strictEqual(new Set(ports).size, 20);
});

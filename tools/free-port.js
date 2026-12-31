const net = require('node:net');

// Systems give ports from 32768 up (49152 on macOS and Windows) to outgoing connections and to
// servers that listen on port 0. A port from that range can be taken between the moment it is found
// free and the moment its user listens on it, so these ports are chosen below it.
const FIRST = 20000;
const LAST = 32767;

const isFree = (port) => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', (e) => {
    // Windows reserves some ranges, which gives EACCES.
    if (e.code === 'EADDRINUSE' || e.code === 'EACCES') resolve(false);
    else reject(e);
  });
  server.listen(port, '127.0.0.1', () => { server.close(() => resolve(true)); });
});

// Processes start at different places, and a process does not give out a port twice until it has
// been through the range.
let next = FIRST + Math.floor(Math.random() * (LAST - FIRST + 1));

// A loopback port on which another program can listen.
const freePort = async () => {
  for (let tries = 0; tries <= LAST - FIRST; tries += 1) {
    const port = next;
    next = port === LAST ? FIRST : port + 1;
    if (await isFree(port)) return port;
  }
  throw new Error(`No free port from ${FIRST} to ${LAST}`);
};

module.exports = { freePort, FIRST, LAST };

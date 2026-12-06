const net = require('node:net');

// UI test apps on one desktop take the OS focus from each other, so only one
// may run at a time. The lock is a loopback TCP port that the harness listens
// on while its app runs. The OS lets one socket at a time listen on a port,
// whichever thread or process asks first, and frees it when the holder ends
// however it ends, so a crashed run never leaves the lock taken. Node creates
// the socket close-on-exec, so the app it starts does not inherit it.

const RUN_SERIALLY = 'Run UI test files with `npm test -- <files>`, which runs one app at a time.';

// One port per desktop the apps appear on: each X or Wayland display on Linux,
// the one desktop elsewhere. TAURIDE_UI_APP_LOCK_PORT names another port; 0
// takes any free port and so never contends, for fixture apps that show no
// windows.
const BASE_PORT = 47613;
function lockPort(env = process.env, platform = process.platform) {
  if (env.TAURIDE_UI_APP_LOCK_PORT !== undefined) return Number(env.TAURIDE_UI_APP_LOCK_PORT);
  // GTK opens a Wayland window when WAYLAND_DISPLAY is set, unless
  // GDK_BACKEND=x11 sends it to the X display.
  const wayland = env.GDK_BACKEND !== 'x11' && env.WAYLAND_DISPLAY;
  const display = platform === 'linux' && (wayland || env.DISPLAY);
  if (!display) return BASE_PORT;
  let hash = 0;
  for (const ch of display) hash = (hash * 31 + ch.charCodeAt(0)) % 997;
  return BASE_PORT + 1 + hash;
}

class DesktopLock {
  constructor(port = lockPort()) {
    this.port = port;
    this.holder = null;
    this.server = null;
  }

  // Takes the lock for `app`, or rejects if another app holds it. A repeated
  // call for `app` while its claim is pending shares that claim's outcome;
  // releasing `app` before the claim completes rejects it.
  acquire(app) {
    if (this.holder === app) return this.claim;
    if (this.holder) {
      return Promise.reject(new Error(`A Tauride UI test app is already running in this process. ${RUN_SERIALLY}`));
    }
    this.holder = app;
    const server = net.createServer();
    this.claim = new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen({ host: '127.0.0.1', port: this.port, exclusive: true }, resolve);
    }).then(() => {
      server.unref();
      if (this.holder !== app) {
        server.close();
        throw new Error('The UI test app lock was released before it was taken');
      }
      this.server = server;
    }, (error) => {
      if (this.holder === app) this.holder = null;
      if (error.code !== 'EADDRINUSE') throw error;
      throw new Error(`Another Tauride UI test app is already running on this desktop (port ${this.port} is in use). ${RUN_SERIALLY}`);
    });
    return this.claim;
  }

  // Frees the lock if `app` holds it or is claiming it.
  release(app) {
    if (this.holder !== app) return;
    this.holder = null;
    const { server } = this;
    this.server = null;
    if (server) server.close();
  }
}

module.exports = { DesktopLock, lockPort, BASE_PORT };

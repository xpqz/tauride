// Node.js and Electron compatibility layer for RIDE under Tauri.
//
// Injected (after window.__RIDE__, the startup payload from Rust) into every
// RIDE window before its own scripts run. RIDE's frontend was written for
// Electron with nodeIntegration: it calls require(), process, Buffer and
// @electron/remote directly. This file provides the subset RIDE uses, backed
// by the Rust side through two channels:
//   - sync(): synchronous XHR to the ridesync:// scheme, for APIs RIDE calls
//     synchronously (fs.*Sync, window getters, dialogs);
//   - Tauri invoke/events, for asynchronous work (sockets, processes).
/* eslint-disable max-classes-per-file -- one injected script re-implements several Node classes */
(function rideShim() {
  if (window.__RIDE_SHIM__) return;
  window.__RIDE_SHIM__ = true;
  const R = window.__RIDE__;
  // tauri/shim_core.js, injected ahead of this script
  const core = window.__rideShimCore;

  // ---------------------------------------------------------------- logging
  const { fmt } = core;
  const rlog = (level, ...a) => {
    try {
      const { label } = window.__TAURI_INTERNALS__.metadata.currentWindow;
      window.__TAURI_INTERNALS__.invoke('log', { level, msg: `${label} ${window.location.pathname}${window.location.search} ${a.map(fmt).join(' ')}` });
    } catch (e) { /* the IPC is not up yet */ }
  };
  window.addEventListener('error', (e) => rlog('error', `${e.message} at ${e.filename}:${e.lineno}:${e.colno}`, e.error || ''));
  window.addEventListener('unhandledrejection', (e) => rlog('error', 'unhandled rejection:', e.reason));
  // A copy or cut of an empty selection leaves the clipboard alone. WebKitGTK
  // 2.52 otherwise takes the clipboard with no data when execCommand copies
  // nothing, as Edit › Copy does (#232). Handlers that supply their own data,
  // such as Monaco's, cancel the event first and are unaffected.
  const nothingSelected = () => {
    const el = document.activeElement;
    if (el && typeof el.selectionStart === 'number' && el.selectionStart !== null) return el.selectionStart === el.selectionEnd;
    const s = document.getSelection();
    return !s || s.isCollapsed;
  };
  ['copy', 'cut'].forEach((type) => window.addEventListener(type, (e) => {
    if (!e.defaultPrevented && nothingSelected()) e.preventDefault();
  }));
  ['error', 'warn'].forEach((k) => {
    // eslint-disable-next-line no-console -- the wrapper forwards console output to the host log
    const orig = console[k];
    // eslint-disable-next-line no-console -- the wrapper forwards console output to the host log
    console[k] = (...a) => { rlog(`console.${k}`, ...a); orig.apply(console, a); };
  });
  window.__rideLog = rlog;

  // ------------------------------------------------------------ sync bridge
  // WebView2 serves custom schemes as http://<scheme>.localhost, not
  // <scheme>://localhost.
  const schemeUrl = (scheme) => core.schemeUrl(R.platform, scheme);
  // POST bodies reach custom schemes on current WebKitGTK; the query form is
  // the fallback for engines that drop them.
  let useQuery = false;
  const syncRaw = (op, args) => {
    const x = new XMLHttpRequest();
    const json = JSON.stringify(args || {});
    if (useQuery) {
      x.open('GET', `${schemeUrl('ridesync')}/${op}?a=${encodeURIComponent(json)}`, false);
      x.send();
    } else {
      x.open('POST', `${schemeUrl('ridesync')}/${op}`, false);
      x.setRequestHeader('Content-Type', 'application/json');
      x.send(json);
    }
    return JSON.parse(x.responseText);
  };
  try {
    const probe = syncRaw('fs/exists', { path: '/' });
    if (probe.err && probe.err.code === 'EINVAL') useQuery = true;
  } catch (e) { rlog('error', 'sync bridge probe failed', e); }
  // WebKit reports exceptions thrown from injected scripts as an opaque
  // "Script error.", so failures are logged here before they propagate.
  const sync = (op, args) => {
    const r = syncRaw(op, args);
    if (r.err) {
      const { error, expected } = core.syncError(op, r.err);
      if (!expected) rlog('warn', `sync ${op} failed:`, r.err);
      throw error;
    }
    return r.ok;
  };
  window.__rideSync = sync;

  // ----------------------------------------------------------- EventEmitter
  const { EventEmitter } = core;
  window.__rideEventEmitter = EventEmitter;

  // ------------------------------------------------------------------- path
  const path = core.createPath(() => R.cwd);

  // ---------------------------------------------------------------- process
  // Sessions: one process runs several, each in a window whose id is
  // k * 1e6 + 1 for session k (src-tauri/src/win.rs); a session's helper
  // windows have ids in its range. A session window opened for a new
  // session takes the environment overrides it was opened with, as the
  // RIDE process Electron spawned for a session took its environment.
  const { SESSION_SPAN } = core;
  const { labelId, sessionLabelOf } = core;
  try {
    const { label } = window.__TAURI_INTERNALS__.metadata.currentWindow;
    if (label !== 'main' && labelId(label) % SESSION_SPAN === 1) {
      Object.assign(R.env, sync('session/env', { label }) || {});
    }
  } catch (e) { rlog('error', 'session environment:', e); }
  // R.platform is Rust's OS name; Ride tests Node's (win32, darwin, linux).
  const nodePlatform = core.nodePlatform(R.platform);
  const proc = new EventEmitter();
  Object.assign(proc, {
    env: R.env,
    argv: R.argv,
    pid: R.pid,
    execPath: R.paths.exe,
    platform: nodePlatform,
    arch: R.arch,
    // No `electron` key and no process.type: Monaco's loader treats a page
    // with both as an Electron renderer and loads its modules through Node.
    versions: { tauri: R.versions.tauri, webkit: navigator.userAgent },
    cwd: () => R.cwd,
    nextTick: (f, ...a) => queueMicrotask(() => f(...a)),
    exit: () => window.close(),
  });
  window.process = proc;
  window.__dirname = '';
  window.global = window;

  // ------------------------------------------------------- module loading
  // CommonJS modules come from the registry tauri/stage.js writes into
  // tauri-modules.js (window.__rideModules, keyed by absolute path, plus
  // window.__ridePackages mapping package names to their main file): the
  // pages' CSP forbids evaluating fetched source.
  const builtins = {};
  const cache = {};
  const registry = () => window.__rideModules || {};
  function loadModule(url) {
    if (cache[url]) return cache[url].exports;
    const module = { exports: {} };
    cache[url] = module;
    const dir = path.dirname(url);
    // eslint-disable-next-line no-use-before-define -- requireFrom and loadModule call each other
    registry()[url](module, module.exports, (id) => requireFrom(id, dir), dir, url);
    return module.exports;
  }
  function resolveFile(base) {
    return [base, `${base}.js`, `${base}/index.js`].find((c) => registry()[c]) || null;
  }
  function requireFrom(id, dir) {
    if (Object.prototype.hasOwnProperty.call(builtins, id)) {
      const b = builtins[id];
      if (typeof b === 'function' && b.lazy) {
        builtins[id] = b();
        return builtins[id];
      }
      return b;
    }
    const url = /^(\.{1,2})?\//.test(id)
      ? resolveFile(path.normalize(id.startsWith('/') ? id : `${dir}/${id}`))
      : (window.__ridePackages || {})[id] || null;
    if (!url) throw Object.assign(new Error(`Cannot find module '${id}'`), { code: 'MODULE_NOT_FOUND' });
    return loadModule(url);
  }
  const lazy = (f) => Object.assign(f, { lazy: true });
  window.require = (id) => {
    try { return requireFrom(id, '/'); } catch (e) { rlog('error', `require('${id}') failed:`, e); throw e; }
  };

  builtins.buffer = lazy(() => loadModule((window.__ridePackages || {}).buffer));
  Object.defineProperty(window, 'Buffer', {
    configurable: true,
    get() { const { Buffer } = window.require('buffer'); Object.defineProperty(window, 'Buffer', { value: Buffer, writable: true }); return Buffer; },
  });

  // --------------------------------------------------------------------- fs
  const { toText, encOf } = core;
  const stat = (p) => {
    const s = sync('fs/stat', { path: p });
    return {
      size: s.size,
      mtimeMs: s.mtimeMs,
      mtime: new Date(s.mtimeMs),
      ctime: new Date(s.ctimeMs),
      isFile: () => s.isFile,
      isDirectory: () => s.isDirectory,
    };
  };
  const fs = {
    readFileSync(p, o) { const s = sync('fs/readFile', { path: p }); return encOf(o) ? s : Buffer.from(s); },
    writeFileSync(p, d, o) { sync('fs/writeFile', { path: p, data: toText(d), mode: o && typeof o === 'object' ? o.mode : undefined }); },
    appendFileSync(p, d, o) { sync('fs/appendFile', { path: p, data: toText(d), mode: o && typeof o === 'object' ? o.mode : undefined }); },
    existsSync: (p) => sync('fs/exists', { path: p }),
    statSync: stat,
    lstatSync: stat,
    readdirSync: (p) => sync('fs/readdir', { path: p }),
    // o: a mode number, or {recursive, mode}.
    mkdirSync(p, o) {
      const mode = typeof o === 'number' ? o : o && o.mode;
      sync('fs/mkdir', { path: p, recursive: !!(o && o.recursive), mode });
    },
    unlinkSync(p) { sync('fs/unlink', { path: p }); },
    rmdirSync(p) { sync('fs/rmdir', { path: p }); },
    rmSync(p, o) { try { sync('fs/unlink', { path: p }); } catch (e) { if (!(o && o.force && e.code === 'ENOENT')) throw e; } },
    renameSync(p, to) { sync('fs/rename', { path: p, to }); },
  };
  const later = (cb, f) => setTimeout(() => {
    let r;
    try { r = f(); } catch (e) { cb(e); return; } cb(null, r);
  });
  fs.readFile = (p, options, callback) => {
    const [o, cb] = typeof options === 'function' ? [undefined, options] : [options, callback];
    later(cb, () => fs.readFileSync(p, o));
  };
  fs.writeFile = (p, d, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    later(cb || (() => {}), () => fs.writeFileSync(p, d));
  };
  fs.appendFile = (p, d, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    later(cb || (() => {}), () => fs.appendFileSync(p, d));
  };
  builtins.fs = fs;

  // --------------------------------------------- os, querystring, os-locale
  builtins.path = path;
  builtins.os = {
    homedir: () => R.paths.home,
    tmpdir: () => R.paths.temp,
    networkInterfaces: () => R.networkInterfaces,
    platform: () => nodePlatform,
    arch: () => R.arch,
    hostname: () => R.env.HOSTNAME || 'localhost',
    EOL: '\n',
  };
  builtins.querystring = core.querystring;
  builtins['os-locale'] = { sync: () => core.localeId(R.locale) };
  builtins['@electron/remote/main'] = { enable() {}, initialize() {} };

  // ------------------------------------------------------- Tauri plumbing
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const tev = () => window.__TAURI__.event;
  const thisWindow = () => window.__TAURI__.window.getCurrentWindow();
  const currentLabel = () => window.__TAURI_INTERNALS__.metadata.currentWindow.label;
  const currentId = () => labelId(currentLabel());
  // This window's session window: itself, or the one its helper serves.
  const sessionLabel = () => sessionLabelOf(currentLabel());
  const sessionWebview = () => new window.__TAURI__.webviewWindow.WebviewWindow(
    sessionLabel(),
    { skip: true },
  );

  // --------------------------------------------------------------- node-ipc
  // node-ipc's API over Tauri events addressed to window labels: a session
  // window serves, its helper windows are its clients. A socket is the
  // sending window's label. The server listens before it creates any client
  // window, so a client is connected as soon as its own listener is.
  const ipc = {
    config: {
      appspace: '', id: '', retry: 1500, silent: true, logInColor: false,
    },
    of: {},
    server: null,
    log() {},
  };
  const IPC_EVENT = 'ride-ipc';
  const myLabel = () => window.__TAURI_INTERNALS__.metadata.currentWindow.label;
  const ipcListen = (cb) => tev().listen(IPC_EVENT, ({ payload }) => cb(payload), {
    target: { kind: 'WebviewWindow', label: myLabel() },
  });
  const ipcSend = (label, msg) => tev().emitTo({ kind: 'WebviewWindow', label }, IPC_EVENT, msg);
  class IpcServer extends EventEmitter {
    start() {
      this.clients = new Set();
      this._un = ipcListen(({ from, event, data }) => {
        this.clients.add(from);
        EventEmitter.prototype.emit.call(this, event, data, { label: from });
      });
      return this._un;
    }

    // eslint-disable-next-line class-methods-use-this -- node-ipc's server API takes the socket
    emit(socket, event, data) { ipcSend(socket.label, { event, data }); }

    broadcast(event, data) { this.clients.forEach((label) => ipcSend(label, { event, data })); }

    stop() { if (this._un) this._un.then((f) => f()); }
  }
  class IpcClient extends EventEmitter {
    _start() {
      this._un = ipcListen(
        ({ event, data }) => EventEmitter.prototype.emit.call(this, event, data),
      );
      this._un.then(() => EventEmitter.prototype.emit.call(this, 'connect'));
    }

    // eslint-disable-next-line class-methods-use-this -- node-ipc's client API
    emit(event, data) { ipcSend(sessionLabel(), { from: myLabel(), event, data }); }

    _stop() { if (this._un) this._un.then((f) => f()); }
  }
  ipc.serve = (cb) => { ipc.server = new IpcServer(); if (cb) cb(); };
  ipc.connectTo = (id, cb) => {
    const c = new IpcClient();
    ipc.of[id] = c;
    if (cb) cb();
    c._start();
  };
  ipc.disconnect = (id) => { if (ipc.of[id]) { ipc.of[id]._stop(); delete ipc.of[id]; } };
  ipc.default = ipc;
  builtins['node-ipc'] = ipc;

  // -------------------------------------------------------------------- net
  // Sockets and servers live in Rust (src-tauri/src/net.rs) under ids this
  // side chooses, so listeners attach before the async work completes. Data
  // received before a 'data' listener exists is held back, as Node's paused
  // streams do; RIDE attaches its listener only once connected.
  let seq = 0;
  const newId = (kind) => {
    seq += 1;
    return `${window.__TAURI_INTERNALS__.metadata.currentWindow.label}:${kind}${seq}`;
  };
  const { nodeErr } = core;
  const sockets = new Map();
  const servers = new Map();
  let netEvents = null;
  const netReady = () => {
    if (!netEvents) {
      netEvents = tev().listen('ride-net', ({ payload: p }) => {
        const t = sockets.get(p.id) || servers.get(p.id);
        if (t) t._event(p);
      });
    }
    return netEvents;
  };
  class Socket extends EventEmitter {
    constructor(id) {
      super();
      this._id = id || newId('s');
      this._held = [];
      this.destroyed = false;
      this.connecting = false;
      sockets.set(this._id, this);
    }

    on(n, f) {
      super.on(n, f);
      if (n === 'data') this._flush();
      return this;
    }

    // Held data goes out once the socket is connected and has a listener.
    _flush() {
      if (!this._held.length || this.connecting || !this.listenerCount('data')) return;
      const held = this._held;
      this._held = [];
      queueMicrotask(() => held.forEach((p) => this._event(p)));
    }

    _event(p) {
      if ((p.event === 'data' || p.event === 'end')
        && (this.connecting || !this.listenerCount('data') || this._held.length)) {
        this._held.push(p);
        return;
      }
      if (p.event === 'data') this.emit('data', Buffer.from(p.data, 'base64'));
      else if (p.event === 'end') this.emit('end');
      else if (p.event === 'error') this._fail(nodeErr(p.error));
      else if (p.event === 'close') {
        this.destroyed = true;
        sockets.delete(this._id);
        // An ssh2 exec stream closes with the command's exit code and signal.
        if ('code' in p) this.emit('close', p.code, p.signal);
        else this.emit('close', false);
      }
    }

    // As in Node, a socket emits at most one 'error', and none once destroyed.
    _fail(e) {
      if (this.destroyed || this._errored) return;
      this._errored = true;
      this.emit('error', e);
    }

    write(d, enc, cb) {
      const done = typeof enc === 'function' ? enc : cb;
      if (this.destroyed) {
        const e = nodeErr({ code: 'ERR_STREAM_DESTROYED', message: 'Cannot call write after a stream was destroyed' });
        if (done) queueMicrotask(() => done(e));
        return false;
      }
      const buf = typeof d === 'string' ? Buffer.from(d, typeof enc === 'string' ? enc : 'utf8') : Buffer.from(d);
      invoke('net_write', { id: this._id, data: buf.toString('base64') }).then(
        () => done && done(),
        (x) => {
          const e = nodeErr({ code: 'EPIPE', message: String(x) });
          if (done) done(e);
          this._fail(e);
        },
      );
      return true;
    }

    end(d) { if (d) this.write(d); invoke('net_end', { id: this._id, destroy: false }); return this; }

    destroy() { this.destroyed = true; invoke('net_end', { id: this._id, destroy: true }); return this; }

    address() { return { address: this.localAddress, port: this.localPort }; }

    setNoDelay() { return this; }

    setKeepAlive() { return this; }

    setTimeout() { return this; }

    setEncoding() { return this; }

    ref() { return this; }

    unref() { return this; }
  }
  const connect = (...a) => {
    let o;
    if (a[0] && typeof a[0] === 'object') [o] = a;
    else o = { port: a[0], host: typeof a[1] === 'string' ? a[1] : undefined };
    const cb = a.find((f) => typeof f === 'function');
    const s = new Socket();
    s.connecting = true;
    if (cb) s.once('connect', cb);
    netReady()
      .then(() => invoke('net_connect', { id: s._id, host: o.host || 'localhost', port: +o.port }))
      .then((info) => {
        Object.assign(s, info);
        s.connecting = false;
        s.emit('connect');
        s.emit('ready');
        s._flush();
      }, (e) => {
        s.connecting = false;
        sockets.delete(s._id);
        s.emit('error', nodeErr(e));
        s.emit('close', true);
      });
    return s;
  };
  class Server extends EventEmitter {
    constructor(cb) {
      super();
      this._id = newId('l');
      this.listening = false;
      if (cb) this.on('connection', cb);
      servers.set(this._id, this);
    }

    _event(p) {
      if (p.event === 'connection') {
        const c = new Socket(p.conn);
        c.remoteAddress = p.remoteAddress;
        c.remotePort = p.remotePort;
        this.emit('connection', c);
      } else if (p.event === 'error') this.emit('error', nodeErr(p.error));
      else if (p.event === 'close') { servers.delete(this._id); this.emit('close'); }
    }

    listen(...a) {
      let port = a[0];
      let host = typeof a[1] === 'string' ? a[1] : '';
      if (port && typeof port === 'object') { host = port.host || ''; port = port.port; }
      const cb = a.find((f) => typeof f === 'function');
      if (cb) this.once('listening', cb);
      netReady()
        .then(() => invoke('net_listen', { id: this._id, host, port: +port || 0 }))
        .then((addr) => { this._addr = addr; this.listening = true; this.emit('listening'); }, (e) => this.emit('error', nodeErr(e)));
      return this;
    }

    address() { return this._addr || null; }

    close(cb) {
      if (cb) this.once('close', cb);
      this.listening = false;
      invoke('net_close_server', { id: this._id });
      return this;
    }

    ref() { return this; }

    unref() { return this; }
  }
  builtins.net = {
    Socket,
    Server,
    connect,
    createConnection: connect,
    createServer: (o, cb) => new Server(typeof o === 'function' ? o : cb),
    isIP: (s) => {
      if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) return 4;
      return /:/.test(s) ? 6 : 0;
    },
  };

  // ------------------------------------------------------------------- ssh2
  // ssh2's Client over russh (src-tauri/src/ssh.rs). exec and forwardOut
  // streams, and the connections a forwardIn delivers, are Sockets fed by
  // ride-net events; client-level events come as ride-ssh.
  const sshClients = new Map();
  let sshEvents = null;
  const sshReady = () => {
    if (!sshEvents) {
      sshEvents = Promise.all([netReady(), tev().listen('ride-ssh', ({ payload: p }) => {
        const c = sshClients.get(p.id);
        if (c) c._event(p);
      })]);
    }
    return sshEvents;
  };
  class SshClient extends EventEmitter {
    constructor() { super(); this._id = newId('ssh'); sshClients.set(this._id, this); }

    _event(p) {
      if (p.event === 'tcp connection') {
        const s = new Socket(p.conn);
        this.emit('tcp connection', p.info, () => s, () => s.destroy());
      } else if (p.event === 'close') {
        sshClients.delete(this._id);
        this.emit('close');
      }
    }

    connect(o) {
      sshReady()
        .then(() => invoke('ssh_connect', {
          id: this._id,
          host: o.host || 'localhost',
          port: +o.port || 22,
          username: o.username || '',
          password: o.password != null ? String(o.password) : null,
          privateKey: o.privateKey != null ? String(o.privateKey) : null,
          passphrase: o.passphrase != null ? String(o.passphrase) : null,
          tryKeyboard: !!o.tryKeyboard,
        }))
        .then(() => this.emit('ready'), (e) => this.emit('error', nodeErr(e)));
      return this;
    }

    _stream(cmd, args, cb) {
      const s = new Socket();
      s.connecting = true;
      sshReady()
        .then(() => invoke(cmd, { id: this._id, chan: s._id, ...args }))
        .then(() => {
          s.connecting = false;
          cb(null, s);
          s._flush();
        }, (e) => { sockets.delete(s._id); cb(nodeErr(e)); });
      return true;
    }

    exec(command, options, callback) {
      const [opts, cb] = typeof options === 'function' ? [{}, options] : [options, callback];
      const pty = !!(opts && opts.pty);
      return this._stream('ssh_exec', { cmd: command, pty, term: (pty && opts.pty.term) || 'xterm' }, cb);
    }

    forwardOut(srcIP, srcPort, dstIP, dstPort, cb) {
      return this._stream('ssh_forward_out', {
        dstHost: dstIP, dstPort: +dstPort, srcHost: srcIP || '127.0.0.1', srcPort: +srcPort || 0,
      }, cb);
    }

    forwardIn(bindAddr, bindPort, cb) {
      sshReady()
        .then(() => invoke('ssh_forward_in', { id: this._id, bindAddr: bindAddr || '', bindPort: +bindPort || 0 }))
        .then((port) => cb(null, port), (e) => cb(nodeErr(e)));
      return true;
    }

    end() { invoke('ssh_end', { id: this._id }).catch(() => {}); return this; }
  }
  builtins.ssh2 = { Client: SshClient };

  // ---------------------------------------------------------- child_process
  const procs = new Map();
  let procEvents = null;
  const procReady = () => {
    if (!procEvents) {
      procEvents = tev().listen('ride-proc', ({ payload: p }) => {
        const c = procs.get(p.id);
        if (c && p.event === 'exit') {
          procs.delete(p.id);
          c.exitCode = p.code;
          c.signalCode = p.signal;
          c.emit('exit', p.code, p.signal);
          c.emit('close', p.code, p.signal);
        }
      });
    }
    return procEvents;
  };
  class ChildProcess extends EventEmitter {
    constructor() {
      super();
      this._id = newId('p');
      this.pid = undefined;
      this.exitCode = null;
      this.stdin = { write() { return true; }, end() {} };
      this.stdout = null;
      this.stderr = null;
      procs.set(this._id, this);
    }

    kill(signal) { invoke('proc_kill', { id: this._id, signal: signal || null }).catch(() => {}); return true; }

    // eslint-disable-next-line class-methods-use-this -- ChildProcess API; nothing to release
    unref() {}

    // eslint-disable-next-line class-methods-use-this -- Node's ChildProcess API; nothing to hold
    ref() {}
  }
  const spawn = (exe, args, opts) => {
    const o = opts || {};
    let stdio = o.stdio || 'pipe';
    if (typeof stdio === 'string') stdio = [stdio, stdio, stdio];
    const env = o.env
      ? Object.fromEntries(
        Object.entries(o.env).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]),
      )
      : null;
    const c = new ChildProcess();
    procReady()
      .then(() => invoke('proc_spawn', {
        id: c._id,
        exe,
        args: (args || []).map(String),
        opts: {
          cwd: o.cwd || null, env, stdio, detached: !!o.detached,
        },
      }))
      .then((pid) => { c.pid = pid; c.emit('spawn'); }, (e) => { procs.delete(c._id); c.emit('error', nodeErr(e)); });
    return c;
  };
  builtins.child_process = {
    spawn,
    ChildProcess,
    execSync(cmd, o) {
      const r = syncRaw('proc/execSync', { cmd: String(cmd), cwd: o && o.cwd, timeout: o && o.timeout });
      // Node's error carries the exit status and output.
      if (r.err) throw Object.assign(new Error(r.err.message), r.err);
      const out = r.ok;
      const enc = o && o.encoding;
      return enc && enc !== 'buffer' ? out : window.require('buffer').Buffer.from(out);
    },
    exec(cmd, o, cb) { (typeof o === 'function' ? o : cb)(Object.assign(new Error('exec is not available'), { code: 'ENOSYS' })); },
  };
  // TLS: Rust verifies the chain against `ca` (system roots without it) and
  // reports the server certificate's CN; the caller's checkServerIdentity,
  // which RIDE uses in place of Node's host name check, then runs here.
  const pemText = (b) => (b == null ? undefined : String(b));
  builtins.tls = {
    connect(...a) {
      let o;
      if (a[0] && typeof a[0] === 'object') [o] = a;
      else o = { port: a[0], host: typeof a[1] === 'string' ? a[1] : undefined, ...(a.find((x) => x && typeof x === 'object') || {}) };
      const cb = a.find((f) => typeof f === 'function');
      const s = new Socket();
      s.connecting = true;
      s.authorized = false;
      if (cb) s.once('secureConnect', cb);
      const tls = {
        cert: pemText(o.cert),
        key: pemText(o.key),
        ca: o.ca ? [].concat(o.ca).map(pemText) : [],
      };
      netReady()
        .then(() => invoke('net_connect_tls', {
          id: s._id, host: o.host || 'localhost', port: +o.port, tls,
        }))
        .then((info) => {
          Object.assign(s, info);
          s.getPeerCertificate = () => info.peerCertificate;
          if (typeof o.checkServerIdentity === 'function') {
            try {
              const r = o.checkServerIdentity(o.servername || o.host, info.peerCertificate);
              if (r instanceof Error) throw r;
            } catch (e) {
              s.destroy();
              s.connecting = false;
              s.emit('error', e);
              return;
            }
          }
          s.authorized = true;
          s.connecting = false;
          s.emit('secureConnect');
          s.emit('connect');
          s._flush();
        }, (e) => {
          s.connecting = false;
          sockets.delete(s._id);
          s.emit('error', nodeErr(e));
          s.emit('close', true);
        });
      return s;
    },
  };

  // ------------------------------------------------------ @electron/remote
  // A remote global's nested writes reach the main process, so an object read
  // from winstate writes the whole entry back when one of its fields is set.
  const winstateEntry = (key, value) => (value && typeof value === 'object' ? new Proxy(value, {
    set: (t, k, v) => {
      t[k] = v;
      sync('winstate/set', { key, value: t });
      return true;
    },
  }) : value);
  const winstate = new Proxy({}, {
    get: (t, k) => (typeof k === 'string' ? winstateEntry(k, sync('winstate/get')[k]) : undefined),
    set: (t, k, v) => { sync('winstate/set', { key: k, value: v }); return true; },
    has: (t, k) => k in sync('winstate/get'),
    ownKeys: () => Object.keys(sync('winstate/get')),
    getOwnPropertyDescriptor: (t, k) => {
      const s = sync('winstate/get');
      return k in s ? {
        value: s[k], enumerable: true, configurable: true, writable: true,
      } : undefined;
    },
  });
  const messageText = (o) => [o.title, o.message, o.detail].filter(Boolean).join('\n\n');
  // Electron's nativeTheme: themeSource sets the native theme of every
  // window ("light", "dark" or "system"); shouldUseDarkColors is the theme
  // in effect, and 'updated' fires when the OS theme changes while it is
  // followed (theme.rs). systemUsesDarkColors, which Electron lacks, is the
  // OS theme whatever the source.
  /* eslint-disable class-methods-use-this -- Electron's nativeTheme API */
  const nativeTheme = new (class extends EventEmitter {
    get themeSource() { return sync('theme/source', {}); }

    set themeSource(source) { sync('theme/source', { source }); }

    get shouldUseDarkColors() { return sync('theme/dark'); }

    get systemUsesDarkColors() { return sync('theme/system'); }

    on(n, f) {
      if (n === 'updated' && !this._listening) {
        this._listening = tev().listen('ride-system-theme', () => this.emit('updated'));
      }
      return super.on(n, f);
    }
  })();
  /* eslint-enable class-methods-use-this */
  // Electron's dialog calls take an optional parent window first: here a
  // src/wm.js window's native object, { id, rideWindow }.
  const dialogArgs = (w, o) => (w && w.rideWindow ? [w, o || {}] : [null, w || {}]);
  // Native dialogs (src-tauri/src/dialog.rs) run synchronously, as Electron's
  // *Sync calls do; where they are unavailable, the webview's alert, confirm
  // and prompt stand in.
  const fallbackMessageBox = (o) => {
    const buttons = o.buttons && o.buttons.length ? o.buttons : ['OK'];
    const text = messageText(o);
    // eslint-disable-next-line no-alert -- fallback when the sync native dialog is unavailable
    if (buttons.length === 1) { window.alert(text); return 0; }
    // eslint-disable-next-line no-alert -- fallback when the sync native dialog is unavailable
    if (buttons.length === 2) return window.confirm(`${text}\n\n[OK: ${buttons[0]}, Cancel: ${buttons[1]}]`) ? 0 : 1;
    // eslint-disable-next-line no-alert -- fallback when the sync native dialog is unavailable
    const answer = window.prompt(`${text}\n\n${buttons.map((b, i) => `${i + 1}: ${b}`).join('\n')}`, String((o.defaultId || 0) + 1));
    const n = parseInt(answer, 10) - 1;
    if (Number.isNaN(n) || n < 0 || n >= buttons.length) {
      return o.cancelId != null ? o.cancelId : buttons.length - 1;
    }
    return n;
  };
  const pickPath = (o, what) => {
    // eslint-disable-next-line no-alert -- fallback when the sync native dialog is unavailable
    const p = window.prompt(`${(o && o.title) || what}\n\nPath:`, (o && o.defaultPath) || '');
    return p ? [p] : undefined;
  };
  const nativeMessageBox = (w, o) => {
    const [win, opts] = dialogArgs(w, o);
    try {
      return sync('dialog/message', { ...opts, window: (win ? win.id : currentId()) });
    } catch (e) {
      return { response: fallbackMessageBox(opts), checkboxChecked: false };
    }
  };
  const nativeMessageBoxAsync = (w, o) => {
    const [win, opts] = dialogArgs(w, o);
    return invoke('native_message', { options: { ...opts, window: win ? win.id : currentId() } });
  };
  const nativeFileDialogAsync = (w, o, save) => {
    const [win, opts] = dialogArgs(w, o);
    return invoke('native_file', { options: { ...opts, save, window: win ? win.id : currentId() } });
  };
  const showMessageBoxSync = (w, o) => nativeMessageBox(w, o).response;
  const nativeFileDialog = (w, o, save) => {
    const [win, opts] = dialogArgs(w, o);
    try {
      return sync('dialog/file', { ...opts, save, window: (win ? win.id : currentId()) }) || undefined;
    } catch (e) {
      return pickPath(opts, save ? 'Save' : 'Open');
    }
  };
  // Popup menus are native (src-tauri/src/menu.rs); a click comes back as a
  // ride-menu event with the item's id. Electron's roles map to Monaco's
  // actions when an editor has focus, else to document.execCommand.
  const menuClicks = new Map();
  const appClicks = new Map(); // the application menu's, which popups must not clear
  let menuSeq = 0;
  let menuEvents = null;
  const pageType = new URLSearchParams(window.location.search).get('type');
  const refreshInlineMenu = () => {
    if ((!pageType || pageType === 'editor') && window.D && D.refreshInlineTracingMenu) {
      D.refreshInlineTracingMenu();
    // eslint-disable-next-line no-use-before-define -- runs after load, when Menu exists
    } else Menu.updateInlineTracingState(false);
    if ((!pageType || pageType === 'editor') && window.D && D.refreshOutputCommandMenu) {
      D.refreshOutputCommandMenu();
    // eslint-disable-next-line no-use-before-define -- runs after load, when Menu exists
    } else if (Menu.updateOutputCommandState) Menu.updateOutputCommandState(false);
  };
  window.addEventListener('focus', () => {
    refreshInlineMenu();
    if (nodePlatform === 'darwin') {
      tev().emitTo(sessionLabel(), 'ride-menu-refresh')
        .catch((e) => rlog('error', 'menu refresh failed:', e));
    }
  });
  window.addEventListener('DOMContentLoaded', () => {
    window.__TAURI__.webviewWindow.getCurrentWebviewWindow().listen('ride-inline-menu-refresh', refreshInlineMenu);
    refreshInlineMenu();
  });
  if (pageType === 'prf') {
    window.addEventListener('DOMContentLoaded', () => {
      const preferencesWindow = window.__TAURI__.webviewWindow.getCurrentWebviewWindow();
      preferencesWindow.listen('ride-preferences-select-all', () => {
        const active = document.activeElement;
        if (active instanceof HTMLTextAreaElement
          || (active instanceof HTMLInputElement && /^(text|search|url|tel|email|password)$/.test(active.type))) {
          active.select();
        } else {
          document.execCommand('SelectAll');
        }
      });
    });
  } else if (!pageType || pageType === 'editor') {
    window.addEventListener('DOMContentLoaded', () => {
      const sessionWindow = window.__TAURI__.webviewWindow.getCurrentWebviewWindow();
      if (!pageType) {
        sessionWindow.listen('ride-menu-refresh', () => {
          if (window.D && D.ide && D.ide.updMenu) D.ide.updMenu();
        });
      }
      sessionWindow.listen('ride-clear-visible-history', () => {
        if (window.D && D.ide) D.ide.CVH();
      });
      sessionWindow.listen('ride-session-menu', ({ payload: command }) => {
        if (!(window.D && D.ide && D.commands && D.commands[command])) return;
        if (D.focusedShortcutCommands.includes(command)) D.runFocusedCommand(command);
        else D.commands[command]((D.ide.focusedWin || {}).me);
      });
    });
  }
  const menuReady = () => {
    if (!menuEvents) {
      menuEvents = tev().listen('ride-menu', ({ payload: id }) => {
        const f = menuClicks.get(id) || appClicks.get(id);
        if (R.env.RIDE_TAURI_DEBUG) rlog('debug', `menu event ${JSON.stringify(id)}: ${f ? 'handled' : `no handler (have ${[...menuClicks.keys()]})`}`);
        if (f) f();
      });
    }
    return menuEvents;
  };
  const monacoAction = {
    cut: 'editor.action.clipboardCutAction',
    copy: 'editor.action.clipboardCopyAction',
    paste: 'editor.action.clipboardPasteAction',
    undo: 'undo',
    redo: 'redo',
    selectAll: 'editor.action.selectAll',
    selectall: 'editor.action.selectAll',
  };
  const runRole = (role) => {
    const eds = window.monaco ? window.monaco.editor.getEditors() : [];
    const ed = eds.find((e) => e.hasTextFocus()) || eds.find((e) => e.hasWidgetFocus());
    if (ed && monacoAction[role]) {
      ed.focus();
      ed.trigger('ride-menu', monacoAction[role], null);
    } else {
      document.execCommand(role === 'selectall' ? 'selectAll' : role);
    }
  };
  const menuItems = (items, prefix, clicks = menuClicks, app = false) => items
    .filter((it) => it.visible !== false)
    .map((it, i) => {
      const semanticCommand = app && [
        'SC', 'SA', 'CVH', 'AGC', 'AGO', 'TTB', 'FX', 'SI', 'RP', 'QCP', 'TGC', 'RD', 'IT',
        'ITL', 'ITF', 'ITR', 'ITA', 'ITRES', 'ITPL', 'ITPF', 'ITPR', 'ITPA',
        'BXQ', 'BXH', 'RWQ', 'RWH', 'SILEX', 'AGN', 'AGR', 'AGF', 'AGK',
      ].includes(it.rideCommand);
      const id = `${prefix}:${i}${semanticCommand ? `:${it.rideCommand}` : ''}`;
      const sub = it.submenu && (Array.isArray(it.submenu) ? it.submenu : it.submenu.items);
      if (!sub && it.type !== 'separator') {
        clicks.set(id, () => {
          // A native checkbox flips itself; keep Electron's item in step.
          if (app && (it.type === 'checkbox' || it.type === 'radio')) it.checked = !it.checked;
          if (typeof it.click === 'function') it.click(it, { id: currentId(), rideWindow: true }, {});
          else if (it.role) runRole(it.role);
        });
      }
      let kind = 'normal';
      if (it.type === 'separator') kind = 'separator';
      else if (it.type === 'checkbox' || it.type === 'radio') kind = 'checkbox';
      return {
        id,
        label: it.label || (it.role ? it.role[0].toUpperCase() + it.role.slice(1) : ''),
        kind,
        checked: !!it.checked,
        enabled: it.enabled !== false,
        submenu: sub ? menuItems(sub, id, clicks, app) : undefined,
        accelerator: app && typeof it.accelerator === 'string' ? it.accelerator : undefined,
        role: app ? it.role : undefined,
      };
    });
  class MenuItem { constructor(o) { Object.assign(this, o); } }
  class Menu {
    constructor() { this.items = []; }

    append(i) { this.items.push(i); }

    insert(n, i) { this.items.splice(n, 0, i); }

    popup() {
      menuClicks.clear();
      menuSeq += 1;
      const items = menuItems(this.items, `ctx:${menuSeq}`);
      menuReady().then(() => invoke('popup_menu', { items })).catch((e) => rlog('error', 'popup menu failed:', e));
    }

    // eslint-disable-next-line class-methods-use-this -- Menu API; a native popup closes itself
    closePopup() {}

    static buildFromTemplate(t) {
      const m = new Menu();
      t.forEach((o) => m.append(new MenuItem(o)));
      return m;
    }

    // Only macOS has a menu bar; elsewhere RIDE draws its menu in HTML.
    static setApplicationMenu(m) {
      if (nodePlatform !== 'darwin' || !m) return;
      appClicks.clear();
      menuSeq += 1;
      const { label } = window.__TAURI_INTERNALS__.metadata.currentWindow;
      const items = menuItems(m.items, `app:${label}:${menuSeq}`, appClicks, true);
      menuReady().then(() => invoke('set_app_menu', { items }))
        .then(() => tev().emit('ride-inline-menu-refresh'))
        .catch((e) => rlog('error', 'application menu failed:', e));
    }

    static updateInlineTracingState(enabled) {
      if (nodePlatform !== 'darwin') return;
      invoke('update_inline_tracing_menu', { enabled }).catch((e) => rlog('error', 'inline menu update failed:', e));
    }

    static updateOutputCommandState(enabled) {
      if (nodePlatform !== 'darwin') return;
      invoke('update_output_command_menu', { enabled }).catch((e) => rlog('error', 'output menu update failed:', e));
    }

    static getApplicationMenu() { return null; }
  }
  const shell = {
    openExternal: (url) => invoke('native_open', { target: url, kind: 'url' }),
    openPath: (p) => invoke('native_open', { target: p, kind: 'path' }).then(() => ''),
    showItemInFolder: (p) => invoke('native_open', { target: p, kind: 'reveal' }),
  };
  const clipboard = {
    writeText: (t) => navigator.clipboard.writeText(t),
    readText: () => '',
  };
  const remote = {
    Menu,
    MenuItem,
    process: proc,
    shell,
    clipboard,
    nativeTheme,
    dialog: {
      showMessageBoxSync,
      showMessageBox: nativeMessageBoxAsync,
      showErrorBox: (title, content) => nativeMessageBoxAsync({
        type: 'error', title, message: title, detail: content,
      }),
      showOpenDialogSync: (w, o) => nativeFileDialog(w, o, false),
      showOpenDialog: (w, o) => nativeFileDialogAsync(w, o, false)
        .then((filePaths) => ({ canceled: !filePaths, filePaths: filePaths || [] })),
      showSaveDialogSync: (w, o) => (nativeFileDialog(w, o, true) || [])[0],
      showSaveDialog: (w, o) => nativeFileDialogAsync(w, o, true)
        .then((paths) => ({ canceled: !paths, filePath: paths ? paths[0] : undefined })),
    },
    app: {
      getPath: (n) => ({
        userData: R.paths.userData,
        appData: path.dirname(R.paths.userData),
        temp: R.paths.temp,
        home: R.paths.home,
        exe: R.paths.exe,
      }[n] || R.paths.userData),
      getAppPath: () => path.dirname(R.paths.exe),
      getName: () => 'Tauride',
      getVersion: () => ((window.D && window.D.versionInfo) || {}).version || '',
      getLocale: () => builtins['os-locale'].sync(),
      // A session is what an Electron RIDE process was: quitting ends this
      // window's session; the app exits with its last session.
      // macOS: Cmd-Q quits every session; its windows close one at a time.
      quit: () => (nodePlatform === 'darwin' ? tev().emit('ride-quit-now').then(() => invoke('quit_all')) : sessionWebview().close()),
      exit: () => sessionWebview().destroy(),
      relaunch() {},
    },
    getGlobal(name) {
      if (name === 'D') return { win: nodePlatform === 'win32', mac: nodePlatform === 'darwin' };
      if (name === 'winstate') return winstate;
      return undefined;
    },
    require: (id) => window.require(id),
  };
  builtins['@electron/remote'] = remote;
  builtins.electron = {
    remote,
    shell,
    clipboard,
    ipcRenderer: {
      // main.js's only channel: the renderer reports whether the launch page
      // or a session is showing, for window geometry.
      send(channel, onLaunch) { if (channel === 'save-win') invoke('save_win', { onLaunch: !!onLaunch }); },
      on() {},
      once() {},
      invoke: () => Promise.resolve(),
    },
  };

  // ------------------------------------------------------------ closing
  // Electron's window.close() runs beforeunload first and closes unless the
  // handler cancels; WebKit ignores close() on a window no script opened,
  // which left Ride's Quit doing nothing. Close requests from the window
  // manager or another window's close() arrive here too (src-tauri/src/win.rs
  // holds them for the page), so Ride can confirm quitting a session and
  // tell a spawned interpreter to exit.
  const closeWindow = () => {
    const h = window.onbeforeunload;
    if (typeof h === 'function') {
      const ev = { returnValue: undefined, preventDefault() { ev.returnValue = false; } };
      const r = h(ev);
      if (ev.returnValue === false || r === false || typeof r === 'string') return;
    }
    thisWindow().destroy();
  };
  window.close = closeWindow;
  window.addEventListener('DOMContentLoaded', () => {
    tev().listen('ride-close-request', ({ payload: { id } }) => { if (id === currentId()) closeWindow(); });
    // Quitting the app was confirmed once, by the window that started it:
    // the other sessions close without asking again.
    tev().listen('ride-quit-now', () => { window.__rideQuitting = true; });
  });

  // ------------------------------------------------------------- titles
  // A window's title follows its page's (Ride sets document.title to the
  // session caption), so window lists, menus and taskbars name sessions.
  window.addEventListener('DOMContentLoaded', () => {
    let last = null;
    const syncTitle = () => {
      const t = document.title;
      if (t && t !== last) { last = t; thisWindow().setTitle(t).catch(() => {}); }
    };
    syncTitle();
    new MutationObserver(syncTitle).observe(document.head || document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });

  // ----------------------------------------------------------- drag & drop
  // Electron gives dropped files a .path, which webview File objects lack.
  // Tauri reports native drops with real paths; they reach RIDE's
  // window.ondrop as an Electron-style drop event.
  window.addEventListener('DOMContentLoaded', () => {
    const wv = window.__TAURI__ && window.__TAURI__.webview;
    if (!wv) return;
    wv.getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (payload.type !== 'drop' || typeof window.ondrop !== 'function') return;
      const files = payload.paths.map((p) => ({ path: p, name: path.basename(p) }));
      window.ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files } });
    });
  });

  // Exceptions thrown inside this injected script reach the page as an
  // opaque "Script error.", so every exported function logs what it throws.
  const traced = (obj, name, seen = new Set()) => {
    if (!obj || (typeof obj !== 'object' && typeof obj !== 'function') || seen.has(obj)) return;
    seen.add(obj);
    Object.getOwnPropertyNames(obj).forEach((k) => {
      const d = Object.getOwnPropertyDescriptor(obj, k);
      if (!d || (!d.configurable && !d.writable)) return;
      if (typeof d.value === 'function' && !/^[A-Z]/.test(k)) {
        const f = d.value;
        obj[k] = function tracedFn(...a) {
          try { return f.apply(this, a); } catch (e) { rlog('error', `${name}.${k} threw:`, e); throw e; }
        };
      } else if (d.value && typeof d.value === 'object') traced(d.value, `${name}.${k}`, seen);
    });
  };
  Object.keys(builtins).forEach((k) => { if (typeof builtins[k] !== 'function') traced(builtins[k], k); });
  [
    IpcClient.prototype,
    IpcServer.prototype,
    EventEmitter.prototype,
  ].forEach((p) => traced(p, p.constructor.name));

  window.__rideBuiltins = builtins;
  if (R.env.RIDE_TAURI_DEBUG) rlog('debug', 'shim ready');
}());

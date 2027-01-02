// The part of tauri/shim.js that needs neither the page nor Tauri: the
// path, querystring and EventEmitter built-ins, the translation of a sync
// bridge failure and of a socket failure into a Node-style Error, the
// per-window ordering of IPC sends, and the small naming helpers. It is
// injected as its own script ahead of shim.js (src-tauri/src/lib.rs
// concatenates the two) and publishes itself as window.__rideShimCore; node
// loads it with require for `npm run test:unit`.
/* eslint-disable max-classes-per-file -- the Node classes the shim re-implements */
(function shimCoreModule(root) {
  // Text for a log line.
  const fmt = (x) => {
    if (x instanceof Error) return `${x.name}: ${x.message}${x.stack ? `\n${x.stack}` : ''}`;
    if (typeof x === 'string') return x;
    try { return JSON.stringify(x); } catch (e) { return String(x); }
  };

  // WebView2 serves custom schemes as http://<scheme>.localhost, not
  // <scheme>://localhost.
  const schemeUrl = (platform, scheme) => (platform === 'windows' ? `http://${scheme}.localhost` : `${scheme}://localhost`);

  // Sessions: one process runs several, each in a window whose id is
  // k * 1e6 + 1 for session k (src-tauri/src/win.rs); a session's helper
  // windows have ids in its range.
  const SESSION_SPAN = 1e6;
  const labelId = (label) => (label === 'main' ? 1 : +label.slice(1));
  const idLabel = (id) => (id === 1 ? 'main' : `w${id}`);
  const sessionLabelOf = (label) => idLabel(
    (Math.floor(labelId(label) / SESSION_SPAN) * SESSION_SPAN) + 1,
  );

  // The platform is Rust's OS name; Ride tests Node's (win32, darwin, linux).
  const nodePlatform = (platform) => ({ windows: 'win32', macos: 'darwin' }[platform] || platform);
  // "en_GB.UTF-8" -> "en-GB", as os-locale reports it.
  const localeId = (locale) => locale.split('.')[0].replace('_', '-');

  const toText = (d) => (typeof d === 'string' ? d : String(d));
  const encOf = (o) => (typeof o === 'string' ? o : o && o.encoding);

  // The Error for a failed sync bridge call: message and code are the Rust
  // side's. expected marks the failures that are answers rather than
  // problems (a missing file for a probe or a read), which are not logged.
  const syncError = (op, err) => {
    const error = new Error(err.message);
    error.code = err.code;
    const expected = /^fs\/(exists|stat|readFile)$/.test(op) && error.code === 'ENOENT';
    return { error, expected };
  };

  const nodeErr = (e) => {
    const x = new Error((e && e.message) || String(e));
    if (e && e.code) x.code = e.code;
    return x;
  };

  // The POSIX path module; cwd() supplies the process's working directory.
  const createPath = (cwd) => {
    const path = {
      sep: '/',
      delimiter: ':',
      isAbsolute: (p) => p.startsWith('/'),
      normalize(p) {
        const abs = p.startsWith('/');
        const out = [];
        p.split('/').forEach((s) => {
          if (!s || s === '.') return;
          if (s === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!abs) out.push('..'); } else out.push(s);
        });
        const r = (abs ? '/' : '') + out.join('/');
        return r || (abs ? '/' : '.');
      },
      join: (...a) => path.normalize(a.filter((s) => s !== '').join('/')),
      resolve: (...a) => {
        let r = '';
        for (let i = a.length - 1; i >= 0 && !r.startsWith('/'); i -= 1) r = a[i] + (r ? `/${r}` : '');
        return path.normalize(r.startsWith('/') ? r : `${cwd()}/${r}`);
      },
      dirname(p) {
        const trimmed = p.replace(/\/+$/, '');
        if (!trimmed && p) return '/';
        const i = trimmed.lastIndexOf('/');
        if (i < 0) return '.';
        return i === 0 ? '/' : trimmed.slice(0, i);
      },
      basename(p, ext) { let b = p.replace(/\/+$/, '').split('/').pop(); if (ext && b.endsWith(ext)) b = b.slice(0, -ext.length); return b; },
      extname(p) { const b = path.basename(p); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; },
      relative(from, to) {
        const f = path.resolve(from).split('/').filter(Boolean);
        const t = path.resolve(to).split('/').filter(Boolean);
        let i = 0;
        while (i < f.length && i < t.length && f[i] === t[i]) i += 1;
        return [...f.slice(i).map(() => '..'), ...t.slice(i)].join('/');
      },
    };
    path.posix = path;
    return path;
  };

  class EventEmitter {
    constructor() { this._ev = {}; }

    on(n, f) { (this._ev[n] = this._ev[n] || []).push(f); return this; }

    addListener(n, f) { return this.on(n, f); }

    once(n, f) {
      const g = (...a) => { this.off(n, g); f.apply(this, a); };
      g.orig = f;
      return this.on(n, g);
    }

    off(n, f) {
      const l = this._ev[n];
      if (l) this._ev[n] = l.filter((g) => g !== f && g.orig !== f);
      return this;
    }

    removeListener(n, f) { return this.off(n, f); }

    removeAllListeners(n) { if (n) delete this._ev[n]; else this._ev = {}; return this; }

    listeners(n) { return (this._ev[n] || []).slice(); }

    listenerCount(n) { return (this._ev[n] || []).length; }

    emit(n, ...a) {
      const l = this._ev[n];
      if (!l || !l.length) { if (n === 'error') throw a[0]; return false; }
      l.slice().forEach((f) => f.apply(this, a));
      return true;
    }
  }

  const querystring = {
    parse(s) {
      const o = {};
      (s || '').split('&').filter(Boolean).forEach((kv) => {
        const i = kv.indexOf('=');
        const k = decodeURIComponent((i < 0 ? kv : kv.slice(0, i)).replace(/\+/g, ' '));
        const v = i < 0 ? '' : decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' '));
        o[k] = k in o ? [].concat(o[k], v) : v;
      });
      return o;
    },
    stringify: (o) => Object.keys(o).map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(o[k])}`).join('&'),
  };

  // A remote global's nested writes reach the main process, so an object read
  // from winstate writes the whole entry back when one of its fields is set.
  // sync(route, body) is the sync bridge.
  const createWinstate = (sync) => {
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
    return winstate;
  };

  // A copy or cut of an empty selection leaves the clipboard alone. WebKitGTK
  // 2.52 otherwise takes the clipboard with no data when execCommand copies
  // nothing, as Edit › Copy does (#232). Handlers that supply their own data,
  // such as Monaco's, cancel the event first and are unaffected.
  const installCopyGuard = (win, doc) => {
    const nothingSelected = () => {
      const el = doc.activeElement;
      if (el && typeof el.selectionStart === 'number' && el.selectionStart !== null) return el.selectionStart === el.selectionEnd;
      const s = doc.getSelection();
      return !s || s.isCollapsed;
    };
    ['copy', 'cut'].forEach((type) => win.addEventListener(type, (e) => {
      if (!e.defaultPrevented && nothingSelected()) e.preventDefault();
    }));
  };

  // net.Socket over the Rust socket ids the shim chooses (src-tauri/src/net.rs).
  // buffer(): the Buffer class, fetched when first needed; sockets: the
  // shim's id -> Socket map; newId(kind): a fresh id; invoke: Tauri's.
  const createSocketClass = ({
    EventEmitter: Emitter, buffer, invoke, newId, sockets,
  }) => {
    class Socket extends Emitter {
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
        if (p.event === 'data') this.emit('data', buffer().from(p.data, 'base64'));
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
        const buf = typeof d === 'string' ? buffer().from(d, typeof enc === 'string' ? enc : 'utf8') : buffer().from(d);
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
    return Socket;
  };

  // JSON text for a message as Tauri 2's IPC serializes an object payload
  // (process-ipc-message-fn.js): maps become objects, byte arrays and buffers
  // become arrays of numbers, and an object with __TAURI_TO_IPC_KEY__ is
  // replaced by what that method returns. Tauri converts the copy again, so
  // a map key named __TAURI_TO_IPC_KEY__ is not supported in a queued message.
  const TO_IPC_KEY = '__TAURI_TO_IPC_KEY__';
  const toIpcJson = (message) => JSON.stringify(message, (_k, val) => {
    if (val instanceof Map) return Object.fromEntries(val.entries());
    if (val instanceof Uint8Array) return Array.from(val);
    if (val instanceof ArrayBuffer) return Array.from(new Uint8Array(val));
    if (typeof val === 'object' && val !== null && TO_IPC_KEY in val) return val[TO_IPC_KEY]();
    return val;
  });

  // send(label, message) chained per label: a message to a window starts only
  // once the one before it has been handed over, because separate Tauri
  // invokes are not handled in the order they were made. The message is
  // copied when the call is made, so a caller that changes its object
  // afterwards does not change what is sent. The copy goes through the same
  // JSON conversion as Tauri's IPC (toIpcJson), so it carries what Tauri would
  // have carried. Each call returns its own send's promise; a failed send
  // does not hold back the next one.
  const createOrderedSend = (send) => {
    const tails = new Map();
    return (label, message) => {
      // The place in the queue is taken before the message is converted, so
      // a send made by a __TAURI_TO_IPC_KEY__ method goes after this one.
      let payload;
      let failed = false;
      let failure;
      let converted;
      const ready = new Promise((resolve) => { converted = resolve; });
      const run = (tails.get(label) || Promise.resolve()).then(() => ready).then(() => {
        if (failed) throw failure;
        return send(label, payload);
      });
      const tail = run.then(() => {}, () => {});
      tails.set(label, tail);
      tail.then(() => { if (tails.get(label) === tail) tails.delete(label); });
      try {
        payload = message === undefined ? undefined : JSON.parse(toIpcJson(message));
      } catch (e) { failed = true; failure = e; }
      converted();
      return run;
    };
  };

  // The click handlers of the application menus that a window makes. The menu on
  // screen is replaced some time after its successor is made, or not at all if
  // another window has the focus, and a click in it can arrive after that. So the
  // handlers of a menu stay until the one after its successor is on screen.
  const createAppMenus = () => {
    const menus = new Map(); // by sequence number, which only grows
    let shown = 0;
    return {
      add(seq) {
        const clicks = new Map();
        menus.set(seq, clicks);
        return clicks;
      },
      // installed: whether the menu came on screen
      settled(seq, installed) {
        if (!installed) menus.delete(seq);
        else if (seq > shown) {
          [...menus.keys()].forEach((x) => { if (x < shown) menus.delete(x); });
          shown = seq;
        }
      },
      get(id) {
        const clicks = [...menus.values()].find((x) => x.has(id));
        return clicks && clicks.get(id);
      },
    };
  };

  const api = {
    schemeUrl,
    SESSION_SPAN,
    labelId,
    idLabel,
    sessionLabelOf,
    nodePlatform,
    localeId,
    toText,
    encOf,
    syncError,
    nodeErr,
    createPath,
    EventEmitter,
    querystring,
    fmt,
    createWinstate,
    installCopyGuard,
    createSocketClass,
    createOrderedSend,
    createAppMenus,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.__rideShimCore = api;
}(typeof window !== 'undefined' ? window : {}));

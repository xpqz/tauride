// The preference store without the DOM: how a preference's value is coerced to
// the type of its default, stored (only when it differs from the default) and
// announced, and the file-backed key/value store behind D.db on the desktop.
// Loads as a plain script (D.prfCore) and as a node module. src/prf.js defines
// the preferences with it.
(function prfCoreModule(root) {
  // One preference: getter, setter, "on change" listener and toggle, as
  // described at the top of src/prf.js. The type of the default decides the
  // coercion: numbers via +x, strings via `${x}`, anything else is JSON text
  // or a value. A value equal to the default is stored as nothing. env:
  //   db()  the store, read at call time (it is created after the preferences)
  //   ipc() D.ipc or undefined; a change is broadcast to helper windows
  const createPref = (k, d, env) => {
    const t = typeof d; // type
    const l = []; // listeners
    const str = t === 'object' ? JSON.stringify : (x) => `${x}`; // stringifier
    const sd = str(d);
    // An object-valued default is handed out as a fresh copy: callers modify
    // the value they read, and that must never reach the default.
    const dflt = () => (t === 'object' ? JSON.parse(sd) : d);
    const p = (x, s) => {
      const db = env.db();
      if (typeof x === 'function') { l.push(x); return null; } // add listener
      if (x === undefined) { // get
        const r = db.getItem(k);
        if (r == null) return dflt();
        if (t === 'number') return +r;
        if (t === 'object') return JSON.parse(r);
        return r;
      }
      // set:
      let nx;
      if (t === 'number') nx = +x; // coerce x to type t
      else if (t === 'string') nx = `${x}`;
      else if (typeof x === 'string') nx = JSON.parse(x);
      else nx = x;
      let sx = str(nx); if (sx === sd) sx = ''; // convert to a string; if default, use ''
      const sy = db.getItem(k) || ''; // old value, stringified
      if (sx === sy) return nx;
      let y;
      if (l.length) y = p(); // old value as an object (only needed if we have any listeners)
      if (sx) db.setItem(k, sx); else db.removeItem(k); // store
      // a listener added by a listener is notified in the same round
      for (let i = 0; i < l.length; i += 1) l[i](nx, y);
      const ipc = env.ipc && env.ipc();
      if (ipc) {
        ipc.server && ipc.server.broadcast('prf', [k, nx]);
        !s && ipc.of.ride_master && ipc.of.ride_master.emit('prf', [k, nx]);
      }
      return nx;
    };
    p.getDefault = dflt;
    p.toggle = () => p(!p());
    return p;
  };

  // Adds one preference per [name, default] pair to target.
  const definePrefs = (target, defs, env) => {
    defs.forEach(([k, d]) => { target[k] = createPref(k, d, env); });
    return target;
  };

  // File-backed storage with the API of localStorage. The file is a JSON
  // object of strings, written with sorted keys one per line after every
  // change; an unreadable file is reported through log and treated as empty.
  const createFileStore = ({ fs, file, log = () => {} }) => {
    const k = []; // keys
    const v = []; // values
    try {
      if (fs.existsSync(file)) {
        const h = JSON.parse(fs.readFileSync(file, 'utf8'));
        Object.keys(h).forEach((x) => { k.push(x); v.push(h[x]); });
      }
    } catch (e) { log(e); }
    const write = () => {
      const s = `{\n${k.map((x, i) => `  ${JSON.stringify(x)}:${JSON.stringify(v[i])}`).sort().join(',\n')}\n}\n`;
      fs.writeFileSync(file, s);
    };
    const db = {
      key(x) { return k[x]; },
      getItem(x) {
        const i = k.indexOf(x);
        return i < 0 ? null : v[i];
      },
      setItem(x, y) {
        const i = k.indexOf(x);
        if (i < 0) {
          k.push(x);
          v.push(y);
        } else {
          v[i] = y;
        }
        write();
      },
      removeItem(x) {
        const i = k.indexOf(x);
        if (i >= 0) {
          k.splice(i, 1);
          v.splice(i, 1);
          write();
        }
      },
      _getAll() {
        const r = {};
        k.forEach((x, i) => { r[x] = v[i]; });
        return r;
      },
    };
    Object.defineProperty(db, 'length', { get() { return k.length; } });
    return db;
  };

  // A check for a text field that takes an integer of at least min that fits in 32 bits: it returns
  // msg for any other text.
  const whole = (min, msg) => (x) => {
    const n = +x;
    return x.trim() && Number.isInteger(n) && n >= min && n < 2 ** 31 ? '' : msg;
  };

  const api = {
    createPref, definePrefs, createFileStore, whole,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.prfCore = api;
    if (root.D) root.D.prfCore = api;
  }
}(typeof window !== 'undefined' ? window : {}));

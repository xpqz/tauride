// The parts of the connection page (src/cn.js) that need neither the DOM nor a
// socket: the length-prefixed Ride message framing, the TLS server-name check,
// the favourites file's shape and the preset favourites derived from the local
// interpreters. cn.js requires it; `npm run test:unit` drives it directly.
// Uses the global Buffer, which the Tauri shim and Node both provide.
const HEADER = 8; // 4-byte big-endian total length, then the literal "RIDE"
const MAGIC = 'xxxxRIDE';
const INITIAL = 0x100000;

// One protocol message: the total length (header included) in the first four
// bytes, then "RIDE", then the text.
const encode = (text) => {
  const b = Buffer.from(`${MAGIC}${text}`);
  b.writeInt32BE(b.length, 0);
  return b;
};

// Reassembles messages from a stream of chunks that may split a message or
// carry several. push(chunk, onMessage, onBad) calls onMessage(text) per
// complete message; onMessage returning false stops the chunk's processing
// (the stopped-at message is consumed). A length that cannot hold a header
// calls onBad() and stops without consuming it. log, when given, is told when
// the receive buffer is resized.
const createDecoder = ({ log = () => {}, size = INITIAL } = {}) => {
  let b = Buffer.alloc(size);
  let ib = 0; // offset of the first unread byte in b
  let nb = 0; // number of unread bytes
  const push = (x, onMessage, onBad) => {
    if (nb + x.length > b.length) {
      const r = Buffer.alloc(2 ** Math.ceil(Math.log(nb + x.length) / Math.log(2)));
      b.copy(r, 0, ib, ib + nb);
      ib = 0;
      b = r;
      log(`resized recv buffer to ${b.length}`);
    } else if (ib + nb + x.length > b.length) {
      b.copy(b, 0, ib, ib + nb);
      ib = 0;
    }
    x.copy(b, ib + nb, 0, x.length);
    nb += x.length;
    let n; // message length
    while (nb >= 4 && (n = b.readInt32BE(ib)) <= nb) {
      if (n <= HEADER) { onBad && onBad(); break; }
      const m = `${b.slice(ib + HEADER, ib + n)}`;
      ib += n;
      nb -= n;
      if (onMessage(m) === false) break;
    }
  };
  return { push, pending: () => nb };
};

// The error text for a server certificate whose common name is not the host
// the favourite connects to, or null when the name is acceptable (or the
// favourite does not ask for the check).
const subjectMismatch = (fav, cert) => {
  if (!fav.subj || fav.host === cert.subject.CN) return null;
  return `Wrong server certificate name. Expected:${JSON.stringify(fav.host)}, actual:${JSON.stringify(cert.subject.CN)}`;
};

const trunc = (x, max = 1000) => (x.length > max ? `${x.slice(0, max - 3)}...` : x);
const shEsc = (x) => `'${x.replace(/'/g, "'\\''")}'`; // POSIX shell single-quote escape

const favText = (x) => x.name || 'unnamed';
const duplicates = (names) => names.filter((a, i) => names.indexOf(a) !== i);
const duplicatesMessage = (dups) => `The following name${dups.length > 1 ? 's are' : ' is'} duplicated:\n${dups.join('\n')}`;

// connections.json is a JSON array of the favourites' data objects, in list order.
const serializeConns = (favs) => JSON.stringify(favs);
const parseConns = (text) => {
  const a = JSON.parse(`${text}`);
  if (!Array.isArray(a)) throw new TypeError('connections file must contain an array');
  return a;
};

// Whether a favourite's Connect mode speaks TLS. The form records the choice as
// subtype 'ssl'. Favourites saved before the form had a subtype carry only
// `ssl: true`; with no subtype they keep connecting with TLS. An explicit
// subtype ('raw', 'ssh') always wins over a stale `ssl` flag, and Listen and
// Start never use TLS.
const usesTls = (x) => (x.type || 'connect') === 'connect'
  && (x.subtype === 'ssl' || (x.subtype === undefined && !!x.ssl));

// Gives a legacy favourite (`ssl: true`, no subtype) the subtype the form
// would show for it, so selecting it in the form does not replace TLS by 'raw'.
const upgradeLegacy = (x) => (x.subtype === undefined && usesTls(x) ? { ...x, subtype: 'ssl' } : x);

// Favourites for local interpreters that are supported, have no favourite yet
// (matched by exe among presets) and were never created before (created is the
// list of exes already offered).
const newPresets = (interpreters, conns, created) => interpreters
  .filter((x) => x.supported
    && !conns.some((y) => y.preset && y.exe === x.exe)
    && !created.includes(x.exe))
  .map((int) => ({
    name: int.name, type: 'start', subtype: 'raw', exe: int.exe, preset: true,
  }));

// The connection screen's cog: shows or hides the configuration pane, sizes the
// launch window to match and records it. rhsVisible() tells whether the pane
// is showing; wm is D.wm; toggleMaximize is I.cn.toggleMaximize.
const createToggleConfig = ({
  winstate, rhsVisible, wm, toggleMaximize, setTimer = setTimeout,
}) => (show, done) => {
  const expanded = (show === undefined) ? !rhsVisible() : !!show;
  const newWidth = expanded ? winstate.launchWin.expandedWidth : winstate.launchWin.width;
  winstate.launchWin.expanded = expanded;
  const minwidth = expanded ? 885 : 400;
  const w = wm.main();
  wm.saveLaunchState(true, expanded); // before the window gets another size
  // The window never gets a width in between, which could be saved: a larger minimum would widen it
  // before it has its new width, and the old minimum would widen it again after that.
  if (expanded) w.setContentWidth(newWidth);
  w.setMinSize(minwidth, 400);
  if (!expanded) w.setContentWidth(newWidth);
  setTimer(() => {
    toggleMaximize(expanded ? winstate.launchWin.width : 0);
    done && done(); // the pane's fields can take focus only once it is shown
  }, 10);
};

module.exports = {
  createToggleConfig,
  encode,
  createDecoder,
  subjectMismatch,
  trunc,
  shEsc,
  favText,
  duplicates,
  duplicatesMessage,
  serializeConns,
  parseConns,
  newPresets,
  usesTls,
  upgradeLegacy,
  HEADER,
};

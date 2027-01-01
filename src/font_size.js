// The font size and the shortcuts in windows without an editor (the protocol log, the status
// output). All windows of a session share the preference `zoom`. The session window changes it, and
// runs the commands, when it is told to.
(function fontSizeModule(root) {
  const COMMANDS = ['ZMI', 'ZMO', 'ZMR', 'LOG', 'SSW'];

  // By key code, as Monaco has it: the names of keys in shortcuts (D.keyMap.labels).
  const NAMES = {};
  ('8 Backspace,9 Tab,13 Enter,27 Escape,32 Space,33 PageUp,34 PageDown,35 End,36 Home,37 Left,38 Up,'
    + '39 Right,40 Down,45 Insert,46 Delete,106 NumPad_Multiply,107 NumPad_Add,109 NumPad_Subtract,'
    + '110 NumPad_Decimal,111 NumPad_Divide,186 ;,187 =,189 -,190 .,191 /,192 `,219 [,220 \\,221 ],222 \','
    + '59 ;,61 =,173 -') // the last three in Firefox
    .split(',').forEach((x) => { const [code, name] = x.split(' '); NAMES[code] = name; });
  NAMES[188] = ',';
  const keyName = (code) => {
    if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90)) return String.fromCharCode(code);
    if (code >= 96 && code <= 105) return `NumPad${code - 96}`;
    if (code >= 112 && code <= 130) return `F${code - 111}`;
    return NAMES[code];
  };
  // The same for all ways to write a shortcut: modifiers have several names, and no fixed order.
  const ALIASES = { Option: 'Alt', Cmd: 'Meta', Win: 'Meta' };
  const normal = (parts) => {
    const key = parts.pop();
    return [...parts.map((x) => ALIASES[x] || x).sort(), key].join('+');
  };
  // The command that a key press stands for. keys has a list of shortcuts for each.
  const commandOf = (event, keys) => {
    const name = keyName(event.keyCode);
    if (!name) return undefined;
    const pressed = normal([
      event.ctrlKey && 'Ctrl', event.shiftKey && 'Shift', event.altKey && 'Alt', event.metaKey && 'Meta', name,
    ].filter(Boolean));
    return COMMANDS.find((command) => (keys[command] || [])
      .some((stroke) => normal(stroke.replace(/\+(.)/g, '\n$1').split('\n')) === pressed));
  };

  // Makes the keys of keys() and turning the wheel with Ctrl run a command, in the whole window.
  const listen = (keys, run) => {
    const on = (event, command) => {
      if (!command) return;
      event.preventDefault();
      event.stopPropagation();
      run(command);
    };
    window.addEventListener('keydown', (event) => on(event, commandOf(event, keys())), true);
    window.addEventListener('wheel', (event) => {
      const wanted = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey;
      if (wanted && event.deltaY) on(event, event.deltaY < 0 ? 'ZMI' : 'ZMO');
    }, { capture: true, passive: false });
  };

  // For a page that is connected to the session window: takes its font size, now and later.
  // change(f) calls f, which sets the size, and keeps the place in what the page shows.
  const follow = (session, change) => {
    let keys = {};
    listen(() => keys, (command) => session.emit(command));
    session.on('fontSize', (x) => {
      keys = x.keys;
      const { classList } = document.documentElement;
      const name = `zoom${x.zoom}`;
      if (classList.contains(name)) return;
      change(() => { document.documentElement.className = name; });
    });
    session.emit('getFontSize');
  };

  // For the session window: what the pages that follow it need from it.
  const serve = (server) => {
    const current = () => {
      const keys = D.effectiveKeys();
      return { zoom: D.prf.zoom(), keys: D.util.dict(COMMANDS.map((x) => [x, keys[x]])) };
    };
    const send = () => server.broadcast('fontSize', current());
    D.prf.zoom(send);
    D.prf.keys(send);
    server.on('getFontSize', (data, socket) => server.emit(socket, 'fontSize', current()));
    COMMANDS.forEach((command) => server.on(command, () => D.commands[command]()));
  };

  const api = { commandOf, follow, serve };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.fontSize = api;
}(typeof window !== 'undefined' ? window : {}));

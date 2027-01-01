// APLcart as a palette over the Session and the editors, or as a pane at the top, which src/ide.js
// puts in the layout. src/aplcart_core.js reads the table and says what matches; the elements are
// in index.html (#aplcart).
D.aplcart = (() => {
  const core = D.aplcartCore;
  const TITLE = 'APLcart';
  const DAY = 24 * 60 * 60 * 1000;
  const TIMEOUT = 10000;
  const SELECTED = 'aplcart_selected';
  const DOCKED = 'aplcart_docked';
  const BATCH = 250; // rows shown at a time: laying out all of them takes 0.5 s in WebKitGTK
  // The longest that fits is shown.
  const LEGENDS = [
    'X, Y, Z: any type array  M, N: numeric array  I, J: integer array  A, B: Boolean array  C, D: character array  f, g, h: function  ax: bracket axis  s: scalar  v: vector  m: matrix',
    'X, Y, Z: any array  M, N: numeric  I, J: integer  A, B: Boolean  C, D: character  f, g, h: function  ax: axis  s: scalar  v: vector  m: matrix',
    'X,Y,Z:any  M,N:num  I,J:int  A,B:Bool  C,D:char  f,g,h:fn  ax:axis  s:scal  v:vec  m:mat',
  ];
  const p = I.aplcart;
  const {
    search: bar, q, clear, legend, list, rows: body, rest, ids, keep, opacity, dock,
  } = J.aplcart;
  const radios = [...p.querySelectorAll('[name=aplcart_action]')];

  let entries = [];
  let rows = []; // the table row of each entry
  let found = []; // the indices of the entries that match the search
  let shown = 0; // how many of those have a row that is not hidden
  let selected = -1; // the index in found of the entry that Enter acts on
  let scrolled = 0; // the scroll position, which is lost when the pane is moved in the layout
  let opener = null; // what had the keyboard before the search bar
  let inside = false; // whether the mouse was pressed last in the palette
  let refreshed = 0; // when the current table was last fetched
  let refreshing = false;

  const isOpen = () => !p.hidden;
  const isDocked = () => p.classList.contains(DOCKED);
  const staysOpen = () => isDocked() || !!D.prf.aplcartKeepOpen();

  // Few elements, as each one costs time: the style of the cells draws the icons.
  const html = ({
    expression, description, example, help,
  }) => `<tr role=option hidden><td${
    example ? ' class=aplcart_run title="Put the example in the Session"' : ''
  }></td><td>${D.util.esc(expression)}</td><td${
    help ? ' class=aplcart_help title=Help' : ''
  }></td><td>${D.util.esc(description)}</td></tr>`;

  // Shows the rows of the next n entries found, and reserves room for the others, so that the
  // scroll bar is that of the whole list.
  const reveal = (n) => {
    const end = Math.min(found.length, shown + n);
    for (; shown < end; shown += 1) rows[found[shown]].hidden = false;
    const height = shown < found.length ? body.offsetHeight / shown : 0;
    rest.style.height = `${(found.length - shown) * height}px`;
  };
  const revealAll = () => { if (shown < found.length) reveal(found.length); };
  let timer = 0;
  const revealLater = () => {
    timer = setTimeout(() => {
      if (!isOpen()) return;
      reveal(BATCH);
      if (shown < found.length) revealLater();
    }, 0);
  };
  // Shows the first entries found at once, and the others in the background.
  const showFound = () => {
    clearTimeout(timer);
    const first = new Set(found.slice(0, BATCH));
    rows.forEach((row, i) => { if (row.hidden === first.has(i)) row.hidden = !row.hidden; });
    shown = first.size;
    reveal(0);
    if (shown < found.length) revealLater();
  };

  const rowOf = (i) => rows[found[i]];
  const select = (i) => {
    const old = rowOf(selected);
    if (old) {
      old.removeAttribute('id');
      old.removeAttribute('aria-selected');
    }
    selected = i;
    const row = rowOf(i);
    if (row) {
      if (i >= shown) revealAll();
      row.id = SELECTED;
      row.setAttribute('aria-selected', true);
    }
    return row;
  };
  const scrollTo = (top) => { list.scrollTop = top; scrolled = list.scrollTop; };
  const search = () => {
    clear.hidden = !q.value;
    const matches = core.matcher(q.value);
    q.classList.toggle('aplcart_invalid', !matches);
    if (!matches) return;
    select(-1);
    found = [...entries.keys()].filter((i) => matches(entries[i]));
    showFound();
    scrollTo(0);
    select(found.length ? 0 : -1);
  };
  // A newer table keeps the search and the place in it.
  const show = (table) => {
    const at = entries[found[selected]];
    const top = scrolled;
    entries = table;
    found = [];
    selected = -1;
    body.innerHTML = table.map(html).join('');
    rows = [...body.children];
    search();
    const i = at ? found.findIndex((j) => entries[j].expression === at.expression
      && entries[j].description === at.description) : -1;
    if (i > 0) { revealAll(); select(i); scrollTo(top); }
  };

  // The table that comes with Ride.
  let snapshot;
  const load = () => {
    snapshot = snapshot || fetch('lib/aplcart.tsv').then((r) => r.text()).then(core.parse)
      .catch(() => { snapshot = null; return null; });
    return snapshot;
  };
  // The current table replaces it. Without one, the palette goes on with the table that it has.
  const refresh = () => {
    if (refreshing || Date.now() - refreshed < DAY) return;
    refreshing = true;
    fetch(core.SOURCE, { signal: AbortSignal.timeout(TIMEOUT), referrerPolicy: 'no-referrer' })
      .then((r) => (r.ok ? r.text() : ''))
      .then((text) => {
        const table = core.parse(text);
        if (!table) return;
        refreshed = Date.now();
        show(table);
      })
      .catch(() => {})
      .finally(() => { refreshing = false; });
  };

  legend.innerHTML = LEGENDS.map((line) => `<p>${line.split('  ')
    .map((x) => x.replace(/^(.*?:)(.*)$/, '<span><b>$1</b>$2</span>')).join(' ')}</p>`).join('');
  const fitLegend = () => {
    const lines = [...legend.children];
    lines.some((line) => {
      lines.forEach((x) => { x.hidden = x !== line; });
      return line.scrollWidth <= line.clientWidth;
    });
  };
  // Its height changes with the size of the text. An observer must not change what it observes, so
  // the change waits for the next frame.
  new ResizeObserver(() => { requestAnimationFrame(fitLegend); }).observe(legend);

  const room = () => [window.innerWidth, window.innerHeight];
  const em = () => parseFloat(getComputedStyle(p).fontSize);
  const least = () => [22 * em(), 14 * em()];
  // Below the language bar and the ribbon, which type into the search bar.
  const usual = () => {
    const [w, h] = room();
    const top = I.ide.getBoundingClientRect().top + em() / 2;
    const width = Math.min(60 * em(), w - 2 * em());
    return [(w - width) / 2, top, width, 0.85 * h - top];
  };
  const put = (place) => {
    ['left', 'top', 'width', 'height'].forEach((x, i) => { p.style[x] = place ? `${place[i]}px` : ''; });
  };
  const place = () => {
    if (!isOpen()) return;
    const chosen = D.prf.aplcartPlace();
    const valid = Array.isArray(chosen) && chosen.length === 4 && chosen.every(Number.isFinite);
    put(isDocked() ? null : core.fit(valid ? chosen : usual(), room(), least()));
  };
  // The top of the panes changes with the width of the window and with the size of the text.
  new ResizeObserver(place).observe(I.ide);
  window.addEventListener('resize', place);

  // Dragging the legend or the area around the search field moves the palette, and dragging an edge
  // or a corner resizes it. The keyboard stays where it is.
  const draggable = (grip, edge) => {
    const grips = (e) => !isDocked() && !e.target.closest('input,button');
    grip.addEventListener('mousedown', (e) => { if (grips(e)) e.preventDefault(); });
    grip.addEventListener('pointerdown', (e) => {
      if (e.button || !grips(e)) return;
      const r = p.getBoundingClientRect();
      const from = [r.left, r.top, r.width, r.height];
      let to = null;
      const move = ({ clientX, clientY }) => {
        to = core.dragged(from, edge, [clientX - e.clientX, clientY - e.clientY], room(), least());
        put(to);
      };
      grip.setPointerCapture(e.pointerId);
      grip.addEventListener('pointermove', move);
      grip.addEventListener('lostpointercapture', () => {
        grip.removeEventListener('pointermove', move);
        if (to) D.prf.aplcartPlace(to.map(Math.round));
      }, { once: true });
    });
  };
  draggable(bar, '');
  draggable(legend, '');
  ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw'].forEach((edge) => {
    const grip = document.createElement('div');
    grip.className = `aplcart_edge aplcart_${edge}`;
    p.append(grip);
    draggable(grip, edge);
  });

  const showSettings = () => {
    const action = core.action(D.prf.aplcartAction());
    const docked = isDocked();
    radios.forEach((radio) => { radio.checked = radio.value === action; });
    ids.checked = !!D.prf.aplcartIdentifiers();
    keep.checked = !!D.prf.aplcartKeepOpen();
    opacity.value = D.prf.aplcartOpacity(); // the slider keeps it within its limits
    // A pane is opaque and stays open.
    [keep, opacity].forEach((x) => { x.parentElement.hidden = docked; });
    p.style.opacity = docked ? 1 : opacity.value / 100;
    dock.title = docked ? 'Undock' : 'Dock at the top';
    dock.setAttribute('aria-label', dock.title);
    p.setAttribute('role', docked ? 'region' : 'dialog');
  };
  ['aplcartAction', 'aplcartIdentifiers', 'aplcartKeepOpen', 'aplcartOpacity']
    .forEach((name) => { D.prf[name](showSettings); });

  // Gives the keyboard back.
  const leave = () => {
    if (opener && opener.isConnected && opener !== document.body) opener.focus();
    else D.ide.focusMRUWin();
  };
  const focusSearch = () => { q.focus(); q.select(); };
  const hasKeyboard = (e = document.activeElement) => p.contains(e)
    || (inside && e === document.body);
  p.addEventListener('focusin', ({ relatedTarget: from }) => {
    if (from && !p.contains(from)) opener = from;
  });

  let onKey;
  let onDown;
  const close = (focus = true) => {
    if (!isOpen()) return;
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('mousedown', onDown, true);
    p.hidden = true;
    if (isDocked()) {
      p.classList.remove(DOCKED);
      document.body.append(p);
      D.ide.toggleAplcartPane(false);
    }
    if (focus) leave();
  };

  // What an entry gives goes to the window used last, and so does the keyboard.
  const putInSession = (url) => core.example(url).then((lines) => {
    if (D.ide.putInput(lines, TITLE) && !staysOpen()) close(false);
  }, () => { D.openExternal(url); });
  const insert = (text) => {
    const w = D.ide.focusedWin;
    if (!staysOpen()) close(false);
    w.focus();
    // While a line runs, the Session keeps the text with the keys that are pressed.
    if (w.taCb) w.taBuffer.push(text);
    // A read-only window says why it does not take the text.
    w.me.trigger('editor', 'type', { text });
  };
  const copy = (text) => {
    navigator.clipboard.writeText(text).then(() => {
      if (staysOpen()) leave(); else close();
    }, (error) => {
      toastr.error(error.message, `${TITLE}: the entry could not be copied`);
    });
  };
  const choose = ({ expression }) => {
    const text = D.prf.aplcartIdentifiers() ? expression : core.bare(expression);
    ({ insert, copy })[core.action(D.prf.aplcartAction())](text);
  };

  q.oninput = search;
  clear.onclick = () => { q.value = ''; search(); q.focus(); };
  radios.forEach((radio) => {
    radio.onchange = () => { D.prf.aplcartAction(radio.value); q.focus(); };
  });
  ids.onchange = () => { D.prf.aplcartIdentifiers(+ids.checked); q.focus(); };
  keep.onchange = () => { D.prf.aplcartKeepOpen(+keep.checked); q.focus(); };
  opacity.oninput = () => { p.style.opacity = opacity.value / 100; };
  opacity.onchange = () => { D.prf.aplcartOpacity(+opacity.value); };
  opacity.onpointerup = () => { q.focus(); };

  list.onscroll = () => {
    if (list.scrollTop + list.clientHeight > body.offsetHeight) revealAll();
    // A pane that is moved in the layout is at the top until restore() is called, which is before
    // the animation frame.
    requestAnimationFrame(() => { scrolled = list.scrollTop; });
  };
  body.onclick = (e) => {
    const cell = e.target.closest('td');
    // Selecting text ends with a click too.
    if (!cell || !window.getSelection().isCollapsed) return;
    const at = cell.parentElement.sectionRowIndex;
    const entry = entries[at];
    select(found.indexOf(at));
    q.focus();
    if (cell.matches('.aplcart_run')) putInSession(entry.example);
    else if (cell.cellIndex === 1) choose(entry);
    else if (cell.matches('.aplcart_help')) {
      if (core.isExample(entry.help)) putInSession(entry.help);
      else D.openExternal(entry.help);
    }
  };

  const go = (i) => {
    const row = select(Math.max(0, Math.min(i, found.length - 1)));
    row && row.scrollIntoView({ block: 'nearest' });
  };
  const page = () => {
    const height = (rowOf(selected) || list).offsetHeight || 1;
    return Math.max(1, Math.floor(list.clientHeight / height) - 1);
  };
  const KEYS = {
    Escape: () => { if (isDocked()) leave(); else close(); },
    Enter: () => { const entry = entries[found[selected]]; entry && choose(entry); },
    ArrowDown: () => go(selected + 1),
    ArrowUp: () => go(selected - 1),
    PageDown: () => go(selected + page()),
    PageUp: () => go(selected - page()),
    'Ctrl-Home': () => go(0),
    'Ctrl-End': () => go(found.length - 1),
  };
  // After text is selected in the palette, no element has the keyboard, and the keys are still for
  // the palette. A dialog over it has its own.
  onKey = (e) => {
    if (!hasKeyboard(e.target)) return;
    const pressed = D.util.fmtKey(e);
    const inSettings = e.target !== q && e.target !== document.body;
    let act;
    if (D.keyMap.dyalog[D.strokeOf(e)] === 'APC') act = close;
    else if (!e.isComposing && (!inSettings || pressed === 'Escape')) act = KEYS[pressed];
    if (act) {
      e.preventDefault();
      e.stopImmediatePropagation();
      act();
    } else if (pressed === (e.shiftKey ? 'Shift-Tab' : 'Tab')) {
      const fields = [q, radios.find((radio) => radio.checked), ids, keep, opacity, dock]
        .filter((x) => x.offsetParent); // those that are shown
      const i = fields.indexOf(e.target) + (e.shiftKey ? -1 : 1);
      e.preventDefault();
      fields[(i + fields.length) % fields.length].focus();
    } else if (e.target === q) D.util.prefixedKey(e, (text) => { q.value = text; search(); });
  };
  // The language bar and the ribbon type into the search bar (src/ide.js).
  onDown = (e) => {
    inside = p.contains(e.target);
    if (!inside && !staysOpen() && !e.target.closest('#lb,#rbn,#rbn_fold,#toast-container')) close(false);
  };

  const open = () => {
    if (isOpen() || !I.dlg_modal_overlay.hidden || $('.ui-widget-overlay').length) return;
    opener = document.activeElement;
    p.hidden = false;
    showFound(); // first, as what follows needs the layout
    dock.hidden = !!D.ide.floating; // the pane is in the window of the Session
    if (D.prf.aplcartDocked() && !D.ide.floating) {
      p.classList.add(DOCKED);
      D.ide.toggleAplcartPane(true);
    }
    showSettings();
    place();
    fitLegend();
    const row = select(selected);
    row && row.scrollIntoView({ block: 'nearest' });
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown, true);
    inside = true;
    focusSearch();
    const ready = entries.length ? Promise.resolve()
      : load().then((table) => { table && show(table); });
    ready.then(refresh);
  };
  dock.onclick = () => {
    const from = opener;
    D.prf.aplcartDocked.toggle();
    close(false);
    open();
    opener = from;
  };

  return {
    dom: p,
    load,
    close,
    focusSearch,
    // Opens the palette, or brings the keyboard to it, or closes it if it has that.
    toggle() {
      if (!isOpen()) open();
      else if (hasKeyboard()) close();
      else focusSearch();
    },
    // The search bar, if what is typed goes there.
    field: () => (isOpen() && document.activeElement === q ? q : null),
    // Puts the list back at its place after the pane was moved in the document.
    restore() { if (isDocked()) list.scrollTop = scrolled; },
  };
})();

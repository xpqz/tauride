// The ribbon: an alternative to the language bar that shows glyphs by meaning, in groups.
// The preference ribbonItems describes it. src/ribbon_core.js reads that description and decides
// how much of each group to show.
// hooks:
//   type(text)          types an item into the window or field that has the focus
//   tip(item, b, fold)  shows the tooltip of the item with button b, in the fold-out or not
//   hideTip()           hides the tooltip after a moment
//   closeTip()          hides it at once
//   version()           the version of the interpreter, if it is known
//   resized()           is told that the ribbon has another height
D.Ribbon = function Ribbon(hooks) {
  const core = D.ribbonCore;
  const SCROLL_MS = 150;
  const items = new WeakMap(); // the item of each button
  let most; // the greatest number of rows
  let rows; // how many there are
  // The groups on the ribbon: { group, buttons, level, width } and their elements dom, columns,
  // more, tile, bar and short.
  let shown = [];
  let unfolded = null; // the group whose fold-out is open
  let goal = null; // how far the ribbon will be scrolled once it stops, or null if it is still

  const el = (tag, className, text = '') => {
    const e = document.createElement(tag);
    e.className = className;
    e.textContent = text;
    return e;
  };
  // Not reachable with Tab: the glyphs go where the keyboard focus is.
  const button = (className) => {
    const b = el('button', className);
    b.type = 'button';
    b.tabIndex = -1;
    return b;
  };
  // A label, with π in italics as in mathematical text.
  const label = (className, text) => {
    const e = el('span', className);
    e.append(...text.split(/(π)/).map((x) => (x === 'π' ? el('i', '', x) : x)));
    return e;
  };
  const itemButton = (item) => {
    const b = button('rbn_item');
    b.dataset.text = item.text;
    b.setAttribute('aria-label', [item.left, item.text, item.right].filter(Boolean).join(' '));
    b.append(
      label('rbn_label rbn_left', item.left),
      el('span', 'rbn_glyph', item.text),
      label('rbn_label', item.right),
    );
    items.set(b, item);
    return b;
  };
  const columnsOf = (buttons, className) => {
    const r = [];
    for (let i = 0; rows && i < buttons.length; i += rows) {
      const column = el('div', `rbn_column ${className}`);
      column.append(...buttons.slice(i, i + rows));
      r.push(column);
    }
    return r;
  };

  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    // Escape closes the window that has the focus, so it must not get there.
    e.preventDefault();
    e.stopImmediatePropagation();
    this.fold();
  };
  const onDown = (e) => {
    if (!e.target.closest('#rbn_fold,.rbn_more')) this.fold();
  };
  // The browser shows a title right below the pointer, which is where a fold-out opens.
  const setTitles = (on) => {
    shown.forEach(({ group, more }) => {
      if (on) more.title = group.name; else more.removeAttribute('title');
    });
  };
  this.fold = () => {
    if (!unfolded) return;
    setTitles(true);
    unfolded.more.setAttribute('aria-expanded', 'false');
    unfolded = null;
    I.rbn_fold.hidden = true;
    hooks.closeTip();
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('mousedown', onDown, true);
  };
  // Puts the fold-out below the ribbon, at the left edge of its group if there is room for it.
  const place = () => {
    const f = I.rbn_fold;
    const { bottom } = I.rbn.getBoundingClientRect();
    f.style.top = `${bottom}px`;
    f.style.maxHeight = `${window.innerHeight - bottom - 10}px`;
    // Measured at the left edge, as the labels wrap where there is less room.
    f.style.left = '0';
    const width = Math.ceil(f.getBoundingClientRect().width);
    const { left } = unfolded.dom.getBoundingClientRect();
    f.style.left = `${Math.max(0, Math.min(left, window.innerWidth - width))}px`;
  };
  const unfold = (g) => {
    this.fold();
    hooks.closeTip();
    setTitles(false);
    unfolded = g;
    g.more.setAttribute('aria-expanded', 'true');
    I.rbn_fold.setAttribute('aria-label', g.group.name);
    I.rbn_fold_items.replaceChildren(...core.foldOut(g.group, g.level).map(itemButton));
    const f = I.rbn_fold;
    f.hidden = false;
    f.scrollTop = 0;
    f.scrollLeft = 0;
    place();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown, true);
  };

  const setRows = (n) => {
    if (n === rows) return;
    rows = n;
    I.rbn.style.setProperty('--rows', rows);
    shown.forEach((g) => {
      g.group = core.arrange(g.group, rows);
      g.columns.replaceChildren(
        ...columnsOf(g.buttons.slice(0, rows), 'rbn_primary'),
        ...columnsOf(g.buttons.slice(rows), 'rbn_secondary'),
      );
      // A single row has room for the icon only.
      if (rows > 1) g.tile.append(g.short); else g.bar.prepend(g.short);
      g.more.replaceChildren(...(rows ? [g.tile, g.bar] : [g.bar]));
    });
  };
  const setLevel = (g, level) => {
    g.level = level;
    g.dom.dataset.level = level;
    g.more.disabled = !core.foldOut(g.group, level).length;
  };
  // The vertical scroll bar takes room when the ribbon is too high for the window.
  const scrollBar = () => I.rbn_groups.offsetWidth - I.rbn_groups.clientWidth;
  const room = () => I.rbn_groups.getBoundingClientRect().width - scrollBar();
  const widthsShown = () => shown.map((g) => g.width);
  // Shows a button at each end that the ribbon can be scrolled towards.
  const showEnds = () => {
    const { left, right } = core.ends(widthsShown(), room(), I.rbn_groups.scrollLeft);
    I.rbn_left.hidden = !left;
    I.rbn_right.hidden = !right;
    I.rbn_right.style.right = `${scrollBar()}px`;
  };
  const stopScrolling = () => { $(I.rbn_groups).stop(true); goal = null; };
  // Sets the greatest height of the ribbon. A higher one scrolls.
  this.limit = (height) => {
    I.rbn.style.setProperty('--max-height', `${Math.max(0, height)}px`);
  };
  // What decides the items in the fold-out of a group.
  const shape = (g) => g && `${rows} ${g.level}`;
  const inView = (g) => {
    const { left, right } = g.dom.getBoundingClientRect();
    return right > 0 && left < window.innerWidth;
  };
  // Shows as much of each group as there is room for. The panes are laid out again for reasons that
  // leave the groups as they are, so a fold-out only closes when its group shows other items or is
  // out of view.
  this.fit = () => {
    const before = shape(unfolded);
    stopScrolling();
    if (!I.rbn.offsetWidth) { this.fold(); return; }
    const widths = () => shown.map((g) => g.dom.getBoundingClientRect().width);
    const sizes = shown.map((g) => g.buttons.length);
    const show = (width) => {
      const r = core.layout(sizes, most, width, (n, level) => {
        setRows(n);
        shown.forEach((g) => setLevel(g, level));
        return widths();
      });
      setRows(r.rows);
      shown.forEach((g, i) => setLevel(g, r.levels[i]));
    };
    const { width } = I.rbn_groups.getBoundingClientRect();
    show(width);
    // The scroll bar of a ribbon that is too high for the window takes some of the room.
    scrollBar() && show(width - scrollBar());
    widths().forEach((w, i) => { shown[i].width = w; });
    showEnds();
    if (!unfolded) return;
    if (shape(unfolded) === before && inView(unfolded)) place(); else this.fold();
  };
  // Makes the groups from the items that the interpreter supports.
  const make = () => {
    this.fold();
    const bundled = D.prf.lbarOrder.getDefault();
    const { ribbonItems, ribbonRows } = D.prf;
    most = core.isRows(ribbonRows()) ? ribbonRows() : ribbonRows.getDefault();
    // eslint-disable-next-line no-console
    const onError = (e) => { console.error(e); };
    const all = D.menuDsl
      .parseOrDefault(core.parse, ribbonItems(), ribbonItems.getDefault(), onError);
    const groups = core.available(all, bundled, D.lb.order, hooks.version());
    shown = groups.map((g) => core.arrange(g, most)).map((group) => {
      const dom = el('div', 'rbn_group');
      dom.dataset.name = group.name;
      dom.setAttribute('role', 'group');
      dom.setAttribute('aria-label', group.name);
      const columns = el('div', 'rbn_columns');
      const tile = el('span', 'rbn_tile');
      const icon = el('span', 'rbn_icon', group.icon);
      icon.classList.toggle('rbn_pair', ["''", '()', '[]', '{}'].includes(group.icon));
      tile.append(icon);
      const bar = el('span', 'rbn_bar');
      bar.append(el('span', 'rbn_name', group.name), el('span', 'rbn_arrow'));
      const short = el('span', 'rbn_short', group.short);
      const more = button('rbn_more');
      more.setAttribute('aria-label', `More: ${group.name}`);
      more.setAttribute('aria-expanded', 'false');
      dom.append(columns, more);
      const buttons = group.items.map(itemButton);
      return {
        group, buttons, dom, columns, more, tile, bar, short,
      };
    });
    rows = null;
    setRows(most);
    setTitles(true);
    I.rbn_groups.replaceChildren(...shown.map((g) => g.dom));
    this.fit();
  };
  // Runs f, which may give the ribbon another height.
  const resizing = (f) => {
    const before = I.rbn.offsetHeight;
    f();
    I.rbn.offsetHeight !== before && hooks.resized();
  };
  this.build = () => resizing(make);

  [I.rbn, I.rbn_fold].forEach((e) => {
    // The window or field that takes the glyph must keep the focus.
    e.onmousedown = () => !1;
    e.onmouseover = (x) => {
      const b = x.target.closest('.rbn_item');
      const inFold = e === I.rbn_fold;
      // Below the ribbon, a tooltip would cover an open fold-out.
      b && (inFold || !unfolded) && hooks.tip(items.get(b), b, inFold);
    };
    e.onmouseout = (x) => { x.target.closest('.rbn_item') && hooks.hideTip(); };
  });
  I.rbn_groups.onclick = (e) => {
    const b = e.target.closest('.rbn_item');
    const more = e.target.closest('.rbn_more');
    if (b) hooks.type(items.get(b).text);
    if (!more) return;
    const g = shown.find((x) => x.more === more);
    if (g === unfolded) this.fold(); else unfold(g);
  };
  I.rbn_fold.onclick = (e) => {
    const b = e.target.closest('.rbn_item');
    if (!b) return;
    this.fold();
    hooks.type(items.get(b).text);
  };
  // Only a window too narrow for the compact groups scrolls the ribbon sideways. The browser
  // scrolls it up and down in a window that is too low.
  I.rbn.onwheel = (e) => {
    const { scrollHeight, clientHeight } = I.rbn_groups;
    stopScrolling();
    I.rbn_groups.scrollLeft += e.deltaX || (scrollHeight > clientHeight + 1 ? 0 : e.deltaY);
  };
  // An open fold-out would no longer be below its group.
  I.rbn_groups.onscroll = () => { this.fold(); showEnds(); };
  [[I.rbn_left, -1], [I.rbn_right, 1]].forEach(([e, step]) => {
    e.onclick = () => {
      // A click before the ribbon has stopped goes on from where it is going.
      const at = goal === null ? I.rbn_groups.scrollLeft : goal;
      const to = core.scrolled(widthsShown(), room(), e.offsetWidth, at, step);
      stopScrolling();
      goal = to;
      $(I.rbn_groups).animate({ scrollLeft: to }, SCROLL_MS, () => { goal = null; });
    };
  });

  make();
  // The labels are narrower or wider in the font that stands in for one still loading.
  document.fonts.ready.then(() => resizing(this.fit));
};

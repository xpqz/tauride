(function prfUI() {
// Preferences as a whole: the element #prf, with a tab for each page of settings. A pane of the
// session window holds it (src/ide.js) or, on the connection screen, #prf_page.
//
// The pages are in separate files, prf_*.js. Each puts itself in D.prf_tabs under the id of its
// element, and the tabs have the order in which those files load. A change takes effect when it is
// made. A page can have the following properties:
//  name        title of the tab
//  fields      the elements that stand for one preference each, by the rest of their id. The
//              element can be a group of radio buttons, whose values are those of the preference.
//              A field is the name of the preference, or an object:
//    pref        name of the preference
//    key         the property of the preference that the field stands for, if it is an object
//    get(x)      what to show for the value x of the preference
//    set(x)      the value of the preference for what is shown, x
//    check(x)    returns what is wrong with x, if anything: it is then reported, and not saved.
//                Either a text, or {msg,show}: the text, and a function that brings the fault into
//                view, if there is one
//    live        whether a pause in typing is enough for a change, without leaving the field
//  prefs       names of the preferences that the page changes besides those of its fields
//  init(el, changed)
//              called once, before Preferences opens for the first time. The page calls changed
//              after a change that fires no change event: with the field that changed, with a
//              function that makes the change, or with nothing for what is not in fields
//  load()      shows the preferences that are not in fields
//  update()    called after a change and after loading: enables and disables what depends on others
//  save(el)    saves what is not in fields; el is the element that changed, if any. If something
//              cannot be saved, returns {msg,el,show}: what is wrong, with which element, and a
//              function that brings the fault into view
//  reset()     gives the preferences their defaults, if that is not all there is to do
//  restore(old)  gives preferences the values in old, if that takes more than setting them
//  activate()  called when the tab is selected: focuses a control
//  enter()     called when the page comes into view
//  leave()     called when it goes out of view
  const tabs = {};
  D.prf_tabs = tabs;

  const PAUSE = 600; // ms without typing after which a live field takes effect
  let pages; // the pages of tabs, in order, with what is kept about each
  let gl; // the layout of the tabs. It is made when there is a size to give it
  let front; // the page whose tab is selected
  let inView; // the same, while Preferences is in view
  let open = false;
  let changing = null; // the page that is changing preferences

  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);

  // Says next to an element what is wrong with it, or no longer does.
  const report = (p, el, msg, show) => {
    let m = p.faults.get(el);
    if (!msg) {
      if (!m) return;
      m.remove();
      p.faults.delete(el);
      el.removeAttribute('aria-invalid');
      return;
    }
    if (!m) {
      m = document.createElement('div');
      m.className = 'prf_fault';
      m.setAttribute('role', 'alert');
      (el.closest('p,.row') || p.el.querySelector('.prf_bar')).after(m);
      p.faults.set(el, m);
      el.setAttribute('aria-invalid', true);
    }
    m.textContent = msg;
    if (!show) return;
    const b = document.createElement('button');
    b.textContent = 'Show';
    b.onclick = () => { show(); return !1; };
    m.append(' ', b);
  };
  const updateStatus = (p) => {
    p.revert.disabled = !p.faults.size
      && Object.keys(p.undo).every((k) => same(p.undo[k], D.prf[k]()));
    p.tab && p.tab.classList.toggle('prf_wrong', !!p.faults.size);
  };

  const isGroup = (el) => el.getAttribute('role') === 'radiogroup';
  const radios = (el) => [...el.querySelectorAll('[type=radio]')];
  // For a group of radio buttons, it is undefined if none is chosen.
  const valueOf = (el) => {
    if (isGroup(el)) return (radios(el).find((x) => x.checked) || {}).value;
    return el.type === 'checkbox' ? +el.checked : el.value;
  };
  const isPartOf = (el, field) => field === el || (isGroup(field) && field.contains(el));

  const showField = (p, f) => {
    let x = D.prf[f.pref]();
    if (f.key) x = x[f.key];
    if (f.get) x = f.get(x);
    if (isGroup(f.el)) radios(f.el).forEach((e) => { e.checked = e.value === x; });
    else if (f.el.type === 'checkbox') f.el.checked = !!x;
    else f.el.value = x;
    report(p, f.el, null);
  };
  const saveField = (p, f) => {
    let x = valueOf(f.el);
    const fault = f.check && f.check(x);
    report(p, f.el, fault && (fault.msg || fault), fault && fault.show);
    if (fault) return;
    if (f.set) x = f.set(x);
    D.prf[f.pref](f.key ? { ...D.prf[f.pref](), [f.key]: x } : x);
  };
  const load = (p) => {
    clearTimeout(p.timer); p.timer = 0;
    [...p.faults.keys()].forEach((el) => report(p, el, null));
    p.fields.forEach((f) => showField(p, f));
    p.t.load && p.t.load();
    p.t.update && p.t.update();
    updateStatus(p);
  };
  // Runs f, which changes preferences on behalf of a page.
  const change = (p, f) => {
    const former = changing;
    changing = p;
    try { f(); } finally { changing = former; }
    updateStatus(p);
  };
  // Saves an element that changed, or if it is not a field, what is not in fields.
  const commit = (p, el) => {
    clearTimeout(p.timer); p.timer = 0;
    p.t.update && p.t.update();
    p.fields.forEach((f) => f.el.disabled && p.faults.has(f.el) && showField(p, f));
    change(p, () => {
      const field = p.fields.find((f) => isPartOf(el, f.el));
      if (field) { saveField(p, field); return; }
      const fault = p.t.save && p.t.save(el);
      if (p.fault && (!fault || fault.el !== p.fault)) report(p, p.fault, null);
      p.fault = fault && fault.el;
      if (fault) report(p, fault.el, fault.msg, fault.show);
    });
  };
  const flush = () => {
    const a = document.activeElement;
    I.prf.contains(a) && a.blur(); // a changed field fires its change event
    pages.forEach((p) => p.timer && commit(p, p.typed));
  };
  const reset = (p) => {
    change(p, () => {
      if (p.t.reset) p.t.reset();
      else p.prefs.forEach((k) => D.prf[k](D.prf[k].getDefault()));
    });
    load(p);
  };
  const revert = (p) => {
    const old = p.undo;
    change(p, () => {
      if (p.t.restore) p.t.restore(old);
      else Object.keys(old).forEach((k) => D.prf[k](old[k]));
    });
    p.undo = {};
    load(p);
    p.t.activate && p.t.activate(); // the button, now disabled, cannot keep the focus
  };

  const initPage = (id) => {
    const t = tabs[id];
    const q = J[id];
    const p = {
      t,
      id,
      el: I[id],
      faults: new Map(), // by element, the message about what is wrong with it
      undo: {}, // the values that preferences had before the page changed them
      revert: q.rvt,
    };
    p.fields = Object.entries(t.fields || {}).map(([k, f]) => ({
      ...(typeof f === 'string' ? { pref: f } : f), el: q[k],
    }));
    p.prefs = [...new Set([...p.fields.map((f) => f.pref), ...(t.prefs || [])])];
    p.el.tabIndex = -1;
    t.init && t.init(p.el, (x) => {
      if (typeof x === 'function') change(p, x); else commit(p, x);
    });
    // jQuery's handlers also hear the change events that jQuery itself fires, for access keys.
    $(p.el).on('change', (e) => { commit(p, e.target); }).on('input', (e) => {
      const field = p.fields.find((f) => isPartOf(e.target, f.el));
      if (!field) return;
      p.revert.disabled = false;
      if (!field.live) return;
      clearTimeout(p.timer);
      p.typed = e.target;
      p.timer = setTimeout(() => commit(p, e.target), PAUSE);
    });
    q.rvt.onclick = () => { revert(p); return !1; };
    q.rst.onclick = () => { reset(p); return !1; };
    p.prefs.forEach((k) => {
      D.prf[k]((_, old) => {
        if (changing === p) {
          if (!(k in p.undo)) p.undo[k] = old;
          return;
        }
        if (!open) return;
        const fields = p.fields.filter((f) => f.pref === k);
        if (fields.length) fields.forEach((f) => showField(p, f));
        else p.t.load && p.t.load();
        p.t.update && p.t.update();
        updateStatus(p);
      });
    });
    return p;
  };
  const init = () => {
    pages = Object.keys(tabs).map(initPage);
    [front] = pages;
    I.prf.addEventListener('keydown', (e) => {
      if (e.defaultPrevented) return;
      const k = D.util.fmtKey(e);
      if (k === 'Escape') {
        e.preventDefault();
        D.prfPane.close();
      } else if (k === 'F12' && D.wm) {
        e.preventDefault();
        D.wm.current().toggleDevTools();
      }
    });
    I.prf_page_close.onclick = () => { D.prfPane.close(); return !1; };
    window.addEventListener('resize', () => { I.prf_page.hidden || D.prfPane.fit(); });
  };

  // Tells the pages which of them is in view, if any.
  const setView = (p) => {
    if (inView === p) return;
    inView && inView.t.leave && inView.t.leave();
    inView = p;
    p && p.t.enter && p.t.enter();
  };
  const layOut = () => {
    gl = new GoldenLayout({
      settings: {
        reorderEnabled: false,
        reorderOnTabMenuClick: false,
        showCloseIcon: false,
        showMaximiseIcon: false,
        showPopoutIcon: false,
      },
      dimensions: { headerHeight: 25 },
      content: [{
        type: 'stack',
        isClosable: false,
        content: pages.map((p) => ({
          type: 'component',
          componentName: 'page',
          componentState: { id: p.id },
          title: p.t.name,
          isClosable: false,
          reorderEnabled: false,
        })),
      }],
    }, $(I.prf));
    gl.registerComponent('page', function Page(c, { id }) {
      const p = pages.find((x) => x.id === id);
      this.container = c;
      c.getElement().addClass('prf_page').append(p.el);
      c.on('tab', (tab) => { [p.tab] = tab.element; });
    });
    gl.init();
    const [stack] = gl.root.contentItems;
    stack.on('activeContentItemChanged', (item) => {
      front = pages.find((p) => p.id === item.config.componentState.id);
      inView && setView(front);
      // A click on the tab takes the focus away once the event is over.
      setTimeout(D.prfPane.focus, 0);
    });
    pages.forEach(updateStatus);
  };

  // What holds #prf calls these.
  D.prfPane = {
    mount(parent) {
      parent.append(I.prf);
      I.prf.hidden = false;
    },
    // #prf stays in the document, because its pages look for their elements there.
    unmount() {
      if (!open) return;
      flush();
      open = false;
      setView(null);
      D.prfPane.endPrint();
      I.prf.hidden = true;
      document.body.append(I.prf);
    },
    // Gives the tabs the size of the pane. A pane that is out of view has none.
    fit() {
      const w = I.prf.clientWidth;
      const h = I.prf.clientHeight;
      if (!open || !w || !h) return;
      if (gl) gl.updateSize(w, h); else layOut();
      setView(front);
    },
    hide() { setView(null); },
    focus() {
      if (!inView || inView.el.contains(document.activeElement)) return;
      if (inView.t.activate) inView.t.activate(); else inView.el.focus();
    },
    close() {
      if (!open) return;
      flush();
      if (I.prf_page.hidden) D.ide.hidePreferences();
      else D.prfPane.closePage();
    },
    closePage() {
      if (I.prf_page.hidden) return;
      D.prfPane.unmount();
      I.prf_page.hidden = true;
    },
    // Prints a page by itself: a copy of it, as the pane can show only a part.
    print(el) {
      D.prfPane.endPrint();
      const copy = el.cloneNode(true);
      const inputs = (e) => [...e.querySelectorAll('input,select')];
      const from = inputs(el);
      inputs(copy).forEach((x, i) => { x.value = from[i].value; x.checked = from[i].checked; });
      const sheet = document.createElement('div');
      sheet.id = 'prf_print';
      sheet.append(copy);
      document.body.append(sheet);
      document.body.classList.add('prf_printing');
      window.addEventListener('afterprint', D.prfPane.endPrint);
      if (D.wm) D.wm.current().print(); else window.print();
    },
    endPrint() {
      window.removeEventListener('afterprint', D.prfPane.endPrint);
      document.body.classList.remove('prf_printing');
      const sheet = document.getElementById('prf_print');
      sheet && sheet.remove();
    },
  };

  // Opens Preferences, or brings it to the front, on the tab with the given id or else on the one
  // selected last.
  D.prf_ui = function PrfUI(tab) {
    if (D.ide && D.ide.floating) {
      D.ipc.of.ride_master.emit('prfShow', tab);
      return !1;
    }
    if (!pages) init();
    if (!open) {
      open = true;
      // A page with a fault keeps what was typed there.
      pages.forEach((p) => { p.undo = {}; if (p.faults.size) updateStatus(p); else load(p); });
    }
    front = pages.find((p) => p.id === tab) || front;
    if (D.ide) D.ide.showPreferences();
    else {
      I.prf_page.hidden = false;
      D.prfPane.mount(I.prf_page_body);
    }
    const target = front; // making the layout selects the first tab
    D.prfPane.fit();
    if (gl) {
      const [stack] = gl.root.contentItems;
      const item = stack.contentItems.find((x) => x.config.componentState.id === target.id);
      stack.getActiveContentItem() === item || stack.setActiveContentItem(item);
    }
    front = target;
    setTimeout(D.prfPane.focus, 0);
    return !1;
  };
}());

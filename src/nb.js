// Notebook pane: a Jupyter notebook shown as a Golden Layout tab.
// Markdown, stored HTML and stored outputs are sanitised with DOMPurify
// before they reach the DOM; nothing here evaluates notebook content.
(function Nb() {
  const core = () => D.nbCore;
  const notebooks = new Set();
  const pending = {}; // id -> { nb, title } handed from open() to the layout component
  let nextId = 1;

  const sanitize = (html) => DOMPurify.sanitize(html, core().sanitizeOptions);
  const fileBase = () => {
    if (!D.el) return null;
    return D.win ? 'http://ridefile.localhost' : 'ridefile://localhost';
  };
  // One handler on the notebook root covers every link in Markdown and in
  // outputs: nothing navigates the page, and only web and mail links open.
  const onLinkClick = (e) => {
    const a = e.target.closest && e.target.closest('a, area');
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href') || a.getAttribute('xlink:href') || '';
    if (!/^(https?:|mailto:)/i.test(href)) return;
    if (D.openExternal) D.openExternal(href);
    else window.open(href, '_blank', 'noopener');
  };

  // The element a Markdown cell renders into. `dir` is the notebook's
  // directory, or null when the notebook did not come from a path.
  const renderMarkdown = (src, dir) => {
    const root = document.createElement('div');
    root.className = 'nb_md';
    core().splitMyst(src).forEach((part) => {
      const box = document.createElement('div');
      if (part.kind === 'image') {
        const img = document.createElement('img');
        img.setAttribute('src', part.src);
        img.setAttribute('alt', part.alt);
        if (part.width) img.setAttribute('width', part.width);
        box.innerHTML = sanitize(img.outerHTML);
      } else if (part.kind === 'code') {
        const pre = document.createElement('pre');
        pre.textContent = part.text;
        box.appendChild(pre);
      } else {
        box.innerHTML = sanitize(marked.parse(part.text));
      }
      if (part.kind === 'admonition') {
        box.className = `nb_admonition nb_${part.type}`;
        if (part.title) {
          const t = document.createElement('div');
          t.className = 'nb_admonition_title';
          t.textContent = part.title;
          box.insertBefore(t, box.firstChild);
        }
      }
      root.appendChild(box);
    });
    root.querySelectorAll('img').forEach((img) => {
      const r = core().resolveImageSrc(img.getAttribute('src') || '', dir, fileBase());
      if (r) img.setAttribute('src', r);
    });
    return root;
  };

  const renderOutput = (o) => {
    let e;
    switch (o.kind) {
      case 'html':
        e = document.createElement('div');
        e.className = 'nb_out nb_html';
        e.innerHTML = sanitize(o.value);
        break;
      case 'png':
        e = document.createElement('img');
        e.className = 'nb_out nb_png';
        e.src = `data:image/png;base64,${o.value}`;
        break;
      default:
        e = document.createElement('pre');
        e.className = o.kind === 'error' ? 'nb_out nb_err session-aplerr' : 'nb_out';
        e.textContent = o.value;
    }
    return e;
  };

  const div = (cls) => {
    const e = document.createElement('div');
    e.className = cls;
    return e;
  };

  const makeEditor = (host, value) => {
    const fs = D.zoom2fs[D.prf.zoom() + 10];
    const me = monaco.editor.create(host, {
      value,
      language: 'apl-nb',
      fontFamily: 'apl',
      fontSize: fs,
      lineHeight: fs + 2,
      automaticLayout: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      scrollbar: {
        vertical: 'hidden', horizontal: 'hidden', alwaysConsumeMouseWheel: false,
      },
      overviewRulerLanes: 0,
      overviewRulerBorder: false,
      hideCursorInOverviewRuler: true,
      lineNumbers: 'off',
      folding: false,
      glyphMargin: false,
      renderLineHighlight: 'none',
      contextmenu: false,
      wordWrap: 'off',
      fixedOverflowWidgets: true,
      unicodeHighlight: { ambiguousCharacters: false },
    });
    const fit = () => {
      const h = me.getContentHeight();
      host.style.height = `${h}px`;
      me.layout({ width: host.clientWidth, height: h });
    };
    me.onDidContentSizeChange(fit);
    fit();
    return me;
  };

  // One runner serves every notebook, so a single line is in flight in the
  // session at a time. `owner` is set from the start of a run until it ends
  // and records which notebook it belongs to.
  let runner = null;
  let owner = null;
  const getRunner = () => {
    if (!runner) {
      runner = core().createRunner({
        exec: (l) => {
          // se.add reverts unsent edits when it echoes a line, unless the
          // draft is preserved; the flag lasts until the next prompt.
          if (D.ide.wins[0]) D.ide.wins[0].preserveDraft = true;
          D.send('Execute', { trace: 0, text: `      ${l}\n` });
          D.ide.getStats();
        },
        send: (name, args) => { D.send(name, args); },
      });
    }
    return runner;
  };
  const sessionState = () => {
    const ide = D.ide || {};
    return {
      connected: !!(ide.connected && !ide.dead && ide.promptReceived),
      promptType: ide.promptType,
      pending: ide.pending,
    };
  };
  // Why this notebook cannot start a run now, or null.
  const whyNot = () => {
    if (owner) return 'a notebook is running';
    return core().canRun(sessionState());
  };

  const refresh = () => {
    const why = whyNot();
    notebooks.forEach((nb) => nb.applyRunState(why, owner && owner.nb === nb));
  };

  const endRun = (o) => {
    if (owner !== o) return;
    owner = null;
    refresh();
  };

  // Ends the run if `nb` (or any notebook, when omitted) owns it. The line
  // in flight keeps running in the session; no further output is collected.
  const abort = (nb) => {
    if (!owner || (nb && owner.nb !== nb)) return;
    const o = owner;
    owner = null;
    if (o.seq) o.seq.cancel();
    if (runner) runner.abort();
    o.nb.endCell(o.cell);
    refresh();
  };

  const runCell = (o, i, done) => {
    const { nb } = o;
    const source = nb.editors[i] ? nb.editors[i].getValue() : nb.cells[i].source;
    const lines = core().adaptCell(source);
    o.cell = i;
    nb.setOutputs(i, []);
    nb.cellEls[i].classList.add('nb_running');
    const finish = (r) => {
      nb.endCell(i);
      o.cell = null;
      done(r);
    };
    const start = () => {
      const why = core().canRun(sessionState());
      if (why) {
        nb.appendOutput(i, { kind: 'error', value: `Not run: ${why}.` });
        finish({ interrupted: true });
        return;
      }
      getRunner().run(lines, {
        output: (out) => nb.appendOutput(i, out),
        waiting: () => nb.showWaiting(i),
        done: (d) => finish({ interrupted: d.interrupted }),
      });
    };
    const cmd = core().destructiveInCell(source);
    if (!cmd) { start(); return; }
    $.confirm(`This cell runs ${cmd}, which replaces or ends the workspace. Run it?`, 'Run Notebook Cell', (yes) => {
      if (owner !== o) return;
      if (yes) { start(); return; }
      nb.appendOutput(i, { kind: 'text', value: `Skipped: not running ${cmd}.` });
      finish({ interrupted: false });
    });
  };

  // Prepares the session as a run owned by `nb`, silently where the
  // interpreter supports it; otherwise the lines run visibly in the session.
  // Their output is not shown in any cell.
  const prepareSession = (nb) => {
    const why = whyNot();
    if (why) { nb.setNotice(`Workspace not cleared: ${why}.`); return; }
    const o = { nb, seq: null, cell: null };
    owner = o;
    refresh();
    if (D.silex && D.silexCore.supports(D.remoteIdentification)) {
      core().prepareSession(D.silex, nb.dir).then(() => {
        if (owner === o) endRun(o);
      }, (e) => {
        if (owner !== o) return;
        endRun(o);
        nb.setNotice(`Could not prepare the session: ${e.message.replace(/^silex: /, '')}.`);
      });
      return;
    }
    let firstError = null;
    getRunner().run(core().loadLines(nb.dir), {
      output: (out) => {
        if (out.kind === 'error' && firstError === null) firstError = String(out.value).trim();
      },
      waiting: () => {},
      done: () => {
        if (owner !== o) return;
        endRun(o);
        if (firstError !== null) nb.setNotice(`Could not prepare the session: ${firstError}.`);
      },
    });
  };

  // Asks once, after the notebook is mounted, whether to clear the workspace.
  const offerClear = (nb) => {
    if (!nb.runnable) return;
    $.confirm('Opening this notebook clears the workspace. Clear it now?', 'Open Notebook', (yes) => {
      if (yes && notebooks.has(nb)) prepareSession(nb);
    });
  };

  const runCells = (nb, indices) => {
    if (!nb.runnable || !indices.length || whyNot()) return;
    const o = { nb, seq: null, cell: null };
    owner = o;
    refresh();
    const last = indices[indices.length - 1];
    o.seq = core().runCells(indices, (i, done) => runCell(o, i, (r) => {
      if (r.interrupted || i === last) endRun(o);
      done(r);
    }));
  };

  // One open notebook. el is the pane's root; cellEls[i] holds cell i, whose
  // outputs live in outEls[i]; editors[i] is the Monaco editor of a code
  // cell and undefined for other cells.
  class Notebook {
    constructor(parsed, name, dir) {
      this.cells = parsed.cells;
      this.runnable = parsed.runnable;
      this.name = name;
      this.dir = dir;
      this.editors = [];
      this.hosts = []; // code cells' editor containers, filled by attach()
      this.cellEls = [];
      this.outEls = [];
      this.el = div('nb');
      this.el.addEventListener('click', onLinkClick);
      this.el.addEventListener('auxclick', onLinkClick);
      this.header = div('nb_header');
      this.el.appendChild(this.header);
      if (!parsed.runnable) {
        const n = div('nb_notice');
        n.textContent = `This notebook is for the ${parsed.kernel || 'unknown'} kernel; it can be read but not run.`;
        this.header.appendChild(n);
      } else {
        this.buildToolbar();
      }
      this.body = div('nb_cells');
      this.el.appendChild(this.body);
      this.cells.forEach((c, i) => this.addCell(c, i));
    }

    // A message in the header, replacing any earlier one of this kind.
    setNotice(text) {
      if (!this.sessionNotice) {
        this.sessionNotice = div('nb_notice');
        this.header.appendChild(this.sessionNotice);
      }
      this.sessionNotice.textContent = text;
    }

    addCell(c, i) {
      const cell = div(`nb_cell nb_${c.type}`);
      cell.dataset.index = i;
      if (c.type === 'markdown') {
        cell.appendChild(renderMarkdown(c.source, this.dir));
      } else if (c.type === 'code') {
        const host = div('nb_code');
        cell.appendChild(host);
        this.hosts[i] = host;
        const out = div('nb_outputs');
        cell.appendChild(out);
        this.outEls[i] = out;
        this.setOutputs(i, c.outputs);
      } else {
        const pre = document.createElement('pre');
        pre.className = 'nb_raw';
        pre.textContent = c.source;
        cell.appendChild(pre);
      }
      this.cellEls[i] = cell;
      this.body.appendChild(cell);
    }

    // Monaco measures its font and width from the document, so the editors
    // are created only once the pane's element is attached.
    attach() {
      this.hosts.forEach((host, i) => {
        if (host && !this.editors[i]) {
          const ed = makeEditor(host, this.cells[i].source);
          this.editors[i] = ed;
          if (this.runnable) {
            // Monaco's keybinding service is shared by all editors, so the
            // binding is scoped to this editor with a context.
            const key = monaco.KeyMod.Shift + monaco.KeyCode.Enter;
            const when = `editorId == ${ed.getId()}`;
            const run = () => this.runCell(i);
            if (D.mac) {
              const command = `nb-run-${ed.getId()}`;
              const ds = [
                monaco.editor.registerCommand(command, run),
                monaco.editor.addKeybindingRules([{ command, keybinding: key, when }]),
              ];
              ed.onDidDispose(() => ds.forEach((d) => d.dispose()));
            } else ed.addCommand(key, run, when);
            ed.onDidFocusEditorText(() => { this.current = i; });
          }
        }
      });
      refresh();
    }

    buildToolbar() {
      const bar = div('nb_toolbar');
      const button = (label, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.addEventListener('click', onClick);
        bar.appendChild(b);
        return b;
      };
      this.runBtn = button('Run cell', () => this.runCurrent());
      this.runAllBtn = button('Run all', () => this.runAll());
      this.stopBtn = button('Interrupt', () => { if (runner && runner.busy()) runner.interrupt(); else abort(this); });
      this.header.appendChild(bar);
    }

    codeIndices() {
      return this.cells.map((c, i) => (c.type === 'code' ? i : -1)).filter((i) => i >= 0);
    }

    runCell(i) { runCells(this, [i]); }

    runAll() { runCells(this, this.codeIndices()); }

    runCurrent() {
      const i = this.current != null ? this.current : this.codeIndices()[0];
      if (i != null) this.runCell(i);
    }

    // Run controls follow the session: `why` is the reason a run cannot
    // start (null when it can); the editors are read-only whenever it cannot.
    applyRunState(why, owns) {
      if (!this.runnable) return;
      const title = why || '';
      [this.runBtn, this.runAllBtn].forEach((b) => { b.disabled = !!why; b.title = title; });
      this.stopBtn.disabled = !owns;
      this.stopBtn.title = owns ? '' : 'Nothing in this notebook is running';
      this.editors.forEach((e) => e && e.updateOptions({ readOnly: !!why }));
    }

    appendOutput(i, o) {
      const el = this.outEls[i];
      if (!el) return;
      this.clearWaiting(i);
      el.appendChild(renderOutput(o));
    }

    showWaiting(i) {
      const el = this.outEls[i];
      if (!el || el.querySelector('.nb_waiting')) return;
      const n = div('nb_waiting');
      n.textContent = 'Waiting for input in the session.';
      el.appendChild(n);
    }

    clearWaiting(i) {
      const el = this.outEls[i];
      const n = el && el.querySelector('.nb_waiting');
      if (n) n.remove();
    }

    endCell(i) {
      if (i == null || !this.cellEls[i]) return;
      this.cellEls[i].classList.remove('nb_running');
      this.clearWaiting(i);
    }

    setOutputs(i, outputs) {
      const el = this.outEls[i];
      if (!el) return;
      el.textContent = '';
      outputs.forEach((o) => el.appendChild(renderOutput(o)));
    }

    close() {
      abort(this);
      this.editors.forEach((e) => e && e.dispose());
      this.editors = [];
      this.hosts = [];
      notebooks.delete(this);
      this.el.remove();
    }
  }

  // The Golden Layout component: registered as 'nb' in ide.js.
  const mount = (container, state) => {
    const p = pending[state.id];
    delete pending[state.id];
    if (!p) { container.getElement().append(div('nb_empty')); return undefined; }
    const { nb } = p;
    notebooks.add(nb);
    nb.container = container;
    container.getElement().append(nb.el);
    container.on('destroy', () => nb.close());
    nb.attach();
    offerClear(nb);
    return nb;
  };

  // Next to an open notebook if there is one, else beside the session.
  const addToLayout = (config) => {
    const { gl } = D.ide;
    const bro = gl.root.getComponentsByName('nb')[0];
    if (bro && bro.container) {
      bro.container.parent.parent.addChild(config);
      return;
    }
    let [p] = gl.root.contentItems;
    if (p.type !== 'row') {
      const q = gl.createContentItem({ type: 'row' }, p);
      p.parent.replaceChild(p, q);
      q.addChild(p); q.callDownwards('setSize'); p = q;
    }
    p.addChild(config);
  };

  const open = (text, name, dir) => {
    let parsed;
    try {
      parsed = core().parseNotebook(text);
    } catch (e) {
      $.err(e.message, 'Open Notebook');
      return null;
    }
    if (!D.ide || !D.ide.gl) { $.err('Connect to a session first.', 'Open Notebook'); return null; }
    const nb = new Notebook(parsed, name, dir);
    const id = nextId; nextId += 1;
    pending[id] = { nb };
    try {
      addToLayout({
        type: 'component', componentName: 'nb', componentState: { id }, title: name,
      });
    } catch (e) {
      delete pending[id];
      nb.close();
      $.err(e.message, 'Open Notebook');
      return null;
    }
    return nb;
  };

  const dirOf = (p) => p.replace(/[\\/][^\\/]*$/, '') || '/';
  const baseOf = (p) => p.replace(/^.*[\\/]/, '');

  const pick = async () => {
    if (!D.ide || !D.ide.gl) { $.err('Connect to a session first.', 'Open Notebook'); return; }
    if (D.el) {
      const options = {
        title: 'Open Notebook',
        filters: [{ name: 'Jupyter Notebook', extensions: ['ipynb'] }],
        properties: ['openFile'],
      };
      const r = await D.el.dialog.showOpenDialog(D.wm.main().native, options);
      const [p] = (r && r.filePaths) || [];
      if (!p) return;
      let text;
      try { text = nodeRequire('fs').readFileSync(p, 'utf8'); } catch (e) {
        $.err(e.message, 'Open Notebook');
        return;
      }
      open(text, baseOf(p), dirOf(p));
      return;
    }
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.ipynb';
    inp.onchange = async () => {
      const [f] = inp.files;
      if (f) open(await f.text(), f.name, null);
    };
    inp.click();
  };

  // ide.js passes every message here after its own handler has run, so
  // ide.promptType is current when the runner sends the next line.
  const recv = (name, args) => {
    if (!notebooks.size) return;
    try {
      if (runner) runner.recv(name, args);
      if (name === 'SetPromptType' || name === 'Disconnect' || name === 'SysError') refresh();
    } catch (e) {
      setTimeout(() => { throw e; }); // surfaced without stopping the message queue
    }
  };

  D.nb = {
    notebooks,
    open,
    pick,
    mount,
    recv,
    claimsHTML: () => !!(runner && runner.busy()),
    disconnected: () => { abort(); refresh(); },
  };
}());

// Notebook pane (#173): a Jupyter notebook shown as a Golden Layout tab.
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
    const a = e.target.closest && e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href') || '';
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
      box.innerHTML = sanitize(marked.parse(part.text));
      if (part.kind === 'admonition') box.className = `nb_admonition nb_${part.type}`;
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
      language: 'apl',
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

  // One open notebook. el is the pane's root; cellEls[i] holds cell i, whose
  // outputs live in outputEl(i); editors[i] is the Monaco editor of a code
  // cell and undefined for other cells.
  class Notebook {
    constructor(parsed, name, dir) {
      this.cells = parsed.cells;
      this.runnable = parsed.runnable;
      this.kernel = parsed.kernel;
      this.name = name;
      this.dir = dir;
      this.editors = [];
      this.hosts = []; // code cells' editor containers, filled by attach()
      this.cellEls = [];
      this.outEls = [];
      this.el = div('nb');
      this.el.addEventListener('click', onLinkClick);
      this.header = div('nb_header');
      this.el.appendChild(this.header);
      if (!parsed.runnable) {
        const n = div('nb_notice');
        n.textContent = `This notebook is for the ${parsed.kernel || 'unknown'} kernel; it can be read but not run.`;
        this.header.appendChild(n);
      }
      this.body = div('nb_cells');
      this.el.appendChild(this.body);
      this.cells.forEach((c, i) => this.addCell(c, i));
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
        if (host && !this.editors[i]) this.editors[i] = makeEditor(host, this.cells[i].source);
      });
    }

    outputEl(i) { return this.outEls[i]; }

    setOutputs(i, outputs) {
      const el = this.outEls[i];
      if (!el) return;
      el.textContent = '';
      outputs.forEach((o) => el.appendChild(renderOutput(o)));
    }

    close() {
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

  D.nb = {
    notebooks, open, pick, mount,
  };
}());

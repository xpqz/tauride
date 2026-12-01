// Notebook pane: the part that needs neither the DOM nor Tauri, so
// `npm run test:unit` can drive it. It loads as a plain script in the webview
// (D.nbCore) and as a module in node.
(function nbCoreModule(root) {
  const bad = (why) => new Error(`not a notebook: ${why}`);
  // nbformat stores text as a string or as an array of lines that join with ''.
  const join = (s) => (Array.isArray(s) ? s.join('') : String(s == null ? '' : s));

  const mapOutput = (o) => {
    switch (o.output_type) {
      case 'stream':
        return { kind: o.name === 'stderr' ? 'error' : 'text', value: join(o.text) };
      case 'error':
        return { kind: 'error', value: Array.isArray(o.traceback) ? o.traceback.join('\n') : join(o.traceback) };
      case 'execute_result':
      case 'display_data': {
        const d = o.data || {};
        if ('text/html' in d) return { kind: 'html', value: join(d['text/html']) };
        if ('image/png' in d) return { kind: 'png', value: join(d['image/png']).replace(/\s+/g, '') };
        if ('text/plain' in d) return { kind: 'text', value: join(d['text/plain']) };
        return null;
      }
      default:
        return null;
    }
  };

  const mapCell = (c) => ({
    type: c.cell_type === 'markdown' || c.cell_type === 'code' ? c.cell_type : 'raw',
    source: join(c.source),
    outputs: Array.isArray(c.outputs) ? c.outputs.map(mapOutput).filter(Boolean) : [],
  });

  // A notebook runs in the session when its kernel is Dyalog's.
  const parseNotebook = (text) => {
    let j;
    try { j = JSON.parse(text); } catch (e) { throw bad(e.message); }
    if (!j || typeof j !== 'object') throw bad('not an object');
    if (!(j.nbformat >= 4)) throw bad('nbformat < 4');
    if (!Array.isArray(j.cells)) throw bad('no cells');
    const meta = j.metadata || {};
    const kernel = (meta.kernelspec && meta.kernelspec.name) || '';
    const lang = String((meta.language_info && meta.language_info.name) || '').toLowerCase();
    return {
      runnable: /dyalog/i.test(kernel) || lang === 'apl',
      kernel,
      cells: j.cells.map(mapCell),
    };
  };

  // The Dyalog kernel handles these itself; a session has no use for them.
  const kernelOnly = /^\s*(%suspend\b|\]dinput\b)/i;
  const quote = (t) => `'${t.replace(/'/g, "''")}'`;
  // A ∇ block typed into the session would open the editor, so a terminated
  // block is defined in one line with ⎕FX. ⎕FX reports a rejected definition
  // as a number rather than a name; the wrapper turns that into text.
  const fx = (header, body) => {
    const defn = body.length ? [header, ...body].map(quote).join(' ') : `,⊂${quote(header)}`;
    return `{0≠10|⎕DR ⍵:'DEFN ERROR'}⎕FX ${defn}`;
  };

  // The lines to send to the session for one code cell. Never runs anything.
  const adaptCell = (source) => {
    const lines = String(source).split(/\r?\n/)
      .filter((l) => l.trim() !== '' && !kernelOnly.test(l));
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const t = lines[i].trim();
      let j = i + 1;
      if (t.length > 1 && t[0] === '∇') {
        while (j < lines.length && lines[j].trim() !== '∇') j += 1;
      }
      if (t.length > 1 && t[0] === '∇' && j < lines.length) {
        out.push(fx(t.slice(1).trim(), lines.slice(i + 1, j)));
        i = j + 1;
      } else {
        out.push(lines[i]);
        i += 1;
      }
    }
    return out;
  };

  // The first command that replaces or ends the workspace, as written.
  const destructiveCommand = (lines) => {
    const found = lines.map((line) => {
      const code = line.replace(/'(?:[^']|'')*'/g, "''").replace(/⍝.*/, '');
      return /^\s*(\)(?:clear|load|xload|off)\b)/i.exec(code) || /(⎕OFF)\b/i.exec(code);
    }).find(Boolean);
    return found ? found[1] : null;
  };

  // destructiveCommand on a cell as written, before adaptCell quotes ∇ bodies.
  const destructiveInCell = (source) => destructiveCommand(String(source).split(/\r?\n/));

  // The lines that prepare the session when a notebook opens: they are not
  // cell source, so destructiveCommand does not apply to them. CD's left
  // argument 1 skips its relative-tie check, which is moot after )clear.
  const loadLines = (dir) => {
    const lines = [')clear'];
    if (dir != null) lines.push(`1 ⎕SE.Dyalog.Utils.CD '${String(dir).replace(/'/g, "''")}'`);
    return lines;
  };

  // Prepares the session silently: )clear as a raw line, since a system
  // command cannot run inside silent execute's wrapper, then CD.
  const prepareSession = (silex, dir) => {
    const [clear, cd] = loadLines(dir);
    const cleared = silex(clear, { raw: true });
    return cd ? cleared.then(() => silex(cd)) : cleared;
  };

  // Runs lines against the session, one in flight at a time, and turns the
  // RIDE traffic that follows each into cell output. `recv` must see every
  // message after the IDE has handled it; `io.exec` types a line into the
  // session and is a no-op while the interpreter is busy (prompt type 0).
  const createRunner = (io) => {
    let run = null;
    const fresh = () => ({
      parts: [], errored: false, cutDue: false, cutSent: false,
    });

    const flush = () => {
      const kind = run.line.errored ? 'error' : 'text';
      const emit = (chunks) => {
        const value = chunks.join('').replace(/\n$/, '');
        if (value !== '') run.h.output({ kind, value });
      };
      let chunks = [];
      run.line.parts.forEach((p) => {
        if (typeof p === 'string') chunks.push(p);
        else {
          emit(chunks);
          chunks = [];
          run.h.output(p);
        }
      });
      emit(chunks);
    };
    const sendLine = () => { io.exec(run.lines[run.i]); };
    const finishLine = () => {
      flush();
      if (run.line.errored) run.anyError = true;
      if (run.interrupted || run.i + 1 >= run.lines.length) {
        const { h, anyError, interrupted } = run;
        run = null;
        h.done({ error: anyError, interrupted });
        return;
      }
      run.i += 1;
      run.line = fresh();
      sendLine();
    };
    const asText = (a) => (a && a.result != null ? String(a.result) : '');

    const recv = (name, args) => {
      if (!run) return;
      const a = args || {};
      const { line } = run;
      const cutting = line.cutSent;
      switch (name) {
        case 'AppendSessionOutput': {
          const t = a.type;
          if (cutting || t === 11 || t === 14) return;
          const text = asText(a);
          if (t === 1 && /^\s*$/.test(text)) return;
          line.parts.push(text);
          return;
        }
        case 'HadError':
          if (!cutting) line.errored = true;
          return;
        case 'OpenWindow':
        case 'UpdateWindow':
          // A tracer is cut back only when this line caused it: the person's
          // own suspension can also report its window while a cell runs.
          if (a.debugger && !cutting && (line.errored || run.interrupted)) line.cutDue = true;
          return;
        case 'ShowHTML':
          if (!cutting) line.parts.push({ kind: 'html', value: a.html });
          return;
        case 'SetPromptType':
          if (a.type === 2 || a.type === 4) run.h.waiting(a.type);
          else if (a.type === 3) {
            if (!run.interrupted && run.i + 1 < run.lines.length) {
              run.i += 1;
              sendLine();
            } else {
              io.send('ExitMultilineInput', {});
              line.errored = true;
              line.parts.push('INPUT INTERRUPT: incomplete code block\n');
            }
          } else if (a.type === 1) {
            if (line.cutDue && !line.cutSent) {
              line.cutSent = true;
              io.exec('\u2192');
            } else finishLine();
          }
          break;
        default:
      }
    };

    return {
      run(lines, h) {
        if (run) throw new Error('a run is already in progress');
        run = {
          lines, h, i: 0, line: fresh(), anyError: false, interrupted: false, interrupts: 0,
        };
        if (!lines.length) {
          run = null;
          h.done({ error: false, interrupted: false });
          return;
        }
        sendLine();
      },
      recv,
      interrupt() {
        if (!run) return;
        run.interrupted = true;
        io.send(run.interrupts ? 'StrongInterrupt' : 'WeakInterrupt', {});
        run.interrupts += 1;
      },
      abort() { run = null; },
      busy: () => !!run,
    };
  };

  // Why a notebook cannot send a line to the session now, or null. Input is
  // accepted only at the normal prompt with nothing queued behind it.
  const canRun = ({ connected, promptType, pending }) => {
    if (!connected) return 'not connected';
    if (promptType === 0) return 'the interpreter is busy';
    if (promptType === 2 || promptType === 4) return 'the session is waiting for input';
    if (promptType === 3) return 'the session has unfinished multi-line input';
    if (pending && pending.length) return 'the session has queued input';
    return null;
  };

  // Calls step(i, done) for each index in turn, the next only after done. A
  // sequence ends after a done reporting an interrupt or after cancel().
  const runCells = (indices, step) => {
    let k = 0;
    let cancelled = false;
    const next = () => {
      if (cancelled || k >= indices.length) return;
      const i = indices[k];
      k += 1;
      let called = false;
      step(i, (r) => {
        if (called || cancelled) return;
        called = true;
        if (r && r.interrupted) return;
        next();
      });
    };
    next();
    return { cancel() { cancelled = true; } };
  };

  // MyST directive fences, in backticks or colons: ```{note} Title ... ```.
  // Admonitions, images and divs become their own parts; every other
  // directive is kept verbatim as a code part so nothing in it is rendered
  // or embedded. A fence that never closes stays in the Markdown.
  const splitMyst = (md) => {
    const lines = String(md).split(/\r?\n/);
    const parts = [];
    let buf = [];
    const flushMd = () => {
      if (buf.length) parts.push({ kind: 'md', text: buf.join('\n') });
      buf = [];
    };
    const directive = (name, arg, body, whole) => {
      const options = {};
      let k = 0;
      for (let m; k < body.length && (m = /^:([\w-]+):\s*(.*?)\s*$/.exec(body[k])); k += 1) {
        [, , options[m[1]]] = m;
      }
      if (k > 0 && k < body.length && body[k].trim() === '') k += 1;
      const text = body.slice(k).join('\n');
      switch (name) {
        case 'note':
        case 'tip':
        case 'warning':
          return {
            kind: 'admonition', type: name, title: arg, text,
          };
        case 'image': {
          const part = { kind: 'image', src: arg, alt: options.alt || '' };
          if (/^\d+(\.\d+)?(px|%)?$/.test(options.width || '')) part.width = options.width;
          return part;
        }
        case 'div':
          return { kind: 'md', text };
        default:
          return { kind: 'code', text: whole };
      }
    };
    let i = 0;
    while (i < lines.length) {
      const open = /^(`{3,}|:{3,})\{([^}]*)\}(.*)$/.exec(lines[i]);
      let j = i + 1;
      if (open) {
        const [, fence] = open;
        const close = (l) => {
          const t = l.trim();
          return t.length >= fence.length && t === fence[0].repeat(t.length);
        };
        while (j < lines.length && !close(lines[j])) j += 1;
      }
      if (open && j < lines.length) {
        flushMd();
        const body = lines.slice(i + 1, j);
        parts.push(directive(open[2].trim(), open[3].trim(), body, lines.slice(i, j + 1).join('\n')));
        i = j + 1;
      } else {
        buf.push(lines[i]);
        i += 1;
      }
    }
    flushMd();
    return parts.filter((p) => p.kind !== 'md' || p.text !== '');
  };

  // The URL an image in a Markdown cell loads from, or null to leave the
  // source as written (absolute, data:, protocol-relative, or no known
  // notebook location).
  const resolveImageSrc = (src, dir, fileBase) => {
    if (dir == null || fileBase == null) return null;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(src)) return null;
    const stack = [];
    `${dir.replace(/\\/g, '/')}/${src.replace(/\\/g, '/')}`.split('/').forEach((seg) => {
      if (seg === '..') stack.pop();
      else if (seg !== '' && seg !== '.') stack.push(seg);
    });
    return fileBase + encodeURI(`/${stack.join('/')}`);
  };

  // DOMPurify options for notebook HTML. Inline style attributes stay (the
  // kernel's text wrappers use them); tags that restyle the page, submit
  // forms, embed documents or change its base URL do not.
  const sanitizeOptions = {
    FORBID_TAGS: [
      'style', 'form', 'input', 'button', 'textarea', 'select',
      'iframe', 'object', 'embed', 'link', 'meta', 'base', 'map', 'area',
    ],
    // Prefixes id and name, so content cannot shadow globals such as __RIDE__.
    SANITIZE_NAMED_PROPS: true,
  };

  const api = {
    parseNotebook,
    adaptCell,
    destructiveCommand,
    destructiveInCell,
    loadLines,
    prepareSession,
    createRunner,
    canRun,
    runCells,
    splitMyst,
    resolveImageSrc,
    sanitizeOptions,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.nbCore = api;
    if (root.D) root.D.nbCore = api;
  }
}(typeof window !== 'undefined' ? window : {}));

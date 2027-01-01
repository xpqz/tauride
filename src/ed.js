// represents an editor (.tc==0) or a tracer (.tc==1)
// holds a ref to a Monaco editor instance (.me),
// handles most commands in editors (e.g. .LN(), .QT(), .TL(), ...)
D.Ed = function Ed(ide, opts) { // constructor
  const ed = this;
  ed.ide = ide;
  ed.id = opts.id;
  ed.name = opts.name;
  ed.title = ed.name;
  ed.tc = opts.tc;
  // The interpreter's prompt type as this editor last heard it.
  ed.promptType = opts.promptType;
  ed.decorations = [];
  ed.hlDecorations = [];
  ed.stopDecorations = [];
  ed.dom = I.ed_tmpl.cloneNode(1);
  ed.dom.id = null;
  ed.dom.style.display = '';
  ed.dom.classList.toggle('inline-inspection', opts.specialWindow >= 16 && opts.specialWindow <= 24);
  ed.$e = $(ed.dom);
  ed.jumps = [];
  ed.focusTS = 0;
  D.createContextMenu(ed.dom, ed);
  ed.oText = '';
  // The text and the marks in the margin as the interpreter has them, so that EP saves only
  // what has changed.
  ed.oMarks = { stop: [], trace: [], monitor: [] };
  ed.monitor = new Set();
  ed.stop = new Set();
  ed.trace = new Set();
  ed.isCode = 1;
  ed.kind = 'code'; // or 'aplan' (array notation) or 'data'
  ed.hasStops = true;
  ed.isModified = false;
  ed.isReadOnly = !1;
  ed.isReadOnlyEntity = !1;
  ed.whyReadOnly = 'Read-only'; // why the value cannot be edited as it is shown, if it cannot
  ed.togglesAplan = false; // whether Edit switches it to array notation and back
  ed.isOpenedReadOnly = false; // as far as is known
  ed.breakpoints = D.prf.breakPts();
  ed.$e.toggleClass('no-toolbar', !D.prf.showEditorToolbar());
  const fs = D.zoom2fs[D.prf.zoom() + 10];
  const me = monaco.editor.create(ed.dom.querySelector('.ride_win_me'), {
    acceptSuggestionOnCommitCharacter: true,
    acceptSuggestionOnEnter: 'off',
    autoClosingBrackets: D.prf.autoCloseBrackets() ? 'always' : 'never',
    automaticLayout: false, // laid out below, a frame after each resize
    autoIndent: D.prf.indent() >= 0 ? 'full' : 'none',
    detectIndentation: false,
    indentSize: D.prf.indent() > 0 ? D.prf.indent() : 4,
    tabSize: D.prf.indent() > 0 ? D.prf.indent() : 4,
    insertSpaces: true,
    bracketPairColorization: { enabled: false },
    contextmenu: false,
    cursorStyle: D.prf.blockCursor() ? 'block' : 'line',
    cursorBlinking: D.prf.cursorBlinking(),
    emptySelectionClipboard: false,
    fixedOverflowWidgets: true,
    ...ed.foldOptions(D.prf.fold()),
    fontFamily: 'apl',
    fontSize: fs,
    formatOnPaste: true,
    formatOnType: true,
    glyphMargin: ed.breakpoints,
    iconsInSuggestions: false,
    language: 'apl',
    lineHeight: fs + 2,
    lineNumbers: ed.lineNumFmt(),
    matchBrackets: D.prf.matchBrackets() ? 'always' : 'never',
    minimap: {
      enabled: D.prf.minimapEnabled(),
      renderCharacters: D.prf.minimapRenderCharacters(),
      showSlider: D.prf.minimapShowSlider(),
    },
    mouseWheelZoom: false,
    quickSuggestions: D.prf.autocompletion() === 'classic',
    quickSuggestionsDelay: D.prf.autocompletionDelay(),
    renderLineHighlight: D.prf.renderLineHighlight(),
    guides: { indentation: false },
    scrollBeyondLastLine: false,
    selectionHighlight: D.prf.selectionHighlight(),
    snippetSuggestions: D.prf.snippetSuggestions() ? 'bottom' : 'none',
    stopRenderingLineAfter: -1,
    suggestOnTriggerCharacters: D.prf.autocompletion() === 'classic',
    showFoldingControls: 'always',
    unicodeHighlight: { ambiguousCharacters: false },
    useTabStops: false,
    wordBasedSuggestions: 'off',
    wordSeparators: D.wordSeparators,
    unusualLineTerminators: 'off', // iss646: Prevent message prompt about unusual line endings
  });
  // Laying out inside the resize callback can resize the container again in
  // the same frame, which the browser reports as a ResizeObserver loop.
  const meResize = new ResizeObserver(
    () => requestAnimationFrame(() => me.getModel() && me.layout()),
  );
  meResize.observe(ed.dom.querySelector('.ride_win_me'));
  me.onDidDispose(() => meResize.disconnect());
  ed.me = me;
  ed.me_ready = new Promise((resolve) => {
    // ugly hack as monaco doesn't have a built in event for when the editor is ready?!
    // https://github.com/Microsoft/monaco-editor/issues/115
    const onceReady = me.onDidLayoutChange(() => {
      onceReady.dispose();
      resolve(true);
    });
  });
  me.dyalogCmds = ed;
  ed.session = me.createContextKey('session', false);
  ed.tracer = me.createContextKey('tracer', !!ed.tc);
  me.listen = true;
  D.remDefaultMap(me);
  D.mapScanCodes(me);
  D.mapKeys(ed); D.prf.keys(D.mapKeys.bind(this, ed));
  D.prf.keys(() => ed.setReadOnlyMessage());

  me.onDidChangeCursorPosition(ed.cursorActivity.bind(ed));
  // Go to Line and other boxes of Monaco that move the cursor give this source.
  me.onDidChangeCursorSelection((e) => {
    if (e.source === 'code.jump' && e.oldSelections) ed.addJump(e.oldSelections[0].getPosition());
  });

  me.getModel().onDidChangeContent((evt) => {
    ed.updMarkButtons();
    const { range } = evt.changes[0];
    const wasModified = ed.isModified;
    ed.isModified = !ed.firstOpen;
    if (ed.isCode && !ed.hasSeveralFunctions && range.startLineNumber === 1) {
      const content = me.getModel().getLineContent(1);
      const [s] = content.match(/[^⍝\n\r;]*/);
      if (!s) {
        ed.title = ed.name;
      } else if (D.syntax.dfnHeader.test(s)) {
        ed.title = s.split('←')[0].trim(' ');
      } else {
        const cds = s.match(D.syntax.scriptHeader);
        if (cds) {
          ed.title = (!ed.startsWithAnother && cds[1]) || ed.name;
        } else {
          const [, fn, op] = s.match(D.syntax.tradFnRE) || [];
          ed.title = op || fn || ed.name;
        }
      }
      ed.updateTitle();
    }
    if (wasModified !== ed.isModified) ed.updateTitle();
  });

  let mouseL = 0; let mouseC = 0; let mouseTS = 0;
  me.onMouseDown((e) => {
    const t = e.target;
    const mt = monaco.editor.MouseTargetType;
    const p = t.position;
    // In a tracer, blank space (right of a line, or the line-number gutter) is the
    // click target for switching to the editor; short functions have no text to click.
    // The gutter is also the one for switching a value to array notation and back.
    const inGutter = t.type === mt.GUTTER_LINE_NUMBERS || t.type === mt.GUTTER_LINE_DECORATIONS;
    const convert = ed.tc ? inGutter || t.type === mt.CONTENT_EMPTY
      : ed.togglesAplan && inGutter;
    if (e.event.middleButton) {
      e.event.preventDefault();
      e.event.stopPropagation();
    } else if (t.type === mt.GUTTER_GLYPH_MARGIN) {
      if (e.event.buttons === 2) {
        ed.lineClicked = p.lineNumber;
      } else {
        ed.toggleStop(p.lineNumber - 1);
      }
    } else if (t.type === mt.CONTENT_TEXT || convert) {
      const isDouble = e.event.timestamp - mouseTS < 400
        && mouseL === p.lineNumber && mouseC === p.column;
      mouseL = p.lineNumber; mouseC = p.column; mouseTS = e.event.timestamp;
      if (isDouble && (convert || (D.prf.doubleClickToEdit() && D.ide.cword(me, p)))) {
        mouseTS = 0; // or else a third click would switch an array back
        me.setPosition(p); // before Edit, as it closes a message
        ed.ED(me, convert);
      }
    }
  });
  me.onDidFocusEditorText(() => {
    ed.focusTS = +new Date();
    ed.ide.focusedWin = ed;
    ed.ide.showPosition(ed, true);
    ed.askMarks();
  });
  ed.processAutocompleteReply = D.ac(me);
  ed.tb = $(ed.dom).find('a');
  ed.tb.mousedown((x) => {
    if (x.currentTarget.matches('.tb_btn')) {
      x.currentTarget.classList.add('armed');
      x.preventDefault();
    }
  });
  ed.tb.on('mouseout mouseup', (x) => {
    if (x.currentTarget.matches('.tb_btn')) {
      x.currentTarget.classList.remove('armed');
      x.preventDefault();
    }
  });
  // ed.tb.onmouseup = ed.tb.onmouseout;
  ed.tb.click((x) => {
    const t = x.currentTarget;
    if (t.matches('.tb_btn')) {
      const c = t.className.replace(/^.*\btb_([A-Z]{2,3})\b.*$/, '$1');
      if (ed[c]) ed[c](ed.me);
      else if (D.commands[c]) D.commands[c](ed.me);
      return !1;
    }
    return !0;
  });
  ed.setPendent = $.debounce(100, (x) => ed.dom.classList.toggle('pendent', x));
  ed.setTC(!!ed.tc);
  ed.setLN();
  ed.updJumpButton();
  ed.firstOpen = true;
};
D.Ed.prototype = {
  getStops() { // returns an array of line numbers
    return [...this.stop].sort((x, y) => x - y);
  },
  getMarks() { // the lines with each kind of mark, in order
    const lines = (x) => [...x].sort((a, b) => a - b);
    return { stop: this.getStops(), trace: lines(this.trace), monitor: lines(this.monitor) };
  },
  isSaved() { // whether the interpreter has the text and the marks as they are
    return this.me.getValue() === this.oText
      && Object.entries(this.getMarks()).every(([k, lines]) => `${lines}` === `${this.oMarks[k]}`);
  },
  // Updates the marks from their decorations, which follow the lines as the text changes.
  updStops() {
    const ed = this;
    const decorations = ed.me.getModel().getAllDecorations();
    const lines = (className) => new Set(decorations
      .filter((d) => d.options.glyphMarginClassName === className)
      .map((d) => d.range.startLineNumber - 1));
    ed.stop = lines('breakpoint');
    ed.trace = lines('tracepoint');
    ed.monitor = lines('monitorpoint');
  },
  // The buttons for the marks are pressed while the line that the cursor is on has the mark.
  updMarkButtons() {
    const { me, dom } = this;
    const line = me.getPosition().lineNumber;
    const marks = (me.getModel().getLineDecorations(line) || [])
      .map((d) => d.options.glyphMarginClassName);
    [['TCP', 'tracepoint'], ['BP', 'breakpoint'], ['MTP', 'monitorpoint']]
      .forEach(([command, className]) => {
        const button = dom.querySelector(`.tb_${command}`);
        const on = marks.includes(className);
        button.classList.toggle('pressed', on);
        button.setAttribute('aria-pressed', on);
      });
  },
  updJumpButton() {
    this.dom.querySelector('.tb_JBK').setAttribute('aria-disabled', !this.jumps.length);
  },
  cursorActivity(e) { // handle "cursor activity" event
    // xline:the line number of the empty line inserted when you press <down> at eof
    const ed = this;
    const { me } = ed;
    const model = me.getModel();
    ed.ide.showPosition(ed);
    ed.updMarkButtons();
    if (ed.xline == null) return;
    const n = model.getLineCount();
    const l = e.position.lineNumber;
    const s = model.getLineContent(n);
    if (l === ed.xline && l === n && /^\s*$/.test(s)) return;
    if (l < ed.xline && ed.xline === n && /^\s*$/.test(s)) {
      const t = model.getLineContent(n - 1);
      me.executeEdits('D', [{
        range: new monaco.Range(n - 1, t.length + 1, n, s.length + 1),
        text: '',
      }]);
    }
    delete ed.xline;
  },
  hl() { // highlight - set current line in tracer
    const ed = this;
    const { me } = ed;
    const hlo = ed.HIGHLIGHT || {};
    if (!me.getModel()) return; // sometimes window is closed just before this is called
    const isWholeLine = Number.isNaN(hlo.colEnd)
                        || (hlo.lineStart === hlo.lineEnd && hlo.colStart === hlo.colEnd);
    ed.dom.classList.toggle('tbt', !isWholeLine);
    if (!hlo.lineStart) {
      ed.hlDecorations = [];
    } else {
      if (!isWholeLine) {
        ed.hlDecorations = [{
          range: new monaco.Range(hlo.lineStart, hlo.colStart, hlo.lineEnd, hlo.colEnd),
          options: {
            inlineClassName: 'highlightedit',
          },
        }];
      } else {
        ed.hlDecorations = [{
          range: new monaco.Range(hlo.lineStart, 1, hlo.lineStart, 1),
          options: {
            isWholeLine: true,
            className: 'highlighted',
          },
        }];
      }
      me.setPosition({ lineNumber: hlo.lineStart, column: 1 });
      me.revealLineInCenter(hlo.lineStart);
    }
    ed.setDecorations();
  },
  setBP(x) { // update the display of breakpoints
    const ed = this;
    ed.breakpoints = !!x;
    ed.me.updateOptions({ glyphMargin: ed.hasStops && ed.breakpoints });
  },
  lineNumChars() {
    return this.isScript && D.prf.lineNums() && D.prf.fnLineNums() ? 13 : 5;
  // gutter width in characters (Monaco's default is 5); a script label "[l] [rel]" is wider than
  // "[l]"
  },
  // Gutter formatter. A script can have two columns: the line number in the script and, for the
  // lines of its tradfns, the one in the function. Monaco aligns the text to the right and
  // collapses ordinary spaces, so no-break spaces keep the columns apart.
  lineNumFmt() {
    const ed = this;
    const all = !!D.prf.lineNums();
    const inFunctions = !!D.prf.fnLineNums() && !!ed.isScript;
    if (!all && !inFunctions) return 'off';
    let ver; let cachedModel; let rel; let width;
    return (l) => {
      const model = ed.me && ed.me.getModel();
      const outer = `[${l - 1}]`;
      if (!inFunctions || !model) return outer;
      if (cachedModel !== model || ver !== model.getVersionId()) {
        cachedModel = model;
        ver = model.getVersionId();
        rel = D.aplTradfnLines(model);
        const last = rel.reduce((x, y) => Math.max(x, y), -1);
        width = last < 0 ? 0 : `[${last}]`.length;
      }
      const inner = rel[l] >= 0 ? `[${rel[l]}]` : '';
      if (!all) return inner;
      return width ? `${outer}\u00a0${inner.padStart(width, '\u00a0')}` : outer;
    };
  },
  setLN() { // update the display of line numbers
    const ed = this;
    ed.me.updateOptions({ lineNumbers: ed.lineNumFmt(), lineNumbersMinChars: ed.lineNumChars() });
  },
  setTC(x) {
    const ed = this;
    ed.isClosing = 0;
    ed.tc = x;
    ed.tracer.set(x);
    ed.dom.classList.toggle('tracer', !!x);
    ed.updateTitle();
    ed.HIGHLIGHT = null;
    ed.hl();
    ed.setRO(x);
  },
  setRO(x) {
    const ed = this;
    const ro = ed.isReadOnlyEntity || !!x;
    ed.isReadOnly = ro;
    ed.me.updateOptions({ readOnly: ro });
    ed.setReadOnlyMessage();
  },
  // Sets what the editor says when it is typed in while it is read-only.
  setReadOnlyMessage() {
    const ed = this;
    const reason = () => {
      if (!ed.ide.connected) return 'Disconnected';
      if (ed.promptType === 0) return 'Busy';
      if (!ed.tc) return ed.whyReadOnly;
      const [key] = D.effectiveKeys().ED;
      // The message is Markdown.
      return key ? `Tracer (to edit: ${key.replace(/[!-/:-@[-`{-~]/g, '\\$&')} at the start of a line)`
        : 'Tracer (to edit: double-click a line number)';
    };
    ed.me.updateOptions({ readOnlyMessage: { value: reason() } });
  },
  // The interpreter says readOnly both of a value that its display cannot be turned back into and
  // of a window that is opened as read-only. The type and the text tell most of them apart, and
  // array notation the others, as it is read-only only in a window that is opened so.
  setWhyReadOnly({ entityType: type, text, readOnly }) {
    const ed = this;
    const hasAplan = parseInt(ed.ide.version, 10) >= 20;
    const isAplan = type === 262144;
    const is1Line = text.length === 1;
    const isRoot = type === 256 && is1Line && ['#', '⎕SE'].includes(text[0]);
    const isScript = type === 256 && text.some((x) => /^\s*:namespace\b/i.test(x));
    const isText = [2, 128].includes(type);
    const isScalar = isText && is1Line && [...text[0]].length === 1;
    const isArray = isText || [4, 8, 16].includes(type) || (type === 256 && !isRoot && !isScript);
    const isDisplayForm = !!readOnly && isArray && (!isText || isScalar);
    ed.togglesAplan = hasAplan && (isArray || isAplan);
    if (isAplan) ed.isOpenedReadOnly = !!readOnly;
    if (type === 32 || isRoot || (isDisplayForm && !hasAplan)) ed.whyReadOnly = 'Uneditable';
    else if (ed.isOpenedReadOnly || !(isDisplayForm || ed.hasEmbeddedBreaks)) ed.whyReadOnly = 'Read-only';
    else {
      ed.whyReadOnly = `${isDisplayForm ? 'Display form' : 'Has line breaks'}${
        hasAplan ? ' (try array notation)' : ''}`;
    }
  },
  setStop() {
    const ed = this;
    const decorateLines = (lines, classname) => (
      [...lines].map((x) => ({
        range: new monaco.Range(x + 1, 1, x + 1, 1),
        options: {
          isWholeLine: false,
          glyphMarginClassName: classname,
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      }))
    );
    ed.stopDecorations = [
      ...decorateLines(ed.monitor, 'monitorpoint'),
      ...decorateLines(ed.stop, 'breakpoint'),
      ...decorateLines(ed.trace, 'tracepoint'),
    ];
    ed.setDecorations();
  },
  setLineAttributes() {
    const ed = this;
    if (ed.tc) {
      ed.oMarks = ed.getMarks();
      D.send('SetLineAttributes', { win: ed.id, ...ed.oMarks });
    }
  },
  setDecorations() {
    const ed = this;
    ed.decorations = ed.me.deltaDecorations(
      ed.decorations,
      [
        {
          range: new monaco.Range(1, 1, 1 + ed.me.getModel().getLineCount(), 1),
          options: {
            isWholeLine: false,
            glyphMarginClassName: 'breakpointarea',
            stickiness: monaco.editor.TrackedRangeStickiness.AlwaysGrowsWhenTypingAtEdges,
          },
        },
        ...ed.stopDecorations,
        ...ed.hlDecorations,
      ],
    );
    ed.updMarkButtons();
  },
  toggleMonitor(l) {
    const ed = this;
    ed.updStops();
    ed.monitor.has(l) ? ed.monitor.delete(l) : ed.monitor.add(l);
    ed.setStop();
    ed.setLineAttributes();
  },
  toggleStop(l) {
    const ed = this;
    ed.updStops();
    ed.stop.has(l) ? ed.stop.delete(l) : ed.stop.add(l);
    ed.setStop();
    ed.setLineAttributes();
  },
  toggleTrace(l) {
    const ed = this;
    ed.updStops();
    ed.trace.has(l) ? ed.trace.delete(l) : ed.trace.add(l);
    ed.setStop();
    ed.setLineAttributes();
  },
  updSize() {
    const ed = this;
    const tb = ed.dom.getElementsByClassName('toolbar')[0];
    ed.me.getDomNode().parentElement.style.top = `${tb.offsetHeight}px`;
  },
  saveScrollPos() { },
  restoreScrollPos() { },
  updateSIStack(x) {
    this.dom.querySelector('.si_stack').innerHTML = x.stack.map((o) => `<option>${D.util.esc(o)}`).join('');
  },
  stateChanged() {
    const w = this;
    w.updSize();
    w.restoreScrollPos();
  },
  open(ee) { // ee:editable entity
    const ed = this;
    const { me } = ed;
    const model = me.getModel();
    if (!model) return; // sometimes window is closed just after an UpdateWindow
    ed.name = ee.name;
    ed.tid = ee.tid;
    ed.entityType = ee.entityType;
    ed.specialWindow = ee.special_window;
    ed.dom.classList.toggle('inline-inspection', ed.specialWindow >= 16 && ed.specialWindow <= 24);
    ed.updSize();
    ed.item = ee;
    if (ed.isNew === undefined) ed.isNew = !ed.tc && D.edType.looksNew(ee);
    // Check if a filename for a source file is provided.
    // Make sure it isn't duplicated in the existing name.
    if (ee.filename && (ed.name.indexOf(ee.filename) === -1) && D.prf.filenameInTitle()) {
      ed.filename = ee.filename;
    }
    ed.updateTitle();
    model.winid = ed.id;
    ed.hasEmbeddedBreaks = ee.text.some((t) => /[\n\r]/.test(t));
    if (ed.hasEmbeddedBreaks) {
      ed.oText = ee.text.map((t) => t.replace(/\n/g, '␤').replace(/\r/g, '␍')).join(model.getEOL());
    } else {
      ed.oText = ee.text.join(model.getEOL());
    }
    ed.isReadOnlyEntity = !!ee.readOnly || ed.hasEmbeddedBreaks;
    // model.setEOL(monaco.editor.EndOfLineSequence.LF);
    // entityType:            16 NestedArray          512 AplClass
    // 1 DefinedFunction      32 QuadORObject        1024 AplInterface
    // 2 SimpleCharArray      64 NativeFile          2048 AplSession
    // 4 SimpleNumericArray  128 SimpleCharVector    4096 ExternalFunction
    // 8 MixedSimpleArray    256 AplNamespace       16384 SeveralFunctions
    //                                             262144 APLAN
    const etype = {
      2: ed.isReadOnlyEntity ? 'chararr' : 'charmat',
      4: 'numarr',
      8: 'mixarr',
      16: ed.isReadOnlyEntity ? 'mixarr' : 'charvecvec',
      32: 'quador',
      64: 'mixarr',
      128: 'charvec',
    }[ee.entityType];
    ed.isCode = [1, 256, 512, 1024, 2048, 4096, 16384, 262144].indexOf(ee.entityType) >= 0;
    // The text is the whole source, and the first line can be that of another function.
    ed.hasSeveralFunctions = ee.entityType === 16384;
    ed.isScript = [256, 512, 1024, 16384].indexOf(ee.entityType) >= 0;
    // The interpreter has no script for a namespace that was not made from one, only its name.
    const unscripted = ee.entityType === 256
      && !ee.text.some((t) => /^\s*:Namespace\b/i.test(t));
    ed.canBeAplan = [2, 4, 8, 16, 128].indexOf(ee.entityType) >= 0 || unscripted;
    const isAplan = ee.entityType === 262144;
    if (isAplan) ed.kind = 'aplan';
    else ed.kind = ed.isCode && !unscripted ? 'code' : 'data';
    ed.dom.classList.toggle('ed_aplan', ed.kind === 'aplan');
    ed.dom.classList.toggle('ed_data', ed.kind === 'data');
    ed.hasStops = ed.isCode && !isAplan; // only lines that run can stop, be traced or be monitored
    // The source of a script can have others before it. The title does not follow their names.
    const [, first] = (ee.text[0] || '').match(D.syntax.scriptHeader) || [];
    ed.startsWithAnother = !!first && first !== ee.name;
    model.setValue(ed.oText);
    if (/(\.|\\|\/)/.test(ee.name)) {
      me.setModel(monaco.editor.createModel(ed.oText, null, monaco.Uri.file(ee.name)));
    } else {
      const lg = ['plaintext', 'aplan', 'apl'][1 + [isAplan, ed.isCode].indexOf(true)];
      monaco.editor.setModelLanguage(model, lg);
      ed.dom.classList.remove('variable', 'charmat', 'chararr', 'numarr', 'mixarr', 'charvecvec', 'quador', 'charvec');
      etype && ed.dom.classList.add(etype);
      (isAplan || ed.canBeAplan) && ed.dom.classList.add('variable');
    }
    me.updateOptions({
      ...ed.foldOptions(D.prf.fold()),
      lineNumbers: ed.lineNumFmt(),
      lineNumbersMinChars: ed.lineNumChars(),
    });
    if (ed.isCode && !(ed.specialWindow >= 16 && ed.specialWindow <= 24)
      && D.prf.indentOnOpen()) ed.RD(me);
    else ed.firstOpen = false;
    ed.setWhyReadOnly(ee);
    ed.setRO(ee.debugger);
    ed.setBP(ed.breakpoints);
    const line = ee.currentRow;
    let col = ee.currentColumn || 0;
    if (line === 0 && col === 0 && ee.text.length === 1
      && /\s?[a-z|@]+$/.test(ee.text[0])) col = ee.text[0].length;
    me.setPosition({ lineNumber: line + 1, column: col + 1 });
    me.revealLineInCenter(line + 1);
    ed.stop = new Set(ee.stop || []);
    ed.monitor = new Set(ee.monitor || []);
    ed.trace = new Set(ee.trace || []);
    ed.oMarks = ed.getMarks();
    ed.setStop();
  },
  update(x) {
    const ed = this;
    ed.firstOpen = true;
    ed.container && ed.container.setTitle(x.name);
    ed.me_ready.then(() => ed.open(x));
  },
  // The name, after the glyph of the type in an editor. A tracer on a thread other than 0 names its
  // thread, as the Windows IDE does.
  fullTitle() {
    const { title, tid } = this;
    if (this.tc) return tid > 0 ? `${title}: ${tid}` : title;
    const glyph = this.item ? D.edType.glyph(this.item) : '';
    return glyph ? `${glyph} ${title}` : title;
  },
  updateTab() {
    const ed = this;
    const { tab } = ed.container;
    ed.container.setTitle(ed.fullTitle());
    if (ed.item && !ed.tc) {
      const description = D.edType.describe(ed.item, ed);
      tab.element.attr('title', ed.filename ? `${description}\n${ed.filename}` : description);
    }
    tab.closeElement.toggleClass('new', !!ed.isNew);
    tab.closeElement.toggleClass('modified', ed.isModified && !ed.isNew);
  },
  updateTitle() {
    const ed = this;
    const filename = ed.filename ? ` in ${ed.filename}` : '';
    // A floating editor gets its container after it opens (pendingEditor in src/ipc.js).
    if (ed.container) {
      ed.updateTab();
      ed.container.tab.header.parent.trigger('resize');
    }
    const mark = (ed.isNew && ' ✦') || (ed.isModified && ' ⬤') || '';
    const docTitle = `${ed.fullTitle()}${mark}${filename} - ${ed.ide.caption}`;
    D.ide.floating && $('title', ed.dom.ownerDocument).text(docTitle);
  },
  // The item in this window existed when it was opened.
  exists(name) {
    if (this.name !== name || !this.isNew) return;
    this.isNew = false;
    this.updateTitle();
  },
  blockCursor(x) { this.me.updateOptions({ cursorStyle: x ? 'block' : 'line' }); },
  cursorBlinking(x) { this.me.updateOptions({ cursorBlinking: x }); },
  hasFocus() { return this.me.hasTextFocus(); },
  focus() {
    const ed = this;
    let q = ed.container;
    let p = q && q.parent;
    const l = q && q.layoutManager;
    const m = l && l._maximisedItem;
    if (m && m !== (p && p.parent)) D.ide.toggleMaximise(m);
    while (p) {
      p.setActiveContentItem && p.setActiveContentItem(q);
      q = p; p = p.parent;
    } // reveal in golden layout
    if (D.ide.floating) {
      ed.updateTitle();
      D.wm.current().focus();
    }
    window.focused || window.focus();
    ed.me.focus();
    ed.ide.showPosition(ed, true);
  },
  insert(ch) {
    this.isReadOnly || this.me.trigger('editor', 'type', { text: ch });
  },
  enclose(item) { this.isReadOnly || D.util.enclose(this.me, item); },
  saved(err, explained = false) {
    const ed = this;
    if (err) {
      ed.isClosing = 0;
      !explained && $.err('Cannot save changes');
    } else {
      ed.oText = ed.sent.text;
      ed.oMarks = ed.sent.marks;
      if (ed.isNew) { ed.isNew = false; ed.updateTitle(); }
      ed.isClosing && D.send('CloseWindow', { win: ed.id });
    }
  },
  close() {
    if (D.ide.floating) {
      const model = this.me.getModel();
      this.me.dispose();
      model.dispose();
      delete D.ide.wins[this.id];
      D.ide.restoreBeforeClose(this.container);
      this.container && this.container.close();
      !D.ide.gl.root.contentItems.length && D.wm.current().hide();
    }
  },
  prompt(x) {
    this.promptType = x;
    if (x) this.marksCanDiffer = true;
    this.setRO(this.tc || !x);
    this.setPendent(!x);
    // In a tracer, this would delay every step.
    if (x && !this.tc && this.hasFocus()) this.askMarks();
  },
  die() {
    this.ide.connected = 0;
    this.ide.dom.classList.add('disconnected');
    this.setRO(1);
  },
  getDocument() { return this.dom.ownerDocument; },
  refresh() { },
  autoCloseBrackets(x) { this.me.updateOptions({ autoClosingBrackets: x ? 'always' : 'never' }); },
  indent(x) {
    this.me.updateOptions({ autoIndent: x >= 0 ? 'full' : 'none' });
    const sw = D.prf.indent() > 0 ? D.prf.indent() : 4;
    this.me.updateOptions({ indentSize: sw, tabSize: sw });
  },
  // The column for the fold icons is as wide as the font size, but at least 16 px, which Monaco
  // adds to lineDecorationsWidth.
  foldOptions(on, zoom = D.prf.zoom()) {
    const folding = !!(this.isCode && on);
    return { folding, lineDecorationsWidth: folding ? Math.max(0, D.zoom2fs[zoom + 10] - 16) : 10 };
  },
  fold(x) { this.me.updateOptions(this.foldOptions(x)); },
  matchBrackets(x) { this.me.updateOptions({ matchBrackets: x ? 'always' : 'never' }); },
  minimapEnabled(x) { this.me.updateOptions({ minimap: { enabled: !!x } }); },
  minimapRenderCharacters(x) { this.me.updateOptions({ minimap: { renderCharacters: !!x } }); },
  minimapShowSlider(x) { this.me.updateOptions({ minimap: { showSlider: x } }); },
  renderLineHighlight(x) { this.me.updateOptions({ renderLineHighlight: x }); },
  selectionHighlight(x) { this.me.updateOptions({ selectionHighlight: x }); },
  snippetSuggestions(x) { this.me.updateOptions({ snippetSuggestions: x ? 'bottom' : 'none' }); },
  autocompletion(x) {
    this.me.updateOptions({
      quickSuggestions: x,
      suggestOnTriggerCharacters: x,
    });
  },
  autocompletionDelay(x) { this.me.updateOptions({ quickSuggestionsDelay: x }); },
  execCommand(cmd) {
    if (this[cmd]) this[cmd](this.me);
    else if (D.commands[cmd]) D.commands[cmd](this.me);
  },
  zoom(z) {
    const ed = this;
    const { me } = ed;
    const [r] = me.getVisibleRanges();
    const fs = D.zoom2fs[z + 10];
    me.updateOptions({ fontSize: fs, lineHeight: fs + 2, ...ed.foldOptions(D.prf.fold(), z) });
    me.revealRangeAtTop(r);
  },
  onClose() {
    const ed = this;
    const { me } = ed;
    if (ed.closePromptPending) return;
    if (ed.tc || ed.isSaved()) {
      ed.EP(me);
    } else {
      ed.closePromptPending = true;
      setTimeout(() => {
        if (ed.ide.wins[ed.id] !== ed || !me.getModel() || !ed.ide.connected || ed.ide.dead) {
          delete ed.closePromptPending;
          return;
        }
        window.focus();
        const pending = D.util.optionsDialog({
          title: 'Save?',
          options: ['Yes', 'No', 'Cancel'],
          text: `The object "${ed.name}" has changed.\nDo you want to save the changes?`,
        }, (r) => {
          delete ed.closePromptPending;
          if (ed.ide.wins[ed.id] !== ed || !me.getModel() || !ed.ide.connected || ed.ide.dead) {
            return;
          }
          if (r === 0) ed.EP(me);
          else if (r === 1) ed.QT(me);
          else ed.focus();
        });
        if (pending && typeof pending.catch === 'function') {
          pending.catch((error) => {
            delete ed.closePromptPending;
            // eslint-disable-next-line no-console -- reported in the webview log
            console.error(error);
          });
        }
      }, 10);
    }
  },
  ReplyFormatCode(lines) {
    const ed = this;
    const { me } = ed;
    const model = me.getModel();
    const u = me.getPosition();
    const txt = lines.join(model.getEOL());
    ed.saveScrollPos();
    me.setValue(txt);
    // model.setEOL(monaco.editor.EndOfLineSequence.LF);
    ed.setStop();
    if (ed.tc) {
      ed.hl();
      // The interpreter may not send SetHighlightLine before the first format reply
      if (ed.HIGHLIGHT) u.lineNumber = ed.HIGHLIGHT.lineStart;
    }
    if (ed.firstOpen) {
      if (lines.length === 1 && /\s?[a-z|@]+$/.test(lines[0])) u.column = model.getLineContent(1).length + 1;
      else if (lines[0][0] === ':') u.column = 1;
      else u.column = 2;
      ed.firstOpen = false;
      ed.oText = txt;
    }
    ed.restoreScrollPos();
    me.setPosition(u);
  },
  SetHighlightLine(hadErr, lineStart, lineEnd, colStart, colEnd) {
    const ed = this;
    ed.HIGHLIGHT = {
      lineStart, lineEnd, colStart, colEnd,
    };
    ed.me_ready.then(() => ed.hl());
    hadErr < 0 && ed.focus();
  },
  ValueTip(x) {
    const { me } = this;
    const model = me.getModel();
    if (model.vt && model.vt.complete) {
      const { vt } = model;
      const l = vt.position.lineNumber;
      const value = '```'
      + `${[2, 9, 14].includes(x.class) ? 'plaintext' : 'apl'}\n`
      + `${x.tip.join('\n')}\n`
      + '```';
      vt.complete({
        range: new monaco.Range(l, x.startCol + 1, l, x.endCol + 1),
        contents: [{ value }],
      });
    }
  },
  // Whether Edit is certain to open the name at the cursor. The interpreter opens only some of the
  // names with a dot, and no system names.
  isAtPlainName(me) {
    const { lineNumber, column } = me.getPosition();
    const text = me.getModel().getLineContent(lineNumber);
    const part = `[.⎕${D.syntax.letter}\\d]*`;
    const [left] = RegExp(`${part}$`).exec(text.slice(0, column - 1));
    const [right] = RegExp(`^${part}`).exec(text.slice(column - 1));
    return !!D.ide.cword(me) && !/[.⎕]/.test(left + right);
  },
  // Whether an array has to be saved before it can switch to array notation, with a message if so.
  // The interpreter ends if it does not have the array yet.
  refusesToSwitchNew(me) {
    if (!this.isNew || ![2, 16, 128].includes(this.entityType)) return false;
    me.getContribution('editor.contrib.messageController')
      .showMessage('New item (save first)', me.getPosition());
    return true;
  },
  // Asks the interpreter to open the name at the cursor. With a position after the end of the
  // line, it turns a tracer into an editor, and switches a value to array notation or back.
  ED(me, convert) {
    const c = me.getPosition();
    const atEnd = convert || ((this.tc || this.togglesAplan) && c.column === 1);
    if (this.isNew && (atEnd || !this.isAtPlainName(me)) && this.refusesToSwitchNew(me)) return;
    // The interpreter switches to its own copy of the value, without the unsaved changes.
    if (atEnd && this.togglesAplan && me.getValue() !== this.oText) {
      me.getContribution('editor.contrib.messageController').showMessage('Unsaved changes (save first)', c);
      return;
    }
    this.addJump();
    const text = me.getModel().getLineContent(c.lineNumber);
    const pos = atEnd ? text.length + 1 : D.util.ucLength(text.slice(0, c.column - 1));
    D.ide.Edit({ win: this.id, pos, text });
  },
  EDA() {
    if (this.refusesToSwitchNew(this.me)) return;
    D.send('ShowAsArrayNotation', { win: this.id });
  },
  EMI() {},
  QT() { D.send('CloseWindow', { win: this.id }); },
  BK(me) { this.tc ? D.send('TraceBackward', { win: this.id }) : me.trigger('D', 'undo'); },
  FD(me) { this.tc ? D.send('TraceForward', { win: this.id }) : me.trigger('D', 'redo'); },
  STL(me) {
    if (!this.tc) return;
    let steps = me.getPosition().lineNumber - this.HIGHLIGHT.line;
    const cmd = steps > 0 ? 'TraceForward' : 'TraceBackward';
    steps = Math.abs(steps);
    for (let i = 0; i < steps; i++) { D.send(cmd, { win: this.id }); }
  },
  CLS() { this.onClose(); },
  EP(me) { this.isClosing = 1; this.FX(me); },
  FX(me) {
    const ed = this;
    ed.updStops();
    ed.isModified = false;
    ed.updateTitle();
    // FX creates a new item without changes. EP only closes it, as in the Windows IDE.
    if (ed.tc || (ed.isSaved() && (ed.isClosing || !ed.isNew))) {
      ed.isClosing && D.send('CloseWindow', { win: ed.id });
      return;
    }
    // The user can go on typing before the interpreter replies.
    ed.sent = { text: me.getValue(), marks: ed.getMarks() };
    D.send('SaveChanges', {
      win: ed.id,
      text: ed.sent.text.split(me.getModel().getEOL()),
      ...ed.sent.marks,
    });
  },
  TL(me) { // toggle localisation
    if (this.kind !== 'code') return;
    const name = D.ide.cword(me);
    const model = me.getModel();
    const getState = (l) => D.aplState(model, l);
    if (!name) return;
    const l0 = me.getPosition().lineNumber;
    const ta = getState(l0 - 1).a.map((x) => x.t);
    const ti = ta.lastIndexOf('∇');
    const ts = ta.filter((t) => /^(∇|\{|namespace|class|interface)$/.test(t));
    if (ts.includes('{') || (ts.length && !ts.includes('∇'))) return;
    let l;
    for (l = l0 - 1; l >= 0; l--) {
      if (getState(l).a.length === ti) break;
    }
    if (l < 0) l = 0;
    const lt = model.getLineContent(l + 1);
    const [, s, com] = lt.match(/^(.*?)(\s*⍝.*)?$/);
    const a = s.split(';');
    const head = a[0].replace(/\s+$/, '');
    let tail = a.length > 1 ? a.slice(1) : [];
    tail = tail.map((x) => x.replace(/\s+/g, ''));
    const i = tail.indexOf(name); i < 0 ? tail.push(name) : tail.splice(i, 1);
    const text = [head].concat(tail.sort()).join(';') + (com || '');
    me.executeEdits('D', [{ range: new monaco.Range(l + 1, 1, l + 1, lt.length + 1), text }]);
  },
  LN() { D.prf.lineNums.toggle(); },
  TVO() { D.prf.fold.toggle(); },
  TVB() { D.prf.breakPts.toggle(); },
  TC() { D.send('StepInto', { win: this.id }); D.ide.getStats(); },
  IT() {
    if (this.specialWindow >= 16 && this.specialWindow <= 24) this.ide.stepInline(this.me);
    else { D.send('TracePrimitive', { win: this.id }); D.ide.getStats(); }
  },
  AC(me) { // align comments
    const ed = this;
    const model = me.getModel();
    if (ed.isReadOnly) return;
    const ll = model.getLineCount();
    const o = me.getSelections(); // o:original selections
    const whole = o.length === 1 && o[0].isEmpty();
    const sels = whole
      ? [new monaco.Selection(1, 1, ll, model.getLineContent(ll).length + 1)] : o;

    const a = sels.map((sel) => { // a:info about individual selections
      const p = sel.getStartPosition();
      const q = sel.getEndPosition();
      const l = model.getValueInRange({
        startLineNumber: p.lineNumber,
        startColumn: 0,
        endLineNumber: q.lineNumber,
        endColumn: q.column,
      }, monaco.editor.EndOfLinePreference.LF).split('\n'); //  l:lines
      const u = l.map((x) => x.replace(/'[^']*'?/g, (y) => ' '.repeat(y.length))); // u:scrubbed strings
      // c:column index of ⍝; a ⍝ before the selection start can't be padded within the edit range
      const c = u.map((x, i) => {
        const ci = x.indexOf('⍝');
        if (whole && /^\s*$/.test(l[i].slice(0, ci))) return -1;
        return i === 0 && ci < p.column - 1 ? -1 : ci;
      });
      return {
        p, q, l, u, c,
      };
    });
    const m = Math.max(...a.map((sel) => Math.max(...sel.c)));
    const edits = a.map((sel) => {
      const r = sel.l.map((x, i) => {
        const ci = sel.c[i];
        return ci < 0 ? x : x.slice(0, ci) + ' '.repeat(m - ci) + x.slice(ci);
      });
      r[0] = r[0].slice(sel.p.column - 1);
      return {
        range: new monaco.Range(sel.p.lineNumber, sel.p.column, sel.q.lineNumber, sel.q.column),
        text: r.join(model.getEOL()),
      };
    });
    me.executeEdits('D', edits, o);
  },
  ER(me) {
    if (this.tc) {
      D.send('RunCurrentLine', { win: this.id });
      D.ide.getStats();
    } else {
      me.trigger('editor', 'type', { text: '\n' });
    }
  },
  BH() { D.send('ContinueTrace', { win: this.id }); },
  RM() { D.send('Continue', { win: this.id }); },
  MA() { D.send('RestartThreads', {}); },
  countUnsavedMarks() { // the marks that the interpreter does not know of
    this.updStops();
    const count = (lines, saved) => (this.tc ? 0 : lines.filter((l) => !saved.includes(l)).length);
    const { stop, trace, monitor } = this.getMarks();
    return {
      stops: count(stop, this.oMarks.stop),
      traces: count(trace, this.oMarks.trace),
      monitors: count(monitor, this.oMarks.monitor),
    };
  },
  removeMarks() {
    [this.stop, this.trace, this.monitor].forEach((x) => x.clear());
    this.setStop();
  },
  clearAllMarks() { // the interpreter has cleared those of all objects
    this.removeMarks();
    this.oMarks = this.getMarks();
  },
  // The name and the saved text, by which the object is found in the workspace.
  object() { return { name: this.name, text: this.oText, isScript: this.isScript }; },
  CBP() { // clear the marks of this object
    const ed = this;
    ed.removeMarks();
    ed.setLineAttributes();
    // The interpreter takes the marks of an editor only together with a text to save.
    if (ed.tc || !ed.isCode) return;
    ed.ide.silexFor(ed.id, 'marksCleared', D.ideCore.clearMarks(ed.object()));
  },
  marksCleared(ok) { // the reply to CBP: whether the workspace no longer has the marks
    if (ok) this.oMarks = { stop: [], trace: [], monitor: [] };
    else if (Object.values(this.oMarks).some((x) => x.length)) {
      toastr.warning('This takes effect when you save.', 'Clear trace/stop/monitor for active object');
    }
  },
  // The interpreter does not report the marks that are set in the Session or by a function, so
  // the editor asks for them if something has run since it last asked: when it gets the focus,
  // and when the interpreter is ready while it has the focus.
  askMarks() {
    const ed = this;
    if (!ed.marksCanDiffer || !ed.hasStops) return;
    ed.marksCanDiffer = false;
    ed.askedMarks = ed.oMarks;
    ed.ide.silexFor(ed.id, 'gotMarks', D.ideCore.getMarks(ed.object()));
  },
  gotMarks(reply) {
    const ed = this;
    const lines = D.ideCore.marksFrom(reply, ed.isScript);
    if (!lines) return;
    // The user has set or saved marks since the question, so the reply can be out of date.
    if (ed.oMarks !== ed.askedMarks) { ed.marksCanDiffer = true; ed.askMarks(); return; }
    const [stop, trace, monitor] = lines;
    const marks = { stop, trace, monitor };
    if (JSON.stringify(marks) === JSON.stringify(ed.oMarks)) return;
    ed.updStops();
    // Only what is new is changed, as the user can have set or cleared other marks.
    Object.keys(marks).forEach((k) => {
      const [was, is] = [ed.oMarks[k], marks[k]];
      was.filter((l) => !is.includes(l)).forEach((l) => ed[k].delete(ed.lineNow(l)));
      is.filter((l) => !was.includes(l)).map((l) => ed.lineNow(l))
        .forEach((l) => l != null && ed[k].add(l));
    });
    ed.oMarks = marks;
    ed.askedMarks = marks; // the replies to later questions are newer
    ed.setStop();
  },
  // Where a line of the saved text is now, or null if that is not known: it is between the first
  // and the last change, and the number of lines is not the same.
  lineNow(l) {
    const model = this.me.getModel();
    const saved = this.oText.split(model.getEOL());
    const now = model.getLinesContent();
    const added = now.length - saved.length;
    let first = 0;
    while (first < saved.length && saved[first] === now[first]) first += 1;
    let last = saved.length - 1;
    while (last >= first && saved[last] === now[last + added]) last -= 1;
    if (!added || l < first) return l;
    return l > last ? l + added : null;
  },
  BP() { this.toggleMarks('stop'); },
  TCP() { this.toggleMarks('trace'); },
  MTP() { this.toggleMarks('monitor'); },
  // Gives the selected lines a mark, or removes it if the line that the cursor is on has it.
  toggleMarks(kind) {
    const ed = this;
    const { me } = ed;
    if (ed.kind !== 'code') return;
    ed.updStops();
    const marks = ed[kind];
    const t = marks.has(me.getSelection().positionLineNumber - 1);
    me.getSelections().forEach((s) => {
      let p = { l: s.selectionStartLineNumber - 1, c: s.selectionStartColumn - 1 };
      let q = { l: s.positionLineNumber - 1, c: s.positionColumn - 1 };
      if (p.l > q.l) { const h = p; p = q; q = h; }
      const l1 = q.l - (p.l < q.l && q.c === 1);
      for (let { l } = p; l <= l1; l++) {
        t ? marks.delete(l) : marks.add(l);
      }
    });
    ed.setStop();
    ed.setLineAttributes();
  },
  RD(me) {
    const ed = this;
    if (D.prf.ilf() || me.getModel().getLanguageId() === 'aplan') {
      const text = me.getModel().getLinesContent();
      D.send('FormatCode', { win: this.id, text });
    } else if (me.getSelection().isEmpty()) {
      me.trigger('editor', 'editor.action.formatDocument');
      ed.firstOpen && setTimeout(() => {
        ed.oText = me.getValue();
        ed.firstOpen = false;
      }, 10);
    } else {
      me.trigger('editor', 'editor.action.formatSelection');
    }
  },
  VAL(me) {
    const a = me.getSelections();
    if (a.length !== 1 || monaco.Selection.spansMultipleLines(a[0])) return;
    const s = a[0].isEmpty() ? D.ide.cword(me) : me.getModel().getValueInRange(a[0]);
    this.ide.exec([`      ${s}`], 0);
  },
  addJump(position = this.me.getPosition()) {
    const j = this.jumps;
    // monaco doesn't have line handles so jumps may be off somewhat if lines are added/deleted
    j.push(position) > 10 && j.shift();
    this.updJumpButton();
  },
  getUnsaved() {
    const { me } = this;
    const v = me.getValue();
    return (v !== this.oText) ? v : false;
  },
  JBK(me) {
    const p = this.jumps.pop();
    if (!p) return;
    me.setPosition(p);
    me.revealPositionInCenterIfOutsideViewport(p);
    this.updJumpButton();
  },
  PL(me) { this.JBK(me); },
  OP(me) { me.trigger('editor', 'editor.action.insertLineAfter'); },
  SC(me) { me.trigger('editor', 'actions.find'); },
  AO(me) { me.trigger('editor', 'editor.action.addCommentLine'); },
  DO(me) { me.trigger('editor', 'editor.action.removeCommentLine'); },
  indentOrComplete(me) {
    const sels = me.getSelections();

    const c = me.getPosition();
    const ci = c.column - 1;
    if (sels.length === 1 && sels[0].startLineNumber !== sels[0].endLineNumber) {
      me.trigger('editor', 'editor.action.indentLines');
    } else if (D.prf.autocompletion() === 'off' || D.acBelowLimit(me)) {
      let i = D.prf.indent();
      i = i > 0 ? i : 4;
      me.trigger('editor', 'type', { text: ' '.repeat(i - (ci % i)) });
    } else {
      me.tabComplete += 1;
      me.trigger('editor', 'editor.action.triggerSuggest');
    }
  },
  DC() {
    const { me } = this;
    const model = me.getModel();
    const l = me.getPosition().lineNumber;
    if (l < model.getLineCount() || /^\s*$/.test(model.getLineContent(l))) {
      me.trigger('editor', 'cursorDown');
    } else {
      me.trigger('editor', 'editor.action.insertLineAfter');
      this.xline = l + 1;
    }
  },
  UC() { this.me.trigger('editor', 'cursorUp'); },
  LC() { this.me.trigger('editor', 'cursorLeft'); },
  RC() { this.me.trigger('editor', 'cursorRight'); },
  TO() { this.me.trigger('editor', 'editor.toggleFold'); },
  OXA() { this.me.trigger('editor', 'editor.unfoldAll'); },
  OCA() { this.me.trigger('editor', 'editor.foldAll'); },
  OXB() { this.me.trigger('editor', 'editor.unfoldRecursively'); },
  MNU() { D.edMenu(this); },
};

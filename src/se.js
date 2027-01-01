// session
// holds a reference to a Monaco editor instance (.me)
// and processes some of its commands (e.g. .ED(), .ER(), ...)
D.Se = function Se(ide) { // constructor
  const se = this;
  se.ide = ide;
  se.hist = [''];
  se.histIdx = 0;
  se.focusTS = 0;
  se.id = 0;
  se.decorations = [];
  se.hlDecorations = [];
  se.groupDecorations = [];
  se.groupid = 0;
  // modified lines: lineNumber→originalContent
  // inserted lines: lineNumber→0 (also used in syn.js)
  se.dirty = {};
  se.isReadOnly = !1;
  se.lineEditor = {};
  se.multiLineBlocks = {};
  se.lines = [];

  se.dom = document.createElement('div');
  se.dom.className = 'ride_win';
  se.$e = $(se.dom);
  D.createContextMenu(se.dom, se);
  const fs = D.zoom2fs[D.prf.zoom() + 10];
  const me = monaco.editor.create(se.dom, {
    acceptSuggestionOnCommitCharacter: true,
    acceptSuggestionOnEnter: 'off',
    autoClosingBrackets: D.prf.autoCloseBrackets() ? 'always' : 'never',
    automaticLayout: false,
    autoIndent: 'none',
    bracketPairColorization: { enabled: false },
    contextmenu: false,
    cursorStyle: D.prf.blockCursor() ? 'block' : 'line',
    cursorBlinking: D.prf.cursorBlinking(),
    emptySelectionClipboard: false,
    folding: false,
    stickyScroll: { enabled: false }, // the session has no scopes to pin
    fontFamily: 'apl',
    fontSize: fs,
    fixedOverflowWidgets: true,
    glyphMargin: D.prf.showSessionMargin(),
    iconsInSuggestions: false,
    language: 'apl-session',
    lineHeight: fs + 2,
    lineNumbers: 'off',
    lineDecorationsWidth: 1,
    matchBrackets: D.prf.matchBrackets() ? 'always' : 'never',
    minimap: {
      enabled: D.prf.minimapEnabled(),
      renderCharacters: D.prf.minimapRenderCharacters(),
      showSlider: D.prf.minimapShowSlider(),
    },
    mouseWheelZoom: false,
    quickSuggestions: D.prf.autocompletion() === 'classic',
    quickSuggestionsDelay: D.prf.autocompletionDelay(),
    readOnlyMessage: { value: 'Busy' },
    guides: { indentation: false },
    renderLineHighlight: D.prf.renderLineHighlight(),
    selectionHighlight: D.prf.selectionHighlight(),
    snippetSuggestions: D.prf.snippetSuggestions(),
    suggestOnTriggerCharacters: D.prf.autocompletion() === 'classic',
    unicodeHighlight: { ambiguousCharacters: false },
    useTabStops: false,
    wordBasedSuggestions: 'off',
    wordSeparators: D.wordSeparators,
    wordWrap: D.prf.wrap() ? 'on' : 'off',
    unusualLineTerminators: 'off', // iss646: Prevent message prompt about unusual line endings
  });
  se.me = me;
  se.me_ready = new Promise((resolve) => {
    // ugly hack as monaco doesn't have a built in event for when the editor is ready?!
    // https://github.com/Microsoft/monaco-editor/issues/115
    const didScrollChangeDisposable = me.onDidScrollChange(() => {
      didScrollChangeDisposable.dispose();
      resolve(true);
    });
  });
  me.getModel().winid = 0;
  me.dyalogCmds = se;
  se.session = me.createContextKey('session', true);
  se.tracer = me.createContextKey('tracer', true);
  me.listen = true;
  D.remDefaultMap(me);
  D.mapScanCodes(me);
  D.mapKeys(se); D.prf.keys(D.mapKeys.bind(this, se));
  let mouseL = 0; let mouseC = 0; let mouseTS = 0;
  me.onMouseDown((e) => {
    const t = e.target;
    const mt = monaco.editor.MouseTargetType;
    const p = t.position;
    if (e.event.middleButton) {
      e.event.preventDefault();
      e.event.stopPropagation();
    } else if (t.type === mt.GUTTER_GLYPH_MARGIN) {
      if (p.lineNumber === se.lines.length) {
        this.EMI();
      }
    } else if (t.type === mt.CONTENT_TEXT) {
      const l = p.lineNumber;
      const c = p.column;
      if (e.event.timestamp - mouseTS < 400 && mouseL === l && mouseC === c) {
        if (D.prf.doubleClickToEdit() && D.ide.cword(me, p)) {
          se.ED(me);
          me.setPosition(p);
        }
      }
      mouseL = l; mouseC = c; mouseTS = e.event.timestamp;
    }
  });
  me.onDidChangeModelContent((e) => {
    if (!me.listen || me.getModel().bqc) return;
    e.changes.forEach((c) => {
      const l0 = c.range.startLineNumber;
      const l1 = c.range.endLineNumber;
      const isInputL0 = se.isInputLine(l0);
      const isInputL1 = se.isInputLine(l1);
      let dl0 = l0;
      let dl1 = l1;
      const m = (l1 - l0) + 1;
      const text = c.text.split(/\r?\n/);
      const blocks = Object.values(se.multiLineBlocks);
      // ignore the last block if we are still in multiline prompt mode
      ((se.promptType === 3) ? blocks.slice(0, -1) : blocks).forEach((element) => {
        if (l0 <= (element.end || 0) && l0 <= se.lines.length
         && isInputL0) {
          dl0 = Math.min(dl0, element.start);
        }
        if (l1 >= element.start && l1 <= se.lines.length
          && isInputL1) {
          dl1 = Math.max(dl1, element.end);
        }
      });
      let n = text.length;
      if (m < n) {
        const h = se.dirty;
        se.dirty = {};
        Object.keys(h).forEach((x) => { se.dirty[+x + ((n - m) * (+x > l1))] = h[x]; });
      } else if (n < m) {
        for (let j = n; j < m; j++) text.push(''); // pad shrinking changes with empty lines
        se.edit([{ range: new monaco.Range(l0 + n, 1, l0 + n, 1), text: '\n'.repeat(m - n) }]);
        n = m;
      }
      if (dl0 < l0 && !se.dirty[dl0]) {
        se.edit([{ range: new monaco.Range(dl0, 1, dl0, 1), text: ' ' }]);
        se.edit([{ range: new monaco.Range(dl0, 1, dl0, 2), text: '' }]);
      }
      let l = dl0;
      const offset = Object.keys(se.dirty)
        .reduce((total, x) => total + (x < l && se.dirty[x] === 0), 0);
      while (l <= dl1) {
        if (se.dirty[l] == null) {
          const seLine = l - offset;
          const oldt = se.lines.length < seLine ? '      ' : se.lines[seLine - 1].text.slice(0, -1);
          se.dirty[l] = oldt;
        }
        l += 1;
      }
      while (l <= dl1 + n - m) {
        se.dirty[l] = 0;
        l += 1;
      }
    });
    se.setDecorations();
  });
  me.onDidScrollChange((e) => {
    se.btm = se.me.getContentHeight() + e.scrollTop;
  });
  me.onDidFocusEditorText(() => {
    se.focusTS = +new Date();
    se.ide.focusedWin = se;
    se.ide.showPosition(se, true);
  });
  me.onDidChangeCursorPosition(() => ide.showPosition(se));
  se.promptType = 0; // see ../docs/protocol.md #SetPromptType
  se.processAutocompleteReply = D.ac(me);
  // me.viewModel.viewLayout.constructor.LINES_HORIZONTAL_EXTRA_PX = 14;
  D.prf.wrap((x) => {
    se.me.updateOptions({ wordWrap: x ? 'on' : 'off' });
    se.me.revealLineInCenterIfOutsideViewport(se.me.getModel().getLineCount());
  });
  se.histRead();
  se.taBuffer = []; // type ahead buffer
  document.addEventListener('keydown', (e) => se.keepKey(e), true);
  se.setPendent = $.debounce(100, (x) => se.dom.classList.toggle('pendent', x));
  se.setDecorations = $.debounce(100, () => {
    se.setGroupDecorations();
    se.hl();
    se.decorations = se.me.deltaDecorations(
      se.decorations,
      [
        ...se.groupDecorations,
        ...se.hlDecorations,
      ],
    );
  });
};
D.Se.prototype = {
  histRead() {
    if (!D.el || !D.prf.persistentHistory()) return;
    const fs = nodeRequire('fs');
    const d = D.el.app.getPath('userData');
    const f = `${d}/hist.txt`;
    try {
      if (fs.existsSync(f)) {
        const l = fs.readFileSync(f, 'utf8').split('\n');
        this.histAdd(l);
      }
    // eslint-disable-next-line no-console -- reported in the webview log
    } catch (e) { console.error(e); }
  },
  histWrite() {
    if (!D.el || !D.prf.persistentHistory()) return;
    const fs = nodeRequire('fs');
    const d = D.el.app.getPath('userData');
    const f = `${d}/hist.txt`;
    fs.writeFileSync(f, this.hist.slice(1, 1 + D.prf.persistentHistorySize()).join('\n'));
  },
  histAdd(lines) {
    this.hist[0] = '';
    this.hist.splice(...[1, 0].concat(lines));
    this.histIdx = 0;
  },
  histMove(d) { // go back or forward in history
    const se = this;
    const { me } = se;
    const model = me.getModel();
    const i = se.histIdx + d;
    const l = me.getPosition().lineNumber;
    if (i < 0 || i >= se.hist.length) {
      toastr.info('Reached end of history');
      return;
    }
    if (!se.histIdx) se.hist[0] = model.getLineContent(l);
    if (se.hist[i] == null) return;
    me.executeEdits('D', [{
      range: new monaco.Range(l, 1, l, model.getLineMaxColumn(l)),
      text: se.hist[i],
    }]);
    me.setPosition({ lineNumber: l, column: 1 + se.hist[i].search(/\S|$/) });
    se.histIdx = i;
  },
  hl() { // highlight modified lines
    const se = this;
    se.hlDecorations = Object.keys(se.dirty).map((l) => ({
      range: new monaco.Range(+l, 1, +l, 1),
      options: {
        isWholeLine: true,
        inlineClassName: 'modified',
        glyphMarginClassName: 'modified',
      },
    }));
  },
  isInputLine(line) { // line in []IO 1 (to match monaco)
    return this.lines[line - 1] && [11, 14].includes(this.lines[line - 1].type);
  },
  captureDraft() {
    const model = this.me.getModel();
    const inserted = Object.keys(this.dirty).filter((l) => this.dirty[l] === 0).map(Number);
    const count = model.getLineCount() - inserted.length;
    const tail = Object.keys(this.dirty).map(Number)
      .find((l) => l - inserted.filter((i) => i < l).length >= count) || model.getLineCount();
    return {
      lines: model.getLinesContent(),
      dirty: { ...this.dirty },
      selections: this.me.getSelections(),
      tail,
    };
  },
  restoreDraft(draft, truncate) {
    const se = this;
    const model = se.me.getModel();
    let last = model.getLineCount();
    const dirty = { ...draft.dirty, [draft.tail]: draft.dirty[draft.tail] ?? '      ' };
    const partial = se.lines.length && se.lines.at(-1).text.at(-1) !== '\n'
      && !!model.getLineContent(last);
    if (partial) {
      const column = model.getLineMaxColumn(last);
      se.edit([{ range: new monaco.Range(last, column, last, column), text: '\n' }]);
      last += 1;
    }
    const expired = [];
    Object.keys(draft.dirty).map(Number).forEach((line) => {
      if (line < draft.tail && draft.dirty[line] === 0
        && line - truncate - expired.length <= 1) expired.push(line);
    });
    const shifted = (line) => (line >= draft.tail ? line - draft.tail + last
      : line - truncate - expired.filter((i) => i < line).length);
    Object.keys(dirty).forEach((key) => {
      const line = shifted(+key);
      if (line < 1 || expired.includes(+key)) return;
      const text = draft.lines[+key - 1];
      if (dirty[key] === 0 && +key !== draft.tail) {
        const previous = line - 1;
        const column = model.getLineMaxColumn(previous);
        se.edit([{ range: new monaco.Range(previous, column, previous, column), text: `\n${text}` }]);
        if (+key < draft.tail) last += 1;
      } else {
        se.edit([{ range: new monaco.Range(line, 1, line, model.getLineMaxColumn(line)), text }]);
      }
      if (+key !== draft.tail || partial || text !== '      ') {
        if (+key !== draft.tail) se.dirty[line] = dirty[key];
        else se.dirty[line] = partial ? 0 : '      ';
      }
    });
    se.me.setSelections(draft.selections.map((s) => (
      new monaco.Selection(
        Math.max(1, shifted(s.selectionStartLineNumber)),
        s.selectionStartColumn,
        Math.max(1, shifted(s.positionLineNumber)),
        s.positionColumn,
      )
    )));
    if (se.isReadOnly) se.cursorPosition = se.me.getPosition();
    se.setDecorations();
  },
  isInputBlank() {
    const model = this.me.getModel();
    return !/\S/.test(model.getLineContent(model.getLineCount()));
  },
  add(s, type) { // append text to session
    const se = this;
    const { me } = se;
    // The interpreter on Linux answers a weak interrupt during multi-line input with a line break,
    // also if the input line has nothing but what was typed.
    if (se.abandoned && s.length === 1 && s[0].text === '\n') {
      se.undoChanges();
      if (se.isInputBlank()) return;
    }
    const isLog = type === 2;
    const isEcho = type === 1 || (!isLog && s[0].type === 14);
    // At a ready prompt, output comes from another thread, and must not touch what is typed. The
    // exception is a line that opens multi-line input: the interpreter sends the start of the new
    // input line before it changes the prompt.
    const fromThread = se.promptType === 1 && !D.ide.inputOperation && !isLog && !isEcho;
    const draft = (se.preserveDraft || fromThread) && se.captureDraft();
    const busy = se.isReadOnly && !se.promptType;
    se.isReadOnly && me.updateOptions({ readOnly: false });
    se.undoChanges();
    const model = me.getModel();
    const l = model.getLineCount();
    const cp = se.cursorPosition || me.getPosition();
    const ssp = '      ';
    let text;
    const scp = cp.column;
    let startLine = se.lines.length;
    if (startLine > 0 && se.lines.at(-1).text.at(-1) !== '\n') startLine -= 1;
    s.forEach((v) => {
      const ll = se.lines.at(-1);
      if (!ll || ll.text.at(-1) === '\n') {
        v.text = se.preProcessOutput('', v.text);
        se.lines.push(v);
      } else {
        // The echo of an input line has the whole line, so it replaces the start that is there. It
        // comes in blocks of 512 characters: an unfinished echo goes on in the next block.
        const isRestOfEcho = ll.type === 14 && v.type === 14;
        if (ll.type !== 2 && !isRestOfEcho && (v.type === 14 || se.promptType === 4)) ll.text = '';
        ll.text = se.preProcessOutput(ll.text, v.text);
        ll.type = v.type;
        ll.group = v.group;
      }
    });
    se.lines.slice(startLine).forEach((ll, i) => {
      if (ll.group > 0) {
        const group = se.multiLineBlocks[ll.group] || {};
        if (!group.start) group.start = startLine + i + 1;
        group.end = startLine + i + 1;
        se.multiLineBlocks[ll.group] = group;
      }
    });
    if (se.promptType === 3 && isEcho) {
      se.lastEchoLine = l;
      se.lineEditor[l] = true;
    }
    text = se.lines.slice(startLine).map((ll) => ll.text).join('');
    if (text.at(-1) === '\n' && se.promptType === 1) text += ssp;
    let truncate = 0;
    const sls = D.prf.sessionLogSize();
    if (sls > 0) {
      const lines = text.split('\n');
      const n = l - 1;
      truncate = Math.max(0, (n + lines.length) - sls);
      if (truncate > n) {
        text = lines.slice(truncate - n).join('\n');
        truncate = n;
      }
    }
    se.boxes && se.boxes.truncate(truncate);
    if (truncate) {
      const top = me.getScrollTop();
      const lh = me.getOption(monaco.editor.EditorOption.lineHeight);
      me.setScrollTop(top - truncate * lh);
    }
    se.edit([
      { range: new monaco.Range(l, 1, l + 1, 1), text },
      { range: new monaco.Range(1, 1, 1 + truncate, 1), text: '' },
    ]);
    const ll = model.getLineCount();
    const lc = busy ? scp : model.getLineMaxColumn(ll);
    const ncp = { lineNumber: ll, column: lc };
    me.setPosition(ncp);
    busy && (se.cursorPosition = ncp);
    me.revealLine(ll);
    me.setScrollLeft(0);
    se.btm = Math.max(se.dom.clientHeight + me.getScrollTop(), me.getTopForLineNumber(ll));
    if (draft) se.restoreDraft(draft, truncate);
    se.isReadOnly && me.updateOptions({ readOnly: true });
    model._commandManager.clear();
    se.setDecorations();
  },
  // A box goes above the line being typed and below output that has not ended its line.
  showHTML(html, title) {
    const { tail } = this.captureDraft();
    const partial = this.lines.length && !this.lines.at(-1).text.endsWith('\n');
    this.boxes = this.boxes || new D.HtmlBoxes(this);
    this.boxes.add(html, title, partial ? tail : tail - 1);
  },
  edit(edits, sel) {
    const se = this;
    const { me } = se;
    me.listen = false;
    me.executeEdits('D', edits, sel);
    me.listen = true;
    se.setDecorations();
  },
  preProcessOutput(line, input) {
    if (!/\b/.test(input)) return line + input;
    const x = line.split('');
    let p = line.length;
    for (let i = 0; i < input.length; i++) {
      const c = input[i];
      if (c === '\b') {
        (p > 0) && (x[p - 1] !== '\n') && (p -= 1);
      } else if (c === '\n') {
        x[x.length] = c;
        p = x.length;
      } else {
        x[p] = c;
        p += 1;
      }
    }
    return x.join('');
  },
  prompt(x) {
    const se = this;
    const { me } = se;
    const model = me.getModel();
    // Nothing of abandoned multi-line input stays on the input line: what was typed is discarded,
    // and what the interpreter has put there, as the number of a line, gets a line of its own.
    if (se.abandoned && x === 1) {
      se.undoChanges();
      if (!se.isInputBlank()) se.add([{ text: '\n', type: 3, group: 0 }]);
    }
    if (x !== 3) delete se.abandoned;
    const ssp = '      ';
    const line = model.getLineCount();
    const column = model.getLineMaxColumn(line);
    const t = model.getLineContent(line);
    const wasMultiLine = se.promptType === 3;
    const promptChanged = se.promptType !== x;
    const selections = se.preserveDraft && me.getSelections();
    se.promptType = x;
    se.isReadOnly = !x;
    me.updateOptions({
      readOnly: !x,
      quickSuggestions: [2, 4].includes(x) ? false : D.prf.autocompletion() === 'classic',
    });
    se.setPendent(!x);
    if (!wasMultiLine && x === 3) {
      const pl = line - 1;
      se.lineEditor[pl] = true;
      se.edit([{ range: new monaco.Range(pl, 1, pl, 1), text: ' ' }]);
      se.edit([{ range: new monaco.Range(pl, 1, pl, 2), text: '' }]);
    } else if (wasMultiLine && x !== 3 && D.apiVersion < 1) {
      const block = Object.values(se.multiLineBlocks).pop();
      block.end = se.lastEchoLine;
      se.groupid += 1;
      se.lines.slice(block.start - 1, block.end).forEach((ll) => { ll.group = se.groupid; });
      se.setDecorations();
    } else if (wasMultiLine && x !== 3 && D.apiVersion >= 1 && se.lines.at(-1).text === '      ') {
      se.lines.pop();
    }
    if (promptChanged) {
      if (x) delete se.cursorPosition;
      else se.cursorPosition = me.getPosition();
    }
    if (se.preserveDraft) {
      me.setSelections(selections);
    } else if ((x === 1 && this.dirty[line] == null) || ![0, 1, 3, 4].includes(x)) {
      const isEmpty = /^\s*$/.test(t);
      const text = isEmpty ? ssp : t;
      se.edit(
        [{ range: new monaco.Range(line, 1, line, column), text }],
        (promptChanged || !isEmpty)
          ? [new monaco.Selection(line + !isEmpty, 7, line + !isEmpty, 7)] : me.getSelections(),
      );
    } else if (x !== 3 && t === ssp) {
      se.edit([{ range: new monaco.Range(line, 1, line, 7), text: '' }]);
    } else if (promptChanged || x !== 1) {
      // The interpreter repeats the ready prompt after output of another thread; the caret stays.
      me.setPosition({ lineNumber: line, column });
    }
    // At a prompt, the next of several lines may have been sent already.
    if (!x || se.ide.inputOperation) se.hold(); else se.release();
  },
  // From when a line is sent until the next prompt, the Session keeps the keys that are pressed.
  // It is read-only, because the echo of the line replaces what is on the last line.
  hold() {
    this.held = true;
    this.isReadOnly = true;
    this.me.updateOptions({ readOnly: true });
  },
  release() {
    this.held = false;
    this.replay();
  },
  // The interpreter has opened window `w`. Until `w` gets the focus, nothing or the Session has it,
  // and then the formatted text replaces the text of `w`, so keys are kept until both are done.
  // After an error, ide.focusWin gives the focus to the Session instead, and ends the wait.
  willFocus(w) {
    this.opening = w;
    this.openingTries = 200;
    this.replay();
  },
  keepKey(e) {
    const se = this;
    const { opening, heir } = se;
    const inSession = se.hasFocus();
    // A key that is pressed during the replay waits behind those that are left.
    const isEarly = (inSession && (se.held || se.taBuffer.length))
      || (opening && (inSession || document.activeElement === document.body || opening.hasFocus()))
      || (heir && heir.hasFocus());
    if (!isEarly || e === se.replayed) return;
    if (['Shift', 'Control', 'Alt', 'AltGraph', 'Meta'].includes(e.key)) return;
    const command = D.keyMap.dyalog[D.strokeOf(e)];
    // A command acts once: at the replay if it works on what is typed, or else now.
    const onLine = new RegExp('^(ER|TC|IT|ED|BK|FD|QT|VAL|DK|TL|LL|RL|UND|RDO|AO|DO|TGC|EXP|EMI'
      + '|DMN|DMP|PF\\d+)$');
    if (command && !onLine.test(command)) return;
    // While the interpreter is busy, the other keys go on to the read-only editor, which says so.
    if (command || !inSession || !se.held || se.promptType) {
      e.preventDefault(); e.stopPropagation();
    }
    // On a Mac, Option gives other characters.
    const isText = !command && e.key.length === 1 && !e.ctrlKey && !e.metaKey
      && (D.mac || !e.altKey);
    se.taBuffer.push(isText ? e.key : e);
  },
  // Replays the kept keys, with a pause after each, in which Ride replaces a prefix and its key.
  replay() {
    const se = this;
    const { taBuffer, opening } = se;
    const hasFocus = (w) => w.dom.contains(document.activeElement);
    const goOn = (ms) => { se.taTid = setTimeout(() => se.replay(), ms); };
    clearTimeout(se.taTid);
    if (opening) {
      const isReady = hasFocus(opening) ? !opening.firstOpen
        : document.activeElement !== document.body && !hasFocus(se);
      if (!isReady && se.openingTries) {
        se.openingTries -= 1;
        goOn(10);
        return;
      }
      delete se.opening;
      // A new window gets the kept keys, as it gets those that are pressed from now on. But text
      // is not for a tracer.
      const hasText = taBuffer.some((k) => typeof k === 'string');
      if (hasFocus(opening) && !(opening.tc && hasText)) se.heir = opening;
    }
    if (!taBuffer.length) { delete se.heir; return; }
    const win = se.heir || se;
    if (win === se && se.held) return; // the rest waits for the next prompt
    const k = taBuffer.shift();
    // A read-only window says why it does not take the text.
    if (typeof k === 'string') win.me.trigger('editor', 'type', { text: k });
    // An editor leaves Enter to the browser, which does not act on a key that is replayed.
    else if (win !== se && !win.tc && D.strokeOf(k) === 'Enter') win.ER(win.me);
    else if (hasFocus(win)) {
      se.replayed = k;
      document.activeElement.dispatchEvent(k);
      delete se.replayed;
    } else taBuffer.length = 0; // without this key, the rest would not do what was meant
    goOn(1);
  },
  setGroupDecorations() {
    const se = this;
    se.groupDecorations = [{
      range: new monaco.Range(1, 1, 1 + se.me.getModel().getLineCount(), 1),
      options: {
        isWholeLine: false,
        glyphMarginClassName: 'sessionmargin',
        stickiness: monaco.editor.TrackedRangeStickiness.AlwaysGrowsWhenTypingAtEdges,
      },
    }];
    const logLineStyles = {
      1: 'session-unpsec',
      2: 'session-stdout',
      3: 'session-stderr',
      4: 'session-syscmd',
      5: 'session-aplerr',
      7: 'session-quad',
      8: 'session-quotequad',
      9: 'session-info',
      11: 'session-echo-input',
      12: 'session-trace',
      14: 'session-input',
    };
    const rows = se.me.getModel().getLineCount();
    let j = 0;
    let prev = {};
    let curr = {};
    // a model row with no session log entry yet (the prompt line of a
    // session that has had no output) decorates as an empty entry
    let next = se.lines[0] || {};
    for (let i = 0; i < rows; i++) {
      if (se.dirty[i + 1] !== 0) {
        prev = curr;
        curr = next;
        next = se.lines[j + 1] || {};
        j += 1;
      }
      let type;
      if (logLineStyles[curr.type]) {
        se.groupDecorations.push({
          range: new monaco.Range(i + 1, 1, i + 1, 1),
          options: {
            isWholeLine: true,
            inlineClassName: logLineStyles[curr.type],
            stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
          },
        });
      }
      if (curr.group) {
        if (curr.group === prev.group
          && (curr.group === next.group
            || (se.promptType === 3 && next.group === undefined))) type = 'middle';
        else if (curr.group === prev.group) type = 'end';
        else if (curr.group === next.group || next.group === undefined) type = 'start';
      }
      if (type) {
        se.groupDecorations.push({
          range: new monaco.Range(i + 1, 1, i + 1, 1),
          options: {
            isWholeLine: false,
            glyphMarginClassName: `group_${type}`,
            stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
          },
        });
      }
    }
    if (se.promptType === 3 && curr.group > 0) {
      const pre20 = +D.remoteIdentification.version.slice(0, 2) < 20;
      const className = pre20 ? 'group_end' : 'group_end cancelable';
      se.groupDecorations.push({
        range: new monaco.Range(rows, 1, rows, 1),
        options: {
          isWholeLine: false,
          glyphMarginClassName: className,
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      });
    }
  },
  setLineGroup(offset, group) {
    const se = this;
    if (!se.lines.length) return;
    // offset needs to account for extra, non-terminated line when in multi line mode
    const o = (se.promptType === 3 && se.lines.at(-1).text.at(-1) !== '\n') ? offset + 1 : offset;
    if (o > 0) {
      const li = se.lines.length - o;
      if (li < 0 || li >= se.lines.length) return;
      const oldGroup = se.lines[li].group;
      const block = se.multiLineBlocks[group] || {};
      const oldBlock = se.multiLineBlocks[oldGroup] || {};
      if (oldBlock.start === li + 1 && oldBlock.end === li + 1) {
        delete se.multiLineBlocks[oldGroup]; // single line in old block, remove block
      } else if (oldBlock.start === li + 1) {
        oldBlock.start = li + 2; // shift group to start on next line
      } else if (oldBlock.end === li + 1) {
        oldBlock.end = li; // shift group to end on previous line
      }
      se.lines[li].group = group;
      if (group > 0) { // create new block or update exisiting
        if (!block.start || block.start > li) block.start = li + 1;
        if (!block.end || block.end <= li) block.end = li + 1;
        se.multiLineBlocks[group] = block;
      }
      se.setDecorations();
    }
  },
  updSize() {
    const se = this;
    const { me } = se;
    const top = me.getScrollTop();
    const lh = me.getOption(monaco.editor.EditorOption.lineHeight);
    const ll = me.getModel().getLineCount();
    const llt = me.getTopForLineNumber(ll);
    const onbottom = (me.getPosition().lineNumber === ll)
      && ((llt + lh + lh - top) > se.dom.clientHeight);
    // An empty line below the input line, or room for a scroll bar, would hide the result above it
    // when there are only two lines.
    const low = se.dom.clientHeight < 3 * lh;
    me.updateOptions({
      scrollBeyondLastLine: !low,
      scrollbar: { ignoreHorizontalScrollbarInContentHeight: low },
    });
    me.layout({ width: se.dom.clientWidth, height: se.dom.clientHeight });
    se.boxes && se.boxes.fit();
    const newHeight = me.getContentHeight();
    this.updPW();
    if (se.ide.hadErr >= 0) { // an error's windows are still opening
      me.revealLine(ll);
      this.btm = null;
    } else if (onbottom) {
      me.setScrollTop(0);
      this.btm = null;
      me.revealLine(ll);
    } else {
      const [{ startLineNumber }] = me.getVisibleRanges();
      const flt = me.getTopForLineNumber(startLineNumber);
      this.btm = flt + newHeight;
    }
  },
  updPW(force) {
    // force:emit a SetPW message even if the width hasn't changed
    const se = this;
    if (!D.prf.autoPW()) return;
    const pw = Math.max(42, se.me.getLayoutInfo().viewportColumn);
    if ((force || pw !== se.pw) && se.ide.connected) {
      D.send('SetPW', { pw: se.pw = pw });
    }
  },
  scrollCursorIntoView() {
    const { me } = this;
    setTimeout(() => { me.revealLine(me.getModel().getLineCount()); }, 1);
  },
  saveScrollPos() {
    // workaround for Monaco scrolling under GoldenLayout on Windows when editor is closed
    const { me } = this;
    if (this.btm == null) {
      this.btm = me.getScrollTop() + me.getContentHeight();
    }
  },
  restoreScrollPos() {
    if (this.btm != null) {
      this.me.setScrollTop(this.btm - this.me.getContentHeight());
    }
  },
  stateChanged() {
    const w = this;
    w.updSize();
    w.updGutters && w.updGutters();
    w.restoreScrollPos();
  },
  blockCursor(x) { this.me.updateOptions({ cursorStyle: x ? 'block' : 'line' }); },
  cursorBlinking(x) { this.me.updateOptions({ cursorBlinking: x }); },
  hasFocus() { return this.me.hasTextFocus(); },
  focus() {
    let q = this.container;
    let p = q && q.parent;
    const l = q && q.layoutManager;
    const m = l && l._maximisedItem;
    if (m && m !== (p && p.parent)) D.ide.toggleMaximise(m);
    while (p) {
      p.setActiveContentItem && p.setActiveContentItem(q); q = p; p = p.parent;
    } // reveal in golden layout
    D.wm && D.wm.main().focus();
    window.focused || window.focus();
    this.me.focus();
    this.ide.showPosition(this, true);
  },
  insert(ch) {
    this.isReadOnly || this.me.trigger('editor', 'type', { text: ch });
  },
  enclose(item) { this.isReadOnly || D.util.enclose(this.me, item); },
  die() {
    this.me.updateOptions({
      readOnly: (this.isReadOnly = true),
      readOnlyMessage: { value: 'Disconnected' },
    });
    this.held = false;
    this.taBuffer.length = 0;
  },
  getDocument() { return this.dom.ownerDocument; },
  refresh() { },
  loadLine(s) {
    const { me } = this;
    const model = me.getModel();
    const l = model.getLineCount();
    me.executeEdits('D', [{
      range: new monaco.Range(l, 1, l, model.getLineMaxColumn(l)),
      text: s,
    }], [new monaco.Selection(l, s.length + 1, l, s.length + 1)]);
  },
  // Replaces all that Enter would run: every changed line, not only the last one. It is one
  // undo step, so that Undo brings all of it back.
  replaceInput(s) {
    const { me } = this;
    me.pushUndoStop();
    this.undoChanges();
    this.loadLine(s);
    me.pushUndoStop();
  },
  undoChanges() {
    const se = this;
    const model = se.me.getModel();
    const allLines = Object.keys(se.dirty).map((l) => +l);
    allLines.reverse().forEach((l) => {
      if (se.dirty[l] === 0) {
        se.edit([{
          range: new monaco.Range(l - 1, model.getLineMaxColumn(l - 1), l, 1),
          text: '',
        }]);
      } else {
        se.edit([{
          range: new monaco.Range(l, 1, l, model.getLineMaxColumn(l)),
          text: se.dirty[l],
        }]);
      }
    });
    se.dirty = {};
  },
  exec(trace) {
    let w;
    let es;
    const se = this;
    const { me } = se;
    const model = me.getModel();
    if (!se.promptType || se.held) return;
    const allLines = Object.keys(se.dirty).map((l) => +l);
    const ls = allLines.filter((l) => !/^\s*$/.test(model.getLineContent(l)));
    if (ls.length) {
      ls.sort((x, y) => x - y);
      const max = model.getLineCount();
      es = ls.map((l) => {
        if (l > max) {
          // eslint-disable-next-line no-console -- reported in the webview log
          console.log('out of range', l);
          return '';
        }
        return model.getLineContent(l) || '';
      }); // strings to execute
    } else { // no dirty lines, check selection
      const sel = me.getSelection();
      if (sel.isEmpty()) { // no selection
        // check if cursor in multiline block
        const block = Object.values(se.multiLineBlocks).find(
          (element) => sel.startLineNumber <= (element.end || 0)
            && sel.startLineNumber >= element.start,
        );
        if (se.isInputLine(sel.startLineNumber) && block) {
          es = se.lines.slice(block.start - 1, block.end).map((l) => l.text.slice(0, -1));
        } else {
          es = [model.getLineContent(sel.startLineNumber)];
        }
        trace && /^\s*$/.test(es[0]) && (w = se.ide.tracer()) && w.focus();
      } else {
        es = [model.getValueInRange(sel)];
      }
    }
    // An empty line sent to a ⎕ prompt is evaluated as an empty expression and raises VALUE ERROR
    // instead of asking again, so keep waiting for a value.
    if (se.promptType === 2 && es.every((x) => /^\s*$/.test(x))) return;
    // Traced, a blank line at the ready prompt only switches to a tracer (above). The interpreter
    // has no new prompt for a blank line or for input to ⎕ or ⍞ that is traced, so sending it would
    // leave Ride's and silent execute's bookkeeping, and the Session, waiting for one.
    if (trace && ([2, 4].includes(se.promptType) || es.every((x) => /^\s*$/.test(x)))) return;
    se.undoChanges();
    se.hold();
    se.ide.exec(es, trace);
    se.setDecorations();
    se.histAdd(es.filter((x) => !/^\s*$/.test(x)));
    model._commandManager.clear();
  },
  autoCloseBrackets(x) { this.me.updateOptions({ autoClosingBrackets: x ? 'always' : 'never' }); },
  matchBrackets(x) { this.me.updateOptions({ matchBrackets: x ? 'always' : 'never' }); },
  minimapEnabled(x) { this.me.updateOptions({ minimap: { enabled: !!x } }); },
  minimapRenderCharacters(x) { this.me.updateOptions({ minimap: { renderCharacters: !!x } }); },
  minimapShowSlider(x) { this.me.updateOptions({ minimap: { showSlider: x } }); },
  renderLineHighlight(x) { this.me.updateOptions({ renderLineHighlight: x }); },
  selectionHighlight(x) { this.me.updateOptions({ selectionHighlight: x }); },
  showSessionMargin(x) { this.me.updateOptions({ glyphMargin: x }); },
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
    const se = this;
    const { me } = se;
    const [r] = me.getVisibleRanges();
    const fs = D.zoom2fs[z + 10];
    me.updateOptions({ fontSize: fs, lineHeight: fs + 2 });
    me.revealRangeAtTop(r);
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
  BP() { /* NA */ },
  JBK() { /* NA */ },
  MNU() { /* NA */ },
  MTP() { /* NA */ },
  OCA() { /* NA */ },
  OP() { /* NA */ },
  OXA() { /* NA */ },
  OXB() { /* NA */ },
  PL() { /* NA */ },
  TCP() { /* NA */ },
  ED(me) {
    const c = me.getPosition();
    const model = me.getModel();
    const text = model.getLineContent(c.lineNumber);
    if (/^\s*$/.test(text)) {
      const tc = this.ide.tracer();
      if (tc) { tc.focus(); tc.ED(tc.me); }
    } else {
      const pos = D.util.ucLength(text.slice(0, c.column - 1));
      D.ide.Edit({ win: 0, pos, text });
    }
  },
  // The lines that belong together with a line: modified lines that follow each other, those of a
  // multi-line block, or only the line itself. Unfinished multi-line input has been sent, and
  // `from` is its first line.
  linesAround(l) {
    const se = this;
    const isDirty = (i) => se.dirty[i] != null;
    const shift = Object.keys(se.dirty).filter((i) => +i < l && se.dirty[i] === 0).length;
    const blocks = Object.values(se.multiLineBlocks).filter((b) => b.start)
      .map((b) => ({ start: b.start + shift, end: b.end + shift }));
    const open = se.promptType === 3 && blocks.pop();
    let start = l;
    let end = l;
    if (isDirty(l)) {
      while (isDirty(start - 1)) start -= 1;
      while (isDirty(end + 1)) end += 1;
    } else {
      const block = blocks.find((b) => b.start <= l && l <= b.end);
      if (block) ({ start, end } = block);
    }
    return { from: open ? Math.min(open.start, start) : start, start, end };
  },
  // The lines as the interpreter formats them, or with Ride's own indentation.
  async format(lines) {
    return D.prf.ilf() ? this.ide.reformat.run(lines) : D.reformatCore.indent(lines, D.indentLines);
  },
  // Formats the lines around the cursor, or the input lines in the selection.
  async RD(me) {
    const se = this;
    // The answer to a ⍞ request is not code.
    const canEdit = () => !se.isReadOnly && ![0, 4].includes(se.promptType);
    if (!canEdit()) return;
    const model = me.getModel();
    const before = model.getLinesContent();
    const s = me.getSelection();
    const first = s.startLineNumber;
    const last = s.endLineNumber - (s.endLineNumber > first && s.endColumn === 1);
    const edits = [];
    for (let l = first; l <= last;) {
      const { from, start, end } = se.linesAround(l);
      if (first === last || se.dirty[l] != null || se.isInputLine(l)) {
        // eslint-disable-next-line no-await-in-loop -- the interpreter formats in one window
        const formatted = await se.format(before.slice(from - 1, end));
        const [a, b] = s.isEmpty() ? [start, end] : [Math.max(start, first), Math.min(end, last)];
        const text = formatted.slice(a - from, b - from + 1);
        if (text.some((line, i) => line !== before[a - 1 + i])) {
          edits.push({ range: new monaco.Range(a, 1, b, before[b - 1].length + 1), text: text.join('\n') });
        }
      }
      l = end + 1;
    }
    // The lines stay as they are if the user has typed or run something since.
    if (!edits.length || !canEdit()
      || model.getLinesContent().join('\n') !== before.join('\n')) return;
    const { lineNumber, column } = me.getPosition();
    const isInk = (ch) => /\S/.test(ch);
    const ink = [...before[lineNumber - 1].slice(0, column - 1)].filter(isInk).length;
    me.pushUndoStop();
    me.executeEdits('D', edits);
    me.pushUndoStop();
    // The cursor stays after the same number of characters that are not blank.
    const line = model.getLineContent(lineNumber);
    let c = 0;
    for (let n = 0; c < line.length && n < ink; c++) n += isInk(line[c]);
    me.setPosition({ lineNumber, column: Math.max(c, Math.min(column - 1, line.search(/\S|$/))) + 1 });
  },
  BK() { this.histMove(1); },
  FD() { this.histMove(-1); },
  QT(me) {
    const se = this;
    const model = me.getModel();
    const c = me.getPosition();
    const ln = c.lineNumber;
    const lc = model.getLineCount();
    let dl0 = ln;
    let dl1 = ln;
    if (se.dirty[ln] !== 0) {
      const offset = Object.keys(se.dirty).reduce((n, x) => n + (x < ln && se.dirty[x] === 0), 0);
      const lno = ln - offset;
      Object.values(se.multiLineBlocks).forEach((element) => {
        if (lno <= (element.end || 0) && lno >= element.start) {
          dl0 = Math.min(dl0, element.start + offset);
          dl1 = Math.max(dl1, element.end + offset);
        }
      });
    }
    for (let l = dl1; l >= dl0; l--) {
      if (se.dirty[l] === 0) {
        if (l === model.getLineCount()) {
          se.edit([{ range: new monaco.Range(l, 1, l + 1, 1), text: '' }]);
        } else {
          se.edit([{
            range: new monaco.Range(
              l - 1,
              model.getLineMaxColumn(l - 1),
              l,
              model.getLineMaxColumn(l),
            ),
            text: '',
          }]);
        }
        delete se.dirty[l];
        const h = se.dirty;
        se.dirty = {};
        Object.keys(h).forEach((x) => { se.dirty[+x - (+x > l)] = h[x]; });
      } else if (se.dirty[l] != null) {
        const text = l === lc && !se.dirty[l].length ? '      ' : se.dirty[l];
        se.edit([{
          range: new monaco.Range(l, 1, l, model.getLineMaxColumn(l)),
          text,
        }]);
        me.setPosition({ lineNumber: l, column: 1 + text.search(/\S|$/) });
        delete se.dirty[l];
      }
    }
    se.setDecorations();
  },
  CVH() {
    const se = this;
    const { me } = se;
    const model = me.getModel();
    const last = model.getLineCount();
    const dirty = Object.keys(se.dirty).map(Number);
    const decline = (message) => { toastr.info(message); };
    if (!se.ide.connected) { decline('Reconnect before clearing visible history.'); return; }
    if (![0, 1].includes(se.promptType)) {
      decline('Finish the current input before clearing visible history.'); return;
    }

    let first = last;
    let text;
    let lines = [];
    const retainedDirty = {};
    if (se.promptType === 1) {
      if (se.lines.length && !se.lines.at(-1).text.endsWith('\n')) {
        decline('Wait for the current output line to finish before clearing visible history.'); return;
      }
      while (first > 1 && se.dirty[first] === 0) first -= 1;
      if (dirty.some((line) => line < first)) {
        decline('Finish or cancel edits to earlier session lines before clearing visible history.'); return;
      }
      if (se.dirty[first] === 0 || (se.dirty[first] != null && !/^\s*$/.test(se.dirty[first]))
        || (se.dirty[first] == null && !/^\s*$/.test(model.getLineContent(first)))) {
        decline('Finish the current input before clearing visible history.'); return;
      }
      text = model.getValueInRange(new monaco.Range(first, 1, last, model.getLineMaxColumn(last)));
      dirty.forEach((line) => { retainedDirty[line - first + 1] = se.dirty[line]; });
    } else {
      if (dirty.length) {
        decline('Finish or cancel session edits before clearing visible history.'); return;
      }
      const tail = se.lines.at(-1);
      text = tail && !tail.text.endsWith('\n') ? tail.text.slice(tail.text.lastIndexOf('\n') + 1) : '';
      if (text ? model.getLineContent(last) !== text : !/^\s*$/.test(model.getLineContent(last))) {
        decline('Wait for the current output line to settle before clearing visible history.'); return;
      }
      if (text) lines = [{ ...tail, text }];
    }
    se.boxes && se.boxes.clear();
    if (first === 1 && model.getValue() === text && se.lines.length === lines.length
      && se.lines.every((line, index) => line.text === lines[index].text)) return;

    const selections = me.getSelections().map((selection) => {
      const row = (line) => Math.max(1, line - first + 1);
      const start = row(selection.selectionStartLineNumber);
      const position = row(selection.positionLineNumber);
      const { selectionStartColumn, positionColumn } = selection;
      return new monaco.Selection(start, selectionStartColumn, position, positionColumn);
    });
    se.lines = lines;
    se.dirty = retainedDirty;
    se.multiLineBlocks = {};
    se.lineEditor = {};
    delete se.lastEchoLine;
    me.listen = false;
    try { model.setValue(text); } finally { me.listen = true; }
    me.setSelections(selections);
    if (se.cursorPosition) se.cursorPosition = me.getPosition();
    me.setScrollTop(0);
    se.btm = null;
    se.setDecorations();
  },
  CLS() { if (window.__RIDE__ && D.mac && this.me.hasTextFocus()) window.close(); },
  EMI() { if (this.promptType === 3) D.send('ExitMultilineInput', {}); },
  EP() { this.ide.focusMRUWin(); },
  ER() { this.exec(0); },
  TC() { this.exec(1); },
  IT() { this.exec(2); },
  LN() { D.prf.lineNums.toggle(); },
  MA() { D.send('RestartThreads', {}); }, // Threads > Restart All Threads
  VAL() {
    const se = this;
    const l = se.me.getPosition().lineNumber;
    se.me.executeEdits('D', [{ range: new monaco.Range(l, 1, l, 1), text: ' ' }]);
    se.me.executeEdits('D', [{ range: new monaco.Range(l, 1, l, 2), text: '' }]);
  },
  DC() {
    const { me } = this;
    const model = me.getModel();
    const l = me.getPosition().lineNumber;
    if (l < model.getLineCount() || /^\s*$/.test(model.getLineContent(l))) {
      me.trigger('editor', 'cursorDown');
    }
  },
  UC() { this.me.trigger('editor', 'cursorUp'); },
  LC() { this.me.trigger('editor', 'cursorLeft'); },
  RC() { this.me.trigger('editor', 'cursorRight'); },
  TO() { this.me.trigger('editor', 'editor.fold'); }, // (editor.unfold) is there a toggle?
  TVB() { D.prf.breakPts.toggle(); },
  TVO() { D.prf.fold.toggle(); },
  indentOrComplete(me) {
    const sels = me.getSelections();

    const c = me.getPosition();
    const ci = c.column - 1;
    if (sels.length === 1 && sels[0].startLineNumber !== sels[0].endLineNumber) {
      me.trigger('editor', 'editor.action.indentLines');
    } else if (D.prf.autocompletion() === 'off' || this.promptType === 4 || D.acBelowLimit(me)) {
      let i = D.prf.indent();
      i = i > 0 ? i : 4;
      me.trigger('editor', 'type', { text: ' '.repeat(i - (ci % i)) });
    } else {
      me.tabComplete += 1;
      me.trigger('editor', 'editor.action.triggerSuggest');
    }
  },
};

// various stuff related to keymapping
{
  D.prf.prefixKey((x, old) => {
    if (x !== old) {
      const m = D.keyMap.dyalogDefault;
      m[`'${x}'`] = m[`'${old}'`]; delete m[`'${old}'`];
    }
  });

  D.defaultPrefix = (lc) => (/^d[ae]/.test(lc) ? '<' : D.prf.prefixKey.getDefault());

  const { layouts } = D.kbds;
  if (!layouts[D.prf.kbdLocale()]) {
    const s = D.el ? nodeRequire('os-locale').sync() : navigator.language;
    const l = s.slice(0, 2).toLowerCase(); // language
    const c = s.slice(3, 5).toUpperCase(); // country
    // default layout for country c
    const d = Object.keys(layouts).filter((x) => x.slice(3, 5) === c).sort()[0];
    let lc;
    if (D.mac && layouts[`${l}_${c}_Mac`]) lc = `${l}_${c}_Mac`;
    else if (layouts[`${l}_${c}`]) lc = `${l}_${c}`;
    else lc = d || 'en_US';
    D.prf.kbdLocale(lc);
    D.prf.prefixKey(D.defaultPrefix(lc));
  }
  // D.kbds.layouts[lc] contains four strings describing how keys map to characters:
  //  0:normal  1:shifted
  //  2:APL     3:APL shifted
  // Each string can be indexed by scancode: http://www.abreojosensamblador.net/Productos/AOE/html/Pags_en/ApF.html
  // "APL" and "APL shifted" are the defaults upon which the user can build customisations.
  let bq; // effective ` map as a dictionary, kept in sync with the prefs
  const updBQ = () => {
    bq = {}; D.bq = bq;
    const lc = D.prf.kbdLocale();
    const l = D.kbds.layouts[lc] || D.kbds.layouts.en_US;
    const n = l[0].length;
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < n; j++) {
        const name = l[i][j];
        bq[name] || (bq[name] = l[2 + i][j]);
      }
    }
    const s = D.prf.prefixMaps()[lc];
    if (s) for (let i = 0; i < s.length; i += 2) bq[s[i]] = s[i + 1];
  };
  updBQ(); D.prf.prefixMaps(updBQ); D.prf.kbdLocale(updBQ);
  const openURI = (uri) => { D.openExternal(encodeURI(uri)); };

  const diagnosticCommand = (name) => {
    const text = D.outputPanes && D.outputPanes.focusedText();
    if (text) { text[name](); return true; }
    if (!D.el) {
      if (typeof I !== 'undefined' && I.abt && !I.abt.hidden && I.abt.contains(document.activeElement) && D.aboutDiagnostic) { D.aboutDiagnostic[name](); return true; }
      return false;
    }
    if (window.__RIDE__) return false;
    const focused = D.el.BrowserWindow.getFocusedWindow();
    if (!focused || !/\/(about|log)\.html$/.test(focused.webContents.getURL())) return false;
    focused.webContents.executeJavaScript(`window.diagnosticText.${name}()`);
    return true;
  };

  D.keyMap.dyalogDefault = { };

  // The Integration menu's radio items. RIDE_AGENT can start the port at a
  // level the preferences do not hold, so the choice goes to the port as well
  // as to the preferences. When no preference changes, nothing else rebuilds
  // the menu, whose checks must then follow the port's level.
  const chooseIntegration = (level) => {
    const prefs = () => `${D.prf.agent()} ${D.prf.agentControl()}`;
    const before = prefs();
    D.setIntegrationLevel(level);
    D.agent && D.agent.setLevel(level !== null, level === 'control');
    if (prefs() === before && D.ide && D.ide.updMenu) D.ide.updMenu();
  };
  // The text field that has the focus, if it is one of Preferences rather than of an editor. The
  // commands for editing act on it.
  const focusedField = () => {
    const a = document.activeElement;
    return a && I.prf.contains(a) && a.matches('input,textarea') && !a.closest('.monaco-editor') ? a : null;
  };
  // The port (D.agent) lives in the session window, so a floating editor or
  // tracer hands these commands to its session.
  const inSession = (cmd, f) => () => {
    if (D.ide && D.ide.floating) D.ide.ipc.emit(cmd);
    else f();
  };

  // A native radio item unchecks itself when it is chosen again, so the menu is
  // rebuilt then too.
  const chooseHtmlPlace = (place) => () => {
    if (D.prf.htmlOutput() !== place) D.prf.htmlOutput(place);
    else if (D.ide && D.ide.updMenu) D.ide.updMenu();
  };

  // A window takes a moment to close. It is no longer the log at once, so that the next LOG opens
  // a new one.
  D.closeLogWindow = () => {
    const w = D.logw;
    delete D.logw;
    w.close();
  };

  $.extend(D.commands, {
    TB() { D.ide.switchWin(-1); },
    BT() { D.ide.switchWin(1); },
    CT() { document.execCommand('Cut'); },
    CP() { document.execCommand('Copy'); },
    PT(me) {
      const field = focusedField();
      if (D.el) {
        document.execCommand('Paste');
      } else if (field || me) {
        navigator.clipboard.readText().then((text) => {
          if (field) {
            field.focus();
            document.execCommand('insertText', false, text);
          } else me.executeEdits('D', me.getSelections().map((range) => ({ range, text, forceMoveMarkers: true })));
        }, (error) => {
          // eslint-disable-next-line no-console -- reported in the webview log
          console.log('Failed to read clipboard', error);
        });
      }
    },
    SA(me) {
      if (diagnosticCommand('selectAll')) return;
      const field = focusedField();
      if (field) field.select();
      else if (me) me.setSelection(me.getModel().getFullModelRange());
      else document.execCommand('SelectAll');
    },
    CVH() { D.ide.CVH(); },
    RDO(me) { if (focusedField()) document.execCommand('redo'); else me.trigger('D', 'redo'); },
    UND(me) { if (focusedField()) document.execCommand('undo'); else me.trigger('D', 'undo'); },
    PRF() { D.prf_ui(); },
    ABT() {
      if (D.el && D.ide && D.ide.floating) D.ipc.of.ride_master.emit('ABT');
      else D.abt();
    },
    CAM() {
      const { ide } = D;
      if (ide.clearingStops || !ide.promptType) return undefined;
      ide.clearingStops = true;
      const operation = {};
      ide.clearStopsOperation = operation;
      const pending = Object.keys(ide.wins).filter((x) => +x)
        .map((x) => ide.wins[x].countUnsavedMarks());
      return Promise.all(pending).then((values) => {
        if (ide.clearStopsOperation !== operation || !ide.clearingStops
          || ide.connected === 0) return;
        if (!ide.promptType) {
          ide.clearingStops = false;
          return;
        }
        ide.unsavedMarks = ['stops', 'traces', 'monitors'].reduce((sum, kind) => ({
          ...sum, [kind]: values.reduce((n, counts) => n + counts[kind], 0),
        }), {});
        D.send('ClearTraceStopMonitor', { token: 0 });
      }).catch((err) => {
        if (ide.clearStopsOperation !== operation || !ide.clearingStops) return;
        ide.clearingStops = false;
        $.err(err.message, 'Clear all trace/stop/monitor');
      });
    },
    CAW() { D.send('CloseAllWindows', {}); },
    CNC() {
      D.wm.newSession({
        RIDE_CONNECT: '',
        RIDE_SPAWN: '',
        DYALOG_SPAWN: '',
        RIDE_AUTO_START: 0,
      });
      if (D.ide.dead) window.close();
    },
    CNNW() { D.configNew(); },
    CNCL() { D.configClone(); },
    CNDL() { D.configDelete(); },
    CNCP() { D.recreatePresets(); },
    DHI() {
      openURI(D.hlp.INDEX);
    },
    RHP() {
      openURI(D.hlp.RIDEHLP);
    },
    DOX() {
      openURI(D.hlp.DOX);
    },
    EMD() {
      openURI(D.hlp.MAILTO);
    },
    ENH() {
      openURI(D.hlp.ENHANCEMENTS);
    },
    LEL() {
      openURI(D.hlp.LANGELEMENTS);
    },
    RME() {
      openURI(D.hlp.README);
    },
    TPL() {
      openURI(D.hlp.THIRDPARTY);
    },
    // Link a folder into # (#185).
    async LNK() {
      if (!D.el || !D.silex || !D.isLocalInterpreter) return;
      const options = { title: 'Link folder into #', properties: ['openDirectory', 'createDirectory'] };
      const x = (await D.el.dialog.showOpenDialog(D.wm.main().native, options)).filePaths;
      if (!x || !x.length) return;
      D.silex(`⎕SE.Link.Create # '${x[0].replace(/'/g, "''")}'`)
        .then((r) => toastr.info(Array.isArray(r) ? r.join('\n') : String(r == null ? '' : r), 'Link'))
        .catch((e) => toastr.error(e.message, 'Link'));
    },
    // Opens the editor on the item with a given name. A new one needs a kind too. ⎕ED runs
    // silently, as a thread of its own: called from a function, which silent execution is, it
    // returns only when its editor closes, and the Session would be busy until then.
    NWI() {
      if (D.el && D.ide.floating) {
        D.ipc.of.ride_master.emit('NWI');
        return;
      }
      const title = 'New item';
      const types = [['Function/Operator', '∇'], ['Character vector', '→'], ['Vector of character vectors', '∊'],
        ['Character matrix', '-'], ['Array notation', '⋄'], ['Namespace', '⍟'], ['Class', '○'], ['Interface', '∘']];
      const silent = !!D.silex && D.silexCore.supports(D.remoteIdentification);
      const quote = (x) => `'${x.replace(/'/g, "''")}'`;
      const failed = (e) => toastr.error(e.message, title);
      // Checked after each answer: a line would otherwise answer a ⎕ or ⍞ request, or be dropped
      // while the interpreter is busy, and a silent query would wait for the next prompt.
      const atPrompt = () => {
        if (D.ide.canRunOutputCommand()) return true;
        toastr.warning('The Session is not at its prompt; try again when it is.', title);
        return false;
      };
      const edit = (name, type) => {
        const left = type ? quote(type) : '';
        if (silent) D.silex(`${left}⎕ED&${quote(name)}`).catch(failed);
        else D.ide.exec([`      ${left}⎕ED${quote(name)}\n`], 0);
      };
      const askType = (name) => {
        // The dialog window lists the types one under another on every
        // platform; a native message box, Windows' task dialog included, puts
        // all the buttons in one row.
        const ask = D.ensureHelper ? (x, f) => D.util.queueDialog(x, f, -1) : D.util.taskDialog;
        ask({
          title,
          text: ['Choose type for ', { code: name }],
          token: `nwi-type-${Date.now()}`,
          buttonText: types.map((k) => k[0]),
          buttonIcons: types.map((k) => k[1]),
          options: ['Cancel'],
        }, (index) => {
          const type = types[index - 100];
          if (type && atPrompt()) edit(name, type[1]);
        });
      };
      // The name class of the name, and that of the namespace it is in. The class of a root is
      // ¯1, as it is not a name.
      const classes = (name) => {
        const space = name.slice(0, Math.max(0, name.lastIndexOf('.')));
        const root = /^$|(^|\.)(##?|⎕SE)$/i.test(space);
        return D.silex(`(⎕NC${quote(name)}),${root ? '9' : `⎕NC${quote(space)}`}`)
          .then(([item, within]) => ({ item, within, space }));
      };
      const askName = (problem, initialValue) => {
        D.util.stringDialog({
          title,
          text: problem ? [...problem, '\nName:'] : 'Name:',
          code: true,
          initialValue,
          token: `nwi-name-${Date.now()}`,
        }, (answer) => {
          const name = (answer || '').trim();
          if (!name || !atPrompt()) return;
          if (!silent) { askType(name); return; }
          classes(name).then(({ item, within, space }) => {
            if (item < 0) askName([{ code: name }, ' is not a valid name.'], name);
            else if (item) edit(name);
            else if (within !== 9) askName(['There is no namespace ', { code: space }, '.'], name);
            else askType(name);
          }).catch(failed);
        });
      };
      askName();
    },
    ONB() {
      if (D.el && D.ide.floating) {
        D.ipc.of.ride_master.emit('ONB');
        return;
      }
      D.nb.pick().catch((e) => $.err(e.message, 'Open Notebook'));
    },
    async OWS() {
      if (D.el && D.ide.floating) {
        D.ipc.of.ride_master.emit('OWS');
        return;
      }
      if (D.el && D.isLocalInterpreter) {
        const options = {
          title: 'Open file',
          filters: [],
          properties: ['openFile'],
        };
        const owner = D.ide;
        const x = window.__RIDE__
          ? (await D.el.dialog.showOpenDialog(D.wm.main().native, options)).filePaths
          : D.el.dialog.showOpenDialogSync(D.wm.main().native, options);
        if (!x || !x.length || D.ide !== owner || !owner.connected) return;
        const [v] = x;
        const qt = /\s/.test(v) ? '"' : '';
        if (/\.dws$/i.test(v)) {
          $.confirm(
            `Run Latent Expression of ${v.replace(/^.*[\\/]/, '')}?`,
            'Load Workspace',
            (y) => { if (D.ide === owner && owner.connected) owner.exec([`      )${(y ? '' : 'x')}load ${qt}${v}${qt}\n`], 0); },
          );
        } else {
          D.ide.exec([`      )ED ${qt}file://${v}${qt}\n`], 0);
        }
      }
    },
    NEW() {
      if (!D.el) return;
      if (D.ide.floating) {
        D.ipc.of.ride_master.emit('NEW');
        return;
      }
      if (D.lastSpawnedExe) {
        D.wm.newSession({ RIDE_SPAWN: D.lastSpawnedExe });
      } else {
        $.err('The current session is remote.\nTo connect elsewhere or\nlaunch a local interpreter,\n'
            + 'please use "New Session..." instead.', 'Cannot Start New Session');
      }
    },
    DK(me) { me.trigger('editor', 'editor.action.deleteLines'); },
    GL(me) {
      if (!me.trigger) { me.dyalogCmds.execCommand('GL'); return; } // in a floating window
      me.focus();
      me.trigger('editor', 'editor.action.gotoLine');
    },
    QCP(me) { me.trigger('editor', 'editor.action.quickCommand'); },
    QIT() { D.quit(); },
    ASW: D.prf.autoStatus.toggle,
    LBR: D.prf.lbar.toggle,
    RBN: D.prf.ribbon.toggle,
    TTB: D.prf.showEditorToolbar.toggle,
    TVF: D.prf.fnLineNums.toggle,
    SBR: D.prf.sbar.toggle,
    SSW: D.prf.statusWindow.toggle,
    WI() { D.send('WeakInterrupt', {}); },
    // The result is false if the interpreter cannot be interrupted. That is so at ⍞ input on
    // Windows, where the interrupt would make it drop the answer.
    SI() {
      const { platform } = D.remoteIdentification || {};
      if (D.ide.promptType === 4 && /^Windows/.test(platform)) {
        toastr.warning('Dyalog cannot interrupt it on Windows. Enter an answer first.', '⍞ input');
        return false;
      }
      D.send('StrongInterrupt', {});
      return true;
    },
    FUL() {
      const d = document;
      const e = d.body;
      let x;
      if (d.fullscreenElement || d.webkitFullscreenElement
        || d.mozFullScreenElement || d.msFullscreenElement) {
        x = d.exitFullscreen || d.webkitExitFullscreen
          || d.mozCancelFullScreen || d.msExitFullscreen;
        x && x.apply(d);
      } else {
        x = e.requestFullscreen || e.webkitRequestFullscreen
          || e.mozRequestFullScreen || e.msRequestFullscreen;
        x && x.apply(e);
      }
    },
    EXP(me) { me.trigger('editor', 'editor.action.smartSelect.grow'); },
    HLP(me) {
      const c = me.getPosition();
      let s = me.getModel().getLineContent(c.lineNumber);

      D.ide.requestHelp(s, c.column - 1).then(
        (url) => {
          openURI(url);
        },
        (e) => {
          // eslint-disable-next-line no-console -- reported in the webview log
          console.log(e.msg);
          if (e.supported) return;
          s = s.toLowerCase();
          const h = D.hlp;
          let u; // u: the URL
          let m; // m: match object
          if ((m = /^ *(\)[a-z]+).*$/.exec(s))) u = h[m[1]] || h.WELCOME;
          else if ((m = /^ *(\][a-z]+).*$/.exec(s))) u = h[m[1]] || h.UCMDS;
          else if ((m = /(\d+) *⌶$/.exec(s.slice(0, c.column)))) u = h[`${m[1]}⌶`] || `${h['⌶']}#${m[1]}`;
          else {
            const cc = c.column - 1;
            const r = '[A-Z_a-zÀ-ÖØ-Ýß-öø-üþ∆⍙Ⓐ-Ⓩ0-9]*'; // r:regex fragment used for a name
            const word = (
              ((RegExp(`⎕?${r}$`).exec(s.slice(0, cc)) || [])[0] || '') // match left of cursor
              + ((RegExp(`^${r}`).exec(s.slice(cc)) || [])[0] || '') // match right of cursor
            ).replace(/^\d+/, ''); // trim leading digits
            const x = s.slice(s.slice(0, c.column).replace(/.[áa-z]*$/i, '').length)
              .replace(/^([⎕:][áa-z]*|.).*$/i, '$1').replace(/^:end/, ':');
            if (word.length > x.length) u = `${h.INDEX}#search-${word}`;
            else if (h[x]) u = h[x];
            else if (x[0] === '⎕') u = h.SYSFNS;
            else if (x[0] === ':') u = h.CTRLSTRUCTS;
            else u = h.LANGELEMENTS;
          }
          openURI(u);
        },
      );
    },
    LL(me) { me.trigger('editor', 'cursorHome'); },
    RL(me) {
      const sels = me.getSelections().map((c) => {
        const pl = c.positionLineNumber;
        const sc = c.startColumn - 1;
        const t = me.getModel().getLineContent(pl);
        const n = t.length;
        const m = t.replace(/ +$/, '').length;
        const nc = 1 + ((m <= sc && sc < n) || !m ? n : m);
        return new monaco.Selection(pl, nc, pl, nc);
      });
      me.setSelections(sels);
      me.revealRange(monaco.Range.fromPositions(me.getPosition()));
    },
    JSC() {
      D.wm && D.wm.current().toggleDevTools();
    },
    LOG() {
      if (D.ide.floating) {
        D.ipc.of.ride_master.emit('LOG');
        return;
      }
      if (D.outputPanes.inPane('log')) {
        D.ide.toggleLogPane();
        return;
      }
      if (D.logw) {
        D.closeLogWindow();
        return;
      }
      const w = D.wm.create({
        width: 400,
        height: 500,
        parent: D.wm.main(),
        title: `Protocol Log - ${D.ide.caption}`,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
        },
      }, `file://${__dirname}/log.html?appid=${D.ipc.config.appspace}`);
      D.logw = w;
      const call = (name, x) => { w.eval(`window.protocolLog.${name}(${JSON.stringify(x)})`); };
      const f = (x) => { call('add', [x]); };
      call('start', {
        entries: D.messageLog.get(),
        filter: D.prf.logFilter(),
        autoScroll: D.prf.logAutoScroll(),
        wrap: D.prf.logWrap(),
      });
      D.messageLog.listen(f);
      w.onClosed(() => { if (D.logw === w) delete D.logw; D.messageLog.unlisten(f); });
    },
    TIP(me) {
      // Monaco asks the hover provider, which asks the interpreter for the tip.
      me.trigger('editor', 'editor.action.showHover');
    },
    SC(me) {
      if (diagnosticCommand('find')) return;
      me.trigger('editor', 'actions.find');
    },
    RP(me) { me.trigger('editor', 'editor.action.startFindReplaceAction'); },
    PV(me) { me.trigger('editor', 'editor.action.previousMatchFindAction'); },
    NX(me) { me.trigger('editor', 'editor.action.nextMatchFindAction'); },
    TGC(me) { me.trigger('editor', 'editor.action.commentLine'); },
    AO(me) { me.trigger('editor', 'editor.action.addCommentLine'); },
    DO(me) { me.trigger('editor', 'editor.action.removeCommentLine'); },
    THR() { D.prf.threads.toggle(); },
    SIS() { D.prf.sistack.toggle(); },
    TKP() { D.prf.tokens.toggle(); },
    // Switches both panels, for a saved menu or shortcut made when they were one.
    DBG() {
      const on = +!(D.prf.threads() || D.prf.sistack());
      D.prf.threads(on);
      D.prf.sistack(on);
    },
    WSE() { D.prf.wse.toggle(); },
    GST: inSession('GST', () => {
      if (D.ide.gettingStartedOpen()) D.ide.hideGettingStarted();
      else D.ide.showGettingStarted();
    }),
    POE() { D.prf.pauseOnError.toggle(); },
    AGO() { D.prf.agent.toggle(); },
    AGC() { D.prf.agentControl.toggle(); },
    AGN: inSession('AGN', () => chooseIntegration(null)),
    AGR: inSession('AGR', () => chooseIntegration('observe')),
    AGF: inSession('AGF', () => chooseIntegration('control')),
    AGK: inSession('AGK', () => D.integrationLevel() === 'control' && D.prf.agentConfirm.toggle()),
    HTW: chooseHtmlPlace('window'),
    HTM: chooseHtmlPlace('windows'),
    HTP: chooseHtmlPlace('pane'),
    HTS: chooseHtmlPlace('session'),
    PAT() { D.send('PauseAllThreads', { pause: 1 }); },
    UAT() { D.send('PauseAllThreads', { pause: 0 }); },
    ZM(me) {
      const w = me.dyalogCmds;
      D.ide.toggleMaximise(w.container.parent);
      setTimeout(() => { me && me.focus(); }, 100);
    },
    CLS(me) { D.ide.closePane() || me.dyalogCmds.execCommand('CLS'); },
    ZMI() { D.prf.zoom(Math.min(12, D.prf.zoom() + 1)); },
    ZMO() { D.prf.zoom(Math.max(-10, D.prf.zoom() - 1)); },
    ZMR() { D.prf.zoom(0); },
    RLB() { D.prf.lbarOrder(D.lb.order); },
  });

  const pfKey = (i) => () => D.ide.pfKey(i);
  for (let i = 1; i <= 48; i++) D.commands[`PF${i}`] = pfKey(i);

  // The integration port follows the two preferences live, however they
  // change (menu, Preferences, a floating window's broadcast). Control
  // implies observation, so the level is control while agentControl is set.
  // D.agent exists in the Tauri session window only.
  const agentLevel = () => D.agent && D.agent.setLevel(!!D.prf.agent(), !!D.prf.agentControl());
  D.prf.agent(agentLevel);
  D.prf.agentControl(agentLevel);

  // order: used to measure how "complicated"
  // (for some made-up definition of the word) a shortcut is.
  // Tooltips in the lbar show the simplest one.
  const order = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const complexity = (x) => (1 + order.indexOf(x)) || (1 + order.length + x.charCodeAt(0));

  D.getBQKeyFor = (v) => {
    let r = '';
    Object.keys(bq).forEach((x) => {
      const y = bq[x];
      if (y === v && (!r || complexity(r) > complexity(x))) r = x;
    });
    const pk = D.prf.prefixKey();
    return r === pk ? pk + pk : r;
  };

  const bqbqc = []; // backquote-backquote completions
  D.bqbqc = bqbqc;
  for (let i = 0; i < D.informal.length; i++) {
    const a = D.informal[i].split(' ');
    for (let j = 1; j < a.length; j++) {
      bqbqc.push({
        name: a[j],
        text: a[0],
      });
    }
  }
  D.commands.IT = (me) => D.ide.stepInline(me);
  D.inlineTracingViews.forEach(([code, , aspect]) => {
    D.commands[code] = (me) => D.ide.openInlineInspection(aspect, me);
  });
  D.inlineTracingMenuItems = (me) => {
    const items = D.inlineTracingViews.map(([code, label]) => ({
      label,
      enabled: !!(D.ide && D.ide.canInspectInline && D.ide.canInspectInline()),
      click: () => { D.commands[code](me); },
    }));
    items.splice(4, 0, { type: 'separator' });
    items.unshift({ label: 'Next Primitive', click: () => { D.commands.IT(me); } }, { type: 'separator' });
    return items;
  };
  const C = [
  //  0     1     2     3     4     5     6     7     8     9     A     B     C     D     E     F
    'QT', 'ER', 'TB', 'BT', 'EP', 'UC', 'DC', 'RC', 'LC', 'US', 'DS', 'RS', 'LS', 'UL', 'DL', 'RL', // 00
    'LL', 'HO', 'CT', 'PT', 'IN', 'II', 'DI', 'DP', 'DB', 'RD', 'TG', 'DK', 'OP', 'CP', 'MV', 'FD', // 10
    'BK', 'ZM', 'SC', 'RP', 'NX', 'PV', 'RT', 'RA', 'ED', 'TC', 'NB', 'NS', 'ST', 'EN', 'IF', 'HK', // 20
    'FX', 'LN', 'MC', 'MR', 'JP', 'D1', 'D2', 'D3', 'D4', 'D5', 'U1', 'U2', 'U3', 'U4', 'U5', 'Lc', // 30
    'Rc', 'LW', 'RW', 'Lw', 'Rw', 'Uc', 'Dc', 'Ll', 'Rl', 'Ul', 'Dl', 'Us', 'Ds', 'DD', 'DH', 'BH', // 40
    'BP', 'AB', 'HT', 'TH', 'RM', 'CB', 'PR', 'SR', 'IS', 'TL', 'UA', 'AO', 'DO', 'GL', 'CH', 'PU', // 50
    'PA', 'SA', 'RZ', 'AC', 'MA', 'OF', 'FS', 'FA', 'TT', 'FT', 'PL', null, null, null, null, null, // 60
    // 70
    null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, 'TO', 'MO', null, null, null, null, null, 'S1', 'S2', 'OS', // 80
    'IG', null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, // 90
  ];
  const defCmd = (x) => {
    const c = D.commands;
    c[x] || (c[x] = (me) => {
      const h = me.dyalogCmds;
      const isFloating = !me.trigger; // the window that has the editor knows its commands
      (h && (h[x] || isFloating)) ? h.execCommand(x) : $.alert(`Command ${x} not implemented.`);
    });
  };
  ('CBP EMI MA AC IT VAL indentOrComplete indentMoreOrAutocomplete STL TVO TVB'
  + ' TGC JBK JSC LOG WSE TCP MTP OXA OCA OXB MNU').split(' ').forEach(defCmd);
  for (let i = 0; i < C.length; i++) {
    if (C[i]) {
      defCmd(C[i]);
      D.keyMap.dyalogDefault[String.fromCharCode(0xf800 + i)] = C[i];
    }
  }
  D.mapScanCodes = (me) => {
    me.onKeyDown((e) => {
      const { key } = e.browserEvent;
      const cmd = D.keyMap.dyalogDefault[key];
      if (key.length === 1 && cmd && D.commands[cmd]) {
        e.preventDefault();
        e.stopPropagation();
        D.commands[cmd](me);
      }
    });
  };
  D.runFocusedCommand = (command) => {
    if (command === 'SC' && diagnosticCommand('find')) return;
    if (D.el && !window.__RIDE__) {
      const focused = D.el.BrowserWindow.getFocusedWindow();
      if (!focused) return;
      if (focused.id !== D.el.getCurrentWindow().id) {
        const url = new URL(focused.webContents.getURL());
        if (/\/index\.html$/.test(url.pathname) && url.searchParams.get('type') === 'editor') {
          focused.webContents.executeJavaScript(`D.runFocusedCommand(${JSON.stringify(command)})`);
        }
        return;
      }
    }
    const { ide } = D;
    if (!ide) return;
    const widget = command === 'SC' || command === 'RP';
    const w = Object.values(ide.wins).find((win) => win.me && win.me.hasTextFocus
      && (win.me.hasTextFocus() || (widget && win.me.hasWidgetFocus())));
    if (!w) return;
    if ((command === 'SI' || command === 'FX') && (!ide.connected || ide.dead)) return;
    if (command === 'FX' && (w.id === 0 || w.tc || w.isReadOnly || w.isReadOnlyEntity)) return;
    if ((command === 'RD' || command === 'TGC') && w.isReadOnly) return;
    D.commands[command] && D.commands[command](w.me);
  };
  D.mapKeys = (ed) => {
    const { me } = ed;
    if (ed.keybindingsDisposed) return;
    if (!ed.keybindingDisposables) {
      me.onDidDispose(() => {
        ed.keybindingsDisposed = true;
        ed.keybindingDisposables.forEach((binding) => binding.dispose());
      });
    } else ed.keybindingDisposables.forEach((binding) => binding.dispose());
    ed.keybindingDisposables = [];
    const kc = monaco.KeyCode;
    const km = monaco.KeyMod;
    // Go to Line and the command palette are boxes inside the editor, so its keys apply in them.
    // Those with which one edits the text of a box, chooses in its list or closes it are the
    // box's own, with any modifiers.
    const boxKeys = [kc.Escape, kc.Enter, kc.Tab, kc.UpArrow, kc.DownArrow, kc.LeftArrow,
      kc.RightArrow, kc.Home, kc.End, kc.PageUp, kc.PageDown, kc.Backspace, kc.Delete];
    // Monaco's dynamic keybinding service is shared by all editors.
    const addCommand = (key, run, when) => {
      const condition = [
        `editorId == ${me.getId()}`,
        when && `(${when})`,
        // Monaco has the modifiers above the lowest eight bits.
        boxKeys.includes(key & 0xFF) && '!inQuickInput', // eslint-disable-line no-bitwise
      ].filter(Boolean).join(' && ');
      const command = `ride-key-${me.getId()}-${ed.keybindingDisposables.length}`;
      ed.keybindingDisposables.push(
        monaco.editor.registerCommand(command, run),
        monaco.editor.addKeybindingRules([{ command, keybinding: key, when: condition }]),
      );
      return command;
    };
    const ctrlcmd = {
      Ctrl: D.mac ? km.WinCtrl : km.CtrlCmd,
      Cmd: D.mac ? km.CtrlCmd : km.WinCtrl,
      Option: km.Alt,
      Win: km.WinCtrl,
      Meta: km.CtrlCmd,
    };
    const stlkbs = [];
    const fxkbs = [];
    function monacoKeyBinding(ks) {
      return ks.replace(/\+(.)/g, '\n$1').split('\n').reduce((a, ko) => {
        const k = D.keyMap.labels[ko] || ko;
        return a | (ctrlcmd[k] || km[k] || kc[k]); // eslint-disable-line no-bitwise
      }, 0);
    }
    function addCmd(map) {
      Object.keys(map).forEach((ks) => {
        const nkc = monacoKeyBinding(ks);
        const cmd = map[ks];
        let cond;
        if (!nkc || cmd === 'BQC') return;
        if (cmd === 'STL') { stlkbs.push(nkc); return; }
        if (cmd === 'FX') { fxkbs.push(nkc); return; }
        if (cmd === 'ER') {
          cond = 'tracer && !editorHasMultipleSelections && !findInputFocussed && !inSnippetMode';
        } else if (cmd === 'TC' || cmd === 'IT') {
          cond = 'tracer';
        } else if (cmd === 'LL' || cmd === 'RL') {
          cond = '!suggestWidgetVisible && !findInputFocussed';
        } else if (['SA', 'UND', 'RDO'].includes(cmd)) {
          cond = '!inQuickInput';
        } else if (nkc === kc.Escape) cond = '!suggestWidgetVisible && !editorHasMultipleSelections && !findWidgetVisible && !inSnippetMode';
        if (D.mac && D.focusedShortcutCommands.includes(cmd)) {
          cond = 'editorTextFocus';
          addCommand(nkc, () => D.runFocusedCommand(cmd), cond);
        } else addCommand(nkc, () => D.commands[cmd](me), cond);
      });
    }
    addCmd(D.keyMap.dyalogDefault);
    addCmd(D.keyMap.dyalog);
    addCommand(
      kc.Tab,
      () => ed.indentOrComplete(me),
      '!suggestWidgetVisible && !editorHasMultipleSelections && !findWidgetVisible && !inSnippetMode && !editorTabMovesFocus',
    );
    addCommand(
      kc.RightArrow,
      () => me.trigger('editor', 'acceptSelectedSuggestion'),
      'suggestWidgetVisible',
    );
    addCommand(kc.DownArrow, () => ed.DC(me), '!suggestWidgetVisible && !findInputFocussed');
    addCommand(kc.UpArrow, () => ed.UC(me), '!suggestWidgetVisible && !findInputFocussed');
    addCommand(kc.RightArrow, () => ed.RC(me), '!suggestWidgetVisible && !findInputFocussed');

    const skipAction = me.addAction({
      id: 'dyalog-skip-to-line',
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 0,
      precondition: 'tracer && !session',
      keybindings: stlkbs,
      label: 'Skip to line',
      run: (e) => ed.STL(e),
    });
    const fixAction = me.addAction({
      id: 'dyalog-fix',
      contextMenuGroupId: 'modification',
      contextMenuOrder: 0,
      precondition: D.mac ? '!tracer && !session && !editorReadonly && editorTextFocus' : '!tracer && !session',
      keybindings: fxkbs,
      label: 'Fix',
      run: (e) => { if (D.mac) D.runFocusedCommand('FX'); else ed.FX(e); },
    });
    ed.keybindingDisposables.push(skipAction, fixAction);
  };
  D.remDefaultMap = () => {
    if (D.defaultMapRemoved) return;
    D.defaultMapRemoved = monaco.editor.addKeybindingRules([
      { command: '-editor.action.insertCursorAtEndOfEachLineSelected', keybinding: 0 },
      { command: '-editor.action.blockComment', keybinding: 0 },
      { command: '-editor.action.formatDocument', keybinding: 0 },
      { command: '-editor.action.gotoLine', keybinding: 0 },
      ...(D.mac ? ['actions.find', 'editor.action.startFindReplaceAction',
        'editor.action.commentLine', 'editor.action.quickCommand']
        .map((command) => ({ command: `-${command}`, keybinding: 0 })) : []),
    ]);
  };
  const l = {
    Unknown: 'unknown',
    Backspace: 'Backspace',
    Tab: 'Tab',
    Enter: 'Enter',
    Shift: 'Shift',
    Ctrl: 'Ctrl',
    Alt: 'Alt',
    PauseBreak: 'PauseBreak',
    CapsLock: 'CapsLock',
    Escape: 'Escape',
    Space: 'Space',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    End: 'End',
    Home: 'Home',
    LeftArrow: 'Left',
    UpArrow: 'Up',
    RightArrow: 'Right',
    DownArrow: 'Down',
    Insert: 'Insert',
    Delete: 'Delete',
    Digit0: '0',
    Digit1: '1',
    Digit2: '2',
    Digit3: '3',
    Digit4: '4',
    Digit5: '5',
    Digit6: '6',
    Digit7: '7',
    Digit8: '8',
    Digit9: '9',
    KeyA: 'A',
    KeyB: 'B',
    KeyC: 'C',
    KeyD: 'D',
    KeyE: 'E',
    KeyF: 'F',
    KeyG: 'G',
    KeyH: 'H',
    KeyI: 'I',
    KeyJ: 'J',
    KeyK: 'K',
    KeyL: 'L',
    KeyM: 'M',
    KeyN: 'N',
    KeyO: 'O',
    KeyP: 'P',
    KeyQ: 'Q',
    KeyR: 'R',
    KeyS: 'S',
    KeyT: 'T',
    KeyU: 'U',
    KeyV: 'V',
    KeyW: 'W',
    KeyX: 'X',
    KeyY: 'Y',
    KeyZ: 'Z',
    Meta: 'Meta',
    ContextMenu: 'ContextMenu',
    F1: 'F1',
    F2: 'F2',
    F3: 'F3',
    F4: 'F4',
    F5: 'F5',
    F6: 'F6',
    F7: 'F7',
    F8: 'F8',
    F9: 'F9',
    F10: 'F10',
    F11: 'F11',
    F12: 'F12',
    F13: 'F13',
    F14: 'F14',
    F15: 'F15',
    F16: 'F16',
    F17: 'F17',
    F18: 'F18',
    F19: 'F19',
    NumLock: 'NumLock',
    ScrollLock: 'ScrollLock',
    Semicolon: ';',
    Equal: '=',
    Comma: ',',
    Minus: '-',
    Period: '.',
    Slash: '/',
    Backquote: '`',
    BracketLeft: '[',
    Backslash: '\\',
    BracketRight: ']',
    Quote: '\'',
    OEM_8: 'OEM_8',
    IntlBackslash: 'OEM_102',
    Numpad0: 'NumPad0',
    Numpad1: 'NumPad1',
    Numpad2: 'NumPad2',
    Numpad3: 'NumPad3',
    Numpad4: 'NumPad4',
    Numpad5: 'NumPad5',
    Numpad6: 'NumPad6',
    Numpad7: 'NumPad7',
    Numpad8: 'NumPad8',
    Numpad9: 'NumPad9',
    NumpadMultiply: 'NumPad_Multiply',
    NumpadAdd: 'NumPad_Add',
    NUMPAD_SEPARATOR: 'NumPad_Separator',
    NumpadSubtract: 'NumPad_Subtract',
    NumpadDecimal: 'NumPad_Decimal',
    NumpadDivide: 'NumPad_Divide',
    KEY_IN_COMPOSITION: 'KEY_IN_COMPOSITION',
    ABNT_C1: 'ABNT_C1',
    ABNT_C2: 'ABNT_C2',
    AudioVolumeMute: 'AudioVolumeMute',
    AudioVolumeUp: 'AudioVolumeUp',
    AudioVolumeDown: 'AudioVolumeDown',
    BrowserSearch: 'BrowserSearch',
    BrowserHome: 'BrowserHome',
    BrowserBack: 'BrowserBack',
    BrowserForward: 'BrowserForward',
    MediaTrackNext: 'MediaTrackNext',
    MediaTrackPrevious: 'MediaTrackPrevious',
    MediaStop: 'MediaStop',
    MediaPlayPause: 'MediaPlayPause',
    LaunchMediaPlayer: 'LaunchMediaPlayer',
    LaunchMail: 'LaunchMail',
    LaunchApp2: 'LaunchApp2',
    MAX_VALUE: 'MAX_VALUE',
  };
  Object.keys(l).forEach((k) => { l[l[k]] = k; });
  l['§'] = 'Backquote'; // ISO Mac layouts: the key left of 1 reports the Backquote key code but types §
  D.keyMap.labels = l;
  // The keystroke of a DOM event, named as in Preferences > Shortcuts, or undefined for a key that
  // has no name there. As in Monaco, a letter or digit is the one that the keyboard layout gives.
  D.strokeOf = (e) => {
    const char = /^[A-Z0-9]$/.test(String.fromCharCode(e.keyCode)) && String.fromCharCode(e.keyCode);
    const name = char ? `${/\d/.test(char) ? 'Digit' : 'Key'}${char}` : e.code.replace(/^Arrow(.*)/, '$1Arrow');
    const alt = D.mac ? 'Option' : 'Alt';
    const other = D.win ? 'Win' : 'Meta';
    return l[name] && D.canonicalShortcut([
      e.ctrlKey && 'Ctrl', e.shiftKey && 'Shift', e.altKey && alt,
      e.metaKey && (D.mac ? 'Cmd' : other), l[name],
    ].filter(Boolean).join('+'));
  };
}

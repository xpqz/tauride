# Dyalog Jupyter Notebooks Spike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Open a Dyalog-kernel `.ipynb` in a Tauride pane and run its cells in the connected session, with per-cell output.

**Architecture:** `src/nb_core.js` holds the DOM-free parts (parsing, cell adaptation, the run state machine) and loads both as a webview script (`D.nbCore`) and a node module, like `src/agent_core.js`. `src/nb.js` is the GoldenLayout `nb` component and the `ONB` command. `src/ide.js` feeds every received RIDE message to the open notebooks after its own handler has run.

**Tech Stack:** plain browser JS (no bundler), GoldenLayout, Monaco, `marked`, `dompurify`, `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-30-jupyter-notebooks-design.md` (issue #172).

**Branches:** epic #173 integrates on `173-dyalog-jupyter-notebook-spike` (worktree `../tauride-173`). Each task gets a branch `<sub-issue id>-<slug>` off it, merged back with `git merge --no-ff` once reviewed, then deleted.

## Global Constraints

- Shared frontend: everything works in Tauride and browser-only Ride; native file access only under `window.__RIDE__`.
- `package-lock.json` changes with `package.json`; `npm ci` must be clean.
- After frontend edits run `npm run stage`; verify in the running app (`RIDE_SPAWN=/usr/local/bin/dyalog npm start`), screenshots with `screencapture -l <window id>`.
- Quit the app with Cmd-Q, never `pkill`.
- No behaviour change to session, editors or agent when no notebook is open.
- Notebook HTML and `ShowHTML` content never gets script access to Ride's page.
- No saving to disk; no maths rendering; no separate interpreter.
- Code comments state invariants, not history (CLAUDE.md "Writing").
- Commit messages: imperative summary plus a body that says why; no attribution lines.

## Review Focus

1. A cell run while the person is typing a multi-line block in the session (prompt 3) or has queued lines: the Run buttons must be disabled, not interleave input. Test in Task 5 (`canRun`).
2. An error inside a function while the person already has a suspended stack: only the cell's suspension is cut back, once. Test in Task 3 (`cuts back once per tracer`).
3. A cell whose last line leaves the interpreter at prompt 3 (unterminated dfn or `:Namespace`): the cell ends with an error and the session leaves multi-line input, rather than hanging. Test in Task 3 (`incomplete block`).
4. The session disconnects or the person closes the notebook tab mid-run: the runner stops and nothing is sent afterwards. Test in Task 3 (`abort`).
5. A notebook whose Markdown or stored HTML contains `<script>`, `onerror=` or `javascript:` links: rendered inert. Test in Task 4 (manual check with `tests-node/fixtures/nb/hostile.ipynb`).

---

### Task 1 (#174): Parse and recognise notebooks

**Files:**
- Create: `src/nb_core.js`
- Create: `tests-node/nb_core.js`
- Create: `tests-node/fixtures/nb/minimal.ipynb` (a 3-cell `dyalog_apl` notebook: markdown, code with a stored `text/html` result, code with a `stream`/`stderr` output)

**Interfaces:**
- Produces: `nbCore.parseNotebook(text: string) -> { runnable: boolean, kernel: string, cells: Cell[] }`, where `Cell = { type: 'markdown'|'code'|'raw', source: string, outputs: Output[] }` and `Output = { kind: 'text'|'error'|'html'|'png', value: string }`. Throws `Error` whose message starts `not a notebook:` for invalid JSON, missing `cells`, or `nbformat < 4`.
- Module shell: same UMD shape as `agent_core.js` (`(function nbCoreModule(root){ … })(this)`, `module.exports` in node, `D.nbCore` in the webview).

- [ ] **Step 1: Write the failing tests** in `tests-node/nb_core.js`:

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const nb = require('../src/nb_core');
const fixture = (f) => fs.readFileSync(path.join(__dirname, 'fixtures/nb', f), 'utf8');
const doc = (meta, cells = []) => JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: meta, cells });

test('dyalog kernels are runnable', () => {
  assert.equal(nb.parseNotebook(doc({ kernelspec: { name: 'dyalog_apl' } })).runnable, true);
  assert.equal(nb.parseNotebook(doc({ kernelspec: { name: 'dyalog-kernel' } })).runnable, true);
  assert.equal(nb.parseNotebook(doc({ language_info: { name: 'APL' } })).runnable, true);
  const py = nb.parseNotebook(doc({ kernelspec: { name: 'python3' }, language_info: { name: 'python' } }));
  assert.equal(py.runnable, false);
  assert.equal(py.kernel, 'python3');
});
test('rejects non-notebooks', () => {
  assert.throws(() => nb.parseNotebook('{'), /^Error: not a notebook:/);
  assert.throws(() => nb.parseNotebook(JSON.stringify({ nbformat: 3, cells: [] })), /not a notebook:/);
  assert.throws(() => nb.parseNotebook(JSON.stringify({ nbformat: 4 })), /not a notebook:/);
});
test('joins sources and maps outputs', () => {
  const { cells } = nb.parseNotebook(fixture('minimal.ipynb'));
  assert.deepEqual(cells.map((c) => c.type), ['markdown', 'code', 'code']);
  assert.equal(cells[1].outputs[0].kind, 'html');
  assert.equal(cells[2].outputs[0].kind, 'error');
});
```

Output mapping: `stream` → `text` (`name: 'stderr'` → `error`); `error` output → `error` (traceback joined); `execute_result`/`display_data` → first of `text/html` (`html`), `image/png` (`png`, base64 value), `text/plain` (`text`). `source` arrays are joined with `''`.

- [ ] **Step 2: Run** `node --test tests-node/nb_core.js` — FAIL (`Cannot find module '../src/nb_core'`).
- [ ] **Step 3: Implement `parseNotebook`** in `src/nb_core.js`. Runnable when `/dyalog/i.test(kernelspec.name)` or `language_info.name.toLowerCase() === 'apl'`.
- [ ] **Step 4: Run** `node --test tests-node/nb_core.js` — PASS; `npm run test:unit` — PASS.
- [ ] **Step 5: Commit** (`Parse Jupyter notebooks for the notebook pane`).

### Task 2 (#175): Adapt cells as the Dyalog kernel does

**Files:**
- Modify: `src/nb_core.js`
- Modify: `tests-node/nb_core.js`

**Interfaces:**
- Produces: `nbCore.adaptCell(source: string) -> string[]` — the lines to send, without session indent, blank lines dropped.
- Produces: `nbCore.destructiveCommand(lines: string[]) -> string|null` — the first of `)clear`, `)load`, `)xload`, `)off`, `⎕OFF` found (as written in the line, e.g. `')clear'`), else `null`.

- [ ] **Step 1: Write the failing tests:**

```js
test('drops %suspend and ]dinput', () => {
  assert.deepEqual(nb.adaptCell('%suspend on\n]dinput\nf←{\n⍵+1\n}\n\nf 2'), ['f←{', '⍵+1', '}', 'f 2']);
});
test('∇ blocks become one ⎕FX line', () => {
  assert.deepEqual(nb.adaptCell("1+1\n∇r←f x\nr←'it''s',x\n∇\nf 2"),
    ['1+1', "{0≠10|⎕DR ⍵:'DEFN ERROR'}⎕FX 'r←f x' 'r←''it''''s'',x'", 'f 2']);
  assert.deepEqual(nb.adaptCell('∇f\n∇'), ["{0≠10|⎕DR ⍵:'DEFN ERROR'}⎕FX ,⊂'f'"]);
});
test('an unterminated ∇ block is sent as typed', () => {
  assert.deepEqual(nb.adaptCell('∇f\n1'), ['∇f', '1']);
});
test('finds commands that replace the workspace', () => {
  assert.equal(nb.destructiveCommand(['  )clear   ⍝ clean', '1']), ')clear');
  assert.equal(nb.destructiveCommand([')XLOAD dfns']), ')XLOAD');
  assert.equal(nb.destructiveCommand(['x←1 ⋄ ⎕OFF']), '⎕OFF');
  assert.equal(nb.destructiveCommand([')copy dfns', "'⎕OFF'"]), null);
});
```

A `∇` block opens on a line whose trimmed text starts with `∇` and closes on a line whose trimmed text is `∇`; the header is the opening line without `∇`. `⎕OFF` inside a quoted string does not count (strip `'…'` before matching).

- [ ] **Step 2: Run** `node --test tests-node/nb_core.js` — the new tests FAIL.
- [ ] **Step 3: Check the ⎕FX wrapper** with the apl-eval skill: `{0≠10|⎕DR ⍵:'DEFN ERROR'}⎕FX 'r←f x' 'r←x+1'` prints nothing; `{0≠10|⎕DR ⍵:'DEFN ERROR'}⎕FX 'r←f x' 'r←('` prints `DEFN ERROR`. If either differs, fix the wrapper here and in the test.
- [ ] **Step 4: Implement** `adaptCell` and `destructiveCommand`.
- [ ] **Step 5: Run** `npm run test:unit` — PASS.
- [ ] **Step 6: Commit** (`Adapt notebook cells to the Dyalog kernel's conventions`).

### Task 3 (#176): The run state machine

**Files:**
- Modify: `src/nb_core.js`
- Modify: `tests-node/nb_core.js`

**Interfaces:**
- Produces: `nbCore.createRunner(io) -> Runner`, with `io = { exec(line: string), send(cmd: string, args: object) }`.
- `Runner.run(lines: string[], h)` with handlers `h = { output(o: Output), waiting(prompt: 2|4), done({ error: boolean, interrupted: boolean }) }`. Throws if already running.
- `Runner.recv(name: string, args: object)` — every RIDE message, after `ide.js` has handled it.
- `Runner.interrupt()` — first call `send('WeakInterrupt', {})`, second `send('StrongInterrupt', {})`; ends the run after the current line, `done` gets `interrupted: true`.
- `Runner.abort()` — ends the run at once with no further sends and no `done` call.
- `Runner.busy() -> boolean`.

Algorithm (one line in flight at a time):

1. `run` sends `lines[0]` via `io.exec`.
2. `EchoInput`, and `AppendSessionOutput` of `type` 11 or 14, are echoes, not output. `AppendSessionOutput` of `type` 1 whose text is only blanks is the multi-line continuation prompt, not output. Any other `AppendSessionOutput` text is appended to the current line's buffer as received.
3. `HadError` marks the current line as errored.
4. `OpenWindow` with `debugger` truthy while a line is in flight marks a cut-back due for that line (once, however many tracers open). The `→` is not sent at once: `ide.exec` ignores input while the prompt is 0.
5. `ShowHTML`: `h.output({ kind: 'html', value: args.html })`.
6. `SetPromptType`: `0` ignored; `2`/`4` → `h.waiting(type)`; `3` → send the next line, or if none remain, `io.send('ExitMultilineInput', {})`, mark errored and buffer `INPUT INTERRUPT: incomplete code block`; `1` → if a cut-back is due and not yet sent, `io.exec('→')` and keep the line open; output from then until the next type-1 prompt is not part of the cell, and that prompt finishes the line. Otherwise the prompt finishes the line.
7. Finishing a line flushes its buffer as one output (`kind: 'error'` if errored, else `'text'`; the chunks concatenated with one trailing `\n` removed; skipped when empty), then sends the next line, or calls `done`. An error does not stop the remaining lines. `done.error` is true when any line errored.
8. An interrupt that suspends a function arrives as `HadError` (1002) and a tracer, so step 4 cuts it back before `done`; after an interrupt no further cell lines are sent.

- [ ] **Step 1: Write the failing tests.** A helper drives a runner with a fake `io` recording `exec`/`send` calls and a handler recording events:

```js
const drive = () => {
  const io = { calls: [], exec(l) { io.calls.push(['exec', l]); }, send(c, a) { io.calls.push(['send', c, a]); } };
  const ev = [];
  const r = nb.createRunner(io);
  const h = { output: (o) => ev.push(o), waiting: (p) => ev.push({ waiting: p }), done: (d) => ev.push({ done: d }) };
  return { io, ev, r, h };
};
const prompt = (r, type) => r.recv('SetPromptType', { type });
const out = (r, result, type = 1) => r.recv('AppendSessionOutput', { result, type });

test('runs lines in order and collects each line\'s output', () => {
  const { io, ev, r, h } = drive();
  r.run(['1+1', '2+2'], h);
  assert.deepEqual(io.calls, [['exec', '1+1']]);
  r.recv('EchoInput', { input: '      1+1\n' }); prompt(r, 0); out(r, '2\n'); prompt(r, 1);
  assert.deepEqual(io.calls.at(-1), ['exec', '2+2']);
  out(r, '4\n'); prompt(r, 1);
  assert.deepEqual(ev, [{ kind: 'text', value: '2' }, { kind: 'text', value: '4' }, { done: { error: false, interrupted: false } }]);
});
test('continues after an error and cuts back once per tracer', () => {
  const { io, ev, r, h } = drive();
  r.run(['f 0', '3'], h);
  out(r, 'DOMAIN ERROR\n'); r.recv('HadError', { error: 11 });
  r.recv('OpenWindow', { debugger: 1, token: 5 });
  r.recv('OpenWindow', { debugger: 1, token: 6 });
  assert.equal(io.calls.length, 1); // nothing is sent at prompt 0
  prompt(r, 1); // the error's own prompt
  assert.deepEqual(io.calls.filter((c) => c[1] === '→').length, 1);
  assert.deepEqual(io.calls.at(-1), ['exec', '→']);
  r.recv('EchoInput', { input: '      →\n' }); prompt(r, 0); out(r, 'cut-back noise\n'); prompt(r, 1);
  assert.deepEqual(io.calls.at(-1), ['exec', '3']);
  out(r, '3\n'); prompt(r, 1);
  assert.deepEqual(ev[0], { kind: 'error', value: 'DOMAIN ERROR' });
  assert.deepEqual(ev.at(-1), { done: { error: true, interrupted: false } });
});
test('incomplete block', () => {
  const { io, ev, r, h } = drive();
  r.run(['f←{'], h); prompt(r, 3);
  assert.deepEqual(io.calls.at(-1), ['send', 'ExitMultilineInput', {}]);
  prompt(r, 1);
  assert.match(ev[0].value, /incomplete code block/);
});
test('continuation lines at prompt 3', () => {
  const { io, r, h } = drive();
  r.run(['f←{', '⍵', '}'], h); prompt(r, 3);
  assert.deepEqual(io.calls.at(-1), ['exec', '⍵']);
});
test('waiting for ⍞ input', () => {
  const { ev, r, h } = drive();
  r.run(['⍞'], h); prompt(r, 4);
  assert.deepEqual(ev, [{ waiting: 4 }]);
});
test('ShowHTML goes to the cell', () => {
  const { ev, r, h } = drive();
  r.run(['x'], h); r.recv('ShowHTML', { title: 't', html: '<b>x</b>' });
  assert.deepEqual(ev[0], { kind: 'html', value: '<b>x</b>' });
});
test('interrupt: weak then strong, stops after the current line', () => {
  const { io, ev, r, h } = drive();
  r.run(['⎕DL 9', '1'], h); r.interrupt(); r.interrupt();
  assert.deepEqual(io.calls.slice(1), [['send', 'WeakInterrupt', {}], ['send', 'StrongInterrupt', {}]]);
  prompt(r, 1);
  assert.equal(io.calls.length, 3);
  assert.deepEqual(ev.at(-1), { done: { error: false, interrupted: true } });
});
test('abort', () => {
  const { io, ev, r, h } = drive();
  r.run(['1', '2'], h); r.abort(); prompt(r, 1);
  assert.equal(io.calls.length, 1); assert.deepEqual(ev, []); assert.equal(r.busy(), false);
});
test('ignores traffic when idle', () => {
  const { io, r } = drive(); prompt(r, 1); r.recv('OpenWindow', { debugger: 1 });
  assert.deepEqual(io.calls, []);
});
```

Also add a replay test driven by `tests-node/fixtures/nb/ride-traffic.json` (already committed): traffic recorded from Tauride against Dyalog 21.0, with the runner's expected sends interleaved. Its `_about` field defines the step format. For each case: `run(case.lines, h)`, then walk `script` in order — deliver each `recv` step to `runner.recv`, call `runner.interrupt()` on an `interrupt` step, and on an `expect` step assert that the runner's next unconsumed `io` call is exactly that `exec` text or `send` name; at the end assert no unconsumed calls remain and that the handler events equal `case.events` exactly. The hand-written tests above that disagree with the fixture's output format (for example `'2'` without its newline) follow the fixture.

- [ ] **Step 2: Run** `node --test tests-node/nb_core.js` — new tests FAIL.
- [ ] **Step 3: Implement `createRunner`.**
- [ ] **Step 4: Run** `npm run test:unit` — PASS.
- [ ] **Step 5: Commit** (`Run notebook cells line by line against the session`).

### Task 4 (#177): Notebook pane, rendering and opening

**Files:**
- Create: `src/nb.js`
- Create: `style/less/layout/notebook.less` and `style/less/colour/notebook.less` (picked up by the globs in `style/layout.less` and the theme files; colours use the theme variables in `style/less/themes/`)
- Create: `tests-node/fixtures/nb/hostile.ipynb` (Markdown with `<script>alert(1)</script>`, `<img src=x onerror=alert(1)>`, `[x](javascript:alert(1))`; a stored `text/html` output with the same)
- Modify: `package.json`, `package-lock.json` (add `marked`, `dompurify`)
- Modify: `index.html` (script tags for `marked`, `dompurify`, `src/nb_core.js`, `src/nb.js` after `src/agent.js`)
- Modify: `tauri/stage.js` (`entries`: the two packages' browser builds)
- Modify: `mk` (the `include` regex: `node_modules/(jquery|toastr|marked|dompurify)`)
- Modify: `src/ide.js` (register the `nb` component)
- Modify: `src/cmds.js` (`['ONB','Open Notebook…',[]]`), `src/km.js` (`ONB` handler), `src/prf.js` (menu: `&Open Notebook...  =ONB` under `&File` after `&Open...`; `Open Notebook...  =ONB {browser}` under `&Action`)

**Interfaces:**
- Consumes: `D.nbCore.parseNotebook` (Task 1).
- Produces in `src/nb_core.js` (unit-tested first, RED then GREEN, in `tests-node/nb_core.js`):
  - `splitMyst(md: string) -> Array<{ kind: 'md', text: string } | { kind: 'admonition', type: 'note'|'tip'|'warning', text: string }>` — splits out ```` ```{note} ```` / `{tip}` / `{warning}` fences (the fence line may carry a title after the brace, which is dropped); other ```` ```{…} ```` fences stay inside `md` text. Tests: a note between two paragraphs gives three parts in order; an unterminated fence stays `md`; ```` ```{code-cell} ```` stays `md`.
  - `resolveImageSrc(src: string, dir: string|null, fileBase: string|null) -> string|null` — `null` (leave as is) for absolute URLs, `data:` and `//` sources, or when `dir`/`fileBase` is null; otherwise `fileBase + encodeURI(normalised absolute path)`. Tests: `('img/a b.png', '/n/c', 'ridefile://localhost')` → `'ridefile://localhost/n/c/img/a%20b.png'`; `('../x.png', '/n/c', …)` → `…/n/x.png`; `('https://e/x.png', …)` → `null`; `('a.png', null, null)` → `null`.
- Produces: `D.nb.open(text: string, name: string, dir: string|null)` adds a tab titled `name`; `D.nb.notebooks` is the set of open `Notebook` objects. Each `Notebook` has `cells` (parsed), `el` (root DOM), `cellEls[i]`, `outputEl(i)`, `setOutputs(i, Output[])`, `editors[i]` (Monaco for code cells), `close()`.

- [ ] **Step 1: Add dependencies:** `npm install marked dompurify`, then `rm -rf node_modules && npm ci` — clean. Note the browser build files (`marked/lib/marked.umd.js`, `dompurify/dist/purify.min.js`; confirm the paths in the installed packages) and use them in `index.html` and `tauri/stage.js`.
- [ ] **Step 2: Implement `src/nb.js`:**
  - `ONB` (in `km.js`, calling `D.nb.pick()`): desktop (`window.__RIDE__`) uses `D.el.dialog.showOpenDialog(D.wm.main().native, { title: 'Open Notebook', filters: [{ name: 'Jupyter Notebook', extensions: ['ipynb'] }], properties: ['openFile'] })` and reads with `nodeRequire('fs').readFileSync(p, 'utf8')`; browser uses an `<input type=file accept=.ipynb>` and `File.text()`. Parse errors go to `$.err(message, 'Open Notebook')`.
  - The component is added to the layout as a new stack item next to the session the way `ide.js` adds editors (`gl.root.contentItems[0]` → `addChild({ type: 'component', componentName: 'nb', componentState: { id }, title: name })`).
  - Markdown: for each part of `splitMyst(src)`, `DOMPurify.sanitize(marked.parse(text))`; admonitions are wrapped in `<div class="nb_admonition nb_<type>">`. After sanitising (DOMPurify strips unknown schemes such as `ridefile:`), set each `img` `src` from `resolveImageSrc(src, dir, fileBase)`, where `fileBase` is `'ridefile://localhost'` (`'http://ridefile.localhost'` on Windows), as `src/wm.js` builds it, and `null` in the browser. Links open externally (`D.openExternal` if present, else `target=_blank rel=noopener`).
  - Code cells: one Monaco editor each, `language: 'apl'`, Ride's current theme and font, `automaticLayout`, height set from `getContentHeight()` on `onDidContentSizeChange`, no minimap, no scrollbars.
  - Outputs: `text` in `<pre class="nb_out">`; `error` in `<pre class="nb_out nb_err">` using the session error colour; `html` via `DOMPurify.sanitize(value)` inline; `png` as `<img src="data:image/png;base64,…">`.
  - Non-runnable notebooks show a one-line notice: `This notebook is for the <kernel> kernel; it can be read but not run.`
- [ ] **Step 3: Stage and run:** `npm run stage && RIDE_SPAWN=/usr/local/bin/dyalog npm start`. Open `~/work/notebooks/learnapl/contents/intro.ipynb`, `ride.ipynb`, `iteration.ipynb` and `tests-node/fixtures/nb/hostile.ipynb`. Expected: Markdown, images and note boxes render; stored outputs show; `$…$` shows as text; the hostile notebook triggers no alert and its link does nothing; the session and editors behave as before. Screenshot each with `screencapture -l`.
- [ ] **Step 4: Browser check:** `npm run build:zf`, serve as `docs/ride_in_the_browser.md` describes, open `intro.ipynb` from Action → Open Notebook. Expected: same rendering, images may be missing.
- [ ] **Step 5: Run** `npm run test:unit` — PASS.
- [ ] **Step 6: Commit** (`Open Dyalog Jupyter notebooks in a pane`).

### Task 5 (#178): Running cells from the pane

**Files:**
- Modify: `src/nb.js`
- Modify: `src/ide.js` (`rd()`: after each message is handled, `D.nb && D.nb.recv(name, args)`; for a batched run of `AppendSessionOutput`, once per message in the batch)
- Modify: `src/ide.js` (`ShowHTML` handler: returns early when `D.nb && D.nb.claimsHTML()`)
- Modify: `src/nb_core.js`, `tests-node/nb_core.js` (`canRun`)

**Interfaces:**
- Consumes: `adaptCell`, `destructiveCommand` (Task 2); `createRunner` (Task 3); `Notebook` (Task 4).
- Produces: `nbCore.runCells(indices: number[], step: (i: number, done: (r: { interrupted: boolean }) => void) => void) -> { cancel(): void }` — calls `step` for each index in order, the next only after `done`; stops after a `done` with `interrupted: true` or after `cancel()`. Unit tests first: order `[2,3,5]`; stop on interrupted; `cancel()` mid-sequence prevents further steps; a `done` called twice is ignored.
- Produces: `nbCore.canRun({ connected, promptType, pending }) -> string|null` — `null` when runnable, else the reason: `'not connected'`, `'the interpreter is busy'` (prompt 0), `'the session is waiting for input'` (2 or 4), `'the session has unfinished multi-line input'` (3), `'the session has queued input'` (`pending.length > 0`).
- `D.nb.recv(name, args)` forwards to the one shared runner; `D.nb.claimsHTML()` is `runner.busy()`.

- [ ] **Step 1: Write the failing test:**

```js
test('canRun', () => {
  const s = { connected: 1, promptType: 1, pending: [] };
  assert.equal(nb.canRun(s), null);
  assert.equal(nb.canRun({ ...s, connected: 0 }), 'not connected');
  assert.equal(nb.canRun({ ...s, promptType: 3 }), 'the session has unfinished multi-line input');
  assert.equal(nb.canRun({ ...s, pending: ['x'] }), 'the session has queued input');
});
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement `canRun`.** **Step 4: Run** — PASS.
- [ ] **Step 5: Wire the pane:**
  - One runner for all notebooks, `io.exec = (l) => D.ide.exec([\`      ${l}\`], 0)`, `io.send = D.send`. While it is busy, every notebook's run controls are disabled.
  - Toolbar per notebook: Run cell, Run all, Interrupt. Shift+Enter in a code cell's editor runs that cell (Monaco `addCommand`). Run controls are disabled, with `canRun`'s reason as the tooltip, on every `SetPromptType` and connection change; the notebook is read-only when not runnable.
  - Running a cell: clear its outputs, mark it running, `adaptCell`; if `destructiveCommand` finds one, `$.confirm(\`This cell runs ${cmd}, which replaces or ends the workspace. Run it?\`, 'Run Notebook Cell', …)`; declining skips the cell with the output `{ kind: 'text', value: \`Skipped: not running ${cmd}.\` }`. `waiting` shows `Waiting for input in the session.` under the cell until the next output or `done`.
  - Run all: `runCells` over the code cells; a declined confirmation calls `done({ interrupted: false })` so the sequence continues; closing the tab calls `cancel()`.
  - Closing the tab or `D.ide` disconnecting calls `runner.abort()` if that notebook owns the run.
- [ ] **Step 6: Stage and verify in the app** with `RIDE_SPAWN=/usr/local/bin/dyalog npm start`:
  - `intro.ipynb` Run all: outputs match the stored ones in substance; `∇` definitions work and re-running works.
  - `errors.ipynb`: errors show in error colour, no tracer stays open, `)SI` in the session is empty afterwards. Then suspend a function in the session yourself, run an erroring cell, check `)SI` still shows only your suspension.
  - `iteration.ipynb`: the `⍞` cell shows the waiting notice; answering in the session completes it.
  - `testing.ipynb`: the `:Namespace` cell defines `unittest`.
  - `next.ipynb`: `]dinput` cells define their functions.
  - A cell typed as `)clear` (edit a code cell): confirmation appears; declining skips.
  - Interrupt during `⎕DL 10`.
  - `tacit.ipynb` Run all: note the elapsed time.
  - Run controls are disabled while you are mid-way through a multi-line dfn in the session.
- [ ] **Step 7: Run** `npm run test:unit` — PASS.
- [ ] **Step 8: Commit** (`Run notebook cells in the connected session`).

### Task 6 (#179): Corpus check and write-up

**Files:**
- Create: `docs/superpowers/specs/2026-11-30-jupyter-notebooks-findings.md`

- [ ] **Step 1:** Run all on every Learn APL notebook in `~/work/notebooks/learnapl/contents/` and on a sample of [dyalog-jupyter-notebooks](https://github.com/Dyalog/dyalog-jupyter-notebooks) including `Plotting with SharpPlot.ipynb` (the `)clear` and `]plot` cases). Record per notebook: ran cleanly / differs from stored output / failed, with the reason.
- [ ] **Step 2:** Find the oldest interpreter on hand where multi-line cells work, and record it.
- [ ] **Step 3:** Write the findings file answering the seven questions of #172, the per-notebook table, the agent-transcript `origin: human` note, and a recommendation.
- [ ] **Step 4: Commit** (`Record findings from the notebook spike`).
- [ ] **Step 5:** Show the findings to Stefan and ask before posting them as a comment on #172.

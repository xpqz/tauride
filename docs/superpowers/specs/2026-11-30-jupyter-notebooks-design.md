# Dyalog Jupyter notebooks in Tauride: spike design

Issue: #172; epic #173. Integration branch: `173-dyalog-jupyter-notebook-spike`.

## Intent

Open a Jupyter notebook (`.ipynb`) written for Dyalog's Jupyter kernel, show its
Markdown and code cells, and run code cells in the interpreter Tauride is
already connected to, with each cell's output shown under the cell. TryAPL's
interactive lessons are the reference experience. Tauride already has a RIDE
session, so it needs neither Python, Jupyter nor the kernel.

This is exploratory. The result is a working spike and a write-up answering the
questions in #172, from which we decide whether and how to build it properly.

## Goals

- Open a `.ipynb` file from the desktop app and from browser-only Ride.
- Render Markdown cells and code cells; show the outputs stored in the file.
- Run one cell, or run all cells from the top, in the current session.
- Show each run's output, errors and `ShowHTML` content under its cell.
- Behave like the Dyalog kernel on the notebooks in
  [Dyalog/dyalog-jupyter-notebooks](https://github.com/Dyalog/dyalog-jupyter-notebooks).

## Non-goals (for the spike)

- Saving: no writing cells or outputs back to the file.
- A separate interpreter per notebook.
- Notebooks for other kernels beyond opening them read-only.
- Maths rendering (MathJax/KaTeX); `$…$` stays as text.
- Acting as a Jupyter kernel or replacing Jupyter.

## Anti-goals

- Anything that changes how the ordinary session, editors or the agent behave
  when no notebook is open.
- Running HTML from a notebook or a `ShowHTML` reply with access to Ride's page
  (the shim, `window.__TAURI__`, `D`).
- Breaking browser-only Ride.

## Constraints

- Shared frontend: `src/*.js` runs in both Tauride and browser-only Ride.
  Native file dialogs are gated on `window.__RIDE__`, as in `src/cn.js`.
- Dependency changes keep `package-lock.json` in step (`npm ci` clean).
- After frontend edits, `npm run stage`; verify in the running app.

## Approaches considered

1. **Notebook view in Tauride, running cells over the existing RIDE session.**
   Chosen. No external dependencies, works in browser-only Ride, reuses the
   session's input handling and the agent's execute correlation.
2. **Embed the real Jupyter kernel or JupyterLab.** Exact Jupyter behaviour, but
   requires Python and Jupyter and sits beside Ride rather than in it. Rejected.
3. **Extract code cells and run them as a script.** Cheap, but output is not tied
   to cells. Rejected except as a quick check that the corpus runs at all.

Interpreter: cells run in the **current session** (decided). The notebook and the
person share one workspace, and cell input and output also appear in the session
transcript.

## Design

### Where the notebook lives

A notebook is a new GoldenLayout component, `nb`, added to the main window's
layout as a stack tab beside the session, the way editor panes are
(`src/ide.js`, `gl.registerComponent`). A pane rather than a Tauri window avoids
cross-window state and works unchanged in browser-only Ride. New file
`src/nb.js` holds the component; `src/nb_core.js` holds the DOM-free parts
(parsing, cell splitting, output correlation) so `npm run test:unit` covers them,
following the `agent_core.js` / `agent.js` split.

### Opening

A new command `ONB` ("Open Notebook…") in `src/cmds.js` and the File menu, no
default shortcut. Desktop: `D.el.dialog.showOpenDialog` filtered to `*.ipynb`,
then read the file through the shim's `fs`. Browser: an `<input type=file>`
as `src/demo.js` does. Several notebooks may be open at once, one tab each.

Once a runnable notebook is mounted, Ride asks "Opening this notebook clears the
workspace. Clear it now?". On yes, and when the session can take input, the
notebook runs `)clear` and, on desktop, `1 ⎕SE.Dyalog.Utils.CD '<notebook
folder>'` (`⎕SE.Dyalog.Utils.CD` ships with 21.0; its left argument 1 skips the
relative-tie check, moot after `)clear`) as a run owned by the notebook, so the
run controls are disabled meanwhile. Both run through silent execute (#185),
`)clear` as a raw line since a system command cannot run inside its wrapper, so
neither the lines nor their output appear in the Session or any cell; with an
interpreter silent execute does not support, they run visibly in the Session. If
the session cannot take input, nothing is sent and the header says "Workspace not
cleared: <reason>."; if a line errors, the header says "Could not prepare the
session: <error>." On no, nothing is sent. Non-runnable notebooks are not asked.
The working directory stays as set when the notebook closes; closing during
silent preparation lets it finish, and closing during a visible one aborts it as
it does a cell run.

### Recognition

Parse as nbformat 4 JSON. The examples use `kernelspec.name` `dyalog-kernel`
(Dyalog's notebooks) and `dyalog_apl` (Learn APL), with `language_info.name`
`APL`. A notebook is runnable when
`metadata.kernelspec.name` matches `/dyalog/i` or `metadata.language_info.name`
is `apl` (case-insensitive). Anything else opens read-only with Run disabled and
a one-line notice. Invalid JSON or nbformat < 4 is an error dialog.

### Rendering

- Markdown: `marked` for rendering and `DOMPurify` for sanitising, both added as
  npm dependencies and staged like the other `lib/` scripts. Relative image
  paths resolve against the notebook's directory on desktop and are left as-is
  in the browser.
- MyST admonition fences (```` ```{note} ````, `{tip}`, `{warning}`), which the
  Learn APL notebooks use, render as boxed callouts; other MyST directives render
  as code blocks.
- Code cells: Monaco editors with Ride's APL language and theme, sized to their
  content, editable in memory (edits are lost on close). The cell's existing
  outputs from the file are shown until it is run.
- Output: `text/plain` and `stream` text in a `<pre>` with the session font;
  `text/html` (which is what every stored result in the corpus is: the kernel's
  text wrappers and `]plot` SVG) sanitised with DOMPurify and inserted inline;
  `image/png` as an `<img>` data URL; `stderr` and errors in the session's
  error colour. Inline sanitised HTML is my call over per-result iframes, which
  would need a height fix for up to 73 results in one notebook.

### Running a cell

Toolbar: Run cell (Shift+Enter in a cell), Run all, Interrupt. A cell runs only
when the session is connected, at prompt type 1 and with no queued session
input (`ide.pending` empty); otherwise the button is disabled with the reason
in its tooltip. Running another cell while one runs is refused. Run all runs
cells in order and does not stop at errors, as Jupyter's does with the Dyalog
kernel.

`nb_core.js` has its own output correlation, fed from the `D.recv` traffic. The
agent's cannot be reused: it records nothing while the agent is off, its control
slot is private to the agent core, and browser-only Ride has no agent. Notebook
input therefore appears in an agent's transcript with origin `human`; that is
recorded in the write-up rather than changed.

Before sending, the cell is adapted to match the Dyalog kernel:

- a leading `%suspend on|off` line is dropped; the spike always runs as `off`;
- `]dinput` lines are dropped, so a tradfn written after `]dinput` without `∇`
  fails; that is the notebook's problem;
- a `∇` … `∇` block is defined with `⎕FX`, as the kernel does. Typed as session
  input it fails with "defn error" when the name already exists, so a re-run
  would fail.

The notebook sends the remaining lines one at a time through the session's input
path, so each is echoed in the session as if typed, and waits for each line to
finish before sending the next. It does not use `ide.exec`'s multi-line queue,
because a `HadError` empties that queue and the kernel carries on after an
error. A line's output is the `AppendSessionOutput` and `HadError` traffic from
its echo to the next prompt of type 1; at prompt type 3 (multi-line input) the
next line goes as a continuation. Dfns and control structures spanning lines,
including `]dinput` blocks and `:Class` scripts, rely on the interpreter's
multi-line input, as the kernel's line-per-`Execute` approach does. Notebooks assume
Dyalog 21.0 or later.

After an error, the suspension the cell created is cut back: when a tracer opens
for the error, the notebook sends `→` once, as the kernel does, so the person's
own stack is left as it was and no tracer stays open. The cell then continues
with its next line. The error text is shown in the cell output.

Each `ShowHTML` that arrives during a cell goes into the cell output instead of
the 3500⌶ window.

Commands that replace or end the workspace (`)clear`, `)load`, `)xload`, `)off`,
`⎕OFF`) are detected before a cell runs. The notebook asks for confirmation,
naming the command; Run all waits for the answer, and declining skips that cell
and notes it under the cell.

If a cell asks for `⎕` or `⍞` input, the session prompt changes to 2 or 4. The
notebook shows "waiting for input in the session" under the cell, and the person
answers in the session window; the cell then continues to the next type-1
prompt. Interrupt sends `WeakInterrupt`, and a second press `StrongInterrupt`.

### Testing

- `test:unit`: nbformat parsing and recognition, cell adaptation (`%suspend`,
  `]dinput`, `∇` blocks, destructive-command detection), and output correlation
  driven by recorded RIDE messages, including an error followed by the cut-back
  and the cell's next line.
- Manual: open and run-all a sample of notebooks in the running app on macOS;
  check browser-only Ride opens and runs one.

### Example notebooks

The main examples come from the Learn APL book, `~/work/notebooks/learnapl/contents/`
(33 notebooks, all `dyalog_apl`, every stored result `text/html`):

| Notebook | Exercises |
|---|---|
| `intro.ipynb` | `∇` tradfns, `⎕←`, images, MyST fences |
| `functions.ipynb` | `∇` tradfns, `]box` |
| `errors.ipynb` | deliberate errors (`stderr` outputs), cut-back |
| `iteration.ipynb` | `⍞` input, `⎕NGET`, maths in Markdown |
| `testing.ipynb` | a multi-line `:Namespace` script in one cell |
| `namespaces.ipynb` | `:Namespace` scripts, errors, maths |
| `next.ipynb` | `]dinput` blocks |
| `http.ipynb` | `HttpCommand` (network access) |
| `tacit.ipynb` | 87 code cells; a Run all timing check |
| `ride.ipynb` | Markdown and images only, no code |

Dyalog's [dyalog-jupyter-notebooks](https://github.com/Dyalog/dyalog-jupyter-notebooks)
supplies the `dyalog-kernel` case, `)clear` (`Plotting with SharpPlot.ipynb`) and
`]plot` SVG output.

## Left to the builder

- Notebook pane layout and styling beyond the above.
- Whether Markdown links open in the system browser (desktop) or a new tab.
- In Dyalog's corpus, two files are not valid JSON and two names differ only in
  case; both are worth reporting upstream.

## Write-up

At the end of the spike, a short comment on #172 answering its seven questions,
with the corpus results (which notebooks ran cleanly, which did not and why) and
a recommendation.

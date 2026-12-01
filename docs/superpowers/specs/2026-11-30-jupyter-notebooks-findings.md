# Dyalog Jupyter notebooks in Tauride: spike findings

Issue: #172; epic #173. Design: `2026-11-30-jupyter-notebooks-design.md`.

Environment for the observations: macOS, Tauride development build of the
integration branch (after #181), Dyalog 21.0.54424 unless stated.

## Summary

The spike opens `.ipynb` files written for Dyalog's kernel, renders their
Markdown and code cells, and runs cells in the connected session. Of the 42
notebooks tried (32 from Learn APL, 10 from dyalog-jupyter-notebooks), 24 ran
cleanly, 6 produced exactly the errors stored in the notebook, 3 contain only
Markdown, and 9 differed from their stored output or failed. Each of the 9 has a
cause identified. The one unexplained result is a Sudoku run that hung in a
shared session and ran in 22 s after `)clear`.

The gaps that remain are not in rendering or in cell execution. They come from
running in the shared session and from a few kernel behaviours the spike does
not reproduce.

## Recommendation

This section is a proposal, based on the evidence below.

Keep the spike and continue with it. Close these gaps first, in this order,
which is roughly how often each would affect a user:

1. **Working directory.** Relative paths in a cell resolve against the
   interpreter's working directory, where Tauride was started. Jupyter starts
   the kernel in the notebook's folder. Four Learn APL notebooks (`next`, `io`,
   `iteration`, `aplway`) failed because of this, and any notebook that reads a
   data file next to itself will. How to set the directory was not investigated.
   `graphs.ipynb` reads an absolute path from the author's machine and fails
   regardless.
2. **Shared-session state.** Running notebooks back to back in one session left
   names and settings behind (nameclass clashes, `⎕IO←0`) that broke later
   notebooks, and one notebook (Sudoku) hung in that state. Options to evaluate:
   a prompt or button to clear the workspace before a notebook, a separate
   interpreter per notebook (rejected for the spike, see question 3), or a
   documented limitation. Which to choose needs a decision.
3. **`]dinput` and tradfns written without `∇`.** `Plotting with SharpPlot.ipynb`
   cell 18 fails and the `]plot`-style cells after it depend on it. Establish
   how the current Dyalog kernel treats `]dinput` before changing anything,
   because the notebook stores no error.
4. **Browser-only Ride.** Not exercised live. The issue requires it, so it
   should be checked before the feature is called done.

Separately, the Sudoku hang followed by an interpreter termination (see Hazards)
should be reproduced and, if it recurs, raised with Dyalog.

## Answers to the questions in #172

### 1. Recognition

Decided: a notebook is runnable when `metadata.kernelspec.name` matches
`/dyalog/i` or `metadata.language_info.name` is `apl` (case-insensitive).
Any other notebook opens read-only with Run disabled and a one-line notice.
Invalid JSON or nbformat below 4 is an error dialog.

Observed: Learn APL notebooks use kernelspec `dyalog_apl`, Dyalog's use
`dyalog-kernel`, and both have `language_info.name` `APL`. All 42 were
recognised as runnable. The read-only path for other kernels was not exercised
in the live checks recorded in the notes.

### 2. Cell execution

Decided: reproduce the kernel. A cell's non-empty lines are sent one at a time
through the session's input path; each is echoed in the session as if typed.
`∇` blocks are defined with `⎕FX`; `%suspend` and `]dinput` lines are dropped.

Observed:

- `∇` cells define through `⎕FX` and can be re-run.
- Multi-line dfns, `:If` and `:For` control structures, and `:Namespace` outside
  `∇` work line by line, because the interpreter accepts continuation lines at
  prompt 3. `tacit.ipynb` ran 112 lines in 87 cells in 6.2 s.
- After an error the notebook sends `→` once, cutting back only the suspension
  the cell created. A user's own suspension is kept; verified with a tracer on
  a user tradfn while `errors.ipynb` ran. Run all continues after errors.
- Dropping `]dinput` breaks notebooks that rely on it for a tradfn without `∇`
  (see the SharpPlot row).

### 3. Which interpreter

Decided: the current session, sharing its workspace and transcript.

Observed consequences:

- Notebooks change the shared session: `⎕IO`, `]box` settings and defined names.
  Run back to back they interfere: `products` and `errors` failed with
  "Can't change nameclass" on a name an earlier notebook had defined;
  `testing` failed with VALUE ERROR in the first pass; `YourFirstMandelbrotSet`
  failed with INDEX ERROR from a `⎕IO←0` left by earlier notebooks. The last
  two ran as stored after the conflicting state was removed (`)clear` for
  Mandelbrot).
- A `WS FULL` raised by a notebook cell (`errors.ipynb`, `⎕SIGNAL 1`) unwinds
  the user's own suspension. This is interpreter behaviour, not the runner's.
- Session draft text survives notebook runs.
- Each cell's input and output appear in the session transcript.

### 4. Output

Decided: plain output and errors under the cell; `ShowHTML` captured into the
cell while it runs instead of opening the 3500⌶ window; `⎕` and `⍞` prompts
answered in the session.

Observed:

- Errors are shown in the cell, as are their stored counterparts.
- `⍞` and `⎕` prompts: the cell shows "Waiting for input in the session." and
  the answer typed in the session is collected. Answering inline in the cell
  was not built.
- Stored `text/html` and any HTML in the output is sanitised with DOMPurify and
  inserted inline, not placed in a sandboxed frame as the question suggests.
  A hostile notebook (script, `onerror`, `javascript:` link, `<style>`, form)
  was inert.
- Live `ShowHTML` capture is not among the checks recorded in the notes.
- Local SVG and PNG images load.

### 5. Rendering

Decided and observed: Markdown through `marked`, sanitised by DOMPurify, both
bundled. Headings, blockquotes, lists, MyST admonitions in backtick and colon
forms with titles, `:::{image}` and `:::{div}` render; `{iframe}` is shown as a
code block. Code cells are Monaco editors with Ride's APL language, editable in
memory. Maths is not rendered; inline `$…$` stays text.

The notebook opens as a GoldenLayout tab in the main window, not through
`src/wm.js`, so that it works unchanged in browser-only Ride and shares session
state without cross-window messaging. Open Notebook from a floating window was
not checked.

### 6. Saving

Decided: run-only. Cell edits stay in memory and nothing is written back, so
outputs from a run are lost on close. Writing nbformat 4 was not attempted.

### 7. Browser-only Ride

The browser zip builds and contains `nb.js`, `nb_core.js`, `marked` and
DOMPurify. The view uses an `<input type=file>` in the browser, following
`src/demo.js`. Action > Open Notebook and the file chooser were not exercised,
because that needs an interpreter serving Ride over HTTP. Whether it works
there is unverified.

## Corpus results

Method: one Tauride session. For each notebook, File > Open Notebook, Run all,
then wait until the session was idle at prompt 1 for about 6 s (cap 240 s, then
Interrupt). Confirmation dialogs were answered Yes and `⎕`/`⍞` prompts were
interrupted. Errors were read from the agent transcript and compared with the
number of error and stderr outputs stored in the notebook. The 32 Learn APL
notebooks (`~/work/notebooks/learnapl/contents/`) ran back to back in one
session. The 10 Dyalog notebooks are from
github.com/Dyalog/dyalog-jupyter-notebooks.

Results: "clean" is no errors where none are stored; "matches stored errors"
is the same number as stored, in the cells where the notebook intends them.
Rows marked **re-run** come from a second run, after other runs but without
the conflicting state (Mandelbrot and Sudoku after `)clear`). First-pass
notes: the first pass of `TacitTechniques` was invalid: it ran
while the session was still busy with the hung last line of `SudokuSolver`, so
no line was sent (0 inputs). The first pass of `PlottingwithSharpPlot` gave the
same result as the re-run (92 lines, 11 errors from the `]dinput` cell).

| Notebook | Code cells | Result | Reason |
|---|---|---|---|
| `aplan` | 11 | ran cleanly | |
| `aplway` | 63 | failed | template and merge files not found relative to the interpreter's directory; later VALUE ERRORs follow from that |
| `array` | 29 | ran cleanly | |
| `at` | 22 | ran cleanly | |
| `behind` | 10 | ran cleanly | |
| `decode` | 22 | ran cleanly | |
| `dfnsws` | 24 | ran cleanly | |
| `dyadictrn` | 37 | ran cleanly | |
| `errors` | 18 | differs from stored output | stores 5 errors; extra errors are the nameclass clash from an earlier notebook and the run's own intentional ones |
| `find` | 27 | matches stored errors | 1 stored, 1 raised (intentional) |
| `functions` | 29 | ran cleanly | |
| `glyphiary` | 59 | ran cleanly | |
| `graphs` | 8 | failed | reads an absolute path on the author's machine; VALUE ERROR follows |
| `http` | 27 | ran cleanly | network access; ran |
| `indexing` | 40 | ran cleanly | |
| `intro` | 20 | ran cleanly | |
| `io` | 16 | failed | `data/file.txt` not found relative to the interpreter's directory |
| `iteration` | 43 | failed | `../kmp.txt` not found relative to the interpreter's directory; LENGTH ERROR follows |
| `key` | 24 | matches stored errors | 1 stored, 1 raised (intentional) |
| `namespaces` | 50 | matches stored errors | 3 stored, 3 raised |
| `next` | 42 | failed | AoC data files and `data/loremipsum.txt` not found; RANK, VALUE and assertion errors follow |
| `over` | 3 | ran cleanly | |
| `partitions` | 8 | ran cleanly | |
| `Preface` | 1 | Markdown only | no runnable code; the driver's 240 s timeout is an artefact (no prompt event), not a failure |
| `products` | 18 | differs from stored output | "Can't change nameclass" on `X←`, `X` defined by an earlier notebook |
| `rank` | 29 | differs from stored output | stores 1 error, raises 3; the cell comments announce the SYNTAX and RANK errors |
| `ride` | 0 | Markdown only | no code cells; same timeout artefact |
| `stencil` | 12 | ran cleanly | |
| `tacit` | 87 | ran cleanly | |
| `testing` | 22 | ran cleanly (**re-run**) | first pass: VALUE ERROR for `upper`, `isupper`, `split` |
| `tldr` | 1 | ran cleanly | |
| `workflow` | 5 | ran cleanly | |
| `Arrays` | 35 | ran cleanly | |
| `ConwaysGameofLife` | 18 | ran cleanly | |
| `Functions` | 40 | matches stored errors | 1 stored, 1 raised |
| `LeadingAxisTheoryandPractice` | 1 | Markdown only | one empty code cell; same timeout artefact |
| `Newinv17` | 7 | ran cleanly | |
| `PlottingwithSharpPlot` | 11 | failed (re-run gave the same result as the first pass) | cell 18: `]dinput` dropped, so the tradfn header is a SYNTAX ERROR and the function fails; later cells depend on it. `)clear` cell asked for confirmation and worked |
| `RandomNumbers` | 9 | ran cleanly | |
| `SudokuSolver` | 70 | ran cleanly (**re-run**, after `)clear`) | 22 s; first pass: errors, then the final line never returned (see Hazards) |
| `TacitTechniques` | 73 | matches stored errors (**re-run**) | 3 stored, 3 raised; first pass invalid: session busy with the hung Sudoku line |
| `YourFirstMandelbrotSet` | 72 | matches stored errors (**re-run**, after `)clear`) | 3 stored, 3 raised; first pass: INDEX ERROR from `⎕IO←0` left by earlier notebooks |

`PlottingwithSharpPlot` stores no error, so either the current kernel handles
`]dinput` differently from the local copy of the kernel
(`dyalog_kernel/kernel.py`, around line 407, which also drops `]dinput`), or
the stored outputs predate that behaviour. This is an open question.

## Minimum interpreter version

Multi-line cells (a dfn over several lines, `:If` outside `∇`, `:Namespace`,
`∇` via `⎕FX`) were verified on 21.0.54424, 20.0.52760 and 19.0.50015. 19.0 is
the oldest verified and the oldest on hand. Multi-line session input arrived in
Dyalog 18.0, so 18.0 is the floor in principle; it was not tested.

## Hazards

- **Agent transcript origin.** The agent transcript logs notebook lines as
  `origin: human`, because they go through the same `Execute` path as typing.
  An agent cannot tell notebook input from typed input. This was left
  unchanged by design; the notebook's output correlation is separate from the
  agent's because the agent records nothing while it is off and browser-only
  Ride has no agent.
- **Sudoku hang and interpreter exit.** In the first pass, after errors left by
  earlier notebooks, the last line of `SudokuSolver` (`sudoku3D s333`) did not
  return for 13 minutes. Weak interrupts from the notebook got no response. A
  strong interrupt was followed 13 s later by the interpreter terminating with
  SIGQUIT (a macOS crash report, with the main thread idle in its event loop).
  From a cleared workspace the notebook ran in 22 s without error. The cause
  is not established.
- **Interrupt during `⎕DL`.** It stopped the run, but no 1002 event or tracer
  was seen, unlike the recorded fixture. Unexplained.
- **Bare RIDE client.** In the recorder, sending a continuation line at prompt
  3 crashed Dyalog 21 (SysError, aplcore). Ride's own input path did not.
  This may be worth raising with Dyalog.
- **Many open notebooks.** Each code cell is a Monaco editor. With about 40
  notebooks open, Monaco logged listener-leak warnings (hundreds of
  listeners). Editors are disposed on tab close; that was not stress-tested.
- **Shared workspace.** See question 3.
- **Upstream corpus.** In Dyalog's repository two files are not valid JSON and
  two names differ only in case (from the design; not re-checked here).

## Not checked

- Browser-only Ride: Action > Open Notebook and the browser file chooser.
- Open Notebook from a floating window.
- Clicking an http link in a rendered notebook (unit-tested only).
- Opening a notebook for another kernel (the read-only path), and invalid
  JSON or nbformat below 4, in the running app.
- Live `ShowHTML` capture into a cell.
- Windows and Linux; all observations are from macOS.
- Dyalog 18.0, and interpreters older than 19.0.
- Editor disposal under many open and closed notebooks.
- Saving; not implemented.

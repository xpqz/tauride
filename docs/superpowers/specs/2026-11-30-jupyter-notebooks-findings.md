# Dyalog Jupyter notebooks in Tauride: spike findings

Issue: #172; epic #173. Design: `2026-11-30-jupyter-notebooks-design.md`.

Environment for the observations: macOS, Tauride development build of the
integration branch (after #181), Dyalog 21.0.54424 unless stated.

## Summary

The spike opens `.ipynb` files written for Dyalog's kernel, renders their
Markdown and code cells, and runs cells in the connected session. Of the 42
notebooks tried (32 from Learn APL, 10 from dyalog-jupyter-notebooks), 25 ran
cleanly, 7 raised exactly the stored number of errors, 3 contain only
Markdown, and 7 differed from their stored output or failed. Causes are
identified for the missing-data and carry-over cases. Why `rank`'s stored output
holds fewer errors than the run raises, and why `PlottingwithSharpPlot` stores
no error, are open questions. Counts include re-runs after carry-over from earlier
notebooks was removed. "Ran cleanly" means no APL errors were raised; outputs
were not compared with the stored outputs, so a result that silently differs
(for example from a `⎕IO` left by an earlier notebook) would not be caught.
The one unexplained hang is a Sudoku run that hung in a shared session and
ran in 22 s after `)clear`.

The gaps that remain are mainly not in rendering or in cell execution. They come from
running in the shared session and from a few kernel behaviours the spike does
not reproduce.

## Recommendation

This section is a proposal, based on the evidence below.

Keep the spike and continue with it. Close these gaps first, in this order,
ordered by impact (the first two affect several notebooks each):

1. **Working directory.** Relative paths in a cell resolve against the
   interpreter's working directory, where Tauride was started. Jupyter starts
   the kernel in the notebook's folder. Four Learn APL notebooks (`next`, `io`,
   `iteration`, `aplway`) failed because of this, and any notebook that reads a
   data file next to itself will. How to set the directory was not investigated.
   `graphs.ipynb` reads an absolute path from the author's machine and fails
   regardless.
2. **Shared-session state.** Running notebooks back to back in one session left
   names and settings behind (nameclass clashes, `⎕IO←0`) that broke later
   notebooks, and the last line of one notebook (Sudoku) did not return in the first pass, after earlier notebooks had run; cause not established. Options to evaluate:
   a prompt or button to clear the workspace before a notebook, a separate
   interpreter per notebook (rejected for the spike, see question 3), or a
   documented limitation. Which to choose needs a decision.
3. **`]dinput` and tradfns written without `∇`.** `Plotting with SharpPlot.ipynb`
   cell 18 fails and the `]plot`-style cells after it depend on it. Establish
   how the current Dyalog kernel treats `]dinput` before changing anything,
   because the notebook stores no error.

Browser-only Ride is not an open gap: it was checked live (question 7).

Two minor defects found, to fix alongside: `<b>` in cell HTML output renders
without bold, and the code cell of a read-only non-APL notebook is coloured as APL.

Separately, the Sudoku hang followed by an interpreter termination (see Hazards)
should be reproduced and, if it recurs, raised with Dyalog.

## Answers to the questions in #172

### 1. Recognition

Decided: a notebook is runnable when `metadata.kernelspec.name` matches
`/dyalog/i` or `metadata.language_info.name` is `apl` (case-insensitive).
Any other notebook opens read-only with Run disabled and a one-line notice.
Invalid JSON or nbformat below 4 is an error dialog.

Observed: Learn APL notebooks use kernelspec `dyalog_apl`, Dyalog's use
`dyalog-kernel`, and both have `language_info.name` `APL`. Run all was
enabled on all 42. A `python3` notebook opens read-only with the notice
"This notebook is for the python3 kernel; it can be read but not run." Its code
cell is coloured as APL, which is a minor defect. A file that is not JSON gives
the error dialog "Open Notebook — not a notebook: JSON Parse error: Unexpected
identifier "not"". nbformat below 4 was not tried.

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
  Run back to back they interfere: `products` failed with "Can't change
  nameclass" on a name an earlier notebook had defined, and `errors` raised the
  same extra error; `testing` failed with VALUE ERROR in the first pass;
  `YourFirstMandelbrotSet` was run three times: the first pass was invalid (0
  inputs, the session was busy with the hung Sudoku line), the second, in a new
  session after `PlottingwithSharpPlot` and `TacitTechniques`, raised INDEX
  ERROR from a `⎕IO←0` left by an earlier notebook, and the third, after
  `)clear`, raised the 3 stored errors. `products` (after `)clear`) and
  `testing` also ran without their first-pass errors once the conflicting state
  was removed, and `errors` run alone raised exactly its 5 stored errors.
- A `WS FULL` raised by a notebook cell (`errors.ipynb`, `⎕SIGNAL 1`) unwinds
  the user's own suspension. This is interpreter behaviour, not the runner's.
- Session draft text survives notebook runs.
- Each cell's input and output appear in the session transcript.

### 4. Output

Decided: plain output and errors under the cell; `ShowHTML` captured into the
cell while it runs instead of opening the 3500⌶ window; `⎕` and `⍞` prompts
answered in the session.

Observed:

- Errors raised by a cell are shown in the cell.
- `⍞` and `⎕` prompts: the cell shows "Waiting for input in the session." and
  the answer typed in the session is collected. Answering inline in the cell
  was not built.
- Stored `text/html` and any HTML in the output is sanitised with DOMPurify and
  inserted inline, not placed in a sandboxed frame as the question suggests.
  A hostile notebook (script, `onerror`, `javascript:` link, `<style>`, form)
  was inert.
- `ShowHTML`: a cell running `'t'(3500⌶)'<b>bold</b> html'` shows the HTML in
  the cell, no window opens, and Run all continues. The same call in the
  session with no notebook running still opens its own HTML window, so existing
  behaviour is unchanged. Minor defect: `<b>` in cell HTML output renders
  without bold, because Ride's CSS reset applies to `.nb_html` and the styles
  added for Markdown do not cover it.
- Local SVG and PNG images load.

### 5. Rendering

Decided: Markdown through `marked`, sanitised by DOMPurify, both bundled; code
cells as Monaco editors with Ride's APL language, editable in memory; maths not
rendered, so inline `$…$` stays text.

Observed: headings, blockquotes, lists, MyST admonitions in backtick and colon
forms with titles, `:::{image}` and `:::{div}` render; `{iframe}` is shown as a
code block.

The notebook opens as a GoldenLayout tab in the main window, not through
`src/wm.js`, so that it works unchanged in browser-only Ride and shares session
state without cross-window messaging. Open Notebook from a floating window was
not checked. A regression check after the change to the shared APL language
module found Ride's own editor (`⎕ED` on a tradfn) still colours the header and
locals; completion in editors was not checked.

### 6. Saving

Decided: run-only. Cell edits stay in memory and nothing is written back, so
outputs from a run are lost on close. Writing nbformat 4 was not attempted.

### 7. Browser-only Ride

It works. Ride was served by a copy of the Dyalog 21.0 installation with RIDEapp
linked to the current `_/zf` build (`RIDE_INIT=HTTP:…`) and opened in Chrome.
Action > Open Notebook… is present; choosing `intro.ipynb` through the browser
file chooser opened it with the current rendering, and Run all ran every cell
(`∇` via `⎕FX` included), leaving `⎕SI` at 0. The browser zip contains
`nb.js`, `nb_core.js`, `marked` and DOMPurify.

## Corpus results

Method: one Tauride session. For each notebook, File > Open Notebook, Run all,
then wait until the session was idle at prompt 1 for about 6 s (cap 240 s, then
Interrupt). Confirmation dialogs were answered Yes and `⎕`/`⍞` prompts were
interrupted. Errors were read from the agent transcript and compared with the
number of error and stderr outputs stored in the notebook. The 32 Learn APL
notebooks (`~/work/notebooks/learnapl/contents/`) ran back to back in one
session. The 10 Dyalog notebooks are from
github.com/Dyalog/dyalog-jupyter-notebooks.

Results: "ran cleanly" is no APL errors raised and none stored; outputs were
not compared with the stored outputs. "Matches stored errors" is the same
number of errors as stored.
Rows marked **re-run** come from a second run, after other runs but without
the conflicting state (`products`, Mandelbrot and Sudoku after `)clear`). First-pass
notes: the first pass of `TacitTechniques` was invalid: it ran
while the session was still busy with the hung last line of `SudokuSolver`, so
no line was sent (0 inputs). The first pass of `PlottingwithSharpPlot` gave the
same result as the re-run (92 inputs, 11 error events, 4 distinct errors).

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
| `errors` | 18 | matches stored errors when run alone | run alone it raised exactly the 5 stored errors (INDEX ERROR, VALUE ERROR `nums`, assertion failure, WS FULL, ERROR 8); the corpus pass had extra errors from carry-over (nameclass clash) |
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
| `products` | 18 | ran cleanly (**re-run**, after `)clear`) | 36 lines, 0 errors; first pass: nameclass clash on `X` defined by an earlier notebook |
| `rank` | 29 | differs from stored output | stores 1 error, raises 3, also when re-run alone after `)clear`. All three are intentional and in one cell (`a∘//b ⍝ Nope... SYNTAX ERROR`, `{a/⍵}/b ⍝ Nope... RANK ERROR`, `a∘{⍺/⍵}/b ⍝ Nope...`); the stored output holds only the first. The local kernel (`dyalog_kernel/kernel.py`) also continues after an error within a cell, so the stored output does not match it either; probably produced by a different kernel version (not established) |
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
| `YourFirstMandelbrotSet` | 72 | matches stored errors (third run, after `)clear`) | 3 stored, 3 raised; first run invalid (0 inputs, session busy with the hung Sudoku line); second run: INDEX ERROR from `⎕IO←0` left by an earlier notebook |

`PlottingwithSharpPlot` stores no error, so either the current kernel handles
`]dinput` differently from the local copy of the kernel
(`dyalog_kernel/kernel.py`, around line 407, which also drops `]dinput`), or
the stored outputs predate that behaviour. This is an open question.

## Minimum interpreter version

Multi-line cells (a dfn over several lines, `:If` outside `∇`, `:Namespace`,
`∇` via `⎕FX`) were verified on 21.0.54424, 20.0.52760 and 19.0.50015. 19.0 is
the oldest verified and the oldest on hand. Older versions were not tested.

## Hazards

- **Agent transcript origin.** The agent transcript logs notebook lines as
  `origin: human`, because they go through the same `Execute` path as typing.
  An agent cannot tell notebook input from typed input. This was left
  unchanged by design; the notebook's output correlation is separate from the
  agent's because the agent records nothing while it is off and browser-only
  Ride has no agent.
- **Sudoku hang and interpreter exit.** In the first pass, after errors left by
  earlier notebooks, the last line of `SudokuSolver` (`sudoku3D s333`) did not
  return for 13 minutes. One weak interrupt (a single Interrupt click at the
  240 s cap) got no response. Later a strong interrupt was sent from the agent
  tool. Tauride sends a strong interrupt as the RIDE `StrongInterrupt` message
  (`src/km.js`) and sends no signal; the interpreter terminated with SIGQUIT 13 s
  later (a macOS crash report, with the main thread idle in its event loop).
  From a cleared workspace the notebook ran in 22 s without error. The cause
  is not established.
- **Interrupt.** In a loop (a tradfn with an endless `:While`), Interrupt gave
  HadError 1002, a tracer opened, the notebook sent one `→`, the tracer closed,
  `⎕SI` was 0 and the run stopped with a later cell not run. Interrupt during
  `⎕DL` stopped the run but no 1002 event or tracer was seen, unlike the
  recorded fixture; that case is unexplained.
- **Bare RIDE client.** In the recorder, sending a continuation line at prompt
  3 crashed Dyalog 21 (SysError, aplcore). Ride's own input path did not.
  This may be worth raising with Dyalog.
- **Many open notebooks.** Each code cell is a Monaco editor. With about 40
  notebooks open, Monaco logged listener-leak warnings (hundreds of
  listeners). The code disposes each cell editor when the notebook closes
  (`close()` in `src/nb.js`); disposal under many open and closed notebooks was
  not stress-tested.
- **Shared workspace.** See question 3.
- **Upstream corpus.** In Dyalog's repository two files are not valid JSON and
  two names differ only in case (from the design; not re-checked here).

## Not checked

- Open Notebook from a floating window.
- Clicking an http link in a rendered notebook (unit-tested only).
- Completion in editors after the change to the shared APL language module.
- nbformat below 4.
- Windows and Linux; all observations are from macOS.
- Interpreters older than 19.0.
- Editor disposal under many open and closed notebooks.
- Output comparison against the stored outputs: runs were judged by errors
  raised, so a result that silently differs from the stored output (for
  example from `⎕IO` left by an earlier notebook) would not be caught.
- Saving; not implemented.

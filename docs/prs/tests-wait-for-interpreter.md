# Wait for the first line of Ride before a test starts

Branch: `tests-wait-for-interpreter`, from `main` at `498fa031`.

## Summary

Three tests fail now and then, on branches that do not touch what they test. They go on before the interpreter has answered:

- `long-input-line`: "Enter on an earlier line of more than 512 characters runs the whole line"
- `output-menus`: "output of another thread leaves the line being typed and its caret alone"
- `debug-panes`: "an interpreter without subscriptions is polled only for what is shown"

Only tests are changed.

## Details

- Ride runs an empty line at the start of a session, silently, to get the fields of the status bar. A line that is sent before the answer waits. Until then, the prompt type is 1 and nothing shows that a line is waiting, so a test takes the Session for ready.
- `long-input-line` counts the prompts, and counted the one of the empty line. `output-menus` typed on the input line before its previous line was in the Session, and the echo of that line cleared it.
- `statusKnown` in `test/_utils.js` waits for the answer in the shared `beforeEach`, so each test with an interpreter starts with a Session that is ready.
- `debug-panes` cleared its record of requests in a step after the one that shows the pane. On a slow computer the request came in between. Both are one step now.

## How it was tested

On Linux with Dyalog 21.0. The failures are rare without help, so the browser tests ran with late answers from the interpreter, or with a slow page:

| Test | Condition | Fails on `main` | Fails with this change |
|---|---|---|---|
| `long-input-line` | answers 60 to 600 ms late | 10 of 12 | 0 of 15 |
| `output-menus` | answers 300 ms late | 4 of 6 | 0 of 6 |
| `debug-panes` | page 6 times slower | 3 of 4 | 0 of 4 |

- Browser suite: 614 passed. One start in `preferences-layout` got a port that was in use, and "silent queries answer while threads are suspended and print nothing" in `silex-threads` failed. Both pass alone.
- Desktop suite: 1272 passed. Three starts in `toolbar` failed, as another test app of this computer had the lock. The file passes alone.
- Unit tests: 1070 passed. Lint: clean.

Not run: Windows, macOS and Firefox.

# Tauride: Ride on Tauri

Tauride is an unofficial fork of Dyalog's Ride. Its version follows the latest
Ride release (4.8.x); the name Tauride and the green icon keep it from being
mistaken for the official Ride.

This directory and `src-tauri/` run the desktop frontend in a
[Tauri 2](https://tauri.app) shell. The other supported target is browser-only
Ride. Desktop facilities use Tauri and Rust, with a compatibility layer for the
Node/Electron-shaped APIs used by the frontend and `RIDE_JS` extensions.

## Build and run

Prerequisites: Rust stable, Node.js 22 or later and the
[Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/).
`npm ci` installs the pinned Tauri CLI and frontend/build dependencies.

    npm start             # stage and run the desktop development app
    npm run build         # release binary: src-tauri/target/release/tauride
    npm run stage         # compile styles and stage frontend assets
    npm run build:zf      # browser-only Ride archive

`npm start` and `npm run build` first compile styles and stage the frontend
through Tauri's build hooks. `npm run stage` performs those steps without
building the native app. The staging script copies the
files the pages load into `_/tauri-dist`, with bundled Monaco and only the
`node_modules` trees the pages use, and generates
`tauri-modules.js` (see below). The staged dist, `tauri/shim.js` and
`tauri/shim_core.js` are
embedded in the binary at compile time, so after a change to `src/`, `lib/`,
`style/` or the HTML pages run `npm run stage` and then rebuild
(`touch src-tauri/src/lib.rs` so cargo notices, then
`cargo build --manifest-path src-tauri/Cargo.toml` or `npm run build`);
a plain Cargo build without restaging runs the old
frontend. Ride's environment variables work as before:
`RIDE_SPAWN=/usr/bin/dyalog`, `RIDE_CONNECT=host:port`, `RIDE_LOG`,
`RIDE_JS`, `RIDE_EDITOR`, `RIDE_CONF`, `RIDE_PREFS`.

On Windows, `src-tauri/build.rs` has the linker embed
`src-tauri/windows-app-manifest.xml` in every binary, test executables
included, rather than letting tauri-build embed it in the app alone: native
dialogs need Common Controls v6, and an executable without the manifest
cannot load.

Preferences, saved connections and window state live in the same place as
Electron Ride's (`~/.config/Ride-4.8` on Linux), so the two share them. On macOS and
Linux Tauride keeps that directory to the user (mode 0700) at every start: it
holds session transcripts, the input history and saved connections.

## Tests

`npm test` builds the Tauri app and runs the AVA UI suite against its native
webviews. It requires Node.js 22 or later, the build prerequisites above, and
Dyalog on PATH. Set `RIDE_TEST_DYALOG` to use a specific interpreter executable.
The interpreter must honour an interrupt during `⎕DL`; Homebrew's `dyalogtty`
21.0.53247 does not, and on macOS it comes first on PATH under `/opt/homebrew/bin`.
There, set `RIDE_TEST_DYALOG=/usr/local/bin/dyalog` to use the Dyalog app's interpreter.

    npm test
    npm test -- test/se.js
    npm run test:connection
    npm run test:layout
    npm run test:unit

`npm run test:zf` runs the same suite against zero-footprint Ride: it builds the
browser-only bundle (`npm run build:zf`), then runs AVA with `RIDE_TEST_TARGET=zf`.
`test/_zf.js` then stands in for `TauriApplication`: a Dyalog interpreter serves
the bundle on loopback and headless Chrome, driven through Playwright, loads it.
It needs the interpreter described above and Chrome (`CHROME` names an
executable otherwise). It runs on macOS and Linux only for now:
`tools/zf-serve.js` points the interpreter at the bundle through a directory
symlink and ends it by killing its process group. Arguments select test files,
as for `npm test`; an AVA flag that takes a value must be written
`--flag=value`, since in `--match foo` the `foo` is taken as a file. A run
of the whole suite fails if fewer tests pass than `ZF_MIN_PASSED` in
`tools/test-zf.js`, and a run of a part (`--part=2/3`) if fewer pass than
`ZF_MIN_PASSED_PART`. Under this target the input helpers in `test/_utils.js`
(`keys`, `click`, `moveTo`, `drag`) use Playwright's page keyboard and mouse, with
points in page CSS pixels; a call that needs native frame coordinates or window
geometry throws. In `test/_target.js`, `tauriOnly(test, reason)` skips a test
under this target because it needs OS-level input (the native pointer commands,
window manager shortcuts, frame-relative clicks and drags), native windows,
menus, dialogs, processes, the OS clipboard, window focus or geometry, or Tauri
commands; `reason` names the main one (`'native menu'`, `'floating windows'`)
and is required. `zfFailing(test, issue)` marks a test that fails under it
because of the filed issue numbered `issue`, also required; it passes again once
the issue is fixed.

`lint` runs ESLint (`.eslintrc.json`, airbnb) over `src/`, `tauri/`, `tools/`,
`tests-node/` and `test/` and fails on any problem, warnings included, and on an
`eslint-disable` directive that no longer suppresses anything. `lib/`, `_/`,
`node_modules/` and other vendored or generated code are outside the scope. CI runs
`npm run lint` in the `zf` job only, since the result does not depend on the platform.
`npx eslint --fix <file>` clears the formatting rules. A file that ESLint cannot parse
is reported as a fatal problem; `.eslintrc.json` sets `ecmaVersion` 2022 so the
current sources parse.

The rule overrides live in `.eslintrc.json`, each with its reason beside it (ESLint
reads comments in that file): `no-underscore-dangle` is off because Ride and the shim
use `_` members; `camelcase` ignores properties because RIDE protocol field names
cannot be renamed; `import/core-modules` lists `ava`, which the node resolver cannot
find behind its `exports` map; `test/`, `tests-node/` and `tools/` allow `await` in
loops, `for...of` and `console`. Elsewhere a rule that the code cannot satisfy is
disabled on the line, or for the file, with the reason after `--`.

`test:connection` runs the three connection-screen cases that do not need an
interpreter; `test:fake-interpreter` runs the connection tests against a fake one. `test:unit` runs frontend and harness regressions without a display
or interpreter, including session, editor, tokenizer, floating-window IPC and
app lifecycle checks. CI runs these regressions and the connection-screen cases
under Xvfb on Linux, and compiles the test app on Linux and Windows. The `ui-linux`
and `ui-windows` jobs install a pinned Dyalog and run the full interpreter suite,
which includes the layout tests, in six parts side by side (`npm test -- --part=2/6`
runs the second). On Linux it runs under Xvfb, with openbox managing the windows. The `ui-zf` job
runs `npm run test:zf`, in three parts, against the same package and the runner's Chrome; it is
non-blocking until it has three green runs on main. 
CI builds for macOS only for a release tag, as GitHub often has no free macOS machine, and
runs no interpreter suite there. So before a merge, run `npm run lint:rust`,
`cargo test` in `src-tauri`, `npm run test:unit` and `npm test` on a Mac.

Without a window manager, an X11 display gives no window focus and does not
maximise or make windows fullscreen, so the tests that check those skip their
checks unless `RIDE_TEST_WM` is set. The tests that need a title bar or a window
frame (the title-bar and edge drags, and the native-pointer frame test) skip. `tools/with-wm.sh <command>` starts openbox
in the current display, waits until it manages the display, and runs the command
with `RIDE_TEST_WM=1`:

    xvfb-run --auto-servernum -s "-screen 0 1920x1200x24" dbus-run-session -- tools/with-wm.sh npm test

UI test apps on one desktop take the OS focus from each other, so the harness
runs one at a time. `npm test` passes AVA `--serial --concurrency=1`. Each
app holds a loopback TCP port while it runs (47613; on Linux one per X or
Wayland display: the Wayland one when `WAYLAND_DISPLAY` is set, unless
`GDK_BACKEND=x11` sends the app to `DISPLAY`). The OS lets one listener at a time have the port and frees
it when the holder ends, so starting a second app, from any process or AVA
worker, fails at once with an error that names `npm test -- <files>`, and a
bare `npx ava` on UI files fails clearly instead of failing on focus.
`TAURIDE_UI_APP_LOCK_PORT` names another port; unit fixtures set it to 0.

The UI runner stages the frontend and builds with Cargo's `ui-tests` feature into
`src-tauri/target/ui-tests`. This enables a loopback WebDriver server and test-only
native input commands, and disables single-instance redirection. Ordinary builds
exclude the automation code. Each test gets a fresh preference directory and an
app process. The directory's `prefs.json` holds `{"sqp":"0"}`, or the `prefs`
option of `tfw.init` (`null` for none, as on a first run; `tfw.init` also takes a
function of the test that returns the options). Normal teardown quits that
process and removes its profile. AVA uses
child processes with a 60-second inactivity timeout. A test-only stdin pipe also
quits the app and its owned interpreters if a worker terminates abruptly. The
harness records the interpreters the app spawned and teardown fails if any of
them outlives the app; interpreters it did not record are never inspected or
killed. It learns them from the page (`ui_test_spawned_pids`, with descendants)
and from `spawned.json` in the test's profile directory (`TAURI_UI_TEST_SPAWNED`),
where the ui-tests build keeps the running spawned pids and process groups; the
harness reads that file while the app runs and adds each group's members (the
supervisor among them), so a
page that does not answer still leaves its interpreters known. Teardown takes a
page that does not answer within 3 seconds to be hung and ends the app through
its stdin. Inherited
`RIDE_*` startup settings are cleared. Existing Ride preferences and sessions are
not used.

Native pointer commands (`ui_test_click`, `ui_test_drag`, `ui_test_frame`; helpers
`click`, `drag`, `frame` in `test/_utils.js`) take logical coordinates measured from
the webview or, with `frame: 'outer'`, from the window's outer frame. A drag posts
one move per 16 ms from a worker thread, never the main thread, and releases the
left button on every exit path. The pointer rests 100 ms before every press and, in
a drag, before the release. The start and the end of a drag must lie
inside the frame, except that in the outer frame the end may lie up to 200 points
beyond it, so that a drag on a window edge can enlarge the window. On Windows the
outer frame is the visible window and the resize borders lie outside it, so there
the start may also lie up to 16 points beyond the frame.

Keyboard, clipboard and hover cases use native input because the embedded
WebDriver's synthetic events do not implement those interactions faithfully.
They require an unlocked desktop with Tauride focused. macOS also needs
Accessibility permission for the test binary; the adapter fails with an error
when permission is absent. Linux needs an X11 session (Xvfb works) and `xclip`;
Windows reads the clipboard through PowerShell. On Linux, building the native
input adapter also requires `libxkbcommon-dev`. The suite checks the real OS
clipboard and therefore changes its contents. Native keys reach a Linux
message box only when a window manager gives it the focus, so
`test/native-services.js` answers boxes by key on Linux only with
`RIDE_TEST_WM=1`; a box counts as focus for the window that owns it, as a
sheet does on macOS. Running tests on a locked desktop
can validate app startup and connection forms, but does not validate native input.

`npm run test:build` builds without running tests. To reuse a test-enabled binary,
set `RIDE_TEST_BINARY` to its path; this skips the build, so rebuild it after source
changes. `CARGO_TARGET_DIR` overrides the test build directory and binary lookup.
Use a separate target directory from ordinary builds. AVA arguments pass through
`npm test --`, for example `npm test -- test/cn.js --match=cn-start-raw`.

`RIDE_TEST_BINARY_ARGS` (a JSON array of strings) supplies arguments to that binary.
The harness unit tests in `tests-node/ui-harness.js` use it to run a fixture app as a
Node script with `RIDE_TEST_BINARY` set to `process.execPath`, which needs no shebang
or execute bit and so works on Windows.

### Command sweep

`test/command-sweep.js` runs every command in `D.commands` from a ready Session
prompt, with the dialogs it raises answered in the page, and checks that the Session
executes `2+2` and returns to a ready prompt, first with what the command opened
still open and again once that is closed. Commands that cannot run unattended
(quitting, connecting, file pickers, URLs, the devtools) are listed in `EXCLUDED`
with the reason; a command added to `D.commands` must be added to the sweep or to
`EXCLUDED`. The sweep runs docked and, under Tauri, with floating Edit and Trace
windows, both in one window and a window per editor. The commands of a mode share one
app, which is restarted after a command that leaves the Session busy. Link folder
(`LNK`) runs `⎕SE.Link.Create` as a silent execute; its tests answer the folder
picker with a temporary folder (empty, holding a function, already linked, or in
conflict with the workspace) and check the Link toast and the Session.

### Pure modules

Logic that needs neither the DOM nor Tauri lives in modules that load as plain
scripts in the page (publishing on `D`, or `window` for the shim) and as node
modules, so `npm run test:unit` runs the code the app runs: `src/cn_core.js` (Ride
message framing, TLS name check, favourites file), `src/wm_core.js` (window ids,
`ridefile://` translation, saved-rectangle placement), `src/ide_core.js` (the
Ride protocol handlers that need only the IDE's state, spread into the handler
table in `src/ide.js`), `src/prf_core.js`
(preference coercion and the preferences file), `src/menu_dsl.js` (the menu
language and the default-menu fallback), `src/prf_shc_core.js` (shortcut
duplicates and overrides), `src/ribbon_core.js` (the syntax that describes the ribbon, how much of it
fits, and what an item types) and `tauri/shim_core.js` (path, querystring, event
emitter, sync-bridge errors). `src/cn_core.js` is required by `src/cn.js` and
listed in `tauri/stage.js` with it; the others are `<script>` tags ahead of their
users in `index.html`. The Workspace Explorer, Threads and SI Stack are tested in
`tests-node/workspace-explorer.js` and `tests-node/debug-panel.js` against the real
`bonsai.js`, `wse.js`, `listview.js` and `dbg.js` with hand-made elements. The Getting
Started pane is tested in `tests-node/getting-started.js`: the real `gst.js` over the
pane's own markup from `index.html`.

### Platform coverage without a display

`npm run test:unit` covers the Windows and Linux frontend without a desktop:
`tests-node/html-menu.js` (the HTML menu bar in `src/menu.js`: menu definition and
conditions, accelerator labels, enabled and checked state, keyboard navigation) and
`tests-node/nonmac-shortcuts.js` (default shortcut tables, key mapping, keyboard
layouts and the prefix key). They load the real `src/` modules through
`tests-node/support/frontend.js`; `tests-node/support/dom.js` stands in for the browser
DOM. The platform-independent request handling of the native file dialogs
(`FileRequest` in `src-tauri/src/dialog.rs`) is covered by Rust unit tests. The GTK and
Win32 dialogs themselves, and `mk zf` (which needs `zip` and symlinks, see
`tests-node/build.js`), are tested only on their own platform.

### Fake interpreter

Connection, TLS, Listen and framing behaviour is tested against a fake RIDE
interpreter, so it needs no Dyalog and runs wherever Tauride does. IDE and
layout behaviour is still tested against a real interpreter.

    npm run test:fake-interpreter    # test/ride-fake-connection.js, UI tests
    node --test tests-node/ride-fake.js

`test/_ride_fake.js` replays a transcript. A transcript is JSON:
`greeting` (messages the interpreter sends before it hears anything) and
`exchanges`, each `{ expect, request, replies }`: the command name a client
message carries, the recorded client message, and the messages the interpreter
sent after it. A client message is matched by command name to the earliest
unanswered exchange for that command and gets that exchange's replies; a command
with no exchange left is kept in `fake.unexpected` and gets none, so a test can
assert what the client sent through `fake.received`. The fake serves plain TCP or
TLS, dials a listening Tauride (`fake.dial`), drops the connection
(`fake.dropConnections`) and writes with a chunking policy: whole frames,
all of a batch in one write, one byte per write for the first N frames, cuts
every N bytes or at chosen offsets. `test/_certs.js` builds certificates (self-signed,
authority-signed, expired) from Node's crypto at test time.

The TLS tests save connections with `ssl: true` and no subtype (the legacy shape);
the `#210` test saves `subtype: 'ssl'`, which is what the connection screen stores
for "via TLS/SSL". A favourite with `ssl: true` and no subtype
predates the subtype field; it is loaded as `subtype: 'ssl'` and keeps connecting
with TLS. An explicit subtype wins over a stale `ssl` flag, and Listen never uses
TLS. The rule is `usesTls` in `src/cn_core.js`.

`test/fixtures/ride/connect-session.json` and `listen-session.json` are recorded,
not written: `npm run record:ride-fixtures` (`tools/record-ride-fixtures.js`)
starts a real interpreter, connects a real Tauride to it through a recording proxy
(once connecting, once in Listen mode), executes `1+1`, and writes the transcripts.
The proxy captures whole messages; the `RIDE_LOG` protocol log truncates them.
Identity fields (`Machine`, `User`, `pid`, `IPAddress`, `Port`) are replaced, and
the recorder refuses to write a transcript that still contains the recording
machine's user name, host name or home directory. The interpreter runs with its
session log in a scratch directory, since `GetLog` replays the log to the client.
Re-record whenever the Dyalog version used by the tests changes or Ride's protocol
messages change, on macOS or Linux with a built test app (`npm run test:build`),
Dyalog on PATH (or `RIDE_TEST_DYALOG`) and an unlocked desktop, and commit the
diff.

### Layout tests

`npm run test:layout` runs `test/layout-walk.js`, `test/layout-matrix.js`,
`test/layout-gestures.js` and `test/layout-regressions.js` against a live interpreter. `test/_layout.js` holds a model of the expected window
and pane layout and a checker that compares it with the DOM and with the native
window geometry and focus; `test/_layout_driver.js` applies actions to the app.

`layout-walk.js` runs a seeded random walk of layout actions (opens and closes
editors and tracers, toggles the floating and panel preferences, maximises and
restores, resizes, moves focus, reconnects) and checks
every invariant after each step. Seeds 1, 2, 3, 5, 8 and 13 always run, each as the
test `walk seed <s>`. `RIDE_LAYOUT_WALK=<n>` adds `n` more seeds, numbered from 100.
The Session is maximised with `ZM`, as it has no button for that.
A failure prints the seed, the step and the actions up to that step. To replay it:

    npm test -- test/layout-walk.js --match="walk seed 8"
    RIDE_LAYOUT_WALK=1 npm test -- test/layout-walk.js --match="walk seed 100"

The extra seeds exist only when `RIDE_LAYOUT_WALK` is set, so replaying one needs it.

`layout-matrix.js` runs a pairwise covering array (`matrixRows` in `test/_layout.js`)
over the window mode (docked, one floating window, a floating window per pane),
`editWinsRememberPos`, `wse`, `threads`, `sistack`, `lbar`, `sbar`, `showEditorToolbar` and the
route that closes the first editor (`EP`, `QT`, the tab button, `CAW`): every pair
of values appears in at least one of its 16 rows. Each row is a test named after its
values. All rows share one app; each sets its preferences, opens two editors and a
tracer, maximises and restores the first editor, resizes the main window, returns the
focus to the session and closes the first editor, with the checks after every
action and a session check at the end. It then closes every pane, clears `⎕SI` and
restores the defaults. To rerun one row:

    npm test -- test/layout-matrix.js --match="matrix *mode=floatSingle*via=EP*"

`layout-gestures.js` drives real pointer gestures: tab drags, splitter drags,
maximise and restore, and the close button. The title-bar drag and the window-edge
resize use native window decorations, which on Linux the window manager draws, so
there they run only with `RIDE_TEST_WM` set. The other gesture tests run on every platform. With two displays,
two more title-bar tests drag a floating editor on another display than the main
window: one moves the main window there first, the other moves the editor. With
one display they pass without dragging.

Failures caused by open issues are listed in `KNOWN_BUGS` in `test/_layout.js`.
Each entry is keyed by issue number and filters only the messages that bug
produces, so the walk and the matrix still fail on anything else. The walk and the matrix
also filter their session checks through it. Every entry has a matching
`test.failing` reproducer in `test/layout-regressions.js`, which AVA reports as a
known failure. When a bug is fixed, AVA fails its reproducer because it now
passes; remove the `KNOWN_BUGS` entry and the `test.failing` marker together.

### Rust unit tests

`cargo test --lib` (in `src-tauri/`, with and without `--features ui-tests`) runs the
Rust unit tests. Commands that take an `AppHandle` run against Tauri's `MockRuntime`.
The mock has no monitors, never reports a window as focused and cannot deliver window
events, and native menu items can only be created on the main thread, so
`winstate::restore`, `win::watch`, the focused-window branches of `menu::on_event` and
menu construction are covered through their pure helpers (`fit_geometry`,
`is_helper_of`, `exits_with_last_session`, `cascaded`) or not at all. Tests that need a
directory use `testutil::TempDir`. Tests under `cfg(windows)` do not run elsewhere.

### Lint

`npm run lint:rust` runs `cargo clippy --all-targets -- -D warnings` with and without
`--features ui-tests`, as CI does. It needs the staged frontend (`npm run stage`).

### Coverage

CI reports coverage and does not gate on it. Both commands print a per-file table
and write `summary.txt` beside the lcov file.

    npm run coverage:rust
    npm run coverage:unit

`coverage:rust` runs the Rust unit tests (`--features ui-tests --lib`) once under
`cargo llvm-cov` and writes `src-tauri/target/lcov.info`. It needs the
`llvm-tools-preview` rustup component and `cargo install cargo-llvm-cov --version 0.9.2
--locked`; CI uses the same version. Earlier versions cannot find the test binary
under current Cargo's build layout. The instrumented build goes to
`src-tauri/target/llvm-cov-target`, separate from `target/ui-tests`. `ui_tests.rs`
is not listed because cargo-llvm-cov excludes files named `tests`.

`coverage:unit` runs `test:unit` under c8 (configuration in `.c8rc.json`) and
writes `_/coverage/unit/lcov.info` and an HTML report. c8 attributes coverage by
script URL. Frontend files that the tests `require` are attributed directly
(`src/integration_core.js`, `error_context.js`, `help_local.js`,
`silex.js`, and the pure modules the page scripts use: `cn_core.js`, `wm_core.js`, `ide_core.js`,
`prf_core.js`, `menu_dsl.js`, `prf_shc_core.js`, `ribbon_core.js`, `tauri/shim_core.js`,
`tauri/sourcemap.js`). Files loaded into a `vm` context by
`tests-node/support/frontend.js` are attributed too, because the loader gives each
script its `file://` URL as filename. A test that cuts a file with `indexOf` and runs
the text under another name is not attributed, and the file shows 0%: `src/cn.js`,
`src/ide.js`, `src/wm.js` and `tauri/shim.js` still do. Read the per-file rows rather
than the overall percentage.
CI uploads both results as the `coverage-rust-<platform>` and `coverage-unit`
artifacts.

## Zero-footprint Ride

`npm run build:zf` compiles styles and runs `node mk zf`, which writes `_/zf`: the frontend laid out as Dyalog's `RIDEapp`
directory (`index.html` and the other pages at the root, `src/`, `lib/`,
`style/`, `_/version.js`, `_/monaco/` (the editor, stylesheet and workers),
and under `node_modules/` only jquery and toastr), zipped as
`_/tauride-zf-<version>.zip`, which unpacks as `RIDEapp/`. A Dyalog
interpreter started with `RIDE_INIT=HTTP:*:<port>` serves that directory
from `[DYALOG]/RIDEapp` to a web browser, and the page connects back to the
interpreter over a WebSocket on the same port. Putting the tree there is a
build-time concern for whoever assembles a Dyalog installation, not a step
an end user takes; the Tauride installers do not include it. CI's `zf` job
builds the zip and the release job publishes it with the installers.

Testing: `node tools/zf-smoke.js _/zf` serves the tree and loads it in
headless Chrome (`CHROME=<binary>` overrides the browser), printing the
console and failing on an uncaught exception, on a request for a file the
tree lacks, or when the DOM lacks the session tab and the html menu. In
browser mode the page builds its IDE before its WebSocket connects, so no
interpreter is involved.

`node tools/zf-ws-smoke.js _/zf` drives the same tree in headless Chrome
(through the DevTools protocol, so Node 22 or later) against
`tools/fake-ride.js`, a fake interpreter that serves the tree and accepts
the page's WebSocket on one port. Its replies come from the data in
`tools/fake-ride-script.js`: the handshake lines and, for each protocol
message a rule matches by command and payload subset, the messages to send
back. The run connects, types a line into the session and sees the canned
result, opens an editor with Shift+Enter, saves an edit with Escape (the
`SaveChanges` the server receives must carry the edited text), and sets a
preference, checking it in `localStorage` and after a reload. Every wait
polls a DOM or protocol condition with a timeout. CI runs both smokes in the
`zf` job. To cover another exchange, add a rule to the script and a step to
the driver. Both smokes share `tools/zf-chrome.js`, which starts headless
Chrome and speaks the DevTools protocol.

`node tools/zf-real-smoke.js _/zf` checks the tree served by a real
interpreter (`RIDE_TEST_DYALOG`, else `dyalog` on PATH). `[DYALOG]` is
resolved from the real path of the binary, so the script copies the
installation without `RIDEapp` into a temporary directory and points
`RIDEapp` there at the tree. It starts the copy with `ENABLE_CEF=0` and
`RIDE_INIT=HTTP:127.0.0.1:<port>` (loopback only), in the copy's directory so
that a core file is removed with the copy, then in headless Chrome:
- connects;
- executes a line;
- reports an error;
- runs a system command;
- creates, saves and runs a function in the editor;
- opens the tracer on a `⎕STOP`, closes it and resets.
CI runs it in the `ui-linux` job until the `ui-zf` job, which runs the whole
UI suite against a real interpreter (`npm run test:zf`), is blocking. To look at the
page by hand, do the same setup and open `http://localhost:<port>` in a
browser.

`tools/zf-start.sh` does all of this in one command: it rebuilds the bundle,
copies the installation once per checkout to
`~/.cache/tauride-zf`, so two checkouts can serve at once, serves
the bundle on `127.0.0.1:8080` (`--port`, `--public` for every interface),
opens the browser and runs the interpreter in the foreground. On macOS it uses
the Dyalog app's `/usr/local/bin/dyalog` unless `--dyalog` names another. Stop
it with `)off`; Ctrl-C only interrupts APL.

An interpreter serving zero-footprint Ride needs a terminal or an open stdin.
With stdin on `/dev/null` or a closed pipe (a systemd service,
`nohup … < /dev/null`, a container started without `-i`), Dyalog ends a `⍞`
answer in NONCE ERROR and runs it as a new line (#265). It also rejects
ExitMultilineInput at a `∇` prompt (#263). Keep stdin open, for example
`tail -f /dev/null | dyalog …`. The test harness (`tools/zf-serve.js`) gives
it a stdin pipe for the same reason.

In this mode only the serving interpreter is available (no New Session),
preferences live in browser storage, window captions cannot be set, and
floating Trace/Edit windows are not available (`docs/ride_in_the_browser.md`).

## How it works

`tauri/shim.js` is injected into every window showing one of Ride's own pages,
ahead of the page's own scripts. It provides the subset of Node and Electron Ride uses. Its
built-ins that need neither the page nor Tauri (`path`, `querystring`, the
event emitter, the sync bridge's error translation) are in `tauri/shim_core.js`,
which `src-tauri/src/lib.rs` concatenates ahead of `shim.js` with `concat!`, so
the webview still receives one script; the core publishes itself as
`window.__rideShimCore` and `npm run test:unit` loads it with `require`.

| Ride uses | Provided by |
|---|---|
| `require`, `module.exports` | a CommonJS loader over `tauri-modules.js`, which `stage.js` writes with each module (`src/cn.js`, `buffer` and its dependencies) wrapped as a function (`src/cn.js` requires its pure helpers from `src/cn_core.js`, also in the registry): the pages' CSP forbids `eval` |
| `process`, `Buffer`, `__dirname` | startup data from Rust; the `buffer` package |
| `fs`, `path`, `os`, `querystring`, `os-locale` | synchronous calls to Rust (`sync.rs`), JavaScript |
| `net`, `tls` | `net.rs`: tokio sockets and servers; rustls (ring) for TLS. With the system roots the certificate must be valid for the host; with root certificates the connection names, the chain is verified and the name is Ride's own subject check |
| `child_process.spawn` | `proc.rs`: tokio processes |
| `ssh2` | `ssh.rs`: russh (ring). The server's key is checked against `~/.ssh/known_hosts`: a host with another key on record is refused, and a host with none is shown in a native box with the key's fingerprint and recorded when accepted |
| `node-ipc` | Tauri events addressed to window labels (`emitTo`); the main window serves, the others are its clients; no handshake polling. Sends to one window are chained, so they arrive in the order they were made |
| Desktop windows and monitors | `src/wm.js` uses Tauri's window API (below) |
| `@electron/remote`: `getGlobal`, `app`, `shell`, `clipboard` | `winstate.rs` (persistent window geometry), `open_url` |
| `@electron/remote`: `nativeTheme` | `theme.rs` (below) |
| `dialog.*Sync` | `dialog.rs`: GTK dialogs on Linux; task dialogs and the common item dialogs (rfd) on Windows |
| `Menu.popup()` | `menu.rs`: native popup menus |
| APL font list (Preferences > Style) | `fonts.rs`: installed fonts with a glyph, all of one width, for every language-bar character |

Spawned interpreters end with Tauride. On a normal exit, and on a caught
SIGTERM, SIGINT or SIGHUP, `proc::kill_all` ends every spawned process and
what it started. On Windows every spawned process is also in a kill-on-close
job object. On macOS and Linux a detached spawn (an interpreter) runs in a
process group led by a supervisor: a `/bin/sh`, started with SIGHUP, SIGINT
and SIGTERM ignored, reading a pipe whose write end only Tauride holds.
Tauride starts the supervisor first and spawns the interpreter straight into
its group (`setpgid` before exec), so the interpreter is still Tauride's own
child with its pid, exit status, stdio, environment and working directory,
and never runs unwatched; if the supervisor cannot start, or has ended by the
time the interpreter runs, the spawn fails and the group is killed. When
Tauride ends by any means, even SIGKILL or a crash, the pipe reaches end of
input and the supervisor runs `kill -KILL 0`, which ends its own group. That
names no group id, and the id cannot be given to another group while the
supervisor lives, so only the group Tauride created is signalled. A child
caught between fork and exec when Tauride dies holds a close-on-exec copy of
the write end, so the supervisor fires only after that child has joined the
group and exec'd. Once no member but the supervisor is left (`pgrep -g`),
Tauride writes a newline and the supervisor exits without signalling.
A Session ends its interpreter by sending it Exit. If the process the Session
spawned has already exited, as when a launcher such as `mapl` is killed, the
Session's connection has died and it sends nothing, so when its window is
destroyed Tauride kills that Session's groups whose spawned process has exited
(`proc::end_orphans_of`; the spawn's id names the window that asked for it).
Processes Tauride did not spawn, including an interpreter it connected to,
have no supervisor.

Sessions: unlike Electron Ride, which starts another process for each
session, Tauride runs every session in one process, each in its own window,
as VS Code does; the OS lists them as one app's windows (macOS Window menu
and Dock, Windows taskbar, GNOME and KDE task switchers). New Session, New
Session... and a listening session's respawn call `D.wm.newSession(env)`,
which opens a session window (`session_new` in `win.rs`) whose page takes
`env` as its environment overrides (`RIDE_SPAWN`, `RIDE_CONNECT`,
`RIDE_LISTEN`, ...), as the spawned process took its environment. Starting
Tauride again opens a session window in the running one (single-instance
plugin). Session k's window has id k * 1e6 + 1 (label `main` for the
first), and its helper windows (dialog, status, floating
editors, About, ...) ids in its range, so helpers route their messages to
their own session window and close with it. Closing a session window ends that
session; on macOS, Command-W does this when the Session pane has text focus,
using the same confirmation and interpreter shutdown as the window's close button.
Command-Q quits all sessions. The macOS app stays open after its last session
window closes; on other platforms the app exits. Window titles follow the
page's `document.title` (the session caption).

The connection page starts after the session IPC server is listening. Each
session creates its interpreter dialog and Status Output windows
when first needed, then reuses them. The first request waits for that helper's
IPC registration; simultaneous requests share its creation. Interpreter
dialogs are shown in request order, and status output is delivered in order
even when the Status Output window stays hidden. A helper that fails to create
or connect can be retried on the next request. Closing a session closes its
helpers. The frontend has no splash overlay.

The protocol log and Status Output are windows or, if Preferences > General says
so and always in a browser, panes of the session window. `src/log_view.js` and
`src/status_view.js` fill an element with either, which `log.html`, `status.html`
and `src/output_panes.js` provide. `src/message_log.js` keeps the latest messages
for the log on the desktop and in a browser. `ide.deliverStatus` gives the window or
the pane, whichever is in use, the status messages that it does not have yet.

Preferences has no window of its own. In a session it is a pane of the layout;
on the connection page it covers that page. Its tabs are a
second, locked GoldenLayout inside the pane (`src/prf_ui.js`, which also
describes what a tab provides). A floating editor asks its session window to
open it. A change is saved to the preferences when it is made, so there is one
way for a setting to take effect, whether it changes in Preferences, in a menu
or in another window. While Preferences records a shortcut, the macOS
application menu has no shortcuts, as it would take the keystroke first.

Floating editors and tracers are child windows of their session window on
Windows and Linux, which keep them above it. On
macOS they have no parent window, because macOS delivers the pointer events
aimed at a child window on another display than its parent to the window
beneath it. There a floating editor takes its place in the normal window
order, so clicking the session window brings that window in front of it, and
it does not move when the session window moves. Closing a session closes its
floating editors on every platform (`win.rs`, by window id).

On macOS, the Integration menu items and Show Trace/Edit Toolbar act on
whichever session or floating editor/tracer has native focus. Floating windows
propagate the preference to their owning session through the existing IPC path.
These commands and the Inline Tracing commands carry their command code in the
native menu item ID and are sent to the focused webview, even if another session
last installed the application menu. Inline inspection requests from floating
windows are checked by their owning session. The focused session supplies the
inspection items’ enabled state; helper windows disable them and do not change
session preferences.

Mac editing shortcuts and Strong Interrupt use the existing command registry,
Shortcuts preferences and menu DSL. Explicit custom assignments outrank defaults;
empty bindings and live remapping also remove inherited or stale Monaco bindings.
The effective assignments supply both editor bindings and menu accelerators.
Fix, Find, Replace, Command Palette, Toggle Comment, Reformat and Strong Interrupt
route to the eligible focused pane. Strong Interrupt remains available while the
Session is busy; search fields and helper inputs cannot trigger it. Focus changes
install the owning session's configured menu; other sessions cannot replace it.
Windows and Linux keep their previous defaults until physical user testing can
validate proposed platform mappings. See `docs/keyboard_shortcuts.md`.

Windows: `src/wm.js` gives the desktop frontend one window API (create, find,
show/hide/focus/close, size, title, run a script, print, devtools) backed by
Tauri's JS window API (`WebviewWindow`, monitors). Windows are addressed by
label (`main`, `w<id>`) and queries are promises. Label and id mapping, page-URL translation (`ridefile://`) and the placement of a saved window rectangle on the current display are in `src/wm_core.js`, which has no Tauri dependency. Connection-page geometry is
saved through `D.wm.saveLaunchState`. The page reports there that it shows or hides its details before it asks for the new size, and `winstate.rs` stores no width for that window until its width has changed, so that the width of one state is not stored for the other. While a window is maximised, minimised or full screen, its normal geometry stays as it is stored, and a width that the page sets waits until the window is restored (`setContentWidth`), as does a minimum size that is set after it. F12 in Preferences toggles DevTools of the session window. Calls on a window wait until Tauri has created it, and its titles are set one after the other, as Tauri can finish window commands in any order. Content-size requests preserve fullscreen and maximized window
geometry; ordinary windows retain the queued resize and hidden-window handling.
A small plugin (`ride_plugin` in `lib.rs`) injects the shim into
every page of the app, however its window was created, reports page loads, and
attaches `win.rs`'s handling to every window: close requests go to the page
first (Ride's `onbeforeunload`), the main window's geometry is saved, and the
app exits with the main window. `win_op` does what the JS API cannot do to
another window: run a script in it, print it, toggle its devtools, navigate it.

Themes: a colour scheme names its chrome theme, light or dark, and the
session either uses one chosen scheme or follows the OS with a chosen light
and dark scheme (`colourSchemeFollowSystem`, `colourSchemeLight`,
`colourSchemeDark`). `src/prf.js` settles `colourSchemeFollowSystem` when a
profile is first loaded: a new profile follows the OS, and one that already
has preferences keeps the scheme it shows, Default included (`prefs.json`
stores a default value as no key). `src/prf_col.js` sets Electron's
`nativeTheme.themeSource` accordingly: `light` or `dark` for a chosen scheme,
`system` when following the OS. It reads the OS theme from
`systemUsesDarkColors`, which Electron lacks and which leaves the source
alone: the desktop portal's value on Linux, the `AppleInterfaceStyle` user
default on macOS (tao sets a window's theme on `NSApp`, so `NSApp`'s
appearance is Ride's choice) and `AppsUseLightTheme` on Windows. `theme.rs`
keeps the source in `winstate.json` (`themeSource`) and sets
it on every window as it opens, so the title bar, GTK dialogs and the controls
a webview draws natively match the scheme. On macOS and Windows a window with
no theme set follows the OS and reports changes as `ThemeChanged`. GTK3 does
not follow the desktop's dark preference, so on Linux `theme.rs` reads the
XDG desktop portal's `org.freedesktop.appearance color-scheme` and always sets
the theme explicitly; GTK's dark preference is process-wide. An OS change
reaches pages as the `ride-system-theme` event (`nativeTheme` `updated`).
`winstate.json` also records the theme last applied (`theme`): About, the
protocol log, dialogs and Status Output start in it (`src/page_theme.js`)
before their session sends changes. The Linux menu bar is Ride's HTML menu
and takes its colours from the theme sheets.

The theme sheets (`style/less/themes`) map Ride's UI roles onto the Dyalog
brand palette in `brand.less`: `base.less` is the light theme and `dark.less`
overrides it. The built-in Dyalog Light and Dyalog Dark schemes use the same
palette and are the defaults when following the system. Electron Ride 4.8
reads the same `prefs.json`; it ignores the follow-system keys and, not
knowing the Dyalog schemes, keeps its default styling when one is chosen.

Three APL fonts are bundled. `fonts.less` makes APL387 Unicode the font `apl`,
which code has, and APL335 Unicode the font `apl335`, for text with APL
characters in which columns need not line up (`@APL_TEXT_FONT`). APL385
Unicode can be chosen instead of APL387. Preferences > Style offers APL387 and
APL385, and in the desktop app also the installed fonts that `fonts.rs` finds.

The APL font preference (`customAplFont`) is a comma-separated list of names,
or empty for APL387. The name of a bundled font stands for the bundled file,
since an installed font of that name can be another version. The others are
for CSS `local()`. An installed font is stored by its full and PostScript
names: WebView2 matches only those, not family names, and WebKitGTK answers an
unknown name with fontconfig's nearest match. A name that matches no listed
font is flagged. A family is listed only if its upright face nearest regular
weight qualifies, so the stored font never renders bold or italic. The last
scan is kept until the language-bar glyphs change; fonts installed while the
app runs appear after a restart.

The main window collects unsaved-stop counts from floating editors before
requesting a global clear. An editor that closes completes its pending count
request; an unresponsive editor aborts the operation without changing stops.
Save replies carry whether the interpreter already explained a failed save,
so the owning editor can retain its generic error when no explanation exists.

Under Tauri, pasted numbered traditional-function listings are assembled in a
uniquely named temporary variable in `⎕SE` using bounded input commands. The
temporary is erased before `⎕FX` fixes the function in the current namespace.
Replacing or interrupting a transfer schedules cleanup. Losing the connection
mid-transfer can leave the temporary in the remote interpreter's `⎕SE`.

Two channels connect the webview to Rust:

- **Synchronous**: compatibility calls such as `fs.readFileSync` and
  `dialog.showMessageBoxSync` remain synchronous. The shim answers them with synchronous XHR to
  a custom `ridesync://` scheme (`http://ridesync.localhost` on Windows,
  where WebView2 preflights the POST), which Rust serves on the main thread.
- **Asynchronous**: sockets, processes, windows and native services use
  Tauri commands and events (`ride-net`, `ride-proc`, `ride-ssh`, `ride-ipc`,
  `ride-menu`, `ride-page-load`). Desktop errors and confirmations use
  asynchronous native dialogs, presented as window-owned sheets on macOS
  and as GTK boxes owned by the window on Linux. On Windows a box with
  custom buttons is a task dialog owned by the window and run on its own
  thread, so it does not hold up the event loop; plain OK and two-button
  boxes come from tauri-plugin-dialog. File
  pickers and URL/path opening also use asynchronous commands; on Linux a
  picker is a GTK chooser owned by the window, on the main thread. A GTK box
  or chooser is answered from its `response` signal, not a nested `run()`
  loop, so events keep reaching the page while it is open.

A second scheme, `ridefile://`, serves local files to windows Ride points at
a `file://` URL outside the app (3500⌶ writes its HTML to `ib3500.html` in the
config directory, or to an `ib3500-<random>.html` for each of several windows,
which goes when its window closes). All of such a URL after `file://` is the file's path. The
scheme serves only the files a window has been pointed at (`ridefile/allow`,
which `src/wm.js` calls before creating or navigating the window); the two
sides compare canonical paths, so the spelling of a path does not matter.

**Pages that are not Ride's own.** The interpreter is not trusted with the
machine Tauride runs on, and 3500⌶ shows HTML it supplies. Such a page gets
none of the native facilities:

- its window is labelled `x<id>` instead of `w<id>`, and the capability in
  `src-tauri/capabilities/default.json` names only `main` and `w*`, so
  Tauri's own commands (windows, events) are refused;
- the init script defines `window.__RIDE__` and the shim only when the page's
  location is the app's origin (or, in a development build, the development
  server's) and the window is not labelled `x<id>`;
- `ridesync://` and every command of the app answer only a window that is not
  labelled `x<id>` and whose current URL is one of the app's pages (`trusted`
  in `lib.rs`). Tauri alone would count a `ridefile://` page as local;
- `win_op`'s `navigate` points only an `x<id>` window at a page that is not
  the app's;
- a close request for an `x<id>` window closes it, as it has no shim to ask.

View > HTML Output can put the same pages in the session window, in a pane or in
the Session's log. A window's label and URL say nothing about a frame in it, so
such a page is kept out in other ways:

- a `ridesync://` request must carry, in its `Ride-Key` header, a key made at
  startup (`sync_key` in `lib.rs`). The init script declares it as a constant of
  the block that holds the shim, so no page can read it. An element such as an
  image cannot send a header at all;
- the init script runs in the top frame only, as WebView2 runs it in every frame;
- the frame (`src/html_output.js`) is sandboxed without `allow-same-origin`, so
  its page has an opaque origin and cannot read or navigate the session window.
  The sandbox belongs to the frame and still holds when the page redirects;
- Tauri refuses a command from an opaque origin ("Origin header is not a valid
  URL"). Only the sandbox gives this protection. Tauri's key does not: WebView2
  runs Tauri's own startup scripts in frames too, so there a page has
  `window.__TAURI_INTERNALS__` and can read the key from a request that Tauri
  sends;
- `html_frame.html` is what the frame loads. It writes the HTML into itself, and
  its policy lets that HTML run inline script but use only web addresses, and no
  unencrypted WebSocket. `frame-src` in `index.html` lets a frame show only web
  pages and the app's own. The frame page does nothing unless its origin is
  opaque, and it asks for the HTML with a token from its address, so a site the
  frame moves on to is not given it. It also reports the page's height and the
  keys pressed in it. The page can forge both, so the keys do no more than close
  the pane that shows the page.

In browser-only Ride Dyalog accepts no new connection during a session. There
`src/init.js` loads `html_frame.html` in a hidden frame before it connects, and
that page opens the others from a copy of itself in memory. It has to be that
page which opens them, as a `blob:` page takes the policy of the page that
navigates to it.

Text from the interpreter that reaches markup (dialog options, workspace
explorer names, remembered task dialog keys) is escaped where it is inserted.
GoldenLayout's tab and drag-proxy titles are set as text (`src/ide.js`), and
toasts escape their message and title (`toastr.options.escapeHtml` in
`src/pre_init.js`); a toast built from elements opts out for itself.

Every page but `html_frame.html` states `script-src 'self'`, so markup that
does reach a page cannot run script: a script element with text, an event
handler attribute and a `javascript:` URL are all refused. The pages therefore
carry no inline script of their own; what each needs is a file under `src/`
(`*_page.js`, `browser_globals_*.js`, `monaco_globals.js`).
`tests-node/page-script-policy.js` checks every page, and
`test/script-policy.js` checks the running windows.

Ride's frontend changes:

- Window management goes through `src/wm.js` (`init.js`, `ipc.js`, `util.js`,
  `ide.js`, `abt.js`, `km.js`, `ed.js`, `cn.js`, `se.js`, `prf_*.js`,
  `dialog.html`, `status.html`); queries such as a window's bounds are now
  promises.

- `dialog.html`, `status.html`: a top-level `ipc` renamed `nodeIpc`; on
  Linux wry defines `window.ipc`, and the duplicate declaration rejected the
  whole script.
- `about.html`, `log.html` and `status.html` share the text controls of
  `src/diagnostic.js`. On Windows its Find button opens the Find bar of
  WebView2 through the command `find_bar`, as F3 and Ctrl+F do by themselves.
  WKWebView and WebKitGTK have no such bar, and a page in a browser cannot open
  the browser's, so the page has a Find of its own there. It also serves where
  the WebView2 runtime is too old to open its bar on request, and in the panes
  (`src/output_panes.js`), as the bar would search the whole session window.
- `log.html` and `status.html` have the font size of the session.
  `src/font_size.js` in the session window sends it to them, with the shortcuts
  that change it, and runs the commands that keys and the wheel stand for there.
- `dialog.html` sizes its hidden window to its content before showing it. A
  hidden WebKitGTK view reports `innerWidth` 1, so the page is laid out at the
  window's inner width rather than its own, and the window follows later
  changes in the content's height, such as Font Awesome's icons arriving.
  `src/util.js` sends the next request only once the previous reply's hide
  has finished, so that the hide cannot land after the next show
  (`test/dialog-layout.js`).
- `src/menu.js`: the HTML menu under Tauri.
- `src/init.js`: `RIDE_JS` files run through `D.wm.current().eval`, as Tauri
  pages cannot load `file://` scripts.
- `src/abt.js`: About reports Tauri and the webview instead of Electron,
  Chrome and Node.

## Silent execute

`src/silex.js` runs an APL expression through an ordinary `Execute` and keeps
it out of the Session (`D.silex(expr)` resolves its value as `⎕JSON` sees it;
`D.runSilex(expr)` is what `=SILEX(...)` menu entries and `<SILEX(...)>` PF
keys call). The expression is wrapped in an anonymous dfn that writes one line,
a random tag followed by JSON, with `⍞←` so `]box` and `]rows` leave it alone;
the session folds that line at its width and the core rejoins it. A system
command cannot run inside the dfn, so `D.silex(line, { raw: true })` sends the
line as typed and resolves at the next prompt, rejecting with its first error
line; notebooks prepare the session this way.

`ide.js` passes every received message through the core before dispatch. From
the `Execute` to the next non-zero prompt it drops the echo, output, errors and
busy prompt; other messages, such as `OpenWindow` from `⎕ED`, pass through. The
IDE's own sends go through the core too: while a query is in flight, anything
that resumes the interpreter waits, or its output would be taken for the
query's, and a later query waits for the prompt it ends in. `SetThread` waits
too but ends in `ReplySetThread`, not a prompt. Interrupts pass straight through and end the query. A `⍞` or `⎕` prompt
raised by the query is never shown; the core ends it with a strong interrupt, as
a weak one does not end `⍞` input. The agent tap sees traffic before the core
filters it, so it asks `D.silexClaims` and skips the query's messages.

While a query runs the status bar says Busy and `=SILEX` items are unavailable,
unless it is a query of Ride's own with `{ background: true }`, such as the one that
the Token Pool pane repeats.
On macOS, `=SILEX` items carry `:SILEX` in their native menu ID: `menu.rs` greys
them by it, but their clicks stay with the window that
installed the menu, which alone holds the expression. Floating windows hand the
expression to the main window. As the output of the query is dropped, an
expression that is to print does so from another thread, with `{⍞←⍵}&`; the
Session keeps what is typed when such output arrives. Silent execute needs a Dyalog 18.0 or later
Unicode interpreter (the wrapper uses `⎕JSON`'s HighRank option); otherwise a
menu entry runs its expression visibly.

## Inline tracing

Use **Action → Inline Tracing → Next Primitive** (the existing Ctrl+Alt+Enter
shortcut) to start or advance inline tracing. The same submenu is available in
the native tracer context menu. While paused within an expression, it offers
Left Argument, Current Function, Right Argument and Axis Specification, followed
by Previous Result and the previous arguments, function and axis.

These commands open Dyalog’s existing `]IT` inspection windows. Opening a view
again brings its existing window forward, and its contents update as execution
advances. An argument or result that is unavailable is shown as `<no value>`.
Next Primitive also works while an inspection window has focus. Inspection
windows keep the edit toolbar hidden and use the full pane for their values.

Inspection commands preserve unfinished Session input and selection. They are
unavailable while the interpreter is running, accepting input, or processing
another command. The commands have no additional default shortcuts. Saved
custom menus remain unchanged; the commands can be added through Preferences.

## Integration port

Any local tool, such as an agent like Claude Code, can work in the same
session as you: it runs lines at your prompt, drives your tracer, and reads
what you typed and what the interpreter answered. Tauride stays the only
thing talking to the interpreter; the tool attaches to Tauride over a local
socket. The design and the wire format are in `integration.md`.

**Switching on.** Off by default. Per session, the Integration menu offers
one of three levels as radio items. *Off* closes the socket. *Read Only*
opens the socket and the transcript; a client can read the session (status,
tail, windows, window text, stack, value, last error, wait) but not change
it. *Full Control* also lets the client execute, answer prompts, interrupt,
edit, save and trace. *Confirm Each Action*, a checkbox in the same menu, is
enabled under Full Control only. The same choice and checkbox are under
Integration on the General tab of Preferences. `RIDE_AGENT=1` (read only) or
`RIDE_AGENT=control` in the environment sets the level when Tauride starts;
after that the menu drives it. Choosing Off closes the socket and drops the
client.

The level is kept in the preferences `agent` and `agentControl`:
`agentControl` set is Full Control, otherwise `agent` set is Read Only,
otherwise Off. Menus saved before the radio items existed may still list
the commands `AGO` and `AGC`, which toggle `agent` and `agentControl` as
checkboxes. The radio items are `AGN` (Off), `AGR` (Read Only) and `AGF`
(Full Control); Confirm Each Action is `AGK`.

With *Confirm Each Action* enabled, disconnecting the client or leaving Full Control
cancels actions still awaiting confirmation or IDE readiness and dismisses their
toasts. Reconnecting or restoring control requires a fresh request. Actions
already sent to the interpreter continue normally.

**Where things are.** Under the Ride config directory
(`$XDG_CONFIG_HOME/Ride-4.8`, `~/.config/Ride-4.8` by default):

- the socket, `agent/<session>.sock`: `main.sock` for the first session
  window, `w<id>.sock` for the others. Unix domain socket, directory 0700,
  file 0600, removed when the session closes.
- the transcript, `sessions/<session>-<appid>.jsonl`: one JSON event per
  line (`input` with `origin: human | agent`, `output`, `error`, `prompt`,
  `window`, `stack`, `agent`), each with a `seq` and a timestamp, appended
  while observing and rotated once to `.1` at 32 MB. It is an ordinary
  file: `tail -f` it, or `jq` it afterwards to see who did what.

**The CLI.** `tools/tauride-mcp/tauride-mcp.js` is a Node script with no
dependencies. It talks to `--socket`, else `$TAURIDE_SOCKET`, else the
socket of `--session` (default `main`) in the config directory.

    node tools/tauride-mcp/tauride-mcp.js status
    node tools/tauride-mcp/tauride-mcp.js exec '⍳5'
    node tools/tauride-mcp/tauride-mcp.js watch           # events as they arrive
    node tools/tauride-mcp/tauride-mcp.js windows         # open editors and tracers

Run it without arguments for the full list (`answer`, `interrupt`, `tail`,
`window-text`, `edit`, `save`, `stops`, `trace`, `stack`, `value`, `wait`).
Exit status 0 is success, 1 means the line ended in an APL error, 2 anything
else, with the reason on stderr.

**Claude Code.** The same script serves MCP over stdio. From the Tauride
checkout:

    claude mcp add tauride -- node tools/tauride-mcp/tauride-mcp.js mcp

(use the absolute path to the script if you add it from elsewhere). Claude
gets one tool per request: `execute`, `answer`, `interrupt`, `tail`,
`status`, `windows`, `window_text`, `edit`, `save`, `stops`, `trace`,
`stack`, `value` and `wait_for_input`. The last one blocks until you enter a
line in the session, optionally one starting with a prefix, for up to five
minutes by default. The convention is to address the agent from the session
itself: type `⍝ Claude: have a look at foo`, and an agent waiting on
`wait_for_input` with prefix `⍝ Claude:` wakes with that line, so you can
tell Claude to wait for instructions in the session instead of polling.

**Confirm mode.** With *Confirm Each Action* on, every control request
except an interrupt shows a toast with the request text and Run / Deny
buttons. No answer within 60 seconds is a deny; a denied request fails with
`denied`. Interrupts are never gated, so you can always have the agent stop
a loop.

**Agent lines in the session.** A line the agent entered is echoed like any
other, with a `◆` in the margin and a muted background, so the session
itself shows who typed what; the transcript records it as `origin: agent`,
and a function the agent saved as a `window` event with `event: save` and
`origin: agent`.

**Limits.**

- On Windows the port is a loopback TCP socket instead of a Unix socket:
  `agent/<session>.port` holds `127.0.0.1:<port> <token>`, the client's first
  frame must be `{"auth": "<token>"}`, and the CLI reads the `.port` file
  itself (or `TAURIDE_SOCKET=tcp://127.0.0.1:<port>?token=<token>`).
- One agent per session: a second connection is answered `busy` and closed.
  Sessions are independent, so each can have its own agent. One request in
  flight per session; a second while one is running also gets `busy`.
- Output attribution is best effort. The interpreter does not tag output by
  request, so `execute` reports what arrived between its echo and the
  prompt's return; output from other threads (`&`) interleaves. Results are
  capped at 200 lines or 64 KB with `truncated: true`; the rest is in the
  transcript.
- The whole feature is gated on `window.__RIDE__`; the browser build does
  not have it.

## Status

Verified against Dyalog 20.0 on Linux (Hyprland): spawning an interpreter,
connecting to a serving one, connecting and starting through SSH, TLS
(against `openssl s_server`), executing APL, docked and floating editors,
`RIDE_EDITOR`, Preferences, About, the protocol log, 3500⌶,
native message boxes and popup menus, window geometry.

Not done or not yet checked interactively:

- Windows: checked that the app starts, the sync bridge, prefs (in
  `%APPDATA%\Ride-4.8`), helper windows, `ridefile://`, native message and
  file dialogs, process `kill`, finding interpreters in the registry
  (`execSync`), and starting Dyalog 21.0 and executing APL work.
- Native dialogs on macOS fall back to the webview's `alert`/`confirm`/
  `prompt`, and process `kill` is not implemented there.
- The application menu is Ride's HTML menu, not a native one.
- Drag and drop, printing, and clicking popup-menu items need checking by
  hand.

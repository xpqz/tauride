# Zero-footprint UI Suite Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Run the existing UI suite (`test/*.js`) against zero-footprint Ride served by a real Dyalog, through a Playwright-backed harness, locally and in CI.

**Architecture:** `RIDE_TEST_TARGET=zf` makes `test/_tauri.js` export `ZfApplication` (new, `test/_zf.js`) under the name `TauriApplication`. `ZfApplication` starts a fresh interpreter serving `_/zf` over HTTP for each app start (via `tools/zf-serve.js`, extracted from `tools/zf-real-smoke.js`), opens a Playwright page in a fresh context, and offers the WebdriverIO client surface the tests use. Tests that need Tauri are wrapped in gates from `test/_target.js` and are skipped under zf. The input helpers in `test/_utils.js` map to Playwright's keyboard and mouse under zf.

**Tech Stack:** Node 22, AVA 6, `playwright` (library, system Chrome via `channel: 'chrome'` or `CHROME`), Dyalog 21.0, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-06-zf-ui-suite-design.md`

## Global Constraints
- One body of tests: no test body is copied for the zf target.
- Under zf, a test that cannot apply is skipped by a named gate, never passed by an early return.
- Each app start gets a fresh interpreter and a fresh browser context (clean `localStorage`).
- The interpreter listens on `127.0.0.1` only (`RIDE_INIT=HTTP:127.0.0.1:<port>`), with `ENABLE_CEF=0` and `TRACE_ON_ERROR=1`.
- No Playwright browser download: use the system Chrome (`channel: 'chrome'`), or `CHROME=<binary>` as `executablePath`.
- `npm test` and the Tauri target behave exactly as today when `RIDE_TEST_TARGET` is unset.
- Commits: short imperative summary and a body saying why; no attribution; never `--no-verify`.
- Keep it small: no test machinery beyond what a task names (the user's standing rule).

## Review Focus
1. A test that silently passes under zf because a Tauri-only call is caught or skipped inside its body. Gates must sit at test registration.
2. An interpreter or Chrome left running after a failing test, a timeout or Ctrl-C. `stop()` and process-exit cleanup must end both.
3. `execute` argument passing: element references from `$()`, multiple arguments and async functions must behave as under WebdriverIO.
4. Preferences from the `prefs` option reaching `localStorage` before the page's scripts run.
5. The zf run reporting green while running far fewer tests than expected. The runner's floor must fail it.

---

### Task 1: Extract the interpreter server

**Files:**
- Create: `tools/zf-serve.js`
- Modify: `tools/zf-real-smoke.js` (use it; behaviour unchanged)
- Test: `tests-node/zf-serve.js`

**Interfaces:**
- Produces:
  - `resolveLauncher(env = process.env): string`, the real path of `RIDE_TEST_DYALOG` or `dyalog` on PATH;
  - `copyInstallation(launcher: string, bundle: string): { dir: string, launcher: string, remove(): void }`, which copies `dirname(launcher)` without `RIDEapp` into a temp dir and symlinks `RIDEapp` to `bundle`;
  - `startInterpreter(copy, { port }): Promise<{ child, base: string, output(): string, stop(): void }>`, which spawns detached, rejects on spawn error, resolves once `base` answers HTTP 200 within 20 s, and makes `stop()` SIGKILL the group (idempotent).

- [ ] **Step 1:** Write `tests-node/zf-serve.js`.
  - `copyInstallation` on a temp fixture dir with `RIDEapp/x`, `mapl` and `sub/y` gives a copy with `mapl`, `sub/y` and a `RIDEapp` symlink to the bundle, and `remove()` deletes it.
  - `startInterpreter` with a fixture launcher (a Node script that serves HTTP 200 on the port it reads from `RIDE_INIT`) resolves, and `stop()` ends it.
  - A non-executable launcher rejects with `cannot run the interpreter`.
- [ ] **Step 2:** Run `node --test tests-node/zf-serve.js`. It fails: the module is missing.
- [ ] **Step 3:** Implement `tools/zf-serve.js` by moving the logic out of `tools/zf-real-smoke.js`. Switch the smoke to it.
- [ ] **Step 4:** Run `node --test tests-node/zf-serve.js`, `npm run lint`, and `npm run build:zf && RIDE_TEST_DYALOG=/usr/local/bin/dyalog node tools/zf-real-smoke.js _/zf` on macOS. All pass.
- [ ] **Step 5:** Commit: "Move the zero-footprint interpreter server into tools/zf-serve.js".

### Task 2: ZfApplication and its client

**Files:**
- Create: `test/_zf.js`
- Modify: `package.json`, `package-lock.json` (add `playwright` to devDependencies; validate with a clean `npm ci`)
- Test: `tests-node/zf-harness.js`

**Interfaces:**
- Consumes: `tools/zf-serve.js` (Task 1).
- Produces: `class ZfApplication`, with constructor `(options)` taking the same option names as `TauriApplication`.
  - `start(): Promise<this>`. It is shared by repeated calls, as #257 made `TauriApplication.start()`. It waits for `D.ide.connected && D.ide.promptType === 1` and `D.ide.wins[0]`.
  - `stop(): Promise<void>`, idempotent. It closes the context and calls the interpreter's `stop()`.
  - `isRunning(): boolean`.
  - `output: string`, holding interpreter output and page console lines.
  - `client`, a WebdriverIO-shaped object:
    - `execute(fn, ...args)`: the function source is evaluated in the page with the args. A `$()` element arg is passed as its selector and resolved with `document.querySelector`. The function's promise is awaited.
    - `waitUntil(fn, { timeout = 10000, interval = 100, timeoutMsg })`;
    - `getWindowHandle()` returns `'main'` and `getWindowHandles()` returns `['main']`;
    - `switchToWindow(h)` throws `zero-footprint Ride has one page; '${h}' does not exist` for any other handle;
    - `$(selector)` returns `{ selector, click(), waitForDisplayed({ timeout, reverse }), waitForExist({ timeout, reverse }), isDisplayed(), getValue() }`, and `$$(selector)` returns an array of those;
    - `getUrl()`.
  - `ZfApplication.zf = true`, which the input helpers in Task 5 test for.
  - Options: `prefs` (a flat key → string object, default `{ sqp: '0' }` as in `TauriApplication`, `null` for none) is written to `localStorage` by `context.addInitScript` before the page loads. `src: 'cn'`, `RIDE_CONNECT` and `connections` throw `zero-footprint Ride has no connection screen`.
  - One Chrome per process (lazy), closed on process exit and on SIGINT/SIGTERM. One installation copy per process, removed on exit.

- [ ] **Step 1:** Write `tests-node/zf-harness.js` against a static page and a fixture interpreter. Reuse Task 1's fixture launcher, extended to serve a page that defines a minimal `D.ide`. Skip it when Chrome is absent. It covers:
  - `execute` with two args and with an async function;
  - `$('#x').click()`;
  - `waitUntil` timing out with `timeoutMsg`;
  - `prefs` present in `localStorage` at page start;
  - `start()` called twice yielding one interpreter;
  - `stop()` leaving no fixture process.
- [ ] **Step 2:** Run it. It fails: `test/_zf.js` is missing.
- [ ] **Step 3:** Implement `test/_zf.js` and add the dependency.
- [ ] **Step 4:** Run the test, `npm run lint` and `npm run test:unit`. All pass.
- [ ] **Step 5:** Commit: "Add a Playwright harness for zero-footprint Ride".

### Task 3: Target switch, gates and runner

**Files:**
- Create: `test/_target.js`, `tools/test-zf.js`
- Modify: `test/_tauri.js` (export switch), `package.json` (`"test:zf": "node tools/test-zf.js"`), `tauri/README.md` (Tests section)
- Test: `tests-node/zf-target.js`

**Interfaces:**
- Produces:
  - `test/_target.js` exports:
    - `target`: `'zf'` when `process.env.RIDE_TEST_TARGET === 'zf'`, else `'tauri'`;
    - `tauriOnly(test)`: returns `test.skip` under zf, else `test`, for tests that need native windows, menus, dialogs, processes, OS focus or Tauri commands;
    - `zfFailing(test)`: returns `test.failing` under zf, else `test`, for a test that fails under zf because of a filed zero-footprint bug, named in a comment.
  - `test/_tauri.js`: `module.exports.TauriApplication` is `require('./_zf').ZfApplication` when the target is zf.
  - `tools/test-zf.js`:
    - runs `npm run build:zf`, then AVA with the same flags as `tools/test-tauri.js` and `RIDE_TEST_TARGET=zf`;
    - tees the output;
    - fails if `(\d+) tests? passed` is below `ZF_MIN_PASSED`. That constant lives in `tools/test-zf.js` and is set in Task 4 to the count reached there.

- [ ] **Step 1:** Write `tests-node/zf-target.js`:
  - `tauriOnly(test)` is `test` with the variable unset and `test.skip` under zf;
  - `zfFailing` likewise;
  - requiring `test/_tauri.js` under zf yields `ZfApplication`.
- [ ] **Step 2:** Run it. It fails.
- [ ] **Step 3:** Implement. Document `npm run test:zf` in `tauri/README.md`: what it runs, the interpreter it needs and what the gates mean.
- [ ] **Step 4:** Run `node --test tests-node/zf-target.js`, `npm run lint` and `npm run test:unit`. All pass.
- [ ] **Step 5:** Commit: "Select the zero-footprint target with RIDE_TEST_TARGET=zf".

### Task 4: Gate the suite and make the zf run green

**Files:**
- Modify: `test/*.js` (wrap registrations with `tauriOnly` or `zfFailing`), `tools/test-zf.js` (`ZF_MIN_PASSED`)

**Interfaces:**
- Consumes: Tasks 2–3.

- [ ] **Step 1:** Run `RIDE_TEST_DYALOG=/usr/local/bin/dyalog npm run test:zf` on macOS and record the failures.
- [ ] **Step 2:** For each failing test, decide.
  - If it uses native input, extra windows, native menus or dialogs, process control, OS focus or `__TAURI_INTERNALS__`, wrap its registration in `tauriOnly`. Its input may become available in Task 5.
  - If it fails because of a zero-footprint bug, file an issue and use `zfFailing` with the issue number in a comment.
  - If the harness is wrong, fix `test/_zf.js` and add a case to `tests-node/zf-harness.js`.
- [ ] **Step 3:** Rerun until there are no failures. Set `ZF_MIN_PASSED` to the passed count.
- [ ] **Step 4:** Run `npm test -- test/se.js test/ed.js` on macOS (Tauri target unchanged) and `npm run lint`. Both pass.
- [ ] **Step 5:** Commit: "Gate the Tauri-only UI tests for the zero-footprint target".

### Task 5: Keyboard and mouse under zf

**Files:**
- Modify: `test/_utils.js` (`keys`, `typeText`, `click`, `clickAt`, `moveTo`, `drag`), `test/*.js` (remove `tauriOnly` where input was the only reason), `tools/test-zf.js` (raise `ZF_MIN_PASSED`)
- Test: `tests-node/zf-keys.js`

**Interfaces:**
- Produces: `zfKeySequence(keys: string[]): Array<{ press: string } | { down: string } | { up: string } | { type: string }>`, exported from `test/_zf.js`. It has the same semantics as `send_keys` in `src-tauri/src/ui_tests.rs`: a modifier is held until the end, a special key is clicked, and other characters are typed. It maps these WebdriverIO keys: Enter ``, Escape ``, Tab ``, Backspace ``, Delete ``, Home ``, End ``, PageUp ``, PageDown ``, arrows ``–``, Shift ``, Control ``, Alt ``, Command ``, F1–F12 ``–``. Any other private-use character throws `Unsupported WebDriver key U+XXXX`.

- [ ] **Step 1:** Write `tests-node/zf-keys.js`:
  - `[Key.Command, 'q']` gives `[{down:'Meta'},{press:'q'},{up:'Meta'}]`;
  - `['ab', Key.Enter]` gives `[{type:'a'},{type:'b'},{press:'Enter'}]`;
  - `''` throws.
- [ ] **Step 2:** Run it. It fails.
- [ ] **Step 3:** Implement `zfKeySequence`. Make the `_utils.js` helpers use the page's keyboard and mouse when `client.zf` is set, with coordinates in page CSS pixels. Remove `tauriOnly` from tests whose only native need was input, and rerun `npm run test:zf`. Gate or file what fails, as in Task 4.
- [ ] **Step 4:** Run `node --test tests-node/zf-keys.js`, `npm run test:zf`, `npm test -- test/ed.js test/se.js` and `npm run lint`. All pass. Raise `ZF_MIN_PASSED` to the new count.
- [ ] **Step 5:** Commit: "Drive keyboard and mouse through Playwright under the zero-footprint target".

### Task 6: CI job

**Files:**
- Modify: `.github/workflows/tauri.yml` (new `ui-zf` job; remove the `Zero-footprint Ride against Dyalog` step from ui-linux), `tauri/README.md`

**Interfaces:**
- Consumes: `npm run test:zf` (Tasks 3–5).

- [ ] **Step 1:** Add `ui-zf` on `ubuntu-24.04`:
  - the Dyalog download, cache and install steps copied from ui-linux, with the same `DYALOG_VERSION`/`DYALOG_SHA256`;
  - Node, `npm ci`, `npm run css`;
  - `RIDE_TEST_DYALOG=$(command -v dyalog) npm run test:zf`;
  - `continue-on-error: true`, with a comment that it becomes blocking after three green main runs.
- [ ] **Step 2:** Remove the smoke step from ui-linux. Keep `tools/zf-real-smoke.js` for local use, and update the README.
- [ ] **Step 3:** Push to main after review. The `ui-zf` job must pass on the first main run, or the failure is fixed before anything else.
- [ ] **Step 4:** Commit: "Run the UI suite against zero-footprint Ride in CI".

# Run the UI suite against zero-footprint Ride

## Intent

Zero-footprint Ride (the `_/zf` bundle a Dyalog interpreter serves to a browser) must never break. Today CI checks it with two smokes, one against a fake interpreter and, from #261, one against a real one. The full UI suite (49 files in `test/`, about 200 tests) runs only against the Tauri app. Most of those tests exercise the shared frontend, which zero-footprint Ride runs too. The goal is to run the UI suite against zero-footprint Ride, served by a real interpreter, as a matter of course in CI.

## Goals
- The existing UI tests run against zero-footprint Ride with no copy of their bodies: one test, two targets.
- Each test that cannot apply in a browser says why, and is reported as skipped there, not silently passed.
- CI runs the zero-footprint target on Linux on every push, and the job blocks once it is green.

## Non-goals
- Testing native behaviour in the browser: floating windows, native menus and dialogs, process reaping, window geometry and OS focus.
- Running the zero-footprint target in CI on macOS or Windows. It runs locally on any platform that has Chrome and Dyalog.

## Anti-goals
- A second, parallel set of tests that drifts from the Tauri one.
- A green zero-footprint job that skips most of the suite: the run prints how many tests ran and skipped, and a floor on the number that ran fails the job if it drops.

## Approaches
1. **Same tests, second harness (chosen).** A Playwright-backed `ZfApplication` offers the surface tests already use from `TauriApplication`. `RIDE_TEST_TARGET=zf` selects it. Tests that need Tauri declare it and are skipped in the browser. One body of tests; the cost is emulating the part of WebdriverIO's client the tests use.
2. **A separate Playwright suite.** Port the browser-relevant tests to `@playwright/test`. Simpler to start, but two copies drift.
3. **WebdriverIO driving Chrome.** The tests already speak WebdriverIO, so chromedriver would need the least emulation. Not chosen: the user asked for Playwright.

## Design (as decided)
- **Target switch.** `RIDE_TEST_TARGET=zf` makes `test/_tauri.js` hand out `ZfApplication` (in `test/_zf.js`) wherever tests construct `TauriApplication`. `npm run test:zf` builds the bundle (`npm run build:zf`) and runs the suite with that target, serially, as `npm test` does.
- **Interpreter.** As in `tools/zf-real-smoke.js`: copy the installation once per run without `RIDEapp`, point `RIDEapp` at `_/zf`, and start a fresh interpreter (`RIDE_INIT=HTTP:*:<port>`, `ENABLE_CEF=0`) for each app start, so tests stay isolated as they are with Tauri. `stop()` ends its process group.
- **Browser.** One Playwright Chromium per run and one page per app start, in a fresh browser context, so `localStorage` preferences start clean. The harness's `prefs` option is written into the context's storage before the page loads.
- **Client surface.** `client.execute(fn, ...args)` maps to `page.evaluate`, `waitUntil` to a poll with the same timeout semantics, and `getWindowHandle(s)`/`switchToWindow` to the single page. That covers most calls in the suite (914 `execute`, 311 `waitUntil`).
- **Capability gating.** A shared module exports gates such as `needsNative`, `needsFloating`, `needsNativeMenu`, `needsNewSession` and `needsProcessControl`, used like the existing `macTest`/`posixTest`. Under the zf target each gate skips with its reason; under Tauri it behaves as today.
- **Native input.** Phase 2 maps the harness's `ui_test_keys`, `ui_test_click` and `ui_test_drag` helpers to Playwright's keyboard and mouse, so the many key-driven tests (ed, se, mac-shortcuts) can run where the behaviour is the frontend's own.
- **CI.** A `ui-zf` job on ubuntu-24.04 installs Dyalog as ui-linux does, caches Playwright's Chromium, and runs `npm run test:zf`. It runs with `continue-on-error` until it has been green on main for a few runs, then blocks. It replaces the `zf-real-smoke` step.

## Phases
1. Harness, target switch and gates. The suite runs under `RIDE_TEST_TARGET=zf`, with every test that uses native input, extra windows or Tauri commands gated. Fix or file what fails.
2. Playwright keyboard and mouse behind the input helpers. Ungate the tests that then work.
3. The `ui-zf` CI job, then blocking.

## Left to the builder
- Exactly which tests each gate covers, decided by running them.
- How the run reports its ran/skipped counts and where the floor lives.
- Whether Playwright's own test runner is used anywhere. The plan assumes the `playwright` library under AVA.
- Where a test fails under zf because of a real zero-footprint bug: file an issue and keep the test, marked `test.failing` under zf only.

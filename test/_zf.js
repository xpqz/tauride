// The UI suite's application for zero-footprint Ride: the browser-only bundle
// served by a Dyalog interpreter on loopback and driven in Chrome through
// Playwright. Its client implements the subset of the WebdriverIO client the
// tests use. Each start has its own interpreter and browser context; the
// process shares one Chrome and one installation copy.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { resolveLauncher, copyInstallation, startInterpreter } = require('../tools/zf-serve');

const OUTPUT_LIMIT = 24000;
const WAIT = 10000;
const delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

let browser; // a promise of the process's Chrome
let copy; // the process's installation copy
const interpreters = new Set();
let hooked;

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

const launchBrowser = () => {
  if (!browser) {
    // eslint-disable-next-line global-require -- loaded only when a zero-footprint app starts
    const { chromium } = require('playwright-core');
    const options = { headless: true, handleSIGINT: false, handleSIGTERM: false };
    if (process.env.CHROME) options.executablePath = process.env.CHROME;
    else options.channel = 'chrome';
    browser = chromium.launch(options);
    browser.catch(() => { browser = null; });
  }
  return browser;
};

const installation = () => {
  // eslint-disable-next-line no-use-before-define
  if (!copy) copy = copyInstallation(resolveLauncher(), ZfApplication.bundle);
  return copy;
};

// Installed by the first start, so a process that never starts a
// zero-footprint app keeps its own signal handling. Playwright ends its
// Chrome when the process exits.
const installHooks = () => {
  if (hooked) return;
  hooked = true;
  process.on('exit', () => {
    interpreters.forEach((apl) => apl.stop());
    if (copy) copy.remove();
  });
  // The interpreters are ended at once, so a second signal can exit without
  // waiting for the asynchronous shutdown.
  let signalled;
  const onSignal = async (signal) => {
    if (signalled) process.exit(signal === 'SIGINT' ? 130 : 143);
    signalled = true;
    interpreters.forEach((apl) => apl.stop());
    await ZfApplication.shutdown(); // eslint-disable-line no-use-before-define
    process.exit(signal === 'SIGINT' ? 130 : 143);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
};

const stopInterpreter = (apl) => new Promise((resolve) => {
  interpreters.delete(apl);
  if (apl.child.exitCode !== null || apl.child.signalCode !== null) { resolve(); return; }
  apl.child.once('exit', resolve);
  apl.stop();
});

// WebDriver key code points as Playwright key names. A modifier is held
// until the end of the sequence, as the Tauri target's ui_test_keys holds it.
// This map accepts keys that send_keys in src-tauri/src/ui_tests.rs does not
// (the arrows, Home, End, PageUp, PageDown, Delete, F1 and F3 to F11), and
// send_keys accepts Return (U+E006), which this map does not; a test uses
// only keys that both accept.
const MODIFIERS = {
  '\uE008': 'Shift', '\uE009': 'Control', '\uE00A': 'Alt', '\uE03D': 'Meta',
};
const SPECIAL = {
  '\uE007': 'Enter',
  '\uE00C': 'Escape',
  '\uE004': 'Tab',
  '\uE003': 'Backspace',
  '\uE017': 'Delete',
  '\uE011': 'Home',
  '\uE010': 'End',
  '\uE00E': 'PageUp',
  '\uE00F': 'PageDown',
  '\uE012': 'ArrowLeft',
  '\uE013': 'ArrowUp',
  '\uE014': 'ArrowRight',
  '\uE015': 'ArrowDown',
};
for (let i = 1; i <= 12; i += 1) SPECIAL[String.fromCharCode(0xE030 + i)] = `F${i}`;

// The steps of a WebDriver key sequence, with the semantics of send_keys in
// src-tauri/src/ui_tests.rs: a modifier is held until the end, a special key
// is pressed, and another character is pressed under a modifier and typed
// otherwise.
function zfKeySequence(keys) {
  const steps = [];
  const held = [];
  keys.forEach((value) => {
    for (const ch of value) {
      if (MODIFIERS[ch]) {
        steps.push({ down: MODIFIERS[ch] });
        held.push(MODIFIERS[ch]);
      } else if (SPECIAL[ch]) {
        steps.push({ press: SPECIAL[ch] });
      } else if (ch >= '\uE000' && ch <= '\uF8FF') {
        throw new Error(`Unsupported WebDriver key U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`);
      } else {
        steps.push(held.length ? { press: ch } : { type: ch });
      }
    }
  });
  held.reverse().forEach((key) => steps.push({ up: key }));
  return steps;
}

// Ride applies some edits, such as a prefix-key substitution, in a timer after
// the keystroke. Each step is followed by a pause, so the next key, in this
// call or the next, lands after that edit, as typed keys do.
const KEY_INTERVAL = 20;

// A letter or digit pressed under a modifier is its physical key, as on the
// Tauri target, so that Shift gives the shifted character: Playwright types a
// single-character key name literally. Only letters and digits are mapped;
// another character under Shift is sent unshifted.
const physicalKey = (key) => {
  if (/^[a-z]$/.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  return key;
};

// Plays a key sequence on the page's keyboard. Held modifiers are released
// even when a step fails, so the next sequence starts with none held.
async function zfKeys(page, keys) {
  const steps = zfKeySequence(keys);
  const down = [];
  try {
    for (const step of steps) {
      if (step.down) {
        await page.keyboard.down(step.down);
        down.push(step.down);
      } else if (step.up) {
        await page.keyboard.up(step.up);
        down.splice(down.lastIndexOf(step.up), 1);
      } else if (step.press) {
        await page.keyboard.press(physicalKey(step.press));
      } else {
        await page.keyboard.type(step.type);
      }
      await delay(KEY_INTERVAL);
    }
  } finally {
    for (const key of down.reverse()) await page.keyboard.up(key).catch(() => {});
  }
}

// WebdriverIO's element-with-text selectors, `tag=text` and `tag*=text`
// (an `a` without a tag), as Playwright XPath selectors; other selectors are
// CSS and pass through.
const xpathLiteral = (text) => {
  if (!text.includes('"')) return `"${text}"`;
  if (!text.includes("'")) return `'${text}'`;
  return `concat(${text.split('"').map((part) => `"${part}"`).join(', \'"\', ')})`;
};
const locatorSelector = (selector) => {
  const m = /^([a-zA-Z][\w-]*)?(\*?)=([\s\S]+)$/.exec(selector);
  if (!m) return selector;
  const [, tag = 'a', partial, text] = m;
  return partial
    ? `xpath=//${tag}[contains(., ${xpathLiteral(text)})]`
    : `xpath=//${tag}[normalize-space() = ${xpathLiteral(text)}]`;
};

// Runs in the page: calls the function whose source is src with args, where
// an element marker stands for the element it names, and reports the result
// or the thrown message.
async function runInPage([src, args]) {
  try {
    const resolved = args.map((a) => {
      if (!a || typeof a !== 'object' || !a.zfElement) return a;
      const [selector, index] = a.zfElement;
      const found = selector.startsWith('xpath=')
        ? document.evaluate(
          selector.slice(6),
          document,
          null,
          XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
          null,
        ).snapshotItem(index)
        : document.querySelectorAll(selector)[index];
      if (!found) throw new Error(`no such element: ${selector}`);
      return found;
    });
    // eslint-disable-next-line no-eval -- the WebdriverIO execute contract
    return { value: await (0, eval)(`(${src})`)(...resolved) };
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
}

function makeClient(page) {
  const element = (wdioSelector, index = 0) => {
    const selector = locatorSelector(wdioSelector);
    const locator = () => page.locator(selector).nth(index);
    return {
      selector,
      zfIndex: index,
      click: () => locator().click({ timeout: WAIT }),
      waitForDisplayed: ({ timeout = WAIT, reverse = false } = {}) => locator()
        .waitFor({ state: reverse ? 'hidden' : 'visible', timeout }).then(() => true),
      waitForExist: ({ timeout = WAIT, reverse = false } = {}) => locator()
        .waitFor({ state: reverse ? 'detached' : 'attached', timeout }).then(() => true),
      isDisplayed: () => locator().isVisible(),
      getValue: () => locator().inputValue({ timeout: WAIT }),
      getText: () => locator().innerText({ timeout: WAIT }),
    };
  };
  const client = {
    zf: true,
    page,
    async execute(fn, ...args) {
      const wire = args.map((a) => (a && typeof a === 'object' && 'zfIndex' in a
        ? { zfElement: [a.selector, a.zfIndex] } : a));
      const { value, error } = await page.evaluate(runInPage, [fn.toString(), wire]);
      if (error !== undefined) throw new Error(error);
      return value;
    },
    // As WebdriverIO's: a condition that throws is retried, and the last
    // error is reported if it was still throwing at the timeout. A call that
    // has not settled by the timeout counts as false.
    async waitUntil(fn, { timeout = WAIT, interval = 100, timeoutMsg } = {}) {
      const end = Date.now() + timeout;
      for (;;) {
        let failure;
        try {
          let timer;
          const result = await Promise.race([
            fn(),
            new Promise((resolve) => {
              timer = setTimeout(resolve, Math.max(0, end - Date.now()));
            }),
          ]).finally(() => clearTimeout(timer));
          if (result) return result;
        } catch (e) { failure = e; }
        const left = end - Date.now();
        if (left <= 0) {
          if (failure) throw new Error(`waitUntil condition failed with the following reason: ${failure.message || failure}`);
          throw new Error(timeoutMsg || `waitUntil condition timed out after ${timeout}ms`);
        }
        await delay(Math.min(interval, left));
      }
    },
    getWindowHandle: async () => 'main',
    getWindowHandles: async () => ['main'],
    async switchToWindow(handle) {
      if (handle !== 'main') throw new Error(`zero-footprint Ride has one page; '${handle}' does not exist`);
    },
    $: (selector) => element(selector),
    async $$(selector) {
      const n = await page.locator(locatorSelector(selector)).count();
      return Array.from({ length: n }, (_, i) => element(selector, i));
    },
    getUrl: async () => page.url(),
  };
  return client;
}

class ZfApplication {
  constructor(options = {}) {
    if (options.src === 'cn' || options.RIDE_CONNECT !== undefined || options.connections) {
      throw new Error('zero-footprint Ride has no connection screen');
    }
    // The page always has the serving interpreter's session, and native
    // dialogs and spawned interpreters do not exist in it.
    const unsupported = [
      ['noSession', options.noSession],
      ['interpreter: false', options.interpreter === false],
      ['expectStartupDialog', options.expectStartupDialog !== undefined],
      ['RIDE_SPAWN', options.RIDE_SPAWN !== undefined],
    ].filter(([, given]) => given).map(([name]) => name);
    if (unsupported.length) {
      throw new Error(`zero-footprint Ride cannot honour ${unsupported.join(', ')}; gate the test with tauriOnly`);
    }
    this.options = options;
    this.interpreterOutput = '';
    this.pageOutput = '';
    this.client = null;
  }

  get output() { return (this.interpreterOutput + this.pageOutput).slice(-OUTPUT_LIMIT); }

  isRunning() {
    return !!this.apl && this.apl.child.exitCode === null && this.apl.child.signalCode === null
      && !!this.page && !this.page.isClosed();
  }

  // One startup per instance: a repeated call shares the first one's outcome.
  start() {
    if (!this.starting) this.starting = this.startApp();
    return this.starting;
  }

  async startApp() {
    try {
      installHooks();
      const chrome = await launchBrowser();
      // The interpreter replays its session log to the page, so each start
      // keeps its log in a directory of its own, inside the copy's temporary
      // directory so that removing the copy removes it too.
      this.scratch = fs.mkdtempSync(path.join(path.dirname(installation().dir), 'log-'));
      // Owned and tracked from the spawn, so a cancel while it starts still
      // ends it; a failed start stops it and drops it from the tracking.
      let spawned;
      try {
        this.apl = await startInterpreter(installation(), {
          port: await freePort(),
          env: { LOG_FILE: path.join(this.scratch, 'dyalog*.dlf') },
          onSpawn: (apl) => { spawned = apl; this.apl = apl; interpreters.add(apl); },
        });
      } catch (e) {
        if (spawned) { spawned.stop(); interpreters.delete(spawned); }
        throw e;
      }
      this.interpreterOutput = this.apl.output();
      const record = (d) => {
        this.interpreterOutput = (this.interpreterOutput + d).slice(-OUTPUT_LIMIT);
      };
      this.apl.child.stdout.on('data', record);
      this.apl.child.stderr.on('data', record);
      if (this.stopRequested) throw new Error('The app was stopped before it started');
      this.context = await chrome.newContext();
      const prefs = this.options.prefs === undefined ? { sqp: '0' } : this.options.prefs;
      if (prefs) {
        // Once per tab, so a reload keeps what the page has since stored.
        await this.context.addInitScript((stored) => {
          if (sessionStorage.getItem('zf-prefs')) return;
          // As prefs.json holds them under Tauri: a string as is, any other
          // value as JSON.
          Object.entries(stored).forEach(([k, v]) => {
            localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
          });
          sessionStorage.setItem('zf-prefs', '1');
        }, prefs);
      }
      this.page = await this.context.newPage();
      const line = (s) => { this.pageOutput = (this.pageOutput + s).slice(-OUTPUT_LIMIT); };
      this.page.on('console', (m) => { line(`[page ${m.type()}] ${m.text()}\n`); });
      this.page.on('pageerror', (e) => { line(`[page error] ${e.message}\n`); });
      this.client = makeClient(this.page);
      await this.page.goto(this.apl.base);
      // promptType starts at 1, so the first prompt is promptReceived. The
      // HTML menu bar arrives with the interpreter's configuration reply and
      // moves the panes down when it does, so it is part of being ready. The
      // log replaces the Session's contents, and ReplyGetLog, which defines
      // bannerDone, can arrive after both.
      await this.page.waitForFunction(
        () => window.D && D.ide && D.ide.connected && D.ide.promptReceived
          && D.ide.promptType === 1 && D.ide.wins[0]
          && D.ide.bannerDone !== undefined
          && document.querySelector('body > div.menu'),
        null,
        { timeout: this.options.timeout || 30000 },
      );
      return this;
    } catch (cause) {
      await this.cleanup();
      throw new Error(`${cause.message}\n${this.output}`, { cause });
    }
  }

  // Waits for a start in progress, then closes the context and ends the
  // interpreter.
  stop() {
    if (!this.stopping) {
      this.stopRequested = true;
      this.stopping = (this.starting || Promise.resolve()).catch(() => {})
        .then(() => this.cleanup());
    }
    return this.stopping;
  }

  async cleanup() {
    if (this.context) await this.context.close().catch(() => {});
    if (this.apl) await stopInterpreter(this.apl);
    if (this.scratch) {
      fs.rmSync(this.scratch, {
        recursive: true, force: true, maxRetries: 10, retryDelay: 100,
      });
    }
  }

  // Closes Chrome and removes the installation copy; for a process that
  // ends without exiting, such as a test file run by node --test.
  static async shutdown() {
    const chrome = browser;
    browser = null;
    if (chrome) await chrome.then((b) => b.close(), () => {});
    await Promise.all([...interpreters].map(stopInterpreter));
    if (copy) copy.remove();
    copy = null;
  }
}

ZfApplication.zf = true;
// The zero-footprint bundle the interpreter serves (npm run build:zf).
ZfApplication.bundle = path.resolve(__dirname, '..', '_', 'zf');

module.exports = { ZfApplication, zfKeySequence, zfKeys };

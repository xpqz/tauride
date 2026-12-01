// Silent execute (#185): run an APL expression through the ordinary Execute
// message and keep everything it produces out of the session. The expression
// runs inside an anonymous dfn that writes one line with ⍞← (so ]box and
// ]rows leave it alone), `<tag>[0,value]`,
// `<tag>[1,EM,Message]` or `<tag>[2]` (no result). The session folds the
// line at its width; the JSON has no raw newlines, so dropping them rejoins it. Between the Execute
// and the next non-zero prompt the
// echo, output, errors and busy prompt are swallowed; other messages (e.g.
// OpenWindow from ⎕ED) pass through. Loads as a plain script (D.silexCore)
// and as a node module.
(function silexModule(root) {
  const wrap = (tag, expr) => `{⍞←'${tag}',({0 1000::⎕JSON 1 ⎕DMX.EM ⎕DMX.Message⋄85::⎕JSON,2⋄⎕JSON⍠'HighRank' 'Split'⊢0(1(85⌶)⍵)}⍵),⎕UCS 10}'${expr.replace(/'/g, "''")}'`;

  // Messages that make the interpreter run code and so end in a new prompt.
  const RESUME = new Set(['Execute', 'RunCurrentLine', 'StepInto', 'TracePrimitive', 'TraceBackward', 'TraceForward', 'Continue', 'ContinueTrace', 'RestartThreads', 'Cutback', 'SetThread', 'SetSIStack']);

  // The wrapper needs ⎕JSON's HighRank option (18.0) and Unicode glyphs.
  const supports = (id) => {
    const major = parseInt(((id && id.version) || '').split('.')[0], 10);
    return major >= 18 && /^U/.test((id && id.arch) || '');
  };

  const randomTag = () => `${Math.random().toString(36).slice(2, 10)}-RIDE:`;

  // io: { send(name, args) for our Execute, forward(name, args) for the IDE's
  // own sends (defaults to send), prompt() -> current prompt type, tag?() }
  function create(io) {
    const queue = [];
    const held = []; // the IDE's own sends made while a silent execute runs
    let cur = null; // { tag, resolve, reject, result }
    let prompt = io.prompt ? io.prompt() : 0;
    const forward = io.forward || io.send;
    const changed = io.changed || (() => {});
    let was = false;
    let sending = false; // inside our own io.send
    const report = () => {
      const b = !!cur || queue.length > 0;
      if (b !== was) { was = b; changed(b); }
    };

    const own = (f) => { sending = true; try { f(); } finally { sending = false; } };

    const pump = () => {
      if (cur) return;
      if (held.length) { // the user went first: theirs run before ours
        while (held.length) {
          const [n, a] = held.shift();
          forward(n, a);
          if (RESUME.has(n)) { prompt = 0; return; }
        }
      }
      if (!queue.length || prompt !== 1) return;
      cur = queue.shift();
      const text = cur.raw ? cur.expr : wrap(cur.tag, cur.expr);
      own(() => io.send('Execute', { trace: 0, text: `      ${text}\n` }));
      report();
    };

    const finish = () => {
      const c = cur;
      cur = null;
      if (c.text != null) {
        try { c.result = JSON.parse(c.text.replace(/\n/g, '')); } catch (e) { c.result = [1, 'silex', e.message]; }
      }
      report();
      if (c.askedInput) { c.reject(new Error('silex: the expression asked for input')); return; }
      if (c.raw) {
        if (c.errorText) c.reject(new Error(`silex: ${c.errorText.trim()}`));
        else c.resolve(undefined);
        return;
      }
      if (!c.result) {
        const why = (c.interrupted && 'interrupted') || 'no result';
        c.reject(new Error(`silex: ${why}`));
        return;
      }
      const [kind, a, b] = c.result;
      if (kind === 1) {
        const e = new Error(b ? `${a}: ${b}` : a);
        e.apl = { EM: a, Message: b };
        c.reject(e);
      } else c.resolve(kind === 0 ? a : undefined);
    };

    // Returns true when the message belongs to a silent execute and must not
    // reach the IDE.
    function filter(name, args) {
      if (name === 'SetPromptType') {
        const t = args.type;
        prompt = t;
        if (!cur) { pump(); return false; }
        if (t === 0) return true;
        if (t !== 1) { // ⍞ or ⎕ input: a silent query cannot have any
          cur.askedInput = true;
          own(() => io.send('StrongInterrupt', {})); // a weak one does not end ⍞ input
          return true;
        }
        finish();
        pump();
        return true;
      }
      if (!cur) return false;
      if (name === 'EchoInput' || name === 'HadError') return true;
      if (name === 'AppendSessionOutput') {
        const s = args.result || '';
        if (cur.raw) {
          if (args.type === 5 && !cur.errorText) cur.errorText = s;
          return true;
        }
        if (cur.text != null) cur.text += s;
        else if (s.startsWith(cur.tag)) cur.text = s.slice(cur.tag.length);
        return true;
      }
      return false;
    }

    // The IDE's sends go through here. While a silent execute is in flight
    // a resuming message waits, or its output would be taken for ours; once
    // one is sent the interpreter counts as busy until its next prompt.
    function send(name, args) {
      if (cur && /Interrupt$/.test(name)) cur.interrupted = true;
      if ((cur || held.length) && RESUME.has(name)) { held.push([name, args]); return; }
      if (RESUME.has(name)) prompt = 0;
      forward(name, args);
    }

    // opts.raw: send expr as typed, for system commands that cannot run in
    // the wrapper; it resolves undefined, or rejects with its first error line.
    function run(expr, opts = {}) {
      if (io.supported && !io.supported()) {
        return Promise.reject(new Error('silex: needs a Dyalog 18.0 or later Unicode interpreter'));
      }
      if (/[\r\n]/.test(expr)) return Promise.reject(new Error('silex: expression must be one line'));
      return new Promise((resolve, reject) => {
        queue.push({
          tag: (io.tag || randomTag)(), expr, raw: !!opts.raw, resolve, reject,
        });
        report();
        pump();
      });
    }

    // Whether a message belongs to a silent execute, for observers that see
    // traffic before filter() does (the agent tap). It changes nothing.
    function claims(direction, name) {
      if (direction === 'send') return sending;
      return !!cur && ['SetPromptType', 'EchoInput', 'HadError', 'AppendSessionOutput'].includes(name);
    }

    // The interpreter has gone: nothing in flight or waiting will finish.
    function cancel(reason) {
      const e = new Error(`silex: ${reason}`);
      const all = (cur ? [cur] : []).concat(queue.splice(0));
      cur = null;
      held.length = 0;
      all.forEach((c) => c.reject(e));
      report();
    }

    return {
      run, filter, send, cancel, claims, busy: () => !!cur || queue.length > 0,
    };
  }

  // A PF key definition: text to type, <CODE> commands and <SILEX(expr)>,
  // whose expression runs to the first ")>" and may contain < and >.
  const pfKeySteps = (def) => {
    const steps = [];
    def.replace(/<SILEX\((.*?)\)>|<(.+?)>|([^<>]+)/g, (_, x, cmd, text) => {
      if (x != null) steps.push({ silex: x });
      else if (cmd) steps.push({ cmd });
      else steps.push({ text });
    });
    return steps;
  };

  const api = {
    create, wrap, supports, pfKeySteps,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.silexCore = api;
    if (root.D) root.D.silexCore = api;
  }
}(typeof window !== 'undefined' ? window : {}));

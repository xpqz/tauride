// Silent execute (#185): run an APL expression through the ordinary Execute
// message and keep everything it produces out of the session. The expression
// runs inside an anonymous dfn that writes one line with ⍞← (so ]box and
// ]rows leave it alone), `<tag>[0,value]`,
// `<tag>[1,EM,Message]` or `<tag>[2]` (no result). The session folds the
// line at its width; the JSON has no raw newlines, so dropping them rejoins it. Between the Execute
// and the prompt that ends it the echo, output, errors and prompts are
// swallowed; other messages (e.g. OpenWindow from ⎕ED) pass through. Loads as
// a plain script (D.silexCore) and as a node module.
(function silexModule(root) {
  const wrap = (tag, expr) => `{⍞←'${tag}',({0 1E3::⎕JSON⎕DMX.(1 EM Message)⋄85::'[2]'⋄⎕JSON⍠'HighRank' 'Split'⊢0(1(85⌶)⍵)}⍵),⎕UCS 10}'${expr.replace(/'/g, "''")}'`;

  // Messages that move the interpreter on, held while a query runs. Most end in a new prompt.
  const RESUME = new Set(['Execute', 'RunCurrentLine', 'StepInto', 'TracePrimitive', 'TraceBackward', 'TraceForward', 'Continue', 'ContinueTrace', 'RestartThreads', 'Cutback', 'SetThread', 'SetSIStack']);
  // Held like the rest while a query runs, but not answered with a prompt.
  const PROMPTLESS = new Set(['SetThread', 'TraceBackward', 'TraceForward', 'Cutback', 'SetSIStack']);
  const awaitsPrompt = (n) => RESUME.has(n) && !PROMPTLESS.has(n);

  // The wrapper needs ⎕JSON's HighRank option (18.0) and Unicode glyphs.
  const supports = (id) => {
    const major = parseInt(((id && id.version) || '').split('.')[0], 10);
    return major >= 18 && /^U/.test((id && id.arch) || '');
  };

  const randomTag = () => `${Math.random().toString(36).slice(2, 10).padEnd(8, '0')}-RIDE:`;

  // io: { send(name, args) for our Execute, forward(name, args) for the IDE's
  // own sends (defaults to send), prompt() -> current prompt type, tag?() }
  function create(io) {
    const queue = [];
    const held = []; // the IDE's own sends made while a silent execute runs
    let cur = null; // { tag, resolve, reject, result, started, text }
    let prompt = io.prompt ? io.prompt() : 0;
    const forward = io.forward || io.send;
    const changed = io.changed || (() => {});
    let was = false;
    let sending = false; // inside our own io.send
    const running = () => !!cur || queue.length > 0;
    // Background queries do not count: Ride stays ready, and what the user sends is held.
    const busy = () => [cur, ...queue].some((x) => x && !x.background);
    const report = () => {
      const b = busy();
      if (b !== was) { was = b; changed(b); }
    };

    const own = (f) => { sending = true; try { f(); } finally { sending = false; } };

    const pump = () => {
      if (cur) return;
      if (held.length) { // the user went first: theirs run before ours
        while (held.length) {
          const [n, a] = held.shift();
          forward(n, a);
          if (awaitsPrompt(n)) { prompt = 0; return; }
        }
      }
      if (!queue.length || !(prompt === 1 || (prompt === 2 && queue[0].atQuad))) return;
      cur = queue.shift();
      cur.from = prompt;
      const text = cur.raw ? cur.expr : wrap(cur.tag, cur.expr);
      cur.sent = text.trim();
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

    // Whether the interpreter has come to the query in flight: it has echoed it or, failing
    // that, answered it. What comes before belongs to lines sent earlier and to threads that
    // stop, each of which gets a prompt.
    const reached = (name, args) => {
      if (cur.reached) return true;
      if (name === 'ReplyGetLog') return false; // its result is a list, not text
      const s = args.result || args.input || '';
      const isEcho = name === 'EchoInput' || (name === 'AppendSessionOutput' && args.type === 14);
      if (cur.raw) cur.reached = isEcho && s.trim() === cur.sent;
      // The session can fold the echo, but not before the end of the tag.
      else cur.reached = isEcho ? s.includes(`'${cur.tag}'`) : s.startsWith(cur.tag);
      return cur.reached;
    };

    // Whether the message is part of the report of another thread that stops while the query
    // runs: from HadError to a ready prompt. The wrapper traps the errors of the query itself,
    // so only a raw line or an interrupt can give it a HadError of its own.
    const isOthers = (name, args) => {
      if (name === 'HadError' && !cur.raw && !cur.interrupted) cur.others = true;
      if (!cur.others || (name === 'AppendSessionOutput' && (args.result || '').startsWith(cur.tag))) return false;
      if (name === 'SetPromptType') cur.others = false;
      return true;
    };

    // Returns true when the message belongs to a silent execute and must not
    // reach the IDE.
    function filter(name, args) {
      const mine = !!cur && reached(name, args) && !isOthers(name, args);
      if (name === 'SetPromptType') {
        const t = args.type;
        prompt = t;
        if (!mine) return false; // the next query goes out from handled()
        // The prompt after the echo only says that the query has started. It is 0, or 1
        // while other threads are suspended. A ready prompt after that ends the query.
        const { started } = cur;
        cur.started = true;
        if (t === 0 || (t === 1 && !started && cur.text == null)) return true;
        if (t !== 1) { // ⍞ or ⎕ input: a silent query cannot have any
          cur.askedInput = true;
          own(() => io.send('StrongInterrupt', {})); // a weak one does not end ⍞ input
          return true;
        }
        const { from } = cur;
        finish();
        if (from !== 1) return false; // the IDE does not know of this prompt
        pump();
        return true;
      }
      if (!mine) return false;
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

    // Call once the IDE has handled a message that filter() let through. A waiting query
    // starts here and not in filter(): the desktop's send drops an Execute until the
    // IDE knows of the ready prompt.
    const handled = () => pump();

    // The IDE's sends go through here. While a silent execute is in flight
    // a resuming message waits, or its output would be taken for ours; once
    // one is sent the interpreter counts as busy until its next prompt.
    function send(name, args) {
      if (cur && /Interrupt$/.test(name)) cur.interrupted = true;
      if ((cur || held.length) && RESUME.has(name)) { held.push([name, args]); return; }
      if (awaitsPrompt(name)) prompt = 0;
      forward(name, args);
    }

    // opts.raw: send expr as typed, for system commands that cannot run in
    // the wrapper; it resolves undefined, or rejects with its first error line.
    // opts.background: a query that the user has not asked for, which does not show as busy.
    // opts.atQuad: send it also during ⎕ input, for system commands that end it.
    function run(expr, opts = {}) {
      if (io.supported && !io.supported()) {
        return Promise.reject(new Error('silex: needs a Dyalog 18.0 or later Unicode interpreter'));
      }
      if (/[\r\n]/.test(expr)) return Promise.reject(new Error('silex: expression must be one line'));
      return new Promise((resolve, reject) => {
        queue.push({
          tag: (io.tag || randomTag)(),
          expr,
          raw: !!opts.raw,
          background: !!opts.background,
          atQuad: !!opts.atQuad,
          resolve,
          reject,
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
      run, filter, handled, send, cancel, claims, busy, running, holds: () => !!cur,
    };
  }

  // The lines of the interpreter's log without silent ones. The log holds each of them whole, as a
  // line of input (type 14), and then its answer (type 8, or 0 in the log of an older interpreter),
  // folded at ⎕PW.
  const SILENT = /^\s*\{⍞←'[a-z0-9]{8}-RIDE:',\(/;
  const ANSWER = /^[a-z0-9]{8}-RIDE:(\[.*)/;
  const complete = (s) => {
    try { return s.endsWith(']') && !!JSON.parse(s); } catch (_) { return false; }
  };
  const withoutSilent = (lines) => {
    let answer = null; // as much of it as has come, while it goes on
    return lines.filter(({ type, text }) => {
      const s = text.replace(/\n$/, '');
      if (type === 14) answer = null;
      if (type !== 8 && type !== 0) return !SILENT.test(s);
      const start = ANSWER.exec(s);
      if (!start && answer == null) return !SILENT.test(s);
      answer = start ? start[1] : answer + s;
      if (complete(answer)) answer = null;
      return false;
    });
  };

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
    create, wrap, supports, withoutSilent, pfKeySteps,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.silexCore = api;
    if (root.D) root.D.silexCore = api;
  }
}(typeof window !== 'undefined' ? window : {}));

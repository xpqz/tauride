// Preferences API:
//  D.prf.foo()                              // getter
//  D.prf.foo(123)                           // setter
//  D.prf.foo(function(newValue,oldValue){}) // add "on change" listener
//  D.prf.foo.toggle()                       // convenience function for booleans (numbers 0 and 1)
//  D.prf.foo.getDefault()                   // retrieve default value

// [name, default]: the type is determined from the default value; the setter
// enforces the type and handles encoding
D.prfCore.definePrefs(D.prf = {}, [
  ['agent', 0], // integration port (Tauri, tauri/integration.md): open the port read only
  ['agentControl', 0], // let a client execute, edit, save and drive the tracer; implies read only
  ['agentConfirm', 0], // ask Run / Deny before each control request except an interrupt
  ['aplcartAction', 'insert'], // what a click in the APLcart palette does: insert or copy
  ['aplcartDocked', 0], // show APLcart as a pane at the top
  ['aplcartIdentifiers', 1], // insert and copy with the names of the arrays
  ['aplcartKeepOpen', 0], // whether the palette stays open after a click, also outside it
  ['aplcartOpacity', 100], // of the palette, in percent
  ['aplcartPlace', []], // left, top, width and height of the palette after it was moved or resized
  ['autoStart', 0], // Auto-start default configuration when Ride starts
  ['autoCloseBrackets', 1], // whether to insert {}[]() in pairs
  ['autocompletion', 'classic'],
  ['autoPW', 0], // update PW on resize of window
  ['autoStatus', 1], // toggle auto status
  ['blockCursor', 0], // use block cursor selection?
  ['cursorBlinking', 'blink'], // cursor blinking
  ['autocompletionDelay', 500],
  ['autoCompleteCharacterLimit', 1],
  ['colourScheme', 'Default'], // name of the colour scheme used when not following the system
  ['colourSchemeDark', 'Dyalog Dark'], // scheme used while following a dark system theme
  // follow the system light/dark setting: 1 or 0; -1 (unset) is resolved
  // when the profile is first loaded (below)
  ['colourSchemeFollowSystem', -1],
  ['colourSchemeLight', 'Dyalog Light'], // scheme used while following a light system theme
  ['colourSchemes', []], // objects describing user-defined colour schemes
  ['confirmations', {}], // saved responses to TaskDialog questions
  ['connectOnQuit', 0], // open connection page when active session ends
  ['customAplFont', ''], // custom APL font, e.g. Consolas
  ['defaultConfig', ''], // default session configuration
  ['doubleClickToEdit', 1], // whether double clicking a function name in session or editor opens an editor on that function
  ['filenameInTitle', 1], // include filename in editor title
  ['floating', 0], // floating editor and tracer windows
  ['floatSingle', 1], // create single floating edit window
  ['fold', 1], // code folding
  ['gettingStarted', 0], // open the Getting Started pane when a session starts; 1 in a new profile (below)
  ['htmlOutput', 'window'], // where 3500⌶ pages are shown: window, windows, pane or session (D.htmlPlace)
  ['ilf', 1], // when re-formating use ODE style (interpreter level formatting)
  ['ime', 0], // switch to dyalog IME when Ride starts (Windows-only)
  ['indent', 4], // -1 disables autoindent
  ['indentComments', 0], // whether to touch comment-only lines at all
  ['indentMethods', -1], // -1 makes methods use the same indent as all other blocks
  ['indentOnOpen', 1], // whether to re-indent source code on editor open
  ['kbdLocale', ''], // e.g. "US", "GB"
  ['keys', {}], // a mapping between commands and keystrokes, only diffs from the defaults
  ['lbar', 1], // show language bar
  ['lbarOrder', D.lb.order],
  ['breakPts', 1],
  ['lineNums', 1],
  ['logAutoScroll', 1], // whether new messages scroll the protocol log
  ['logFilter', []], // messages that the protocol log leaves out, e.g. "send Execute"
  ['logWrap', 0], // whether the protocol log wraps long messages
  ['matchBrackets', 1], // whether to highlight matching brackets
  ['minimapEnabled', 0], // show minimap
  ['minimapRenderCharacters', 1], // minimap render characters
  ['minimapShowSlider', 'mouseover'], // show minimap slider
  ['otherExe', ''], // content of the "exe" text box when "Other..." is selected in the Connect page
  ['pauseOnError', 0], // whether the interpreter should set thread status to 'Paused' on all threads when encountering an error on any.
  ['persistentHistory', 1], // save history between sessions
  ['persistentHistorySize', 100], // max lines to save
  ['prefixKey', '`'],
  ['prefixMaps', {}], // per-locale strings of pairs of characters - diffs from the default map for that locale
  ['presetsCreated', []],
  ['protocolLogPane', 0], // open the protocol log in a pane, as in the browser (D.outputPanes.inPane)
  ['pfkeys', [...Array(49)].map(() => '')], // command strings for pfkeys
  ['renderLineHighlight', 'none'], // highlight current line
  ['ribbon', 0], // show the ribbon instead of the language bar
  ['sbar', 1], // show status bar
  ['selectedExe', ''], // which interpreter is selected in dropdown in the Connect page?
  ['selectionHighlight', 0], // hightlight matching words
  ['sessionLogSize', 0], // max lines of session log to show (0 = unlimited)
  ['showCCGC', 0], // show CC and GC in statusbar
  ['showEditorToolbar', 1], // show toolbar in editor windows
  ['showSessionMargin', 1], // show session margin
  ['snippetSuggestions', 1], // show snippet suggestions
  ['statusOutputPane', 0], // show the status output in a pane, as in the browser
  ['statusWindow', 0], // show the status output
  ['title', '{CAPTION}'], // a.k.a. "caption"
  ['valueTips', 1], // value tips
  ['dbg', 0], // show the one panel that Threads and SI Stack replace (below)
  ['threads', 0], // show threads panel
  ['sistack', 0], // show SI stack panel
  ['sqp', 1], // show quit prompt
  ['squiggleTips', 0],
  ['wrap', 0], // line wrapping in session
  ['wse', 0], // show workspace explorer?
  ['editWinsRememberPos', 0], // editor windows remember position
  ['editWins', { // editor windows size and placement
    width: 800,
    height: 600,
    x: 200,
    y: 200,
    ox: 0,
    oy: 0,
  }],
  ['zoom', 0],
  ['menu',
    '# see below for syntax'
    + '\n'
    + '\nDyalog                          {mac}'
    + '\n  About                    =ABT'
    + '\n  -'
    + '\n  Preferences...           =PRF'
    + '\n  -                            '
    + '\n  Hide                         {mac}'
    + '\n  Hide Others                  {mac}'
    + '\n  Show All                     {mac}'
    + '\n  -                            {mac}'
    + '\n  &Quit                    =QIT'
    + '\n&File                           {!browser}'
    + '\n  &Open...                 =OWS {local}'
    + '\n  &Open Notebook...        =ONB'
    + '\n  &New Session...          =CNC'
    + '\n  New &Item...             =NWI'
    + '\n  &Link Folder...          =LNK {local}'
    + '\n  -                             {!mac}'
    + '\n  &Quit                    =QIT {!mac}'
    + '\n&Edit'
    + '\n  Reformat                 =RD'
    + '\n  Fix                      =FX {mac}'
    + '\n  Toggle Comment           =TGC {mac}'
    + '\n  Command Palette...       =QCP {mac}'
    + '\n  -                            '
    + '\n  Undo                     =UND'
    + '\n  Redo                     =RDO'
    + '\n  -                            '
    + '\n  Cut                      =CT '
    + '\n  Copy                     =CP '
    + '\n  Paste                    =PT '
    + '\n  Select All               =SA'
    + '\n  -                             {mac||!browser}'
    + '\n  &Find...                 =SC'
    + '\n  Find and &Replace...     =RP'
    + '\n  -                             {!mac}'
    + '\n  Preferences...           =PRF {!mac}'
    + '\n&View'
    + '\n  Show Language Bar        =LBR'
    + '\n  Use Ribbon               =RBN'
    + '\n  Show Trace/Edit Toolbar  =TTB'
    + '\n  Show Status Bar          =SBR'
    + '\n  Show Workspace Explorer  =WSE'
    + '\n  Show Threads             =THR'
    + '\n  Show SI Stack            =SIS'
    + '\n  Line Wrapping in Session =WRP'
    + '\n  Boxing'
    + '\n    Off                      =SILEX(⎕SE.UCMD\'box off\')'
    + '\n    No Borders               =SILEX(⎕SE.UCMD\'box on -style=non\')'
    + '\n    Minimal                  =SILEX(⎕SE.UCMD\'box on -style=min\')'
    + '\n    Medium                   =SILEX(⎕SE.UCMD\'box on -style=mid\')'
    + '\n    Maximum                  =SILEX(⎕SE.UCMD\'box on -style=max\')'
    + '\n    -'
    + '\n    Current Settings         =SILEX({⍞←⍵}&⎕SE.UCMD\'box ?\')'
    + '\n    Help                     =SILEX({⍞←⍵}&⎕SE.UCMD\'box -??\')'
    + '\n  Rows'
    + '\n    Off                      =SILEX(⎕SE.UCMD\'rows off\')'
    + '\n    Extend                   =SILEX(⎕SE.UCMD\'rows on -style=long\')'
    + '\n    Cut                      =SILEX(⎕SE.UCMD\'rows on -style=cut\')'
    + '\n    Wrap                     =SILEX(⎕SE.UCMD\'rows on -style=wrap\')'
    + '\n    Folding'
    + '\n      Off                    =SILEX(⎕SE.UCMD\'rows on -fold=off\')'
    + '\n      0 Trailing Rows          =SILEX(⎕SE.UCMD\'rows on -fold=0\')'
    + '\n      1 Trailing Row           =SILEX(⎕SE.UCMD\'rows on -fold=1\')'
    + '\n      2 Trailing Rows          =SILEX(⎕SE.UCMD\'rows on -fold=2\')'
    + '\n      3 Trailing Rows          =SILEX(⎕SE.UCMD\'rows on -fold=3\')'
    + '\n      4 Trailing Rows          =SILEX(⎕SE.UCMD\'rows on -fold=4\')'
    + '\n      5 Trailing Rows          =SILEX(⎕SE.UCMD\'rows on -fold=5\')'
    + '\n      6 Trailing Rows          =SILEX(⎕SE.UCMD\'rows on -fold=6\')'
    + '\n      7 Trailing Rows          =SILEX(⎕SE.UCMD\'rows on -fold=7\')'
    + '\n      8 Trailing Rows          =SILEX(⎕SE.UCMD\'rows on -fold=8\')'
    + '\n      9 Trailing Rows          =SILEX(⎕SE.UCMD\'rows on -fold=9\')'
    + '\n    -'
    + '\n    Current Settings         =SILEX({⍞←⍵}&⎕SE.UCMD\'rows ?\')'
    + '\n    Help                     =SILEX({⍞←⍵}&⎕SE.UCMD\'rows -??\')'
    + '\n  HTML Output'
    + '\n    Single Window            =HTW'
    + '\n    Multiple Windows         =HTM'
    + '\n    Pane                     =HTP'
    + '\n    Session                  =HTS'
    + '\n  Clear Visible History    =CVH'
    + '\n  -                             {!browser}'
    + '\n  Show Status Window       =SSW'
    + '\n  Auto Status              =ASW'
    + '\n  -                             {!browser}'
    + '\n  Stops                    =TVB'
    + '\n  Line Numbers             =LN'
    + '\n  Outline                  =TVO'
    + '\n  -                             {!browser}'
    + '\n  Increase Font Size       =ZMI {!browser}'
    + '\n  Decrease Font Size       =ZMO {!browser}'
    + '\n  Reset Font Size          =ZMR {!browser}'
    + '\n  -                             {!browser}'
    + '\n  Toggle Full Screen            {!browser}'
    + '\n&Window'
    + '\n  Close All Windows        =CAW'
    + '\n&Action'
    + '\n  Open Notebook...         =ONB {browser}'
    + '\n  Edit                     =ED'
    + '\n  Trace                    =TC'
    + '\n  Inline Tracing'
    + '\n    Next Primitive         =IT'
    + '\n    -'
    + '\n    Left Argument          =ITL'
    + '\n    Current Function       =ITF'
    + '\n    Right Argument         =ITR'
    + '\n    Axis Specification     =ITA'
    + '\n    -'
    + '\n    Previous Result        =ITRES'
    + '\n    Previous Left Argument =ITPL'
    + '\n    Previous Function      =ITPF'
    + '\n    Previous Right Argument =ITPR'
    + '\n    Previous Axis          =ITPA'
    + '\n  -'
    + '\n  Clear all trace/stop/monitor =CAM'
    + '\n  Weak Interrupt           =WI'
    + '\n  Strong Interrupt         =SI'
    + '\n  -'
    + '\n  Reset Language Bar       =RLB'
    + '\n&Threads                        {rp21}'
    + '\n  Pause on Error           =POE'
    + '\n  Pause all Threads        =PAT'
    + '\n  Unpause all threads      =UAT'
    + '\n  Continue all threads     =MA'
    + '\n&Integration                    {tauri}'
    + '\n  Off                      =AGN'
    + '\n  Read Only                =AGR'
    + '\n  Full Control             =AGF'
    + '\n  -'
    + '\n  Confirm Each Action      =AGK'
    + '\n&Help'
    + '\n  Getting &Started         =GST'
    + '\n  -'
    + '\n  &Ride User Guide         =RHP'
    + '\n  Dyalog &Help             =DHI'
    + '\n  &Language Elements       =LEL'
    + '\n  Tell me a&bout...        =APC'
    + '\n  &Documentation Centre    =DOX'
    + '\n  -'
    + '\n  Dyalog &Website          =https://dyalog.com/'
    + '\n  &Email Dyalog            =EMD'
    + '\n  -'
    + '\n  Latest &Enhancements     =ENH'
    + '\n  Read &Me                 =RME'
    + '\n  &Third Party Licences    =TPL'
    + '\n  &About                   =ABT {!mac}'
    + '\n'
    + '\n# Syntax:'
    + '\n#   &x   access key, alt+x'
    + '\n#   =CMD command code; some are special:'
    + '\n#          LBR RBN TTB WRP WSE GST AGK AGO AGC render as checkboxes'
    + '\n#          AGN AGR AGF render as one radio group'
    + '\n#   =http://example.com/  open a URL'
    + '\n#   {}   conditional display, a boolean expression'
    + '\n#          operators: && || ! ( )'
    + '\n#          variables: local browser mac win tauri' // Add 'local' variable to check if interpreter is being run locally.
    + '\n#   -    separator (when alone)'
    + '\n#   #    comment'
    + '\n'
    + '\n# The =PRF ("Preferences...") menu item must be present.',
  ],
  ['ribbonItems', // the description of the ribbon, which src/ribbon_core.js parses
    `# see below for syntax

Arith[metic]
  Plus    +  Conj
  Minus   -  Neg
  Times   ×  Sign
  Divide  ÷  Recip
  Mod     |  Abs
  Max     ⌈  Ceil
  Min     ⌊  Floor
  Circ    ○  π ×
  GCD     ∨  _
  LCM     ∧  _
Alg[ebra]
  Power     *     Exp
  Log       ⍟     Ln
  Binom     !     Fact
  Deal      ?     Roll
  Decode    ⊥     _
  Encode    ⊤     _
  _         ⍉     Transp
  Mat div   ⌹     Mat inv
  Mat mult  +.×   _
  Root      *∘÷⍨  _
Logic
  AND      ∧  _
  OR       ∨  _
  XOR      ≠  _
  _        ~  NOT
  NAND     ⍲  _
  NOR      ⍱  _
  XNOR     =  _
  IMPLY    ≤  _
  CIMPLY   ≥  _
  NIMPLY   >  _
  CNIMPLY  <  _
Comp[arison]
  Equal          =  _
  Not Eq         ≠  _
  Less           <  _
  Greater        >  _
  Match          ≡  _
  Not match      ≢  _
  Less or eq     ≤  _
  Greater or eq  ≥  _
Struct[ure]
  Reshape    ⍴  Shape
  Catenate   ,  Ravel
  Take       ↑  Mix
  Drop       ↓  Split
  _          ≢  Tally
  Cat first  ⍪  Table
  _          ∊  Enlist
  Rotate     ⌽  Reverse
  Rot first  ⊖  Rev first
  Re-axis    ⍉  Transp
  _          ≡  Depth
  Part encl  ⊂  Enclose
  Partition  ⊆  Nest
Select[ion]
  Pick        ⊃    First
  Index       ⌷    _
  Replicate   /    _
  Repl first  ⌿    _
  Expand      \\    _
  Exp first   ⍀    _
  Left        ⊣    Same
  Right       ⊢    Same
  Index       [;]  _
Sets
  Union      ∪      Unique
  Intersect  ∩      _
  Without    ~      _
  _          ≠      Uniq mask
  Sym diff   (∪~∩)  _
[Search & ]Order
  Index of     ⍳      Indices
  Member       ∊      _
  Interval     ⍸      Where
  Find         ⍷      _
  Grades up    ⍋      Grade up
  Grades down  ⍒      Grade down
  Sorts up     ⊂⍤⍋⍛⌷  Sort up
  Sorts down   ⊂⍤⍒⍛⌷  Sort down
Comb[inators]
  _  ⍥  Over
  _  ⍤  Atop
  _  ∘  Beside
  _  ⍛  Behind
Func[tion Application]
  _  ⍨  Const/Commute
  _  ∘  Bind
  _  /  Reduce
  _  ⌿  Reduce first
  _  \\  Scan
  _  ⍀  Scan first
  _  @  At
  _  &  Spawn
  _  ⍠  Variant
  _  ⌶  I-beam
Iter[ation]
  _  ⍣   Power
  _  ¨   Each
  _  ⍤   Rank
  _  .   Inner prod
  _  ⌸   Key
  _  ⌺   Stencil
  _  ∘.  Outer prod
  _  []  Axis
Exec[ution]
  _  ⋄   Statement sep
  _  ⍝   Comment
  _  ⎕   Eval input/stdout
  _  ⍞   stdin/stderr
  _  ⍎   Execute
  _  →   Branch
  _  :   Label
  _  #   Root
  _  ##  Parent
  _  ()  Precede
Val[ue]s
  _  ←    Assign
  _  ¯    Negative
  _  ⍬    Empty num vec
  _  ⍕    Format
  _  ⌷    Materialise
  _  ''   Char vec
  _  [⋄]  High-rank
  _  (⋄)  Vector
  _  (:)  Namespace
Dfns[ & Dops]
  _  {}  Dfn/dop
  _  ⍺   Left arg
  _  ⍵   Right arg
  _  :   Guard
  _  ∇   Recur fn
  _  ⍺⍺  Left op
  _  ⍵⍵  Right op
  _  ::  Err guard
  _  ∇∇  Recur op

# Syntax:
#   A line that starts in the first column starts a group. It has the name of
#   the group and, after two or more spaces, its icon. Without an icon, the
#   first item serves as one.
#   []   the part of the name to leave out when there is little room
#
#   An indented line is an item of the group. It has three parts, with two or
#   more spaces between them: a label, the text to type, and a label.
#   _    stands for a missing label
#
#   #    comment, if it is in the first column`,
  ],
  ['ribbonRows', 4], // the most rows that the ribbon can have, a whole number from 0 to 9
], { db: () => D.db, ipc: () => D.ipc });

D.db = !nodeRequire ? localStorage : (function DB() {
  const rq = nodeRequire;
  const el = rq('@electron/remote');
  const file = el.process.env.RIDE_PREFS || `${el.app.getPath('userData')}/prefs.json`;
  // eslint-disable-next-line no-console
  return D.prfCore.createFileStore({ fs: rq('fs'), file, log: (e) => console.error(e) });
}());
// A new profile holds nothing. It follows the system theme and opens the
// Getting Started pane. A profile that existed before follow-system keeps the
// scheme it shows, including Default, which is stored as no colourScheme at all.
if (D.db.getItem('colourSchemeFollowSystem') == null) {
  const isNew = !D.db.length;
  D.prf.colourSchemeFollowSystem(isNew ? 1 : 0);
  if (isNew) D.prf.gettingStarted(1);
}
// Where 3500⌶ pages are shown. A saved value that names no place means one window.
D.htmlPlace = () => {
  const place = D.prf.htmlOutput();
  return ['windows', 'pane', 'session'].includes(place) ? place : 'window';
};
// A profile with the panel that held both lists gets the two panels.
if (D.prf.dbg()) {
  D.prf.threads(1);
  D.prf.sistack(1);
  D.prf.dbg(0);
}
// The integration level (tauri/integration.md): null (Off), 'observe'
// (Read Only) or 'control' (Full Control). It is kept in two preferences:
// agentControl set means control whatever agent holds; otherwise agent set
// means observe. The port follows each write, so the writes are ordered to
// pass only through the old level and the new one. In the session window
// D.agent holds the port's level, which RIDE_AGENT sets at startup.
D.integrationLevel = () => {
  if (D.agent) return D.agent.level();
  if (D.prf.agentControl()) return 'control';
  return D.prf.agent() ? 'observe' : null;
};
D.setIntegrationLevel = (level) => {
  if (level === 'control') {
    D.prf.agentControl(1); D.prf.agent(1);
  } else if (level === 'observe') {
    D.prf.agent(1); D.prf.agentControl(0);
  } else {
    D.prf.agent(0); D.prf.agentControl(0);
  }
};
if (D.el && D.win && D.prf.ime()) {
  const setImeExe = `${__dirname}\\windows-ime\\set-ime.exe`;
  const fs = nodeRequire('fs');
  const { spawn } = nodeRequire('child_process');
  fs.existsSync(setImeExe) && spawn(setImeExe, [process.pid], { stdio: ['ignore', 'ignore', 'ignore'] });
}

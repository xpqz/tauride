# Tauride release notes

What has changed since Tauride was forked from [Dyalog Ride](https://github.com/Dyalog/ride) 4.8 (commit [307003ef](https://github.com/xpqz/tauride/commit/307003ef), 7 September 2026).

- **†** marks changes made after 4.8.5 (7 December 2026). They are on `main` and will be in the next release.
- "Ride" links go to Ride's issue tracker, "Tauride" links to Tauride's. A few changes have no issue; those link to a pull request or commit.
- *(partly)* means that some of what the Ride issue asks for is still to do.

## New features

- Preferences is a pane that can stay open beside the session. Changes take effect at once, and each tab has Revert and Reset. † [Ride #1427](https://github.com/Dyalog/ride/issues/1427), [Tauride #353](https://github.com/xpqz/tauride/issues/353)
- Getting Started pane that introduces APL and Ride, with expressions to click and run. † [Tauride #186](https://github.com/xpqz/tauride/issues/186)
- Glyph ribbon: primitives grouped by meaning, as an alternative to the language bar (View > Use Ribbon). † [Tauride #325](https://github.com/xpqz/tauride/issues/325)
- The ribbon can be configured in Preferences > Ribbon: its groups, items and icons, phrases of your own, and the maximum number of rows. † [Tauride #351](https://github.com/xpqz/tauride/issues/351)
- View > HTML Output shows `3500⌶` pages in one window, several windows, a pane or the session. † [Ride #1423](https://github.com/Dyalog/ride/issues/1423), [Ride #588](https://github.com/Dyalog/ride/issues/588) *(partly)*, [Tauride #69](https://github.com/xpqz/tauride/issues/69)
- Open Dyalog Jupyter notebooks in a pane and run their cells in the session. Notebooks are not saved. † [Tauride #172](https://github.com/xpqz/tauride/issues/172), [Tauride #173](https://github.com/xpqz/tauride/issues/173), [Tauride #338](https://github.com/xpqz/tauride/issues/338)
- APL387 Unicode is the default APL font, and its proportional variant APL335 Unicode is used for tab titles, the Workspace Explorer, the Threads and SI Stack panes and the integration warning. APL385 Unicode can still be chosen in Preferences > Style, now also in a browser. † [Tauride #405](https://github.com/xpqz/tauride/issues/405)
- Threads and SI Stack are separate panes, replacing the Debug pane. † [Ride #1030](https://github.com/Dyalog/ride/issues/1030), [Tauride #97](https://github.com/xpqz/tauride/issues/97), [Tauride #329](https://github.com/xpqz/tauride/issues/329)
- File > New Item… asks for a name and a type, and opens the editor. [Ride #1071](https://github.com/Dyalog/ride/issues/1071) *(partly)*, [Tauride #185](https://github.com/xpqz/tauride/issues/185)
- The SI Stack pane has buttons to clear the stack, quit the function, and interrupt weakly or strongly. † [Tauride #369](https://github.com/xpqz/tauride/issues/369)
- View > Show Token Pool opens a pane that shows how many tokens of each type there are. † [Tauride #368](https://github.com/xpqz/tauride/issues/368)
- File > Link Folder… links a folder to the workspace. [Ride #1071](https://github.com/Dyalog/ride/issues/1071) *(partly)*, [Tauride #185](https://github.com/xpqz/tauride/issues/185)
- Menu items and PF keys can run APL without showing it in the session, with `=SILEX(expr)` and `<SILEX(expr)>`. [Tauride #185](https://github.com/xpqz/tauride/issues/185)
- View > Boxing and View > Rows set the `]box` and `]rows` options. [Tauride #123](https://github.com/xpqz/tauride/issues/123)
- Current Settings and Help under Boxing and Rows print only their answer, without the user command. † [Tauride #312](https://github.com/xpqz/tauride/issues/312)
- View > Clear Visible History. [Ride #824](https://github.com/Dyalog/ride/issues/824) *(partly)*, [Tauride #86](https://github.com/xpqz/tauride/issues/86)
- View > Show Trace/Edit Toolbar. [Ride #957](https://github.com/Dyalog/ride/issues/957), [Ride #1227](https://github.com/Dyalog/ride/issues/1227) *(partly)*, [Tauride #45](https://github.com/xpqz/tauride/issues/45)
- Inline tracing in the Action menu and the tracer's context menu. [Tauride #119](https://github.com/xpqz/tauride/issues/119)
- The status bar names each input state, such as Ready, Busy or Enter text. [Ride #1339](https://github.com/Dyalog/ride/issues/1339), [Tauride #42](https://github.com/xpqz/tauride/issues/42)
- A click on the busy icon in the status bar interrupts weakly, and a double-click strongly. † [Tauride #436](https://github.com/xpqz/tauride/issues/436)
- An icon for each input state. † [Ride #1339](https://github.com/Dyalog/ride/issues/1339), [Tauride PR #330](https://github.com/xpqz/tauride/pull/330)
- Clicks in the status bar: `&` shows or hides Threads, `⎕SI` shows or hides SI Stack, and a double-click on `⎕IO` switches it between 0 and 1. † [Tauride #367](https://github.com/xpqz/tauride/issues/367)
- The status bar has its numbers from the start, also in the browser and after connecting to an interpreter that is already running. † [Tauride #367](https://github.com/xpqz/tauride/issues/367)
- `{TID}` in window captions shows the current thread. [Ride #1386](https://github.com/Dyalog/ride/issues/1386), [Tauride #46](https://github.com/xpqz/tauride/issues/46)
- Copy and Find in the Protocol Log and About. [Ride #1295](https://github.com/Dyalog/ride/issues/1295), [Ride #1296](https://github.com/Dyalog/ride/issues/1296), [Ride #1297](https://github.com/Dyalog/ride/issues/1297), [Tauride #43](https://github.com/xpqz/tauride/issues/43)
- Copy, Copy All and Find in Status Output. † [Tauride #360](https://github.com/xpqz/tauride/issues/360)
- Find in About, the Protocol Log and Status Output uses the Find bar of WebView2 on Windows, and opens on F3 everywhere in the desktop app. † [Tauride #360](https://github.com/xpqz/tauride/issues/360)
- The Protocol Log can be filtered by message, cleared, scrolled automatically and wrapped. † [Tauride #374](https://github.com/xpqz/tauride/issues/374)
- `<LOG>` closes the window of the Protocol Log if it is open, and does not open another one. `<LOG>` and `<SSW>` work in the windows of the Protocol Log and Status Output too. † [Tauride #461](https://github.com/xpqz/tauride/issues/461)
- The Protocol Log and Status Output have the font size of the Session, and the shortcuts and Ctrl+wheel for the font size work in them. † [Tauride #401](https://github.com/xpqz/tauride/issues/401)
- The Protocol Log and Status Output can be panes of the main window (Preferences > General). In a browser, where neither was available, they are always panes. The Protocol Log has the APL font. † [Ride #980](https://github.com/Dyalog/ride/issues/980) *(partly)*, [Tauride #402](https://github.com/xpqz/tauride/issues/402)
- Clear in Status Output. † [Tauride #402](https://github.com/xpqz/tauride/issues/402)
- Fold a whole `:Select` block. [Ride #1275](https://github.com/Dyalog/ride/issues/1275), [Tauride #103](https://github.com/xpqz/tauride/issues/103)
- Function-relative line numbers in scripts. [Ride #1388](https://github.com/Dyalog/ride/issues/1388), [Tauride #22](https://github.com/xpqz/tauride/issues/22)
- F1 opens locally installed Dyalog documentation when there is any. [Tauride PR #170](https://github.com/xpqz/tauride/pull/170)
- The colour scheme can follow the system's light or dark setting; the light and dark themes are new; the Style tab lists installed APL fonts. [Tauride PR #169](https://github.com/xpqz/tauride/pull/169)
- Mac keyboard defaults, such as Cmd-S for Fix and Shift-Option-F for Reformat. [Ride #946](https://github.com/Dyalog/ride/issues/946), [Ride #217](https://github.com/Dyalog/ride/issues/217) *(partly)*, [Tauride #30](https://github.com/xpqz/tauride/issues/30), [Tauride #121](https://github.com/xpqz/tauride/issues/121)
- Cmd-W closes the focused session on macOS. [Tauride #127](https://github.com/xpqz/tauride/issues/127)
- Integration port, off by default: lets a local tool, such as an MCP server, read the session or, if allowed, control it. [Tauride #229](https://github.com/xpqz/tauride/issues/229)

## Desktop app

- Tauri replaces Electron: the macOS download is about 11 MB instead of 113 MB. [Tauride #135](https://github.com/xpqz/tauride/issues/135)
- All sessions run in one app, under one Dock or taskbar icon. [Ride #986](https://github.com/Dyalog/ride/issues/986)
- The macOS Window menu lists every session. [Ride #967](https://github.com/Dyalog/ride/issues/967)
- Faster start: no splash screen, and one webview per session instead of four. [Ride #849](https://github.com/Dyalog/ride/issues/849), [Tauride #141](https://github.com/xpqz/tauride/issues/141)
- Quitting ends the interpreters that Tauride started, also after a crash. [Ride #136](https://github.com/Dyalog/ride/issues/136) *(partly)*, [Tauride #150](https://github.com/xpqz/tauride/issues/150), [Tauride #213](https://github.com/xpqz/tauride/issues/213), [Tauride #240](https://github.com/xpqz/tauride/issues/240), [Tauride #259](https://github.com/xpqz/tauride/issues/259)
- Open HTML output windows no longer prevent quitting. [Ride #1420](https://github.com/Dyalog/ride/issues/1420)
- `ENABLE_CEF=0` is set for interpreters started from Linux. [Ride #204](https://github.com/Dyalog/ride/issues/204) *(partly)*, [1a517c04](https://github.com/xpqz/tauride/commit/1a517c04)
- A failed SSH login gives a clear message. [Ride #1228](https://github.com/Dyalog/ride/issues/1228) *(partly)*, [431c1eed](https://github.com/xpqz/tauride/commit/431c1eed)
- Native message boxes and file dialogs no longer block the app. [Tauride #136](https://github.com/xpqz/tauride/issues/136), [Tauride #247](https://github.com/xpqz/tauride/issues/247), [Tauride #250](https://github.com/xpqz/tauride/issues/250), [Tauride #252](https://github.com/xpqz/tauride/issues/252)
- Installers for Apple silicon Macs, Windows x64 and Linux x64. There is no Intel Mac or 32-bit Raspberry Pi build. [Ride #1412](https://github.com/Dyalog/ride/issues/1412)
- Browser-only Ride is a separate download. [23ab8234](https://github.com/xpqz/tauride/commit/23ab8234)

## Security

- Content from the interpreter cannot reach files or processes on your machine. † [Tauride #280](https://github.com/xpqz/tauride/issues/280)
- SSH host keys are checked against `known_hosts`. † [Tauride #282](https://github.com/xpqz/tauride/issues/282)
- TLS certificates must match the host when the system's root certificates are used. † [Tauride #283](https://github.com/xpqz/tauride/issues/283)
- Transcripts, history and saved connections are private to your user account on macOS and Linux. † [Tauride #284](https://github.com/xpqz/tauride/issues/284)
- Links open only web, mail and local help addresses. † [Tauride #285](https://github.com/xpqz/tauride/issues/285)
- Pages do not run inline scripts. † [Tauride #286](https://github.com/xpqz/tauride/issues/286)
- Monaco is bundled with a patched DOMPurify. † [Tauride #287](https://github.com/xpqz/tauride/issues/287)
- "via TLS/SSL" on the connection screen now uses TLS; it connected in plain text before. [Tauride #210](https://github.com/xpqz/tauride/issues/210)

## Session

- One INPUT LIMIT message per paste, not an endless series. [Ride #634](https://github.com/Dyalog/ride/issues/634), [Tauride #3](https://github.com/xpqz/tauride/issues/3)
- Enter on empty input at a `⎕:` prompt no longer gives a VALUE ERROR. [Ride #1256](https://github.com/Dyalog/ride/issues/1256), [Tauride #16](https://github.com/xpqz/tauride/issues/16)
- Pasting a numbered function listing redefines the function. [Ride #939](https://github.com/Dyalog/ride/issues/939), [Tauride #9](https://github.com/xpqz/tauride/issues/9)
- An input line of more than 512 characters stays whole when it is run. † [Tauride #429](https://github.com/xpqz/tauride/issues/429)
- Reformat (`<RD>`) works in the Session too, on the current line or multi-line block. † [Tauride #456](https://github.com/xpqz/tauride/issues/456)
- Unmatched opening brackets are marked. [Ride #1383](https://github.com/Dyalog/ride/issues/1383), [Tauride #21](https://github.com/xpqz/tauride/issues/21)
- The bracket beside a changed block is red, as the dot beside a changed line is. † [Tauride #462](https://github.com/xpqz/tauride/issues/462)
- An error while handling one message no longer stops the session. [Ride #1417](https://github.com/Dyalog/ride/issues/1417), [Tauride #37](https://github.com/xpqz/tauride/issues/37)
- An error while an editor opens no longer freezes the session. [Tauride #269](https://github.com/xpqz/tauride/issues/269)
- Trace on an empty line no longer leaves the session marked as busy. [Tauride #271](https://github.com/xpqz/tauride/issues/271)
- PF key commands take effect before keys pressed after them. [Tauride #234](https://github.com/xpqz/tauride/issues/234)
- What is typed right after Enter, or while a line runs, is no longer lost, and PF keys pressed then act once. † [Tauride #428](https://github.com/xpqz/tauride/issues/428)
- Typing while a line runs shows "Busy", and typing after the interpreter is gone shows "Disconnected", not "Cannot edit in read-only editor". † [Tauride #428](https://github.com/xpqz/tauride/issues/428)
- `⎕SI` in the status bar is updated when a function is quit in the tracer. † [Ride #1431](https://github.com/Dyalog/ride/issues/1431), [Tauride #317](https://github.com/xpqz/tauride/issues/317)
- The input state in the status bar no longer covers other fields in a narrow window: its text goes out of view, and its icon stays. The other fields take less room. † [Tauride #337](https://github.com/xpqz/tauride/issues/337)
- `Pos` in the status bar always shows the cursor position of the pane that has the focus. † [Tauride #337](https://github.com/xpqz/tauride/issues/337)
- The result of the first line stays in view; the Session no longer scrolls back to the start-up banner. † [Tauride #361](https://github.com/xpqz/tauride/issues/361)
- Output of another thread no longer clears the line being typed. † [Tauride #312](https://github.com/xpqz/tauride/issues/312)
- What is typed straight after a prefix sequence, such as `` `i10 ``, keeps its order when Ride is busy for a moment, also in editors. † [Tauride #455](https://github.com/xpqz/tauride/issues/455)
- Exit Multiline Input leaves an empty input line, and so does an interrupt during multi-line input with an interpreter on Windows. † [Tauride #377](https://github.com/xpqz/tauride/issues/377)

## Autocomplete

- Tab indents when there is nothing to complete. [Ride #431](https://github.com/Dyalog/ride/issues/431), [Ride #1394](https://github.com/Dyalog/ride/issues/1394), [Tauride #25](https://github.com/xpqz/tauride/issues/25), [Tauride #41](https://github.com/xpqz/tauride/issues/41)
- Backspace no longer opens the list when autocompletion is off. [Ride #913](https://github.com/Dyalog/ride/issues/913), [Tauride #5](https://github.com/xpqz/tauride/issues/5)
- Works before a closing bracket and in the middle of a line. [Ride #1204](https://github.com/Dyalog/ride/issues/1204), [Ride #947](https://github.com/Dyalog/ride/issues/947) *(partly)*, [Tauride #13](https://github.com/xpqz/tauride/issues/13)
- `:Property` and similar are offered inside `:Section`. [Ride #916](https://github.com/Dyalog/ride/issues/916), [Tauride #8](https://github.com/xpqz/tauride/issues/8)
- `:Field` is offered in classes. [Ride #1402](https://github.com/Dyalog/ride/issues/1402), [Tauride #26](https://github.com/xpqz/tauride/issues/26)
- A quick Tab after typing no longer cancels the list. [Tauride #258](https://github.com/xpqz/tauride/issues/258)

## Editor

- Monaco is upgraded from 0.31 to 0.57. [Tauride PR #111](https://github.com/xpqz/tauride/pull/111)
- Align Comments no longer duplicates comments or moves lines outside the selection. [Ride #745](https://github.com/Dyalog/ride/issues/745), [Tauride #4](https://github.com/xpqz/tauride/issues/4), [Tauride #39](https://github.com/xpqz/tauride/issues/39)
- Auto-indent preferences apply while typing. [Ride #1393](https://github.com/Dyalog/ride/issues/1393), [Tauride #24](https://github.com/xpqz/tauride/issues/24)
- The editor of the second namespace or class of a source has its own name in the title, not that of the first. † [Tauride #449](https://github.com/xpqz/tauride/issues/449)
- One message, with the reason, when a function cannot be fixed. [Ride #1251](https://github.com/Dyalog/ride/issues/1251), [Tauride #15](https://github.com/xpqz/tauride/issues/15)
- Line breaks inside a character literal no longer split the line. [Ride #1406](https://github.com/Dyalog/ride/issues/1406) *(partly)*, [Tauride #34](https://github.com/xpqz/tauride/issues/34)
- The source of several functions is shown as code: with colours, folding, stops, and line numbers for the source and for each function. † [Tauride #442](https://github.com/xpqz/tauride/issues/442)
- Show Value Tip shows the tip at the cursor. † [Tauride #272](https://github.com/xpqz/tauride/issues/272)
- Outlining chevrons are smaller, in a narrower column, and are shown whole at large font sizes. † [Tauride #382](https://github.com/xpqz/tauride/issues/382)
- Search and replace fields show what is typed in the APL font. † [Tauride #469](https://github.com/xpqz/tauride/issues/469)
- Go to Line and the command palette: Escape no longer closes the editor too, and the arrow keys, Home, End, Tab, Select All and Undo work in the box, not in the editor behind it. † [Tauride #363](https://github.com/xpqz/tauride/issues/363)
- Array notation is edited without a column for stops, traces and monitors. † [Tauride #365](https://github.com/xpqz/tauride/issues/365)
- Typing in an editor or a tracer that does not take text says why. † [Tauride #434](https://github.com/xpqz/tauride/issues/434)
- Edit in column 1, or a double-click on the line numbers, switches an array to array notation and back. † [Tauride #434](https://github.com/xpqz/tauride/issues/434)
- The toolbar of the editor and the tracer has a menu, which floating editors have too, and buttons for Previous Location, Toggle Local Name, and trace, stop and monitor points, which show the state of the current line. Line Numbers has moved to the menu, and Save changes and close is on Esc only. † [Tauride #372](https://github.com/xpqz/tauride/issues/372)
- Go to Line takes the number shown beside the line, and Previous Location goes back. † [Tauride #372](https://github.com/xpqz/tauride/issues/372)
- The numbers of lines within the functions of a script can be shown without the other line numbers, or hidden. † [Tauride #372](https://github.com/xpqz/tauride/issues/372)
- Toggle fold opens a closed block again, and there are commands to expand and collapse all outlines. † [Tauride #372](https://github.com/xpqz/tauride/issues/372)

## Syntax colouring

- Idioms keep their colour after a primitive. [Ride #1313](https://github.com/Dyalog/ride/issues/1313), [Tauride #17](https://github.com/xpqz/tauride/issues/17)
- Array notation: `(a)[]` followed by `⋄` is no longer coloured as array notation. [Ride #1382](https://github.com/Dyalog/ride/issues/1382), [Tauride #20](https://github.com/xpqz/tauride/issues/20)
- Array notation: names and values around `:` are coloured correctly. [Ride #1390](https://github.com/Dyalog/ride/issues/1390), [Tauride #23](https://github.com/xpqz/tauride/issues/23), [Tauride #129](https://github.com/xpqz/tauride/issues/129)
- Array notation: Toggle Local Name no longer adds the name to the first line. † [Tauride #372](https://github.com/xpqz/tauride/issues/372)
- Indented labels are coloured in full. [Ride #1391](https://github.com/Dyalog/ride/issues/1391), [Tauride #40](https://github.com/xpqz/tauride/issues/40)
- Text after `:Section` is coloured as a comment. [Ride #1403](https://github.com/Dyalog/ride/issues/1403), [Tauride #27](https://github.com/xpqz/tauride/issues/27)
- Namespace value tips no longer show a red bracket. [Ride #1366](https://github.com/Dyalog/ride/issues/1366), [Tauride #19](https://github.com/xpqz/tauride/issues/19)

## Tracing and debugging

- Edit in column 1, or a double-click on the line numbers, turns a tracer into an editor. [Ride #977](https://github.com/Dyalog/ride/issues/977), [Ride #1363](https://github.com/Dyalog/ride/issues/1363), [Tauride #10](https://github.com/xpqz/tauride/issues/10), [Tauride #38](https://github.com/xpqz/tauride/issues/38)
- Tracing into a dfn while another thread runs no longer fails. [Ride #1355](https://github.com/Dyalog/ride/issues/1355), [Tauride #18](https://github.com/xpqz/tauride/issues/18)
- Clear all trace/stop/monitor counts stops in unsaved editors. [Ride #914](https://github.com/Dyalog/ride/issues/914), [Tauride #6](https://github.com/xpqz/tauride/issues/6)
- Clear all trace/stop/monitor and Clear for active object remove all three kinds of mark from open editors and tracers, not only the stops, and take effect at once. † [Tauride #366](https://github.com/xpqz/tauride/issues/366)
- Stops, traces and monitors that are set or cleared in the Session appear in an open editor or tracer when it gets the focus. † [Tauride #366](https://github.com/xpqz/tauride/issues/366)
- Traces and monitors set in the editor are saved also when nothing else has changed, and stay with their lines when lines are inserted above them. † [Tauride #366](https://github.com/xpqz/tauride/issues/366)
- A key pressed while the tracer opens is no longer lost. [Tauride #233](https://github.com/xpqz/tauride/issues/233)
- Tracer tabs name their thread, and clicking one asks the interpreter to switch to it. The switch itself waits for an interpreter fix. † [Tauride #307](https://github.com/xpqz/tauride/issues/307)
- Stop, trace and monitor points, and the marks in the margin of the Session, scale with the font size. † [Tauride #379](https://github.com/xpqz/tauride/issues/379)
- Interrupt in the toolbar of the tracer works while something runs, and there is a button for a strong interrupt too. † [Tauride #369](https://github.com/xpqz/tauride/issues/369)
- Strong interrupt at `⍞` input asks for an answer if the interpreter is on Windows, where an interrupt cannot end the input. † [Tauride #369](https://github.com/xpqz/tauride/issues/369)

## Panes, focus and windows

- A maximised session keeps its size when a docked tracer opens or closes. [Tauride #204](https://github.com/xpqz/tauride/issues/204), [Tauride #205](https://github.com/xpqz/tauride/issues/205)
- Opening an editor beside other panes no longer squeezes the session. [Tauride #222](https://github.com/xpqz/tauride/issues/222)
- Focus is kept after dragging a tab, or maximising or restoring a pane. [Tauride #208](https://github.com/xpqz/tauride/issues/208)
- Browser-only Ride: dialogs have an outline and a shadow, so that they stand out from the Session. † [Tauride #383](https://github.com/xpqz/tauride/issues/383)
- A tracer that opens at a stop leaves the focus where it was. [Tauride #207](https://github.com/xpqz/tauride/issues/207), [Tauride #243](https://github.com/xpqz/tauride/issues/243)
- Side panels keep their width when the window is resized. † [Tauride #344](https://github.com/xpqz/tauride/issues/344)
- Showing or hiding a side panel leaves the focus in place. † [Tauride #326](https://github.com/xpqz/tauride/issues/326)
- The Close window command also closes side panels, HTML output and notebooks. † [Tauride #359](https://github.com/xpqz/tauride/issues/359)
- The mark for unsaved changes on a tab has no coloured background, and shows a × while the pointer is on it. † [Tauride #378](https://github.com/xpqz/tauride/issues/378)
- The title of an editor starts with the glyph of the type of the item, such as `∇` for a function, if the item can be edited. The tooltip names the type. † [Tauride #440](https://github.com/xpqz/tauride/issues/440)
- A new item has a star on its tab until it is saved, in place of the mark for unsaved changes. † [Tauride #440](https://github.com/xpqz/tauride/issues/440)
- The × that closes a tab is larger. † [Tauride #440](https://github.com/xpqz/tauride/issues/440)
- Fix creates a new item without changes too. † [Tauride #440](https://github.com/xpqz/tauride/issues/440)
- A new array has to be saved before it can be edited in array notation, as the interpreter would crash. † [Tauride #440](https://github.com/xpqz/tauride/issues/440)
- Floating editors have the mark for unsaved changes after the name. † [Tauride #440](https://github.com/xpqz/tauride/issues/440)
- The first click in an editor works after a tracer restores it from maximised. † [Tauride #345](https://github.com/xpqz/tauride/issues/345)
- Floating editors reopen where they were. [Tauride #206](https://github.com/xpqz/tauride/issues/206), [Tauride #218](https://github.com/xpqz/tauride/issues/218)
- Floating editors opened at startup are no longer empty. [Tauride #268](https://github.com/xpqz/tauride/issues/268)
- Browser-only Ride: About fits in the browser window and can be resized. † [Tauride #403](https://github.com/xpqz/tauride/issues/403)
- Closing a maximised floating pane no longer breaks its window. [Tauride #248](https://github.com/xpqz/tauride/issues/248)
- Status fields that do not fit can be scrolled, with buttons or the mouse wheel. † [Tauride #375](https://github.com/xpqz/tauride/issues/375)
- A floating tracer keeps its output after an editor beside it closes. [Tauride #249](https://github.com/xpqz/tauride/issues/249)
- Workspace Explorer replies go to the right item, and values no longer vanish. [Ride #1416](https://github.com/Dyalog/ride/issues/1416), [Tauride #36](https://github.com/xpqz/tauride/issues/36)
- Browser-only Ride: a dialog opened just after start-up keeps the keyboard on macOS. † [Tauride #362](https://github.com/xpqz/tauride/issues/362)
- Choosing a menu item gives the keyboard back to the pane that had it. † [Tauride #311](https://github.com/xpqz/tauride/issues/311)
- Opening a floating editor leaves Status Output open. † [Tauride #402](https://github.com/xpqz/tauride/issues/402)

## Preferences and connection screen

- Preferences tabs no longer cover or misplace their controls. † [Ride #1422](https://github.com/Dyalog/ride/issues/1422), [Ride #1425](https://github.com/Dyalog/ride/issues/1425), [Ride #1429](https://github.com/Dyalog/ride/issues/1429), [Tauride #335](https://github.com/xpqz/tauride/issues/335)
- Enter presses the default button on the connection screen. † [Tauride #315](https://github.com/xpqz/tauride/issues/315)
- Taller keys on the Keyboard tab, and "OK" in capitals. † [Tauride #310](https://github.com/xpqz/tauride/issues/310)
- The button that Enter presses has the colours of the other buttons and a line inside its edge. It was orange. † [Tauride #310](https://github.com/xpqz/tauride/issues/310)
- The § key is shown correctly in shortcuts. [Ride #809](https://github.com/Dyalog/ride/issues/809), [Tauride #29](https://github.com/xpqz/tauride/issues/29)
- Increase Font Size also works with the plus key. [Ride #1380](https://github.com/Dyalog/ride/issues/1380), [Tauride #32](https://github.com/xpqz/tauride/issues/32)
- The scrollbar is visible in dark colour schemes. [Ride #1192](https://github.com/Dyalog/ride/issues/1192), [Tauride #12](https://github.com/xpqz/tauride/issues/12)
- Cloning a configuration fills in its name. [Ride #1215](https://github.com/Dyalog/ride/issues/1215), [Tauride #14](https://github.com/xpqz/tauride/issues/14)
- New puts the cursor in the name field. † [Tauride #320](https://github.com/xpqz/tauride/issues/320)
- Browser-only Ride: the page gets all its colours when the scheme changes between light and dark. † [Tauride #380](https://github.com/xpqz/tauride/issues/380)
- Radio buttons instead of drop-down lists for the settings with few options in Preferences > General. † [Tauride #404](https://github.com/xpqz/tauride/issues/404)
- A check box shows when Tab gives it the focus. † [Tauride #374](https://github.com/xpqz/tauride/issues/374)

## Fixes to Tauride itself

These mostly concern the new desktop shell, the Monaco upgrade or features that Ride does not have, so read them as repairs, not as improvements over Ride.

- Windows reopen where they were, also on a second display. [Tauride #224](https://github.com/xpqz/tauride/issues/224), [Tauride #226](https://github.com/xpqz/tauride/issues/226)
- Windows can be resized vertically on macOS. [Tauride #143](https://github.com/xpqz/tauride/issues/143)
- Opening connection details no longer shrinks a fullscreen window. [Tauride #125](https://github.com/xpqz/tauride/issues/125)
- Connection details no longer leave the window too wide on Windows. [Tauride #221](https://github.com/xpqz/tauride/issues/221)
- The connection window no longer stays wide at times after its details are hidden. † [Tauride #470](https://github.com/xpqz/tauride/issues/470)
- The connection window keeps its normal size when it is maximised or full screen, and opens maximised if it was left so. † [Tauride #473](https://github.com/xpqz/tauride/issues/473)
- A window that was minimised when Tauride quit has its size and place at the next start. † [Tauride #474](https://github.com/xpqz/tauride/issues/474)
- Changing a size limit no longer un-maximises a window on Windows. [Tauride #216](https://github.com/xpqz/tauride/issues/216)
- Floating editors on another display can be clicked on macOS. [Tauride #241](https://github.com/xpqz/tauride/issues/241)
- Floating windows on Windows and Linux no longer have an empty strip above the editor. † [Tauride #342](https://github.com/xpqz/tauride/issues/342)
- Dialogs fit their content. [Tauride #187](https://github.com/xpqz/tauride/issues/187), [Tauride PR #223](https://github.com/xpqz/tauride/pull/223)
- Find, Go to Line or the command palette opened just after start-up keeps the keyboard on macOS. † [Tauride #422](https://github.com/xpqz/tauride/issues/422)
- Close window closes the side panel that was clicked just after start-up on macOS. It closed the whole window. † [Tauride #359](https://github.com/xpqz/tauride/issues/359)
- A reused dialog window no longer cuts off its buttons on macOS. † [Tauride #358](https://github.com/xpqz/tauride/issues/358)
- Dialogs open over their window on Windows and Linux. [Tauride #225](https://github.com/xpqz/tauride/issues/225), [Tauride #246](https://github.com/xpqz/tauride/issues/246)
- The New Item name dialog closes before the kind dialog opens on Windows. [Tauride #230](https://github.com/xpqz/tauride/issues/230)
- Saving the window state no longer risks a deadlock. [Tauride #242](https://github.com/xpqz/tauride/issues/242)
- A closed connection reports one error, not one per write. [Tauride #211](https://github.com/xpqz/tauride/issues/211)
- Status output keeps its order. [Tauride #254](https://github.com/xpqz/tauride/issues/254)
- A window closed before its page has loaded no longer stays open. † [Tauride #306](https://github.com/xpqz/tauride/issues/306)
- New Item no longer leaves the session busy until its editor closes. [Tauride #264](https://github.com/xpqz/tauride/issues/264)
- New Item asks for the type only if the name is new, can make an interface, says why it cannot use a name, and adds no line to the session. † [Tauride #373](https://github.com/xpqz/tauride/issues/373)
- Silent execution works while threads are suspended. † [Tauride #323](https://github.com/xpqz/tauride/issues/323)
- A silent query sent while the interpreter is busy no longer leaves the status on Busy. † [Tauride #334](https://github.com/xpqz/tauride/issues/334)
- A silent query gets its answer when threads stop, or lines typed earlier run, just after it is sent. † [Tauride #357](https://github.com/xpqz/tauride/issues/357)
- Integration menu shows the level set by `RIDE_AGENT`. [Tauride #164](https://github.com/xpqz/tauride/issues/164)
- Integration: a request for an unknown name is answered at once, and `--timeout` is respected and reported correctly. [Tauride #165](https://github.com/xpqz/tauride/issues/165), [Tauride #266](https://github.com/xpqz/tauride/issues/266)
- Integration: lines run by a tool are echoed with the prompt indent. [Tauride #166](https://github.com/xpqz/tauride/issues/166)
- Integration: a cancelled confirmation no longer reappears. [Tauride #139](https://github.com/xpqz/tauride/issues/139)
- Integration: its status label no longer hides other status bar fields. [Tauride #236](https://github.com/xpqz/tauride/issues/236)
- DevTools no longer reopen at every launch. [Tauride #183](https://github.com/xpqz/tauride/issues/183)
- Toggle DevTools can close DevTools on Windows. [Tauride #220](https://github.com/xpqz/tauride/issues/220)
- No sticky line under the language bar. [Tauride #188](https://github.com/xpqz/tauride/issues/188)
- The line numbers of a script and those of its functions are in columns of their own. † [Tauride #364](https://github.com/xpqz/tauride/issues/364)
- Syntax colours survive theme and indentation changes. [Tauride #131](https://github.com/xpqz/tauride/issues/131)
- The selected suggestion is readable in light colours, and so are the typed characters in it in dark ones. † [Tauride #421](https://github.com/xpqz/tauride/issues/421)
- Copy with nothing selected no longer empties the clipboard on Linux. [Tauride #232](https://github.com/xpqz/tauride/issues/232)
- Typing a bracket in the session no longer logs an error. † [Tauride #308](https://github.com/xpqz/tauride/issues/308)
- Browser-only Ride: Enter runs the line in Firefox. † [Tauride #276](https://github.com/xpqz/tauride/issues/276)
- Browser-only Ride: fonts and images load after the session connects. † [Tauride #278](https://github.com/xpqz/tauride/issues/278)
- Pages are no longer drawn at a negative zoom on some Wayland desktops. [Tauride PR #171](https://github.com/xpqz/tauride/pull/171)
- Silent expressions, such as those of menu items, no longer show in the Session after a reconnection. † [Tauride #381](https://github.com/xpqz/tauride/issues/381)
- A click in the macOS menu bar is no longer lost while the menu is being updated. † [d1cf5360](https://github.com/xpqz/tauride/commit/d1cf53608470528770ef314ab857d0397a0048f8)

Explain Last Error ([Tauride #145](https://github.com/xpqz/tauride/issues/145)) was added after 4.8.4 and removed before 4.8.5 ([Tauride #228](https://github.com/xpqz/tauride/issues/228)), so no release contains it.
- Silent expressions, such as those of menu items, no longer wait for the next line after a line was skipped in the tracer or the SI Stack was clicked. † [Tauride #369](https://github.com/xpqz/tauride/issues/369)

## Testing

- UI tests run against the real app on Linux and Windows for each change, and against browser-only Ride. [Ride #1231](https://github.com/Dyalog/ride/issues/1231), [Tauride #191](https://github.com/xpqz/tauride/issues/191), [Tauride #195](https://github.com/xpqz/tauride/issues/195), [Tauride #215](https://github.com/xpqz/tauride/issues/215), [Tauride #262](https://github.com/xpqz/tauride/issues/262)
- Unit tests run on all three platforms, with a fake interpreter, lint checks and coverage. [Tauride #192](https://github.com/xpqz/tauride/issues/192), [Tauride #193](https://github.com/xpqz/tauride/issues/193), [Tauride #194](https://github.com/xpqz/tauride/issues/194), [Tauride #196](https://github.com/xpqz/tauride/issues/196), [Tauride #198](https://github.com/xpqz/tauride/issues/198), [Tauride #199](https://github.com/xpqz/tauride/issues/199), [Tauride #212](https://github.com/xpqz/tauride/issues/212)
- A test runs Ride's commands and checks that none leaves the session blocked. [Tauride #270](https://github.com/xpqz/tauride/issues/270)

Fixes to the tests themselves are not listed.

## Ride issues that no longer apply

These concern Electron or Ride's build system, which Tauride does not use: [Ride #669](https://github.com/Dyalog/ride/issues/669), [Ride #730](https://github.com/Dyalog/ride/issues/730), [Ride #731](https://github.com/Dyalog/ride/issues/731), [Ride #943](https://github.com/Dyalog/ride/issues/943), [Ride #953](https://github.com/Dyalog/ride/issues/953), [Ride #991](https://github.com/Dyalog/ride/issues/991), [Ride #996](https://github.com/Dyalog/ride/issues/996), [Ride #1020](https://github.com/Dyalog/ride/issues/1020), [Ride #1092](https://github.com/Dyalog/ride/issues/1092), [Ride #1094](https://github.com/Dyalog/ride/issues/1094), [Ride #1207](https://github.com/Dyalog/ride/issues/1207), [Ride #1214](https://github.com/Dyalog/ride/issues/1214), [Ride #1246](https://github.com/Dyalog/ride/issues/1246), [Ride #1247](https://github.com/Dyalog/ride/issues/1247), [Ride #1248](https://github.com/Dyalog/ride/issues/1248), [Ride #1252](https://github.com/Dyalog/ride/issues/1252), [Ride #1276](https://github.com/Dyalog/ride/issues/1276), [Ride #1321](https://github.com/Dyalog/ride/issues/1321), [Ride #1362](https://github.com/Dyalog/ride/issues/1362)

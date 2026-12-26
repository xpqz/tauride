# Tauride release notes

What has changed since Tauride was forked from [Dyalog Ride](https://github.com/Dyalog/ride) 4.8 (commit [307003ef](https://github.com/xpqz/tauride/commit/307003ef), 7 September 2026).

- **†** marks changes made after 4.8.5 (7 December 2026). They are on `main` and will be in the next release.
- "Ride" links go to Ride's issue tracker, "Tauride" links to Tauride's. A few changes have no issue; those link to a pull request or commit.
- *(partly)* means that some of what the Ride issue asks for is still to do.

## New features

- Preferences is a pane that can stay open beside the session. Changes take effect at once, and each tab has Revert and Reset. † [Ride #1427](https://github.com/Dyalog/ride/issues/1427), [Tauride #353](https://github.com/xpqz/tauride/issues/353)
- Getting Started pane that introduces APL and Ride, with expressions to click and run. † [Tauride #186](https://github.com/xpqz/tauride/issues/186)
- Glyph ribbon: primitives grouped by meaning, as an alternative to the language bar (View > Use Ribbon). † [Tauride #325](https://github.com/xpqz/tauride/issues/325)
- View > HTML Output shows `3500⌶` pages in one window, several windows, a pane or the session. † [Ride #1423](https://github.com/Dyalog/ride/issues/1423), [Ride #588](https://github.com/Dyalog/ride/issues/588) *(partly)*, [Tauride #69](https://github.com/xpqz/tauride/issues/69)
- Open Dyalog Jupyter notebooks in a pane and run their cells in the session. Notebooks are not saved. † [Tauride #172](https://github.com/xpqz/tauride/issues/172), [Tauride #173](https://github.com/xpqz/tauride/issues/173), [Tauride #338](https://github.com/xpqz/tauride/issues/338)
- Threads and SI Stack are separate panes, replacing the Debug pane. † [Ride #1030](https://github.com/Dyalog/ride/issues/1030), [Tauride #97](https://github.com/xpqz/tauride/issues/97), [Tauride #329](https://github.com/xpqz/tauride/issues/329)
- File > New Item… asks for a name and a kind, and opens the editor. [Ride #1071](https://github.com/Dyalog/ride/issues/1071) *(partly)*, [Tauride #185](https://github.com/xpqz/tauride/issues/185)
- File > Link Folder… links a folder to the workspace. [Ride #1071](https://github.com/Dyalog/ride/issues/1071) *(partly)*, [Tauride #185](https://github.com/xpqz/tauride/issues/185)
- Menu items and PF keys can run APL without showing it in the session, with `=SILEX(expr)` and `<SILEX(expr)>`. [Tauride #185](https://github.com/xpqz/tauride/issues/185)
- View > Boxing and View > Rows set the `]box` and `]rows` options. [Tauride #123](https://github.com/xpqz/tauride/issues/123)
- View > Clear Visible History. [Ride #824](https://github.com/Dyalog/ride/issues/824) *(partly)*, [Tauride #86](https://github.com/xpqz/tauride/issues/86)
- View > Show Trace/Edit Toolbar. [Ride #957](https://github.com/Dyalog/ride/issues/957), [Ride #1227](https://github.com/Dyalog/ride/issues/1227) *(partly)*, [Tauride #45](https://github.com/xpqz/tauride/issues/45)
- Inline tracing in the Action menu and the tracer's context menu. [Tauride #119](https://github.com/xpqz/tauride/issues/119)
- The status bar names each input state, such as Ready, Busy or Enter text. [Ride #1339](https://github.com/Dyalog/ride/issues/1339), [Tauride #42](https://github.com/xpqz/tauride/issues/42)
- An icon for each input state. † [Ride #1339](https://github.com/Dyalog/ride/issues/1339), [Tauride PR #330](https://github.com/xpqz/tauride/pull/330)
- `{TID}` in window captions shows the current thread. [Ride #1386](https://github.com/Dyalog/ride/issues/1386), [Tauride #46](https://github.com/xpqz/tauride/issues/46)
- Copy and Find in the Protocol Log and About. [Ride #1295](https://github.com/Dyalog/ride/issues/1295), [Ride #1296](https://github.com/Dyalog/ride/issues/1296), [Ride #1297](https://github.com/Dyalog/ride/issues/1297), [Tauride #43](https://github.com/xpqz/tauride/issues/43)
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
- Unmatched opening brackets are marked. [Ride #1383](https://github.com/Dyalog/ride/issues/1383), [Tauride #21](https://github.com/xpqz/tauride/issues/21)
- An error while handling one message no longer stops the session. [Ride #1417](https://github.com/Dyalog/ride/issues/1417), [Tauride #37](https://github.com/xpqz/tauride/issues/37)
- An error while an editor opens no longer freezes the session. [Tauride #269](https://github.com/xpqz/tauride/issues/269)
- Trace on an empty line no longer leaves the session marked as busy. [Tauride #271](https://github.com/xpqz/tauride/issues/271)
- PF key commands take effect before keys pressed after them. [Tauride #234](https://github.com/xpqz/tauride/issues/234)
- `⎕SI` in the status bar is updated when a function is quit in the tracer. † [Ride #1431](https://github.com/Dyalog/ride/issues/1431), [Tauride #317](https://github.com/xpqz/tauride/issues/317)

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
- One message, with the reason, when a function cannot be fixed. [Ride #1251](https://github.com/Dyalog/ride/issues/1251), [Tauride #15](https://github.com/xpqz/tauride/issues/15)
- Line breaks inside a character literal no longer split the line. [Ride #1406](https://github.com/Dyalog/ride/issues/1406) *(partly)*, [Tauride #34](https://github.com/xpqz/tauride/issues/34)
- Show Value Tip shows the tip at the cursor. † [Tauride #272](https://github.com/xpqz/tauride/issues/272)

## Syntax colouring

- Idioms keep their colour after a primitive. [Ride #1313](https://github.com/Dyalog/ride/issues/1313), [Tauride #17](https://github.com/xpqz/tauride/issues/17)
- Array notation: `(a)[]` followed by `⋄` is no longer coloured as array notation. [Ride #1382](https://github.com/Dyalog/ride/issues/1382), [Tauride #20](https://github.com/xpqz/tauride/issues/20)
- Array notation: names and values around `:` are coloured correctly. [Ride #1390](https://github.com/Dyalog/ride/issues/1390), [Tauride #23](https://github.com/xpqz/tauride/issues/23), [Tauride #129](https://github.com/xpqz/tauride/issues/129)
- Indented labels are coloured in full. [Ride #1391](https://github.com/Dyalog/ride/issues/1391), [Tauride #40](https://github.com/xpqz/tauride/issues/40)
- Text after `:Section` is coloured as a comment. [Ride #1403](https://github.com/Dyalog/ride/issues/1403), [Tauride #27](https://github.com/xpqz/tauride/issues/27)
- Namespace value tips no longer show a red bracket. [Ride #1366](https://github.com/Dyalog/ride/issues/1366), [Tauride #19](https://github.com/xpqz/tauride/issues/19)

## Tracing and debugging

- Edit in column 1, or a double-click on the line numbers, turns a tracer into an editor. [Ride #977](https://github.com/Dyalog/ride/issues/977), [Ride #1363](https://github.com/Dyalog/ride/issues/1363), [Tauride #10](https://github.com/xpqz/tauride/issues/10), [Tauride #38](https://github.com/xpqz/tauride/issues/38)
- Tracing into a dfn while another thread runs no longer fails. [Ride #1355](https://github.com/Dyalog/ride/issues/1355), [Tauride #18](https://github.com/xpqz/tauride/issues/18)
- Clear all trace/stop/monitor counts stops in unsaved editors. [Ride #914](https://github.com/Dyalog/ride/issues/914), [Tauride #6](https://github.com/xpqz/tauride/issues/6)
- A key pressed while the tracer opens is no longer lost. [Tauride #233](https://github.com/xpqz/tauride/issues/233)
- Tracer tabs name their thread, and clicking one asks the interpreter to switch to it. The switch itself waits for an interpreter fix. † [Tauride #307](https://github.com/xpqz/tauride/issues/307)

## Panes, focus and windows

- A maximised session keeps its size when a docked tracer opens or closes. [Tauride #204](https://github.com/xpqz/tauride/issues/204), [Tauride #205](https://github.com/xpqz/tauride/issues/205)
- Opening an editor beside other panes no longer squeezes the session. [Tauride #222](https://github.com/xpqz/tauride/issues/222)
- Focus is kept after dragging a tab, or maximising or restoring a pane. [Tauride #208](https://github.com/xpqz/tauride/issues/208)
- A tracer that opens at a stop leaves the focus where it was. [Tauride #207](https://github.com/xpqz/tauride/issues/207), [Tauride #243](https://github.com/xpqz/tauride/issues/243)
- Side panels keep their width when the window is resized. † [Tauride #344](https://github.com/xpqz/tauride/issues/344)
- Showing or hiding a side panel leaves the focus in place. † [Tauride #326](https://github.com/xpqz/tauride/issues/326)
- The first click in an editor works after a tracer restores it from maximised. † [Tauride #345](https://github.com/xpqz/tauride/issues/345)
- Floating editors reopen where they were. [Tauride #206](https://github.com/xpqz/tauride/issues/206), [Tauride #218](https://github.com/xpqz/tauride/issues/218)
- Floating editors opened at startup are no longer empty. [Tauride #268](https://github.com/xpqz/tauride/issues/268)
- Closing a maximised floating pane no longer breaks its window. [Tauride #248](https://github.com/xpqz/tauride/issues/248)
- A floating tracer keeps its output after an editor beside it closes. [Tauride #249](https://github.com/xpqz/tauride/issues/249)
- Workspace Explorer replies go to the right item, and values no longer vanish. [Ride #1416](https://github.com/Dyalog/ride/issues/1416), [Tauride #36](https://github.com/xpqz/tauride/issues/36)

## Preferences and connection screen

- Preferences tabs no longer cover or misplace their controls. † [Ride #1422](https://github.com/Dyalog/ride/issues/1422), [Ride #1425](https://github.com/Dyalog/ride/issues/1425), [Ride #1429](https://github.com/Dyalog/ride/issues/1429), [Tauride #335](https://github.com/xpqz/tauride/issues/335)
- Enter presses the default button on the connection screen. † [Tauride #315](https://github.com/xpqz/tauride/issues/315)
- Taller keys on the Keyboard tab, and "OK" in capitals. † [Tauride #310](https://github.com/xpqz/tauride/issues/310)
- The § key is shown correctly in shortcuts. [Ride #809](https://github.com/Dyalog/ride/issues/809), [Tauride #29](https://github.com/xpqz/tauride/issues/29)
- Increase Font Size also works with the plus key. [Ride #1380](https://github.com/Dyalog/ride/issues/1380), [Tauride #32](https://github.com/xpqz/tauride/issues/32)
- The scrollbar is visible in dark colour schemes. [Ride #1192](https://github.com/Dyalog/ride/issues/1192), [Tauride #12](https://github.com/xpqz/tauride/issues/12)
- Cloning a configuration fills in its name. [Ride #1215](https://github.com/Dyalog/ride/issues/1215), [Tauride #14](https://github.com/xpqz/tauride/issues/14)
- New puts the cursor in the name field. † [Tauride #320](https://github.com/xpqz/tauride/issues/320)

## Fixes to Tauride itself

These mostly concern the new desktop shell, the Monaco upgrade or features that Ride does not have, so read them as repairs, not as improvements over Ride.

- Windows reopen where they were, also on a second display. [Tauride #224](https://github.com/xpqz/tauride/issues/224), [Tauride #226](https://github.com/xpqz/tauride/issues/226)
- Windows can be resized vertically on macOS. [Tauride #143](https://github.com/xpqz/tauride/issues/143)
- Opening connection details no longer shrinks a fullscreen window. [Tauride #125](https://github.com/xpqz/tauride/issues/125)
- Connection details no longer leave the window too wide on Windows. [Tauride #221](https://github.com/xpqz/tauride/issues/221)
- Changing a size limit no longer un-maximises a window on Windows. [Tauride #216](https://github.com/xpqz/tauride/issues/216)
- Floating editors on another display can be clicked on macOS. [Tauride #241](https://github.com/xpqz/tauride/issues/241)
- Floating windows on Windows and Linux no longer have an empty strip above the editor. † [Tauride #342](https://github.com/xpqz/tauride/issues/342)
- Dialogs fit their content. [Tauride #187](https://github.com/xpqz/tauride/issues/187), [Tauride PR #223](https://github.com/xpqz/tauride/pull/223)
- A reused dialog window no longer cuts off its buttons on macOS. † [Tauride #358](https://github.com/xpqz/tauride/issues/358)
- Dialogs open over their window on Windows and Linux. [Tauride #225](https://github.com/xpqz/tauride/issues/225), [Tauride #246](https://github.com/xpqz/tauride/issues/246)
- The New Item name dialog closes before the kind dialog opens on Windows. [Tauride #230](https://github.com/xpqz/tauride/issues/230)
- Saving the window state no longer risks a deadlock. [Tauride #242](https://github.com/xpqz/tauride/issues/242)
- A closed connection reports one error, not one per write. [Tauride #211](https://github.com/xpqz/tauride/issues/211)
- Status output keeps its order. [Tauride #254](https://github.com/xpqz/tauride/issues/254)
- A window closed before its page has loaded no longer stays open. † [Tauride #306](https://github.com/xpqz/tauride/issues/306)
- New Item no longer leaves the session busy until its editor closes. [Tauride #264](https://github.com/xpqz/tauride/issues/264)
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
- Syntax colours survive theme and indentation changes. [Tauride #131](https://github.com/xpqz/tauride/issues/131)
- Copy with nothing selected no longer empties the clipboard on Linux. [Tauride #232](https://github.com/xpqz/tauride/issues/232)
- Typing a bracket in the session no longer logs an error. † [Tauride #308](https://github.com/xpqz/tauride/issues/308)
- Browser-only Ride: Enter runs the line in Firefox. † [Tauride #276](https://github.com/xpqz/tauride/issues/276)
- Browser-only Ride: fonts and images load after the session connects. † [Tauride #278](https://github.com/xpqz/tauride/issues/278)
- Pages are no longer drawn at a negative zoom on some Wayland desktops. [Tauride PR #171](https://github.com/xpqz/tauride/pull/171)

Explain Last Error ([Tauride #145](https://github.com/xpqz/tauride/issues/145)) was added after 4.8.4 and removed before 4.8.5 ([Tauride #228](https://github.com/xpqz/tauride/issues/228)), so no release contains it.

## Testing

- UI tests run against the real app on Linux and Windows for each change, and against browser-only Ride. [Ride #1231](https://github.com/Dyalog/ride/issues/1231), [Tauride #191](https://github.com/xpqz/tauride/issues/191), [Tauride #195](https://github.com/xpqz/tauride/issues/195), [Tauride #215](https://github.com/xpqz/tauride/issues/215), [Tauride #262](https://github.com/xpqz/tauride/issues/262)
- Unit tests run on all three platforms, with a fake interpreter, lint checks and coverage. [Tauride #192](https://github.com/xpqz/tauride/issues/192), [Tauride #193](https://github.com/xpqz/tauride/issues/193), [Tauride #194](https://github.com/xpqz/tauride/issues/194), [Tauride #196](https://github.com/xpqz/tauride/issues/196), [Tauride #198](https://github.com/xpqz/tauride/issues/198), [Tauride #199](https://github.com/xpqz/tauride/issues/199), [Tauride #212](https://github.com/xpqz/tauride/issues/212)
- A test runs Ride's commands and checks that none leaves the session blocked. [Tauride #270](https://github.com/xpqz/tauride/issues/270)

Fixes to the tests themselves are not listed.

## Ride issues that no longer apply

These concern Electron or Ride's build system, which Tauride does not use: [Ride #669](https://github.com/Dyalog/ride/issues/669), [Ride #730](https://github.com/Dyalog/ride/issues/730), [Ride #731](https://github.com/Dyalog/ride/issues/731), [Ride #943](https://github.com/Dyalog/ride/issues/943), [Ride #953](https://github.com/Dyalog/ride/issues/953), [Ride #991](https://github.com/Dyalog/ride/issues/991), [Ride #996](https://github.com/Dyalog/ride/issues/996), [Ride #1020](https://github.com/Dyalog/ride/issues/1020), [Ride #1092](https://github.com/Dyalog/ride/issues/1092), [Ride #1094](https://github.com/Dyalog/ride/issues/1094), [Ride #1207](https://github.com/Dyalog/ride/issues/1207), [Ride #1214](https://github.com/Dyalog/ride/issues/1214), [Ride #1246](https://github.com/Dyalog/ride/issues/1246), [Ride #1247](https://github.com/Dyalog/ride/issues/1247), [Ride #1248](https://github.com/Dyalog/ride/issues/1248), [Ride #1252](https://github.com/Dyalog/ride/issues/1252), [Ride #1276](https://github.com/Dyalog/ride/issues/1276), [Ride #1321](https://github.com/Dyalog/ride/issues/1321), [Ride #1362](https://github.com/Dyalog/ride/issues/1362)

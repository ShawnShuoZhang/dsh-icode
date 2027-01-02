# Using iCode in DSH Desktop and Web

Switch between **DSH** and **iCode** at the top left. Each backend keeps its own workspace, session, input drafts and running tasks. After switching back to DSH, iCode panels, menu entries and shortcuts are disabled; pending approvals must be handled in the tab that owns them.

## Desktop and Web

Install the plugin as described in the [start guide](../README.md), then open DeepSeek Harness Desktop. The first launch starts in DSH; later launches restore the last selected backend. Selecting iCode starts the local Python environment. If startup fails, the window returns to DSH and explains why.

- Use **Add workspace** in the iCode sidebar to open the system folder picker. The default directory is `Documents/iCode` under the user profile. Set `DSH_ICODE_WORKDIR` to another existing directory before launch if needed. Native sessions continue to use their own working directories.
- On Windows, `Ctrl+N` creates a new session only in the current backend. In the iCode composer, `Ctrl+O` edits the draft; pressing it again saves the text back into the composer. In DSH, `Ctrl+O` remains the native add-workspace shortcut.
- The right-sidebar **Start** page keeps workspace files, a new terminal and the embedded browser. In iCode sessions, **Ask aside** and **File changes** follow those entries. The iCode browser uses DSH's embedded web view, so site embedding restrictions still apply. Switch to DSH for features requiring its independent Electron browser.
- Desktop reuses its own local service and native terminal modules. The main window owns authentication, menus and native directory selection. The iCode document is served as an authorized same-origin view; messages, workspaces and tool approvals remain separated by backend.
- Web and Desktop share the native iCode archive. If another client holds a session, save drafts and use **Terminal handoff** to release the write lock before continuing.

## First use

1. Select an iCode workspace. Directories added through the sidebar also enter iCode's workspace registry. Native sessions that only have a working directory are grouped by directory. When changing directories, expand **Common and recent directories** to reuse locations saved by iCode.
2. If no model is shown at the bottom, open **More -> iCode Settings -> New model**. With existing profiles, use **Manage models** in the composer model menu or press `F4`. Enter the model ID manually or use provider discovery, then run **Test connection**. Tests send a request to the selected provider. Review endpoint and private-field handling when editing an existing profile.
3. Choose an Agent and approval mode, then send a message. Click **Runtime status** at the top of the session to inspect tasks, called tools, to-dos, sub-agents and pending requests. Use `/btw` for an independent question in the right-sidebar **Ask aside**.
4. To hand a session to a native terminal, open the session's **...** menu, choose **Terminal handoff**, then **Hand back terminal**. Answer pending questions and finish queued or background work first so iCode can release its lock. After the native terminal continues and closes, returning to Web reads the updated history while keeping Web drafts.
5. While another terminal still occupies a session, open **Terminal handoff** from the same menu to inspect its state. Only an idle iCode terminal that supports handoff can receive the request. Confirming closes that idle terminal instance, so save its drafts first. If a send discovers the session is occupied, complete handoff, review the draft and attachments, then resend.

## Interface and settings

The DSH workspace, session list, search, model and Agent selectors, permissions and terminal stay in their native positions. The iCode top bar adds **Workflows** and **iCode Plugins**. `Ctrl+G` toggles the sidebar.

After opening a session or sending the first message, use the session tabs to switch views without losing the composer or draft. Right-sidebar tools can be open at the same time. Tab selection per session is restored after switching or reloading. On narrow screens, use **...** in the tab strip for **More session views**. A blank welcome page has no session title, but commands can still open their panels.

| Session tab | Contents | Shortcut |
| --- | --- | --- |
| Chat | DSH messages, tool cards, attachments, replies and to-dos | Click Chat |
| Trajectory | Per-turn timing, critical path, diagnostics, raw archive and export | `F12` or `/trajectory` |
| Runtime status | Tasks, queues, background commands and sub-agents; key events by default, all events includes loading and autosave records | `/tasks` |

After a reply completes, Trajectory updates. While viewing an expanded turn, raw archive or export menu, the refresh indicator marks new data instead of replacing the current reading position.

### Temporary views

These views open as dialogs. Close them or press `Esc` to return. If an indicator is hidden, **More actions** beside the session title opens its details.

| Entry | Contents | Command |
| --- | --- | --- |
| Context percentage below the composer -> Context and compaction history | Current and remaining tokens, messages before compaction, recent tool calls | `/fold history` |
| Token count below the composer -> Usage | Current-session input, output, cache hits and timing, plus cross-session date statistics | `/usage` |
| Native tool count beside the session title | Model, approval mode, working directory, native and shared DSH tools, MCP, skills and memory | `/runtime` or `/details` |

When to-dos exist, the DSH session panel shows **To-dos** and follows the selected session. Clicking a to-do or running `/tasks` exposes run details, sub-agent call trees and paginated output. While a command runs, click the status beside the session title and choose **Move to background**, or press `Ctrl+T`. Expand a background command for live output; stop and confirm again to abort it. In Runtime status, **View output** copies the current chunk or the log path. Background commands and hook records each provide **Hide finished**; hidden original logs remain available.

The shield beside the session title shows file-sandbox state and opens settings and diagnostics. Running or queued hook counts open hook records. **Hook records** and **Debug events** are also in **More** at the bottom left. Hook records filter by hook name and event; clicking a hook shows one run's inputs, outputs and decisions. **Configure hooks** opens the configuration page. The debug dialog keeps up to 600 recent events for the current session and supports filtering, expansion and pausing display; resuming adds events received while paused.

The buddy floats beside the composer using available whitespace and moves to the upper right on narrow screens. Drag its portrait to reposition; the browser remembers the location. **Restore default position** in its details returns to automatic layout.

Click the cat-shaped icon to hatch a buddy. Built-in species use native iCode motion and pixel frames. Buddy progress shares the local iCode archive and is re-read when returning to Web. Click the floating portrait or run `/buddy` to see level, experience and four traits. Clicking the portrait or **Pet** in details plays the native two-second animation at ten frames per second. `/buddy pet` stays in the current session and repeated clicks during a reply are ignored.

With replies enabled, petting asks the buddy model using up to six recent non-empty conversation snippets of about 400 characters each. Without a separate buddy model it follows the current session model; unavailable calls use native local phrases. Requests may incur model charges. After **Mute**, the buddy still animates and counts pets but does not call the model. Muting retains native `/buddy pet` guidance without counting. Animation pauses in DSH or when hidden; the native reduced-motion convention is respected.

Waiting for a reply may show native five-second thinking phrases. Replies beginning with a yellow heart stay for ten seconds. Native experience rules apply: successful turns and countable pets add experience according to the installed iCode version, with pending counts shown in the buddy details.

The composer model menu provides **Manage models** and **Edit Agent presets**. Agent selection remains in the native selector. In an empty composer, `#` chooses an Agent, `$` chooses a model and `!` opens a terminal in the current workspace; `/` finds commands and local extensions and `/man` reads command manuals.

**More -> iCode Settings** or `Ctrl+Alt+,` opens settings. General Web language, appearance and font size apply immediately. The **iCode terminal** group controls native TUI preferences. Settings groups cover general, models and Agents, safety, sessions, tools and notifications. Search by label or config key; use the disclosure arrow for source, default or removing a user override. Saving lists changed fields first. Closing the dialog leaves the previous panel and draft available.

Model and Agent selectors show display names and real IDs; duplicate names include the config ID. Role models that have no separate binding display the session model they follow. Saving a role model still stores the iCode config ID.

### Language behavior

The plugin registers complete plugin-owned English and Simplified Chinese dictionaries through the official DSH locale service (`ctx.locale.register(namespace, {zh, en})` and `ctx.locale.bind`). Under DSH `en`, plugin controls, menus, tooltips, dialogs, notices, settings and error diagnostics are English; under DSH `zh` they are Simplified Chinese. Other DSH locales fall back to English through the official fallback chain, never silently to Chinese. DSH owns its shell localization and other tabs; the plugin does not rewrite them.

`/language` and the Web language selector in iCode Settings first persist native `ui.locale` (`en` or `zh-Hans`) and then switch the official DSH locale. Native backend messages, command manuals, guides and editor labels follow the requested locale; native terminal theme language remains an iCode terminal preference. Plugin Manager metadata provides English title/description and this English detail resource, while Chinese metadata points to the localized Chinese detail resource.

## Sessions, files and recovery

- **Session history** - Open from the session **More actions** menu, `F1` or `/sessions`. Each row shows turns, archive size and model. Inspect session ID, path and resume command; copy any of them. Open the native archive directory when available. Clearing a custom title restores the automatic title. Search titles, directories or IDs, or press Enter for full-text message and tool-record search. Archived sessions can be filtered. Unopened sessions are read on demand without a second disk search index.
- **Queue and stop** - Edit, remove or send queued messages. Stop interrupts the current task only. When queued messages exist, DSH's send action becomes **Send queue**; when empty and the original turn is retryable, it shows **Continue generating**. `/retry notes` adds guidance for retry. Pending messages live in the current service process, so drain them before stopping the service.
- **Fork** - Create from a message or `/fork`. Choose to stay in the original session, open the branch or hand it to a new iCode terminal. The dialog can copy the resume command. Earlier target turns rely on native snapshots and trim only the new branch.
- **Rollback** - Use the undo action beside a user message or `/rollback`. Review turns first. File diffs are reverse diffs from native snapshots: red lines remove content, green lines restore it. The default rolls back conversation only. **Restore selected files** changes the workspace; **Save file copies separately** stores backed-up old versions in the iCode recovery directory and provides a copyable path. External edits, moves or missing backups limit what can be restored; the native engine result is authoritative.
- **Archive and delete** - Clear/delete removes native history and keeps workspace files. Archive changes only the Web list.
- **Attachments** - One upload is limited to 16 MiB. Files and PNG, JPEG, GIF and WebP images are supported; images delivered to the model are validated and compressed by iCode. If the model cannot read images, cancel and keep the draft, choose a vision model or send local paths only. Sending paths still gives the model file locations; later reads follow tool permissions.
- **References** - `@` selects workspace files, sessions or installed iCode plugins. `Ctrl+O` opens the editor; expand markers to preview text beginnings, directories, images or referenced sessions. Markers move with surrounding text and `Ctrl+S` saves into the composer. References are re-read on send.
- **Editor keybindings** - After `Ctrl+O`, choose standard, Emacs or Vim by dropdown or `F3`. Initial mode comes from iCode `ui.editor.keymap`; a manual switch persists for the page. Vim supports native `i`/`Esc`, `dd`, `u`, visual selection and `:wq`; Emacs supports `Ctrl+A/E`, `Ctrl+K/Y` and related editing. Keys are handled by the local iCode editor and never sent to the model. `Ctrl+S` or `Ctrl+Enter` saves the draft. Some system chords are reserved by the browser.
- **Task files** - **Import task file** in the `Ctrl+O` editor selects a text file up to 1 MiB. It uses iCode encoding detection like `icode run -t`; text inserts at the cursor without adding filename or path automatically. Review commands, mentions and project data before sending.
- **Compaction history** - `/fold` controls collapsed display in chat. Click the percentage below the composer, choose **Context and compaction history**, or use `/fold history` for native compaction summaries by segment. Messages before compaction can be expanded and paged. Viewing history never resends old messages to the model.
- **Ask aside** - Open from right-sidebar **Start** or `/btw question`. Answer actions are copy, quote and follow-up. Copy briefly shows a check; quote uses selected text or the whole answer. The follow-up bubble continues its thread; the top selector can switch to a new topic. Send with the blue arrow or Enter; Shift+Enter adds a newline. Closing the tab keeps requests in flight; only its stop action cancels.
- **Change review** - Choose **File changes** on right-sidebar Start or use `/diff`. Select files and turns. Refresh, diff mode and download are at the top right. Side-by-side and unified views are switchable. Select code lines to attach comments; **Append to chat draft** lets you edit before sending. Unfinished comments survive right-tab switches. If later operations change the diff, copy the old comment and reselect the line.

Unsent line comments live in page memory and clear on refresh. The aside draft persists per iCode session in the iframe's namespaced localStorage across real refresh/reload; accepted sends and session removal clear it. Main composer drafts are persisted by DSH's native session draft storage.

### Timing and usage analysis

- **Trajectory**, `F12` or `/trajectory` shows computed and response critical paths, time saved by parallel work, and shares of models, tools, waits and idle time. Duration/wait buttons jump to related turns. Native diagnostics list rules and localization entries. **Export** offers analysis JSON, Perfetto, turns JSON, metrics CSV or findings CSV.
- **Details** exposes session logs and the raw archive. Enable **Show code work views** in DSH Settings -> General to open **DSH Trajectory** from here or the tab strip's `...`, showing the native timeline, turns, calls and sub-calls. Disabling it hides both entries while iCode Trajectory remains available.
- **View session.json** confirms then opens the saved archive read-only with paged search and copyable path. Raw files may contain prompts, attachment content, tool results and private data. If disk versions change, reopen. The same-named file in `/export` ZIP contains organized metadata only.
- **Usage** weekly intervals start Monday; edge weeks include only selected dates. Calendar week totals count full calendar weeks across months. Clicking a total or trend bar selects that range.

## DSH plugin tools

In iCode, open **More -> DSH tools** or `/tools`. The list shows tools globally registered by the DSH Host that allow standalone execution. Choose main-session and sub-agent sharing here. With automatic sharing enabled, newly installed compatible tools join later requests.

The default is closed and manual approval. The iCode tool name is `dsh_<name>` where needed to satisfy model naming requirements. iCode requests a call, asks for approval and, only when granted, sends it through the private bridge to `ctx.tools.execute`. Model-visible text, images, file references or errors return to the same request. Rejection never reaches the plugin.

- Manual mode follows iCode's native grants and settings, including allowed regular writes inside Git workspaces. Auto review, bypass and terminal default modes are explicit UI choices.
- Main-session sharing is stored locally. Sub-agent sharing is a subset scoped to the current session host. Workflow runs select main and sub-agent sharing again. Tool names, descriptions, parameters and visible results may enter selected model requests.
- DSH plugin tools have no DSH Agent instance or DSH chat identity. Tools needing DSH teams, session state or private context belong in the original DSH tab. `/plugins` manages native iCode plugins.
- `!` opens an interactive terminal in the current workspace. It is the local user's shell and, like DSH plugin processes, is not confined by the iCode file sandbox. Model-initiated native shell calls run inside iCode and can be moved to background, inspected or stopped from Runtime status.

## Workflows

`/workflow` lists built-in, project, global and plugin workflows. After choosing a definition, review entry, environment and model. Normal packages allow viewing Python, Markdown and text files up to 1 MiB. Checks and previews of third-party workflows execute their Python code; trust the source before confirming.

Project and global definitions provide **Check definition**, showing seven iCode validation phases and downloadable JSON reports. New global, built-in or plugin workflows can use a separate run directory; project and resumed runs keep their original directory.

Review the flowchart and parsed node bindings, fill inputs, timeout and tool scope, then confirm. Preview credentials are single-use, last 15 minutes and require a new preview if the workspace, definition or bindings change. Running workflows support questions, approvals, retry and stop. History exposes inputs/outputs, changes, source and trace.

## Data location and boundaries

| Content | Owner |
| --- | --- |
| DSH conversations, workspaces, accounts and automations | Native DSH services and configuration |
| iCode inference, context, compaction, tools and approvals | Local iCode `ChrysSessionHost`; chats and workflows have independent hosts |
| iCode history and workspaces | Native `JsonFileStateStore` and `WorkspaceRegistry`, shown on demand in DSH Web/Desktop |
| iCode models, Agents, settings, skills, hooks and plugins | Native configuration and working directories; saves can affect other iCode clients |
| Pinned/order/archive/feedback/tool selection | `dsh-icode/view.json` beside the iCode session root; `/migrate` shows it |
| Uploaded attachments | `dsh-icode/uploads` with per-session/content cache; some branches reuse originals; deletion does not auto-clear cache |
| DSH file tree | Read-only access to local roots supplied by the current iCode workspace; file tools enforce their own permissions |
| Chat export | ZIP contains `conversation.md`, `session.json` and `messages.jsonl`; attachments are references and tool content may be private |

The browser reuses DSH owner authentication and web service. The iCode view sends chat requests, uploads and streams to plugin routes. The Node host lazily starts a local Python child over stdio without opening another TCP port. Only selected UI preferences, directory picker and plugin inventory are shared with DSH; unknown conversation requests never go to the DSH Agent.

Session migration copies only iCode session data and skips occupied/existing entries. It does not move Web view configuration, upload cache or project files. Review logs, diagnostics, attachments and workflow source for private data before exporting.

## Troubleshooting

- **UI unchanged after upgrade** - Restart the Web service and refresh, or fully quit Desktop from the Application menu and relaunch from the new directory. Desktop loads plugins at startup; closing only the window may leave it in the tray.
- **No switcher tabs** - Confirm the owner URL printed by the new process. Guests and DSH TUI do not load this interface. If the Web profile still links an old plugin directory, remove the old version and start from the new directory.
- **iCode cannot connect** - Check that `DSH_ICODE_PYTHON` points to an interpreter with `chrys`. If a sandbox is required but unavailable, the plugin preserves native refusal behavior.
- **No usable tools** - Confirm the DSH plugin is enabled with a global tool registry, review server allow/deny lists and the session scope in `/tools`.
- **Configuration or workflow preview expired** - Re-read and verify current configuration and source. After a timeout refresh status first because an already submitted write may still finish.

See the [coverage checklist](COVERAGE.md) and [start guide](../README.md) for supported versions, commands and tests.

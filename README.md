# Herdr (unofficial fork)

> An **unofficial** fork of [Herdr](https://github.com/herdrdev/herdr-app). It is not affiliated with the Herdr project.<br>
> Report problems with this fork here, not upstream.

[한국어 README](README.ko.md) · [Upstream README](README.upstream.md)

Herdr is a desktop app that groups terminals and coding agents into spaces.<br>
This fork adds the following.

| Area | Adds |
|---|---|
| [Chat tabs](#chat-tabs) | Claude, Codex and Gemini, one chat per tab |
| [Chat features](#chat-features) | Accounts, rewind, fork, queue, `/` menu, turn costs |
| [Multi-agent](#multi-agent) | Hand reviews and work to other agents and models |
| [Browser access](#browser-access) | Chats on phones, tablets and other PCs |
| [Review and CI](#review-and-ci) | Diff notes, PR, MR and CI status, scheduled tasks |
| [Worktrees](#worktrees) | Base branch, copied ignored files, setup script |
| [Editor](#editor) | Syntax colors, language servers, Markdown and PDF previews |
| [Tabs and windows](#tabs-and-windows) | Pane groups, split by dragging, detach a tab |
| [Safety](#safety) | Confirm before close, reopen, backups, logs |
| [Sidebar and alerts](#sidebar-and-alerts) | Chats, activity and models tabs, quieter alerts |
| [Settings and security](#settings-and-security) | Settings search, shortcut editor, link and mod checks |
| [Languages](#languages) | English (default), Korean, one file per language |
| [Releases](#releases) | macOS dmg and Windows zip |

Everything below is what this fork adds to upstream Herdr.
The linked docs under `docs/` are in Korean.

## Screens

- **Chat tab**

  ![A Codex chat tab finding a bug, fixing it and running it again](docs/images/chat-tab-en.png)
- **IDE (editor and Markdown preview)**

  ![A TypeScript file with syntax colors beside a rendered README](docs/images/editor-en.png)
- **Multi-agent (Settings › Models)**

  ![Exploration progress per tier and the next model to delegate to](docs/images/models-en.png)
- **Browser access (phone)**

  <p><img src="docs/images/phone-chat-en.png" width="280" alt="A chat seen on a phone"> <img src="docs/images/phone-changes-en.png" width="280" alt="Changes seen on a phone"></p>

## Features

### Chat tabs

- Open Claude, Codex or Gemini as a chat in a tab, like the Claude extension for VS Code.
- Chats open from the New menu (+) or the command palette, and the New menu lists only the agents you have installed.
- Each chat runs in a herdr-core terminal, so it keeps going when you quit the app and reconnects when you open it again.
- On Windows, when herdr-core isn't available, the agent starts directly instead.
- Past chats reopen from the sidebar's Chats tab with the model, permission mode and effort last chosen in them.
- An approval request shows Allow and Deny buttons, and typing below it then pressing Enter denies with your instruction.
- A chat can be handed to another agent in a new tab, which reads the earlier transcript.

  ![Right-clicking a Codex chat in the chat list shows Continue in Claude and Continue in Gemini](docs/images/continue-en.png)
- An agent that isn't logged in shows a login prompt above the input.
- More in [docs/chat-ko.md](docs/chat-ko.md) (Korean).

### Chat features

- Keep several accounts per agent, and move to the next one when a usage limit is hit.
- Rewind to a question (with file checkpoints), or fork a new chat from an earlier answer.
- Messages sent while the agent works wait in a queue, and Send now puts one into the current turn.
- The `/` menu changes the model, effort and permission mode, and opens instructions and memory.
- Each turn records its time, tokens, cost and changed files.
- From the chat list you can reopen, rename, duplicate, group, archive and delete chats.
- Links in answers open web pages in the browser and local files as files.

### Multi-agent

- A chat's agent is told how to use `hc`, so it can start other agents to review or do work and then read their results.
- Models are picked per tier (top, standard, light and mini) from official notes, independent benchmarks and the results you accept.
- Results go to `~/.config/herdr-core/delegations.log`, which feeds a ranking file and the sidebar's Models tab.
- Each delegation's time and cost are measured from the agents' session files, so a cheaper model wins when quality is close.
- Pair comparisons (giving the same review to two models) and the share of right findings tell models apart more finely.
- Short jobs such as searches and summaries go to a one-shot run (`codex exec` or `claude -p`) without a terminal.
- When a delegated job waits for approval or finishes, the chat gets a `↳` line, and Read result shows its last output.
- Sub-agents that run inside a chat (Claude's Agent tool, Codex `spawn_agent`) appear under that chat with their model.
- Role templates (`claude-review`, `codex-work` and others) are used on macOS, and Windows starts the commands directly.
- Settings › Models picks which company to try first on each axis.
- Measurements from your own tasks can go in `~/.config/herdr-core/measured.json`, and they are added to the agent's guidance.

### Browser access

- Turn it on from the Browser popup under the sidebar and scan the QR code to use your agents from a browser on the same Wi-Fi, hotspot or office network.
- Phones show one column, and tablets, foldables and dual-screen devices show the list and the chat side by side.
- The browser has the same Agents, Chats, Activity and Models tabs as the PC, with full history, model, effort and mode changes, the queue, attachments, approvals and stop.
- Each finished turn shows its time, tokens and cost, as on the PC.
- With https and notifications turned on and the certificate installed once, the device gets Input needed and Work finished notifications even with the page closed.
- Nothing is installed on the device, messages are encrypted, and Tailscale lets you reach it from outside.
- More in [docs/phone-ko.md](docs/phone-ko.md) (Korean).

### Review and CI

- Review changes (New menu, command palette, or Review on a turn summary) opens the git diff in a wide tab.
- Click a diff line to leave a note, and Send to agent sends the notes with their line positions to the open chat or a new one.
- Notes you haven't resolved go along again with the next send.
- The top row shows the branch's pull request (GitHub, `gh`) or merge request (GitLab, `glab`) and CI status, with a button to create one when there is none.
- When CI fails, Fix with Claude or Fix with Codex gathers the failed job logs into `data/ci-logs/` and hands them to a chat tab.
- Scheduled automations open a Claude or Codex chat in a folder daily, on weekdays, weekly or every N hours and send it a prompt.
- A run missed while the app was closed runs once if it is less than 12 hours late.

### Worktrees

- The new worktree dialog picks the new branch's base (a branch, tag or commit, or HEAD when empty).
- Ignored files that match the repository's `.worktreeinclude` (such as `.env`) are copied into the new checkout.
- When `.herdr/worktree-setup.sh` exists, you choose whether to run it in the new space's first terminal.

### Editor

- About 200 languages get syntax colors, and Markdown files open as a rendered preview.
- With a language server installed (22 languages), you get error underlines, go to definition, hover and completion.
- The Files panel shows the first 30 pages of a PDF as images, with nothing to install (PDFKit on macOS, Windows.Data.Pdf on Windows).
- The Files panel has an Open folder button that opens the folder as a new space.
- CSV and Excel tables open with each column fitted to its text, and double-clicking a column edge fits the whole text.
- Line breaks inside a cell show as real lines, and bold cells or bold parts of a cell in Excel files show in bold.
- Excel sheets keep their look: cell colors, font colors, alignment, wrapping and column widths, on a white background (Theme colors switches to the app's colors).
- Click or drag across table cells to select them, and ⌘C copies them so they paste into Excel or Numbers as cells.

  ![An Excel sheet in its own cell colors, bold, wrapping and column widths, with cells in two rows selected](docs/images/sheet-en.png)
- On macOS, Word files preview as pages through Pages and PowerPoint files through Keynote, keeping the original page breaks and fonts; without those apps, Quick Look draws them.
- On Windows, Word, PowerPoint and Excel files preview as pages through Office; without Office, Word files are drawn by a bundled renderer, and a file nothing can draw offers Open externally instead.
- PDF, Word and PowerPoint previews copy the current page's text with Copy text or ⌘C.

  ![A Word file previewed as a page, after Copy text copied page 1](docs/images/doc-preview-en.png)
- Tables zoom from 60% to 200% with the − and + buttons below them or the + - 0 keys, and each file keeps its zoom.
- More in [docs/lsp-ko.md](docs/lsp-ko.md) (Korean).

### Tabs and windows

- **Pane groups**
  - Like editor groups in VS Code, each split area has its own tab row and stacks several panes as tabs.
  - With one Herdr tab and no split, the top row is that group's tab row.
  - Drop a group tab on another group's tab row or middle to join it, or on an edge to start a new group beside it.
  - In a narrow pane, group tabs shrink to an icon, a few letters and the close button; past that, only the tab row scrolls sideways and the + stays in view.

  ![Three split areas, each with its own tab row; the narrow lower right one shrinks five tabs](docs/images/groups-en.png)
- **Split by dragging**
  - Drag a tab onto a visible pane to split it at the nearest edge.
  - Terminals and chats keep running, because the pane ids and terminal addresses stay the same.
  - Double-click the line between two panes to make them equal (sidebar and panel lines stay as they are).
- **Detach a tab**
  - Drag a tab or pane more than 36px out of the window to open it in a new OS window where you drop it.
  - The only tab in a space can't be dragged out.
  - Drag it back onto the main window, or use Move back to main window, to return it.
  - Detached windows reopen at the same place and size after a restart.
- **Moving around**
  - Ctrl+Tab lists panes in the order you last used them.
  - ⌘⌥A (Ctrl+Alt+A on other systems) shows or hides a floating quick terminal, and its shell keeps running while hidden.
  - Closing the last tab keeps the space open, and a space is closed only from the sidebar.
  - Open folder (⌘⇧O on macOS) makes a new space from the folder you pick, and a space you open starts empty, without a shell.

### Safety

- **Confirm before closing, reopen after**
  - Closing a tab or pane asks first when it runs an agent or a program other than a shell, or holds a chat that is still working.
  - ⌘⇧T reopens up to 20 closed tabs and panes.
  - A terminal comes back as a new shell in the same folder, and a chat tab as the same chat.
- **Removing a worktree**
  - Before removing a worktree, Herdr warns about git-ignored files that exist only in that checkout (recreatable ones such as `node_modules` are skipped).
  - It also warns about commits on a detached HEAD that no branch contains.
- **Failed programs**
  - A non-zero exit shows a toast with the last few lines, and clicking it runs the same command again in the same folder.
- **Settings and state files**
  - Files and their folders are fsynced before the new file replaces the old one.
  - `shared.json`, `view.json` and other state files are backed up hourly to `data/backups/` (5 kept).
- **Logs**
  - The app log is `~/.config/herdr-app/logs/herdr-app.log`, rotated at 5 MB with 3 kept.
  - Crashes are written to `logs/crash-<time>.txt` and reported at the next start.
  - When a window doesn't respond for more than 5 seconds, the log records how long it hung.
- **Core connection**
  - After a lost connection the app retries from 1 second, doubling up to 30 seconds, and alerts after three failures.

### Sidebar and alerts

- The sidebar has tabs at the top for Spaces, Files, Chats, Activity and Models.
- The Chats tab lists Claude and Codex chats, with each agent's account, usage and an account switch under its header.
- The Activity tab lists finished turns, errors and approval requests, newest first, with the unread count beside the tab and on the Dock icon.
- Activity rows can be filtered by kind, marked read or unread and cleared, and Clear all can be undone for 30 seconds.
- Clicking an activity row opens that chat at that answer.
- The Models tab shows, for each axis and tier, the next model to delegate to, the evidence behind it and your own usage.
- Spaces can be sorted by name, recent use or needing attention, filtered, and pinned to the top.
- A compact Agents view shows icons only, with `+N` for the sub-agents an agent runs.
- The coffee-cup button keeps the computer awake while agents work, always, or never.
- Settings › Alerts turns off Input needed and Finished alerts separately, and a space's menu mutes just that space.
- The same alert repeated within 5 seconds sounds once, and a chat tab's alert comes once.
- An alert's title is the pane's tab title, and its body is Work finished or Input needed.
- When macOS blocks Herdr's notifications, an in-app toast shows instead, and Settings › Alerts offers a button to open System Settings.

### Settings and security

- Settings search shows the matching rows from every page.
- Settings › Shortcuts records a new key, asks before taking one that's already used, and resets one or all to defaults.
- Right-clicking a terminal offers copy, paste, select all, clear, reset and open in a new pane.
- Right-clicking a pane header or a top-row tab offers maximize and, outside the single-row layout, open as a new tab.
- While you drag a pane's tab, a New tab target appears at the right of the top row, and dropping it there opens that pane alone in a full-size tab.
- In a tab with several panes, the focused pane's border lights up for 1.2 seconds after focus moves to it.
- Terminals you haven't looked at for 30 minutes let go of their screen history, and the core sends it again when you look.
- A link clicked in a terminal asks before it opens when it isn't a web or mail address, or when it runs a program.
- A mod you added that lists `permissions` (`exec`, `network`, `files`, `clipboard`) in its `mod.json` gets only those.
- A mod that lists none runs with all permissions and is shown under user-installed mods in Settings › Privacy.
- A build from source finds new commits in its source folder from Settings › Updates and can rebuild itself.
- A downloaded release doesn't check for updates, and Settings › Updates opens the releases page instead.
- This fork doesn't check upstream's release server or send usage statistics.

### Releases

- Each release has a macOS dmg (Apple Silicon) and a Windows zip (x64, ARM64 under emulation).
- On Windows the app can be installed and updated while it's running.
- Versions use the format `<upstream version>-ko.<fork version>`, for example `0.1.21-ko.0.1.7`.
- Everything changed from upstream is listed in [docs/herdr/README.md](docs/herdr/README.md) (Korean).

## Languages

- **The app starts in English.**
  - Pick a language in Settings › Look › Language, or set `"language": "ko"` in `~/.config/herdr-app/settings.json`.
  - What the fork adds follows the same setting: chat tabs, browser access, notifications, and the guidance a chat tab gives to its agent.
  - Approval reasons that Claude Code sends are shown in Korean too when the sentence is known.
- **Add a language with one file.**
  1. Create `defaults/i18n/<code>.json`, for example `{ "name": "日本語", "exact": {}, "pieces": {}, "patterns": {} }`.
  2. List the strings it still needs with `python3 -I scripts/i18n/check.py --lang <code>`.
  3. Fill `exact` (whole strings) and `patterns` (`{}` matches any text, `{#}` only numbers), then build.
  - The new language shows up in Settings. `defaults/i18n/ko.json` is a complete example.
  - The checker covers the app, the browser access page and the chat relay.

## Download

Each release on this repo's [Releases](../../releases) page has a macOS dmg and a Windows zip.

| File | Install |
|---|---|
| `herdr-app-ko-<version>-macos-arm64.dmg` | Drag Herdr to Applications |
| `herdr-app-ko-<version>-windows-x86_64.zip` | Unzip, then run `install.cmd` |

- The app has upstream's name (Herdr) and settings folder, so install either this fork or upstream, not both.
- The macOS build is for Apple Silicon.
- There is no Linux build. This fork is not built or tested on Linux, so use upstream there.
- The builds are not signed with an Apple or Windows publisher certificate, so each OS warns the first time you open them:
  - macOS: close the warning, then click Open Anyway under the Herdr message in System Settings › Privacy & Security (macOS 15 and later no longer accept Control-click › Open). Or run `xattr -dr com.apple.quarantine /Applications/Herdr.app` once.
  - Windows: before unzipping, right-click the zip › Properties › Unblock. If SmartScreen still shows "Windows protected your PC", click More info › Run anyway.
- Terminals run in herdr-core (`hc`). The app helps you install it if it is missing.

## Build from source (macOS)

Needs Rust 1.95.0 and Zig 0.16.0, the same versions as upstream CI.

```sh
git clone --recurse-submodules <this repo> herdr-app
cd herdr-app
scripts/install-macos
```

- This builds a release and installs it as `/Applications/Herdr.app`.
- That build keeps upstream's bundle id (`dev.herdr.app`), so remove upstream Herdr first.
- For Windows builds and status, see [docs/windows/README.md](docs/windows/README.md) (Korean).

## More

- Upstream: [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app). How this fork follows upstream is in [docs/i18n-ko.md](docs/i18n-ko.md).
- License: Apache-2.0, the same as upstream ([LICENSE](LICENSE), [THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES)).
- [SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md)

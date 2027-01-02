# Herdr (unofficial fork)

> An **unofficial** fork of [Herdr](https://github.com/herdrdev/herdr-app). It is not affiliated with the Herdr project.<br>
> Report problems with this fork here, not upstream.

한국어 내용은 [README.ko.md](README.ko.md) 입니다.<br>
The upstream README is [README.upstream.md](README.upstream.md).

Herdr is a desktop app that groups terminals and coding agents into spaces.<br>
This fork adds the following.

| Area | Adds |
|---|---|
| [Chat tabs](#chat-tabs) | Claude, Codex and Antigravity (Gemini models), one chat per tab |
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
| [Languages](#languages) | English, Korean, one file per language |
| [Releases](#releases) | macOS dmg and Windows zip |

Everything below is what this fork adds to upstream Herdr.
The linked docs under `docs/` are in Korean.

## Features

### Chat tabs

![A Codex chat tab finding a bug, fixing it and running it again](docs/images/chat-tab-en.png)

- Open Claude, Codex or Antigravity (Google's CLI for Gemini models) as a chat in a tab, like the Claude extension for VS Code.
- Chats open from the New menu (+) or the command palette, and the New menu lists only the agents you have installed.
- Each chat runs in a herdr-core terminal, so it keeps going when you quit the app and reconnects when you open it again.
- On Windows, when herdr-core isn't available, the agent starts directly instead.
- Past chats reopen from the sidebar's Chats tab with the model, permission mode and effort last chosen in them.
- An approval request shows Allow and Deny buttons, and typing below it then pressing Enter denies with your instruction.
- Hand a chat you started in Claude over to Codex or Antigravity, or the other way around.
- You can also pass a chat on to another existing chat; if its tab is closed, it opens.

  ![Right-clicking a Codex chat in the chat list shows Continue in Claude and Continue in Antigravity](docs/images/continue-en.png)
- An agent that isn't logged in shows a login prompt above the input.
- More in [docs/chat-ko.md](docs/chat-ko.md) (Korean).

### Chat features

- Keep several accounts per agent and switch with a click (Antigravity: on macOS). Open Claude chats move along, and their running subagents continue where they stopped. Claude and Codex chats move to the next account when a usage limit is hit.
- Rewind to a question (with file checkpoints), or fork a new chat from an earlier answer.
- Messages you send while the agent works wait in a queue, and Send now puts one into the current turn.
- The `/` menu changes the model, effort and permission mode, and opens instructions and memory.
- Each turn records its time, tokens, cost and changed files.
- From the chat list you can reopen, rename, duplicate, archive and delete chats.
- Sort chats into groups for each agent, and create, rename or delete the groups.
- Links in answers open web pages in the browser and local files as files.

### Multi-agent

![The model in 1st place for each kind of work and tier, and the next one to delegate to](docs/images/models-en.png)

- A chat's agent is told how to use `hc`, so it can start other agents to review or do work and then read their results.
- Models are picked for each kind of work and tier (top, standard, light and mini) from three independent benchmark organisations and the results you accept.
- Results go to `~/.config/herdr-core/delegations.log`, which feeds a ranking file and the sidebar's Models tab.
- Each delegation's time and cost are measured from the agents' session files, and cost decides only between models of similar quality.
- Pair comparisons (giving the same review to two models) and the share of right findings tell models apart more finely.
- Short jobs such as searches and summaries go to a one-shot run (`codex exec` or `claude -p`) without a terminal.
- When a delegated job waits for approval or finishes, the chat gets a `↳` line, and Read result shows its last output.
- **Pass work from one open chat to another**
  - Below, the left chat checks the docs and finds a bug in code that the right chat is working on.
  - It asks before passing it on, and your answer is just `yes`.
  - Its agent finds the other chat with `hc ls` and sends the cause and the fix with `hc send`, so you copy nothing.
  - The message shows which chat sent it, and it goes straight into the work in progress if that chat is busy.
  - Every command is in [docs/chat-ko.md](docs/chat-ko.md#다른-에이전트와-주고받기) (Korean).

  ![The left chat asks whether to pass on a bug, gets yes, and the right chat receives it and fixes the code](docs/images/handoff-en.png)
- Sub-agents that run inside a chat (Claude's Agent tool, Codex `spawn_agent`) appear under that chat with their model.
- Role templates (`claude-review`, `codex-work` and others) are used on macOS, and Windows starts the commands directly.
- Settings › Models picks which company to try first on each axis.
- Turn on Use sparingly there for a company with a small plan, and agents delegate to it only when you ask.
- To stop only one model, press Leave out beside it under By tier.
  - Chats don't delegate to it, and new chats don't start with it.
- Measurements from your own tasks can go in `~/.config/herdr-core/measured.json`, and they are added to the agent's guidance.

### Browser access

<p><img src="docs/images/phone-chat-en.png" width="280" alt="A chat seen on a phone"> <img src="docs/images/phone-changes-en.png" width="280" alt="Changes seen on a phone"></p>

- Turn it on from the Browser popup under the sidebar and scan the QR code (or open the one-time link from Copy link; steps in [Pair a phone](#pair-a-phone-or-another-browser)) to use your agents from a browser on the same Wi-Fi, hotspot or office network.
- Phones show one column, and tablets, foldables and dual-screen devices show the list and the chat side by side.
- The browser has the same Agents, Chats, Activity and Models tabs as the PC, with full history, model, effort and mode changes, the queue, attachments, approvals and stop.
- Each finished turn shows its time, tokens and cost, as on the PC.
- The page always opens over https; once the certificate is installed, the device gets Input needed and Work finished notifications even with the page closed.
- To use it away from that network, turn on Public access in the same popup. It opens a temporary Cloudflare address until you turn it off (or for 1 to 24 hours) and needs `cloudflared` on the PC.
  - Devices you already paired connect without a new QR code. A new device scans the code, which changes each time.
  - The address is a Cloudflare Quick Tunnel: free, meant for testing, with no uptime guarantee, and Cloudflare's terms apply.
- Nothing is installed on the device, and messages are encrypted between the PC and the device. With Public access off it works only on the same network, and connections through a Tailscale address are refused.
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

![A TypeScript file with syntax colors beside a rendered README](docs/images/editor-en.png)

- About 200 languages get syntax colors, and Markdown files open as a rendered preview.
- With a language server installed (22 languages), you get error underlines, go to definition, hover and completion.
- The editor ships with the app. Click a file to open it as a tab in the pane you are using, without splitting the screen; the next file opens in the same editor.
- Markdown, PDF, images, HTML, Word, Excel and PowerPoint files open as previews.
- ⌘F (Ctrl+F on Windows) finds text in files and in previews: every sheet of a workbook, every page of a PDF, Word or PowerPoint file, and rendered Markdown. It opens in the pane you are using, ready to type, even while the keyboard is in the Files panel.
- The Files panel has an Open folder button that opens the folder as a new space.
- CSV and Excel tables scroll to the last row without pages.
- CSV and Excel tables open with each column fitted to its text, and double-clicking a column edge fits the whole text.
- Line breaks inside a cell show as real lines, and bold cells or bold parts of a cell in Excel files show in bold.
- Excel sheets keep their look: cell and font colors, fonts and sizes, borders, merged cells, row heights and column widths, on a white background (Theme colors switches to the app's colors).
- Click or drag across table cells to select them, and ⌘C copies them so they paste into Excel or Numbers as cells.

  ![An Excel sheet in its own cell colors, bold, wrapping and column widths, with cells in two rows selected](docs/images/sheet-en.png)
- On macOS, Word files preview as pages through Pages and PowerPoint files through Keynote, keeping the original page breaks and fonts; without those apps, Quick Look draws them.
- On Windows, previews need nothing installed: the app draws docx, pptx, xlsx, PDF and HTML itself with the Edge that comes with Windows. Old doc, xls and ppt files need Office, or use Open externally.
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
  - A chat tab shows its agent's icon and the chat's name; an agent CLI tab shows the icon and its folder's name.
  - Tabs are outlined in the agent's own color.

  ![Three split areas, each with its own tab row; the narrow lower right one shrinks five tabs](docs/images/groups-en.png)
- **Split by dragging**
  - Drag a tab onto a visible pane to split it at the nearest edge.
  - Terminals and chats keep running, because the pane ids and terminal addresses stay the same.
  - Double-click the line between two panes to make them equal (sidebar and panel lines stay as they are).
- **Detach a tab**
  - Drag a tab or pane more than 36px out of the window to open it in a new OS window where you drop it.
  - The only tab in a space can't be dragged out.
  - The new window has the same tab bar as the main one, and its + opens tabs there.
  - Drag its tab back onto the main tab bar to put it where the line shows, or onto a pane to join or split it.
  - Move back to the main window in the tab's menu returns it too.
  - Closing the window closes its tab, after asking in that window when something still runs there.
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
- Folded, the sidebar is one column of icons for search, tabs, spaces and agents. A tab's icon unfolds it on that tab.
- The Chats tab lists Claude and Codex chats, with each agent's account, usage and an account switch under its header.
- The Activity tab lists finished turns, errors and approval requests, newest first, with the unread count beside the tab and on the Dock icon.
- Activity rows can be filtered by kind, marked read or unread and cleared, and Clear all can be undone for 30 seconds.
- Clicking an activity row opens that chat at that answer.
- The Models tab shows the model in 1st place now for each kind of work and tier, and the next model to delegate to.
- Settings › Models lists the benchmark figures behind each ranking and who measured them.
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

- **The first start follows your system language, or English when there is no translation for it.**
  - Pick another language in Settings › Look › Language, or set `"language": "ko"` in `~/.config/herdr-app/settings.json`.
  - What the fork adds follows the same setting: chat tabs, browser access, notifications, and the guidance a chat tab gives to its agent.
  - Approval reasons that Claude Code sends are shown in Korean too when the sentence is known.
- **Add a language with one file.**
  1. Create `defaults/i18n/<code>.json`, for example `{ "name": "日本語", "exact": {}, "pieces": {}, "patterns": {} }`.
  2. List the strings it still needs with `python3 -I scripts/i18n/check.py --lang <code>`.
  3. Fill `exact` (whole strings) and `patterns` (`{}` matches any text, `{#}` only numbers), then build.
  - The new language shows up in Settings. `defaults/i18n/ko.json` is a complete example.
  - The checker covers the app, the browser access page and the chat relay.

## Install

Get the file from the top of this repo's [Releases](../../releases) page.

| OS | File |
|---|---|
| Windows 10, 11 | `herdr-app-ko-<version>-windows-x86_64.zip` |
| macOS (Apple Silicon) | `herdr-app-ko-<version>-macos-arm64.dmg` |

**Windows**

1. Right-click the downloaded zip › Properties, tick Unblock and click OK. Skip this if there is no Unblock box.
2. Right-click the zip › Extract All.
3. Double-click `install.cmd` in the extracted folder.
4. If "Windows protected your PC" appears, click More info › Run anyway.
5. When the window says `Herdr is installed`, open Herdr from the Start menu.

**macOS**

1. Open the dmg and drag Herdr to Applications.
2. Open Herdr from Applications.
3. If macOS warns, close the warning and click Open Anyway under the Herdr message in System Settings › Privacy & Security.
4. If a window offers to set up herdr-core, click Install it for me.

**After the first start**

1. Click `+` in the tab row to open a terminal or a Claude, Codex or Antigravity chat.
2. A chat tab needs that agent's CLI installed and signed in.
3. Click a file in the Files panel to open it in the editor, beside the current pane or in a new tab.

**Update and uninstall**

- Settings › Updates tells you about a new version. Download the new file and install it the same way; settings and chats stay.
- If macOS asks for access to a folder such as Documents, click Allow. Until you do, Herdr can't read files, changes or chat lists there. From 0.1.34 on, it doesn't ask again after an update.
- To uninstall, remove Herdr in Settings › Apps › Installed apps on Windows, or move Herdr from Applications to the Trash on macOS.

**Good to know**

- The app has upstream's name (Herdr) and settings folder, so install either this fork or upstream, not both.
- The builds are not signed with an Apple or Windows publisher certificate, so each OS warns the first time. On macOS, `xattr -dr com.apple.quarantine /Applications/Herdr.app` does the same as Open Anyway.
- On Windows, `install.cmd` installs the app and herdr-core, and adds the Start menu entry and PATH. Running `herdr-app.exe` straight from the extracted folder works too, without the Start menu entry and PATH.
- Terminals run in herdr-core (`hc`). If it is missing, a setup window offers to install it, in English and Korean.
- There is no Linux build. This fork is not built or tested on Linux, so use upstream there.

## Pair a phone or another browser

Pair each phone, tablet or other PC once, and use your agents from its browser.

<p><img src="docs/images/pair-popup-en.png" height="440" alt="The QR code in the Browser popup on the PC"> <img src="docs/images/pair-cert-en.png" height="440" alt="The certificate steps shown on the phone the first time"> <img src="docs/images/pair-scan-en.png" height="440" alt="The Scan QR code button on a phone that is not paired yet"></p>

1. Put the PC and the phone on the same Wi-Fi, or connect the PC to the phone's hotspot.
2. On the PC, click Browser at the bottom of the sidebar and turn on the switch (left picture).
3. Scan the QR code with the phone's camera and open the link. On iPhone, use Safari.
4. The first time, the phone shows how to install the PC's certificate (middle picture). Follow the table below.
5. Go back to the browser. It moves to https, finishes pairing and shows your agents.
6. If it isn't paired, scan the QR code on the PC again. A code works once, for 5 minutes.

| Device | Install the certificate |
|---|---|
| iPhone, iPad | Tap Get certificate › Allow. In Settings, tap Profile Downloaded › Install. Then search Settings for "trust", open Certificate Trust Settings and turn on `Herdr local CA`. |
| Android | Tap Get certificate. Search Settings for "certificate", open CA certificate and pick the downloaded file. |
| Windows PC | Open the downloaded file and install it in Trusted Root Certification Authorities. |
| Mac | Add the file to Keychain Access and set it to Always Trust. |

**Notifications on iPhone**

1. In Safari, tap Share › Add to Home Screen, then open Herdr from its icon.
2. Tap Scan QR code and scan the PC's code once more (right picture). The home screen app keeps its own storage, separate from Safari.
3. Tap Enable at the top and allow notifications.

**After pairing**

- Updating the app keeps the pairing.
- A PC without a camera opens the link from Copy link instead.
- If the page says it could not read the saved pairing, tap Open again.
- If you opened a different address from the one you paired at, tap "Paired before? Open …".

## Build from source (macOS)

Needs Rust 1.95.0 and Zig 0.16.0, the same versions as upstream CI.

```sh
git clone --recurse-submodules <this repo> herdr-app
cd herdr-app
scripts/install-macos
```

- This builds a release and installs it as `/Applications/Herdr.app`.
- That build keeps upstream's bundle id (`dev.herdr.app`), so remove upstream Herdr first.
- Your own builds are signed differently each time, so macOS may ask for folder access again after each install.
- For Windows builds and status, see [docs/windows/README.md](docs/windows/README.md) (Korean).

## More

- Upstream: [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app). How this fork follows upstream is in [docs/i18n-ko.md](docs/i18n-ko.md).
- License: Apache-2.0, the same as upstream ([LICENSE](LICENSE), [THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES)).
- [SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md)

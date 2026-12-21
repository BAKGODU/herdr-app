# Herdr (unofficial fork)

> An **unofficial** fork of [Herdr](https://github.com/herdrdev/herdr-app). It is not affiliated with the Herdr project.<br>
> Report problems with this fork here, not upstream.

[한국어 README](README.ko.md) · [Upstream README](README.upstream.md)

Herdr is a desktop app that groups terminals and coding agents into spaces.<br>
This fork adds the following.

| Area | Adds | Docs (Korean) |
|---|---|---|
| Chat tabs | Claude · Codex · Gemini, one chat per tab | [chat](docs/chat-ko.md) |
| Chat features | Accounts, rewind, fork, queue, `/` menu | [chat](docs/chat-ko.md) |
| Multi-agent | Hand reviews and work to other agents | [chat](docs/chat-ko.md) |
| Browser access | Phones, tablets and other PCs | [phone](docs/phone-ko.md) |
| Review and CI | Diff notes, PR · MR · CI status, schedules | [herdr](docs/herdr/README.md) |
| Editor | Syntax colors, language servers, previews | [lsp](docs/lsp-ko.md) |
| Tabs and windows | Pane groups, split, detach a tab | [README.ko](README.ko.md) |
| Safety | Confirm before close, reopen, backups | [README.ko](README.ko.md) |
| Languages | English (default), Korean, more | [i18n](docs/i18n-ko.md) |

## Screens

Shown with the Korean interface.

- **Chat tab**

  ![A Codex chat tab finding a bug, fixing it and running it again](docs/images/chat-tab.png)
- **Multi-agent (Settings › Models)**

  ![Exploration progress per tier and the next model to delegate to](docs/images/models.png)
- **Browser access (phone)**

  <p><img src="docs/images/phone-chat.png" width="280" alt="A chat seen on a phone"> <img src="docs/images/phone-changes.png" width="280" alt="Changes seen on a phone"></p>

## Features

- **Chat tabs**
  - Each agent runs in a herdr-core terminal, so a chat survives quitting the app.
  - A chat can be handed to another agent in a new tab.
  - An agent that isn't logged in shows a login prompt above the input.
- **Chat features**
  - Several accounts, with a switch to the next one at a usage limit.
  - Rewind to a question (with file checkpoints) or fork from an answer.
  - Links in answers open web pages in the browser and local files as files.
- **Multi-agent**
  - A chat's agent starts other agents with `hc run` to review or do work, then reads their results.
  - Models are picked from official notes, public benchmarks and the results you accept.
  - A ranking per tier is kept and shown in the sidebar's Models tab.
  - Each delegation's time and cost are measured from the agents' session files, so a cheaper model wins when quality is close.
  - Pair comparisons (the same review to two models) and the share of right findings tell models apart more finely.
  - Short read-only jobs go to a one-shot run (`codex exec` · `claude -p`) without a terminal.
- **Releases**
  - Each release has a macOS dmg (Apple Silicon) and a Windows zip (x64, ARM64 under emulation).
  - Versions read `<upstream version>-ko.<fork version>`, for example `0.1.21-ko.0.1.7`.

## Languages

- **The app starts in English.**
  - Pick a language in Settings › Look › Language, or set `"language": "ko"` in `~/.config/herdr-app/settings.json`.
  - What the fork adds follows the same setting: chat tabs, browser access, notifications, and the guidance a chat tab gives to its agent.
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
git clone --recurse-submodules <this repo> herdr-app-ko
cd herdr-app-ko
scripts/install-macos
```

- This builds a release and installs it as `/Applications/Herdr.app`.
- That build keeps upstream's bundle id (`dev.herdr.app`), so remove upstream Herdr first.
- For Windows builds and status, see [docs/windows/README.md](docs/windows/README.md) (Korean).

## More

- Upstream: [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app). How this fork follows upstream is in [docs/i18n-ko.md](docs/i18n-ko.md).
- License: Apache-2.0, the same as upstream ([LICENSE](LICENSE), [THIRD-PARTY-NOTICES](THIRD-PARTY-NOTICES)).
- [SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md)

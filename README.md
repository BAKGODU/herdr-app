# Herdr KO

> An **unofficial** fork of [Herdr](https://github.com/herdrdev/herdr-app). It is not affiliated with the Herdr project.
> It has no permission to use Herdr's name or trademark. Report problems with this fork here, not upstream.

[한국어 README](README.ko.md) · [Upstream README](README.upstream.md)

Herdr is a desktop app that groups terminals and coding agents into spaces.
This fork adds the following.

| Feature | What it does | Docs (Korean) |
|---|---|---|
| Interface languages | English (default) and Korean, more with one file | [docs/i18n-ko.md](docs/i18n-ko.md) |
| Chat tabs | Claude · Codex · Gemini, one chat per tab | [docs/chat-ko.md](docs/chat-ko.md) |
| Browser access | Phones, tablets and other PCs on the same Wi-Fi | [docs/phone-ko.md](docs/phone-ko.md) |
| Language servers | Go to definition, diagnostics and hover | [docs/lsp-ko.md](docs/lsp-ko.md) |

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
| `herdr-app-ko-<version>-macos-arm64.dmg` | Drag Herdr KO to Applications |
| `herdr-app-ko-<version>-windows-x86_64.zip` | Unzip, then run `install.cmd` |

- The app is named "Herdr KO" to tell it apart from upstream, but it shares upstream's settings folder, so don't use both.
- The macOS build is for Apple Silicon.
- The builds are not signed with an Apple or Windows publisher certificate, so each OS warns the first time you open them:
  - macOS: close the warning, then click Open Anyway under the Herdr KO message in System Settings › Privacy & Security (macOS 15 and later no longer accept Control-click › Open). Or run `xattr -dr com.apple.quarantine "/Applications/Herdr KO.app"` once.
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

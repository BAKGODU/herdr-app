# Herdr 한국어 판

| 항목 | 내용 |
|---|---|
| 본가 | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) |
| 화면 | 한국어(설정의 언어 칸) |
| 추가한 기능 | 대화 탭(Claude · Codex), 편집기 언어 서버 |
| 설치 | macOS 는 소스에서 빌드해 `/Applications` 에 설치 |
| 본가 소개 | [한국어 번역](README.ko.md) · [영어 원문](README.en.md) |

<br>
<br>

## 설치(macOS)

- **필요한 도구**
  | 도구 | 버전 |
  |---|---|
  | Rust | 1.95.0 |
  | Zig | 0.16.0 |
  - 본가 CI(`.github/workflows/ci.yml`)와 같은 버전입니다.
  - `vendor/ghostty` 서브모듈을 GitHub 에서 받으므로 GitHub 에 접속할 수 있어야 합니다.
- **빌드 및 설치**

  ```sh
  git clone --recurse-submodules <이 레포 주소> herdr-app-ko
  cd herdr-app-ko
  scripts/install-macos
  ```

  - `scripts/install-macos` 가 릴리스로 빌드해 `/Applications/Herdr.app` 에 설치합니다.
  - 아이콘은 색을 반전해 본가 앱과 구분합니다.
  - 번들 id(`dev.herdr.app`)가 본가 앱과 같아, 본가 앱은 지우고 씁니다.
  - 새로 설치한 뒤에는 Herdr 를 ⌘Q 로 끄고 다시 엽니다.
- **한국어 화면**
  - 설정의 언어 칸에서 한국어를 고릅니다.
  - `~/.config/herdr-app/settings.json` 에 `"language": "ko"` 를 넣어도 같습니다.

<br>
<br>

## 추가한 기능

| 기능 | 문서 |
|---|---|
| 대화 탭(Claude · Codex), 대화 목록 · 사용량 · 계정 | [docs/chat-ko.md](docs/chat-ko.md) |
| 언어 서버(정의 이동 · 오류 표시), 코드 색 | [docs/lsp-ko.md](docs/lsp-ko.md) |
| 화면 번역(사전 · 점검 · 본가 따라잡기) | [docs/i18n-ko.md](docs/i18n-ko.md) |

<br>

- **대화 탭**
  - VS Code 의 Claude 확장처럼 Claude · Codex 를 탭 하나에 대화 하나로 엽니다.
  - 대화는 터미널 코어에서 돌아, 앱을 꺼도 이어지고 다른 에이전트가 `hc send` 로 부릅니다.
- **언어 서버**
  - Python · TypeScript · Terraform · YAML · Rust 등 언어마다 서버를 찾아 붙입니다.
  - 서버는 대부분 Homebrew 로 설치하고, 언어별 서버와 설치 명령은 docs/lsp-ko.md 에 있습니다.
- **화면 번역**
  - 사전은 `defaults/i18n/ko.json` 이고, `python3 -I scripts/i18n/check.py` 로 빠진 글자를 찾습니다.
  - 번역은 한국어만 둡니다.

<br>
<br>

## 윈도우

- **x64 판은 Windows 에서 빌드합니다.**
  | 도구 | 버전 |
  |---|---|
  | Rust | 1.95.0, 대상 `x86_64-pc-windows-msvc` |
  | Zig | 0.16.0 x64 판 |
  | LLVM | 설치(`C:\Program Files\LLVM`) |
  | Visual Studio Build Tools | 2022, Windows SDK |
  - ARM64 판 Zig 는 `zig build` 가 접근 위반으로 끝나, ARM64 PC 에서도 x64 판을 씁니다.
- **빌드**

  ```bat
  cargo build --release --locked --target x86_64-pc-windows-msvc -p herdr-app
  ```

  - PowerShell 5.1 은 cargo 의 stderr 를 오류로 보므로 cmd 에서 돌립니다.
  - 실행 파일은 `target\x86_64-pc-windows-msvc\release\herdr-app.exe` 입니다.
- **macOS 와 다른 점**
  - 대화 탭은 중계 없이 에이전트를 바로 띄워, 다른 에이전트가 `hc send` 로 부를 수 없습니다.
  - 대화 목록은 `sh` · `sqlite3` 를 써서 기본 동작만 합니다.

# Herdr 한국어 판

| 항목 | 내용 |
|---|---|
| 앱 | 터미널과 코딩 에이전트를 스페이스로 묶어 쓰는 데스크톱 앱 |
| 본가 | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) |
| 화면 | 한국어(설정의 언어 칸) |
| 추가한 기능 | 대화 탭(Claude · Codex), 편집기 언어 서버 |
| 설치 | macOS 는 소스에서 빌드해 `/Applications` 에 설치 |
| 본가 원문 | [README.en.md](README.en.md)(공식 배포판 설치 포함) |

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
- **herdr-core**
  - 터미널은 앱이 아니라 코어(`herdr-core`, 명령 `hc`)가 실행합니다.
  - 코어가 없거나 맞지 않으면 앱이 설치 · 업데이트를 돕습니다.

<br>
<br>

## 설치(윈도우)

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
  - 대화는 코어에서 돌아, 앱을 꺼도 이어지고 다른 에이전트가 `hc send` 로 부릅니다.
  - 대화의 Claude · Codex 는 hc 쓰는 법을 받아, 요청하면 다른 에이전트에게 검토 · 작업을 맡깁니다.
  - 맡길 역할(Codex 검토자 reviewer · Claude 작업자 worker)은 `scripts/chat/templates/` 를 `~/.config/herdr-core/templates/` 에 복사해 둡니다.
- **언어 서버**
  - Python · TypeScript · Terraform · YAML · Rust 등 언어마다 서버를 찾아 붙입니다.
  - 서버는 대부분 Homebrew 로 설치하고, 언어별 서버와 설치 명령은 docs/lsp-ko.md 에 있습니다.
- **화면 번역**
  - 사전은 `defaults/i18n/ko.json` 이고, `python3 -I scripts/i18n/check.py` 로 빠진 글자를 찾습니다.
  - 번역은 한국어만 둡니다.

<br>
<br>

## 작업 찾기

- **스페이스 · 탭 · 창**
  - 스페이스(space)는 한 머신(보통 저장소 하나)의 작업을 담습니다.
  - 스페이스에는 탭이 있고, 탭을 창(pane)으로 나눠 터미널이나 모드(mod) 창을 나란히 둡니다.
  - 이름을 정하지 않은 스페이스는 첫 터미널의 폴더 이름을 따르고, 고정하려면 이름을 바꿉니다.
  - 새 탭은 지금 초점이 있는 터미널의 폴더에서 시작합니다.
- **에이전트 목록**
  | 표시 | 뜻 |
  |---|---|
  | 작업 중 | 아직 일하고 있음 |
  | 입력 필요 | 사용자의 입력을 기다림 |
  | 완료 | 다른 곳을 보는 사이에 일을 마침 |
  | 대기 중 | 일하지 않거나, 끝난 뒤 이미 확인함 |
  - 여러 스페이스의 에이전트를 한 목록에 모으고, 다른 에이전트가 띄운 하위 에이전트와 대화 탭도 넣습니다.
  - 상태를 알리는 에이전트만 나옵니다.
- **에이전트 보기**
  - 목록에서 누르면 그 에이전트의 화면으로 갑니다.
  - 창이 없는 하위 에이전트는 지금 탭 위에 미리보기(peek)로 열고, 나란히 두려면 탭으로 둡니다.
  - 터미널 글에 나온 주소를 Cmd-클릭(Linux · Windows 는 Ctrl-클릭)해도 미리보기로 엽니다.
  - `t7` 은 같은 머신의 터미널, `vps/t7` 은 다른 머신의 터미널입니다.
- **터미널은 코어가 실행합니다.**
  - 창은 터미널을 배치만 하고, 창을 닫아도 터미널은 계속 돕니다.
  - 창(pane)이나 탭을 닫으면 그 터미널이 끝납니다.
  - 재부팅이나 코어가 죽은 뒤에도 남은 창은 마지막 폴더에서 다시 엽니다.
  - 이어 하는 방법을 알리는 프로그램([OSC 7577](https://www.superlogical.com/rex/docs/build/program-resume), 예: `pi`)은 그 자리에서 다시 시작하고, 그 밖의 창은 새 셸로 엽니다.

<br>
<br>

## 다른 머신에서 작업하기

- **SSH 머신은 설정 › 머신 또는 사이드바의 머신 추가에서 넣습니다.**
  - SSH 설정의 호스트를 고르거나 접속 주소를 직접 적습니다.
  - 그 머신 스페이스의 터미널은 내 컴퓨터가 아니라 그 머신에서 실행됩니다.
- **머신마다 스페이스 · 탭 · 분할을 자기 코어에 둡니다.**
  - 연결한 화면들은 이 구조와 실행 중인 터미널을 함께 보고, 초점과 확대는 각자 둡니다.
  - 원격 머신과 그 코어가 켜져 있으면, 로컬 창을 닫거나 노트북이 잠들어도 원격 작업은 계속됩니다.

<br>
<br>

## 내 방식대로 꾸미기

- **설정**
  - 명령 팔레트에서 이름으로 동작을 찾고, 설정에서 글꼴 · 색 · 소리 등을 바꿉니다.
  - 설정 › 화면에서 터미널 줄 높이 · 칸 너비 · 스크롤 속도를 조절하고, 기본값은 모두 100% 입니다.
  - 레이아웃에서는 `terminal_line_height`(0.8–2) · `terminal_cell_width`(0.8–2) · `terminal_scroll_speed`(0.1–5)로 정합니다.
- **레이아웃 · 모드(mod)**
  - 레이아웃(layout)은 창 배치를 정하고, 기본 레이아웃은 Herdr · Terminals · Herdr 98 입니다.
  - 모드(mod)는 창 · 메뉴 · 대화상자를 그리는 작은 JavaScript 프로그램입니다.
  - 기본 레이아웃이나 모드를 고치려면 먼저 복제하고, 기본 파일은 Herdr 를 켤 때 새로 깔립니다.
  - 개인 레이아웃 · 모드 · 키 설정 파일을 저장하면 창이 바로 다시 읽습니다.
  - 고치다가 오류가 나면 마지막 정상 판을 두고 오류를 알립니다.
- **단축키**
  - Cmd+Shift+P(Linux · Windows 는 Ctrl+Shift+P)로 모든 명령과 단축키를 봅니다.
  - `keys.json` 에서 키를 바꾸고, 인자를 JSON 객체로 넘기는 법은 모드 안내의 [키 설정 절](defaults/AGENTS.md#keys-keysjson)에 있습니다.
- **터미널 전체 선택**
  - macOS 는 Cmd+A 로 터미널 화면과 스크롤백 전체를 골라 Cmd+C 로 복사합니다.
  - vim 같은 대체 화면(alternate-screen) 앱에서는 지금 화면만 고릅니다.
  - Linux · Windows 는 Ctrl+A 를 셸에 두고, 원하면 `keys.json` 에 `terminal.select_all` 을 묶습니다.
- **문서**
  - [레이아웃과 모드](docs/mods.md) · [명령 목록](docs/commands.md)

<br>
<br>

## 업데이트 및 개인정보

- **이 판은 업데이트를 확인하지 않고 사용 통계도 보내지 않습니다.**
  - 둘 다 빌드할 때 `HERDR_APP_RELEASE` 를 넣은 공식 빌드에서만 켜집니다(`src/update.rs` · `src/telemetry.rs`).
  - 본가 새 판은 [docs/i18n-ko.md](docs/i18n-ko.md) 「본가를 따라잡는 순서」 절을 따라 병합한 뒤 다시 설치합니다.
  - 공식 배포판의 업데이트 설정(자동 · 알림만 · 끔)과 사용 통계는 [README.en.md](README.en.md) 에 있습니다.
- **모드 보안**
  - 모드(mod)는 격리된 확장이 아니라 믿는 코드로 실행됩니다.
  - 다른 사람의 모드를 깔기 전에 [보안 및 개인정보](docs/security.md)를 읽습니다.

<br>
<br>

## 에이전트용 안내

- **창을 다루는 에이전트 안내를 출력합니다.**

  ```sh
  herdr-app --skill
  ```

  - `herdr-core` 스킬도 이 안내를 가리킵니다.
  - 프로그램 실행과 조율은 `herdr-core`(`hc`)로, 화면 바꾸기는 `herdr-app` 으로 합니다.
- **창을 읽는 명령**

  ```sh
  herdr-app ls
  herdr-app status
  herdr-app commands
  ```

  - 앞의 두 명령은 열린 창을 읽고, `commands` 는 창이 없어도 동작합니다.
  - 인자는 [명령 목록](docs/commands.md)에 있습니다.

<br>
<br>

## 개발

- **빌드 · 시험**

  ```sh
  cargo build --locked -p herdr-app
  cargo test --locked -p herdr-app
  ```

  - 본가의 `just build` · `just test` 와 같고, 설치는 `just install` 대신 `scripts/install-macos` 를 씁니다.
  - 버그 제보 · 모드 API 요청 · 코드 기여 방법은 [기여 안내](CONTRIBUTING.md)에 있습니다.
  - Linux 는 본가 CI 워크플로에 적힌 개발 패키지가 필요합니다.
- **문서 점검**
  - [Bun](https://bun.sh) 이 필요하고, `just docs-check` 가 생성 문서와 명령 예시를 검사합니다.
  - `just docs-generate` 는 명령 목록 문서를 다시 만듭니다.
- **그리기 성능 비교**

  ```sh
  python scripts/bench.py --bin <app executable> --set spinners --seconds 20
  ```

  - 빌드마다 같은 고정 작업을 돌려 비교하고, PATH 의 `hc` 와 이 스크립트를 돌리는 Python 이 필요합니다.
  - 실행 설정 · 수치 · 결과를 담은 폴더를 출력하고, 쓴 앱 · 터미널 · 코어를 끝냅니다.
  - `--only spinners` 는 조용한 스피너만, `--set titles` 는 제목이 도는 에이전트 8개를 잽니다.
  - 창을 보이게 두고 화면이 잠들지 않게 하며, 창 활성 상태와 화면 설정을 같게 맞춥니다.
  - `python scripts/bench_compare.py ghostty --root <artifact folder>` 는 macOS 비교에 앞 실행의 가짜 에이전트를 다시 씁니다.
  - 벤치 시험은 `python -m unittest discover -s scripts -p test_bench.py` 로 돌립니다.

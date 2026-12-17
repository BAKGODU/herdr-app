# Herdr 한국어 판

| 항목 | 내용 |
|---|---|
| 앱 | 터미널과 코딩 에이전트를 스페이스로 묶어 쓰는 데스크톱 앱 |
| 본가 | [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app) |
| 화면 | 한국어(설정의 언어 칸) |
| 추가한 기능 | 대화 탭(Claude · Codex · Gemini), 편집기 언어 서버 |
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

## 공식 배포판 설치

- **공식 배포판은 본가가 내는 판이라 이 한국어 판에서 추가한 기능이 없습니다.**
  - 한국어 화면 · 대화 탭 · 언어 서버를 쓰려면 위의 설치(macOS) · 설치(윈도우)를 따릅니다.
- **macOS**

  ```sh
  curl -fsSL https://releases.herdr.dev/app/install.sh | sh
  ```

  - macOS 판은 Apple Silicon 용이고, Intel Mac 은 소스에서 빌드합니다.
  - 설치 스크립트는 Herdr 를 앱 목록에 넣고 명령을 `~/.local/bin` 에 둡니다.
  - 설치 스크립트가 물으면 그 폴더를 PATH 에 넣습니다.
  - macOS 는 `~/Applications/Herdr.app` 에 설치합니다.
  - Apple Silicon 에서 끌어다 놓아 설치하려면 [Herdr.dmg](https://releases.herdr.dev/app/Herdr.dmg) 를 받아 응용 프로그램 폴더로 끕니다.
- **Homebrew(macOS Apple Silicon)**

  ```sh
  brew install --cask herdr-app
  ```

- **Windows**

  ```powershell
  irm https://releases.herdr.dev/app/install.ps1 | iex
  ```

  - curl · tar 가 있는 x64 Windows(Windows 10 1803 이상)의 PowerShell 에서 돌립니다.
  - Herdr 가 시작 메뉴에 들어갑니다.
  - 설치 스크립트가 사용자 PATH 에 `%LOCALAPPDATA%\Programs\herdr-app` 을 넣으므로, 새 터미널을 열어야 반영됩니다.
  - 제거는 설정 → 앱 → 설치된 앱에서 합니다.
  - 제거해도 설정 · 모드 · herdr-core 는 남습니다.
  - herdr-core 까지 지우려면 터미널을 닫고 `%LOCALAPPDATA%\Programs\herdr-core` 를 지웁니다.
- **설치 스크립트가 하는 일**
  - 셸 · PowerShell 설치 스크립트는 코드를 받아 실행하므로, 먼저 [셸 설치 스크립트](distribution/install.sh) · [PowerShell 설치 스크립트](distribution/install.ps1)를 읽어 봐도 됩니다.
  - [herdr-core](https://github.com/herdrdev/herdr-core)가 없으면 함께 설치합니다.
  - 앱이 쓸 수 없는 코어가 있으면 앱이 설치 · 업데이트를 돕습니다.

<br>
<br>

## 추가한 기능

| 기능 | 문서 |
|---|---|
| 대화 탭(Claude · Codex · Gemini), 대화 목록 · 사용량 | [docs/chat-ko.md](docs/chat-ko.md) |
| 언어 서버(정의 이동 · 오류 표시), 코드 색 | [docs/lsp-ko.md](docs/lsp-ko.md) |
| 화면 번역(사전 · 점검 · 본가 따라잡기) | [docs/i18n-ko.md](docs/i18n-ko.md) |

<br>

- **대화 탭**
  - VS Code 의 Claude 확장처럼 Claude · Codex · Gemini 를 탭 하나에 대화 하나로 엽니다.
  - 대화는 코어에서 돌아, 앱을 꺼도 이어지고 다른 에이전트가 `hc send` 로 부릅니다.
  - 대화의 에이전트는 hc 쓰는 법을 받아, 요청하면 다른 에이전트에게 검토 · 작업을 맡깁니다.
  - 대화를 다른 에이전트의 새 탭으로 넘겨 이어 갑니다(받는 쪽이 이전 기록 파일을 읽음).
  - 설치 · 로그인된 에이전트의 모델 목록 · 남은 사용량을 받아, 어려운 판단이나 사용량이 모자랄 때 다른 회사 모델에 맡깁니다.
  - 맡길 역할 템플릿(`claude-review` · `codex-work` 등)은 Herdr 가 설치된 에이전트마다 `~/.config/herdr-core/templates/` 에 씁니다.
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
  - 창을 나눈 줄을 두 번 누르면 양쪽 창을 반씩 나눕니다(한국어 판, 사이드바 · 패널의 줄은 그대로).
- **스페이스 열기 · 닫기(한국어 판)**
  - 폴더 열기(macOS 는 ⌘⇧O)는 폴더 선택 창에서 고른 폴더로 새 스페이스를 엽니다.
  - 사람이 연 새 스페이스는 셸 없이 빈 스페이스로 열고, 스크립트(`space.new`)는 지금처럼 첫 탭을 띄웁니다.
  - 마지막 탭을 닫아도 스페이스는 남고, 사이드바에서 스페이스를 닫을 때만 닫힙니다.
- **탭 끌어 붙이기(한국어 판)**
  - 탭 줄의 다른 탭을 끌어 보이는 창 위에 놓으면, 그 창의 가장 가까운 가장자리에 나눠 붙습니다.
  - 붙을 자리는 놓기 전에 강조색 상자로 보이고, 탭 줄 위에 놓으면 지금처럼 순서를 바꿉니다.
  - 창 id · 터미널 주소가 그대로라 터미널과 대화를 다시 띄우지 않습니다.
- **창 그룹(한국어 판)**
  - VS Code 의 편집기 그룹처럼, 탭 안을 나눈 칸마다 그룹 탭 줄이 있고 한 칸에 창 여럿을 탭으로 겹쳐 둡니다.
  - 스페이스에 Herdr 탭이 하나이고 나누지 않았으면 맨 위 줄이 그 그룹의 탭 줄이고, 창 머리는 그리지 않습니다.
  - 탭을 나눠도 맨 위에 닿은 칸의 탭은 맨 위 줄에, 그 칸의 가로 자리 · 폭에 맞춰 놓입니다.
  - 위아래로 나눈 아래 칸은 창 머리가 그 그룹의 탭 줄이 됩니다.
  - 칸 경계를 끌어 폭을 바꾸면 맨 위 줄의 칸 구간도 따라 움직입니다.
  - 맨 위 줄은 Herdr 탭이 둘 이상일 때만 Herdr 탭 칸을 보이고, 모으기로 합치면 다시 한 줄이 됩니다.
  - 새 메뉴 · ⌘T · 그룹 탭 줄 끝의 `+` 로 연 것은 초점 그룹에 탭으로 들어가고, ⌘W 는 지금 그룹 탭 하나만 닫습니다.
  - 그룹 탭을 다른 그룹의 탭 줄 · 가운데에 놓으면 그 그룹에 들어가고, 가장자리에 놓으면 그 옆에 새 그룹이 됩니다.
  - 그룹의 창을 나누면(오른쪽 · 아래) 그룹 옆에 새 그룹이 생기고, 탭이 모두 빠진 그룹은 사라집니다.
  - 그룹 탭을 탭 줄 안에서 끌면 순서가 바뀌고, 들어갈 자리는 강조색 세로줄로 보입니다.
  - 맨 위 줄의 Herdr 탭을 그룹 탭 줄에 끌어 놓거나 그 탭의 오른쪽 클릭 메뉴(지금 그룹으로 옮기기 · 모든 탭을 지금 그룹으로 모으기)를 쓰면, 그 탭의 창이 그룹 탭이 됩니다.
  - 그룹은 탭 안 배치의 겹친 칸(`stack`)이라 코어 문서에 그대로 저장됩니다.
  - 새 탭은 어디서 열든(새 메뉴 · 대화 목록 · 스크립트 · `hc` 의 `tab.new`) 지금 그룹에 들어가고, 따로 Herdr 탭을 만들 때만 `group: false` 를 줍니다.
  - 한 줄 모양은 기본 레이아웃의 창 머리 설정 `hide_alone` · `lift_to` 가 켭니다.
    - 직접 만든 레이아웃은 같은 값을 넣어야 합니다.
- **대화 탭 열기(한국어 판)**
  - 새 메뉴(+) · 명령 팔레트의 Claude · Codex · Gemini 대화로 엽니다.
  - 새 메뉴에는 설치된 에이전트만 보입니다.
  - 지난 대화는 왼쪽 메뉴 `대화` 탭의 대화 목록에서 다시 엽니다.
  - 자세한 것은 [docs/chat-ko.md](docs/chat-ko.md) 에 있습니다.
- **에이전트 목록**
  | 표시 | 뜻 |
  |---|---|
  | 작업 중 | 아직 일하고 있음 |
  | 입력 필요 | 사용자의 입력을 기다림 |
  | 완료 | 다른 곳을 보는 사이에 일을 마침 |
  | 대기 중 | 일하지 않거나, 끝난 뒤 이미 확인함 |
  - 여러 스페이스의 에이전트를 한 목록에 모으고, 다른 에이전트가 띄운 하위 에이전트도 넣습니다.
  - 상태를 알리는 에이전트만 나옵니다.
  - 대화 탭도 이 목록에 나오고, 대화 탭이 띄운 에이전트는 그 대화 아래에 묶입니다(한국어 판).
  - 대화 탭 안에서 도는 하위 에이전트(Claude Agent 도구 · Codex `spawn_agent`)도 그 대화 아래에 모델과 함께 나옵니다(한국어 판).
- **에이전트 보기**
  - 목록에서 누르면 그 에이전트의 화면으로 갑니다.
  - 창이 없는 하위 에이전트는 지금 탭 위에 미리보기(peek)로 열고, 나란히 두려면 탭으로 둡니다.
  - 터미널 글에 나온 주소를 Cmd-클릭(Windows 는 Ctrl-클릭)해도 미리보기로 엽니다.
  - `t7` 은 같은 머신의 터미널, `vps/t7` 은 다른 머신의 터미널입니다.
- **터미널은 코어가 실행합니다.**
  - 창은 터미널을 배치만 하고, 창을 닫아도 터미널은 계속 돕니다.
  - 창(pane)이나 탭을 닫으면 그 터미널이 끝납니다.
  - 재부팅이나 코어가 죽은 뒤에도 남은 창은 마지막 폴더에서 다시 엽니다.
  - 이어 하는 방법을 알리는 프로그램([OSC 7577](https://www.superlogical.com/rex/docs/build/program-resume), 예: `pi`)은 그 자리에서 다시 시작하고, 그 밖의 창은 새 셸로 엽니다.
  - 대화 탭의 에이전트도 코어 터미널에서 돌아, 앱을 꺼도 대화가 이어지고 다시 켜면 다시 붙습니다(한국어 판).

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
  - 설정 › 화면의 언어 칸에서 English · 한국어를 고릅니다(한국어 판).
- **왼쪽 메뉴(한국어 판)**
  - 위에서부터 탭 줄(스페이스 · 파일 · 대화 · 활동), 고른 탭의 목록, 에이전트 순입니다.
  - 대화 탭은 Claude · Codex 대화 목록이고, 에이전트마다 머리줄 아래에 계정 · 사용량 · 계정 바꾸기를 함께 둡니다.
  - 활동 탭은 끝난 턴 · 오류 · 승인 요청을 새 것부터 보이고, 안 읽은 수는 탭 이름 옆과 Dock 배지에 나옵니다.
  - 탭 줄은 레이아웃 `panel-body` 에 든 칸만 그리고, 사이드바 폭은 끌어서 바꿉니다.
  - 사이드바를 접으면 스페이스 아이콘만 보이고, 펴면 보던 탭으로 돌아갑니다.
  - 에이전트 머리의 접기 단추로 간략히 보기(아이콘 줄)로 바꿔 위아래를 적게 씁니다.
  - 간략히 보기의 에이전트 아이콘 옆 `+N` 은 그 에이전트가 돌리는 하위 에이전트 수이고, 마우스를 올리면 이름 · 모델이 보입니다.
  - 맨 아래 줄의 커피잔 단추는 잠자기 막기(에이전트가 일하는 동안 · 늘 · 끔)입니다.
- **변경 사항 검토(한국어 판)**
  - 새 메뉴(+) · 명령 팔레트의 "변경 사항 검토" 나 대화 턴 요약의 "검토" 로 git diff 를 넓은 탭에 엽니다.
  - diff 줄을 누르면 그 줄에 메모를 달고, "에이전트에게 보내기" 로 메모를 줄 위치째 열린 대화나 새 대화에 보냅니다.
  - 해결하지 않은 메모는 다음 보내기에도 다시 들어갑니다(`defaults/mods/changes/main.js`).
- **창을 새 탭으로(한국어 판)**
  - 창 머리 · 맨 위 줄의 탭을 오른쪽 클릭하면 확대 · 새 탭으로 열기 메뉴가 나옵니다(`pane.to_tab`).
  - 창의 탭을 끄는 동안 맨 위 줄 오른쪽에 `새 탭으로` 칸이 나오고, 거기에 놓으면 그 창만 담은 새 탭이 화면 전체로 열립니다.
  - 탭에 창이 하나뿐이면 이미 화면 전체라 그 칸이 나오지 않습니다(`pane.drop_at` 의 `new_tab`).
  - 파일 패널 머리와 빈 패널에 폴더 열기 단추가 있습니다.
  - 파일 패널에서 PDF 를 누르면 앞 30쪽을 그림으로 보이고, 따로 설치할 것은 없습니다.
  - PDF 는 macOS 의 PDFKit, Windows 의 Windows.Data.Pdf 로 그립니다(`defaults/mods/files/main.js`).
  - 그린 그림은 앱 폴더의 `data/pdf-preview/` 에 두고, 만든 지 일주일이 지나면 지웁니다.
- **편집기(한국어 판)**
  - 약 200개 언어에 코드 색을 칠하고, md 파일은 미리보기로 엽니다.
  - 언어 서버를 깔면 오류 밑줄 · 정의로 이동 · 호버 · 자동 완성을 씁니다([docs/lsp-ko.md](docs/lsp-ko.md)).
- **레이아웃 · 모드(mod)**
  - 레이아웃(layout)은 창 배치를 정하고, 기본 레이아웃은 Herdr · Terminals · Herdr 98 입니다.
  - 모드(mod)는 창 · 메뉴 · 대화상자를 그리는 작은 JavaScript 프로그램입니다.
  - 기본 레이아웃이나 모드를 고치려면 먼저 복제하고, 기본 파일은 Herdr 를 켤 때 새로 깔립니다.
  - 개인 레이아웃 · 모드 · 키 설정 파일을 저장하면 창이 바로 다시 읽습니다.
  - 고치다가 오류가 나면 마지막 정상 판을 두고 오류를 알립니다.
  - 창이 둘 이상인 탭의 초점 창 테두리는 초점이 옮겨 온 뒤 1.2초만 강조색으로 보입니다(한국어 판).
- **단축키**
  - Cmd+Shift+P(Windows 는 Ctrl+Shift+P)로 모든 명령과 단축키를 봅니다.
  - `keys.json` 에서 키를 바꾸고, 인자를 JSON 객체로 넘기는 법은 모드 안내의 [키 설정 절](defaults/AGENTS.md#keys-keysjson)에 있습니다.
- **터미널 전체 선택**
  - macOS 는 Cmd+A 로 터미널 화면과 스크롤백 전체를 골라 Cmd+C 로 복사합니다.
  - vim 같은 대체 화면(alternate-screen) 앱에서는 지금 화면만 고릅니다.
  - Windows 는 Ctrl+A 를 셸에 두고, 원하면 `keys.json` 에 `terminal.select_all` 을 묶습니다.
- **문서**
  - [레이아웃과 모드](docs/mods.md) · [명령 목록](docs/commands.md)

<br>
<br>

## 업데이트 및 개인정보

- **이 판은 업데이트를 확인하지 않고 사용 통계도 보내지 않습니다.**
  - 둘 다 빌드할 때 `HERDR_APP_RELEASE` 를 넣은 공식 빌드에서만 켜집니다(`src/update.rs` · `src/telemetry.rs`).
  - 본가 새 판은 [docs/i18n-ko.md](docs/i18n-ko.md) 「본가를 따라잡는 순서」 절을 따라 병합한 뒤 다시 설치합니다.
- **공식 배포판의 업데이트**
  | 설정 › 업데이트 | 동작 |
  |---|---|
  | 자동 | 매시간 확인해 받아 두고, 끄거나 다시 켤 때 적용 |
  | 알림만 | 매시간 확인하고, 받기와 다시 켜기는 직접 고름 |
  | 끔 | 지금 확인을 누를 때만 확인 |
  - 업데이트하는 동안에도 터미널은 계속 돕니다.
  - 패키지 관리자는 `HERDR_APP_NO_UPDATE=1` 로 앱 안 업데이트를 끕니다.
  - macOS 의 Finder · Dock 으로 연 앱은 셸 환경 변수를 받지 않습니다.
  - 그래서 Homebrew cask 같은 GUI 설치는 `settings.json` 에 `"updates": "off"` 를 넣어 자동 업데이트를 끕니다.
  - 새로운 기능 안내는 일부 업데이트 뒤에 열리고, 명령 팔레트에서도 엽니다.
  - 소스에서 빌드한 판은 스스로 업데이트하지 않습니다.
- **공식 배포판의 사용 통계**
  - 공식 릴리스는 사용 통계가 기본으로 켜져 있고, 설정 › 개인정보 보호에서 끕니다.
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
- **대화 탭의 에이전트(한국어 판)**
  - 대화 탭의 Claude · Codex · Gemini 는 hc 쓰는 법과 다른 모델에 맡기는 기준(`defaults/mods/chat/roster.js` 의 `hcGuide()`)을 받아 뜹니다.
  - Herdr 가 써 둔 역할 템플릿(`<에이전트>-review` · `<에이전트>-work`)으로 "codex-review 에게 검토 맡겨" 처럼 시킵니다.

<br>
<br>

## 개발

- **빌드 · 시험**

  ```sh
  cargo build --locked -p herdr-app
  cargo test --locked -p herdr-app
  ```

  - 본가의 `just build` · `just test` 와 같고, 설치는 `just install` 대신 `scripts/install-macos` 를 씁니다.
  - 본가의 `just install` 은 릴리스를 빌드해 데스크톱에 앱을 넣습니다.
  - 새 빌드를 쓰려면 Herdr 를 끄고 다시 엽니다.
  - [just](https://github.com/casey/just) 를 깔아야 본가의 레시피를 씁니다.
  - 버그 제보 · 모드 API 요청 · 코드 기여 방법은 [기여 안내](CONTRIBUTING.md)에 있습니다.
- **문서 점검**
  - [Bun](https://bun.sh) 이 필요하고, `just docs-check` 가 생성 문서와 명령 예시를 검사합니다.
  - `just docs-generate` 는 명령 목록 문서를 다시 만듭니다.
- **그리기 성능 비교**

  ```sh
  python scripts/bench.py --bin <app executable> --set spinners --seconds 20
  ```

  - Windows · macOS 에서 그리기 변경을 비교하려면 빌드마다 같은 고정 작업을 돌립니다.
  - PATH 의 `hc` 와 이 스크립트를 돌리는 Python 이 필요합니다.
  - 실행 설정 · 수치 · 결과를 담은 새 폴더를 출력하고, 자기가 띄운 앱 · 터미널 · 코어를 끝냅니다.
  - 모든 세트는 Python 고정 프로그램을 쓰고, 기본 세트의 TUI 작업은 예전 `btop` 측정을 대신합니다.
  - `--only spinners` 는 조용한 기본 스피너 장면만 잽니다.
  - `--set titles` 는 기본 레이아웃에서 접두사(`π ⠹ task`) 뒤 제목이 도는 에이전트 8개를 띄웁니다.
  - 창을 보이게 두고 화면이 잠들지 않게 하며, 창 활성 상태와 화면 설정을 같게 맞춥니다.
  - 비활성 창은 더 드물게 그릴 수 있습니다.
  - Windows 는 측정 구간마다 보임 · 앞 창 여부 · 화면 Hz 를 적고, 다른 플랫폼은 적을 수 없음으로 둡니다.
  - 보임은 가려짐(occlusion)까지 보장하지 않습니다.
  - Draws 는 창 그리기 호출 수입니다.
  - Render-to-paint 는 장면 확정 · 백엔드 그리기 · 업로드 · 화면 표시 전까지의 시간이고, OS 프로세스 CPU 시간과 다릅니다.
  - 둘 다 실제 화면 표시나 FPS HUD 의 MAX FPS 를 재지는 않습니다.
  - `python scripts/bench_compare.py ghostty --root <artifact folder>` 는 macOS 비교에 앞 실행의 가짜 에이전트를 다시 씁니다.
  - 벤치 시험은 `python -m unittest discover -s scripts -p test_bench.py` 로 돌립니다.

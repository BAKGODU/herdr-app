# 윈도우 판

| 항목 | 값 |
|---|---|
| 대상 | 윈도우 10 1809 이상(ConPTY) · x64(ARM64 윈도우 11 은 x64 에뮬레이션) |
| 빌드 | Parallels VM "Windows 11"(ARM64)에서 교차 빌드 |
| 빌드 명령 | `scripts/windows/build-vm.sh` |
| 묶음 | `~/Downloads/herdr-app-windows-x86_64.zip` |
| macOS 판 | [docs/macos/README.md](../macos/README.md) |

<br>

macOS 에서 고친 기능이 윈도우에서도 되는지는 아래 1절 표로 추적합니다.<br>
기능을 고치면 이 표의 그 줄을 같이 고칩니다.

<br>
<br>

## 1. 기능별 상태

| 기능 | 윈도우 | 확인 |
|---|---|---|
| 화면 번역 · 탭 · 파일 패널 | 됨 | 12-16 VM 화면 |
| 대화 탭 질문 · 승인 · 대기열 · 중지 | 됨 | 12-20 VM 실제 Claude · Codex |
| 대화 탭 `/` 메뉴 · 대화만 되돌리기 | 됨 | 12-20 VM 화면 |
| 로그인 안 된 대화 탭의 로그인 안내 | 됨 | 12-20 VM 빈 계정 |
| 편집기 문서 미리보기 | 됨(오피스 · Python 없이) | 12-22 VM, 형식 16가지 |
| 대화 탭 바로 띄우기 | 됨(npm .cmd 포함) | 12-18 VM 가짜 껍데기 |
| 대화 탭 중계(코어 터미널) | 됨(실패 땐 바로 띄움) | 12-18 VM 가짜 에이전트 |
| hc 로 다른 모델에 맡기기 | 명령을 바로 띄우면 됨 | 12-20 VM 실제 에이전트 |
| 턴 기록 · 모델 탭 | 됨(sh 없이) | 12-18 VM 파일 시험 · 화면 전 |
| 순위 파일 · 맡긴 결과 읽기 | 됨(sh 없이) | 12-18 VM 파일 시험 · 화면 전 |
| Claude 대화 목록 · 이어 열기 | 됨(sh 없이) | 12-20 VM 화면 |
| Gemini 기록 파일 찾기 | 됨(sh 없이) | 12-18 VM 파일 시험 · 화면 전 |
| `@` 파일(git 레포 밖) | 됨(sh 없이) | 12-18 화면 전 |
| 대화 되돌리기 · git 레포의 `@` 파일 | git 이 있으면 됨 | sh 없이 git 을 부름 |
| Codex 대화 목록 · 보관 · 삭제 | 됨(npm .cmd 포함) | app-server · 화면 전 |
| Claude 대화 보관 · 삭제 | 됨(sh 없이) | 12-20 VM 화면 |
| VS Code 묶음 · Codex 고정 | 됨(sqlite3 없이) | readSqlite · 화면 전 |
| 다른 에이전트로 이어 하기 | 됨(Python 없이) | 12-20 VM Claude → Codex |
| `/` 메뉴의 터미널에서 열기 | 됨(npm .cmd 포함) | 12-20 VM 가짜 껍데기(`hc run`) |
| `/` 메뉴의 지침 · 메모리 열기 | 됨(역슬래시 경로) | `start` 는 화면 전 |
| 다른 곳에서 열린 Claude 세션 | 됨(sh 없이) | 12-18 VM 시험 |
| 역할 템플릿 | 쓰지 않음(예전 것은 지움) | 코어가 sh 로 띄워 안 됨 |
| 계정 여러 개 | 됨(폴더는 정션) | 파일은 개발자 모드 없으면 복사 |
| WSL 코어에서 대화 탭 | 안 됨(탭에 알림) | 중계 · 바로 띄우기가 윈도우 쪽 |
| model 없는 Agent 호출 되돌리기 | 됨(코드) | 실제 claude 로 미시험 |
| 브라우저로 보기 | 됨 | 12-19 VM 시험(서버 · 암호 · 짝 맺기) |
| 잠자기 막기 | 됨(SetThreadExecutionState) | 12-19 VM powercfg 확인 |

- **hc 역할 템플릿**: 윈도우의 herdr-core 0.1.23 은 `hc run <템플릿>` 을 `cannot start "sh"` 로 멈춥니다.
  - PATH 에 Git 의 `sh.exe` 를 넣어도 같습니다.
  - 그래서 윈도우에서는 템플릿을 쓰지 않고, 예전에 쓴 것(`managed: herdr`)은 지웁니다.(`defaults/mods/chat/roster.js`)
  - 맡기기 안내는 명령을 바로 띄우게 합니다.(`hc run ... codex --no-daemon -s read-only -a never "<할 일>"`)
  - 바로 띄우면 셸을 거치지 않아, npm 으로 깐 `codex.cmd` 도 뜹니다.
- **앱 기능**: 대화 탭은 sh 대신 앱이 주는 기능으로 읽고 씁니다.(`src/mod_files.rs` · `src/mods.rs`)
  - 파일은 `listDir` · `readLines` · `appendTextFile` · `removeFile` · `copyFile` · `linkPath` 입니다.
  - SQLite 상태 DB(VS Code · Codex)는 `readSqlite` 로 읽어 sqlite3 프로그램이 없어도 됩니다.
  - 프로세스는 `aliveProcesses`, 환경 변수는 `exec` · `startProcess` 의 `env` 옵션, 앱의 PATH 는 `programPath` 입니다.
  - macOS 와 같은 코드라, 위 표에서 "sh 없이" 인 기능은 Git 이 없어도 됩니다.
- **sh**: 대화 탭은 sh 를 쓰지 않습니다.(macOS 중계에 넘기는 PATH 도 앱의 `programPath` 로 받음)
  - 다른 mod 가 쓰는 sh 는 `git.exe` 옆이나 기본 설치 위치의 Git sh 를 씁니다.(PATH 에 sh 가 없어도 됨, `src/spawn.rs`)
- **프로그램 찾기**: 중계 · 바로 띄우기 · `exec` 가 같은 규칙으로 찾습니다.(`src/launch.rs`)
  - 확장자 없는 이름은 PATH · PATHEXT 로 찾습니다.(표준 라이브러리는 .exe 만 찾아 npm 의 `claude.cmd` 를 못 찾음)
  - PATH 에 레지스트리의 사용자 · 시스템 PATH 를 더해, 앱 · 코어가 뜬 뒤 설치한 에이전트도 찾습니다.
  - npm 껍데기(`claude.cmd` 등)는 cmd 를 거치지 않고 안의 exe(또는 node + 스크립트)를 바로 띄웁니다.(여러 줄 인자 때문)
  - 모르는 배치 파일이면 여러 줄 인자의 줄바꿈을 빈칸으로 바꿔서라도 띄웁니다.
- **프로세스 정리**: 에이전트는 멈춘 채 띄워 작업 개체에 넣은 뒤 깨웁니다.(`src/launch.rs` 의 `Job`)
  - 에이전트가 띄운 하위 프로세스도 처음부터 작업 개체 안이라, `hc kill` · 탭 닫기 때 함께 끝납니다.
  - 중계는 에이전트가 끝나면 작업 개체째 끝내고, 남은 출력은 2초까지만 기다립니다.
- **중계**: 대화 탭과 중계(`src/chat_host.rs`)는 윈도우의 유닉스 소켓(uds_windows)으로 주고받습니다.
  - 중계를 쓰려면 herdr-core 가 깔려 있어야 합니다.
  - herdr-core 가 없거나, 중계가 5초 안에 소켓을 열지 않거나, 10초 안에 인사하지 않으면 대화 탭이 에이전트를 바로 띄웁니다.
  - 윈도우 판 앱은 창 프로그램이라 터미널(의사 콘솔)에 붙지 못해, 중계는 콘솔 프로그램 `herdr-chat-host.exe`(`src/bin/herdr-chat-host.rs`)로 따로 묶습니다.
  - 소켓 경로는 UTF-8 107바이트까지라, 100바이트를 넘으면 `%USERPROFILE%\.herdr-chat` 에 두고 그래도 길면 바로 띄웁니다.
  - 대화 탭은 붙을 때 첫 줄로 확인 값을 보내고, 중계는 값이 맞는 연결만 받습니다.(다른 계정 · 프로그램이 탭을 가로채지 못함)
  - 콘솔 모드를 못 바꾸거나 UTF-8 이 아닌 줄이 오면 중계 화면에 알리고 계속 돕니다.

<br>
<br>

## 2. 빌드

- **VM 과 도구**
  | 항목 | 값 |
  |---|---|
  | VM | Parallels "Windows 11"(ARM64), 일반 사용자 계정 |
  | 작업 폴더 | `C:\herdr-build` |
  | Rust | 1.95.0 aarch64, x86_64 대상 추가 |
  | zig | 0.16.0 x64 판 `C:\herdr-build\zig-x64` |
  | LLVM | `C:\Program Files\LLVM` |
  | MSVC | VS Build Tools 2022 + SDK 26100 |
  - ARM64 판 zig 0.16.0 은 `zig build` 가 접근 위반(0xC0000005)으로 죽어 x64 판을 씁니다.

<br>

- **돌리는 법**
  - Mac 에서 `scripts/windows/build-vm.sh` 를 돌립니다.
    ```bash
    cd <레포 폴더> && scripts/windows/build-vm.sh
    tail -f /private/tmp/herdr-winbuild/steps.log   # 단계마다 한 줄
    ```
  - 작업 트리(커밋 안 한 것 포함)를 묶어 넘기고, VM 에서 빌드해 `~/Downloads/herdr-app-windows-x86_64.zip` 으로 묶습니다.(`OUT=<경로>` 로 바꿈)
  - 캐시가 있으면 빌드는 2 ~ 3분 걸립니다.
  - 잠자기 상태이던 VM 은 깨웠다가 끝나면(실패해도) 다시 재웁니다.
  - 소스 묶음과 zip 은 Mac · VM 양쪽에서 SHA-256 을 재어 맞는지 봅니다.
  - 받기 서버는 받은 길이가 맞을 때만 파일을 남기고, 이번에 띄운 서버만 PID 로 끕니다.
  - 빌드 결과는 시각이 아니라 cargo 종료 코드와 `herdr-app.exe` · `herdr-chat-host.exe` 가 있는지로 봅니다.

<br>

- **주의**
  - `prlctl exec` 는 SYSTEM 계정이라 공유 폴더가 안 보여, Mac 의 임시 웹 서버(10.211.55.2:8765 받기 · 8766 올리기)로 주고받습니다.
  - `git archive` 는 vendor/ghostty 하위 모듈을 빼서 `git ls-files --recurse-submodules` 로 묶습니다.
  - Mac 에서 묶을 때 `COPYFILE_DISABLE=1` 이 없으면 `._` 파일이 들어가 VM 의 Remove-Item 이 막힙니다.
  - PowerShell 5.1 은 cargo 의 stderr 를 오류로 봐서 cargo 는 cmd 로 돌립니다.
  - PowerShell 5.1 은 다른 프로그램에 넘기는 인자에서 큰따옴표를 지워, -Command 스크립트에 큰따옴표를 쓰지 않습니다.
  - cmd 의 `& echo %ERRORLEVEL%` 은 실행 전 값이라, 종료 코드는 PowerShell 의 `$LASTEXITCODE` 로 봅니다.
  - Compress-Archive 는 zip 안 경로를 역슬래시로 써서, 빌드 스크립트가 Mac 에서 슬래시로 다시 묶습니다.
  - VM 을 막 깨운 직후 `prlctl exec` 가 `PrlJob_GetResult: Invalid argument` 로 실패할 수 있어, 응답을 확인한 뒤 시작합니다.

<br>
<br>

## 3. 설치

- **묶음 안**
  | 파일 | 하는 일 |
  |---|---|
  | `herdr-app.exe` | 앱 |
  | `herdr-chat-host.exe` | 대화 탭 중계(콘솔 프로그램) |
  | `install.cmd` · `install.ps1` | 설치(`distribution/install-local.*`) |
  | `uninstall.ps1` | 지우기 · 설치된 앱 목록 등록 |
  | `herdr-app.svg` · 라이선스 | 아이콘 · 라이선스 |

<br>

- **설치하는 법**
  - 묶음은 게시자 인증서로 서명하지 않아, 풀기 전에 zip 을 오른쪽 클릭 › 속성 › `차단 해제` 를 고릅니다.
  - 그래도 "Windows의 PC 보호" 창이 뜨면 `추가 정보` › `실행` 을 누릅니다.
  - zip 을 풀고 `install.cmd` 를 두 번 누릅니다.
  - 앱은 `%LOCALAPPDATA%\Programs\herdr-app` 에 들어가고, PATH 와 시작 메뉴에 추가됩니다.
  - 새 파일을 옆의 준비 폴더에 모아 필요한 파일을 확인한 뒤, 지금 설치를 고유한 이름의 백업(`herdr-app.old-<id>`)으로 옮기고 바꿉니다.
  - 바꾸다 실패하면 백업을 되돌려, 지금 설치가 그대로 남습니다.
  - ARM64 윈도우는 x64 앱 · 대화 중계가 도는 동안 폴더를 옮기지 못해, 파일마다 `<이름>.old-<id>` 로 옮기고 바꿔 넣습니다.
  - 지난 백업(설치가 만든 이름만)은 그 안의 앱 · 중계가 돌고 있지 않을 때만 지우고, 도는 것은 다음 설치 때 지웁니다.
  - 끝에 앱 경로 · 시작 메뉴 · PATH(새 터미널에서 먼저 나오는 herdr-app) · herdr-core(`--version`)를 실제로 보고 적습니다.
  - herdr-core 가 없으면 공식 설치 프로그램(`https://releases.herdr.dev/core/install.ps1`)으로 함께 깝니다.
  - 이미 있는 herdr-core 는 그대로 두고, 판 올리기는 앱의 업데이트 확인(릴리스 빌드)을 따릅니다.
  - herdr-core 는 `%LOCALAPPDATA%\Programs\herdr-core` 에 들어가고, `hc` 도 같이 깔리며 사용자 PATH 에 추가됩니다.
  - herdr-core 에는 ARM64 판이 없어, ARM64 윈도우에서는 설치하는 동안만 PROCESSOR_ARCHITECTURE 를 AMD64 로 넘겨 x64 판을 깝니다.
  - 앱 안의 herdr-core 설치 단추(`src/core_bin.rs`)도 같은 방식입니다.
  - 원본 설치 스크립트(`distribution/install.ps1`)는 원본 서버의 영어판을 내려받아, 이 포크의 묶음에는 쓰지 않습니다.
  - 압축을 푼 폴더의 `herdr-app.exe` 를 바로 실행해도 됩니다.
    - 이때는 시작 메뉴 · PATH 에 추가하지 않고, herdr-core 가 없으면 설치 안내 창(한국어 · 영어)이 먼저 뜹니다.
  - `HERDR_APP_DIR` 을 주면 그 폴더에만 넣고 시작 메뉴 · PATH · 설치된 앱 목록 · herdr-core 는 건드리지 않습니다.(시험용)

<br>

- **폴더**
  | 항목 | 위치 |
  |---|---|
  | 앱 설정 · 기록 | `%USERPROFILE%\.config\herdr-app`(HERDR_APP_HOME 으로 바꿈) |
  | 턴 기록 | `%USERPROFILE%\.config\herdr-app\data\chat\turns` |
  | 중계 소켓 | `%USERPROFILE%\.config\herdr-app\data\chat\<대화>.sock` |
| 중계 소켓(경로가 길 때) | `%USERPROFILE%\.herdr-chat\<대화>.sock` |
  | 순위 파일 · 맡긴 결과 | `%USERPROFILE%\.config\herdr-core` |

<br>
<br>

## 4. 시험

- **VM 은 실제로 쓰는 데스크톱입니다.**
  - 시험은 따로 만든 앱 폴더(`HERDR_APP_HOME`)와 `HERDR_APP_DIR` 로 하고, 끝나면 지웁니다.
  - 앱 · 프로그램 설치는 사용자에게 묻고 합니다.
  - 화면 시험은 `prlctl exec "Windows 11" --current-user` 로 띄우고 `prlctl capture` 로 화면을 받습니다.

<br>

- **중계 시험(에이전트 없이)**
  - VM 사용자에게 claude · codex · node 가 없어, 받은 줄을 그대로 돌려주는 PowerShell 을 가짜 에이전트로 씁니다.
  - `hc run --bg` 로 `herdr-chat-host.exe` 를 띄우고, `hc send` 로 글을 넣은 뒤 `hc read --json` 으로 화면을 봅니다.
  - 소켓은 `curl.exe --unix-socket <소켓> --http0.9` 로 붙어, 중계가 처음 보내는 hello 줄을 봅니다.
  - `hc kill` 뒤 가짜 에이전트 프로세스가 남지 않는지 봅니다.(작업 개체)
  - PowerShell 5.1 은 다른 프로그램의 출력을 한국어 코드 페이지로 읽어, `[Console]::OutputEncoding = [Text.Encoding]::UTF8` 을 먼저 둡니다.
  - 일반 사용자는 `C:\` 바로 아래에 파일을 못 만들어, 결과 파일은 `C:\Users\Public` 에 둡니다.

<br>

- **12-18 중계 시험 결과**
  | 확인 | 결과 |
  |---|---|
  | 설치 스크립트(시험 폴더) · herdr-core 설치(x64 판) | 됨(hc 0.1.23) |
  | `hc run` 으로 중계 · 소켓 hello(터미널 주소 포함) | 됨 |
  | 중계 화면 머리글(한글) | 됨 |
  | `hc send` 로 넣은 글이 사용자 메시지로 | 됨 |
  | `hc kill` 하면 에이전트도 끝남 | 됨 |
  - 실제 claude · codex 로 대화 탭에서 돌려 보는 것은 아직입니다.(VM 에 에이전트가 없음)

<br>
<br>

## 5. macOS 와 다르게 만든 곳

| 자리 | macOS | 윈도우 | 코드 |
|---|---|---|---|
| 중계 소켓 | std 유닉스 소켓 | uds_windows | `src/chat_host.rs` |
| 탭 쪽 소켓 연결 | std 유닉스 소켓 | uds_windows | `src/mods/line_process.rs` |
| 중계 터미널 입력 | termios | 콘솔 모드 | `src/chat_host.rs` |
| hc kill 을 에이전트에 | 시그널 | 작업 개체 | `src/launch.rs` |
| 바로 띄운 것 끝내기 | 프로세스 그룹 | 작업 개체 | `line_process.rs` |
| 에이전트 찾기 | 이름 그대로 | PATHEXT · 레지스트리 PATH | `src/launch.rs` |
| 중계 소켓 폴더 | 중계가 만듦(0700) | 중계가 만듦 | `chat_host.rs` |
| 중계 프로그램 | 앱의 chat-host | herdr-chat-host.exe | `src/bin` |
| 계정 env 앞머리 | env 프로그램 | 중계가 환경 변수로 | `chat_host.rs` |
| herdr-core 설치 | 그대로 | ARM64 면 x64 판 | `src/core_bin.rs` |
| PDF 미리보기 | PDFKit | Windows.Data.Pdf | `defaults/mods/file-editor` |
| 잠자기 막기 | caffeinate | SetThreadExecutionState | `src/awake.rs` |

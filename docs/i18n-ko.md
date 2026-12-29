# 한국어 번역 관리

원본(herdrdev/herdr-app)을 따라잡을 때마다 이 순서로 번역을 맞춥니다.

<br>
<br>

## 1. 구성 및 목적

| 파일 | 맡는 일 |
|---|---|
| `defaults/i18n/ko.json` | 번역 사전(정확 일치 · 조각 · 틀 · 명령 설명) |
| `src/i18n.rs` | 사전을 읽어 화면 글자를 바꿈 |
| `src/macos.rs` | 메뉴 막대 글자를 `tr()` 로 사전에 통과 |
| `scripts/i18n/extract.py` | 코드에서 화면 글자 후보를 뽑음 |
| `scripts/i18n/check.py` | 사전과 코드를 대조해 빠진 것을 알림 |
| `scripts/i18n/commands.py` | 에이전트가 알려 준 명령 설명 중 번역 없는 것을 알림 |
| `scripts/i18n/ko.ignore.txt` | 번역하지 않는 글자 |
| `scripts/i18n/ko.samples.txt` | 조각을 이어 만드는 글자의 화면 예시 |
| `scripts/i18n/ko.mods.txt` | 따로 설치하는 모드(Power Tools)의 화면 글자 목록 |
| `defaults/mods/chat/reasons.js` | 승인 카드의 이유 글을 한국어로 바꿈 |
| `assets/icons/Herdr-ko.icns` | 색을 반전한 앱 아이콘 |
| `assets/icons/herdr-app-ko.ico` | 색을 반전한 윈도우 아이콘 |
| `defaults/frame/welcome/herdr.png` | 색을 반전한 앱 안 아이콘(검색 칸 등) |
| `scripts/icons/` | 맥 · 윈도우 아이콘 색 반전 도구 |

- 번역은 `settings.json` 의 `"language": "ko"` 일 때만 켜집니다.
  - 처음 켤 때(`settings.json` 이 없을 때)는 운영체제 언어에 맞는 언어 파일이 있으면 그 언어를 적고 시작합니다.(`src/settings.rs` 의 `start_language`)
  - 설정 › 화면 › 모양 › 언어에서도 고를 수 있습니다.
- 소스 빌드는 업데이트를 받지 않으므로, 원본의 새 버전은 아래 절차로 직접 가져옵니다.

<br>
<br>

## 2. 원본을 따라잡는 순서

**병합**

- `ko` 브랜치에서 원본을 병합합니다.

  ```bash
  cd <레포 폴더>
  git fetch origin && git merge origin/master
  ```

- 충돌이 잘 나는 곳은 아래 셋입니다.
  - `crates/herdr-shell/src/materialize.rs` 의 `crate::translate_text(...)` 세 자리(프레임 글자 · 글자 조각 · 툴팁)
  - `defaults/frame/settings/pages/look.js` 의 `LANGUAGES` 와 `languagePicker`
  - `src/macos.rs` 의 `tr(...)`
  - `src/window.rs` 의 `render_update_pill` 과 `apply_look`(언어가 바뀌면 메뉴 막대를 다시 만듦)
- 이 판에서 지운 원본 파일이 병합으로 다시 들어오면 다시 지웁니다.
  - 대상은 `vendor/gpui-pre*/Cargo.lock` 과 `vendor/gpui-kit/crates/base/examples/wasm/` 입니다.
  - 빌드는 루트 `Cargo.lock` 만 쓰고, 이 파일들은 공개 레포의 의존성 알림만 만듭니다.
- `README.md` 는 포크 소개와 원본 사용법 번역이라 원본 README 로 덮지 않습니다.
  - 원본 README 의 변경은 `README.upstream.md` 에 옮기고, 포크 소개(`README.md` 영어 · `README.ko.md` 한국어)의 해당 절도 맞춥니다.

<br>

**정적 점검**

- 저장소 루트에서 돌립니다.

  ```bash
  python3 -I scripts/i18n/check.py
  ```

- 결과의 여섯 절을 아래처럼 처리하고, 모두 0 이 될 때까지 다시 돌립니다.

  | 절 | 처리 |
  |---|---|
  | 빠진 글자 | 사전에 추가하거나 `ko.ignore.txt` 에 넣음 |
  | 따로 설치한 모드의 빠진 글자 | 빠진 글자와 같음 |
  | 사전을 거치지 않는 Rust 글자 | `herdr_shell::translate_text` 로 감쌈 |
  | 조립 글자 | 틀을 고치거나 추가 |
  | 안 쓰는 항목 | 원본이 바꾼 문구로 고치거나 지움 |
  | 번역 점검 | 틀 자리 수 · 금지 표기를 고침 |

  - 안 쓰는 항목이 화면에서 조각을 이어 만드는 글자면 지우지 않고 `ko.samples.txt` 에 예시를 넣습니다.
  - 종료 코드는 문제가 있으면 1, 없으면 0 입니다.

<br>

**따로 설치한 모드(Power Tools)**

- 화면 번역은 모드가 그리는 글자를 사전으로 바꾸므로, 레포 밖에 설치한 모드에도 적용됩니다.
- 기본 점검은 레포의 기본 모드만 보므로, 따로 설치한 모드는 `--mods` 로 그 폴더를 줍니다.

  ```bash
  python3 -I scripts/i18n/check.py --mods ~/.config/herdr-app/mods
  ```

  - 기본 모드와 이름이 같은 폴더는 건너뜁니다.
  - 빠진 글자는 「따로 설치한 모드의 빠진 글자」 절에 나옵니다.
- 그 모드를 업데이트했으면 목록 파일 `scripts/i18n/ko.mods.txt` 를 새로 씁니다.

  ```bash
  python3 -I scripts/i18n/check.py --mods ~/.config/herdr-app/mods --save
  ```

  - `--mods` 없이 돌리면 이 목록을 보고, 그 모드에만 쓰는 사전 항목을 안 쓰는 항목으로 치지 않습니다.
  - 목록에는 `ko.ignore.txt` 에 넣은 글자가 빠집니다.

<br>

**명령 · 스킬 설명**

- 대화 탭 `/` 메뉴의 설명은 Herdr 글이 아니라 에이전트(`claude` · `codex` · `agy`)가 넘겨 주는 원문입니다.
- 원문은 에이전트의 판마다 뒤쪽이 바뀌므로, `defaults/i18n/ko.json` 의 `commands` 에 앞부분과 번역을 적습니다.
  - 앞부분이 맞는 것 가운데 가장 긴 것을 씁니다.(`src/i18n.rs` 의 `command_help`)
  - 설명 앞의 묶음 이름(`(figma) `)은 떼고도 찾습니다.
- 에이전트를 올린 뒤 아래를 돌려, 번역이 없다고 나온 설명을 추가합니다.

  ```bash
  python3 -I scripts/i18n/commands.py
  ```

  - 이 컴퓨터에 설치한 에이전트에 목록만 묻고, 모델은 부르지 않습니다.
  - 한국어로 쓴 스킬은 번역이 있는 것으로 칩니다.

<br>

**빌드 및 시험**

- Rust 는 brew 의 rustup, Zig 는 `~/.local/zig` 에 있습니다.

  ```bash
  export PATH=/opt/homebrew/opt/rustup/bin:$HOME/.local/zig/zig-aarch64-macos-0.16.0:$PATH
  cargo build --release --locked
  cargo test --locked -p herdr-app
  ```

  - 전체 시험은 `--release` 없이 돌립니다.
    - 요소 위치를 재는 시험(`debug_bounds`)은 디버그 빌드에서만 위치가 기록됩니다.
  - macOS 에서는 원본 CI 처럼 `-p herdr-app` 만 돌립니다.
    - herdr-shell 시험은 macOS 에서 원래 실패하는 것이 있어 CI 도 Linux 에서만 돌립니다.(`.github/workflows/ci.yml` 「Pick packages」)
    - herdr-shell 을 고쳤으면 고친 부분의 시험만 이름으로 골라 돌립니다.

<br>

**실행 중 수집**

- 코드에서 뽑지 못한 글자(레이아웃 옵션 값, 알림 문구 등)는 화면에 그려질 때 모읍니다.
- `HERDR_I18N_DUMP` 에 파일 경로를 주면, 그리면서 사전에 없던 글자를 한 줄에 하나씩 JSON 문자열로 적습니다.
- 시험 인스턴스는 별도 홈 · 별도 코어 세션으로 띄워, 쓰는 중인 Herdr 와 터미널에 닿지 않게 합니다.
  - `HERDR_APP_HOME` 없이 띄우면 쓰는 중인 설정 위에 두 번째 윈도우가 열립니다.(저장소 `AGENTS.md` 「Building and testing」)
  - macOS 의 소켓 경로 한도가 103바이트라 홈은 `~/.hkt` 처럼 짧은 경로에 둡니다.

  ```bash
  cd <레포 폴더>
  mkdir -p ~/.hkt/home && printf '{ "language": "ko" }\n' > ~/.hkt/home/settings.json
  export HC_SESSION=hkt HERDR_APP_HOME=~/.hkt/home XDG_STATE_HOME=~/.hkt/state HERDR_APP_NO_SOUND=1 HERDR_I18N_DUMP=~/.hkt/seen.txt
  target/release/herdr-app &                                # 시험용 윈도우가 하나 더 뜹니다
  target/release/herdr-app do app.settings '{"section":"look"}'
  target/release/herdr-app shot ~/.hkt/look.png             # 시험 윈도우만 그림으로 남깁니다
  python3 -I scripts/i18n/check.py --seen ~/.hkt/seen.txt
  ```

- 화면은 `herdr-app do` 로 엽니다.

  | 화면 | 명령 |
  |---|---|
  | 설정 | `app.settings '{"section":"look"}'`(look · machines · alerts · updates · privacy · keyboard) |
  | 팔레트 · 도움말 | `app.palette` · `app.help` |
  | 시작 안내 · 새로운 기능 | `app.welcome` · `app.whats_new` |
  | 모드 화면 | `mod.open '{"name":"worktree"}'`(machine-add · new-menu · picker) |
  | 피드백 · 이름 바꾸기 | `app.feedback` · `tab.rename` |
  | 닫기 | `overlay.close` |

  - `--seen` 결과에는 머신 · 스페이스 이름처럼 사람이 지은 이름도 나오니 걸러 봅니다.
  - 새로운 기능의 릴리스 노트 본문(`CHANGELOG.md`)은 번역하지 않아 결과에서 뺍니다.

- 끝나면 띄운 앱과 시험 코어만 끄고 지웁니다.

  ```bash
  kill %1                # 위에서 띄운 시험 앱
  hc server stop         # 위의 export 가 살아 있는 셸에서만. 없이 돌리면 쓰는 중인 코어가 멈춥니다
  unset HC_SESSION HERDR_APP_HOME XDG_STATE_HOME HERDR_I18N_DUMP
  rm -rf ~/.hkt
  ```

<br>

**설치**

- `scripts/install-macos` 가 빌드해 `/Applications/Herdr.app` 에 반전 아이콘과 함께 넣습니다.
  - 번들 ID 가 공식 앱과 같은 `dev.herdr.app` 이라, 공식 앱을 지우거나 옮긴 뒤 설치합니다.
  - 설치 전에 Herdr 를 종료합니다.
    - 터미널은 herdr-core 에서 계속 돕니다.

<br>
<br>

## 3. 사전 규칙

**조회 순서**

| 순서 | 항목 | 맞는 글자 |
|---|---|---|
| 1 | `exact` | 앞뒤 공백을 뺀 글자 전체 |
| 2 | `exact`(대문자) | 전부 대문자로 쓴 제목(`LOOK` → `Look`) |
| 3 | `patterns` | 고정 글자가 긴 틀부터 |

- 틀의 `{}` 는 아무 글자, `{#}` 는 숫자에만 맞습니다.
- 틀이 잡은 조각은 `pieces` 를 먼저 보고, 없으면 사전 전체로 다시 바꿉니다.
  - `pieces` 의 `"s": ""` 는 영어 복수형 s 를 지웁니다.
- 번역 결과가 원문과 같으면 바꾸지 않은 것으로 칩니다.(`{} · {}` 처럼 나누기만 하는 틀)

<br>

**용어**

| 영어 | 한국어 |
|---|---|
| pane | 창 |
| window | 윈도우 |
| panel | 패널 |
| space | 스페이스 |
| herd | 기기 그룹 |
| machine | 머신 |
| helpers | 보조 에이전트 |
| mod | 모드(mod) |
| Needs you · Blocked | 입력 필요 |
| Working · Idle | 작업 중 · 대기 중 |

- macOS 메뉴 막대는 macOS 한국어 메뉴의 표기(가리기 · 확대/축소 · 실제 크기)를 따릅니다.
- 영어 낱말 뒤 조사는 붙여 씁니다.(`herdr-core를`)
  - 틀 자리 뒤에는 `을(를)` · `이(가)` · `(으)로` 를 씁니다.
- em dash 는 쓰지 않습니다.
  - `check.py` 가 번역문에서 찾아 알립니다.

<br>
<br>

## 4. 영어로 남는 것

| 대상 | 이유 |
|---|---|
| 메뉴 막대의 Window 제목 | GPUI 가 이 이름으로 macOS 윈도우 메뉴를 붙임 |
| 레이아웃 · 머신 · 스페이스 이름 | 사람이 지은 이름 |
| 터미널 · 에이전트 출력 | 앱이 그리는 글자가 아님 |
| hc · git 이 돌려준 오류 원문 | 바깥 프로그램의 글자 |
| 새로운 기능의 릴리스 노트 본문 | 버전마다 바뀌는 `CHANGELOG.md` |
| 명령 팔레트 검색 | 영어 제목 · 검색 낱말로만 찾음 |
| 승인 카드의 모르는 이유 글 | `reasons.js` 에 없는 Claude Code 문장 |

- Rust 가 직접 그리는 글자는 사전을 따로 거쳐야 번역됩니다.
  - 메뉴 막대(`src/macos.rs`)는 `tr`, 업데이트 알약(`src/window.rs` 의 `render_update_pill`)은 `crate::i18n::translate` 로 거칩니다.
  - 그 밖에 Rust 가 `.child(…)` 로 그리는 글자는 `herdr_shell::translate_text` 로 감쌉니다.
    - 감싸지 않은 곳은 `check.py` 가 잡습니다.
  - Rust 가 띄우는 알림 · 확인 창은 토스트 모드를 거쳐 그려지므로 사전만 있으면 됩니다.
- herdr-core 설치 안내 창(`src/setup.rs`)은 언어를 고르기 전에 뜨므로 두 언어를 같이 보입니다.
  - 화면 언어가 앞, 영어가 뒤이고, 화면 언어가 영어면 한국어가 뒤입니다.
- 승인 카드의 이유 글은 `defaults/mods/chat/reasons.js` 가 아는 문장만 한국어로 바꿉니다.
  - 한 문장이라도 모르면 반만 번역하지 않고 원문을 그대로 보입니다.
  - Claude Code 가 문구를 바꾸면 `SENTENCES` 에 새 꼴을 추가하고 `scripts/chat-reasons.test.ts` 에 예시를 둡니다.

<br>
<br>

## 5. 번역이 닿는 곳

이 포크가 추가한 코드도 글은 영어 원문으로 쓰고, 화면 언어에 맞춰 같은 사전으로 옮깁니다.

| 자리 | 옮기는 방법 | 코드 |
|---|---|---|
| 앱 화면(모드) | 그리는 글을 앱이 저절로 옮김 | `defaults` |
| Rust 가 그리는 글 | `translate_text` · `tr` | `src` |
| 브라우저로 보기 화면 | 앱이 화면을 줄 때 `TR` 에 넣음 | `src/phone/page.html` |
| 대화 중계 · 훅 | `tr` · `trf`, 언어는 `--lang` | `src/chat_host.rs` |
| 에이전트 안내 · 순위 파일 | `translate` 로 감싼 `L` | `defaults/mods/chat` |

- **브라우저로 보기 화면**
  - 스크립트의 글은 `T("원문", 값…)` 으로 감싸고, HTML 의 글 · `placeholder` · `title` · `aria-label` 은 원문을 그대로 둡니다.
  - 앱(`src/phone.rs` 의 `page_for`)이 화면을 줄 때 그 글들을 지금 화면 언어로 옮겨 넣습니다.
- **대화 중계 · 훅**
  - 대화 탭이 중계를 띄울 때 `--lang <코드>` 를 넘기고, 중계는 에이전트에게 `HERDR_LANG` 으로 넘겨 훅도 같은 언어로 씁니다.
  - 윈도우의 중계 프로그램(`herdr-chat-host.exe`)도 같은 사전을 품습니다.
- **에이전트 안내**
  - 대화 탭이 에이전트에게 주는 안내 · 순위 파일 · 이어 하기 글이 화면 언어를 따릅니다.
  - 맡긴 결과 기록(`delegations.log`)은 한국어 · 영어 낱말을 모두 읽습니다.(받아들임 · accepted 등)
- **틀**
  - `{}` 자리가 든 글은 사전의 `patterns` 에 넣고, 번역문의 `{}` 순서는 원문과 같게 둡니다.
- **점검**
  - `check.py` 가 위 다섯 자리의 글을 모두 뽑아 사전과 대조합니다.

<br>
<br>

## 6. 다른 언어 더하기

- **언어 파일 하나를 추가하면 그 언어가 설정 › 화면 › 모양 › 언어에 나옵니다.**
  - `build.rs` 가 `defaults/i18n/` 의 파일을 모두 앱에 넣으므로 Rust 코드는 고치지 않습니다.
  - 파일 이름이 `settings.json` 의 `"language"` 값이 됩니다.(`ja.json` 이면 `"ja"`)
  - 파일 안 `"name"` 이 목록에 보이는 이름입니다.

<br>

**순서**

| # | 하는 일 | 파일 · 명령 |
|---|---|---|
| 1 | 빈 언어 파일을 만듦 | `defaults/i18n/<코드>.json` |
| 2 | 빠진 글자 목록을 뽑음 | `check.py --lang <코드>` |
| 3 | `exact` · `patterns` 에 번역을 채움 | `defaults/i18n/<코드>.json` |
| 4 | 빌드해 설정에서 언어를 고름 | `cargo build --release` |

- 빈 언어 파일은 아래 꼴로 시작합니다.

  ```json
  { "name": "日本語", "exact": {}, "pieces": {}, "patterns": {} }
  ```

- 점검은 레포 최상위에서 `python3 -I scripts/i18n/check.py --lang <코드>` 로 돌립니다.
  - 그 언어의 `scripts/i18n/<코드>.ignore.txt` · `<코드>.samples.txt` 가 없으면 한국어 것을 같이 씁니다.
  - 번역됐는지는 그 언어의 글자(가나 · 한자 · 키릴 문자)가 들어 있는지로 봅니다.
  - 라틴 문자 언어는 원문과 다른지로만 봅니다.
  - `패널(pane)` 같은 표기 규칙은 한국어에만 걸립니다.
- 틀(`patterns`)의 `{}` 는 아무 글자, `{#}` 는 숫자에만 맞습니다.
- 승인 카드의 이유 글 번역(`reasons.js`)은 한국어 전용이라, 다른 언어에서는 원문으로 보입니다.

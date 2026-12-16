# 한국어 번역 관리

본가(herdrdev/herdr-app)를 따라잡을 때마다 이 순서로 번역을 맞춥니다.

<br>
<br>

## 1. 구성 및 목적

| 파일 | 맡는 일 |
|---|---|
| `defaults/i18n/ko.json` | 번역 사전(정확 일치 · 조각 · 틀) |
| `src/i18n.rs` | 사전을 읽어 화면 글자를 바꿈 |
| `src/macos.rs` | 메뉴 막대 글자를 `tr()` 로 사전에 통과 |
| `scripts/i18n/extract.py` | 코드에서 화면 글자 후보를 뽑음 |
| `scripts/i18n/check.py` | 사전과 코드를 대조해 빠진 것을 알림 |
| `scripts/i18n/ko.ignore.txt` | 번역하지 않는 글자 |
| `scripts/i18n/ko.samples.txt` | 조각을 이어 만드는 글자의 화면 예시 |
| `scripts/i18n/ko.mods.txt` | 따로 설치하는 모드(Power Tools)의 화면 글자 목록 |
| `assets/icons/Herdr-ko.icns` | 색을 반전한 앱 아이콘 |
| `scripts/i18n/invert-icon.swift` | 아이콘 색 반전 도구 |

- 번역은 `settings.json` 의 `"language": "ko"` 일 때만 켜집니다.
  - 설정 › 화면 › 모양 › 언어에서도 고를 수 있습니다.
- 소스 빌드는 업데이트를 받지 않으므로, 본가의 새 버전은 아래 절차로 직접 가져옵니다.

<br>
<br>

## 2. 본가를 따라잡는 순서

**병합**

- `ko` 브랜치에서 본가를 병합합니다.

  ```bash
  cd <레포 폴더>
  git fetch origin && git merge origin/master
  ```

- 충돌이 잘 나는 곳은 아래 셋입니다.
  - `crates/herdr-shell/src/materialize.rs` 의 `crate::translate_text(...)` 세 자리(프레임 글자 · 글자 조각 · 툴팁)
  - `defaults/frame/settings/pages/look.js` 의 `LANGUAGES` 와 `languagePicker`
  - `src/macos.rs` 의 `tr(...)`
  - `src/window.rs` 의 `render_update_pill` 과 `apply_look`(언어가 바뀌면 메뉴 막대를 다시 만듦)
- `README.md` 는 한국어 판 소개와 본가 사용법 번역이라 본가 README 로 덮지 않습니다.
  - 본가 README 의 변경은 `README.en.md` 에 옮기고, `README.md` 의 번역 절도 맞춥니다.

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
  | 안 쓰는 항목 | 본가가 바꾼 문구로 고치거나 지움 |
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

**빌드 및 시험**

- Rust 는 brew 의 rustup, Zig 는 `~/.local/zig` 에 있습니다.

  ```bash
  export PATH=/opt/homebrew/opt/rustup/bin:$HOME/.local/zig/zig-aarch64-macos-0.16.0:$PATH
  cargo build --release --locked
  cargo test --locked -p herdr-app
  ```

  - 전체 시험은 `--release` 없이 돌립니다.
    - 요소 위치를 재는 시험(`debug_bounds`)은 디버그 빌드에서만 위치가 기록됩니다.
  - macOS 에서는 본가 CI 처럼 `-p herdr-app` 만 돌립니다.
    - herdr-shell 시험은 macOS 에서 원래 실패하는 것이 있어 CI 도 Linux 에서만 돌립니다.(`.github/workflows/ci.yml` 「Pick packages」)
    - herdr-shell 을 고쳤으면 고친 부분의 시험만 이름으로 골라 돌립니다.

<br>

**실행 중 수집**

- 코드에서 뽑지 못한 글자(레이아웃 옵션 값, 알림 문구 등)는 화면에 그려질 때 모읍니다.
- `HERDR_I18N_DUMP` 에 파일 경로를 주면, 그리면서 사전에 없던 글자를 한 줄에 하나씩 JSON 문자열로 적습니다.
- 시험 인스턴스는 별도 홈 · 별도 코어 세션으로 띄워, 쓰는 중인 Herdr 와 터미널에 닿지 않게 합니다.
  - `HERDR_APP_HOME` 없이 띄우면 쓰는 중인 설정 위에 두 번째 윈도우가 열립니다(저장소 `AGENTS.md` 「Building and testing」).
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
- 번역 결과가 원문과 같으면 바꾸지 않은 것으로 칩니다(`{} · {}` 처럼 나누기만 하는 틀).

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
- 영어 낱말 뒤 조사는 붙여 씁니다(`herdr-core를`).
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

- Rust 가 직접 그리는 글자는 사전을 따로 거쳐야 번역됩니다.
  - 메뉴 막대(`src/macos.rs`)는 `tr`, 업데이트 알약(`src/window.rs` 의 `render_update_pill`)은 `crate::i18n::translate` 로 거칩니다.
  - 그 밖에 Rust 가 `.child(…)` 로 그리는 글자는 `herdr_shell::translate_text` 로 감쌉니다.
    - 감싸지 않은 곳은 `check.py` 가 잡습니다.
  - Rust 가 띄우는 알림 · 확인 창은 토스트 모드를 거쳐 그려지므로 사전만 있으면 됩니다.

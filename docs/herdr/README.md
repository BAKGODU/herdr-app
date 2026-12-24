# 이 포크가 원본에서 바꾼 것

| 항목 | 값 |
|---|---|
| 원본(upstream) | `herdrdev/herdr-app` 의 `master` |
| 갈라진 커밋 | `3b155aa`(2026-12-12, macos-x86_64 패키지) |
| 포크 브랜치 | `ko` |
| 커밋 기록 | [history.md](history.md) |
| 참고한 다른 앱 | [Orca 비교](../orca/README.md) |
| 구성도 | [architecture.png](architecture.png)(`gen_arch.py` 로 다시 뽑음) |

<br>

원본을 따라잡는 순서와 번역 점검은 [i18n-ko.md](../i18n-ko.md) 에 있습니다.<br>
기능마다 쓰는 법은 [README](../../README.md) 와 아래 문서에 있습니다.

<br>
<br>

## 1. 영역별 변경

- **화면 번역**
  - 화면 글자를 `defaults/i18n/ko.json` 사전으로 바꾸고, 설정 › 화면에서 언어를 고릅니다.
  - 사전은 `src/i18n.rs` 가 읽고, `scripts/i18n/check.py` 가 빠진 글자를 찾습니다.
  - 자세한 것은 [i18n-ko.md](../i18n-ko.md) 에 있습니다.

<br>

- **대화 탭(Claude · Codex · Antigravity)**
  - VS Code 확장처럼 탭 하나에 대화 하나를 열고, 대화는 코어 터미널의 중계(`src/chat_host.rs`)에서 돕니다.
  - 화면은 `defaults/mods/chat/` 이고, 대화 목록 · 계정 · 대화 되돌리기 · 대기열 · 사용량 통계가 있습니다.
  - 자세한 것은 [chat-ko.md](../chat-ko.md) 에 있습니다.

<br>

- **편집기 · 언어 서버**
  - 약 200개 언어에 코드 색을 칠하고, 언어 서버로 오류 밑줄 · 정의 이동 · 자동 완성을 켭니다.
  - 서버 찾기는 `src/lsp_servers.rs`, 연결은 `crates/herdr-shell/src/lsp.rs` 입니다.
  - 자세한 것은 [lsp-ko.md](../lsp-ko.md) 에 있습니다.

<br>

- **탭 · 창 그룹**
  - VS Code 의 편집기 그룹처럼 칸마다 그룹 탭 줄을 두고, 탭을 끌어 합치거나 가장자리에 나눠 붙입니다.
  - 끌기는 `src/window/pane_drag.rs`, 탭 줄은 `defaults/mods/sheet-tabs/`, 창 머리는 `defaults/mods/sheet-pane/` 입니다.
  - Ctrl+Tab 최근 창 목록은 `defaults/mods/tab-switcher/` 입니다.
  - 한 줄 탭 레이아웃(`hide_alone` · `lift_to`)에서는 스페이스의 탭을 하나로 두고, 되돌린 탭 · 새 탭은 그룹에 넣습니다.

<br>

- **탭을 새 OS 윈도우로 떼어 내기**
  - 탭을 윈도우 밖으로 끌어 놓으면 새 윈도우로 열고, 그 탭을 끌어 메인 윈도우에 다시 넣습니다.
  - 떼어 낸 윈도우는 `src/window/detached.rs` 가 그리고, 메인 윈도우는 떼어 낸 탭을 그리지 않습니다.
  - 끄는 동안 새 윈도우가 열릴 자리에 반투명 윈도우를 띄웁니다.(`src/window/drag_ghost.rs`)
  - 두 윈도우가 다른 모니터에 있어도 자리를 맞추려고 모든 모니터가 함께 쓰는 좌표로 셉니다.(`src/window/detached.rs` 의 `Spot`)
  - 떼어 낸 윈도우의 자리 · 크기 · 모니터는 `detached.json` 에 적어, 다시 켤 때 같은 자리에 엽니다.
  - 맥은 반투명 윈도우를 옮기려고 vendor GPUI 에 창 옮기기 패치(G14 · M12, `vendor/PATCHES.md`)를 넣었습니다.
  - Windows 는 창 옮기기를 앱에서 직접 부릅니다.(`src/window/titlebar.rs` 의 `win::move_to_pointer`)

<br>

- **왼쪽 메뉴**
  - 탭 줄(스페이스 · 파일 · 대화 · 활동 · 모델), 스페이스 정렬 · 고정 · 거르기, 활동 거르기, 잠자기 막기가 있습니다.
  - 코드는 `defaults/mods/sheet-side/` 입니다.
  - 모델 탭(`defaults/mods/sheet-side/models.js`)은 턴 기록 · 맡긴 결과(`defaults/mods/chat/turnlog.js`)와 공개 벤치마크로 축 · 등급마다 다음 모델을 골라 보이고, 설정 › 모델(`defaults/frame/settings/pages/models.js`)에서 축마다 먼저 쓸 회사를 고릅니다.

<br>

- **작업 보호**
  - 일하는 탭 · 창을 닫기 전에 묻고, 닫은 것은 ⌘⇧T 로 다시 엽니다.
  - 상태 파일은 fsync 한 뒤 바꾸고 `data/backups/` 에 1시간마다 5벌 둡니다.(`src/persist.rs`)
  - worktree 를 지우기 전에 그 checkout 에만 있는 무시 파일과 분리된 HEAD 커밋을 알립니다.

<br>

- **알림**
  - 종류별 끄기, 스페이스 알림 끄기, 같은 알림 5초 몰림 억제가 있습니다.
  - 제목은 그 창의 탭 제목, 본문은 `작업 완료` · `입력 필요` 이고, 시스템 알림도 번역표를 거칩니다.(`src/window.rs`)
  - macOS 가 알림을 막았으면 앱 안 토스트로 대신 보입니다.(`src/notify_access.rs`)

<br>

- **설정**
  - 설정 검색, 단축키 화면(녹화 · 겹침 확인 · 기본값), 직접 넣은 mod 의 권한 목록이 있습니다.
  - 코드는 `defaults/frame/settings/` 입니다.

<br>

- **안정성 · 진단**
  - 로그 파일 회전, 비정상 종료 기록, UI 멈춤 기록을 남깁니다.(`src/diag.rs`)
  - 코어 재연결 간격을 1초에서 30초까지 늘리고, 오래 안 본 터미널의 화면 기록을 내려놓습니다.

<br>

- **보안**
  - 웹 · 메일 밖 링크와 실행 파일은 열기 전에 묻습니다.(`src/links.rs`)
  - 직접 넣은 mod 가 `mod.json` 의 `permissions` 를 밝히면 그것만 씁니다.(`src/mods.rs`)

<br>

- **자동화 · 연동**
  - 예약 자동화는 `defaults/mods/automations/` 와 `defaults/mods/sheet-side/automations.js` 입니다.
  - PR · MR · CI 상태와 실패 로그 넘기기는 `defaults/mods/changes/review.js` 입니다.
  - worktree 시작 기준 · `.worktreeinclude` · 설정 스크립트는 `defaults/mods/worktree/` 입니다.

<br>

- **설치 · 업데이트**
  - `scripts/install-macos` 가 색을 반전한 아이콘으로 설치하고, 소스 폴더 · 커밋을 `source.json` 에 남깁니다.
  - 설정 › 업데이트에서 그 폴더의 새 커밋을 확인하고 받아서 다시 빌드합니다.

<br>
<br>

## 2. 기록 남기는 법

- **커밋 메시지가 기록의 기본입니다.**
  - 제목 한 줄과 바꾼 것을 항목마다 한 줄씩 씁니다.
  - [history.md](history.md) 는 원본과 갈라진 뒤의 커밋을 날짜별로 모은 것입니다.
- **history.md 는 커밋한 뒤 다시 만듭니다.**

  ```sh
  git fetch origin
  python3 -I scripts/herdr-history.py > docs/herdr/history.md
  ```

- **다른 앱을 보고 가져온 것은 그 앱 폴더에 적습니다.**
  - Orca 에서 가져온 것과 가져오지 않은 것은 [Orca 비교](../orca/README.md) 에 있습니다.

# Orca 에서 참고한 것

| 항목 | 값 |
|---|---|
| Orca | `stablyai/orca`(Electron 으로 만든 에이전트 작업 앱) |
| 본 소스 | `555b2d19`(2026-12-16) |
| 한국어 판에 넣은 커밋 | `ce7f614` · `7180d66` · `2c349b5` · `67ae6d8` |
| 한국어 판이 바꾼 것 전체 | [Herdr 변경 정리](../herdr/README.md) |

<br>

Orca 의 기능을 하나씩 보고, 한국어 판에 맞는 것을 골라 넣었습니다.<br>
아래 경로는 Orca 소스는 그 저장소 기준, 한국어 판은 이 저장소 기준입니다.

<br>
<br>

## 1. 대화 탭

- **계정 여러 개 · 한도 때 다음 계정으로 이어 하기**
  - 한국어 판은 `defaults/mods/chat/accounts.js` 가 계정마다 설정 폴더를 나눕니다.
  - 한도에 걸리면 풀리는 시각에 이어 하거나 다음 계정으로 바꿔 같은 대화를 이어 보냅니다.(`defaults/mods/chat/main.js`)
- **대화 되돌리기 · 여기까지 대화 복제 · 대화 복제**
  - Claude 는 Orca 와 같은 숨은 옵션 `--resume-session-at <기록 줄 uuid>` 로 그 답까지만 이어 갑니다.(`defaults/mods/chat/claude.js`)
  - 파일 되돌리기는 질문마다 작업 폴더를 `refs/herdr/checkpoints` 에 찍어 둡니다.(`defaults/mods/chat/checkpoints.js`)
- **보내기 대기열 · @ 파일 · / 명령 · 계획 판 · 하위 에이전트 기록**
  - 일하는 중 Enter 는 대기열에 넣고, ⌘Enter 는 바로 보내 하던 일 도중에 읽게 합니다.(`defaults/mods/chat/main.js`)
- **쓰던 글 저장**
  - Orca 는 입력 칸 글을 IndexedDB 에 0.25초마다 저장하고, 닫을 때 남긴 기록으로 되살립니다.
  - Orca 소스: `src/renderer/src/components/native-chat/drafts/native-chat-composer-draft-persistence.ts`
  - 한국어 판은 글 · 붙인 파일 · 대기열을 `shared.json` 의 `chat.drafts` 에 창 id 로 50개까지 둡니다.(`defaults/mods/chat/relay.js`)
- **앱을 다시 켠 뒤 끊긴 턴 이어 하기**
  - Orca 는 다시 켠 뒤 고정 글("Orca restarted…")을 보낼지 묻거나 자동으로 보냅니다.
  - Orca 소스: `src/shared/agent-session/lifecycle/stopping/agent-session-restart-continuation.ts`
  - 한국어 판은 끊긴 턴에 알림 줄을 남기고, `이어 하기` 를 눌러야 보냅니다.(`defaults/mods/chat/main.js`)
- **복사 · 코드 복사 · 출력 전체 보기**
  - Orca 소스: `src/renderer/src/components/native-chat/markdown/code/NativeChatCodeBlock.tsx`
  - 한국어 판은 같은 단추를 두고, 파일 경로를 누르면 편집기(없으면 기본 앱)로 엽니다.(`defaults/mods/chat/main.js`)
- **대화 안 찾기 · 앞 기록 더 불러오기**
  - Orca 소스: `src/renderer/src/components/native-chat/NativeChatMessageList.tsx`
  - 한국어 판은 ⌘F 로 찾고, 맨 위에서 앞 기록을 더 불러옵니다.(`defaults/mods/chat/main.js`)
- **승인을 거부하며 할 일 쓰기**
  - Orca 는 승인 카드에 친 글을 거부와 함께 에이전트에 보냅니다.(16KB 까지)
  - Orca 소스: `src/renderer/src/components/native-chat/prompts/NativeChatApprovalReplyFooter.tsx`
  - 한국어 판은 승인 카드 아래 칸에 쓰고 Enter 로 거부와 함께 보냅니다.(`defaults/mods/chat/main.js`)
- **새 대화의 기본 권한 모드**
  - Orca 는 전체 기본값과 에이전트별 덮어쓰기를 두고, 그 모드가 없는 에이전트는 묻기(ask)로 엽니다.
  - Orca 소스: `src/shared/agent-launch/permissions/agent-chat-permission-mode.ts`
  - 한국어 판은 에이전트마다 기본 모드를 두고(`chat.default-mode`), 대화마다 마지막 모드도 기억합니다.(`chat.session-prefs`)
- **맡긴 일이 끝나거나 막히면 알리기**
  - Orca 는 하위 작업자가 멈추면 이유를 지휘하는 대화의 우편함에 보냅니다.
  - Orca 소스: `src/main/runtime/orchestration/workers/turn-stops/worker-turn-stop-report.ts`
  - 한국어 판은 `hc` 로 띄운 하위 터미널이 승인을 기다리거나 끝나면 알림 줄과 결과 읽기 단추를 답니다.(`defaults/mods/chat/main.js`)
- **사용량 통계**
  - Orca 는 회사별 화면에 날짜별 토큰 그래프 · 모델별 합계 · 금액을 보입니다.
  - Orca 소스: `src/renderer/src/components/stats/UsageOverviewPane.tsx`
  - 한국어 판은 끝난 턴의 토큰 · 금액을 날짜 · 모델별로 더해 대화 탭에 보입니다.(`defaults/mods/chat/stats.js`)

<br>
<br>

## 2. 탭 · 창

- **탭을 새 OS 창으로 떼어 내기**
  - Orca 는 창 밖으로 36px 넘게 나가서 놓으면 그 자리에 새 창을 엽니다.
  - 다른 Orca 창 위에 놓으면 그 창으로 옮기고, 놓을 때까지 미리보기는 없습니다.
  - Orca 소스: `src/renderer/src/lib/workspace/ownership/window-drop.ts`
  - 한국어 판은 같은 36px 를 쓰고, 끄는 동안 새 창이 열릴 자리에 반투명 창을 보입니다.(`src/window/drag_ghost.rs`)
  - 떼어 낸 창의 탭을 메인 창에 끌어 오면 들어갈 창을 강조색 상자로 보입니다.(`src/window/pane_drag.rs`)
- **닫은 탭 다시 열기(⌘⇧T)**
  - Orca 는 터미널 · 브라우저 · 편집기 탭을 한 줄로 30개, 종류마다 10개를 둡니다.
  - Orca 소스: `src/renderer/src/store/slices/tabs/recently-closed-tabs.ts`
  - 한국어 판은 탭 · 창 최근 20개를 둡니다.(`src/window.rs`)
- **Ctrl+Tab 최근 창 목록**
  - Orca 는 최근 순서와 차례 순서를 고르고, 터미널 찾기에 대소문자 · 정규식 선택이 있습니다.
  - Orca 소스: `src/renderer/src/components/tab-bar/recent-switcher/RecentTabSwitcher.tsx`
  - 한국어 판은 최근 순서 하나이고, 터미널 찾기의 선택은 넣지 않았습니다.(`defaults/mods/tab-switcher/`)
- **빈 칸 안내**
  - Orca 는 빈 칸에 새 에이전트 · 터미널 · 브라우저 등을 고르는 화면을 둡니다.
  - Orca 소스: `src/renderer/src/components/tab-group/landing/SplitPaneLanding.tsx`
  - 한국어 판은 빈 스페이스에 안내 카드를 둡니다.(`src/window.rs`)
- **안 보이는 터미널 내려놓기**
  - Orca 는 안 보인 지 30초 지난 터미널 화면을 내려놓고, 최근 4개 worktree · 6개 탭은 5분 둡니다.
  - Orca 소스: `src/renderer/src/components/terminal-pane/parking/retention/terminal-hidden-view-parking.ts`
  - 한국어 판은 30분 넘게 안 보인 터미널의 화면 기록을 내려놓고, 다시 보일 때 코어에서 받습니다.(`src/settings.rs` 의 `rest_terminals_after`)
- **빠른 터미널(⌘⌥A)**
  - Orca 는 앱에 초점이 있을 때만 떠 있는 터미널을 켜고 끕니다.(OS 전체 단축키는 없음)
  - Orca 소스: `src/renderer/src/components/floating-terminal/FloatingTerminalPanel.tsx`
  - 한국어 판도 앱 단축키 `terminal.quick` 입니다.(`defaults/keys.macos.json`)

<br>
<br>

## 3. 터미널

- **오른쪽 클릭 메뉴**
  - Orca 소스: `src/renderer/src/components/terminal-pane/context-menu/TerminalContextMenu.tsx`
  - 한국어 판은 복사 · 붙여넣기 · 전체 선택 · 화면 지우기 · 터미널 초기화 · 새 창으로 열기를 둡니다.(`defaults/mods/menu/main.js`)
- **끝난 프로그램 표시**
  - Orca 는 한 번도 안 쓴 하나뿐인 칸이 끝났을 때만 닫기 · 다시 시작 화면을 보입니다.
  - Orca 소스: `src/renderer/src/components/terminal-pane/process-exit/TerminalProcessExitOverlay.tsx`
  - 한국어 판은 0 아닌 코드로 끝난 프로그램을 알리고 다시 시작을 둡니다.(`src/terminal.rs`)

<br>
<br>

## 4. 알림 · 활동 · 사이드바

- **알림 종류별 끄기 · 스페이스 알림 끄기 · 몰림 억제**
  - Orca 는 같은 알림을 키마다 5초 동안 다시 내지 않습니다.
  - Orca 소스: `src/shared/notifications/notification-burst-cooldown.ts`
  - 한국어 판도 같은 알림을 5초 동안 하나로 묶습니다.(`src/window.rs`, `alert_burst`)
- **macOS 가 알림을 막았을 때**
  - Orca 는 앱 안 토스트로 대신 보이고, 설정에 시스템 설정 열기 단추를 둡니다.
  - Orca 소스: `src/main/notifications/notification-delivery-service.ts`
  - 한국어 판도 앱 안 토스트로 대신 보이고 한 번 안내합니다.(`src/notify_access.rs`)
- **활동 목록**
  - Orca 는 상태 · 안 읽음 · 검색으로 거르고, 되돌리기는 끝난 것 모두 지우기에만 있습니다.
  - Orca 소스: `src/renderer/src/components/activity/inbox/activity-inbox-filters.ts`
  - 한국어 판은 거르기 · 오른쪽 클릭 · 지우기 되돌리기를 둡니다.(`defaults/mods/sheet-side/activity.js`)
- **스페이스 정렬 · 고정 · 거르기**
  - Orca 소스: `src/shared/sidebar-list/sorting/smart-sort.ts`
  - 한국어 판은 `defaults/mods/sheet-side/` 에 있고, 알림 끈 스페이스를 표시합니다.

<br>
<br>

## 5. 안정성 · 보안

- **작업 보호**
  - Orca 는 일하는 탭을 닫기 전에 묻고, 상태 파일을 fsync 한 뒤 바꾸며, 1시간마다 5벌 백업합니다.
  - Orca 소스: `src/main/persistence/atomic-snapshot-writer.ts`
  - 한국어 판도 일하는 탭 · 대화를 닫기 전에 묻고, `data/backups/` 에 1시간마다 5벌 둡니다.(`src/persist.rs`)
- **worktree 지우기 전 경고**
  - Orca 는 그 checkout 에만 있는 무시 파일을 보이고, 분리된 HEAD 커밋은 새 브랜치에 자동으로 남깁니다.
  - Orca 소스: `src/main/git/worktrees/removal/detached-worktree-head-preservation.ts`
  - 한국어 판은 둘 다 알리기만 하고 브랜치를 만들지는 않습니다.(`defaults/mods/worktree/main.js`)
- **로그 · 비정상 종료 · 멈춤 기록**
  - Orca 는 10MB × 10 회전 로그, 2초 맥박으로 8초 정지 · 45초 멈춤을 잡습니다.
  - Orca 소스: `src/main/hang-watchdog/hang-watchdog-worker-protocol.ts`
  - 한국어 판은 5MB × 3 회전 로그, `logs/crash.txt`, 5초 넘는 UI 멈춤을 남깁니다.(`src/diag.rs`)
- **밖 링크 열기**
  - Orca 는 http(s) 가 아닌 링크를 묻지 않고 버립니다.
  - Orca 소스: `src/main/ipc/shell/shell.ts`
  - 한국어 판은 웹 · 메일 밖 링크와 실행 파일을 열기 전에 묻습니다.(`src/links.rs`)
- **코어 재연결 간격**
  - Orca 는 SSH 재연결을 1초에서 30초까지 늘립니다.
  - Orca 소스: `src/main/ssh/connection/ssh-connection-timing.ts`
  - 한국어 판은 코어 재연결을 1초에서 30초까지 늘리고, 세 번 실패하면 알립니다.(`src/window.rs`)
- **mod 권한**
  - Orca 는 플러그인이 15가지 권한 가운데 쓸 것을 밝히고, 동의를 지문으로 묶습니다.
  - Orca 소스: `src/shared/plugins/capabilities/plugin-capabilities.ts`
  - 한국어 판은 직접 넣은 mod 의 `mod.json` `permissions`(exec · network · files · clipboard)만 씁니다.(`src/mods.rs`)

<br>
<br>

## 6. 자동화 · 연동 · 설정

- **예약 자동화**
  - Orca 는 RRULE 일정을 쓰고, 다시 켠 뒤 놓친 실행 하나를 정해 둔 시간 안이면 따라잡습니다.
  - Orca 소스: `src/main/automations/dispatch/automation-restart-catch-up.ts`
  - 한국어 판은 매일 · 평일 · 매주 · N시간 일정이고, 놓친 실행은 12시간 안이면 따라잡습니다.(`defaults/mods/automations/`)
- **PR · CI**
  - Orca 는 GitHub PR 을 만들고 보며, "Fix checks" 단추가 실패한 CI 를 고칠 에이전트를 띄웁니다.
  - Orca 소스: `src/renderer/src/components/github-item-dialog/inspect-pull-request/checks-tab-actions.ts`
  - 한국어 판은 `gh` · `glab` 으로 PR · MR 과 CI 상태를 보고, 실패 로그를 대화 탭에 넘깁니다.(`defaults/mods/changes/review.js`)
- **worktree 시작 기준 · `.worktreeinclude` · 설정 스크립트**
  - Orca 는 `.worktreeinclude` 에 적은 무시 파일을 복사하고(패턴 없음 · 1000개 · 256KB), 설정 훅은 스크립트 지문을 믿을 때만 돕니다.
  - Orca 소스: `src/main/git/worktrees/content-paths/worktree-include-file.ts`
  - 한국어 판은 `.worktreeinclude` 패턴에 맞는 파일을 복사하고, `.herdr/worktree-setup.sh` 는 한 번 돌린 내용과 같을 때만 미리 고릅니다.(`defaults/mods/worktree/main.js`)
- **단축키 화면 · 설정 검색**
  - Orca 소스: `src/renderer/src/components/settings/shortcuts/ShortcutsPane.tsx`
  - 한국어 판은 녹화 · 겹침 확인 · 기본값으로 되돌리기와 설정 검색을 둡니다.(`defaults/frame/settings/pages/shortcuts.js`)
- **폰에서 에이전트 보기 · 시키기**
  - Orca 는 폰 앱이 QR 로 짝을 맺고, 같은 네트워크 또는 중계 서버를 거쳐 WebSocket 으로 터미널을 보고 승인에 답합니다.(Curve25519 + XSalsa20-Poly1305, 키 고정)
  - Orca 소스: `src/main/runtime`(모바일 연결) · `src/renderer/src/web`(tweetnacl 웹 화면)
  - 한국어 판은 폰 앱 없이 브라우저로 같은 암호를 쓰고, 같은 와이파이 · 핫스팟만 받습니다.([브라우저로 보기](../phone-ko.md), `src/phone.rs`)
- **업데이트**
  - Orca 는 electron-updater 로 24시간마다 확인합니다.
  - Orca 소스: `src/main/updater/updater-service.ts`
  - 한국어 판은 소스 빌드라 그 소스 폴더의 새 커밋을 확인하고 받아서 다시 빌드합니다.(`src/update.rs`)

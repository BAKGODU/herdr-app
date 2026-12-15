# 대화 탭(Claude · Codex)

| 기능 | 동작 |
|---|---|
| 답 | 마크다운으로 흘러나오며 그려짐 |
| 생각 | 접힌 한 줄, 누르면 펼침 |
| 도구 | 한 줄 제목, 누르면 명령 · 출력 · diff |
| 파일 편집 | 바뀐 줄과 앞뒤 3줄을 펼친 채로 보임 |
| 승인 | 카드의 허용 · 같은 요청 묻지 않기 · 거부 단추 |
| 입력 | Enter 보내기, Shift+Enter 줄 바꿈, Esc 중지 |
| 머리 | 모델 · 권한 모드 · 이전 대화 · 새 대화 |
| 상태 | 탭 이름 앞에 작업 중 `⋯` · 승인 대기 `●` |
| 알림 | 다른 탭 · 앱을 볼 때 승인 요청 · 끝남을 시스템 알림으로 |

<br>

탭 하나가 대화 하나입니다.<br>
그림 붙여 넣기 · @파일 고르기 · diff 받아들이기 단추는 없습니다.<br>
로그인은 터미널에서 합니다(`claude` 의 `/login`, `codex login`).

<br>
<br>

## 여는 법

| 자리 | 항목 | 폴더 |
|---|---|---|
| 새 메뉴(+) | Claude 대화 · Codex 대화 | 지금 창의 폴더 |
| 명령 팔레트 | Claude 대화 · Codex 대화 | 탭이 든 스페이스의 폴더 |

<br>

- **이 컴퓨터의 스페이스에서만 엽니다.**
  - 원격 머신의 스페이스에서는 새 메뉴 항목이 꺼지고, 팔레트로 열면 안내만 보입니다.
- **설치하지 않은 프로그램은 새 메뉴에서 꺼집니다.**
  - 설치 여부는 새 메뉴의 에이전트 목록과 같은 확인(`knownAgents`)을 씁니다.
- **명령으로 열기**
  ```bash
  herdr-app do tab.new '{"mod":"chat","name":"Claude","props":{"agent":"claude","folder":"<폴더>","task":"<첫 질문>"}}'
  ```
  - `agent` 는 `claude` · `codex` 이고, 빼면 `claude` 입니다.
  - `folder` 를 빼면 탭이 든 스페이스의 폴더입니다.
  - `task` 는 준비되는 대로 보낼 첫 질문입니다.
  - 앱을 다시 켜서 되살아난 탭은 `task` 를 다시 보내지 않습니다.
- **탭 이름**
  - 첫 질문을 보내면 `Claude: <질문 앞 24자>` 로 바뀝니다.
  - 이전 대화를 이어가면 그 대화의 제목으로 바뀝니다.
  - 창 머리의 이름도 탭 이름과 같게 바꿉니다.

<br>
<br>

## 권한 모드

머리의 모드 칸에서 고릅니다.<br>
Claude 는 바로 적용되고, Codex 는 다음 질문부터 적용됩니다.

<br>

**Claude**

| 이름 | 값 | 동작 |
|---|---|---|
| 바꾸기 전에 묻기 | `default` | 편집 · 명령마다 승인 |
| 편집 자동 허용 | `acceptEdits` | 파일 편집은 묻지 않음 |
| 계획만 | `plan` | 읽기만 하고 계획을 냄 |
| 묻지 않기 | `bypassPermissions` | 모두 묻지 않음 |

<br>

**Codex**

| 이름 | 샌드박스 | 승인 정책 |
|---|---|---|
| 읽기 전용 | `read-only` | `on-request` |
| 자동(기본) | `workspace-write` | `on-request` |
| 전체 권한 | `danger-full-access` | `never` |

<br>

- **Codex 자동 모드는 작업 폴더 안의 쓰기를 묻지 않습니다.**
  - 폴더 밖 쓰기 · 네트워크처럼 샌드박스를 넘을 때만 묻습니다.

<br>
<br>

## 승인

| 단추 | Claude | Codex |
|---|---|---|
| 허용 | `allow` | `accept` |
| 같은 요청 묻지 않기 | 제안 규칙을 이 세션에만 | `acceptForSession` |
| 편집 허용 | 편집 모드를 이 세션에만 | 없음 |
| 거부 | `deny` | `decline`, 없으면 `cancel` |

<br>

- **Claude 의 두 번째 단추는 제안 종류에 따라 이름이 다릅니다.**
  - 규칙 제안(`addRules`)이면 "이번 대화에서 같은 요청은 묻지 않기" 입니다.
  - Bash 는 그 명령 그대로가 규칙이라, 다른 명령은 다시 묻습니다.
  - 편집 모드 제안(`setMode`)이면 "이번 대화 동안 편집 허용" 입니다.
  - 제안의 저장 위치(`destination`)를 `session` 으로 바꿔 보내, 설정 파일에는 쓰지 않습니다.
- **Codex 는 주는 선택지만 단추로 둡니다.**
  - 명령 승인은 `acceptForSession` · `decline` 을 주지 않아, 허용 · 거부 둘만 보입니다.
  - 거부가 `cancel` 이면 그 턴이 끝나고 "중지했습니다" 가 보입니다.
  - 규칙을 더하는 결정(`acceptWithExecpolicyAmendment`)은 단추로 두지 않습니다.
- **답하지 않은 승인 요청은 턴이 끝나면 "답하지 않음" 으로 닫힙니다.**

<br>
<br>

## 이전 대화

| 항목 | Claude | Codex |
|---|---|---|
| 목록 | 폴더의 기록 파일 최근 30개 | `thread/list` 의 `cwd` 30개 |
| 제목 | 직접 붙인 제목 · 자동 제목 · 마지막 질문 | 이름 · 첫 질문 |
| 이어가기 | `claude --resume <id>` 로 다시 띄움 | `thread/resume` |
| 되살리는 글 | 기록 파일의 마지막 500줄 | 스레드의 모든 턴 |

<br>

- **Claude 기록 파일**
  - 위치는 `~/.claude/projects/<폴더 실제 경로의 영숫자 밖 글자를 - 로 바꾼 이름>/<id>.jsonl` 입니다.
  - 제목은 파일 끝 2MB 의 `custom-title` · `ai-title` · `last-prompt` 줄에서 읽습니다.
  - 30만 자가 넘는 줄(큰 도구 결과)은 되살리지 않습니다.
- **프로그램이 끝난 뒤 보내면 같은 대화를 이어서 띄웁니다.**
  - Claude 는 세션 id 로 `--resume`, Codex 는 스레드 id 로 `thread/resume` 합니다.

<br>
<br>

## 프로그램과 주고받기

앱은 줄 단위 프로세스 API 만 주고, 프로토콜은 mod 의 JS 가 다룹니다.<br>
그래서 CLI 의 형식이 바뀌어도 앱을 다시 빌드하지 않고 mod 만 고칩니다.

<br>

- **Claude 실행**
  ```bash
  claude -p --input-format stream-json --output-format stream-json --verbose \
    --include-partial-messages --permission-prompts host --permission-prompt-tool stdio \
    [--model <값>] [--permission-mode <값>] [--resume <id>]
  ```
  - `--permission-prompt-tool stdio` 가 없으면 승인 요청 없이 바로 거부됩니다.
  - 승인은 `control_request`(`can_use_tool`)로 오고 `control_response` 로 답합니다.
  - 중단 · 모델 · 모드는 `control_request` 의 `interrupt` · `set_model` · `set_permission_mode` 입니다.
  - 쉬는 중에 중단을 보내면 다음 턴이 끊기므로, 응답 중일 때만 보냅니다.
- **Codex 실행**
  ```bash
  codex app-server
  ```
  - 한 줄에 JSON-RPC 한 건이고, `jsonrpc` 필드는 없습니다.
  - `initialize` 다음 `initialized` 알림을 보내고, `thread/start` · `turn/start` 로 묻습니다.
  - 승인은 서버 요청 `item/commandExecution/requestApproval` · `item/fileChange/requestApproval` 입니다.
  - 그 밖의 서버 요청에는 지원하지 않는다는 오류로 답합니다.
- **프로세스 API(`startProcess`)**
  - 프로그램은 자기 프로세스 그룹에서 돕니다.
  - 탭을 닫으면 입력을 닫고, 2초 뒤에도 살아 있으면 하위 프로세스까지 끝냅니다.
  - 앱을 끄면 기다리지 않고 남은 프로세스 그룹에 바로 SIGTERM 을 보냅니다.
  - 오류 출력은 끝 16KiB 만 남기고, 프로그램이 끝나면 대화에 보입니다.

<br>
<br>

## 코드

| 자리 | 하는 일 |
|---|---|
| `src/mods/line_process.rs` | 줄 단위 프로세스 API |
| `src/mods.rs` | API 등록, 시스템 알림 번역 |
| `defaults/herdr.d.ts` · `api/herdr.d.ts` | API 선언 |
| `crates/herdr-shell/src/entities.rs` | 입력 칸의 Enter 로 보내기 옵션 |
| `defaults/mods/chat/main.js` | 대화 화면 |
| `defaults/mods/chat/claude.js` | Claude 어댑터 |
| `defaults/mods/chat/codex.js` | Codex 어댑터 |
| `defaults/mods/chat/common.js` | 줄 단위 diff · 글 다듬기 |
| `defaults/mods/chat/mod.json` | 명령 팔레트 항목 |
| `defaults/mods/new-menu/main.js` | 새 메뉴 항목 |
| `scripts/chat/` | 화면 없이 어댑터를 돌리는 시험 도구 |

<br>

- **Enter 로 보내기(`submit_on_enter`)**
  - `TextareaState.new({ submit_on_enter: true })` 면 Enter 가 줄을 바꾸지 않고 `submit` 을 냅니다.
  - Shift+Enter 는 줄을 바꾸고 `shift: true` 인 `submit` 도 내므로, 받는 쪽에서 버립니다.
- **diff**
  - 지운 줄은 빨강(`ansi1`), 더한 줄은 초록(`ansi2`) 바탕으로 그립니다.
  - 줄 단위 가장 긴 공통 부분열(LCS)로 견주고, 바뀐 줄 앞뒤 3줄만 남깁니다.
  - 건너뛴 자리는 `@@ ⋯` 한 줄로 둡니다.
  - Claude 가 있는 파일을 통째로 쓰면(Write) 쓰기 전 파일을 읽어 견줍니다.
  - Codex 는 받은 diff 를 그대로 그립니다.
  - 400줄이 넘으면 나머지는 줄 수만 보입니다.
- **자기 탭 찾기**
  - mod 에는 창 id 가 넘어오지 않아, 포커스된 `chat` 창으로 자기 탭을 찾습니다.
  - 막 연 탭은 아직 목록에 없을 수 있어 2초 동안 다시 찾고, 그다음에 `task` 를 보냅니다.
- **화면 갱신**
  - 흘러오는 줄마다 그리지 않고 40ms 에 한 번 그립니다.
  - 마지막 300개 항목만 그리고, 앞 항목은 숨긴 수만 보입니다.
  - 도구 출력은 끝 120줄만 보입니다.
  - 맨 아래를 보고 있으면 새 글이 와도 맨 아래에 둡니다.
- **번역**
  - 대화 글 · 명령 · 출력은 `TextView` 로 그려 번역표를 거치지 않습니다.
  - 파일 이름 · 폴더 · diff 줄은 앞에 U+2060 을 붙여(`raw`) 번역표에 걸리지 않게 합니다.
  - 단추 · 안내 글은 `defaults/i18n/ko.json` 에 있습니다.
  - 프로토콜 이름은 `scripts/i18n/ko.ignore.txt` 에서 번역 점검을 뺍니다.

<br>
<br>

## 시험

- **프로세스 API**
  ```bash
  cargo test --locked -p herdr-app --bin herdr-app line_process
  ```
  - 줄 주고받기, 오류 출력의 끝 보관, 입력을 무시하는 프로그램과 하위 프로세스 끝내기, 없는 프로그램을 봅니다.
- **어댑터(실제 대화)**
  ```bash
  cd <레포 폴더>
  node scripts/chat/try.mjs claude basic,approve,deny,session,interrupt,switch,resume,rewrite
  node scripts/chat/try.mjs codex basic,approve,deny,session,interrupt,switch,resume
  ```
  - 임시 폴더에서 짧은 대화를 돌리고 항목 · 승인 · 만든 파일 · 남은 프로세스를 찍습니다.
  - 로그인한 계정의 사용량이 듭니다.
  - Claude 는 비용을 줄이려고 Haiku 로 돌립니다.
  - Codex 의 승인 시험은 읽기 전용 모드로 돌립니다.
  - `rewrite` 는 있는 파일을 Write 로 다시 쓰게 해, 바뀐 줄만 diff 에 남는지 봅니다(Claude 만).
  - 오간 줄은 마지막 줄에 나오는 `talk.log` 에 남습니다.
- **화면 점검**
  ```bash
  ~/.local/bin/herdr-app check defaults/mods/chat
  rm -f defaults/mods/chat/gpui-kit.d.ts defaults/mods/chat/jsconfig.json
  ```

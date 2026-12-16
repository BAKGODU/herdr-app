# 대화 탭(Claude · Codex)

| 기능 | 동작 |
|---|---|
| 답 | 마크다운으로 흘러나오며 그려짐 |
| 생각 | 접힌 한 줄, 누르면 펼침 |
| 도구 | 한 줄 제목, 누르면 명령 · 출력 · diff |
| 파일 편집 | 바뀐 줄과 앞뒤 3줄을 펼친 채로 보임 |
| 승인 | 카드의 허용 · 같은 요청 묻지 않기 · 거부 단추 |
| 질문 | 질문 도구는 선택지 양식으로 답함 |
| 입력 | Enter 보내기(일하는 중에도), Esc 중지, ⌘V 그림 |
| 머리 | 모델 · 권한 모드 |
| 상태 | 창 이름 앞에 작업 중 `⋯` · 승인 대기 `●` |
| 알림 | 다른 탭 · 앱을 볼 때 승인 요청 · 끝남을 시스템 알림으로 |
| 주소 | 머리에 터미널 주소 · 이름(`t7 · claude-1a2b3c`) |
| 다시 붙기 | 앱을 다시 켜면 돌던 대화에 다시 붙음 |
| 목록 | 오른쪽 패널의 `대화` 에서 열기 · 옆에 열기 |

<br>

대화 창 하나가 대화 하나입니다.<br>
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
  - `resume` 은 이어 열 Claude 세션 id · Codex 스레드 id 입니다.
  - `title` 은 `resume` 으로 열 때 붙일 대화 제목입니다.
  - 앱을 다시 켜서 되살아난 탭은 `task` 를 다시 보내지 않습니다.
- **탭 이름**
  - 첫 질문을 보내면 `Claude: <질문 앞 24자>` 로 바뀝니다.
  - 대화 목록에서 이어 열면 그 대화의 제목으로 바뀝니다.
  - 창 머리의 이름도 탭 이름과 같게 바꿉니다.
  - 한 탭에 대화 창이 둘 이상이면 창 이름을 ` | ` 로 이어 탭 이름으로 씁니다.
  - 대화 창 하나가 닫히면 같은 탭에 남은 대화 창 이름으로 탭 이름을 다시 씁니다.
- **탭을 끌어 나란히 봅니다.**
  - 탭 줄의 다른 탭을 끌어 지금 보이는 창 위에 놓으면, 그 창의 가장 가까운 가장자리에 나눠 붙습니다.
  - 붙을 자리는 놓기 전에 강조색 상자로 보입니다.
  - 그 탭의 창은 모두 옮겨 오고, 탭은 목록에서 빠집니다.
  - 창 id · 터미널 주소가 그대로라 대화와 터미널은 다시 띄우지 않고 이어집니다.
  - 붙인 줄의 칸 너비는 같게 맞추고, 탭 이름은 대화 창 이름을 이어 다시 씁니다.
  - 탭 줄 위에 놓으면 지금처럼 탭 순서를 바꿉니다.
  - 고친 곳은 `src/window/pane_drag.rs` 와 `src/model.rs` 의 `merge_tab`, 탭 줄 모드(`sheet-tabs` · `tabs`)의 `tab.drag` 입니다.
- **마지막 탭을 닫아도 스페이스는 남습니다.**
  - 셸 없이 대화 목록 · 대화 탭만 쓸 수 있게, 탭이 0개인 스페이스를 그대로 둡니다.
  - 셸에서 `exit` 로 끝나 탭이 닫힐 때도 같습니다.
  - 스페이스는 사이드바에서 스페이스를 닫을 때만 닫히고, 그때는 확인 창이 뜹니다.
  - 고친 곳은 `src/model.rs` 의 `remove_tab` 과 `src/window.rs` 의 `tab.close` 입니다.
- **새 스페이스 · 폴더 열기는 셸 없이 빈 스페이스로 엽니다.**
  - 사람이 키 · 클릭 · 메뉴로 연 새 스페이스는 탭이 0개입니다.
  - 에이전트(`argv`) · 첫 질문(`task`) · 첫 탭 이름(`tab`)을 주면 지금처럼 첫 탭을 띄웁니다.
  - 스크립트(`herdr-app do space.new`)로 열 때도 지금처럼 첫 탭(셸)을 띄웁니다.
  - 고친 곳은 `src/window.rs` 의 `prepare_launch` · `space.new` 와 `src/model.rs` 의 `add_empty_space` 입니다.

<br>
<br>

## 대화 목록

| 칸 | Claude | Codex |
|---|---|---|
| 묶음 | VS Code Claude 확장의 묶음 | 고정 · Codex 의 묶음 |
| 묶이지 않음 | 묶음에 없는 최근 40개 | 묶음에 없는 최근 60개 |
| 보관됨 | VS Code 에서 보관한 것(접힘) | 보관한 스레드(접힘) |

<br>

오른쪽 패널의 `대화` 단추가 지금 스페이스 폴더의 대화를 위 묶음으로 보입니다.

<br>

- **누르면 그 대화의 탭으로 갑니다.**
  - Herdr 탭에서 열려 있으면 그 창으로 가고, 아니면 새 탭에서 이어 엽니다.
  - 머리의 `+ Claude` · `+ Codex` 는 그 폴더에 새 대화 탭을 엽니다.
- **옆에 열기 · 옆으로 옮기기**
  - 줄에 마우스를 올리면 나오는 `옆에 열기` 는 지금 창 오른쪽에 나눠 엽니다.
  - 그 줄의 창 너비는 VS Code 의 옆에 열기처럼 같게 맞춥니다(`pane.split` 의 `even`).
  - 다른 Herdr 탭에 열린 대화는 `옆으로 옮기기` 가 나오고, 그 창을 지금 창 오른쪽으로 옮깁니다.
  - 옛 창을 닫고 새 창이 같은 중계에 다시 붙어서, 돌던 답 · 승인 요청이 끊기지 않습니다.
  - 옮기는 창은 `shared.json` 의 `chat.moving` 에 10초 동안 표시해, 닫혀도 중계를 끝내지 않습니다.
  - 지금 탭이 없는 빈 스페이스에서는 새 탭으로 엽니다.
- **같은 대화를 두 곳에서 이어 쓰지 않게 합니다.**
  - VS Code · 터미널에서 열린 Claude 세션은 `~/.claude/sessions/<pid>.json` 으로 압니다.
  - 그런 줄에는 `VS Code` · `터미널` 표시가 붙고, 누르면 확인 창을 거쳐 엽니다.
  - Herdr 대화 탭의 중계(`herdr-app chat-host`)가 띄운 claude 는 이 판정에서 뺍니다.
  - Herdr 탭과 VS Code 에 함께 열린 줄은 `탭` · `VS Code` 를 둘 다 강조색으로 표시합니다.
- **줄 앞 표시**
  | 표시 | 뜻 |
  |---|---|
  | `⋯` | 작업 중 |
  | `●` | 승인 대기 |
  | `✓` | 끝남 |
  - Herdr 탭은 중계 터미널의 상태(`hc ls`)를, 다른 곳은 세션 파일의 `status` 를 씁니다.
- **읽기만 합니다.**
  - VS Code 상태는 `~/Library/Application Support/Code/User/globalStorage/state.vscdb` 의 `Anthropic.claude-code` 값입니다.
  - Codex 는 `~/.codex/state_<번호>.sqlite` 의 `threads` · `thread_sections` 입니다.
  - 둘 다 `sqlite3 -readonly` 로 읽고, 묶음 · 보관은 VS Code · Codex 에서 바꿉니다.
- **다시 읽는 때**
  - 패널이 보일 때만 읽고, 상태는 4초, 목록은 30초마다 다시 읽습니다.
  - 스페이스를 바꾸거나 `↻` 를 누르면 바로 다시 읽습니다.
- **Claude · Codex 머리줄 오른쪽에 로그인한 계정과 요금제를 적습니다.**
  - Claude 는 `claude auth status --json` 의 `email` · `subscriptionType` 입니다.
  - Codex 는 `codex app-server` 를 잠깐 띄워 `account/read` 로 묻고, 모델을 부르지 않아 사용량이 들지 않습니다.
  - 패널을 처음 볼 때와 `↻` 를 누를 때만 읽습니다(`defaults/mods/chat/sessions.js` 의 `claudeAccount` · `codexAccount`).
  - 대화 탭은 이 컴퓨터에 설치된 `claude` · `codex` 를 띄우므로, 그 CLI 에 로그인한 계정을 그대로 씁니다.
- **레이아웃**
  - 기본 레이아웃(`defaults/layouts/main.json`)의 `panel-body` 에 `sessions` 칸이 있습니다.
  - 직접 만든 레이아웃은 `panel-body` 에 같은 칸을 넣으면 `대화` 단추가 생깁니다.
  ```json
  {"id": "sessions", "type": "block", "content": {"mod": "chat", "props": {"panel": "sessions", "bare": true}}}
  ```

<br>
<br>

## 다른 에이전트와 주고받기

대화마다 에이전트가 코어 터미널에서 돕니다.<br>
그래서 다른 에이전트가 `hc` 로 이 대화를 부를 수 있습니다.

| 명령 | 동작 |
|---|---|
| `hc send <이름> "<글>"` | 사용자 메시지로 넣고 대화 탭에도 보임 |
| `hc send --wait <이름> "<글>"` | 보낸 턴이 끝날 때까지 기다림 |
| `hc read <이름>` | 질문 · 답 · 도구 한 줄 요약을 읽음 |
| `hc wait <이름>` | 지금 턴이 끝날 때까지 기다림 |
| `hc interrupt <이름>` | 지금 턴을 멈춤 |
| `hc get <이름> --json` | 상태(`working` · `blocked` · `done`)를 봄 |

<br>

- **이름 · 주소는 대화 탭 머리에 있습니다.**
  - 이름은 `claude-<6자>` · `codex-<6자>` 이고, `hc ls` 에도 나옵니다.
  - 스페이스 · 탭에는 따로 보이지 않는 터미널입니다.
- **다른 에이전트가 보낸 글은 보낸 쪽을 위에 적습니다.**
  - `hc send` 가 감싼 `<hc from="t3 lead">…</hc>` 는 "t3 lead에서 보냄" 으로 보입니다.
- **일하는 중에 보낸 글은 그 턴이 끝난 뒤 들어갑니다.**
  - 여러 개면 빈 줄로 이어 한 번에 넣습니다.
- **승인을 기다리는 동안 상태는 `blocked` 입니다.**
  - `hc send` 는 `--force` 없이는 승인 대기 중에 글을 넣지 않습니다.
- **대화 탭의 에이전트도 `hc` 를 씁니다.**
  - 에이전트는 `HC_TERMINAL_ID` 를 받으므로 `hc send` · `hc run` 으로 다른 에이전트에 일을 맡깁니다.
  - 받은 답은 `<hc from=…>` 글로 이 대화에 들어옵니다.

<br>
<br>

## 앱을 끄고 다시 켤 때

| 하는 일 | 중계 · 에이전트 |
|---|---|
| 앱 끄기 · 윈도우 닫기 | 계속 돌고, 대화 탭만 떨어짐 |
| 다시 켜기 | 같은 창이 다시 붙고 지난 글을 다시 그림 |
| 탭 · 창 닫기 | 끝남 |
| 대화 목록의 옆으로 옮기기 | 계속 돌고, 새 창이 넘겨받음 |

<br>

- **창마다 이어 붙일 중계를 기억합니다.**
  - 창 id 에 중계 이름 · 소켓 · 모델 · 모드 · 제목을 붙여 `shared.json` 의 `chat.relays` 에 둡니다.
  - 다시 켤 때 그 중계가 `hc get` 으로 살아 있으면 다시 붙고, 아니면 새로 띄웁니다.
- **다시 붙으면 지난 글을 다시 그립니다.**
  - Claude 는 세션 기록 파일을, Codex 는 `thread/read` 의 턴을 읽습니다.
  - 이어 연 claude 는 첫 질문 전까지 세션 id 를 알리지 않아, 중계가 띄울 때 받은 `--resume` 값을 먼저 둡니다.
  - 중계가 id 를 모르면 `chat.relays` 에 저장해 둔 id 를 씁니다.
  - 답을 기다리던 승인 요청은 중계가 다시 보내 카드로 보입니다.
- **앱을 끄는 중인지는 `quitting()` 으로 가립니다.**
  - 탭을 닫을 때와 앱을 끌 때 모두 `close()` 가 불리므로 이 값으로 끝낼지 정합니다.

<br>
<br>

## 권한 모드

머리의 모드 칸에서 고릅니다.<br>
Claude 는 바로 적용되고, Codex 는 다음 질문부터 적용됩니다.

<br>

**Claude**

| 이름 | 값 | 동작 |
|---|---|---|
| 바꾸기 전에 묻기(Manual) | `default` | 편집 · 명령 대부분을 승인 |
| 편집 자동 허용(Accept edits) | `acceptEdits` | 파일 편집 · 삭제는 묻지 않음 |
| 계획만(Plan) | `plan` | 읽기만 하고 계획을 냄 |
| 자동(Auto) | `auto` | 위험이 낮은 것만 실행 |

<br>

**Codex**

| 이름 | 샌드박스 | 승인 정책 |
|---|---|---|
| 읽기 전용(Read Only) | `read-only` | `on-request` |
| 작업 폴더 편집(Default) | `workspace-write` | `on-request` |
| 전체 권한(Full Access) | `danger-full-access` | `never` |

<br>

- **괄호 안은 원래 이름입니다.**
  - Claude 는 VS Code 확장의 모드 메뉴, Codex 는 codex 의 권한 메뉴 이름을 씁니다.
  - 메뉴에서는 이름 아래에 그 모드의 설명이 나옵니다.
- **Claude 의 묻지 않기(bypassPermissions)는 넣지 않습니다.**
  - `--dangerously-skip-permissions` 로 띄운 세션에서만 이 모드로 바꿀 수 있습니다.
- **Codex 작업 폴더 편집(Default) 모드는 작업 폴더 안의 쓰기를 묻지 않습니다.**
  - 폴더 밖 쓰기 · 네트워크처럼 샌드박스를 넘을 때만 묻습니다.
- **모델 메뉴의 기본값은 기본 모델(Default)입니다.**
  - 그 밖의 모델은 Opus · Sonnet 처럼 원래 이름 그대로 씁니다.

<br>
<br>

## 보내기

| 상황 | Claude | Codex |
|---|---|---|
| 쉬는 중 | 새 턴 | `turn/start` |
| 일하는 중, 도구 사이 | 그 턴에 넣음 | `turn/steer` 로 그 턴에 넣음 |
| 일하는 중, 글만 씀 | 그 턴이 끝난 뒤 새 턴 | `turn/steer` 로 그 턴에 넣음 |
| 그림 | `image` 블록(base64) | `localImage`(파일 경로) |

<br>

- **일하는 중에도 보낼 수 있습니다.**
  - 보낸 글은 바로 대화에 보이고, 입력창 아래에 `중지` · `보내기` 가 함께 있습니다.
  - Claude 가 새 턴을 열면(`system init`) 대화 탭과 중계(`src/chat_host.rs`)가 다시 작업 중으로 바뀝니다.
  - Codex 의 `turn/steer` 가 실패하면(그사이 턴이 끝남) `turn/start` 로 다시 보냅니다.
- **스크린샷은 입력창에 ⌘V 로 붙입니다.**
  - 글이 아닌 붙여 넣기(`paste_other`)에서 클립보드 그림을 읽어 입력창 위에 작게 보이고, `×` 로 뺍니다.
  - 복사한 그림 파일(png · jpg · gif · webp)은 5개까지 붙습니다.
  - 긴 변이 2000px 를 넘는 PNG 는 줄인 사본을 보냅니다.
  - mod API `clipboardImages()`(`src/mods.rs`, `src/terminal.rs` 의 `clipboard_images`)가 그림을 임시 파일로 두고 base64 와 함께 줍니다.
  - 지난 대화를 다시 열 때는 30만 글자가 넘는 줄을 읽지 않아, 큰 그림을 붙인 글은 보이지 않습니다.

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
- **Claude 의 질문 도구(AskUserQuestion)는 승인 단추 대신 질문 양식으로 보입니다.**
  - 선택(choice) · 글(text) · 숫자(number) 질문을 그리고, 선택 질문에는 직접 입력(Other)이 붙습니다.
  - 선택지 아래에 설명을 적고, 고른 선택지에 미리보기(preview)가 있으면 그 아래에 보입니다.
  - `답 보내기` 는 `allow` 의 `updatedInput.answers`(질문 글 → 고른 이름)로 답합니다.
  - 여러 개 고르기(`multiSelect`)의 답은 쉼표로 잇습니다.
  - `건너뛰기` 는 `deny` 로 답합니다.
  - 답한 뒤에는 질문마다 고른 답을 한 줄씩 남깁니다.

<br>
<br>

## 이어 열기

지난 대화는 오른쪽 패널의 대화 목록에서 열고, 새 대화는 그 머리의 `+ Claude` · `+ Codex` 로 엽니다.

| 항목 | Claude | Codex |
|---|---|---|
| 이어가기 | `claude --resume <id>` 로 다시 띄움 | `thread/resume` |
| 되살리는 글 | 기록 파일의 마지막 500줄 | 스레드의 모든 턴 |

<br>

- **Claude 기록 파일**
  - 위치는 `~/.claude/projects/<폴더 실제 경로의 영숫자 밖 글자를 - 로 바꾼 이름>/<id>.jsonl` 입니다.
  - 제목은 파일 끝 2MB 의 `custom-title` · `ai-title` · `last-prompt` 줄에서 읽습니다.
  - 30만 자가 넘는 줄(큰 도구 결과)은 되살리지 않습니다.
  - 어댑터의 `history()`(폴더의 최근 30개)는 시험 도구의 `resume` 시나리오가 씁니다.
- **프로그램이 끝난 뒤 보내면 같은 대화를 이어서 띄웁니다.**
  - 새 중계를 띄우고, Claude 는 세션 id 로 `--resume`, Codex 는 스레드 id 로 `thread/resume` 합니다.

<br>
<br>

## 프로그램과 주고받기

대화 탭은 중계(`herdr-app chat-host`)의 소켓으로 에이전트와 같은 줄을 주고받습니다.<br>
프로토콜은 mod 의 JS 가 다루고, 중계는 상태 · 화면 · 터미널 입력에 필요한 만큼만 읽습니다.

<br>

- **중계 띄우기**
  ```bash
  hc run --bg --json --rm --no-parent --name claude-1a2b3c --cwd <폴더> --label herdr.chat=claude -- \
    /usr/bin/env PATH=<앱의 PATH> <앱 실행 파일> chat-host --kind claude \
    --sock ~/.config/herdr-app/data/chat/claude-1a2b3c.sock -- claude -p …
  ```
  - `defaults/mods/chat/relay.js` 가 띄우고, 소켓은 `connectProcess` 로 붙습니다.
  - 앱의 PATH 를 넘겨 코어가 아닌 앱이 찾는 `claude` · `codex` 를 씁니다.
  - 소켓 경로가 100바이트를 넘으면 `/tmp/herdr-chat-<이름>.sock` 을 씁니다.
  - 중계를 못 띄우면 예전처럼 `startProcess` 로 바로 띄우고, 주소 없이 실행한다고 알립니다.
  - 윈도우에서는 중계가 없어(`chat-host` 는 유닉스 소켓을 씀) 알림 없이 바로 띄웁니다.
- **중계(`src/chat_host.rs`)**
  - 에이전트와는 표준 입출력, 대화 탭과는 소켓으로 한 줄에 JSON 하나씩 넘깁니다.
  - 상태는 OSC 7501(`state=working:app=claude-code`)로 알려 `hc wait` · `hc get` 이 읽습니다.
  - 터미널 화면에는 질문 · 답 · 도구 한 줄 요약을 써서 `hc read` 로 읽힙니다.
  - 터미널 입력은 붙여 넣기(`ESC[200~ … ESC[201~`)를 모아 Enter 에 사용자 메시지로 넣습니다.
  - Esc · Ctrl+C(`hc interrupt`)는 일하는 중일 때만 중지를 보냅니다.
  - 대화 탭에 쓰는 일은 따로 도는 스레드가 맡아, 탭이 읽지 않아도 중계가 멈추지 않습니다.
  - `hc kill` 의 SIGHUP · SIGTERM 은 에이전트에 넘기고, 에이전트가 끝나면 소켓을 지우고 끝납니다.
- **중계 전용 줄**
  | 방향 | 줄 | 뜻 |
  |---|---|---|
  | 중계 → 탭 | `{"herdr_host":{"type":"hello",…}}` | 붙을 때 상태 · 세션 · 주소 |
  | 중계 → 탭 | `{"herdr_host":{"type":"input",…}}` | 터미널로 들어온 글 |
  | 중계 → 탭 | `{"herdr_host":{"type":"interrupt"}}` | 터미널에서 멈춤 |
  | 중계 → 탭 | `{"herdr_host":{"type":"exited",…}}` | 에이전트가 끝남 |
  | 탭 → 중계 | `{"herdr":"defaults","turn":{…}}` | Codex 턴 설정 |
  - `hello` 에는 첫 `initialize` 의 답이 들어 있어, 다시 붙을 때 `initialize` 를 다시 보내지 않습니다.
  - 중계가 에이전트에 보내는 요청 id 는 `relay-<번호>` 이고, 그 답은 탭에 넘기지 않습니다.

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
- **프로세스 API(`startProcess`, 중계를 못 띄울 때)**
  - 프로그램은 자기 프로세스 그룹에서 돕니다.
  - 탭을 닫으면 입력을 닫고, 2초 뒤에도 살아 있으면 하위 프로세스까지 끝냅니다.
  - 앱을 끄면 기다리지 않고 남은 프로세스 그룹에 바로 SIGTERM 을 보냅니다.
  - 오류 출력은 끝 16KiB 만 남기고, 프로그램이 끝나면 대화에 보입니다.

<br>
<br>

## 코드

| 자리 | 하는 일 |
|---|---|
| `src/chat_host.rs` | 중계(`herdr-app chat-host`) |
| `src/mods/line_process.rs` | 줄 단위 프로세스 · 소켓 API |
| `src/mods.rs` | API 등록(`paneId` · `quitting`), 알림 번역 |
| `src/window.rs` | 모드 사본에 창 id 넘기기 |
| `defaults/herdr.d.ts` · `api/herdr.d.ts` | API 선언 |
| `crates/herdr-shell/src/entities.rs` | 입력 칸의 Enter 로 보내기 옵션 |
| `defaults/mods/chat/main.js` | 대화 화면 |
| `defaults/mods/chat/claude.js` | Claude 어댑터 |
| `defaults/mods/chat/codex.js` | Codex 어댑터 |
| `defaults/mods/chat/relay.js` | 중계 띄우기 · 붙기 · 끝내기 · 옮기는 창 표시 |
| `defaults/mods/chat/panel.js` | 오른쪽 패널의 대화 목록 |
| `defaults/mods/chat/sessions.js` | 세션 · 스레드 · 열린 곳 읽기 |
| `defaults/mods/sheet-tabs/main.js` | 오른쪽 패널의 `대화` 단추 |
| `defaults/layouts/main.json` | 기본 레이아웃의 `sessions` 칸 |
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
  - `paneId()` 로 받은 창 id 로 `panes()` 에서 자기 탭을 찾습니다.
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

- **프로세스 · 소켓 API, 중계의 터미널 입력**
  ```bash
  cargo test --locked --package=herdr-app --bin=herdr-app line_process
  cargo test --locked --package=herdr-app --bin=herdr-app chat_host
  ```
  - 줄 주고받기, 오류 출력의 끝 보관, 입력을 무시하는 프로그램과 하위 프로세스 끝내기, 없는 프로그램, 소켓을 봅니다.
  - 중계는 붙여 넣기 · Enter · Esc · 터미널 답 · 지우기 키를 봅니다.
- **어댑터(실제 대화)**
  ```bash
  cd <레포 폴더>
  cargo build --locked -p herdr-app
  HC_SESSION=hct node scripts/chat/try.mjs claude basic,approve,deny,session,interrupt,switch,resume,rewrite
  HC_SESSION=hct node scripts/chat/try.mjs codex basic,approve,deny,session,interrupt,switch,resume
  HC_SESSION=hct node scripts/chat/try.mjs claude relay,queue,stop,reattach,resumeattach,move
  HC_SESSION=hct node scripts/chat/try.mjs claude midturn,picture,question
  ```
  - 중계는 `target/debug/herdr-app` 을, 코어는 `HC_SESSION` 의 것을 씁니다.
  - 쓰고 있는 코어와 섞이지 않게 `HC_SESSION` 을 따로 둡니다.
  - `relay` · `queue` · `stop` · `reattach` 는 `hc send` · 대기열 · `hc interrupt` · 다시 붙기를 봅니다.
  - `resumeattach` 는 이어 연 대화를 질문 없이 다시 붙여도 지난 글이 보이는지 봅니다.
  - `move` 는 옛 창이 붙은 채로 새 창이 먼저 붙어도 중계가 남는지 봅니다(옆으로 옮기기).
  - `midturn` 은 글만 쓰는 턴에 둘째 글을 넣어, 새 턴에서 대화 탭 · 중계가 다시 작업 중이 되는지 봅니다.
  - `picture` 는 8x8 빨간 PNG 를 보내 색을 답하는지 봅니다.
  - `question` 은 질문 도구에 마지막 선택지로 답해, 그 답이 Claude 에 닿는지 봅니다.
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

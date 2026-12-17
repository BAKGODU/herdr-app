# 대화 탭(Claude · Codex · Gemini)

| 기능 | 동작 |
|---|---|
| 답 | 마크다운으로 흘러나오며 그려짐 |
| 작업 중 | 대화 끝에 `작업 중… 1:23`(턴을 시작한 뒤 지난 시간) |
| 턴 끝 | 걸린 시간 · 입력 · 출력 토큰 · 금액(그 턴만) |
| 생각 | 접힌 한 줄, 누르면 펼침 |
| 도구 | 한 줄 제목, 누르면 명령 · 출력 · diff |
| 하위 에이전트 | 에이전트 줄 끝에 그 에이전트가 쓴 모델(`Sonnet 5.5`) |
| 파일 편집 | 바뀐 줄과 앞뒤 3줄을 펼친 채로 보임 |
| 승인 | 카드의 허용 · 같은 요청 묻지 않기 · 거부 단추 |
| 질문 | 질문 도구는 선택지 양식으로 답함 |
| 입력 | Enter 보내기(일하는 중에도), Esc 중지, 그림 · 파일 붙이기 |
| 입력 아래 | 모델 · 추론 수준 · 권한 모드 · 컨텍스트 · 작업 수 · 주소 |
| 상태 | 창 이름 앞에 작업 중 `⋯` · 승인 대기 `●` |
| 알림 | 승인 요청 · 끝남을 앱 안은 토스트, 다른 앱은 시스템 알림으로 |
| 에이전트 | 왼쪽 에이전트 목록 · 탭 · 스페이스에 상태 |
| 주소 | 터미널 주소 · 이름(`t7 · claude-1a2b3c`), 올리면 폴더 |
| 다시 붙기 | 앱을 다시 켜면 돌던 대화에 다시 붙음 |
| 목록 | 왼쪽 메뉴 `대화` 탭에서 열기 · 옆에 열기 · 복제, 계정 바꾸기 |
| 이어 하기 | 대화를 다른 에이전트의 새 탭에서 이어 감 |

<br>

대화 창 하나가 대화 하나입니다.<br>
@파일 고르기 · diff 받아들이기 단추는 없습니다.<br>
로그인 · 계정 바꾸기는 대화 목록 머리줄의 단추로 합니다.

<br>
<br>

## 여는 법

| 자리 | 항목 | 폴더 |
|---|---|---|
| 새 메뉴(+) | Claude · Codex · Gemini 대화 | 지금 창의 폴더 |
| 명령 팔레트 | Claude · Codex · Gemini 대화 | 탭이 든 스페이스의 폴더 |

<br>

- **이 컴퓨터의 스페이스에서만 엽니다.**
  - 원격 머신의 스페이스에서는 새 메뉴 항목이 꺼지고, 팔레트로 열면 안내만 보입니다.
- **설치하지 않은 프로그램은 새 메뉴에 두지 않습니다.**
  - 에이전트 시작 목록과 대화 줄 모두 설치된 것만 보입니다.
  - 설치 여부는 `knownAgents` 로 확인하고, 확인하는 동안에는 대화 줄을 모두 둡니다.
  - gemini 를 설치하지 않은 컴퓨터에는 Gemini 대화 줄이 없고, 팔레트로 열면 Gemini CLI 를 설치하라고 알립니다.
- **명령으로 열기**
  ```bash
  herdr-app do tab.new '{"mod":"chat","name":"Claude","props":{"agent":"claude","folder":"<폴더>","task":"<첫 질문>"}}'
  ```
  - `agent` 는 `claude` · `codex` · `gemini` 이고, 빼면 `claude` 입니다.
  - `folder` 를 빼면 탭이 든 스페이스의 폴더입니다.
  - `task` 는 준비되는 대로 보낼 첫 질문입니다.
  - `resume` 은 이어 열 Claude 세션 id · Codex 스레드 id · Gemini 세션 id 입니다.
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
  - 창을 나눈 줄을 두 번 누르면 양쪽 창을 반씩 나눕니다(`src/window.rs` 의 `even_divider`).
  - 사이드바 · 패널 같은 바깥 틀의 줄은 너비를 px 로 두므로 두 번 눌러도 바꾸지 않습니다.
  - 탭 줄 위에 놓으면 탭 순서를 바꿉니다.
  - 끄는 동안 들어갈 자리를 강조색 세로줄로 보이고, 탭의 왼쪽 반이면 앞, 오른쪽 반이면 뒤에 넣습니다.
  - 탭 뒤 빈자리에 놓으면 맨 끝으로 갑니다.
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

왼쪽 메뉴의 `대화` 탭이 지금 스페이스 폴더의 대화를 위 묶음으로 보입니다.<br>
에이전트마다 머리줄에 계정 · 계정 바꾸기를, 그 바로 아래에 사용량 한도 막대를 둡니다.

<br>

- **누르면 그 대화의 탭으로 갑니다.**
  - Herdr 탭에서 열려 있으면 그 창으로 가고, 아니면 새 탭에서 이어 엽니다.
  - 머리의 `+ Claude` · `+ Codex` 는 그 폴더에 새 대화 탭을 엽니다.
  - 머리의 `⑂` 는 새 git worktree(브랜치)를 만들어 그 스페이스에 Claude · Codex 대화를 엽니다(worktree mod 의 대화 상자).
- **묶음은 Herdr 에서도 만들고 바꿉니다.**
  - VS Code(Claude) · Codex 앱의 묶음은 읽기만 하고, Herdr 에서 만든 묶음과 옮긴 소속을 합쳐 보입니다.
  - 줄 오른쪽 클릭의 `묶음으로 옮기기…` 에서 있는 묶음 · 새 묶음 · 묶음에서 빼기를 고릅니다.
  - Herdr 에서 만든 묶음은 머리를 오른쪽 클릭해 이름 바꾸기 · 지우기를 합니다.
  - 복제 · 갈래 친 대화는 원래 대화의 묶음에 들어갑니다.
  - 저장 위치는 `shared.json` 의 `chat.groups` 이고, VS Code 화면에는 Herdr 에서 옮긴 소속이 보이지 않습니다.
- **계정은 여러 개 둡니다.**
  - 머리줄의 `계정 바꾸기` 메뉴에서 기본 계정 · 추가한 계정 가운데 지금 계정을 고르고, 새로 여는 대화부터 씁니다.
  - `계정 추가…` 는 새 계정 폴더로 브라우저 로그인을 하고, 성공하면 그 계정으로 바꿉니다.
  - 추가한 계정 줄의 `✕` 는 그 계정 폴더(로그인 정보 포함)를 지우고, 지금 계정이었으면 기본 계정으로 돌아갑니다.
  - Claude 계정은 `<앱 폴더>/accounts/claude/<id>` 를 `CLAUDE_CONFIG_DIR` 로 쓰고, 대화 기록 폴더들은 `~/.claude` 의 것을 링크합니다.
  - Codex 는 `~/.codex` 하나를 그대로 쓰고 로그인 파일(`auth.json`)만 바꿔 끼웁니다.
  - Codex 는 상태 DB(SQLite)를 계정끼리 나누면 기록이 어긋나서 이렇게 합니다.
  - `한도에 닿으면 다음 계정으로` 가 켜져 있으면, 한도에 걸린 대화를 다음 계정으로 바꿔 같은 대화로 다시 열고 이어 보냅니다.
  - 이미 떠 있는 다른 Codex(터미널 · hc)는 다시 띄울 때까지 예전 계정 로그인을 씁니다(`defaults/mods/chat/accounts.js`).
- **Gemini 대화는 목록에 나오지 않습니다.**
  - 새 Gemini 대화는 새 메뉴 · 명령 팔레트로 엽니다.
- **줄을 오른쪽 클릭하면 이름 바꾸기 · 대화 열기 · 복제 · 터미널에서 이어 하기 · 묶음으로 옮기기 · 다른 에이전트로 이어 하기 메뉴가 열립니다.**
  - 터미널에서 이어 하기는 같은 기록의 사본을 터미널 CLI 로 엽니다(Claude `--resume <id> --fork-session`, Codex `codex fork <id>`).
  - 대화 열기는 줄을 누를 때와 같이, 열려 있으면 그 탭으로 가고 아니면 새 탭으로 엽니다.
  - 복제는 같은 기록을 가진 새 대화를 새 탭(이름 끝에 `(복제)`)으로 엽니다.
    - Claude 는 `--resume <세션> --fork-session` 으로, Codex 는 `thread/fork` 로 새 세션 · 스레드를 만듭니다.
    - 원래 대화는 그대로 남고, 두 대화는 그 뒤로 따로 이어집니다.
    - Claude 복제의 새 세션 id 는 첫 질문 때 정해지므로, 묻기 전에 앱을 다시 켜면 원래 대화에서 다시 복제합니다.
  - 이름 바꾸기는 그 줄을 입력 칸으로 바꾸고, Enter 로 저장 · Esc 나 다른 곳 누르기로 그만둡니다.
  - Claude 는 기록 파일 끝에 `custom-title` 줄(터미널 claude 의 `/rename` 과 같은 꼴)을 붙이고 세션 폴더의 `custom-title.json` 도 씁니다.
  - VS Code Claude 확장도 기록 끝 → `custom-title.json` 순서로 이름을 읽어, 같은 이름으로 보입니다.
  - Codex 는 `codex app-server` 를 잠깐 띄워 `thread/name/set` 으로 바꿉니다.
  - 그 대화가 Herdr 탭에 열려 있으면 탭 · 창 이름도 따라 바뀝니다(`shared.json` 의 `chat.renamed`).
  - Claude 이름 바꾸기는 `sh` 로 기록 파일에 줄을 붙여, 대화 목록처럼 윈도우에서는 `sh` 가 있어야 합니다.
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
  - 패널을 처음 볼 때, `↻` 를 누를 때, 패널이 보이는 동안 5분마다 읽습니다(`defaults/mods/chat/sessions.js` 의 `claudeAccount` · `codexAccount`).
  - 대화 탭은 이 컴퓨터에 설치된 `claude` · `codex` 를 띄우므로, 그 CLI 에 로그인한 계정을 그대로 씁니다.
- **계정 메뉴의 `다시 로그인` 은 지금 계정을 브라우저 로그인으로 덮어씁니다.**
  - 로그인하지 않았으면 머리줄 단추 이름이 `로그인` 입니다.
  - Claude 는 `claude auth login` 을 띄우고, 그 명령이 브라우저를 엽니다(`claudeLogin`).
  - Codex 는 `codex app-server` 에 `account/login/start` 를 보내 받은 주소를 브라우저로 엽니다(`codexLogin`).
  - 브라우저에서 로그인을 마치면 계정 · 사용량을 다시 읽습니다.
  - 로그아웃하지 않고 새 로그인으로 덮어쓰므로, `취소` 를 누르면 지금 계정이 그대로 남습니다.
  - 이미 열린 대화는 시작할 때의 로그인으로 돌 수 있어, 새 계정은 새 대화부터 확실합니다.
- **머리줄 바로 아래에 Claude · Codex 의 사용량 한도를 막대로 보입니다.**
  - Claude 는 `claude -p` 를 잠깐 띄워 `get_usage` 제어 요청으로 묻습니다(주간 · 모델별 주간, `claudeUsage`).
  - Codex 는 계정을 묻는 앱 서버에 `account/rateLimits/read` 도 묻습니다(5시간 · 주간).
  - 둘 다 모델을 부르지 않아 사용량이 들지 않습니다.
  - 지금 계정의 한도이고, 계정을 바꾸면 다시 읽습니다.
  - 쓴 비율과 초기화 시각을 적고, 80% 부터 노랑, 90% 부터 빨강으로 그립니다.
  - 막대의 80% 자리에 눈금을 그어 넘기 전에 알아보게 합니다.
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

- **이름 · 주소는 입력 아래 줄 오른쪽에 있습니다.**
  - 이름은 `claude-<6자>` · `codex-<6자>` · `gemini-<6자>` 이고, `hc ls` 에도 나옵니다.
  - 스페이스 · 탭에는 따로 보이지 않는 터미널입니다.
- **다른 에이전트가 보낸 글은 보낸 쪽을 위에 적습니다.**
  - `hc send` 가 감싼 `<hc from="t3 lead">…</hc>` 는 "t3 lead에서 보냄" 으로 보입니다.
- **일하는 중에 보낸 글은 그 턴이 끝난 뒤 들어갑니다.**
  - 여러 개면 빈 줄로 이어 한 번에 넣습니다.
- **승인을 기다리는 동안 상태는 `blocked` 입니다.**
  - `hc send` 는 `--force` 없이는 승인 대기 중에 글을 넣지 않습니다.
- **대화 탭이 `hc run` 으로 맡긴 일은 대화에 알립니다.**
  - 하위 터미널(`terminals()` 의 `parent` 가 이 대화의 터미널)이 승인 · 입력을 기다리거나, 일을 마치거나, 끝나면 `↳` 줄을 남깁니다.
  - 줄의 `결과 읽기` 는 `hc read --lines 60` 으로 마지막 출력을 그 아래에 펴고, `열기` 는 엿보기 창으로 엽니다.
  - 대화에 다시 붙을 때 이미 있던 하위 터미널은 알리지 않습니다.
- **대화 탭의 에이전트도 `hc` 를 씁니다.**
  - 에이전트는 `HC_TERMINAL_ID` 를 받으므로 `hc send` · `hc run` 으로 다른 에이전트에 일을 맡깁니다.
  - 받은 답은 `<hc from=…>` 글로 이 대화에 들어옵니다.
  - 대화 탭이 띄운 에이전트는 에이전트 목록에서 그 대화 아래에 묶입니다.
- **에이전트에게 hc 쓰는 법과 다른 모델에 맡기는 기준을 붙여 띄웁니다.**
  - 안내 글은 `defaults/mods/chat/roster.js` 의 `hcGuide()` 가 띄울 때마다 만듭니다.
  - 이 컴퓨터에 설치 · 로그인된 에이전트의 요금제 · 남은 사용량 · 모델 목록(그 CLI 의 설명 · 기본 표시)을 넣습니다.
  - 이 값은 앱이 켜질 때 모델을 부르지 않는 요청으로 모아 `shared("chat.roster")` 에 두고, 10분이 지나면 다시 모읍니다.
  - Gemini 는 로그인 · 모델 목록을 묻는 길이 없어 설치 여부만 넣습니다.
  - Claude 는 `--append-system-prompt`, Codex 는 `thread/start` · `thread/resume` 의 `developerInstructions` 로 넘깁니다.
  - Gemini 는 새 세션의 첫 질문에 내장 자료(`resource`, 주소 `herdr://hc-guide`)로 붙입니다.
  - 첫 질문이 `hc send` 로 들어오면 안내 없이 가고, 대화 탭에서 보내는 다음 질문에 붙습니다.
  - 중계 없이 띄우는 윈도우는 `hc` 를 쓸 수 없어 붙이지 않습니다.
  - Codex 는 샌드박스 안에서 `hc` 가 코어에 붙지 못해, `hc` 명령마다 샌드박스 밖 실행 승인을 받습니다.
    - Codex 는 이 승인에 "이번 대화 동안" 을 주지 않아, `hc` 만으로 된 명령에는 Herdr 가 "이번 대화 동안 hc 허용" 단추를 붙입니다.
    - 그 단추를 고르면 그 대화의 다음 `hc` 명령은 묻지 않고 허용하고, 앱을 다시 켜면 다시 묻습니다.
    - 다른 명령을 이었거나 명령 치환 · 리다이렉트 · 파이프가 든 명령은 매번 묻습니다(`codex.js` 의 `onlyHc`).
  - Claude 를 처음 여는 폴더에 띄우면 "이 폴더를 믿습니까" 확인에서 멈추므로, 안내 글이 띄운 쪽에게 대화 폴더와 같을 때만 믿음을 고르게 합니다.
- **다른 모델에 맡기는 기준**
  | 등급 | 고르는 모델 | 맡길 일 |
  |---|---|---|
  | 무거움 | 그 회사가 가장 뛰어나다고 한 것 | 막힌 원인 진단 · 어려운 설계 판단 |
  | 중간 | 그 회사의 기본 | 안 겹치는 고칠 일 · 위험한 변경 검토 |
  | 가벼움 | 효율적이라고 한 것 | 반복 수정 · 여러 파일 정리 · 화면 견주기 |
  | 제일 가벼움 | 빠르다고 한 것 | 찾기 · 짧은 요약 · 목록 뽑기 |
  - 본 작업(설계 · 고치기 · 시험 · 커밋 · 보고)은 지금 대화가 하고, 위 조각만 나눠 맡깁니다.
  - 모델 고르는 순서는 사용자가 정한 모델, 할 일과 맞는 근거 있는 강점, 같은 등급에서 사용량이 더 남은 회사입니다.
  - 근거 있는 강점은 `defaults/mods/chat/strengths.js` 에 공식 자료(모델 안내 · 가격)와 우리 실측만 출처 · 날짜와 함께 둡니다.
  - 같은 파일에 독립 기관(Artificial Analysis)이 같은 시험으로 잰 수치(지능 · 과제당 비용 · 속도 · 코딩 · 그림 이해)와 그 요약을 둡니다.
  - 회사 발표 벤치마크는 조건이 같지 않아 요약에 따로 적습니다.
  - Gemini 는 모델 목록 · 사용량을 읽을 길이 없어, 설치돼 있으면 표의 Gemini 모델(Carbon · Neon · Argon · Hydrogen · Flash-Lite)을 그대로 안내에 넣습니다.
  - 사용량을 모르므로 Gemini 에는 근거가 분명히 나을 때나 다른 회사가 한도일 때 맡깁니다.
  - 그 표에 없는 모델만 각 CLI 가 알려 준 설명 · 기본 표시로 고릅니다.
  - 맡긴 결과는 에이전트가 `~/.config/herdr-core/delegations.log` 에 한 줄씩 남기고, 안내에 마지막 20줄을 넣어 다음 고르기의 근거로 씁니다.
  - 무거운 모델은 첫 짐작이 틀렸거나 원인이 확실하지 않을 때만 쓰고, 증상만 주고 짐작은 주지 않습니다.
  - 위험한 변경은 vendor 패치 · 저장된 상태를 바꾸는 코드 · 창 · 스레드를 넘나드는 처리 · 보안입니다.
  - 같은 등급이면 주간 사용량이 더 남은 회사에 맡깁니다.
  - 한쪽만 70% 를 넘으면 70% 아래인 회사에, 둘 다 넘으면 그래도 더 남은 회사에 맡깁니다.
  - 한도에 닿은 회사에는 풀릴 때까지 맡기지 않습니다.
  - 같은 회사는 Claude 의 Agent 도구 · Codex 의 `spawn_agent` 에 모델 값을 주고, 다른 회사는 `hc` 로 띄웁니다.
  - 등급이 비슷해 보여도 다른 회사 모델을 같은 모델로 보지 않습니다.
  - 맡길 때는 범위를 좁게 잡고, 읽기 전용이 기본이며, 받은 쪽은 다시 맡기지 않습니다.
  - 시크릿 · 개인 정보는 넘기지 않습니다.
  - 받은 결과는 확인한 뒤 쓰고, 누구에게 무엇을 맡겨 무엇을 받아들였는지 보고합니다.
  - 작은 수정이나 이미 확인한 것은 맡기지 않고, 사용자가 맡기라고 하면 그 말을 따릅니다.
- **역할 템플릿은 Herdr 가 `~/.config/herdr-core/templates/` 에 씁니다.**
  | 이름 | 명령 | 하는 일 |
  |---|---|---|
  | claude-review | `claude --permission-mode plan` | 읽기 전용 검토 |
  | claude-work | `claude --permission-mode acceptEdits` | 범위 안 수정 |
  | codex-review | `codex --no-daemon -s read-only -a never` | 읽기 전용 검토 |
  | codex-work | `codex --no-daemon -s workspace-write -a never` | 범위 안 수정 |
  | gemini-review | `gemini --approval-mode plan` | 읽기 전용 검토 |
  | gemini-work | `gemini --approval-mode auto_edit` | 범위 안 수정 |
  | `<에이전트>-work-wt` | worktree 를 만든 뒤 work 명령 | 나눠 맡긴 수정 |
  - 설치된 에이전트의 템플릿만 씁니다.
  - work-wt 는 레포 옆 `.worktrees/<레포>-<터미널 주소>` 에 브랜치 `herdr/<터미널 주소>` 로 worktree 를 만들고, git 레포가 아니면 그 폴더에서 뜹니다.
  - 안내 글은 여럿에게 나눠 맡기거나 지금 고치는 파일과 겹칠 때 work-wt 를 쓰고, 끝나면 그 브랜치를 확인해 합친 뒤 `git worktree remove` 로 정리하게 합니다.
  - 템플릿은 그 CLI 의 기본 모델로 뜹니다.
  - 다른 모델은 `hc run --bg --name <이름> --cwd <폴더> codex --no-daemon -m <모델> -s read-only -a never "<할 일>"` 처럼 명령을 바로 적습니다.
  - 추론 수준은 Claude `--effort <수준>`, Codex `-c model_reasoning_effort=<수준>` 으로 넘기고, 안내 글의 모델 줄에 모델마다 고를 수 있는 수준 · 기본 수준을 적습니다.
  - `managed: herdr` 줄이 있는 파일만 덮어쓰므로, 그 줄을 지우면 고친 내용이 남습니다.
  - Gemini 의 승인 방식 값은 실제 CLI 로 확인하지 못했습니다.
  - 검토 역할은 `hc send` 로 보고하지 못해, 띄운 쪽이 `hc wait` 뒤 `hc read` 로 읽습니다.
  - 다 쓴 에이전트는 `hc kill <이름>` 으로 끝냅니다.

<br>
<br>

## 다른 에이전트로 이어 하기

한 에이전트의 사용량이 모자랄 때 같은 대화를 다른 에이전트에서 이어 갑니다.<br>
기록을 새 파일로 내보내지 않고, 받는 에이전트가 이전 기록 파일을 직접 읽습니다.

| 여는 곳 | 넘기는 대화 | 새 탭 자리 |
|---|---|---|
| 대화 목록 줄 오른쪽 클릭 | Claude · Codex | 열린 창의 묶음, 없으면 새 탭 |
| 입력 아래 `다른 에이전트로 이어 하기` | Claude · Codex · Gemini | 그 창의 묶음 |

<br>

- **받는 에이전트의 첫 질문에 기록 파일 경로와 뽑기 명령을 넣습니다.**
  - 뽑기 스크립트는 `defaults/mods/chat/history.py` 이고, 앱이 `<앱 폴더>/mods/chat/history.py` 에 풉니다.
  - 받는 쪽은 `python3 "<앱 폴더>/mods/chat/history.py" "<기록 파일>" --tail 40000` 으로 최근 질문 · 답만 읽습니다.
  - 더 앞은 `--skip 40000` 처럼 건너뛸 글자 수를 늘려 읽습니다.
  - 읽은 뒤 한 일과 남은 일을 짧게 정리하고 지시를 기다리라고 적습니다.
- **보내는 쪽은 모델을 부르지 않습니다.**
  - 받는 에이전트가 기록을 읽는 만큼만 받는 쪽 사용량을 씁니다.
  - 받는 쪽 권한 모드에 따라 뽑기 명령을 돌릴 때 승인을 묻습니다.
- **뽑기 스크립트는 질문 · 답과 도구 호출 한 줄만 냅니다.**
  - 도구 출력 · 생각 · `<system-reminder>` 같은 주입 글은 뺍니다.
  - 하위 에이전트 기록(`isSidechain`) · Codex 규약 안내(`# AGENTS.md instructions`)도 뺍니다.
  - 형식은 줄마다 알아봐, 한 스크립트로 세 에이전트의 기록을 읽습니다.
- **기록 파일 찾는 곳**
  | 에이전트 | 기록 파일 |
  |---|---|
  | Claude | `~/.claude/projects/<폴더>/<세션 id>.jsonl` |
  | Codex | 상태 DB 의 `threads.rollout_path` |
  | Gemini | `~/.gemini/tmp/*/chats` 아래 세션 id 가 든 파일 |
  - Codex 는 경로가 비어 있으면 `~/.codex` 아래 `*-<스레드 id>.jsonl` 을 찾습니다.
  - Gemini 기록 위치는 gemini CLI 패키지 코드로 정했고, 실제 gemini 로는 확인하지 않았습니다.
- **메뉴에는 설치된 에이전트만 나옵니다.**
  - 새 메뉴와 같은 `knownAgents()` 결과(`shared.json` 의 `new-menu.agents`)를 씁니다.
- **입력 아래 `다른 에이전트로 이어 하기` 는 질문이 한 번 오간 대화에만 나옵니다.**
  - Gemini 는 질문 전에도 세션 id 가 있어, 빈 대화를 넘기지 않게 합니다.
- **주의사항**
  - 윈도우는 뽑기 명령을 `python` 으로 적고, 기록 파일 찾기에 `sh` 가 있어야 합니다.
  - 받는 에이전트는 이전 대화의 도구 출력을 보지 못해, 필요하면 파일을 다시 읽습니다.

<br>
<br>

## 에이전트 목록

| 자리 | 대화 탭이 보이는 것 |
|---|---|
| 왼쪽 에이전트 목록 | 대화 이름 · 상태, 누르면 그 대화 탭 |
| 탭 · 스페이스 | 작업 중 · 승인 대기 · 끝남 표시 |
| 토스트 · 소리 | 다른 탭을 볼 때 끝남 · 승인 대기 |
| 에이전트 고르기 | `agent.select` · `agent.next` 순서에 들어감 |

<br>

- **하위 에이전트는 그 대화 줄 아래에 들여 씁니다.**
  - 다른 회사 모델이면 그 회사 아이콘을 붙입니다(Claude 아래 GPT Luna 등).
  - 모델 뒤에 추론 수준을 같이 적습니다.
  - 간략히 보기(아이콘 칸)에서는 대화 아이콘에 `+N` 을 붙이고, 툴팁에 하위 에이전트를 적습니다.
- **머리의 접기 단추로 대화마다 한 줄인 간략히 보기로 바꿉니다(`shared.json` 의 `sheet-side.agents-compact`).**

- **상태는 중계가 OSC 7501 로 알린 것입니다.**
  - 앱은 대화 탭이 공유 값 `chat.relays` 에 적은 중계 이름으로 코어의 터미널 주소를 찾습니다(`src/window.rs` 의 `chat_relays`).
  - 창 id 와 주소의 짝은 모델의 `relays` 에 두고 틱마다 다시 채웁니다(`src/model.rs`).
  - 중계 없이 띄운 대화(윈도우)는 목록에 나오지 않습니다.
- **보고 있는 대화 탭은 끝나도 `끝남` 으로 남지 않습니다.**
  - 보이는 대화 탭의 중계를 보는 중으로 셉니다(`visible_addresses`).
- **알림 제목은 탭 제목, 본문은 무슨 일인지입니다.**
  - 대화 탭은 중계 이름 대신 대화 이름을 제목으로 씁니다(예: 제목 `Claude: herdr`, 본문 `작업 완료` · `입력 필요`).
  - 누르면 중계 터미널 대신 대화 탭 창으로 갑니다(`focus_agent`).
- **중계로 도는 대화는 앱의 에이전트 알림 하나로만 알립니다.**
  - 대화 탭이 따로 시스템 알림을 보내면 같은 일이 두 번 오므로 보내지 않습니다.
  - 중계 없이 띄운 대화(Windows)만 대화 탭이 다른 앱을 볼 때 시스템 알림을 띄웁니다.
- **시스템 알림의 제목 · 본문도 번역표를 거칩니다(`src/window.rs` 의 `open_overlay`).**

<br>
<br>

## 앱을 끄고 다시 켤 때

| 하는 일 | 중계 · 에이전트 |
|---|---|
| 앱 끄기 · 윈도우 닫기 | 계속 돌고, 대화 탭만 떨어짐 |
| 다시 켜기 | 같은 창이 다시 붙고 지난 글을 다시 그림 |
| 재부팅 뒤 다시 켜기 | 저장값으로 새 중계를 띄워 같은 세션을 이어감 |
| 탭 · 창 닫기 | 끝남 |
| 대화 목록의 옆으로 옮기기 | 계속 돌고, 새 창이 넘겨받음 |

<br>

- **창마다 이어 붙일 중계를 기억합니다.**
  - 창 id 에 중계 이름 · 소켓 · 세션 · 모델 · 모드 · 추론 수준 · 제목을 붙여 `shared.json` 의 `chat.relays` 에 둡니다.
  - 다시 켤 때 그 중계가 `hc get` 으로 살아 있으면 다시 붙고, 아니면 새로 띄웁니다.
  - 재부팅으로 중계가 사라져도 모델 · 모드 · 추론 수준 · 제목은 저장값으로 되살리고, 저장해 둔 세션을 이어서 띄웁니다.
- **대화마다 마지막으로 고른 모델 · 모드 · 추론 수준을 기억합니다.**
  - 세션 id 별로 `shared.json` 의 `chat.session-prefs` 에 두고, 200개까지 둡니다(`defaults/mods/chat/relay.js`).
  - 대화 목록에서 다시 연 대화는 새 창이라 `chat.relays` 값이 없어, 이 값으로 그 대화의 설정을 되살립니다.
  - 이 값이 없는 대화는 열린 탭(`chat.relays`) · 닫은 탭(`chat.closed`)에 남은 값을 씁니다.
- **다시 붙으면 지난 글을 다시 그립니다.**
  - Claude 는 세션 기록 파일을, Codex 는 `thread/read` 의 턴을, Gemini 는 `session/load` 가 다시 보내는 글을 읽습니다.
  - Gemini 가 다시 보내는 사용자 글에서 붙인 파일 · hc 안내의 내용(`--- Content from referenced` 뒤)은 뺍니다.
  - Gemini 에 일하는 중에 다시 붙으면 지난 글을 읽지 않아, 저장해 둔 모드 · 모델 목록으로 단추를 채웁니다.
  - 이어 연 claude 는 첫 질문 전까지 세션 id 를 알리지 않아, 중계가 띄울 때 받은 `--resume` 값을 먼저 둡니다.
  - 중계가 id 를 모르면 `chat.relays` 에 저장해 둔 id 를 씁니다.
  - 답을 기다리던 승인 요청은 중계가 다시 보내 카드로 보입니다.
- **앱을 끄는 중인지는 `quitting()` 으로 가립니다.**
  - 탭을 닫을 때와 앱을 끌 때 모두 `close()` 가 불리므로 이 값으로 끝낼지 정합니다.
- **쓰던 글과 대기열은 창마다 남습니다.**
  - 입력 칸의 글 · 붙인 파일 · 대기열을 `shared.json` 의 `chat.drafts` 에 창 id 로 두고, 50개까지 둡니다.
  - 다시 열면 되살리고, 되살린 대기열은 멈춘 채로 두어 `이어 보내기` 를 눌러야 보냅니다.
- **앱이 꺼진 사이 끊긴 턴은 알립니다.**
  - 일하는 중인지를 1초마다 저장해 두고, 다시 열었을 때 중계가 없는데 일하던 중이었으면 알림 줄을 남깁니다.
  - 알림 줄의 `이어 하기` 는 멈춘 곳에서 이어 하라는 글을 보냅니다.
- **닫은 대화 탭은 ⌘⇧T 로 다시 엽니다.**
  - 닫을 때 그 대화의 세션 정보를 `chat.closed` 에 남기고, 같은 창 id 로 다시 열면 그 세션을 이어 엽니다.
  - 일하는 대화 탭을 닫으면 먼저 묻습니다.

<br>
<br>

## 권한 모드

입력 아래의 모드 단추에서 고릅니다.<br>
Claude · Gemini 는 바로 적용되고, Codex 는 다음 질문부터 적용됩니다.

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

**Gemini**

| 이름 | 값 | 동작 |
|---|---|---|
| 기본(Default) | `default` | 도구를 쓰기 전에 물음 |
| 편집 자동 허용(Auto Edit) | `autoEdit` | 파일 편집 도구는 묻지 않음 |
| 모두 자동 허용(YOLO) | `yolo` | 모든 도구를 묻지 않음 |
| 계획만(Plan) | `plan` | 읽기만 함 |

<br>

- **새 대화의 기본 모드는 에이전트마다 정합니다.**
  - 모드 메뉴 아래 `새 대화에 이 모드 쓰기` 를 누르면 지금 모드를 `shared.json` 의 `chat.default-mode` 에 둡니다.
  - 기본으로 정한 모드에는 `새 대화 기본값` 표시가 붙습니다.
  - 이어 여는 대화(다시 켬 · ⌘⇧T · 대화 목록)는 그 대화에서 마지막으로 고른 모드를 씁니다.
- **일하는 도중에 모드를 바꾸면 언제부터 적용되는지 알립니다.**
  - Codex 는 다음 메시지부터이고 지금 턴은 시작할 때의 권한을 씁니다.
  - Claude · Gemini 는 다음 도구 사용부터입니다.
- **괄호 안은 원래 이름입니다.**
  - Claude 는 VS Code 확장의 모드 메뉴, Codex 는 codex 의 권한 메뉴 이름을 씁니다.
  - Gemini 는 `session/new` 가 알려 주는 이름을 쓰고, 계획 모드만 Claude 와 같은 이름으로 둡니다.
- **Gemini 의 모드 · 모델 목록은 세션을 열 때 gemini 가 알려 줍니다.**
  - 계획만(Plan)은 gemini 설정에서 계획 기능을 켰을 때만 옵니다.
  - 새 대화는 gemini 의 지금 값(설정의 기본 모드 등)을 그대로 쓰고, 저장해 둔 값이 있을 때만 다시 맞춥니다.
  - 메뉴에서는 이름 아래에 그 모드의 설명이 나옵니다.
- **Claude 의 묻지 않기(bypassPermissions)는 넣지 않습니다.**
  - `--dangerously-skip-permissions` 로 띄운 세션에서만 이 모드로 바꿀 수 있습니다.
- **Codex 작업 폴더 편집(Default) 모드는 작업 폴더 안의 쓰기를 묻지 않습니다.**
  - 폴더 밖 쓰기 · 네트워크처럼 샌드박스를 넘을 때만 묻습니다.
- **모델 메뉴의 기본값은 기본 모델(Default)입니다.**
  - 그 밖의 모델은 Opus · Sonnet 처럼 원래 이름 그대로 씁니다.
- **Claude 의 모델 단추에는 지금 실제로 쓰는 모델을 같이 적습니다.**
  - 기본 모델을 고르면 `기본 모델(Default) · Opus 5.5` 처럼 보이고, 프로젝트 설정의 모델도 반영합니다.
  - 첫 턴 전에는 `get_settings` 의 `applied.model` 을, 턴이 돌면 `system init` 과 답의 `model` 을 씁니다.
- **하위 에이전트 줄 끝에는 그 에이전트가 실제로 쓴 모델을 적습니다.**
  - 하위 에이전트의 모델은 Agent 도구의 `model` 값이나 에이전트 정의를 따라 claude 가 정합니다.
  - claude 는 하위 에이전트 안의 줄을 보내지 않고, Agent 도구 결과의 `tool_use_result.resolvedModel` 에 실제 모델을 싣습니다.
  - 모델 단추는 메인 대화의 모델만 보이고, 하위 에이전트의 모델로 바뀌지 않습니다.
  - 이어 열어 되살린 대화는 기록 파일의 `toolUseResult.resolvedModel` 로 붙입니다.
- **Codex 의 하위 에이전트(multi_agent)도 에이전트 줄로 보입니다.**
  - 메인 스레드의 `subAgentActivity` 항목(started · completed)으로 줄을 만들고, 띄울 때 고른 `model` 을 붙입니다.
  - 하위 에이전트 스레드의 알림도 같은 연결로 오므로, 메인 스레드 것만 그립니다.
  - 하위 에이전트의 마지막 답은 그 에이전트 줄의 결과로 둡니다.
  - 중계(`src/chat_host.rs`)도 메인 스레드의 알림만 상태와 `hc read` 화면에 씁니다.
  - 하위 에이전트를 띄운 턴은 메인 턴 끝(`turn/completed`)이 오지 않은 적이 있습니다.
  - 그래서 메인 스레드가 쉬는 상태(`thread/status/changed` 의 `idle`)가 되면 대화 탭은 1.5초 뒤, 중계는 바로 턴을 끝냅니다.

<br>
<br>

## 보내기

| 상황 | Claude | Codex |
|---|---|---|
| 쉬는 중 | 새 턴 | `turn/start` |
| 일하는 중, 도구 사이 | 그 턴에 넣음 | `turn/steer` 로 그 턴에 넣음 |
| 일하는 중, 글만 씀 | 그 턴이 끝난 뒤 새 턴 | `turn/steer` 로 그 턴에 넣음 |
| 그림 | `image` 블록(base64) | `localImage`(파일 경로) |
| 파일 · 폴더 | 글 앞의 `@경로` | 글 끝의 경로 목록 |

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
  - 미리보기는 임시 파일의 절대 경로로 그립니다(`crates/herdr-shell/src/materialize.rs` 의 `Component::Image`).
- **Finder 에서 복사한 파일 · 폴더도 ⌘V 로 붙입니다.**
  - 그림 파일은 그림으로, 그 밖의 파일 · 폴더는 입력창 위에 이름 칩으로 붙고 `×` 로 뺍니다.
  - 붙여 넣기를 직접 읽는 입력 칸(`paste_other`)만 파일 이름 대신 첨부로 받습니다(`vendor/PATCHES.md` 의 B32).
  - 다른 입력 칸에는 전처럼 파일 이름이 붙습니다.
  - mod API `clipboardFiles()`(`src/terminal.rs` 의 `clipboard_files`)가 경로를 20개까지 줍니다.
- **파일 · 폴더 · 그림을 대화 탭에 끌어다 놓아도 붙습니다.**
  - 대화 탭 전체가 놓기(`on_drop`)를 받고, 붙는 모양은 ⌘V 와 같습니다.
  - mod API `droppedFiles(paths)`(`src/terminal.rs` 의 `dropped_attachments`)가 그림과 그 밖의 파일로 나눕니다.
  - 화면 귀퉁이의 스크린샷 미리보기는 곧 사라지는 임시 파일이라 사본을 붙입니다.
- **Gemini 는 턴 중간에 글을 넣지 못합니다.**
  - 일하는 중에 보낸 글은 그 턴이 끝난 뒤 차례로 새 턴으로 보냅니다.
  - 그림은 `image` 블록(base64), 파일 · 폴더는 `resource_link`(`file://경로`)로 보냅니다.
- **일하는 중에 Enter 로 보낸 글은 대기열에 쌓입니다.**
  - ⌘Enter(윈도우 Ctrl+Enter)는 지금처럼 지금 턴에 보탭니다.
  - 대기열 카드마다 지금 보태기 · 고치기(입력 칸으로 되돌림) · 위로 · 빼기 단추가 있고, 둘 이상이면 모두 합쳐 보내기가 있습니다.
  - 턴이 끝나면 맨 앞 것부터 하나씩 보내고, 턴이 오류로 끝나면 멈춰 `이어 보내기` 를 기다립니다.
- **입력 칸에서 `@` 는 파일 · 폴더, 맨 앞 `/` 는 명령 · 스킬 목록을 엽니다.**
  - 파일은 git 이 추적하는 파일과 무시되지 않은 새 파일이고, git 이 아니면 `find` 로 찾습니다.
  - 명령은 Claude 의 `initialize` 답의 `commands`, Codex 의 `skills/list`(`$스킬` 꼴), Gemini 의 `available_commands_update` 입니다.
  - ↑↓ 로 고르고 Enter · Tab 으로 넣고 Esc 로 닫습니다.
- **입력 칸이 비었을 때 ↑ 는 전에 보낸 질문을, ↓ 는 더 나중 질문을 불러옵니다.**
- **답에 마우스를 올리면 `여기서 갈래 치기` 가 나옵니다.**
  - 그 답까지의 기록으로 새 대화 탭을 엽니다(Claude `--resume-session-at <기록 줄 uuid> --fork-session`, Codex `thread/fork` 의 `lastTurnId`).
- **쉬는 동안 질문에 마우스를 올리면 `여기로 되감기` 가 나옵니다.**
  - 그 질문 바로 앞 답까지의 기록으로 이 탭의 대화를 다시 열고, 질문 글은 입력 칸으로 돌아옵니다.
  - 질문을 보낼 때마다 작업 폴더를 git 으로 찍어 두어(`refs/herdr/checkpoints/...`), `대화와 파일 N개` 를 고르면 그 뒤 바뀐 파일도 되돌립니다.
  - 찍기는 따로 둔 임시 인덱스로 하므로 실제 인덱스 · 브랜치는 건드리지 않습니다(`defaults/mods/chat/checkpoints.js`).
  - Claude · Codex 에서만 됩니다.
- **질문 · 답 위의 `복사` 로 그 글을, 코드가 든 답의 `코드 복사` 로 코드 블록만 복사합니다.**
- **도구 출력은 마지막 줄만 보이고, `전체 보기` 로 5000줄까지 펴고 `출력 복사` 로 복사합니다.**
- **도구 카드의 파일 경로를 누르면 그 파일을 엽니다.**
  - 파일 편집기 mod(`file-editor`)가 있으면 거기서, 없으면 시스템 기본 앱으로 엽니다.
- **⌘F 는 대화 안 찾기입니다.**
  - 맞는 곳 수를 보이고, Enter · ↓ 로 다음, ↑ 로 이전 맞는 곳으로 옮겨 갑니다.
- **긴 대화는 끝부분만 그립니다.**
  - 맨 위의 `앞 항목 더 보기` 는 이미 읽은 앞 항목을 더 그립니다.
  - 기록 파일을 끝부분만 읽은 대화는 `앞 기록 더 불러오기` 로 앞 기록을 더 읽습니다.
- **승인 카드에서 거부할 때 이유를 적으면 그 글이 에이전트에 갑니다.**

<br>
<br>

## 턴 끝 줄

| 항목 | Claude | Codex |
|---|---|---|
| 걸린 시간 | `result` 의 `duration_ms` | `turn/completed` 의 `durationMs` |
| 토큰 | `result` 의 `usage`(그 턴만) | 턴 동안 받은 `tokenUsage.last` 의 합 |
| 금액 | `total_cost_usd` 의 지난 턴과의 차이 | 없음 |

<br>

- **입력 토큰은 새 입력 · 캐시 쓰기 · 캐시 읽기를 더한 값입니다.**
  - 한국어 화면은 만 단위(`3.1만`), 그 밖에는 k 단위(`31k`)로 줄여 씁니다.
- **금액은 API 가격으로 셈한 값이라 구독 로그인에서는 청구되지 않습니다.**
  - `total_cost_usd` 는 claude 프로세스가 시작된 뒤의 누계라, 지난 누계를 창마다 기억해 차이를 씁니다.
  - 앱을 꺼 둔 사이 다른 에이전트가 보낸 턴은 다시 붙은 뒤 첫 턴의 금액에 더해집니다.
  - 실제 한도는 왼쪽 메뉴 `대화` 탭의 에이전트 머리줄 아래에서 봅니다.
- **Gemini 는 `session/prompt` 답의 `usage` 를 씁니다.**
  - 출력 토큰에는 생각에 쓴 토큰(`thoughtTokens`)을 더합니다.
  - 걸린 시간은 대화 탭이 잰 값이고, 금액은 없습니다.
- **끝난 턴은 사용량 통계에 모입니다.**
  - 날짜 · 에이전트 · 모델별로 턴 수 · 입력 · 출력 토큰 · 금액을 `shared.json` 의 `chat.usage-days` 에 더하고 90일까지 둡니다(`defaults/mods/chat/stats.js`).
  - 왼쪽 사용량 칸 머리의 `통계` 나 명령 팔레트의 `대화 사용량 통계` 로 오늘 · 7일 · 30일 합계, 14일 막대, 30일 모델별 표를 봅니다.
  - Codex · Gemini 는 금액을 알리지 않아 `-` 로 둡니다.
- **끝난 턴은 턴 기록에도 한 줄씩 남습니다(`defaults/mods/chat/turnlog.js`).**
  - 앱 폴더의 `data/chat/turns/<UTC 날짜>.jsonl` 에 셸의 `>>` 로 덧붙여, 여러 대화 탭이 동시에 써도 줄이 사라지지 않습니다.
  - 질문 · 답 글은 남기지 않고, 180일이 지난 파일은 지웁니다.
  - 설정 › 모델에서 끌 수 있습니다(`chat.turnlog-off`).
  - 남기는 것은 에이전트 · 정확한 모델 id · 추론 수준, 입력 · 캐시 읽기 · 캐시 쓰기 · 출력 · 추론 토큰, 걸린 시간과 그중 승인 · 질문을 기다린 시간입니다.
  - 모델 · 추론 수준은 턴을 시작할 때 값이고, 에이전트가 실제로 돈 모델을 알리면(Claude 응답 모델 · Codex 모델 바꿈 알림) 그 값입니다.
  - 끝난 상태는 정상(ok) · 멈춤(stopped) · 한도(limit) · 거절(refused) · 오류(error) · 끊김(exited)으로 세 에이전트가 같습니다.
  - 그 턴에 실제로 보낸 글과 그 턴에 생긴 항목으로 성능 축을 정합니다.
    - 고치고 실행까지 하면 에이전트 코딩, 고치기만 하면 코드 작성, 고치지 않고 그림을 다루면 그림 이해, 그 밖은 추론 · 판단입니다.
  - 실패 · 거부한 편집은 세지 않고, 읽기만 하는 셸 명령은 읽기, 파일을 바꾸는 셸 명령은 편집으로 셉니다.
  - 되감기가 되면 그 질문으로 시작한 턴을 무른 것으로 한 줄 남깁니다.
  - 저장에 실패하면 왼쪽 메뉴 모델 탭에 알립니다(`chat.turnlog-error`).
- **맡긴 결과가 품질의 근거입니다.**
  - 에이전트가 `~/.config/herdr-core/delegations.log` 에 `날짜 | 회사/모델/수준 | 축 | 맡긴 일 | 결과 | 이유` 로 남긴 줄에서 날짜 · 모델 · 축 · 결과만 읽습니다.
  - 받아들임 1 · 고쳐 씀 0.5 · 버림 0 으로 셉니다.
  - 맡긴 일 · 이유 글은 읽지 않아 다른 대화 안내로 옮겨 가지 않습니다.
- **축 · 등급마다 다음에 맡길 모델을 고릅니다(쓸수록 바뀜).**
  - 등급(무거움 · 중간 · 가벼움 · 제일 가벼움)은 `strengths.js` 의 표에서 계열로 정하고, 같은 축 · 같은 등급의 모델끼리만 견줍니다.
  - 처음에는 등급마다 모델별 맡긴 결과가 축과 상관없이 10건이 될 때까지, 그 등급에서 가장 적게 맡긴 모델에 돌아가며 맡깁니다(탐색).
    - 축 × 등급 칸마다 채우면 16칸 × 후보 2 × 건수가 필요해 드문 칸은 끝나지 않아, 등급 단위(4등급 × 후보 2 × 10건 = 80건)로 셉니다.
    - 10건이면 모두 받아들였을 때 하한이 72%(5건은 57%)라 받아들임 90% 와 60% 를 가를 수 있습니다.
  - 탐색을 마친 뒤 축 칸마다, 그 칸의 모델이 모두 그 축 결과 5건 이상이면 그 축 기록으로, 아니면 그 등급의 모든 축 기록으로 고릅니다.
  - 그 뒤에는 받아들임 비율(Wilson 하한, 표본이 적으면 낮춰 봄) > 턴 안정성(정상으로 끝나고 되감지 않은 비율) > 턴당 환산 금액(칸의 모든 모델이 알 때만) > 공개 벤치마크 > 걸린 시간 순입니다.
  - 칸의 누적 맡긴 결과(90일 밖 포함) 10건마다 한 번은 2위에 맡깁니다.
  - 최근 30일과 그 전을 같은 추론 수준끼리 견줘 15%p 넘게 달라지면 "최근 달라짐" 으로 보고 최근 것으로 판정하되, 건수는 그대로 셉니다.
  - 새 판이 나오면 같은 계열의 등급 · 공개 수치를 쓰고, 그 판의 맡긴 결과가 5건이 안 되면 이전 판 기록을 비율에만 더해 봅니다.
  - 탐색은 그 판의 맡긴 결과로만 세어, 새 판도 10건이 될 때까지 돌아가며 맡깁니다.
  - 후보는 이 컴퓨터의 CLI 가 알려 준 모델입니다.
  - 같은 계열은 가장 새 판만 후보입니다(Codex 는 gpt-6-sol 같은 옛 판도 알려 줌).
  - Gemini 는 대화 탭에서 세션을 열었거나(`chat.gemini-models`) 받아들이거나 고쳐 쓴 맡긴 결과가 있어야 들어갑니다.
  - 그림 축은 MMMU-Pro · VIALS · MKA 를 같은 척도로 맞춰 합쳐, 한 지표가 없는 모델도 공개 점수를 받습니다.
  - 환산 금액은 `strengths.js` 의 모델별 단가(캐시 읽기 · 쓰기 따로)로 볼 때 계산하고, 토큰을 모르는 턴은 금액도 모름으로 둡니다.
  - 턴이 끝날 때마다 `shared.json` 의 `chat.model-priority-auto` 와 순위 파일 `~/.config/herdr-core/model-ranking.md` 에 씁니다.
  - 순위 파일은 임시 파일에 쓴 뒤 이름을 바꿔, 에이전트가 쓰는 도중의 파일을 읽지 않습니다.
  - 에이전트는 맡기기 직전에 그 파일을 읽습니다.
  - 맡긴 결과 파일 · 설정에서 고른 회사 · 에이전트 목록이 바뀌면 30초 안에, 그 밖에는 한 시간마다 다시 매깁니다.
- **설정 › 모델과 왼쪽 메뉴 모델 탭에서 칸마다 판정 상태를 봅니다.**
  - 상태는 탐색 중 · 이 축 기록으로 고름 · 등급 전체 기록으로 고름 · 2위 확인 · 지정 · 후보 하나입니다.
  - 후보마다 탐색 중이면 맡긴 결과 n/10, 탐색을 마쳤으면 받아들임 비율 · 건수를 보이고, 턴 기록이 있으면 정상 비율도 보입니다.
  - 다음에 맡길 모델은 설정에서는 "다음" 표시, 왼쪽 메뉴에서는 점으로 표시합니다.
  - 진행은 막대로 그립니다.
    - 탐색 중이면 맡긴 결과 열 칸, 탐색을 마쳤으면 받아들임 비율 막대이고, 색은 강조색 하나(찬 칸 · 옅은 바탕)입니다.
  - 설정 › 모델 맨 위에 전체 탐색 진행 막대 · 백분율(채운 맡긴 결과 / 필요한 수), 탐색을 마친 등급 수, 내 기록 건수가 있습니다.
  - 축의 회사를 지정해 탐색하지 않는 칸만 남은 등급은 필요한 수에서 뺍니다.
  - 왼쪽 메뉴 모델 탭은 맨 위 전체 진행, 축(행) × 등급(열) 칸 지도(칸마다 다음 모델의 짧은 이름 · 진행 막대), 고른 축의 후보별 진행 순입니다.
  - 칸 지도의 행을 누르면 그 축을 아래에 펼칩니다.
- **설정 › 모델에서 축마다 먼저 쓸 회사를 고릅니다.**
  - 고른 회사는 그 축의 모든 등급에서 먼저 쓰고 탐색하지 않습니다(`chat.model-priority`).
  - 30초 안에 순위 파일에 반영됩니다.
- **파일을 바꾼 턴은 바뀐 파일 수와 더하고 뺀 줄 수를 붙입니다.**
  - 그 턴의 쓰기 · 고치기 도구 항목의 diff 로 셉니다(`turnChanges`).
  - 끝의 `검토` 를 누르면 그 폴더의 변경 사항 검토 탭을 엽니다.
  - 검토 탭에서 diff 줄을 눌러 메모를 달고, 모은 메모를 대화 · 에이전트에 보내거나 새 대화로 맡깁니다(`defaults/mods/changes/main.js`).
- **한도에 걸리면 풀린 뒤 이어서 보냅니다.**
  - Claude 는 `rate_limit_event` 의 `status: "rejected"` · `resetsAt`, Codex 는 오류 글의 `try again at` 시각으로 압니다.
  - 풀리는 시각 1분 뒤에 멈춘 곳에서 이어 하라는 글(`main.js` 의 `CONTINUE_TEXT`)을 보냅니다.
  - 기다리는 동안 입력 아래에 `<시각>에 이어 하기` 칩을 두고, 누르면 취소합니다.
  - 다른 계정이 있고 자동 전환이 켜져 있으면 기다리지 않고 다음 계정으로 바꿔 이어 보냅니다.
  - 풀리는 시각을 모르면 알림만 남깁니다(`limitResetFromText` · `looksLimited`, `defaults/mods/chat/common.js`).

<br>
<br>

## 입력 아래 상태

| 항목 | Claude | Codex |
|---|---|---|
| 모델 · 권한 모드 | `set_model` · `set_permission_mode` | 다음 `turn/start` |
| 컨텍스트 | 턴이 끝날 때 `get_context_usage` | `thread/tokenUsage/updated` |
| 작업 | `task_started` · `task_updated` 등 | 없음 |
| 추론 수준 | `get_settings` 의 `applied.effort` | `reasoningEffort` |

<br>

- **에이전트가 세운 계획은 입력 칸 위에 고정해 둡니다.**
  - Claude 의 TodoWrite, Codex 의 `turn/plan/updated`, Gemini 의 `plan` 을 받아 단계마다 ☐ · ◐ · ☑ 로 그립니다.
  - 머리를 누르면 접고, 모든 단계가 끝나면 숨깁니다.
- **작업이 있으면 입력 칸 위에 작업 목록이 펼쳐집니다.**
  - 작업 수 칩을 누르면 접고, 다시 누르면 폅니다.
  - 작업이 모두 끝나면 접은 것을 잊어, 다음 작업은 다시 펼쳐 보입니다.
  - 종류(명령 · 에이전트) · 설명 · 걸린 시간 · `중지` 단추를 둡니다.
  - `중지` 는 Claude 에 `stop_task` 제어 요청을 보냅니다.
  - 턴 안에서 돈 작업은 턴이 끝나면 지웁니다.
  - 백그라운드 작업은 `background_tasks_changed` 의 목록에서 빠질 때 지웁니다.
- **돌고 있는 하위 에이전트는 왼쪽 에이전트 목록의 그 대화 줄 아래에도 나옵니다.**
  - Claude 의 Agent 도구 · Codex 의 `spawn_agent` 가 띄운 것이고, 설명과 모델(고른 모델, 끝나면 실제 모델)을 보입니다.
  - 백그라운드로 띄운 Claude 하위 에이전트는 작업 목록(`local_agent`)으로 찾습니다.
  - 대화 탭이 공유 값 `chat.subagents` 에 대화 터미널 주소별로 두고, `defaults/mods/sheet-side/agents.js` 가 그립니다.
  - 줄을 누르면 그 대화 창으로 가서 그 하위 에이전트의 기록을 펼칩니다(`chat.show-subagent`).
- **하위 에이전트 도구 항목의 `기록` 을 누르면 그 하위 에이전트가 한 일을 단계마다 보입니다.**
  - Claude 는 `<기록 폴더>/subagents/` 의 기록 파일, Codex 는 하위 스레드의 `thread/read` 를 읽습니다.
  - 일하는 동안에는 1초 반복에서 다시 읽습니다.
- **대화 탭에 따로 머리줄을 두지 않고 입력 아래 두 줄에 모읍니다.**
  - 윗줄은 모델 · 추론 수준 · 모드 · `다른 에이전트로 이어 하기` 단추입니다.
  - 단추를 누르면 그 메뉴가 입력 칸 바로 위에 열리고, 다시 누르거나 Esc 로 닫습니다.
  - 아랫줄은 컨텍스트 · 작업 수 · 안내 글과 오른쪽의 주소 · 중지 · 보내기입니다.
  - 대화 이름은 그 대화의 탭 이름으로 보입니다.
- **추론 수준은 입력 아래 `추론 수준` 단추나 모델 메뉴 맨 위에서 바꿉니다.**
  - 단추는 지금 모델이 고를 수 있는 수준만 둡니다(Claude `supportedEffortLevels`, Codex `supportedReasoningEfforts`).
  - Claude 는 `apply_flag_settings` 의 `effortLevel` 로 이 대화에만 바꾸고, 설정 파일은 그대로 둡니다.
  - Codex 는 다음 `turn/start` 의 `effort` 로 보내고, 그 턴부터 이어집니다.
  - 고른 수준은 모델 · 모드처럼 창마다 기억해, 다시 띄울 때 Claude 는 `--effort` 로 넘깁니다.
  - Claude 는 모델마다 기본 수준이 달라, 모델을 바꾸면 지금 쓰는 수준을 다시 읽습니다.
- **Claude 의 지금 추론 수준은 `get_settings` 로 읽습니다.**
  - 읽지 못하면 `~/.claude/settings.json`, `<폴더>/.claude/settings.json`, `settings.local.json` 순서로 뒤의 값을 씁니다.
- **컨텍스트는 75% 부터 노랑, 90% 부터 빨강으로 그립니다.**
- **Gemini 는 모델 · 모드 단추만 둡니다.**
  - 추론 수준 · 컨텍스트 · 작업은 ACP 에 없습니다.
  - 모델은 `session/set_model`, 모드는 `session/set_mode` 로 바로 바꿉니다.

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
- **Gemini 는 `session/request_permission` 의 선택지 종류로 단추를 고릅니다.**
  - `allow_once` 는 허용, `allow_always` 는 이번 대화 동안 허용, `reject_once`(없으면 `reject_always`)는 거부입니다.
  - 고른 단추의 `optionId` 로 답합니다.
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

지난 대화는 왼쪽 메뉴 `대화` 탭의 대화 목록에서 열고, 새 대화는 그 머리의 `+ Claude` · `+ Codex` 로 엽니다.

| 항목 | Claude | Codex |
|---|---|---|
| 이어가기 | `claude --resume <id>` 로 다시 띄움 | `thread/resume` |
| 되살리는 글 | 기록 파일 끝 64MB 의 마지막 500줄 | 스레드의 모든 턴 |

<br>

- **Claude 기록 파일**
  - 위치는 `~/.claude/projects/<폴더 실제 경로의 영숫자 밖 글자를 - 로 바꾼 이름>/<id>.jsonl` 입니다.
  - 제목은 파일 끝 2MB 의 `custom-title` · `ai-title` · `last-prompt` 줄에서 읽습니다.
  - 30만 자가 넘는 줄(큰 도구 결과)은 되살리지 않습니다.
  - 어댑터의 `history()`(폴더의 최근 30개)는 시험 도구의 `resume` 시나리오가 씁니다.
- **프로그램이 끝난 뒤 보내면 같은 대화를 이어서 띄웁니다.**
  - 새 중계를 띄우고, Claude 는 세션 id 로 `--resume`, Codex 는 스레드 id 로 `thread/resume`, Gemini 는 세션 id 로 `session/load` 합니다.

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
  - 앱의 PATH 를 넘겨 코어가 아닌 앱이 찾는 `claude` · `codex` · `gemini` 를 씁니다.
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
  | 중계 → 탭 | `{"herdr_host":{"type":"prompt_done",…}}` | 넣은 Gemini 턴의 끝 |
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
- **Gemini 실행**
  ```bash
  gemini --acp
  ```
  - ACP(Agent Client Protocol, 에디터와 에이전트가 주고받는 규약)로, 한 줄에 JSON-RPC 2.0 한 건이고 `jsonrpc` 필드가 있습니다.
  - `initialize` 다음 `session/new`(이어 열 때 `session/load`)로 세션을 열고 `session/prompt` 로 묻습니다.
  - 진행은 `session/update` 알림이고, 턴의 끝은 `session/prompt` 의 답(`stopReason` · `usage`)입니다.
  - 승인은 에이전트 요청 `session/request_permission` 이고, 파일 · 터미널 요청에는 지원하지 않는다는 오류로 답합니다.
  - 중지는 `session/cancel` 알림입니다.
  - 로그인하지 않은 gemini 는 세션을 만들지 못해, 터미널에서 gemini 를 한 번 실행해 로그인하라고 알립니다.
  - `hc send` 로 넣은 질문의 답(`relay-<번호>`)은 중계가 `prompt_done` 으로 바꿔 탭에 넘깁니다.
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
| `src/mods.rs` | API 등록(`clipboardFiles` · `droppedFiles` 등), 알림 번역 |
| `src/window.rs` | 창 id 넘기기, 대화 탭을 에이전트 목록 · 알림에 넣기 |
| `src/model.rs` | 대화 탭과 중계 주소의 짝, 탭 · 스페이스 상태 |
| `defaults/herdr.d.ts` · `api/herdr.d.ts` | API 선언 |
| `crates/herdr-shell/src/entities.rs` | Enter 로 보내기, 파일 붙여 넣기 |
| `crates/herdr-shell/src/materialize.rs` | 그림 요소의 절대 경로 읽기 |
| `vendor/gpui-kit/crates/base` | 복사한 파일 넘기기(B32) |
| `defaults/mods/chat/main.js` | 대화 화면 |
| `defaults/mods/chat/claude.js` | Claude 어댑터 |
| `defaults/mods/chat/codex.js` | Codex 어댑터 |
| `defaults/mods/chat/gemini.js` | Gemini 어댑터(ACP) |
| `defaults/mods/chat/relay.js` | 중계 띄우기 · 붙기 · 끝내기 · 옮기는 창 표시 |
| `defaults/mods/chat/panel.js` | 대화 목록 · 사용량 · 계정 메뉴 · 묶음 |
| `defaults/mods/chat/accounts.js` | 계정 여러 개 · 바꾸기 |
| `defaults/mods/chat/checkpoints.js` | 되감기용 작업 폴더 체크포인트 |
| `defaults/mods/changes/main.js` | 변경 사항 검토 · diff 줄 메모 |
| `defaults/mods/chat/sessions.js` | 세션 · 스레드 · 열린 곳 읽기, 이어 하기 |
| `defaults/mods/chat/history.py` | 이어 하기의 기록 뽑기 |
| `defaults/mods/sheet-side/main.js` | 왼쪽 메뉴의 탭 줄 · 활동 · 잠자기 막기 |
| `defaults/mods/sheet-side/agents.js` | 에이전트 목록 · 하위 에이전트 줄 |
| `defaults/mods/sheet-tabs/main.js` | 패널이 왼쪽에 있으면 오른쪽 단추를 뺌 |
| `defaults/layouts/main.json` | 기본 레이아웃의 왼쪽 탭 칸 |
| `defaults/mods/chat/common.js` | 줄 단위 diff · 글 다듬기 |
| `defaults/mods/chat/mod.json` | 명령 팔레트 항목 |
| `defaults/mods/new-menu/main.js` | 새 메뉴 항목 |
| `scripts/chat/` | 화면 없이 어댑터를 돌리는 시험 도구 |
| `scripts/chat/fake-gemini.mjs` | 계정 없이 시험하는 가짜 `gemini --acp` |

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
  - Gemini 는 받은 `oldText` · `newText` 를 견줘 그립니다.
  - 400줄이 넘으면 나머지는 줄 수만 보입니다.
- **자기 탭 찾기**
  - `paneId()` 로 받은 창 id 로 `panes()` 에서 자기 탭을 찾습니다.
  - 막 연 탭은 아직 목록에 없을 수 있어 2초 동안 다시 찾고, 그다음에 `task` 를 보냅니다.
- **화면 갱신**
  - 흘러오는 줄마다 그리지 않고 40ms 에 한 번 그립니다.
  - 마지막 300개 항목만 그리고, 앞 항목은 숨긴 수만 보입니다.
  - 도구 출력은 끝 120줄만 보입니다.
  - 모델 · 모드 메뉴와 작업 목록은 항목 수만큼의 높이로 그립니다.
  - 일하는 동안 1초마다 다시 그려 `작업 중…` 옆의 지난 시간을 늘립니다.
- **맨 아래 따라가기**
  - 맨 아래를 보고 있으면 새 글이 와도 맨 아래에 둡니다.
  - 대화 줄 전체를 한 상자에 담고, 상자 높이가 바뀔 때마다(`on_size_change`) 맨 아래에 다시 맞춥니다.
  - 마크다운 · 표는 그린 뒤에 해석되어 높이가 늘고, 무거운 대화는 몇 초씩 걸리기 때문입니다.
  - 따라가기는 휠을 굴리거나 끌어 위로 올렸을 때만 끄고, 다시 맨 아래로 오면 켭니다.
  - 다른 탭을 보는 동안 그린 화면은 위치 · 크기가 맞지 않아 따라가기를 바꾸지 않습니다.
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
  HC_SESSION=hct node scripts/chat/try.mjs claude midturn,picture,question,attach,tasks
  ```
  - 중계는 `target/debug/herdr-app` 을, 코어는 `HC_SESSION` 의 것을 씁니다.
  - 쓰고 있는 코어와 섞이지 않게 `HC_SESSION` 을 따로 둡니다.
  - `relay` · `queue` · `stop` · `reattach` 는 `hc send` · 대기열 · `hc interrupt` · 다시 붙기를 봅니다.
  - `resumeattach` 는 이어 연 대화를 질문 없이 다시 붙여도 지난 글이 보이는지 봅니다.
  - `move` 는 옛 창이 붙은 채로 새 창이 먼저 붙어도 중계가 남는지 봅니다(옆으로 옮기기).
  - `midturn` 은 글만 쓰는 턴에 둘째 글을 넣어, 새 턴에서 대화 탭 · 중계가 다시 작업 중이 되는지 봅니다.
  - `picture` 는 8x8 빨간 PNG 를 보내 색을 답하는지 봅니다.
  - `question` 은 질문 도구에 마지막 선택지로 답해, 그 답이 Claude 에 닿는지 봅니다.
  - `attach` 는 빈칸이 든 이름의 파일을 `@"경로"` 로 붙여, 파일 안의 낱말을 답하는지 봅니다.
  - `tasks` 는 백그라운드 명령이 작업으로 잡히고 끝나면 빠지는지, 추론 수준 · 컨텍스트 값이 오는지 봅니다.
  - `subagent` 는 하위 에이전트를 하나 띄워, 에이전트 줄에 모델이 붙고 메인 턴이 한 번만 끝나는지 봅니다(claude · codex).
  - 임시 폴더에서 짧은 대화를 돌리고 항목 · 승인 · 만든 파일 · 남은 프로세스를 찍습니다.
  - 로그인한 계정의 사용량이 듭니다.
  - Claude 는 비용을 줄이려고 Haiku 로 돌립니다.
  - Codex 의 승인 시험은 읽기 전용 모드로 돌립니다.
  - `rewrite` 는 있는 파일을 Write 로 다시 쓰게 해, 바뀐 줄만 diff 에 남는지 봅니다(Claude 만).
  - 오간 줄은 마지막 줄에 나오는 `talk.log` 에 남습니다.
- **Gemini 어댑터(계정 없이)**
  ```bash
  mkdir -p /tmp/fake-bin
  printf '#!/bin/sh\nexec node %s/scripts/chat/fake-gemini.mjs "$@"\n' "$PWD" > /tmp/fake-bin/gemini && chmod +x /tmp/fake-bin/gemini
  HC_SESSION=hct PATH=/tmp/fake-bin:$PATH node scripts/chat/try.mjs gemini basic,approve,deny,session,interrupt,switch,relay,queue,stop,reattach,resumeattach,picture,attach
  ```
  - `scripts/chat/fake-gemini.mjs` 는 ACP 로 답하는 가짜 gemini 라 계정 · 네트워크 · 사용량이 들지 않습니다.
  - 턴마다 생각 → `ls -1` 실행(승인 요청) → `notes.md` 편집 diff → 계획 → 답 순서로 보내고, 파일은 쓰지 않습니다.
  - 글에 세 자리 이상 숫자나 `slow` 가 있으면 숫자를 0.1초마다 하나씩 흘려 중지 · 대기열을 시험합니다.
  - 승인 없이 돌려 보려면 `FAKE_GEMINI_MODE=yolo` 를 넣습니다.
  - 실제 gemini 로 돌리려면 가짜 대신 로그인한 `gemini` 를 PATH 에 둡니다.
- **화면 점검**
  ```bash
  ~/.local/bin/herdr-app check defaults/mods/chat
  rm -f defaults/mods/chat/gpui-kit.d.ts defaults/mods/chat/jsconfig.json
  ```

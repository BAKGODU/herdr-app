# Herdr changelog

## [0.1.21-ko.0.1.51] - 2027-01-02

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Changed
- 열어 둔 대화끼리 보낸 글이 대기열에서 기다리지 않고 하던 일에 바로 들어갑니다. `지금 보내기` 를 누르지 않아도 됩니다. Claude · Codex · Antigravity 모두 같습니다.
  - 여러 글이 오면 보낸 차례대로 하나씩 들어가고, 글마다 보낸 대화의 이름이 보입니다.
  - 승인을 기다리거나 대화를 요약하는 중이면 대기열에 두었다가 끝나면 저절로 넣습니다.
  - 사용자가 보낸 글은 전처럼 대기열에서 기다립니다.

## [0.1.21-ko.0.1.50] - 2027-01-02

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Fixed
- 대화가 길어지면 에이전트는 일하고 있는데 대화 탭에 새 글이 더 나오지 않던 문제를 고쳤습니다.
- 대화 탭이 에이전트의 글을 읽다가 멈추면 스스로 다시 이어서 읽습니다. 앱을 다시 켜지 않아도 됩니다.

## [0.1.21-ko.0.1.49] - 2027-01-01

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Added
- Codex 대화에 `끝까지 이어 하기` 단추를 추가했습니다. 켜 두면 Codex 가 일을 남긴 채 답을 끝내도 스스로 이어서 합니다.
  - 입력 칸 아래와 브라우저로 보기에서 켜고 끕니다. 처음에는 꺼져 있습니다.
  - 중지를 누르면 멈춥니다. 사용자의 답이 필요하면 묻고 기다립니다.
  - 일을 모두 마쳤을 때 한 번만 알립니다.
  - 마무리하느라 답이 한두 번 더 나올 수 있어 사용량이 조금 늘 수 있습니다.

## [0.1.21-ko.0.1.48] - 2027-01-01

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Changed
- 브라우저로 보기에서 대화를 위로 올리면 앞 기록을 저절로 이어서 불러옵니다. 읽던 글은 그 자리에 그대로 있습니다.
- 브라우저로 보기에서 대화를 열면 마지막 글(질문 · 답)을 20개쯤 보입니다. 전에는 도구 출력이 많은 대화에서 글이 몇 개만 보였습니다.

### Fixed
- `앞 기록 더 불러오기` 를 눌러도 앞 글이 나오지 않던 문제를 고쳤습니다. 그림이 든 도구 출력처럼 아주 긴 줄에서 멈췄습니다.
- `앞 기록 더 불러오기` 를 여러 번 눌러야 글이 나오던 문제를 고쳤습니다. 한 번에 글을 20개쯤 불러옵니다.

## [0.1.21-ko.0.1.47] - 2027-01-01

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Changed
- 설정 › 모델에서 뺀 모델로 새 대화를 시작하지 않습니다. 기본 모델을 뺐으면 그 회사의 표준 등급 모델부터 골라 시작합니다. Claude · Codex · Antigravity 모두 같습니다.
  - 전에는 빼기가 일을 맡길 때만 적용되어, 새 대화는 뺀 모델로 시작했습니다.
  - 모델 메뉴에서 직접 고른 모델과 이미 쓰던 대화는 바꾸지 않습니다.

## [0.1.21-ko.0.1.46] - 2027-01-01

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Changed
- 모델 순위의 일의 종류를 셋으로 줄였습니다. `에이전트 코딩` 과 `코드 작성` 을 `코딩` 하나로 합쳤고, 그동안 쌓인 기록은 그대로 이어집니다.
- 맡긴 결과 기록에 Herdr 가 읽을 수 없는 줄(모델 이름이 없는 줄 등)을 적으면, 턴이 끝날 때 그 대화에 고치라고 알립니다. 전에는 그 결과가 조용히 빠졌습니다.
- 왼쪽 메뉴 모델 탭과 설정 › 모델에 무엇을 세는지 적었습니다. 맡긴 일의 결과만 세고, 대화가 직접 한 일은 턴 수로만 셉니다.

### Fixed
- 에이전트 목록에서 에이전트가 아닌 스크립트에 모델 이름이 붙지 않습니다. 전에는 명령의 인자에 `codex` 같은 글자가 있으면 그 에이전트의 기본 모델이 보였습니다. 브라우저로 보기도 같습니다.

## [0.1.21-ko.0.1.45] - 2027-01-01

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Changed
- 맡긴 일의 알림(막힘 · 오류 · 끝남 · 결과 보고)이 대기열에 쌓이지 않고 하던 일에 바로 들어갑니다. Claude · Codex · Antigravity 모두 같습니다.
  - 막힘은 8초 넘게 이어질 때만 전합니다. 잠깐 막혔다 풀린 것은 전하지 않습니다.
  - 승인을 기다리는 중처럼 바로 전할 수 없으면 대기열에 두고, 터미널마다 마지막 상태만 남깁니다.
  - 직접 쓴 글과 다른 대화가 보낸 글은 전처럼 하던 일이 끝난 뒤에 갑니다.
- 맡긴 일이 승인을 기다리거나 일을 마치면 대화에 알림 줄이 나옵니다. 전에는 터미널이 끝날 때만 나왔습니다.

### Fixed
- `80~100` · `5~6` 처럼 물결표가 둘 이상 든 글에 취소선이 그어지지 않습니다. 취소선은 `~~글~~` 로 씁니다.

## [0.1.21-ko.0.1.44] - 2026-12-31

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Changed
- 다른 대화가 맡긴 일(`에이전트 기록`)은 대화 목록에 보이지 않습니다. 대화는 지우지 않습니다.
  - 에이전트 이름 줄의 `⋯` 나 오른쪽 클릭 → `에이전트 기록 보이기` 로 꺼내 봅니다. 에이전트마다 따로 켜고 끕니다.
  - 브라우저로 보기에서도 에이전트 이름 옆 `⋯` 로 켜고 끄며, 컴퓨터와 같은 설정입니다.
- `hc run` 으로 띄운 Codex · Claude 대화도 맡긴 일로 알아봅니다. 전에는 제목이 붙어 `기본` 묶음에 섞였습니다.
- 터미널에서 직접 연 Antigravity 대화는 이제 목록에 그대로 보입니다. 전에는 맡긴 일과 함께 묶였습니다.

### Fixed
- 모델 순위의 걸린 시간 · 금액에 `hc run` 으로 띄운 Claude 도 들어갑니다.

## [0.1.21-ko.0.1.43] - 2026-12-31

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Changed
- 대화 목록 맨 아래의 `맡긴 일` 묶음 이름을 `에이전트 기록` 으로 바꿨습니다. 브라우저로 보기도 같습니다.
- 모델 순위에서 같은 일을 여러 모델에 맡긴 짝 비교를 더 크게 봅니다. 그 종류의 일에서 이겨 온 만큼 받아들임 비율에 더하고, 몇 번 안 되면 적게 칩니다.
- 짝 비교는 맞게 짚은 문제가 많고 틀린 문제가 적은 쪽이 이깁니다. 전에는 맞은 비율만 봐서, 하나 짚어 하나 맞은 쪽이 여섯 짚어 다섯 맞은 쪽을 이겼습니다.
- 짝 비교 차례에는 서로 가장 적게 견준 두 모델을 순위 파일에 적습니다.

### Fixed
- 맡긴 결과 줄에서 이유 끝에 붙여 적은 `지적 3/4` 와 `짝 <이름>` 도 읽습니다.
- 셋 이상의 모델에 같이 맡긴 짝 비교도 순위에 넣습니다.
- 며칠 뒤 다른 일에 같은 짝 이름을 다시 써도 앞의 일과 섞이지 않습니다.

## [0.1.21-ko.0.1.42] - 2026-12-31

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Changed
- 대화 목록에서 한 번 맡긴 일(`claude -p` · `codex exec`, 터미널에서 돌린 Antigravity)은 맨 아래 `맡긴 일` 묶음에 접어 둡니다. 브라우저로 보기도 같습니다.
  - 탭으로 열거나 오른쪽 클릭 메뉴로 다른 묶음 · 기본 묶음에 옮기면 보통 대화로 보입니다.
  - Antigravity 는 터미널에서 직접 연 대화도 이 묶음에 들어갑니다.
- Antigravity 대화가 명령 요약과 중간 설명을 사용자가 쓰는 언어로 적습니다. 열어 둔 대화는 Herdr 를 다시 켠 뒤부터 적용합니다.

### Fixed
- 대화 목록에서 이름을 바꾸면 보이지 않는 탭의 제목도 바로 바뀌고, Herdr 를 다시 켜도 새 이름을 유지합니다.
- Claude 대화의 이름을 바꾼 뒤 탭에 작업 중 표시(`⋯`)가 남거나 작업을 마쳤다는 알림이 오지 않습니다.
- 다른 대화에 알려 주는 `agy` 실행 명령에 `-i` 를 넣어, 모델을 정해 맡긴 일이 바로 시작합니다.

## [0.1.21-ko.0.1.41] - 2026-12-31

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Fixed
- Claude 대화보다 먼저 사용량 한도에 걸려 멈춘 하위 에이전트도, 계정을 옮긴 뒤 이어 돌릴 목록에 이름과 함께 적습니다.
  - 0.1.40 에서는 옮기는 순간까지 돌던 하위 에이전트만 적었습니다.
- 하위 에이전트가 돌리던 명령은 그 목록에 따로 적지 않습니다. 그 하위 에이전트가 이어 가며 다시 돌립니다.
- 그 목록을 보내기 전에 다른 글이 먼저 답을 받거나 앱을 다시 켜도 목록이 사라지지 않습니다.
- 하위 에이전트의 이름이 길어도 이어 돌릴 때 필요한 번호가 잘리지 않습니다.

## [0.1.21-ko.0.1.40] - 2026-12-31

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Changed
- Claude 계정을 바꾸면 열어 둔 Claude 대화도 고른 계정으로 옮깁니다. 지금까지는 탭을 닫았다가 다시 열어야 했습니다.
  - 답하는 중인 대화는 그 답이 끝난 뒤 옮깁니다. 입력 칸 아래의 `이 답이 끝나면 새 계정으로 옮김` 을 누르면 지금 계정에 남습니다.
- 계정을 옮기며 멈춘 하위 에이전트를 멈춘 곳에서 이어 돌립니다. 사용량 한도에 닿아 다음 계정으로 옮길 때도 같습니다.
  - 그때 돌던 명령은 처음부터 다시 돌립니다.
- Claude 대화가 `hc` 로 맡긴 일은 계정을 옮겨도 계속 돕니다.
  - 0.1.39 이하에서 열어 둔 대화는 업데이트 뒤 처음 옮길 때 한 번 멈춥니다.

### Fixed
- Claude 대화를 다시 열 때 답이 없는 턴까지 세거나 끝났다고 알리지 않습니다.
- 다시 연 Claude 대화의 첫 답 비용에 그 전까지 쓴 금액이 겹쳐 들어가지 않습니다.
- 멈춘 대화를 이어 하려고 Herdr 가 보낸 글이 대화 제목이 되지 않습니다.

## [0.1.21-ko.0.1.39] - 2026-12-30

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Changed
- 모델 순위가 맡긴 결과 몇 건의 우연으로 바뀌지 않습니다. 일의 종류마다 모델별 결과가 20건이 될 때까지 벤치마크 수치를 함께 보고, 기록이 쌓일수록 기록의 비중을 늘립니다.
  - 지금까지는 5건이 차면 벤치마크 수치를 거의 보지 않았습니다.
- 비용은 받아들인 비율과 벤치마크 수치가 모두 비슷한 모델끼리만 가릅니다. 지금까지는 벤치마크 수치보다 먼저 봤습니다.
  - 비싼 모델을 쓰지 않으려면 설정 › 모델의 등급별 표에서 `빼기` 를 누릅니다.

### Fixed
- 파일 편집기에서 코드 · 글 파일을 열면 "이 파일을 표시할 수 없습니다" 만 나오던 문제를 고쳤습니다. 0.1.31 부터 0.1.38 까지 그랬습니다.
  - 약 220개 언어의 코드 색도 다시 나옵니다.
- 컴퓨터가 바쁠 때 설정 창이나 패널에 "This view could not be re-rendered" 오류 띠가 뜨고 화면이 바뀌지 않던 문제를 고쳤습니다.
- 왼쪽 메뉴가 좁아도 위쪽 탭 이름이 가려지지 않습니다. 자리가 모자라면 정렬 · 새 스페이스 단추가 다음 줄로 내려갑니다.

## [0.1.21-ko.0.1.38] - 2026-12-30

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Changed
- 설정 › 모델과 왼쪽 메뉴의 모델 탭에 네 등급의 순위가 늘 보입니다. 지금까지는 탐색을 마친 등급만 보여, 대부분의 등급이 비어 있었습니다.
  - 일의 종류(에이전트 코딩 · 코드 작성 · 그림 이해 · 추론 · 판단)마다 지금 1위 · 받아들인 비율 · 남은 건수를 보여 줍니다.
  - 순위 아래에 근거가 된 벤치마크 수치와 잰 기관을 적습니다.
  - 브라우저로 보기의 모델 탭에도 일의 종류별 1위와 다음 모델이 나옵니다.
- 맡길 모델을 정하는 기록을 일의 종류마다 모델별 5건씩 모읍니다. 지금까지는 등급마다 10건이라, 한 종류에만 기록이 몰려도 끝났습니다.
  - 다 찰 때까지는 그 종류의 기록이 가장 적은 모델에 먼저 맡깁니다.
- 벤치마크는 독립 기관 세 곳(Artificial Analysis · Vals AI · Zapier)의 수치를 나란히 놓고 봅니다. 지금까지는 한 곳의 수치만 썼습니다.
  - 회사가 발표한 비교표는 세 기관이 재지 않은 시험만 절반으로 낮춰 참고하고, 설정 › 모델에서 출처를 열 수 있습니다.
- 그림 만들기와 영상 · 소리 일은 모델 순위에서 뺍니다. 일부 회사의 모델만 할 수 있어 견줄 수 없습니다.

### Fixed
- 영어 화면에서 설정 창의 버전 번호가 옆 칸으로 넘치지 않습니다.

## [0.1.21-ko.0.1.37] - 2026-12-30

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Changed
- 계정 메뉴의 `한도에 닿으면 다음 계정으로` 를 에이전트마다 따로 켜고 끕니다. 지금까지는 한 곳에서 끄면 모두 꺼졌습니다.
  - 꺼 두었던 분은 모두 꺼진 채로 시작합니다. 쓸 에이전트에서만 다시 켜면 됩니다.

## [0.1.21-ko.0.1.36] - 2026-12-30

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Added
- macOS 에서 Antigravity 계정을 여러 개 등록해 두고 눌러서 바꿀 수 있습니다. 대화 목록의 Antigravity 줄에서 `계정 바꾸기` › `계정 추가…` 를 누릅니다.
  - 대화 기록 · 설정 · 스킬은 계정끼리 같이 쓰고, 로그인과 MCP 서버 로그인은 계정마다 따로 둡니다.
  - 고른 계정은 Herdr 의 대화 탭에만 적용됩니다. Antigravity 앱과 터미널의 `agy` 는 원래 계정을 씁니다.
  - 바꾼 계정에 그 대화의 모델이 없으면, 있는 모델로 이어 가고 대화에 알립니다.
- Antigravity 대화도 한도에 닿으면 풀리는 시각에 멈춘 곳에서 이어 합니다.

### Fixed
- `계정 추가…` 를 누른 뒤 로그인을 취소하면 만들어 둔 계정 폴더도 지웁니다.
- 한도에 닿아 다음 계정으로 옮기는 몇 초 동안 보낸 글이 사라지지 않습니다. 다 옮긴 뒤에 보냅니다.

## [0.1.21-ko.0.1.35] - 2026-12-30

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Changed
- 브라우저로 보기에서 연 대화가 컴퓨터의 지금 탭 묶음에 탭으로 들어갑니다. 지금까지는 따로 열려, 탭 줄이 두 줄로 나뉘고 열어 둔 탭들이 한 칸으로 합쳐져 보였습니다.
- 브라우저 화면의 `여기까지 대화 복제` 는 한 번 더 눌러야 열립니다. `복사` 옆에 있어 잘못 누르기 쉬웠습니다.
- 계정을 보여 주는 줄에서 요금제를 이메일 앞에 둡니다. 좁은 패널에서도 요금제가 잘리지 않습니다.

### Fixed
- 닫은 대화 탭을 다시 열거나 다른 탭으로 옮긴 뒤 앱을 다시 켰을 때, 그 대화를 처음 열 때 보낸 글이 또 들어가지 않습니다.
- 같은 자동화가 두 번째부터 대화만 열고 지시를 보내지 않던 문제를 고쳤습니다. 앞서 실행한 때와 같은 탭 묶음에서 실행되면 그랬습니다.

## [0.1.21-ko.0.1.34] - 2026-12-29

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Changed
- 맥 앱을 이 포크 전용 인증서로 서명합니다. 지금까지는 버전마다 서명이 달라, 새 버전을 켤 때마다 macOS 가 문서 폴더 같은 접근 권한을 다시 물었습니다.
  - 이 버전을 처음 켤 때 한 번 더 `허용` 을 누르면, 다음 버전부터는 다시 묻지 않습니다. 누르기 전에는 그 폴더의 파일 · 변경 사항 · 대화 목록을 읽지 못합니다.
  - 처음 열 때의 `확인되지 않은 개발자` 경고는 그대로 뜹니다.
- 브라우저로 보기의 대화 탭에서 대화가 없는 에이전트에 `대화가 없습니다` 를 보여 줍니다.

### Fixed
- Antigravity · Codex 의 대화 목록을 읽지 못했을 때 빈 목록을 보여 주지 않습니다. 앞서 읽은 목록을 그대로 두고, 읽지 못했다고 알립니다.
- 브라우저 화면에서 보낸 글이 이미 대화에 들어갔는데도 `보내는 중` 으로 남지 않습니다. 보낸 뒤 다른 곳을 보는 동안 기록이 많이 쌓이면 그랬습니다.
- 닫힌 대화에 남은 하위 에이전트 기록 때문에, 일하는 에이전트가 없는데도 컴퓨터가 잠들지 않던 문제를 고쳤습니다.

## [0.1.21-ko.0.1.33] - 2026-12-29

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Added
- 브라우저로 보기에서 하위 에이전트를 누르면 지금 하는 일을 볼 수 있습니다. 상태 · 걸린 시간 · 단계 · 보고가 나오고, 도는 동안 3초마다 바뀝니다. 대화 화면 위의 `하위 에이전트 N` 을 눌러도 열립니다.
  - 이 버전으로 올린 뒤 기기마다 같은 네트워크에서 한 번 열어야 새 화면이 기억됩니다.
- Codex · Antigravity 대화에서 3초 넘게 도는 명령을 입력 칸 위 작업 목록에 걸린 시간과 함께 보여 줍니다. 두 에이전트는 명령 하나만 멈출 수 없어, 그 줄의 `중지` 는 지금 턴을 멈춥니다.

### Changed
- Antigravity · Codex 의 명령 줄에 명령 대신 무엇을 하는지 보여 줍니다. Antigravity 는 명령의 요약, Codex 는 읽기 · 찾기만 하는 명령의 파일 이름과 찾는 말입니다. 실제 명령은 줄을 펴면 나오고, 허용을 물을 때는 펼쳐져 있습니다.
  - 이미 열려 있던 Antigravity 대화는 탭을 닫았다가 목록에서 다시 열어야 브라우저 화면에도 요약이 나옵니다.
- 브라우저로 보기의 대화 탭에서 Claude · Codex · Antigravity 사이에 구분선을 넣었습니다.

### Fixed
- 인터넷이 끊겼을 때 로그인한 계정이 `로그인 안 됨` 으로 바뀌지 않고, 알던 계정과 사용량을 그대로 보여 줍니다.
- PC 에서 그 대화 탭을 보고 있지 않을 때도 도는 하위 에이전트가 브라우저 화면에 나옵니다.
- 브라우저 화면의 대화 탭에서 접은 묶음이 저절로 다시 펼쳐지지 않습니다.

## [0.1.21-ko.0.1.32] - 2026-12-29

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Added
- 브라우저로 보기에 `퍼블릭 접근` 을 넣었습니다. 켜면 Cloudflare 임시 주소를 열어, LTE 나 다른 와이파이의 기기에서도 대화를 보고 메시지를 보냅니다.
  - `브라우저(Browser)` 팝업이나 설정 › 브라우저로 보기에서 켭니다. 기본은 꺼짐이고, 켜면 직접 끌 때까지 열어 둡니다. 1 · 4 · 12 · 24시간 뒤에 꺼지게 고를 수도 있습니다.
  - 켜 둔 채 Herdr 를 다시 켜면 새 주소로 이어서 엽니다. 주소가 끊겨도 저절로 다시 엽니다.
  - 임시 주소는 켠 뒤 보통 10초, 길면 2분쯤 뒤에 나옵니다.
  - 이미 연결한 기기는 QR 을 다시 찍지 않습니다. 알림을 켠 기기는 새 주소를 알림으로 받아 누르면 열리고, 알림을 끈 기기는 켠 동안 같은 네트워크에서 한 번 열어 두면 됩니다.
  - 처음 연결하는 기기는 QR 을 찍습니다. 임시 주소에서 연결한 기기는 주소가 바뀌면 다시 찍어야 하므로, 계속 쓸 기기는 같은 네트워크에서 연결해 두세요.
  - PC 에 `cloudflared` 가 있어야 하고, 없으면 설치 명령을 보여 줍니다. 임시 주소는 Cloudflare 의 시험용 무료 서비스라 끊길 수 있고, Cloudflare 약관이 적용됩니다.
  - 이 버전으로 올린 뒤 기기마다 같은 네트워크에서 한 번 열어야 새 화면이 기억됩니다.

### Fixed
- 대화 입력 칸의 `/` · `@` · `$` 목록에서 ↑↓ 로 항목을 고를 수 있습니다. 빈 입력 칸에서 ↑ 를 누르면 전에 보낸 질문이 나옵니다. 여러 줄 입력 칸이 ↑↓ 를 커서에 먼저 써서 듣지 않던 문제입니다.
- `/` 메뉴에서 `/advisor` 의 설명을 한국어로 보여 줍니다.
- 브라우저 화면이 인증 답을 받지 못한 연결에 매달려 멈춰 있지 않고, 12초 뒤 다시 붙습니다.
- 새 판으로 바뀐 뒤 느린 연결에서 옛 화면이 다시 열리지 않습니다.

## [0.1.21-ko.0.1.31] - 2026-12-29

비공식 포크입니다.(원본 0.1.21 과 12-29 까지의 수정 16건 위)

### Changed
- 대화 탭에 `Claude:` · `Codex:` · `Antigravity:` 글자 대신 그 에이전트의 아이콘을 보여 줍니다. 창 머리 · 탭 전환 목록 · 왼쪽 에이전트 목록도 같습니다. 탭에 마우스를 올리면 전체 이름이 나오고, 알림에는 지금처럼 글자로 나옵니다.
- 대화 탭과 에이전트 CLI 탭의 테두리에 그 에이전트의 대표색을 넣었습니다. Claude 는 주황, Codex 는 파랑, Antigravity 는 네 색 그라데이션입니다. 대화 목록의 이름 · 사용량 막대와 브라우저로 보기의 사용량 막대도 같은 색입니다.
- 에이전트 CLI 탭과 터미널 탭은 `Claude Code` · `zsh` 같은 프로그램 이름 대신 일하는 폴더의 이름을 보여 줍니다. 탭에 마우스를 올리면 프로그램 이름 · 대화 제목 · 전체 경로가 나옵니다. 직접 붙인 이름은 그대로입니다.
- Claude 가 일하는 중에 하는 설명과 답을 접힌 `생각` 줄에 넣지 않고 보통 글로 보여 줍니다. 일하는 중에 보낸 질문의 답이 접힌 줄에 들어가 보이지 않던 문제를 고쳤습니다. 브라우저로 보기도 같고, 다른 에이전트로 이어 가거나 다른 탭으로 전달할 때도 이 글을 넘깁니다.
- `/` 메뉴에 나오는 명령 · 스킬의 설명을 한국어로 보여 줍니다. Claude · Codex · Antigravity 의 기본 명령과 Figma 등 널리 쓰는 스킬이 대상이고, 그 밖의 스킬은 원문 그대로입니다.
- 설정 › 모델에서 한 등급의 모델을 모두 `빼기` 할 수 있습니다. 그 등급의 일은 맡기지 않고 대화가 직접 합니다.
- 설정 › 모델에서 `빼기` · `다시 넣기` 를 누르면 줄과 단추가 바로 옮겨 가고, 맡길 모델에도 바로 반영됩니다. 약 30초 동안 단추가 사라지던 문제를 고쳤습니다. `아껴 쓰기` 와 먼저 쓸 회사도 바로 반영됩니다.
- 맡길 모델을 일의 종류별로 고릅니다. 코딩은 코딩을 맡긴 결과로, 그림은 그림을 맡긴 결과로 견주고, 그 종류의 결과가 5건이 안 되는 모델은 모자란 만큼 공개 수치로 채워 봅니다. 그림 점검만 해 본 모델이 코딩에서 앞서던 문제를 고쳤습니다.
- 원본의 새 기능 두 가지를 넣었습니다. `이동` 목록에서 창 이름과 터미널 이름으로도 탭을 찾습니다. 저장소가 `.herdr/mods/` 에 넣어 둔 모드가 있으면 쓸지 물어보고, 허락하기 전에는 복사하거나 실행하지 않습니다.

### Fixed
- 원본의 수정을 넣었습니다.
  - macOS 에서 화면이 꺼졌다 켜진 뒤 윈도우가 멈춘 채 남지 않습니다.
  - 아주 긴 줄이나 복잡한 코드를 열어도 편집기가 멈추지 않습니다.
  - Windows 에서 마우스 휠로 한 쪽씩 넘길 때 터미널이 멈추지 않습니다.
  - 글자를 끌어 고르는 동안 떠 있는 창이 움직이지 않습니다.
  - 입력 칸과 모드에서 고른 글자에 복사 · 붙여넣기 단축키가 듣습니다.
  - 모드가 메모리를 정리하다 앱이 꺼지는 일을 막았습니다.

## [0.1.21-ko.0.1.30] - 2026-12-29

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Changed
- 설정 › 모델의 `빼기` 설명을 알아보기 쉽게 고쳤습니다. 누르면 약 30초 이후부터 그 모델에 맡기지 않습니다.

## [0.1.21-ko.0.1.29] - 2026-12-29

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Added
- 설정 › 모델의 등급별 탐색에서 `빼기` 를 누르면, 그 모델 하나에만 일을 맡기지 않습니다. 같은 회사의 다른 모델은 그대로 씁니다. `다시 넣기` 를 누르면 돌아옵니다.
- 뺀 모델이 그 CLI 의 기본 모델이면, `codex-review` 같은 역할 템플릿은 그 회사의 표준 모델로 뜹니다.

### Changed
- `다른 탭으로 전달하기` 목록에 탭이 닫힌 대화도 나옵니다. 고르면 그 대화를 새 탭으로 열고 입력 칸에 글을 넣습니다.

## [0.1.21-ko.0.1.28] - 2026-12-29

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Added
- 대화를 이미 열린 다른 대화 탭으로 전달할 수 있습니다. 대화 목록의 `⋯` 메뉴나 입력 아래 `다른 에이전트로 이어 하기` 에서 `다른 탭으로 전달하기` 를 누르고 탭을 고릅니다. 받는 탭의 입력 칸에 글만 들어가고, 보내는 것은 직접 합니다.

### Fixed
- 대화를 천천히 위로 굴리면 맨 아래로 도로 끌려가던 것을 고쳤습니다. 답이 나오는 동안에는 빠르게 굴려도 그럴 때가 있었습니다.
- 위로 올려 읽던 대화가 다른 탭에 다녀오면 다른 자리로 밀리던 것을 고쳤습니다.

## [0.1.21-ko.0.1.27] - 2026-12-29

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Added
- Antigravity 대화가 띄운 하위 에이전트도 왼쪽 에이전트 목록과 대화에 나옵니다. 이름 · 모델 · 도는 중인지 · 결과가 보이고, `기록` 을 누르면 한 일을 단계마다 봅니다.
- Antigravity 대화에서 하위 에이전트를 모델 없이 띄우거나 순위 파일의 다음 모델이 다른 회사면, Codex 처럼 그 턴에 에이전트에게 알립니다.

### Changed
- Antigravity 의 하위 에이전트도 맡긴 일로 셉니다. 결과를 받고 `delegations.log` 에 적지 않으면 턴이 끝날 때 적으라고 알립니다.

### Fixed
- Antigravity 하위 에이전트가 쓴 도구가 부모 대화에 섞여 보이던 것을 고쳤습니다. 허용을 묻는 것만 보입니다.

## [0.1.21-ko.0.1.26] - 2026-12-28

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Fixed
- 긴 대화를 요약하는 동안 `대화를 요약하는 중…` 옆의 시간이 30초마다 0 으로 돌아가던 것을 고쳤습니다. 이제 요약을 시작한 때부터 셉니다.
- 요약 중 안내를 `대화가 길면 몇 분 걸립니다. 끝나면 하던 일을 이어서 합니다.` 로 바꿨습니다.

## [0.1.21-ko.0.1.25] - 2026-12-28

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Fixed
- **모든 계정이 한도에 걸렸을 때 계정을 계속 돌아가며 다시 시도하던 것을 고쳤습니다.**
  - 한도에 걸린 계정은 풀릴 때까지 건너뜁니다.
  - 모두 걸렸으면 가장 먼저 풀리는 계정을 기다렸다가, 그 계정으로 대화를 이어 갑니다.
  - 이어 갈 시각이 오늘이 아니면 입력 아래에 날짜도 보입니다.
- 한도가 풀리기를 기다리는 동안 Herdr 를 다시 켜면 대화가 이어지지 않던 것을 고쳤습니다.
- 한도에 걸려 계정이 자동으로 바뀐 뒤에도 앞 계정의 이메일과 사용량이 몇 분 동안 남던 것을 고쳤습니다.
- **긴 대화를 다른 에이전트로 넘기지 못하던 것을 고쳤습니다.**
  - 기록이 수백 MB 를 넘으면 아무 안내 없이 실패했습니다. 이제 최근 내용부터 필요한 만큼만 읽어, 몇 GB 짜리 대화도 1\~2초면 넘깁니다.
  - 기록이 256MB 를 넘으면 최근 내용 대신 가장 오래된 내용이 넘어가던 것도 고쳤습니다.
- 긴 대화를 요약하는 몇 분 동안 멈춘 것처럼 보이던 것을 고쳤습니다. 이제 `대화를 요약하는 중…` 과 지난 시간, 멈추면 처음부터 다시 한다는 안내가 보입니다.
- 터미널에서 이어 한 Claude 대화가 목록에 같은 이름으로 하나 더 생기던 것을 고쳤습니다. 이제 `<대화 이름> (터미널)` 로 보입니다.

## [0.1.21-ko.0.1.24] - 2026-12-28

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Fixed
- 브라우저로 보기의 모델 탭에서 Antigravity 사용량이 `8.970636129379272%` 처럼 길게 나오던 것을 고쳤습니다. 이제 앱과 같이 `9%` 로 보입니다.
- Claude Team 계정의 5시간 한도가 `session` 으로 나오던 것을 고쳤습니다. 이제 `5시간` 으로 보입니다.

## [0.1.21-ko.0.1.23] - 2026-12-28

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Changed
- **사용량 한도가 훨씬 빨리 반영됩니다.**
  - Codex · Antigravity 는 1분마다, 값이 오르는 동안에는 약 15초마다 읽습니다.
  - Claude · Codex 대화 중에는 응답이 올 때마다 바로 바뀝니다.
  - Claude 는 자주 물으면 막힐 수 있어 5분마다만 묻습니다.
- 맡길 모델을 고를 때 쓰는 사용량도 같은 값을 씁니다. 한도에 닿은 회사는 30초 안에 순위에서 빠집니다.

### Fixed
- 사용량을 5분이 아니라 10분마다 읽던 것을 고쳤습니다.
- 대화 목록의 `↻` 를 눌러도 사용량이 새로 읽히지 않던 것을 고쳤습니다.
- Claude 사용량을 읽을 때마다 최근 대화 기록을 모두 읽어 CPU 를 많이 쓰던 것을 고쳤습니다.
- 사용량을 한 번 못 읽으면 막대가 사라질 수 있던 것을 고쳤습니다. 이제 앞의 값을 그대로 보입니다.

## [0.1.21-ko.0.1.22] - 2026-12-27

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Changed
- **`아껴 쓰기` 를 켠 회사의 모델도 모델 목록에 남습니다.**
  - 등급마다 후보 아래에 흐리게 나오고, 지금까지의 기록도 보입니다.
  - 일을 자동으로 맡기지 않는 것은 그대로입니다.
  - 왼쪽 메뉴 모델 탭 · 설정 › 모델 · 브라우저로 보기에 모두 나옵니다.
- Antigravity 대화의 모델 메뉴에서 Gemini Hydrogen 을 뺐습니다. 새 모델인 Helium 이 대신하며, Hydrogen 으로 연 대화에서는 그대로 보입니다.

### Fixed
- Antigravity 의 Orchestrator 와 Claude 모델이 `등급을 몰라 빠진 모델` 로 나오던 것을 고쳤습니다.
- Antigravity 에 GPT 모델이 없는데 한도 이름이 `Claude · GPT` 로 나오던 것을 `Claude` 로 고쳤습니다.

## [0.1.21-ko.0.1.21] - 2026-12-27

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Added
- **설정 › 모델에 `아껴 쓰기` 를 추가했습니다.**
  - 켠 회사에는 에이전트가 일을 맡기지 않고, 탐색 · 짝 비교에서도 빠집니다.
  - 직접 시켰을 때와 그 회사 모델만 할 수 있는 일(소리 듣기 등)에만 씁니다.
  - 직접 여는 대화는 그대로 쓸 수 있습니다.

### Changed
- Antigravity 유료 요금제에 딸린 Claude · GPT 모델용 한도는 쓴 적이 있을 때만 보입니다.

### Fixed
- Antigravity 의 5시간 한도 이름이 영어로 나오던 것을 고쳤습니다. 브라우저로 보기에서도 같습니다.
- Antigravity 에 딸린 Claude · GPT 모델용 한도가 차도, Gemini 까지 한도에 닿은 것으로 보지 않습니다.

## [0.1.21-ko.0.1.20] - 2026-12-26

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Changed
- **접은 사이드바를 아이콘 한 줄로 다시 정리했습니다.**
  - 스페이스 바로 아래에 에이전트가 이어져, 가운데가 비지 않습니다.
  - 자리가 모자라면 두 목록이 자리를 나눠 갖고 따로 스크롤합니다.
  - 상태(입력 필요 · 작업 중 · 끝남)는 아이콘 오른쪽 아래에 표시합니다.
- 접은 채로 검색 · 파일 · 대화 · 활동 · 모델 아이콘을 누를 수 있습니다. 탭 아이콘은 사이드바를 펴면서 그 탭을 엽니다.

## [0.1.21-ko.0.1.19] - 2026-12-24

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Changed
- **찾기 단축키(⌘F, 윈도우 Ctrl+F)를 누르면 지금 쓰는 칸에서 찾기가 열리고, 바로 입력할 수 있습니다.**
  - 키보드가 파일 패널에 있어도 편집기 · 대화 · 터미널의 찾기가 열립니다.
  - 파일을 불러오는 중에 입력한 글도 다 불러온 뒤에 찾습니다.
- 윈도우 · 리눅스에서 터미널 밖의 Ctrl+F 가 어디서나 찾기를 엽니다. 터미널 안에서는 지금처럼 셸로 갑니다.
- 브라우저로 보기(폰)에서 작업 중 목록이 길면 세 줄 반까지만 보이고 나머지는 밀어서 봅니다. 그만큼 대화가 넓게 보입니다.
- 따로 설치한 Power Tools 의 파일 패널 · 검색 · Git 패널도, 패치(`scripts/powertools/open-in-pane.patch`)를 적용하면 파일을 지금 쓰는 칸에 탭으로 엽니다.

### Fixed
- 파일 패널에서 파일을 한 번 눌러 연 뒤 ⌘F 를 누르면 `terminal.search 실패` 알림이 뜨고 찾기가 열리지 않던 것을 고쳤습니다.

## [0.1.21-ko.0.1.18] - 2026-12-24

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Added
- **미리보기에서도 ⌘F(윈도우 Ctrl+F)로 찾습니다.**
  - 엑셀은 모든 시트, PDF · 워드 · 파워포인트는 모든 쪽에서 찾고, md 는 렌더링한 화면에 그대로 표시합니다.
  - 찾은 자리로 옮겨 가서 색으로 칠하고, Enter · Shift+Enter 로 다음 · 이전을 봅니다.
  - 코드 편집기에서도 찾은 글자를 모두 칠합니다.

### Changed
- 파일 패널이나 대화에서 파일을 열면, 화면을 새로 나누지 않고 지금 쓰는 칸에 탭으로 엽니다.
- 밖으로 꺼낸 창을 닫으면 그 탭도 닫힙니다.
  - 전에는 탭이 메인 창으로 돌아와 한 번 더 닫아야 했습니다.
  - 돌고 있는 작업이 있으면 그 창에서 먼저 묻습니다.

### Fixed
- 느린 컴퓨터에서 행이 많은 CSV 를 열면 "파일 불러오는 중…" 에서 멈추던 것을 고쳤습니다.
- 느린 컴퓨터에서 엑셀 · CSV 를 빠르게 넘기면 일부 행이 빈칸으로 남던 것을 고쳤습니다.
- 엑셀에서 자동 줄바꿈 칸의 일부만 굵은 글자가 보통 글씨로 보이던 것을 고쳤습니다.
- 엑셀 · CSV 의 셀 글이나 시트 이름이 앱의 단어(`Name` · `Task` 등)와 같으면 한국어로 번역되어 보이던 것을 고쳤습니다.

## [0.1.21-ko.0.1.17] - 2026-12-24

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Changed
- **엑셀 · CSV 미리보기가 쪽을 나누지 않고 끝까지 이어서 스크롤합니다.**
  - 전에는 50행씩 나누고 위쪽 `‹ ›` 로 넘겨야 해서, 50행에서 잘린 것처럼 보였습니다.
  - Page Up · Page Down 은 한 화면씩, Home · End 는 처음과 끝으로 갑니다.
  - 확대 · 축소해도 보던 행이 그대로 남습니다.
  - 파일이 커서 일부만 읽었으면 표 위에 알립니다.
- 꺼낸 창의 탭을 메인 창 탭 줄로 끌면, 들어갈 자리에 그 탭의 이름을 단 칸이 보입니다.
  - 스페이스에 탭이 여럿이면 탭 사이에 놓을 수 있고, 놓은 자리에 따로 탭으로 돌아옵니다.

### Fixed
- 모니터를 둘 이상 쓸 때, 다른 모니터에 꺼내 둔 탭을 메인 창으로 끌어도 자리가 안 보이고 들어가지 않던 것을 고쳤습니다.
- 다른 모니터로 옮긴 꺼낸 창이 앱을 다시 켜면 엉뚱한 자리에 열리던 것을 고쳤습니다.
- 대화 답의 파일 링크를 누르면 맥 기본 앱으로 열리던 것을 고쳐, 대화 옆 편집기에서 엽니다.

## [0.1.21-ko.0.1.16] - 2026-12-24

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Changed
- **다른 창으로 꺼낸 탭이 메인 창과 같은 탭 줄로 보이고, 끌어서 되돌립니다.**
  - 꺼낸 창의 탭을 메인 창 탭 줄로 끌면 들어갈 자리가 세로줄로 보이고, 놓은 자리에 들어갑니다.
  - 메인 창의 화면 가장자리에 놓으면 그쪽으로 나눠 붙습니다.
  - 꺼낸 창 안에서도 탭을 끌어 순서를 바꿉니다.
- 메인 창 탭 줄에 있던 꺼낸 탭의 표시(`↗ … ⤶`)를 없앴습니다.
- **탭 줄이 좁으면 탭 이름이 줄어들고, 그래도 안 들어가는 탭은 `‹ 2` · `3 ›` 로 수를 보입니다.**
  - 누르면 가려진 탭의 목록이 뜹니다.
  - 보고 있는 탭은 다른 탭보다 넓게 남습니다.

### Fixed
- 꺼내 둔 탭을 메인 창으로 되돌렸을 때 그 탭 대신 전에 보던 탭이 보이던 것을 고쳤습니다.
- 꺼낸 창의 `+` 로 연 터미널 · 대화가 메인 창에 들어가던 것을 고쳐, 그 창에 들어가 바로 보입니다.
- 꺼낸 창에 탭이 여럿일 때 다른 탭을 눌러도 보던 탭으로 되돌아가던 것을 고쳤습니다.
- 꺼낸 창에 뜬 입력 창(이름 바꾸기 · 찾기)이 열리자마자 글자를 받지 못하던 것을 고쳤습니다.
- 꺼낸 창을 닫은 뒤 가끔 메뉴와 명령이 멈춰, 앱을 다시 켜야 하던 것을 고쳤습니다.

## [0.1.21-ko.0.1.15] - 2026-12-24

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### Fixed
- Antigravity CLI(`agy`)를 설치한 뒤 대화 목록에 `로그인` 단추가 최대 5분쯤 늦게 나오던 것을 고쳤습니다.
- `+` 메뉴의 "에이전트 시작" 목록에서 마지막 에이전트가 가려지던 것을 고쳤습니다.

## [0.1.21-ko.0.1.14] - 2026-12-24

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### New
- **Antigravity CLI(`agy`)를 설치하지 않은 컴퓨터에도 대화 목록에 Antigravity 가 나옵니다.**
  - `설치 안 됨` 과, 설치 안내를 여는 `설치 방법` 단추를 보입니다.
  - 설치한 뒤 목록을 다시 읽으면 로그인 단추와 대화로 바뀝니다.

### Fixed
- **md 미리보기에서 `<br>` 이 글자로 보이던 것을 고쳤습니다.**
  - 문장 끝과 표 칸 안에서는 줄이 바뀌고, `<br>` 만 있는 줄은 빈 줄이 됩니다.
  - 대화의 답과 표 미리보기에서도 같습니다.
- md 문서 첫머리의 머리말(YAML front matter)이 큰 제목으로 보이던 것을 고쳐, 작은 상자로 보입니다.

## [0.1.21-ko.0.1.13] - 2026-12-23

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### New
- **Gemini 대화가 Antigravity 대화로 바뀝니다.**
  - 구글이 개인 계정의 Gemini CLI 를 닫아, 구글 Gemini 모델을 쓰는 새 CLI(`agy`)로 대화합니다.
  - `agy` 를 설치하고, 대화 탭의 로그인 단추로 구글 계정에 로그인합니다.
  - 예전에 열어 둔 Gemini 탭은 Antigravity 새 대화로 열립니다.
- **대화 목록에 Antigravity 의 대화 · 계정 · 주간 사용량이 나옵니다.**
  - 목록에서 열기 · 복제 · 이어 하기 · 이름 바꾸기 · 보관 · 삭제를 합니다.
  - 계정 바꾸기는 다른 구글 계정으로 다시 로그인합니다.
  - 구글이 새 계정의 확인을 요구하면 안내 전체와 `계정 확인 열기` 를 보이고, 쓰던 계정은 그대로 둡니다.
- **세 에이전트의 대화를 묶음으로 정리합니다.**
  - 묶음 만들기 · 이름 바꾸기 · 지우기를 Claude · Codex · Antigravity 에서 똑같이 합니다.
  - `기본` 묶음은 늘 하나 있습니다.
- 폰에서 보낸 글이 30초가 지나도 대화에 안 보이면 `다시 보내기` 가 나옵니다.

### Changed
- 일 맡기기의 경량 후보를 Gemini 4 Hydrogen 에서 Gemini Helium 으로 바꿨습니다.
- 모델 탭과 설정 › 모델이 순위와 이번에 맡길 차례를 나눠 보입니다.
- 모델의 공개 점수를 모두 같은 버전의 지능 지수(v5.1)로 맞췄습니다.

### Fixed
- **앱을 다시 켠 뒤 아직 안 연 대화 탭에 폰으로 보낸 메시지가 사라지던 것을 고쳤습니다.**
  - 앱을 다시 켜면 같은 글이 두 번 들어가던 것도 고쳤습니다.
- **QR 을 다시 찍은 폰에 같은 알림이 여러 번 가던 것을 고쳤습니다.**
- Antigravity 로그인 화면이 검게 멈추던 것을 맥에서 고쳤습니다.
  - 윈도우는 화면이 멈출 때 주소를 고치는 법을 안내합니다.(윈도우의 로그인은 아직 시험하지 못했습니다)
- 복제한 대화의 묶음이 앱을 다시 켜면 되돌아가던 것을 고쳤습니다.

## [0.1.21-ko.0.1.12] - 2026-12-22

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### New
- **파일을 누르면 편집기 창이나 탭에서 엽니다.**
  - 편집기(Herdr Power Tools 기반)를 앱에 넣어 따로 설치하지 않습니다.
  - 지금 창 옆에 열고, 탭이 없는 스페이스면 새 탭으로 엽니다.
- **윈도우에서 오피스 없이 문서를 미리 봅니다.**
  - docx · pptx · xlsx · PDF · html 과 heic · webp · ico 같은 이미지를 앱과 윈도우 기본 Edge 로 그립니다.
  - md 안의 그림도 윈도우에서 보입니다.
- 엑셀 미리보기가 글꼴 · 글자 크기 · 기울임 · 밑줄 · 취소선 · 테두리 · 행 높이 · 병합한 셀까지 그립니다.
- 윈도우에서도 탭을 창 밖으로 끌면, 놓았을 때 새 창이 열릴 자리에 반투명 창이 보입니다.

### Changed
- 처음 켤 때 화면 언어를 운영체제 언어로 시작합니다.
- herdr-core 설치 안내 창을 한국어 · 영어로 같이 보입니다.
- 윈도우 설치 프로그램은 다른 프로그램이 앱 파일을 잡고 있으면 60초까지 기다립니다.
- README 에 설치 순서와 브라우저 등록 순서(그림 포함)를 추가했습니다.

### Fixed
- **새 PC 에서 처음 뜬 환영 화면을 닫으면 폴더 목록이 비어 있던 것을 고쳤습니다.**
- **윈도우에서 파일이 탭이 아니라 왼쪽 파일 패널 안에 열리던 것을 고쳤습니다.**
- **폰에 저장된 짝을 읽다가 실패하면 QR 을 다시 찍게 하던 것을 고쳤습니다.**
  - 몇 번 다시 읽고, 그래도 안 되면 `다시 열기` 를 보입니다.
  - 등록할 때와 다른 주소로 열면 등록한 주소로 가는 단추를 보입니다.
- **대화 탭에 빨간 줄(This view could not be re-rendered)이 떴다 사라지던 것을 고쳤습니다.**
  - 출력이 긴 도구가 많은 대화에서 접힌 카드의 출력까지 다시 읽느라 그리기가 끊기던 것입니다.
- 윈도우에서 떼어 낸 창의 탭을 빈 곳에 놓으면 메인 창으로 되돌아가던 것을, 맥처럼 놓은 자리로 옮기게 고쳤습니다.
- 나눈 화면의 탭 줄에서 탭을 끌어 순서를 바꾸면 그대로 돌아가던 것을 고쳤습니다.(맥 · 윈도우)
- 한국어 윈도우에서 herdr-core 설치 오류 글이 깨지던 것을 고쳤습니다.
- SVG 를 미리 볼 때 안에 든 그림만 그리고, SVG 가 가리키는 바깥 파일은 열지 않습니다.
- 드라이브 · 공유 폴더 최상위(`Z:\`)를 연 스페이스에서 파일 경로가 잘못 이어지던 것을 고쳤습니다.

## [0.1.21-ko.0.1.11] - 2026-12-22

비공식 포크입니다.(원본 0.1.21 과 12-22 까지의 수정 3건 위)

### New
- **대화 입력 칸에 붙인 표를 칩으로 보입니다.**
  - 칩을 누르면 표 미리보기가 열리고, 보내면 대화에 마크다운 표로 들어갑니다.

### Changed
- **새 Claude 버전이 나와도 모델 · 추론 수준을 다시 고르지 않습니다.**
  - 기본 모델을 쓰던 대화는 새 기본 모델로 옮기고, 앞 버전에서 고른 추론 수준을 이어 씁니다.
- CSV · 엑셀 표의 긴 칸을 엑셀의 칸 한도(32,767자)까지 보입니다.(Power Tools 편집기 패치)
- 메인 탭 줄의 순서를 열린 탭 → 새 윈도우로 떼어 낸 탭(`↗`) → `+` 로 바꿨습니다.

### Fixed
- 새로 연 터미널이 실제 창 크기로 시작합니다.(원본)
  - 떼어 낸 탭이 있을 때 화면을 나누면 새 터미널이 두 줄 적게 시작하던 것도 고쳤습니다.
- 터미널에서 git 로그의 가지 그림 글자가 끊기지 않게 그립니다.(원본)
- 투명도가 반복해서 바뀌는 화면 요소를 그리는 부담을 줄였습니다.(원본)

## [0.1.21-ko.0.1.10] - 2026-12-22

비공식 포크입니다.(원본 0.1.21 위)

### New
- **표 미리보기에서 여러 칸을 복사하면 HTML 표도 같이 넣습니다.**
  - Notion · 문서 · 메일에는 표로, 엑셀 · Numbers 에는 칸으로 붙습니다.(맥 · 윈도우)
- 대화 입력 칸에 붙인 탭 구분 표(엑셀 · 표 미리보기에서 복사한 칸)는 보낼 때 마크다운 표로 바뀌어 대화에도 표로 보입니다.
- **윈도우에서도 맥처럼 Ctrl+T · W · N · P · D · B 를 씁니다.**
  - 터미널에 초점이 있으면 이 키는 셸이 받고, Ctrl+Shift 키는 그대로입니다.
- 릴리스 판이 켜질 때와 하루에 한 번 GitHub 에서 새 판을 확인해 설정 › 업데이트에 알립니다.
- CSV · 엑셀 표는 창이 넓으면 창 폭에 맞춰 열을 늘립니다.(Power Tools 편집기 패치)

### Changed
- 배포 스크립트가 새 판을 올린 뒤 앞 판 릴리스 파일(dmg · zip)을 지웁니다.
- README 첫머리의 한국어 안내를 "한국어 내용은 README.ko.md 입니다." 로 바꿨습니다.

### Fixed
- **아이폰 · Safari 에서 폰 화면을 다시 열 때마다 QR 을 다시 찍어야 하던 것**을 고쳤습니다.
  - WebKit 이 X25519 키를 IndexedDB 에 저장하지 못해, 키를 암호화한 바이트로 저장합니다.
  - 고친 판을 받은 뒤 한 번만 다시 짝을 맺으면 됩니다.
- 폰 화면의 모델 칸이 "Default model" 처럼 영어로 보이던 것을 고쳤습니다.

## [0.1.21-ko.0.1.9] - 2026-12-22

비공식 포크입니다.(원본 0.1.21 위)

### New
- **Claude Opus 5.6 · Sonnet 5.6 을 씁니다.**
  - Claude CLI 를 2.1.354 이상으로 올리면 모델 메뉴의 기본 · Opus · Sonnet 이 5.6 이 되고, 턴별 금액과 멀티 에이전트 순위의 공개 수치도 5.6 으로 셉니다.
- 한도에 닿아 다음 계정으로 옮길 때, 생각이 계정에 묶이는 모델(Fable 5.2 · Opus 5.6 · Sonnet 5.6 · Sonnet 5.5 · Haiku 5.5)이면 앞 계정의 생각은 이어지지 않는다고 알립니다.
- 폰(브라우저로 보기)이 IP 주소로 짝을 맺었으면 Mac 의 `.local` 주소로 한 번 다시 맺으라고 안내하고, 짝 맺은 주소를 설정 › 브라우저로 보기의 기기 줄에 보입니다.
- 폰에서 연 새 대화가 준비되면 폰에서 바로 열립니다.

### Changed
- 계정 메뉴의 `다시 로그인` 을 `✓ 계정에 다시 로그인` 으로 바꾸고, 두 칸이 같은 계정으로 로그인돼 있으면 알립니다.
- 열린 대화가 쓰는 계정 칸은 계정 메뉴에서 지우지 않습니다.

### Fixed
- **폰이 끊긴 연결을 연결됨으로 보고 보낸 글 · 대화 지우기를 잃던 것**을 고쳤습니다.
  - 화면으로 돌아오거나 조용할 때 연결을 확인하고 바로 다시 붙습니다.
- PC 의 대화 탭이 닫혀 있으면 폰의 대화 목록이 낡고 폰에서 보낸 지우기가 처리되지 않던 것을 고쳤습니다.
- Herdr 터미널 · 대화 탭 안에서 Herdr 를 다시 켜면 그 탭의 계정 폴더가 앱에 남아, 계정 메뉴의 두 칸이 같은 계정으로 보이던 것을 고쳤습니다.
- 맡긴 일 측정 캐시가 처음 만든 뒤로 다시 쓰이지 않던 것을 고쳤습니다.

## [0.1.21-ko.0.1.8] - 2026-12-21

비공식 포크입니다.(원본 0.1.21 위)

### New
- **브라우저로 보기를 https 로만 열고, 기기 키를 브라우저 암호화(WebCrypto)로 만듭니다.** 같은 네트워크 안에서만 연결되고(Tailscale 주소로 들어온 연결은 받지 않음), 변경 사항을 보고, 끊긴 동안 보낸 글은 대기열에 둡니다.
- **멀티 에이전트 순위에 맡긴 일의 걸린 시간 · 금액, 짝 비교, 맞은 지적 비율을 넣었습니다.** 찾기 · 요약 같은 짧은 일은 터미널 없이 한 번 실행(`codex exec` · `claude -p`)으로 맡깁니다.
- **CSV · 엑셀 표 미리보기가 열 폭을 내용에 맞추고, 확대 · 축소와 늘 보이는 가로 스크롤을 씁니다.** 열 경계를 두 번 누르면 글 전체 폭으로 맞추고, 칸 안 줄바꿈과 엑셀의 굵은 글도 그대로 보입니다.(Power Tools 편집기 패치)
- 내려받은 릴리스 판은 설정 › 업데이트에서 릴리스 페이지를 엽니다.
- Claude 대화 기록의 보관 기간을 설정에서 고릅니다.
- 앱 안의 작은 아이콘도 색을 반전해 앱 아이콘과 맞췄습니다.
- **워드 · 파워포인트 미리보기를 원본처럼 그립니다.** macOS 는 Pages · Keynote, Windows 는 오피스로 그리고, 오피스가 없으면 워드는 함께 넣은 렌더러로 그립니다. 그릴 수 없는 파일은 `앱에서 열기` 로 기본 앱에서 엽니다.(Power Tools 편집기 패치)
- PDF · 워드 · 파워포인트 미리보기에서 `글 복사` 단추나 ⌘C 로 지금 페이지의 텍스트를 복사합니다.
- 엑셀 표에서 셀을 클릭하거나 끌어서 고르고 ⌘C 로 복사하면 엑셀 · Numbers 에 셀 단위로 붙여 넣습니다.

### Changed
- 답의 `여기서 갈래 치기` 를 `여기까지 대화 복제` 로, 질문의 `여기로 되감기` 를 `이 시점으로 되돌리기` 로 바꾸고, 되돌리기 확인 단추를 `대화만 되돌리기` · `파일 N개도 되돌리기` 로 바꿨습니다.
- 떼어 낸 윈도우 칩(`↗ … ⤶`)을 맨 위 줄의 열린 탭과 `+` 뒤에 둡니다.
- 이름을 "한국어 판" 에서 "비공식 포크" 로 바꿨습니다.

### Fixed
- **파일 패널에서 `docs` · `aem` 같은 이름이 `doc초` · `ae분` 으로 보이던 것**을 고쳤습니다.
- 대화 중계 접속 토큰을 암호용 난수로 만듭니다.
- 폰이 새 Codex 의 명령 · 편집 줄을 PC 처럼 보이고, 홈 화면 아이콘이 꽉 찬 정사각형으로 나옵니다.
- 쉬는 동안 끝난 백그라운드 작업 알림을 폰에서도 숨깁니다.
- 릴리스 판 실행 파일에 빌드한 컴퓨터의 폴더 경로가 남지 않습니다.
- **좁은 칸에서 그룹 탭이 옆 탭 · `+` 위에 겹치거나 지금 보는 탭이 잘리던 것**을 고쳤습니다. 탭은 최소 폭까지만 줄고, 넘치면 탭 줄만 가로로 스크롤합니다.
- 맨 위 줄의 떼어 낸 윈도우 칩과 첫 칸의 그룹 탭이 겹치던 것을 고쳤습니다.
- Codex 계정 조회가 잠깐 실패하면 Codex 가 모델 순위에서 빠지던 것을 고쳤습니다.
- 모델 이름 `Opus` 가 `Opu초` 로 보이던 것을 고쳤습니다.
- 편집기의 오류 밑줄이 보이지 않던 것을 고쳤습니다.
- 확인 없이 지우거나 쓰던 내용을 잃던 곳에 확인을 넣었습니다.

## [0.1.21-ko.0.1.7] - 2026-12-20

비공식 한국어 판입니다.(원본 0.1.21 위)

### New
- **로그인하지 않은 대화 탭은 입력 칸 위에 로그인 안내를 띄웁니다.** 로그인할 때까지 보내지 않고, 로그인하면 같은 대화로 이어 갑니다.
- **답 글의 링크를 누르면 웹은 브라우저로, 로컬 파일은 파일로 엽니다.** dmg · zip 은 Finder · 탐색기에서 보여 줍니다.
- 폰 · 브라우저로 보기의 사용성을 PC 에 맞췄습니다.(보내기 · 중지 · 대기열 · 지금 보내기)
- 답의 복사 단추를 하나로 합쳤습니다. 코드 블록이 있으면 코드만 복사합니다.

### Fixed
- **트랙패드로 누를 때 링크가 열리지 않던 것**을 고쳤습니다.
- 중지한 뒤 앱을 다시 켜면 끝난 도구에 승인 카드가 되살아나던 것을 고쳤습니다.
- 윈도우에서 다른 모델에 맡기기가 역할 템플릿 대신 명령을 바로 띄워 동작합니다.
- 윈도우(ARM64)에서 앱이 켜져 있어도 설치 · 업데이트가 됩니다.
- 내용 칸의 왼쪽 위 모서리와 탭이 곧게 이어집니다.
- 앱 이름을 원본과 같은 Herdr 로 되돌리고, 윈도우 아이콘도 색을 반전했습니다.

## [0.1.21-ko.0.1.6] - 2026-12-19

비공식 한국어 판입니다.(원본 0.1.21 위)

### New
- **같은 와이파이 · 핫스팟에 있는 폰 · 태블릿의 브라우저로 에이전트를 보고 일을 시킵니다.**
- 맥 dmg 와 윈도우 zip 을 올리는 배포 스크립트(`scripts/release-ko`)를 추가했습니다.
- 쓰지 않고 끝난 맡김은 `안 씀` 으로 적고, 결과가 덜 적힌 맡김은 넘길 수 있습니다.

### Fixed
- 계정 · 모델 조회가 잠깐 실패해도 에이전트 목록을 유지합니다.

## [0.1.21-ko.0.1.5] - 2026-12-18

비공식 한국어 판입니다.(원본 0.1.21 위)

### New
- **윈도우에서도 대화 탭을 중계로 실행합니다.**
- 대화 목록에서 대화를 보관하고 삭제합니다.
- 활동 줄을 누르면 그 답으로 이동합니다. 닫힌 대화는 새 탭으로 엽니다.
- 윈도우용 설치 스크립트와 플랫폼 문서를 추가했습니다.

### Changed
- 대화 기록과 다른 에이전트로 이어 하기가 `sh` · Python · `sqlite3` 없이 맥과 윈도우에서 같게 동작합니다.
- 모델 등급 이름을 최상위 · 표준 · 경량 · 초경량으로 바꾸고, 등급별 탐색 진행과 결과가 빠진 맡김을 보입니다.
- 한도에 닿으면 다음 계정으로 옮기는 설정을 계정 메뉴의 켜기 · 끄기 스위치로 바꿨습니다.
- 답을 복사하면 마크다운 기호를 뺀, 화면에 보이는 글이 복사됩니다.

### Fixed
- 윈도우에서 npm 으로 설치한 에이전트 실행 · 하위 프로세스 정리 · 설치 스크립트를 고쳤습니다.
- 턴 기록의 기다린 시간 · 대기열 · Gemini 에 그림만 보낸 메시지를 바르게 셉니다.

## [0.1.21-ko.0.1.4] - 2026-12-17

비공식 한국어 판입니다.(원본 0.1.21 위)

### New
- **탭을 새 OS 윈도우로 떼어 내고, 끌어서 메인 윈도우에 다시 넣습니다.**
- 닫은 탭 다시 열기 · 예약 자동화 · PR/CI 연동을 추가했습니다.
- **에이전트마다 계정을 여러 개 둡니다.** 대화 되감기 · 메시지 대기열 · 변경 사항 검토 메모도 추가했습니다.
- **맡길 모델을 공식 자료 · 독립 벤치마크 · 맡긴 결과로 고르고**, 모델 탭과 설정 › 모델에 보입니다.
- 대화 목록에서 대화를 복제합니다.
- 창의 탭을 끌어 맨 위 줄에 놓으면 새 탭으로 엽니다.

### Fixed
- 떼어 낸 윈도우를 누르면 입력이 사라지고 화면이 흔들리던 것을 고쳤습니다.
- 승인 카드가 보이지 않던 것과, 대화 목록에서 다시 연 대화가 권한 모드를 잃던 것을 고쳤습니다.
- 대화 끝남 알림이 두 번 오던 것을 고쳤습니다.
- 명령 팔레트 · 단축키 도움말 · 대화 찾기에서 화면에 보이는 한국어 이름으로도 찾습니다.

## [0.1.21-ko.0.1.3] - 2026-12-16

비공식 한국어 판입니다.(원본 0.1.21 위)

### New
- **Claude · Codex · Gemini 를 VS Code 확장처럼 대화 탭으로 씁니다.**
  - 대화는 `hc` 터미널에서 실행됩니다. 대화 목록 · 모델과 추론 수준 고르기 · 계정 바꾸기 · 파일 첨부 · 턴별 토큰과 금액이 있습니다.
- Claude 에서 진행하던 대화를 Codex 나 Gemini 로 넘겨줄 수 있습니다.(반대 방향도 됩니다)
- 대화 탭의 에이전트가 설치 · 로그인된 다른 회사 모델을 하위 에이전트로 부릅니다.
- **VS Code 처럼 칸마다 탭 그룹을 두고, 탭을 끌어 합치고 나눕니다.**
- 왼쪽 메뉴에 스페이스 · 파일 · 대화 탭을 둡니다.
- 파일 패널에서 PDF 를 미리 봅니다.
- 나눈 줄을 두 번 누르면 5:5 로 맞춥니다.

### Changed
- 탭이 하나면 탭 줄을 맨 위 한 줄로 보입니다.
- Power Tools 모드(탐색기 · Git 패널 · 편집기 · 검색) 화면을 한국어로 번역했습니다.

### Fixed
- 재부팅 뒤에도 대화 설정과 세션을 되살립니다.

## [0.1.21-ko.0.1.2] - 2026-12-15

비공식 한국어 판입니다.(원본 0.1.21 위)

### New
- **편집기에 언어 서버를 붙여 오류 밑줄 · 정의로 이동 · 설명 보기 · 자동 완성을 씁니다.** Dockerfile · Helm · Java 등 22개 언어입니다.
- 약 200개 언어의 코드에 색을 칠합니다.
- 고른 폴더로 새 스페이스를 여는 `폴더 열기` 를 추가했습니다.
- 설정 › 화면에서 언어를 고릅니다.
- 마크다운 파일을 미리보기로 엽니다.

### Changed
- 한국어 판은 색을 반전한 아이콘을 씁니다.
- 한국어 번역을 전체 검토하고 빠진 글을 채웠습니다. 중국어 번역은 뺐습니다.

## [0.1.21-ko.0.1.1] - 2026-11-27

비공식 한국어 판입니다.(원본 0.1.21 위)

### New
- **화면을 한국어로 봅니다.**
  - 입력 칸 안내와 틀 안의 글까지 번역하고, 언어 설정 방법을 문서에 적었습니다.
- 화면의 글을 번역하는 기능과 중국어 번역을 추가했습니다.

## [0.1.21] - 2026-12-08

### New
- **Overflowing tabs show hidden-tab counts instead of a scrollbar.** Click the count on either side to jump straight to hidden tabs.
- Choose how Herdr updates in Settings › Updates (Automatic, Notify only, or Off), or turn off self-updates with HERDR_APP_NO_UPDATE=1. On macOS, Finder/Dock and Homebrew cask installs can set "updates": "off" in settings.json. (#207)

### Fixed
- **Scrolling and typing no longer freeze on macOS** when terminals or mods draw rapidly. (#1755, thanks @hugompham)
<!-- only macos -->
- **Mouse wheel and trackpad scrolling stay smooth** in busy full-screen programs.

## [0.1.20] - 2026-12-03

### Fixed
- **Tab bars and key bars at the edge of full-screen programs no longer look twice as tall.** OpenCode, htop, Vim and man showed their colors stretched into the space around the terminal.
- On Windows with WSL, opening a worktree is faster, shows the real error when something goes wrong, and no longer runs commands in the wrong folder when a space's folder is gone.

## [0.1.19] - 2026-12-03
<!-- spotlight -->

### New
- **A new look for the Herdr layout.** Tab, header and program are one surface, and its color follows the program you run. Pane headers show the folder and branch, and full-screen apps go edge to edge. The status row is gone; agent counts sit in the Agents heading.
![Switching from btop to Vim in the new layout](https://media.herdr.dev/0.1.19/layout.webp)
- **Spaces keep their color dots, or show letters.** Switch in Settings › Look › Space marks.
![Spaces with color dots, and the same spaces with letters](https://media.herdr.dev/0.1.19/space-marks.webp)
- **Run your terminals in WSL.** Pick a distro under Settings › Machines and restart. Your terminals, agents and files live on Linux, and Herdr stays a Windows app. (#872, thanks @hayatosc)
<!-- only windows -->
![Picking Ubuntu under Settings, then a shell running in WSL](https://media.herdr.dev/0.1.19/wsl.webp)
- Hebrew and Arabic read in the right order in terminals when you set terminal_rtl to true in settings.json. (#1199, thanks @barnuri)
- Settings › Look also sets pane gaps, what the sidebar button does (fold to a rail or hide), and whether an agent's helpers start folded.
- **For layout and mod authors.** Layouts can declare their own options in Settings › Look, round corners and pane frames, and embed a bare Files or Changes. Mods can read terminal rows, select exact ranges, send keys and see when an agent's state changed.

### Fixed
- **Agent tabs follow the program that's running,** and go back to the shell's name when it exits. (#1447, thanks @yurii-merker)
- Two Herdr windows on the same machine arrange new terminals the same way.
- If your settings file can't be saved, Setup still uses the herdr-core you picked and leaves the file as it was.
- Full-screen programs fill the pane's edges, and short highlights stay out of the padding.
- Kitty images honor their placement offsets and stacking.
- Terminal search results stay on one line, narrow windows keep the tab and window controls visible, and clicking a button dismisses its tooltip.
- Dim text is easier to read in light themes, and shortcut labels look the same everywhere.

## [0.1.18] - 2026-11-24

### New
- **Shift+click extends a terminal selection,** like in other terminals. (#1409, thanks @nathankim0)
- **Fade the panes you're not in.** A layout sets how much with veil on its pane frame. (#701, thanks @jaklimoff)
- **Bold text can have its own weight:** font_weight_bold in settings.json or a layout. (#1186, thanks @Rinai-R)
- **Jump to an agent by its place in the list** with agent.select. (#1176, thanks @martintrifunov)
- Agents read your own notes in AGENTS.local.md in your Herdr folder, and Herdr never overwrites that file. (#1090, thanks @darkwebber)
- For mod authors, a lot more to build with:
  - Add entries to the command palette. (#1354, thanks @Mharlin)
  - Open the system file picker with pickFiles. (#1385, thanks @Srv-02)
  - Read and highlight what someone selects in a text view, and pause work while the window is hidden. (#1265, #1320, thanks @bkegley and @melnychuk)
  - Read where a list is scrolled, follow a drag outside its element, and handle the mouse's back and forward buttons. (#971, #523, #1142, thanks @jaklimoff, @bborn and @davonium)
  - Editors: switch soft wrap, set the tab width, color Markdown, and give back focus with blur(). (#1077, #1256, #1316, #1257, thanks @JinJieBeWater, @chasereyn and @Ituking)
  - Show HTML inside Markdown as plain text, get line and column for clicked file links, and color dividers on hover. (#1073, #1237, #1041, thanks @aetoskevin, @barnuri and @jlopezlira)

### Fixed
- **Closing a tab no longer ends agents started with --outlive-parent,** or the spaces showing them.
- **Files and Changes use far less CPU on big repositories.** They share one git scan, slow down when scans are expensive, and stop while the window isn't focused.
- **Remove worktree stops the space's programs before it deletes the folder,** so running dev servers can't leave a half-deleted checkout behind. (#1430)
- **The Files panel opens files on remote Windows machines again.** 0.1.17 showed every file as unavailable when Git was installed there.
- **Starting Herdr from a terminal with herdr-app & no longer freezes it.** (#1291, #1295, thanks @archit15singh)
- On WSL and other desktops without a primary selection, middle-click pastes the clipboard again.
- A zoomed tab unzooms when it's back to one pane. (#1424, thanks @jaklimoff)
- Ctrl/Cmd-clicking a file link with a line range or a #L anchor opens the file. (#1422, thanks @Ituking)
- A space name that starts with an emoji shows the whole emoji as its avatar, skin tones and flags included. (#1394, thanks @Srv-02)

## [0.1.17] - 2026-11-22
<!-- spotlight -->

### New
- **Choose what a Ctrl/Cmd-click does.** A mod can take over clicks on links and file paths in your terminals. Open localhost links through your SSH tunnel, jump to file.rs:42 in the Neovim you already have open, or show a screenshot in a pane. Ask your agent to write one for you. (#228, #1203)
- **Resize panes from the keyboard.** Add pane.resize to keys.json, for example on Ctrl+Alt+arrows. (#1087, thanks @darkwebber)
- **Name your panes.** Rename is at the top of the pane menu. (#1086, #1160, thanks @darkwebber and @abhijit-s)
- Cursor and VS Code remote links open when you Ctrl/Cmd-click them. (#998, thanks @martintrifunov)
- The file preview and the Changes diff use your terminal font size. (#648, thanks @carun)
- For mod authors: a layout turns link mods on with link_handlers, scripts can name panes with pane.rename, and copies of a mod with the same props now share localStorage.

### Fixed
- **A mod or layout with a dot, colon or emoji in its name no longer crashes Herdr.** Before, it crashed every time that mod or layout opened, startup included.
- **Remove worktree checks before it closes anything.** It refuses a main checkout and tells you when a worktree is locked.
- **The Changes panel keeps up when you switch spaces,** even if the last repository was slow or a file preview got stuck. (#1253)
- **A mod waiting on a TCP connection no longer freezes the whole window.** Saving it reloads in a moment instead of several seconds. (#1234)
- **Toasts show the whole message,** long errors included, and scroll if it doesn't fit. (#782, thanks @Danipulok)
- Keeping a peeked agent from another machine puts it in a space on that machine. (#1165, thanks @DeevsDeevs)
- In the agents list, a sub-agent you kept as a pane shows its own "done", names keep an emoji at the start, and the rail marks the agent you're on. (#1004, #1141, #969, thanks @martintrifunov, @eatnows and @jaklimoff)
- The command palette only offers themes that fit your light or dark window. (#1120, thanks @Fiyxxx)
- A text field in a dialog keeps the keyboard when you come back to it. (#1089, thanks @darkwebber)
- A repository kept as project/.bare is named after the project. (#1001, thanks @mfassaie)
- Agents start and show up under shells like nushell, and NixOS wrappers stay first on PATH. (#240, #686, thanks @gek0v)
- Pasting an image or files into a terminal on another machine shows "Sending" while it's on the way.
- After a mod reload, the app log says which of its tasks were cut off. (#1034, thanks @tjbtiller)
- The status bar says "1 agent", and Split down has its own icon. (#982, #996, thanks @henrik and @nhat251)

## [0.1.16] - 2026-11-14

### New
- **On macOS, Herdr has a full menu bar.** File, Edit, View, Window and Help, each item running the same command as its key, and showing your own shortcut when you changed it in keys.json. Cmd+M minimizes the window (if you edited keys.json, add `"cmd-m": "window.minimize"` yourself). (#783, #902, thanks @franklintra and @Zihao-Qi)
- **On macOS, Cmd+A selects all text in a terminal,** as in Terminal.app and Ghostty (if you edited keys.json, add `"cmd-a": "terminal.select_all"`). Elsewhere `terminal.select_all` can be bound in keys.json. (#871)
- **Terminal text weight is a setting:** `font_weight`, also in Settings and in a layout. Text looks as before unless you change it; lighter weights look closer to Ghostty. Bold stays bold. (#332, #134, thanks @abhijit-s)
- **Line height, letter spacing and scroll speed are settings,** also in the Settings window: `terminal_line_height`, `terminal_cell_width` and `terminal_scroll_speed`. (#962, thanks @glappen)
- **Copy on select can be turned off:** `"copy_on_select": false` in settings.json. (#656, thanks @martintrifunov)
- **New worktree can put checkouts in a folder you choose:** `worktrees.directory` in settings.json. The default stays `~/.herdr/worktrees`. (#1011, #855, thanks @SabotageAndi)
- **A layout can blur the desktop behind a see-through window** with `window_blur`. (#702, thanks @jaklimoff)
- Mods can make files and folders draggable into a terminal (`drag_paths`), which types their paths there. (#320, thanks @youpele52)
- **Goose, oh-my-pi (omp) and Cursor's agent** show with their own icon and name and start from the new agent menu. (#544, #730, #728, thanks @jespada, @fang2hou and @yankewei)
- When a remote Linux machine would stop your agents once you disconnect, Add machine and Settings > Machines say so, with the one command that fixes it (needs herdr-core 0.1.21).
- Mods can select terminal text from the keyboard, for a copy mode: `terminal.select`, `terminal.adjust_selection` and the selection in `focused()` and `terminals()`. (#360, thanks @guillaume86)
- Mods can set the window title, hear a trackpad pinch (`on_pinch`), and read and replace a script editor's selection. (#681, #788, #923, thanks @emma-campbell, @c3nx and @BernardMora)
- Mods can stop a folder watch they no longer need. (#878)
- Mods can read how far each terminal pane is scrolled (`panes()` `scroll`), for example to draw their own "jump to bottom" button. (#1015, thanks @enesbala5)
- Mods can tell when `herdr-app check` is loading them (`checking()`), to skip starting helpers or writing files during a check. (#1033, #927, thanks @tjbtiller)
- On macOS, mods can put a badge on Herdr's Dock icon with `setBadge`, for example how many agents need you. Herdr sets none by default. (#1027, thanks @danicrg)
- `space.new` and `tab.new` can open without taking the focus. (#602, thanks @claytonfaria)
- `tab.move` can step a tab left or right (`by: -1` / `by: 1`), so keys.json can bind it directly. (#1040, #1003, thanks @sundarshahi)

### Fixed
- **Editing a mod many times no longer breaks every mod.** The mod engine used to run out of memory after a few hundred reloads, and mods that failed to load then stayed broken until Herdr restarted. (#760, #1020, thanks @chanyang721 and @tjbtiller)
- **Underlines draw in their style and color:** curly, dotted, dashed and double, as editors use for diagnostics. (#984, thanks @CptnKirk)
- **Images drawn by Neovim no longer show a thin line at every row.** (#985, thanks @Brusdeylins)
- **A tab Herdr named itself follows its agent's session title,** like the agents list, so a renamed Claude Code or omp session shows in the tab bar. A name you gave the tab stays. (#737, #618, #1031, thanks @chasereyn)
- **Pane navigation keys work while a pane is zoomed;** the zoom follows you to the next pane. (#968)
- **Zooming a pane gives it the keyboard.** Zooming a pane from its header or `pane.zoom` used to leave the keyboard on the pane it hid, so closing a pane could close the hidden one. (#1058, #1057, thanks @jaklimoff)
- **On Windows, agents and terminals start when PowerShell 7 isn't on PATH,** together with herdr-core 0.1.21 or newer (Herdr updates the core for you). (#967)
- **Middle-click no longer pastes the clipboard by accident on macOS:** it does nothing there, like Ghostty. On Linux it pastes your last selection, as other Linux terminals do, even with copy on select off. (#1025)
- **Scrolling over the tab bar moves one tab at a time.** A trackpad flick used to jump several tabs, so you could end up typing to the wrong agent. (#812, thanks @iyansr)
- Letters sit centered in their cells as in Ghostty. (#881, thanks @abhijit-s)
- Many folder watches no longer get stuck at the 64-folder limit after mods close or layouts switch. (#878)
- New worktree gives branches with non-Latin names (Korean, Chinese, Hindi, emoji) their own folder, instead of checking out into the repository's folder. (#1044)
- The Spaces sidebar stays responsive with many repositories, and one failed git check no longer makes a repository's worktrees lose their grouping. (#856, #857, thanks @Soph and @ibarsi)
- Selecting text in one mod no longer extends into the mods around it.
- A damaged saved value no longer makes the sidebar, tab bar or agents list disappear. (#1028)
- Agents started from + work when your shell is one Herdr doesn't know, like nushell.
- On macOS, agents started from + in fish show their name and icon. (#786, thanks @zztalker)
- When an update can't be put in place, Herdr says why (on Windows: close Herdr's terminals or restart) instead of "no update is ready yet".
- A core installed by a package manager is no longer updated by Herdr; Settings says a newer version is available so you can update it there. A core update error can be dismissed.
- Zooming no longer drops settings Herdr doesn't know (like mods' own keys) from settings.json.
- Add machine lists the machines you already added in their own section.
- The Settings window never overwrites a settings.json it can't read. (#411, thanks @abhijit-s)
- An unnamed tab is named after its program. (#892, thanks @akijakya)
- The spaces list keeps the active space in view, and long space names use the sidebar's width. (#977, #865, thanks @w4rc0n and @SiliconKaiser)
- A dropped file on another machine's terminal says why it wasn't sent, and mods asking for hc use the core Herdr found. (#811, #825, thanks @sundarshahi)
- `herdr-app shot` shows the current frame even when the window isn't being drawn, instead of an old one. (#1047, thanks @minatoaquaMK2)
- Text fields paint their selection in the theme's selection color. (#768, thanks @martintrifunov)
- An agent title starting with a bracket keeps it. (#935, thanks @fryorcraken)
- The Herdr 98 date and time dialog works. (#940, thanks @renny-ren)
- Mods: `tab.move` with a pane id fails instead of crashing Herdr, and a list's `scroll_to_bottom` lands on the last row. (#752, #973, thanks @abhijit-s and @jaklimoff)

## [0.1.15] - 2026-11-10

### New
- **Terminal rows are as tall as in Ghostty.** Herdr used to add about 15% extra space to every line, so the same font looked looser than in other terminals. Rows are now sized from the font itself, at every zoom and font size, and more lines fit on screen. (#66)
- **A layout can choose the mod that shows notifications:** `"toast": "<mod>"` in the layout. The shipped toast is unchanged. (#364, thanks @ngotchac)
- Mods can scroll a normal scroll area to one of its children: `ScrollHandle.new()`, `.track_scroll(handle)` and `handle.scroll_to_item(index)`.
- Mods: `knownAgents()` now rejects when the check itself fails, instead of reporting every agent as not installed.

### Fixed
- **On macOS, files and screenshots can be dragged into a terminal.** Dropping a file from Finder works right after typing, and the floating screenshot thumbnail (Cmd+Shift+4) attaches to Claude Code and other programs. (#654, #709, thanks @EliaTogni and @rqres)
- **On macOS, the + menu no longer shows every agent as "not installed" right after login or a restart,** and `herdr-app check` works then too. When Herdr can't check, it says so instead of calling agents missing.
- **On macOS, reopen older terminals once.** Terminals opened before herdr-core 0.1.20 can still end when Herdr quits, and this update quits Herdr once. Once herdr-core is 0.1.20 or newer (Settings > Updates shows it), close and reopen those terminals, or restart your Mac, and they are safe from then on.
- **On Linux, Herdr opens on a fresh Ubuntu 26.04 or Fedora 45.** It no longer needs the X11 keyboard library on Wayland. (#839)
- **A terminal printing a lot of output no longer freezes the whole window.** (#748)
- **An agent you come back to leaves "done"** in the agents list.
- With many tabs, the tab bar scrolls to the active tab. (#802)
- Coming back to a terminal that another device (your phone) resized takes its size back when you click it or switch to its tab or space, not only when you type.
- The Spaces sidebar groups worktrees right away in large repositories (seconds before).
- The Open worktree dialog takes the keyboard after a slow first load. (#798, thanks @ilstar)
- Creating a worktree on this machine while a terminal on another machine is focused no longer fails and leaves the space out of the sidebar.
- Playing a GIF or other animated image in a terminal uses far less memory, and gives it back when the image leaves the screen. (#560)
- Settings: the font list stays inside the window, and Add machine shows login instructions you can copy.
- Layout terminal blocks stay in place when the connection to their terminal drops. (#761)
- Dragging a block that is squeezed very small no longer crashes Herdr.
- On Windows, clicking into an ssh or tmux terminal no longer sends a stray drag that changes its selection. (#759)
- Ctrl and Alt held during a mouse click or scroll, and Shift during a scroll, reach programs that track the mouse. Shift+click still selects text.
- The picker's earlier rows can be reached with the keyboard.
- The wide CJK space (U+3000) is drawn when the font has a glyph for it. (#777)
- A sub-agent on another machine shows under its parent in the agents list.
- A bottom pane header draws its divider above the header. (#712, thanks @Zihao-Qi)
- An agent's spinner after a title prefix no longer shows in its name. (#626, thanks @namastex888)
- An agent title that is a folder no longer replaces the tab's name. (#740, thanks @chasereyn)
- Clicking the "Esc" hint in a dialog closes it. (#690, thanks @VinhLe1410)
- Mod icons load when the mod folder is a link. (#427, thanks @ngotchac)
- The Changes diff keeps tab indentation. (#366, thanks @sundarshahi)
- From this version on, Herdr keeps space and tab details that a newer Herdr saved on the same machine, and saved files keep their permissions. (#729, #722, thanks @abhijit-s)
- On Windows, updates apply when Herdr was started from its install folder, file links with encoded characters open, and Add machine lists every host from a wildcard `Include`. (#673, #663, #672, thanks @sundarshahi)
- On KDE Plasma, the Herdr icon shows right after install. (#703, thanks @okurmustafa)


## [0.1.14] - 2026-11-08

### New
- Settings > Add machine tells you what to run when a machine needs a password, a new host key or herdr-core installed there, instead of opening a setup terminal. Once you've added it yourself, the list shows it as added.
- Mods can swap two panes by id with `pane.swap`. (#665, thanks @sQVe)
- Kimi Code gets its own icon. (#647, thanks @SuTang-vain)
- Mods can give `exec` a timeout: `exec(cmd, args, { timeout })` in milliseconds, up to 10 minutes (30 seconds by default). Opening a worktree in a large repository uses it.

### Fixed
- **Mods no longer all break at once after a while.** Opening Settings, the palette or a picker, or switching layouts, slowly filled up the mods' memory until every mod showed "This view could not be re-rendered". Mods also open faster now. For mod authors: the top of a mod's file now runs once and is shared by all its copies; keep per-copy state in the class.
- **On macOS, `herdr-app check` no longer leaves a second Herdr icon in the Dock.** Quitting that icon, or switching Herdr off under Background App Activity in Settings, ended every terminal. (#398, thanks @revofusion)
- Cmd+W and Cmd+Shift+W with Settings, the palette or a picker open close that window, not the terminal behind it.
- A pane that opens while the window is still laying out shows all of its output: a long line could lose its end, on screen and when copied.
- Layouts you've edited by hand keep all their pieces when a terminal in them ends or can't be reached.
- Two agents in one tab show their own names in the agents list.
- Codex started from the + menu keeps its own session, so closing one Codex no longer ends the others. This needs Codex 0.156 or newer. (#657, thanks @martintrifunov)
- On Windows, the + menu no longer marks installed agents as not installed.
- When Herdr can't reach a running core, it says why and how to fix it, instead of showing the install screen.
- On Linux with fcitx4, Chinese and other input methods keep working. (#558, thanks @SailorMoonQ)
- On Linux, the input method keeps working after switching windows.
- On KDE, the window no longer opens tiny. (#601, thanks @zdziejowski)
- New terminals start in the right folder when you open several at once, and start in your home folder when the folder they'd inherit is gone. (#511, thanks @JJLiebig)
- Zooming into a pane while moving between agents shows the right pane. (#568, thanks @martintrifunov)
- A kept sub-agent shows once in the agents list, under its parent. (#539, thanks @mertkaradayi)
- Toasts name agents by their proper name. (#530, thanks @thuanlm215)
- Find highlights all of a wide character. (#587, thanks @chanyang721)
- Clicking in a program that takes the mouse clears your selection. (#369, thanks @sundarshahi)
- The Changes list fills its panel and scrolls to every changed file. (#474, thanks @shadownrx)
- The palette scrolls past group titles, and shows ⌘ only on macOS. (#531, thanks @patrick-xin; #478, thanks @JJLiebig)
- Dialogs, the confirm dialog and Settings look right: sized to their content, rounded corners, layout previews and long theme names stay in their cards. (#593, thanks @karlAlnebratt; #570, #437, #621, thanks @martintrifunov; #457, thanks @yankewei)
- The sidebar rail's items line up. (#453, thanks @log4b)
- Pressing rename again closes the rename prompt. (#569, thanks @martintrifunov)
- Idle windows no longer wake every mod 20 times a second. (#548, thanks @abhijit-s)
- `herdr-app check` no longer touches the running app's shared mod state. (#516, thanks @JJLiebig)
- The terminal menu leaves out pane items where there's no pane, and mods see which terminal has the keyboard. (#553, #554, thanks @thuanlm215)

## [0.1.13] - 2026-11-04
<!-- spotlight macos -->

### New
- **On macOS, programs in your terminals can reach your local network and use the microphone.** Herdr's core is now its own app, Herdr Core: macOS asks once for each (the network prompt may say herdr-core), click Allow. Terminals opened before this update need to be reopened once. Node, Copilot or a model server on another machine connect; voice input works. (herdr-core#100)
- **Find in a terminal.** Cmd+F on macOS, Ctrl+Shift+F on Linux and Windows searches the screen and its history. If you've edited your keys.json, add "cmd-f": "terminal.search" (or "ctrl-shift-f") to its terminal section yourself. (#436, thanks @SOUMITRO-SAHA)
- Terminal panes show a scroll thumb you can drag. (#428, thanks @msly)
- Programming ligatures, off by default: set font_ligatures to true in settings. (#244, thanks @ruilopesm)
- Mods and agents can scroll a terminal's history with terminal.scroll, and keys.json can bind a command with arguments. (#455, thanks @sQVe)
- dsh-tui agents have their own icon and start from the new agent menu. (#335, thanks @tsonglew)

### Fixed
- Programs start at the size of their pane, so the first screen of an agent isn't drawn at the wrong width.
- On Windows, Nerd Font icons show again.
- On Windows, links with an = in them open in the browser.
- On Windows, agents and the Files panel work on remote Windows machines.
- On Windows without a GPU, Herdr uses far less CPU. (#424, thanks @kiote)
- On Windows, OneDrive folders and paths with curly quotes open in Files. (#354, thanks @chanyang721)
- Ctrl+[, Ctrl+I, Ctrl+M, Ctrl+_ and Ctrl+- reach programs as they do in other terminals.
- Cmd+C reaches the program when nothing is selected. (#319, thanks @sllrs)
- The agents list no longer breaks with "This view could not be re-rendered" on busy setups. (#485, thanks @mike-north)
- Open worktree no longer breaks in repos with many worktrees. (#486, thanks @martin-ro)
- Switching back to the tab from a home page gives the terminal the keyboard again. (#484, thanks @ngotchac)
- Cmd+1 to 9 follow the order of spaces in the sidebar.
- The pane focus ring shows only where the keyboard really is.
- Shortcut keys work right after start, even with no space open.
- The shortcuts overlay closes with the same key, and Ctrl+? opens it on Linux.
- Wide fallback symbols like 🕹 fit their cell instead of covering the next one. (#468)
- Braille dots are spaced evenly. (#351, thanks @leoscricca)
- On Linux, no light flash when Herdr starts on a dark desktop. (#225, thanks @claytonfaria)
- On Wayland with several seats, the mouse and keyboard work. (#123)
- Tabs you're not looking at resize with the window. (#340, thanks @imakil195)
- Mods see when the window loses and gets focus. (#350, thanks @ngotchac)
- The font picker no longer crashes on some fonts. (#316, thanks @ruilopesm)
- The command palette scrolls smoothly. (#348, thanks @patrick-xin)
- Add machine lists hosts from Include files in ~/.ssh/config. (#328, thanks @ashrodan)
- Selected text in mod text views stays readable.

## [0.1.12] - 2026-11-02
<!-- spotlight macos -->

### New
- **On macOS, your agents now run fully apart from the app.** Close Herdr, quit it, update it: your agents keep running. Agents already running pick this up the next time they start.
- On macOS, the system may ask once if **herdr-core** can access a folder like Documents. That's Herdr; click Allow.
- On macOS, Settings > Keyboard chooses what Option does: Alt, typing characters like á and €, or left or right Option as Alt.
- A machine that was rebuilt or replaced shows "rebuilt · Connect" in the sidebar: one click connects to the new one.
- Seen and pinned agents are shared between Herdr windows and the phone app.
- Mods can take the keyboard, so moving focus can land on them. (#283, thanks @Osc100)
- PiG agents have their own icon. (#299, thanks @balcsida)
- Add machine takes a port, like `can@server:2222`.

### Fixed
- On Linux, color emoji show in color instead of blank (Fedora's emoji font).
- Emoji like ✍️ and ❤️ take two cells and draw in color. (#287, thanks @occultsound)
- On macOS, programs in Herdr terminals can ask for the microphone, camera and to control other apps. (#137, thanks @shivanandasai-altir; #252)
- Agents on another machine find the commands their shell setup puts on PATH. (#262, thanks @tajchert)
- New spaces open on the machine you're looking at.
- Horizontal scrolling reaches programs like vim and less.
- Clicks work in Textual apps.
- btop's braille graphs draw without gaps.
- Nerd Font icons use your terminal font.
- Rounded corners and dashed lines in boxes draw like Ghostty. (#255, thanks @occultsound)
- Herdr uses less CPU with many busy agents.
- A big project no longer makes the folder watcher burn a CPU core. (#263, #257)
- Mod pictures and icons update when their file is saved.
- Moving focus back into a split returns to the pane you came from. (#304, thanks @sundarshahi)
- Unnamed tabs show what their agent is doing in the agents list. (#281, thanks @sundarshahi)
- A new tab with no space open starts a space. (#303, thanks @sundarshahi)
- Files marks the files inside a new folder, and opens folder symlinks. (#309, thanks @Nagell; #301, thanks @azaeldrm)
- Lists in mods follow the zoom. (#296, thanks @Calonca)
- The + menu shows your agents right away. (#251, thanks @shellscape)
- Grok shows its own icon. (#293, thanks @Zynoo71)
- A malformed command can't close the tab you're on. (#297, thanks @chanyang721)
- On Linux, Ctrl+Insert and Shift+Insert copy and paste in new installs; add them to your keys.json to get them on an existing one. (#258, thanks @dr-moreira)
- In full screen on macOS, the sidebar header lines up. (#261, thanks @runkids)
- On Windows, file names in Korean, Chinese and other languages show and open in Files. (#236, thanks @loonslo)
- On Windows, Esc then Ctrl+C reach the program as two keys. (#162, thanks @JJLiebig)
- In Git Bash on Windows, the installer points to the PowerShell one. (#238, thanks @sundarshahi)

## [0.1.11] - 2026-10-31

### Fixed
- The window no longer freezes or spikes the CPU for seconds at a time while mods run.
- Programs get the new colors right away when you change the theme or switch light and dark. (#122, thanks @geoqiao)
- On macOS, Vietnamese input methods like OpenKey, DauKey and Gõ Nhanh type in terminals. (#230, thanks @emizuki)
- Links a program breaks across lines open with Cmd+click. (thanks @pdeveltere)
- Editing the theme you're using repaints the window. (thanks @shawnyeager)
- Mod tooltips show in embedded windows. (thanks @ruilopesm)
- Opening the palette or a popup again closes it instead of stacking another. (#151, thanks @ruttybob)
- The status bar shows your real palette key. (#150, thanks @ruttybob)
- The Go-to popup keeps the selected row in view. (#152, thanks @ruttybob)
- No empty strip under the agents list in a wide sidebar. (thanks @kaofelix)
- A failed update check no longer says "Up to date". (#186, thanks @weichieh0204)

## [0.1.10] - 2026-10-30

### Fixed
- Images that Claude Code, yazi and other programs draw with kitty placeholders show up instead of rows of boxes. (#110)
- Images are the right size and sharp on Retina and other HiDPI screens. (#70, thanks @wpdmitry)
- Hover effects work in Claude Code and other programs that track the mouse.
- A drag that starts in another pane no longer reaches nvim or tmux, and a drag inside one keeps working when you let go outside it.
- Dragging a selection past the top or bottom of a terminal scrolls it.
- Closing a tab or space no longer brings its terminals back as unnamed tabs for a moment. (#108)
- The + menu starts agents with 1 to 9 while it's open, and shows your own shortcuts. (#102, #133, thanks @notHuman9504)
- Add a machine lists every host in your SSH config and shows the install prompt on top. (#95)
- Your own alert sounds play, and sound changes apply without a restart.
- A layout block that shows the focused agent stays in your layout when that agent ends.
- The Files panel keeps your open folders and preview when you switch spaces. (#86, thanks @ruilopesm)
- Dragging a space in the sidebar shows where it will land. (#114, thanks @takahashi-seiryu)
- Long agent titles cut off before the pin and the time. (#127, thanks @rashim2104)
- The + above Spaces lines up with the sidebar button. (#121, thanks @weskor)
- On macOS, a slow mouse wheel scrolls terminals. (#80, thanks @juanibiapina)
- On macOS, Cmd+V pastes copied files and screenshots into agents. (#105, thanks @WesleyBLDC)
- On macOS, Cmd+Shift+[ and ] switch tabs, and other Shift+punctuation shortcuts work.
- On macOS, Option types [ ] { } on ABC-QWERTZ and ABC-AZERTY.
- On macOS, Vietnamese Telex and other input methods compose. (#93)
- On macOS, keys typed with Fn held, like Fn+Esc for a backtick, reach terminals.
- On macOS, agents started from the + menu load your login setup, like Homebrew's PATH.
- On Windows, Ctrl+V pastes text, like Windows Terminal.
- On Windows, the Files panel opens folders with spaces or parentheses in their path. (#130)
- On Windows, the window buttons line up and stay crisp at every display scale.
- On Linux, Chinese typed through fcitx or ibus on X11 comes out right. (#97)
- On Linux, accent keys no longer type a stray character first. (#87, thanks @ruilopesm)
- On Linux, right-clicking a tab no longer opens the window manager's menu too. (#79, thanks @dev-gvs)
- `terminal.open` with a command starts in the folder you give it.
- `herdr-app check` no longer crashes on mods with scrolling lists or layout animations.

## [0.1.9] - 2026-10-30

### Fixed
- On macOS, updates keep Herdr's Apple signature again, so macOS stops forgetting the permissions you gave Herdr.
- Herdr no longer uses CPU in the background when the Changes or Files panel is open in a git repo.
- Mods use less CPU while they wait for work.

## [0.1.8] - 2026-10-30

### New
- **Option works as Alt on macOS.** Claude Code's Option shortcuts work, automatically on US keyboards. Change it with `option_as_alt` in settings.json.
- **Programs can copy to your clipboard,** also from other machines. Pi's or Claude Code's own mouse selection lands on your clipboard.
- **Your own commands in the + menu.** Entries in programs.json show up, shell functions included.

### Fixed
- Accent keys work on macOS and with ibus on Linux, and Caps Lock types capitals on macOS.
- @, [ and friends type on Slovenian, German and other Mac layouts in every program.
- Terminal colors show exactly as programs set them, so powerline prompts look right.
- Double-click selects a word, triple-click a line.
- Agents start from the + menu under fish, and one that fails at launch says why.
- On macOS, the window buttons stay clear of a narrow sidebar and the tabs.
- You can type a commit message in the Changes panel.
- Spaces named with emoji or accents work everywhere.
- The font list in Settings scrolls on its own.
- A downloaded update installs at the next start, even after a crash.

## [0.1.7] - 2026-10-29

### Fixed
- Herdr no longer freezes when a terminal shows an older Nerd Font icon it has no picture for, like some powerlevel10k battery icons. It draws them as text instead.

## [0.1.6] - 2026-10-29

### New
- **Coming from herdr?** The welcome says what carries over and gives you one line for your agent to bring your keybinds and settings across. Open it again with Show the welcome again in the command palette.
- **Updates at a glance.** Settings → Updates shows the app and the core on one row each, with What's new a click away.
- **herdr-core updates with Herdr.** After Herdr updates, its core moves to the latest version too. Your terminals keep running.
- **Screenshots in feedback.** Drop images straight onto the feedback form.

### Fixed
- Paste and copy in a peek go to the terminal you're peeking at, not the agent behind it.
- Scroll back through thousands of lines instead of a few hundred.
- Mod data, like topics and colors, can't get lost if Herdr closes in the middle of saving.
- Commands with an argument they don't know say so instead of acting on the current terminal.
- On Windows, file links at the end of a sentence open the right file.

## [0.1.5] - 2026-10-27
<!-- spotlight -->

### New
- **Drag panes where you want them.** Hover the top of a pane and grab the dots. Drop it on another pane to swap them, or near an edge to put it beside. A highlight shows where it lands.
  ![Dragging a pane beside another](https://media.herdr.dev/0.1.5/pane-drag.webp)
- **Ctrl-click a terminal to peek at it.** When an agent mentions another terminal, like t2, Ctrl-click (Cmd on macOS) its address to see it over your tab. Go to jumps there.
  ![Peeking at a terminal an agent mentioned](https://media.herdr.dev/0.1.5/peek.webp)
- **Agents can see the window.** `herdr-app shot` saves a picture of Herdr as it looks right now, so an agent building a mod can check its work. `herdr-app --skill` and `hc --skill` teach an agent the rest.
- **What changed, after every update.** Release notes like these, in Settings → Updates, including versions you skipped.

### Fixed
- nvim and other full-screen programs redraw right after you resize their pane.
- On Windows, AltGr and accent keys type the right characters, and Shift+Enter adds a new line in Claude Code.
- On Windows, new terminals start in PowerShell 7 when you have it, and Herdr follows their folder.
- On macOS, Herdr keeps the permissions you gave it across updates.
- Short menus open next to the pointer instead of near the top of the window.
- Removing a worktree asks once, then removes it.
- Mods can fetch from the web, know their size, and clean up when they close.

## [0.1.4] - 2026-10-23
<!-- spotlight -->

### New
- **See the agents that need you first.** Pick Priority beside the Agents title: agents waiting on you, then the ones that just finished, then the ones still working. Grouped by space is still there.
- **Pin the ones you're watching.** Hover an agent and click the pin. Pinned agents stay on top in both views until they end.
- **Fold what you don't need.** Click a space or section header to fold it; the header still shows how many agents are inside.

### Fixed
- Temporary agent sandboxes stay out of your spaces and machine lists.
- The agents list keeps its place when you scroll.
- An agent you're in moves to its new section right away.
- A pane closes when its terminal finishes instead of showing “has finished”.
- On macOS, the red close button hides Herdr instead of leaving it without a window.
- Mods reload cleanly when you save them, and tell you when a save didn't load.

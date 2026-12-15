# 편집기 언어 서버

| 기능 | 동작 |
|---|---|
| 오류 밑줄 | 서버가 찾은 오류 · 경고에 밑줄, 올리면 설명 |
| 정의로 이동 | Cmd 로 밑줄 · 클릭, 다른 파일이면 그 파일을 열어 이름 선택 |
| 호버 | 마우스를 올리면 형식 · 설명 |
| 자동 완성 | 입력하는 동안 후보 |

<br>

이름 바꾸기 · 참조 찾기 · 디버깅은 없습니다.<br>
원격 머신의 파일에는 붙지 않습니다.

<br>
<br>

## 언어별 서버

| 언어 | 확장자 | 서버 |
|---|---|---|
| Python | py · pyi | basedpyright |
| Terraform | tf · tfvars | terraform-ls |
| YAML | yaml · yml | yaml-language-server |
| TypeScript · JS | ts · tsx · js · jsx · mjs 등 | `tsc --lsp`(TypeScript 7) |
| Bash | sh · bash | bash-language-server + shellcheck |
| JSON | json · jsonc | vscode-json-language-server |

<br>

- **설치**
  ```bash
  brew install basedpyright terraform-ls yaml-language-server typescript \
    bash-language-server shellcheck vscode-langservers-extracted
  node --version
  ```
  - 설치가 node 의 의존 패키지(llhttp 등)만 올리면 node 가 실행되지 않습니다.
  - `node --version` 이 실패하면 `brew upgrade node` 로 맞춥니다.
- **설정**
  - 언어마다 명령 · 서버 설정을 바꾸거나 끄는 법은 `defaults/AGENTS.md` 의 `lsp` 항목에 있습니다.
  - 서버가 없는 언어는 편집기가 원래대로 동작합니다.
- **서버를 띄우는 단위**
  - 파일 위로 가장 가까운 git 저장소마다 서버 하나를 띄워 그 안의 파일끼리 나눠 씁니다.
  - git 저장소 밖의 파일은 그 파일의 폴더가 단위입니다.
  - 서버는 Herdr 를 끝낼 때까지 남으므로, 서버 설정을 바꾸면 Herdr 를 다시 엽니다.

<br>
<br>

## 코드

| 자리 | 하는 일 |
|---|---|
| `crates/herdr-shell/src/lsp.rs` | 서버 실행 · 주고받기 · 문서 동기화 · 공급자 |
| `src/lsp_servers.rs` | 확장자로 서버 고르기 · settings.json 읽기 |
| `crates/herdr-shell/src/entities.rs` | 편집기를 만들 때 서버 붙이기 |
| `crates/herdr-shell/src/engine/quickjs/entity_api.rs` | `show_document` 이벤트 |
| `scripts/powertools/file-editor-lsp.patch` | Power Tools 편집기 패치 |

<br>

- **위치 단위**
  - 편집기는 줄 안의 위치를 글자 수로, 서버는 UTF-16 으로 셉니다.
  - `lsp.rs` 의 `Encoding` 이 둘을 바꾸고, 서버에는 UTF-16 만 제안합니다.
  - mod 에 넘기는 다른 파일의 위치도 UTF-16(JS 문자열 단위)입니다.
- **오류를 받는 두 방식**
  - 대부분의 서버는 오류를 스스로 보냅니다(`textDocument/publishDiagnostics`).
  - TypeScript 7 은 물어야 답하므로(`textDocument/diagnostic`), 글을 보낼 때마다 묻습니다.
- **글 동기화**
  - 편집기의 글 번호(`document_revision`)가 바뀌면 0.15초 뒤 글 전체를 보냅니다.
  - mod 가 파일을 다시 읽어 넣는 `set_value` 는 바뀜 이벤트가 없어서 글 번호로 잡습니다.
  - 글 번호를 읽는 함수는 `vendor/gpui-kit/crates/base/src/input/base/state.rs` 에 추가했습니다.

<br>
<br>

## Power Tools 편집기 패치

| 항목 | 값 |
|---|---|
| 원본 | [stefanoginella/herdr-powertools](https://github.com/stefanoginella/herdr-powertools) |
| 기준 커밋 | `304c7c7`(2026-12-14) |
| 대상 | `packages/file-editor/mods/file-editor/main.js` |

<br>

- **바꾸는 것**
  - 이 맥의 파일을 통째로 열 때 `EditorState.new` 에 `path` 를 넘깁니다.
  - 원격 머신의 파일과 잘려 보이는 큰 파일은 넘기지 않습니다.
  - 다른 파일의 정의(`show_document`)는 같은 탭의 편집기에서 엽니다.
  - `path` 를 모르는 본가 Herdr 에서는 옵션을 빼고 원래대로 동작합니다.
- **설치한 mod 에 적용**
  ```bash
  cd <레포 폴더>
  patch -p1 -d ~/.config/herdr-app/mods/file-editor < scripts/powertools/file-editor-lsp.patch
  ~/.local/bin/herdr-app check ~/.config/herdr-app/mods/file-editor
  ```
- **원본을 새로 받았을 때**
  ```bash
  patch -p1 --dry-run -d <원본 클론>/packages/file-editor/mods/file-editor < scripts/powertools/file-editor-lsp.patch
  ```
  - 맞지 않으면 원본 `main.js` 의 `EditorState.new({` 자리에 패치의 두 덩어리를 손으로 옮깁니다.
  - 옮긴 뒤 `diff -u --label a/main.js --label b/main.js <원본> <고친 것>` 으로 패치를 다시 만듭니다.

<br>
<br>

## 시험

- **가짜 서버**
  ```bash
  cargo test --locked -p herdr-shell --lib lsp::
  ```
  - 파이썬으로 띄운 가짜 서버로 오류 · 동기화 · 설정 답 · 정의 · 자동 완성을 봅니다.
  - 오류를 보내는 서버와 물어야 답하는 서버를 모두 봅니다.
- **설치한 서버 6개**
  ```bash
  cargo test --locked -p herdr-shell --lib lsp::tests::real_language_servers -- --ignored --nocapture
  ```
  - 언어마다 틀린 파일에 오류가 오는지, Python 은 다른 파일의 정의를 찾는지 봅니다.
  - 서버가 있어야 하므로 평소 테스트에서는 건너뜁니다.

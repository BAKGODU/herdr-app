# 편집기 언어 서버

| 기능 | 동작 |
|---|---|
| 오류 밑줄 | 서버가 찾은 오류 · 경고에 밑줄, 올리면 설명 |
| 정의로 이동 | Cmd 로 밑줄 · 클릭, 다른 파일이면 그 파일을 열어 이름 선택 |
| 호버 | 마우스를 올리면 형식 · 설명 |
| 자동 완성 | 입력하는 동안 후보 |
| 색 | 확장자 · 파일 이름으로 언어를 골라 칠함(약 200개 언어) |

<br>

이름 바꾸기 · 참조 찾기 · 디버깅은 없습니다.<br>
원격 머신의 파일에는 붙지 않습니다.

<br>
<br>

## 언어별 서버

| 언어 | 파일 | 서버 |
|---|---|---|
| Python | py · pyi | basedpyright |
| Terraform | tf · tfvars | terraform-ls |
| YAML | yaml · yml | yaml-language-server |
| Helm | 차트 `templates` 아래 yaml · tpl | helm-ls |
| Dockerfile | `Dockerfile` · `Dockerfile.*` · `*.dockerfile` | docker-langserver |
| Java | java | jdtls |
| TypeScript · JS | ts · tsx · js · jsx · mjs 등 | `tsc --lsp`(TypeScript 7) |
| Bash | sh · bash | bash-language-server + shellcheck |
| JSON | json · jsonc | vscode-json-language-server |
| HTML · CSS | html · css · scss · less | vscode-langservers-extracted |
| Go | go | gopls |
| Rust | rs | rust-analyzer |
| C · C++ · ObjC | c · h · cpp · hpp · m · mm 등 | clangd |
| Swift | swift | sourcekit-lsp |
| Kotlin | kt · kts | kotlin-language-server |
| Ruby | rb · `Gemfile` · `Rakefile` 등 | ruby-lsp |
| Lua | lua | lua-language-server |
| TOML | toml | taplo |
| Markdown | md · markdown | marksman |
| PHP | php | intelephense |
| Zig | zig | zls |

<br>

- **설치**
  ```bash
  brew install basedpyright terraform-ls yaml-language-server typescript \
    bash-language-server shellcheck vscode-langservers-extracted \
    helm-ls dockerfile-language-server jdtls rust-analyzer lua-language-server taplo
  node --version
  ```
  - 설치가 node 의 의존 패키지(llhttp 등)만 올리면 node 가 실행되지 않습니다.
  - `node --version` 이 실패하면 `brew upgrade node` 로 맞춥니다.
  - jdtls 는 OpenJDK 와 화면 라이브러리 등 의존 패키지 25개를 같이 설치합니다.
  - clangd · sourcekit-lsp 는 Xcode 명령행 도구에 들어 있습니다.
  - 그 밖의 언어는 쓸 때 `brew install gopls kotlin-language-server ruby-lsp marksman zls` 로 설치합니다.
  - PHP 서버는 brew 에 없어 `npm install -g intelephense` 로 설치합니다.
- **rust-analyzer 는 brew 판을 씁니다.**
  - rustup 구성 요소의 실행 폴더(`/opt/homebrew/opt/rustup/bin`)가 로그인 셸 PATH 에 없으면 Finder 로 띄운 Herdr 가 찾지 못합니다.
  - Herdr 는 기동할 때 로그인 셸의 PATH 를 읽어 서버를 찾습니다.(`src/core_bin.rs` 의 `fill_path`)
- **YAML 스키마**
  - `.gitlab-ci.yml` 은 gitlab.com 의 GitLab CI 스키마로 키를 검사합니다.
  - compose 같은 파일은 schemastore.org 목록에서 파일 이름에 맞는 스키마를 받아 검사합니다.
  - 스키마는 인터넷에서 받아 옵니다.
  - GitLab 의 `!reference` 태그는 오류로 표시하지 않습니다.
- **Helm**
  - `Chart.yaml` 옆 `templates` 폴더의 yaml · tpl 은 helm-ls 가 맡습니다.
  - 그 밖의 yaml 은 yaml-language-server 가 맡습니다.
- **Java**
  - 프로젝트마다 작업 폴더(`~/Library/Caches/herdr-app/jdtls/<폴더 이름>-<해시>`)를 둡니다.
  - 처음 열면 프로젝트를 읽느라 오류 밑줄이 늦게 나옵니다.
- **설정**
  - 언어마다 명령 · 서버 설정을 바꾸거나 끄는 법은 `defaults/AGENTS.md` 의 `lsp` 항목에 있습니다.
  - 서버가 없는 언어는 편집기가 원래대로 동작합니다.
- **서버를 띄우는 단위**
  - 파일 위로 가장 가까운 git 저장소마다 서버 하나를 띄워 그 안의 파일끼리 나눠 씁니다.
  - git 저장소 밖의 파일은 그 파일의 폴더가 단위입니다.
  - 서버는 Herdr 를 끝낼 때까지 남으므로, 서버 설정을 바꾸면 Herdr 를 다시 엽니다.

<br>
<br>

## 편집기 표시

| 항목 | 동작 |
|---|---|
| 색 | two-face(bat 의 언어 묶음)로 칠함 |
| md 파일 | 미리보기로 열림, 줄을 지정해 열면 편집 화면 |
| 줄바꿈 | 코드 파일은 끔, 글 파일은 켬 |
| 폴더 열기 | 파일 패널 머리의 폴더 단추 · 빈 패널의 단추 |

<br>

- **색을 칠할 언어를 찾는 순서**
  - 확장자, 파일 이름(`Dockerfile` · `Makefile` · `Jenkinsfile`), 마지막 점 뒤, 첫 점 앞 순서로 찾습니다.
  - `mjs` · `cjs` 는 JS, `mts` · `cts` 는 TS, `Containerfile` 은 Dockerfile 로 칠합니다.
- **줄바꿈 기본값**
  - 글 파일은 md · txt · rst · adoc · org · tex 와 확장자 없는 파일입니다.
  - 확장자가 없어도 `Dockerfile` · `Makefile` · `Jenkinsfile` 같은 코드 파일은 줄바꿈을 끕니다.
  - 편집기의 줄바꿈 단추로 파일마다 바꿉니다.
- **폴더 열기**
  - 단추는 `space.open`(Cmd-Shift-O) 을 불러 고른 폴더로 새 스페이스를 엽니다.
  - 기본 파일 패널에 있습니다.

<br>
<br>

## 코드

| 자리 | 하는 일 |
|---|---|
| `crates/herdr-shell/src/lsp.rs` | 서버 실행 · 주고받기 · 문서 동기화 · 공급자 |
| `src/lsp_servers.rs` | 파일로 서버 고르기 · settings.json 읽기 |
| `crates/herdr-shell/src/entities.rs` | 편집기를 만들 때 서버 붙이기 |
| `crates/herdr-shell/src/engine/quickjs/entity_api.rs` | `show_document` 이벤트 |
| `crates/herdr-shell/src/syntax.rs` | 색을 칠할 언어 고르기 |
| `defaults/mods/files/main.js` | 기본 파일 패널의 폴더 열기 단추 |
| `defaults/mods/file-editor/` | 편집기 · 미리보기 |
| `scripts/powertools/` | Power Tools 패치 |

<br>

- **위치 단위**
  - 편집기는 줄 안의 위치를 글자 수로, 서버는 UTF-16 으로 셉니다.
  - `lsp.rs` 의 `Encoding` 이 둘을 바꾸고, 서버에는 UTF-16 만 제안합니다.
  - mod 에 넘기는 다른 파일의 위치도 UTF-16(JS 문자열 단위)입니다.
- **실제 경로로 열기**
  - 문서는 링크를 푼 실제 경로로 서버에 엽니다.
  - jdtls 는 `/tmp` 아래 파일을 `/private/tmp` 주소로 답하므로, 연 주소와 다르면 오류가 버려집니다.
- **설정 답**
  - 서버가 묻는 설정 칸이 없으면 빈 객체로 답합니다.
  - CSS 서버는 `null` 을 받으면 검사를 하지 못합니다.
- **오류를 받는 두 방식**
  - 대부분의 서버는 오류를 스스로 보냅니다.(`textDocument/publishDiagnostics`)
  - TypeScript 7 은 물어야 답하므로(`textDocument/diagnostic`), 글을 보낼 때마다 묻습니다.
- **글 동기화**
  - 편집기의 글 번호(`document_revision`)가 바뀌면 0.15초 뒤 글 전체를 보냅니다.
  - mod 가 파일을 다시 읽어 넣는 `set_value` 는 바뀜 이벤트가 없어서 글 번호로 잡습니다.
  - 글 번호를 읽는 함수는 `vendor/gpui-kit/crates/base/src/input/base/state.rs` 에 추가했습니다.
- **언어 묶음 파일**
  - 편집기의 색은 `crates/herdr-shell/assets/syntaxes.bin`(언어 221개)을 읽어 칠합니다.(`crates/herdr-shell/src/syntax.rs`)
  - two-face 0.5.3 은 syntect 5.3.0 형식으로 저장되어 있어, 앱이 쓰는 syntect 판의 형식으로 옮긴 파일입니다.
  - 원본을 합치며 `crates/herdr-shell/Cargo.toml` 의 syntect `rev` 가 바뀌면 아래처럼 다시 만듭니다.
    ```bash
    # scripts/syntaxes/Cargo.toml 의 rev 를 같은 값으로 바꾼 뒤 돌립니다
    cd scripts/syntaxes && cargo run --release -- ../../crates/herdr-shell/assets/syntaxes.bin
    ```
  - 다시 만들지 않으면 `cargo test -p herdr-shell syntax` 가 실패합니다.
  - 파일을 읽지 못한 앱은 syntect 기본 묶음(약 50개 언어)으로 색을 칠합니다.
- **언어 정의 라이선스**
  - two-face 의 언어 정의 가운데 고지가 필요한 라이선스 70개를 `licenses/two-face-syntaxes.txt` 에 모았습니다.
  - two-face 버전을 올리면 `scripts/syntaxes/Cargo.toml` 의 버전을 바꾸고 아래 프로그램을 빈 cargo 프로젝트에서 돌려 이 파일을 다시 만듭니다.
    ```rust
    // Cargo.toml: two-face = { version = "=<버전>", default-features = false, features = ["syntect-fancy"] }
    fn main() {
        let mut out = String::from("two-face syntax definitions (bat <bat 버전>) that require acknowledgement\n\n");
        for l in two_face::acknowledgement::listing().for_syntaxes() {
            out.push_str(&format!("--- {} ({:?}) ---\n{}\n\n", l.rel_path.display(), l.ty, l.text.trim()));
        }
        print!("{out}");
    }
    ```
  - 그다음 `licenses/inventory.json` 의 버전을 맞추고 `THIRD-PARTY-NOTICES` 를 `just notices` 로 다시 만듭니다.

<br>
<br>

## 기본 편집기

| 항목 | 값 |
|---|---|
| 자리 | `defaults/mods/file-editor/` |
| 원본 | [stefanoginella/herdr-powertools](https://github.com/stefanoginella/herdr-powertools) 의 편집기 |
| 기준 커밋 | `9211d29`(2026-12-21) |
| 바꾼 자리 | `HERDR ko` 주석이 붙은 줄, `pages/` · `vendor/` 폴더 |

<br>

- **파일 열기**
  - 앱에 들어 있어 따로 설치하지 않습니다.
  - 파일 패널이나 대화의 파일 링크를 누르면 화면을 나누지 않고 지금 쓰는 창에 탭으로 엽니다.
  - 그 탭에 편집기가 이미 있으면 거기서 열고, 탭이 없는 스페이스면 새 탭에 엽니다.
  - 전에 따로 설치해 고친 `mods/file-editor` 폴더가 있으면 `file-editor-edited` 로 이름을 바꿔 두고 알립니다.
- **글 편집**
  - 이 컴퓨터의 파일을 통째로 열 때 `EditorState.new` 에 `path` 를 넘깁니다.
  - 원격 머신의 파일과 잘려 보이는 큰 파일은 넘기지 않습니다.
  - 다른 파일의 정의(`show_document`)는 같은 탭의 편집기에서 엽니다.
  - md 파일은 미리보기로 열고, 코드 파일은 줄바꿈 없이 엽니다.
- **md 미리보기**
  - `<br>` 은 줄바꿈으로 그리고, `<br>` 만 있는 줄은 빈 줄로 그립니다.(`vendor/gpui-kit` 의 `TextView`)
  - 물결표는 둘(`~~글~~`)일 때만 취소선이고, `80~100` 처럼 하나는 그대로 보입니다. 대화 글도 같습니다.
  - `<br>` 이 아닌 HTML 태그는 글자 그대로 보입니다.
  - 첫머리의 머리말(YAML front matter)은 코드 블록으로 그립니다.(`edit.js` 의 `markdownBlocks`)
  - 첫머리가 `---` 여도 그 아래 줄들이 `이름: 값` 이 아니면 가로줄로 봅니다.
- **표(CSV · 엑셀)**
  - 엑셀은 시트의 모든 행, CSV 는 파일의 모든 행을 표 하나로 이어 스크롤합니다.
    - 앱이 보이는 행만 그리고, 행은 50개씩 묶어 처음 보일 때 읽습니다.(`preview.js` 의 `grid`)
    - 엑셀은 시트마다 5,000행까지 읽고, 덜 읽은 문서는 표 위에 안내를 띄웁니다.(`document-preview.py`)
    - Page Up · Page Down 은 한 화면씩, Home · End 는 처음과 끝으로 갑니다.
  - CSV · 엑셀 표는 처음 열 폭을 앞쪽 200행 칸 글의 폭에 맞추고, 320px 를 넘지 않게 둡니다.
  - 열 경계를 두 번 누르면 그 열을 글 전체 폭(800px 까지)으로 맞추고, 한 번 더 누르면 처음 폭으로 돌립니다.
  - 창이 표보다 넓으면 남는 폭을 열마다 지금 폭에 비례해 나눠 창 폭에 맞추고, 좁으면 그대로 두고 가로로 스크롤합니다.
  - 보이는 열 가운데 손으로 폭을 바꾼 열이 있으면 창 폭에 맞추지 않습니다.
  - 열 경계를 끌거나 두 번 누르면, 그때 보이던 폭을 먼저 저장하고 그 폭에서 이어 바꿉니다.(표가 튀지 않게)
  - 가로 스크롤 막대는 표 아래 따로 둔 줄에 늘 보여 글을 가리지 않고, 세로 막대는 넓은 표의 끝이 아니라 보이는 칸의 오른쪽에 둡니다.
  - 칸 안 줄바꿈은 실제 줄로 보이고, 그 행은 줄 수만큼 높습니다.
  - 칸 하나는 32,767자(엑셀 칸의 최대 글자 수) · 300줄까지 보입니다.
    - 통합 문서 전체는 300만 자까지 읽고, 넘으면 「일부만 미리보기」 안내를 띄웁니다.(`document-preview.py` 의 `SHEET_CHARS`)
    - 앱이 명령 출력을 8MB 까지만 받으므로, 읽은 결과가 그보다 크면 전체 글자 수를 줄여 다시 읽습니다.
    - 한 묶음(50행 × 24열)의 합이 20만 자 · 6,000줄을 넘는 곳만 칸마다 5,000자 · 100줄, 2,000자 · 40줄, 500자 · 12줄 순서로 줄여 그립니다.(`main.js` 의 `CELL_CAPS`)
    - 줄여 그린 칸도 복사하면 읽은 글 전체가 나옵니다.
- **엑셀 원본 모양**
  - 셀 배경색 · 글자색 · 글꼴 · 크기 · 굵게 · 기울임 · 밑줄 · 취소선 · 테두리 · 정렬을 그립니다.
  - 열 폭 · 직접 정한 행 높이 · 병합한 셀도 따릅니다.
  - 서식은 `document-preview.py`(Python)나 `pages/office-read.js`(윈도우 Edge)가 읽습니다.
  - 컴퓨터에 없는 글꼴은 시스템 글꼴로 그립니다.
  - 세로로 병합한 셀은 글을 첫 행에 두고 사이 줄을 지웁니다.
  - 옆 빈칸으로 넘쳐 보이는 글 · 차트 · 조건부 서식은 그리지 않습니다.
  - 셀 안의 일부만 굵은 글은 그 글자만 굵게 그립니다.(`main.js` 의 `cellFlow`, 요소의 `bold_range`)
  - 줄바꿈 서식이 있는 칸은 열 폭에서 접고, 행 높이는 내용에 맞춥니다.
    - 접은 줄 수는 앱이 글꼴로 재고(`src/text_rows.rs` 의 `textRows`), 보이는 행부터 재고 나머지는 틈틈이 잽니다.(`main.js` 의 `sheetHeights`)
    - 높이가 바뀌거나 확대 · 축소해도 맨 위에 보이던 행이 그대로 남습니다.
  - 표 아래 `테마 색` 단추로 앱 테마 색 · 자동 열 폭으로 바꿉니다.
- **맥의 문서 미리보기**
  - 맥의 워드(docx · doc · rtf)는 Pages, 파워포인트(pptx · ppt)는 Keynote 에 PDF 내보내기를 시켜 쪽 그림을 그립니다.
    - 원본의 쪽 나눔 · 글꼴을 따르고, PDF 미리보기와 같이 보입니다.
    - 꺼져 있던 앱은 사본을 넘기며 숨긴 채(`open -g -j`) 띄우고, 내보낸 뒤 끕니다.
    - 앱 창은 앞의 창 뒤에 열리고 초점을 가져가지 않으며, Dock 에 앱 아이콘이 몇 초 보입니다.
    - 켜 둔 앱이면 미리보기가 연 문서만 닫습니다.
    - 깨진 파일은 앱이 "열 수 없습니다" 알림을 띄우고 멈추므로, 앱에 넘기기 전에 zip 목차 · 본문 xml · 파일 머리를 봅니다.
    - 처음 한 번 macOS 가 "Herdr 가 Pages(Keynote)를 제어하려고 합니다" 를 묻습니다.
  - Pages · Keynote 가 없는 맥은 LibreOffice, 그것도 없으면 Quick Look 으로 그립니다.
    - Quick Look 은 `qlmanage -p -o` 가 만든 미리보기 HTML 을 맥 WebKit 으로 PDF 로 인쇄합니다.(`quicklook-pdf.jxa`)
    - 원본의 쪽 나눔 · 글꼴은 따르지 않고, 슬라이드는 슬라이드 크기 한 장이 한 쪽, 문서는 A4 로 나눕니다.
    - PDF 쪽 그림은 Poppler(`pdftoppm`)나 MuPDF 가 그립니다.
- **윈도우의 문서 미리보기**
  | 파일 | 그리는 것 |
  |---|---|
  | PDF | Windows.Data.Pdf |
  | 이미지(heic · webp · ico 등) | 윈도우 이미지 코덱(WIC) |
  | docx | Edge + `vendor/docx-preview.min.js` |
  | pptx | Edge + `pages/pptx-page.js` |
  | xlsx · ods | Edge + `pages/office-read.js` |
  | odt · odp · rtf | 글자만 |
  | html | Edge + `pages/html-page.js` |
  | doc · xls · ppt | 오피스가 있을 때만, 없으면 `앱에서 열기` |
  - 오피스 · LibreOffice · Python 이 없어도 되고, 설치할 것이 없습니다.
  - 오피스가 있으면 워드 · 파워포인트는 오피스가 내보낸 쪽을 먼저 씁니다.
  - 오피스는 매크로를 강제로 끄고(`AutomationSecurity = 3`) 읽기 전용으로, 창을 띄우지 않고 엽니다.
  - Edge 는 창 없이(headless) 따로 둔 프로필로 뜨고, Edge 가 없으면 Chrome 을 씁니다.
  - 페이지의 CSP 가 네트워크 요청을 막고, html 은 스크립트를 실행하지 않고 프로젝트 폴더 안의 그림 · 스타일만 씁니다.
  - 렌더러와 문서는 Edge 가 파일 주소로 직접 읽습니다.(`--allow-file-access-from-files`)
  - 그리다 실패하면 페이지 제목을 `herdr-preview-failed` 로 남겨, 빈 쪽을 보이지 않고 다음 방법으로 넘어갑니다.
  - 워드의 쪽 나눔은 원본과 조금 다를 수 있습니다.
  - 파워포인트의 차트는 제목과 계열 이름만 적은 상자로, emf · wmf 그림은 회색 상자로 그립니다.
  - PowerShell 5.1 은 PDF 쪽 그림을 다 쓰고도 접근 위반으로 끝날 때가 있어, 종료 코드 대신 마지막 줄로 성공을 봅니다.
- **쪽 글 복사 및 표 조작**
  - 쪽 그림으로 보이는 문서(PDF · 워드 · 파워포인트)는 위 막대의 `글 복사` 단추와 ⌘C(윈도우 Ctrl+C)로 지금 쪽의 글을 복사합니다.
    - 처음 한 번 모든 쪽의 글을 읽어 두고, 같은 파일이면 다음부터 바로 복사합니다.
    - 글은 Poppler(`pdftotext`)가 있으면 그것으로, 없으면 맥은 PDFKit(맥 기본), 윈도우는 같이 넣은 pdf.js 를 Edge 로 돌려 읽습니다.
    - 유니코드 표가 없는 한중일 글꼴(맥 Pages 가 내보낸 한글 등)은 같이 넣은 문자 표(`vendor/cmaps`)로 풉니다.
    - 그림만 있는 쪽(스캔)은 복사할 글이 없다고 알립니다.
  - 그릴 방법이 없으면 설치를 권하지 않고, 미리보기 자리에 `앱에서 열기` 단추를 둡니다.
    - 글자만 뽑아 보일 때도 같은 줄에 그 단추를 둡니다.
  - 표 글자는 굵은 판이 있는 시스템 글꼴(맥 Apple SD Gothic Neo, 윈도우 맑은 고딕)로 그립니다.
    - 앱 글꼴 Geist 는 굵기를 바꿔도 두께가 같습니다.
  - 표 아래 줄의 `−` · `100%` · `+` 와 `+` · `-` · `0` 키로 표를 60\~200% 로 확대 · 축소하고, 파일마다 기억합니다.
  - 표 칸은 누르기 · 끌기 · Shift + 누르기로 고르고, 행 번호 · 열 번호 · `#` 을 누르면 행 · 열 · 전체를 고릅니다.
    - ⌘C(윈도우 Ctrl+C) 와 아래 줄 `복사` 단추로 복사하고, ⌘A 는 전체를, Esc 는 선택을 지웁니다.
    - 여러 칸은 탭 · 줄바꿈으로 이어 엑셀 · Numbers 에 칸으로 붙고, 한 칸만 고르면 글 그대로 복사합니다.
    - 여러 칸이면 HTML 표도 같이 넣어 Notion · 문서 · 메일에는 표로 붙습니다.(앱의 `writeClipboardHtml`, 맥 · 윈도우)
    - 행 · 열 전체를 고르면 화면에 안 보이는 행까지 복사합니다.
    - 누른 칸은 누른 자리와 행 높이 · 열 폭으로 찾습니다.(`csvTable` 의 `locate`, 가상 목록의 행에는 칸마다 누르기를 달 수 없음)
- **찾기(⌘F, 윈도우 Ctrl+F)**
  | 보이는 것 | 찾는 곳 | 찾은 자리 |
  |---|---|---|
  | 엑셀 | 모든 시트의 셀 | 시트 · 열 묶음을 바꾸고 셀로 스크롤 |
  | CSV 표 | 모든 행 | 셀로 스크롤 |
  | PDF · 워드 · 파워포인트 | 모든 페이지 | 페이지로 옮기고 글을 칠함 |
  | md 미리보기 | 원문 | 렌더링한 글의 그 자리로 스크롤 |
  | 글만 뽑은 문서(odt 등) | 뽑은 글 | 그 줄로 스크롤 |
  | 코드 · HTML · SVG | 원문 | 편집기의 그 줄 |
  - 지금 자리는 주황, 나머지는 노랑으로 칠하고, Enter · Shift+Enter 로 다음 · 이전을 봅니다.
  - 키보드가 파일 패널에 있거나 파일을 불러오는 중이어도 찾기 칸이 열리고, 바로 친 글이 들어갑니다.(`src/window.rs` 의 `terminal.search`)
  - 찾기 칸 아래 줄에는 시트 · 행 · 열이나 페이지와 앞뒤 글이 나옵니다.
  - 찾기는 한 번에 15ms 씩 나눠 해서, 긴 문서에서도 화면이 멈추지 않습니다.(`find.js`, `main.js` 의 `scanOn`)
  - 글자 자리는 페이지 그림을 그린 도구에 맞춰 Poppler(`pdftotext -bbox-layout`) · PDFKit · pdf.js 가 읽습니다.(`documents.js` 의 `pageWords`)
  - 그림만 있는 페이지(스캔)의 글은 찾지 못합니다.
- **원본을 새로 받았을 때**
  - 원본 클론의 `9211d29` 와 새 커밋 사이 `packages/file-editor` 의 바뀐 줄을 `defaults/mods/file-editor/` 에 옮깁니다.
  - 옮긴 뒤 위 표의 기준 커밋과 `licenses/inventory.json` 의 주소를 바꿉니다.
  - 윈도우 미리보기는 맥에서 `bun test scripts/preview-windows.test.ts` 로 봅니다.(Chrome 이 Edge 를 대신함)

<br>
<br>

## Power Tools 패치

기본 파일 패널 대신 Power Tools 탐색기를 따로 설치한 사람만 씁니다.

- **`scripts/powertools/file-explorer.patch`**
  - 머리와 빈 패널에 폴더 열기 단추를 둡니다.
- **`scripts/powertools/open-in-pane.patch`**
  - 연 파일을 화면을 나누지 않고 지금 쓰는 칸에 탭으로 엽니다.(기본 파일 패널과 같음)
  - `file-explorer` · `project-search` · `go-to-file` · `git-panel` · `git-diff` · `editor-links` 를 고칩니다.
- **설치한 mod 에 적용**
  ```bash
  cd <레포 폴더>
  patch -p1 -d ~/.config/herdr-app/mods/file-explorer < scripts/powertools/file-explorer.patch
  patch -p1 -d ~/.config/herdr-app/mods < scripts/powertools/open-in-pane.patch
  ~/.local/bin/herdr-app check ~/.config/herdr-app/mods/file-explorer
  ```
- **화면 번역**
  - Power Tools 의 화면 글자도 앱의 번역 사전(`defaults/i18n/ko.json`)으로 바뀝니다.
  - 새로 받은 뒤에는 `docs/i18n-ko.md` 「따로 설치한 모드(Power Tools)」 의 점검을 돌립니다.

<br>
<br>

## 시험

- **가짜 서버**
  ```bash
  cargo test --locked -p herdr-shell --lib lsp::
  ```
  - 파이썬으로 띄운 가짜 서버로 오류 · 동기화 · 설정 답 · 정의 · 자동 완성을 봅니다.
  - 오류를 보내는 서버와 물어야 답하는 서버를 모두 봅니다.
- **설치한 서버**
  ```bash
  cargo test --locked -p herdr-shell --lib lsp::tests::real_language_servers -- --ignored --nocapture
  ```
  - 언어마다 틀린 파일에 오류가 오는지, Python 은 다른 파일의 정의를 찾는지 봅니다.
  - 설치하지 않은 서버는 건너뛰고 마지막에 목록을 찍습니다.
  - `.gitlab-ci.yml` · compose 는 스키마를 받아야 하므로 인터넷이 필요합니다.
  - 서버가 있어야 하므로 평소 테스트에서는 건너뜁니다.
- **색**
  ```bash
  cargo test --locked -p herdr-shell --lib syntax::
  ```
  - 자주 쓰는 언어 · 파일 이름 36가지에 색이 칠해지는지 봅니다.

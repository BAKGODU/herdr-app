# macOS 판

| 항목 | 값 |
|---|---|
| 대상 | macOS · Apple Silicon(aarch64) |
| 빌드 | 이 Mac 에서 cargo |
| 설치 | `scripts/install-macos` → `/Applications/Herdr.app` |
| 윈도우 판 | [docs/windows/README.md](../windows/README.md) |

<br>

기능은 macOS 에서 먼저 만들고, 윈도우에서 되는지는 [윈도우 문서](../windows/README.md) 의 기능별 상태 표로 추적합니다.<br>
플랫폼에 따라 다르게 만든 곳도 그 문서의 마지막 표에 있습니다.

<br>
<br>

## 1. 빌드 · 설치

- **도구**
  | 항목 | 값 |
  |---|---|
  | Rust | Homebrew rustup(`/opt/homebrew/opt/rustup/bin`) |
  | zig | 0.16.0(`~/.local/zig/zig-aarch64-macos-0.16.0`) |
  | bun | 없음, 시험 때 1.4.4 를 받아 씀 |
  - bun 은 원본 CI 와 같은 1.4.4 를 `/private/tmp/claude-501/bun-dl` 에 받아 씁니다.(지워졌으면 다시 받음)

<br>

- **명령**
  ```bash
  cd <레포 폴더>
  export PATH=/opt/homebrew/opt/rustup/bin:$HOME/.local/zig/zig-aarch64-macos-0.16.0:$PATH
  cargo build --locked -p herdr-app          # target/debug/herdr-app · herdr-chat-host
  scripts/install-macos                      # 릴리스 빌드 → /Applications/Herdr.app(몇 분, 백그라운드로)
  ```
  - 새 앱은 Herdr 를 끄고 다시 열어야 적용됩니다.

<br>
<br>

## 2. 시험

```bash
TMPDIR=/private/tmp/claude-501/herdr-tmp/ cargo test --locked -p herdr-app --no-fail-fast   # Rust 전체
cargo test --locked -p herdr-app --bin herdr-app -- mods::                                  # 화면 그리기
bun test scripts/*.test.ts       # 스크립트(api-lock.test.ts 는 typescript 가 없어 뺌)
python3 -I scripts/i18n/check.py # 번역 점검
bun scripts/docs.ts check        # 명령 문서(명령을 바꾸면 generate)
```

- `files::tests` 의 폴더 감시 시험은 전체를 한꺼번에 돌릴 때 가끔 실패하고, 따로 돌리면 통과합니다.(원본 코드)
- mod 가 herdr 모듈에서 새 이름을 가져오면, 그 mod 를 읽는 bun 시험의 가짜 이름 목록에도 넣어야 합니다.

<br>
<br>

## 3. 폴더

| 항목 | 위치 |
|---|---|
| 앱 설정 · 공유 값 | `~/.config/herdr-app`(HERDR_APP_HOME 으로 바꿈) |
| 턴 기록 | `~/.config/herdr-app/data/chat/turns` |
| 중계 소켓 | `~/.config/herdr-app/data/chat/<대화>.sock`(길면 `/tmp`) |
| herdr-core · hc | `~/.local/bin` |
| 순위 파일 · 맡긴 결과 · 역할 템플릿 | `~/.config/herdr-core` |
| 내 레이아웃 | `~/.config/herdr-app/layouts/ide.json` |

<br>
<br>

## 4. macOS 에만 있는 것

| 기능 | 코드 |
|---|---|
| 알림 권한 대체 | `src/notify_access.rs` |
| PDF 미리보기(PDFKit) | `defaults/mods/files` |
| 중계에 앱의 PATH 넘기기(sh 로 읽음) | `defaults/mods/chat/relay.js` |
| 역할 템플릿의 work-wt(작업 폴더 따로) | `defaults/mods/chat/roster.js` 의 `writeTemplates` |

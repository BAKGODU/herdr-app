//! HERDR 한국어 판: 윈도우의 대화 중계 프로그램(`herdr-chat-host.exe`)입니다.
//!
//! 윈도우 판 앱(`herdr-app.exe`)은 창 프로그램이라, herdr-core 가 터미널(의사 콘솔) 안에서 띄워도 콘솔에 붙지 못해
//! 중계의 화면 출력 · `hc send` 입력이 오가지 않습니다. 그래서 같은 중계 소스(`src/chat_host.rs`)를 콘솔 프로그램으로 따로 묶습니다.
//! 대화 탭(`defaults/mods/chat/relay.js`)이 윈도우에서 앱 옆의 이 파일로 중계를 띄웁니다. macOS 는 `herdr-app chat-host` 를 씁니다.
//!
//! `herdr-chat-host --kind claude|codex|antigravity --sock <경로> -- <에이전트 명령…>`
#[path = "../chat_host.rs"]
mod chat_host;
// 중계 글도 앱과 같은 사전(defaults/i18n)으로 옮깁니다(chat_host 의 tr · trf).
#[path = "../i18n.rs"]
#[allow(dead_code)]
mod i18n;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    std::process::exit(chat_host::main(&args));
}

//! HERDR 한국어 판: 대화 탭(defaults/mods/chat)의 에이전트를 코어 터미널 안에서 돌리는 중계 프로그램.
//!
//! `herdr-app chat-host --kind claude|codex|antigravity --sock <경로> -- <에이전트 명령…>`
//!
//! 대화 탭이 `hc run --bg` 로 띄웁니다. 그래서 대화마다 터미널 주소(`t7`)가 생기고,
//! 다른 에이전트가 `hc send` · `hc read` · `hc wait` · `hc interrupt` 로 주고받을 수 있습니다.
//!
//! - 에이전트(`claude -p` stream-json · `codex app-server`)와는 표준 입출력으로 한 줄에 JSON 하나씩 주고받습니다.
//! - 대화 탭은 유닉스 소켓(`--sock`)으로 붙어 에이전트의 줄을 그대로 주고받습니다. 끊겨도 대화는 계속됩니다.
//! - 터미널 입력(`hc send` 의 붙여 넣기 + Enter)은 사용자 메시지로 넣고, Esc · Ctrl+C(`hc interrupt`)는 중지입니다.
//! - 터미널 화면에는 읽을 수 있는 대화를 쓰고(`hc read`), 상태는 OSC 7501 로 알립니다(`hc wait`).
//!
//! 대화 탭과 주고받는 중계 전용 줄은 `{"herdr_host": {...}}`(중계 → 탭) · `{"herdr": ...}`(탭 → 중계) 입니다.
//!
//! 윈도우에서도 같습니다. 소켓은 윈도우의 유닉스 소켓(uds_windows, src/control.rs 와 같음), 터미널 입력은 콘솔 모드,
//! `hc kill` 은 작업 개체(중계가 끝나면 에이전트도 끝남)로 맞춥니다.
//!
//! 대화 탭이 `{"herdr":"swap","argv":[…]}` 를 보내면 중계는 그대로 두고 안의 에이전트만 그 명령으로 바꿔 띄웁니다(Claude 의 계정을 옮길 때).
//! 터미널 주소가 그대로라, 이 대화가 `hc run` 으로 맡긴 일(부모가 끝나면 같이 끝남)도 계속 돕니다.

use std::io::{BufRead, BufReader, Read, Write};
#[cfg(unix)]
use std::os::unix::net::{UnixListener, UnixStream};
#[cfg(windows)]
use uds_windows::{UnixListener, UnixStream};
use std::process::{ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(unix)]
use std::sync::atomic::AtomicU32;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde_json::{json, Map, Value};

// HERDR 한국어 판: 프로그램 찾기 · npm 껍데기 풀기 · 작업 개체는 앱과 같이 씁니다(src/launch.rs).
#[path = "launch.rs"]
pub(crate) mod launch;
use crate::i18n::{tr, trf};

/// 에이전트 오류 출력은 끝의 이만큼만 둡니다.
const STDERR_KEEP: usize = 16 * 1024;
/// 터미널 화면에 쓰는 한 덩어리의 최대 길이(긴 답은 앞부분만).
const SHOW_MAX: usize = 4000;

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Claude,
    Codex,
    /// Antigravity CLI 의 ACP(Agent Client Protocol, `agy acp`): 한 줄에 JSON-RPC 2.0 한 건입니다.
    Antigravity,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum State {
    Idle,
    Working,
    Blocked,
    Done,
    Error,
}

impl State {
    fn word(self) -> &'static str {
        match self {
            State::Idle => "idle",
            State::Working => "working",
            State::Blocked => "blocked",
            State::Done => "done",
            State::Error => "error",
        }
    }
}

/// 붙어 있는 대화 탭. 쓰기는 따로 도는 스레드가 맡아, 탭이 읽지 않아도 중계가 멈추지 않습니다.
struct Client {
    lines: std::sync::mpsc::Sender<String>,
    stream: UnixStream,
    writer: std::thread::JoinHandle<()>,
}

/// 대화 탭이 다시 붙기 전에 보낸 session/prompt 입니다(watch 의 메서드 칸). 그 답은 새 대화 탭에 prompt_done 으로 알립니다.
const PROMPT_LEFT: &str = "session/prompt (left)";

/// HERDR 한국어 판: 중계 본체(main)가 기다리는 일입니다.
enum Order {
    /// 에이전트를 이 명령으로 바꿔 띄웁니다. 뒤의 값은 대화 탭이 붙인 표시(tag)입니다.
    Swap(Vec<String>, Value),
    /// 지금 에이전트가 끝났습니다(종료 코드).
    Exited(i32),
    /// Codex: 목표가 걸린 턴이 끝나고 REST 가 지났습니다(rest 의 번호). 그사이 다음 턴이 없었으면 이제 끝남으로 알립니다.
    Rested(u32),
}

/// Codex 가 목표를 이어 갈 때는 턴이 끝난 직후(0.1초쯤) 다음 턴을 엽니다. 이만큼 기다려도 없으면 정말 끝난 것입니다.
const REST: Duration = Duration::from_secs(3);

struct Host {
    kind: Kind,
    agent: ChildStdin,
    /// 지금 에이전트가 몇 번째인지입니다. 바꿔 띄운 뒤 앞 에이전트가 늦게 쓴 줄을 버립니다.
    turnover: u32,
    orders: std::sync::mpsc::Sender<Order>,
    /// 바꿔 띄우려고 지금 에이전트를 끝내는 중입니다. 그 에이전트가 마저 쓰는 줄은 버립니다.
    leaving: bool,
    /// 바꿔 띄운 에이전트가 아직 initialize 에 답하지 않았습니다. leaving · starting 동안 들어온 글은 쥐고 있다가 그 답 뒤에 넣습니다.
    starting: bool,
    /// 마지막으로 바꿔 띄울 때 대화 탭이 붙인 표시입니다(계정과 그 시각). 그대로 돌려줘, 탭이 지금 어느 계정인지 압니다. 바꾼 적이 없으면 null 입니다.
    tag: Value,
    /// 대화 탭이 붙은 횟수입니다. 끊긴 연결이 지금 탭의 것인지 가립니다.
    clients: u32,
    /// Claude 에 보낸 글이 있고 그 답의 턴이 아직 끝나지 않았습니다(claude_out 의 빈 턴 가리기).
    owed: bool,
    /// 쉬는 Claude 에 이름 바꾸기(/rename)를 보냈고 그 답이 아직 오지 않았습니다. 모델을 부르지 않으므로 기록 · 상태 · 끝남 알림에 넣지 않습니다.
    renaming: bool,
    client: Option<Client>,
    state: State,
    /// Claude 세션 id, Codex 스레드 id 또는 Antigravity(ACP) 세션 id.
    session: Option<String>,
    /// Antigravity: 지금 턴에 흘러온 답 글. 턴이 끝나면 터미널 화면에 한 번에 씁니다.
    said: String,
    /// Antigravity: 이어 열 때 다시 온 사용자 글. 글이 끝나면 기록에 씁니다.
    heard: String,
    /// Antigravity: 이 중계가 아직 아무 대화도 기록하지 않았는지. 처음 이어 열 때만 다시 온 지난 글을 기록해, 브라우저로 보기에 지난 대화가 한 번만 보입니다.
    fresh: bool,
    /// Codex 의 지금 턴 id(중지에 씁니다).
    turn: Option<String>,
    /// Codex: 이번 턴에 하위 에이전트(multi_agent)를 띄웠는지. 띄운 턴은 메인 턴 끝(turn/completed)이 오지 않아 쉬는 상태로 끝을 압니다.
    spawned: bool,
    /// Codex: 쉬는 상태로 먼저 끝낸 턴 id. 뒤늦게 그 턴의 turn/completed 가 오면 넘어갑니다.
    closed: Option<String>,
    /// Codex: 목표(thread/goal, "끝까지 이어 하기")가 걸려 있는지. 걸려 있으면 턴이 끝나도 곧 다음 턴이 열립니다.
    goal: bool,
    /// Codex: 목표가 걸린 채 턴이 끝나 다음 턴을 기다리는지. 그동안은 일하는 중으로 둡니다.
    resting: bool,
    rest: u32,
    /// Codex: 터미널 입력으로 턴을 열 때 쓸 설정(모델 · 승인 정책 · 샌드박스).
    defaults: Option<Value>,
    /// 답을 기다리는 에이전트의 요청(승인 등): (id, 원래 줄). 대화 탭이 다시 붙으면 다시 보냅니다.
    pending: Vec<(String, String)>,
    /// 대화 탭이 보낸 요청 중 답을 눈여겨볼 것: (id, 메서드).
    watch: Vec<(String, String)>,
    /// initialize 의 답. 다시 붙는 대화 탭은 initialize 를 다시 보내지 않고 이것을 씁니다.
    init: Option<Value>,
    /// 일하는 중에 들어온 터미널 입력. 턴이 끝나면 넣습니다.
    queue: Vec<String>,
    /// 턴 끝(또는 스레드 열림) 줄을 대화 탭에 넘긴 뒤에 대기열을 넣습니다.
    drain_next: bool,
    next: u64,
    stderr: Arc<Mutex<String>>,
}

fn lock(host: &Mutex<Host>) -> MutexGuard<'_, Host> {
    host.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// HERDR 한국어 판: 화면에 쓴 내용을 종류별로 한 줄씩 남깁니다. 폰에서 보기(src/phone.rs)가 이것으로 대화를 채팅 모양으로 그립니다.
/// 소켓 옆 `<이름>.events.jsonl` 에 { k: user · answer · tool · wait · error · end · note, t: 글, at: 밀리초 } 를 씁니다.
/// 4MB 를 넘으면 뒤 절반만 남기고, 중계가 뜰 때 14일 지난 기록은 지웁니다.
static EVENTS: Mutex<Option<std::path::PathBuf>> = Mutex::new(None);
const EVENTS_MAX: u64 = 4 * 1024 * 1024;
const EVENT_TEXT_MAX: usize = 100_000;

pub fn events_path(sock: &str) -> std::path::PathBuf {
    std::path::Path::new(sock).with_extension("events.jsonl")
}

fn record(kind: &str, text: &str) {
    let Ok(slot) = EVENTS.lock() else { return };
    let Some(path) = slot.as_ref() else { return };
    let line = format!("{}\n", json!({ "k": kind, "t": clip(text.trim(), EVENT_TEXT_MAX), "at": now_ms() }));
    let mut options = std::fs::OpenOptions::new();
    options.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    if let Ok(mut file) = options.open(path) {
        let _ = file.write_all(line.as_bytes());
    }
    if std::fs::metadata(path).is_ok_and(|m| m.len() > EVENTS_MAX)
        && let Ok(all) = std::fs::read(path)
    {
        let half = all.len() / 2;
        let start = all[half..].iter().position(|b| *b == b'\n').map_or(all.len(), |i| half + i + 1);
        let tmp = path.with_extension("jsonl.tmp");
        if std::fs::write(&tmp, &all[start..]).is_ok() {
            let _ = std::fs::rename(&tmp, path);
        }
    }
}

/// 14일 넘게 바뀌지 않은 대화 기록(<이름>.events.jsonl)을 지웁니다.
fn sweep_events(dir: &std::path::Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let old = std::time::SystemTime::now() - Duration::from_secs(14 * 24 * 3600);
    for entry in entries.flatten() {
        let path = entry.path();
        if path.to_string_lossy().ends_with(".events.jsonl") && entry.metadata().and_then(|m| m.modified()).is_ok_and(|t| t < old) {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// 터미널 화면에 씁니다(줄 끝은 터미널이 \r\n 으로 바꿉니다).
fn show(text: &str) {
    let mut out = std::io::stdout().lock();
    let _ = out.write_all(text.as_bytes());
    let _ = out.flush();
}

fn clip(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.to_owned();
    }
    let mut cut = max;
    while !text.is_char_boundary(cut) {
        cut -= 1;
    }
    format!("{}…", &text[..cut])
}

fn first_line(text: &str) -> String {
    clip(text.lines().next().unwrap_or(""), 160)
}

/// HERDR 한국어 판: agy 의 하위 에이전트가 쓴 도구의 번호인지입니다("<대화 id>:call_…").
fn from_child(id: &str) -> bool {
    id.split_once(':').is_some_and(|(chat, _)| chat.len() == 36 && chat.bytes().enumerate().all(|(i, b)| if matches!(i, 8 | 13 | 18 | 23) { b == b'-' } else { b.is_ascii_hexdigit() }))
}

/// HERDR 한국어 판: Antigravity 도구 호출의 한 줄입니다. 앞 낱말은 Claude 의 도구 이름으로 맞춰, 폰이 "실행" · "읽기" 처럼 화면 언어로 보입니다(src/phone/page.html 의 TOOL).
/// agy 는 명령마다 무엇을 하는지 한 줄(rawInput.toolSummary)을 같이 보내, about 이면 명령 대신 그 글을 씁니다(antigravity.js 의 tool 과 같음).
fn acp_label(u: &Value, about: bool) -> String {
    let title = first_line(u["title"].as_str().unwrap_or(""));
    let summary = u["rawInput"]["toolSummary"].as_str().map(|s| first_line(s.trim())).filter(|s| about && !s.is_empty());
    let what = summary.unwrap_or_else(|| title.strip_prefix("File ").unwrap_or(&title).to_owned());
    let name = match (u["name"].as_str().unwrap_or(""), u["kind"].as_str().unwrap_or("")) {
        ("search_web", _) => "WebSearch",
        ("write_file", _) => "Write",
        (_, "execute") => "Bash",
        (_, "read") => "Read",
        (_, "edit") => "Edit",
        (_, "search") => "Grep",
        (_, "fetch") => "WebFetch",
        _ => return title,
    };
    format!("{name} {what}")
}

/// HERDR 한국어 판: Codex 명령의 한 줄입니다. Codex 는 명령의 설명을 보내지 않지만, 읽기 · 찾기만 하는 명령은 나눠서 알려 줍니다(commandActions, 세션 파일은 parsed_cmd).
/// 그런 명령은 파일 이름 · 찾는 말로 보이고, 하나라도 모르는 명령이 섞이면 None 이라 명령 그대로 보입니다(codex.js 의 commandLabel 과 같은 규칙).
pub(crate) fn codex_label(actions: &Value) -> Option<String> {
    let actions = actions.as_array().filter(|a| !a.is_empty())?;
    let (mut reads, mut finds, mut lists) = (Vec::<String>::new(), Vec::<String>::new(), Vec::<String>::new());
    for a in actions {
        let text = |key: &str| a[key].as_str().filter(|s| !s.is_empty());
        let (list, line) = match a["type"].as_str()? {
            "read" => (&mut reads, text("name").map(str::to_owned)),
            "search" => (&mut finds, text("query").map(|q| [format!("\"{q}\"")].into_iter().chain(text("path").map(str::to_owned)).collect::<Vec<_>>().join(" ")).or_else(|| text("path").map(str::to_owned))),
            "listFiles" | "list_files" => (&mut lists, text("path").map(str::to_owned)),
            _ => return None,
        };
        if let Some(line) = line.filter(|l| !list.contains(l)) {
            list.push(line);
        }
    }
    let line = if !reads.is_empty() {
        format!("Read {}", [reads.join(", ")].into_iter().chain(finds).collect::<Vec<_>>().join(" · "))
    } else if !finds.is_empty() {
        format!("Grep {}", finds.join(" · "))
    } else if !lists.is_empty() {
        format!("Glob {}", lists.join(", "))
    } else {
        return None;
    };
    Some(first_line(&line))
}

/// 도구 입력에서 한 줄 요약(명령 · 파일 · 찾는 말)을 고릅니다.
fn summary(input: &Value) -> String {
    for key in ["command", "file_path", "notebook_path", "path", "pattern", "url", "query", "description"] {
        if let Some(text) = input.get(key).and_then(Value::as_str) {
            return first_line(text);
        }
    }
    String::new()
}

fn key(id: &Value) -> String {
    match id {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

impl Host {
    fn app(&self) -> &'static str {
        match self.kind {
            Kind::Claude => "claude-code",
            Kind::Codex => "codex",
            Kind::Antigravity => "antigravity",
        }
    }

    /// 상태를 OSC 7501 로 알립니다(hc 가 status · wait · 알림에 씁니다).
    fn busy(&self) -> bool {
        matches!(self.state, State::Working | State::Blocked)
    }

    fn new(kind: Kind, agent: ChildStdin, orders: std::sync::mpsc::Sender<Order>, argv: &[String], stderr: Arc<Mutex<String>>) -> Self {
        Host {
            kind,
            agent,
            turnover: 0,
            orders,
            leaving: false,
            starting: false,
            tag: Value::Null,
            clients: 0,
            owed: false,
            renaming: false,
            client: None,
            state: State::Idle,
            session: match kind { Kind::Claude => resumed(argv), Kind::Codex | Kind::Antigravity => None },
            said: String::new(),
            heard: String::new(),
            fresh: true,
            turn: None,
            spawned: false,
            closed: None,
            goal: false,
            resting: false,
            rest: 0,
            defaults: None,
            pending: Vec::new(),
            watch: Vec::new(),
            init: None,
            queue: Vec::new(),
            drain_next: false,
            next: 0,
            stderr,
        }
    }

    fn report(&mut self, state: State) {
        self.state = state;
        let kind = if state == State::Blocked { ":kind=permission" } else { "" };
        show(&format!("\x1b]7501;state={}:app={}{kind}\x1b\\", state.word(), self.app()));
    }

    fn send_client(&mut self, line: &str) {
        if let Some(client) = self.client.as_ref()
            && client.lines.send(format!("{line}\n")).is_err()
        {
            self.client = None;
        }
    }

    fn send_agent(&mut self, value: &Value) {
        let _ = self.agent.write_all(format!("{value}\n").as_bytes());
        let _ = self.agent.flush();
    }

    fn host_line(&mut self, body: Value) {
        self.send_client(&json!({ "herdr_host": body }).to_string());
    }

    /// 에이전트를 바꾸지 못했습니다. 바꾸는 사이 받아 둔 글은 이 중계가 끝나면 사라지므로, 대화 탭의 대기열로 먼저 돌려줍니다.
    fn swap_failed(&mut self) {
        self.leaving = false;
        for text in std::mem::take(&mut self.queue) {
            if self.client.is_some() {
                self.host_line(json!({ "type": "queued", "text": text }));
            }
            if self.client.is_none() {
                self.queue.push(text);
            }
        }
        self.host_line(json!({ "type": "swap_failed" }));
    }

    fn id(&mut self) -> String {
        self.next += 1;
        format!("relay-{}", self.next)
    }

    /// 새 에이전트로 바뀌었습니다. 앞 에이전트의 턴 · 승인 · initialize 답은 버립니다. 대화 탭은 다시 붙어 initialize 부터 합니다.
    fn swapped(&mut self, agent: ChildStdin, argv: &[String], tag: Value, stderr: Arc<Mutex<String>>) {
        self.agent = agent;
        self.turnover += 1;
        self.leaving = false;
        self.starting = true;
        self.tag = tag;
        self.owed = false;
        self.renaming = false;
        self.session = resumed(argv);
        self.stderr = stderr;
        self.turn = None;
        self.goal = false;
        self.resting = false;
        self.init = None;
        self.pending.clear();
        self.watch.clear();
        self.drain_next = false;
        self.report(State::Idle);
        self.host_line(json!({ "type": "swapped", "tag": self.tag }));
        self.release();
    }

    /// 바꿔 띄운 에이전트에 initialize 를 보낼 대화 탭이 없으면 기다리지 않고, 쥔 글을 바로 넣습니다. 탭은 다시 붙을 때 맞춥니다.
    fn release(&mut self) {
        if self.client.is_none() && std::mem::take(&mut self.starting) {
            self.drain();
        }
    }

    /// 대화 탭의 연결이 끊겼습니다(앱을 끔 · 창을 옮김). 그사이 새 탭이 붙었으면 그대로 둡니다.
    fn client_left(&mut self, which: u32) {
        if self.clients == which {
            self.client = None;
            self.release();
        }
    }

    /// 대화 탭이 (다시) 붙었습니다: 지금 상태와 답을 기다리는 요청을 보냅니다.
    fn attach(&mut self, stream: UnixStream) -> u32 {
        if let Some(old) = self.client.take() {
            let _ = old.stream.shutdown(std::net::Shutdown::Both);
        }
        self.clients += 1;
        // 앞 창이 보낸 session/prompt 의 답은 새 창이 모르는 번호라, 중계가 넣은 것처럼 prompt_done 으로 알립니다.
        for (_, method) in &mut self.watch {
            if method == "session/prompt" {
                *method = PROMPT_LEFT.to_owned();
            }
        }
        let Ok(mut out) = stream.try_clone() else { return self.clients };
        let (lines, queued) = std::sync::mpsc::channel::<String>();
        let writer = std::thread::spawn(move || {
            for line in queued {
                if out.write_all(line.as_bytes()).is_err() {
                    break;
                }
            }
        });
        self.client = Some(Client { lines, stream, writer });
        let hello = json!({
            "type": "hello",
            "kind": match self.kind { Kind::Claude => "claude", Kind::Codex => "codex", Kind::Antigravity => "antigravity" },
            // 목표로 이어질 턴을 기다리는 3초 안에 붙은 탭에는 쉬는 중으로 알립니다. 이어지지 않으면 탭이 받을 끝 알림이 없습니다.
            "state": if self.resting { State::Done.word() } else { self.state.word() },
            // Claude: 보낸 글의 답을 기다리는지입니다. 끊긴 일의 빈 턴만 도는 중이면 false 입니다.
            "owed": self.owed,
            "tag": self.tag,
            "session": self.session,
            "turn": self.turn,
            // Antigravity: 답을 기다리는 session/prompt 수입니다. 다시 붙은 대화 탭은 이 수만큼 prompt_done 을 받으면 턴이 끝난 것으로 봅니다.
            "prompts": self.prompts(),
            // Antigravity: 턴이 끝나면 넣을 글을 쥐고 있는지입니다. 대화 탭은 그 글의 턴까지 끝난 뒤에 지난 글을 다시 불러옵니다.
            "queued": !self.queue.is_empty(),
            "init": self.init,
            "defaults": self.defaults,
            "terminal": std::env::var("HC_TERMINAL_ID").ok(),
            // HERDR 한국어 판: 이 중계가 알아듣는 터미널 명령입니다(/allow · /deny, /answer, --lang). 대화 탭이 chat.relays 에 저장하고, 브라우저로 보기가 봅니다.
            // swap 은 안의 에이전트만 바꿔 띄우기입니다(Claude 만).
            "caps": if self.kind == Kind::Claude { json!(["allow", "answer", "lang", "swap"]) } else { json!(["allow", "answer", "lang"]) },
        });
        self.host_line(hello);
        for line in self.pending.iter().map(|(_, line)| line.clone()).collect::<Vec<_>>() {
            self.send_client(&line);
        }
        self.clients
    }

    /// Antigravity: 답을 기다리는 session/prompt 수입니다. 일하는 중에 보탠 글도 따로 답이 와서, 하나도 남지 않아야 턴이 끝난 것입니다.
    fn prompts(&self) -> usize {
        self.watch.iter().filter(|(_, method)| method == "session/prompt" || method == PROMPT_LEFT).count()
    }

    /// Antigravity: 세션을 이어 여는 중인지입니다(session/load 의 답을 기다림). 그동안 지난 글이 다시 옵니다.
    fn loading(&self) -> bool {
        self.watch.iter().any(|(_, method)| method == "session/load")
    }

    /// Antigravity: 지금까지 흘러온 답 글을 터미널 화면에 씁니다. 이어 열며 다시 온 글은 기록에만 씁니다.
    fn say(&mut self) {
        let text = std::mem::take(&mut self.said);
        if !text.trim().is_empty() {
            record("answer", &text);
            if !self.loading() {
                show(&format!("\n{}\n", clip(text.trim(), SHOW_MAX)));
            }
        }
    }

    /// Antigravity: 이어 열며 다시 온 사용자 글을 기록에 씁니다. 붙인 파일 · hc 안내의 내용은 뺍니다(antigravity.js 의 REFERENCED 와 같음).
    fn hear(&mut self) {
        let text = std::mem::take(&mut self.heard);
        let text = text.split("\n--- Content from referenced ").next().unwrap_or("").replace("@herdr://hc-guide", "");
        if !text.trim().is_empty() {
            record("user", &text);
        }
    }

    /// 에이전트가 쓴 한 줄: 상태 · 화면을 고치고 대화 탭에 넘깁니다.
    fn on_agent(&mut self, line: &str) {
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            self.send_client(line);
            return;
        };
        let forward = match self.kind {
            Kind::Claude => self.claude_out(&v),
            Kind::Codex => self.codex_out(&v),
            Kind::Antigravity => self.acp_out(&v),
        };
        if forward {
            self.send_client(line);
        }
        if std::mem::take(&mut self.drain_next) {
            self.drain();
        }
    }

    fn claude_out(&mut self, v: &Value) -> bool {
        match v["type"].as_str().unwrap_or("") {
            "system" if v["subtype"] == "init" => {
                self.session = v["session_id"].as_str().map(str::to_owned).or(self.session.take());
                // 일하는 중에 보낸 글이 그 턴에 들어가지 못하면, 결과(result) 뒤에 새 턴이 init 으로 시작합니다.
                // 이름 바꾸기도 init 으로 시작합니다. 다른 턴이면 그 답이 올 때 일하는 중으로 둡니다.
                if !self.busy() && !self.renaming {
                    self.report(State::Working);
                }
            }
            "control_request" if v["request"]["subtype"] == "can_use_tool" => {
                let id = key(&v["request_id"]);
                self.pending.push((id, v.to_string()));
                let r = &v["request"];
                record("wait", &format!("{} {}", r["tool_name"].as_str().unwrap_or(""), summary(&r["input"])));
                show(&format!("  ⏸ {}\n", trf("Waiting for approval: {} {}", &[&r["tool_name"].as_str().unwrap_or(""), &summary(&r["input"])])));
                self.report(State::Blocked);
            }
            "control_response" => {
                let id = key(&v["response"]["request_id"]);
                if id.starts_with("relay-") {
                    return false;
                }
                if self.watch.iter().any(|(w, m)| *w == id && m == "initialize") {
                    self.init = Some(v.clone());
                    self.drain_next |= std::mem::take(&mut self.starting);
                }
                self.watch.retain(|(w, _)| *w != id);
            }
            "assistant" if self.renaming && v["message"]["model"] == "<synthetic>" && v["message"]["content"][0]["text"].as_str().is_some_and(renamed) => {}
            "result" if self.renaming && v["num_turns"] == 0 && v["result"].as_str().is_some_and(renamed) => {
                self.renaming = false;
            }
            // 이름 바꾸기 사이에 시작한 다른 턴입니다. 그 턴의 init 을 넘겼으므로 첫 출력에서 일하는 중으로 둡니다(이름 바꾸기는 stream_event 를 내지 않음).
            "stream_event" if self.renaming && v["parent_tool_use_id"].is_null() && !self.busy() => self.report(State::Working),
            "assistant" if v["parent_tool_use_id"].is_null() => {
                if self.renaming && !self.busy() {
                    self.report(State::Working);
                }
                for block in v["message"]["content"].as_array().into_iter().flatten() {
                    match block["type"].as_str().unwrap_or("") {
                        "text" => {
                            record("answer", block["text"].as_str().unwrap_or(""));
                            show(&format!("\n{}\n", clip(block["text"].as_str().unwrap_or("").trim(), SHOW_MAX)));
                        }
                        "tool_use" => {
                            record("tool", &format!("{} {}", block["name"].as_str().unwrap_or(""), summary(&block["input"])));
                            show(&format!("  ▸ {} {}\n", block["name"].as_str().unwrap_or(""), summary(&block["input"])));
                        }
                        _ => {}
                    }
                }
            }
            // HERDR 한국어 판: 이어 연 claude 가 끊긴 일마다 내는, 모델을 부르지 않은 빈 턴입니다(defaults/mods/chat/claude.js 의 finish 와 같음).
            // 보낸 글이 있으면 그 답의 턴이 뒤따르므로 일하는 중으로 두고, 없으면 끝났다고 알리지 않고 쉬는 상태로 돌아갑니다.
            "result" if v["origin"]["kind"] == "task-notification" && v["num_turns"] == 0 && v["is_error"] != true => {
                // 바꿔 띄운 claude 는 initialize 에 답하기 전에 이 턴을 냅니다. 쥔 글은 그 답 뒤에 넣습니다(starting).
                if !self.owed {
                    self.report(State::Idle);
                    self.drain_next |= !self.starting;
                }
            }
            "result" => {
                self.owed = false;
                // HERDR 한국어 판: 턴이 끝나면 답하지 않은 승인 · 질문은 지웁니다.
                // 중지하면 대화 탭은 카드만 닫고 답을 보내지 않아, 남겨 두면 다시 붙을 때(hello 뒤) 끝난 도구에 승인 카드가 되살아납니다.
                self.pending.clear();
                let failed = v["is_error"] == true && v["subtype"] != "success";
                show(&format!("  ─ {}\n\n", if failed { tr("Turn failed") } else { tr("Turn done") }));
                self.report(if failed { State::Error } else { State::Done });
                self.drain_next = true;
            }
            _ => {}
        }
        true
    }

    fn codex_out(&mut self, v: &Value) -> bool {
        let method = v["method"].as_str().unwrap_or("");
        if let Some(id) = v.get("id") {
            let id = key(id);
            if !method.is_empty() {
                // 서버 요청(승인 등): 대화 탭이 답할 때까지 둡니다.
                self.pending.push((id, v.to_string()));
                if method.ends_with("requestApproval") {
                    let p = &v["params"];
                    let what = p["command"].as_str().map(first_line).or_else(|| p["reason"].as_str().map(first_line)).unwrap_or_default();
                    record("wait", &what);
                    show(&format!("  ⏸ {}\n", trf("Waiting for approval: {}", &[&what])));
                    self.report(State::Blocked);
                }
                return true;
            }
            // 답: 중계가 보낸 요청의 답은 대화 탭에 넘기지 않습니다.
            if id.starts_with("relay-") {
                if let Some(message) = v["error"]["message"].as_str() {
                    record("error", message);
                    show(&format!("  ! {}\n", first_line(message)));
                }
                return false;
            }
            if let Some(pos) = self.watch.iter().position(|(w, _)| *w == id) {
                let (_, asked) = self.watch.remove(pos);
                match asked.as_str() {
                    "initialize" => self.init = Some(v.clone()),
                    "thread/start" | "thread/resume" => {
                        if let Some(thread) = v["result"]["thread"]["id"].as_str() {
                            self.session = Some(thread.to_owned());
                        }
                        // 스레드가 생기기 전에 받은 터미널 입력을 넣습니다.
                        if !matches!(self.state, State::Working | State::Blocked) {
                            self.drain_next = true;
                        }
                    }
                    _ => {}
                }
            }
            return true;
        }
        let p = &v["params"];
        // 하위 에이전트(multi_agent)의 스레드 알림도 같은 연결로 옵니다. 메인 스레드 것만 상태 · 터미널 화면에 씁니다(대화 탭에는 넘김).
        if let (Some(thread), Some(main)) = (p["threadId"].as_str(), self.session.as_deref()) {
            if thread != main {
                return true;
            }
        }
        match method {
            "thread/started" => {
                if self.session.is_none() {
                    if let Some(thread) = p["thread"]["id"].as_str() {
                        self.session = Some(thread.to_owned());
                    }
                }
            }
            "turn/started" => {
                self.turn = p["turn"]["id"].as_str().map(str::to_owned);
                self.spawned = false;
                self.resting = false;
                if self.state != State::Blocked {
                    self.report(State::Working);
                }
                self.steer_queue();
            }
            "turn/completed" if self.closed.is_some() && p["turn"]["id"].as_str() == self.closed.as_deref() => {}
            "thread/status/changed" if self.spawned && p["status"]["type"] == "idle" && self.state == State::Working => {
                record("end", "");
                show(&format!("  ─ {}\n\n", tr("Turn done")));
                self.closed = self.turn.take();
                self.spawned = false;
                self.turn_over(State::Done);
            }
            "thread/goal/updated" => self.goal = p["goal"]["status"] == "active",
            "thread/goal/cleared" => self.goal = false,
            "turn/completed" => {
                self.turn = None;
                let failed = p["turn"]["status"] == "failed";
                show(&format!("  ─ {}\n\n", if failed { tr("Turn failed") } else { tr("Turn done") }));
                let stopped = p["turn"]["status"] == "interrupted";
                self.goal &= !failed && !stopped;
                self.turn_over(if failed { State::Error } else { State::Done });
            }
            "item/started" if p["item"]["type"] == "subAgentActivity" => {
                self.spawned = true;
                let item = &p["item"];
                record("tool", &trf("Subagent {} {}", &[&item["agentPath"].as_str().unwrap_or(""), &item["model"].as_str().unwrap_or("")]));
                show(&format!("  ▸ {}\n", trf("Subagent {} {}", &[&item["agentPath"].as_str().unwrap_or(""), &item["model"].as_str().unwrap_or("")])));
            }
            "item/completed" => {
                let item = &p["item"];
                match item["type"].as_str().unwrap_or("") {
                    "agentMessage" => {
                        record("answer", item["text"].as_str().unwrap_or(""));
                        show(&format!("\n{}\n", clip(item["text"].as_str().unwrap_or("").trim(), SHOW_MAX)));
                    }
                    "commandExecution" => {
                        let line = codex_label(&item["commandActions"]).unwrap_or_else(|| trf("Command {}", &[&first_line(item["command"].as_str().unwrap_or(""))]));
                        record("tool", &line);
                        show(&format!("  ▸ {line}\n"));
                    }
                    "fileChange" => {
                        let paths: Vec<&str> = item["changes"].as_array().into_iter().flatten().filter_map(|c| c["path"].as_str()).collect();
                        record("tool", &trf("Edit files {}", &[&paths.join(", ")]));
                        show(&format!("  ▸ {}\n", trf("Edit files {}", &[&paths.join(", ")])));
                    }
                    _ => {}
                }
            }
            "error" if p["willRetry"] != true => {
                record("error", p["error"]["message"].as_str().unwrap_or(""));
                show(&format!("  ! {}\n", first_line(p["error"]["message"].as_str().unwrap_or(""))));
            }
            _ => {}
        }
        true
    }

    /// Antigravity(ACP): 턴의 끝은 알림이 아니라 session/prompt 요청의 답입니다.
    /// 대화 탭이 보낸 것도, 중계가 넣은 것(hc send)도 답을 지켜보다 끝을 알립니다.
    fn acp_out(&mut self, v: &Value) -> bool {
        let method = v["method"].as_str().unwrap_or("");
        if let Some(id) = v.get("id") {
            let id = key(id);
            if !method.is_empty() {
                // 에이전트의 요청(승인 등): 대화 탭이 답할 때까지 둡니다.
                self.pending.push((id, v.to_string()));
                if method == "session/request_permission" {
                    // 허용을 묻는 줄에는 요약이 아니라 실제 명령을 보입니다.
                    let title = first_line(&acp_label(&v["params"]["toolCall"], false));
                    record("wait", &title);
                    show(&format!("  ⏸ {}\n", trf("Waiting for approval: {}", &[&title])));
                    self.report(State::Blocked);
                }
                return true;
            }
            let asked = self.watch.iter().position(|(w, _)| *w == id).map(|pos| self.watch.remove(pos).1);
            match asked.as_deref() {
                Some("initialize") => self.init = Some(v.clone()),
                Some("session/new" | "session/load") => {
                    if let Some(session) = v["result"]["sessionId"].as_str() {
                        self.session = Some(session.to_owned());
                    }
                    // 이어 열며 다시 온 지난 글은 터미널에 쓰지 않습니다.
                    self.hear();
                    let text = std::mem::take(&mut self.said);
                    if !text.trim().is_empty() {
                        record("answer", &text);
                    }
                    if v.get("error").is_none() {
                        self.fresh = false;
                    }
                    if !matches!(self.state, State::Working | State::Blocked) {
                        self.drain_next = true;
                    }
                }
                Some("session/prompt" | PROMPT_LEFT) => {
                    let failed = v.get("error").is_some() || v["result"]["stopReason"] == "refusal";
                    self.say();
                    if let Some(message) = v["error"]["message"].as_str() {
                        record("error", message);
                        show(&format!("  ! {}\n", first_line(message)));
                    }
                    // 같은 턴에 보탠 글의 답이 남아 있으면 아직 일하는 중입니다.
                    if self.prompts() == 0 {
                        show(&format!("  ─ {}\n\n", if failed { tr("Turn failed") } else { tr("Turn done") }));
                        // 턴이 끝나면(멈춤 포함) agy 는 답을 받지 못한 승인 요청을 버립니다.
                        self.pending.clear();
                        self.report(if failed { State::Error } else { State::Done });
                        self.drain_next = true;
                    }
                    if id.starts_with("relay-") || asked.as_deref() == Some(PROMPT_LEFT) {
                        // 중계가 넣은 턴의 끝은 대화 탭이 기다리는 답이 아니므로 따로 알립니다.
                        self.host_line(json!({ "type": "prompt_done", "result": v["result"], "error": v["error"] }));
                        return false;
                    }
                }
                _ => {}
            }
            return !id.starts_with("relay-");
        }
        if method == "session/update" {
            let u = &v["params"]["update"];
            // 다시 붙은 대화 탭이 이어 열어 지난 글이 또 오는 것입니다. 이미 기록했으므로 대화 탭에만 넘깁니다.
            let replay = self.loading();
            if replay && !self.fresh {
                return true;
            }
            let text = u["content"]["text"].as_str().unwrap_or("");
            match u["sessionUpdate"].as_str().unwrap_or("") {
                "user_message_chunk" if replay => {
                    self.say();
                    self.heard.push_str(text);
                }
                "agent_message_chunk" => {
                    self.hear();
                    self.said.push_str(text);
                }
                // 하위 에이전트가 쓴 도구(번호가 "<대화 id>:call_…")는 이 대화의 기록에 넣지 않습니다(antigravity.js 의 fromChild 와 같음).
                "tool_call" if from_child(u["toolCallId"].as_str().unwrap_or("")) => {}
                "tool_call" => {
                    self.hear();
                    self.say();
                    let title = if u["name"] == "invoke_subagent" {
                        let input = &u["rawInput"];
                        trf("Subagent {} {}", &[&first_line(input["Role"].as_str().unwrap_or("")), &input["Model"].as_str().filter(|m| *m != "inherit").unwrap_or("")])
                    } else {
                        acp_label(u, true)
                    };
                    record("tool", &title);
                    if !replay {
                        show(&format!("  ▸ {}\n", first_line(&title)));
                    }
                }
                _ => {}
            }
        }
        true
    }

    /// 대화 탭이 쓴 한 줄: 중계 명령이면 처리하고, 아니면 에이전트에 넘깁니다.
    fn on_client(&mut self, line: &str) {
        // 깨진 줄을 넘기면 claude 가 끝나므로 버립니다.
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            show(&format!("  ! {}\n", trf("Dropped a line from the chat tab that is not JSON: {}", &[&first_line(line)])));
            return;
        };
        if let Some(command) = v.get("herdr") {
            match command.as_str().unwrap_or("") {
                "defaults" => self.defaults = Some(v["turn"].clone()),
                "send" => self.submit(v["text"].as_str().unwrap_or("").to_owned(), false),
                "swap" if self.kind == Kind::Claude => {
                    let argv: Vec<String> = v["argv"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect();
                    // 그사이 다른 곳(폰 · hc send)에서 온 글로 턴이 시작됐으면 끊지 않습니다. 대화 탭이 그 턴이 끝난 뒤 다시 보냅니다.
                    // 이미 바꾸는 중일 때도 같습니다. 답하지 않으면 탭이 앞선 바꾸기의 결과를 이번 것으로 압니다.
                    if matches!(self.state, State::Working | State::Blocked) || self.leaving {
                        self.host_line(json!({ "type": "swap_failed", "busy": true }));
                    } else if !argv.is_empty() {
                        self.leaving = true;
                        let _ = self.orders.send(Order::Swap(argv, v["tag"].clone()));
                    }
                }
                _ => {}
            }
            return;
        }
        match self.kind {
            Kind::Claude => match v["type"].as_str().unwrap_or("") {
                "control_response" => self.answered(&key(&v["response"]["request_id"])),
                "control_request" => {
                    let id = key(&v["request_id"]);
                    self.watch.push((id, v["request"]["subtype"].as_str().unwrap_or("").to_owned()));
                }
                "user" => {
                    let content = &v["message"]["content"];
                    // 이름 바꾸기입니다(defaults/mods/chat/claude.js 의 renameLive). 턴이 끝나자마자 대기하던 글이 들어가 일하는 중에 올 수도 있습니다.
                    if content.as_str().is_some_and(|c| c.starts_with("/rename ")) {
                        self.renaming = true;
                        self.send_agent(&v);
                        return;
                    }
                    self.owed = true;
                    let text = match content.as_str() {
                        Some(text) => text.to_owned(),
                        None => content.as_array().into_iter().flatten().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n"),
                    };
                    record("user", &text);
                    show(&format!("\n> {}\n", clip(text.trim(), SHOW_MAX)));
                    self.report(State::Working);
                }
                _ => {}
            },
            Kind::Codex => {
                let method = v["method"].as_str().unwrap_or("");
                match (v.get("id"), method.is_empty()) {
                    (Some(id), true) => self.answered(&key(id)),
                    (Some(id), false) => {
                        self.watch.push((key(id), method.to_owned()));
                        if method == "turn/start" {
                            let mut turn = v["params"].as_object().cloned().unwrap_or_default();
                            let text = turn.get("input").and_then(Value::as_array).into_iter().flatten().filter_map(|i| i["text"].as_str()).collect::<Vec<_>>().join("\n");
                            record("user", &text);
                            show(&format!("\n> {}\n", clip(text.trim(), SHOW_MAX)));
                            turn.remove("input");
                            turn.remove("threadId");
                            self.defaults = Some(Value::Object(turn));
                            self.report(State::Working);
                        }
                    }
                    _ => {}
                }
            }
            Kind::Antigravity => {
                let method = v["method"].as_str().unwrap_or("");
                match (v.get("id"), method.is_empty()) {
                    (Some(id), true) => self.answered(&key(id)),
                    (Some(id), false) => {
                        let steering = self.prompts() > 0;
                        self.watch.push((key(id), method.to_owned()));
                        match method {
                            "session/prompt" => {
                                // 일하는 중에 보탠 글이면 그 앞의 답부터 씁니다. 승인을 기다리는 중이면 그 상태를 그대로 둡니다.
                                if steering {
                                    self.say();
                                }
                                let text = v["params"]["prompt"].as_array().into_iter().flatten().filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join("\n");
                                // 대화 탭이 도는 턴에 넣은 Herdr 의 안내(antigravity.js 의 steerNote)는 사용자가 쓴 글이 아니라 알림으로 남깁니다.
                                if steering && text.starts_with("Herdr: ") {
                                    record("note", &text);
                                    show(&format!("  ({})\n", first_line(&text)));
                                } else {
                                    record("user", &text);
                                    show(&format!("\n> {}\n", clip(text.trim(), SHOW_MAX)));
                                }
                                self.said.clear();
                                self.fresh = false;
                                if !steering {
                                    self.report(State::Working);
                                }
                            }
                            // 이어 열기는 답에 세션 id 가 없어, 보낸 값을 씁니다.
                            "session/load" => self.session = v["params"]["sessionId"].as_str().map(str::to_owned).or(self.session.take()),
                            _ => {}
                        }
                    }
                    _ => {}
                }
            }
        }
        self.send_agent(&v);
    }

    /// HERDR 한국어 판: 기다리는 첫 승인 요청에 이 중계가 직접 답합니다(터미널의 /허용 · /거부).
    /// 질문(AskUserQuestion)처럼 고를 답이 있는 요청은 건너뜁니다. 붙은 대화 탭에는 answered 로 알려 카드를 닫게 합니다.
    fn answer_pending(&mut self, allow: bool) {
        let found = self.pending.iter().find_map(|(id, line)| {
            let v: Value = serde_json::from_str(line).ok()?;
            approval_reply(self.kind, &v, allow).map(|(reply, original)| (id.clone(), reply, original))
        });
        let Some((id, reply, original)) = found else {
            show(&format!("  ({})\n", tr("No approval is waiting for an answer")));
            return;
        };
        self.send_agent(&reply);
        record("note", &if allow { tr("Allowed the request") } else { tr("Denied the request") });
        show(&if allow { format!("  ✓ {}\n", tr("Allowed the request")) } else { format!("  ✗ {}\n", tr("Denied the request")) });
        self.host_line(json!({ "type": "answered", "id": original, "allow": allow }));
        self.answered(&id);
    }

    /// HERDR 한국어 판: 기다리는 질문(Claude 의 AskUserQuestion)에 이 중계가 직접 답합니다(터미널의 `/답 <JSON>`, 브라우저로 보기의 질문 양식).
    /// answers 는 질문 글 → 고른 답(여럿이면 쉼표로 이음)이고, None 이면 답하지 않고 넘깁니다. 붙은 대화 탭에는 answered 로 알려 양식을 닫게 합니다.
    fn answer_question(&mut self, answers: Option<Value>) {
        let found = self.pending.iter().find_map(|(id, line)| {
            let v: Value = serde_json::from_str(line).ok()?;
            question_reply(self.kind, &v, answers.as_ref()).map(|(reply, original)| (id.clone(), reply, original))
        });
        let Some((id, reply, original)) = found else {
            show(&format!("  ({})\n", tr("No question is waiting for an answer")));
            return;
        };
        self.send_agent(&reply);
        record("note", &if answers.is_some() { tr("Answered the question") } else { tr("Skipped the question") });
        show(&if answers.is_some() { format!("  ✓ {}\n", tr("Answered the question")) } else { format!("  ✗ {}\n", tr("Skipped the question")) });
        self.host_line(json!({ "type": "answered", "id": original, "allow": answers.is_some(), "answers": answers }));
        self.answered(&id);
    }

    /// 승인 요청에 답이 갔습니다.
    fn answered(&mut self, id: &str) {
        let before = self.pending.len();
        self.pending.retain(|(p, _)| p != id);
        if self.pending.len() != before && self.state == State::Blocked {
            // Antigravity 가 턴 밖에서 물은 것에 답했으면 이어질 턴이 없어, 작업 중이 아니라 쉬는 상태로 돌아갑니다.
            let idle = self.kind == Kind::Antigravity && self.prompts() == 0;
            self.report(if idle { State::Done } else { State::Working });
            self.drain_next |= idle;
        }
    }

    /// 터미널(`hc send`) 또는 대화 탭이 넘긴 글: 쉬는 중이면 바로, 일하는 중이면 턴이 끝난 뒤 넣습니다.
    /// HERDR 한국어 판: 터미널에서 온 `/허용`(`/allow`) · `/거부`(`/deny`)는 글이 아니라 기다리는 승인에 답합니다(폰 · hc send 용).
    fn submit(&mut self, text: String, from_terminal: bool) {
        let text = text.trim().to_owned();
        if text.is_empty() {
            return;
        }
        if from_terminal && let Some(allow) = approval_command(&text) {
            self.answer_pending(allow);
            return;
        }
        if from_terminal && let Some(answers) = question_command(&text) {
            match answers {
                Ok(answers) => self.answer_question(answers),
                Err(()) => show(&format!("  ({})\n", tr("After /answer, write a JSON object of question → answer, or null"))),
            }
            return;
        }
        // 세션을 이어 여는 중에 보낸 글은 다시 오는 지난 글과 섞이므로, 다 열릴 때까지 기다립니다.
        // 에이전트를 바꿔 띄우는 중에 온 글은 대화 탭에 넘기지 않고 여기서 쥡니다(새 에이전트가 준비되면 바로 넣음).
        let swapping = self.leaving || self.starting;
        let busy = matches!(self.state, State::Working | State::Blocked) || self.loading() || swapping;
        if busy || (self.kind != Kind::Claude && self.session.is_none()) {
            if from_terminal {
                // HERDR 한국어 판: 대화 탭이 붙어 있으면 이 글을 탭의 대기열로 넘깁니다. 탭에서 지금 턴에 보내기 · 고치기 · 빼기를 할 수 있고(폰에서도), 턴이 끝나면 탭이 보냅니다.
                // 탭이 없으면 예전처럼 중계가 쥐고 있다가 턴이 끝나면 넣습니다.
                record("queued", &text);
                show(&format!("  ({})\n", tr("Will send when this turn ends")));
                if self.client.is_some() && !swapping {
                    self.host_line(json!({ "type": "queued", "text": text }));
                    // 보내다 탭이 끊겼으면(send_client 가 client 를 비움) 글을 잃지 않게 중계가 쥡니다.
                    if self.client.is_some() {
                        return;
                    }
                }
            }
            self.queue.push(text);
            return;
        }
        self.inject(text);
    }

    fn inject(&mut self, text: String) {
        record("user", &text);
        show(&format!("\n> {}\n", clip(&text, SHOW_MAX)));
        self.host_line(json!({ "type": "input", "text": text }));
        match self.kind {
            Kind::Claude => {
                self.owed = true;
                self.send_agent(&json!({ "type": "user", "message": { "role": "user", "content": [{ "type": "text", "text": text }] } }));
            }
            Kind::Codex => {
                let mut params = self.defaults.as_ref().and_then(Value::as_object).cloned().unwrap_or_else(Map::new);
                params.insert("threadId".into(), json!(self.session));
                params.insert("input".into(), json!([{ "type": "text", "text": text, "text_elements": [] }]));
                let id = self.id();
                self.send_agent(&json!({ "id": id, "method": "turn/start", "params": params }));
            }
            Kind::Antigravity => {
                let id = self.id();
                self.watch.push((id.clone(), "session/prompt".into()));
                self.said.clear();
                self.fresh = false;
                self.send_agent(&json!({ "jsonrpc": "2.0", "id": id, "method": "session/prompt",
                    "params": { "sessionId": self.session, "prompt": [{ "type": "text", "text": text }] } }));
            }
        }
        self.report(State::Working);
    }

    /// Codex 의 턴이 끝났습니다. 목표가 걸려 있으면 Codex 가 바로 다음 턴을 열므로, 끝남을 미루고 REST 동안 기다립니다.
    /// 바로 알리면 이어지는 턴마다 끝남 알림이 울리고 `hc wait` 가 첫 턴에서 돌아옵니다.
    fn turn_over(&mut self, state: State) {
        if !self.goal {
            self.resting = false;
            self.report(state);
            self.drain_next = true;
            return;
        }
        self.resting = true;
        self.rest = self.rest.wrapping_add(1);
        let (orders, rest) = (self.orders.clone(), self.rest);
        std::thread::spawn(move || {
            std::thread::sleep(REST);
            let _ = orders.send(Order::Rested(rest));
        });
    }

    /// 목표로 이어지는 턴 사이에는 쉬는 틈이 없어, 대화 탭 없이 쥐고 있던 글(폰 · hc send)은 새로 열린 턴에 넣습니다.
    fn steer_queue(&mut self) {
        if !self.goal || self.queue.is_empty() {
            return;
        }
        let text = std::mem::take(&mut self.queue).join("\n\n");
        record("user", &text);
        show(&format!("\n> {}\n", clip(&text, SHOW_MAX)));
        self.host_line(json!({ "type": "input", "text": text }));
        let id = self.id();
        self.send_agent(&json!({ "id": id, "method": "turn/steer", "params": { "threadId": self.session, "expectedTurnId": self.turn, "input": [{ "type": "text", "text": text, "text_elements": [] }] } }));
    }

    /// REST 동안 다음 턴이 열리지 않았습니다.
    fn rested(&mut self, rest: u32) {
        if self.resting && self.rest == rest {
            self.resting = false;
            self.report(State::Done);
            self.drain();
        }
    }

    fn drain(&mut self) {
        if self.queue.is_empty() || (self.kind != Kind::Claude && self.session.is_none()) {
            return;
        }
        let text = std::mem::take(&mut self.queue).join("\n\n");
        self.inject(text);
    }

    /// Esc · Ctrl+C(`hc interrupt`): 일하는 중이면 지금 턴을 멈춥니다.
    fn interrupt(&mut self) {
        if self.state != State::Working {
            return;
        }
        let id = self.id();
        match self.kind {
            Kind::Claude => self.send_agent(&json!({ "type": "control_request", "request_id": id, "request": { "subtype": "interrupt" } })),
            Kind::Codex => {
                // HERDR 한국어 판: 목표를 먼저 멈춥니다. 턴만 멈추면 목표가 남아, 다음에 온 글의 턴이 끝난 뒤 멈춘 일을 다시 이어 합니다.
                if let (true, Some(thread)) = (self.goal, self.session.clone()) {
                    self.goal = false;
                    let id = self.id();
                    self.send_agent(&json!({ "id": id, "method": "thread/goal/set", "params": { "threadId": thread, "origin": "user", "status": "paused" } }));
                }
                if std::mem::take(&mut self.resting) {
                    self.report(State::Done);
                }
                if let (Some(thread), Some(turn)) = (self.session.clone(), self.turn.clone()) {
                    self.send_agent(&json!({ "id": id, "method": "turn/interrupt", "params": { "threadId": thread, "turnId": turn } }));
                }
            }
            // ACP 의 중지는 답이 없는 알림이고, 그 턴의 session/prompt 가 stopReason "cancelled" 로 끝납니다.
            Kind::Antigravity => {
                if let Some(session) = self.session.clone() {
                    self.send_agent(&json!({ "jsonrpc": "2.0", "method": "session/cancel", "params": { "sessionId": session } }));
                }
            }
        }
        // 대화 탭이 실패가 아니라 "멈춤" 으로 적게 알립니다.
        self.host_line(json!({ "type": "interrupt" }));
        record("note", &tr("Stopped the turn"));
        show(&format!("  ({})\n", tr("Stop")));
    }
}

/// 터미널 입력을 사용자 글 · 중지로 나눕니다. 붙여 넣기(ESC[200~ … ESC[201~)는 그대로 모읍니다.
#[derive(Default)]
struct Input {
    state: InputState,
    line: Vec<u8>,
    seq: Vec<u8>,
}

#[derive(Default, PartialEq)]
enum InputState {
    #[default]
    Normal,
    Esc,
    Csi,
    Osc,
    Paste,
}

enum Event {
    Submit(String),
    Interrupt,
}

impl Input {
    fn feed(&mut self, bytes: &[u8], events: &mut Vec<Event>) {
        for &b in bytes {
            match self.state {
                InputState::Normal => match b {
                    0x1b => self.state = InputState::Esc,
                    b'\r' | b'\n' => events.push(Event::Submit(String::from_utf8_lossy(&std::mem::take(&mut self.line)).into_owned())),
                    0x03 => events.push(Event::Interrupt),
                    0x7f | 0x08 => {
                        // UTF-8 한 글자를 지웁니다.
                        while let Some(last) = self.line.pop() {
                            if last & 0xC0 != 0x80 {
                                break;
                            }
                        }
                        show("\x08 \x08");
                    }
                    b if b >= 0x20 || b == b'\t' => {
                        self.line.push(b);
                        if b < 0x80 {
                            show(&(b as char).to_string());
                        }
                    }
                    _ => {}
                },
                InputState::Esc => {
                    self.seq.clear();
                    self.state = match b {
                        b'[' => InputState::Csi,
                        b']' => InputState::Osc,
                        _ => InputState::Normal,
                    };
                }
                InputState::Csi => {
                    self.seq.push(b);
                    if (0x40..=0x7e).contains(&b) {
                        self.state = if self.seq == b"200~" { InputState::Paste } else { InputState::Normal };
                        self.seq.clear();
                    }
                }
                InputState::Osc => {
                    let end = b == 0x07 || (b == b'\\' && self.seq.last() == Some(&0x1b));
                    self.seq.push(b);
                    if end {
                        self.state = InputState::Normal;
                        self.seq.clear();
                    }
                }
                InputState::Paste => {
                    self.line.push(b);
                    if self.line.ends_with(b"\x1b[201~") {
                        let keep = self.line.len() - 6;
                        self.line.truncate(keep);
                        self.state = InputState::Normal;
                    }
                }
            }
        }
    }
}

/// stdin 이 터미널이면 줄 단위 · 메아리 · 신호 키를 끄고, 끝날 때 되돌립니다.
#[cfg(unix)]
struct RawInput(Option<libc::termios>);

#[cfg(unix)]
impl RawInput {
    fn enable() -> Self {
        // SAFETY: fd 0 의 termios 를 읽고 바꿉니다. 터미널이 아니면 아무것도 하지 않습니다.
        unsafe {
            if libc::isatty(0) == 0 {
                return Self(None);
            }
            let mut old: libc::termios = std::mem::zeroed();
            if libc::tcgetattr(0, &mut old) != 0 {
                return Self(None);
            }
            let mut raw = old;
            raw.c_lflag &= !(libc::ICANON | libc::ECHO | libc::ISIG | libc::IEXTEN);
            raw.c_iflag &= !(libc::ICRNL | libc::IXON);
            raw.c_cc[libc::VMIN] = 1;
            raw.c_cc[libc::VTIME] = 0;
            libc::tcsetattr(0, libc::TCSANOW, &raw);
            Self(Some(old))
        }
    }
}

#[cfg(unix)]
impl Drop for RawInput {
    fn drop(&mut self) {
        if let Some(old) = self.0 {
            // SAFETY: enable 에서 읽어 둔 값으로 되돌립니다.
            unsafe { libc::tcsetattr(0, libc::TCSANOW, &old) };
        }
        show("\x1b[?2004l");
    }
}

/// 윈도우: 콘솔 입력의 줄 단위 · 메아리 · Ctrl+C 처리를 끄고 키를 VT 글자(ESC 로 시작하는 줄)로 받으며,
/// 출력의 VT 글자(색 · 커서 · OSC)를 켭니다. 끝날 때 입력 · 출력 모드를 되돌립니다. 콘솔이 아니면 아무것도 하지 않습니다.
/// 모드를 못 바꾸면 화면에 알립니다(입력 모드가 그대로면 Ctrl+C 가 중계를 끝내고, 출력 모드가 그대로면 색 글자가 깨져 보임).
#[cfg(windows)]
struct RawInput {
    input: Option<u32>,
    output: Option<u32>,
}

#[cfg(windows)]
impl RawInput {
    fn enable() -> Self {
        use windows_sys::Win32::System::Console::*;
        let mut kept = Self { input: None, output: None };
        // SAFETY: 이 프로세스의 표준 입출력 핸들의 콘솔 모드를 읽고 바꿉니다.
        unsafe {
            let output = GetStdHandle(STD_OUTPUT_HANDLE);
            let mut mode = 0;
            if GetConsoleMode(output, &mut mode) != 0 {
                if SetConsoleMode(output, mode | ENABLE_VIRTUAL_TERMINAL_PROCESSING) != 0 {
                    kept.output = Some(mode);
                } else {
                    show(&format!("  ! {}\n", trf("Could not change the console output mode (colored text may look broken): {}", &[&std::io::Error::last_os_error()])));
                }
            }
            let input = GetStdHandle(STD_INPUT_HANDLE);
            let mut old = 0;
            if GetConsoleMode(input, &mut old) == 0 {
                return kept;
            }
            let raw = (old & !(ENABLE_LINE_INPUT | ENABLE_ECHO_INPUT | ENABLE_PROCESSED_INPUT)) | ENABLE_VIRTUAL_TERMINAL_INPUT;
            if SetConsoleMode(input, raw) != 0 {
                kept.input = Some(old);
            } else {
                show(&format!("  ! {}\n", trf("Could not change the console input mode (Esc · Ctrl+C may not stop the turn): {}", &[&std::io::Error::last_os_error()])));
            }
        }
        kept
    }
}

#[cfg(windows)]
impl Drop for RawInput {
    fn drop(&mut self) {
        use windows_sys::Win32::System::Console::*;
        // SAFETY: enable 에서 읽어 둔 모드로 되돌립니다.
        unsafe {
            if let Some(old) = self.input {
                SetConsoleMode(GetStdHandle(STD_INPUT_HANDLE), old);
            }
            if let Some(old) = self.output {
                SetConsoleMode(GetStdHandle(STD_OUTPUT_HANDLE), old);
            }
        }
        show("\x1b[?2004l");
    }
}

/// `hc kill` 의 끊기(SIGHUP) · 끝내기(SIGTERM)를 에이전트에 넘깁니다.
/// 중계는 바로 죽지 않고, 에이전트가 끝나면 평소처럼 대화 탭에 알리고 소켓을 지운 뒤 끝납니다.
/// 다른 스레드를 띄우기 전에 불러야 모든 스레드가 이 신호를 막은 채로 시작합니다.
/// 그 뒤에는 에이전트를 바꿔 띄우지 않습니다(ENDING).
#[cfg(unix)]
fn forward_signals() {
    // SAFETY: 빈 집합에 두 신호를 넣고 이 스레드(뒤에 띄우는 스레드가 물려받음)에서 막습니다.
    let set = unsafe {
        let mut set: libc::sigset_t = std::mem::zeroed();
        libc::sigemptyset(&mut set);
        libc::sigaddset(&mut set, libc::SIGHUP);
        libc::sigaddset(&mut set, libc::SIGTERM);
        libc::pthread_sigmask(libc::SIG_BLOCK, &set, std::ptr::null_mut());
        set
    };
    std::thread::spawn(move || {
        loop {
            let mut sig = 0;
            // SAFETY: 위에서 막은 집합을 기다립니다.
            if unsafe { libc::sigwait(&set, &mut sig) } != 0 {
                break;
            }
            ENDING.store(true, Ordering::SeqCst);
            signal_agent(libc::SIGTERM);
        }
    });
}

/// 지금 도는 에이전트의 프로세스 번호입니다. 없으면(끝남 · 바꿔 띄우는 중) 0 입니다.
#[cfg(unix)]
static AGENT: AtomicU32 = AtomicU32::new(0);
/// `hc kill` 을 받아 끝내는 중인지입니다.
static ENDING: AtomicBool = AtomicBool::new(false);

#[cfg(unix)]
fn signal_agent(sig: i32) {
    let pid = AGENT.load(Ordering::SeqCst);
    if pid != 0 {
        // SAFETY: 이 중계가 띄웠고 아직 거두지 않은(wait 전) 에이전트에만 보냅니다.
        unsafe { libc::kill(pid as libc::pid_t, sig) };
    }
}

/// 입력이 `ms` 안에 더 오는지 봅니다(Esc 하나와 ESC 로 시작하는 키를 가릅니다).
#[cfg(unix)]
fn more_input(ms: i32) -> bool {
    let mut fd = libc::pollfd { fd: 0, events: libc::POLLIN, revents: 0 };
    // SAFETY: pollfd 하나를 넘깁니다.
    unsafe { libc::poll(&mut fd, 1, ms) > 0 }
}

/// 윈도우: 콘솔 입력에 글자가 `ms` 안에 생기는지 봅니다. 콘솔 입력 핸들은 키를 뗄 때 · 창 크기 · 초점 · 마우스 이벤트에도 깨므로,
/// 글자가 아닌 이벤트는 읽어 버리고 남은 시간 동안 더 기다립니다(Esc 를 뗀 이벤트 때문에 Esc 가 중지로 가지 않던 것).
#[cfg(windows)]
fn more_input(ms: i32) -> bool {
    use windows_sys::Win32::System::Console::{GetStdHandle, PeekConsoleInputW, ReadConsoleInputW, INPUT_RECORD, KEY_EVENT, STD_INPUT_HANDLE};
    use windows_sys::Win32::System::Threading::WaitForSingleObject;
    let deadline = std::time::Instant::now() + Duration::from_millis(ms.max(0) as u64);
    // SAFETY: 표준 입력 핸들을 기다리고, 고정 크기 버퍼로 입력 이벤트를 엿보거나 읽습니다.
    unsafe {
        let input = GetStdHandle(STD_INPUT_HANDLE);
        loop {
            let left = deadline.saturating_duration_since(std::time::Instant::now()).as_millis() as u32;
            if WaitForSingleObject(input, left) != windows_sys::Win32::Foundation::WAIT_OBJECT_0 {
                return false;
            }
            let mut records: [INPUT_RECORD; 16] = std::mem::zeroed();
            let mut n = 0u32;
            // 엿볼 수 없으면(콘솔이 아님) 예전처럼 읽을 것이 있다고 봅니다.
            if PeekConsoleInputW(input, records.as_mut_ptr(), records.len() as u32, &mut n) == 0 || n == 0 {
                return true;
            }
            let typed = records[..n as usize].iter().any(|r| {
                r.EventType == KEY_EVENT as u16 && r.Event.KeyEvent.bKeyDown != 0 && r.Event.KeyEvent.uChar.UnicodeChar != 0
            });
            if typed {
                return true;
            }
            ReadConsoleInputW(input, records.as_mut_ptr(), n, &mut n);
            if std::time::Instant::now() >= deadline {
                return false;
            }
        }
    }
}

/// 터미널 입력을 읽습니다. 끝이면 0 이하입니다.
#[cfg(unix)]
fn read_input(buf: &mut [u8]) -> isize {
    // SAFETY: fd 0 에서 버퍼 길이만큼 읽습니다.
    unsafe { libc::read(0, buf.as_mut_ptr().cast(), buf.len()) }
}

/// 윈도우: 콘솔 입력을 읽습니다(표준 라이브러리가 UTF-16 을 UTF-8 로 바꿔 줌).
/// 짝 없는 서로게이트처럼 UTF-16 이 아닌 입력은 그 덩어리만 건너뛰고 알립니다(예전에는 터미널 입력이 통째로 멈춤).
#[cfg(windows)]
fn read_input(buf: &mut [u8]) -> isize {
    loop {
        match std::io::stdin().read(buf) {
            Ok(n) => return n as isize,
            Err(e) if e.kind() == std::io::ErrorKind::InvalidData => show(&format!("  ! {}\n", tr("Skipped unreadable characters in the terminal input."))),
            Err(_) => return -1,
        }
    }
}

/// 에이전트를 띄울 명령입니다. 앞의 `env 이름=값 …` 은 환경 변수로 넘깁니다(계정 바꾸기가 씀, 윈도우에는 env 가 없음).
/// 윈도우는 PATH · PATHEXT 로 실제 파일(claude.exe · codex.cmd 등)을 찾고 npm 껍데기는 그 안의 프로그램으로 바꿉니다(src/launch.rs).
/// `env PATH=…` 가 있으면 그 PATH 로 찾습니다.
fn agent_command(argv: &[String]) -> Option<Command> {
    let mut rest = argv;
    let mut envs = Vec::new();
    if rest.first().map(String::as_str) == Some("env") {
        rest = &rest[1..];
        while let Some((name, value)) = rest.first().and_then(|a| a.split_once('=')).filter(|(n, _)| !n.is_empty() && !n.contains(['/', '\\'])) {
            envs.push((name.to_owned(), value.to_owned()));
            rest = &rest[1..];
        }
    }
    let program = rest.first()?;
    let path = envs.iter().find(|(name, _)| name.eq_ignore_ascii_case("PATH")).map(|(_, value)| std::ffi::OsString::from(value));
    let (program, before) = launch::resolve(program, path.as_deref());
    let mut cmd = Command::new(&program);
    // 그래도 배치 파일이면(모르는 껍데기) 줄바꿈 든 인자는 거부되므로, 빈칸으로 바꿔서라도 띄웁니다.
    let batch = launch::is_batch(&program);
    cmd.args(before);
    for arg in &rest[1..] {
        if batch { cmd.arg(launch::batch_arg(arg)) } else { cmd.arg(arg) };
    }
    // 윈도우: 찾은 PATH(레지스트리 PATH 를 더한 것)를 에이전트에게도 줍니다.
    if path.is_none()
        && let Some(merged) = launch::child_path()
    {
        cmd.env("PATH", merged);
    }
    cmd.envs(envs);
    cmd.env("HERDR_LANG", crate::i18n::language());
    Some(cmd)
}

/// HERDR 한국어 판: agy 1.6.1 이 여는 로그인 화면(http://127.0.0.1:<포트>/onboarding?…)은 웹소켓으로 붙으려다 검은 화면에서 멈춥니다
/// (agy acp 의 서버가 /connect-websocket 에 HTML 을 돌려줌). 주소에 useWebSocket=false 를 붙이면 화면이 나옵니다.
/// agy 는 맥에서 `open <주소>` 로 브라우저를 열므로, 그 주소만 고쳐 넘기는 open 을 PATH 맨 앞에 둡니다. 그 밖의 open 은 그대로 넘깁니다.
#[cfg(target_os = "macos")]
const SIGN_IN_OPEN: &str = r#"#!/bin/sh
# Herdr: Antigravity's sign-in page stays black over WebSocket (agy 1.6.1), so open it without one. Anything else goes to the system's open as is.
if [ "$#" -eq 1 ]; then
  case "$1" in
    *useWebSocket=*) ;;
    http://127.0.0.1:*/onboarding\?*|http://localhost:*/onboarding\?*) set -- "$1&useWebSocket=false" ;;
  esac
fi
exec /usr/bin/open "$@"
"#;

#[cfg(target_os = "macos")]
fn sign_in_page(command: &mut Command, dir: &std::path::Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let file = dir.join("open");
    if std::fs::read_to_string(&file).ok().as_deref() != Some(SIGN_IN_OPEN) {
        std::fs::create_dir_all(dir)?;
        // 다른 중계의 agy 가 읽는 중일 수 있어, 다 쓴 파일로 바꿔 놓습니다.
        let new = dir.join(format!("open.{}", std::process::id()));
        std::fs::write(&new, SIGN_IN_OPEN)?;
        std::fs::set_permissions(&new, std::fs::Permissions::from_mode(0o755))?;
        std::fs::rename(&new, &file)?;
    }
    let path = command.get_envs().find(|(name, _)| *name == "PATH").and_then(|(_, value)| value.map(ToOwned::to_owned)).or_else(|| std::env::var_os("PATH")).unwrap_or_default();
    let dirs = std::iter::once(dir.to_path_buf()).chain(std::env::split_paths(&path));
    command.env("PATH", std::env::join_paths(dirs).map_err(std::io::Error::other)?);
    Ok(())
}

/// 대화 탭이 붙으며 보낸 첫 줄이 확인 값(`{"herdr":"auth","token":…}`)과 맞는지 봅니다.
fn authorized(first: &str, token: &str) -> bool {
    serde_json::from_str::<Value>(first.trim_end()).is_ok_and(|v| v["herdr"] == "auth" && v["token"] == token)
}

/// 터미널 글이 승인 답 명령이면 허용(true) · 거부(false) 입니다.
fn approval_command(text: &str) -> Option<bool> {
    match text.trim() {
        "/허용" | "/allow" => Some(true),
        "/거부" | "/deny" => Some(false),
        _ => None,
    }
}

/// HERDR 한국어 판: 터미널 글이 질문 답(`/답 <JSON>` · `/answer <JSON>`)이면 그 답입니다.
/// JSON 은 질문 글 → 답(글) 객체이거나, 답하지 않고 넘길 때 null 입니다. 꼴이 틀리면 Err 이고, 질문 답 명령이 아니면 None 입니다.
fn question_command(text: &str) -> Option<Result<Option<Value>, ()>> {
    let rest = text.trim().strip_prefix("/답 ").or_else(|| text.trim().strip_prefix("/answer "))?;
    Some(match serde_json::from_str::<Value>(rest.trim()) {
        Ok(Value::Null) => Ok(None),
        Ok(Value::Object(m)) if !m.is_empty() && m.values().all(Value::is_string) => Ok(Some(Value::Object(m))),
        _ => Err(()),
    })
}

/// HERDR 한국어 판: 질문 요청 한 줄(Claude 의 AskUserQuestion)에 보낼 답과 원래 id 입니다. 질문이 아니면 None 입니다.
/// 답이 있으면 받은 입력에 answers 를 더해 허용하고(대화 탭의 질문 양식과 같은 꼴), 없으면 거부합니다.
fn question_reply(kind: Kind, v: &Value, answers: Option<&Value>) -> Option<(Value, Value)> {
    let r = &v["request"];
    if kind != Kind::Claude || v["type"] != "control_request" || r["subtype"] != "can_use_tool" || r["tool_name"] != "AskUserQuestion" {
        return None;
    }
    let answer = match answers {
        Some(a) => {
            let mut input = r["input"].clone();
            if !input.is_object() {
                input = json!({});
            }
            input["answers"] = a.clone();
            json!({ "behavior": "allow", "updatedInput": input })
        }
        None => json!({ "behavior": "deny", "message": "The user declined to answer the questions." }),
    };
    let id = v["request_id"].clone();
    Some((json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": answer } }), id))
}

/// 승인 요청 한 줄(에이전트가 보낸 원래 줄)에 보낼 답과, 대화 탭이 그 요청을 알아볼 원래 id 입니다. 승인이 아닌 요청이면 None 입니다.
/// - Claude: can_use_tool(질문 도구 AskUserQuestion 은 뺌) → control_response 의 allow(받은 입력 그대로) · deny
/// - Codex: item/*/requestApproval → decision accept · decline(없으면 cancel)
/// - Antigravity: session/request_permission → allow_once · reject_once(없으면 reject_always, 그것도 없으면 cancelled)
fn approval_reply(kind: Kind, v: &Value, allow: bool) -> Option<(Value, Value)> {
    match kind {
        Kind::Claude => {
            let r = &v["request"];
            if v["type"] != "control_request" || r["subtype"] != "can_use_tool" || r["tool_name"] == "AskUserQuestion" {
                return None;
            }
            let answer = if allow {
                json!({ "behavior": "allow", "updatedInput": r["input"].clone() })
            } else {
                json!({ "behavior": "deny", "message": "The user declined this tool use." })
            };
            let id = v["request_id"].clone();
            Some((json!({ "type": "control_response", "response": { "subtype": "success", "request_id": id, "response": answer } }), id))
        }
        Kind::Codex => {
            if !v["method"].as_str().is_some_and(|m| m.ends_with("requestApproval")) {
                return None;
            }
            let offered = |d: &str| v["params"]["availableDecisions"].as_array().is_none_or(|a| a.iter().any(|x| x == d));
            let decision = if allow { "accept" } else if offered("decline") { "decline" } else { "cancel" };
            let id = v["id"].clone();
            Some((json!({ "id": id, "result": { "decision": decision } }), id))
        }
        Kind::Antigravity => {
            if v["method"] != "session/request_permission" {
                return None;
            }
            let options = v["params"]["options"].as_array().cloned().unwrap_or_default();
            let pick = |kind: &str| options.iter().find(|o| o["kind"] == kind).and_then(|o| o["optionId"].as_str()).map(str::to_owned);
            let option = if allow { pick("allow_once") } else { pick("reject_once").or_else(|| pick("reject_always")) };
            let outcome = option.map_or(json!({ "outcome": "cancelled" }), |id| json!({ "outcome": "selected", "optionId": id }));
            let id = v["id"].clone();
            Some((json!({ "id": id, "result": { "outcome": outcome } }), id))
        }
    }
}

/// 한 줄씩 f 에 넘깁니다. UTF-8 이 아닌 줄은 바꿔 읽고 화면에 알립니다(예전에는 그 뒤 줄을 모두 읽지 않음).
fn each_line(source: impl Read, from: &str, mut f: impl FnMut(&str)) {
    let mut reader = BufReader::new(source);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        while buf.last().is_some_and(|b| *b == b'\n' || *b == b'\r') {
            buf.pop();
        }
        match std::str::from_utf8(&buf) {
            Ok(line) => f(line),
            Err(_) => {
                show(&format!("  ! {}\n", trf("A line from the {} had non-UTF-8 bytes, so it was read with replacements.", &[&from])));
                f(&String::from_utf8_lossy(&buf));
            }
        }
    }
}

/// HERDR 한국어 판: 대화 탭의 claude 가 부르는 훅입니다(Claude Code hooks, claude.js 가 --settings 로 넘김). 둘 다 sh 없이 앱 실행 파일이 맡습니다.
/// - `hook agent-model`(PreToolUse): Agent 도구 호출을 등급별 모델 고르기에 맞춥니다(agent_model_refusal).
/// - `hook delegations <ISO 시각>`(Stop): 그 시각 뒤에 결과를 받은 맡김보다 delegations.log 에 적은 줄이 적으면 턴을 한 번 되돌립니다.
/// 입력을 못 읽거나 볼 것이 없으면 아무것도 쓰지 않고 0 으로 끝나 막지 않습니다.
fn hook(args: &[String]) -> i32 {
    // HERDR 한국어 판: 훅은 에이전트가 띄우므로, 중계가 에이전트에게 넘긴 화면 언어(HERDR_LANG)로 글을 씁니다.
    if let Ok(lang) = std::env::var("HERDR_LANG") {
        crate::i18n::set_language(&lang);
    }
    let mut input = String::new();
    match args.first().map(String::as_str) {
        Some("agent-model") => {
            if std::io::stdin().read_to_string(&mut input).is_ok()
                && let Some(reason) = agent_model_refusal(&input, next_models().as_ref(), now_ms())
            {
                println!("{}", json!({ "hookSpecificOutput": { "hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": reason } }));
            }
            0
        }
        Some("delegations") => {
            let since = args.get(1).cloned().unwrap_or_default();
            if std::io::stdin().read_to_string(&mut input).is_ok()
                && let Some(reason) = unlogged_reason(&input, &since)
            {
                println!("{}", json!({ "decision": "block", "reason": reason }));
            }
            0
        }
        _ => {
            eprintln!("usage: chat-host hook agent-model | delegations <since ISO time>  (hook input JSON on stdin)");
            2
        }
    }
}

/// 등급별 다음 모델 파일입니다. Herdr 가 순위 파일(model-ranking.md) 옆에 함께 씁니다(defaults/mods/chat/roster.js 의 nextModels).
const NEXT_FILE: &str = ".config/herdr-core/model-next.json";
/// 이보다 오래된 다음 모델 파일은 믿지 않습니다(Herdr 를 오래 안 켬).
const NEXT_STALE_MS: u64 = 2 * 86_400_000;
/// 사용자가 모델을 정했다는 표시입니다. Agent 호출의 description 에 있으면 다음 모델로 돌리지 않습니다.
const USER_CHOSEN: &str = "[user chosen]";
/// 한국어 안내가 쓰는 표시입니다. 둘 다 알아봅니다.
const USER_CHOSEN_KO: &str = "[사용자 지정]";
/// HERDR 한국어 판: 같은 일을 두 회사 모델에 같이 맡기는 짝 비교 표시입니다. 등급에 "pair": true 가 있을 때만 통과시킵니다.
const PAIR: &str = "[pair]";
const PAIR_KO: &str = "[짝 비교]";
/// HERDR 한국어 판: description 앞에 적는 일의 종류(축)입니다: (축 id, 알아보는 글자). 글자 · 숫자만 남기고 소문자로 바꿔 견줍니다(`[추론 · 판단]` → 추론판단).
/// 코딩을 둘로 나누던 때의 표시([에이전트 코딩] · [코드 작성])도 코딩으로 봅니다. 그때 안내를 받은 대화가 계속 쓰기 때문입니다.
const KIND_TAGS: [(&str, &[&str]); 3] = [
    ("agent", &["coding", "코딩", "agentcoding", "agent", "에이전트코딩", "에이전트", "codewriting", "code", "코드작성", "코드"]),
    ("image", &["imageunderstanding", "image", "그림이해", "그림"]),
    ("reason", &["reasoning", "reason", "추론판단", "추론", "판단"]),
];

/// 일의 종류의 이름입니다(defaults/mods/chat/turnlog.js 의 AXES name 과 같은 글자).
fn kind_name(id: &str) -> &'static str {
    match id {
        "agent" => "Coding",
        "image" => "Image understanding",
        _ => "Reasoning",
    }
}

/// description 의 대괄호 글자에서 일의 종류를 찾습니다. 없으면 None 입니다.
fn kind_tag(description: &str) -> Option<&'static str> {
    description.split('[').skip(1).filter_map(|x| x.split_once(']')).find_map(|(tag, _)| {
        let tag: String = tag.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect();
        KIND_TAGS.iter().find(|(_, names)| names.contains(&tag.as_str())).map(|(id, _)| *id)
    })
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn next_models() -> Option<Value> {
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?;
    let text = std::fs::read_to_string(std::path::Path::new(&home).join(NEXT_FILE)).ok()?;
    serde_json::from_str(&text).ok()
}

/// claude 가 /rename 에 스스로 만든 답입니다.
fn renamed(text: &str) -> bool {
    text.starts_with("Session renamed")
}

/// Claude 모델 이름(sonnet · claude-sonnet-5-5 등)에서 등급을 봅니다. 모르면 None 입니다.
fn claude_tier(model: &str) -> Option<&'static str> {
    let m = model.to_ascii_lowercase();
    [("fable", "heavy"), ("opus", "medium"), ("sonnet", "light"), ("haiku", "lightest")].into_iter().find(|(name, _)| m.contains(name)).map(|(_, tier)| tier)
}

/// Agent 호출을 되돌릴 까닭을, 아니면 None 을 돌려줍니다.
/// 1. model 을 비웠으면(또는 inherit) 되돌립니다. 비우면 하위 에이전트가 이 대화의 모델을 물려받습니다. fork 는 늘 대화 모델이라 예외입니다.
/// 2. 고른 Claude 모델의 등급에서 이 일의 종류(description 앞의 `[추론 · 판단]` 등)가 기록을 채우는 중인데 그 칸의 다음 모델이 다른 회사면 되돌리고,
///    그 모델을 hc 로 띄우는 명령을 알려 줍니다. 종류를 적지 않았으면 채우는 중인 종류 가운데 다른 회사가 다음인 것이 있을 때 되돌려, 종류를 적거나 그 모델에 맡기게 합니다.
///    다음 회사가 한도에 닿았거나, 사용자가 설정 › 모델에서 Claude 를 먼저 쓰게 했거나, description 에 [사용자 지정] 이 있으면 통과입니다.
///    HERDR 한국어 판: 짝 비교 차례(등급의 "pair": true + description 의 [짝 비교])도 통과입니다. 다음 모델에 exec 가 있으면 짧은 실행 안내를 붙입니다.
fn agent_model_refusal(input: &str, next: Option<&Value>, now: u64) -> Option<String> {
    let v: Value = serde_json::from_str(input).ok()?;
    if !matches!(v["tool_name"].as_str(), Some("Agent" | "Task")) {
        return None;
    }
    let tool = &v["tool_input"];
    if tool["subagent_type"].as_str() == Some("fork") {
        return None;
    }
    let model = tool["model"].as_str().map(str::trim).unwrap_or("");
    if model.is_empty() || model.eq_ignore_ascii_case("inherit") {
        return Some(
            tr("Herdr: A subagent with an empty model inherits this chat's model. Call it again with a model that fits the job's tier: Top tier fable · Standard tier opus · Light tier sonnet · Mini tier haiku. The next model per tier is in the model ranking file (model-ranking.md); if it is another company's model, start it with hc. If the current model fits the job, write its name. fork does not need a model."),
        );
    }
    let next = next?;
    if next["at"].as_u64().is_none_or(|at| now.saturating_sub(at) > NEXT_STALE_MS) {
        return None;
    }
    let tier = &next["tiers"][claude_tier(model)?];
    let listed = |key: &str, value: &str| next[key].as_array().is_some_and(|a| a.iter().any(|x| x.as_str() == Some(value)));
    if listed("pinned", "claude") {
        return None;
    }
    let description = tool["description"].as_str().unwrap_or("");
    if [USER_CHOSEN, USER_CHOSEN_KO].iter().any(|m| description.contains(m)) {
        return None;
    }
    // HERDR 한국어 판: 짝 비교 차례면 Claude 쪽 맡김도 그대로 둡니다.
    if tier["pair"] == true && [PAIR, PAIR_KO].iter().any(|m| description.contains(m)) {
        return None;
    }
    // 채우는 중이고, 다음이 한도에 닿지 않은 다른 회사인 종류들입니다. 종류를 적었으면 그 종류만 봅니다.
    let tag = kind_tag(description);
    let away: Vec<(&str, &Value)> = KIND_TAGS
        .iter()
        .map(|(id, _)| (*id, &tier["axes"][*id]))
        .filter(|(id, cell)| tag.is_none_or(|t| t == *id) && cell["filling"] == true)
        .filter(|(_, cell)| cell["next"]["kind"].as_str().is_some_and(|k| k != "claude" && !listed("limited", k)))
        .collect();
    if away.is_empty() {
        return None;
    }
    let tier_name = match claude_tier(model) {
        Some("heavy") => tr("Top tier"),
        Some("medium") => tr("Standard tier"),
        Some("light") => tr("Light tier"),
        _ => tr("Mini tier"),
    };
    let text = |v: &Value| v.as_str().map(str::trim).unwrap_or("").to_owned();
    let name = |(id, cell): &(&str, &Value)| tr(cell["name"].as_str().unwrap_or(id));
    if tag.is_none() {
        let list: Vec<String> = away.iter().map(|x| trf("{} → {}", &[&name(x), &text(&x.1["next"]["name"])])).collect();
        return Some(trf(
            "Herdr: Put the kind of job at the start of the description and call again: {}. In the {}, these kinds still need records and their next model is another company's: {}. For other kinds the call goes through. If the user chose {}, put {} there instead.",
            &[&KIND_TAGS.map(|(id, _)| format!("[{}]", tr(kind_name(id)))).join(" · "), &tier_name, &list.join(" · "), &model, &tr(USER_CHOSEN)],
        ));
    }
    let to = &away[0].1["next"];
    let mut reason = trf(
        "Herdr: {} in the {} still needs records, so its next model is {} (model ranking file model-ranking.md). Hand this job to that model with hc so the records fill evenly. Read-only: `hc run --bg --name <name> --cwd <folder> {} \"<scope · files to read · result shape>\"`, to make changes: `hc run --bg --name <name> --cwd <folder> {} \"<files to change · task>\"`. If the user chose {}, put {} at the start of the description and call again. Log the result you get in delegations.log as one line.",
        &[&name(&away[0]), &tier_name, &text(&to["name"]), &text(&to["review"]), &text(&to["work"]), &model, &tr(USER_CHOSEN)],
    );
    // HERDR 한국어 판: 한 번 돌리고 끝나는 명령(codex exec 등)이 있으면 짧은 읽기 전용 일에 쓰라고 덧붙입니다.
    if let Some(exec) = to["exec"].as_str().map(str::trim).filter(|e| !e.is_empty()) {
        reason.push(' ');
        reason.push_str(&trf("For a short read-only job, run `{} \"<task>\"` once and read the answer file.", &[&exec]));
    }
    Some(reason)
}

/// Stop 훅 입력을 보고, 결과를 받은 맡김보다 적은 줄이 적으면 되돌릴 까닭을 돌려줍니다. 이미 한 번 되돌렸으면(stop_hook_active) 그냥 끝냅니다.
/// HERDR 한국어 판: 받은 맡김 가운데 마지막 (받은 수 - 적은 수) 건마다 적을 줄의 초안을 붙입니다.
fn unlogged_reason(input: &str, since: &str) -> Option<String> {
    let v: Value = serde_json::from_str(input).ok()?;
    if v["stop_hook_active"] == true {
        return None;
    }
    let file = std::fs::File::open(v["transcript_path"].as_str()?).ok()?;
    let me = std::env::var("HC_TERMINAL_ID").ok().filter(|t| !t.is_empty());
    let (received, logged) = delegation_scan(BufReader::new(file), since, me.as_deref());
    (received.len() > logged).then(|| {
        let mut reason = trf("Herdr: {} delegations in this chat returned results, but delegations.log has {} lines for them. Write one line per result you got (date | company/model/effort | axis | task | accepted · revised · rejected · unused | one-line reason). A delegation that ended without being used (stopped · restarted) gets the result unused. If you already wrote them, you can end as is.", &[&received.len(), &logged]);
        reason.push('\n');
        reason.push_str(&tr("Drafts for the missing lines (fill in each <…> and fix the task if needed):"));
        for r in &received[logged..] {
            reason.push('\n');
            reason.push_str(&r.draft());
        }
        reason
    })
}

/// HERDR 한국어 판: 결과를 받은 맡김 한 건입니다. 모르는 모델 · 수준은 None 입니다.
#[derive(Clone, Debug, Default, PartialEq)]
struct Received {
    /// 결과를 받은 줄의 시각(UTC ISO)입니다.
    at: String,
    /// 회사(claude · codex · antigravity)입니다.
    kind: String,
    model: Option<String>,
    effort: Option<String>,
    task: String,
}

impl Received {
    fn received_at(&self, stamp: &str) -> Self {
        Self { at: stamp.to_owned(), ..self.clone() }
    }

    /// delegations.log 에 적을 줄의 초안입니다. 축 · 결과 · 이유와 모르는 자리는 꺾쇠로 둡니다.
    fn draft(&self) -> String {
        let day = local_day(&self.at).unwrap_or_else(|| self.at.chars().take(10).collect());
        // 칸 구분자(|)와 줄바꿈이 줄 모양을 깨지 않게 합니다.
        let task = self.task.replace('|', "/").split_whitespace().collect::<Vec<_>>().join(" ");
        format!(
            "{day} | {}/{}/{} | {} | {} | {} | {}",
            self.kind,
            self.model.clone().unwrap_or_else(|| tr("<model>")),
            self.effort.clone().unwrap_or_else(|| tr("<effort>")),
            tr("<axis>"),
            if task.is_empty() { tr("<task>") } else { task },
            tr("<result>"),
            tr("<reason>"),
        )
    }
}

/// HERDR 한국어 판: 대화 기록의 UTC 시각(`2026-12-18T10:00:01.000Z`)을 이 컴퓨터 시간대의 날짜(YYYY-MM-DD)로 바꿉니다.
fn local_day(at: &str) -> Option<String> {
    let secs = utc_seconds(at)?;
    day_of(secs + local_offset(secs))
}

/// ISO 시각의 초까지를 유닉스 초로 읽습니다.
fn utc_seconds(at: &str) -> Option<i64> {
    let n = |from: usize| at.get(from..from + 2)?.parse::<u8>().ok();
    let date = time::Date::from_calendar_date(at.get(..4)?.parse().ok()?, time::Month::try_from(n(5)?).ok()?, n(8)?).ok()?;
    let clock = time::Time::from_hms(n(11)?, n(14)?, n(17)?).ok()?;
    Some(time::PrimitiveDateTime::new(date, clock).assume_utc().unix_timestamp())
}

/// 유닉스 초가 가리키는 UTC 날짜입니다.
fn day_of(secs: i64) -> Option<String> {
    let t = time::OffsetDateTime::from_unix_timestamp(secs).ok()?;
    Some(format!("{:04}-{:02}-{:02}", t.year(), u8::from(t.month()), t.day()))
}

/// 이 컴퓨터 시간대와 UTC 의 차이(초, 서머타임 포함)입니다. time 크레이트는 local-offset 기능이 꺼져 있어 libc 의 localtime_r 로 읽습니다.
#[cfg(unix)]
fn local_offset(secs: i64) -> i64 {
    let t = secs as libc::time_t;
    unsafe {
        let mut tm: libc::tm = std::mem::zeroed();
        if libc::localtime_r(&t, &mut tm).is_null() { 0 } else { i64::from(tm.tm_gmtoff) }
    }
}

/// 윈도우는 시간대를 읽지 않고 UTC 날짜를 씁니다.
#[cfg(not(unix))]
fn local_offset(_secs: i64) -> i64 {
    0
}

/// HERDR 한국어 판: 셸 명령 속 맡김 띄우기 한 건(hc run 이나 한 번 실행 codex exec · claude -p · agy -p)입니다. defaults/mods/chat/turnlog.js 의 launchesOf 와 같은 방식으로 읽습니다.
#[derive(Clone, Debug, Default, PartialEq)]
struct Launch {
    /// 한 번 실행(codex exec · claude -p · agy -p)의 회사입니다. hc run 이면 None 입니다.
    exec: Option<&'static str>,
    /// hc run 의 --name 입니다.
    name: Option<String>,
    /// 뒤 인자가 --version · -V · --help · -h 뿐이라 정보만 봅니다(맡김 아님).
    info: bool,
    model: Option<String>,
    effort: Option<String>,
}

/// hc run 에서 값을 받는 옵션입니다(turnlog.js 의 HC_RUN_VALUE).
const HC_RUN_VALUE: [&str; 6] = ["--name", "--cwd", "--on", "--label", "--parent", "--timeout"];

/// 셸 명령에서 hc run · codex exec 를 찾습니다. heredoc · 따옴표 안의 글자는 보지 않고, 앞의 변수 지정(X=1)과 $( 는 건너뜁니다.
fn launches(command: &str) -> Vec<Launch> {
    let program = |w: Option<&String>, name: &str| {
        w.is_some_and(|w| {
            let base = w.rsplit(['/', '\\']).next().unwrap_or("").to_ascii_lowercase();
            base.strip_prefix(name).is_some_and(|ext| ext.is_empty() || ext == ".exe" || ext == ".cmd")
        })
    };
    let mut out = Vec::new();
    for part in shell_parts(&without_heredocs(command)) {
        let mut w = shell_words(&part.replace("$(", " ").replace('`', " "));
        let vars = w.iter().take_while(|x| assignment(x)).count();
        w.drain(..vars);
        let print = |w: &[String]| w.iter().skip(1).any(|x| matches!(x.as_str(), "-p" | "--print" | "--prompt"));
        let (exec, name, rest) = if program(w.first(), "hc") && w.get(1).is_some_and(|x| x == "run") {
            // 옵션을 건너뛴 첫 인자(또는 -- 뒤)가 띄우는 프로그램입니다.
            let (mut name, mut at, mut i) = (None, None, 2);
            while i < w.len() {
                let a = w[i].as_str();
                if a == "--" {
                    at = Some(i + 1);
                    break;
                }
                if a == "-h" || a == "--help" {
                    break;
                }
                if let Some(n) = a.strip_prefix("--name=") {
                    name = Some(n.to_owned());
                } else if HC_RUN_VALUE.contains(&a) {
                    if a == "--name" {
                        name = w.get(i + 1).cloned();
                    }
                    i += 1;
                } else if !a.starts_with('-') {
                    at = Some(i);
                    break;
                }
                i += 1;
            }
            let Some(at) = at.filter(|&at| at < w.len()) else { continue };
            (None, name, at + 1)
        } else if program(w.first(), "codex") && w.get(1).is_some_and(|x| x == "exec") {
            (Some("codex"), None, 2)
        } else if program(w.first(), "claude") && print(&w) {
            (Some("claude"), None, 1)
        } else if program(w.first(), "agy") && print(&w) {
            (Some("antigravity"), None, 1)
        } else {
            continue;
        };
        let once = matches!(exec, Some("claude" | "antigravity"));
        let args: Vec<&str> = w[rest..].iter().map(String::as_str).filter(|a| !redirect(a) && !(once && matches!(*a, "-p" | "--print" | "--prompt"))).collect();
        let info = !args.is_empty() && args.iter().all(|a| matches!(*a, "--version" | "-V" | "--help" | "-h"));
        let (model, effort) = model_effort(&args);
        out.push(Launch { exec, name, info, model, effort });
    }
    out
}

/// 띄우는 명령의 인자에서 모델(-m · --model)과 추론 수준(-c model_reasoning_effort= · --effort)을 읽습니다.
fn model_effort(args: &[&str]) -> (Option<String>, Option<String>) {
    let clean = |v: &str| Some(v.trim_matches(['"', '\'']).to_owned()).filter(|v| !v.is_empty());
    let (mut model, mut effort) = (None, None);
    let mut it = args.iter();
    while let Some(&a) = it.next() {
        match a {
            "-m" | "--model" => model = it.next().and_then(|v| clean(v)),
            "--effort" => effort = it.next().and_then(|v| clean(v)),
            "-c" | "--config" => {
                if let Some(v) = it.next().and_then(|v| v.strip_prefix("model_reasoning_effort=")) {
                    effort = clean(v);
                }
            }
            _ => {
                if let Some(v) = a.strip_prefix("--model=") {
                    model = clean(v);
                } else if let Some(v) = a.strip_prefix("--effort=") {
                    effort = clean(v);
                }
            }
        }
    }
    (model, effort)
}

/// 앞의 변수 지정(`X=1`)인지입니다.
fn assignment(word: &str) -> bool {
    word.split_once('=').is_some_and(|(k, _)| {
        k.chars().next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_') && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
    })
}

/// 출력 돌리기(`2>&1` · `>/dev/null`) · 백그라운드 `&` · `$(` 의 닫는 괄호입니다. 띄우는 프로그램의 인자로 보지 않습니다.
fn redirect(word: &str) -> bool {
    word == ")" || word.trim_start_matches(|c: char| c.is_ascii_digit()).starts_with(['>', '<', '&'])
}

/// 파일 내용을 담은 부분(<<'EOF' 아래 · 같은 끝 표시 줄까지)을 뺍니다. <<< 는 heredoc 이 아닙니다.
fn without_heredocs(command: &str) -> String {
    static START: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r#"<<-?\s*['"]?([A-Za-z_]\w*)"#).unwrap());
    let mut kept = Vec::new();
    let mut until: Option<String> = None;
    for line in command.split('\n') {
        if let Some(end) = &until {
            if line.trim() == end {
                until = None;
            }
            continue;
        }
        kept.push(line);
        until = START.captures_iter(line).find(|c| !line[..c.get(0).map_or(0, |m| m.start())].ends_with('<')).map(|c| c[1].to_owned());
    }
    kept.join("\n")
}

/// 명령을 조각(줄 · && · || · ; · | 로 나눔)으로 나눕니다. 따옴표 안의 구분자 · 줄바꿈은 나누지 않고, 줄 끝 \ 는 이어 씁니다.
fn shell_parts(text: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if let Some(q) = quote {
            cur.push(ch);
            if ch == '\\' && q == '"' {
                cur.extend(chars.next());
            } else if ch == q {
                quote = None;
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
            cur.push(ch);
        } else if ch == '\\' {
            match chars.next() {
                Some('\n') => cur.push(' '),
                next => {
                    cur.push(ch);
                    cur.extend(next);
                }
            }
        } else if ch == '\n' || ch == ';' || ch == '|' || (ch == '&' && chars.peek() == Some(&'&')) {
            parts.push(std::mem::take(&mut cur));
            if (ch == '|' && chars.peek() == Some(&'|')) || ch == '&' {
                chars.next();
            }
        } else {
            cur.push(ch);
        }
    }
    parts.push(cur);
    parts
}

/// 명령 조각을 낱말로 나눕니다. 따옴표 안의 빈칸은 나누지 않고 따옴표는 벗깁니다.
fn shell_words(part: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut cur = String::new();
    let (mut started, mut quote) = (false, None::<char>);
    let mut chars = part.chars();
    while let Some(ch) = chars.next() {
        match quote {
            Some(q) if ch == q => quote = None,
            Some('"') if ch == '\\' => cur.extend(chars.next()),
            Some(_) => cur.push(ch),
            None if ch == '"' || ch == '\'' => {
                quote = Some(ch);
                started = true;
            }
            None if ch == '\\' => {
                // 빈칸 · 따옴표 · \ 앞의 \ 만 벗기고, 그 밖(윈도우 경로 C:\bin\codex.exe)은 \ 를 둡니다.
                match chars.next() {
                    Some(n) if n.is_whitespace() || matches!(n, '"' | '\'' | '\\') => cur.push(n),
                    next => {
                        cur.push(ch);
                        cur.extend(next);
                    }
                }
                started = true;
            }
            None if ch.is_whitespace() => {
                if started {
                    words.push(std::mem::take(&mut cur));
                    started = false;
                }
            }
            None => {
                cur.push(ch);
                started = true;
            }
        }
    }
    if started {
        words.push(cur);
    }
    words
}

/// 대화 기록(jsonl)에서 since(ISO 시각) 뒤의 줄만 보고 (결과를 받은 맡김(받은 차례대로), delegations.log 에 적은 줄 수) 를 돌려줍니다.
/// 맡김: 결과가 온 Agent 호출(바로 온 결과, 또는 백그라운드로 띄운 것의 끝남 알림)과, hc run 으로 띄운 뒤 hc read 로 읽은 에이전트입니다.
/// HERDR 한국어 판: hc run 은 명령 글자가 아니라 그 답({"agent", "name", "parent"})으로 셉니다. 에이전트가 claude · codex · antigravity 이고
/// 부모가 이 대화의 터미널(me, HC_TERMINAL_ID)인 것만 맡김입니다. 다른 컴퓨터 · VM 에 보낸 스크립트 속 hc run, 띄우기에 실패한 것, 가짜 claude 시험은 빠집니다.
/// me 를 모르면(코어 없이 바로 띄운 대화) 부모가 적힌 답만 셉니다. 읽기는 hc read 의 대상으로 그 이름을 적었을 때만입니다.
/// HERDR 한국어 판: 정보만 보는 hc run(에이전트 뒤가 --version · --help 뿐)은 빼고, 셸 명령의 codex exec 는 결과가 오면(백그라운드면 끝남 알림) 그 수만큼 셉니다.
/// 적은 줄: delegations.log 를 고친 셸 명령 · 편집에 든 "날짜 |" 로 시작하는 줄입니다. 하위 에이전트 기록(isSidechain)은 보지 않습니다.
fn delegation_scan(reader: impl BufRead, since: &str, me: Option<&str>) -> (Vec<Received>, usize) {
    use std::collections::{HashMap, HashSet};
    // HERDR 한국어 판: echo "$(date +%F) | …" >> delegations.log 처럼 날짜를 명령으로 넣은 줄도 셉니다.
    let log_line = regex::Regex::new(r#"(?m)(?:^|["'\s])(?:20\d\d-\d\d-\d\d|\$\(date[^)]*\)) \|"#).unwrap();
    let run_reply = regex::Regex::new(r#"\{[^{}]*"agent"[^{}]*\}"#).unwrap();
    let read_args = regex::Regex::new(r#"\bhc\s+read\b([^\n;&|]*)"#).unwrap();
    let notice = regex::Regex::new(r"<tool-use-id>([^<]+)</tool-use-id>[\s\S]*?<status>completed</status>").unwrap();
    let count = |text: &str| log_line.find_iter(text).count();
    // Agent 호출 id → 그 맡김입니다. 모델은 결과 줄의 실제 모델로 바꿉니다.
    let mut agents = HashMap::<String, Received>::new();
    // HERDR 한국어 판: codex exec 를 부른 셸 호출 id → 그 명령 속 codex exec 마다 한 건입니다.
    let mut execs = HashMap::<String, Vec<Received>>::new();
    // hc run 을 부른 셸 호출 id → 그 명령에서 읽은 hc run 들입니다. 그 결과(답)에서 띄운 에이전트를 읽습니다.
    let mut runs = HashMap::<String, Vec<Launch>>::new();
    // 이 대화가 띄운 에이전트 이름 → 그 맡김입니다. hc read 로 읽으면 받은 것입니다.
    let mut launched = HashMap::<String, Received>::new();
    let (mut got, mut read) = (HashSet::<String>::new(), HashSet::<String>::new());
    let mut received = Vec::new();
    let mut logged = 0usize;
    for line in reader.lines().map_while(Result::ok) {
        let at = line.find("\"timestamp\":\"").map(|i| &line[i + 13..]).unwrap_or("");
        if at.get(..since.len()).is_none_or(|t| t < since) {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        if v["isSidechain"] == true {
            continue;
        }
        let stamp = v["timestamp"].as_str().unwrap_or("");
        let blocks = v["message"]["content"].as_array().cloned().unwrap_or_default();
        match v["type"].as_str() {
            Some("assistant") => {
                for b in blocks.iter().filter(|b| b["type"] == "tool_use") {
                    let input = &b["input"];
                    let id = b["id"].as_str().unwrap_or("").to_owned();
                    match b["name"].as_str().unwrap_or("") {
                        "Agent" | "Task" => {
                            let model = input["model"].as_str().map(str::trim).filter(|m| !m.is_empty() && !m.eq_ignore_ascii_case("inherit"));
                            let effort = input["effort"].as_str().filter(|e| !e.is_empty()).unwrap_or("default");
                            let task = input["description"].as_str().unwrap_or("").to_owned();
                            agents.insert(id, Received { kind: "claude".into(), model: model.map(str::to_owned), effort: Some(effort.to_owned()), task, ..Received::default() });
                        }
                        "Bash" => {
                            let command = input["command"].as_str().unwrap_or("");
                            let found = launches(command);
                            let exec: Vec<Received> = found
                                .iter()
                                .filter(|l| !l.info)
                                .filter_map(|l| {
                                    let kind = l.exec?;
                                    let task = match kind { "claude" => "claude -p", "antigravity" => "agy -p", _ => "codex exec" };
                                    Some(Received { kind: kind.into(), model: l.model.clone(), effort: l.effort.clone(), task: task.into(), ..Received::default() })
                                })
                                .collect();
                            if !exec.is_empty() {
                                execs.insert(id.clone(), exec);
                            }
                            if command.contains("hc run") {
                                runs.insert(id, found.into_iter().filter(|l| l.exec.is_none()).collect());
                            }
                            // hc read 뒤의 인자(따옴표를 벗긴 낱말)가 띄운 에이전트 이름과 같을 때만 읽은 것으로 봅니다.
                            for c in read_args.captures_iter(command) {
                                for word in c[1].split_whitespace().map(|w| w.trim_matches(|ch| ch == '"' || ch == '\'')) {
                                    if let Some(r) = launched.get(word)
                                        && read.insert(word.to_owned())
                                    {
                                        received.push(r.received_at(stamp));
                                    }
                                }
                            }
                            if command.contains("delegations.log") {
                                logged += count(command);
                            }
                        }
                        "Edit" | "Write" | "MultiEdit" if input["file_path"].as_str().is_some_and(|p| p.ends_with("delegations.log")) => {
                            let new = count(input["new_string"].as_str().or(input["content"].as_str()).unwrap_or(""));
                            logged += new.saturating_sub(count(input["old_string"].as_str().unwrap_or("")));
                        }
                        _ => {}
                    }
                }
            }
            Some("user") => {
                // HERDR 한국어 판: Agent 결과 줄의 toolUseResult.resolvedModel 이 실제 모델입니다(바로 온 결과 · 백그라운드로 띄운 결과 둘 다). 결과가 하나인 줄만 믿습니다.
                let results = blocks.iter().filter(|b| b["type"] == "tool_result").count();
                let resolved = v["toolUseResult"]["resolvedModel"].as_str().filter(|_| results == 1);
                for b in &blocks {
                    if b["type"] == "tool_result" {
                        let id = b["tool_use_id"].as_str().unwrap_or("");
                        // 결과는 글자이거나 글 조각의 목록입니다. 목록이면 글만 이어 hc run 의 답(JSON)을 그대로 읽습니다.
                        let text = b["content"].as_str().map(str::to_owned).unwrap_or_else(|| match b["content"].as_array() {
                            Some(parts) => parts.iter().filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join("\n"),
                            None => b["content"].to_string(),
                        });
                        let ok = b["is_error"] != true;
                        if let Some(a) = agents.get_mut(id) {
                            if let Some(m) = resolved {
                                a.model = Some(m.to_owned());
                            }
                            if ok && !text.contains("Async agent launched") && got.insert(id.to_owned()) {
                                received.push(a.received_at(stamp));
                            }
                        }
                        // HERDR 한국어 판: 포그라운드로 끝난 codex exec 입니다. 백그라운드로 돌면 끝남 알림 때 셉니다.
                        if let Some(list) = execs.get(id)
                            && ok
                            && !text.contains("Command running in background")
                            && got.insert(id.to_owned())
                        {
                            received.extend(list.iter().map(|r| r.received_at(stamp)));
                        }
                        if let Some(list) = runs.get(id) {
                            for m in run_reply.find_iter(&text) {
                                let Ok(r) = serde_json::from_str::<Value>(m.as_str()) else { continue };
                                // 코어는 Antigravity 를 프로그램 이름(agy)으로 알립니다. 맡긴 결과 기록에는 회사 이름으로 적습니다.
                                let agent = match r["agent"].as_str().unwrap_or("") { "agy" | "gemini" => "antigravity", other => other };
                                let parent = r["parent"].as_str().unwrap_or("");
                                let mine = match me { Some(me) => parent == me, None => !parent.is_empty() };
                                if mine && ["claude", "codex", "antigravity"].contains(&agent) && let Some(name) = r["name"].as_str() {
                                    // HERDR 한국어 판: 그 이름으로 띄운 hc run(없으면 이름 없이 띄운 것이 하나뿐일 때 그것)에서 모델 · 수준을 읽고, 정보만 본 띄우기는 뺍니다.
                                    let unnamed: Vec<&Launch> = list.iter().filter(|l| l.name.is_none()).collect();
                                    let launch = list.iter().find(|l| l.name.as_deref() == Some(name)).or_else(|| (unnamed.len() == 1).then(|| unnamed[0]));
                                    if launch.is_some_and(|l| l.info) {
                                        continue;
                                    }
                                    let (model, effort) = launch.map_or((None, None), |l| (l.model.clone(), l.effort.clone()));
                                    launched.insert(name.to_owned(), Received { kind: agent.to_owned(), model, effort, task: name.to_owned(), ..Received::default() });
                                }
                            }
                        }
                    }
                }
                let text = v["message"]["content"].as_str().map(str::to_owned).unwrap_or_else(|| blocks.iter().filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join("\n"));
                // HERDR 한국어 판: 알림 하나 안에서만 id 와 상태를 짝짓습니다(앞 알림의 id 가 뒤 알림의 completed 와 짝지어지지 않게).
                for one in text.split("</task-notification>") {
                    for c in notice.captures_iter(one) {
                        let id = &c[1];
                        if let Some(a) = agents.get(id)
                            && got.insert(id.to_owned())
                        {
                            received.push(a.received_at(stamp));
                        } else if let Some(list) = execs.get(id)
                            && got.insert(id.to_owned())
                        {
                            received.extend(list.iter().map(|r| r.received_at(stamp)));
                        }
                    }
                }
            }
            _ => {}
        }
    }
    (received, logged)
}

/// 띄운 에이전트입니다.
struct Agent {
    child: std::process::Child,
    stdin: ChildStdin,
    stdout: std::process::ChildStdout,
    stderr: std::process::ChildStderr,
    #[cfg(windows)]
    job: Option<launch::Job>,
}

/// 에이전트를 띄웁니다(처음 · 바꿔 띄울 때).
fn spawn_agent(kind: Kind, argv: &[String], sock: &str) -> Result<Agent, String> {
    let mut command = agent_command(argv).ok_or("no agent command")?;
    #[cfg(target_os = "macos")]
    if kind == Kind::Antigravity
        && let Err(e) = sign_in_page(&mut command, &events_path(sock).with_file_name("agy-bin"))
    {
        eprintln!("herdr-app chat-host: {e}");
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (kind, sock);
    // 윈도우: 에이전트를 멈춘 채 띄워 작업 개체에 넣은 뒤 깨웁니다. 에이전트가 띄우는 하위 프로세스(npm 껍데기의 node 등)도
    // 처음부터 작업 개체 안이라, hc kill 등으로 중계가 끝나면(작업 개체 핸들이 닫히면) 함께 끝납니다.
    #[cfg(windows)]
    let mut job = match launch::Job::new() {
        Ok(job) => {
            use std::os::windows::process::CommandExt;
            command.creation_flags(launch::CREATE_SUSPENDED);
            Some(job)
        }
        Err(e) => {
            show(&format!("  ! {}\n", trf("Could not create a job object, so the agent's child processes may stay after the relay ends: {}", &[&e])));
            None
        }
    };
    // 바꿔 띄울 때는 중계가 끝내기 신호를 막아 둔 뒤라(forward_signals), 에이전트가 그 상태를 물려받지 않게 풀고 띄웁니다.
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // SAFETY: fork 뒤에 불러도 되는 함수(sigemptyset · sigprocmask)만 부릅니다.
        unsafe {
            command.pre_exec(|| {
                let mut none: libc::sigset_t = std::mem::zeroed();
                libc::sigemptyset(&mut none);
                libc::sigprocmask(libc::SIG_SETMASK, &none, std::ptr::null_mut());
                Ok(())
            });
        }
    }
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        let why = match &job {
            Some(job) => job.adopt(&mut child)?,
            None => None,
        };
        if let Some(why) = why {
            show(&format!("  ! {}\n", trf("Could not put the agent in the job object, so child processes may stay after the relay ends: {}", &[&why])));
            // 빈 작업 개체로는 에이전트를 끝낼 수 없어, 없는 것으로 둡니다(바꿔 띄우기를 거절함).
            job = None;
        }
    }
    let (Some(stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
        let _ = child.kill();
        return Err("no pipes".into());
    };
    #[cfg(unix)]
    AGENT.store(child.id(), Ordering::SeqCst);
    Ok(Agent {
        child,
        stdin,
        stdout,
        stderr,
        #[cfg(windows)]
        job,
    })
}

/// 에이전트의 출력을 읽어 넘깁니다. 다 읽으면 돌려준 쪽으로 알립니다. 오류 출력은 끝만 kept 에 둡니다.
fn follow_agent(host: &Arc<Mutex<Host>>, stdout: std::process::ChildStdout, mut stderr: std::process::ChildStderr, kept: Arc<Mutex<String>>) -> std::sync::mpsc::Receiver<()> {
    let (read_done, reader_finished) = std::sync::mpsc::channel::<()>();
    let host = host.clone();
    let mine = lock(&host).turnover;
    std::thread::spawn(move || {
        each_line(stdout, &tr("agent"), |line| {
            let mut h = lock(&host);
            if h.turnover == mine && !h.leaving {
                h.on_agent(line);
            }
        });
        let _ = read_done.send(());
    });
    std::thread::spawn(move || {
        let mut chunk = [0u8; 4096];
        while let Ok(n) = stderr.read(&mut chunk) {
            if n == 0 {
                break;
            }
            let Ok(mut text) = kept.lock() else { break };
            text.push_str(&String::from_utf8_lossy(&chunk[..n]));
            if text.len() > STDERR_KEEP {
                let mut cut = text.len() - STDERR_KEEP;
                while !text.is_char_boundary(cut) {
                    cut += 1;
                }
                text.drain(..cut);
            }
        }
    });
    reader_finished
}

/// 에이전트가 끝나면 종료 코드를 중계 본체에 알립니다.
fn wait_agent(mut child: std::process::Child, orders: std::sync::mpsc::Sender<Order>) {
    std::thread::spawn(move || {
        let status = child.wait();
        #[cfg(unix)]
        AGENT.store(0, Ordering::SeqCst);
        let _ = orders.send(Order::Exited(status.ok().and_then(|s| s.code()).unwrap_or(1)));
    });
}

pub fn main(args: &[String]) -> i32 {
    if args.first().map(String::as_str) == Some("hook") {
        return hook(&args[1..]);
    }
    let mut kind = None;
    let mut sock = None;
    // HERDR 한국어 판: 대화 탭이 붙을 때 첫 줄로 보내야 하는 값입니다. 없으면(옛 대화 탭) 묻지 않습니다.
    let mut token: Option<String> = None;
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        match arg.as_str() {
            "--kind" => kind = rest.next().cloned(),
            "--sock" => sock = rest.next().cloned(),
            "--token" => token = rest.next().cloned(),
            // HERDR 한국어 판: 화면 언어입니다(대화 탭이 넘김). 중계 글을 이 언어로 쓰고, 에이전트(와 그 훅)에도 HERDR_LANG 으로 넘깁니다.
            "--lang" => {
                if let Some(lang) = rest.next() {
                    crate::i18n::set_language(lang);
                }
            }
            "--" => break,
            other => {
                eprintln!("herdr-app chat-host: unknown argument {other:?}");
                return 2;
            }
        }
    }
    let argv: Vec<String> = rest.cloned().collect();
    let (Some(kind), Some(sock), Some(program)) = (kind, sock, argv.first()) else {
        eprintln!("usage: herdr-app chat-host --kind claude|codex|antigravity --sock <path> -- <agent command...>");
        return 2;
    };
    let kind = match kind.as_str() {
        "claude" => Kind::Claude,
        "codex" => Kind::Codex,
        "antigravity" => Kind::Antigravity,
        other => {
            eprintln!("herdr-app chat-host: unknown kind {other:?}");
            return 2;
        }
    };

    let _ = std::fs::remove_file(&sock);
    if let Some(dir) = std::path::Path::new(&sock).parent() {
        // 유닉스: 소켓 폴더를 새로 만들 때는 나만 열 수 있게 둡니다. 이미 있던 폴더의 권한은 바꾸지 않습니다(소켓 자체는 0600).
        #[cfg(unix)]
        if !dir.exists() && std::fs::create_dir_all(dir).is_ok() {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
        }
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(mut slot) = EVENTS.lock() {
        *slot = Some(events_path(&sock));
    }
    if let Some(dir) = std::path::Path::new(&sock).parent() {
        sweep_events(dir);
    }
    let listener = match UnixListener::bind(&sock) {
        Ok(listener) => listener,
        Err(e) => {
            eprintln!("herdr-app chat-host: cannot listen on {sock}: {e}");
            return 1;
        }
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&sock, std::fs::Permissions::from_mode(0o600));
    }

    let first = match spawn_agent(kind, &argv, &sock) {
        Ok(agent) => agent,
        Err(e) => {
            eprintln!("herdr-app chat-host: cannot run {program}: {e}");
            let _ = std::fs::remove_file(&sock);
            return 1;
        }
    };
    #[cfg(unix)]
    forward_signals();

    let raw = RawInput::enable();
    show("\x1b[?2004h");
    let Agent { mut child, stdin, mut stdout, mut stderr, #[cfg(windows)] mut job } = first;
    let mut kept = Arc::new(Mutex::new(String::new()));
    let (orders, inbox) = std::sync::mpsc::channel::<Order>();
    let host = Arc::new(Mutex::new(Host::new(kind, stdin, orders.clone(), &argv, kept.clone())));
    {
        let mut h = lock(&host);
        show(&format!("{}\n\n", trf("{} chat · text sent to this terminal with hc send arrives as a user message.", &[&match kind { Kind::Claude => "Claude", Kind::Codex => "Codex", Kind::Antigravity => "Antigravity" }])));
        h.report(State::Idle);
    }

    // 대화 탭(소켓). 새로 붙으면 앞의 것은 끊습니다.
    // --token 을 받았으면, 붙은 쪽이 3초 안에 첫 줄로 {"herdr":"auth","token":…} 을 보내야 붙입니다(다른 계정 · 프로그램이 탭을 가로채지 못하게).
    {
        let host = host.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { continue };
                let Ok(reading) = stream.try_clone() else { continue };
                let host = host.clone();
                let token = token.clone();
                std::thread::spawn(move || {
                    let mut reading = BufReader::new(reading);
                    if let Some(token) = token {
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
                        let mut first = String::new();
                        // 첫 줄은 4 KB 까지만 읽습니다(확인 값 줄은 짧음).
                        let ok = (&mut reading).take(4096).read_line(&mut first).is_ok() && authorized(&first, &token);
                        if !ok {
                            show(&format!("  ! {}\n", tr("Closed a connection with a wrong token.")));
                            let _ = stream.shutdown(std::net::Shutdown::Both);
                            return;
                        }
                        let _ = stream.set_read_timeout(None);
                    }
                    let which = lock(&host).attach(stream);
                    each_line(reading, &tr("chat tab"), |line| lock(&host).on_client(line));
                    lock(&host).client_left(which);
                });
            }
        });
    }
    // 터미널 입력(hc send · hc interrupt · 사람이 붙어서 친 글).
    {
        let host = host.clone();
        std::thread::spawn(move || {
            let mut input = Input::default();
            let mut buf = [0u8; 4096];
            loop {
                let n = read_input(&mut buf);
                if n <= 0 {
                    break;
                }
                let mut events = Vec::new();
                input.feed(&buf[..n as usize], &mut events);
                if input.state == InputState::Esc && !more_input(50) {
                    input.state = InputState::Normal;
                    events.push(Event::Interrupt);
                }
                let mut h = lock(&host);
                for event in events {
                    match event {
                        Event::Submit(text) => {
                            show("\r\x1b[K");
                            h.submit(text, true);
                        }
                        Event::Interrupt => h.interrupt(),
                    }
                }
            }
        });
    }

    // 에이전트가 끝날 때까지 기다립니다. 바꿔 띄우라는 말(swap)을 받았으면 지금 것을 끝내고 새 것으로 다시 돕니다.
    let code = loop {
        let reader_finished = follow_agent(&host, stdout, stderr, kept);
        wait_agent(child, orders.clone());
        let mut next: Option<(Vec<String>, Value)> = None;
        let code = loop {
            // 끝내라고 한 뒤 5초 안에 끝나지 않으면 강제로 끝냅니다.
            let order = if next.is_some() { inbox.recv_timeout(Duration::from_secs(5)).ok() } else { inbox.recv().ok() };
            match order {
                Some(Order::Exited(code)) => break code,
                Some(Order::Rested(rest)) => lock(&host).rested(rest),
                // 작업 개체를 못 만든 윈도우에서는 에이전트를 끝낼 수 없어 바꾸지 않습니다.
                #[cfg(windows)]
                Some(Order::Swap(..)) if job.is_none() => lock(&host).swap_failed(),
                Some(Order::Swap(argv, tag)) => {
                    if next.is_none() && !ENDING.load(Ordering::SeqCst) {
                        next = Some((argv, tag));
                        #[cfg(unix)]
                        signal_agent(libc::SIGTERM);
                        #[cfg(windows)]
                        if let Some(job) = &job {
                            job.terminate();
                        }
                    }
                }
                None => {
                    #[cfg(unix)]
                    signal_agent(libc::SIGKILL);
                }
            }
        };
        // 에이전트가 띄운 하위 프로세스가 출력 파이프를 쥐고 남으면 읽기 스레드가 끝나지 않습니다.
        // 윈도우는 작업 개체째 끝내고, 어느 OS 든 남은 출력을 2초까지만 기다립니다.
        #[cfg(windows)]
        if let Some(job) = &job {
            job.terminate();
        }
        let _ = reader_finished.recv_timeout(Duration::from_secs(2));
        let Some((argv, tag)) = next.filter(|_| !ENDING.load(Ordering::SeqCst)) else { break code };
        match spawn_agent(kind, &argv, &sock) {
            Ok(agent) => {
                kept = Arc::new(Mutex::new(String::new()));
                lock(&host).swapped(agent.stdin, &argv, tag, kept.clone());
                show(&format!("  ({})\n\n", tr("Restarted the agent to switch accounts")));
                (child, stdout, stderr) = (agent.child, agent.stdout, agent.stderr);
                #[cfg(windows)]
                {
                    job = agent.job;
                }
                // 바꿔 띄우는 사이 hc kill 이 왔으면 새 에이전트도 끝냅니다.
                #[cfg(unix)]
                if ENDING.load(Ordering::SeqCst) {
                    signal_agent(libc::SIGTERM);
                }
            }
            Err(e) => {
                show(&format!("  ! {e}\n"));
                lock(&host).swap_failed();
                break code;
            }
        }
    };
    {
        let mut h = lock(&host);
        let errors = h.stderr.lock().map(|t| t.clone()).unwrap_or_default();
        record("error", &trf("The agent exited (code {})", &[&code]));
        show(&format!("\n{}.\n", trf("The agent exited (code {})", &[&code])));
        if code != 0 && !errors.trim().is_empty() {
            show(&format!("{}\n", clip(errors.trim(), SHOW_MAX)));
        }
        h.host_line(json!({ "type": "exited", "code": code, "stderr": errors }));
        if let Some(client) = h.client.take() {
            // 남은 줄을 다 쓴 뒤(1초까지) 닫습니다.
            drop(client.lines);
            for _ in 0..20 {
                if client.writer.is_finished() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            let _ = client.stream.shutdown(std::net::Shutdown::Write);
        }
    }
    drop(raw);
    let _ = std::fs::remove_file(&sock);
    std::thread::sleep(Duration::from_millis(100));
    code
}

/// 이어 여는 claude(`--resume <id>`)는 첫 질문 전까지 세션 id 를 알리지 않아, 띄울 때 받은 값을 먼저 둡니다.
fn resumed(argv: &[String]) -> Option<String> {
    argv.windows(2).find(|w| w[0] == "--resume").map(|w| w[1].clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// EVENTS 를 바꾸는 시험들이 하나씩 돌게 합니다.
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

    /// agy 가 실제로 보내는 모양입니다(agy 1.6.1). 도구 줄에는 요약을, 허용을 묻는 줄에는 실제 명령을 보입니다.
    #[test]
    fn an_antigravity_command_is_shown_by_its_summary_but_asked_for_by_the_command() {
        let run = json!({ "name": "run_command", "kind": "execute", "title": "mkdir a && touch a/b", "rawInput": { "CommandLine": "mkdir a && touch a/b", "toolSummary": "시험 폴더 만들기" } });
        assert_eq!(acp_label(&run, true), "Bash 시험 폴더 만들기");
        assert_eq!(acp_label(&run, false), "Bash mkdir a && touch a/b");
        let plain = json!({ "name": "run_command", "kind": "execute", "title": "ls -1", "rawInput": { "CommandLine": "ls -1", "toolSummary": " " } });
        assert_eq!(acp_label(&plain, true), "Bash ls -1", "no summary: the command itself");
        let file = |name: &str, kind: &str| acp_label(&json!({ "name": name, "kind": kind, "title": "File docs/a.md", "rawInput": { "Path": "/w/docs/a.md" } }), true);
        assert_eq!((file("read_file", "read"), file("edit_file", "edit"), file("write_file", "edit")), ("Read docs/a.md".into(), "Edit docs/a.md".into(), "Write docs/a.md".into()));
        assert_eq!(acp_label(&json!({ "name": "manage_task", "kind": "other", "title": "Run manage_task" }), true), "Run manage_task");
    }

    /// Codex 는 명령의 설명을 보내지 않아, 읽기 · 찾기만 하는 명령을 파일 이름 · 찾는 말로 보입니다. 모르는 명령이 섞이면 명령 그대로 둡니다.
    #[test]
    fn a_codex_command_that_only_reads_is_shown_by_what_it_reads() {
        let label = |v: Value| codex_label(&v);
        let read = |name: &str| json!({ "type": "read", "cmd": "cat x", "name": name, "path": format!("src/{name}") });
        assert_eq!(label(json!([read("main.js"), read("codex.js"), read("main.js")])).as_deref(), Some("Read main.js, codex.js"));
        assert_eq!(label(json!([{ "type": "search", "cmd": "rg x", "query": "limited|reset", "path": "chat" }])).as_deref(), Some("Grep \"limited|reset\" chat"));
        assert_eq!(label(json!([{ "type": "search", "cmd": "rg x", "query": "a", "path": null }, read("b.rs")])).as_deref(), Some("Read b.rs · \"a\""));
        assert_eq!(label(json!([{ "type": "list_files", "cmd": "rg --files docs", "path": "docs" }])).as_deref(), Some("Glob docs"));
        assert_eq!(label(json!([{ "type": "listFiles", "command": "ls", "path": null }])), None, "nothing to name");
        assert_eq!(label(json!([read("a.md"), { "type": "unknown", "cmd": "rm a.md" }])), None, "one unknown part: show the command");
        assert_eq!((label(json!([])), label(Value::Null)), (None, None));
    }

    /// Codex 중계 하나와, 중계가 codex 에 쓴 줄을 읽는 쪽입니다. codex 대신 받은 것을 그대로 돌려주는 cat 을 씁니다.
    #[cfg(unix)]
    fn codex_host() -> (Host, std::sync::mpsc::Receiver<Order>, impl FnMut() -> Value, std::process::Child) {
        let mut cat = Command::new("cat").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let (orders, inbox) = std::sync::mpsc::channel();
        let mut host = Host::new(Kind::Codex, cat.stdin.take().unwrap(), orders, &[], Arc::default());
        host.session = Some("th".into());
        let mut lines = BufReader::new(cat.stdout.take().unwrap()).lines();
        (host, inbox, move || serde_json::from_str(&lines.next().unwrap().unwrap()).unwrap(), cat)
    }

    #[cfg(unix)]
    fn tell(host: &mut Host, method: &str, mut params: Value) {
        params["threadId"] = json!("th");
        host.on_agent(&json!({ "method": method, "params": params }).to_string());
    }

    /// 실제 codex 0.177.4 가 보낸 순서입니다: 목표를 걸면 턴이 끝나고 0.1초쯤 뒤 다음 턴이 열리고, 다 하면 complete 가 턴 끝보다 먼저 옵니다.
    #[cfg(unix)]
    #[test]
    fn a_codex_goal_keeps_the_chat_working_between_its_turns() {
        let (mut host, inbox, _, mut cat) = codex_host();
        let goal = |status: &str| json!({ "goal": { "status": status } });
        let end = |id: &str| json!({ "turn": { "id": id, "status": "completed" } });
        tell(&mut host, "turn/started", json!({ "turn": { "id": "1" } }));
        tell(&mut host, "thread/goal/updated", goal("active"));
        tell(&mut host, "turn/completed", end("1"));
        assert!(host.state == State::Working && host.resting, "the next turn is about to start");
        tell(&mut host, "turn/started", json!({ "turn": { "id": "2" } }));
        let Ok(Order::Rested(first)) = inbox.recv_timeout(REST * 3) else { panic!("no rest order") };
        host.rested(first);
        assert!(host.state == State::Working, "the second turn is running");
        // 이어질 줄 알았는데 열리지 않으면 그때 끝납니다.
        tell(&mut host, "turn/completed", end("2"));
        assert!(host.state == State::Working);
        host.rested(first);
        assert!(host.state == State::Working, "an old timer says nothing");
        host.rested(host.rest);
        assert!(host.state == State::Done);
        // 목표를 다 했으면 바로 끝납니다.
        tell(&mut host, "turn/started", json!({ "turn": { "id": "3" } }));
        tell(&mut host, "thread/goal/updated", goal("complete"));
        tell(&mut host, "turn/completed", end("3"));
        assert!(host.state == State::Done);
        drop(host);
        let _ = cat.wait();
    }

    #[cfg(unix)]
    #[test]
    fn stopping_codex_from_the_terminal_pauses_its_goal_first() {
        let (mut host, _inbox, mut sent, mut cat) = codex_host();
        let begin = |host: &mut Host, id: &str| {
            tell(host, "turn/started", json!({ "turn": { "id": id } }));
            tell(host, "thread/goal/updated", json!({ "goal": { "status": "active" } }));
        };
        begin(&mut host, "1");
        host.interrupt();
        let (pause, stop) = (sent(), sent());
        assert_eq!((pause["method"].as_str(), pause["params"]["status"].as_str()), (Some("thread/goal/set"), Some("paused")));
        assert_eq!((stop["method"].as_str(), stop["params"]["turnId"].as_str()), (Some("turn/interrupt"), Some("1")));
        tell(&mut host, "turn/completed", json!({ "turn": { "id": "1", "status": "interrupted" } }));
        assert!(host.state == State::Done);
        // 턴과 턴 사이에 멈추면 멈출 턴이 없어 목표만 멈추고 끝납니다.
        begin(&mut host, "2");
        tell(&mut host, "turn/completed", json!({ "turn": { "id": "2", "status": "completed" } }));
        host.interrupt();
        assert_eq!(sent()["params"]["status"], "paused");
        assert!(host.state == State::Done && !host.resting);
        // 대화 탭 없이 쥐고 있던 글은 목표로 이어진 턴에 넣습니다.
        begin(&mut host, "3");
        host.submit("넷째도 해 주세요".into(), true);
        tell(&mut host, "turn/completed", json!({ "turn": { "id": "3", "status": "completed" } }));
        tell(&mut host, "turn/started", json!({ "turn": { "id": "4" } }));
        let steer = sent();
        assert_eq!((steer["method"].as_str(), steer["params"]["expectedTurnId"].as_str(), steer["params"]["input"][0]["text"].as_str()), (Some("turn/steer"), Some("4"), Some("넷째도 해 주세요")));
        drop(host);
        let _ = cat.wait();
    }

    fn events(bytes: &[u8]) -> Vec<String> {
        let mut input = Input::default();
        let mut out = Vec::new();
        input.feed(bytes, &mut out);
        out.into_iter()
            .map(|e| match e {
                Event::Submit(text) => format!("submit:{text}"),
                Event::Interrupt => "interrupt".into(),
            })
            .collect()
    }

    /// HERDR 한국어 판: (결과를 받은 맡김 수, 적은 줄 수) 만 봅니다.
    fn delegation_counts(reader: impl BufRead, since: &str, me: Option<&str>) -> (usize, usize) {
        let (received, logged) = delegation_scan(reader, since, me);
        (received.len(), logged)
    }

    #[test]
    fn bracketed_paste_keeps_newlines_and_enter_submits() {
        assert_eq!(events("\x1b[200~안녕 첫 줄\n둘째 줄\x1b[201~\r".as_bytes()), vec!["submit:안녕 첫 줄\n둘째 줄"]);
    }

    #[test]
    fn keys_and_terminal_replies_are_not_text() {
        assert_eq!(events(b"\x1b[A\x1b]11;rgb:0/0/0\x07ab\r"), vec!["submit:ab"]);
        assert_eq!(events(b"\x03"), vec!["interrupt"]);
    }

    /// HERDR 한국어 판: 하위 에이전트의 도구만 가려냅니다. 이 대화의 도구 번호(call_…)와 섞이면 기록에서 빠집니다.
    #[test]
    fn a_tool_of_an_antigravity_sub_agent_is_told_apart_by_its_id() {
        assert!(from_child("6f057a45-070a-4645-b050-308c12cea229:call_2094632072282570058"));
        assert!(!from_child("call_16891838129823091689"));
        assert!(!from_child("6f057a45-070a-4645-b050-308c12cea229"));
        assert!(!from_child("mcp-server-with-a-name-of-36-letters:call_1"));
        assert!(!from_child(""));
    }

    #[test]
    fn a_resumed_claude_knows_its_session_before_the_first_message() {
        let argv: Vec<String> = ["claude", "-p", "--resume", "abc-1", "--verbose"].map(String::from).into();
        assert_eq!(resumed(&argv).as_deref(), Some("abc-1"));
        assert_eq!(resumed(&argv[..2]), None);
    }

    #[test]
    fn backspace_removes_a_whole_character() {
        assert_eq!(events("가나\x7f\r".as_bytes()), vec!["submit:가"]);
    }

    /// model 을 비운 Agent 호출만 되돌리고, model 을 적었거나 fork · 다른 도구 · 깨진 입력은 그대로 둡니다.
    #[test]
    fn only_agent_calls_without_a_model_are_refused() {
        let call = |input: serde_json::Value| agent_model_refusal(&input.to_string(), None, 0);
        let refused = call(json!({ "tool_name": "Agent", "tool_input": { "description": "판정", "prompt": "…", "subagent_type": "general-purpose" } }));
        assert!(refused.as_deref().is_some_and(|r| r.contains("sonnet") && r.contains("model-ranking.md")), "{refused:?}");
        assert!(call(json!({ "tool_name": "Task", "tool_input": { "prompt": "…", "model": "  " } })).is_some());
        assert!(call(json!({ "tool_name": "Agent", "tool_input": { "prompt": "…", "model": "inherit" } })).is_some());
        assert_eq!(call(json!({ "tool_name": "Agent", "tool_input": { "prompt": "…", "model": "sonnet" } })), None);
        assert_eq!(call(json!({ "tool_name": "Agent", "tool_input": { "prompt": "…", "subagent_type": "fork" } })), None);
        assert_eq!(call(json!({ "tool_name": "Bash", "tool_input": { "command": "ls" } })), None);
        assert_eq!(agent_model_refusal("not json", None, 0), None);
    }

    /// 기록을 채우는 중인 종류의 다음 모델이 다른 회사면 그 모델을 hc 로 띄우라고 되돌립니다. 다음이 Claude · 다 채움 · 한도 · 설정에서 Claude 먼저 ·
    /// [사용자 지정] · 낡은 파일이면 통과입니다. 종류를 적지 않았으면 종류를 적거나 그 모델에 맡기라고 알립니다.
    #[test]
    fn a_kind_still_building_records_sends_its_job_to_the_next_model() {
        let next = |kind: &str, filling: bool, extra: serde_json::Value| {
            let terra = json!({ "kind": kind, "name": "GPT-6.1 Terra", "review": "codex --no-daemon -m gpt-6.1-terra -s read-only -a never", "work": "codex --no-daemon -m gpt-6.1-terra -s workspace-write -a never" });
            let sonnet = json!({ "kind": "claude", "name": "Claude Sonnet 5.6" });
            let mut v = json!({ "at": 1000, "limited": [], "pinned": [], "tiers": {
                "light": { "ko": "경량", "exploring": true, "next": null, "axes": {
                    "agent": { "name": "Coding", "filling": filling, "next": terra },
                    "image": { "name": "Image understanding", "filling": true, "next": sonnet },
                    "reason": { "name": "Reasoning", "filling": filling, "next": terra } } },
                "medium": { "ko": "표준", "exploring": true, "next": null, "axes": { "agent": { "name": "Coding", "filling": true, "next": { "kind": "claude", "name": "Claude Opus 5.6" } } } } } });
            for (k, x) in extra.as_object().unwrap() { v[k] = x.clone(); }
            v
        };
        let call = |model: &str, description: &str| json!({ "tool_name": "Agent", "tool_input": { "description": description, "prompt": "…", "model": model } }).to_string();
        let judge = |description: &str, next: &serde_json::Value| agent_model_refusal(&call("sonnet", description), Some(next), 2000);
        let filling = next("codex", true, json!({}));
        for tag in ["[추론 · 판단] 흠 점검", "[추론] 흠 점검", "[Reasoning] review", "[코딩] 고치기", "[Coding] fix", "[에이전트 코딩] 고치기", "[코드 작성] 함수 하나"] {
            let refused = judge(tag, &filling).unwrap();
            assert!(refused.contains("in the Light tier still needs records") && refused.contains("GPT-6.1 Terra") && refused.contains("codex --no-daemon -m gpt-6.1-terra -s read-only -a never"), "{refused}");
        }
        // 다음이 Claude 인 종류와, 채울 것이 남은 종류가 없는 칸은 통과입니다.
        assert_eq!(judge("[그림 이해] 화면 견주기", &filling), None);
        // 종류를 적지 않으면 어느 종류가 누구 차례인지 알리고, 종류를 적어 다시 부르게 합니다.
        let asked = judge("판정", &filling).unwrap();
        assert!(asked.contains("[Coding] · [Image understanding] · [Reasoning]") && asked.contains("Coding → GPT-6.1 Terra · Reasoning → GPT-6.1 Terra") && !asked.contains("Image understanding →"), "{asked}");
        assert_eq!(agent_model_refusal(&call("opus", "판정"), Some(&filling), 2000), None);
        for quiet in [next("codex", false, json!({})), next("codex", true, json!({ "limited": ["codex"] })), next("codex", true, json!({ "pinned": ["claude"] }))] {
            assert_eq!(judge("[추론] 판정", &quiet), None);
            assert_eq!(judge("판정", &quiet), None);
        }
        assert_eq!(judge("[사용자 지정] 판정", &filling), None);
        assert_eq!(judge("[사용자 지정] [추론] 판정", &filling), None);
        assert_eq!(agent_model_refusal(&call("sonnet", "[추론] 판정"), Some(&filling), 1000 + NEXT_STALE_MS + 1), None);
        assert_eq!(agent_model_refusal(&call("claude-haiku-5-5", "[추론] 판정"), Some(&filling), 2000), None);
        // 종류별 다음 모델이 없는 예전 파일이면 통과입니다(순위를 다시 매기면 새 꼴로 씀).
        let old = json!({ "at": 1000, "tiers": { "light": { "exploring": true, "next": { "kind": "codex", "name": "GPT-6.1 Terra" } } } });
        assert_eq!(judge("[추론] 판정", &old), None);
    }

    /// 결과를 받은 맡김(바로 온 Agent 결과 · 백그라운드 끝남 알림 · hc read 로 읽은 hc run)과 delegations.log 에 적은 줄을 since 뒤에서만 셉니다.
    #[test]
    fn received_delegations_and_logged_lines_are_counted_after_the_start() {
        let line = |at: &str, v: serde_json::Value| { let mut v = v; v["timestamp"] = json!(at); v.to_string() };
        let tool = |id: &str, name: &str, input: serde_json::Value| json!({ "type": "assistant", "message": { "content": [{ "type": "tool_use", "id": id, "name": name, "input": input }] } });
        let result = |id: &str, text: &str, error: bool| json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": id, "content": text, "is_error": error }] } });
        let transcript = [
            line("2026-12-18T09:00:00.000Z", tool("old", "Agent", json!({ "model": "sonnet" }))),
            line("2026-12-18T09:00:01.000Z", result("old", "옛 결과", false)),
            line("2026-12-18T10:00:00.000Z", tool("a1", "Agent", json!({ "model": "sonnet" }))),
            line("2026-12-18T10:00:01.000Z", result("a1", "판정 결과", false)),
            line("2026-12-18T10:00:02.000Z", tool("a2", "Agent", json!({ "model": "haiku" }))),
            line("2026-12-18T10:00:03.000Z", result("a2", "Async agent launched successfully.", false)),
            line("2026-12-18T10:05:00.000Z", json!({ "type": "user", "message": { "content": "<task-notification>\n<task-id>x</task-id>\n<tool-use-id>a2</tool-use-id>\n<status>completed</status>\n</task-notification>" } })),
            line("2026-12-18T10:06:00.000Z", tool("a3", "Agent", json!({}))),
            line("2026-12-18T10:06:01.000Z", result("a3", "Herdr: model 을 비우면", true)),
            line("2026-12-18T10:07:00.000Z", tool("b1", "Bash", json!({ "command": "hc run --bg --name rev1 --cwd /w codex --no-daemon -m gpt-6.1-terra \"검토\"" }))),
            line("2026-12-18T10:07:01.000Z", result("b1", r#"{"address":"t3x","agent":"codex","cwd":"/w","name":"rev1","parent":"t3n","state":"live","turn":0}"#, false)),
            line("2026-12-18T10:08:00.000Z", tool("b2", "Bash", json!({ "command": "hc read --lines 200 rev1" }))),
            line("2026-12-18T10:09:00.000Z", tool("b3", "Bash", json!({ "command": "echo \"2026-12-18 | claude/sonnet/default | 판단 | 판정 | 받아들임 | 맞음\" >> ~/.config/herdr-core/delegations.log" }))),
        ]
        .join("\n");
        assert_eq!(delegation_counts(std::io::Cursor::new(transcript.clone()), "2026-12-18T09:30:00", Some("t3n")), (3, 1));
        // 하위 에이전트 기록은 보지 않습니다.
        let side = line("2026-12-18T10:10:00.000Z", json!({ "type": "assistant", "isSidechain": true, "message": { "content": [{ "type": "tool_use", "id": "s1", "name": "Bash", "input": { "command": "echo \"2026-12-18 | x | y | z | 받아들임 | w\" >> delegations.log" } }] } }));
        assert_eq!(delegation_counts(std::io::Cursor::new(format!("{transcript}\n{side}")), "2026-12-18T09:30:00", Some("t3n")), (3, 1));
        // HERDR 한국어 판: VM 에 보낼 스크립트 속 hc run(답이 없거나 부모가 다름) · 띄우기 실패 · hc read 대상이 아닌 곳에 나온 이름은 맡김이 아닙니다.
        let fake = [
            line("2026-12-18T10:11:00.000Z", tool("v1", "Bash", json!({ "command": "cat > vm.ps1 <<'EOF'\nhc run --bg --name t-claude claude --resume abc\nhc read --lines 6 t-claude\nEOF\nprlctl exec vm powershell -File vm.ps1" }))),
            line("2026-12-18T10:11:01.000Z", result("v1", "FAKE-CLAUDE ARGS: --resume abc", false)),
            line("2026-12-18T10:12:00.000Z", tool("v2", "Bash", json!({ "command": "hc run --bg --name other claude \"일\"" }))),
            line("2026-12-18T10:12:01.000Z", result("v2", r#"{"address":"t9","agent":"claude","name":"other","parent":"t7"}"#, false)),
            line("2026-12-18T10:13:00.000Z", tool("v3", "Bash", json!({ "command": "hc run --bg --name broken claude \"일\"" }))),
            line("2026-12-18T10:13:01.000Z", result("v3", r#"{"error":{"kind":"spawn_failed","message":"cannot start \"claude\""}}"#, true)),
            line("2026-12-18T10:14:00.000Z", tool("v4", "Bash", json!({ "command": "hc run --bg --name helper --cwd /w claude \"일\"" }))),
            line("2026-12-18T10:14:01.000Z", result("v4", r#"{"address":"t4","agent":"claude","name":"helper","parent":"t3n"}"#, false)),
            line("2026-12-18T10:15:00.000Z", tool("v5", "Bash", json!({ "command": "hc kill helper; hc read --lines 5 other other2 t-claude" }))),
        ]
        .join("\n");
        assert_eq!(delegation_counts(std::io::Cursor::new(format!("{transcript}\n{fake}")), "2026-12-18T09:30:00", Some("t3n")), (3, 1));
        // 같은 대화가 띄운 helper 를 hc read 로 읽으면 그때 셉니다(결과가 조각 목록이어도).
        let read = line("2026-12-18T10:16:00.000Z", tool("v6", "Bash", json!({ "command": "hc read --lines 200 'helper'" })));
        assert_eq!(delegation_counts(std::io::Cursor::new(format!("{transcript}\n{fake}\n{read}")), "2026-12-18T09:30:00", Some("t3n")), (4, 1));
        let parts = [
            line("2026-12-18T10:17:00.000Z", tool("w1", "Bash", json!({ "command": "hc run --bg --name w claude \"일\"" }))),
            line("2026-12-18T10:17:01.000Z", json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": "w1", "content": [{ "type": "text", "text": r#"{"agent":"claude","name":"w","parent":"t3n"}"# }] }] } })),
            line("2026-12-18T10:18:00.000Z", tool("w2", "Bash", json!({ "command": "hc read w" }))),
        ]
        .join("\n");
        assert_eq!(delegation_counts(std::io::Cursor::new(parts.clone()), "2026-12-18T09:30:00", Some("t3n")), (1, 0));
        // 터미널 주소를 모르면 부모가 적힌 답은 셉니다.
        assert_eq!(delegation_counts(std::io::Cursor::new(parts.clone()), "2026-12-18T09:30:00", None), (1, 0));
        // HERDR 한국어 판: 날짜를 $(date +%F) 로 넣어 적은 줄도 셉니다.
        let dated = line("2026-12-18T10:19:00.000Z", tool("w3", "Bash", json!({ "command": "echo \"$(date +%F) | codex/x/low | 추론 · 판단 | 일 | 받아들임 | 맞음\" >> ~/.config/herdr-core/delegations.log" })));
        assert_eq!(delegation_counts(std::io::Cursor::new(format!("{parts}\n{dated}")), "2026-12-18T09:30:00", Some("t3n")), (1, 1));
    }

    /// HERDR 한국어 판: 셸 명령 속 hc run · codex exec 를 읽습니다. 따옴표 · heredoc 안 글자는 빼고, 변수 지정 · 경로 · 줄 이음은 받아들입니다.
    #[test]
    fn launches_are_read_from_the_shell_command() {
        let exec = |model: Option<&str>, effort: Option<&str>| Launch { exec: Some("codex"), model: model.map(String::from), effort: effort.map(String::from), ..Launch::default() };
        assert_eq!(launches("X=1 /opt/homebrew/bin/codex exec -m gpt-6-luna -c model_reasoning_effort=medium -s read-only -o /tmp/a.md \"요약\""), [exec(Some("gpt-6-luna"), Some("medium"))]);
        assert_eq!(launches("C:\\bin\\codex.exe exec --model=gpt-6-sol 'q' 2>&1 | tail -3"), [exec(Some("gpt-6-sol"), None)]);
        assert_eq!(launches("codex exec \\\n  -m gpt-6-luna \\\n  -c 'model_reasoning_effort=\"high\"' \"q\"; codex exec \"r\""), [exec(Some("gpt-6-luna"), Some("high")), exec(None, None)]);
        assert_eq!(launches("out=$(codex exec -m m1 q)"), [exec(Some("m1"), None)]);
        assert_eq!(launches("echo \"codex exec q\"; git commit -m 'codex exec 추가'"), []);
        assert_eq!(launches("cat > a.sh <<'EOF'\ncodex exec q\nEOF\nbash a.sh"), []);
        assert_eq!(launches("codex exec --help"), [Launch { exec: Some("codex"), info: true, ..Launch::default() }]);
        let hc = |name: &str, info: bool, model: Option<&str>, effort: Option<&str>| Launch { exec: None, name: Some(name.into()), info, model: model.map(String::from), effort: effort.map(String::from) };
        assert_eq!(
            launches("hc run --bg --name ver --cwd /w codex --version 2>&1 && hc run --bg --name=rev --cwd /w -- claude --model sonnet --effort high \"검토\""),
            [hc("ver", true, None, None), hc("rev", false, Some("sonnet"), Some("high"))]
        );
        assert_eq!(launches("hc run --help"), []);
        // claude -p 도 한 번 실행입니다. -p 를 빼고 --version 뿐이면 정보만 봅니다.
        assert_eq!(launches("claude -p --permission-mode plan --model haiku \"요약\""), [Launch { exec: Some("claude"), model: Some("haiku".into()), ..Launch::default() }]);
        // Antigravity 의 한 번 실행은 -p 바로 뒤가 할 일입니다.
        assert_eq!(
            launches("agy --mode plan --model gemini-4-neon --effort low -p \"요약\""),
            [Launch { exec: Some("antigravity"), model: Some("gemini-4-neon".into()), effort: Some("low".into()), ..Launch::default() }]
        );
        assert_eq!(launches("agy models; agy --help"), []);
        assert_eq!(launches("claude --version"), []);
    }

    /// HERDR 한국어 판: 정보만 보는 hc run 은 맡김이 아니고, codex exec 는 결과가 오면(백그라운드면 끝남 알림) 명령 속 수만큼 맡김입니다.
    #[test]
    fn version_checks_are_skipped_and_codex_exec_results_count() {
        let line = |at: &str, v: serde_json::Value| { let mut v = v; v["timestamp"] = json!(at); v.to_string() };
        let tool = |id: &str, input: serde_json::Value| json!({ "type": "assistant", "message": { "content": [{ "type": "tool_use", "id": id, "name": "Bash", "input": input }] } });
        let result = |id: &str, text: &str, error: bool| json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": id, "content": text, "is_error": error }] } });
        let notice = |id: &str, status: &str| format!("<task-notification>\n<task-id>x</task-id>\n<tool-use-id>{id}</tool-use-id>\n<status>{status}</status>\n</task-notification>");
        let count = |rows: &[String]| delegation_counts(std::io::Cursor::new(rows.join("\n")), "2026-12-20T00:00:00", Some("t3n"));
        // --version 만 본 띄우기(이름이 없어도)는 읽어도 세지 않고, 같은 명령의 진짜 띄우기는 셉니다.
        let hc = [
            line("2026-12-20T01:00:00.000Z", tool("h1", json!({ "command": "hc run --bg --name ver codex --version && hc run --bg --name rev --cwd /w codex -m gpt-6.1-terra \"검토\"" }))),
            line("2026-12-20T01:00:01.000Z", result("h1", "{\"agent\":\"codex\",\"name\":\"ver\",\"parent\":\"t3n\"}\n{\"agent\":\"codex\",\"name\":\"rev\",\"parent\":\"t3n\"}", false)),
            line("2026-12-20T01:00:02.000Z", tool("h2", json!({ "command": "hc run --bg claude -V" }))),
            line("2026-12-20T01:00:03.000Z", result("h2", "{\"agent\":\"claude\",\"name\":\"t5\",\"parent\":\"t3n\"}", false)),
            line("2026-12-20T01:01:00.000Z", tool("h3", json!({ "command": "hc read ver; hc read rev; hc read t5" }))),
        ];
        assert_eq!(count(&hc), (1, 0));
        let mut rows = vec![
            // 포그라운드는 결과가 오면 명령 속 codex exec 수만큼 셉니다.
            line("2026-12-20T02:00:00.000Z", tool("c1", json!({ "command": "codex exec -m gpt-6-luna \"a\" > /tmp/a.md; codex exec -m gpt-6-luna \"b\"" }))),
            line("2026-12-20T02:00:01.000Z", result("c1", "done", false)),
            // 실패한 실행 · 따옴표 안 글자는 세지 않습니다.
            line("2026-12-20T02:01:00.000Z", tool("c2", json!({ "command": "codex exec \"c\"" }))),
            line("2026-12-20T02:01:01.000Z", result("c2", "Exit code 1", true)),
            line("2026-12-20T02:02:00.000Z", tool("c3", json!({ "command": "echo \"codex exec 를 씁니다\"" }))),
            line("2026-12-20T02:02:01.000Z", result("c3", "codex exec 를 씁니다", false)),
            // 백그라운드는 끝남 알림이 completed 일 때 셉니다.
            line("2026-12-20T02:03:00.000Z", tool("c4", json!({ "command": "codex exec \"d\"", "run_in_background": true }))),
            line("2026-12-20T02:03:01.000Z", result("c4", "Command running in background with ID: bx1. Output is being written to: /tmp/bx1.output", false)),
            line("2026-12-20T02:04:00.000Z", tool("c5", json!({ "command": "codex exec \"e\"", "run_in_background": true }))),
            line("2026-12-20T02:04:01.000Z", result("c5", "Command running in background with ID: bx2.", false)),
        ];
        assert_eq!(count(&rows), (2, 0));
        // 실패한 알림의 id 가 뒤 알림의 completed 와 짝지어지지 않습니다.
        rows.push(line("2026-12-20T02:05:00.000Z", json!({ "type": "user", "message": { "content": format!("{}\n{}", notice("c4", "failed"), notice("z9", "completed")) } })));
        assert_eq!(count(&rows), (2, 0));
        rows.push(line("2026-12-20T02:06:00.000Z", json!({ "type": "user", "message": { "content": notice("c5", "completed") } })));
        assert_eq!(count(&rows), (3, 0));
    }

    /// HERDR 한국어 판: 되돌릴 때 적지 않은 마지막 건마다 초안 줄을 붙입니다. Agent 는 결과 줄의 실제 모델, hc run · codex exec 는 띄운 명령의 모델 · 수준을 씁니다.
    #[test]
    fn missing_lines_come_with_drafts() {
        let line = |at: &str, v: serde_json::Value| { let mut v = v; v["timestamp"] = json!(at); v.to_string() };
        let tool = |id: &str, name: &str, input: serde_json::Value| json!({ "type": "assistant", "message": { "content": [{ "type": "tool_use", "id": id, "name": name, "input": input }] } });
        let result = |id: &str, text: &str, resolved: Option<&str>| {
            let mut v = json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": id, "content": text }] } });
            if let Some(m) = resolved {
                v["toolUseResult"] = json!({ "status": "completed", "resolvedModel": m });
            }
            v
        };
        let day = |at: &str| local_day(at).unwrap();
        let rows = [
            line("2026-12-20T01:00:00.000Z", tool("a1", "Agent", json!({ "description": "판정", "prompt": "…", "model": "sonnet" }))),
            line("2026-12-20T01:00:05.000Z", result("a1", "판정 결과", Some("claude-sonnet-5-5"))),
            line("2026-12-20T01:01:00.000Z", tool("a2", "Agent", json!({ "description": "자료 | 찾기", "prompt": "…", "model": "haiku", "effort": "low", "run_in_background": true }))),
            line("2026-12-20T01:01:01.000Z", result("a2", "Async agent launched successfully.", Some("claude-haiku-5-5"))),
            line("2026-12-20T01:02:00.000Z", tool("c1", "Bash", json!({ "command": "codex exec -m gpt-6-luna -c model_reasoning_effort=medium -s read-only -o /tmp/a.md \"요약\"" }))),
            line("2026-12-20T01:02:30.000Z", result("c1", "", None)),
            line("2026-12-20T23:30:00.000Z", json!({ "type": "user", "message": { "content": "<task-notification>\n<tool-use-id>a2</tool-use-id>\n<status>completed</status>\n</task-notification>" } })),
            line("2026-12-20T23:31:00.000Z", tool("b1", "Bash", json!({ "command": "echo \"2026-12-20 | claude/claude-sonnet-5-5/default | 판단 | 판정 | 받아들임 | 맞음\" >> ~/.config/herdr-core/delegations.log" }))),
        ];
        let dir = std::env::temp_dir().join(format!("herdr-drafts-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("transcript.jsonl");
        std::fs::write(&path, rows.join("\n")).unwrap();
        let reason = unlogged_reason(&json!({ "transcript_path": path.to_string_lossy() }).to_string(), "2026-12-20T00:00:00");
        let _ = std::fs::remove_dir_all(&dir);
        let reason = reason.unwrap();
        assert!(reason.starts_with("Herdr: 3 delegations in this chat returned results, but delegations.log has 1 lines"), "{reason}");
        // 받은 차례로 마지막 두 건(codex exec · 백그라운드 Agent)입니다. 칸 구분자(|)는 / 로 바꿉니다.
        let drafts: Vec<&str> = reason.lines().skip_while(|l| !l.starts_with("Drafts for the missing lines")).skip(1).collect();
        assert_eq!(
            drafts,
            [
                format!("{} | codex/gpt-6-luna/medium | <axis> | codex exec | <result> | <reason>", day("2026-12-20T01:02:30.000Z")),
                format!("{} | claude/claude-haiku-5-5/low | <axis> | 자료 / 찾기 | <result> | <reason>", day("2026-12-20T23:30:00.000Z")),
            ],
            "{reason}"
        );
        // hc run 은 회사가 답의 agent, 모델 · 수준은 띄운 명령에서, 맡긴 일은 hc 이름입니다. 명령에 없으면 꺾쇠로 둡니다.
        let hc = [
            line("2026-12-20T02:00:00.000Z", tool("h1", "Bash", json!({ "command": "hc run --bg --name rev1 --cwd /w codex -m gpt-6.1-terra -c model_reasoning_effort=high \"검토\"; hc run --bg --name w1 --cwd /w codex-work \"고침\"" }))),
            line("2026-12-20T02:00:01.000Z", result("h1", "{\"agent\":\"codex\",\"name\":\"rev1\",\"parent\":\"t3n\"}\n{\"agent\":\"codex\",\"name\":\"w1\",\"parent\":\"t3n\"}", None)),
            line("2026-12-20T03:00:00.000Z", tool("h2", "Bash", json!({ "command": "hc read --lines 200 rev1 w1" }))),
        ];
        let (got, logged) = delegation_scan(std::io::Cursor::new(hc.join("\n")), "2026-12-20T00:00:00", Some("t3n"));
        let at = day("2026-12-20T03:00:00.000Z");
        assert_eq!(
            (got.iter().map(Received::draft).collect::<Vec<_>>(), logged),
            (vec![format!("{at} | codex/gpt-6.1-terra/high | <axis> | rev1 | <result> | <reason>"), format!("{at} | codex/<model>/<effort> | <axis> | w1 | <result> | <reason>")], 0)
        );
        // 이미 한 번 되돌렸으면 그냥 끝냅니다.
        assert_eq!(unlogged_reason(&json!({ "stop_hook_active": true, "transcript_path": "x" }).to_string(), "2026-12-20T00:00:00"), None);
    }

    /// HERDR 한국어 판: 기록의 UTC 시각을 날짜로 바꿉니다. 이 컴퓨터 시간대 차이(최대 -12 ~ +14시간)만큼만 UTC 날짜와 어긋납니다.
    #[test]
    fn transcript_times_become_local_days() {
        assert_eq!(utc_seconds("1970-01-02T00:00:01.000Z"), Some(86_401));
        assert_eq!(utc_seconds("not a time"), None);
        assert_eq!(day_of(utc_seconds("2026-12-20T23:30:00.000Z").unwrap() + 9 * 3600).as_deref(), Some("2026-12-21"));
        assert_eq!(day_of(utc_seconds("2026-12-20T01:00:00.000Z").unwrap() - 5 * 3600).as_deref(), Some("2026-12-19"));
        let noon = local_day("2026-12-20T12:00:00.000Z").unwrap();
        assert!(["2026-12-20", "2026-12-21"].contains(&noon.as_str()), "{noon}");
    }

    /// HERDR 한국어 판: 짝 비교 차례(등급의 "pair": true + description 의 [짝 비교] · [pair])는 통과하고, 다음 모델에 exec 가 있으면 짧은 실행 안내를 붙입니다.
    #[test]
    fn a_pair_turn_passes_and_an_exec_command_is_suggested() {
        let exec = "codex exec -m gpt-6-luna -c model_reasoning_effort=medium -c approval_policy=never -s read-only -o <answer file>";
        let next = |pair: bool, exec: Option<&str>| {
            let mut to = json!({ "kind": "codex", "name": "GPT-6 Luna", "review": "codex-review", "work": "codex-work" });
            if let Some(e) = exec {
                to["exec"] = json!(e);
            }
            json!({ "at": 1000, "limited": [], "pinned": [], "tiers": { "lightest": { "exploring": true, "pair": pair, "next": null, "axes": { "reason": { "name": "Reasoning", "filling": true, "next": to } } } } })
        };
        let haiku = |description: &str| json!({ "tool_name": "Agent", "tool_input": { "description": description, "prompt": "…", "model": "haiku" } }).to_string();
        assert_eq!(agent_model_refusal(&haiku("[짝 비교] 요약"), Some(&next(true, None)), 2000), None);
        assert_eq!(agent_model_refusal(&haiku("[pair] summary"), Some(&next(true, None)), 2000), None);
        // 등급이 짝 비교 차례가 아니면 표시가 있어도, 차례여도 표시가 없으면 되돌립니다.
        assert!(agent_model_refusal(&haiku("[짝 비교] 요약"), Some(&next(false, None)), 2000).is_some());
        let plain = agent_model_refusal(&haiku("[추론] 요약"), Some(&next(true, None)), 2000).unwrap();
        assert!(plain.ends_with("Log the result you get in delegations.log as one line."), "{plain}");
        let hinted = agent_model_refusal(&haiku("[추론] 요약"), Some(&next(false, Some(exec))), 2000).unwrap();
        assert!(hinted.ends_with(&format!(" For a short read-only job, run `{exec} \"<task>\"` once and read the answer file.")), "{hinted}");
    }

    /// 터미널의 /허용 · /거부 가 에이전트마다 맞는 승인 답이 됩니다. 질문 도구와 승인 아닌 요청은 건너뜁니다.
    /// 화면에 쓴 내용이 종류별 한 줄로 남고(폰에서 보기가 읽음), 4MB 를 넘으면 뒤 절반만 남는지 봅니다.
    /// EVENTS 는 프로세스 하나에 하나라, 다른 시험이 같이 쓴 줄이 섞여도 되도록 들어 있는지만 봅니다.
    /// 중계를 통째로 띄우는 시험(a_swap_…)은 EVENTS 를 자기 파일로 바꾸므로, 겹쳐 돌지 않게 합니다(ONE_AT_A_TIME).
    #[test]
    fn shown_lines_are_kept_by_kind_for_the_phone() {
        let _turn = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("herdr-events-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let sock = dir.join("claude-abc123.sock");
        let path = events_path(&sock.to_string_lossy());
        assert_eq!(path.file_name().unwrap(), "claude-abc123.events.jsonl");
        *EVENTS.lock().unwrap() = Some(path.clone());
        record("user", "  안녕  ");
        record("answer", "네");
        let text = std::fs::read_to_string(&path).unwrap();
        let lines: Vec<Value> = text.lines().filter_map(|l| serde_json::from_str(l).ok()).collect();
        assert!(lines.iter().any(|l| l["k"] == "user" && l["t"] == "안녕" && l["at"].as_u64().is_some()), "{text}");
        assert!(lines.iter().any(|l| l["k"] == "answer" && l["t"] == "네"), "{text}");
        // 넘치면 뒤 절반만, 온전한 줄로 남깁니다.
        std::fs::write(&path, "x".repeat(EVENTS_MAX as usize + 10) + "\n").unwrap();
        record("end", "");
        let kept = std::fs::read_to_string(&path).unwrap();
        assert!((kept.len() as u64) < EVENTS_MAX && kept.lines().all(|l| serde_json::from_str::<Value>(l).is_ok()), "{}", kept.len());
        *EVENTS.lock().unwrap() = None;
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn terminal_approval_commands_answer_each_agent() {
        assert_eq!(approval_command(" /허용 "), Some(true));
        assert_eq!(approval_command("/deny"), Some(false));
        assert_eq!(approval_command("허용"), None);
        let claude = json!({ "type": "control_request", "request_id": "r1", "request": { "subtype": "can_use_tool", "tool_name": "Bash", "input": { "command": "ls" } } });
        let (reply, id) = approval_reply(Kind::Claude, &claude, true).unwrap();
        assert_eq!(id, json!("r1"));
        assert_eq!(reply["response"]["response"], json!({ "behavior": "allow", "updatedInput": { "command": "ls" } }));
        assert_eq!(approval_reply(Kind::Claude, &claude, false).unwrap().0["response"]["response"]["behavior"], "deny");
        let question = json!({ "type": "control_request", "request_id": "r2", "request": { "subtype": "can_use_tool", "tool_name": "AskUserQuestion", "input": {} } });
        assert!(approval_reply(Kind::Claude, &question, true).is_none());
        // HERDR 한국어 판: 질문은 /답 으로 답합니다. 받은 입력에 answers 를 더해 허용하고, null 이면 넘깁니다(거부).
        assert_eq!(question_command(r#"/답 {"어디?":"GitHub"}"#), Some(Ok(Some(json!({ "어디?": "GitHub" })))));
        assert_eq!(question_command("/answer null"), Some(Ok(None)));
        assert_eq!(question_command("/답 [1]"), Some(Err(())));
        assert_eq!(question_command(r#"/답 {"q":1}"#), Some(Err(())));
        assert_eq!(question_command("/답장 보내기"), None);
        let asked = json!({ "type": "control_request", "request_id": "r3", "request": { "subtype": "can_use_tool", "tool_name": "AskUserQuestion", "input": { "questions": [{ "question": "어디?" }] } } });
        let (reply, id) = question_reply(Kind::Claude, &asked, Some(&json!({ "어디?": "GitHub" }))).unwrap();
        assert_eq!(id, json!("r3"));
        assert_eq!(reply["response"]["response"], json!({ "behavior": "allow", "updatedInput": { "questions": [{ "question": "어디?" }], "answers": { "어디?": "GitHub" } } }));
        assert_eq!(question_reply(Kind::Claude, &asked, None).unwrap().0["response"]["response"]["behavior"], "deny");
        assert!(question_reply(Kind::Claude, &claude, None).is_none(), "a plain approval is not a question");
        assert!(question_reply(Kind::Codex, &asked, None).is_none());
        let codex = json!({ "id": 7, "method": "item/commandExecution/requestApproval", "params": { "availableDecisions": ["accept", "cancel"] } });
        assert_eq!(approval_reply(Kind::Codex, &codex, true).unwrap().0, json!({ "id": 7, "result": { "decision": "accept" } }));
        assert_eq!(approval_reply(Kind::Codex, &codex, false).unwrap().0["result"]["decision"], "cancel");
        assert!(approval_reply(Kind::Codex, &json!({ "id": 8, "method": "item/tool/call" }), true).is_none());
        let agy = json!({ "id": 3, "method": "session/request_permission", "params": { "options": [{ "kind": "allow_once", "optionId": "a" }, { "kind": "reject_always", "optionId": "r" }] } });
        assert_eq!(approval_reply(Kind::Antigravity, &agy, true).unwrap().0["result"]["outcome"], json!({ "outcome": "selected", "optionId": "a" }));
        assert_eq!(approval_reply(Kind::Antigravity, &agy, false).unwrap().0["result"]["outcome"]["optionId"], "r");
    }

    /// 대화 탭은 붙을 때 첫 줄로 확인 값을 보내야 합니다. 값이 다르거나 다른 줄이면 붙이지 않습니다.
    #[test]
    fn only_a_matching_token_attaches() {
        assert!(authorized("{\"herdr\":\"auth\",\"token\":\"abc\"}\n", "abc"));
        assert!(!authorized("{\"herdr\":\"auth\",\"token\":\"abd\"}\n", "abc"));
        assert!(!authorized("{\"type\":\"user\",\"token\":\"abc\"}\n", "abc"));
        assert!(!authorized("not json\n", "abc"));
        assert!(!authorized("", "abc"));
    }

    /// UTF-8 이 아닌 줄도 바꿔 읽고 다음 줄을 계속 넘깁니다(예전에는 거기서 읽기를 멈춤).
    #[test]
    fn lines_after_a_bad_byte_still_arrive() {
        let mut got = Vec::new();
        each_line(&b"{\"a\":1}\r\nbad \xff line\nlast"[..], "test", |line| got.push(line.to_owned()));
        assert_eq!(got, ["{\"a\":1}", "bad \u{fffd} line", "last"]);
    }

    /// 계정을 옮길 때 중계는 그대로 두고 에이전트만 바뀝니다. 앞 에이전트는 끝나고, 그사이 온 글은 새 에이전트가 준비된 뒤에 받습니다.
    /// 에이전트 자리에는 받은 줄을 파일에 적고 initialize 에만 답하는 sh 를 씁니다.
    #[cfg(unix)]
    #[test]
    fn a_swap_replaces_the_agent_and_keeps_the_relay() {
        let _turn = ONE_AT_A_TIME.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("herdr-swap-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let sock = dir.join("s.sock").to_string_lossy().into_owned();
        let agent = |name: &str| {
            let log = dir.join(name).to_string_lossy().into_owned();
            let script = format!(
                r#"trap 'echo ended >> {log}; exit 0' TERM
echo "started $WHO" >> {log}
[ "$WHO" = two ] && {{ echo '{{"type":"system","subtype":"init","session_id":"s1"}}'; echo '{{"type":"result","num_turns":0,"is_error":false,"origin":{{"kind":"task-notification"}}}}'; }}
while :; do if read -r line; then echo "$line" >> {log}; case "$line" in *"rename busy"*) echo '{{"type":"system","subtype":"init","session_id":"s1"}}'; echo '{{"type":"stream_event","parent_tool_use_id":null,"event":{{"type":"message_start"}}}}';; *rename*) echo '{{"type":"system","subtype":"init","session_id":"s1"}}'; echo '{{"type":"assistant","message":{{"model":"<synthetic>","content":[{{"type":"text","text":"Session renamed to: x"}}]}}}}'; echo '{{"type":"result","num_turns":0,"result":"Session renamed to: x"}}';; *initialize*) echo '{{"type":"control_response","response":{{"request_id":"'$WHO'","subtype":"success","response":{{}}}}}}';; *user*|*poke*) echo '{{"type":"system","subtype":"init","session_id":"s1"}}'; echo '{{"type":"result","num_turns":0,"is_error":false,"origin":{{"kind":"task-notification"}}}}'; esac; else sleep 0.05; fi; done"#
            );
            vec!["env".to_owned(), format!("WHO={name}"), "/bin/sh".to_owned(), "-c".to_owned(), script, "sh".to_owned(), "--resume".to_owned(), "s1".to_owned()]
        };
        let read = |name: &str| std::fs::read_to_string(dir.join(name)).unwrap_or_default();
        let until = |what: &str, ok: &dyn Fn() -> bool| {
            for _ in 0..200 {
                if ok() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            panic!("timed out: {what} / one: {} / two: {}", read("one"), read("two"));
        };
        let args: Vec<String> = ["--kind", "claude", "--sock", &sock, "--"].map(str::to_owned).into_iter().chain(agent("one")).collect();
        let relay = std::thread::spawn(move || main(&args));
        until("the first agent starts", &|| read("one").contains("started one") && std::path::Path::new(&sock).exists());

        let connect = || {
            let stream = UnixStream::connect(&sock).unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
            let mut lines = BufReader::new(stream.try_clone().unwrap()).lines();
            let next = move || serde_json::from_str::<Value>(&lines.next().unwrap().unwrap()).unwrap();
            let write = move |v: Value| (&stream).write_all(format!("{v}\n").as_bytes()).unwrap();
            (next, write)
        };
        let (mut next, write) = connect();
        let hello = next();
        assert_eq!((hello["herdr_host"]["type"].as_str(), hello["herdr_host"]["caps"][3].as_str(), &hello["herdr_host"]["owed"]), (Some("hello"), Some("swap"), &json!(false)));

        // 이름 바꾸기는 일로 보지 않습니다. 끝났다는 알림이 나가지 않게 쉬는 상태 그대로입니다.
        write(json!({ "type": "user", "message": { "role": "user", "content": "/rename x" } }));
        assert_eq!((next()["subtype"].clone(), next()["type"].clone(), next()["type"].clone()), (json!("init"), json!("assistant"), json!("result")));
        let (mut next, write) = connect();
        assert_eq!(next()["herdr_host"]["state"], json!("idle"));
        // 그 답을 기다리는 사이 다른 턴이 시작되면 첫 출력부터 일하는 중입니다.
        write(json!({ "type": "user", "message": { "role": "user", "content": "/rename busy" } }));
        assert_eq!((next()["subtype"].clone(), next()["type"].clone()), (json!("init"), json!("stream_event")));
        let (mut next, write) = connect();
        assert_eq!(next()["herdr_host"]["state"], json!("working"));
        // 일하는 중에 온 이름 바꾸기도 보낸 글로 세지 않습니다. 세면 아래 빈 턴 뒤에도 일하는 중으로 남아 swap 이 거절됩니다.
        write(json!({ "type": "user", "message": { "role": "user", "content": "/rename y" } }));
        assert_eq!((next()["subtype"].clone(), next()["type"].clone(), next()["type"].clone()), (json!("init"), json!("assistant"), json!("result")));
        // 보낸 글이 없을 때의 빈 턴은 쉬는 상태로 돌아갑니다. 일하는 중으로 남으면 아래 swap 이 거절됩니다.
        write(json!({ "type": "control_request", "request_id": "x", "request": { "subtype": "poke" } }));
        assert_eq!((next()["subtype"].clone(), next()["type"].clone()), (json!("init"), json!("result")));
        write(json!({ "herdr": "swap", "argv": agent("two"), "tag": { "account": "a1" } }));
        // 바꾸는 중에 온 다른 바꾸기는 바로 거절합니다. 답이 없으면 탭이 앞의 결과를 이번 것으로 압니다.
        write(json!({ "herdr": "swap", "argv": agent("three"), "tag": { "account": "a2" } }));
        assert_eq!(next()["herdr_host"], json!({ "type": "swap_failed", "busy": true }));
        // 바뀌는 사이 온 글입니다. 새 에이전트가 initialize 에 답하기 전에는 넣지 않습니다.
        write(json!({ "herdr": "send", "text": "user text during the swap" }));
        assert_eq!(next()["herdr_host"], json!({ "type": "swapped", "tag": { "account": "a1" } }));
        // 이어 연 claude 는 initialize 에 답하기 전에 끊긴 일의 빈 턴부터 냅니다. 그때도 쥔 글을 넣지 않습니다.
        assert_eq!((next()["subtype"].clone(), next()["type"].clone()), (json!("init"), json!("result")));
        until("the first agent ends", &|| read("one").contains("ended"));
        assert!(!read("two").contains("during the swap"), "held until the new agent is ready");
        write(json!({ "type": "control_request", "request_id": "two", "request": { "subtype": "initialize" } }));
        assert_eq!(next()["type"], "control_response");
        assert_eq!(next()["herdr_host"], json!({ "type": "input", "text": "user text during the swap" }));
        assert_eq!((next()["subtype"].clone(), next()["type"].clone()), (json!("init"), json!("result")));
        assert!(!read("one").contains("during the swap"));
        // 위의 결과는 끊긴 일을 적은 빈 턴이라, 보낸 글의 답을 기다리는 동안은 계속 일하는 중입니다.
        let (mut next, write) = connect();
        let hello = next();
        assert_eq!((&hello["herdr_host"]["state"], &hello["herdr_host"]["owed"], &hello["herdr_host"]["tag"]["account"]), (&json!("working"), &json!(true), &json!("a1")));

        // 일하는 중에는 바꾸지 않고 바로 알립니다.
        write(json!({ "herdr": "swap", "argv": agent("three") }));
        assert_eq!(next()["herdr_host"], json!({ "type": "swap_failed", "busy": true }));
        assert_eq!(read("three"), "");

        // 바뀐 에이전트가 끝나면 중계도 끝납니다. 끝내기 신호가 막힌 채로 뜨지 않았는지도 같이 봅니다.
        signal_agent(libc::SIGTERM);
        assert_eq!(next()["herdr_host"]["type"], "exited");
        assert_eq!(relay.join().unwrap(), 0);
        assert!(read("two").contains("ended"));

        // 바꾸는 사이 앱을 꺼 탭이 없으면, initialize 를 기다리지 않고 받아 둔 글을 넣습니다. 다시 붙은 탭은 지금 계정을 듣습니다.
        let args: Vec<String> = ["--kind", "claude", "--sock", &sock, "--"].map(str::to_owned).into_iter().chain(agent("five")).collect();
        let relay = std::thread::spawn(move || main(&args));
        until("the relay starts", &|| read("five").contains("started five") && std::path::Path::new(&sock).exists());
        let (mut next, write) = connect();
        assert_eq!(next()["herdr_host"]["tag"], Value::Null);
        write(json!({ "herdr": "swap", "argv": agent("six"), "tag": { "account": "a3" } }));
        write(json!({ "herdr": "send", "text": "sent as the app quits" }));
        drop((next, write));
        until("the held text goes in without a tab", &|| read("six").contains("sent as the app quits"));
        let (mut next, _write) = connect();
        assert_eq!(next()["herdr_host"]["tag"], json!({ "account": "a3" }));
        signal_agent(libc::SIGTERM);
        assert_eq!(relay.join().unwrap(), 0);

        // 새 에이전트를 띄우지 못하면, 바꾸는 사이 받아 둔 글을 대화 탭에 돌려준 뒤 끝납니다.
        let args: Vec<String> = ["--kind", "claude", "--sock", &sock, "--"].map(str::to_owned).into_iter().chain(agent("four")).collect();
        let relay = std::thread::spawn(move || main(&args));
        until("the next relay starts", &|| read("four").contains("started four") && std::path::Path::new(&sock).exists());
        let (mut next, write) = connect();
        assert_eq!(next()["herdr_host"]["type"], "hello");
        write(json!({ "herdr": "swap", "argv": [dir.join("missing")] }));
        write(json!({ "herdr": "send", "text": "not lost" }));
        assert_eq!(next()["herdr_host"], json!({ "type": "queued", "text": "not lost" }));
        assert_eq!(next()["herdr_host"], json!({ "type": "swap_failed" }));
        assert_eq!(relay.join().unwrap(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod command_tests {
    use super::agent_command;

    #[test]
    fn env_prefix_becomes_environment_variables() {
        let argv: Vec<String> = ["env", "CLAUDE_CONFIG_DIR=/x/y", "claude", "-p"].map(String::from).into();
        let cmd = agent_command(&argv).unwrap();
        assert_eq!(cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect::<Vec<_>>(), ["-p"]);
        // 윈도우는 레지스트리 PATH 를 더한 PATH 도 넘기므로 PATH 는 빼고 봅니다.
        let envs: Vec<(String, Option<String>)> = cmd
            .get_envs()
            .filter(|(k, _)| !k.eq_ignore_ascii_case("PATH"))
            .map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|v| v.to_string_lossy().into_owned())))
            .collect();
        // HERDR 한국어 판: 화면 언어(HERDR_LANG)도 에이전트에게 넘깁니다(그 훅이 같은 언어로 글을 씀).
        assert_eq!(envs, [("CLAUDE_CONFIG_DIR".to_owned(), Some("/x/y".to_owned())), ("HERDR_LANG".to_owned(), Some(crate::i18n::language()))]);
    }

    /// HERDR 한국어 판: agy 앞에 두는 open 은 로그인 주소에만 useWebSocket=false 를 붙이고, 나머지는 받은 그대로 넘깁니다.
    #[cfg(target_os = "macos")]
    #[test]
    fn the_sign_in_page_opens_without_a_websocket() {
        use super::{SIGN_IN_OPEN, sign_in_page};
        use std::process::Command;
        let dir = std::env::temp_dir().join(format!("herdr-sign-in-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut command = agent_command(&["env".into(), "PATH=/a:/b".into(), "agy".into(), "acp".into()]).unwrap();
        sign_in_page(&mut command, &dir).unwrap();
        let path = command.get_envs().find(|(name, _)| *name == "PATH").unwrap().1.unwrap().to_string_lossy().into_owned();
        assert_eq!(path, format!("{}:/a:/b", dir.display()));
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "no half-written copy stays");
        // 진짜 open 대신 받은 인자를 적는 프로그램으로 바꿔 돌립니다.
        std::fs::write(dir.join("echo"), "#!/bin/sh\nfor a; do printf '[%s]' \"$a\"; done\n").unwrap();
        std::fs::write(dir.join("probe"), SIGN_IN_OPEN.replace("exec /usr/bin/open", &format!("exec /bin/sh {}", dir.join("echo").display()))).unwrap();
        let opened = |args: &[&str]| String::from_utf8(Command::new("/bin/sh").arg(dir.join("probe")).args(args).output().unwrap().stdout).unwrap();
        assert_eq!(opened(&["http://127.0.0.1:56306/onboarding?login=true&acpOnboarding=1"]), "[http://127.0.0.1:56306/onboarding?login=true&acpOnboarding=1&useWebSocket=false]");
        for as_is in ["http://127.0.0.1:1/onboarding?useWebSocket=true", "https://accounts.google.com/o/oauth2/auth?a=1", "http://127.0.0.1:3000/", "a b.txt"] {
            assert_eq!(opened(&[as_is]), format!("[{as_is}]"));
        }
        assert_eq!(opened(&["-a", "Safari", "http://127.0.0.1:1/onboarding?a=1"]), "[-a][Safari][http://127.0.0.1:1/onboarding?a=1]");
        let _ = std::fs::remove_dir_all(dir);
    }
}

#[cfg(all(test, windows))]
mod shim_tests {
    use super::*;

    #[test]
    fn an_unknown_batch_file_still_starts() {
        let dir = std::env::temp_dir().join(format!("herdr-batch-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("other.cmd");
        std::fs::write(&file, "@exit /b 0\r\n").unwrap();
        let status = agent_command(&[file.to_string_lossy().into_owned(), "a\r\nb".into()]).unwrap().status();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(status.unwrap().success());
    }

    #[test]
    fn a_multiline_argument_reaches_a_program_behind_a_shim() {
        let dir = std::env::temp_dir().join(format!("herdr-shim-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let root = std::env::var("SystemRoot").unwrap();
        std::fs::copy(format!("{root}\\System32\\cmd.exe"), dir.join("real.exe")).unwrap();
        let shim = dir.join("fake.cmd");
        std::fs::write(&shim, "@echo off\r\n\"%dp0%\\real.exe\"   %*\r\n").unwrap();
        let argv = [shim.to_string_lossy().into_owned(), "/c".into(), "rem".into(), "a\nb".into()];
        let status = agent_command(&argv).unwrap().status();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(status.unwrap().success());
    }
}

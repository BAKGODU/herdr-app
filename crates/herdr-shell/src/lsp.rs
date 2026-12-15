//! HERDR: 언어 서버(LSP) 연결.
//!
//! 기능: 편집기(`EditorState`)를 파일 경로와 함께 만들면 그 파일 언어의 서버를 띄워,
//! 오류 밑줄 · 정의로 이동 · 호버 설명 · 자동 완성을 편집기 바탕 코드(gpui-base 의 `Lsp` 공급자)에 잇습니다.
//! 어떤 서버를 쓸지는 앱이 [`set_server_resolver`] 로 알려 줍니다(앱의 `src/lsp_servers.rs`).
//!
//! 구조
//! - 서버는 (명령, 프로젝트 루트) 마다 하나만 띄워 같은 프로젝트의 파일끼리 나눠 씁니다.
//! - 주고받기는 표준 입출력의 `Content-Length` 틀(JSON-RPC)입니다. 읽기 · 쓰기는 백그라운드에서, 받은 것의 처리는 메인 스레드에서 합니다.
//! - 위치: 편집기 바탕 코드는 줄 안의 글자 수로, 서버는 보통 UTF-16 으로 셉니다. [`Encoding`] 이 둘을 바꿉니다.
//! - 다른 파일로 가는 정의는 편집기 이벤트 `show_document` 로 mod 에 넘깁니다(mod 가 그 파일을 엽니다).
//!
//! 주의
//! - 이 맥의 파일만 다룹니다. 원격 머신의 파일은 mod 가 경로를 넘기지 않습니다.
//! - 서버는 앱이 끝날 때까지 둡니다. 앱이 끝나면 표준 입력이 닫혀 서버도 끝납니다.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::rc::{Rc, Weak};
use std::sync::OnceLock;
use std::time::Duration;

use anyhow::{Result, anyhow};
use gpui::{App, Entity, Subscription, Task, WeakEntity, Window};
use gpui_base::input::{
    CompletionProvider, DefinitionProvider, EditorState, HoverProvider, Rope, RopeExt,
};
use lsp_types::{
    CompletionContext, CompletionResponse, CompletionTextEdit, GotoDefinitionResponse, Hover,
    LocationLink, Position, Range, ShowDocumentParams, TextEdit, Uri,
};
use serde_json::{Value, json};
use smol::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

/// 파일 하나에 쓸 언어 서버.
#[derive(Clone, Debug, PartialEq)]
pub struct ServerCommand {
    /// 실행 파일. PATH 에서 찾습니다(앱이 시작할 때 로그인 셸의 PATH 를 합칩니다).
    pub program: String,
    pub args: Vec<String>,
    /// LSP 의 languageId(`python` · `terraform` · `yaml` 등).
    pub language_id: String,
    /// `initialize` 의 `initializationOptions`.
    pub init_options: Option<Value>,
    /// 서버 설정. `workspace/configuration` 과 `workspace/didChangeConfiguration` 으로 줍니다.
    pub settings: Option<Value>,
}

/// 파일 경로를 받아 쓸 서버를 돌려줍니다. 없으면 그 파일에는 서버를 붙이지 않습니다.
pub type ServerResolver = fn(&Path) -> Option<ServerCommand>;

static RESOLVER: OnceLock<ServerResolver> = OnceLock::new();

/// 앱이 시작할 때 한 번 정합니다. 정하지 않으면 어떤 편집기에도 서버를 붙이지 않습니다.
pub fn set_server_resolver(resolver: ServerResolver) {
    let _ = RESOLVER.set(resolver);
}

/// 줄 안의 위치를 세는 방법. 서버가 `initialize` 응답의 `positionEncoding` 으로 알려 줍니다.
/// UTF-16 만 제안하므로 보통 UTF-16 이고, 다른 답을 보내는 서버도 그 셈대로 바꿉니다.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Encoding {
    Utf8,
    Utf16,
    /// 글자 수. 편집기 바탕 코드가 쓰는 방법입니다.
    Utf32,
}

impl Encoding {
    fn from_name(name: Option<&str>) -> Self {
        match name {
            Some("utf-8") => Self::Utf8,
            Some("utf-32") => Self::Utf32,
            _ => Self::Utf16,
        }
    }

    /// 편집기의 바이트 위치를 이 방법으로 센 위치로.
    fn position(self, text: &Rope, offset: usize) -> Position {
        let point = text.offset_to_point(offset.min(text.len()));
        let line = text.slice_line(point.row);
        let byte = line.floor_char_boundary(point.column.min(line.len()));
        let character = match self {
            Self::Utf8 => byte,
            Self::Utf16 => line.byte_to_utf16_idx(byte),
            Self::Utf32 => line.byte_to_char_idx(byte),
        };
        Position::new(point.row as u32, character as u32)
    }

    /// 이 방법으로 센 위치를 편집기가 쓰는 글자 수 위치로.
    fn to_editor(self, text: &Rope, at: Position) -> Position {
        let row = at.line as usize;
        if self == Self::Utf32 || row >= text.lines_len() {
            return at;
        }
        let line = text.slice_line(row);
        let character = at.character as usize;
        let byte = match self {
            Self::Utf8 => line.floor_char_boundary(character.min(line.len())),
            Self::Utf16 => line.utf16_to_byte_idx(character.min(line.len_utf16())),
            Self::Utf32 => unreachable!(),
        };
        Position::new(at.line, line.byte_to_char_idx(byte) as u32)
    }

    fn range_to_editor(self, text: &Rope, range: Range) -> Range {
        Range::new(self.to_editor(text, range.start), self.to_editor(text, range.end))
    }
}

/// 절대 경로를 `file://` 주소로. 영숫자와 `/-._~` 밖의 바이트는 `%XX` 로 씁니다.
fn path_to_uri(path: &Path) -> Option<Uri> {
    let text = path.to_str()?;
    if !path.is_absolute() {
        return None;
    }
    let mut out = String::from("file://");
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"/-._~".contains(&byte) {
            out.push(byte as char);
        } else {
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out.parse().ok()
}

/// `file://` 주소를 경로로. 다른 주소(`https` 등)면 None 입니다.
fn uri_to_path(uri: &Uri) -> Option<PathBuf> {
    let rest = uri.as_str().strip_prefix("file://")?;
    let bytes = rest.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && let Some(hex) = bytes.get(i + 1..i + 3).and_then(|hex| std::str::from_utf8(hex).ok())
            && let Ok(byte) = u8::from_str_radix(hex, 16)
        {
            out.push(byte);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    Some(PathBuf::from(String::from_utf8(out).ok()?))
}

/// 서버의 작업 폴더: 파일 위로 가장 가까운 git 저장소, 없으면 파일이 있는 폴더.
fn project_root(path: &Path) -> PathBuf {
    let folder = path.parent().unwrap_or(Path::new("/"));
    folder
        .ancestors()
        .find(|dir| dir.join(".git").exists())
        .unwrap_or(folder)
        .to_path_buf()
}

/// `Content-Length` 틀로 온 메시지 하나. 스트림이 끝나면 None 입니다. 깨진 본문은 건너뜁니다.
async fn read_message<R: AsyncBufRead + Unpin>(reader: &mut R) -> Option<Value> {
    loop {
        let mut length = None;
        let mut line = String::new();
        loop {
            line.clear();
            if reader.read_line(&mut line).await.ok()? == 0 {
                return None;
            }
            let header = line.trim_end();
            if header.is_empty() {
                break;
            }
            if let Some((name, value)) = header.split_once(':')
                && name.eq_ignore_ascii_case("content-length")
            {
                length = value.trim().parse::<usize>().ok();
            }
        }
        let Some(length) = length else { continue };
        let mut body = vec![0; length];
        reader.read_exact(&mut body).await.ok()?;
        if let Ok(message) = serde_json::from_slice(&body) {
            return Some(message);
        }
    }
}

fn frame(message: &Value) -> Vec<u8> {
    let body = message.to_string();
    let mut out = format!("Content-Length: {}\r\n\r\n", body.len()).into_bytes();
    out.extend_from_slice(body.as_bytes());
    out
}

/// `workspace/configuration` 의 항목 하나: 설정에서 `section`(점으로 나눈 경로)이 가리키는 값.
/// 없으면 빈 객체로 답합니다. VS Code 처럼 늘 객체를 받는다고 여기는 서버가 있습니다(CSS 서버는 null 이면 검사를 못 합니다).
fn configuration(settings: Option<&Value>, section: Option<&str>) -> Value {
    let empty = || Value::Object(Default::default());
    let Some(settings) = settings else { return empty() };
    let Some(section) = section.filter(|s| !s.is_empty()) else { return settings.clone() };
    section
        .split('.')
        .try_fold(settings, |value, key| value.get(key))
        .cloned()
        .unwrap_or_else(empty)
}

enum Phase {
    /// `initialize` 응답을 기다리는 중. 그동안 보낼 것은 모아 둡니다.
    Starting(Vec<Value>),
    Ready,
    Dead,
}

struct Server {
    outgoing: async_channel::Sender<Vec<u8>>,
    pending: RefCell<HashMap<i64, async_channel::Sender<Result<Value, String>>>>,
    next_id: Cell<i64>,
    phase: RefCell<Phase>,
    encoding: Cell<Encoding>,
    /// 자동 완성을 여는 글자(서버가 알려 줌). 영숫자와 `_` 는 늘 엽니다.
    triggers: RefCell<Vec<String>>,
    /// 서버가 오류를 물어야 주는 방식(`textDocument/diagnostic`)이면 Some(파일끼리 영향을 주는지).
    /// TypeScript 7 이 이 방식입니다. 나머지는 서버가 스스로 보냅니다(`publishDiagnostics`).
    pull: Cell<Option<bool>>,
    settings: Option<Value>,
    /// 주소마다 그 파일을 연 편집기들. 오류 목록을 받으면 여기로 보냅니다.
    documents: RefCell<HashMap<String, Vec<WeakEntity<EditorState>>>>,
    _io: RefCell<Vec<Task<()>>>,
}

thread_local! {
    static SERVERS: RefCell<HashMap<(Vec<String>, PathBuf), Rc<Server>>> = RefCell::default();
}

fn server_for(command: &ServerCommand, root: &Path, cx: &mut App) -> Option<Rc<Server>> {
    let key = (
        std::iter::once(command.program.clone()).chain(command.args.iter().cloned()).collect::<Vec<_>>(),
        root.to_path_buf(),
    );
    if let Some(server) = SERVERS.with(|servers| servers.borrow().get(&key).cloned())
        && !matches!(*server.phase.borrow(), Phase::Dead)
    {
        return Some(server);
    }
    match Server::start(command, root, cx) {
        Ok(server) => {
            SERVERS.with(|servers| servers.borrow_mut().insert(key, server.clone()));
            Some(server)
        }
        Err(error) => {
            tracing::warn!("language server `{}` did not start: {error}", command.program);
            None
        }
    }
}

impl Server {
    fn start(command: &ServerCommand, root: &Path, cx: &mut App) -> Result<Rc<Self>> {
        let mut child = smol::process::Command::new(&command.program)
            .args(&command.args)
            .current_dir(root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|error| anyhow!("{error}"))?;
        let mut stdin = child.stdin.take().ok_or_else(|| anyhow!("no stdin"))?;
        let stdout = child.stdout.take().ok_or_else(|| anyhow!("no stdout"))?;
        let (outgoing, to_write) = async_channel::unbounded::<Vec<u8>>();
        let (received, to_handle) = async_channel::unbounded::<Value>();
        let executor = cx.background_executor().clone();
        let writer = executor.spawn(async move {
            while let Ok(bytes) = to_write.recv().await {
                if stdin.write_all(&bytes).await.is_err() || stdin.flush().await.is_err() {
                    break;
                }
            }
        });
        let reader = executor.spawn(async move {
            // 서버 프로세스는 이 작업과 함께 끝납니다(kill_on_drop).
            let _child = child;
            let mut stdout = BufReader::new(stdout);
            while let Some(message) = read_message(&mut stdout).await {
                if received.send(message).await.is_err() {
                    break;
                }
            }
        });

        let server = Rc::new(Self {
            outgoing,
            pending: RefCell::default(),
            next_id: Cell::new(1),
            phase: RefCell::new(Phase::Starting(Vec::new())),
            encoding: Cell::new(Encoding::Utf16),
            triggers: RefCell::default(),
            pull: Cell::new(None),
            settings: command.settings.clone(),
            documents: RefCell::default(),
            _io: RefCell::default(),
        });
        let weak = Rc::downgrade(&server);
        let pump = cx.spawn(async move |cx| {
            while let Ok(message) = to_handle.recv().await {
                let Some(server) = weak.upgrade() else { break };
                cx.update(|cx| server.receive(message, cx));
            }
            if let Some(server) = weak.upgrade() {
                server.died();
            }
        });
        server._io.borrow_mut().extend([writer, reader, pump]);

        let root_uri = path_to_uri(root).map(|uri| uri.as_str().to_owned());
        let name = root.file_name().and_then(|n| n.to_str()).unwrap_or("root");
        let answer = server.request_now(
            "initialize",
            json!({
                "processId": std::process::id(),
                "clientInfo": { "name": "herdr-app" },
                "rootUri": root_uri,
                "rootPath": root,
                "workspaceFolders": [{ "uri": root_uri, "name": name }],
                "initializationOptions": command.init_options,
                "capabilities": {
                    // UTF-16 만 제안해, mod 에 넘기는 다른 파일의 위치가 JS 문자열과 같은 단위가 되게 합니다.
                    "general": { "positionEncodings": ["utf-16"] },
                    "workspace": {
                        "configuration": true,
                        "workspaceFolders": true,
                        "diagnostics": { "refreshSupport": true }
                    },
                    "textDocument": {
                        "synchronization": { "dynamicRegistration": false },
                        "publishDiagnostics": { "relatedInformation": false },
                        "diagnostic": { "dynamicRegistration": false },
                        "hover": { "contentFormat": ["markdown", "plaintext"] },
                        "definition": { "linkSupport": true },
                        "completion": {
                            "contextSupport": true,
                            "completionItem": {
                                "snippetSupport": false,
                                "documentationFormat": ["markdown", "plaintext"]
                            }
                        }
                    }
                }
            }),
        );
        let weak = Rc::downgrade(&server);
        cx.spawn(async move |cx| {
            let result = answer.recv().await;
            cx.update(|cx| {
                let Some(server) = weak.upgrade() else { return };
                match result {
                    Ok(Ok(result)) => server.initialized(&result, cx),
                    Ok(Err(error)) => {
                        tracing::warn!("language server refused to start: {error}");
                        server.died();
                    }
                    Err(_) => server.died(),
                }
            });
        })
        .detach();
        Ok(server)
    }

    fn write(&self, message: &Value) {
        let _ = self.outgoing.try_send(frame(message));
    }

    fn send(&self, message: Value) {
        match &mut *self.phase.borrow_mut() {
            Phase::Starting(queue) => queue.push(message),
            Phase::Ready => self.write(&message),
            Phase::Dead => {}
        }
    }

    fn notify(&self, method: &str, params: Value) {
        self.send(json!({ "jsonrpc": "2.0", "method": method, "params": params }));
    }

    fn ask(&self, method: &str, params: Value, now: bool) -> async_channel::Receiver<Result<Value, String>> {
        let id = self.next_id.get();
        self.next_id.set(id + 1);
        let (answer, answered) = async_channel::bounded(1);
        if matches!(*self.phase.borrow(), Phase::Dead) {
            let _ = answer.try_send(Err("the language server has stopped".into()));
            return answered;
        }
        self.pending.borrow_mut().insert(id, answer);
        let message = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        if now { self.write(&message) } else { self.send(message) }
        answered
    }

    fn request(&self, method: &str, params: Value) -> async_channel::Receiver<Result<Value, String>> {
        self.ask(method, params, false)
    }

    /// 시작 전 대기열을 건너뜁니다. `initialize` 만 씁니다.
    fn request_now(&self, method: &str, params: Value) -> async_channel::Receiver<Result<Value, String>> {
        self.ask(method, params, true)
    }

    fn initialized(self: &Rc<Self>, result: &Value, cx: &mut App) {
        let capabilities = &result["capabilities"];
        self.encoding.set(Encoding::from_name(capabilities["positionEncoding"].as_str()));
        let provider = &capabilities["diagnosticProvider"];
        if provider.is_object() || *provider == Value::Bool(true) {
            self.pull.set(Some(provider["interFileDependencies"].as_bool().unwrap_or(false)));
        }
        if let Some(triggers) = capabilities["completionProvider"]["triggerCharacters"].as_array() {
            *self.triggers.borrow_mut() = triggers.iter().filter_map(|t| t.as_str().map(str::to_owned)).collect();
        }
        self.write(&json!({ "jsonrpc": "2.0", "method": "initialized", "params": {} }));
        if let Some(settings) = &self.settings {
            self.write(&json!({
                "jsonrpc": "2.0",
                "method": "workspace/didChangeConfiguration",
                "params": { "settings": settings }
            }));
        }
        let queued = match std::mem::replace(&mut *self.phase.borrow_mut(), Phase::Ready) {
            Phase::Starting(queued) => queued,
            other => {
                *self.phase.borrow_mut() = other;
                return;
            }
        };
        for message in queued {
            self.write(&message);
        }
        // 시작을 기다리는 동안 열린 파일들의 오류를 묻습니다.
        self.pull_all(cx);
    }

    /// 오류를 물어야 주는 서버에 `uri` 의 오류를 묻고, 서버가 보낸 것처럼 넣습니다.
    fn pull(self: &Rc<Self>, uri: &str, cx: &mut App) {
        if self.pull.get().is_none() {
            return;
        }
        let answered = self.request("textDocument/diagnostic", json!({ "textDocument": { "uri": uri } }));
        let (weak, uri) = (Rc::downgrade(self), uri.to_owned());
        cx.spawn(async move |cx| {
            // "unchanged" 는 지난 목록 그대로라는 뜻이라 둡니다.
            let Ok(Ok(report)) = answered.recv().await else { return };
            if report["kind"] != "full" {
                return;
            }
            cx.update(|cx| {
                if let Some(server) = weak.upgrade() {
                    server.publish(&json!({ "uri": uri, "diagnostics": report["items"] }), cx);
                }
            });
        })
        .detach();
    }

    /// 파일 하나가 바뀐 뒤: 그 파일을, 파일끼리 영향을 주는 서버면 열린 파일 모두를 다시 묻습니다.
    fn pull_after_change(self: &Rc<Self>, uri: &str, cx: &mut App) {
        match self.pull.get() {
            Some(true) => self.pull_all(cx),
            Some(false) => self.pull(uri, cx),
            None => {}
        }
    }

    fn pull_all(self: &Rc<Self>, cx: &mut App) {
        let uris: Vec<String> = self.documents.borrow().keys().cloned().collect();
        for uri in uris {
            self.pull(&uri, cx);
        }
    }

    fn died(&self) {
        *self.phase.borrow_mut() = Phase::Dead;
        for (_, answer) in self.pending.borrow_mut().drain() {
            let _ = answer.try_send(Err("the language server has stopped".into()));
        }
    }

    fn receive(self: &Rc<Self>, message: Value, cx: &mut App) {
        let method = message.get("method").and_then(Value::as_str);
        match (method, message.get("id")) {
            // 우리가 보낸 요청의 답.
            (None, Some(id)) => {
                let Some(answer) = id.as_i64().and_then(|id| self.pending.borrow_mut().remove(&id)) else { return };
                let result = match message.get("error") {
                    Some(error) => Err(error["message"].as_str().unwrap_or("error").to_owned()),
                    None => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
                };
                let _ = answer.try_send(result);
            }
            // 서버가 묻는 것. 설정만 답하고 나머지(진행 표시 만들기, 기능 등록 등)는 받았다고만 답합니다.
            (Some(method), Some(id)) => {
                let result = if method == "workspace/configuration" {
                    let items = message["params"]["items"].as_array().cloned().unwrap_or_default();
                    Value::Array(
                        items
                            .iter()
                            .map(|item| configuration(self.settings.as_ref(), item["section"].as_str()))
                            .collect(),
                    )
                } else {
                    Value::Null
                };
                self.write(&json!({ "jsonrpc": "2.0", "id": id, "result": result }));
                // 다른 파일이 바뀌어 오류가 달라졌을 수 있다는 알림: 열린 파일 모두를 다시 묻습니다.
                if method == "workspace/diagnostic/refresh" {
                    self.pull_all(cx);
                }
            }
            (Some("textDocument/publishDiagnostics"), None) => self.publish(&message["params"], cx),
            _ => {}
        }
    }

    /// 서버가 보낸 파일의 오류 목록을 그 파일을 연 편집기들에 밑줄로 넣습니다.
    fn publish(&self, params: &Value, cx: &mut App) {
        let Some(uri) = params["uri"].as_str() else { return };
        let diagnostics: Vec<lsp_types::Diagnostic> =
            serde_json::from_value(params["diagnostics"].clone()).unwrap_or_default();
        let editors = self.documents.borrow().get(uri).cloned().unwrap_or_default();
        let encoding = self.encoding.get();
        // 편집기는 오류를 위치 순서로 쌓아 두고 찾으므로, 서버가 보낸 순서와 상관없이 정렬해 넣습니다.
        let position = |d: &lsp_types::Diagnostic| (d.range.start.line, d.range.start.character);
        let mut diagnostics = diagnostics;
        diagnostics.sort_by_key(position);
        for editor in editors.iter().filter_map(WeakEntity::upgrade) {
            editor.update(cx, |state, cx| {
                let text = state.text().clone();
                if let Some(set) = state.diagnostics_mut() {
                    set.reset(&text);
                    set.extend(diagnostics.iter().cloned().map(|mut diagnostic| {
                        diagnostic.range = encoding.range_to_editor(&text, diagnostic.range);
                        diagnostic
                    }));
                }
                cx.notify();
            });
        }
    }

    fn forget(&self, uri: &str, editor: &WeakEntity<EditorState>) {
        let mut documents = self.documents.borrow_mut();
        if let Some(editors) = documents.get_mut(uri) {
            editors.retain(|e| e != editor && e.upgrade().is_some());
            if editors.is_empty() {
                documents.remove(uri);
            }
        }
    }
}

/// 다른 파일로 가는 정의를 받은 mod 의 처리기: `{ path, line, character, end_line, end_character }`.
/// 줄과 줄 안 위치는 0부터이고, 줄 안 위치는 JS 문자열처럼 UTF-16 단위입니다.
///
/// 편집기 기록(entities.rs)이 들고, 문서는 약한 참조만 둡니다.
/// 처리기는 스크립트 함수를 품으므로 편집기를 놓을 때 같이 사라져야 합니다.
pub(crate) type ShowDocumentListener = Rc<dyn Fn(Value, &mut Window, &mut App)>;

/// 편집기 하나와 서버 사이: 문서 동기화와 공급자.
pub(crate) struct Document {
    server: Rc<Server>,
    uri: Uri,
    version: Cell<i32>,
    /// 서버에 마지막으로 보낸 글.
    sent: RefCell<Rope>,
    /// 바뀐 글을 잠시 모았다가 보내는 작업.
    flush: RefCell<Option<Task<()>>>,
    editor: WeakEntity<EditorState>,
    on_show_document: RefCell<Option<std::rc::Weak<dyn Fn(Value, &mut Window, &mut App)>>>,
}

impl Document {
    pub(crate) fn set_show_document_listener(&self, listener: &ShowDocumentListener) {
        *self.on_show_document.borrow_mut() = Some(Rc::downgrade(listener));
    }

    fn changed(self: &Rc<Self>, cx: &mut App) {
        let weak = Rc::downgrade(self);
        let wait = cx.background_executor().timer(Duration::from_millis(150));
        // 새 작업이 앞 작업을 바꿔 끼워, 입력이 멈춘 뒤 한 번만 보냅니다.
        *self.flush.borrow_mut() = Some(cx.spawn(async move |cx| {
            wait.await;
            cx.update(|cx| {
                let Some(document) = weak.upgrade() else { return };
                let Some(editor) = document.editor.upgrade() else { return };
                let text = editor.read(cx).text().clone();
                document.sync(&text, cx);
            });
        }));
    }

    /// 서버가 가진 글이 `text` 와 다르면 보냅니다. 요청 전에 불러 위치가 맞게 합니다.
    fn sync(&self, text: &Rope, cx: &mut App) {
        if *self.sent.borrow() == *text {
            return;
        }
        *self.sent.borrow_mut() = text.clone();
        let version = self.version.get() + 1;
        self.version.set(version);
        self.server.notify(
            "textDocument/didChange",
            json!({
                "textDocument": { "uri": self.uri.as_str(), "version": version },
                "contentChanges": [{ "text": text.to_string() }]
            }),
        );
        self.server.pull_after_change(self.uri.as_str(), cx);
    }

    fn at(&self, text: &Rope, offset: usize, cx: &mut App) -> Value {
        self.sync(text, cx);
        json!({
            "textDocument": { "uri": self.uri.as_str() },
            "position": self.server.encoding.get().position(text, offset)
        })
    }
}

impl Drop for Document {
    fn drop(&mut self) {
        self.server.notify("textDocument/didClose", json!({ "textDocument": { "uri": self.uri.as_str() } }));
        self.server.forget(self.uri.as_str(), &self.editor);
    }
}

async fn answer(answered: async_channel::Receiver<Result<Value, String>>) -> Result<Value> {
    answered
        .recv()
        .await
        .map_err(|_| anyhow!("the language server has stopped"))?
        .map_err(|error| anyhow!(error))
}

struct Provider(Rc<Document>);

impl DefinitionProvider for Provider {
    fn definitions(&self, text: &Rope, offset: usize, _: &mut Window, cx: &mut App) -> Task<Result<Vec<LocationLink>>> {
        let document = &self.0;
        let answered = document.server.request("textDocument/definition", document.at(text, offset, cx));
        let (text, encoding, uri) = (text.clone(), document.server.encoding.get(), document.uri.clone());
        cx.background_executor().spawn(async move {
            let found: Option<GotoDefinitionResponse> = serde_json::from_value(answer(answered).await?)?;
            let link = |l: lsp_types::Location| LocationLink {
                origin_selection_range: None,
                target_uri: l.uri,
                target_range: l.range,
                target_selection_range: l.range,
            };
            let links = match found {
                None => Vec::new(),
                Some(GotoDefinitionResponse::Scalar(l)) => vec![link(l)],
                Some(GotoDefinitionResponse::Array(ls)) => ls.into_iter().map(link).collect(),
                Some(GotoDefinitionResponse::Link(ls)) => ls,
            };
            // 같은 파일 안의 위치만 편집기의 셈으로 바꿉니다. 다른 파일은 mod 에 서버의 셈 그대로 넘깁니다.
            Ok(links
                .into_iter()
                .map(|mut l| {
                    if l.target_uri == uri {
                        l.target_range = encoding.range_to_editor(&text, l.target_range);
                        l.target_selection_range = encoding.range_to_editor(&text, l.target_selection_range);
                    }
                    l.origin_selection_range = l.origin_selection_range.map(|r| encoding.range_to_editor(&text, r));
                    l
                })
                .collect())
        })
    }
}

impl HoverProvider for Provider {
    fn hover(&self, text: &Rope, offset: usize, _: &mut Window, cx: &mut App) -> Task<Result<Option<Hover>>> {
        let document = &self.0;
        let answered = document.server.request("textDocument/hover", document.at(text, offset, cx));
        let (text, encoding) = (text.clone(), document.server.encoding.get());
        cx.background_executor().spawn(async move {
            let hover: Option<Hover> = serde_json::from_value(answer(answered).await?)?;
            Ok(hover.map(|mut hover| {
                hover.range = hover.range.map(|r| encoding.range_to_editor(&text, r));
                hover
            }))
        })
    }
}

/// `offset` 앞의 낱말이 시작하는 바이트 위치. 자동 완성이 바꿔 넣을 범위의 시작입니다.
fn word_start(text: &Rope, offset: usize) -> usize {
    let point = text.offset_to_point(offset.min(text.len()));
    let line = text.slice_line(point.row);
    let before = line.slice(..line.floor_char_boundary(point.column.min(line.len()))).to_string();
    let word = before
        .char_indices()
        .rev()
        .take_while(|(_, c)| c.is_alphanumeric() || *c == '_' || *c == '$')
        .last()
        .map_or(before.len(), |(i, _)| i);
    text.line_start_offset(point.row) + word
}

impl CompletionProvider for Provider {
    fn completions(
        &self,
        text: &Rope,
        offset: usize,
        trigger: CompletionContext,
        _: &mut Window,
        cx: &mut App,
    ) -> Task<Result<CompletionResponse>> {
        let document = &self.0;
        let mut params = document.at(text, offset, cx);
        params["context"] = serde_json::to_value(&trigger).unwrap_or(Value::Null);
        let answered = document.server.request("textDocument/completion", params);
        let (text, encoding) = (text.clone(), document.server.encoding.get());
        // 고친 범위가 없는 항목은 커서 앞 낱말을 바꾸게 합니다(편집기 바탕 코드는 insert_text 를 뒤에 덧붙입니다).
        let word = Range::new(
            Encoding::Utf32.position(&text, word_start(&text, offset)),
            Encoding::Utf32.position(&text, offset),
        );
        cx.background_executor().spawn(async move {
            let found: Option<CompletionResponse> = serde_json::from_value(answer(answered).await?)?;
            let items = match found {
                None => Vec::new(),
                Some(CompletionResponse::Array(items)) => items,
                Some(CompletionResponse::List(list)) => list.items,
            };
            Ok(CompletionResponse::Array(
                items
                    .into_iter()
                    .map(|mut item| {
                        item.text_edit = Some(match item.text_edit.take() {
                            Some(CompletionTextEdit::Edit(mut edit)) => {
                                edit.range = encoding.range_to_editor(&text, edit.range);
                                CompletionTextEdit::Edit(edit)
                            }
                            Some(CompletionTextEdit::InsertAndReplace(mut edit)) => {
                                edit.insert = encoding.range_to_editor(&text, edit.insert);
                                edit.replace = encoding.range_to_editor(&text, edit.replace);
                                CompletionTextEdit::InsertAndReplace(edit)
                            }
                            None => CompletionTextEdit::Edit(TextEdit::new(
                                word,
                                item.insert_text.take().unwrap_or_else(|| item.label.clone()),
                            )),
                        });
                        item
                    })
                    .collect(),
            ))
        })
    }

    fn is_completion_trigger(&self, _: usize, new_text: &str, _: &mut App) -> bool {
        new_text.chars().last().is_some_and(|c| c.is_alphanumeric() || c == '_')
            || self.0.server.triggers.borrow().iter().any(|t| new_text.ends_with(t.as_str()))
    }
}

/// `path` 의 언어 서버를 편집기에 붙입니다. 서버가 없거나 뜨지 않으면 None 입니다.
///
/// 돌려준 [`Document`] 와 구독은 편집기 기록(entities.rs)이 들고 있다가 같이 버립니다.
pub(crate) fn attach(editor: &Entity<EditorState>, path: &str, cx: &mut App) -> Option<(Rc<Document>, Subscription)> {
    // 링크를 푼 실제 경로로 엽니다. 실제 경로로 답하는 서버가 있습니다(jdtls 는 /tmp 를 /private/tmp 로 답합니다).
    let real = std::fs::canonicalize(path).unwrap_or_else(|_| PathBuf::from(path));
    let path = real.as_path();
    let command = RESOLVER.get().and_then(|resolve| resolve(path))?;
    let uri = path_to_uri(path)?;
    let server = server_for(&command, &project_root(path), cx)?;
    let text = editor.read(cx).text().clone();
    let document = Rc::new(Document {
        server: server.clone(),
        uri: uri.clone(),
        version: Cell::new(0),
        sent: RefCell::new(text.clone()),
        flush: RefCell::default(),
        editor: editor.downgrade(),
        on_show_document: RefCell::default(),
    });
    server.documents.borrow_mut().entry(uri.as_str().to_owned()).or_default().push(editor.downgrade());
    server.notify(
        "textDocument/didOpen",
        json!({ "textDocument": {
            "uri": uri.as_str(), "languageId": command.language_id, "version": 0, "text": text.to_string()
        } }),
    );
    // 아직 시작 중이면 시작을 마칠 때 묻습니다(initialized).
    if matches!(*server.phase.borrow(), Phase::Ready) {
        server.pull(uri.as_str(), cx);
    }

    let provider = Rc::new(Provider(document.clone()));
    let shown = Rc::downgrade(&document);
    editor.update(cx, |state, _| {
        let lsp = state.lsp_mut();
        lsp.definition_provider = Some(provider.clone());
        lsp.hover_provider = Some(provider.clone());
        lsp.completion_provider = Some(provider);
        lsp.show_document = Some(Rc::new(move |params: &ShowDocumentParams, window: &mut Window, cx: &mut App| {
            let Some(document) = shown.upgrade() else { return false };
            // 같은 파일과 웹 주소는 편집기 바탕 코드가 처리합니다(그 자리로 이동 · 브라우저).
            if params.uri == document.uri || params.external == Some(true) {
                return false;
            }
            // 다른 파일은 mod 가 엽니다. 처리기가 없으면 아무것도 하지 않습니다(이 파일 안에서 엉뚱한 자리로 가지 않게).
            let Some(path) = uri_to_path(&params.uri) else { return true };
            let listener = document.on_show_document.borrow().as_ref().and_then(std::rc::Weak::upgrade);
            if let Some(listener) = listener {
                let at = params.selection.unwrap_or_default();
                let payload = json!({
                    "path": path,
                    "line": at.start.line, "character": at.start.character,
                    "end_line": at.end.line, "end_character": at.end.character
                });
                // 편집기를 빌린 채로 불리므로, mod 가 이 편집기를 읽을 수 있게 그 뒤로 미룹니다.
                window.defer(cx, move |window, cx| listener(payload, window, cx));
            }
            true
        }));
    });
    // 입력과 mod 의 `set_value`(파일을 다시 읽음)를 모두 잡도록, 바뀜 이벤트 대신 글 번호를 봅니다.
    // `set_value` 는 바뀜 이벤트를 내지 않습니다.
    let changed: Weak<Document> = Rc::downgrade(&document);
    let seen = Cell::new(editor.read(cx).document_revision());
    let subscription = cx.observe(editor, move |editor, cx| {
        let revision = editor.read(cx).document_revision();
        if revision != seen.replace(revision)
            && let Some(document) = changed.upgrade()
        {
            document.changed(cx);
        }
    });
    Some((document, subscription))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn positions_convert_between_utf16_and_characters() {
        // 한글은 UTF-16 한 칸, 이모지는 두 칸입니다.
        let text = Rope::from("가나 x\n😀ab\n");
        let emoji_b = text.line_start_offset(1) + "😀a".len();
        assert_eq!(Encoding::Utf16.position(&text, emoji_b), Position::new(1, 3));
        assert_eq!(Encoding::Utf32.position(&text, emoji_b), Position::new(1, 2));
        assert_eq!(Encoding::Utf8.position(&text, emoji_b), Position::new(1, 5));
        assert_eq!(Encoding::Utf16.to_editor(&text, Position::new(1, 3)), Position::new(1, 2));
        assert_eq!(Encoding::Utf16.to_editor(&text, Position::new(0, 3)), Position::new(0, 3));
        assert_eq!(Encoding::Utf8.to_editor(&text, Position::new(1, 5)), Position::new(1, 2));
        // 줄 끝을 넘는 위치는 줄 끝으로, 없는 줄은 그대로 둡니다.
        assert_eq!(Encoding::Utf16.to_editor(&text, Position::new(0, 99)), Position::new(0, 4));
        assert_eq!(Encoding::Utf16.to_editor(&text, Position::new(9, 1)), Position::new(9, 1));
    }

    #[test]
    fn paths_round_trip_through_file_uris() {
        let path = Path::new("/Users/me/코드 폴더/a#b.py");
        let uri = path_to_uri(path).expect("uri");
        assert_eq!(
            uri.as_str(),
            "file:///Users/me/%EC%BD%94%EB%93%9C%20%ED%8F%B4%EB%8D%94/a%23b.py"
        );
        assert_eq!(uri_to_path(&uri).as_deref(), Some(path));
        assert_eq!(path_to_uri(Path::new("relative.py")), None);
        assert_eq!(uri_to_path(&"https://example.com/x".parse().unwrap()), None);
    }

    #[test]
    fn messages_are_framed_and_read_back() {
        let one = json!({ "jsonrpc": "2.0", "id": 1, "result": { "한": "글" } });
        let two = json!({ "jsonrpc": "2.0", "method": "x" });
        let mut bytes = frame(&one);
        // 서버가 머리에 Content-Type 을 더하거나 대소문자를 달리 써도 읽습니다.
        bytes.extend_from_slice(b"content-length: 3\r\nContent-Type: x\r\n\r\n{]}");
        bytes.extend_from_slice(&frame(&two));
        let mut reader = &bytes[..];
        smol::block_on(async {
            assert_eq!(read_message(&mut reader).await, Some(one));
            // 깨진 본문은 건너뛰고 다음 것을 읽습니다.
            assert_eq!(read_message(&mut reader).await, Some(two));
            assert_eq!(read_message(&mut reader).await, None);
        });
    }

    #[test]
    fn configuration_follows_dotted_sections() {
        let settings = json!({ "basedpyright": { "analysis": { "typeCheckingMode": "standard" } } });
        assert_eq!(
            configuration(Some(&settings), Some("basedpyright.analysis")),
            json!({ "typeCheckingMode": "standard" })
        );
        assert_eq!(configuration(Some(&settings), Some("python")), json!({}));
        assert_eq!(configuration(Some(&settings), None), settings);
        assert_eq!(configuration(None, Some("x")), json!({}));
    }

    #[test]
    fn completion_words_start_after_punctuation() {
        let text = Rope::from("  foo.ba_r9\n");
        let end = text.len() - 1;
        assert_eq!(word_start(&text, end), "  foo.".len());
        assert_eq!(word_start(&text, 2), 2);
    }

    #[test]
    fn the_project_root_is_the_nearest_git_checkout() {
        let dir = std::env::temp_dir().join(format!("herdr-lsp-root-{}", std::process::id()));
        let nested = dir.join("a/b");
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::create_dir_all(dir.join("a/.git")).unwrap();
        assert_eq!(project_root(&nested.join("x.py")), dir.join("a"));
        let _ = std::fs::remove_dir_all(dir.join("a/.git"));
        assert_eq!(project_root(&nested.join("x.py")), nested);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 가짜 언어 서버: 열거나 바뀐 글마다 오류 둘(일부러 위치 역순)을 보내고, 정의 · 자동 완성에 답합니다.
    /// 첫 오류의 글은 받은 설정(`fake.mode`)과 판 번호이고, 위치는 UTF-16 으로 둘째 줄의 `x` 입니다.
    /// `initializationOptions.pull` 이면 오류를 보내지 않고, 물을 때(`textDocument/diagnostic`) 답합니다.
    const FAKE_SERVER: &str = r#"
import json, sys
inp, out = sys.stdin.buffer, sys.stdout.buffer
def send(m):
    b = json.dumps(m).encode()
    out.write(b"Content-Length: %d\r\n\r\n" % len(b) + b); out.flush()
def read():
    n = None
    while True:
        line = inp.readline()
        if not line: sys.exit(0)
        line = line.strip()
        if not line: break
        k, _, v = line.partition(b":")
        if k.lower() == b"content-length": n = int(v)
    return json.loads(inp.read(n))
x = {"start": {"line": 1, "character": 7}, "end": {"line": 1, "character": 8}}
config, pull, versions = None, False, {}
def report(uri):
    v = versions[uri]
    return [{"range": x, "message": "%s v%d" % (config, v) if v else "v0", "severity": 1},
            {"range": {"start": {"line": 0, "character": 0}, "end": {"line": 0, "character": 3}}, "message": "first", "severity": 2}]
while True:
    m = read()
    method = m.get("method")
    if method == "initialize":
        pull = (m["params"].get("initializationOptions") or {}).get("pull", False)
        capabilities = {"positionEncoding": "utf-16"}
        if pull: capabilities["diagnosticProvider"] = {"interFileDependencies": False, "workspaceDiagnostics": False}
        send({"jsonrpc": "2.0", "id": m["id"], "result": {"capabilities": capabilities}})
    elif method == "initialized":
        send({"jsonrpc": "2.0", "id": "c1", "method": "workspace/configuration", "params": {"items": [{"section": "fake.mode"}]}})
    elif method is None and m.get("id") == "c1":
        config = m["result"][0]
    elif method in ("textDocument/didOpen", "textDocument/didChange"):
        doc = m["params"]["textDocument"]
        versions[doc["uri"]] = doc["version"]
        if not pull:
            send({"jsonrpc": "2.0", "method": "textDocument/publishDiagnostics", "params": {"uri": doc["uri"], "diagnostics": report(doc["uri"])}})
    elif method == "textDocument/diagnostic":
        send({"jsonrpc": "2.0", "id": m["id"], "result": {"kind": "full", "items": report(m["params"]["textDocument"]["uri"])}})
    elif method == "textDocument/definition":
        send({"jsonrpc": "2.0", "id": m["id"], "result": [{"uri": m["params"]["textDocument"]["uri"], "range": x}]})
    elif method == "textDocument/completion":
        send({"jsonrpc": "2.0", "id": m["id"], "result": {"isIncomplete": False, "items": [{"label": "three"}]}})
    elif "id" in m:
        send({"jsonrpc": "2.0", "id": m["id"], "result": None})
"#;

    /// 시험마다 고르는 서버. 고르기는 한 번만 정해지므로 가짜 서버와 실제 서버를 한 함수에 둡니다.
    /// 앱의 `src/lsp_servers.rs` 와 같은 서버를 같은 방식으로 고릅니다(시험용 사본).
    fn test_servers(path: &Path) -> Option<ServerCommand> {
        let command = |words: &[&str], id: &str| ServerCommand {
            program: words[0].into(),
            args: words[1..].iter().map(|w| (*w).into()).collect(),
            language_id: id.into(),
            init_options: None,
            settings: None,
        };
        let name = path.file_name()?.to_str()?;
        if name == "Dockerfile" {
            return Some(command(&["docker-langserver", "--stdio"], "dockerfile"));
        }
        if path.parent()?.file_name().is_some_and(|n| n == "templates") {
            return Some(command(&["helm_ls", "serve"], "helm"));
        }
        Some(match path.extension()?.to_str()? {
            fake @ ("herdrfake" | "herdrpull") => ServerCommand {
                init_options: Some(json!({ "pull": fake == "herdrpull" })),
                settings: Some(json!({ "fake": { "mode": "standard" } })),
                ..command(&["python3", "-c", FAKE_SERVER], "fake")
            },
            "py" => command(&["basedpyright-langserver", "--stdio"], "python"),
            "tf" => command(&["terraform-ls", "serve"], "terraform"),
            "yaml" | "yml" => ServerCommand {
                settings: Some(json!({ "yaml": {
                    "validate": true,
                    "schemaStore": { "enable": true, "url": "https://www.schemastore.org/api/json/catalog.json" },
                    "schemas": { "https://gitlab.com/gitlab-org/gitlab/-/raw/master/app/assets/javascripts/editor/schema/ci.json":
                        [".gitlab-ci.yml", "*.gitlab-ci.yml", "**/.gitlab-ci.yml", "**/*.gitlab-ci.yml"] },
                    "customTags": ["!reference sequence"]
                } })),
                ..command(&["yaml-language-server", "--stdio"], "yaml")
            },
            "ts" => command(&["tsc", "--lsp", "--stdio"], "typescript"),
            "sh" => command(&["bash-language-server", "start"], "shellscript"),
            "json" => command(&["vscode-json-language-server", "--stdio"], "json"),
            "java" => {
                let data = std::env::temp_dir().join(format!("herdr-lsp-jdtls-{}", std::process::id()));
                command(&["jdtls", "-data", data.to_str()?], "java")
            }
            "lua" => command(&["lua-language-server"], "lua"),
            "toml" => command(&["taplo", "lsp", "stdio"], "toml"),
            "rs" => command(&["rust-analyzer"], "rust"),
            "c" => command(&["clangd"], "c"),
            "swift" => command(&["sourcekit-lsp"], "swift"),
            "css" => command(&["vscode-css-language-server", "--stdio"], "css"),
            "html" => command(&["vscode-html-language-server", "--stdio"], "html"),
            _ => return None,
        })
    }

    struct Empty;

    impl gpui::Render for Empty {
        fn render(&mut self, _: &mut Window, _: &mut gpui::Context<Self>) -> impl gpui::IntoElement {
            gpui::div()
        }
    }

    /// 서버는 실제 프로세스라, 시험 실행기를 돌리며 실제 시간으로 기다립니다(20ms × `tries`).
    fn wait_for(cx: &mut gpui::VisualTestContext, what: &str, done: impl FnMut(&mut gpui::VisualTestContext) -> bool) {
        assert!(wait_up_to(cx, 500, done), "the language server did not {what} in 10 seconds");
    }

    fn wait_up_to(
        cx: &mut gpui::VisualTestContext,
        tries: usize,
        mut done: impl FnMut(&mut gpui::VisualTestContext) -> bool,
    ) -> bool {
        for _ in 0..tries {
            cx.run_until_parked();
            if done(cx) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        false
    }

    fn finished<T: 'static>(cx: &mut gpui::VisualTestContext, task: Task<Result<T>>) -> T {
        let slot = Rc::new(RefCell::new(None));
        let fill = slot.clone();
        cx.update(|_, cx| cx.spawn(async move |_| *fill.borrow_mut() = Some(task.await)).detach());
        wait_for(cx, "answer", |_| slot.borrow().is_some());
        slot.borrow_mut().take().unwrap().expect("the request failed")
    }

    #[gpui::test]
    fn a_language_server_marks_errors_and_answers_requests(cx: &mut gpui::TestAppContext) {
        talk_to_the_fake_server(cx, "herdrfake");
    }

    /// TypeScript 7 처럼 오류를 물어야 주는 서버도 같은 결과입니다.
    #[gpui::test]
    fn errors_are_asked_for_when_the_server_waits_to_be_asked(cx: &mut gpui::TestAppContext) {
        talk_to_the_fake_server(cx, "herdrpull");
    }

    fn talk_to_the_fake_server(cx: &mut gpui::TestAppContext, extension: &str) {
        cx.executor().allow_parking();
        set_server_resolver(test_servers);
        let dir = std::env::temp_dir().join(format!("herdr-lsp-{extension}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("a.{extension}"));
        let window = cx.add_window(|_, _| Empty);
        let mut cx = gpui::VisualTestContext::from_window(*window, cx);
        let editor = cx.update(|window, cx| gpui::AppContext::new(cx, |cx| EditorState::new(window, cx)));
        cx.update(|window, cx| editor.update(cx, |state, cx| state.set_value("one\ntwo 가😀x\n", window, cx)));
        let (document, _sync) = cx
            .update(|_, cx| attach(&editor, path.to_str().unwrap(), cx))
            .expect("the fake server serves .herdrfake");
        let shown = |cx: &mut gpui::VisualTestContext| {
            cx.update(|_, cx| {
                let state = editor.read(cx);
                state.diagnostics().map_or_else(Vec::new, |set| {
                    set.iter().map(|e| (e.range.clone(), e.diagnostic.message.to_string())).collect::<Vec<_>>()
                })
            })
        };

        // 열자마자 받은 오류가 위치 순으로, 서버의 UTF-16 위치가 편집기의 바이트 범위로 바뀌어 들어갑니다.
        wait_for(&mut cx, "mark errors", |cx| !shown(cx).is_empty());
        let x = "one\ntwo 가😀".len();
        assert_eq!(shown(&mut cx), vec![(0..3, "first".to_owned()), (x..x + 1, "v0".to_owned())]);

        // mod 가 파일을 다시 읽어 넣은 글(`set_value`, 바뀜 이벤트 없음)도 잠시 뒤 서버로 갑니다.
        // 서버가 물은 설정(`workspace/configuration`)의 답이 오류 글에 실려 옵니다.
        cx.update(|window, cx| editor.update(cx, |state, cx| state.set_value("one\ntwo 가😀x\nthree\n", window, cx)));
        cx.run_until_parked();
        cx.executor().advance_clock(Duration::from_millis(200));
        wait_for(&mut cx, "see the new text", |cx| shown(cx).iter().any(|(_, m)| m == "standard v1"));

        // 같은 파일의 정의는 편집기의 셈(글자 수)으로 바뀝니다: UTF-16 7 은 `x` 앞의 글자 6개입니다.
        let text = cx.update(|_, cx| editor.read(cx).text().clone());
        let provider = Provider(document.clone());
        let asked = cx.update(|window, cx| provider.definitions(&text, 1, window, cx));
        let links = finished(&mut cx, asked);
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].target_selection_range, Range::new(Position::new(1, 6), Position::new(1, 7)));

        // 고칠 범위가 없는 자동 완성 항목은 커서 앞 낱말을 바꿉니다(커서는 `thr|ee`).
        let trigger = CompletionContext { trigger_kind: lsp_types::CompletionTriggerKind::INVOKED, trigger_character: None };
        let at = text.len() - 3;
        let asked = cx.update(|window, cx| provider.completions(&text, at, trigger, window, cx));
        let items = finished(&mut cx, asked);
        let CompletionResponse::Array(items) = items else { panic!("completions come back as a list") };
        let Some(CompletionTextEdit::Edit(edit)) = &items[0].text_edit else { panic!("no text edit") };
        assert_eq!((edit.new_text.as_str(), edit.range), ("three", Range::new(Position::new(2, 0), Position::new(2, 3))));

        drop((provider, document, editor));
        SERVERS.with(|servers| servers.borrow_mut().clear());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// mod 가 `path` 로 만든 편집기에서 정의가 다른 파일을 가리키면, 스크립트 처리기가 그 경로와 위치를 받습니다.
    #[gpui::test]
    fn a_script_hears_about_definitions_in_other_files(cx: &mut gpui::TestAppContext) {
        cx.executor().allow_parking();
        set_server_resolver(test_servers);
        cx.update(|cx| crate::init(cx));
        let runtime = crate::ShellRuntime::new_isolated().expect("runtime");
        cx.update(|cx| runtime.set_global(cx));
        let dir = std::env::temp_dir().join(format!("herdr-lsp-show-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (here, there) = (dir.join("a.herdrfake"), dir.join("b.herdrfake"));
        let source = format!(
            r#"
import {{ View }} from "gpui-kit";
import {{ Editor, EditorState }} from "gpui-base";
export default class Code extends View {{
  init() {{
    this.code = EditorState.new({{ value: "one", path: {here:?} }});
    this.code.on("show_document", (e, cx) => {{
      this.code.set_value(`${{e.path}}:${{e.line}}:${{e.character}}-${{e.end_line}}:${{e.end_character}}`);
      cx.notify();
    }});
  }}
  render(cx) {{ return Editor.new(this.code).h(100); }}
}}
"#
        );
        let view_type = runtime.load_source("show-document", &source).expect("load");
        let for_view = runtime.clone();
        let (_root, context) = cx.add_window_view(move |window, cx| {
            let object = for_view.instantiate(&view_type, window, cx).expect("instantiate");
            let view = gpui::AppContext::new(cx, |_| crate::ScriptView::new(for_view, object));
            crate::root::ShellRoot::new(view.into(), window, cx)
        });
        context.update(|window, cx| window.draw(cx).clear(cx));
        let editor = runtime.entities().first_editor().expect("editor");
        let handler = context
            .update(|_, cx| editor.update(cx, |state, _| state.lsp_mut().show_document.clone()))
            .expect("the editor made with a path has a language server");
        let params = ShowDocumentParams {
            uri: path_to_uri(&there).unwrap(),
            external: Some(false),
            take_focus: Some(true),
            selection: Some(Range::new(Position::new(3, 4), Position::new(3, 9))),
        };
        assert!(context.update(|window, cx| handler(&params, window, cx)), "another file is the mod's to open");
        context.run_until_parked();
        let value = context.update(|_, cx| editor.read(cx).value().to_string());
        assert_eq!(value, format!("{}:3:4-3:9", there.display()));
        drop(editor);
        SERVERS.with(|servers| servers.borrow_mut().clear());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 이 맥에 설치한 실제 서버 6개가 틀린 파일에 오류를 표시하고, Python 은 다른 파일의 정의를 찾는지 봅니다.
    /// 서버가 있어야 하므로 평소에는 건너뜁니다.
    /// 돌리기: `cargo test --locked -p herdr-shell --lib lsp::tests::real_language_servers -- --ignored --nocapture`
    #[gpui::test]
    #[ignore]
    fn real_language_servers(cx: &mut gpui::TestAppContext) {
        cx.executor().allow_parking();
        set_server_resolver(test_servers);
        let dir = std::env::temp_dir().join(format!("herdr-lsp-real-{}", std::process::id()));
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        // (파일, 틀린 글, 오류를 기다리는 시간(초)). 0 초는 서버가 뜨는지만 봅니다(HTML 서버는 오류 검사가 없습니다).
        let samples: &[(&str, &str, usize)] = &[
            ("a.py", "from b import helper\nhelper(1)\nundefined_name\n", 60),
            ("main.tf", "resource \"x\" \"y\" {\n  a = \n}\n", 60),
            ("x.yaml", "a: [1, 2\n", 60),
            ("x.ts", "const n: number = \"s\";\n", 60),
            ("x.sh", "#!/bin/bash\necho $1\n", 60),
            ("x.json", "{\"a\": 1,,}\n", 60),
            ("Dockerfile", "FROM alpine\nRUNN echo hi\n", 60),
            ("chart/templates/deploy.yaml", "metadata:\n  name: {{ .Values.name\n", 60),
            // 스키마를 schemastore.org · gitlab.com 에서 받아 옵니다.
            (".gitlab-ci.yml", "build:\n  scrpit: make\n", 60),
            ("compose.yaml", "services:\n  web:\n    imagee: nginx\n", 60),
            ("Main.java", "public class Main { void f() { int x = \"s\"; } }\n", 180),
            ("x.lua", "local x = \nfoo(\n", 60),
            ("x.toml", "a = \n", 60),
            ("src/main.rs", "fn main() { let x: i32 = \"s\"; }\n", 120),
            ("x.c", "int main(void) { return missing; }\n", 60),
            ("x.swift", "let x: Int = \"s\"\n", 60),
            ("x.css", "a { colr: red; }\n", 60),
            ("x.html", "<p>hi</p>\n", 0),
        ];
        std::fs::write(dir.join("b.py"), "def helper(x: int) -> int:\n    return x\n").unwrap();
        std::fs::create_dir_all(dir.join("chart/templates")).unwrap();
        std::fs::write(dir.join("chart/Chart.yaml"), "apiVersion: v2\nname: x\nversion: 0.1.0\n").unwrap();
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("Cargo.toml"), "[package]\nname = \"x\"\nversion = \"0.1.0\"\nedition = \"2021\"\n").unwrap();
        let installed = |program: &str| {
            std::env::var_os("PATH").is_some_and(|paths| std::env::split_paths(&paths).any(|dir| dir.join(program).is_file()))
        };
        let mut skipped = Vec::new();
        let window = cx.add_window(|_, _| Empty);
        let mut cx = gpui::VisualTestContext::from_window(*window, cx);
        let mut missing = Vec::new();
        let mut kept = Vec::new();
        for &(name, text, seconds) in samples {
            let path = dir.join(name);
            let program = test_servers(&path).map(|c| c.program).unwrap_or_default();
            if !installed(&program) {
                skipped.push(format!("{name}: {program} is not installed"));
                continue;
            }
            std::fs::write(&path, text).unwrap();
            let editor = cx.update(|window, cx| gpui::AppContext::new(cx, |cx| EditorState::new(window, cx)));
            cx.update(|window, cx| editor.update(cx, |state, cx| state.set_value(text, window, cx)));
            let Some((document, sync)) = cx.update(|_, cx| attach(&editor, path.to_str().unwrap(), cx)) else {
                missing.push(format!("{name}: the server did not start"));
                continue;
            };
            let found = |cx: &mut gpui::VisualTestContext| {
                cx.update(|_, cx| {
                    editor.read(cx).diagnostics().map_or_else(Vec::new, |set| {
                        set.iter().map(|e| e.diagnostic.message.to_string()).collect::<Vec<_>>()
                    })
                })
            };
            if seconds == 0 {
                println!("{name}: started");
            } else if wait_up_to(&mut cx, seconds * 50, |cx| !found(cx).is_empty()) {
                println!("{name}: {:?}", found(&mut cx));
            } else {
                missing.push(format!("{name}: no diagnostics in {seconds} seconds"));
            }
            if name == "a.py" {
                let text = cx.update(|_, cx| editor.read(cx).text().clone());
                let asked = cx.update(|window, cx| Provider(document.clone()).definitions(&text, "from b import helper\nhel".len(), window, cx));
                let links = finished(&mut cx, asked);
                let target = links.first().and_then(|l| uri_to_path(&l.target_uri));
                println!("a.py: helper is defined in {target:?}");
                // 문서를 실제 경로로 열므로 정의도 실제 경로로 옵니다(맥의 임시 폴더는 /var → /private/var 링크).
                if target != std::fs::canonicalize(dir.join("b.py")).ok() {
                    missing.push(format!("a.py: definition went to {target:?}"));
                }
            }
            kept.push((editor, document, sync));
        }
        drop(kept);
        SERVERS.with(|servers| servers.borrow_mut().clear());
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(std::env::temp_dir().join(format!("herdr-lsp-jdtls-{}", std::process::id())));
        println!("skipped: {skipped:#?}");
        assert!(missing.is_empty(), "{missing:#?}");
    }
}

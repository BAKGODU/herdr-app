//! HERDR 한국어 판: 폰에서 보기(같은 네트워크).
//!
//! 앱이 LAN 에 작은 웹 · WebSocket 서버를 열어, 폰 브라우저가 QR 로 짝을 맺고 에이전트를 보고 시킵니다. 폰에 앱 · 키를 따로 둘 필요가 없습니다.
//! - 기본은 꺼짐입니다. 켜면 `0.0.0.0:<포트>`(기본 6790, 쓰이면 다음 번호)에 열고, 사설 · 연결 로컬 · 루프백 주소에서 온 연결만 받습니다.
//! - QR 은 `http://<IP>:<포트>/#p=<base64url JSON>` 입니다. `#` 뒤(서버 공개키 · 일회용 토큰)는 서버로 가지 않고 폰 브라우저에만 남습니다.
//! - 암호는 NaCl box(X25519 + XSalsa20-Poly1305)입니다. 폰은 QR 의 서버 공개키를 고정하고 자기 키쌍을 만들어, 인증 뒤 모든 메시지를 상자에 담습니다.
//!   같은 와이파이의 다른 사람이 엿보거나 끼어들어도 읽거나 보낼 수 없습니다. 폰 화면은 tweetnacl(src/phone/nacl-fast.min.js)로 같은 상자를 엽니다.
//! - 짝 맺기: 첫 상자에 서버가 보낸 도전 값과 일회용 토큰(5분 · 한 번만)을 넣으면 그 폰의 공개키를 등록합니다. 그 뒤로는 공개키로만 알아봅니다.
//! - 일은 herdr-core 의 hc 로 합니다: 목록(ls) · 화면(read) · 보내기(send) · 키(keys) · 멈추기(interrupt).
//!   승인은 대화 중계에 `hc send --force` 로 `/허용` · `/거부` 를 보냅니다(src/chat_host.rs 의 approval_command).
//! - 저장: `<앱 폴더>/data/phone.json`(서버 비밀 키 · 포트 · 켜짐 · 짝 맺은 기기). 유닉스에서는 0600 입니다.
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine as _;
use crypto_box::aead::{Aead, AeadCore, OsRng};
use crypto_box::{PublicKey, SalsaBox, SecretKey};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// 처음 여는 포트입니다. 쓰이고 있으면 다음 번호를 9개까지 봅니다.
const DEFAULT_PORT: u16 = 6790;
/// 일회용 짝 맺기 토큰이 살아 있는 시간입니다.
const PAIR_MS: u64 = 5 * 60_000;
/// 인증 전 연결을 동시에 이만큼만 받습니다(같은 네트워크의 다른 기기가 연결을 쌓아 두지 못하게).
const MAX_UNAUTHENTICATED: usize = 16;
/// 동시에 다루는 연결(스레드) 수의 상한입니다. 넘으면 새 연결은 바로 닫습니다.
const MAX_CONNECTIONS: usize = 64;
/// 연결 뒤 이 안에 인증하지 않으면 끊습니다.
const AUTH_WITHIN: Duration = Duration::from_secs(10);
/// 한 연결이 1초에 보낼 수 있는 요청 수입니다.
const OPS_PER_SECOND: u32 = 20;
/// 폰에 보내는 화면 글의 줄 수입니다. 대화 기록 파일이 없는 대화 탭 중계는 그 화면 글을 채팅 모양으로 그리므로 더 길게 보냅니다.
const SCREEN_LINES: &str = "300";
const RELAY_LINES: &str = "2000";
/// 이만큼마다 핑을 보내고, 그 세 배 동안 아무것도 오지 않으면 끊긴 폰으로 보고 닫습니다(와이파이가 끊기면 TCP 가 알리지 않음).
const PING_EVERY: Duration = Duration::from_secs(15);
/// 폰이 보내는 메시지 한 개의 최대 크기입니다(글 2만 자 · 첨부 조각 64KB + 암호 머리).
const MAX_MESSAGE: usize = 256 * 1024;
/// 대화를 처음 열 때 보내는 대화 기록의 끝 바이트 수입니다.
const FIRST_EVENTS: u64 = 512 * 1024;
/// 첨부 한 개의 최대 크기와, 한 연결에서 동시에 받는 첨부 수입니다.
const MAX_UPLOAD: u64 = 25 * 1024 * 1024;
const MAX_UPLOADS: usize = 4;

/// 폰 화면(한글)과 그 화면이 쓰는 암호 라이브러리입니다. 외부 스크립트(CDN)는 쓰지 않습니다.
const PAGE: &str = include_str!("phone/page.html");
const NACL: &str = include_str!("phone/nacl-fast.min.js");
/// 홈 화면에 더할 때 쓰는 아이콘입니다(160px, 시작 화면의 Herdr 아이콘).
const ICON: &[u8] = include_bytes!("../defaults/frame/welcome/herdr.png");

type Hc = Arc<dyn Fn(&[&str]) -> Result<String, String> + Send + Sync>;
/// 앱에 탭을 여는 명령(tab.new 의 JSON 인자)입니다. 앱은 `herdr-app do tab.new`, 시험은 기록만 합니다.
type OpenTab = Arc<dyn Fn(&str) -> Result<(), String> + Send + Sync>;

fn default_open_tab() -> OpenTab {
    Arc::new(|args: &str| {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let out = std::process::Command::new(exe).args(["do", "tab.new", args]).stdin(std::process::Stdio::null()).output().map_err(|e| e.to_string())?;
        if out.status.success() {
            Ok(())
        } else {
            let text = String::from_utf8_lossy(if out.stderr.is_empty() { &out.stdout } else { &out.stderr }).trim().to_owned();
            Err(if text.is_empty() { format!("exit {}", out.status) } else { text })
        }
    })
}

/// 대화 탭 중계 이름 → 대화 정보를 읽습니다. 앱은 chat_titles, 시험은 고정 값입니다.
type Titles = Arc<dyn Fn() -> HashMap<String, Chat> + Send + Sync>;

/// 대화 탭 중계 하나입니다: 에이전트 종류 · 탭 제목 · 중계가 남기는 대화 기록 파일(src/chat_host.rs 의 record).
#[derive(Clone)]
struct Chat {
    kind: String,
    title: String,
    events: Option<PathBuf>,
    /// 대화 탭의 창 id(shared.json 의 chat.relays 키)와 에이전트 세션 id 입니다.
    pane: String,
    session: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Device {
    /// 폰 공개키(base64)입니다. 기기를 알아보는 값입니다.
    pub key: String,
    pub name: String,
    pub paired: u64,
    pub seen: u64,
}

#[derive(Serialize, Deserialize, Default)]
struct Saved {
    secret: String,
    port: u16,
    enabled: bool,
    devices: Vec<Device>,
}

/// 앱 안의 폰 서버 하나입니다. 상태는 PHONE 에 두고, 연결 스레드는 Shared 를 나눠 씁니다.
struct Shared {
    secret: SecretKey,
    devices: Mutex<Vec<Device>>,
    pairing: Mutex<Option<(String, u64)>>,
    unauthenticated: AtomicUsize,
    connections: AtomicUsize,
    /// 지금 붙어 있는 폰(공개키 → 연결 수)입니다. 설정 › 폰이 "연결됨" 으로 보입니다.
    live: Mutex<HashMap<String, usize>>,
    stop: AtomicBool,
    hc: Hc,
    titles: Titles,
    open_tab: OpenTab,
    path: Option<PathBuf>,
    /// 폰이 올린 첨부를 hc put 으로 넘기기 전에 잠깐 두는 폴더입니다.
    uploads: PathBuf,
    /// 앱의 공유 값 파일(shared.json)과, 폰이 바꾼 대화 탭 설정을 대화 탭에 넘기는 파일(data/phone/remote.json)입니다.
    shared_file: PathBuf,
    remote_file: PathBuf,
    /// 하위 터미널의 실행 모델(hc get 의 실행 인자에서 읽음)입니다. 실행 인자는 바뀌지 않아 한 번만 읽습니다.
    models: Mutex<HashMap<String, Option<String>>>,
}

struct Running {
    port: u16,
    shared: Arc<Shared>,
}

struct Phone {
    saved: Saved,
    running: Option<Running>,
    error: Option<String>,
    path: PathBuf,
}

static PHONE: Mutex<Option<Phone>> = Mutex::new(None);

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

fn random_bytes<const N: usize>() -> [u8; N] {
    use crypto_box::aead::rand_core::RngCore;
    let mut out = [0u8; N];
    OsRng.fill_bytes(&mut out);
    out
}

fn default_hc() -> Hc {
    Arc::new(|args: &[&str]| {
        let args: Vec<String> = args.iter().map(|a| (*a).to_owned()).collect();
        match crate::mods::run_blocking("hc", &args, None, Duration::from_secs(10)) {
            Ok((0, out, _)) => Ok(out),
            Ok((_, out, err)) => {
                let text = if err.trim().is_empty() { out } else { err };
                // hc 는 오류를 {"error":{"message":…}} 로 낼 때가 있어, 폰에는 그 글만 보입니다.
                let message = serde_json::from_str::<Value>(text.trim()).ok().and_then(|v| v["error"]["message"].as_str().map(str::to_owned));
                Err(message.unwrap_or_else(|| text.trim().to_owned()))
            }
            Err(e) => Err(e),
        }
    })
}

fn load(path: &PathBuf) -> Saved {
    let mut saved: Saved = std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    // 저장은 PHONE 잠금 안에서 임시 파일 → 이름 바꾸기로만 하므로 반쯤 쓴 파일은 없습니다. 읽지 못한 파일(지워짐 · 손으로 고침)은 새 키로 시작합니다.
    if b64().decode(&saved.secret).map(|k| k.len()) != Ok(32) {
        saved.secret = b64().encode(random_bytes::<32>());
    }
    if saved.port == 0 {
        saved.port = DEFAULT_PORT;
    }
    saved
}

fn store(path: &PathBuf, saved: &Saved) {
    let Ok(text) = serde_json::to_string_pretty(saved) else { return };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, text).is_ok() {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
        }
        let _ = std::fs::rename(&tmp, path);
    }
}

fn secret_of(saved: &Saved) -> SecretKey {
    let bytes: [u8; 32] = b64().decode(&saved.secret).ok().and_then(|v| v.try_into().ok()).unwrap_or([0; 32]);
    SecretKey::from(bytes)
}

fn with_phone<T>(f: impl FnOnce(&mut Phone) -> T) -> T {
    let mut slot = PHONE.lock().unwrap_or_else(|e| e.into_inner());
    let phone = slot.get_or_insert_with(|| {
        let path = crate::mods::app_dir().join("data").join("phone.json");
        Phone { saved: load(&path), running: None, error: None, path }
    });
    f(phone)
}

/// 앱이 켜질 때 부릅니다. 지난번에 켜 두었으면 다시 엽니다.
pub fn start_if_enabled() {
    with_phone(|p| {
        if p.saved.enabled && p.running.is_none() {
            start(p);
        }
    });
}

fn start(p: &mut Phone) {
    let shared = Arc::new(Shared {
        secret: secret_of(&p.saved),
        devices: Mutex::new(p.saved.devices.clone()),
        pairing: Mutex::new(None),
        unauthenticated: AtomicUsize::new(0),
        connections: AtomicUsize::new(0),
        live: Mutex::new(HashMap::new()),
        stop: AtomicBool::new(false),
        hc: default_hc(),
        titles: Arc::new(chat_titles),
        open_tab: default_open_tab(),
        path: Some(p.path.clone()),
        uploads: crate::mods::app_dir().join("data").join("phone").join("uploads"),
        shared_file: crate::mods::app_dir().join("shared.json"),
        remote_file: crate::mods::app_dir().join("data").join("phone").join("remote.json"),
        models: Mutex::new(HashMap::new()),
    });
    match serve(p.saved.port, shared.clone()) {
        Ok(port) => {
            p.running = Some(Running { port, shared });
            p.error = None;
        }
        Err(e) => p.error = Some(e),
    }
}

/// 포트를 열고 받는 스레드를 띄웁니다. 연 포트를 돌려줍니다.
fn serve(first: u16, shared: Arc<Shared>) -> Result<u16, String> {
    let mut last = String::new();
    // 끄고 바로 켜면 앞 서버가 아직 포트를 쥐고 있을 수 있어, 처음 포트는 잠깐 기다려 몇 번 더 봅니다(짝 맺은 폰은 주소 · 포트로 키를 찾음).
    let ports = std::iter::repeat_n(first, 3).chain(first.saturating_add(1)..first.saturating_add(10));
    for (i, port) in ports.enumerate() {
        if i > 0 && port == first {
            std::thread::sleep(Duration::from_millis(200));
        }
        match bind_all(port) {
            Ok(listeners) => {
                for listener in listeners {
                    let shared = shared.clone();
                    std::thread::spawn(move || accept_loop(listener, shared));
                }
                return Ok(port);
            }
            Err(e) => last = format!("port {port}: {e}"),
        }
    }
    Err(format!("could not open a port for mobile access: {last}"))
}

/// 한 포트를 IPv6 와 IPv4 로 엽니다. 아이폰 테더링은 IPv6 만 줄 때가 있습니다(맥에는 CLAT 주소 192.0.0.2 만 보임).
/// macOS · 리눅스는 [::] 가 IPv4 도 받아 0.0.0.0 은 열리지 않고, 윈도우는 [::] 가 IPv6 만 받아 둘 다 열립니다.
fn bind_all(port: u16) -> std::io::Result<Vec<TcpListener>> {
    let mut listeners = Vec::new();
    match TcpListener::bind((Ipv6Addr::UNSPECIFIED, port)) {
        Ok(listener) => listeners.push(listener),
        Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => return Err(e),
        Err(_) => {}
    }
    match TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)) {
        Ok(listener) => listeners.push(listener),
        Err(e) if listeners.is_empty() => return Err(e),
        Err(_) => {}
    }
    for listener in &listeners {
        listener.set_nonblocking(true)?;
    }
    Ok(listeners)
}

fn accept_loop(listener: TcpListener, shared: Arc<Shared>) {
    while !shared.stop.load(Ordering::Relaxed) {
        match listener.accept() {
            Ok((stream, peer)) => {
                if !allowed(peer.ip()) && !on_link(peer.ip()) {
                    continue;
                }
                if shared.connections.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
                    shared.connections.fetch_sub(1, Ordering::SeqCst);
                    continue;
                }
                let _ = stream.set_nonblocking(false);
                let worker = shared.clone();
                let spawned = std::thread::Builder::new().name("phone".into()).spawn(move || {
                    handle(stream, worker.clone());
                    worker.connections.fetch_sub(1, Ordering::SeqCst);
                });
                if spawned.is_err() {
                    shared.connections.fetch_sub(1, Ordering::SeqCst);
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(150)),
            Err(_) => std::thread::sleep(Duration::from_millis(500)),
        }
    }
}

/// 사설(10/8 · 172.16/12 · 192.168/16) · 연결 로컬 · 루프백 · IPv6 ULA(fc00::/7) 주소를 받습니다. 그 밖은 on_link 로 봅니다.
pub fn allowed(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_private() || v4.is_loopback() || v4.is_link_local(),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return allowed(IpAddr::V4(v4));
            }
            let first = v6.segments()[0];
            v6.is_loopback() || (first & 0xffc0) == 0xfe80 || (first & 0xfe00) == 0xfc00
        }
    }
}

/// 이 컴퓨터의 주소와 같은 네트워크(접두사)에서 온 주소인지 봅니다. 테더링은 통신사 IPv6 접두사나 CGNAT IPv4 대역을 폰과 나눠 씁니다.
fn on_link(ip: IpAddr) -> bool {
    let ip = match ip {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(ip, IpAddr::V4),
        v4 => v4,
    };
    if_addrs::get_if_addrs().unwrap_or_default().iter().any(|i| match (&i.addr, ip) {
        (if_addrs::IfAddr::V6(a), IpAddr::V6(peer)) => !a.ip.is_loopback() && same_prefix(a.ip, peer, a.prefixlen),
        (if_addrs::IfAddr::V4(a), IpAddr::V4(peer)) => {
            let mask = u32::from(a.netmask);
            !a.ip.is_loopback() && mask != 0 && mask != u32::MAX && u32::from(a.ip) & mask == u32::from(peer) & mask
        }
        _ => false,
    })
}

fn same_prefix(a: Ipv6Addr, b: Ipv6Addr, len: u8) -> bool {
    if len == 0 {
        return false;
    }
    let mask = if len >= 128 { u128::MAX } else { !(u128::MAX >> len) };
    u128::from(a) & mask == u128::from(b) & mask
}

/// 요청 하나를 받습니다. /ws 는 WebSocket 으로 넘기고, 나머지는 폰 화면 파일을 줍니다.
fn handle(stream: TcpStream, shared: Arc<Shared>) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let Some((method, path, upgrade)) = peek_request(&stream) else { return };
    if path == "/ws" && upgrade {
        if shared.unauthenticated.fetch_add(1, Ordering::SeqCst) >= MAX_UNAUTHENTICATED {
            shared.unauthenticated.fetch_sub(1, Ordering::SeqCst);
            return;
        }
        let counted = Uncount(&shared.unauthenticated, AtomicBool::new(true), Arc::new(AtomicBool::new(false)));
        // 받는 쪽이 멈춘 폰이면 쓰기가 막히지 않게 합니다.
        let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));
        // 읽기 시간 제한은 한 번 읽을 때마다라, 조금씩 흘려 보내는 연결은 인증 칸을 계속 쥘 수 있습니다. 기한이 지나도 인증하지 않았으면 소켓을 닫습니다.
        if let Ok(watched) = stream.try_clone() {
            let authed = counted.authed();
            let _ = std::thread::Builder::new().name("phone-auth".into()).spawn(move || {
                std::thread::sleep(AUTH_WITHIN + Duration::from_secs(2));
                if !authed.load(Ordering::SeqCst) {
                    let _ = watched.shutdown(std::net::Shutdown::Both);
                }
            });
        }
        let config = tungstenite::protocol::WebSocketConfig::default().max_message_size(Some(MAX_MESSAGE)).max_frame_size(Some(MAX_MESSAGE));
        if let Ok(ws) = tungstenite::accept_with_config(stream, Some(config)) {
            session(ws, &shared, &counted);
        }
        return;
    }
    let mut stream = stream;
    // 요청 머리를 다 읽어 버립니다(peek 로만 봤음).
    let _ = drain_head(&mut stream);
    let (status, kind, body): (&str, &str, &[u8]) = match (method.as_str(), path.as_str()) {
        ("GET", "/" | "/index.html") => ("200 OK", "text/html; charset=utf-8", PAGE.as_bytes()),
        ("GET", "/nacl.js") => ("200 OK", "text/javascript; charset=utf-8", NACL.as_bytes()),
        ("GET", "/icon.png" | "/apple-touch-icon.png") => ("200 OK", "image/png", ICON),
        _ => ("404 Not Found", "text/plain; charset=utf-8", b"not found"),
    };
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n\
         Referrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; \
         connect-src 'self' ws:; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body);
}

/// 인증 전 연결 수를 세다가, 인증되거나 연결이 끝나면 한 번만 뺍니다. 인증되면 authed 를 켭니다(기한 감시가 봄).
struct Uncount<'a>(&'a AtomicUsize, AtomicBool, Arc<AtomicBool>);

impl Uncount<'_> {
    fn authed(&self) -> Arc<AtomicBool> {
        self.2.clone()
    }

    fn release(&self) {
        if self.1.swap(false, Ordering::SeqCst) {
            self.0.fetch_sub(1, Ordering::SeqCst);
        }
    }

    fn authenticated(&self) {
        self.2.store(true, Ordering::SeqCst);
        self.release();
    }
}

impl Drop for Uncount<'_> {
    fn drop(&mut self) {
        self.release();
    }
}

/// 요청 머리를 읽지 않고 엿봐 (메서드, 경로, WebSocket 업그레이드인지) 를 돌려줍니다.
fn peek_request(stream: &TcpStream) -> Option<(String, String, bool)> {
    let mut buf = vec![0u8; 8192];
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let n = stream.peek(&mut buf).ok()?;
        if n == 0 {
            return None;
        }
        let mut headers = [httparse::EMPTY_HEADER; 32];
        let mut req = httparse::Request::new(&mut headers);
        match req.parse(&buf[..n]) {
            Ok(httparse::Status::Complete(_)) => {
                let upgrade = req.headers.iter().any(|h| h.name.eq_ignore_ascii_case("upgrade") && h.value.eq_ignore_ascii_case(b"websocket"));
                let path = req.path?.split('?').next().unwrap_or("/").to_owned();
                return Some((req.method?.to_owned(), path, upgrade));
            }
            Ok(httparse::Status::Partial) if n < buf.len() && Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => return None,
        }
    }
}

fn drain_head(stream: &mut TcpStream) -> std::io::Result<()> {
    let mut seen = Vec::new();
    let mut byte = [0u8; 1];
    while !seen.ends_with(b"\r\n\r\n") && seen.len() < 16384 {
        if stream.read(&mut byte)? == 0 {
            break;
        }
        seen.push(byte[0]);
    }
    Ok(())
}

type Ws = tungstenite::WebSocket<TcpStream>;

/// 인증된 연결의 암호 상자와 차례 번호입니다.
/// 상자 키는 두 방향 · 모든 연결에 같으므로, 본문에 이 연결의 도전 값(s)과 방향(d: 앱이 보내면 "s", 폰이 보내면 "p")을 넣어
/// 다른 연결의 메시지나 되돌려 보낸 앱 쪽 메시지를 받지 않습니다.
struct Channel {
    boxed: SalsaBox,
    session: String,
    mine: &'static str,
    theirs: &'static str,
    sent: u64,
    received: u64,
}

impl Channel {
    fn server(boxed: SalsaBox, challenge: &[u8; 32]) -> Self {
        Channel { boxed, session: b64().encode(challenge), mine: "s", theirs: "p", sent: 0, received: 0 }
    }

    fn seal(&mut self, mut body: Value) -> String {
        self.sent += 1;
        body["q"] = json!(self.sent);
        body["s"] = json!(self.session);
        body["d"] = json!(self.mine);
        let nonce = SalsaBox::generate_nonce(&mut OsRng);
        let sealed = self.boxed.encrypt(&nonce, body.to_string().as_bytes()).unwrap_or_default();
        json!({ "n": b64().encode(nonce), "b": b64().encode(sealed) }).to_string()
    }

    /// 상자를 열어 JSON 을 돌려줍니다. 차례 번호가 앞으로 가지 않으면(다시 보낸 메시지) 버립니다.
    fn open(&mut self, text: &str) -> Option<Value> {
        let v: Value = serde_json::from_str(text).ok()?;
        let body = open_box(&self.boxed, &v)?;
        let q = body["q"].as_u64()?;
        if q <= self.received || body["s"] != self.session.as_str() || body["d"] != self.theirs {
            return None;
        }
        self.received = q;
        Some(body)
    }
}

fn open_box(boxed: &SalsaBox, v: &Value) -> Option<Value> {
    let nonce: [u8; 24] = b64().decode(v["n"].as_str()?).ok()?.try_into().ok()?;
    let sealed = b64().decode(v["b"].as_str()?).ok()?;
    let plain = boxed.decrypt(&nonce.into(), sealed.as_slice()).ok()?;
    serde_json::from_slice(&plain).ok()
}

/// 도전 값 → 인증(짝 맺기) → 요청 처리 · 밀어 주기 순서로 한 연결을 다룹니다.
fn session(mut ws: Ws, shared: &Shared, counted: &Uncount<'_>) {
    let challenge = random_bytes::<32>();
    let server_pub = shared.secret.public_key();
    if ws.send(json!({ "t": "hello", "v": 1, "k": b64().encode(server_pub.as_bytes()), "c": b64().encode(challenge) }).to_string().into()).is_err() {
        return;
    }
    let _ = ws.get_mut().set_read_timeout(Some(AUTH_WITHIN));
    let Some((mut channel, device)) = authenticate(&mut ws, shared, &challenge) else {
        let _ = ws.send(json!({ "t": "denied" }).to_string().into());
        let _ = ws.close(None);
        return;
    };
    counted.authenticated();
    let _live = Live::new(shared, &device.key);
    let _ = ws.get_mut().set_read_timeout(Some(Duration::from_millis(250)));
    let ready = channel.seal(json!({ "op": "ready", "name": device.name }));
    if ws.send(ready.into()).is_err() {
        return;
    }
    let mut state = State::default();
    let mut last_list = String::new();
    let mut last_screen = String::new();
    let (mut list_at, mut screen_at) = (Instant::now() - Duration::from_secs(10), Instant::now() - Duration::from_secs(10));
    let (mut window, mut ops) = (Instant::now(), 0u32);
    let (mut heard, mut pinged) = (Instant::now(), Instant::now());
    loop {
        if shared.stop.load(Ordering::Relaxed) || !shared.devices.lock().map(|d| d.iter().any(|x| x.key == device.key)).unwrap_or(false) {
            let _ = ws.close(None);
            break;
        }
        if heard.elapsed() > PING_EVERY * 3 {
            let _ = ws.close(None);
            break;
        }
        if pinged.elapsed() >= PING_EVERY {
            pinged = Instant::now();
            if ws.send(tungstenite::Message::Ping(Default::default())).is_err() {
                break;
            }
        }
        let message = ws.read();
        if message.is_ok() {
            heard = Instant::now();
        }
        match message {
            Ok(tungstenite::Message::Text(text)) => {
                let Some(request) = channel.open(&text) else { continue };
                // 첨부 조각은 받을 때마다 답(file-ack)을 기다렸다 보내므로 요청 수 제한에서 뺍니다.
                if request["op"] != "file-part" {
                    if window.elapsed() >= Duration::from_secs(1) {
                        (window, ops) = (Instant::now(), 0);
                    }
                    ops += 1;
                    if ops > OPS_PER_SECOND {
                        continue;
                    }
                }
                let reply = act(shared, &request, &mut state);
                if request["op"] == "watch" {
                    last_screen.clear();
                    screen_at = Instant::now() - Duration::from_secs(10);
                }
                if let Some(reply) = reply
                    && ws.send(channel.seal(reply).into()).is_err()
                {
                    break;
                }
            }
            Ok(tungstenite::Message::Close(_)) => break,
            Ok(_) => {}
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {}
            Err(_) => break,
        }
        // 목록은 2초, 보고 있는 화면은 1초마다 바뀌었을 때만 밀어 줍니다. hc 가 잠깐 실패하면 빈 목록을 보내지 않고 다음에 다시 봅니다.
        if list_at.elapsed() >= Duration::from_secs(2) {
            list_at = Instant::now();
            if let Some(items) = list(shared) {
                let text = items.to_string();
                if text != last_list {
                    last_list = text;
                    if ws.send(channel.seal(json!({ "op": "list", "items": items })).into()).is_err() {
                        break;
                    }
                }
            }
        }
        if let Some(t) = state.key.clone()
            && screen_at.elapsed() >= Duration::from_secs(1)
        {
            screen_at = Instant::now();
            // 대화 탭인데 아직 세션 파일을 못 찾았으면(첫 질문 전) 3초마다 다시 찾습니다. 찾으면 처음부터 다시 보냅니다.
            if state.relay && !matches!(state.chat, Some(Source::Claude(_) | Source::Codex(_))) && state.resolved.is_none_or(|at| at.elapsed() >= Duration::from_secs(3)) {
                state.resolved = Some(Instant::now());
                if let Some((kind, id)) = state.session.clone()
                    && let Some(found) = session_source(&kind, &id)
                {
                    state.chat = Some(found);
                    state.chat_from = None;
                }
            }
            // 대화 탭 상태(모델 · 추론 · 모드 · 컨텍스트)가 바뀌었으면 보냅니다.
            if let Some(w) = state.watch.clone()
                && let Some(live) = live_of(shared, &w)
            {
                let text = live.to_string();
                if text != state.live {
                    state.live = text;
                    if ws.send(channel.seal(json!({ "op": "live", "t": t, "live": live })).into()).is_err() {
                        break;
                    }
                }
            }
            // 대화 탭 · 지난 대화는 대화(세션 파일 · 중계 대화 기록)를 늘어난 만큼 보내고, 다른 터미널은 화면 글을 보냅니다.
            let push = if let Some(source) = state.chat.clone() {
                let reset = state.chat_from.is_none();
                match read_source_at(&source, state.chat_from) {
                    Some((events, first, next, restarted)) if reset || restarted || !events.is_empty() => {
                        state.chat_from = Some(next);
                        // 처음 보낼 때는 첫 사건의 위치(start)를 같이 보내, 폰이 그 앞 기록을 더 달라고 할 수 있게 합니다.
                        let start = if reset || restarted { json!(first) } else { Value::Null };
                        // 처음 보낼 때는 모델 단가(chat.prices, PC 대화 mod 가 내보냄)도 같이 보내, 폰이 턴 금액을 PC 처럼 셉니다.
                        let prices = if reset || restarted { shared_values(shared)["chat.prices"].clone() } else { Value::Null };
                        Some(json!({ "op": "chat", "t": t, "reset": reset || restarted, "start": start, "events": events, "prices": prices }))
                    }
                    Some((_, _, next, _)) => {
                        state.chat_from = Some(next);
                        None
                    }
                    None if reset => {
                        state.chat_from = Some(0);
                        Some(json!({ "op": "chat", "t": t, "reset": true, "events": [] }))
                    }
                    None => None,
                }
            } else if let Some(w) = state.watch.clone() {
                match (shared.hc)(&["read", "--lines", if state.relay { RELAY_LINES } else { SCREEN_LINES }, "--", &w]) {
                    Ok(text) if text != last_screen => {
                        last_screen = text.clone();
                        Some(json!({ "op": "screen", "t": t, "text": text }))
                    }
                    _ => None,
                }
            } else {
                None
            };
            if let Some(push) = push
                && ws.send(channel.seal(push).into()).is_err()
            {
                break;
            }
        }
    }
    // 다 받지 못한 첨부는 지웁니다.
    for (_, upload) in state.uploads.drain() {
        let _ = std::fs::remove_file(upload.path);
    }
}

/// 붙어 있는 동안 그 폰의 연결 수를 하나 올려 두고, 연결이 끝나면 내립니다.
struct Live<'a>(&'a Shared, String);

impl<'a> Live<'a> {
    fn new(shared: &'a Shared, key: &str) -> Self {
        if let Ok(mut live) = shared.live.lock() {
            *live.entry(key.to_owned()).or_default() += 1;
        }
        Live(shared, key.to_owned())
    }
}

impl Drop for Live<'_> {
    fn drop(&mut self) {
        if let Ok(mut live) = self.0.live.lock()
            && let Some(n) = live.get_mut(&self.1)
        {
            *n -= 1;
            if *n == 0 {
                live.remove(&self.1);
            }
        }
    }
}

/// 한 연결의 상태입니다: 보고 있는 터미널, 그것이 대화 탭이면 대화 기록 파일과 다음에 읽을 위치, 받는 중인 첨부.
#[derive(Default)]
struct State {
    /// 보고 있는 터미널 주소(지난 대화는 None)와, 폰에 보내는 이름(터미널 주소 또는 "s:<종류>:<세션 id>")입니다.
    watch: Option<String>,
    key: Option<String>,
    chat: Option<Source>,
    chat_from: Option<u64>,
    /// 대화 탭 중계를 보고 있는지(세션 파일 · 대화 기록이 없으면 화면 글을 길게 보냄)와, 그 세션입니다.
    relay: bool,
    session: Option<(String, String)>,
    resolved: Option<Instant>,
    /// 마지막으로 보낸 대화 탭 상태(chat.live)입니다.
    live: String,
    uploads: HashMap<String, Upload>,
}

struct Upload {
    file: std::fs::File,
    path: PathBuf,
    name: String,
    size: u64,
    got: u64,
}

/// 대화를 그리는 자료입니다. 에이전트가 직접 쓰는 세션 파일(Claude `~/.claude/projects/…/<id>.jsonl`, Codex `~/.codex/sessions/…/rollout-…-<id>.jsonl`)이
/// 있으면 그것을 읽어 처음부터 전체를 보이고, 없으면(Gemini · 첫 질문 전) 중계의 대화 기록(src/chat_host.rs 의 record)을 읽습니다.
#[derive(Clone, PartialEq, Debug)]
enum Source {
    Claude(PathBuf),
    Codex(PathBuf),
    Events(PathBuf),
}

impl Source {
    fn path(&self) -> &std::path::Path {
        match self {
            Source::Claude(p) | Source::Codex(p) | Source::Events(p) => p,
        }
    }

    /// 한 줄을 폰의 대화 사건({ k: user · answer · tool · wait · queued · error · end · note, t, at })으로 바꿉니다.
    fn convert(&self, line: &[u8]) -> Vec<Value> {
        let Ok(v) = serde_json::from_slice::<Value>(line) else { return Vec::new() };
        match self {
            Source::Claude(_) => claude_events(&v),
            Source::Codex(_) => codex_events(&v),
            Source::Events(_) => vec![v],
        }
    }

    /// 처음 열 때 읽는 끝 바이트 수입니다. 세션 파일은 도구 결과가 커서 더 많이 읽습니다.
    fn first(&self) -> u64 {
        match self {
            Source::Events(_) => FIRST_EVENTS,
            _ => 4 * FIRST_EVENTS,
        }
    }
}

/// 세션 id 로 세션 파일을 찾습니다. 계정별 Claude 폴더는 projects 를 기본 폴더에 링크해 두므로 기본 폴더 아래를 봅니다.
fn session_source(kind: &str, id: &str) -> Option<Source> {
    if id.len() < 8 || id.len() > 100 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return None;
    }
    let home = crate::mods::home();
    match kind {
        "claude" => {
            let mut bases = vec![home.join(".claude").join("projects")];
            if let Ok(accounts) = std::fs::read_dir(crate::mods::app_dir().join("accounts").join("claude")) {
                bases.extend(accounts.flatten().map(|a| a.path().join("projects")));
            }
            for base in bases {
                for dir in std::fs::read_dir(&base).into_iter().flatten().flatten() {
                    let file = dir.path().join(format!("{id}.jsonl"));
                    if file.is_file() {
                        return Some(Source::Claude(file));
                    }
                }
            }
            None
        }
        "codex" => codex_file(&home, id).map(Source::Codex),
        _ => None,
    }
}

/// Codex 롤아웃 파일(이름 끝이 -<id>.jsonl)을 sessions · archived_sessions 에서 찾습니다. 찾은 것은 기억해 둡니다.
fn codex_file(home: &std::path::Path, id: &str) -> Option<PathBuf> {
    static FOUND: Mutex<Option<HashMap<String, PathBuf>>> = Mutex::new(None);
    if let Some(p) = FOUND.lock().ok()?.as_ref().and_then(|m| m.get(id).cloned()).filter(|p| p.is_file()) {
        return Some(p);
    }
    let suffix = format!("-{id}.jsonl");
    fn walk(dir: &std::path::Path, suffix: &str, depth: u8) -> Option<PathBuf> {
        for entry in std::fs::read_dir(dir).ok()?.flatten() {
            let path = entry.path();
            if path.is_dir() && depth > 0 {
                if let Some(found) = walk(&path, suffix, depth - 1) {
                    return Some(found);
                }
            } else if path.file_name().is_some_and(|n| n.to_string_lossy().ends_with(suffix)) {
                return Some(path);
            }
        }
        None
    }
    let found = ["sessions", "archived_sessions"].iter().find_map(|d| walk(&home.join(".codex").join(d), &suffix, 4))?;
    FOUND.lock().ok()?.get_or_insert_with(HashMap::new).insert(id.to_owned(), found.clone());
    Some(found)
}

/// "2026-12-18T12:05:21.155Z" 를 밀리초로 바꿉니다(UTC). 못 읽으면 0 입니다.
fn parse_time(text: Option<&str>) -> u64 {
    let Some(t) = text else { return 0 };
    let n = |a: usize, b: usize| t.get(a..b).and_then(|x| x.parse::<i64>().ok());
    let (Some(y), Some(mo), Some(d), Some(h), Some(mi), Some(s)) = (n(0, 4), n(5, 7), n(8, 10), n(11, 13), n(14, 16), n(17, 19)) else { return 0 };
    let ms = t.get(19..).and_then(|r| r.strip_prefix('.')).map(|r| r.chars().take_while(char::is_ascii_digit).take(3).collect::<String>()).and_then(|x| format!("{x:0<3}").parse::<i64>().ok()).unwrap_or(0);
    // 그레고리력 날짜 → 1970-01-01 부터 날 수(Howard Hinnant 의 days_from_civil).
    let y = if mo <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (mo + if mo > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    u64::try_from(((days * 24 + h) * 60 + mi) * 60_000 + s * 1000 + ms).unwrap_or(0)
}

/// 도구 입력을 한 줄로 줄입니다(설명 → 명령 → 파일 → 찾는 글 → 주소 순).
fn tool_summary(input: &Value) -> String {
    let pick = ["description", "command", "file_path", "notebook_path", "pattern", "path", "url", "query", "prompt", "skill", "subagent_type"]
        .iter()
        .find_map(|k| input[*k].as_str().filter(|s| !s.trim().is_empty()))
        .map(str::to_owned)
        .or_else(|| input.as_object().and_then(|o| o.values().find_map(|v| v.as_str().map(str::to_owned))))
        .unwrap_or_default();
    let line = pick.lines().next().unwrap_or("").trim();
    if line.chars().count() > 200 { format!("{}…", line.chars().take(200).collect::<String>()) } else { line.to_owned() }
}

/// 사용자 글에서 Claude 가 덧붙이는 안내 블록(<system-reminder> 등)과 hc 의 <hc from=…> 겉을 뺍니다.
fn clean_user(text: &str) -> String {
    static INJECTED: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let rx = INJECTED.get_or_init(|| regex::Regex::new(r"(?s)<(system-reminder|command-[a-z-]+|local-command-[a-z-]+)>.*?</(system-reminder|command-[a-z-]+|local-command-[a-z-]+)>").unwrap());
    let mut out = rx.replace_all(text, "").trim().to_owned();
    if out.starts_with("<hc from=") && let Some(end) = out.find('>') {
        out = out[end + 1..].trim_end_matches("</hc>").trim().to_owned();
    }
    out
}

/// Claude 세션 파일 한 줄 → 사건들입니다. 하위 에이전트(isSidechain) · 메타 줄은 뺍니다. 도구 결과만 든 user 줄은 사건이 없습니다.
/// assistant 줄은 끝에 그 API 호출의 토큰(use)을 붙입니다. 한 호출이 내용 조각마다 여러 줄로 남아 같은 id 가 되풀이되므로, 폰은 id 마다 마지막 값만 씁니다.
/// 폰이 턴마다 걸린 시간 · 입력 · 출력 토큰 · 금액을 PC 대화 탭처럼 턴 끝에 붙입니다(금액은 모델 단가 chat.prices 로 셈).
fn claude_events(v: &Value) -> Vec<Value> {
    if v["isSidechain"] == true || v["isMeta"] == true {
        return Vec::new();
    }
    let at = parse_time(v["timestamp"].as_str());
    let content = &v["message"]["content"];
    match v["type"].as_str() {
        Some("user") => {
            let text = match content {
                Value::String(s) => s.clone(),
                Value::Array(a) => a.iter().filter(|c| c["type"] == "text").filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n"),
                _ => String::new(),
            };
            let text = clean_user(&text);
            if text.is_empty() { Vec::new() } else { vec![json!({ "k": "user", "t": text, "at": at })] }
        }
        Some("assistant") => {
            let mut out: Vec<Value> = content
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|c| match c["type"].as_str()? {
                "text" => {
                    let t = c["text"].as_str()?.trim();
                    (!t.is_empty()).then(|| json!({ "k": "answer", "t": t, "at": at }))
                }
                "tool_use" => {
                    let name = c["name"].as_str().unwrap_or("");
                    // 하위 에이전트(Agent 도구)는 고른 모델을 붙입니다(PC 대화 탭의 하위 에이전트 줄과 같음).
                    let model = c["input"]["model"].as_str().filter(|_| matches!(name, "Agent" | "Task")).map(|m| format!(" · {m}")).unwrap_or_default();
                    Some(json!({ "k": "tool", "t": format!("{name} {}{model}", tool_summary(&c["input"])).trim(), "at": at }))
                }
                _ => None,
            })
            .collect();
            let (m, u) = (&v["message"], &v["message"]["usage"]);
            if u.is_object() && m["model"].as_str().is_some_and(|x| !x.starts_with('<')) {
                let n = |x: &Value| x.as_u64().unwrap_or(0);
                let (write, hour) = (n(&u["cache_creation_input_tokens"]), n(&u["cache_creation"]["ephemeral_1h_input_tokens"]));
                out.push(json!({ "k": "use", "id": m["id"].as_str().or(v["uuid"].as_str()).unwrap_or(""), "m": m["model"], "at": at,
                    "un": n(&u["input_tokens"]), "r": n(&u["cache_read_input_tokens"]), "w": write.saturating_sub(hour), "w1": hour, "o": n(&u["output_tokens"]) }));
            }
            out
        }
        _ => Vec::new(),
    }
}

/// Codex 롤아웃 한 줄 → 사건들입니다. 사용자 글 가운데 Codex 가 넣는 환경 · 지시 블록은 뺍니다.
/// 토큰 알림(event_msg 의 token_count)은 그 호출의 토큰(use)이 됩니다. 같은 누계가 되풀이되면 id(누계)가 같아 폰이 한 번만 셉니다.
/// Codex 는 금액을 알리지 않아 PC 대화 탭처럼 시간과 토큰만 붙입니다(모델 m 을 비움).
fn codex_events(v: &Value) -> Vec<Value> {
    if v["type"] == "event_msg" && v["payload"]["type"] == "token_count" {
        let (last, total) = (&v["payload"]["info"]["last_token_usage"], &v["payload"]["info"]["total_token_usage"]);
        if !last.is_object() {
            return Vec::new();
        }
        let n = |x: &Value| x.as_u64().unwrap_or(0);
        let (input, cached) = (n(&last["input_tokens"]), n(&last["cached_input_tokens"]));
        return vec![json!({ "k": "use", "id": format!("codex:{}", n(&total["total_tokens"])), "m": Value::Null, "at": parse_time(v["timestamp"].as_str()),
            "un": input.saturating_sub(cached), "r": cached, "w": 0, "w1": 0, "o": n(&last["output_tokens"]) })];
    }
    if v["type"] != "response_item" {
        return Vec::new();
    }
    let p = &v["payload"];
    let at = parse_time(v["timestamp"].as_str());
    match p["type"].as_str() {
        Some("message") => {
            let text = p["content"].as_array().into_iter().flatten().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n");
            let text = text.trim();
            match p["role"].as_str() {
                Some("user") if !text.is_empty() && !["<environment_context>", "<user_instructions>", "<permissions", "# AGENTS.md", "<INSTRUCTIONS>"].iter().any(|h| text.starts_with(h)) => {
                    vec![json!({ "k": "user", "t": clean_user(text), "at": at })]
                }
                Some("assistant") if !text.is_empty() => vec![json!({ "k": "answer", "t": text, "at": at })],
                _ => Vec::new(),
            }
        }
        Some("function_call" | "local_shell_call") => {
            let args: Value = p["arguments"].as_str().and_then(|a| serde_json::from_str(a).ok()).unwrap_or_else(|| p["action"].clone());
            let command = match &args["command"] {
                Value::Array(parts) => {
                    let parts: Vec<&str> = parts.iter().filter_map(Value::as_str).collect();
                    if parts.len() >= 3 && parts[1] == "-lc" { parts[2].to_owned() } else { parts.join(" ") }
                }
                Value::String(s) => s.clone(),
                _ => args["cmd"].as_str().unwrap_or("").to_owned(),
            };
            let text = if command.is_empty() { format!("{} {}", p["name"].as_str().unwrap_or(""), tool_summary(&args)) } else { format!("명령 {}", command.lines().next().unwrap_or("")) };
            vec![json!({ "k": "tool", "t": text.trim(), "at": at })]
        }
        Some("custom_tool_call") => {
            let input = p["input"].as_str().unwrap_or("");
            let files: Vec<&str> = input.lines().filter_map(|l| l.strip_prefix("*** Update File: ").or_else(|| l.strip_prefix("*** Add File: ")).or_else(|| l.strip_prefix("*** Delete File: "))).collect();
            let text = if files.is_empty() { p["name"].as_str().unwrap_or("").to_owned() } else { format!("파일 수정 {}", files.join(", ")) };
            vec![json!({ "k": "tool", "t": text, "at": at })]
        }
        _ => Vec::new(),
    }
}

/// 세션 파일 앞부분에서 그 대화의 작업 폴더를 찾습니다(Claude 는 줄마다 cwd, Codex 는 session_meta).
fn session_cwd(source: &Source) -> Option<String> {
    use std::io::BufRead;
    let file = std::fs::File::open(source.path()).ok()?;
    for line in std::io::BufReader::new(file).lines().take(200).map_while(Result::ok) {
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        if let Some(cwd) = v["cwd"].as_str().or_else(|| v["payload"]["cwd"].as_str()) {
            return Some(cwd.to_owned());
        }
    }
    None
}

/// 대화 기록 파일을 from 바이트부터(없으면 끝 FIRST_EVENTS 바이트부터) 온전한 줄만 읽습니다.
/// (사건들, 다음에 읽을 위치, 파일이 줄어 처음부터 다시 읽었는지)를 돌려줍니다. 파일이 없으면 None 입니다.
fn read_events(path: &std::path::Path, from: Option<u64>) -> Option<(Vec<Value>, u64, bool)> {
    read_events_at(path, from).map(|(events, _, next, restarted)| (events, next, restarted))
}

fn read_events_at(path: &std::path::Path, from: Option<u64>) -> Option<(Vec<Value>, u64, u64, bool)> {
    read_source_at(&Source::Events(path.to_path_buf()), from)
}

/// read_events 와 같고, 첫 사건이 시작하는 위치도 돌려줍니다(앞 기록 더 보기가 그 앞부터 읽음). 줄은 자료 종류에 맞게 사건으로 바꿉니다.
fn read_source_at(source: &Source, from: Option<u64>) -> Option<(Vec<Value>, u64, u64, bool)> {
    let path = source.path();
    use std::io::{Seek, SeekFrom};
    let mut file = std::fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    // 4MB 를 넘으면 중계가 뒤 절반만 남겨 파일이 줄어듭니다. 그때는 끝부분부터 다시 보냅니다.
    let restarted = from.is_some_and(|f| f > len);
    let start = match from {
        Some(f) if f <= len => f,
        _ => len.saturating_sub(source.first()),
    };
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut bytes = Vec::new();
    file.take(len - start).read_to_end(&mut bytes).ok()?;
    let mut skip = 0;
    // 중간부터 읽으면 첫 줄은 잘린 줄일 수 있어 버립니다.
    if (from.is_none() || restarted) && start > 0 {
        skip = bytes.iter().position(|b| *b == b'\n').map_or(bytes.len(), |i| i + 1);
    }
    let end = bytes.iter().rposition(|b| *b == b'\n').map_or(skip, |i| i + 1).max(skip);
    let events = bytes[skip..end].split(|b| *b == b'\n').flat_map(|line| source.convert(line)).collect();
    Some((events, start + skip as u64, start + end as u64, restarted))
}

/// before 바이트 앞의 대화 기록을 FIRST_EVENTS 만큼 온전한 줄로 읽습니다. (사건들, 첫 사건이 시작하는 위치)입니다.
fn read_events_before(path: &std::path::Path, before: u64) -> Option<(Vec<Value>, u64)> {
    read_source_before(&Source::Events(path.to_path_buf()), before)
}

fn read_source_before(source: &Source, before: u64) -> Option<(Vec<Value>, u64)> {
    use std::io::{Seek, SeekFrom};
    let mut file = std::fs::File::open(source.path()).ok()?;
    let before = before.min(file.metadata().ok()?.len());
    let start = before.saturating_sub(source.first());
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut bytes = Vec::new();
    file.take(before - start).read_to_end(&mut bytes).ok()?;
    let skip = if start > 0 { bytes.iter().position(|b| *b == b'\n').map_or(bytes.len(), |i| i + 1) } else { 0 };
    let events = bytes[skip..].split(|b| *b == b'\n').flat_map(|line| source.convert(line)).collect();
    Some((events, start + skip as u64))
}

/// 대화 기록 끝부분에서 목록에 보일 미리 보기(마지막 질문 · 답의 앞부분)와 마지막 사건 시각을 뽑습니다.
fn preview(path: &std::path::Path) -> (Option<String>, Option<u64>) {
    preview_of(&Source::Events(path.to_path_buf()))
}

fn preview_of(source: &Source) -> (Option<String>, Option<u64>) {
    use std::io::{Seek, SeekFrom};
    let Ok(mut file) = std::fs::File::open(source.path()) else { return (None, None) };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let start = len.saturating_sub(32 * 1024);
    let mut bytes = Vec::new();
    if file.seek(SeekFrom::Start(start)).is_err() || file.read_to_end(&mut bytes).is_err() {
        return (None, None);
    }
    let events: Vec<Value> = bytes.split(|b| *b == b'\n').flat_map(|line| source.convert(line)).collect();
    let at = events.last().and_then(|e| e["at"].as_u64());
    let text = events.iter().rev().find(|e| e["k"] == "answer" || e["k"] == "user").and_then(|e| {
        let t: String = e["t"].as_str()?.split_whitespace().collect::<Vec<_>>().join(" ");
        Some(t.chars().take(140).collect())
    });
    (text, at)
}

/// 첫 메시지 상자를 열어 기기를 알아봅니다. 짝 맺은 기기이거나, 살아 있는 일회용 토큰을 낸 새 기기면 통과입니다.
fn authenticate(ws: &mut Ws, shared: &Shared, challenge: &[u8; 32]) -> Option<(Channel, Device)> {
    let tungstenite::Message::Text(text) = ws.read().ok()? else { return None };
    let v: Value = serde_json::from_str(&text).ok()?;
    if v["t"] != "auth" {
        return None;
    }
    let key = v["pub"].as_str()?.to_owned();
    let public: [u8; 32] = b64().decode(&key).ok()?.try_into().ok()?;
    let boxed = SalsaBox::new(&PublicKey::from(public), &shared.secret);
    let body = open_box(&boxed, &v)?;
    if b64().decode(body["c"].as_str()?).ok()? != challenge {
        return None;
    }
    let now = now_ms();
    let mut devices = shared.devices.lock().ok()?;
    let device = if let Some(d) = devices.iter_mut().find(|d| d.key == key) {
        d.seen = now;
        d.clone()
    } else {
        let token = body["pair"].as_str()?;
        let mut pairing = shared.pairing.lock().ok()?;
        let valid = pairing.as_ref().is_some_and(|(t, until)| t == token && now <= *until);
        if !valid {
            return None;
        }
        *pairing = None;
        let name: String = body["name"].as_str().unwrap_or("폰").chars().filter(|c| !c.is_control()).take(40).collect();
        let d = Device { key: key.clone(), name, paired: now, seen: now };
        devices.push(d.clone());
        d
    };
    let snapshot = devices.clone();
    drop(devices);
    save_devices(shared, snapshot);
    Some((Channel::server(boxed, challenge), device))
}

/// 짝 맺은 기기 목록을 저장합니다. 지금 켜진 서버의 것일 때만, PHONE 잠금 안에서 씁니다(끄고 켠 사이 옛 서버가 지운 기기를 되살리지 않게).
fn save_devices(shared: &Shared, devices: Vec<Device>) {
    if shared.path.is_none() {
        return;
    }
    with_phone(|p| {
        if p.running.as_ref().is_some_and(|r| std::ptr::eq(Arc::as_ptr(&r.shared), shared)) {
            p.saved.devices = devices;
            store(&p.path, &p.saved);
        }
    });
}

/// 폰이 보낸 요청 하나를 처리합니다. 답이 있으면 돌려줍니다.
/// list · watch(이 터미널의 화면이나 대화를 밀어 줌) · send · keys · stop · approve · file-begin · file-part · file-end(첨부) 입니다.
fn act(shared: &Shared, request: &Value, state: &mut State) -> Option<Value> {
    let op = request["op"].as_str().unwrap_or("");
    let target = request["t"].as_str().map(str::to_owned).filter(|t| valid_target(t));
    let done = |result: Result<String, String>| match result {
        Ok(_) => json!({ "op": "done", "of": op }),
        Err(e) => json!({ "op": "error", "of": op, "message": e }),
    };
    // 터미널을 고르는 요청인데 주소가 맞지 않으면 조용히 버리지 않고 알립니다.
    if matches!(op, "send" | "keys" | "stop" | "approve" | "file-end" | "set") && target.is_none() {
        return Some(json!({ "op": "error", "of": op, "id": request["id"], "message": "이 터미널 주소는 쓸 수 없습니다." }));
    }
    // hc 는 `--` 뒤를 옵션으로 읽지 않습니다(`-` 로 시작하는 글 · `-h` 를 그대로 보냄).
    match op {
        "list" => Some(json!({ "op": "list", "items": list(shared).unwrap_or_else(|| json!([])) })),
        "watch" => {
            // 대화 탭이면 그 세션 파일(없으면 중계 대화 기록)을, 아니면 화면 글을 밀어 줍니다. 둘 다 없는 중계는 화면 글입니다.
            // { kind, id } 는 열려 있지 않은 지난 대화입니다(세션 파일만 읽음).
            state.chat_from = None;
            state.resolved = None;
            state.live.clear();
            if let (Some(kind), Some(id)) = (request["kind"].as_str(), request["id"].as_str()) {
                state.watch = None;
                state.relay = false;
                state.session = Some((kind.to_owned(), id.to_owned()));
                state.chat = session_source(kind, id);
                state.key = Some(format!("s:{kind}:{id}"));
                return Some(json!({ "op": "past", "t": state.key, "found": state.chat.is_some(), "folder": state.chat.as_ref().and_then(session_cwd) }));
            }
            let chat = target.as_ref().and_then(|t| terminals(shared)?.into_iter().find(|i| &i.t == t)?.chat);
            state.relay = chat.is_some();
            state.session = chat.as_ref().and_then(|c| Some((c.kind.clone(), c.session.clone()?)));
            state.chat = state
                .session
                .as_ref()
                .and_then(|(kind, id)| session_source(kind, id))
                .or_else(|| chat.and_then(|c| c.events).filter(|p| p.exists()).map(Source::Events));
            state.key = target.clone();
            state.watch = target;
            None
        }
        "send" => {
            let t = target?;
            let text: String = request["text"].as_str()?.chars().take(20_000).collect();
            if text.trim().is_empty() {
                return None;
            }
            Some(done((shared.hc)(&["send", "--", &t, &text])))
        }
        "keys" => {
            let t = target?;
            let keys: Vec<&str> = request["keys"].as_array()?.iter().filter_map(Value::as_str).filter(|k| allowed_key(k)).take(8).collect();
            if keys.is_empty() {
                return None;
            }
            let mut args = vec!["keys", "--", t.as_str()];
            args.extend(keys);
            Some(done((shared.hc)(&args)))
        }
        "stop" => Some(done((shared.hc)(&["interrupt", "--", &target?]))),
        "approve" => {
            let t = target?;
            // 허용 · 거부는 대화 탭 중계만 알아듣습니다. 다른 터미널(화면 속 에이전트)에 치면 엉뚱한 답이 되므로 키로 답하게 합니다.
            let chat = terminals(shared).is_some_and(|items| items.iter().any(|i| i.t == t && i.chat.is_some()));
            if !chat {
                return Some(json!({ "op": "error", "of": op, "message": "대화 탭만 허용 · 거부를 받습니다. 키 단추로 답해 주세요." }));
            }
            let word = if request["allow"] == true { "/허용" } else { "/거부" };
            // 승인을 기다리는 터미널은 blocked 라 hc send 가 --force 없이는 넣지 않습니다. 글 보내기는 막힌 채로 둡니다(승인 대기 중 글은 거부).
            Some(done((shared.hc)(&["send", "--force", "--", &t, word])))
        }
        "file-begin" | "file-part" | "file-end" => Some(upload(shared, request, state, op, target)),
        "older" => {
            let source = state.chat.clone()?;
            let (events, start) = read_source_before(&source, request["before"].as_u64()?)?;
            Some(json!({ "op": "older", "t": state.key, "start": start, "events": events }))
        }
        "index" => Some(index(shared)),
        "activity" => Some(activity(shared)),
        "models" => Some(models(shared)),
        "resume" => Some(resume_chat(shared, request)),
        "set" => Some(set_remote(shared, request, target)),
        "folders" => Some(folders(shared)),
        "new" => Some(new_chat(shared, request)),
        _ => None,
    }
}

/// 새 대화를 열 때 고를 폴더(지금 도는 터미널의 작업 폴더 · 홈)와 에이전트(대화 탭이 찾은 것, 없으면 셋 다)입니다.
fn folders(shared: &Shared) -> Value {
    let mut seen = std::collections::HashSet::new();
    let mut list: Vec<Value> = Vec::new();
    for t in terminals(shared).unwrap_or_default() {
        if !t.cwd.is_empty() && seen.insert(t.cwd.clone()) {
            list.push(json!({ "path": t.cwd, "name": t.folder }));
        }
    }
    let home = crate::mods::home().to_string_lossy().into_owned();
    if seen.insert(home.clone()) {
        list.push(json!({ "path": home, "name": "홈" }));
    }
    let roster = std::fs::read_to_string(crate::mods::app_dir().join("shared.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok());
    let mut agents: Vec<String> = roster
        .as_ref()
        .and_then(|v| v["chat.roster"]["agents"].as_array().cloned())
        .unwrap_or_default()
        .iter()
        .filter_map(|a| a["kind"].as_str().map(str::to_owned))
        .filter(|k| matches!(k.as_str(), "claude" | "codex" | "gemini"))
        .collect();
    if agents.is_empty() {
        agents = vec!["claude".into(), "codex".into(), "gemini".into()];
    }
    json!({ "op": "folders", "folders": list, "agents": agents })
}

/// 컴퓨터의 Herdr 에 새 대화 탭을 엽니다(`herdr-app do tab.new` 에 mod chat · agent · folder · task). 첫 질문이 있으면 열자마자 보냅니다.
fn new_chat(shared: &Shared, request: &Value) -> Value {
    let fail = |message: &str| json!({ "op": "error", "of": "new", "message": message });
    let agent = request["agent"].as_str().unwrap_or("");
    let name = match agent {
        "claude" => "Claude",
        "codex" => "Codex",
        "gemini" => "Gemini",
        _ => return fail("에이전트를 고르세요."),
    };
    let folder = request["folder"].as_str().unwrap_or("").trim().to_owned();
    if !std::path::Path::new(&folder).is_absolute() || !std::path::Path::new(&folder).is_dir() {
        return fail("이 컴퓨터에 있는 폴더를 고르세요.");
    }
    let task: String = request["task"].as_str().unwrap_or("").chars().take(20_000).collect();
    let mut props = json!({ "agent": agent, "folder": folder });
    if !task.trim().is_empty() {
        props["task"] = json!(task);
    }
    let args = json!({ "mod": "chat", "name": name, "group": false, "props": props }).to_string();
    match (shared.open_tab)(&args) {
        Ok(()) => json!({ "op": "done", "of": "new" }),
        Err(e) => fail(&format!("새 대화를 열지 못했습니다: {e}")),
    }
}

/// 첨부 받기입니다. file-begin(이름 · 크기) → file-part(64KB 조각, 하나마다 file-ack) → file-end(터미널) 순서로 받아,
/// 다 받으면 `hc put` 으로 그 터미널 옆에 놓고 놓인 경로를 돌려줍니다(폰이 보낼 글에 경로를 붙임). 받는 동안의 파일은 앱 폴더의 data/phone/uploads 에 둡니다.
fn upload(shared: &Shared, request: &Value, state: &mut State, op: &str, target: Option<String>) -> Value {
    let id = request["id"].as_str().unwrap_or("").to_owned();
    let fail = |message: &str| json!({ "op": "error", "of": "file", "id": id, "message": message });
    if id.is_empty() || id.len() > 40 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return fail("첨부 id 가 맞지 않습니다.");
    }
    match op {
        "file-begin" => {
            let size = request["size"].as_u64().unwrap_or(u64::MAX);
            if size == 0 || size > MAX_UPLOAD {
                return fail("첨부는 25MB 까지 보낼 수 있습니다.");
            }
            if state.uploads.len() >= MAX_UPLOADS || state.uploads.contains_key(&id) {
                return fail("첨부를 한 번에 너무 많이 보내고 있습니다.");
            }
            let name = safe_name(request["name"].as_str().unwrap_or(""));
            if std::fs::create_dir_all(&shared.uploads).is_err() {
                return fail("첨부를 받을 폴더를 만들지 못했습니다.");
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&shared.uploads, std::fs::Permissions::from_mode(0o700));
            }
            let path = shared.uploads.join(format!("{}-{name}", hex(&random_bytes::<6>())));
            let mut options = std::fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            match options.open(&path) {
                Ok(file) => {
                    state.uploads.insert(id.clone(), Upload { file, path, name, size, got: 0 });
                    json!({ "op": "file-ok", "id": id })
                }
                Err(e) => fail(&format!("첨부를 받을 파일을 만들지 못했습니다: {e}")),
            }
        }
        "file-part" => {
            let Some(up) = state.uploads.get_mut(&id) else { return fail("받는 중인 첨부가 아닙니다.") };
            let Some(data) = request["data"].as_str().and_then(|d| b64().decode(d).ok()) else { return fail("첨부 조각을 읽지 못했습니다.") };
            if up.got + data.len() as u64 > up.size || up.file.write_all(&data).is_err() {
                let up = state.uploads.remove(&id).map(|u| u.path);
                if let Some(path) = up {
                    let _ = std::fs::remove_file(path);
                }
                return fail("첨부를 받다가 크기가 맞지 않거나 쓰지 못했습니다.");
            }
            up.got += data.len() as u64;
            json!({ "op": "file-ack", "id": id, "got": up.got })
        }
        _ => {
            let Some(up) = state.uploads.remove(&id) else { return fail("받는 중인 첨부가 아닙니다.") };
            let Upload { file, path, name, size, got } = up;
            drop(file);
            let result = if got != size {
                Err("첨부를 다 받지 못했습니다.".to_owned())
            } else {
                let t = target.unwrap_or_default();
                let path_text = path.to_string_lossy().into_owned();
                (shared.hc)(&["put", "--json", "--", &t, &path_text]).and_then(|out| {
                    serde_json::from_str::<Value>(out.trim()).ok().and_then(|v| v["path"].as_str().map(str::to_owned)).ok_or_else(|| "hc put 이 놓은 경로를 알려 주지 않았습니다.".to_owned())
                })
            };
            let _ = std::fs::remove_file(&path);
            match result {
                Ok(landed) => json!({ "op": "file", "id": id, "name": name, "path": landed }),
                Err(e) => fail(&e),
            }
        }
    }
}

/// 첨부 이름에서 경로 · 제어 글자 · 셸에서 헷갈리는 글자를 빼고 80자로 줄입니다(확장자는 남김).
fn safe_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let clean: String = base.chars().map(|c| if c.is_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' }).collect();
    let clean = clean.trim_start_matches('.');
    let clean = if clean.is_empty() { "file".to_owned() } else { clean.to_owned() };
    if clean.chars().count() <= 80 {
        return clean;
    }
    let ext: String = clean.rsplit_once('.').map(|(_, e)| e.chars().take(10).collect()).unwrap_or_default();
    let head: String = clean.chars().take(80 - ext.len().min(10) - 1).collect();
    if ext.is_empty() { head } else { format!("{head}.{ext}") }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// 터미널 주소 · 이름은 영숫자 · - · _ · . · / 만 받습니다(hc 인자로 넘김).
fn valid_target(t: &str) -> bool {
    !t.is_empty() && t.len() <= 64 && !t.starts_with('-') && t.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/'))
}

/// 폰이 누를 수 있는 키입니다(대화형 에이전트의 고르기 · 확인 · 멈추기).
fn allowed_key(k: &str) -> bool {
    matches!(k, "enter" | "esc" | "up" | "down" | "left" | "right" | "tab" | "backspace" | "ctrl+c" | "y" | "n" | "1" | "2" | "3" | "4" | "5")
}

/// 목록의 터미널 한 개입니다(폰에 보내기 전).
struct Terminal {
    t: String,
    name: String,
    agent: Value,
    /// hc run 으로 띄운 하위 터미널이면 부모 터미널 주소입니다.
    parent: Option<String>,
    cwd: String,
    folder: String,
    status: String,
    chat: Option<Chat>,
}

/// 지금 살아 있는 터미널입니다. 대화 탭 중계는 탭 제목 · 대화 기록 파일을 붙입니다. hc 가 실패하면 None 입니다.
fn terminals(shared: &Shared) -> Option<Vec<Terminal>> {
    let text = (shared.hc)(&["ls", "--json"]).ok()?;
    let v = serde_json::from_str::<Value>(&text).ok()?;
    let chats = (shared.titles)();
    Some(
        v["terminals"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|t| t["state"] == "live")
            .map(|t| {
                let name = t["name"].as_str().unwrap_or("").to_owned();
                Terminal {
                    t: t["address"].as_str().unwrap_or("").to_owned(),
                    chat: chats.get(&name).cloned(),
                    name,
                    agent: t["agent"].clone(),
                    parent: t["parent"].as_str().map(str::to_owned),
                    cwd: t["cwd"].as_str().unwrap_or("").to_owned(),
                    folder: t["cwd"].as_str().unwrap_or("").trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next().unwrap_or("").to_owned(),
                    status: t["status"].as_str().or_else(|| t["status"]["state"].as_str()).unwrap_or("idle").to_owned(),
                }
            })
            .collect(),
    )
}

/// 폰에 보내는 목록입니다: { t, name, title, agent, chat, folder, status, preview, at }. preview · at 은 대화 탭의 마지막 질문 · 답과 그 시각입니다.
fn list(shared: &Shared) -> Option<Value> {
    let values = shared_values(shared);
    let items: Vec<Value> = terminals(shared)?
        .into_iter()
        .map(|i| {
            // 미리 보기는 세션 파일, 없으면 중계 대화 기록에서 뽑습니다.
            let source = i.chat.as_ref().and_then(|c| {
                c.session.as_ref().and_then(|id| session_source(&c.kind, id)).or_else(|| c.events.clone().filter(|p| p.exists()).map(Source::Events))
            });
            let (text, at) = source.as_ref().map_or((None, None), preview_of);
            let live = i.chat.as_ref().map(|c| &values["chat.live"][&c.pane]).filter(|l| l.is_object());
            // 모델: 대화 탭은 그 탭이 내보낸 값, hc 로 띄운 하위 터미널은 실행 인자(--model · --effort)에서 읽은 값입니다.
            let model = live.and_then(|l| l["modelLabel"].as_str().map(str::to_owned)).or_else(|| i.parent.as_ref().and_then(|_| child_model(shared, &values, &i.t)));
            // 대화 탭 안에서 도는 하위 에이전트(Claude Agent 도구 · Codex spawn_agent, chat mod 의 chat.subagents)입니다.
            let subs: Vec<Value> = values["chat.subagents"][&i.t].as_array().into_iter().flatten().map(|x| json!({ "name": x["name"], "model": x["model"] })).collect();
            json!({
                "t": i.t, "name": i.name, "agent": i.agent, "folder": i.folder, "status": i.status, "parent": i.parent,
                "chat": i.chat.as_ref().map(|c| c.kind.clone()), "title": i.chat.as_ref().map(|c| c.title.clone()),
                "session": i.chat.as_ref().and_then(|c| c.session.clone()),
                "preview": text, "at": at,
                "model": model, "context": live.and_then(|l| l["context"].as_u64()), "subs": subs,
            })
        })
        .collect();
    Some(json!(items))
}

/// hc 로 띄운 하위 터미널의 실행 모델입니다(sheet-side 의 launchedModel 과 같은 규칙). 실행 인자 자체는 폰에 보내지 않습니다(중계 확인 값 등이 들어 있음).
fn child_model(shared: &Shared, values: &Value, t: &str) -> Option<String> {
    if let Some(known) = shared.models.lock().ok()?.get(t).cloned() {
        return known;
    }
    let got = (shared.hc)(&["get", "--json", "--", t]).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok());
    let model = got.and_then(|v| launched_model(&v, values));
    shared.models.lock().ok()?.insert(t.to_owned(), model.clone());
    model
}

fn launched_model(terminal: &Value, values: &Value) -> Option<String> {
    static MODEL: std::sync::OnceLock<(regex::Regex, regex::Regex, regex::Regex)> = std::sync::OnceLock::new();
    let (model_rx, effort_rx, codex_effort_rx) = MODEL.get_or_init(|| {
        (
            regex::Regex::new(r#"(?:^|\s)(?:-m|--model)(?:\s+|=)["']?([\w.:/\[\]-]+)"#).unwrap(),
            regex::Regex::new(r#"(?:^|\s)--effort(?:\s+|=)["']?([\w-]+)"#).unwrap(),
            regex::Regex::new(r#"model_reasoning_effort=["']?([\w-]+)"#).unwrap(),
        )
    });
    let words: Vec<&str> = [&terminal["foreground"]["argv"], &terminal["argv"]].iter().flat_map(|a| a.as_array().into_iter().flatten()).filter_map(Value::as_str).collect();
    let words = words.join(" ");
    let has = |w: &str| words.split(|c: char| !c.is_alphanumeric() && c != '-').any(|x| x == w);
    let kind = if has("codex") { "codex" } else if has("claude") { "claude" } else if has("gemini") { "gemini" } else { return None };
    let value = model_rx.captures(&words).map(|c| c[1].to_owned());
    let roster = values["chat.roster"]["agents"].as_array().into_iter().flatten().find(|a| a["kind"] == kind);
    let known = roster.and_then(|r| r["models"].as_array()?.iter().find(|m| match &value { Some(v) => m["value"] == v.as_str(), None => m["isDefault"] == true }).cloned());
    let effort = effort_rx.captures(&words).or_else(|| codex_effort_rx.captures(&words)).map(|c| c[1].to_owned());
    let name = match (&value, &known) {
        (Some(v), k) => k.as_ref().and_then(|k| k["label"].as_str()).unwrap_or(v).to_owned(),
        (None, Some(k)) if k["value"] == "default" => "Default".to_owned(),
        (None, Some(k)) => k["label"].as_str()?.to_owned(),
        (None, None) => return None,
    };
    Some(match effort {
        Some(e) => format!("{name} · {e}"),
        None => name,
    })
}

/// 앱의 공유 값(shared.json)입니다. 못 읽으면 빈 객체입니다.
fn shared_values(shared: &Shared) -> Value {
    std::fs::read_to_string(&shared.shared_file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| json!({}))
}

/// 열려 있는 대화 탭의 세션 → 터미널 주소입니다(지난 대화를 눌렀을 때 이미 열려 있으면 그리로 감).
fn live_sessions(shared: &Shared) -> HashMap<String, String> {
    terminals(shared).unwrap_or_default().into_iter().filter_map(|i| Some((i.chat?.session?, i.t))).collect()
}

/// 보고 있는 대화 탭의 상태입니다(PC 대화 탭이 chat.live 로 내보낸 값): 모델 · 추론 · 권한 모드와 고를 수 있는 값, 컨텍스트.
fn live_of(shared: &Shared, t: &str) -> Option<Value> {
    let chat = terminals(shared)?.into_iter().find(|i| i.t == t)?.chat?;
    let live = shared_values(shared)["chat.live"][&chat.pane].clone();
    live.is_object().then(|| {
        let mut live = live;
        live["session"] = json!(chat.session);
        live["name"] = json!(chat.title);
        live
    })
}

/// PC 의 대화 목록(chat.index, 대화 패널이 내보냄)입니다. 열려 있는 대화는 터미널 주소를 붙입니다.
fn index(shared: &Shared) -> Value {
    let values = shared_values(shared);
    let open = live_sessions(shared);
    let mut index = values["chat.index"].clone();
    if !index.is_object() {
        return json!({ "op": "index", "sections": [] });
    }
    for section in index["sections"].as_array_mut().into_iter().flatten() {
        for group in section["groups"].as_array_mut().into_iter().flatten() {
            for item in group["items"].as_array_mut().into_iter().flatten() {
                if let Some(t) = item["id"].as_str().and_then(|id| open.get(id)) {
                    item["t"] = json!(t);
                }
            }
        }
    }
    index["op"] = json!("index");
    index
}

/// PC 의 활동(chat.activity)입니다. 최근 것부터 100개, 열려 있는 대화는 터미널 주소를 붙입니다.
fn activity(shared: &Shared) -> Value {
    let values = shared_values(shared);
    let open = live_sessions(shared);
    let mut items: Vec<Value> = values["chat.activity"].as_array().cloned().unwrap_or_default();
    items.sort_by_key(|x| std::cmp::Reverse(x["at"].as_u64().unwrap_or(0)));
    items.truncate(100);
    let items: Vec<Value> = items
        .into_iter()
        .map(|x| {
            let t = x["session"].as_str().and_then(|s| open.get(s)).cloned();
            json!({ "kind": x["kind"], "title": x["title"], "preview": x["preview"], "at": x["at"], "agent": x["agent"], "session": x["session"], "folder": x["folder"], "read": x["read"], "t": t })
        })
        .collect();
    json!({ "op": "activity", "items": items })
}

/// 모델 탭입니다: 계정마다 사용량(chat.accounts)과 등급별 다음 모델 · 탐색 진행(chat.model-priority-auto).
fn models(shared: &Shared) -> Value {
    let values = shared_values(shared);
    let acc = &values["chat.accounts"];
    let accounts: Vec<Value> = acc["accounts"]
        .as_object()
        .into_iter()
        .flatten()
        .map(|(kind, a)| {
            let usage = if acc["usage"][kind].is_array() { acc["usage"][kind].clone() } else { a["usage"].clone() };
            json!({ "kind": kind, "email": a["email"], "plan": a["plan"], "usage": usage })
        })
        .collect();
    let auto = &values["chat.model-priority-auto"];
    let tiers: Vec<Value> = auto["tiers"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|t| {
            let order: Vec<Value> = t["order"].as_array().into_iter().flatten().map(|m| json!({ "name": m["name"], "kind": m["kind"], "id": m["id"], "delegations": m["delegations"], "accepted": m["accepted"] })).collect();
            json!({ "id": t["id"], "exploring": t["exploring"], "next": t["next"], "order": order })
        })
        .collect();
    json!({ "op": "models", "accounts": accounts, "explore": auto["explore"], "turns": auto["turns"], "delegations": auto["delegations"], "tiers": tiers })
}

/// 지난 대화를 PC 에 대화 탭으로 이어 엽니다(tab.new 의 props.resume). 글(task)이 있으면 열자마자 보냅니다.
fn resume_chat(shared: &Shared, request: &Value) -> Value {
    let fail = |message: &str| json!({ "op": "error", "of": "resume", "message": message });
    let (Some(agent), Some(id)) = (request["agent"].as_str(), request["id"].as_str()) else { return fail("이어 열 대화를 고르세요.") };
    let name = match agent {
        "claude" => "Claude",
        "codex" => "Codex",
        "gemini" => "Gemini",
        _ => return fail("에이전트를 알 수 없습니다."),
    };
    if id.len() < 8 || id.len() > 100 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return fail("대화 id 가 맞지 않습니다.");
    }
    let folder = request["folder"].as_str().map(str::to_owned).or_else(|| session_source(agent, id).as_ref().and_then(session_cwd));
    let mut props = json!({ "agent": agent, "resume": id });
    if let Some(folder) = folder.filter(|f| std::path::Path::new(f).is_dir()) {
        props["folder"] = json!(folder);
    }
    if let Some(title) = request["title"].as_str() {
        props["title"] = json!(title.chars().take(80).collect::<String>());
    }
    let task: String = request["task"].as_str().unwrap_or("").chars().take(20_000).collect();
    if !task.trim().is_empty() {
        props["task"] = json!(task);
    }
    let args = json!({ "mod": "chat", "name": request["title"].as_str().unwrap_or(name), "group": false, "props": props }).to_string();
    match (shared.open_tab)(&args) {
        Ok(()) => json!({ "op": "done", "of": "resume", "id": id }),
        Err(e) => fail(&format!("대화를 열지 못했습니다: {e}")),
    }
}

/// 폰에서 바꾼 대화 탭 설정(모델 · 추론 수준 · 권한 모드)을 그 대화 탭에 넘깁니다. 대화 탭이 1초마다 remote.json 을 읽어 적용합니다(defaults/mods/chat/main.js 의 applyRemote).
fn set_remote(shared: &Shared, request: &Value, target: Option<String>) -> Value {
    let fail = |message: &str| json!({ "op": "error", "of": "set", "message": message });
    let Some(pane) = target.and_then(|t| terminals(shared)?.into_iter().find(|i| i.t == t)?.chat).map(|c| c.pane) else { return fail("대화 탭만 바꿀 수 있습니다.") };
    let pick = |k: &str| request[k].as_str().filter(|v| v.len() <= 100).map(str::to_owned);
    // 대기열 동작: { action: add · edit · steer · drop · all · resume, id(대화 탭의 대기열 글 id), text(add · edit) }.
    let queue = request["queue"]["action"].as_str().filter(|a| matches!(*a, "add" | "edit" | "steer" | "drop" | "all" | "resume")).map(|a| {
        let text: Option<String> = request["queue"]["text"].as_str().map(|t| t.chars().take(20_000).collect());
        json!({ "action": a, "id": request["queue"]["id"].as_u64(), "text": text })
    });
    // 요청은 목록으로 쌓습니다(대화 탭이 1초마다 읽음). 연달아 누른 동작이 서로 덮어쓰지 않게, 60초 안의 것 50개까지 둡니다.
    static WRITE: Mutex<()> = Mutex::new(());
    let _guard = WRITE.lock();
    let now = now_ms();
    let mut list: Vec<Value> = std::fs::read_to_string(&shared.remote_file)
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v["requests"].as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter(|r| now.saturating_sub(r["at"].as_u64().unwrap_or(0)) < 60_000)
        .collect();
    let seq = list.iter().filter_map(|r| r["seq"].as_u64()).max().map_or(now, |last| last.max(now - 1) + 1);
    list.push(json!({ "seq": seq, "at": now, "pane": pane, "model": pick("model"), "effort": pick("effort"), "mode": pick("mode"), "stopTask": pick("stopTask"), "queue": queue }));
    let skip = list.len().saturating_sub(50);
    let body = json!({ "requests": list.split_off(skip) });
    if let Some(dir) = shared.remote_file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let tmp = shared.remote_file.with_extension("json.tmp");
    match std::fs::write(&tmp, body.to_string()).and_then(|()| std::fs::rename(&tmp, &shared.remote_file)) {
        Ok(()) => json!({ "op": "done", "of": "set", "queue": queue.as_ref().map(|q| q["action"].clone()) }),
        Err(e) => fail(&format!("바꾸지 못했습니다: {e}")),
    }
}

/// 대화 탭 중계 이름 → 대화 정보입니다. 앱의 공유 값 파일(shared.json 의 chat.relays)에서 읽습니다.
fn chat_titles() -> HashMap<String, Chat> {
    let path = crate::mods::app_dir().join("shared.json");
    let Ok(text) = std::fs::read_to_string(path) else { return HashMap::new() };
    let Ok(v) = serde_json::from_str::<Value>(&text) else { return HashMap::new() };
    v["chat.relays"]
        .as_object()
        .into_iter()
        .flatten()
        .filter_map(|(pane, r)| {
            let chat = Chat {
                kind: r["kind"].as_str().unwrap_or("").to_owned(),
                title: r["title"].as_str().unwrap_or("").to_owned(),
                events: r["sock"].as_str().map(crate::chat_host::events_path),
                pane: pane.clone(),
                session: r["session"].as_str().map(str::to_owned),
            };
            Some((r["name"].as_str()?.to_owned(), chat))
        })
        .collect()
}

/// 이 컴퓨터의 LAN 주소 후보입니다: { ip, name }. 와이파이 · 유선을 앞에, 가상 어댑터(VM · VPN · 도커)를 뒤에 두고, 인터페이스마다 IPv4 를 IPv6 보다 앞에 둡니다.
/// IPv6 는 IPv6 만 주는 네트워크(아이폰 테더링 등)용이라 인터페이스마다 첫 주소만 둡니다(macOS · 윈도우는 바뀌지 않는 주소를 임시 주소보다 앞에 둠).
/// 연결 로컬(fe80)은 브라우저 주소창에 쓸 수 없어 뺍니다. macOS 는 Bonjour 이름(<이름>.local)을 가상 어댑터 앞에 더합니다.
fn addresses() -> Vec<Value> {
    let mut with_v6 = std::collections::HashSet::new();
    let mut found: Vec<(u8, String, u8, String)> = Vec::new();
    for i in if_addrs::get_if_addrs().unwrap_or_default() {
        let lower = i.name.to_ascii_lowercase();
        let virtual_like = ["bridge", "vnic", "utun", "docker", "veth", "vethernet", "vmnet", "vboxnet", "virtual", "hyper-v", "tailscale", "llw", "awdl"]
            .iter()
            .any(|v| lower.contains(v));
        match i.ip() {
            IpAddr::V4(ip) if !ip.is_loopback() && allowed(IpAddr::V4(ip)) => found.push((u8::from(virtual_like), i.name.clone(), 4, ip.to_string())),
            IpAddr::V6(ip) if !ip.is_loopback() && !ip.is_multicast() && (ip.segments()[0] & 0xffc0) != 0xfe80 && with_v6.insert(i.name.clone()) => {
                found.push((u8::from(virtual_like), i.name.clone(), 6, ip.to_string()));
            }
            _ => {}
        }
    }
    found.sort();
    found.dedup_by(|a, b| a.3 == b.3);
    let mut out: Vec<Value> = found.iter().filter(|f| f.0 == 0).map(|(_, name, _, ip)| json!({ "ip": ip, "name": name, "virtual": false })).collect();
    if let Some(name) = bonjour_name() {
        out.push(json!({ "ip": name, "name": "bonjour", "virtual": false }));
    }
    out.extend(found.iter().filter(|f| f.0 != 0).map(|(_, name, _, ip)| json!({ "ip": ip, "name": name, "virtual": true })));
    out
}

/// macOS 의 Bonjour 이름(<LocalHostName>.local)입니다. 주소가 바뀌어도 그대로라 폰이 다시 짝을 맺지 않아도 됩니다.
#[cfg(target_os = "macos")]
fn bonjour_name() -> Option<String> {
    static NAME: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();
    NAME.get_or_init(|| {
        let out = std::process::Command::new("/usr/sbin/scutil").args(["--get", "LocalHostName"]).output().ok()?;
        let name = String::from_utf8(out.stdout).ok()?.trim().to_owned();
        (!name.is_empty() && name.len() <= 63 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).then(|| format!("{name}.local"))
    })
    .clone()
}

#[cfg(not(target_os = "macos"))]
fn bonjour_name() -> Option<String> {
    None
}

/// 설정 화면이 보이는 상태입니다.
pub fn status() -> Value {
    with_phone(|p| {
        let devices = p.running.as_ref().and_then(|r| r.shared.devices.lock().ok().map(|d| d.clone())).unwrap_or_else(|| p.saved.devices.clone());
        let live: HashMap<String, usize> = p.running.as_ref().and_then(|r| r.shared.live.lock().ok().map(|l| l.clone())).unwrap_or_default();
        let devices: Vec<Value> = devices
            .iter()
            .map(|d| json!({ "key": d.key, "name": d.name, "paired": d.paired, "seen": d.seen, "online": live.contains_key(&d.key) }))
            .collect();
        json!({
            "enabled": p.saved.enabled,
            "running": p.running.is_some(),
            "port": p.running.as_ref().map_or(p.saved.port, |r| r.port),
            "error": p.error,
            "addresses": addresses(),
            "devices": devices,
        })
    })
}

/// 켜거나 끕니다. 켜짐은 다음에 앱을 켤 때도 이어집니다.
pub fn set_enabled(on: bool) -> Value {
    with_phone(|p| {
        p.saved.enabled = on;
        if on && p.running.is_none() {
            start(p);
        } else if !on && let Some(r) = p.running.take() {
            r.shared.stop.store(true, Ordering::Relaxed);
        }
        store(&p.path, &p.saved);
    });
    status()
}

/// 새 일회용 짝 맺기 토큰을 만들고, 그 주소로 여는 링크와 QR 칸을 돌려줍니다. 켜져 있지 않으면 오류입니다.
pub fn pair(ip: &str) -> Result<Value, String> {
    let (port, shared) = with_phone(|p| p.running.as_ref().map(|r| (r.port, r.shared.clone()))).ok_or("Turn on mobile access first")?;
    let token = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(random_bytes::<18>());
    let until = now_ms() + PAIR_MS;
    *shared.pairing.lock().map_err(|e| e.to_string())? = Some((token.clone(), until));
    let host = if ip.contains(':') { format!("[{ip}]") } else { ip.to_owned() };
    let fragment = json!({ "v": 1, "k": b64().encode(shared.secret.public_key().as_bytes()), "t": token });
    let url = format!("http://{host}:{port}/#p={}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(fragment.to_string()));
    Ok(json!({ "url": url, "expires": until, "qr": qr(&url)? }))
}

/// QR 칸입니다: { size, rows: ["0101…", …] }(1 은 검은 칸).
fn qr(text: &str) -> Result<Value, String> {
    let code = qrcode::QrCode::with_error_correction_level(text.as_bytes(), qrcode::EcLevel::M).map_err(|e| e.to_string())?;
    let size = code.width();
    let colors = code.to_colors();
    let rows: Vec<String> = colors.chunks(size).map(|row| row.iter().map(|c| if *c == qrcode::Color::Dark { '1' } else { '0' }).collect()).collect();
    Ok(json!({ "size": size, "rows": rows }))
}

/// 짝 맺은 기기를 지웁니다. 그 기기의 연결은 곧 끊깁니다.
pub fn forget(key: &str) -> Value {
    with_phone(|p| {
        p.saved.devices.retain(|d| d.key != key);
        if let Some(r) = &p.running
            && let Ok(mut d) = r.shared.devices.lock()
        {
            d.retain(|x| x.key != key);
        }
        store(&p.path, &p.saved);
    });
    status()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tungstenite::Message;

    /// 시험마다 따로 쓰는 임시 폴더입니다(대화 기록 · 첨부).
    fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("herdr-phone-{tag}-{}", hex(&random_bytes::<4>())));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 대화 탭 claude-1a2b3c(t7)의 대화 기록은 dir/claude-1a2b3c.events.jsonl, 첨부는 dir/uploads 에 둡니다.
    fn shared_in(hc: Hc, dir: PathBuf) -> Arc<Shared> {
        let events = dir.join("claude-1a2b3c.events.jsonl");
        Arc::new(Shared {
            secret: SecretKey::from([7u8; 32]),
            devices: Mutex::new(Vec::new()),
            pairing: Mutex::new(None),
            unauthenticated: AtomicUsize::new(0),
            connections: AtomicUsize::new(0),
            live: Mutex::new(HashMap::new()),
            stop: AtomicBool::new(false),
            hc,
            titles: Arc::new(move || {
                // claude-old 는 대화 기록 파일이 없는 중계(이 기능 전에 뜬 대화 탭)입니다.
                HashMap::from([
                    (
                        "claude-1a2b3c".to_owned(),
                        Chat { kind: "claude".to_owned(), title: "Claude: app".to_owned(), events: Some(events.clone()), pane: "p1".to_owned(), session: None },
                    ),
                    (
                        "claude-old".to_owned(),
                        Chat { kind: "claude".to_owned(), title: "Claude: 옛 대화".to_owned(), events: Some(events.with_file_name("claude-old.events.jsonl")), pane: "p2".to_owned(), session: None },
                    ),
                ])
            }),
            open_tab: Arc::new(|_| Ok(())),
            path: None,
            uploads: dir.join("uploads"),
            shared_file: dir.join("shared.json"),
            remote_file: dir.join("remote.json"),
            models: Mutex::new(HashMap::new()),
        })
    }

    #[test]
    fn a_new_chat_opens_a_chat_tab_in_an_existing_folder() {
        let dir = scratch("new");
        let opened = Arc::new(Mutex::new(Vec::<String>::new()));
        let seen = opened.clone();
        let hc: Hc = Arc::new(|_| Ok(r#"{"terminals":[]}"#.into()));
        let mut shared = Arc::try_unwrap(shared_in(hc, dir.clone())).ok().unwrap();
        shared.open_tab = Arc::new(move |args| {
            seen.lock().unwrap().push(args.to_owned());
            Ok(())
        });
        let folder = dir.to_string_lossy().into_owned();
        assert_eq!(new_chat(&shared, &json!({ "agent": "codex", "folder": folder, "task": "테스트 돌려 줘" }))["op"], "done");
        let args: Value = serde_json::from_str(&opened.lock().unwrap()[0]).unwrap();
        assert_eq!(args["mod"], "chat");
        assert_eq!(args["props"]["agent"], "codex");
        assert_eq!(args["props"]["folder"], folder.as_str());
        assert_eq!(args["props"]["task"], "테스트 돌려 줘");
        assert_eq!(new_chat(&shared, &json!({ "agent": "rm", "folder": folder }))["op"], "error");
        assert_eq!(new_chat(&shared, &json!({ "agent": "claude", "folder": "relative/path" }))["op"], "error");
        assert_eq!(new_chat(&shared, &json!({ "agent": "claude", "folder": dir.join("none").to_string_lossy() }))["op"], "error");
        assert_eq!(opened.lock().unwrap().len(), 1);
        let picks = folders(&shared);
        assert!(picks["folders"].as_array().unwrap().iter().any(|f| f["name"] == "홈"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn older_events_come_in_whole_lines_before_the_first_shown() {
        let dir = scratch("older");
        let path = dir.join("a.events.jsonl");
        let line = |n: usize| format!("{{\"k\":\"user\",\"t\":\"{}\",\"at\":{n}}}\n", "가".repeat(400));
        let all: String = (0..2000).map(line).collect();
        std::fs::write(&path, &all).unwrap();
        let (first_batch, first, _, _) = read_events_at(&path, None).unwrap();
        assert!(first > 0 && !first_batch.is_empty());
        let (older, start) = read_events_before(&path, first).unwrap();
        assert!(start < first && !older.is_empty());
        // 앞 묶음의 마지막 사건 바로 다음이 지금 묶음의 첫 사건입니다(빠지거나 겹치지 않음).
        assert_eq!(older.last().unwrap()["at"].as_u64().unwrap() + 1, first_batch[0]["at"].as_u64().unwrap());
        let (oldest, zero) = read_events_before(&path, 0).unwrap();
        assert!(oldest.is_empty() && zero == 0);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn chat_events_are_read_in_whole_lines_from_where_we_left() {
        let dir = scratch("events");
        let path = dir.join("a.events.jsonl");
        assert!(read_events(&path, None).is_none(), "no file yet");
        std::fs::write(&path, "{\"k\":\"user\",\"t\":\"안녕\",\"at\":1}\n{\"k\":\"answer\",\"t\":\"네\",\"at\":2}\n{\"k\":\"tool\"").unwrap();
        let (events, next, restarted) = read_events(&path, None).unwrap();
        assert_eq!(events.len(), 2, "the unfinished last line waits");
        assert!(!restarted);
        let mut file = std::fs::OpenOptions::new().append(true).open(&path).unwrap();
        file.write_all(b",\"t\":\"Read a.rs\",\"at\":3}\n").unwrap();
        let (events, next2, _) = read_events(&path, Some(next)).unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["t"], "Read a.rs");
        let (events, _, _) = read_events(&path, Some(next2)).unwrap();
        assert!(events.is_empty());
        // 중계가 파일을 줄이면 끝부분부터 다시 보냅니다.
        std::fs::write(&path, "{\"k\":\"end\",\"t\":\"\",\"at\":4}\n").unwrap();
        let (events, _, restarted) = read_events(&path, Some(next2)).unwrap();
        assert!(restarted);
        assert_eq!(events[0]["k"], "end");
        assert_eq!(preview(&path).1, Some(4));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn session_files_become_chat_events() {
        assert_eq!(parse_time(Some("1970-01-01T00:00:01.5Z")), 1500);
        assert_eq!(parse_time(Some("2026-12-18T12:05:21.155Z")), 1_797_595_521_155);
        let user = json!({ "type": "user", "timestamp": "2026-12-18T00:00:00Z", "message": { "content": "<system-reminder>숨김</system-reminder>빌드해 줘" } });
        assert_eq!(claude_events(&user)[0]["t"], "빌드해 줘");
        let result = json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "content": "..." }] } });
        assert!(claude_events(&result).is_empty(), "tool results are not messages");
        let side = json!({ "type": "user", "isSidechain": true, "message": { "content": "하위 에이전트 글" } });
        assert!(claude_events(&side).is_empty());
        let answer = json!({ "type": "assistant", "message": { "content": [
            { "type": "text", "text": "했습니다" },
            { "type": "tool_use", "name": "Bash", "input": { "command": "cargo build", "description": "빌드" } },
            { "type": "thinking", "thinking": "..." },
        ] } });
        let e = claude_events(&answer);
        assert_eq!((e.len(), e[0]["k"].as_str(), e[1]["t"].as_str()), (2, Some("answer"), Some("Bash 빌드")));
        let env = json!({ "type": "response_item", "payload": { "type": "message", "role": "user", "content": [{ "type": "input_text", "text": "<environment_context>...</environment_context>" }] } });
        assert!(codex_events(&env).is_empty());
        let ask = json!({ "type": "response_item", "payload": { "type": "message", "role": "user", "content": [{ "type": "input_text", "text": "테스트 돌려 줘" }] } });
        assert_eq!(codex_events(&ask)[0]["k"], "user");
        let call = json!({ "type": "response_item", "payload": { "type": "function_call", "name": "shell", "arguments": "{\"command\":[\"bash\",\"-lc\",\"cargo test\"]}" } });
        assert_eq!(codex_events(&call)[0]["t"], "명령 cargo test");
        let patch = json!({ "type": "response_item", "payload": { "type": "custom_tool_call", "name": "apply_patch", "input": "*** Begin Patch\n*** Update File: src/a.rs\n" } });
        assert_eq!(codex_events(&patch)[0]["t"], "파일 수정 src/a.rs");
        // HERDR 한국어 판: API 호출마다 토큰(use)을 붙여, 폰이 턴 끝에 시간 · 토큰 · 금액을 PC 처럼 적습니다.
        let used = json!({ "type": "assistant", "timestamp": "2026-12-18T12:00:05.000Z", "message": { "id": "msg_1", "model": "claude-opus-5-5",
            "content": [{ "type": "text", "text": "끝" }],
            "usage": { "input_tokens": 10, "cache_read_input_tokens": 1000, "cache_creation_input_tokens": 300, "cache_creation": { "ephemeral_1h_input_tokens": 100 }, "output_tokens": 50 } } });
        let e = claude_events(&used);
        assert_eq!(e[1], json!({ "k": "use", "id": "msg_1", "m": "claude-opus-5-5", "at": parse_time(Some("2026-12-18T12:00:05.000Z")), "un": 10, "r": 1000, "w": 200, "w1": 100, "o": 50 }));
        let synthetic = json!({ "type": "assistant", "message": { "model": "<synthetic>", "content": [{ "type": "text", "text": "x" }], "usage": { "input_tokens": 0 } } });
        assert_eq!(claude_events(&synthetic).len(), 1, "synthetic messages carry no usage");
        let count = json!({ "type": "event_msg", "timestamp": "2026-12-18T12:00:06.000Z", "payload": { "type": "token_count", "info": {
            "last_token_usage": { "input_tokens": 900, "cached_input_tokens": 600, "output_tokens": 40 }, "total_token_usage": { "total_tokens": 5000 } } } });
        assert_eq!(codex_events(&count)[0], json!({ "k": "use", "id": "codex:5000", "m": null, "at": parse_time(Some("2026-12-18T12:00:06.000Z")), "un": 300, "r": 600, "w": 0, "w1": 0, "o": 40 }));
        assert!(codex_events(&json!({ "type": "event_msg", "payload": { "type": "token_count", "info": null } })).is_empty());
        assert!(session_source("claude", "../etc").is_none(), "ids with path parts are refused");
    }

    #[test]
    fn helper_models_come_from_how_they_were_launched() {
        let values = json!({ "chat.roster": { "agents": [{ "kind": "claude", "models": [{ "value": "sonnet", "label": "Sonnet 5.5" }, { "value": "default", "label": "Opus 5.5", "isDefault": true }] }] } });
        let t = |argv: Value| json!({ "argv": argv });
        assert_eq!(launched_model(&t(json!(["claude", "--model", "sonnet", "--effort", "high"])), &values).as_deref(), Some("Sonnet 5.5 · high"));
        assert_eq!(launched_model(&t(json!(["claude", "-p", "일"])), &values).as_deref(), Some("Default"));
        assert_eq!(launched_model(&t(json!(["codex", "-m", "gpt-6.1-terra", "-c", "model_reasoning_effort=low"])), &values).as_deref(), Some("gpt-6.1-terra · low"));
        assert_eq!(launched_model(&t(json!(["zsh"])), &values), None);
        let agent = json!({ "type": "assistant", "message": { "content": [{ "type": "tool_use", "name": "Agent", "input": { "description": "문서 정리", "model": "haiku" } }] } });
        assert_eq!(claude_events(&agent)[0]["t"], "Agent 문서 정리 · haiku");
    }

    /// 폰 요청은 목록으로 쌓여(연달아 눌러도 덮어쓰지 않음) 차례 번호가 늘고, 대화 탭이 아닌 터미널은 거절합니다.
    #[test]
    fn phone_requests_stack_up_for_the_chat_tab() {
        let dir = scratch("remote");
        let hc: Hc = Arc::new(|_| Ok(r#"{"terminals":[{"address":"t7","name":"claude-1a2b3c","state":"live"},{"address":"t9","name":"x","state":"live"}]}"#.into()));
        let shared = shared_in(hc, dir.clone());
        assert_eq!(set_remote(&shared, &json!({ "queue": { "action": "add", "text": "하나" } }), Some("t7".into()))["queue"], "add");
        assert_eq!(set_remote(&shared, &json!({ "queue": { "action": "drop", "id": 3 } }), Some("t7".into()))["op"], "done");
        assert_eq!(set_remote(&shared, &json!({ "model": "sonnet" }), Some("t9".into()))["op"], "error", "not a chat tab");
        let v: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("remote.json")).unwrap()).unwrap();
        let list = v["requests"].as_array().unwrap();
        assert_eq!(list.len(), 2);
        assert!(list[1]["seq"].as_u64() > list[0]["seq"].as_u64());
        assert_eq!((list[0]["pane"].as_str(), list[0]["queue"]["text"].as_str(), list[1]["queue"]["id"].as_u64()), (Some("p1"), Some("하나"), Some(3)));
        assert_eq!(set_remote(&shared, &json!({ "queue": { "action": "rm -rf" } }), Some("t7".into()))["queue"], Value::Null, "unknown actions are dropped");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn upload_names_lose_paths_and_odd_characters() {
        assert_eq!(safe_name("../../etc/passwd"), "passwd");
        assert_eq!(safe_name("C:\\x\\사진 1.jpg"), "사진_1.jpg");
        assert_eq!(safe_name(".hidden"), "hidden");
        assert_eq!(safe_name(""), "file");
        let long = format!("{}.png", "a".repeat(200));
        assert!(safe_name(&long).ends_with(".png") && safe_name(&long).chars().count() <= 80);
    }

    #[test]
    fn only_private_and_local_addresses_may_connect() {
        for ip in ["192.168.0.5", "10.1.2.3", "172.20.10.2", "127.0.0.1", "169.254.1.1", "::1", "fe80::1", "fd00::5", "::ffff:192.168.1.9"] {
            assert!(allowed(ip.parse().unwrap()), "{ip}");
        }
        // CGNAT(100.64/10)은 통신사 쪽 다른 가입자일 수 있어, 이 컴퓨터와 같은 대역일 때만(on_link) 받습니다.
        for ip in ["8.8.8.8", "172.32.0.1", "100.100.1.1", "100.128.0.1", "2001:4860::8888", "::ffff:8.8.8.8"] {
            assert!(!allowed(ip.parse().unwrap()), "{ip}");
        }
    }

    /// tweetnacl 의 nacl.box 와 같은 상자인지 고정 값으로 봅니다(scripts/phone.test.ts 가 같은 값을 tweetnacl 로 봄).
    #[test]
    fn the_box_matches_tweetnacl() {
        let server = SecretKey::from([1u8; 32]);
        let phone = SecretKey::from([2u8; 32]);
        let boxed = SalsaBox::new(&phone.public_key(), &server);
        let sealed = boxed.encrypt(&[3u8; 24].into(), b"herdr".as_slice()).unwrap();
        assert_eq!(hex(&sealed), "93b4e7d2a5ef1b86d58d00059a9ea4eb8b4e0d6b59");
        assert_eq!(hex(phone.public_key().as_bytes()), "ce8d3ad1ccb633ec7b70c17814a5c76ecd029685050d344745ba05870e587d59");
    }

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    /// 폰 쪽처럼 붙어서: 도전 값 → 토큰으로 짝 맺기 → 목록 · 보내기 · 승인 · 잘못된 키 거르기. 같은 토큰은 두 번 못 씀.
    #[test]
    fn a_phone_pairs_with_a_token_then_lists_and_sends() {
        let calls = Arc::new(Mutex::new(Vec::<String>::new()));
        let seen = calls.clone();
        let hc: Hc = Arc::new(move |args: &[&str]| {
            seen.lock().unwrap().push(args.join(" "));
            match args[0] {
                "ls" => Ok(r#"{"terminals":[{"address":"t7","name":"claude-1a2b3c","agent":"claude-code","cwd":"/w/app","state":"live","status":"blocked"},{"address":"t8","name":"x","state":"finished"}]}"#.into()),
                "read" => Ok("screen".into()),
                // 첨부는 받은 내용을 남기고, hc put 처럼 놓인 경로를 JSON 으로 답합니다.
                "put" => {
                    let file = args[4];
                    seen.lock().unwrap().push(format!("put-content {}", std::fs::read_to_string(file).unwrap_or_default()));
                    // 윈도우 경로는 \ 로 나뉘어, 둘 다 잘라 이름만 씁니다(JSON 에 \ 가 들어가지 않게).
                    Ok(format!(r#"{{"bytes":5,"path":"/landed/{}"}}"#, file.rsplit(['/', '\\']).next().unwrap()))
                }
                _ => Ok(String::new()),
            }
        });
        let dir = scratch("pair");
        let shared = shared_in(hc, dir.clone());
        *shared.pairing.lock().unwrap() = Some(("tok".into(), now_ms() + 60_000));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = shared.clone();
        std::thread::spawn(move || {
            for _ in 0..2 {
                let (stream, _) = listener.accept().unwrap();
                let s = server.clone();
                std::thread::spawn(move || handle(stream, s));
            }
        });
        let phone = SecretKey::from([9u8; 32]);
        let connect = |token: &str| -> Option<(tungstenite::WebSocket<tungstenite::stream::MaybeTlsStream<TcpStream>>, Channel)> {
            let (mut ws, _) = tungstenite::connect(format!("ws://127.0.0.1:{port}/ws")).unwrap();
            let hello: Value = serde_json::from_str(&ws.read().unwrap().into_text().unwrap()).unwrap();
            let server_pub: [u8; 32] = b64().decode(hello["k"].as_str().unwrap()).unwrap().try_into().unwrap();
            let boxed = SalsaBox::new(&PublicKey::from(server_pub), &phone);
            let nonce = SalsaBox::generate_nonce(&mut OsRng);
            let body = json!({ "c": hello["c"], "pair": token, "name": "내 폰" }).to_string();
            let sealed = boxed.encrypt(&nonce, body.as_bytes()).unwrap();
            let auth = json!({ "t": "auth", "pub": b64().encode(phone.public_key().as_bytes()), "n": b64().encode(nonce), "b": b64().encode(sealed) });
            ws.send(Message::Text(auth.to_string().into())).unwrap();
            let session = hello["c"].as_str().unwrap().to_owned();
            let mut channel = Channel { boxed, session, mine: "p", theirs: "s", sent: 0, received: 0 };
            let first = ws.read().ok()?.into_text().ok()?;
            let ready = channel.open(&first)?;
            assert_eq!(ready["op"], "ready");
            assert_eq!(ready["name"], "내 폰");
            Some((ws, channel))
        };
        let (mut ws, mut channel) = connect("tok").expect("paired with the token");
        assert_eq!(shared.devices.lock().unwrap()[0].name, "내 폰");
        // 목록 밀어 주기가 사이에 끼므로, 목록을 묻지 않은 요청은 목록이 아닌 첫 답을 봅니다.
        let mut ask = |body: Value| {
            let listing = body["op"] == "list";
            ws.send(Message::Text(channel.seal(body).into())).unwrap();
            loop {
                let reply = channel.open(&ws.read().unwrap().into_text().unwrap()).unwrap();
                if (reply["op"] == "list") == listing {
                    return reply;
                }
            }
        };
        let list = ask(json!({ "op": "list" }));
        assert_eq!(list["items"].as_array().unwrap().len(), 1);
        assert_eq!(list["items"][0]["status"], "blocked");
        assert_eq!(list["items"][0]["folder"], "app");
        assert_eq!(ask(json!({ "op": "send", "t": "t7", "text": "안녕" }))["op"], "done");
        assert_eq!(ask(json!({ "op": "approve", "t": "t7", "allow": true }))["op"], "done");
        assert_eq!(list["items"][0]["title"], "Claude: app");
        assert_eq!(ask(json!({ "op": "approve", "t": "t8", "allow": true }))["op"], "error", "not a chat tab");
        assert_eq!(ask(json!({ "op": "send", "t": "t7", "text": "-h" }))["op"], "done");
        assert_eq!(ask(json!({ "op": "stop", "t": "t7;ls" }))["op"], "error", "a bad address is reported");
        assert_eq!(ask(json!({ "op": "keys", "t": "t7", "keys": ["enter", "rm -rf /"] }))["op"], "done");
        drop(ask);
        let mut next = |body: Option<Value>, want: &str| {
            if let Some(body) = body {
                ws.send(Message::Text(channel.seal(body).into())).unwrap();
            }
            loop {
                let reply = channel.open(&ws.read().unwrap().into_text().unwrap()).unwrap();
                if reply["op"] == want || reply["op"] == "error" {
                    return reply;
                }
            }
        };
        // 대화 탭을 보면 화면 글 대신 대화 기록을 채팅 줄로 받습니다.
        std::fs::write(dir.join("claude-1a2b3c.events.jsonl"), "{\"k\":\"user\",\"t\":\"안녕\",\"at\":1}\n{\"k\":\"answer\",\"t\":\"네\",\"at\":2}\n").unwrap();
        let chat = next(Some(json!({ "op": "watch", "t": "t7" })), "chat");
        assert_eq!(chat["reset"], true, "{chat}");
        assert_eq!(chat["events"][1]["t"], "네");
        // 첨부: 시작 → 조각 → 끝. 다 받으면 hc put 으로 놓고 그 경로를 돌려줍니다.
        assert_eq!(next(Some(json!({ "op": "file-begin", "id": "f1", "name": "../a b.png", "size": 5 })), "file-ok")["op"], "file-ok");
        assert_eq!(next(Some(json!({ "op": "file-part", "id": "f1", "data": b64().encode("hello") })), "file-ack")["got"], 5);
        let landed = next(Some(json!({ "op": "file-end", "id": "f1", "t": "t7" })), "file");
        assert!(landed["path"].as_str().unwrap().starts_with("/landed/") && landed["path"].as_str().unwrap().ends_with("-a_b.png"), "{landed}");
        assert_eq!(std::fs::read_dir(dir.join("uploads")).unwrap().count(), 0, "the received copy is removed after hc put");
        assert_eq!(next(Some(json!({ "op": "file-begin", "id": "f2", "name": "big", "size": MAX_UPLOAD + 1 })), "file-ok")["op"], "error");
        drop(next);
        let log = calls.lock().unwrap().clone();
        assert!(log.contains(&"put-content hello".to_owned()), "{log:?}");
        assert!(log.contains(&"send -- t7 안녕".to_owned()) && log.contains(&"send --force -- t7 /허용".to_owned()) && log.contains(&"keys -- t7 enter".to_owned()) && log.contains(&"send -- t7 -h".to_owned()), "{log:?}");
        // 같은 토큰으로 다른 폰은 짝을 맺지 못합니다(이미 쓴 토큰).
        let other = SecretKey::from([8u8; 32]);
        let (mut ws2, _) = tungstenite::connect(format!("ws://127.0.0.1:{port}/ws")).unwrap();
        let hello: Value = serde_json::from_str(&ws2.read().unwrap().into_text().unwrap()).unwrap();
        let server_pub: [u8; 32] = b64().decode(hello["k"].as_str().unwrap()).unwrap().try_into().unwrap();
        let boxed = SalsaBox::new(&PublicKey::from(server_pub), &other);
        let nonce = SalsaBox::generate_nonce(&mut OsRng);
        let sealed = boxed.encrypt(&nonce, json!({ "c": hello["c"], "pair": "tok" }).to_string().as_bytes()).unwrap();
        ws2.send(Message::Text(json!({ "t": "auth", "pub": b64().encode(other.public_key().as_bytes()), "n": b64().encode(nonce), "b": b64().encode(sealed) }).to_string().into())).unwrap();
        let denied: Value = serde_json::from_str(&ws2.read().unwrap().into_text().unwrap()).unwrap();
        assert_eq!(denied["t"], "denied");
        assert_eq!(shared.devices.lock().unwrap().len(), 1);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// 브라우저로 폰 화면을 보는 시험입니다(손으로 돌림). 가짜 hc 로 목록 · 화면을 주고, 짝 맺기 주소(127.0.0.1)를 찍은 뒤 PHONE_E2E_SECS 초 동안 엽니다.
    /// 앱처럼 모든 주소에서 열리므로, 찍힌 주소의 127.0.0.1 을 이 컴퓨터의 LAN · IPv6 주소로 바꿔 열어도 됩니다.
    /// `PHONE_E2E=6799 cargo test --bin herdr-app phone::tests::serve_for_a_browser -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn serve_for_a_browser() {
        let port: u16 = std::env::var("PHONE_E2E").ok().and_then(|p| p.parse().ok()).unwrap_or(6799);
        let secs: u64 = std::env::var("PHONE_E2E_SECS").ok().and_then(|p| p.parse().ok()).unwrap_or(60);
        let calls = Arc::new(Mutex::new(Vec::<String>::new()));
        let seen = calls.clone();
        // build(t9)는 PHONE_E2E_BLOCK 초(기본 35초) 뒤 입력 필요로 바뀝니다(입력 필요 알림 시험).
        let began = Instant::now();
        let block_after = Duration::from_secs(std::env::var("PHONE_E2E_BLOCK").ok().and_then(|p| p.parse().ok()).unwrap_or(35));
        let hc: Hc = Arc::new(move |args: &[&str]| {
            seen.lock().unwrap().push(args.join(" "));
            match args[0] {
                "ls" => Ok(format!(
                    r#"{{"terminals":[{{"address":"t7","name":"claude-1a2b3c","agent":"claude-code","cwd":"/w/app","state":"live","status":"blocked"}},{{"address":"t9","name":"build","cwd":"/w/web","state":"live","status":"{}"}},{{"address":"t5","name":"claude-old","cwd":"/w/old","state":"live","status":"idle"}},{{"address":"t11","name":"codex-helper","agent":"codex","cwd":"/w/app","state":"live","status":"working","parent":"t7"}}]}}"#,
                    if began.elapsed() > block_after { "blocked" } else { "working" }
                )),
                // 옛 중계(t5)는 중계가 터미널에 쓰는 모양 그대로입니다.
                "read" if args.last() == Some(&"t5") => Ok("Claude 대화 · 이 터미널에 hc send 로 보낸 글은 사용자 메시지로 들어갑니다.\n\n> 빌드 돌려 줘\n  ▸ Bash cargo build\n  ▸ Read Cargo.toml\n\n빌드했습니다.\n\n- 경고 **2개**\n- `cargo test` 도 통과\n  ─ 끝\n".into()),
                "read" => Ok(format!("{} 의 화면입니다\n<b>굵게 아님</b>\n> 허용할까요?", args.last().unwrap())),
                "put" => Ok(format!(r#"{{"bytes":1,"path":"/landed/{}"}}"#, args[4].rsplit(['/', '\\']).next().unwrap())),
                "get" => Ok(r#"{"argv":["codex","-m","gpt-6.1-terra","-c","model_reasoning_effort=low"]}"#.into()),
                _ => Ok(String::new()),
            }
        });
        let dir = scratch("browser");
        // 대화 탭(t7)의 예시 대화 기록입니다: 질문 · 마크다운 답 · 도구 셋 · 승인 대기.
        let sample = [
            json!({ "k": "user", "t": "README 를 정리해 줘", "at": now_ms() - 120_000 }),
            json!({ "k": "tool", "t": "Read README.md", "at": now_ms() - 110_000 }),
            json!({ "k": "tool", "t": "Grep \"설치\"", "at": now_ms() - 100_000 }),
            json!({ "k": "answer", "t": "## 정리한 것\n- 설치 절을 **앞으로** 옮겼습니다.\n- `scripts/install-macos` 를 적었습니다.\n\n```bash\nscripts/install-macos\n```\n<b>굵게 아님</b>", "at": now_ms() - 90_000 }),
            json!({ "k": "end", "t": "", "at": now_ms() - 80_000 }),
            json!({ "k": "user", "t": "커밋해 줘", "at": now_ms() - 60_000 }),
            json!({ "k": "tool", "t": "Bash git status", "at": now_ms() - 50_000 }),
            json!({ "k": "wait", "t": "Bash git commit -m \"docs: 설치 절 정리\"", "at": now_ms() - 40_000 }),
        ];
        std::fs::write(dir.join("claude-1a2b3c.events.jsonl"), sample.iter().map(|e| format!("{e}\n")).collect::<String>()).unwrap();
        // PC 가 내보내는 공유 값입니다: 대화 탭 상태(chat.live) · 대화 목록(chat.index) · 활동 · 계정 사용량 · 모델 순위.
        let fixture = json!({
            "chat.subagents": { "t7": [{ "key": "e1", "name": "문서 검토", "model": "haiku" }] },
            "chat.live": { "p1": {
                "kind": "claude", "model": "opus", "modelLabel": "Opus 5.5", "models": [{ "value": "opus", "label": "Opus 5.5" }, { "value": "sonnet", "label": "Sonnet 5.5" }],
                "effort": "high", "efforts": [{ "value": "high", "label": "높음" }, { "value": "max", "label": "최대" }],
                "mode": "default", "modes": [{ "value": "default", "label": "묻기" }, { "value": "auto", "label": "자동" }], "context": 42, "busy": true,
                "queue": [{ "id": 5, "text": "이것도 부탁해", "files": 0 }], "queuePaused": false,
                "busySince": now_ms() - 254_000, "tasks": [{ "id": "task-1", "kind": "local_bash", "description": "시험 서버 띄우기", "started": now_ms() - 117_000, "stopping": false }],
            } },
            "chat.index": { "folder": "/w", "at": now_ms(), "sections": [{ "kind": "claude", "groups": [
                { "name": "WORK", "archived": false, "items": [{ "id": "aaaaaaaa-1111-2222", "title": "지난 대화 하나", "at": now_ms() - 3_600_000 }] },
                { "name": null, "archived": true, "items": [{ "id": "bbbbbbbb-3333-4444", "title": "보관한 대화", "at": now_ms() - 86_400_000 }] },
            ] }] },
            "chat.activity": [{ "kind": "done", "title": "Claude: 지난 대화 하나", "preview": "정리를 마쳤습니다", "at": now_ms() - 3_600_000, "agent": "claude", "session": "aaaaaaaa-1111-2222", "folder": "/w" }],
            "chat.accounts": { "accounts": { "claude": { "email": "me@example.com", "plan": "Max" } }, "usage": { "claude": [{ "label": "Weekly", "percent": 100, "resets": now_ms() + 86_400_000 }] } },
            "chat.model-priority-auto": { "explore": { "need": 80, "got": 20 }, "turns": 12, "delegations": 3,
                "tiers": [{ "id": "heavy", "exploring": true, "next": "gpt-x", "order": [{ "name": "GPT X", "id": "gpt-x", "kind": "codex", "delegations": 0 }] }] },
        });
        std::fs::write(dir.join("shared.json"), fixture.to_string()).unwrap();
        // 지난 대화의 Claude 세션 파일입니다. HOME 을 시험 폴더로 돌렸을 때만 씁니다(진짜 ~/.claude 는 건드리지 않음).
        let home = crate::mods::home();
        if home.to_string_lossy().contains("phone-e2e") {
            let project = home.join(".claude").join("projects").join("-w");
            std::fs::create_dir_all(&project).unwrap();
            let lines = [
                json!({ "type": "user", "cwd": "/w", "timestamp": "2026-12-18T01:00:00Z", "message": { "content": "문서 정리해 줘" } }),
                json!({ "type": "assistant", "timestamp": "2026-12-18T01:00:05Z", "message": { "content": [{ "type": "tool_use", "name": "Read", "input": { "file_path": "README.md" } }] } }),
                json!({ "type": "user", "timestamp": "2026-12-18T01:00:06Z", "message": { "content": [{ "type": "tool_result", "content": "..." }] } }),
                json!({ "type": "assistant", "timestamp": "2026-12-18T01:00:09Z", "message": { "content": [{ "type": "text", "text": "## 정리했습니다\n- 목차를 **고쳤습니다**." }] } }),
            ];
            std::fs::write(project.join("aaaaaaaa-1111-2222.jsonl"), lines.iter().map(|l| format!("{l}\n")).collect::<String>()).unwrap();
        }
        let mut shared = Arc::try_unwrap(shared_in(hc, dir)).ok().unwrap();
        let opened = calls.clone();
        shared.open_tab = Arc::new(move |args| {
            opened.lock().unwrap().push(format!("tab.new {args}"));
            Ok(())
        });
        let shared = Arc::new(shared);
        *shared.pairing.lock().unwrap() = Some(("tok".into(), now_ms() + 600_000));
        // 앱과 같이 IPv4 · IPv6 로 엽니다(같은 네트워크 주소만 받음). 127.0.0.1 · [::1] · 이 컴퓨터의 LAN 주소로 열어 봅니다.
        for listener in bind_all(port).unwrap() {
            let server = shared.clone();
            std::thread::spawn(move || accept_loop(listener, server));
        }
        let fragment = json!({ "v": 1, "k": b64().encode(shared.secret.public_key().as_bytes()), "t": "tok" });
        println!("URL http://127.0.0.1:{port}/#p={}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(fragment.to_string()));
        std::thread::sleep(Duration::from_secs(secs));
        println!("CALLS {:?}", calls.lock().unwrap().iter().filter(|c| !c.starts_with("ls") && !c.starts_with("read")).collect::<Vec<_>>());
        println!("DEVICES {:?}", shared.devices.lock().unwrap().iter().map(|d| d.name.clone()).collect::<Vec<_>>());
        let remote: Value = std::fs::read_to_string(&shared.remote_file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        let summary: Vec<String> = remote["requests"].as_array().into_iter().flatten().map(|r| {
            let q = &r["queue"];
            if q.is_object() { format!("queue:{}:{}:{}", q["action"].as_str().unwrap_or(""), q["id"], q["text"].as_str().unwrap_or("")) } else { format!("model:{} stop:{}", r["model"], r["stopTask"]) }
        }).collect();
        println!("REMOTE {summary:?}");
    }

    #[test]
    fn messages_stay_in_their_session_and_direction() {
        let (a, b) = (SecretKey::from([1u8; 32]), SecretKey::from([2u8; 32]));
        let mut server = Channel::server(SalsaBox::new(&b.public_key(), &a), &[5u8; 32]);
        let mut phone = Channel { boxed: SalsaBox::new(&a.public_key(), &b), session: b64().encode([5u8; 32]), mine: "p", theirs: "s", sent: 0, received: 0 };
        let from_phone = phone.seal(json!({ "op": "list" }));
        let from_server = server.seal(json!({ "op": "ready" }));
        // 앱이 보낸 메시지를 앱에 되돌려 보내도 받지 않습니다.
        assert!(server.open(&from_server).is_none());
        assert!(server.open(&from_phone).is_some());
        assert!(server.open(&from_phone).is_none(), "the same message twice");
        // 다른 연결(다른 도전 값)의 메시지도 받지 않습니다.
        let mut other = Channel::server(SalsaBox::new(&b.public_key(), &a), &[6u8; 32]);
        assert!(other.open(&from_phone).is_none());
        assert_eq!(phone.open(&from_server).unwrap()["op"], "ready");
    }

    /// 같은 포트를 IPv4 · IPv6 둘 다로 열어, 127.0.0.1 과 ::1 로 모두 붙는지 봅니다.
    #[test]
    fn one_port_takes_ipv4_and_ipv6() {
        let port = TcpListener::bind((Ipv6Addr::LOCALHOST, 0)).unwrap().local_addr().unwrap().port();
        let listeners = bind_all(port).unwrap();
        assert!(TcpStream::connect(("127.0.0.1", port)).is_ok());
        assert!(TcpStream::connect(("::1", port)).is_ok());
        drop(listeners);
    }

    #[test]
    fn ipv6_on_the_same_prefix_counts_as_the_same_network() {
        let mine: Ipv6Addr = "2001:e60:9571:e561:4c5:eaa8:e660:639".parse().unwrap();
        assert!(same_prefix(mine, "2001:e60:9571:e561::1".parse().unwrap(), 64));
        assert!(!same_prefix(mine, "2001:e60:9571:e562::1".parse().unwrap(), 64));
        assert!(!same_prefix(mine, "2001:4860::8888".parse().unwrap(), 64));
        assert!(!same_prefix(mine, "::1".parse().unwrap(), 0));
        assert!(!on_link("::ffff:8.8.8.8".parse().unwrap()));
    }

    #[test]
    fn targets_and_keys_are_limited() {
        assert!(valid_target("t7") && valid_target("claude-1a2b3c") && valid_target("mac/t7"));
        assert!(!valid_target("-rf") && !valid_target("a b") && !valid_target("t7;ls"));
        assert!(allowed_key("enter") && allowed_key("1") && !allowed_key("rm") && !allowed_key("ctrl+d"));
    }

    #[test]
    fn the_pairing_qr_holds_the_link() {
        let q = qr("http://192.168.0.5:6790/#p=abc").unwrap();
        let size = q["size"].as_u64().unwrap() as usize;
        assert!(size >= 21);
        assert_eq!(q["rows"].as_array().unwrap().len(), size);
    }
}

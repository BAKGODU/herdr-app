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
//! - https(설정에서 고르면 켬): 같은 포트에서 첫 바이트로 TLS 를 가려 받습니다(src/phone/tls.rs). 이 컴퓨터가 만든 인증 기관(CA)을
//!   기기에 설치하면 페이지가 https 로 옮기고, 웹 푸시로 입력 필요 · 작업 끝을 알립니다(src/phone/push.rs).
//! - 퍼블릭 접근(고르면 켬): 같은 네트워크 밖에서도 붙게 임시 주소를 엽니다(src/phone/public.rs).
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine as _;
use crypto_box::aead::{Aead, AeadCore, OsRng};
use crypto_box::{PublicKey, SalsaBox, SecretKey};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

mod public;
mod push;
mod tls;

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
/// 연결하고 이 안에 요청 머리(TLS 핸드셰이크 포함)를 다 받지 못하면 닫습니다.
const HEAD_WITHIN: Duration = Duration::from_secs(10);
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
/// 대화 기록을 앞쪽으로 읽을 때 한 번에 보낼 양입니다. 글(질문 · 답) 수나, 도구처럼 글이 아닌 줄 수나, 글자 크기 중 하나가 차면 멈춥니다.
/// 파일 크기로만 자르면 화면에 안 보이는 도구 출력 · 그림이 많은 대화는 글이 거의 나오지 않습니다.
const BATCH_MESSAGES: usize = 20;
const BATCH_ROWS: usize = 200;
const BATCH_TEXT: usize = 1024 * 1024;
/// 보일 것이 없어도 한 번에 읽는 한도입니다. 여기서 멈추면 폰이 이어서 더 달라고 합니다.
const BATCH_BYTES: u64 = 128 * 1024 * 1024;
/// 첨부 한 개의 최대 크기와, 한 연결에서 동시에 받는 첨부 수입니다.
const MAX_UPLOAD: u64 = 25 * 1024 * 1024;
const MAX_UPLOADS: usize = 4;

/// 폰 화면(한글)과 그 화면이 쓰는 암호 라이브러리입니다. 외부 스크립트(CDN)는 쓰지 않습니다.
const PAGE: &str = include_str!("phone/page.html");
const NACL: &str = include_str!("phone/nacl-fast.min.js");
/// 짝 없는 https 화면의 "QR 찍기" 가 카메라 화면에서 QR 을 읽는 jsQR 1.4.0(Apache-2.0)입니다. 누를 때만 불러옵니다.
const JSQR: &str = include_str!("phone/jsqr.js");
/// https 페이지의 서비스 워커(웹 푸시를 받아 알림을 띄움)와, 홈 화면에 추가할 때 쓰는 앱 정보입니다.
const SERVICE_WORKER: &str = include_str!("phone/sw.js");
// HERDR 한국어 판: 홈 화면 · 알림 아이콘은 바탕색으로 꽉 채운 정사각형입니다(src/phone/icon-<크기>.png, scripts/icons/square-icon.swift 로 만듦).
// 아이폰 홈 화면 · 애플워치는 자기 모양을 씌우므로, 둥근 모서리 · 투명 여백이 있는 그림(/icon.png)은 모서리가 검게 채워져 다르게 보입니다.
const MANIFEST: &str = r##"{"name":"Herdr","short_name":"Herdr","start_url":"/","scope":"/","display":"standalone","background_color":"#16171d","theme_color":"#16171d","icons":[{"src":"/icon-192.png","sizes":"192x192","type":"image/png"},{"src":"/icon-512.png","sizes":"512x512","type":"image/png"}]}"##;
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

/// 아직 안 연 대화 탭(창 id)을 컴퓨터에서 켭니다. 앱은 `herdr-app do pane.start`, 시험은 기록만 합니다. 답을 기다리지 않습니다.
type Wake = Arc<dyn Fn(&str) + Send + Sync>;

fn default_wake() -> Wake {
    Arc::new(|pane: &str| {
        let args = json!({ "pane": pane }).to_string();
        let _ = std::thread::Builder::new().name("phone-wake".into()).spawn(move || {
            let Ok(exe) = std::env::current_exe() else { return };
            match std::process::Command::new(exe).args(["do", "pane.start", &args]).stdin(std::process::Stdio::null()).output() {
                Ok(out) if out.status.success() => {}
                Ok(out) => tracing::warn!("phone: pane.start {args}: {}", String::from_utf8_lossy(&out.stderr).trim()),
                Err(e) => tracing::warn!("phone: pane.start {args}: {e}"),
            }
        });
    })
}

/// 이 앱이 켜진 시각(ms)입니다. 이보다 먼저 내보낸 대화 탭 상태(chat.live)는 지난번 앱의 값이라, 그 탭은 아직 돌지 않습니다.
static APP_STARTED: AtomicU64 = AtomicU64::new(0);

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
    /// HERDR 한국어 판: 그 중계가 알아듣는 터미널 명령(allow · answer 등)입니다. 옛 중계는 비어 있어, 허용 · 답을 글로 넘기지 않게 막습니다.
    caps: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Device {
    /// 폰 공개키(base64)입니다. 기기를 알아보는 값입니다.
    pub key: String,
    pub name: String,
    pub paired: u64,
    pub seen: u64,
    /// 웹 푸시 구독입니다(https 로 연 기기가 알림 켜기를 눌렀을 때).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub push: Option<push::PushSub>,
    /// HERDR 한국어 판: 짝을 맺은 주소(포트 뺀 이름, 예: `<이름>.local` · `192.168.0.5`)입니다.
    /// 기기 키는 브라우저가 주소마다 따로 두므로, IP 로 맺은 기기는 네트워크가 바뀌면 다시 짝을 맺습니다(설정 화면 · 진단에 보임).
    /// 브라우저가 보낸 Host 그대로라 표시용이고, 인증에는 쓰지 않습니다.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
}

/// HERDR 한국어 판: 요청 머리의 Host 에서 포트를 뺀 이름입니다(IPv6 는 대괄호째). 짝 기록에 남기는 값입니다.
/// Host 는 상대가 보내는 값이라 모양이 맞을 때만 씁니다: `[IPv6]:포트` · `[IPv6]` · `이름:포트` · `이름`.
/// 빈 이름, 대괄호 없는 IPv6(콜론 둘 이상), 대괄호 뒤의 다른 글자, 숫자 아닌 포트는 버립니다.
fn host_only(host: &str) -> Option<String> {
    let digits = |p: &str| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit());
    if let Some(rest) = host.strip_prefix('[') {
        let (ip, tail) = rest.split_once(']')?;
        return (!ip.is_empty() && (tail.is_empty() || tail.strip_prefix(':').is_some_and(digits))).then(|| format!("[{ip}]"));
    }
    let name = match host.split_once(':') {
        None => host,
        Some((name, port)) if digits(port) => name,
        Some(_) => return None,
    };
    (!name.is_empty()).then(|| name.to_owned())
}

#[derive(Serialize, Deserialize, Default)]
struct Saved {
    secret: String,
    port: u16,
    enabled: bool,
    devices: Vec<Device>,
    /// https 를 켰는지, 그때 만든 인증 기관과 웹 푸시 VAPID 키(PKCS#8 base64)입니다. 끄더라도 지우지 않아 다시 켜면 기기에 다시 설치하지 않습니다.
    #[serde(default)]
    https: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    ca: Option<tls::Ca>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    vapid: Option<String>,
    /// 퍼블릭 접근을 켤 때 열어 두는 시간(분)입니다. 0 은 끌 때까지입니다.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    public_minutes: Option<u32>,
    /// 퍼블릭 접근을 켜 두었으면 닫을 시각(ms, 0 은 끌 때까지)입니다. 앱을 다시 켜면 이어 엽니다. 없으면 꺼짐입니다.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    public_until: Option<u64>,
}

impl Saved {
    fn public_minutes(&self) -> u32 {
        self.public_minutes.filter(|m| public::MINUTES.contains(m)).unwrap_or(public::DEFAULT_MINUTES)
    }
}

/// https 를 켠 서버의 인증 기관과, 발급해 둔 서버 인증서(주소가 바뀌면 다시 발급)입니다.
struct TlsState {
    ca: tls::Ca,
    /// 서버 인증서에 넣는 이름(macOS 의 Bonjour 이름 <이름>.local)입니다.
    names: Vec<String>,
    issued: Mutex<Option<tls::Issued>>,
}

impl TlsState {
    /// 접속한 주소가 든 TLS 설정입니다. 없거나 갱신할 때면 다시 발급합니다.
    fn config_for(&self, local: IpAddr) -> Option<Arc<rustls::ServerConfig>> {
        let mut issued = self.issued.lock().ok()?;
        // 이름 제약 밖 주소(루프백 등)로 붙었으면 .local 이름으로 맞추므로 주소는 보지 않고, 갱신할 때만 다시 발급합니다.
        if let Some(i) = issued.as_ref().filter(|i| !i.stale() && (i.fits(local) || !tls::covered(local))) {
            return Some(i.config.clone());
        }
        match tls::issue_for(&self.ca, local, &self.names) {
            Ok(i) => {
                let config = i.config.clone();
                *issued = Some(i);
                Some(config)
            }
            Err(e) => {
                tracing::warn!("mobile https: could not issue a certificate: {e}");
                None
            }
        }
    }
}

/// 웹 푸시 하나를 보내는 함수입니다. 앱은 push::send, 시험은 기록만 합니다.
type PushSend = Arc<dyn Fn(&push::PushSub, &[u8], &str) -> push::Sent + Send + Sync>;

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
    wake: Wake,
    /// 창 id → 마지막으로 켜 달라고 한 시각(ms)입니다. 켜지는 동안 거듭 부탁하지 않습니다.
    woken: Mutex<HashMap<String, u64>>,
    /// 앱이 켜진 시각(ms, APP_STARTED)입니다.
    app_started: u64,
    path: Option<PathBuf>,
    /// 폰이 올린 첨부를 hc put 으로 넘기기 전에 잠깐 두는 폴더입니다.
    uploads: PathBuf,
    /// 앱의 공유 값 파일(shared.json)과, 폰이 바꾼 대화 탭 설정을 대화 탭에 넘기는 파일(data/phone/remote.json)입니다.
    shared_file: PathBuf,
    remote_file: PathBuf,
    /// 하위 터미널의 실행 모델(hc get 의 실행 인자에서 읽음)입니다. 실행 인자는 바뀌지 않아 한 번만 읽습니다.
    models: Mutex<HashMap<String, Option<String>>>,
    /// https(고르면 켬)입니다. 꺼져 있으면 TLS 연결은 받지 않습니다.
    tls: Option<TlsState>,
    /// 웹 푸시 VAPID 키(PKCS#8)와 보내는 함수입니다.
    vapid: Option<Vec<u8>>,
    send_push: PushSend,
    /// 화면을 보고 있는 연결 수(기기 공개키 → 수)입니다. 보고 있는 기기에는 푸시를 보내지 않습니다.
    visible: Mutex<HashMap<String, usize>>,
    /// HERDR 한국어 판: 기기마다 마지막으로 화면을 본 뒤 알린 터미널입니다(기기 공개키 → 터미널 주소). 앱 아이콘 배지는 이 수입니다.
    /// 한 대화가 여러 번 끝나도 한 번만 세고, 기기가 화면을 보면 비웁니다.
    unseen: Mutex<HashMap<String, std::collections::HashSet<String>>>,
    /// 퍼블릭 접근(임시 주소)의 상태입니다.
    public: public::Slot,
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
    // 퍼블릭 접근의 임시 주소에서 맺은 기기는 그 주소가 사라지면 쓸 수 없습니다. 앱이 갑자기 끝나 남은 기록을 지웁니다.
    saved.devices.retain(|d| !d.host.as_deref().is_some_and(public::is_public));
    one_per_browser(&mut saved.devices);
    saved
}

/// HERDR 한국어 판: 알림 주소(endpoint)는 브라우저마다 하나라, 주소가 같은 기기는 QR 을 다시 찍기 전의 자기 기록입니다.
/// 남겨 두면 그 수만큼 같은 알림이 가므로 가장 최근에 붙은 것만 둡니다.
fn one_per_browser(devices: &mut Vec<Device>) {
    let mut latest = HashMap::<String, (u64, String)>::new();
    for d in devices.iter() {
        let Some(p) = &d.push else { continue };
        if latest.get(&p.endpoint).is_none_or(|(seen, _)| *seen <= d.seen) {
            latest.insert(p.endpoint.clone(), (d.seen, d.key.clone()));
        }
    }
    devices.retain(|d| d.push.as_ref().is_none_or(|p| latest[&p.endpoint].1 == d.key));
}

/// 저장합니다. 비밀키(서버 키 · 인증 기관 · 푸시 키)가 들어 있어 유닉스에서는 처음부터 0600 으로 만듭니다(쓴 뒤 바꾸면 그사이 읽힐 수 있음).
/// 다 썼으면 true 입니다.
fn store(path: &PathBuf, saved: &Saved) -> bool {
    let Ok(text) = serde_json::to_string_pretty(saved) else { return false };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let tmp = path.with_extension("json.tmp");
    let _ = std::fs::remove_file(&tmp);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let written = options.open(&tmp).and_then(|mut f| {
        f.write_all(text.as_bytes())?;
        f.sync_all()
    });
    written.is_ok() && std::fs::rename(&tmp, path).is_ok()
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

/// 앱이 켜질 때(창 · mod 보다 먼저) 부릅니다. 지난번에 켜 두었으면 다시 엽니다.
pub fn start_if_enabled() {
    APP_STARTED.store(now_ms(), Ordering::Relaxed);
    with_phone(|p| {
        if p.saved.enabled && p.running.is_none() {
            start(p);
        }
    });
    resume_public();
}

/// 켜 둔 퍼블릭 접근을 새 서버에서 이어 엽니다(주소는 새로 받음). 정한 시간이 지났거나 열 수 없으면 꺼짐으로 적습니다.
fn resume_public() {
    let kept = with_phone(|p| Some((p.running.as_ref()?.shared.clone(), p.saved.public_until?, p.saved.public_minutes())));
    let Some((shared, until, minutes)) = kept else { return };
    if !public::Span::left(minutes, until).is_some_and(|span| public::open(&shared, span)) {
        with_phone(|p| {
            p.saved.public_until = None;
            store(&p.path, &p.saved);
        });
    }
}

/// https 를 켰으면 인증 기관 · VAPID 키를 (없으면 만들어) 준비합니다. 만든 것은 저장합니다.
fn prepare_https(p: &mut Phone) -> Result<(TlsState, Vec<u8>), String> {
    let mut changed = false;
    if p.saved.ca.is_none() {
        let host = bonjour_name().map(|n| n.trim_end_matches(".local").to_owned()).unwrap_or_default();
        p.saved.ca = Some(tls::new_ca(&host)?);
        changed = true;
    }
    let vapid = match p.saved.vapid.as_deref().and_then(|v| b64().decode(v).ok()).filter(|k| push::vapid_public(k).is_some()) {
        Some(k) => k,
        None => {
            let k = push::new_vapid()?;
            p.saved.vapid = Some(b64().encode(&k));
            changed = true;
            k
        }
    };
    // 만든 키를 저장하지 못하면 https 를 켜지 않습니다(다음에 켤 때 새 인증 기관이 되어 기기마다 다시 설치해야 함).
    if changed && !store(&p.path, &p.saved) {
        return Err(format!("could not save {}", p.path.display()));
    }
    let ca = p.saved.ca.clone().ok_or("no CA")?;
    Ok((TlsState { ca, names: bonjour_name().into_iter().collect(), issued: Mutex::new(None) }, vapid))
}

fn start(p: &mut Phone) {
    // HERDR 한국어 판: https 는 늘 켭니다. 기기는 https 화면에서만 짝을 맺습니다(기기 키를 WebCrypto 로 두려면 https 가 필요).
    let (tls_state, vapid) = match prepare_https(p) {
        Ok((t, v)) => (Some(t), Some(v)),
        Err(e) => {
            p.error = Some(format!("https: {e}"));
            (None, None)
        }
    };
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
        wake: default_wake(),
        woken: Mutex::new(HashMap::new()),
        app_started: APP_STARTED.load(Ordering::Relaxed),
        path: Some(p.path.clone()),
        uploads: crate::mods::app_dir().join("data").join("phone").join("uploads"),
        shared_file: crate::mods::app_dir().join("shared.json"),
        remote_file: crate::mods::app_dir().join("data").join("phone").join("remote.json"),
        models: Mutex::new(HashMap::new()),
        tls: tls_state,
        vapid,
        send_push: Arc::new(push::send),
        visible: Mutex::new(HashMap::new()),
        unseen: Mutex::new(HashMap::new()),
        public: public::Slot::default(),
    });
    let https = shared.tls.is_some();
    match serve(p.saved.port, shared.clone()) {
        Ok(port) => {
            if https {
                let watched = shared.clone();
                let _ = std::thread::Builder::new().name("phone-push".into()).spawn(move || push_watch(&watched));
            }
            p.running = Some(Running { port, shared });
            if https {
                p.error = None;
            }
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
                    std::thread::spawn(move || accept_loop(listener, shared, None));
                }
                return Ok(port);
            }
            Err(e) => last = format!("port {port}: {e}"),
        }
    }
    Err(format!("could not open a port for browser access: {last}"))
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

/// 연결을 받습니다. tunnel 이 있으면 퍼블릭 접근의 루프백 포트이고, 연결 수를 같은 네트워크의 것과 따로 셉니다
/// (인터넷에서 연결을 쌓아도 같은 네트워크의 기기는 그대로 붙음).
fn accept_loop(listener: TcpListener, shared: Arc<Shared>, tunnel: Option<Arc<public::Tunnel>>) {
    fn count<'a>(shared: &'a Shared, tunnel: Option<&'a Arc<public::Tunnel>>) -> &'a AtomicUsize {
        tunnel.map_or(&shared.connections, |t| &t.connections)
    }
    while !shared.stop.load(Ordering::Relaxed) && !tunnel.as_ref().is_some_and(|t| t.stopped()) {
        match listener.accept() {
            Ok((stream, peer)) => {
                let local = stream.local_addr().ok().map(|a| a.ip());
                if via_tailscale(local) || (!allowed(peer.ip()) && !on_link(peer.ip())) {
                    continue;
                }
                let open = count(&shared, tunnel.as_ref());
                if open.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
                    open.fetch_sub(1, Ordering::SeqCst);
                    continue;
                }
                let _ = stream.set_nonblocking(false);
                let (worker, via) = (shared.clone(), tunnel.clone());
                let spawned = std::thread::Builder::new().name("phone".into()).spawn(move || {
                    handle(stream, worker.clone(), via.clone());
                    count(&worker, via.as_ref()).fetch_sub(1, Ordering::SeqCst);
                });
                if spawned.is_err() {
                    open.fetch_sub(1, Ordering::SeqCst);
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

/// HERDR 한국어 판: 폰의 변경 사항 보기입니다. git 을 셸 없이 불러 파일 목록(status)과 HEAD 와의 차이(diff)를 돌려줍니다.
/// diff 는 200KB 까지 보내고 넘으면 잘랐다고(cut) 알립니다. 색 · 외부 diff 도구 · 잠금 파일은 쓰지 않습니다.
const DIFF_LIMIT: usize = 200_000;

fn git_changes(cwd: &str) -> Result<(String, String, bool), String> {
    let git = |args: &[&str]| {
        std::process::Command::new("git")
            .arg("-C")
            .arg(cwd)
            .args(["-c", "core.quotepath=off", "--no-optional-locks"])
            .args(args)
            .env("GIT_OPTIONAL_LOCKS", "0")
            .output()
            .map_err(|e| format!("git: {e}"))
    };
    let status = git(&["status", "--porcelain=v1", "-uall"])?;
    if !status.status.success() {
        return Err(crate::i18n::tr("This folder isn't a git repository, so there are no changes to show."));
    }
    let diff = git(&["diff", "HEAD", "--no-color", "--no-ext-diff"])?;
    let mut text = String::from_utf8_lossy(&diff.stdout).into_owned();
    let cut = text.len() > DIFF_LIMIT;
    if cut {
        let mut end = DIFF_LIMIT;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
    }
    Ok((String::from_utf8_lossy(&status.stdout).into_owned(), text, cut))
}

/// HERDR 한국어 판: 이 컴퓨터의 Tailscale 주소로 들어온 연결인지 봅니다. 브라우저로 보기는 같은 네트워크 안에서만 쓰므로 이 연결은 받지 않습니다.
/// Tailscale 은 조정 · 중계 서버를 거치는 VPN 이라, Tailscale 주소(IPv4 100.64/10 · IPv6 ULA)로 들어온 연결을 사설 주소로 보지 않습니다.
fn via_tailscale(local: Option<IpAddr>) -> bool {
    match local {
        Some(IpAddr::V6(v6)) if v6.to_ipv4_mapped().is_none() => tailscale_v6(v6),
        _ => {
            let Some(local) = local.and_then(v4_of) else { return false };
            if !cgnat(local) {
                return false;
            }
            let ifaces: Vec<(String, Ipv4Addr, Ipv4Addr)> = if_addrs::get_if_addrs()
                .unwrap_or_default()
                .into_iter()
                .filter_map(|i| match i.addr {
                    if_addrs::IfAddr::V4(a) => Some((i.name, a.ip, a.netmask)),
                    _ => None,
                })
                .collect();
            via_tailscale_in(local, &ifaces)
        }
    }
}

fn v4_of(ip: IpAddr) -> Option<Ipv4Addr> {
    match ip {
        IpAddr::V4(v4) => Some(v4),
        IpAddr::V6(v6) => v6.to_ipv4_mapped(),
    }
}

/// 100.64.0.0/10(통신사 CGNAT 대역, Tailscale 도 씀)입니다.
fn cgnat(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    o[0] == 100 && (o[1] & 0xc0) == 64
}

/// 인터페이스(이름 · 주소 · 넷마스크)가 Tailscale 인지 봅니다. macOS · Linux 는 100.64/10 을 /32 로, 윈도우는 이름이 Tailscale 인 어댑터로 잡습니다.
/// 통신사 CGNAT 를 나눠 쓰는 테더링(/32 가 아니고 이름도 Tailscale 이 아님)은 여기에 들지 않아 그대로 받습니다.
fn tailscale_iface(name: &str, ip: Ipv4Addr, mask: Ipv4Addr) -> bool {
    cgnat(ip) && (mask == Ipv4Addr::BROADCAST || name.to_ascii_lowercase().contains("tailscale"))
}

/// Tailscale 의 IPv6 대역(fd7a:115c:a1e0::/48)입니다. ULA 라 `allowed` 가 사설 주소로 받으므로 따로 뺍니다.
fn tailscale_v6(ip: Ipv6Addr) -> bool {
    let s = ip.segments();
    s[0] == 0xfd7a && s[1] == 0x115c && s[2] == 0xa1e0
}

fn via_tailscale_in(local: Ipv4Addr, ifaces: &[(String, Ipv4Addr, Ipv4Addr)]) -> bool {
    ifaces.iter().any(|(name, ip, mask)| *ip == local && tailscale_iface(name, *ip, *mask))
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

/// 연결 하나입니다: 평문(http) 또는 TLS(https). 읽기 · 쓰기 시간 제한은 밑의 TCP 소켓에 겁니다.
enum Conn {
    Plain(TcpStream),
    Tls(Box<rustls::StreamOwned<rustls::ServerConnection, TcpStream>>),
}

impl Conn {
    fn tcp(&self) -> &TcpStream {
        match self {
            Conn::Plain(s) => s,
            Conn::Tls(t) => &t.sock,
        }
    }

    fn secure(&self) -> bool {
        matches!(self, Conn::Tls(_))
    }
}

impl Read for Conn {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        match self {
            Conn::Plain(s) => s.read(buf),
            Conn::Tls(t) => t.read(buf),
        }
    }
}

impl Write for Conn {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        match self {
            Conn::Plain(s) => s.write(buf),
            Conn::Tls(t) => t.write(buf),
        }
    }

    fn flush(&mut self) -> std::io::Result<()> {
        match self {
            Conn::Plain(s) => s.flush(),
            Conn::Tls(t) => t.flush(),
        }
    }
}

/// 먼저 읽어 둔 요청 머리를 다시 내주고, 그 뒤로는 연결을 그대로 읽습니다(WebSocket 핸드셰이크가 머리부터 읽음).
struct Replay {
    head: Vec<u8>,
    pos: usize,
    inner: Conn,
}

impl Replay {
    fn set_read_timeout(&self, d: Option<Duration>) -> std::io::Result<()> {
        self.inner.tcp().set_read_timeout(d)
    }
}

impl Read for Replay {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.pos < self.head.len() {
            let n = buf.len().min(self.head.len() - self.pos);
            buf[..n].copy_from_slice(&self.head[self.pos..self.pos + n]);
            self.pos += n;
            return Ok(n);
        }
        self.inner.read(buf)
    }
}

impl Write for Replay {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.inner.write(buf)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}

/// IPv4 를 담은 IPv6 주소(::ffff:a.b.c.d)는 IPv4 로 봅니다.
fn unmap(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(ip, IpAddr::V4),
        v4 => v4,
    }
}

/// 받은 요청 머리입니다.
struct Head {
    bytes: Vec<u8>,
    method: String,
    path: String,
    upgrade: bool,
    host: Option<String>,
    origin: Option<String>,
}

/// 요청 머리를 끝(빈 줄)까지 읽습니다. 머리 뒤에 같이 읽힌 바이트도 bytes 에 남습니다(WebSocket 은 Replay 로 다시 읽음).
fn read_head(conn: &mut Conn) -> Option<Head> {
    let mut bytes = Vec::new();
    let mut chunk = [0u8; 4096];
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let n = conn.read(&mut chunk).ok()?;
        if n == 0 {
            return None;
        }
        bytes.extend_from_slice(&chunk[..n]);
        let mut headers = [httparse::EMPTY_HEADER; 32];
        let mut req = httparse::Request::new(&mut headers);
        match req.parse(&bytes) {
            Ok(httparse::Status::Complete(_)) => {
                let upgrade = req.headers.iter().any(|h| h.name.eq_ignore_ascii_case("upgrade") && h.value.eq_ignore_ascii_case(b"websocket"));
                let header = |name: &str| req.headers.iter().find(|h| h.name.eq_ignore_ascii_case(name)).and_then(|h| std::str::from_utf8(h.value).ok()).map(str::to_owned);
                let (host, origin) = (header("host"), header("origin"));
                let path = req.path?.split('?').next().unwrap_or("/").to_owned();
                let method = req.method?.to_owned();
                return Some(Head { bytes, method, path, upgrade, host, origin });
            }
            Ok(httparse::Status::Partial) if bytes.len() < 16384 && Instant::now() < deadline => {}
            _ => return None,
        }
    }
}

/// 이 서버 포트의 http 페이지 출처(http://<주소 · 이름>:<포트>)인지 봅니다.
fn page_origin(origin: &str, port: u16) -> bool {
    origin.strip_prefix("http://").is_some_and(|h| clean_host(Some(h)).is_some() && h.ends_with(&format!(":{port}")))
}

/// Host 머리가 주소 · 이름 · 포트 글자만이면 돌려줍니다(보안 정책 머리에 넣으므로 다른 글자는 받지 않음).
fn clean_host(host: Option<&str>) -> Option<&str> {
    host.filter(|h| !h.is_empty() && h.len() <= 300 && h.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']')))
}

/// 요청 하나를 받습니다. 첫 바이트가 TLS 핸드셰이크(0x16)면 https(켜져 있을 때만)로, 아니면 http 로 읽습니다.
/// /ws 는 WebSocket 으로 넘기고, 나머지는 기기 화면 파일 · 인증서 · 서비스 워커를 줍니다.
/// tunnel 이 있으면 퍼블릭 접근으로 들어온 연결입니다. 기기와 Cloudflare 사이는 https 이고 여기까지는 루프백의 http 입니다.
fn handle(stream: TcpStream, shared: Arc<Shared>, tunnel: Option<Arc<public::Tunnel>>) {
    // 기한 감시 스레드가 소켓 사본을 쥐고 있어, 다 처리하면 직접 닫습니다(사본이 남아 상대가 끝을 기다리지 않게).
    let _close = CloseOnDrop(stream.try_clone().ok());
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));
    // TLS 핸드셰이크 · 요청 머리는 조금씩 흘려 보내면 읽기마다의 기한으로는 끝나지 않아, 처음부터 10초 안에 머리를 다 받지 못하면 소켓을 닫습니다.
    let headed = close_after(&stream, HEAD_WITHIN);
    let mut first = [0u8; 1];
    let tls_hello = tunnel.is_none() && matches!(stream.peek(&mut first), Ok(1) if first[0] == 0x16);
    let mut conn = if tls_hello {
        let Some(state) = &shared.tls else { return };
        let local = stream.local_addr().map_or(IpAddr::V4(Ipv4Addr::LOCALHOST), |a| unmap(a.ip()));
        let Some(config) = state.config_for(local) else { return };
        let Ok(server) = rustls::ServerConnection::new(config) else { return };
        Conn::Tls(Box::new(rustls::StreamOwned::new(server, stream)))
    } else {
        Conn::Plain(stream)
    };
    let Some(head) = read_head(&mut conn) else { return };
    drop(headed);
    // 퍼블릭 접근은 지금 열린 주소로 온 요청만 받습니다(여는 중 · 닫는 중이거나 다른 이름이면 답하지 않음).
    if tunnel.as_ref().is_some_and(|t| t.host().is_none() || head.host.as_deref() != t.host()) {
        return;
    }
    if head.path == "/ws" && head.upgrade {
        let waiting = tunnel.as_ref().map_or(&shared.unauthenticated, |t| &t.unauthenticated);
        if waiting.fetch_add(1, Ordering::SeqCst) >= MAX_UNAUTHENTICATED {
            waiting.fetch_sub(1, Ordering::SeqCst);
            return;
        }
        let counted = Uncount(waiting, AtomicBool::new(true), std::cell::Cell::new(None));
        // 받는 쪽이 멈춘 폰이면 쓰기가 막히지 않게 합니다.
        let _ = conn.tcp().set_write_timeout(Some(Duration::from_secs(10)));
        // 읽기 시간 제한은 한 번 읽을 때마다라, 조금씩 흘려 보내는 연결은 인증 칸을 계속 쥘 수 있습니다. 기한이 지나도 인증하지 않았으면 소켓을 닫습니다.
        counted.2.set(Some(close_after(conn.tcp(), AUTH_WITHIN + Duration::from_secs(2))));
        let config = tungstenite::protocol::WebSocketConfig::default().max_message_size(Some(MAX_MESSAGE)).max_frame_size(Some(MAX_MESSAGE));
        // 임시 주소의 이름은 터널로 온 연결의 것만 적습니다(그 이름으로 맺은 기기는 주소가 닫힐 때 지우므로).
        let host = clean_host(head.host.as_deref()).and_then(host_only).filter(|h| tunnel.is_some() || !public::is_public(h));
        if let Ok(ws) = tungstenite::accept_with_config(Replay { head: head.bytes, pos: 0, inner: conn }, Some(config)) {
            session(ws, &shared, &counted, host, tunnel.as_deref());
        }
        return;
    }
    let secure = conn.secure() || tunnel.is_some();
    // 이 컴퓨터의 인증 기관 · 이름(.local)은 같은 네트워크에서만 쓰므로 퍼블릭 접근에는 주지 않습니다.
    let tls = shared.tls.as_ref().filter(|_| tunnel.is_none());
    let ca = tls.map(|t| &t.ca);
    // https 를 켰고 이 컴퓨터에 .local 이름(Bonjour)이 있으면, 페이지가 그 이름의 https 로 먼저 옮겨 봅니다(주소가 바뀌어도 짝 · 알림이 이어짐).
    let port = conn.tcp().local_addr().map_or(0, |a| a.port());
    let local = tls.and_then(|t| t.names.first()).map(|n| format!("{n}:{port}"));
    let info = json!({ "https": secure || ca.is_some(), "ca": ca.map(|c| c.fingerprint()), "local": local }).to_string();
    let ca_der = ca.map(|c| c.der()).unwrap_or_default();
    // HERDR 한국어 판: 화면은 지금 화면 언어로 옮겨 줍니다(page_for).
    let page = if matches!(head.path.as_str(), "/" | "/index.html") { page_for(&crate::i18n::language()) } else { String::new() };
    let mut extra = String::new();
    let (status, kind, body): (&str, &str, &[u8]) = match (head.method.as_str(), head.path.as_str()) {
        ("GET", "/" | "/index.html") => ("200 OK", "text/html; charset=utf-8", page.as_bytes()),
        ("GET", "/nacl.js") => ("200 OK", "text/javascript; charset=utf-8", NACL.as_bytes()),
        ("GET", "/jsqr.js") => ("200 OK", "text/javascript; charset=utf-8", JSQR.as_bytes()),
        ("GET", "/icon.png") => ("200 OK", "image/png", ICON),
        // 아이폰은 예전 주소(/apple-touch-icon.png)의 그림을 오래 기억해, 화면은 새 주소(/icon-180.png)를 가리킵니다.
        ("GET", "/apple-touch-icon.png" | "/icon-180.png") => ("200 OK", "image/png", include_bytes!("phone/icon-180.png").as_slice()),
        ("GET", "/icon-192.png") => ("200 OK", "image/png", include_bytes!("phone/icon-192.png").as_slice()),
        ("GET", "/icon-512.png") => ("200 OK", "image/png", include_bytes!("phone/icon-512.png").as_slice()),
        // HERDR 한국어 판: 에이전트 아이콘입니다(PC 대화 목록과 같은 defaults/icons 의 그림). 폰 목록 · 대화 머리에 씁니다.
        ("GET", "/icons/claude.svg") => ("200 OK", "image/svg+xml", include_bytes!("../defaults/icons/claude.svg").as_slice()),
        ("GET", "/icons/codex.svg") => ("200 OK", "image/svg+xml", include_bytes!("../defaults/icons/codex.svg").as_slice()),
        ("GET", "/icons/antigravity.svg") => ("200 OK", "image/svg+xml", include_bytes!("../defaults/icons/antigravity.svg").as_slice()),
        ("GET", "/manifest.webmanifest") => ("200 OK", "application/manifest+json", MANIFEST.as_bytes()),
        // https 를 켰는지와 인증 기관 지문입니다. http 페이지가 https 로 옮길지 정합니다.
        ("GET", "/info") => ("200 OK", "application/json", info.as_bytes()),
        // http 페이지가 https 연결(인증 기관을 믿는지)을 시험하는 주소입니다. 다른 출처(http)에서 읽게 허락합니다.
        ("GET", "/ping") if secure => {
            // 이 포트의 http 페이지(IP 로 연 페이지가 .local 을 시험할 때 포함)만 읽게 합니다. 다른 사이트가 Herdr 가 도는지 알아보지 못하게 합니다.
            if let Some(o) = head.origin.as_deref().filter(|o| page_origin(o, port)) {
                extra.push_str(&format!("Access-Control-Allow-Origin: {o}\r\nVary: Origin\r\n"));
            }
            ("200 OK", "text/plain; charset=utf-8", b"ok")
        }
        ("GET", "/sw.js") if secure => ("200 OK", "text/javascript; charset=utf-8", SERVICE_WORKER.as_bytes()),
        // 기기에 설치할 인증 기관(공개 인증서)입니다. 안드로이드는 받은 파일을 설정에서 설치하고, 아이폰 Safari 는 프로파일로 받습니다.
        ("GET", "/ca.crt") if !ca_der.is_empty() => {
            extra.push_str("Content-Disposition: attachment; filename=\"herdr-local-ca.crt\"\r\n");
            ("200 OK", "application/x-x509-ca-cert", ca_der.as_slice())
        }
        // 아이폰 Safari 는 이 형식을 받기 대신 열면 프로파일 설치를 묻습니다(파일로 내려받지 않게 첨부 머리를 붙이지 않음).
        ("GET", "/ca.cer") if !ca_der.is_empty() => ("200 OK", "application/x-x509-ca-cert", ca_der.as_slice()),
        _ => ("404 Not Found", "text/plain; charset=utf-8", b"not found"),
    };
    // 연결 허용 주소는 이 페이지가 열린 주소의 ws · wss · https 만입니다(http 페이지가 https 로 옮길 수 있는지 시험함).
    let mut connect = clean_host(head.host.as_deref()).map_or_else(|| "'self'".to_owned(), |h| format!("'self' ws://{h} wss://{h} https://{h}"));
    if let Some(l) = local.as_deref().filter(|l| clean_host(Some(l)).is_some()) {
        connect.push_str(&format!(" https://{l}"));
    }
    // 같은 네트워크에서 짝을 맺은 화면은 밖에서 퍼블릭 접근의 임시 주소로 붙습니다. 이름이 켤 때마다 바뀌어 그 도메인으로 허용합니다.
    connect.push_str(" wss://*.trycloudflare.com");
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n\
         Referrer-Policy: no-referrer\r\n{extra}Content-Security-Policy: default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; \
         connect-src {connect}; img-src 'self' data: blob:; worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r\n\
         Connection: close\r\n\r\n",
        body.len()
    );
    let _ = conn.write_all(response.as_bytes());
    let _ = conn.write_all(body);
    let _ = conn.flush();
    if let Conn::Tls(t) = &mut conn {
        t.conn.send_close_notify();
        let _ = t.flush();
    }
}

/// 돌려준 값을 이 시간 안에 버리지 않으면 소켓을 닫습니다. 버리면 기다리던 스레드도 바로 끝나, 짧은 연결이 이어져도 스레드가 쌓이지 않습니다.
fn close_after(stream: &TcpStream, within: Duration) -> std::sync::mpsc::Sender<()> {
    let (done, wait) = std::sync::mpsc::channel::<()>();
    if let Ok(watched) = stream.try_clone() {
        let _ = std::thread::Builder::new().name("phone-late".into()).spawn(move || {
            if wait.recv_timeout(within) == Err(std::sync::mpsc::RecvTimeoutError::Timeout) {
                let _ = watched.shutdown(std::net::Shutdown::Both);
            }
        });
    }
    done
}

/// 연결 처리가 끝나면 소켓을 닫습니다(같은 소켓의 사본이 다른 스레드에 남아 있어도).
struct CloseOnDrop(Option<TcpStream>);

impl Drop for CloseOnDrop {
    fn drop(&mut self) {
        if let Some(s) = &self.0 {
            let _ = s.shutdown(std::net::Shutdown::Both);
        }
    }
}

/// 인증 전 연결 수를 세다가, 인증되거나 연결이 끝나면 한 번만 뺍니다. 셋째 값은 인증 기한(close_after)이고, 인증되면 버려 기한을 없앱니다.
struct Uncount<'a>(&'a AtomicUsize, AtomicBool, std::cell::Cell<Option<std::sync::mpsc::Sender<()>>>);

impl Uncount<'_> {
    fn release(&self) {
        if self.1.swap(false, Ordering::SeqCst) {
            self.0.fetch_sub(1, Ordering::SeqCst);
        }
    }

    fn authenticated(&self) {
        self.2.take();
        self.release();
    }
}

impl Drop for Uncount<'_> {
    fn drop(&mut self) {
        self.release();
    }
}

type Ws = tungstenite::WebSocket<Replay>;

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
fn session(mut ws: Ws, shared: &Shared, counted: &Uncount<'_>, host: Option<String>, tunnel: Option<&public::Tunnel>) {
    let challenge = random_bytes::<32>();
    let server_pub = shared.secret.public_key();
    if ws.send(json!({ "t": "hello", "v": 1, "k": b64().encode(server_pub.as_bytes()), "c": b64().encode(challenge) }).to_string().into()).is_err() {
        return;
    }
    let _ = ws.get_mut().set_read_timeout(Some(AUTH_WITHIN));
    let Some((mut channel, device)) = authenticate(&mut ws, shared, &challenge, host, tunnel) else {
        // 퍼블릭 접근이 닫히는 중이라 받지 않은 것이면 거절이라고 하지 않습니다(거절을 받은 기기는 다시 붙지 않음).
        if !tunnel.is_some_and(public::Tunnel::stopped) {
            let _ = ws.send(json!({ "t": "denied" }).to_string().into());
        }
        let _ = ws.close(None);
        return;
    };
    counted.authenticated();
    let _live = Live::new(shared, &device.key);
    let _ = ws.get_mut().set_read_timeout(Some(Duration::from_millis(250)));
    // https 로 붙었고 웹 푸시 키가 있으면, 기기가 알림을 구독할 때 쓰는 공개키를 같이 보냅니다.
    let vapid = shared.vapid.as_deref().filter(|_| tunnel.is_some() || ws.get_ref().inner.secure()).and_then(push::vapid_public);
    let subscribed = shared.devices.lock().ok().and_then(|d| d.iter().find(|x| x.key == device.key).map(|x| x.push.is_some())).unwrap_or(false);
    // HERDR 한국어 판: 화면 코드 판(ver)을 같이 보내, 옛 판 화면이면 폰이 한 번 새로 읽습니다.
    // 퍼블릭 접근의 주소(public)도 같이 보내고, 바뀌면 다시 보냅니다. 기기는 이 주소를 기억해 두었다가 네트워크 밖에서 씁니다.
    let mut address = shared.public.address();
    let ready = channel.seal(json!({ "op": "ready", "name": device.name, "push": vapid, "subscribed": subscribed, "ver": page_version(), "public": address }));
    if ws.send(ready.into()).is_err() {
        return;
    }
    let mut state = State { device: device.key.clone(), ..State::default() };
    let _seen = Seen(shared, device.key.clone(), std::cell::Cell::new(false));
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
        let now = shared.public.address();
        if now != address {
            address = now;
            if ws.send(channel.seal(json!({ "op": "public", "public": address })).into()).is_err() {
                break;
            }
        }
        // 퍼블릭 접근으로 붙은 연결은 주소를 닫을 때 끝냅니다. 바로 위에서 꺼졌다고(null) 알린 뒤입니다.
        if tunnel.is_some_and(public::Tunnel::stopped) {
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
                // 기다리는 사이에 끈 연결의 요청은 하지 않습니다. 위로 돌아가 닫습니다.
                if shared.stop.load(Ordering::Relaxed) || tunnel.is_some_and(public::Tunnel::stopped) {
                    continue;
                }
                let Some(request) = channel.open(&text) else { continue };
                // 첨부 조각은 받을 때마다 답(file-ack)을 기다렸다 보내므로 요청 수 제한에서 뺍니다.
                // HERDR 한국어 판: 확인 신호(ping)도 뺍니다. 제한을 차지해 그 뒤의 글 보내기가 버려지지 않게 합니다.
                if request["op"] != "file-part" && request["op"] != "ping" {
                    if window.elapsed() >= Duration::from_secs(1) {
                        (window, ops) = (Instant::now(), 0);
                    }
                    ops += 1;
                    if ops > OPS_PER_SECOND {
                        // HERDR 한국어 판: 글 · 설정을 말없이 버리지 않고 알립니다(폰이 쓴 글을 입력 칸에 되돌림).
                        if matches!(request["op"].as_str(), Some("send" | "set" | "resume" | "new" | "approve" | "answer"))
                            && ws.send(channel.seal(json!({ "op": "error", "of": request["op"], "message": crate::i18n::tr("Too many requests at once. Try again in a moment.") })).into()).is_err()
                        {
                            break;
                        }
                        continue;
                    }
                }
                let reply = act(shared, &request, &mut state);
                if request["op"] == "watch" {
                    last_screen.clear();
                    screen_at = Instant::now() - Duration::from_secs(10);
                }
                if request["op"] == "vis" {
                    _seen.set(request["visible"] == true);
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
                        let mut chat = json!({ "op": "chat", "t": t, "reset": reset || restarted, "start": start, "events": events, "prices": prices });
                        // 처음 보내는 묶음은 끝부분이라, 폰이 보낸 글이 그 앞에 있으면 폰은 들어간 것을 모릅니다. 최근에 들어간 글과 이 컴퓨터의 시각을 같이 보냅니다.
                        if (reset || restarted) && let Some(record) = &state.record {
                            chat["entered"] = json!(entered(record));
                            chat["now"] = json!(now_ms());
                        }
                        Some(chat)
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

/// 이 연결이 화면을 보고 있는지(기기가 vis 로 알림)를 세어 둡니다. 연결이 끝나면 뺍니다.
struct Seen<'a>(&'a Shared, String, std::cell::Cell<bool>);

impl Seen<'_> {
    fn set(&self, on: bool) {
        if self.2.replace(on) == on {
            return;
        }
        if let Ok(mut v) = self.0.visible.lock() {
            let n = v.entry(self.1.clone()).or_default();
            if on {
                *n += 1;
                // 화면을 봤으니 그동안 알린 것은 본 것으로 칩니다(배지를 비움).
                if let Ok(mut u) = self.0.unseen.lock() {
                    u.remove(&self.1);
                }
            } else {
                *n = n.saturating_sub(1);
                if *n == 0 {
                    v.remove(&self.1);
                }
            }
        }
    }
}

impl Drop for Seen<'_> {
    fn drop(&mut self) {
        self.set(false);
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
    /// 그 대화 탭 중계의 대화 기록입니다. 세션 파일을 그릴 때도, 최근에 들어간 글(entered)을 여기서 찾습니다.
    record: Option<PathBuf>,
    chat_from: Option<u64>,
    /// 대화 탭 중계를 보고 있는지(세션 파일 · 대화 기록이 없으면 화면 글을 길게 보냄)와, 그 세션입니다.
    relay: bool,
    session: Option<(String, String)>,
    resolved: Option<Instant>,
    /// 마지막으로 보낸 대화 탭 상태(chat.live)입니다.
    live: String,
    uploads: HashMap<String, Upload>,
    /// 이 연결의 기기 공개키입니다(푸시 구독을 그 기기에 둠).
    device: String,
}

struct Upload {
    file: std::fs::File,
    path: PathBuf,
    name: String,
    size: u64,
    got: u64,
}

/// 대화를 그리는 자료입니다. 에이전트가 직접 쓰는 세션 파일(Claude `~/.claude/projects/…/<id>.jsonl`, Codex `~/.codex/sessions/…/rollout-…-<id>.jsonl`)이
/// 있으면 그것을 읽어 처음부터 전체를 보이고, 없으면(Antigravity · 첫 질문 전) 중계의 대화 기록(src/chat_host.rs 의 record)을 읽습니다.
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

    /// 앞쪽으로 읽을 때 한 번에 적어도 읽는 바이트 수입니다. 세션 파일은 도구 결과가 커서 더 많이 읽습니다.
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
/// HERDR 한국어 판: 화면(page.html)에서 번역할 영어 원문입니다. 스크립트의 `T("…")` 글과, <script> · <style> · 주석 밖 HTML 의 글 · placeholder · title · aria-label 입니다.
/// scripts/i18n/extract.py 의 page_strings 와 같은 규칙이라, 사전 점검(scripts/i18n/check.py)이 이 글들의 번역이 있는지 봅니다.
fn page_strings(page: &str) -> Vec<String> {
    let unescape = |t: &str| t.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&");
    let mut out = Vec::new();
    for c in regex::Regex::new(r#"\bT\("((?:[^"\\]|\\.)*)""#).unwrap().captures_iter(page) {
        if let Ok(s) = serde_json::from_str::<String>(&format!("\"{}\"", &c[1])) {
            out.push(s);
        }
    }
    let markup = regex::Regex::new(r"(?s)<script\b.*?</script>|<style\b.*?</style>|<!--.*?-->").unwrap().replace_all(page, "");
    for c in regex::Regex::new(r">([^<>]+)<").unwrap().captures_iter(&markup) {
        let t = c[1].trim();
        if t.chars().any(char::is_alphabetic) {
            out.push(unescape(t));
        }
    }
    for c in regex::Regex::new(r#"\b(?:placeholder|title|aria-label)="([^"]*)""#).unwrap().captures_iter(&markup) {
        if c[1].chars().any(char::is_alphabetic) {
            out.push(unescape(&c[1]));
        }
    }
    out.sort();
    out.dedup();
    out
}

/// HERDR 한국어 판: 이 화면 언어로 옮긴 화면입니다. 원문 → 번역(같으면 뺌)을 TR 자리에 넣고, html 의 lang 을 그 언어로 둡니다. 언어마다 한 번 만들어 둡니다.
fn page_for(lang: &str) -> String {
    static CACHE: Mutex<Option<(String, String)>> = Mutex::new(None);
    let mut cache = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((_, page)) = cache.as_ref().filter(|(l, _)| l == lang) {
        return page.clone();
    }
    let tr: serde_json::Map<String, Value> = page_strings(PAGE)
        .into_iter()
        .filter_map(|s| {
            let t = crate::i18n::translate(&s)?;
            (t != s).then(|| (s, Value::String(t)))
        })
        .collect();
    // 글 안의 "</" 가 스크립트를 닫지 않게 합니다.
    let tr = Value::Object(tr).to_string().replace("</", "<\\/");
    let code: String = lang.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
    let page = PAGE.replacen("/*TR*/{}", &tr, 1).replacen(r#"<html lang="en">"#, &format!(r#"<html lang="{code}">"#), 1).replacen("__PAGE_VER__", page_version(), 1);
    *cache = Some((lang.to_owned(), page.clone()));
    page
}

/// HERDR 한국어 판: 화면 코드(page.html)의 판입니다. 내용의 FNV-1a 해시 12자리라, 앱을 새로 빌드해 화면 코드가 바뀌면 달라집니다.
fn page_version() -> &'static str {
    static VER: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    VER.get_or_init(|| {
        let hash = PAGE.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
        format!("{hash:016x}")[..12].to_owned()
    })
}

/// HERDR 한국어 판: 질문 도구 입력에서 화면에 그릴 것만 뽑습니다(질문 · 머리 · 여럿 고르기 · 고를 것의 이름 · 설명). 질문은 4개, 고를 것은 질문마다 8개까지입니다.
fn question_form(input: &Value) -> Value {
    let text = |v: &Value, max: usize| v.as_str().map(|s| s.chars().take(max).collect::<String>()).unwrap_or_default();
    let questions: Vec<Value> = input["questions"]
        .as_array()
        .into_iter()
        .flatten()
        .take(4)
        .filter(|q| q["question"].is_string())
        .map(|q| {
            let options: Vec<Value> = q["options"]
                .as_array()
                .into_iter()
                .flatten()
                .take(8)
                .filter(|o| o["label"].is_string())
                .map(|o| json!({ "label": text(&o["label"], 200), "description": text(&o["description"], 400) }))
                .collect();
            json!({ "question": text(&q["question"], 1000), "header": text(&q["header"], 40), "multi": q["multiSelect"] == true, "options": options })
        })
        .collect();
    Value::Array(questions)
}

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

/// HERDR 한국어 판: 멈춘 턴에 Claude 가 남기는 표시 줄("[Request interrupted by user]" · "… for tool use]")입니다.
fn interrupted_marker(text: &str) -> bool {
    let t = text.trim();
    t.starts_with("[Request interrupted by user") && t.ends_with(']') && !t.contains('\n')
}

/// HERDR 한국어 판: 사람이 쓴 글이 아닌 사용자 줄 · 대기열 글(백그라운드 작업 알림 · 명령 출력 등 < 로 시작하는 글)입니다.
/// PC 대화 탭(claude.js 의 typed)과 같은 규칙이라, 다른 에이전트가 hc send 로 보낸 <hc …> 글만 보입니다.
fn machine_text(text: &str) -> bool {
    let t = text.trim_start();
    t.starts_with('<') && !t.starts_with("<hc ")
}

/// HERDR 한국어 판: 생각으로 온 Claude 의 글을 답으로 보이는 길이(글자)입니다. PC 대화 탭의 NOTE_LIMIT(defaults/mods/chat/main.js)와 같습니다.
const NOTE_LIMIT: usize = 1500;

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
        // HERDR 한국어 판: 일하는 중에 보낸 글(폰 · hc send · 대화 탭 대기열)은 user 줄이 아니라 queued_command 첨부로 남습니다. 사용자 글로 보입니다.
        Some("attachment") if v["attachment"]["type"] == "queued_command" => {
            // prompt 는 글자이거나 글 · 그림 조각의 목록입니다(그림을 붙였거나 대화 탭 대기열로 보낸 글).
            let prompt = &v["attachment"]["prompt"];
            let raw = match prompt.as_array() {
                Some(blocks) => blocks.iter().filter(|b| b["type"] == "text").filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join("\n"),
                None => prompt.as_str().unwrap_or("").to_owned(),
            };
            let text = clean_user(&raw);
            let at = parse_time(v["attachment"]["timestamp"].as_str().or(v["timestamp"].as_str()));
            if text.is_empty() || machine_text(&text) { Vec::new() } else { vec![json!({ "k": "user", "t": text, "at": at })] }
        }
        // HERDR 한국어 판: 일하는 중에 보낸 글은 받는 즉시 enqueue 줄로 남고, Claude 가 받아들일 때(다음 도구 결과 · 턴 끝) 위 첨부나 user 줄이 남습니다.
        // 그 사이(긴 명령이 도는 몇 분)에도 폰에 보이게 enqueue 를 보낸 글(queued, mid)로 넘깁니다. 받아들인 줄(user)이 오면 폰이 이 글을 지웁니다.
        Some("queue-operation") if v["operation"] == "enqueue" => {
            let text = v["content"].as_str().map(clean_user).unwrap_or_default();
            if text.is_empty() || machine_text(&text) { Vec::new() } else { vec![json!({ "k": "queued", "t": text, "at": at, "mid": true })] }
        }
        Some("user") => {
            let text = match content {
                Value::String(s) => s.clone(),
                Value::Array(a) => a.iter().filter(|c| c["type"] == "text").filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n"),
                _ => String::new(),
            };
            // HERDR 한국어 판: 도구 결과(출력)는 그 도구 줄에 붙일 out 사건으로 넘깁니다(끝 4000자, 폰에서 펴 보기 · 복사).
            let outs: Vec<Value> = content
                .as_array()
                .into_iter()
                .flatten()
                .filter(|c| c["type"] == "tool_result")
                .filter_map(|c| {
                    let body = match &c["content"] {
                        Value::String(s) => s.clone(),
                        Value::Array(a) => a.iter().filter(|b| b["type"] == "text").filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join("\n"),
                        _ => String::new(),
                    };
                    let chars: Vec<char> = body.chars().collect();
                    let tail: String = chars[chars.len().saturating_sub(4000)..].iter().collect();
                    Some(json!({ "k": "out", "id": c["tool_use_id"].as_str()?, "t": tail, "err": c["is_error"] == true, "cut": chars.len() > 4000 }))
                })
                .collect();
            if !outs.is_empty() {
                return outs;
            }
            let text = clean_user(&text);
            // HERDR 한국어 판: 멈췄을 때 Claude 가 남기는 "[Request interrupted by user …]" 줄은 사용자 글이 아닙니다.
            // PC 대화 탭처럼 흐린 "중지했습니다" 한 줄(note)로 보입니다.
            if interrupted_marker(&text) {
                return vec![json!({ "k": "note", "t": crate::i18n::tr("Stopped"), "at": at })];
            }
            // HERDR 한국어 판: 쉬는 동안 끝난 백그라운드 작업의 알림은 일반 user 줄로 남습니다. PC 처럼 보이지 않습니다.
            if text.is_empty() || machine_text(&text) { Vec::new() } else { vec![json!({ "k": "user", "t": text, "at": at })] }
        }
        Some("assistant") => {
            let mut out: Vec<Value> = content
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|c| match c["type"].as_str()? {
                "text" => {
                    let t = c["text"].as_str()?.trim();
                    // HERDR 한국어 판: 기록 줄 uuid 를 같이 넘겨, 폰이 그 답에서 갈래 칠 수 있게 합니다(PC 의 여기까지 대화 복제).
                    (!t.is_empty()).then(|| json!({ "k": "answer", "t": t, "at": at, "id": v["uuid"] }))
                }
                "tool_use" => {
                    let name = c["name"].as_str().unwrap_or("");
                    // 하위 에이전트(Agent 도구)는 고른 모델을 붙입니다(PC 대화 탭의 하위 에이전트 줄과 같음).
                    let model = c["input"]["model"].as_str().filter(|_| matches!(name, "Agent" | "Task")).map(|m| format!(" · {m}")).unwrap_or_default();
                    let mut e = json!({ "k": "tool", "t": format!("{name} {}{model}", tool_summary(&c["input"])).trim(), "at": at, "id": c["id"] });
                    // HERDR 한국어 판: 질문 도구(AskUserQuestion)는 질문 · 고를 것을 같이 넘겨, 화면이 질문 양식으로 답하게 합니다.
                    if name == "AskUserQuestion" {
                        e["q"] = question_form(&c["input"]);
                    }
                    Some(e)
                }
                // HERDR 한국어 판: 글이 남은 생각은 사용자에게 하는 짧은 설명 · 답이라 PC 대화 탭처럼 답으로 보냅니다.
                // 1500자가 넘으면 접힌 "생각" 줄(끝 4000자)로 보내고, 글 없이 서명만 남은 생각은 뺍니다.
                "thinking" => {
                    let t = c["thinking"].as_str()?.trim();
                    let chars: Vec<char> = t.chars().collect();
                    let kind = if chars.len() > NOTE_LIMIT { "think" } else { "answer" };
                    (!t.is_empty()).then(|| json!({ "k": kind, "t": chars[chars.len().saturating_sub(4000)..].iter().collect::<String>(), "at": at }))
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
    // HERDR 한국어 판: 새 Codex 는 명령 · 파일 편집을 JS 실행 도구(custom_tool_call exec) 하나로 묶어 부르고, 실제 명령 · 파일 변경은
    // item_completed 사건(CommandExecution · FileChange)에 하나씩 남깁니다. PC 대화 탭처럼 그 하나하나를 도구 줄로, 출력 · diff 를 펴 보기로 보냅니다.
    if v["type"] == "event_msg" && v["payload"]["type"] == "item_completed" {
        return codex_item(&v["payload"]["item"], parse_time(v["timestamp"].as_str()));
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
            let text = if command.is_empty() { format!("{} {}", p["name"].as_str().unwrap_or(""), tool_summary(&args)) } else { crate::i18n::trf("Command {}", &[&command.lines().next().unwrap_or("")]) };
            vec![json!({ "k": "tool", "t": text.trim(), "at": at })]
        }
        Some("custom_tool_call") => {
            let input = p["input"].as_str().unwrap_or("");
            // 묶음 실행(exec)은 안의 명령 · 편집이 item_completed 로 따로 와서 줄을 만들지 않습니다.
            if p["name"] == "exec" && input.contains("tools.") {
                return Vec::new();
            }
            let files: Vec<&str> = input.lines().filter_map(|l| l.strip_prefix("*** Update File: ").or_else(|| l.strip_prefix("*** Add File: ")).or_else(|| l.strip_prefix("*** Delete File: "))).collect();
            let text = if files.is_empty() { p["name"].as_str().unwrap_or("").to_owned() } else { crate::i18n::trf("Edit files {}", &[&files.join(", ")]) };
            vec![json!({ "k": "tool", "t": text, "at": at })]
        }
        _ => Vec::new(),
    }
}

/// HERDR 한국어 판: Codex 의 item_completed 항목 하나 → 도구 줄과 그 출력(out)입니다. 명령은 첫 줄, 파일 변경은 폴더 · 파일 이름을 보입니다.
fn codex_item(it: &Value, at: u64) -> Vec<Value> {
    let tail = |body: &str| {
        let chars: Vec<char> = body.chars().collect();
        (chars[chars.len().saturating_sub(4000)..].iter().collect::<String>(), chars.len() > 4000)
    };
    let id = it["id"].as_str().unwrap_or("");
    match it["type"].as_str() {
        Some("CommandExecution") => {
            let command = match &it["command"] {
                Value::Array(parts) => {
                    let parts: Vec<&str> = parts.iter().filter_map(Value::as_str).collect();
                    if parts.len() >= 3 && parts[1] == "-lc" { parts[2].to_owned() } else { parts.join(" ") }
                }
                Value::String(s) => s.clone(),
                _ => String::new(),
            };
            if command.is_empty() {
                return Vec::new();
            }
            let (out, cut) = tail(it["aggregated_output"].as_str().unwrap_or(""));
            let failed = it["exit_code"].as_i64().is_some_and(|c| c != 0) || it["status"] == "failed";
            vec![
                json!({ "k": "tool", "t": crate::chat_host::codex_label(&it["parsed_cmd"]).unwrap_or_else(|| crate::i18n::trf("Command {}", &[&command.lines().next().unwrap_or("")])), "at": at, "id": id }),
                json!({ "k": "out", "id": id, "t": out, "err": failed, "cut": cut }),
            ]
        }
        Some("FileChange") => {
            let Some(changes) = it["changes"].as_object() else { return Vec::new() };
            // 파일 이름은 폴더 하나와 함께 보입니다(src/todo.js). 기록에는 전체 경로가 남습니다.
            let short = |p: &str| p.rsplit(['/', '\\']).take(2).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("/");
            let files: Vec<String> = changes.keys().map(|p| short(p)).collect();
            let diff: String = changes.values().filter_map(|c| c["unified_diff"].as_str().or(c["diff"].as_str())).collect::<Vec<_>>().join("\n");
            let (out, cut) = tail(&diff);
            vec![
                json!({ "k": "tool", "t": crate::i18n::trf("Edit files {}", &[&files.join(", ")]), "at": at, "id": id }),
                json!({ "k": "out", "id": id, "t": out, "err": it["status"] == "failed", "cut": cut }),
            ]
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

/// 대화 기록 파일을 from 바이트부터(없으면 끝에서 한 묶음, read_back) 온전한 줄만 읽습니다.
/// (사건들, 다음에 읽을 위치, 파일이 줄어 처음부터 다시 읽었는지)를 돌려줍니다. 파일이 없으면 None 입니다.
fn read_events(path: &std::path::Path, from: Option<u64>) -> Option<(Vec<Value>, u64, bool)> {
    read_events_at(path, from).map(|(events, _, next, restarted)| (events, next, restarted))
}

fn read_events_at(path: &std::path::Path, from: Option<u64>) -> Option<(Vec<Value>, u64, u64, bool)> {
    read_source_at(&Source::Events(path.to_path_buf()), from)
}

/// read_events 와 같고, 첫 사건이 시작하는 위치도 돌려줍니다(앞 기록 더 보기가 그 앞부터 읽음). 줄은 자료 종류에 맞게 사건으로 바꿉니다.
fn read_source_at(source: &Source, from: Option<u64>) -> Option<(Vec<Value>, u64, u64, bool)> {
    use std::io::{Seek, SeekFrom};
    let mut file = std::fs::File::open(source.path()).ok()?;
    let len = file.metadata().ok()?.len();
    // 4MB 를 넘으면 중계가 뒤 절반만 남겨 파일이 줄어듭니다. 그때는 끝부분부터 다시 보냅니다.
    let restarted = from.is_some_and(|f| f > len);
    let Some(start) = from.filter(|_| !restarted) else {
        let (events, start, next) = read_back(source, len)?;
        return Some((events, start, next, restarted));
    };
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut bytes = Vec::new();
    file.take(len - start).read_to_end(&mut bytes).ok()?;
    let end = bytes.iter().rposition(|b| *b == b'\n').map_or(0, |i| i + 1);
    let events = bytes[..end].split(|b| *b == b'\n').flat_map(|line| source.convert(line)).collect();
    Some((events, start, start + end as u64, false))
}

/// 최근 한 시간 안에 대화에 들어간 글입니다: [{ t, at }], 오래된 것부터 20개까지. 중계의 대화 기록(4MB 까지)을 끝에서부터 모두 봅니다.
fn entered(record: &std::path::Path) -> Vec<Value> {
    let since = now_ms().saturating_sub(3_600_000);
    let bytes = std::fs::read(record).unwrap_or_default();
    let mut texts: Vec<Value> = bytes
        .rsplit(|b| *b == b'\n')
        // 도구 결과 줄이 대부분이라, 보낸 글일 수 있는 줄만 풉니다.
        .filter(|line| line.windows(6).any(|w| w == b"\"user\""))
        .filter_map(|line| serde_json::from_slice::<Value>(line).ok())
        .filter(|e| e["k"] == "user")
        .map_while(|e| (e["at"].as_u64()? >= since).then(|| json!({ "t": e["t"].as_str().unwrap_or_default().chars().take(4000).collect::<String>(), "at": e["at"] })))
        .take(20)
        .collect();
    texts.reverse();
    texts
}

/// before 바이트 앞의 대화 기록을 한 묶음(BATCH_*) 읽습니다. (사건들, 첫 사건이 시작하는 위치, 마지막 사건이 끝나는 위치)입니다.
/// 뒤에서 앞으로 한 줄씩 모으므로, 한 줄이 읽는 단위보다 길어도(그림이 든 도구 결과는 수 MB) 그 줄을 지나갑니다.
fn read_back(source: &Source, before: u64) -> Option<(Vec<Value>, u64, u64)> {
    use std::io::{Seek, SeekFrom};
    let mut file = std::fs::File::open(source.path()).ok()?;
    let before = before.min(file.metadata().ok()?.len());
    let (mut lines, mut messages, mut rows, mut text) = (Vec::new(), 0, 0, 0);
    // next 는 온전한 줄이 끝나는 위치입니다. 그 뒤의 쓰는 중인 줄은 버립니다.
    let (mut start, mut next) = (0, None);
    // 줄머리를 아직 못 찾은 조각들입니다(뒤 조각이 먼저).
    let mut rest: Vec<Vec<u8>> = Vec::new();
    let mut at = before;
    'read: while at > 0 {
        let from = at.saturating_sub(source.first());
        file.seek(SeekFrom::Start(from)).ok()?;
        let mut bytes = Vec::new();
        std::io::Read::by_ref(&mut file).take(at - from).read_to_end(&mut bytes).ok()?;
        let mut end = bytes.len();
        loop {
            let newline = bytes[..end].iter().rposition(|b| *b == b'\n');
            let head = match newline {
                Some(i) => i + 1,
                None if from == 0 => 0,
                None => break,
            };
            if next.is_some() {
                let mut line = bytes[head..end].to_vec();
                rest.drain(..).rev().for_each(|part| line.extend(part));
                let events = source.convert(&line);
                for e in &events {
                    match e["k"].as_str() {
                        Some("user" | "answer") => messages += 1,
                        Some("use" | "out" | "queued") | None => {}
                        _ => rows += 1,
                    }
                    text += e["t"].as_str().map_or(0, str::len);
                }
                lines.push(events);
                start = from + head as u64;
                let read = before - start;
                if read >= BATCH_BYTES || (read >= source.first() && (messages >= BATCH_MESSAGES || rows >= BATCH_ROWS || text >= BATCH_TEXT)) {
                    break 'read;
                }
            } else {
                rest.clear();
                next = newline.map(|_| from + head as u64);
                start = next.unwrap_or(0);
            }
            match newline {
                Some(i) => end = i,
                None => break 'read,
            }
        }
        bytes.truncate(end);
        rest.push(bytes);
        at = from;
    }
    lines.reverse();
    Some((lines.into_iter().flatten().collect(), start, next.unwrap_or(0)))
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
/// 퍼블릭 접근(tunnel)으로 온 새 기기는 그 주소의 QR 로 만든 토큰만 받습니다.
fn authenticate(ws: &mut Ws, shared: &Shared, challenge: &[u8; 32], host: Option<String>, tunnel: Option<&public::Tunnel>) -> Option<(Channel, Device)> {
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
    // 닫을 때의 정리(public 의 close_up)도 이 잠금을 잡고 지우므로, 닫힌 뒤에 기기가 새로 들어가 남지 않습니다.
    if tunnel.is_some_and(public::Tunnel::stopped) {
        return None;
    }
    let device = if let Some(d) = devices.iter_mut().find(|d| d.key == key) {
        d.seen = now;
        // 이 기록을 넣기 전에 맺은 기기는 다음에 붙을 때 주소를 채웁니다(키가 주소마다라 그 주소가 곧 맺은 주소).
        // 퍼블릭 접근의 임시 주소는 맺은 주소가 아니라 채우지 않습니다(닫을 때 그 주소의 기기를 지우므로).
        if d.host.is_none() && tunnel.is_none() {
            d.host = host;
        }
        d.clone()
    } else {
        let token = body["pair"].as_str()?;
        let mut pairing = tunnel.map_or(&shared.pairing, |t| &t.pairing).lock().ok()?;
        let valid = pairing.as_ref().is_some_and(|(t, until)| t == token && now <= *until);
        if !valid {
            return None;
        }
        *pairing = None;
        let name: String = body["name"].as_str().map(str::to_owned).unwrap_or_else(|| crate::i18n::tr("Phone")).chars().filter(|c| !c.is_control()).take(40).collect();
        let d = Device { key: key.clone(), name, paired: now, seen: now, push: None, host };
        devices.push(d.clone());
        d
    };
    drop(devices);
    save_devices(shared);
    Some((Channel::server(boxed, challenge), device))
}

/// 기기의 웹 푸시 구독을 두거나(sub) 지웁니다(null). https 를 켠 서버에서만 받습니다.
fn set_push(shared: &Shared, key: &str, sub: &Value) -> Value {
    let error = |m: &str| json!({ "op": "error", "of": "push", "message": m });
    if shared.vapid.is_none() {
        return error(&crate::i18n::tr("Turn on https on this computer to get notifications."));
    }
    let parsed = if sub.is_null() {
        None
    } else {
        let s = push::PushSub {
            endpoint: sub["endpoint"].as_str().unwrap_or("").to_owned(),
            p256dh: sub["keys"]["p256dh"].as_str().unwrap_or("").to_owned(),
            auth: sub["keys"]["auth"].as_str().unwrap_or("").to_owned(),
        };
        if !push::sub_ok(&s) {
            return error(&crate::i18n::tr("The notification subscription is not valid."));
        }
        Some(s)
    };
    let Ok(mut devices) = shared.devices.lock() else { return error(&crate::i18n::tr("Could not lock the device list.")) };
    let Some(d) = devices.iter_mut().find(|d| d.key == key) else { return error(&crate::i18n::tr("This device is not paired.")) };
    d.push = parsed;
    let endpoint = d.push.as_ref().map(|p| p.endpoint.clone());
    let on = endpoint.is_some();
    // HERDR 한국어 판: 같은 브라우저가 다시 짝을 맺었으면 옛 기록을 지웁니다(one_per_browser 와 같은 까닭).
    if on {
        devices.retain(|d| d.key == key || d.push.as_ref().map(|p| &p.endpoint) != endpoint.as_ref());
    }
    drop(devices);
    save_devices(shared);
    json!({ "op": "done", "of": "push", "on": on })
}

/// 끝난 구독(푸시 서비스가 404 · 410)을 지웁니다. 그사이 기기가 새로 구독했으면(주소가 다름) 그대로 둡니다.
fn drop_push(shared: &Shared, key: &str, endpoint: &str) {
    let Ok(mut devices) = shared.devices.lock() else { return };
    let Some(d) = devices.iter_mut().find(|d| d.key == key && d.push.as_ref().is_some_and(|p| p.endpoint == endpoint)) else { return };
    d.push = None;
    drop(devices);
    save_devices(shared);
}

/// 이 기기로 시험 알림을 하나 보냅니다(알림 켜기를 누른 뒤 확인용).
fn push_test(shared: &Shared, key: &str) -> Value {
    let sub = shared.devices.lock().ok().and_then(|d| d.iter().find(|x| x.key == key).and_then(|x| x.push.clone()));
    let (Some(sub), Some(vapid)) = (sub, shared.vapid.as_deref()) else {
        return json!({ "op": "error", "of": "push-test", "message": crate::i18n::tr("Notifications are not on for this device.") });
    };
    let payload = json!({ "title": "Herdr", "body": crate::i18n::tr("Notifications come to this device."), "tag": "herdr-test" }).to_string();
    match (shared.send_push)(&sub, vapid, &payload) {
        push::Sent::Ok => json!({ "op": "done", "of": "push-test" }),
        push::Sent::Gone => {
            drop_push(shared, key, &sub.endpoint);
            json!({ "op": "error", "of": "push-test", "message": crate::i18n::tr("The subscription ended. Turn notifications on again.") })
        }
        push::Sent::Failed(e) => json!({ "op": "error", "of": "push-test", "message": crate::i18n::trf("Could not send: {}", &[&e]) }),
    }
}

/// 터미널 상태가 바뀐 것 가운데 알릴 것입니다: (주소, 이름, 입력 필요인지). 하위 터미널(hc run)은 알리지 않습니다.
/// HERDR 한국어 판: 대화 탭과 에이전트가 도는 터미널만 알립니다. 셸 명령이 끝난 터미널은 알리지 않습니다.
fn transitions(before: &HashMap<String, String>, now: &[Terminal]) -> Vec<(String, String, bool)> {
    now.iter()
        .filter(|t| t.parent.is_none())
        .filter(|t| t.chat.is_some() || t.agent.as_str().is_some_and(|a| !a.is_empty()))
        .filter_map(|t| {
            let was = before.get(&t.t)?;
            let title = t.chat.as_ref().map_or_else(|| t.name.clone(), |c| c.title.clone());
            if t.status == "blocked" && was != "blocked" {
                Some((t.t.clone(), title, true))
            } else if was == "working" && matches!(t.status.as_str(), "idle" | "done") {
                Some((t.t.clone(), title, false))
            } else {
                None
            }
        })
        .collect()
}

/// 푸시를 보내기 바로 앞에 봅니다. https 를 껐거나(서버 멈춤) 그사이 기기 · 알림을 지웠으면 보내지 않습니다.
fn still_wants_push(shared: &Shared, key: &str, sub: &push::PushSub) -> bool {
    !shared.stop.load(Ordering::Relaxed) && shared.devices.lock().is_ok_and(|d| d.iter().any(|x| x.key == key && x.push.as_ref() == Some(sub)))
}

/// 바뀐 것을 알림을 켠 기기 가운데 지금 화면을 보고 있지 않은 기기로 보냅니다. 끝난 구독(404 · 410)은 지웁니다.
fn notify(shared: &Shared, changes: &[(String, String, bool)]) {
    let Some(vapid) = shared.vapid.as_deref() else { return };
    let visible = shared.visible.lock().map(|v| v.clone()).unwrap_or_default();
    let targets: Vec<(String, push::PushSub)> =
        shared.devices.lock().map(|d| d.iter().filter(|x| !visible.contains_key(&x.key)).filter_map(|x| Some((x.key.clone(), x.push.clone()?))).collect()).unwrap_or_default();
    for (t, title, blocked) in changes {
        for (key, sub) in &targets {
            if !still_wants_push(shared, key, sub) {
                continue;
            }
            // 배지: 이 기기가 화면을 본 뒤 알린 대화 수입니다(같은 대화는 한 번).
            let badge = shared.unseen.lock().map_or(1, |mut u| {
                let set = u.entry(key.clone()).or_default();
                set.insert(t.clone());
                set.len()
            });
            let payload = json!({ "title": title, "body": if *blocked { crate::i18n::tr("Waiting for your input") } else { crate::i18n::tr("Finished the work") }, "t": t, "tag": t, "badge": badge }).to_string();
            match (shared.send_push)(sub, vapid, &payload) {
                push::Sent::Ok => {}
                push::Sent::Gone => drop_push(shared, key, &sub.endpoint),
                push::Sent::Failed(e) => tracing::warn!("mobile push failed: {e}"),
            }
        }
    }
}

/// https 를 켠 동안 3초마다 터미널 상태를 보고 바뀐 것을 알립니다. 처음 본 상태는 알리지 않습니다.
fn push_watch(shared: &Shared) {
    let mut before: Option<HashMap<String, String>> = None;
    while !shared.stop.load(Ordering::Relaxed) {
        std::thread::sleep(Duration::from_secs(3));
        if shared.stop.load(Ordering::Relaxed) {
            break;
        }
        let has_push = shared.devices.lock().map(|d| d.iter().any(|x| x.push.is_some())).unwrap_or(false);
        if !has_push {
            before = None;
            continue;
        }
        let Some(now) = terminals(shared) else { continue };
        if let Some(was) = &before {
            let changes = transitions(was, &now);
            if !changes.is_empty() {
                notify(shared, &changes);
            }
        }
        before = Some(now.into_iter().map(|t| (t.t, t.status)).collect());
    }
}

/// 짝 맺은 기기 목록을 저장합니다. 지금 켜진 서버의 것일 때만, PHONE 잠금 안에서 씁니다(끄고 켠 사이 옛 서버가 지운 기기를 되살리지 않게).
/// 목록은 저장하는 순간의 것을 읽어, 늦게 도착한 저장이 그 뒤 바뀐 목록을 옛 것으로 덮지 않게 합니다.
fn save_devices(shared: &Shared) {
    if shared.path.is_none() {
        return;
    }
    with_phone(|p| {
        if p.running.as_ref().is_some_and(|r| std::ptr::eq(Arc::as_ptr(&r.shared), shared))
            && let Ok(devices) = shared.devices.lock()
        {
            p.saved.devices = devices.clone();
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
    if matches!(op, "send" | "keys" | "stop" | "approve" | "answer" | "file-end" | "set" | "sub") && target.is_none() {
        return Some(json!({ "op": "error", "of": op, "id": request["id"], "message": crate::i18n::tr("This terminal address can't be used.") }));
    }
    // hc 는 `--` 뒤를 옵션으로 읽지 않습니다(`-` 로 시작하는 글 · `-h` 를 그대로 보냄).
    match op {
        // 화면을 보고 있는지는 session 이 셉니다(Seen). 답은 없습니다.
        "vis" => None,
        // HERDR 한국어 판: 폰이 연결이 살아 있는지 묻는 확인 신호입니다(src/phone/page.html 의 probe). 바로 답합니다.
        "ping" => Some(json!({ "op": "pong" })),
        "push" => Some(set_push(shared, &state.device, &request["sub"])),
        "push-test" => Some(push_test(shared, &state.device)),
        "list" => Some(json!({ "op": "list", "items": list(shared).unwrap_or_else(|| json!([])) })),
        "watch" => {
            // 대화 탭이면 그 세션 파일(없으면 중계 대화 기록)을, 아니면 화면 글을 밀어 줍니다. 둘 다 없는 중계는 화면 글입니다.
            // { kind, id } 는 열려 있지 않은 지난 대화입니다(세션 파일만 읽음).
            state.chat_from = None;
            state.resolved = None;
            state.record = None;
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
            // 앱을 다시 켠 뒤 안 연 탭이면 컴퓨터에서 켜 둡니다. 켜져야 모델 · 모드 · 대기열을 폰에서 바꿀 수 있습니다.
            if let Some(chat) = &chat {
                wake(shared, &chat.pane);
            }
            state.relay = chat.is_some();
            state.record = chat.as_ref().and_then(|c| c.events.clone());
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
        // HERDR 한국어 판: 그 대화(지금 도는 터미널 또는 보고 있는 지난 대화)의 작업 폴더에서 git 변경을 읽기만 해 보냅니다.
        // 폴더는 컴퓨터의 터미널 목록 · 세션 파일에서 찾아, 기기가 경로를 고르지 못합니다.
        "diff" => {
            let cwd = match &target {
                Some(t) => terminals(shared)?.into_iter().find(|i| &i.t == t).map(|i| i.cwd),
                None => state.chat.as_ref().and_then(session_cwd),
            };
            let Some(cwd) = cwd.filter(|c| !c.is_empty()) else {
                return Some(json!({ "op": "error", "of": "diff", "id": request["id"], "message": crate::i18n::tr("This chat has no folder to read changes from.") }));
            };
            Some(match git_changes(&cwd) {
                Ok((status, diff, cut)) => json!({ "op": "diff", "t": request["t"], "folder": cwd, "status": status, "diff": diff, "cut": cut }),
                Err(e) => json!({ "op": "error", "of": "diff", "id": request["id"], "message": e }),
            })
        }
        "send" => {
            let t = target?;
            let text: String = request["text"].as_str()?.chars().take(20_000).collect();
            if text.trim().is_empty() {
                return None;
            }
            // HERDR 한국어 판: 대화 탭의 중계는 승인을 기다리는 중에 온 글을 쥐고 있다가 턴이 끝나면 넣으므로 바로 넘깁니다.
            // 그 밖의 터미널은 hc 가 받을 수 있는 때인지 먼저 봅니다.
            match terminals(shared).and_then(|items| items.into_iter().find(|i| i.t == t)?.chat) {
                Some(chat) => {
                    wake(shared, &chat.pane);
                    Some(done(hand_over(shared, &t, &text)))
                }
                None => Some(done((shared.hc)(&["send", "--", &t, &text]))),
            }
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
        "sub" => Some(sub_log(shared, request, &target?)),
        "approve" => {
            let t = target?;
            // 허용 · 거부는 대화 탭 중계만 알아듣습니다. 다른 터미널(화면 속 에이전트)에 치면 엉뚱한 답이 되므로 키로 답하게 합니다.
            let Some(chat) = terminals(shared).and_then(|items| items.into_iter().find(|i| i.t == t)?.chat) else {
                return Some(json!({ "op": "error", "of": op, "message": crate::i18n::tr("Only chat tabs take allow · deny. Answer with the key buttons.") }));
            };
            // 옛 중계(이 기능 전에 띄운 대화)는 /allow 를 글로 넘겨 대화에 들어가므로 보내지 않습니다.
            if !chat.caps.iter().any(|c| c == "allow") {
                return Some(json!({ "op": "error", "of": op, "message": crate::i18n::tr("This chat was started before phone approvals. Answer on the computer, or reopen the chat.") }));
            }
            let word = if request["allow"] == true { "/allow" } else { "/deny" };
            // 승인을 기다리는 터미널은 blocked 라 hc send 가 --force 없이는 넣지 않습니다. 글 보내기는 막힌 채로 둡니다(승인 대기 중 글은 거부).
            Some(done((shared.hc)(&["send", "--force", "--", &t, word])))
        }
        // HERDR 한국어 판: 질문 양식의 답입니다. 대화 탭 중계에 `/답 <JSON>` 으로 보냅니다(answers 가 null 이면 넘기기).
        "answer" => {
            let t = target?;
            let Some(chat) = terminals(shared).and_then(|items| items.into_iter().find(|i| i.t == t)?.chat) else {
                return Some(json!({ "op": "error", "of": op, "message": crate::i18n::tr("Only chat tabs take answers to questions.") }));
            };
            if !chat.caps.iter().any(|c| c == "answer") {
                return Some(json!({ "op": "error", "of": op, "message": crate::i18n::tr("This chat was started before phone answers. Answer on the computer, or reopen the chat.") }));
            }
            let answers = &request["answers"];
            let ok = answers.is_null()
                || answers.as_object().is_some_and(|m| !m.is_empty() && m.len() <= 4 && m.iter().all(|(k, v)| k.chars().count() <= 1000 && v.as_str().is_some_and(|a| a.chars().count() <= 2000)));
            if !ok {
                return Some(json!({ "op": "error", "of": op, "message": crate::i18n::tr("The answer is not in the right form.") }));
            }
            let word = format!("/answer {answers}");
            Some(done((shared.hc)(&["send", "--force", "--", &t, &word])))
        }
        "file-begin" | "file-part" | "file-end" => Some(upload(shared, request, state, op, target)),
        "older" => {
            let source = state.chat.clone()?;
            let before = request["before"].as_u64()?;
            let (events, start, _) = read_back(&source, before)?;
            Some(json!({ "op": "older", "t": state.key, "before": before, "start": start, "events": events }))
        }
        "index" => {
            ask_list_refresh(shared);
            Some(index(shared))
        }
        "activity" => Some(activity(shared)),
        "models" => Some(models(shared)),
        "resume" | "fork" => Some(resume_chat(shared, request)),
        "set" => Some(set_remote(shared, request, target)),
        "chat-action" => Some(chat_action(shared, request)),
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
        list.push(json!({ "path": home, "name": crate::i18n::tr("Home") }));
    }
    let roster = std::fs::read_to_string(crate::mods::app_dir().join("shared.json")).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok());
    let mut agents: Vec<String> = roster
        .as_ref()
        .and_then(|v| v["chat.roster"]["agents"].as_array().cloned())
        .unwrap_or_default()
        .iter()
        .filter_map(|a| a["kind"].as_str().map(str::to_owned))
        .filter(|k| matches!(k.as_str(), "claude" | "codex" | "antigravity"))
        .collect();
    if agents.is_empty() {
        agents = vec!["claude".into(), "codex".into(), "antigravity".into()];
    }
    json!({ "op": "folders", "folders": list, "agents": agents })
}

/// 컴퓨터의 Herdr 에 새 대화 탭을 엽니다(`herdr-app do tab.new` 에 mod chat · agent · folder · task). 첫 질문이 있으면 열자마자 보냅니다.
/// PC 의 새 대화와 같이 지금 보이는 그룹에 탭으로 들어갑니다(window.rs 의 group_target). group: false 로 열면 Herdr 탭이 하나 더 생겨, 탭 줄이 두 줄로 나뉘고 열어 둔 탭들이 한 칸으로 묶여 보입니다.
fn new_chat(shared: &Shared, request: &Value) -> Value {
    let fail = |message: &str| json!({ "op": "error", "of": "new", "message": message });
    let agent = request["agent"].as_str().unwrap_or("");
    let name = match agent {
        "claude" => "Claude",
        "codex" => "Codex",
        "antigravity" => "Antigravity",
        _ => return fail(&crate::i18n::tr("Choose an agent.")),
    };
    let folder = request["folder"].as_str().unwrap_or("").trim().to_owned();
    if !std::path::Path::new(&folder).is_absolute() || !std::path::Path::new(&folder).is_dir() {
        return fail(&crate::i18n::tr("Choose a folder on this computer."));
    }
    let task: String = request["task"].as_str().unwrap_or("").chars().take(20_000).collect();
    let mut props = json!({ "agent": agent, "folder": folder });
    if !task.trim().is_empty() {
        props["task"] = json!(task);
    }
    let args = json!({ "mod": "chat", "name": name, "props": props }).to_string();
    match (shared.open_tab)(&args) {
        Ok(()) => json!({ "op": "done", "of": "new" }),
        Err(e) => fail(&crate::i18n::trf("Could not open a new chat: {}", &[&e])),
    }
}

/// 첨부 받기입니다. file-begin(이름 · 크기) → file-part(64KB 조각, 하나마다 file-ack) → file-end(터미널) 순서로 받아,
/// 다 받으면 `hc put` 으로 그 터미널 옆에 놓고 놓인 경로를 돌려줍니다(폰이 보낼 글에 경로를 붙임). 받는 동안의 파일은 앱 폴더의 data/phone/uploads 에 둡니다.
fn upload(shared: &Shared, request: &Value, state: &mut State, op: &str, target: Option<String>) -> Value {
    let id = request["id"].as_str().unwrap_or("").to_owned();
    let fail = |message: &str| json!({ "op": "error", "of": "file", "id": id, "message": message });
    if id.is_empty() || id.len() > 40 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return fail(&crate::i18n::tr("The attachment id is not valid."));
    }
    match op {
        "file-begin" => {
            let size = request["size"].as_u64().unwrap_or(u64::MAX);
            if size == 0 || size > MAX_UPLOAD {
                return fail(&crate::i18n::tr("Attachments can be up to 25 MB."));
            }
            if state.uploads.len() >= MAX_UPLOADS || state.uploads.contains_key(&id) {
                return fail(&crate::i18n::tr("Too many attachments are being sent at once."));
            }
            let name = safe_name(request["name"].as_str().unwrap_or(""));
            if std::fs::create_dir_all(&shared.uploads).is_err() {
                return fail(&crate::i18n::tr("Could not make the folder for attachments."));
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
                Err(e) => fail(&crate::i18n::trf("Could not make the file for the attachment: {}", &[&e])),
            }
        }
        "file-part" => {
            let Some(up) = state.uploads.get_mut(&id) else { return fail(&crate::i18n::tr("This attachment is not being received.")) };
            let Some(data) = request["data"].as_str().and_then(|d| b64().decode(d).ok()) else { return fail(&crate::i18n::tr("Could not read the attachment part.")) };
            if up.got + data.len() as u64 > up.size || up.file.write_all(&data).is_err() {
                let up = state.uploads.remove(&id).map(|u| u.path);
                if let Some(path) = up {
                    let _ = std::fs::remove_file(path);
                }
                return fail(&crate::i18n::tr("The attachment size did not match, or it could not be written."));
            }
            up.got += data.len() as u64;
            json!({ "op": "file-ack", "id": id, "got": up.got })
        }
        _ => {
            let Some(up) = state.uploads.remove(&id) else { return fail(&crate::i18n::tr("This attachment is not being received.")) };
            let Upload { file, path, name, size, got } = up;
            drop(file);
            let result = if got != size {
                Err(crate::i18n::tr("The attachment did not arrive in full."))
            } else {
                let t = target.unwrap_or_default();
                let path_text = path.to_string_lossy().into_owned();
                (shared.hc)(&["put", "--json", "--", &t, &path_text]).and_then(|out| {
                    serde_json::from_str::<Value>(out.trim()).ok().and_then(|v| v["path"].as_str().map(str::to_owned)).ok_or_else(|| crate::i18n::tr("hc put did not say where it put the file."))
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
            let subs: Vec<Value> = values["chat.subagents"][&i.t].as_array().into_iter().flatten().map(|x| json!({ "key": x["key"], "name": x["name"], "model": x["model"], "since": x["since"] })).collect();
            json!({
                "t": i.t, "name": i.name, "agent": i.agent, "folder": i.folder, "status": i.status, "parent": i.parent,
                "chat": i.chat.as_ref().map(|c| c.kind.clone()), "title": i.chat.as_ref().map(|c| c.title.clone()),
                "session": i.chat.as_ref().and_then(|c| c.session.clone()),
                // HERDR 한국어 판: 그 대화 중계가 알아듣는 명령(allow · answer)입니다. 옛 중계면 비어, 화면이 승인 · 질문 카드에서 답하지 못함을 먼저 알립니다.
                "caps": i.chat.as_ref().map(|c| c.caps.clone()),
                "preview": text, "at": at,
                // HERDR 한국어 판: 작업 폴더가 git 저장소 안인지입니다. 폰은 이때만 변경 사항 단추를 보입니다.
                "git": in_git(&i.cwd),
                "model": model, "context": live.and_then(|l| l["context"].as_u64()), "subs": subs,
            })
        })
        .collect();
    Some(json!(items))
}

/// 폴더가 git 저장소(작업 트리) 안인지 봅니다. 위로 올라가며 .git(폴더, 또는 worktree 의 파일)을 찾고 git 은 부르지 않습니다.
fn in_git(cwd: &str) -> bool {
    !cwd.is_empty() && std::path::Path::new(cwd).ancestors().any(|d| d.join(".git").exists())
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

/// 실행 명령이 띄운 에이전트의 종류입니다. 프로그램 이름만 봅니다(다른 프로그램의 인자나 할 일 글에 든 codex · claude 는 보지 않음).
/// node · env · sh -c 처럼 다른 프로그램을 띄우는 것은 건너뛰고 그다음 것을 봅니다(sheet-side 의 startedKind 와 같은 규칙).
fn started_kind(argv: &Value) -> Option<&'static str> {
    const RUNNERS: [&str; 13] = ["node", "bun", "bunx", "npx", "env", "nice", "sh", "bash", "zsh", "fish", "cmd", "powershell", "pwsh"];
    for word in argv.as_array()?.iter().filter_map(Value::as_str) {
        let switch = word.len() == 2 && word.starts_with('/') && word.as_bytes()[1].is_ascii_alphabetic();
        let assign = word.split_once('=').is_some_and(|(name, _)| !name.is_empty() && name.chars().all(|c| c.is_alphanumeric() || c == '_'));
        if word.starts_with('-') || switch || assign {
            continue;
        }
        let program = word.split_whitespace().next().unwrap_or("").rsplit(['/', '\\']).next().unwrap_or("").to_lowercase();
        let program = [".exe", ".cmd", ".bat", ".ps1", ".mjs", ".js"].iter().find_map(|x| program.strip_suffix(x)).unwrap_or(&program);
        match program {
            "codex" => return Some("codex"),
            "claude" | "claude-code" => return Some("claude"),
            "agy" | "antigravity" => return Some("antigravity"),
            p if RUNNERS.contains(&p) => {}
            _ => return None,
        }
    }
    None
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
    let kind = started_kind(&terminal["foreground"]["argv"]).or_else(|| started_kind(&terminal["argv"]))?;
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
    // 지난번 앱이 남긴 값이면 그 탭은 아직 돌지 않아, 바꾼 설정을 받지 못합니다. 탭이 켜져 새 값을 내보낼 때까지 보내지 않습니다.
    running(shared, &live).then(|| {
        let mut live = live;
        live["session"] = json!(chat.session);
        live["name"] = json!(chat.title);
        live
    })
}

/// 대화 탭 상태(chat.live 의 값)가 이 앱에서 나온 것인지 봅니다. 탭은 켜질 때 상태를 한 번 꼭 내보내므로, 그렇지 않으면 아직 안 켜진 탭입니다.
fn running(shared: &Shared, live: &Value) -> bool {
    live["at"].as_u64().is_some_and(|at| at >= shared.app_started)
}

/// 글을 대화 탭의 중계에 바로 넘깁니다. 중계는 쉬는 중이면 바로, 일하는 중이면 턴이 끝난 뒤 넣습니다.
/// hc send 는 글을 넣은 뒤 턴이 시작되는지 5초까지 지켜봅니다. 일하는 중인 대화에서 그동안 이 연결이 멈추지 않게, 1.5초 안에 오류가 없으면 넘긴 것으로 봅니다.
fn hand_over(shared: &Shared, t: &str, text: &str) -> Result<String, String> {
    let (hc, t, text) = (shared.hc.clone(), t.to_owned(), text.to_owned());
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::Builder::new()
        .name("phone-send".into())
        .spawn(move || {
            let result = hc(&["send", "--force", "--", &t, &text]);
            if let Err(e) = &result {
                tracing::warn!("phone: hc send {t}: {e}");
            }
            let _ = tx.send(result);
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(Duration::from_millis(1500)).unwrap_or_else(|_| Ok(String::new()))
}

/// 아직 안 켜진 대화 탭이면 컴퓨터에서 켭니다(탭을 앞으로 가져오지는 않음). 켜지는 동안 거듭 부탁하지 않게 10초에 한 번만 합니다.
fn wake(shared: &Shared, pane: &str) {
    if running(shared, &shared_values(shared)["chat.live"][pane]) {
        return;
    }
    let now = now_ms();
    {
        let mut woken = shared.woken.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if woken.get(pane).is_some_and(|at| now.saturating_sub(*at) < 10_000) {
            return;
        }
        woken.insert(pane.to_owned(), now);
    }
    (shared.wake)(pane);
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

/// 모델 탭입니다: 계정마다 사용량(chat.accounts)과 등급별 다음 모델 · 기록을 모은 정도(chat.model-priority-auto).
/// 등급마다 일의 종류별 1위 · 다음 모델 · 남은 건수(kinds)를 같이 보냅니다.
/// 아껴 쓰기를 켠 회사의 모델(saved)은 고르는 순서(order)와 따로 보냅니다.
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
            let rows = |key: &str| -> Vec<Value> { t[key].as_array().into_iter().flatten().map(|m| json!({ "name": m["name"], "kind": m["kind"], "id": m["id"], "delegations": m["delegations"], "accepted": m["accepted"], "off": m["off"] })).collect() };
            let kinds: Vec<Value> = auto["axes"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|a| {
                    let order = a["tiers"].as_array()?.iter().find(|c| c["id"] == t["id"])?["order"].as_array()?;
                    let first = order.iter().find(|m| m["rank"] == 1).or(order.first())?;
                    let left: u64 = order.iter().filter_map(|m| m["left"].as_u64()).sum();
                    (order.len() > 1).then(|| json!({ "name": a["name"], "first": first["name"], "next": order[0]["name"], "left": left }))
                })
                .collect();
            json!({ "id": t["id"], "exploring": t["exploring"], "next": t["next"], "order": rows("order"), "saved": rows("saved"), "kinds": kinds })
        })
        .collect();
    json!({ "op": "models", "accounts": accounts, "explore": auto["explore"], "turns": auto["turns"], "delegations": auto["delegations"], "tiers": tiers })
}

/// 지난 대화를 PC 에 대화 탭으로 이어 엽니다(tab.new 의 props.resume). 글(task)이 있으면 열자마자 보냅니다.
/// HERDR 한국어 판: op 가 fork 면 그 답(at, 기록 줄 uuid)까지의 기록으로 갈래 친 새 대화 탭을 엽니다(PC 의 여기까지 대화 복제와 같은 props).
fn resume_chat(shared: &Shared, request: &Value) -> Value {
    let of = if request["op"] == "fork" { "fork" } else { "resume" };
    let fail = |message: &str| json!({ "op": "error", "of": of, "message": message });
    let (Some(agent), Some(id)) = (request["agent"].as_str(), request["id"].as_str()) else { return fail(&crate::i18n::tr("Choose a chat to continue.")) };
    let name = match agent {
        "claude" => "Claude",
        "codex" => "Codex",
        "antigravity" => "Antigravity",
        _ => return fail(&crate::i18n::tr("Unknown agent.")),
    };
    if id.len() < 8 || id.len() > 100 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return fail(&crate::i18n::tr("The chat id is not valid."));
    }
    let folder = request["folder"].as_str().map(str::to_owned).or_else(|| session_source(agent, id).as_ref().and_then(session_cwd));
    let mut props = json!({ "agent": agent, "resume": id });
    if of == "fork" {
        let Some(at) = request["at"].as_str().filter(|a| (8..=64).contains(&a.len()) && a.chars().all(|c| c.is_ascii_hexdigit() || c == '-')) else {
            return fail(&crate::i18n::tr("Choose an answer to branch from."));
        };
        props["fork"] = json!(true);
        props["at"] = json!(at);
    }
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
    let args = json!({ "mod": "chat", "name": request["title"].as_str().unwrap_or(name), "props": props }).to_string();
    match (shared.open_tab)(&args) {
        Ok(()) => json!({ "op": "done", "of": of, "id": id }),
        Err(e) => fail(&crate::i18n::trf("Could not open the chat: {}", &[&e])),
    }
}

/// 폰에서 바꾼 대화 탭 설정(모델 · 추론 수준 · 권한 모드)을 그 대화 탭에 넘깁니다. 대화 탭이 1초마다 remote.json 을 읽어 적용합니다(defaults/mods/chat/main.js 의 applyRemote).
fn set_remote(shared: &Shared, request: &Value, target: Option<String>) -> Value {
    let fail = |message: &str| json!({ "op": "error", "of": "set", "message": message });
    let Some((t, pane)) = target.and_then(|t| terminals(shared)?.into_iter().find(|i| i.t == t)?.chat.map(|c| (t, c.pane))) else { return fail(&crate::i18n::tr("Only chat tabs can be changed.")) };
    let pick = |k: &str| request[k].as_str().filter(|v| v.len() <= 100).map(str::to_owned);
    // 대기열 동작: { action: add · edit · steer · drop · up(한 칸 위로) · all · resume, id(대화 탭의 대기열 글 id), text(add · edit) }.
    let queue = request["queue"]["action"].as_str().filter(|a| matches!(*a, "add" | "edit" | "steer" | "drop" | "up" | "all" | "resume")).map(|a| {
        let text: Option<String> = request["queue"]["text"].as_str().map(|t| t.chars().take(20_000).collect());
        json!({ "action": a, "id": request["queue"]["id"].as_u64(), "text": text })
    });
    // 앱을 다시 켠 뒤 안 연 탭은 remote.json 을 읽지 않습니다. 보낸 글은 중계로 바로 넘기고(중계는 앱과 따로 돕니다), 탭은 켜서 나머지 요청을 읽게 합니다.
    if !running(shared, &shared_values(shared)["chat.live"][&pane]) {
        wake(shared, &pane);
        if let Some(text) = queue.as_ref().filter(|q| q["action"] == "add").and_then(|q| q["text"].as_str()).filter(|t| !t.trim().is_empty()) {
            return match hand_over(shared, &t, text) {
                Ok(_) => json!({ "op": "done", "of": "set", "queue": "add" }),
                Err(e) => fail(&crate::i18n::trf("Could not send it: {}", &[&e])),
            };
        }
    }
    // HERDR 한국어 판: 되감기는 PC 탭에 그 질문의 되감기 고르는 줄을 띄웁니다(파일까지 되돌리는 일이라 고르기는 PC 에서). 질문 글로 찾습니다.
    let rewind: Option<String> = request["rewind"].as_str().map(|t| t.chars().take(4000).collect());
    match push_remote(shared, json!({ "pane": pane, "model": pick("model"), "effort": pick("effort"), "mode": pick("mode"), "finish": pick("finish"), "stopTask": pick("stopTask"), "queue": queue, "rewind": rewind })) {
        Ok(()) => json!({ "op": "done", "of": "set", "queue": queue.as_ref().map(|q| q["action"].clone()) }),
        Err(e) => fail(&crate::i18n::trf("Could not change it: {}", &[&e])),
    }
}

/// HERDR 한국어 판: 대화 안 하위 에이전트 하나가 한 일입니다. 그 대화 탭이 data/phone/sub-<창 id>.json 에 3초마다 쓰고(main.js 의 writeSubLogs), 여기서는 읽어 보내기만 합니다.
/// 기기가 보는 동안 3초마다 물으므로, 대화 탭에 하는 부탁(remote.json 의 subagent)은 20초에 한 번만 쌓습니다. 1분 넘게 안 고쳐진 기록은 지난번 것이라 보내지 않습니다.
fn sub_log(shared: &Shared, request: &Value, t: &str) -> Value {
    static ASKED: Mutex<Option<HashMap<String, u64>>> = Mutex::new(None);
    let fail = |message: &str| json!({ "op": "error", "of": "sub", "message": message });
    let Some(key) = request["key"].as_str().filter(|k| !k.is_empty() && k.len() <= 120) else { return fail(&crate::i18n::tr("No record of this subagent was found.")) };
    let Some(pane) = terminals(shared).and_then(|items| items.into_iter().find(|i| i.t == t)?.chat).map(|c| c.pane) else { return fail(&crate::i18n::tr("No record of this subagent was found.")) };
    let now = now_ms();
    let due = {
        let mut asked = ASKED.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let asked = asked.get_or_insert_default();
        asked.retain(|_, at| now.saturating_sub(*at) < 20_000);
        let id = format!("{pane} {key}");
        let due = !asked.contains_key(&id);
        if due {
            asked.insert(id, now);
        }
        due
    };
    if due {
        // 앱을 다시 켠 뒤 안 연 탭은 켜져야 읽습니다.
        wake(shared, &pane);
        let _ = push_remote(shared, json!({ "pane": pane, "subagent": key }));
    }
    let log = shared.remote_file.parent().and_then(|dir| std::fs::read_to_string(dir.join(format!("sub-{pane}.json"))).ok()).and_then(|text| serde_json::from_str::<Value>(&text).ok()).map(|v| v[key].clone());
    let log = log.filter(|l| l["at"].as_u64().is_some_and(|at| now.saturating_sub(at) < 60_000));
    json!({ "op": "sub", "t": t, "key": key, "log": log })
}

/// HERDR 한국어 판: 브라우저로 보기의 대화 목록 동작입니다(이름 바꾸기 · 보관 · 보관 풀기 · 지우기, 에이전트 기록 보이기 · 숨기기). PC 의 대화 목록(defaults/mods/chat/panel.js 의 applyListRequests)이
/// remote.json 의 list 요청을 읽어 목록 메뉴와 같은 함수로 처리합니다. 지우기도 메뉴처럼 탭 · VS Code · 터미널에 열린 대화는 지우지 않습니다.
fn chat_action(shared: &Shared, request: &Value) -> Value {
    let fail = |message: &str| json!({ "op": "error", "of": "chat-action", "message": message });
    let send = |action: &str, list: Value| match push_remote(shared, json!({ "pane": null, "list": list })) {
        Ok(()) => json!({ "op": "done", "of": "chat-action", "action": action }),
        Err(e) => fail(&crate::i18n::trf("Could not change it: {}", &[&e])),
    };
    let action = request["action"].as_str().filter(|a| matches!(*a, "rename" | "archive" | "unarchive" | "delete"));
    let kind = request["kind"].as_str().filter(|k| matches!(*k, "claude" | "codex" | "antigravity"));
    // 에이전트 기록 묶음은 대화 하나가 아니라 에이전트마다 켜고 끕니다.
    let folder = shared_values(shared)["chat.index"]["folder"].clone();
    if let (Some("history"), Some(kind), Some(on)) = (request["action"].as_str(), kind, request["on"].as_bool()) {
        return send("history", json!({ "action": "history", "kind": kind, "on": on, "folder": folder }));
    }
    let id = request["id"].as_str().filter(|i| !i.is_empty() && i.len() <= 100 && i.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
    let name: Option<String> = request["name"].as_str().map(|n| n.trim().chars().take(200).collect());
    let (Some(action), Some(kind), Some(id)) = (action, kind, id) else { return fail(&crate::i18n::tr("Choose a chat to change.")) };
    if action == "rename" && name.as_deref().is_none_or(str::is_empty) {
        return fail(&crate::i18n::tr("Write a new name."));
    }
    send(action, json!({ "action": action, "kind": kind, "id": id, "name": name, "folder": folder }))
}

/// HERDR 한국어 판: 폰이 대화 목록을 볼 때 PC 의 대화 목록에 새로 읽기를 부탁합니다(remote.json 의 list.refresh, chat mod 의 panel.js 가 처리).
/// PC 의 대화 목록은 왼쪽 메뉴의 대화 탭이 보일 때만 읽어, 탭이 닫혀 있으면 폰이 낡은 목록을 보고 지우기 같은 요청도 처리되지 않았습니다.
/// 폰은 그 탭을 보는 동안 15초마다 목록을 받으므로, 부탁은 5초에 한 번만 쌓습니다.
fn ask_list_refresh(shared: &Shared) {
    static LAST: AtomicU64 = AtomicU64::new(0);
    let now = now_ms();
    if now.saturating_sub(LAST.load(Ordering::Relaxed)) < 5_000 {
        return;
    }
    LAST.store(now, Ordering::Relaxed);
    let _ = push_remote(shared, json!({ "pane": null, "list": { "action": "refresh" } }));
}

/// 폰 요청 하나를 remote.json 에 쌓습니다. 연달아 누른 동작이 서로 덮어쓰지 않게, 60초 안의 것 50개까지 둡니다(대화 탭 · 대화 목록이 1초마다 읽음).
/// 보낸 글(queue.add)은 탭이 늦게 읽어도 잃지 않게 15분까지 둡니다(폰의 "보내는 중" 말풍선과 같은 시간, main.js 의 applyRemote 도 같음).
fn push_remote(shared: &Shared, mut entry: Value) -> std::io::Result<()> {
    static WRITE: Mutex<()> = Mutex::new(());
    let _guard = WRITE.lock();
    let now = now_ms();
    let mut list: Vec<Value> = std::fs::read_to_string(&shared.remote_file)
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v["requests"].as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter(|r| now.saturating_sub(r["at"].as_u64().unwrap_or(0)) < if r["queue"]["action"] == "add" { 15 * 60_000 } else { 60_000 })
        .collect();
    let seq = list.iter().filter_map(|r| r["seq"].as_u64()).max().map_or(now, |last| last.max(now - 1) + 1);
    entry["seq"] = json!(seq);
    entry["at"] = json!(now);
    list.push(entry);
    let skip = list.len().saturating_sub(50);
    let body = json!({ "requests": list.split_off(skip) });
    if let Some(dir) = shared.remote_file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let tmp = shared.remote_file.with_extension("json.tmp");
    std::fs::write(&tmp, body.to_string()).and_then(|()| std::fs::rename(&tmp, &shared.remote_file))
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
                caps: r["caps"].as_array().map(|a| a.iter().filter_map(|c| c.as_str().map(str::to_owned)).collect()).unwrap_or_default(),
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
        // HERDR 한국어 판: Tailscale 주소는 후보에 두지 않습니다. 그 주소로 들어온 연결은 받지 않습니다(`via_tailscale`).
        let tailscale = match &i.addr {
            if_addrs::IfAddr::V4(a) => tailscale_iface(&i.name, a.ip, a.netmask),
            if_addrs::IfAddr::V6(a) => tailscale_v6(a.ip),
        };
        if tailscale {
            continue;
        }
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
            .map(|d| json!({ "key": d.key, "name": d.name, "paired": d.paired, "seen": d.seen, "online": live.contains_key(&d.key), "push": d.push.is_some(), "host": d.host }))
            .collect();
        let public = p.running.as_ref().map_or_else(|| public::Slot::default().status(p.saved.public_minutes()), |r| r.shared.public.status(p.saved.public_minutes()));
        // 퍼블릭 접근이 열려 있으면 그 주소를 맨 앞에 둡니다(QR 이 먼저 그 주소로 보임).
        let mut addresses = addresses();
        if let Some(host) = public["host"].as_str() {
            addresses.insert(0, json!({ "ip": host, "name": "public", "virtual": false }));
        }
        json!({
            "enabled": p.saved.enabled,
            "https": true,
            "ca": p.saved.ca.as_ref().map(|c| json!({ "name": c.cn, "fingerprint": c.fingerprint() })),
            "running": p.running.is_some(),
            "port": p.running.as_ref().map_or(p.saved.port, |r| r.port),
            "error": p.error,
            "addresses": addresses,
            "public": public,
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
        } else if !on {
            // 퍼블릭 접근도 끈 것으로 적습니다(브라우저로 보기를 다시 켤 때 저절로 인터넷에 열리지 않게).
            p.saved.public_until = None;
            if let Some(r) = p.running.take() {
                r.shared.stop.store(true, Ordering::Relaxed);
            }
        }
        store(&p.path, &p.saved);
    });
    status()
}

/// 퍼블릭 접근을 바꿉니다: { on } 은 켜고 끄기(앱을 다시 켜도 이어짐), { minutes } 는 열어 두는 시간(저장하고, 열려 있으면 지금부터 다시 셈),
/// { extend } 는 지금부터 다시 세기입니다.
pub fn set_public(change: &Value) -> Value {
    let on = change["on"].as_bool();
    let again = change["minutes"].is_number() || change["extend"] == true;
    let (shared, minutes) = with_phone(|p| {
        if let Some(m) = change["minutes"].as_u64().and_then(|m| u32::try_from(m).ok()).filter(|m| public::MINUTES.contains(m)) {
            p.saved.public_minutes = Some(m);
        }
        let until = match on {
            Some(true) if p.running.is_some() => Some(public::Span::from_now(p.saved.public_minutes()).until),
            Some(_) => None,
            None => p.saved.public_until.map(|was| if again { public::Span::from_now(p.saved.public_minutes()).until } else { was }),
        };
        p.saved.public_until = until;
        store(&p.path, &p.saved);
        (p.running.as_ref().map(|r| r.shared.clone()), p.saved.public_minutes())
    });
    if let Some(shared) = shared {
        if again {
            shared.public.keep(minutes);
        }
        match on {
            Some(true) => {
                if !public::open(&shared, public::Span::from_now(minutes)) {
                    with_phone(|p| {
                        p.saved.public_until = None;
                        store(&p.path, &p.saved);
                    });
                }
            }
            Some(false) => shared.public.close(),
            None => {}
        }
    }
    status()
}

/// https 를 켜거나 끕니다. 서버가 돌고 있으면 다시 엽니다(인증 기관 · 푸시 키는 처음 켤 때 만들고 끄더라도 남김).
pub fn set_https(on: bool) -> Value {
    with_phone(|p| {
        p.saved.https = on;
        store(&p.path, &p.saved);
        if let Some(r) = p.running.take() {
            r.shared.stop.store(true, Ordering::Relaxed);
            // 옛 서버가 들고 있던 최신 기기 목록(구독 포함)을 새 서버로 넘깁니다.
            if let Ok(devices) = r.shared.devices.lock() {
                p.saved.devices = devices.clone();
            }
            store(&p.path, &p.saved);
            start(p);
        }
    });
    resume_public();
    status()
}

/// 새 일회용 짝 맺기 토큰을 만들고, 그 주소로 여는 링크와 QR 칸을 돌려줍니다. 켜져 있지 않으면 오류입니다.
pub fn pair(ip: &str) -> Result<Value, String> {
    let (port, shared) = with_phone(|p| p.running.as_ref().map(|r| (r.port, r.shared.clone()))).ok_or("Turn on browser access first")?;
    let token = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(random_bytes::<18>());
    let until = now_ms() + PAIR_MS;
    let tunnel = shared.public.tunnel().filter(|t| t.host() == Some(ip));
    // 화면이 닫힌 것을 알기 전에 누른 것입니다. 같은 네트워크의 코드를 쓰지 않고 그렇다고 알립니다.
    if tunnel.is_none() && public::is_public(ip) {
        return Err(crate::i18n::tr("Public access is off"));
    }
    *tunnel.as_ref().map_or(&shared.pairing, |t| &t.pairing).lock().map_err(|e| e.to_string())? = Some((token.clone(), until));
    let host = if ip.contains(':') { format!("[{ip}]") } else { ip.to_owned() };
    // 짧은 꼴(#p=1.<서버 공개키 base64url>.<토큰>)로 넣어 QR 칸 수를 줄입니다(화면에서 칸이 커져 카메라가 잘 읽음). 기기는 예전 JSON 꼴도 읽습니다.
    let key = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(shared.secret.public_key().as_bytes());
    let url = if tunnel.is_some() { format!("https://{ip}/#p=1.{key}.{token}") } else { format!("http://{host}:{port}/#p=1.{key}.{token}") };
    Ok(json!({ "url": url, "expires": until, "qr": qr(&url)? }))
}

/// QR 칸입니다: { size, rows: ["0101…", …] }(1 은 검은 칸).
fn qr(text: &str) -> Result<Value, String> {
    // 화면에 띄우는 QR 은 가려지거나 닳지 않아 오류 정정은 가장 낮게(L) 두고, 그만큼 칸 수를 줄입니다.
    let code = qrcode::QrCode::with_error_correction_level(text.as_bytes(), qrcode::EcLevel::L).map_err(|e| e.to_string())?;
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
    pub(super) fn scratch(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("herdr-phone-{tag}-{}", hex(&random_bytes::<4>())));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 대화 탭 claude-1a2b3c(t7)의 대화 기록은 dir/claude-1a2b3c.events.jsonl, 첨부는 dir/uploads 에 둡니다.
    pub(super) fn shared_in(hc: Hc, dir: PathBuf) -> Arc<Shared> {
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
                        Chat { kind: "claude".to_owned(), title: "Claude: app".to_owned(), events: Some(events.clone()), pane: "p1".to_owned(), session: None, caps: vec!["allow".into(), "answer".into(), "lang".into()] },
                    ),
                    (
                        "claude-old".to_owned(),
                        Chat { kind: "claude".to_owned(), title: "Claude: 옛 대화".to_owned(), events: Some(events.with_file_name("claude-old.events.jsonl")), pane: "p2".to_owned(), session: None, caps: vec![] },
                    ),
                ])
            }),
            open_tab: Arc::new(|_| Ok(())),
            wake: Arc::new(|_| {}),
            woken: Mutex::new(HashMap::new()),
            app_started: 0,
            path: None,
            uploads: dir.join("uploads"),
            shared_file: dir.join("shared.json"),
            remote_file: dir.join("remote.json"),
            models: Mutex::new(HashMap::new()),
            tls: None,
            vapid: None,
            send_push: Arc::new(|_, _, _| push::Sent::Ok),
            visible: Mutex::new(HashMap::new()),
            unseen: Mutex::new(HashMap::new()),
            public: public::Slot::default(),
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
        // PC 의 새 대화처럼 지금 그룹에 들어갑니다(따로 Herdr 탭을 만들지 않음).
        assert!(args.get("group").is_none());
        assert_eq!(new_chat(&shared, &json!({ "agent": "rm", "folder": folder }))["op"], "error");
        assert_eq!(new_chat(&shared, &json!({ "agent": "claude", "folder": "relative/path" }))["op"], "error");
        assert_eq!(new_chat(&shared, &json!({ "agent": "claude", "folder": dir.join("none").to_string_lossy() }))["op"], "error");
        assert_eq!(opened.lock().unwrap().len(), 1);
        let picks = folders(&shared);
        assert!(picks["folders"].as_array().unwrap().iter().any(|f| f["name"] == "Home"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_continued_or_copied_chat_joins_the_group_shown_on_the_computer() {
        let dir = scratch("resume");
        let opened = Arc::new(Mutex::new(Vec::<String>::new()));
        let seen = opened.clone();
        let mut shared = Arc::try_unwrap(shared_in(Arc::new(|_| Ok(r#"{"terminals":[]}"#.into())), dir.clone())).ok().unwrap();
        shared.open_tab = Arc::new(move |args| {
            seen.lock().unwrap().push(args.to_owned());
            Ok(())
        });
        let folder = dir.to_string_lossy().into_owned();
        let ask = |op: &str| json!({ "op": op, "agent": "claude", "id": "11112222-aaaa-bbbb", "at": "33334444-cccc", "title": "제목", "folder": folder });
        assert_eq!(resume_chat(&shared, &ask("resume"))["op"], "done");
        assert_eq!(resume_chat(&shared, &ask("fork"))["of"], "fork");
        let args: Vec<Value> = opened.lock().unwrap().iter().map(|a| serde_json::from_str(a).unwrap()).collect();
        // 따로 Herdr 탭을 만들면(group: false) 열어 둔 탭들이 한 칸으로 묶여 보입니다.
        assert!(args.iter().all(|a| a.get("group").is_none()));
        assert!(args[0]["props"].get("fork").is_none());
        assert_eq!(args[1]["props"], json!({ "agent": "claude", "resume": "11112222-aaaa-bbbb", "fork": true, "at": "33334444-cccc", "folder": folder, "title": "제목" }));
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
        let (older, start, _) = read_back(&Source::Events(path.clone()), first).unwrap();
        assert!(start < first && !older.is_empty());
        // 앞 묶음의 마지막 사건 바로 다음이 지금 묶음의 첫 사건입니다(빠지거나 겹치지 않음).
        assert_eq!(older.last().unwrap()["at"].as_u64().unwrap() + 1, first_batch[0]["at"].as_u64().unwrap());
        let (oldest, zero, _) = read_back(&Source::Events(path.clone()), 0).unwrap();
        assert!(oldest.is_empty() && zero == 0);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// 읽는 단위보다 긴 줄(그림이 든 도구 결과)이 있어도 앞 기록이 거기서 멈추지 않고, 묶음마다 글이 나옵니다.
    #[test]
    fn older_events_pass_lines_longer_than_one_read_and_bring_messages() {
        let dir = scratch("older-long");
        let path = dir.join("rollout.jsonl");
        let source = Source::Codex(path.clone());
        let item = |payload: Value| format!("{}\n", json!({ "timestamp": "2027-01-01T00:00:00Z", "type": "response_item", "payload": payload }));
        let user = |n: usize| item(json!({ "type": "message", "role": "user", "content": [{ "type": "input_text", "text": format!("글 {n}") }] }));
        let picture = item(json!({ "type": "custom_tool_call_output", "output": "x".repeat(source.first() as usize * 2 + 7) }));
        // 글 스무 개마다 긴 출력이 하나씩 있습니다. 맨 끝은 쓰는 중인 줄이라 보내지 않습니다.
        let all: String = (0..60).map(|n| if n % 20 == 5 { user(n) + &picture } else { user(n) }).collect();
        std::fs::write(&path, format!("{all}{{\"type\":\"response_item\"")).unwrap();
        let (mut got, mut at, next) = read_back(&source, u64::MAX).unwrap();
        assert_eq!((got.len(), next), (BATCH_MESSAGES, all.len() as u64));
        while at > 0 {
            let (older, start, end) = read_back(&source, at).unwrap();
            assert!(start < at && end == at, "every batch moves on: {start} {at}");
            assert_eq!(older.len(), BATCH_MESSAGES, "every batch brings messages");
            got = older.into_iter().chain(got).collect();
            at = start;
        }
        let texts: Vec<&str> = got.iter().filter_map(|e| e["t"].as_str()).collect();
        assert_eq!(texts, (0..60).map(|n| format!("글 {n}")).collect::<Vec<_>>(), "nothing is lost or repeated");
        // 온전한 줄이 하나도 없는 파일입니다.
        std::fs::write(&path, "{\"k\":\"user\"").unwrap();
        assert_eq!(read_back(&source, u64::MAX).unwrap(), (Vec::new(), 0, 0));
        let _ = std::fs::remove_dir_all(dir);
    }

    /// 글 없이 도구 줄만 이어지면 줄 수로 끊습니다.
    #[test]
    fn a_batch_without_messages_stops_at_the_row_limit() {
        let dir = scratch("older-rows");
        let path = dir.join("a.events.jsonl");
        let row = format!("{}\n", json!({ "k": "tool", "t": "가".repeat(1000), "at": 1 }));
        std::fs::write(&path, row.repeat(2000)).unwrap();
        let (events, start, _) = read_back(&Source::Events(path), u64::MAX).unwrap();
        assert_eq!(events.len(), BATCH_ROWS);
        assert!(start > 0);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// 폰에서 보낸 글 뒤로 기록이 많이 쌓이면, 처음 보내는 묶음(끝부분)에는 그 글이 없습니다. entered 로는 찾아야 폰이 "보내는 중" 을 뺍니다.
    #[test]
    fn a_message_far_behind_the_first_batch_is_still_told_as_entered() {
        let dir = scratch("entered");
        let path = dir.join("a.events.jsonl");
        assert!(entered(&path).is_empty(), "no file yet");
        let now = now_ms();
        let user = |t: &str, at: u64| format!("{}\n", json!({ "k": "user", "t": t, "at": at }));
        let rows = format!("{}\n{}\n", json!({ "k": "tool", "id": "1", "t": "Bash ls", "at": now }), json!({ "k": "out", "id": "1", "t": "\"user\" ".repeat(500), "at": now })).repeat(300);
        std::fs::write(&path, format!("{}{}{}{}", user("두 시간 전", now - 7_200_000), user("그림을 갱신해 줘", now - 300_000), rows, "{\"k\":\"user\",\"t\":\"쓰는 중")).unwrap();
        let (first, start, _, _) = read_events_at(&path, None).unwrap();
        assert!(start > 0 && first.iter().all(|e| e["k"] != "user"), "the message is before the first batch");
        assert_eq!(entered(&path), vec![json!({ "t": "그림을 갱신해 줘", "at": now - 300_000 })]);
        // 오래된 것부터 최근 20개까지입니다.
        std::fs::write(&path, (0..30).map(|n| user(&format!("글 {n}"), now - 1000 + n)).collect::<String>()).unwrap();
        let texts = entered(&path);
        assert_eq!((texts.len(), &texts[0]["t"], &texts[19]["t"]), (20, &json!("글 10"), &json!("글 29")));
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
            { "type": "thinking", "thinking": "다음은 시험입니다" },
            { "type": "thinking", "thinking": "", "signature": "x" },
            { "type": "thinking", "thinking": "가".repeat(NOTE_LIMIT + 1) },
        ] } });
        let e = claude_events(&answer);
        // 글이 남은 생각은 답이고, 글 없는 생각은 빠지며, 아주 긴 생각은 접힌 "생각" 줄(think)입니다.
        assert_eq!((e.len(), e[0]["k"].as_str(), e[1]["t"].as_str(), e[3]["k"].as_str()), (4, Some("answer"), Some("Bash 빌드"), Some("think")));
        assert_eq!((e[2]["k"].as_str(), e[2]["t"].as_str()), (Some("answer"), Some("다음은 시험입니다")));
        // HERDR 한국어 판: 화면 번역은 T("…") 글과 스크립트 · 스타일 · 주석 밖 HTML 의 글 · 속성만 봅니다.
        let sample = r#"<html lang="en"><!-- 주석 --><style>.a{content:"x"}</style><button title="Back to the list">New chat</button>
            <input placeholder="Find &amp; open"><script>const a = T("Sent {}", 3) + T("Say \"hi\""); const b = "not this";</script></html>"#;
        assert_eq!(page_strings(sample), ["Back to the list", "Find & open", "New chat", "Say \"hi\"", "Sent {}"]);
        assert_eq!(PAGE.matches("/*TR*/{}").count(), 1);
        // HERDR 한국어 판: 화면 코드 판은 한 자리에 들어가고, ready 의 ver 와 같은 값입니다.
        assert_eq!(PAGE.matches("__PAGE_VER__").count(), 1);
        let served = page_for("ko");
        assert!(!served.contains("__PAGE_VER__") && served.contains(&format!("const PAGE_VER = \"{}\"", page_version())));
        assert_eq!(page_version().len(), 12);
        assert!(PAGE.contains(r#"<html lang="en">"#));
        // HERDR 한국어 판: 일하는 중에 보낸 글(queued_command 첨부)도 사용자 글입니다.
        let queued = json!({ "type": "attachment", "timestamp": "2026-12-19T02:56:20Z", "attachment": { "type": "queued_command", "prompt": "웹에서 보낸 글", "timestamp": "2026-12-19T02:56:15Z" } });
        assert_eq!(claude_events(&queued), vec![json!({ "k": "user", "t": "웹에서 보낸 글", "at": parse_time(Some("2026-12-19T02:56:15Z")) })]);
        // 그림을 붙였거나 대기열로 보낸 글은 조각 목록으로 남습니다.
        let blocks = json!({ "type": "attachment", "attachment": { "type": "queued_command", "prompt": [{ "type": "text", "text": "조각 글" }, { "type": "image", "source": {} }], "timestamp": "2026-12-19T02:56:15Z" } });
        assert_eq!(claude_events(&blocks)[0]["t"], "조각 글");
        // 멈춘 턴의 표시 줄은 사용자 글이 아니라 "중지했습니다" 한 줄(note)입니다.
        for marker in ["[Request interrupted by user for tool use]", "[Request interrupted by user]"] {
            let line = json!({ "type": "user", "message": { "content": [{ "type": "text", "text": marker }] } });
            assert_eq!(claude_events(&line)[0]["k"], "note");
        }
        assert_eq!(claude_events(&json!({ "type": "user", "message": { "content": "[Request interrupted by user] 이건 사람 글" } }))[0]["k"], "user");
        // 받는 즉시 남는 enqueue 줄은 보낸 글(queued, mid)이고, 백그라운드 작업 알림 · 다른 에이전트 글은 사건이 없습니다.
        let enqueue = json!({ "type": "queue-operation", "operation": "enqueue", "timestamp": "2026-12-19T22:56:53Z", "content": "회사 망이면 IP 로 되나?" });
        assert_eq!(claude_events(&enqueue), vec![json!({ "k": "queued", "t": "회사 망이면 IP 로 되나?", "at": parse_time(Some("2026-12-19T22:56:53Z")), "mid": true })]);
        for machine in ["<task-notification>\n<task-id>b1</task-id>\n</task-notification>", "<agent-message from=\"a\">hi</agent-message>"] {
            assert!(claude_events(&json!({ "type": "queue-operation", "operation": "enqueue", "content": machine })).is_empty());
            assert!(claude_events(&json!({ "type": "attachment", "attachment": { "type": "queued_command", "prompt": machine } })).is_empty());
        }
        assert!(claude_events(&json!({ "type": "queue-operation", "operation": "remove", "content": "회사 망이면 IP 로 되나?" })).is_empty());
        // 쉬는 동안 끝난 백그라운드 작업 알림 · 명령 출력은 일반 user 줄로 남아도 보이지 않고, 다른 에이전트의 hc 글은 보입니다(PC 의 typed 와 같음).
        for machine in ["<task-notification>\n<task-id>b1</task-id>\n</task-notification>", "<local-command-stdout>ok</local-command-stdout>"] {
            assert!(claude_events(&json!({ "type": "user", "message": { "content": machine } })).is_empty(), "{machine}");
        }
        let hc = "<hc from=\"t1\" name=\"w\">끝났습니다</hc>";
        assert_eq!(claude_events(&json!({ "type": "user", "message": { "content": hc } }))[0]["k"], "user");
        // HERDR 한국어 판: 질문 도구는 질문 · 고를 것(q)을 같이 넘깁니다.
        let asked = json!({ "type": "assistant", "message": { "content": [{ "type": "tool_use", "name": "AskUserQuestion", "input": { "questions": [
            { "question": "어디에 올릴까요?", "header": "올릴 곳", "multiSelect": false, "options": [{ "label": "GitHub", "description": "공개" }, { "label": "GitLab" }] }] } }] } });
        let q = &claude_events(&asked)[0]["q"];
        assert_eq!(q[0]["question"], "어디에 올릴까요?");
        assert_eq!((q[0]["multi"].as_bool(), q[0]["options"][0]["label"].as_str(), q[0]["options"][1]["description"].as_str()), (Some(false), Some("GitHub"), Some("")));
        let env = json!({ "type": "response_item", "payload": { "type": "message", "role": "user", "content": [{ "type": "input_text", "text": "<environment_context>...</environment_context>" }] } });
        assert!(codex_events(&env).is_empty());
        let ask = json!({ "type": "response_item", "payload": { "type": "message", "role": "user", "content": [{ "type": "input_text", "text": "테스트 돌려 줘" }] } });
        assert_eq!(codex_events(&ask)[0]["k"], "user");
        let call = json!({ "type": "response_item", "payload": { "type": "function_call", "name": "shell", "arguments": "{\"command\":[\"bash\",\"-lc\",\"cargo test\"]}" } });
        assert_eq!(codex_events(&call)[0]["t"], "Command cargo test");
        let patch = json!({ "type": "response_item", "payload": { "type": "custom_tool_call", "name": "apply_patch", "input": "*** Begin Patch\n*** Update File: src/a.rs\n" } });
        assert_eq!(codex_events(&patch)[0]["t"], "Edit files src/a.rs");
        // HERDR 한국어 판: 새 Codex 의 묶음 실행(exec)은 줄을 만들지 않고, 안의 명령 · 파일 변경(item_completed)이 줄과 출력이 됩니다.
        let wrapped = json!({ "type": "response_item", "payload": { "type": "custom_tool_call", "name": "exec", "input": "text((await tools.exec_command({cmd:`ls`})).output)" } });
        assert!(codex_events(&wrapped).is_empty());
        let ran = json!({ "type": "event_msg", "timestamp": "2026-12-21T00:39:50Z", "payload": { "type": "item_completed", "item": {
            "type": "CommandExecution", "id": "exec-1", "command": ["/bin/zsh", "-lc", "node src/index.js\necho 끝"], "aggregated_output": "남은 할 일: 2개\n", "exit_code": 0, "status": "completed" } } });
        let e = codex_events(&ran);
        assert_eq!((e[0]["k"].as_str(), e[0]["t"].as_str(), e[0]["id"].as_str()), (Some("tool"), Some("Command node src/index.js"), Some("exec-1")));
        assert_eq!((e[1]["k"].as_str(), e[1]["t"].as_str(), e[1]["err"].as_bool()), (Some("out"), Some("남은 할 일: 2개\n"), Some(false)));
        let edited = json!({ "type": "event_msg", "payload": { "type": "item_completed", "item": {
            "type": "FileChange", "id": "exec-2", "status": "completed", "changes": { "/w/todo-app/src/todo.js": { "type": "update", "unified_diff": "@@ -1 +1 @@\n-a\n+b" } } } } });
        let e = codex_events(&edited);
        assert_eq!((e[0]["t"].as_str(), e[1]["t"].as_str()), (Some("Edit files src/todo.js"), Some("@@ -1 +1 @@\n-a\n+b")));
        // 글 · 사용자 글 항목은 response_item 의 message 가 맡아 겹쳐 보내지 않습니다.
        assert!(codex_events(&json!({ "type": "event_msg", "payload": { "type": "item_completed", "item": { "type": "AgentMessage", "id": "m" } } })).is_empty());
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
        // 다른 프로그램의 인자에 든 이름으로 기본 모델을 붙이지 않고, 할 일 글에 든 이름으로 회사를 바꾸지 않습니다.
        for argv in [json!(["python3", "-I", "/w/baton.py", "--codex-notify", "t104"]), json!(["python3", "watch.py", "claude"]), json!(["vim", "/w/claude/notes.md"])] {
            assert_eq!(launched_model(&t(argv.clone()), &values), None, "{argv}");
        }
        assert_eq!(launched_model(&t(json!(["claude", "-p", "codex 대화를 검토"])), &values).as_deref(), Some("Default"));
        // 다른 프로그램을 거쳐 띄운 것과, 앞에서 도는 프로그램의 이름이 판 번호뿐인 것도 알아봅니다.
        for argv in [json!(["/bin/zsh", "-lc", "claude --model sonnet"]), json!(["env", "A=1", "claude", "--model", "sonnet"]), json!(["cmd.exe", "/c", "C:\\x\\claude.cmd", "--model", "sonnet"]), json!(["node", "/opt/homebrew/bin/claude", "--model", "sonnet"])] {
            assert_eq!(launched_model(&t(argv.clone()), &values).as_deref(), Some("Sonnet 5.5"), "{argv}");
        }
        assert_eq!(launched_model(&json!({ "foreground": { "argv": ["/x/versions/2.1.354", "--model", "sonnet"] }, "argv": ["claude", "--model", "sonnet"] }), &values).as_deref(), Some("Sonnet 5.5"));
        let agent = json!({ "type": "assistant", "message": { "content": [{ "type": "tool_use", "name": "Agent", "input": { "description": "문서 정리", "model": "haiku" } }] } });
        assert_eq!(claude_events(&agent)[0]["t"], "Agent 문서 정리 · haiku");
    }

    /// 하위 에이전트가 한 일은 대화 탭에 부탁하고(20초에 한 번) 그 탭이 쓴 파일에서 읽습니다. 1분 넘게 안 고쳐진 기록 · 다른 하위 에이전트 · 대화 탭이 아닌 터미널은 보내지 않습니다.
    #[test]
    fn a_subagent_record_is_asked_for_and_read_from_the_chat_tab() {
        let dir = scratch("sublog");
        std::fs::write(dir.join("shared.json"), json!({ "chat.live": { "p1": { "at": now_ms() } } }).to_string()).unwrap();
        let hc: Hc = Arc::new(|_| Ok(r#"{"terminals":[{"address":"t7","name":"claude-1a2b3c","state":"live"},{"address":"t9","name":"x","state":"live"}]}"#.into()));
        let shared = shared_in(hc, dir.clone());
        let ask = |t: &str, key: &str| sub_log(&shared, &json!({ "key": key }), t);
        let first = ask("t7", "e-sublog-test");
        assert_eq!((first["op"].as_str(), first["key"].as_str(), &first["log"]), (Some("sub"), Some("e-sublog-test"), &Value::Null), "nothing is written yet");
        let write = |at: u64| std::fs::write(dir.join("sub-p1.json"), json!({ "e-sublog-test": { "name": "문서 검토", "at": at, "steps": [{ "kind": "tool", "text": "Read a.md" }] } }).to_string()).unwrap();
        write(now_ms());
        assert_eq!(ask("t7", "e-sublog-test")["log"]["steps"][0]["text"], "Read a.md");
        assert_eq!(ask("t7", "e-other")["log"], Value::Null, "only the one that was asked for");
        write(now_ms() - 61_000);
        assert_eq!(ask("t7", "e-sublog-test")["log"], Value::Null, "an old record is from the last time it was open");
        let v: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("remote.json")).unwrap()).unwrap();
        let asked: Vec<_> = v["requests"].as_array().unwrap().iter().map(|r| (r["pane"].as_str().unwrap(), r["subagent"].as_str().unwrap())).collect();
        assert_eq!(asked, [("p1", "e-sublog-test"), ("p1", "e-other")], "asking every 3 seconds doesn't pile up");
        assert_eq!(ask("t9", "e1")["op"], "error", "not a chat tab");
        assert_eq!(ask("t7", "")["op"], "error");
        assert_eq!(ask("t7", &"e".repeat(121))["op"], "error");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// 폰 요청은 목록으로 쌓여(연달아 눌러도 덮어쓰지 않음) 차례 번호가 늘고, 대화 탭이 아닌 터미널은 거절합니다.
    #[test]
    fn phone_requests_stack_up_for_the_chat_tab() {
        let dir = scratch("remote");
        std::fs::write(dir.join("shared.json"), json!({ "chat.live": { "p1": { "at": now_ms() } } }).to_string()).unwrap();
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

    /// 앱을 다시 켠 뒤 안 연 탭(chat.live 가 지난번 앱의 값)에 보낸 글은 remote.json 이 아니라 중계로 바로 가고, 탭은 한 번만 켜 달라고 합니다.
    /// 탭이 돌면 예전처럼 remote.json 으로 갑니다(되감기 지점 · 대기열을 탭이 맡음).
    #[test]
    fn a_message_to_a_tab_that_has_not_started_goes_straight_to_the_relay() {
        let dir = scratch("unstarted");
        let calls = Arc::new(Mutex::new(Vec::<String>::new()));
        let seen = calls.clone();
        let hc: Hc = Arc::new(move |args| {
            if args[0] == "ls" {
                return Ok(r#"{"terminals":[{"address":"t7","name":"claude-1a2b3c","state":"live"},{"address":"t9","name":"x","state":"live"}]}"#.into());
            }
            seen.lock().unwrap().push(args.join(" "));
            if args.last() == Some(&"거절") { Err("no terminal".into()) } else { Ok(String::new()) }
        });
        let woken = Arc::new(Mutex::new(Vec::<String>::new()));
        let woke = woken.clone();
        let mut shared = Arc::try_unwrap(shared_in(hc, dir.clone())).ok().unwrap();
        shared.app_started = 1_000;
        shared.wake = Arc::new(move |pane| woke.lock().unwrap().push(pane.to_owned()));
        let live = |at: u64| std::fs::write(dir.join("shared.json"), json!({ "chat.live": { "p1": { "model": "opus", "at": at } } }).to_string()).unwrap();
        let add = |text: &str| set_remote(&shared, &json!({ "queue": { "action": "add", "text": text } }), Some("t7".into()));
        live(999);
        assert_eq!(live_of(&shared, "t7"), None, "the last run's state isn't shown");
        assert_eq!(add("하나")["queue"], "add");
        assert_eq!(*calls.lock().unwrap(), ["send --force -- t7 하나"]);
        assert_eq!(add("거절")["op"], "error", "a refusal reaches the phone");
        assert!(!dir.join("remote.json").exists());
        // 설정은 켜진 탭이 읽게 쌓아 둡니다.
        assert_eq!(set_remote(&shared, &json!({ "model": "sonnet" }), Some("t7".into()))["op"], "done");
        assert!(dir.join("remote.json").exists());
        assert_eq!(*woken.lock().unwrap(), ["p1"], "asked once while it starts");
        live(1_000);
        assert_eq!(live_of(&shared, "t7").unwrap()["model"], "opus");
        assert_eq!(add("둘")["queue"], "add");
        assert_eq!(calls.lock().unwrap().len(), 2, "a running tab takes it from remote.json");
        let v: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("remote.json")).unwrap()).unwrap();
        assert_eq!(v["requests"][1]["queue"]["text"], "둘");
        // 대화 탭이 아닌 터미널에는 hc 가 받을 수 있는 때인지 먼저 봅니다(--force 없음).
        let mut state = State::default();
        assert_eq!(act(&shared, &json!({ "op": "send", "t": "t9", "text": "셋" }), &mut state).unwrap()["op"], "done");
        assert_eq!(act(&shared, &json!({ "op": "send", "t": "t7", "text": "넷" }), &mut state).unwrap()["op"], "done");
        assert_eq!(calls.lock().unwrap()[2..], ["send -- t9 셋", "send --force -- t7 넷"]);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// 보낸 글은 15분, 설정 · 중지는 60초 동안 남깁니다.
    #[test]
    fn a_message_waits_longer_than_a_setting() {
        let dir = scratch("keep");
        let shared = shared_in(Arc::new(|_| Ok(String::new())), dir.clone());
        let old = now_ms() - 5 * 60_000;
        let entry = |action: &str, at: u64| json!({ "pane": "p1", "seq": at, "at": at, "queue": { "action": action, "text": action } });
        std::fs::write(dir.join("remote.json"), json!({ "requests": [entry("add", old - 11 * 60_000), entry("add", old), entry("drop", old)] }).to_string()).unwrap();
        push_remote(&shared, json!({ "pane": "p1", "model": "opus" })).unwrap();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("remote.json")).unwrap()).unwrap();
        let kept: Vec<_> = v["requests"].as_array().unwrap().iter().map(|r| (r["queue"]["action"].as_str(), r["at"] == old)).collect();
        assert_eq!(kept, [(Some("add"), true), (None, false)]);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// HERDR 한국어 판: 옛 중계(caps 없음)에는 허용 · 질문 답을 보내지 않습니다(글로 넘어가 대화에 들어가므로).
    /// 대화 목록 동작은 창(pane) 없는 list 요청으로 쌓이고, 이름 · id 가 맞지 않으면 거절합니다.
    #[test]
    fn old_relays_refuse_phone_answers_and_list_actions_stack_up() {
        let dir = scratch("old-relay");
        let hc: Hc = Arc::new(|_| Ok(r#"{"terminals":[{"address":"t7","name":"claude-1a2b3c","state":"live"},{"address":"t5","name":"claude-old","state":"live"}]}"#.into()));
        let shared = shared_in(hc, dir.clone());
        let mut state = State::default();
        let old = act(&shared, &json!({ "op": "approve", "t": "t5", "allow": true }), &mut state).unwrap();
        assert!(old["op"] == "error" && old["message"].as_str().unwrap().contains("reopen the chat"), "{old}");
        assert_eq!(act(&shared, &json!({ "op": "answer", "t": "t5", "answers": null }), &mut state).unwrap()["op"], "error");
        assert_eq!(act(&shared, &json!({ "op": "approve", "t": "t7", "allow": false }), &mut state).unwrap()["op"], "done");
        assert_eq!(act(&shared, &json!({ "op": "chat-action", "action": "archive", "kind": "antigravity", "id": "abc-123" }), &mut state).unwrap()["op"], "done");
        assert_eq!(act(&shared, &json!({ "op": "chat-action", "action": "rename", "kind": "claude", "id": "abc-123", "name": " 새 이름 " }), &mut state).unwrap()["op"], "done");
        assert_eq!(act(&shared, &json!({ "op": "chat-action", "action": "rename", "kind": "claude", "id": "abc-123", "name": " " }), &mut state).unwrap()["op"], "error");
        assert_eq!(act(&shared, &json!({ "op": "chat-action", "action": "delete", "kind": "claude", "id": "../x" }), &mut state).unwrap()["op"], "error");
        assert_eq!(act(&shared, &json!({ "op": "chat-action", "action": "archive", "kind": "gemini", "id": "abc-123" }), &mut state).unwrap()["op"], "error");
        // 에이전트 기록 보이기 · 숨기기는 대화 id 없이 에이전트와 켤지(on)만 받습니다.
        assert_eq!(act(&shared, &json!({ "op": "chat-action", "action": "history", "kind": "codex", "on": true }), &mut state).unwrap()["op"], "done");
        assert_eq!(act(&shared, &json!({ "op": "chat-action", "action": "history", "kind": "codex" }), &mut state).unwrap()["op"], "error");
        assert_eq!(act(&shared, &json!({ "op": "chat-action", "action": "history", "kind": "gemini", "on": true }), &mut state).unwrap()["op"], "error");
        let v: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("remote.json")).unwrap()).unwrap();
        let lists: Vec<(Value, Value)> = v["requests"].as_array().unwrap().iter().rev().take(2).map(|r| (r["pane"].clone(), r["list"].clone())).collect();
        assert_eq!(lists[0], (Value::Null, json!({ "action": "history", "kind": "codex", "on": true, "folder": null })));
        assert_eq!((lists[1].0.clone(), lists[1].1["action"].clone(), lists[1].1["name"].clone()), (Value::Null, json!("rename"), json!("새 이름")));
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

    /// HERDR 한국어 판: 변경 사항 보기는 git 저장소에서 파일 목록 · diff 를 주고, 저장소가 아니면 알립니다.
    #[test]
    fn changes_come_from_git_in_the_chat_folder() {
        let dir = std::env::temp_dir().join(format!("herdr-diff-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let run = |args: &[&str]| assert!(std::process::Command::new("git").arg("-C").arg(&dir).args(args).output().unwrap().status.success(), "{args:?}");
        let cwd = dir.to_str().unwrap();
        assert!(git_changes(cwd).is_err());
        // 폰은 저장소 안일 때만 변경 사항 단추를 보입니다(하위 폴더도 저장소 안).
        assert!(!in_git(cwd) && !in_git(""));
        run(&["init", "-q"]);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        assert!(in_git(cwd) && in_git(dir.join("sub").to_str().unwrap()));
        run(&["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "first"]);
        std::fs::write(dir.join("새 파일.txt"), "hello\n").unwrap();
        run(&["add", "새 파일.txt"]);
        std::fs::write(dir.join("other.txt"), "x\n").unwrap();
        let (status, diff, cut) = git_changes(cwd).unwrap();
        // 띄어쓰기가 든 이름은 git 이 따옴표로 감쌉니다(A  "새 파일.txt").
        assert!(status.contains("새 파일.txt") && status.starts_with("A ") && status.contains("?? other.txt"), "{status}");
        assert!(diff.contains("+hello") && !cut, "{diff}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// HERDR 한국어 판: Tailscale 주소(IPv4 /32 · 이름이 Tailscale 인 어댑터 · IPv6 fd7a:115c:a1e0::/48)로 들어온 연결은 받지 않고,
    /// 통신사 CGNAT 를 나눠 쓰는 테더링 주소 · 다른 사설 주소로 들어온 연결은 그대로 둡니다.
    #[test]
    fn connections_through_a_tailscale_address_are_refused() {
        let ip = |s: &str| s.parse::<Ipv4Addr>().unwrap();
        let ifaces = vec![
            ("utun4".to_owned(), ip("100.101.102.103"), ip("255.255.255.255")),
            ("Tailscale".to_owned(), ip("100.90.1.2"), ip("255.192.0.0")),
            ("en0".to_owned(), ip("100.70.0.5"), ip("255.255.255.0")),
        ];
        assert!(via_tailscale_in(ip("100.101.102.103"), &ifaces));
        assert!(via_tailscale_in(ip("100.90.1.2"), &ifaces));
        // 테더링의 CGNAT(/24, 이름도 Tailscale 아님) · 목록에 없는 주소는 Tailscale 로 보지 않습니다.
        assert!(!via_tailscale_in(ip("100.70.0.5"), &ifaces));
        assert!(!via_tailscale_in(ip("100.64.9.9"), &ifaces));
        assert!(!tailscale_iface("en0", ip("192.168.0.2"), ip("255.255.255.255")));
        assert!(tailscale_v6("fd7a:115c:a1e0::1234".parse().unwrap()));
        assert!(!tailscale_v6("fd00::5".parse().unwrap()));
        assert!(via_tailscale(Some("fd7a:115c:a1e0:ab12::1".parse().unwrap())));
        assert!(!via_tailscale(Some("fd00::5".parse().unwrap())));
        assert!(!via_tailscale(Some("192.168.0.5".parse().unwrap())));
        assert!(!via_tailscale(None));
    }

    /// HERDR 한국어 판: 짝 기록에 남기는 주소는 Host 에서 포트만 뗍니다(IPv6 는 대괄호째, 포트 없으면 그대로).
    #[test]
    fn the_paired_host_keeps_the_name_without_the_port() {
        assert_eq!(host_only("woong-mbp.local:6790").as_deref(), Some("woong-mbp.local"));
        assert_eq!(host_only("192.168.0.5:6790").as_deref(), Some("192.168.0.5"));
        assert_eq!(host_only("[fe80::1]:6790").as_deref(), Some("[fe80::1]"));
        assert_eq!(host_only("[fe80::1]").as_deref(), Some("[fe80::1]"));
        assert_eq!(host_only("woong-mbp.local").as_deref(), Some("woong-mbp.local"));
        // 상대가 보낸 이상한 Host 는 남기지 않습니다(빈 이름 · 대괄호 없는 IPv6 · 대괄호 뒤 글자 · 숫자 아닌 포트).
        for bad in [":6790", "2001:db8::1234", "[fe80::1]x", "[]:6790", "[fe80::1]:", "host:port", ""] {
            assert_eq!(host_only(bad), None, "{bad}");
        }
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
                std::thread::spawn(move || handle(stream, s, None));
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
        // HERDR 한국어 판: 질문 양식의 답은 /답 <JSON> 으로, 넘기기는 null 로 갑니다. 꼴이 틀린 답 · 대화 탭이 아닌 곳은 오류입니다.
        assert_eq!(ask(json!({ "op": "answer", "t": "t7", "answers": { "어디?": "GitHub" } }))["op"], "done");
        assert_eq!(ask(json!({ "op": "answer", "t": "t7", "answers": null }))["op"], "done");
        assert_eq!(ask(json!({ "op": "answer", "t": "t7", "answers": { "어디?": 1 } }))["op"], "error");
        assert_eq!(ask(json!({ "op": "answer", "t": "t8", "answers": null }))["op"], "error", "not a chat tab");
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
        // 처음 보내는 묶음에는 최근에 들어간 글과 이 컴퓨터의 시각이 같이 옵니다(폰이 "보내는 중" 을 뺌). 한 시간보다 오래된 글은 뺍니다.
        assert_eq!(chat["entered"], json!([]), "{chat}");
        assert!(chat["now"].as_u64().is_some_and(|at| at.abs_diff(now_ms()) < 60_000), "{chat}");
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
        assert!(log.contains(&r#"send --force -- t7 /answer {"어디?":"GitHub"}"#.to_owned()) && log.contains(&"send --force -- t7 /answer null".to_owned()), "{log:?}");
        assert!(log.contains(&"send --force -- t7 안녕".to_owned()) && log.contains(&"send --force -- t7 /allow".to_owned()) && log.contains(&"keys -- t7 enter".to_owned()) && log.contains(&"send --force -- t7 -h".to_owned()), "{log:?}");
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
            "chat.subagents": { "t7": [{ "key": "e1", "name": "문서 검토", "model": "haiku", "since": now_ms() - 75_000 }] },
            "chat.live": { "p1": {
                "kind": "claude", "model": "opus", "modelLabel": "Opus 5.5", "models": [{ "value": "opus", "label": "Opus 5.5" }, { "value": "sonnet", "label": "Sonnet 5.5" }],
                "effort": "high", "efforts": [{ "value": "high", "label": "높음" }, { "value": "max", "label": "최대" }],
                "mode": "default", "modes": [{ "value": "default", "label": "묻기" }, { "value": "auto", "label": "자동" }], "context": 42, "busy": true,
                "queue": [{ "id": 5, "text": "이것도 부탁해", "files": 0 }], "queuePaused": false,
                "at": now_ms(), "busySince": now_ms() - 254_000, "tasks": [{ "id": "task-1", "kind": "local_bash", "description": "시험 서버 띄우기", "started": now_ms() - 117_000, "stopping": false }],
            } },
            "chat.index": { "folder": "/w", "at": now_ms(), "sections": [{ "kind": "claude", "groups": [
                { "name": "WORK", "archived": false, "items": [{ "id": "aaaaaaaa-1111-2222", "title": "지난 대화 하나", "at": now_ms() - 3_600_000 }] },
                { "name": null, "archived": true, "items": [{ "id": "bbbbbbbb-3333-4444", "title": "보관한 대화", "at": now_ms() - 86_400_000 }] },
            ] }, { "kind": "codex", "groups": [
                { "name": null, "archived": false, "items": [{ "id": "cccccccc-5555-6666", "title": "화면 시안 견주기", "at": now_ms() - 7_200_000 }] },
            ] }, { "kind": "antigravity", "groups": [
                { "name": "그림", "archived": false, "items": [{ "id": "dddddddd-7777-8888", "title": "이펙트 점검", "at": now_ms() - 9_000_000 }] },
            ] }] },
            "chat.activity": [{ "kind": "done", "title": "Claude: 지난 대화 하나", "preview": "정리를 마쳤습니다", "at": now_ms() - 3_600_000, "agent": "claude", "session": "aaaaaaaa-1111-2222", "folder": "/w" }],
            "chat.accounts": { "accounts": { "claude": { "email": "me@example.com", "plan": "Max" } }, "usage": { "claude": [{ "label": "Weekly", "percent": 100, "resets": now_ms() + 86_400_000 }] } },
            "chat.model-priority-auto": { "explore": { "need": 80, "got": 20 }, "turns": 12, "delegations": 3,
                "tiers": [{ "id": "heavy", "exploring": true, "next": "gpt-x", "order": [{ "name": "GPT X", "id": "gpt-x", "kind": "codex", "delegations": 0 }],
                    "saved": [{ "name": "Gemini Helium", "id": "gemini-helium", "kind": "antigravity", "delegations": 8, "accepted": 0.92 }] }],
                "axes": [{ "id": "agent", "name": "Coding", "tiers": [{ "id": "heavy", "order": [{ "name": "GPT X", "id": "gpt-x", "rank": 2, "left": 5 }, { "name": "Claude Fable 5.2", "id": "claude-fable-5-2", "rank": 1, "left": 2 }] }] }] },
        });
        std::fs::write(dir.join("shared.json"), fixture.to_string()).unwrap();
        // 대화 탭이 쓰는 하위 에이전트 기록입니다. 3초마다 한 단계씩 늘고, PHONE_E2E_SUB 초(기본 40초) 뒤 끝납니다.
        let (sub_file, sub_since) = (dir.join("sub-p1.json"), now_ms() - 75_000);
        let sub_done = Duration::from_secs(std::env::var("PHONE_E2E_SUB").ok().and_then(|p| p.parse().ok()).unwrap_or(40));
        std::thread::spawn(move || {
            for n in 0u64.. {
                let done = began.elapsed() > sub_done;
                let mut steps = vec![json!({ "kind": "text", "text": "문서 세 개를 읽고 **어긋난 곳**을 찾겠습니다." })];
                steps.extend((0..12 + n.min(20)).map(|i| if i % 4 == 3 { json!({ "kind": "tool", "text": format!("Bash grep -rn \"설치 절차\" docs/guide-{i}.md README.md scripts/install-macos --include=*.md") }) } else { json!({ "kind": "tool", "text": format!("Read docs/guide-{i}.md") }) }));
                let log = json!({ "e1": { "name": "문서 검토", "model": "haiku", "status": if done { "done" } else { "working" }, "since": sub_since, "at": now_ms(), "steps": steps,
                    "report": if done { json!("## 결과\n- 설치 절이 **두 문서에서 다릅니다**.\n- `README.md` 를 고치면 됩니다.") } else { Value::Null } } });
                if std::fs::write(&sub_file, log.to_string()).is_err() {
                    return;
                }
                std::thread::sleep(Duration::from_secs(3));
            }
        });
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
        // 화면은 https 에서만 짝을 맺습니다. 시험용 인증서라 브라우저의 경고를 넘기고 엽니다(크롬은 --ignore-certificate-errors).
        shared.tls = Some(TlsState { ca: tls::new_ca("test-mac").unwrap(), names: vec!["test-mac.local".into()], issued: Mutex::new(None) });
        let shared = Arc::new(shared);
        *shared.pairing.lock().unwrap() = Some(("tok".into(), now_ms() + 600_000));
        // 앱과 같이 IPv4 · IPv6 로 엽니다(같은 네트워크 주소만 받음). 127.0.0.1 · [::1] · 이 컴퓨터의 LAN 주소로 열어 봅니다.
        for listener in bind_all(port).unwrap() {
            let server = shared.clone();
            std::thread::spawn(move || accept_loop(listener, server, None));
        }
        let fragment = json!({ "v": 1, "k": b64().encode(shared.secret.public_key().as_bytes()), "t": "tok" });
        println!("URL https://127.0.0.1:{port}/#p={}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(fragment.to_string()));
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
        // 짧은 꼴 링크는 IPv4 면 37칸(5판), 긴 IPv6 주소도 41칸(6판) 안에 듭니다(예전 JSON 꼴 · 오류 정정 M 은 49칸).
        let key = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode([7u8; 32]);
        let token = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode([1u8; 18]);
        assert!(qr(&format!("http://192.168.0.5:6790/#p=1.{key}.{token}")).unwrap()["size"].as_u64().unwrap() <= 37);
        assert!(qr(&format!("http://[2001:db8:1234:5678:abcd:ef01:2345:6789]:6790/#p=1.{key}.{token}")).unwrap()["size"].as_u64().unwrap() <= 41);
    }

    /// QR 을 다시 찍은 브라우저는 새 기기로 등록되지만 알림 주소는 그대로입니다. 알림은 하나만 가야 합니다.
    #[test]
    fn a_browser_paired_again_gets_each_notification_once() {
        let b64u = base64::engine::general_purpose::URL_SAFE_NO_PAD;
        let sub = |name: &str| json!({ "endpoint": format!("https://web.push.apple.com/{name}"), "keys": { "p256dh": b64u.encode([4u8; 65]), "auth": b64u.encode([1u8; 16]) } });
        let device = |key: &str, seen: u64| Device { key: key.into(), name: "iPhone".into(), paired: seen, seen, push: None, host: None };
        let dir = scratch("again");
        let sent = Arc::new(Mutex::new(Vec::<String>::new()));
        let log = sent.clone();
        let mut shared = Arc::try_unwrap(shared_in(Arc::new(|_: &[&str]| Ok(String::new())), dir.clone())).ok().unwrap();
        shared.vapid = Some(push::new_vapid().unwrap());
        shared.send_push = Arc::new(move |sub, _, _| {
            log.lock().unwrap().push(sub.endpoint.clone());
            push::Sent::Ok
        });
        *shared.devices.lock().unwrap() = vec![device("old", 1), device("ipad", 2), device("new", 3)];
        for (key, name) in [("old", "phone"), ("ipad", "tablet"), ("new", "phone")] {
            assert_eq!(set_push(&shared, key, &sub(name))["on"], true);
        }
        notify(&shared, &[("t7".into(), "대화".into(), false)]);
        assert_eq!(*sent.lock().unwrap(), ["https://web.push.apple.com/tablet", "https://web.push.apple.com/phone"]);

        // 고치기 전에 겹쳐 저장된 목록은 읽을 때 최근 것만 남깁니다. 알림을 켜지 않은 기기는 그대로입니다.
        let push = shared.devices.lock().unwrap().iter().find(|d| d.key == "new").unwrap().push.clone();
        let path = dir.join("phone.json");
        let devices = vec![device("a", 5), Device { push: push.clone(), ..device("b", 9) }, Device { push, ..device("c", 7) }, device("d", 1)];
        assert!(store(&path, &Saved { devices, ..load(&path) }));
        assert_eq!(load(&path).devices.iter().map(|d| d.key.as_str()).collect::<Vec<_>>(), ["a", "b", "d"]);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// https 를 켠 서버: 한 포트에서 http · https 를 같이 받고, https 로 짝을 맺으면 푸시 키를 주고, 구독 · 시험 알림 · 화면 보기를 받습니다.
    #[test]
    fn https_and_http_share_a_port_and_a_device_subscribes_to_push() {
        let hc: Hc = Arc::new(|args: &[&str]| match args[0] {
            "ls" => Ok(r#"{"terminals":[]}"#.into()),
            _ => Ok(String::new()),
        });
        let dir = scratch("https");
        let sent = Arc::new(Mutex::new(Vec::<(String, String)>::new()));
        let log = sent.clone();
        let ca = tls::new_ca("test-mac").unwrap();
        let mut shared = Arc::try_unwrap(shared_in(hc, dir.clone())).ok().unwrap();
        shared.tls = Some(TlsState { ca: ca.clone(), names: vec!["test-mac.local".into()], issued: Mutex::new(None) });
        shared.vapid = Some(push::new_vapid().unwrap());
        shared.send_push = Arc::new(move |sub, _, payload| {
            log.lock().unwrap().push((sub.endpoint.clone(), payload.to_owned()));
            push::Sent::Ok
        });
        let shared = Arc::new(shared);
        *shared.pairing.lock().unwrap() = Some(("tok".into(), now_ms() + 60_000));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = shared.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let s = server.clone();
                std::thread::spawn(move || handle(stream.unwrap(), s, None));
            }
        });
        let mut roots = rustls::RootCertStore::empty();
        roots.add(rustls::pki_types::CertificateDer::from(ca.der())).unwrap();
        #[allow(deprecated)]
        let client = Arc::new(
            rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
                .with_safe_default_protocol_versions()
                .unwrap()
                .with_root_certificates(roots)
                .with_no_client_auth(),
        );
        let tls_conn = || {
            let sock = TcpStream::connect(("127.0.0.1", port)).unwrap();
            let name = rustls::pki_types::ServerName::try_from("test-mac.local").unwrap();
            rustls::StreamOwned::new(rustls::ClientConnection::new(client.clone(), name).unwrap(), sock)
        };
        let get = |path: &str, secure: bool| -> String {
            let request = format!("GET {path} HTTP/1.1\r\nHost: test-mac.local:{port}\r\n\r\n");
            let mut out = Vec::new();
            if secure {
                let mut c = tls_conn();
                c.write_all(request.as_bytes()).unwrap();
                let _ = c.read_to_end(&mut out);
            } else {
                let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
                c.write_all(request.as_bytes()).unwrap();
                let _ = c.read_to_end(&mut out);
            }
            String::from_utf8_lossy(&out).into_owned()
        };
        // https: 페이지 · 연결 시험 · 서비스 워커. 보안 정책은 이 주소의 wss · https 만 엽니다.
        let page = get("/", true);
        assert!(page.starts_with("HTTP/1.1 200") && page.contains("<html"), "{page}");
        assert!(page.contains(&format!("connect-src 'self' ws://test-mac.local:{port} wss://test-mac.local:{port} https://test-mac.local:{port} https://test-mac.local:{port} wss://*.trycloudflare.com;")), "{page}");
        // 이 포트의 http 페이지(IP 로 연 페이지 포함)만 읽게 하고, 다른 출처에는 허락 머리를 주지 않습니다.
        let ping_from = |origin: &str| -> String {
            let mut c = tls_conn();
            c.write_all(format!("GET /ping HTTP/1.1\r\nHost: test-mac.local:{port}\r\nOrigin: {origin}\r\n\r\n").as_bytes()).unwrap();
            let mut out = Vec::new();
            let _ = c.read_to_end(&mut out);
            String::from_utf8_lossy(&out).into_owned()
        };
        let ping = ping_from(&format!("http://192.168.0.5:{port}"));
        assert!(ping.contains(&format!("Access-Control-Allow-Origin: http://192.168.0.5:{port}\r\n")) && ping.ends_with("ok"), "{ping}");
        for other in ["http://evil.example", &format!("https://evil.example:{port}"), &format!("http://a b:{port}")] {
            assert!(!ping_from(other).contains("Access-Control-Allow-Origin"), "{other}");
        }
        assert!(get("/sw.js", true).contains("showNotification"));
        // HERDR 한국어 판: 에이전트 아이콘(PC 와 같은 그림)을 같은 출처에서 줍니다.
        for kind in ["claude", "codex", "antigravity"] {
            let reply = get(&format!("/icons/{kind}.svg"), false);
            assert!(reply.starts_with("HTTP/1.1 200") && reply.contains("image/svg+xml") && reply.contains("<svg"), "{kind}");
        }
        // HERDR 한국어 판: 홈 화면 · 알림 아이콘은 투명한 곳이 없는 정사각형 PNG(색 형식 2 = RGB)이고, manifest 가 그 그림을 가리킵니다.
        for (path, size) in [("/apple-touch-icon.png", 180u32), ("/icon-180.png", 180), ("/icon-192.png", 192), ("/icon-512.png", 512)] {
            let png = match path {
                "/apple-touch-icon.png" | "/icon-180.png" => include_bytes!("phone/icon-180.png").as_slice(),
                "/icon-192.png" => include_bytes!("phone/icon-192.png").as_slice(),
                _ => include_bytes!("phone/icon-512.png").as_slice(),
            };
            let dim = |at: usize| u32::from_be_bytes(png[at..at + 4].try_into().unwrap());
            assert_eq!((dim(16), dim(20), png[25]), (size, size, 2), "{path}");
            assert!(get(path, false).starts_with("HTTP/1.1 200"), "{path}");
        }
        assert!(MANIFEST.contains("/icon-192.png") && MANIFEST.contains("/icon-512.png") && !MANIFEST.contains("/icon.png"));
        // http: https 를 켠 것과 지문, 설치할 인증 기관. 서비스 워커 · 연결 시험은 https 에서만 줍니다.
        let info = get("/info", false);
        assert!(info.contains(&format!(r#"{{"https":true,"ca":"{}","local":"test-mac.local:{port}"}}"#, ca.fingerprint())), "{info}");
        let cert = get("/ca.crt", false);
        assert!(cert.contains("Content-Type: application/x-x509-ca-cert") && cert.contains("herdr-local-ca.crt"), "{cert}");
        let raw = {
            let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
            c.write_all(b"GET /ca.crt HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
            let mut out = Vec::new();
            let _ = c.read_to_end(&mut out);
            out
        };
        let body_at = raw.windows(4).position(|w| w == b"\r\n\r\n").unwrap() + 4;
        assert_eq!(&raw[body_at..], ca.der().as_slice());
        assert!(get("/sw.js", false).starts_with("HTTP/1.1 404"));
        assert!(get("/jsqr.js", false).contains("jsQR"));
        assert!(get("/ping", false).starts_with("HTTP/1.1 404"));
        // 이상한 Host 는 보안 정책에 넣지 않습니다.
        let odd = {
            let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
            c.write_all(b"GET / HTTP/1.1\r\nHost: x; script-src *\r\n\r\n").unwrap();
            let mut out = Vec::new();
            let _ = c.read_to_end(&mut out);
            String::from_utf8_lossy(&out).into_owned()
        };
        // 이상한 Host 는 빼고, 이 컴퓨터가 정한 .local 이름만 남깁니다.
        assert!(odd.contains(&format!("connect-src 'self' https://test-mac.local:{port} wss://*.trycloudflare.com;")) && !odd.contains("script-src *"), "{odd}");
        // wss 로 짝을 맺으면 푸시 공개키를 받습니다.
        let phone = SecretKey::from([9u8; 32]);
        let (mut ws, _) = tungstenite::client::client_with_config(format!("ws://test-mac.local:{port}/ws"), tls_conn(), None).unwrap();
        let hello: Value = serde_json::from_str(&ws.read().unwrap().into_text().unwrap()).unwrap();
        let server_pub: [u8; 32] = b64().decode(hello["k"].as_str().unwrap()).unwrap().try_into().unwrap();
        let boxed = SalsaBox::new(&PublicKey::from(server_pub), &phone);
        let nonce = SalsaBox::generate_nonce(&mut OsRng);
        let body = json!({ "c": hello["c"], "pair": "tok", "name": "Android" }).to_string();
        let sealed = boxed.encrypt(&nonce, body.as_bytes()).unwrap();
        ws.send(Message::Text(json!({ "t": "auth", "pub": b64().encode(phone.public_key().as_bytes()), "n": b64().encode(nonce), "b": b64().encode(sealed) }).to_string().into())).unwrap();
        let mut channel = Channel { boxed, session: hello["c"].as_str().unwrap().to_owned(), mine: "p", theirs: "s", sent: 0, received: 0 };
        let first = ws.read().unwrap().into_text().unwrap();
        let ready = channel.open(&first).unwrap_or_else(|| panic!("not a sealed ready: {first}"));
        assert_eq!(ready["op"], "ready");
        assert_eq!(ready["push"].as_str(), shared.vapid.as_deref().and_then(push::vapid_public).as_deref());
        assert_eq!(ready["subscribed"], false);
        let mut ask = |body: Value| -> Value {
            ws.send(Message::Text(channel.seal(body).into())).unwrap();
            loop {
                let reply = channel.open(&ws.read().unwrap().into_text().unwrap()).unwrap();
                if reply["op"] != "list" {
                    return reply;
                }
            }
        };
        let b64u = base64::engine::general_purpose::URL_SAFE_NO_PAD;
        let sub = json!({ "endpoint": "https://fcm.googleapis.com/fcm/send/abc", "keys": { "p256dh": b64u.encode([4u8; 65]), "auth": b64u.encode([1u8; 16]) } });
        assert_eq!(ask(json!({ "op": "push", "sub": { "endpoint": "https://evil.example/x", "keys": sub["keys"] } }))["op"], "error");
        let on = ask(json!({ "op": "push", "sub": sub }));
        assert_eq!((on["op"].as_str(), on["on"].as_bool()), (Some("done"), Some(true)), "{on}");
        assert_eq!(shared.devices.lock().unwrap()[0].push.as_ref().unwrap().endpoint, "https://fcm.googleapis.com/fcm/send/abc");
        assert_eq!(ask(json!({ "op": "push-test" }))["of"], "push-test");
        assert!(sent.lock().unwrap()[0].1.contains("Notifications come to this device"));
        // 화면을 본다고 알리면 보이는 기기로 셉니다(그 기기에는 푸시를 보내지 않음).
        ws.send(Message::Text(channel.seal(json!({ "op": "vis", "visible": true })).into())).unwrap();
        let key = b64().encode(phone.public_key().as_bytes());
        let deadline = Instant::now() + Duration::from_secs(3);
        while !shared.visible.lock().unwrap().contains_key(&key) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(shared.visible.lock().unwrap().get(&key), Some(&1));
        drop(ws);
        let deadline = Instant::now() + Duration::from_secs(3);
        while shared.visible.lock().unwrap().contains_key(&key) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(!shared.visible.lock().unwrap().contains_key(&key), "a closed connection is no longer visible");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// 입력 필요 · 작업 끝으로 바뀐 것만 알리고, 화면을 보고 있는 기기 · 구독 없는 기기에는 보내지 않습니다. 끝난 구독은 지웁니다.
    /// HERDR 한국어 판: 에이전트가 아닌 셸 터미널은 알리지 않고, 배지는 기기가 화면을 본 뒤 알린 대화 수(같은 대화는 한 번)입니다.
    #[test]
    fn push_goes_to_subscribed_devices_that_are_not_looking() {
        let term = |t: &str, status: &str, parent: Option<&str>| Terminal {
            t: t.into(), name: format!("name-{t}"), agent: json!("claude-code"), parent: parent.map(str::to_owned), cwd: String::new(), folder: String::new(), status: status.into(), chat: None,
        };
        let shell = Terminal { agent: Value::Null, ..term("t6", "idle", None) };
        let before = HashMap::from([("t1".to_owned(), "working".to_owned()), ("t2".to_owned(), "working".to_owned()), ("t3".to_owned(), "idle".to_owned()), ("t4".to_owned(), "working".to_owned()), ("t6".to_owned(), "working".to_owned())]);
        let now = [term("t1", "idle", None), term("t2", "blocked", None), term("t3", "idle", None), term("t4", "idle", Some("t1")), term("t5", "blocked", None), shell];
        assert_eq!(transitions(&before, &now), vec![("t1".to_owned(), "name-t1".to_owned(), false), ("t2".to_owned(), "name-t2".to_owned(), true)]);
        let dir = scratch("notify");
        let hc: Hc = Arc::new(|_| Ok(String::new()));
        let sent = Arc::new(Mutex::new(Vec::<String>::new()));
        let log = sent.clone();
        let badges = Arc::new(Mutex::new(Vec::<u64>::new()));
        let badge_log = badges.clone();
        let mut shared = Arc::try_unwrap(shared_in(hc, dir.clone())).ok().unwrap();
        shared.vapid = Some(push::new_vapid().unwrap());
        shared.send_push = Arc::new(move |sub, _, payload| {
            if sub.endpoint.ends_with("away") {
                badge_log.lock().unwrap().push(serde_json::from_str::<Value>(payload).unwrap()["badge"].as_u64().unwrap());
            }
            log.lock().unwrap().push(sub.endpoint.clone());
            if sub.endpoint.ends_with("gone") { push::Sent::Gone } else { push::Sent::Ok }
        });
        let b64u = base64::engine::general_purpose::URL_SAFE_NO_PAD;
        let sub = |end: &str| Some(push::PushSub { endpoint: format!("https://fcm.googleapis.com/fcm/send/{end}"), p256dh: b64u.encode([4u8; 65]), auth: b64u.encode([1u8; 16]) });
        let device = |key: &str, push: Option<push::PushSub>| Device { key: key.into(), name: key.into(), paired: 1, seen: 1, push, host: None };
        *shared.devices.lock().unwrap() = vec![device("away", sub("away")), device("looking", sub("looking")), device("none", None), device("old", sub("gone"))];
        shared.visible.lock().unwrap().insert("looking".into(), 1);
        notify(&shared, &transitions(&before, &now));
        let got = sent.lock().unwrap().clone();
        // 바뀐 것 둘 × 보는 중이 아닌 구독 기기 둘(away · old). old 는 첫 번에 끝난 구독이라 지워집니다(목록은 보내기 전에 정함).
        assert_eq!(got.iter().filter(|e| e.ends_with("away")).count(), 2, "{got:?}");
        assert!(!got.iter().any(|e| e.ends_with("looking")), "{got:?}");
        assert!(shared.devices.lock().unwrap().iter().find(|d| d.key == "old").unwrap().push.is_none());
        // 끝났다고 온 구독이 지금 구독과 다르면(기기가 새로 구독함) 지우지 않습니다.
        drop_push(&shared, "away", "https://fcm.googleapis.com/fcm/send/older");
        assert!(shared.devices.lock().unwrap().iter().find(|d| d.key == "away").unwrap().push.is_some());
        // 같은 대화가 또 끝나면 배지는 그대로이고, 기기가 화면을 보면 비워 다시 1 부터 셉니다.
        notify(&shared, &[("t1".to_owned(), "name-t1".to_owned(), false)]);
        assert_eq!(*badges.lock().unwrap(), vec![1, 2, 2]);
        let seen = Seen(&shared, "away".into(), std::cell::Cell::new(false));
        seen.set(true);
        drop(seen);
        notify(&shared, &[("t2".to_owned(), "name-t2".to_owned(), true)]);
        assert_eq!(badges.lock().unwrap().last(), Some(&1));
        let _ = std::fs::remove_dir_all(dir);
    }
}

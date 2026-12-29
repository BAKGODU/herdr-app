//! HERDR 한국어 판: 퍼블릭 접근입니다. 같은 네트워크 밖(LTE · 다른 와이파이)의 기기가 임시 주소로 브라우저로 보기에 붙습니다.
//!
//! - 켜면 cloudflared(Cloudflare 의 터널 프로그램)를 띄워 `https://<무작위 이름>.trycloudflare.com` 을 받습니다. 계정 · 도메인은 쓰지 않습니다.
//! - 터널은 루프백에 따로 연 포트로만 들어옵니다. 그 포트로 온 연결은 인터넷에서 온 것이므로 연결 수 · 짝 맺기 코드를 따로 세고,
//!   Host 가 지금 주소와 같을 때만 받으며, 이 컴퓨터의 이름 · 인증서는 주지 않습니다.
//! - 메시지는 같은 네트워크에서와 같이 QR 의 서버 공개키로 암호화해, Cloudflare 는 풀 수 없는 글만 나릅니다.
//!   다만 임시 주소에서 새로 맺는 기기는 화면 파일도 Cloudflare 를 거쳐 받으므로, 그 기기는 Cloudflare 가 파일을 바꾸지 않는다고 믿는 것입니다.
//!   같은 네트워크에서 맺은 기기는 이 컴퓨터에서 받아 둔 화면을 열어 여기에 들지 않습니다.
//! - 이미 짝을 맺은 기기는 QR 을 다시 찍지 않습니다. 새 주소를 붙어 있는 화면에는 바로(session 의 public), 닫힌 화면에는 웹 푸시(announce)로 알리고,
//!   기기는 기억해 둔 화면(src/phone/sw.js)을 열어 자기 키로 새 주소에 붙습니다.
//! - 끄거나, 정한 시간이 지나거나, 브라우저로 보기를 끄거나, 앱이 끝나면 닫습니다. 켜 둔 채 앱을 다시 켜면 새 주소로 다시 엽니다(phone.json 의 public_until).
//! - 켜 둔 동안 주소를 받지 못하거나 터널이 죽으면 간격을 늘려 가며 다시 엽니다.
use super::*;
use std::path::Path;
use std::sync::OnceLock;
use std::sync::atomic::AtomicU32;

use crate::mods::line_process::LineProcess;

/// 열어 두는 시간(분)으로 고를 수 있는 값과 기본값입니다. 0 은 끌 때까지입니다.
pub(super) const MINUTES: [u32; 5] = [0, 60, 240, 720, 1440];
pub(super) const DEFAULT_MINUTES: u32 = 0;
/// 열지 못했거나 터널이 죽었을 때 다시 열기까지 쉬는 시간(초)입니다. 이어서 실패하면 뒤의 값을 씁니다.
/// 짧은 동안 주소를 많이 받으면 Cloudflare 가 막으므로(429) 10분까지 늘립니다.
const RETRY: [u64; 5] = [5, 30, 60, 300, 600];
/// 열린 주소가 아직 살아 있는지 보는 간격과, 이어서 이만큼 죽어 있으면 다시 여는 횟수입니다.
/// 컴퓨터가 오래 잠들었다 깨면 cloudflared 는 돌고 있어도 Cloudflare 가 그 주소를 이미 거둬 갔을 수 있습니다.
const CHECK_EVERY: Duration = Duration::from_secs(60);
const DEAD_AFTER: u32 = 3;
/// 주소를 받고 터널이 붙기까지 기다리는 시간입니다. 넘으면 끄고 까닭을 보입니다.
const OPEN_WITHIN: Duration = Duration::from_secs(60);
/// 터널이 붙은 뒤 새 이름을 DNS 에 처음 묻기까지 쉬는 시간입니다. 이름은 Cloudflare 의 DNS 에 보통 10초 안에, 늦으면 1분쯤 뒤에 생깁니다.
/// 생기기 전에 물으면 DNS 가 "없는 이름" 을 한동안 기억하므로 조금 쉬고 묻습니다.
const NAME_AFTER: Duration = Duration::from_secs(4);
/// 다시 묻는 간격입니다.
const NAME_EVERY: Duration = Duration::from_secs(2);
/// DNS 확인 서비스에 닿지 못하는 네트워크면 이만큼 뒤에 확인 없이 알립니다.
const NAME_UNKNOWN: Duration = Duration::from_secs(20);
/// "없는 이름" 이라는 답이 이어져도 이만큼 뒤에는 알립니다(이름이 늦게 생기는 1분에, 기억한 답이 지워지는 1분을 더함).
const NAME_LONGEST: Duration = Duration::from_secs(120);
/// 끝낼 때 붙어 있는 기기에 알릴 틈입니다. 그 뒤에 cloudflared 를 끝냅니다.
const GOODBYE: Duration = Duration::from_millis(900);

/// 언제까지 열어 둘지입니다.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Span {
    /// 고른 시간(분)입니다. 0 은 끌 때까지입니다.
    minutes: u32,
    /// 닫을 시각(ms)입니다. 0 은 없음입니다.
    pub(super) until: u64,
    /// 주소가 나온 때부터 시간을 다시 셀지입니다. 앱을 다시 켜거나 터널이 죽어 다시 여는 것이면 남은 시간만 엽니다.
    fresh: bool,
}

impl Span {
    /// 지금부터 이만큼입니다.
    pub(super) fn from_now(minutes: u32) -> Self {
        Span { minutes, until: if minutes == 0 { 0 } else { now_ms() + u64::from(minutes) * 60_000 }, fresh: true }
    }

    /// 켜 둔 채 끝난 것을 이어 엽니다. 시간이 이미 지났으면 없습니다.
    pub(super) fn left(minutes: u32, until: u64) -> Option<Self> {
        (until == 0 || now_ms() < until).then_some(Span { minutes, until, fresh: false })
    }
}

/// 열린(또는 여는 중인) 터널 하나입니다.
pub(super) struct Tunnel {
    /// 기기가 열 수 있게 된 주소(이름)입니다. 여는 중에는 비어 있습니다.
    host: OnceLock<String>,
    span: Mutex<Span>,
    /// 주소가 죽었다고 본 것입니다(check).
    dead: AtomicBool,
    stop: AtomicBool,
    /// 이 주소로 맺는 일회용 짝 맺기 코드입니다. 같은 네트워크의 코드와 섞지 않습니다.
    pub(super) pairing: Mutex<Option<(String, u64)>>,
    pub(super) unauthenticated: AtomicUsize,
    pub(super) connections: AtomicUsize,
}

impl Tunnel {
    fn new(span: Span) -> Self {
        Tunnel {
            host: OnceLock::new(),
            span: Mutex::new(span),
            dead: AtomicBool::new(false),
            stop: AtomicBool::new(false),
            pairing: Mutex::new(None),
            unauthenticated: AtomicUsize::new(0),
            connections: AtomicUsize::new(0),
        }
    }

    fn span(&self) -> Span {
        *self.span.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn set_span(&self, span: Span) {
        *self.span.lock().unwrap_or_else(|e| e.into_inner()) = span;
    }

    /// 정한 시간이 지났는지입니다. 시각으로 견주므로, 컴퓨터가 잠들었다 깨어나도 맞습니다.
    fn time_up(&self) -> bool {
        let until = self.span().until;
        until != 0 && now_ms() >= until
    }

    /// 주소가 나왔습니다. 새로 켠 것이면 시간을 여기서부터 셉니다. 닫을 시각을 돌려줍니다.
    fn opened(&self) -> u64 {
        let mut span = self.span.lock().unwrap_or_else(|e| e.into_inner());
        if span.fresh {
            *span = Span { fresh: false, ..Span::from_now(span.minutes) };
        }
        span.until
    }

    /// 지금 열려 있는 주소입니다. 여는 중이거나 닫는 중이면 없습니다.
    pub(super) fn host(&self) -> Option<&str> {
        self.host.get().map(String::as_str).filter(|_| !self.stopped())
    }

    pub(super) fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }
}

/// 서버 하나의 퍼블릭 접근 상태입니다.
#[derive(Default)]
pub(super) struct Slot {
    tunnel: Mutex<Option<Arc<Tunnel>>>,
    error: Mutex<Option<String>>,
    /// 다시 열기를 기다리는 중이면, 다시 열 시각(ms)과 앞의 터널(남은 시간을 이어받음)입니다. tunnel 을 잠근 채로만 바꿉니다.
    waiting: Mutex<Option<(u64, Arc<Tunnel>)>>,
    /// 주소를 받지 못하고 이어서 실패한 횟수입니다.
    tries: AtomicU32,
}

impl Slot {
    pub(super) fn tunnel(&self) -> Option<Arc<Tunnel>> {
        self.tunnel.lock().ok()?.clone()
    }

    fn waiting(&self) -> Option<Arc<Tunnel>> {
        self.waiting.lock().ok()?.as_ref().map(|w| w.1.clone())
    }

    /// 기기에 알리는 지금 주소입니다: { host, until(0 은 끌 때까지) }. 꺼져 있거나 여는 중이면 null 입니다.
    pub(super) fn address(&self) -> Value {
        self.tunnel().and_then(|t| Some(json!({ "host": t.host()?, "until": t.span().until }))).unwrap_or(Value::Null)
    }

    /// 설정 화면 · 팝업이 보이는 상태입니다. 다시 열기를 기다리는 동안도 starting 이고, 그때는 error 에 까닭이 있습니다.
    pub(super) fn status(&self, minutes: u32) -> Value {
        let waiting = self.waiting().is_some();
        let tunnel = self.tunnel().filter(|t| !t.stopped());
        let host = tunnel.as_ref().and_then(|t| t.host().map(str::to_owned));
        json!({
            "installed": program().is_some(),
            "state": match (&tunnel, &host) { (None, _) if !waiting => "off", (_, Some(_)) => "on", _ => "starting" },
            "host": host,
            "until": tunnel.as_ref().map(|t| t.span().until).filter(|u| *u != 0),
            "minutes": minutes,
            "choices": MINUTES,
            "error": self.error.lock().ok().and_then(|e| e.clone()),
        })
    }

    fn fail(&self, why: Option<String>) {
        if let Ok(mut e) = self.error.lock() {
            *e = why;
        }
    }

    /// 지금부터 다시 이만큼 열어 둡니다. 아직 여는 중이면 주소가 나온 때부터 셉니다.
    pub(super) fn keep(&self, minutes: u32) {
        for t in [self.tunnel(), self.waiting()].into_iter().flatten() {
            t.set_span(Span { fresh: t.host.get().is_none(), ..Span::from_now(minutes) });
        }
    }

    pub(super) fn close(&self) {
        self.tries.store(0, Ordering::Relaxed);
        // tunnel 을 잠근 채 둘 다 바꿔, 막 다시 여는 스레드와 엇갈려도 열린 채 남지 않습니다.
        if let Ok(slot) = self.tunnel.lock() {
            if let Ok(mut w) = self.waiting.lock() {
                *w = None;
            }
            if let Some(t) = slot.as_ref() {
                t.stop.store(true, Ordering::Relaxed);
            }
            self.fail(None);
        }
    }
}

/// 이 이름이 임시 주소(`<이름>.trycloudflare.com`)인지 봅니다.
pub(super) fn is_public(host: &str) -> bool {
    host.strip_suffix(".trycloudflare.com").is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'))
}

/// cloudflared 가 stderr 에 쓴 글에서 임시 주소의 이름을 찾습니다.
fn host_in(text: &str) -> Option<String> {
    text.match_indices("https://").find_map(|(at, prefix)| {
        let rest = &text[at + prefix.len()..];
        let end = rest.find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '-' | '.'))).unwrap_or(rest.len());
        // 오류 글에 나오는 api.trycloudflare.com 은 주소를 받는 곳이지 받은 주소가 아닙니다.
        Some(&rest[..end]).filter(|h| is_public(h) && *h != "api.trycloudflare.com").map(str::to_owned)
    })
}

/// cloudflared 를 찾습니다. PATH(윈도우는 레지스트리 PATH 까지)와 흔히 설치되는 폴더를 봅니다.
fn program() -> Option<PathBuf> {
    let name = if cfg!(windows) { "cloudflared.exe" } else { "cloudflared" };
    #[cfg(windows)]
    let (path, usual) = {
        let dirs = ["ProgramFiles(x86)", "ProgramFiles"].iter().filter_map(|v| std::env::var_os(v)).map(|d| PathBuf::from(d).join("cloudflared"));
        (crate::chat_host::launch::search_path(), dirs.collect::<Vec<_>>())
    };
    #[cfg(not(windows))]
    let (path, usual) = (std::env::var_os("PATH").unwrap_or_default(), vec![PathBuf::from("/opt/homebrew/bin"), PathBuf::from("/usr/local/bin")]);
    std::env::split_paths(&path).chain(usual).filter(|d| d.is_absolute()).map(|d| d.join(name)).find(|f| f.is_file())
}

/// 앱이 갑자기 끝나도 cloudflared 가 남지 않게 감싸는 셸 글입니다. 앱이 쥔 stdin 이 닫히면(끄기 · 앱 종료 · 강제 종료) cloudflared 를 끝내고,
/// cloudflared 가 먼저 끝나면 같이 끝나 앱이 압니다. 앱은 끝날 때 그룹 전체에 SIGTERM 을 보내므로, 지켜보는 쪽은 그 신호를 받지 않고
/// 남아 1초 안에 끝나지 않는 cloudflared 를 강제로 끝냅니다. 윈도우는 작업 개체(LineProcess)가 같은 일을 합니다.
#[cfg(not(windows))]
const GUARD: &str = r#"exec 3<&0
"$0" "$@" </dev/null 3<&- &
p=$!
{ trap '' TERM; cat <&3; kill $p && { sleep 1; kill -9 $p; }; } >/dev/null 2>&1 &
exec 3<&-
wait $p"#;

fn launch(program: &Path, port: u16, config: &Path) -> Result<LineProcess, String> {
    // 사용자의 ~/.cloudflared/config.yml 이 있으면 임시 터널이 열리지 않아, 빈 설정 파일을 줍니다.
    if let Some(dir) = config.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    std::fs::write(config, "").map_err(|e| format!("{}: {e}", config.display()))?;
    let args = [
        "tunnel".to_owned(),
        "--config".to_owned(),
        config.display().to_string(),
        "--no-autoupdate".to_owned(), // 쓰는 도중에 스스로 새 판으로 바꿔 다시 뜨지 않게 합니다
        "--grace-period".to_owned(),  // 끝낼 때 붙어 있는 연결을 기다리는 시간입니다. 안 넣으면 30초
        "1s".to_owned(),
        "--url".to_owned(),
        format!("http://127.0.0.1:{port}"),
    ];
    // 작업 개체에 넣지 못하면 Herdr 가 갑자기 끝날 때 터널이 남을 수 있어 열지 않습니다.
    #[cfg(windows)]
    let process = LineProcess::start_tied(&program.display().to_string(), &args)
        .and_then(|p| p.ok_or_else(|| crate::i18n::tr("Windows could not tie cloudflared to Herdr, so public access stays off.")));
    #[cfg(not(windows))]
    let process = {
        let mut guarded = vec!["-c".to_owned(), GUARD.to_owned(), program.display().to_string()];
        guarded.extend(args);
        LineProcess::start("/bin/sh", &guarded, None)
    };
    process
}

/// 새 이름이 바깥 DNS 에 보이는지 Cloudflare 의 DNS(https)로 봅니다. 이 컴퓨터의 DNS 로 먼저 물으면 "없는 이름" 을 1분 동안 기억해
/// 같은 공유기를 쓰는 폰까지 열지 못할 수 있습니다.
/// 연결 하나를 이어 쓰면 같은 서버가 기억한 답만 되풀이하므로 물을 때마다 새로 잇습니다. 답을 받지 못하면 None 입니다.
fn name_is_up(host: &str) -> Option<bool> {
    let client = reqwest::blocking::Client::builder().timeout(Duration::from_secs(3)).build().ok()?;
    let reply = client.get(format!("https://cloudflare-dns.com/dns-query?name={host}&type=A")).header("Accept", "application/dns-json").send();
    let v: Value = serde_json::from_str(&reply.ok()?.text().ok()?).ok()?;
    v["Status"].is_number().then(|| v["Status"] == 0 && v["Answer"].as_array().is_some_and(|a| !a.is_empty()))
}

/// 이름을 확인한 답(없으면 닿지 못함)과 터널이 붙은 뒤 지난 시간으로, 이제 주소를 알려도 되는지 정합니다.
fn ready_to_tell(answer: Option<bool>, since: Duration) -> bool {
    match answer {
        Some(true) => true,
        Some(false) => since >= NAME_LONGEST,
        None => since >= NAME_UNKNOWN,
    }
}

/// 열린 주소가 아직 이 컴퓨터로 이어지는지 바깥을 돌아 봅니다. 알 수 없으면(네트워크 없음 등) None 입니다.
/// Cloudflare 는 이어진 터널이 없는 주소에 530 을 답하고, 거둬 간 주소는 이름이 없어집니다.
fn still_open(host: &str) -> Option<bool> {
    let client = reqwest::blocking::Client::builder().timeout(Duration::from_secs(8)).build().ok()?;
    match client.get(format!("https://{host}/ping")).send() {
        Ok(r) if r.status().is_success() => Some(true),
        Ok(r) if r.status().as_u16() == 530 => Some(false),
        Ok(_) => None,
        Err(_) => name_is_up(host).filter(|up| !up),
    }
}

/// 주소가 살아 있는지 가끔 보고, 살아 있던 주소가 이어서 죽어 있으면 dead 로 적습니다(watch 가 다시 엶).
/// 한 번도 닿지 못한 주소는 이 네트워크가 막는 것일 수 있어 세지 않습니다. 터널이 끝나면 끝납니다.
fn check(shared: &Shared, tunnel: &Tunnel, host: &str, ways: &Ways) {
    let (mut seen, mut dead) = (false, 0);
    loop {
        let next = Instant::now() + ways.check_every;
        while Instant::now() < next {
            if tunnel.stopped() || shared.stop.load(Ordering::Relaxed) {
                return;
            }
            std::thread::sleep(Duration::from_millis(500).min(ways.check_every));
        }
        match (ways.alive)(host) {
            Some(true) => (seen, dead) = (true, 0),
            Some(false) if seen => dead += 1,
            _ => {}
        }
        if dead >= DEAD_AFTER {
            tunnel.dead.store(true, Ordering::Relaxed);
            return;
        }
    }
}

/// 바깥 프로그램과 확인 방법입니다. 시험은 가짜로 바꿉니다.
#[derive(Clone)]
pub(super) struct Ways {
    program: PathBuf,
    config: PathBuf,
    up: fn(&str) -> Option<bool>,
    /// 처음 묻기까지 쉬는 시간입니다(NAME_AFTER).
    after: Duration,
    alive: fn(&str) -> Option<bool>,
    check_every: Duration,
    /// 다시 열기까지 쉬는 시간입니다(실패한 횟수로 정함).
    retry: fn(u32) -> Duration,
}

/// 퍼블릭 접근을 켭니다. 주소는 몇 초 뒤에 나오므로 기다리지 않고 돌아옵니다(그동안 상태는 starting).
/// 프로그램이 없는 것처럼 다시 해도 안 되는 까닭이면 상태에 적고 false 입니다.
pub(super) fn open(shared: &Arc<Shared>, span: Span) -> bool {
    let Some(program) = program() else {
        shared.public.fail(Some(crate::i18n::tr("cloudflared is not installed on this computer.")));
        return false;
    };
    let config = crate::mods::app_dir().join("data").join("phone").join("cloudflared.yml");
    shared.public.fail(None);
    let retry = |tries: u32| Duration::from_secs(RETRY[(tries as usize).min(RETRY.len() - 1)]);
    open_with(shared, span, Ways { program, config, up: name_is_up, after: NAME_AFTER, alive: still_open, check_every: CHECK_EVERY, retry }, None)
}

/// again 은 다시 여는 것이면 앞의 터널입니다. 기다리는 동안 끄거나 다시 켰으면 열지 않습니다.
fn open_with(shared: &Arc<Shared>, span: Span, ways: Ways, again: Option<&Arc<Tunnel>>) -> bool {
    let Ok(mut slot) = shared.public.tunnel.lock() else { return false };
    if let Ok(mut waiting) = shared.public.waiting.lock() {
        if again.is_some_and(|t| !waiting.as_ref().is_some_and(|w| Arc::ptr_eq(&w.1, t))) {
            return true;
        }
        *waiting = None;
    }
    // 닫는 중인 앞 터널은 자기 스레드가 마저 정리합니다.
    if slot.as_ref().is_some_and(|t| !t.stopped()) {
        return true;
    }
    let started = (|| {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|e| e.to_string())?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        Ok::<_, String>((listener, launch(&ways.program, port, &ways.config)?))
    })();
    let (listener, process) = match started {
        Ok(s) => s,
        Err(e) => {
            shared.public.fail(Some(e));
            return false;
        }
    };
    let tunnel = Arc::new(Tunnel::new(span));
    let named = |name: &str| std::thread::Builder::new().name(name.into());
    let accepting = {
        let (shared, tunnel) = (shared.clone(), tunnel.clone());
        named("phone-public-in").spawn(move || accept_loop(listener, shared, Some(tunnel)))
    };
    let watching = accepting.and_then(|_| {
        let (shared, tunnel) = (shared.clone(), tunnel.clone());
        named("phone-public").spawn(move || {
            match watch(&process, &shared, &tunnel, &ways) {
                End::Asked => {}
                End::TimeUp => remember(&shared, None),
                // 켜 둔 것이므로 다시 엽니다. 까닭과 기다리는 것을 먼저 적어, 그사이 꺼진 것으로 보이지 않게 합니다.
                End::Failed(why) => wait_again(&shared, &tunnel, why, &ways),
            }
            tunnel.stop.store(true, Ordering::Relaxed);
            std::thread::sleep(GOODBYE);
            drop(process);
            close_up(&shared, &tunnel);
            open_again(&shared, &tunnel, ways);
        })
    });
    match watching {
        Ok(_) => {
            *slot = Some(tunnel);
            true
        }
        // 스레드를 띄우지 못하면 넘겨주려던 process 가 버려지며 cloudflared 도 끝납니다.
        Err(e) => {
            tunnel.stop.store(true, Ordering::Relaxed);
            shared.public.fail(Some(e.to_string()));
            false
        }
    }
}

/// 켜 둔 것을 phone.json 에 적습니다(앱을 다시 켤 때 이어 엶). until 은 닫을 시각(0 은 끌 때까지)이고 None 은 꺼짐입니다.
/// 사용자가 이미 껐으면 다시 켜짐으로 적지 않고, 서버가 바뀌었으면 옛 서버의 것은 적지 않습니다.
fn remember(shared: &Arc<Shared>, until: Option<u64>) {
    if shared.path.is_none() {
        return;
    }
    with_phone(|p| {
        if p.saved.public_until.is_some() && p.saved.public_until != until && p.running.as_ref().is_some_and(|r| Arc::ptr_eq(&r.shared, shared)) {
            p.saved.public_until = until;
            store(&p.path, &p.saved);
        }
    });
}

/// 다시 열기를 기다리는 것으로 적습니다. 그사이 사용자가 껐거나 서버가 멈췄으면 적지 않습니다.
fn wait_again(shared: &Arc<Shared>, tunnel: &Arc<Tunnel>, why: String, ways: &Ways) {
    let Ok(_slot) = shared.public.tunnel.lock() else { return };
    if tunnel.stopped() || shared.stop.load(Ordering::Relaxed) {
        return;
    }
    shared.public.fail(Some(why));
    let rest = (ways.retry)(shared.public.tries.fetch_add(1, Ordering::Relaxed));
    if let Ok(mut waiting) = shared.public.waiting.lock() {
        *waiting = Some((now_ms() + rest.as_millis() as u64, tunnel.clone()));
    }
}

/// 기다리는 것이 있으면 그 시각에 다시 엽니다. 끄거나, 다시 켜거나, 서버가 멈추거나, 정한 시간이 지나면 그만둡니다.
fn open_again(shared: &Arc<Shared>, tunnel: &Arc<Tunnel>, ways: Ways) {
    loop {
        let at = shared.public.waiting.lock().ok().and_then(|w| w.as_ref().filter(|w| Arc::ptr_eq(&w.1, tunnel)).map(|w| w.0));
        let Some(at) = at else { return };
        if shared.stop.load(Ordering::Relaxed) {
            return;
        }
        if tunnel.time_up() {
            shared.public.close();
            return remember(shared, None);
        }
        if now_ms() >= at {
            break;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    if !open_with(shared, tunnel.span(), ways, Some(tunnel)) {
        remember(shared, None);
    }
}

/// 터널이 끝난 까닭입니다.
enum End {
    /// 끄기 · 브라우저로 보기를 끔 · 앱이 끝남
    Asked,
    TimeUp,
    Failed(String),
}

/// 터널이 끝날 때까지 봅니다.
fn watch(process: &LineProcess, shared: &Arc<Shared>, tunnel: &Arc<Tunnel>, ways: &Ways) -> End {
    let began = Instant::now();
    let output = process.lines();
    // 붙은 터널의 이름, 붙은 때, 다음에 이름을 물을 때입니다. 오류 글은 뒤쪽 16KB 만 남으므로 한 번 찾은 이름을 기억합니다.
    let mut joined: Option<(String, Instant, Instant)> = None;
    loop {
        if tunnel.stopped() || shared.stop.load(Ordering::Relaxed) {
            return End::Asked;
        }
        if tunnel.time_up() {
            return End::TimeUp;
        }
        if tunnel.dead.load(Ordering::Relaxed) {
            return End::Failed(crate::i18n::tr("The temporary address stopped working."));
        }
        let text = process.errors();
        if output.is_closed() {
            return End::Failed(crate::i18n::trf("The public address closed: {}", &[&last_error(&text)]));
        }
        if tunnel.host.get().is_none() {
            if joined.is_none() && text.contains("Registered tunnel connection") {
                joined = host_in(&text).map(|host| (host, Instant::now(), Instant::now() + ways.after));
            }
            if let Some((host, since, next)) = &mut joined {
                if Instant::now() < *next {
                    std::thread::sleep(Duration::from_millis(100));
                    continue;
                }
                *next = Instant::now() + NAME_EVERY;
                if ready_to_tell((ways.up)(host), since.elapsed()) {
                    let until = tunnel.opened();
                    let _ = tunnel.host.set(host.clone());
                    shared.public.fail(None);
                    shared.public.tries.store(0, Ordering::Relaxed);
                    remember(shared, Some(until));
                    let (s, t, h, w) = (shared.clone(), tunnel.clone(), host.clone(), ways.clone());
                    let _ = std::thread::Builder::new().name("phone-public-check".into()).spawn(move || check(&s, &t, &h, &w));
                    // 푸시는 하나에 15초까지 걸릴 수 있어, 끄기와 시간을 보는 이 스레드에서 보내지 않습니다.
                    let (shared, tunnel, host) = (shared.clone(), tunnel.clone(), host.clone());
                    let _ = std::thread::Builder::new().name("phone-public-push".into()).spawn(move || announce(&shared, &tunnel, &host, until));
                }
            } else if began.elapsed() > OPEN_WITHIN {
                return End::Failed(crate::i18n::trf("Could not get a public address: {}", &[&last_error(&text)]));
            }
        }
        std::thread::sleep(Duration::from_millis(if tunnel.host.get().is_none() { 400 } else { 1000 }));
    }
}

/// cloudflared 의 마지막 오류 줄에서 시각 · 등급을 뺀 글입니다(`2026-12-29T06:48:42Z ERR …`, 끝날 때는 시각 없이 `… failed with status 429`).
/// 빈 설정 파일을 주어 늘 나오는 "was empty" 줄은 까닭이 아니라 뺍니다. 짧은 동안 주소를 많이 열면 Cloudflare 가 429 로 막습니다.
fn last_error(text: &str) -> String {
    if text.contains("status 429") {
        return crate::i18n::tr("Cloudflare is limiting new temporary addresses right now. Try again in a few minutes.");
    }
    let lines = || text.lines().rev().filter(|l| !l.trim().is_empty() && !l.trim_end().ends_with(" was empty"));
    let line = lines().find(|l| l.contains(" ERR ") || l.contains(" failed ")).or_else(|| lines().next()).unwrap_or("cloudflared");
    line.split_once(" ERR ").map_or(line, |(_, m)| m).trim().chars().take(200).collect()
}

/// 닫은 뒤 정리입니다. 이 주소에서 맺은 기기는 지웁니다(기기 키가 주소마다 따로라 그 주소가 사라지면 다시 쓸 수 없음).
fn close_up(shared: &Arc<Shared>, tunnel: &Arc<Tunnel>) {
    if let Some(host) = tunnel.host.get() {
        let keep = |d: &Device| d.host.as_deref() != Some(host.as_str());
        if let Ok(mut devices) = shared.devices.lock() {
            devices.retain(keep);
        }
        if shared.path.is_some() {
            with_phone(|p| {
                p.saved.devices.retain(keep);
                if let Some(r) = &p.running
                    && let Ok(mut devices) = r.shared.devices.lock()
                {
                    devices.retain(keep);
                }
                store(&p.path, &p.saved);
            });
        }
    }
    if let Ok(mut slot) = shared.public.tunnel.lock()
        && slot.as_ref().is_some_and(|t| Arc::ptr_eq(t, tunnel))
    {
        *slot = None;
    }
}

/// 새 주소를 짝 맺은 기기에 웹 푸시로 알립니다. 푸시 내용은 기기만 풀 수 있게 암호화되어 갑니다(src/phone/push.rs).
/// 화면을 보고 있는 기기는 연결로 이미 받으므로 뺍니다. 다만 막 네트워크를 벗어난 기기는 연결이 끊긴 것이 늦게 드러나 한동안 보고 있는 것으로 세므로,
/// 그 연결이 끝나는 것을 보면(끊김을 아는 데 걸리는 시간까지만 기다림) 그때 보냅니다.
fn announce(shared: &Shared, tunnel: &Tunnel, host: &str, until: u64) {
    let Some(vapid) = shared.vapid.as_deref() else { return };
    let payload = json!({
        "title": "Herdr",
        "body": crate::i18n::tr("Public access is on. Tap to open it from any network."),
        "tag": "herdr-public",
        "public": { "host": host, "until": until },
    })
    .to_string();
    let mut waiting: Vec<(String, push::PushSub)> =
        shared.devices.lock().map(|d| d.iter().filter_map(|x| Some((x.key.clone(), x.push.clone()?))).collect()).unwrap_or_default();
    let end = Instant::now() + PING_EVERY * 4;
    loop {
        let visible = shared.visible.lock().map(|v| v.clone()).unwrap_or_default();
        let (later, now): (Vec<_>, Vec<_>) = waiting.into_iter().partition(|(key, _)| visible.contains_key(key));
        for (key, sub) in &now {
            if tunnel.stopped() {
                return;
            }
            // 기다리는 동안 지운 기기에는 주소를 보내지 않습니다.
            if !still_wants_push(shared, key, sub) {
                continue;
            }
            match (shared.send_push)(sub, vapid, &payload) {
                push::Sent::Ok => {}
                push::Sent::Gone => drop_push(shared, key, &sub.endpoint),
                push::Sent::Failed(e) => tracing::warn!("mobile push failed: {e}"),
            }
        }
        waiting = later;
        if waiting.is_empty() || tunnel.stopped() || shared.stop.load(Ordering::Relaxed) || Instant::now() >= end {
            return;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_address_is_read_from_what_cloudflared_prints() {
        let out = "2026-12-29T06:48:40Z INF Requesting new quick Tunnel on trycloudflare.com...\n2026-12-29T06:48:42Z INF |  https://argued-guam-yes.trycloudflare.com      |\n";
        assert_eq!(host_in(out).as_deref(), Some("argued-guam-yes.trycloudflare.com"));
        assert_eq!(host_in("ERR failed: Post \"https://api.trycloudflare.com/tunnel\": timeout"), None);
        assert_eq!(host_in("https://a.example.com https://b.trycloudflare.com.evil.example"), None);
        assert!(is_public("a-1.trycloudflare.com") && !is_public(".trycloudflare.com") && !is_public("a.b.trycloudflare.com") && !is_public("mac.local"));
        assert_eq!(last_error("2026-12-29T06:48:42Z INF hi\n2026-12-29T06:48:42Z ERR no route to host\n2026-12-29T06:48:42Z INF bye\n"), "no route to host");
        let start = "2026-12-29T07:59:11Z ERR Configuration file /x/cloudflared.yml was empty\n2026-12-29T07:59:11Z INF Requesting new quick Tunnel on trycloudflare.com...\n";
        assert_eq!(last_error(&format!("{start}quick tunnel provisioning failed with status 500\n")), "quick tunnel provisioning failed with status 500");
        assert!(last_error(&format!("{start}quick tunnel provisioning failed with status 429\n")).contains("few minutes"));
        assert!(!last_error(start).contains("was empty"));
    }

    /// 이름이 보이면 바로, 아직 없다는 답이 오는 동안은 기다렸다가, 확인할 수 없으면 정한 시간 뒤에 알립니다.
    #[test]
    fn the_address_is_told_only_when_its_name_is_up() {
        let s = Duration::from_secs;
        assert!(ready_to_tell(Some(true), s(4)));
        assert!(!ready_to_tell(Some(false), s(4)) && !ready_to_tell(Some(false), s(40)) && ready_to_tell(Some(false), NAME_LONGEST));
        assert!(!ready_to_tell(None, s(4)) && ready_to_tell(None, NAME_UNKNOWN));
    }

    /// 가짜 cloudflared 로 켜기 → 주소 → 붙기 → 끄기를 봅니다. 가짜는 받은 인자를 파일에 남기고, 끝내 달라는 신호를 받을 때까지 떠 있습니다.
    /// 가짜 cloudflared 로 여는 시험의 확인 방법입니다: 이름은 바로 보이고, 주소는 살아 있고, 0.4초 뒤에 다시 엽니다.
    #[cfg(unix)]
    fn ways(program: PathBuf, dir: &Path, after: Duration) -> Ways {
        Ways { program, config: dir.join("cf.yml"), up: |_| Some(true), after, alive: |_| Some(true), check_every: CHECK_EVERY, retry: |_| Duration::from_millis(400) }
    }

    #[test]
    fn what_was_left_on_opens_again_until_its_time_is_up() {
        assert_eq!(Span::from_now(0), Span { minutes: 0, until: 0, fresh: true });
        assert_eq!(Span::left(0, 0), Some(Span { minutes: 0, until: 0, fresh: false }));
        let soon = now_ms() + 60_000;
        let left = Tunnel::new(Span::left(240, soon).unwrap());
        assert_eq!(left.opened(), soon, "only the time that was left");
        assert!(!left.time_up());
        assert_eq!(Span::left(60, now_ms() - 1), None);
        let new = Tunnel::new(Span { until: 1, ..Span::from_now(60) });
        assert!(new.time_up() && new.opened() > soon && !new.time_up(), "a new one counts from when its address is ready");
        assert!(!Tunnel::new(Span::from_now(0)).time_up());
        assert!(MINUTES.contains(&DEFAULT_MINUTES));
    }

    /// 켜 둔 동안 열지 못했거나 주소가 죽으면 다시 엽니다. 기다리는 동안 끄면 다시 열지 않습니다.
    #[cfg(unix)]
    #[test]
    fn it_opens_again_by_itself_while_it_is_on() {
        use super::super::tests::{scratch, shared_in};
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch("public-again");
        // 처음 한 번은 실패하고, 그 뒤로는 부를 때마다 다른 주소를 줍니다.
        let fake = dir.join("cloudflared");
        std::fs::write(&fake, format!("#!/bin/sh\necho x >> '{0}/runs'\nn=$(wc -l < '{0}/runs' | tr -d ' ')\n[ $n = 1 ] && {{ echo '2026-12-29T00:00:00Z ERR no route to host' >&2; exit 1; }}\necho \"INF https://calm-run-$n.trycloudflare.com\" >&2\necho 'INF Registered tunnel connection' >&2\nexec sleep 60\n", dir.display())).unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let runs = || std::fs::read_to_string(dir.join("runs")).map_or(0, |t| t.lines().count());
        let shared = shared_in(Arc::new(|_| Ok(String::new())), dir.clone());
        let wait = |what: &str, done: &dyn Fn(&Value) -> bool| {
            let end = Instant::now() + Duration::from_secs(15);
            loop {
                let now = shared.public.status(0);
                if done(&now) {
                    return now;
                }
                assert!(Instant::now() < end, "{what}: {now}");
                std::thread::sleep(Duration::from_millis(20));
            }
        };
        // 두 번째 주소(calm-run-2)는 한 번 닿은 뒤 죽습니다.
        fn alive(host: &str) -> Option<bool> {
            static ASKED: AtomicU32 = AtomicU32::new(0);
            Some(host != "calm-run-2.trycloudflare.com" || ASKED.fetch_add(1, Ordering::Relaxed) == 0)
        }
        let ways = Ways { alive, check_every: Duration::from_millis(50), ..ways(fake, &dir, Duration::ZERO) };
        assert!(open_with(&shared, Span::from_now(0), ways, None));
        let failed = wait("the reason shows", &|s| !s["error"].is_null());
        assert!(failed["state"] == "starting" && failed["error"].as_str().unwrap().contains("no route to host"), "still on: {failed}");
        let on = wait("it opens again", &|s| s["state"] == "on");
        assert!(on["host"] == "calm-run-2.trycloudflare.com" && on["error"].is_null() && on["until"].is_null(), "{on}");
        wait("a dead address is replaced", &|s| s["host"] == "calm-run-3.trycloudflare.com");
        // 다시 열기를 기다리는 동안 끕니다.
        shared.public.tunnel().unwrap().dead.store(true, Ordering::Relaxed);
        wait("waiting", &|_| shared.public.waiting().is_some());
        shared.public.close();
        assert_eq!(shared.public.status(0)["state"], "off");
        std::thread::sleep(Duration::from_millis(2200));
        assert_eq!((shared.public.status(0)["state"].as_str(), runs()), (Some("off"), 3), "it stays closed");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(unix)]
    #[test]
    fn paired_devices_follow_the_public_address_without_a_new_code() {
        use super::super::tests::{scratch, shared_in};
        use std::os::unix::fs::PermissionsExt;
        const HOST: &str = "calm-test-name.trycloudflare.com";
        let dir = scratch("public");
        let fake = dir.join("cloudflared");
        std::fs::write(&fake, format!("#!/bin/sh\necho \"$@\" > '{0}/args'\necho $$ > '{0}/pid'\necho 'INF |  https://{HOST}  |' >&2\necho 'INF Registered tunnel connection connIndex=0' >&2\nexec sleep 60\n", dir.display())).unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let hc: Hc = Arc::new(|_| Ok(r#"{"terminals":[]}"#.into()));
        let mut shared = Arc::try_unwrap(shared_in(hc, dir.clone())).ok().unwrap();
        shared.vapid = Some(push::new_vapid().unwrap());
        let pushed = Arc::new(Mutex::new(Vec::<(String, Value)>::new()));
        let log = pushed.clone();
        shared.send_push = Arc::new(move |sub, _, payload| {
            log.lock().unwrap().push((sub.endpoint.clone(), serde_json::from_str(payload).unwrap()));
            push::Sent::Ok
        });
        let shared = Arc::new(shared);
        // 같은 네트워크에서 짝을 맺고 알림을 켠 기기입니다.
        let paired = SecretKey::from([9u8; 32]);
        let key_of = |k: &SecretKey| b64().encode(k.public_key().as_bytes());
        let sub = push::PushSub { endpoint: "https://web.push.apple.com/x".into(), p256dh: String::new(), auth: String::new() };
        shared.devices.lock().unwrap().push(Device { key: key_of(&paired), name: "내 폰".into(), paired: 1, seen: 1, push: Some(sub), host: None });
        // 주소를 알리기를 기다리는 동안 지울 기기입니다.
        let gone = push::PushSub { endpoint: "https://web.push.apple.com/gone".into(), p256dh: String::new(), auth: String::new() };
        shared.devices.lock().unwrap().push(Device { key: "gone".into(), name: "지운 폰".into(), paired: 1, seen: 1, push: Some(gone), host: None });
        shared.visible.lock().unwrap().insert("gone".into(), 1);
        *shared.pairing.lock().unwrap() = Some(("lan-code".into(), now_ms() + 60_000));
        // 막 네트워크를 벗어나, 서버가 아직 화면을 보고 있는 것으로 세는 상태입니다.
        shared.visible.lock().unwrap().insert(key_of(&paired), 1);

        assert!(open_with(&shared, Span::from_now(60), ways(fake, &dir, Duration::from_millis(500)), None));
        assert_eq!(shared.public.status(60)["state"], "starting");
        // 여는 동안 시간을 바꾸면 주소가 나온 때부터 바뀐 시간을 셉니다.
        shared.public.keep(240);
        let wait = |what: &str, done: &dyn Fn() -> bool| {
            let end = Instant::now() + Duration::from_secs(10);
            while !done() {
                assert!(Instant::now() < end, "{what}");
                std::thread::sleep(Duration::from_millis(30));
            }
        };
        wait("the address shows up", &|| shared.public.status(60)["state"] == "on");
        let left = shared.public.tunnel().unwrap().span().until - now_ms();
        assert!((230 * 60_000..=240 * 60_000).contains(&left), "{left}");
        std::thread::sleep(Duration::from_millis(700));
        assert!(pushed.lock().unwrap().is_empty(), "a device that is looking gets the address over its connection");
        shared.devices.lock().unwrap().retain(|d| d.key != "gone");
        shared.visible.lock().unwrap().remove("gone");
        std::thread::sleep(Duration::from_millis(700));
        assert!(pushed.lock().unwrap().is_empty(), "a removed device is not told");
        shared.visible.lock().unwrap().clear();
        wait("the paired device is told", &|| !pushed.lock().unwrap().is_empty());
        let (to, payload) = pushed.lock().unwrap()[0].clone();
        assert!(to.ends_with("/x") && payload["public"]["host"] == HOST && payload["public"]["until"].as_u64().unwrap() > now_ms(), "{payload}");
        let args = std::fs::read_to_string(dir.join("args")).unwrap();
        let port: u16 = args.trim().rsplit(':').next().unwrap().parse().unwrap();
        assert!(args.contains(&format!("--config {}", dir.join("cf.yml").display())), "{args}");

        let get = |host: &str, path: &str| {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(s, "GET {path} HTTP/1.1\r\nHost: {host}\r\n\r\n").unwrap();
            let mut out = String::new();
            let _ = s.read_to_string(&mut out);
            out
        };
        assert!(get(HOST, "/").starts_with("HTTP/1.1 200"));
        assert!(get(HOST, "/sw.js").starts_with("HTTP/1.1 200"), "the browser sees https");
        assert!(get(HOST, "/info").ends_with(r#"{"https":true,"ca":null,"local":null}"#), "this computer's name stays inside the network");
        assert_eq!(get("other.example", "/"), "", "only the open address is answered");

        type Socket = tungstenite::WebSocket<TcpStream>;
        let join = |secret: &SecretKey, code: Option<&str>| -> Option<(Socket, Channel, Value)> {
            let stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
            let (mut ws, _) = tungstenite::client(format!("ws://{HOST}/ws"), stream).unwrap();
            let hello: Value = serde_json::from_str(&ws.read().unwrap().into_text().unwrap()).unwrap();
            let boxed = SalsaBox::new(&shared.secret.public_key(), secret);
            let nonce = SalsaBox::generate_nonce(&mut OsRng);
            let sealed = boxed.encrypt(&nonce, json!({ "c": hello["c"], "pair": code, "name": "새 폰" }).to_string().as_bytes()).unwrap();
            ws.send(json!({ "t": "auth", "pub": key_of(secret), "n": b64().encode(nonce), "b": b64().encode(sealed) }).to_string().into()).unwrap();
            let mut channel = Channel { boxed, session: hello["c"].as_str().unwrap().to_owned(), mine: "p", theirs: "s", sent: 0, received: 0 };
            let ready = channel.open(&ws.read().ok()?.into_text().ok()?)?;
            Some((ws, channel, ready))
        };
        let (mut ws, mut channel, ready) = join(&paired, None).expect("a paired device needs no code");
        assert_eq!(ready["public"]["host"], HOST);
        assert!(ready["push"].is_string(), "notifications work over the public address too");
        // 새 기기: 같은 네트워크의 코드로는 못 붙고, 이 주소의 코드로는 붙습니다.
        let new = SecretKey::from([8u8; 32]);
        assert!(join(&new, Some("lan-code")).is_none());
        *shared.public.tunnel().unwrap().pairing.lock().unwrap() = Some(("public-code".into(), now_ms() + 60_000));
        let temporary = join(&new, Some("public-code")).expect("paired with the public code");
        assert_eq!(shared.devices.lock().unwrap().len(), 2);
        assert!(shared.devices.lock().unwrap()[0].host.is_none(), "the temporary address is not kept as the paired one");

        // 닫기 전에 붙어 있던 연결이 닫은 뒤에 코드를 내면 받지 않고, 거절(기기가 다시 붙지 않음)이라고도 하지 않습니다.
        let tunnel = shared.public.tunnel().unwrap();
        *tunnel.pairing.lock().unwrap() = Some(("late-code".into(), now_ms() + 60_000));
        let (mut late, _) = tungstenite::client(format!("ws://{HOST}/ws"), TcpStream::connect(("127.0.0.1", port)).unwrap()).unwrap();
        let hello: Value = serde_json::from_str(&late.read().unwrap().into_text().unwrap()).unwrap();

        shared.public.close();
        let secret = SecretKey::from([7u8; 32]);
        let nonce = SalsaBox::generate_nonce(&mut OsRng);
        let sealed = SalsaBox::new(&shared.secret.public_key(), &secret).encrypt(&nonce, json!({ "c": hello["c"], "pair": "late-code" }).to_string().as_bytes()).unwrap();
        let _ = late.send(json!({ "t": "auth", "pub": key_of(&secret), "n": b64().encode(nonce), "b": b64().encode(sealed) }).to_string().into());
        assert!(!late.read().is_ok_and(|m| m.is_text()), "nothing is said to a device that came too late");
        assert!(shared.devices.lock().unwrap().iter().all(|d| d.key != key_of(&secret)));
        let told = loop {
            let v = channel.open(&ws.read().expect("told before the connection ends").into_text().unwrap()).unwrap();
            if v["op"] == "public" {
                break v;
            }
        };
        assert!(told["public"].is_null());
        drop(temporary);
        wait("the tunnel is gone", &|| shared.public.tunnel().is_none());
        assert_eq!(shared.public.status(60)["state"], "off");
        assert_eq!(shared.devices.lock().unwrap().iter().map(|d| d.name.clone()).collect::<Vec<_>>(), ["내 폰"], "a device paired on the closed address is removed");
        let pid: i32 = std::fs::read_to_string(dir.join("pid")).unwrap().trim().parse().unwrap();
        // SAFETY: 신호 0 은 프로세스가 있는지만 봅니다.
        wait("cloudflared ended", &|| unsafe { libc::kill(pid, 0) } != 0);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// 앱이 끝날 때는 그룹 전체에 SIGTERM 을 보냅니다. 그 신호를 듣지 않는 cloudflared 도 지켜보는 쪽이 남아 끝냅니다.
    #[cfg(unix)]
    #[test]
    fn a_stuck_cloudflared_ends_with_the_app() {
        use super::super::tests::scratch;
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch("public-stuck");
        let fake = dir.join("cloudflared");
        std::fs::write(&fake, format!("#!/bin/sh\ntrap '' TERM\necho $$ > '{0}/pid.new'\nmv '{0}/pid.new' '{0}/pid'\nwhile :; do sleep 0.2; done\n", dir.display())).unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let process = launch(&fake, 1, &dir.join("cf.yml")).unwrap();
        let end = Instant::now() + Duration::from_secs(10);
        let pid: i32 = loop {
            if let Some(pid) = std::fs::read_to_string(dir.join("pid")).ok().and_then(|t| t.trim().parse().ok()) {
                break pid;
            }
            assert!(Instant::now() < end, "it never started");
            std::thread::sleep(Duration::from_millis(30));
        };
        // SAFETY: 이 시험이 새 세션으로 띄운 그룹에만 신호를 보냅니다.
        unsafe { libc::kill(-libc::getpgid(pid), libc::SIGTERM) };
        std::thread::sleep(Duration::from_millis(300));
        // SAFETY: 신호 0 은 프로세스가 있는지만 봅니다.
        let alive = || unsafe { libc::kill(pid, 0) } == 0;
        assert!(alive(), "it ignores SIGTERM");
        drop(process);
        while alive() {
            assert!(Instant::now() < end, "still running");
            std::thread::sleep(Duration::from_millis(30));
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    /// 저절로 끝나는 두 경우입니다: 정한 시간이 지남, cloudflared 가 먼저 끝남(까닭을 보임).
    #[cfg(unix)]
    #[test]
    fn it_closes_by_itself() {
        use super::super::tests::{scratch, shared_in};
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch("public-end");
        let script = |name: &str, end: &str| {
            let file = dir.join(name);
            std::fs::write(&file, format!("#!/bin/sh\necho 'INF https://calm-end-name.trycloudflare.com' >&2\necho 'INF Registered tunnel connection' >&2\n{end}\n")).unwrap();
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
            file
        };
        let run_after = |program: PathBuf, after: Duration| {
            let shared = shared_in(Arc::new(|_| Ok(String::new())), dir.clone());
            assert!(open_with(&shared, Span::from_now(60), Ways { retry: |_| Duration::from_secs(60), ..ways(program, &dir, after) }, None));
            shared
        };
        let run = |program: PathBuf| run_after(program, Duration::ZERO);
        impl Span {
            fn ended(self) -> Self {
                Span { until: now_ms(), ..self }
            }
        }
        let ends = |shared: &Arc<Shared>| {
            let end = Instant::now() + Duration::from_secs(10);
            while shared.public.tunnel().is_some() {
                assert!(Instant::now() < end, "still open");
                std::thread::sleep(Duration::from_millis(30));
            }
        };
        let timed = run(script("timed", "exec sleep 60"));
        while timed.public.status(60)["state"] != "on" {
            std::thread::sleep(Duration::from_millis(30));
        }
        // 이름이 생기기를 기다리는 동안 다른 줄이 많이 나와 주소 줄이 밀려나도 그 주소를 씁니다.
        let noisy = run_after(script("noisy", "sleep 0.8\nhead -c 40000 /dev/zero | tr '\\0' 'x' >&2\nexec sleep 60"), Duration::from_millis(1600));
        let end = Instant::now() + Duration::from_secs(10);
        while noisy.public.status(60)["state"] != "on" {
            assert!(Instant::now() < end, "the address was lost");
            std::thread::sleep(Duration::from_millis(30));
        }
        noisy.public.close();
        timed.public.tunnel().unwrap().set_span(Span::from_now(60).ended());
        ends(&timed);
        assert!(timed.public.status(60)["error"].is_null());
        let broken = run(script("broken", "echo '2026-12-29T00:00:00Z ERR no more edge addresses' >&2\nsleep 1\nexit 1"));
        ends(&broken);
        let waiting = broken.public.status(60);
        assert!(waiting["state"] == "starting" && waiting["error"].as_str().unwrap().contains("no more edge addresses"), "it waits to open again: {waiting}");
        // 기다리는 동안 정한 시간이 지나면 끝납니다.
        broken.public.waiting().unwrap().set_span(Span::from_now(60).ended());
        let end = Instant::now() + Duration::from_secs(10);
        while broken.public.status(60)["state"] != "off" {
            assert!(Instant::now() < end, "still waiting");
            std::thread::sleep(Duration::from_millis(30));
        }
        assert!(broken.public.status(60)["error"].is_null());
        let _ = std::fs::remove_dir_all(dir);
    }
}

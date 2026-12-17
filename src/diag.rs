//! HERDR 한국어 판: 문제를 나중에 볼 수 있게 남기는 것들입니다.
//!
//! - 로그 파일: 앱 홈의 `logs/herdr-app.log` 에 화면 밖 로그(stderr 와 같은 줄)를 남깁니다. 5MB 를 넘으면
//!   `herdr-app.1.log` · `herdr-app.2.log` 로 밀고, 3개까지 둡니다.
//! - 비정상 종료: panic 이 나면 `logs/crash.txt` 에 때 · 판 · 스레드 · 내용 · 자리 · 호출 기록을 적습니다.
//!   다음 실행 때 창이 그 사실을 알리고(`take_crash`), 파일은 `crash-<시각>.txt` 로 옮겨 5개까지 둡니다.
//! - UI 멈춤 감시: UI 스레드가 0.5초마다 `beat` 를 부릅니다. 5초 넘게 소식이 없으면 로그에 멈춤과 그 길이를 남깁니다.
//!   잠자기 동안은 시계(Instant)가 서므로 깨어날 때 멈춤으로 치지 않습니다.

use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

const LOG_NAME: &str = "herdr-app";
const LOG_MAX_BYTES: u64 = 5 * 1024 * 1024;
const LOG_KEEP: usize = 3;
const CRASH_KEEP: usize = 5;
const STALL_AFTER: Duration = Duration::from_secs(5);

pub fn log_dir() -> PathBuf {
    crate::mods::app_dir().join("logs")
}

/// 크기가 넘으면 밀어 두는 로그 파일입니다. tracing 의 writer 로 씁니다.
pub struct RotatingLog {
    dir: PathBuf,
    state: Mutex<Option<(File, u64)>>,
}

impl RotatingLog {
    pub fn new(dir: PathBuf) -> RotatingLog {
        RotatingLog { dir, state: Mutex::new(None) }
    }

    fn path(&self, n: usize) -> PathBuf {
        if n == 0 { self.dir.join(format!("{LOG_NAME}.log")) } else { self.dir.join(format!("{LOG_NAME}.{n}.log")) }
    }

    fn rotate(&self) {
        for n in (0..LOG_KEEP - 1).rev() {
            let _ = std::fs::rename(self.path(n), self.path(n + 1));
        }
    }

    fn write_line(&self, buf: &[u8]) -> std::io::Result<usize> {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if state.as_ref().is_some_and(|(_, size)| *size + buf.len() as u64 > LOG_MAX_BYTES) {
            *state = None;
            self.rotate();
        }
        if state.is_none() {
            std::fs::create_dir_all(&self.dir)?;
            let file = OpenOptions::new().create(true).append(true).open(self.path(0))?;
            let size = file.metadata().map(|m| m.len()).unwrap_or(0);
            *state = Some((file, size));
        }
        let (file, size) = state.as_mut().expect("opened above");
        file.write_all(buf)?;
        *size += buf.len() as u64;
        Ok(buf.len())
    }
}

pub struct LogWriter<'a>(&'a RotatingLog);

impl Write for LogWriter<'_> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.write_line(buf)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for RotatingLog {
    type Writer = LogWriter<'a>;

    fn make_writer(&'a self) -> Self::Writer {
        LogWriter(self)
    }
}

fn crash_path(dir: &Path) -> PathBuf {
    dir.join("crash.txt")
}

/// panic 이 나면 crash.txt 에 적고, 원래 처리(stderr 출력)도 그대로 합니다.
pub fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let thread = std::thread::current();
        let report = format!(
            "time: {}\nversion: {}\nthread: {}\n{info}\n\n{}\n",
            unix_seconds(),
            env!("CARGO_PKG_VERSION"),
            thread.name().unwrap_or("unnamed"),
            std::backtrace::Backtrace::force_capture(),
        );
        let dir = log_dir();
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(crash_path(&dir), &report);
        tracing::error!("panic: {info}");
        previous(info);
    }));
}

fn unix_seconds() -> u64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// 지난 실행이 비정상 종료로 남긴 기록이 있으면 옮겨 두고 그 경로를 돌려줍니다(한 번만).
pub fn take_crash() -> Option<PathBuf> {
    take_crash_in(&log_dir())
}

fn take_crash_in(dir: &Path) -> Option<PathBuf> {
    let from = crash_path(dir);
    if !from.exists() {
        return None;
    }
    let to = dir.join(format!("crash-{}.txt", unix_seconds()));
    std::fs::rename(&from, &to).ok()?;
    let mut old: Vec<PathBuf> = std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path())
        .filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("crash-") && n.ends_with(".txt")))
        .collect();
    old.sort();
    while old.len() > CRASH_KEEP {
        let _ = std::fs::remove_file(old.remove(0));
    }
    Some(to)
}

/// UI 스레드가 살아 있다는 소식입니다(시작 뒤 지난 ms).
static BEAT: AtomicU64 = AtomicU64::new(0);

fn started() -> Instant {
    static START: OnceLock<Instant> = OnceLock::new();
    *START.get_or_init(Instant::now)
}

pub fn beat() {
    BEAT.store(started().elapsed().as_millis() as u64, Ordering::Relaxed);
}

/// UI 멈춤을 지켜보는 스레드를 띄웁니다. 멈춤이 시작될 때와 풀릴 때 한 줄씩 남깁니다.
pub fn watch_ui() {
    beat();
    let _ = std::thread::Builder::new().name("ui-watch".into()).spawn(|| {
        let mut stalled_since: Option<u64> = None;
        loop {
            std::thread::sleep(Duration::from_secs(1));
            let now = started().elapsed().as_millis() as u64;
            let last = BEAT.load(Ordering::Relaxed);
            let quiet = now.saturating_sub(last);
            match stalled_since {
                None if quiet >= STALL_AFTER.as_millis() as u64 => {
                    stalled_since = Some(last);
                    tracing::warn!("the window has not answered for {:.1}s", quiet as f64 / 1000.0);
                }
                Some(since) if last != since => {
                    tracing::warn!("the window answers again after {:.1}s", last.saturating_sub(since) as f64 / 1000.0);
                    stalled_since = None;
                }
                _ => {}
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("herdr-diag-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn the_log_rotates_and_keeps_three() {
        let dir = temp("log");
        let log = RotatingLog::new(dir.clone());
        let line = vec![b'x'; 1024 * 1024];
        for _ in 0..16 {
            log.write_line(&line).unwrap();
        }
        let mut names: Vec<String> = std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        assert_eq!(names, ["herdr-app.1.log", "herdr-app.2.log", "herdr-app.log"]);
        assert!(std::fs::metadata(dir.join("herdr-app.log")).unwrap().len() <= LOG_MAX_BYTES);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_crash_report_is_taken_once() {
        let dir = temp("crash");
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(take_crash_in(&dir), None);
        std::fs::write(crash_path(&dir), "panicked").unwrap();
        let moved = take_crash_in(&dir).unwrap();
        assert_eq!(std::fs::read_to_string(&moved).unwrap(), "panicked");
        assert!(!crash_path(&dir).exists());
        assert_eq!(take_crash_in(&dir), None);
        let _ = std::fs::remove_dir_all(dir);
    }
}

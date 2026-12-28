//! Asynchronous text files for mods. Writes reject a stale editor snapshot.
use herdr_shell::{HostError, HostValue};
use std::collections::{HashMap, hash_map::Entry};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{LazyLock, Mutex};

pub const LIMIT: u64 = 1024 * 1024;
static WRITES: Mutex<()> = Mutex::new(());
type ReadResult = Result<Option<String>, String>;
type PendingReads = HashMap<(Option<String>, String), Vec<async_channel::Sender<ReadResult>>>;
static READS: LazyLock<Mutex<PendingReads>> = LazyLock::new(Mutex::default);

/// Opens a regular file for reading (never a pipe or device).
fn open_regular(path: &Path) -> std::io::Result<std::fs::File> {
    if !std::fs::metadata(path)?.is_file() {
        return Err(std::io::Error::other("Not a regular file"));
    }
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        // The path can be replaced with a pipe between metadata and open.
        options.custom_flags(libc::O_NONBLOCK);
    }
    let file = options.open(path)?;
    if !file.metadata()?.is_file() {
        return Err(std::io::Error::other("Not a regular file"));
    }
    Ok(file)
}

pub fn read(path: &Path) -> ReadResult {
    let file = match open_regular(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let mut text = String::new();
    file.take(LIMIT + 1)
        .read_to_string(&mut text)
        .map_err(|e| e.to_string())?;
    if text.len() as u64 > LIMIT {
        return Err("Text file exceeds 1 MiB".into());
    }
    Ok(Some(text))
}

pub(crate) fn write(path: &Path, text: &str, expected: Option<&str>) -> Result<(), String> {
    let _guard = WRITES.lock().map_err(|e| e.to_string())?;
    if text.len() as u64 > LIMIT {
        return Err("Text file exceeds 1 MiB".into());
    }
    if read(path)?.as_deref() != expected {
        return Err(
            "The file changed outside Herdr. Reload before saving; your draft is still here."
                .into(),
        );
    }
    let parent = path.parent().ok_or("File needs a parent directory")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    if expected.is_none() {
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .map_err(|e| e.to_string())?;
        return f.write_all(text.as_bytes()).map_err(|e| e.to_string());
    }
    // Resolve symlinks so replacing the file does not replace the link itself.
    let target = crate::persist::resolve_target(path).map_err(|e| e.to_string())?;
    let temp = target.with_file_name(format!(
        ".herdr-app-write-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let result = (|| {
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(|e| e.to_string())?;
        f.set_permissions(
            std::fs::metadata(&target)
                .map_err(|e| e.to_string())?
                .permissions(),
        )
        .map_err(|e| e.to_string())?;
        f.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
        if read(&target)?.as_deref() != expected {
            return Err("The file changed while saving. Reload before saving.".into());
        }
        std::fs::rename(&temp, &target).map_err(|e| e.to_string())
    })();
    let _ = std::fs::remove_file(temp);
    result
}

/// Reads off the UI thread: the text, or null when absent.
pub fn read_with(
    on: Option<String>,
    path: String,
    read: impl FnOnce(Option<&str>, &str) -> ReadResult + Send + 'static,
) -> async_channel::Receiver<ReadResult> {
    let (tx, rx) = async_channel::bounded(1);
    let key = (on, path);
    match READS.lock().unwrap().entry(key.clone()) {
        Entry::Occupied(mut entry) => entry.get_mut().push(tx),
        Entry::Vacant(entry) => {
            entry.insert(vec![tx]);
            std::thread::spawn(move || {
                let result = read(key.0.as_deref(), &key.1);
                let waiting = READS.lock().unwrap().remove(&key).unwrap_or_default();
                for tx in waiting {
                    let _ = tx.try_send(result.clone());
                }
            });
        }
    }
    rx
}

fn write_in_namespace(path: &Path, text: &str, expected: Option<&str>, distro: Option<&str>) -> Result<(), String> {
    if let Some(guest) = distro.and_then(|d| crate::wsl::guest_path(path, d)) {
        let _guard = WRITES.lock().map_err(|e| e.to_string())?;
        if text.len() as u64 > LIMIT || expected.is_some_and(|s| s.len() as u64 > LIMIT) {
            return Err("Text file exceeds 1 MiB".into());
        }
        crate::wsl::write_text(&guest, text, expected)
    } else {
        write(path, text, expected)
    }
}

pub fn write_text(
    path: String,
    text: String,
    expected: Option<String>,
) -> impl std::future::Future<Output = Result<HostValue, HostError>> + Send {
    let (tx, rx) = async_channel::bounded(1);
    std::thread::spawn(move || {
        // Guest writes must retain POSIX permissions; do not save through UNC.
        let _ = tx.send_blocking(write_in_namespace(Path::new(&path), &text, expected.as_deref(), crate::wsl::active()));
    });
    async move {
        rx.recv()
            .await
            .map_err(|e| HostError::new(e.to_string()))?
            .map_err(HostError::new)?;
        Ok(HostValue::Null)
    }
}

// HERDR 한국어 판: mod 가 sh · OS 도구 없이 macOS · 윈도우에서 같은 코드로 파일을 다루는 기능입니다
// (listDir · readLines · appendTextFile · removeFile). 모두 이 기계의 파일만 다룹니다.

/// 폴더 안 항목입니다: 이름 · 폴더인지 · 링크인지 · 크기(바이트) · 고친 시각(ms). 폴더가 없으면 None 입니다.
/// 링크는 가리키는 것의 정보를 씁니다(끊긴 링크는 링크 자체). 윈도우의 정션도 링크입니다.
pub fn list_dir(path: &Path) -> Result<Option<Vec<serde_json::Value>>, String> {
    let entries = match std::fs::read_dir(path) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let mut out = Vec::new();
    for entry in entries.flatten().take(100_000) {
        let Ok(meta) = std::fs::metadata(entry.path()).or_else(|_| entry.metadata()) else { continue };
        let modified = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0.0, |d| d.as_millis() as f64);
        out.push(serde_json::json!({
            "name": entry.file_name().to_string_lossy(),
            "dir": meta.is_dir(),
            "link": entry.file_type().is_ok_and(|t| t.is_symlink()),
            "size": meta.len(),
            "modified": modified,
        }));
    }
    Ok(Some(out))
}

/// readLines 의 옵션입니다.
#[derive(Default)]
pub struct LineOptions {
    /// 끝에서부터(true) 또는 앞에서부터(false) 고릅니다.
    pub from_end: bool,
    /// 돌려줄 줄 수입니다. 없으면 읽은 범위의 맞는 줄을 모두 돌려줍니다.
    pub count: Option<usize>,
    /// 읽을 바이트 수입니다(끝에서부터면 끝 N 바이트, 앞에서부터면 앞 N 바이트). 없으면 파일 전체입니다.
    pub bytes: Option<u64>,
    /// 이 글자로 시작하는 줄만 고릅니다.
    pub prefix: Option<String>,
    /// 이 글자 가운데 하나가 든 줄만 고릅니다(줄 앞 MATCH_WINDOW 바이트에서 찾음).
    pub contains: Vec<String>,
    /// 이 글자 가운데 하나라도 든 줄은 뺍니다(줄 앞 MATCH_WINDOW 바이트에서 찾음).
    pub without: Vec<String>,
    /// 이 바이트 위치부터 bytes 만큼의 구간에서 시작하는 줄만 봅니다. 구간을 이어 붙이면 모든 줄이 한 번씩 나옵니다(큰 파일을 나눠 읽기).
    pub at: Option<u64>,
    /// 이보다 긴 줄(바이트)은 건너뜁니다.
    pub max_line: Option<usize>,
    /// 돌려주는 줄을 이 글자 수로 자릅니다.
    pub cut: Option<usize>,
}

/// prefix · contains · without 은 줄 앞 64 KiB 에서만 찾습니다(긴 줄을 통째로 메모리에 두지 않음).
const MATCH_WINDOW: usize = 64 * 1024;
/// 한 번에 돌려주는 글의 합계 한도입니다.
const LINES_TOTAL: usize = 256 << 20;

/// 한 줄을 읽습니다. line 에는 앞 keep 바이트까지만 두고, (줄 길이, 줄바꿈으로 끝났는지)를 돌려줍니다. 파일 끝이면 None.
fn next_line(r: &mut impl std::io::BufRead, keep: usize, line: &mut Vec<u8>) -> std::io::Result<Option<(usize, bool)>> {
    line.clear();
    let (mut total, mut any) = (0usize, false);
    loop {
        let buf = r.fill_buf()?;
        if buf.is_empty() {
            return Ok(any.then_some((total, false)));
        }
        any = true;
        let end = buf.iter().position(|&b| b == b'\n');
        let chunk = &buf[..end.unwrap_or(buf.len())];
        let room = keep.saturating_sub(line.len());
        line.extend_from_slice(&chunk[..chunk.len().min(room)]);
        total += chunk.len();
        let used = end.map_or(buf.len(), |i| i + 1);
        r.consume(used);
        if end.is_some() {
            return Ok(Some((total, true)));
        }
    }
}

/// 파일의 줄을 골라 읽습니다(tail · head · grep · cut 대신). 파일이 없으면 None, count 0 이면 있는지만 봅니다(빈 목록).
/// 파일을 줄 단위로 흘려 읽어, 고른 줄만 메모리에 둡니다. 고른 줄의 합이 LINES_TOTAL 을 넘으면 읽는 쪽에서 먼 줄부터 버립니다.
pub fn read_lines(path: &Path, o: &LineOptions) -> Result<Option<Vec<String>>, String> {
    let file = match open_regular(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    if o.count == Some(0) {
        return Ok(Some(Vec::new()));
    }
    let len = file.metadata().map_err(|e| e.to_string())?.len();
    let mut reader = std::io::BufReader::with_capacity(256 * 1024, file);
    // 끝에서 N줄만 주면 끝 1 MiB 부터 4배씩 넓혀 읽습니다(tail 처럼, 긴 파일을 앞에서부터 다 읽지 않음).
    if o.from_end
        && o.at.is_none()
        && o.bytes.is_none()
        && let Some(n) = o.count
    {
        let mut window: u64 = 1 << 20;
        loop {
            let lines = scan_lines(&mut reader, len, window.min(len), o)?;
            if lines.len() >= n || window >= len {
                return Ok(Some(lines));
            }
            window = window.saturating_mul(4);
        }
    }
    scan_lines(&mut reader, len, o.bytes.unwrap_or(len).min(len), o).map(Some)
}

/// read_lines 의 한 번 읽기입니다. window 는 읽을 바이트 수입니다(끝에서부터면 끝 window, 앞에서부터면 앞 window).
fn scan_lines(reader: &mut std::io::BufReader<std::fs::File>, len: u64, window: u64, o: &LineOptions) -> Result<Vec<String>, String> {
    use std::io::{Seek, SeekFrom};
    let mut skip_first = false;
    // 읽기 시작하는 위치입니다. at 이 있으면 그 자리, 끝에서부터면 끝 N 바이트의 앞입니다.
    let start = o.at.unwrap_or(if o.from_end { len.saturating_sub(window) } else { 0 });
    if start > 0 {
        // 가운데서 시작하면 첫 줄은 앞이 잘렸을 수 있습니다. 바로 앞 바이트가 줄바꿈이면 온전한 줄입니다.
        if start >= len {
            return Ok(Vec::new());
        }
        reader.seek(SeekFrom::Start(start - 1)).map_err(|e| e.to_string())?;
        let mut before = [0u8; 1];
        reader.read_exact(&mut before).map_err(|e| e.to_string())?;
        skip_first = before[0] != b'\n';
    } else {
        reader.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
    }
    // 앞 N 바이트는 한 바이트 더 읽어, 구간이 줄바꿈 바로 앞에서 끝난 줄은 온전한 줄로 둡니다.
    let cut_head = o.at.is_none() && !o.from_end && window < len;
    // at 구간의 끝입니다. 그 앞에서 시작한 줄은 구간을 넘어도 끝까지 읽습니다.
    let stop = o.at.map(|at| at.saturating_add(o.bytes.unwrap_or(u64::MAX)));
    let mut reader = reader.by_ref().take(if cut_head { window + 1 } else { u64::MAX });
    let filtering = o.prefix.is_some() || !o.contains.is_empty() || !o.without.is_empty();
    // 한 줄에 두는 바이트입니다. 다 두지 못한 줄은(cut 이 없으면) 건너뜁니다.
    let keep = match o.cut {
        Some(cut) => cut.saturating_mul(4).max(if filtering { MATCH_WINDOW } else { 0 }),
        None => o.max_line.map_or(LINES_TOTAL, |m| m.min(LINES_TOTAL)).saturating_add(1),
    };
    let mut picked = std::collections::VecDeque::new();
    let (mut size, mut line, mut next) = (0usize, Vec::new(), start);
    while stop.is_none_or(|stop| next < stop)
        && let Some((total, ended)) = next_line(&mut reader, keep, &mut line).map_err(|e| e.to_string())?
    {
        next += total as u64 + u64::from(ended);
        if std::mem::take(&mut skip_first) {
            continue;
        }
        // 앞 N 바이트가 줄 가운데서 끝나면 그 줄은 버립니다.
        if cut_head && !ended {
            break;
        }
        if o.max_line.is_some_and(|m| total > m) || (o.cut.is_none() && total > line.len()) {
            continue;
        }
        if line.last() == Some(&b'\r') {
            line.pop();
        }
        if o.prefix.as_ref().is_some_and(|p| !line.starts_with(p.as_bytes())) {
            continue;
        }
        let head = &line[..line.len().min(MATCH_WINDOW)];
        let has = |c: &String| head.windows(c.len().max(1)).any(|w| w == c.as_bytes());
        if (!o.contains.is_empty() && !o.contains.iter().any(has)) || o.without.iter().any(has) {
            continue;
        }
        let mut text = String::from_utf8_lossy(&line).into_owned();
        if let Some(cut) = o.cut
            && let Some((at, _)) = text.char_indices().nth(cut)
        {
            text.truncate(at);
        }
        if o.from_end {
            size += text.len();
            picked.push_back(text);
            while o.count.is_some_and(|n| picked.len() > n) || size > LINES_TOTAL {
                size -= picked.pop_front().map_or(0, |t| t.len());
            }
        } else {
            if size + text.len() > LINES_TOTAL {
                break;
            }
            size += text.len();
            picked.push_back(text);
            if o.count.is_some_and(|n| picked.len() >= n) {
                break;
            }
        }
    }
    Ok(picked.into())
}

/// 파일 끝에 글을 덧붙입니다(없으면 폴더와 파일을 만듦). 여러 탭이 동시에 써도 줄이 섞이지 않게 한 번에 씁니다.
pub fn append(path: &Path, text: &str) -> Result<(), String> {
    let _guard = WRITES.lock().map_err(|e| e.to_string())?;
    if text.len() as u64 > LIMIT {
        return Err("Text exceeds 1 MiB".into());
    }
    let parent = path.parent().ok_or("File needs a parent directory")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    if std::fs::metadata(path).is_ok_and(|m| !m.is_file()) {
        return Err("Not a regular file".into());
    }
    let mut f = std::fs::OpenOptions::new()
        .append(true)
        .create(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    f.write_all(text.as_bytes()).map_err(|e| e.to_string())
}

/// 파일 하나를 지웁니다. 지웠으면 true, 없었으면 false 입니다. 폴더는 지우지 않습니다.
pub fn remove(path: &Path) -> Result<bool, String> {
    match std::fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.to_string()),
        Ok(m) if m.is_dir() => Err("Not a file".into()),
        Ok(_) => std::fs::remove_file(path).map(|()| true).map_err(|e| e.to_string()),
    }
}

/// 폴더를 안의 것과 함께 지웁니다(안의 링크는 따라가지 않고 링크만 지움). 지웠으면 true, 없었으면 false 입니다.
/// 절대 경로의 진짜 폴더만 받고(링크는 거절), 실제 경로로 풀어 home 이나 그 위 폴더면 거절합니다(.. · 대소문자 · 링크로 돌아가도).
pub fn remove_folder(path: &Path, home: &Path) -> Result<bool, String> {
    // 상대 경로(. · foo)는 받지 않습니다. 윈도우의 \foo 처럼 드라이브 없이 루트에서 시작하는 경로는 아래에서 실제 경로로 풀어 견줍니다.
    if !path.has_root() {
        return Err("Removing a folder needs an absolute path".into());
    }
    match std::fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e.to_string()),
        Ok(m) if m.file_type().is_symlink() || !m.is_dir() => return Err("Not a folder".into()),
        Ok(_) => {}
    }
    let real = std::fs::canonicalize(path).map_err(|e| e.to_string())?;
    let home = canonical_lenient(home);
    // macOS · 윈도우 파일 시스템은 대소문자를 가리지 않아, 작은 글자로 맞춰 견줍니다.
    let fold = |p: &Path| if cfg!(target_os = "linux") { p.to_string_lossy().into_owned() } else { p.to_string_lossy().to_lowercase() };
    if Path::new(&fold(&home)).starts_with(fold(&real)) || real.parent().is_none() {
        return Err("Refusing to remove the home folder or one above it".into());
    }
    std::fs::remove_dir_all(&real).map(|()| true).map_err(|e| e.to_string())
}

/// 파일을 복사합니다(없는 폴더는 만듦, 있던 파일은 덮어씀). 이진 파일도 그대로 옮깁니다.
pub fn copy(from: &Path, to: &Path) -> Result<(), String> {
    let _guard = WRITES.lock().map_err(|e| e.to_string())?;
    if !std::fs::metadata(from).map_err(|e| e.to_string())?.is_file() {
        return Err("Not a regular file".into());
    }
    // 같은 파일(하드 링크 포함)로 복사하면 대상을 비우면서 원본도 사라집니다.
    if let (Ok(a), Ok(b)) = (std::fs::canonicalize(from), std::fs::canonicalize(to))
        && (a == b || same_file(&a, &b))
    {
        return Err("Copying a file onto itself".into());
    }
    std::fs::create_dir_all(to.parent().ok_or("File needs a parent directory")?).map_err(|e| e.to_string())?;
    std::fs::copy(from, to).map(|_| ()).map_err(|e| e.to_string())
}

/// 있는 데까지 실제 경로로 풀고 나머지 이름을 붙입니다(아직 없는 home 도 /tmp → /private/tmp 같은 링크를 풀어 견주게).
fn canonical_lenient(path: &Path) -> std::path::PathBuf {
    let (mut cur, mut rest) = (path.to_path_buf(), Vec::new());
    loop {
        if let Ok(mut real) = std::fs::canonicalize(&cur) {
            real.extend(rest.iter().rev());
            return real;
        }
        match (cur.file_name().map(|n| n.to_owned()), cur.parent().map(Path::to_path_buf)) {
            (Some(name), Some(parent)) => {
                rest.push(name);
                cur = parent;
            }
            _ => return path.to_path_buf(),
        }
    }
}

/// 두 경로가 같은 파일인지입니다(하드 링크). 유닉스는 장치 · inode 로 보고, 윈도우는 canonicalize 결과로만 봅니다.
fn same_file(a: &Path, b: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        matches!((std::fs::metadata(a), std::fs::metadata(b)), (Ok(x), Ok(y)) if x.dev() == y.dev() && x.ino() == y.ino())
    }
    #[cfg(not(unix))]
    {
        a == b
    }
}

/// link 에 target 을 가리키는 링크를 만듭니다(없는 폴더는 만듦, 이미 있으면 거절).
/// macOS · 리눅스는 심볼릭 링크, 윈도우는 폴더면 정션(관리자 권한 없이 됨), 파일이면 심볼릭 링크입니다.
/// 윈도우에서 파일 심볼릭 링크는 개발자 모드 · 관리자 권한이 있어야 해, 없으면 거절합니다(하드 링크는 이름 바꿔 쓰기에 조용히 끊겨 쓰지 않음).
pub fn link(target: &Path, link: &Path) -> Result<(), String> {
    if std::fs::symlink_metadata(link).is_ok() {
        return Err("Something is already there".into());
    }
    std::fs::create_dir_all(link.parent().ok_or("Link needs a parent directory")?).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(target, link).map_err(|e| e.to_string())
    }
    #[cfg(windows)]
    {
        // 심볼릭 링크 대상에 / 가 섞이면 윈도우가 따라가지 못해, 경로를 \ 로 맞춥니다(mod 는 / 로 이어 씀).
        let native = |p: &Path| std::path::PathBuf::from(p.to_string_lossy().replace('/', "\\"));
        let (target, link) = (native(target), native(link));
        if std::fs::metadata(&target).map_err(|e| e.to_string())?.is_dir() {
            use std::os::windows::process::CommandExt;
            // cmd 는 큰따옴표 안에서도 %이름% · !이름! 을 펼쳐, 그런 글자가 든 경로는 거절합니다(윈도우 경로에 큰따옴표는 없음).
            if [&target, &link].iter().any(|p| p.to_string_lossy().contains(['%', '!'])) {
                return Err("Cannot link a path with % or !".into());
            }
            // 창 프로그램이 콘솔 창을 띄우지 않게 spawn::command 로 부르고, 오류 글은 UTF-8 로 받습니다.
            let out = crate::spawn::command("cmd")
                .raw_arg(format!("/d /v:off /c chcp 65001 >nul & mklink /J \"{}\" \"{}\"", link.display(), target.display()))
                .output()
                .map_err(|e| e.to_string())?;
            if out.status.success() {
                Ok(())
            } else {
                Err(format!("mklink: {} {}", String::from_utf8_lossy(&out.stdout).trim(), String::from_utf8_lossy(&out.stderr).trim()).trim().to_owned())
            }
        } else {
            std::os::windows::fs::symlink_file(&target, &link).map_err(|e| format!("Linking a file needs Developer Mode on Windows: {e}"))
        }
    }
}

/// 화면 스레드 밖에서 돌리고 결과를 HostValue 로 돌려줍니다.
/// HERDR 한국어 판: SQLite DB 파일 하나를 읽기 전용으로 열어 읽기 문장 하나를 돌리고, 줄마다 칸 값의 목록을 돌려줍니다(파일이 없으면 None).
/// VS Code · Codex 의 상태 DB 처럼 다른 프로그램이 쓰는 DB 를 sqlite3 프로그램 없이 읽는 데 씁니다.
/// 쓰는 문장(INSERT · PRAGMA 쓰기 등)은 거부하고, 다른 프로그램이 쓰는 중이면 2초까지 기다립니다.
/// 칸 값은 null · 숫자 · 글이고, BLOB 은 UTF-8 글로 바꿉니다. 10000줄 · 64 MiB 까지만 돌려줍니다.
pub fn read_sqlite(path: &Path, sql: &str, params: &[serde_json::Value]) -> Result<Option<Vec<serde_json::Value>>, String> {
    use rusqlite::{types::ValueRef, Connection, OpenFlags};
    const ROWS: usize = 10_000;
    const BYTES: usize = 64 << 20;
    if !path.is_file() {
        return Ok(None);
    }
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(|e| e.to_string())?;
    db.busy_timeout(std::time::Duration::from_secs(2)).map_err(|e| e.to_string())?;
    let mut statement = db.prepare(sql).map_err(|e| e.to_string())?;
    if !statement.readonly() {
        return Err("readSqlite runs only statements that read".into());
    }
    let columns = statement.column_count();
    let bound: Vec<rusqlite::types::Value> = params
        .iter()
        .map(|p| match p {
            serde_json::Value::Null => Ok(rusqlite::types::Value::Null),
            serde_json::Value::Bool(b) => Ok(rusqlite::types::Value::Integer(i64::from(*b))),
            serde_json::Value::Number(n) => Ok(n.as_i64().map_or_else(|| rusqlite::types::Value::Real(n.as_f64().unwrap_or(0.0)), rusqlite::types::Value::Integer)),
            serde_json::Value::String(t) => Ok(rusqlite::types::Value::Text(t.clone())),
            _ => Err("readSqlite parameters are null, booleans, numbers or strings".to_owned()),
        })
        .collect::<Result<_, _>>()?;
    let mut rows = statement.query(rusqlite::params_from_iter(bound)).map_err(|e| e.to_string())?;
    let (mut out, mut size) = (Vec::new(), 0usize);
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let mut cells = Vec::with_capacity(columns);
        for i in 0..columns {
            let cell = match row.get_ref(i).map_err(|e| e.to_string())? {
                ValueRef::Null => serde_json::Value::Null,
                ValueRef::Integer(n) => serde_json::json!(n),
                ValueRef::Real(f) => serde_json::json!(f),
                ValueRef::Text(t) | ValueRef::Blob(t) => {
                    size += t.len();
                    serde_json::Value::String(String::from_utf8_lossy(t).into_owned())
                }
            };
            cells.push(cell);
        }
        out.push(serde_json::Value::Array(cells));
        if out.len() >= ROWS || size >= BYTES {
            break;
        }
    }
    Ok(Some(out))
}

pub fn off_thread<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
    into: impl FnOnce(T) -> HostValue + Send + 'static,
) -> impl std::future::Future<Output = Result<HostValue, HostError>> + Send {
    let (tx, rx) = async_channel::bounded(1);
    std::thread::spawn(move || {
        let _ = tx.send_blocking(work());
    });
    async move {
        let value = rx.recv().await.map_err(|e| HostError::new(e.to_string()))?.map_err(HostError::new)?;
        Ok(into(value))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn guest_write_paths_preserve_linux_names_and_leave_host_files_native() {
        let host = Path::new(r"C:\Herdr\settings.json");
        let literal = Path::new(r"/home/alice/back\slash.txt");
        assert_eq!(crate::wsl::guest_path(host, "Ubuntu"), None);
        assert_eq!(crate::wsl::guest_path(literal, "Ubuntu").as_deref(), literal.to_str());
    }

    // HERDR 한국어 판: sh 대신 쓰는 파일 기능(listDir · readLines · appendTextFile · removeFile)입니다.
    #[test]
    fn lines_files_and_folders_work_without_a_shell() {
        let root = crate::test_tmp().join(format!("herdr-app-lines-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let log = root.join("deep/log.jsonl");
        assert_eq!(read_lines(&log, &LineOptions::default()).unwrap(), None);
        assert!(!remove(&log).unwrap());
        // 덧붙이기는 폴더를 만들고 차례로 붙입니다.
        append(&log, "{\"parentUuid\":1,\"type\":\"user\"}\n").unwrap();
        append(&log, "{\"type\":\"ai-title\",\"aiTitle\":\"제목\"}\r\n").unwrap();
        append(&log, &format!("{{\"parentUuid\":2,\"x\":\"{}\"}}\n", "a".repeat(500))).unwrap();
        append(&log, "{\"parentUuid\":3}\n{\"type\":\"last-prompt\"}").unwrap();
        let all = read_lines(&log, &LineOptions::default()).unwrap().unwrap();
        assert_eq!(all.len(), 5);
        assert_eq!(all[1], "{\"type\":\"ai-title\",\"aiTitle\":\"제목\"}");
        // 끝에서 2줄, 접두로 거르고 긴 줄은 건너뜀(tail · grep · awk 대신).
        let end = |o: LineOptions| read_lines(&log, &LineOptions { from_end: true, ..o }).unwrap().unwrap();
        assert_eq!(end(LineOptions { count: Some(2), ..Default::default() }), vec!["{\"parentUuid\":3}", "{\"type\":\"last-prompt\"}"]);
        let parents = end(LineOptions { prefix: Some("{\"parentUuid".into()), max_line: Some(100), ..Default::default() });
        assert_eq!(parents, vec!["{\"parentUuid\":1,\"type\":\"user\"}", "{\"parentUuid\":3}"]);
        let titles = end(LineOptions { contains: vec!["\"type\":\"ai-title\"".into(), "\"type\":\"last-prompt\"".into()], ..Default::default() });
        assert_eq!(titles.len(), 2);
        // 끝 N 바이트의 잘린 첫 줄은 버리고, 앞이 줄바꿈이면 그 줄은 온전합니다.
        let tail = end(LineOptions { bytes: Some(40), ..Default::default() });
        assert_eq!(tail, vec!["{\"parentUuid\":3}", "{\"type\":\"last-prompt\"}"]);
        let exact = end(LineOptions { bytes: Some("{\"parentUuid\":3}\n{\"type\":\"last-prompt\"}".len() as u64), ..Default::default() });
        assert_eq!(exact, vec!["{\"parentUuid\":3}", "{\"type\":\"last-prompt\"}"]);
        // 앞에서 첫 맞는 줄을 잘라서(grep -m 1 · cut 대신), 앞 N 바이트의 잘린 끝 줄은 버림.
        let first = read_lines(&log, &LineOptions { count: Some(1), contains: vec!["\"parentUuid\":2".into()], cut: Some(20), ..Default::default() }).unwrap().unwrap();
        assert_eq!(first, vec!["{\"parentUuid\":2,\"x\":"]);
        let head = read_lines(&log, &LineOptions { bytes: Some(40), ..Default::default() }).unwrap().unwrap();
        assert_eq!(head, vec!["{\"parentUuid\":1,\"type\":\"user\"}"]);
        // 구간이 줄바꿈 바로 앞에서 끝나면 그 줄은 온전합니다.
        let exact_head = read_lines(&log, &LineOptions { bytes: Some(31), ..Default::default() }).unwrap().unwrap();
        assert_eq!(exact_head, vec!["{\"parentUuid\":1,\"type\":\"user\"}"]);
        // at 구간을 어떤 크기로 나눠도, 이어 붙이면 모든 줄이 한 번씩 차례로 나옵니다.
        let size = std::fs::metadata(&log).unwrap().len();
        for step in [1, 7, 31, 40, 600, size, size * 2] {
            let mut joined = Vec::new();
            for at in (0..size).step_by(step as usize) {
                joined.extend(read_lines(&log, &LineOptions { at: Some(at), bytes: Some(step), ..Default::default() }).unwrap().unwrap());
            }
            assert_eq!(joined, all, "step {step}");
        }
        assert_eq!(read_lines(&log, &LineOptions { at: Some(size), bytes: Some(10), ..Default::default() }).unwrap(), Some(vec![]));
        // without 은 그 글자가 든 줄을 뺍니다.
        let kept = read_lines(&log, &LineOptions { contains: vec!["\"type\"".into()], without: vec!["ai-title".into(), "none".into()], ..Default::default() }).unwrap().unwrap();
        assert_eq!(kept, vec!["{\"parentUuid\":1,\"type\":\"user\"}", "{\"type\":\"last-prompt\"}"]);
        // count 0 은 있는지만 봅니다.
        assert_eq!(read_lines(&log, &LineOptions { count: Some(0), ..Default::default() }).unwrap(), Some(vec![]));
        assert_eq!(read_lines(&root.join("none.jsonl"), &LineOptions { count: Some(0), ..Default::default() }).unwrap(), None);
        // 1 MiB 를 넘는 파일의 끝 N줄은 끝에서부터 넓혀 읽어 찾습니다.
        let big = root.join("big.log");
        append(&big, &format!("{}\n", "x".repeat(1000)).repeat(1000)).unwrap();
        append(&big, &format!("{}\n", "y".repeat(1000)).repeat(1000)).unwrap();
        append(&big, "끝 1\n끝 2\n").unwrap();
        let last = read_lines(&big, &LineOptions { from_end: true, count: Some(2), ..Default::default() }).unwrap().unwrap();
        assert_eq!(last, vec!["끝 1", "끝 2"]);
        let xs = read_lines(&big, &LineOptions { from_end: true, count: Some(3), prefix: Some("x".into()), ..Default::default() }).unwrap().unwrap();
        assert_eq!(xs.len(), 3);
        assert!(remove(&big).unwrap());
        // 폴더 목록 · 지우기.
        let listed = list_dir(&root.join("deep")).unwrap().unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0]["name"], "log.jsonl");
        assert_eq!(listed[0]["dir"], false);
        assert_eq!(listed[0]["size"], std::fs::metadata(&log).unwrap().len());
        assert!(listed[0]["modified"].as_f64().unwrap() > 0.0);
        assert_eq!(list_dir(&root.join("none")).unwrap(), None);
        assert!(list_dir(&log).is_err());
        assert!(remove(&root.join("deep")).is_err());
        // 복사 · 링크(폴더 · 파일) · 폴더 지우기.
        copy(&log, &root.join("copy/log.jsonl")).unwrap();
        assert_eq!(std::fs::read(root.join("copy/log.jsonl")).unwrap(), std::fs::read(&log).unwrap());
        link(&root.join("deep"), &root.join("links/deep")).unwrap();
        assert_eq!(list_dir(&root.join("links/deep")).unwrap().unwrap()[0]["name"], "log.jsonl");
        let links = list_dir(&root.join("links")).unwrap().unwrap();
        assert_eq!((links[0]["dir"].clone(), links[0]["link"].clone()), (serde_json::json!(true), serde_json::json!(true)));
        assert_eq!(list_dir(&root).unwrap().unwrap().iter().find(|e| e["name"] == "deep").unwrap()["link"], false);
        link(&log, &root.join("links/log.jsonl")).unwrap();
        assert_eq!(read_lines(&root.join("links/log.jsonl"), &LineOptions::default()).unwrap().unwrap().len(), 5);
        assert!(link(&log, &root.join("links/log.jsonl")).is_err());
        // 링크가 든 폴더를 지워도 링크가 가리키던 것은 남습니다. home 과 그 위는 거절합니다.
        assert!(remove_folder(&root.join("links"), &root.join("home")).unwrap());
        assert!(!remove_folder(&root.join("links"), &root.join("home")).unwrap());
        assert!(std::fs::metadata(&log).is_ok());
        assert!(remove_folder(&root, &root.join("home")).is_err());
        assert!(remove_folder(&log, &root.join("home")).is_err());
        // .. · 대소문자로 돌아가도 home 위는 거절하고, 상대 경로와 링크 폴더는 받지 않습니다.
        std::fs::create_dir_all(root.join("home/inner")).unwrap();
        assert!(remove_folder(&root.join("home/inner/.."), &root.join("home")).is_err());
        if !cfg!(target_os = "linux") {
            assert!(remove_folder(Path::new(&root.join("HOME").to_string_lossy().into_owned()), &root.join("home")).is_err());
        }
        assert!(remove_folder(Path::new("relative-folder"), &root.join("home")).is_err());
        link(&root.join("home"), &root.join("home-link")).unwrap();
        assert!(remove_folder(&root.join("home-link"), &root.join("other")).is_err());
        assert!(copy(&log, &log).is_err());
        assert!(remove(&log).unwrap());
        assert_eq!(list_dir(&root.join("deep")).unwrap().unwrap().len(), 0);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn creates_updates_and_rejects_stale_text() {
        let root = crate::test_tmp().join(format!(
            "herdr-app-files-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let path = root.join(".brain/todo.md");
        assert_eq!(read(&path).unwrap(), None);
        write(&path, "- [ ] Task\n", None).unwrap();
        assert!(write(&path, "overwrite", None).is_err());
        write(&path, "- [x] Task\n", Some("- [ ] Task\n")).unwrap();
        assert!(write(&path, "stale", Some("- [ ] Task\n")).is_err());
        assert_eq!(read(&path).unwrap().unwrap(), "- [x] Task\n");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_to_a_fifo_is_rejected_without_waiting_for_a_writer() {
        use std::{ffi::CString, os::unix::{ffi::OsStrExt, fs::symlink}, time::Duration};
        let root = crate::test_tmp().join(format!("herdr-app-preview-fifo-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let fifo = root.join("pipe");
        let path = CString::new(fifo.as_os_str().as_bytes()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(path.as_ptr(), 0o600) }, 0);
        let link = root.join("preview");
        symlink(fifo, &link).unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || { let _ = tx.send(read(&link)); });
        let result = rx.recv_timeout(Duration::from_secs(2));
        std::fs::remove_dir_all(root).unwrap();
        assert_eq!(result.unwrap().unwrap_err(), "Not a regular file");
    }

    #[test]
    fn same_file_reads_share_outstanding_work_only_on_the_same_machine() {
        let (release, blocked) = std::sync::mpsc::channel();
        let path = "duplicate-preview-test".to_string();
        let first = read_with(None, path.clone(), move |_, _| {
            blocked.recv().unwrap();
            Ok(Some("first".into()))
        });
        let second = read_with(None, path.clone(), |_, _| Ok(Some("duplicate".into())));
        let remote = read_with(Some("remote".into()), path.clone(), |_, _| Ok(Some("remote".into())));
        release.send(()).unwrap();
        assert_eq!(first.recv_blocking().unwrap().unwrap().as_deref(), Some("first"));
        assert_eq!(second.recv_blocking().unwrap().unwrap().as_deref(), Some("first"));
        assert_eq!(remote.recv_blocking().unwrap().unwrap().as_deref(), Some("remote"));
        let again = read_with(None, path, |_, _| Ok(Some("new".into())));
        assert_eq!(again.recv_blocking().unwrap().unwrap().as_deref(), Some("new"));
    }

    /// readSqlite: 읽기 문장의 줄 · 칸 값과 매개변수를 돌려주고, 쓰는 문장은 거부하며, 없는 파일은 None 입니다.
    #[test]
    fn sqlite_reads_rows_and_refuses_writes() {
        let dir = std::env::temp_dir().join(format!("herdr-sqlite-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("state.vscdb");
        {
            let db = rusqlite::Connection::open(&path).unwrap();
            db.execute_batch("create table ItemTable (key text, value blob); insert into ItemTable values ('a', cast('{\"x\":1}' as blob)), ('b', '둘'); create table t (id text, n integer, f real, z); insert into t values ('p', 1, 1.5, null);").unwrap();
        }
        let rows = read_sqlite(&path, "select value from ItemTable where key = ?", &[serde_json::json!("a")]).unwrap().unwrap();
        assert_eq!(rows, vec![serde_json::json!(["{\"x\":1}"])]);
        let rows = read_sqlite(&path, "select key, value from ItemTable order by key", &[]).unwrap().unwrap();
        assert_eq!(rows, vec![serde_json::json!(["a", "{\"x\":1}"]), serde_json::json!(["b", "둘"])]);
        assert_eq!(read_sqlite(&path, "select * from t", &[]).unwrap().unwrap(), vec![serde_json::json!(["p", 1, 1.5, null])]);
        let refused = read_sqlite(&path, "delete from ItemTable", &[]).unwrap_err();
        assert!(refused.contains("only statements that read"), "{refused}");
        assert!(read_sqlite(&path, "select nope from ItemTable", &[]).is_err());
        assert_eq!(read_sqlite(&dir.join("missing.db"), "select 1", &[]).unwrap(), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

}

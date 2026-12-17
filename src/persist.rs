//! Atomic replacement for app-owned files.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// Follow file symlinks, including relative links and links to missing files.
pub(crate) fn resolve_target(path: &Path) -> std::io::Result<PathBuf> {
    let mut target = path.to_path_buf();
    for _ in 0..40 {
        match std::fs::symlink_metadata(&target) {
            Ok(metadata) if metadata.is_symlink() => {
                let link = std::fs::read_link(&target)?;
                target = target.parent().unwrap_or(Path::new("")).join(link);
            }
            Ok(_) => return Ok(target),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(target),
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::other("Too many symlinks"))
}

pub fn write_atomic(path: &Path, body: impl AsRef<[u8]>) -> std::io::Result<()> {
    let target = resolve_target(path)?;
    let path = target.as_path();
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let mut name = path.as_os_str().to_os_string();
    name.push(format!(".tmp.{}.{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    let tmp = std::path::PathBuf::from(name);
    let result = (|| {
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
        // The replacement keeps the file's permissions: settings.json may be
        // private (0600), and a fresh file would take the umask's (0644).
        match std::fs::metadata(path) {
            Ok(existing) => file.set_permissions(existing.permissions())?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
        file.write_all(body.as_ref())?;
        // HERDR 한국어 판: 이름을 바꾸기 전에 내용을 디스크로 내보내, 시스템이 갑자기 꺼져도 빈 파일이 남지 않게 합니다.
        flush(&file)?;
        drop(file);
        std::fs::rename(&tmp, path)?;
        // 바뀐 이름도 디스크에 남깁니다(실패해도 파일은 이미 바뀌어 있어 무시합니다).
        if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
            let _ = std::fs::File::open(parent).and_then(|dir| flush(&dir));
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    result
}

/// HERDR 한국어 판: 파일 내용을 디스크로 내보냅니다.
/// macOS 의 `sync_all` 은 F_FULLFSYNC 라 수십 ms 걸릴 수 있어, 창 스레드에서도 불리는 이 쓰기는 보통 fsync 를 씁니다(운영체제가 갑자기 꺼지는 경우를 막음).
#[cfg(unix)]
fn flush(file: &std::fs::File) -> std::io::Result<()> {
    use std::os::fd::AsRawFd;
    // SAFETY: 열린 파일의 fd 를 넘길 뿐이고 fsync 는 메모리를 건드리지 않습니다.
    if unsafe { libc::fsync(file.as_raw_fd()) } == 0 { Ok(()) } else { Err(std::io::Error::last_os_error()) }
}

#[cfg(not(unix))]
fn flush(file: &std::fs::File) -> std::io::Result<()> {
    // 윈도우는 폴더를 열어 내보낼 수 없어, 파일만 내보내고 폴더 쪽 실패는 부르는 쪽이 무시합니다.
    if file.metadata().is_ok_and(|m| m.is_dir()) { Ok(()) } else { file.sync_all() }
}

/// HERDR 한국어 판: 파일마다 남겨 두는 백업 수와 간격입니다.
const BACKUP_KEEP: usize = 5;
const BACKUP_EVERY: std::time::Duration = std::time::Duration::from_secs(60 * 60);

/// HERDR 한국어 판: 파일마다 마지막으로 백업한 때입니다.
static BACKED_UP: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<PathBuf, std::time::Instant>>> = std::sync::OnceLock::new();

/// HERDR 한국어 판: 백업을 두는 폴더입니다. 단위 시험은 실제 앱 폴더를 건드리지 않게 임시 폴더를 씁니다.
fn backup_root() -> PathBuf {
    if cfg!(test) {
        return std::env::temp_dir().join(format!("herdr-backups-{}", std::process::id()));
    }
    crate::mods::app_dir().join("data").join("backups")
}

#[cfg(test)]
fn backup_clock_reset() {
    BACKED_UP.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner()).clear();
}

/// HERDR 한국어 판: 앱이 쓰는 상태 파일(shared.json · view.json · 레이아웃 등)을 1시간에 한 번 `<앱 폴더>/data/backups/<파일 이름>/` 에 복사합니다.
/// 파일마다 최근 BACKUP_KEEP 벌만 둡니다. 실패해도 쓰기는 이미 끝나 있어 경고만 남깁니다.
pub fn backup_hourly(path: &Path) {
    let Some(name) = path.file_name().and_then(|n| n.to_str()).map(str::to_owned) else { return };
    {
        let mut last = BACKED_UP.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner());
        if last.get(path).is_some_and(|at| at.elapsed() < BACKUP_EVERY) {
            return;
        }
        last.insert(path.to_path_buf(), std::time::Instant::now());
    }
    let dir = backup_root().join(&name);
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let result = std::fs::create_dir_all(&dir).and_then(|()| std::fs::copy(path, dir.join(format!("{stamp}-{name}")))).map(|_| ());
    if let Err(error) = result {
        tracing::warn!("cannot back up {}: {error}", path.display());
        return;
    }
    // 이름이 시각으로 시작해 이름 순서가 곧 시간 순서입니다. 오래된 것부터 지웁니다.
    let mut copies: Vec<PathBuf> = std::fs::read_dir(&dir).into_iter().flatten().flatten().map(|e| e.path()).collect();
    copies.sort();
    for old in copies.iter().take(copies.len().saturating_sub(BACKUP_KEEP)) {
        let _ = std::fs::remove_file(old);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn atomic_write_preserves_symlink_chains_and_dangling_targets() {
        let root = std::env::temp_dir().join(format!(
            "herdr-persist-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let links = root.join("links");
        std::fs::create_dir_all(&links).unwrap();
        let target = root.join("settings.json");
        let intermediate = links.join("intermediate");
        let link = root.join("settings-link.json");
        symlink("../settings.json", &intermediate).unwrap();
        symlink(&intermediate, &link).unwrap();

        for body in ["created", "updated"] {
            write_atomic(&link, body).unwrap();
            assert_eq!(std::fs::read_to_string(&target).unwrap(), body);
            assert!(std::fs::symlink_metadata(&link).unwrap().is_symlink());
            assert!(std::fs::symlink_metadata(&intermediate).unwrap().is_symlink());
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    // HERDR 한국어 판: 백업은 파일마다 한 시간에 한 번이고, 최근 BACKUP_KEEP 벌만 남습니다.
    #[test]
    fn backups_are_hourly_and_keep_the_newest() {
        let home = std::env::temp_dir().join(format!("herdr-backup-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(&home).unwrap();
        let file = home.join("state.json");
        std::fs::write(&file, "1").unwrap();
        let dir = backup_root().join("state.json");
        let _ = std::fs::remove_dir_all(&dir);
        backup_hourly(&file);
        backup_hourly(&file);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "the second write within the hour adds none");
        for i in 0..8 {
            std::fs::write(dir.join(format!("{i}-state.json")), "old").unwrap();
        }
        // 다음 시간으로 넘긴 것처럼 기록을 비우고 다시 백업하면 오래된 것이 지워집니다.
        super::backup_clock_reset();
        backup_hourly(&file);
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), BACKUP_KEEP);
        std::fs::remove_dir_all(&dir).unwrap();
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn atomic_write_keeps_the_files_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("herdr-persist-mode-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let file = root.join("settings.json");
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        write_atomic(&file, "created").unwrap();
        let fresh = mode(&file);
        for kept in [0o600, 0o640, 0o644] {
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(kept)).unwrap();
            write_atomic(&file, "updated").unwrap();
            assert_eq!(mode(&file), kept, "{kept:o} after a rewrite");
            assert_eq!(std::fs::read_to_string(&file).unwrap(), "updated");
        }
        // Through a link, the target's permissions are the ones kept.
        let link = root.join("link.json");
        symlink(&file, &link).unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600)).unwrap();
        write_atomic(&link, "linked").unwrap();
        assert_eq!(mode(&file), 0o600);
        // A new file takes the process's default, as before.
        let new = root.join("new.json");
        write_atomic(&new, "new").unwrap();
        assert_eq!(mode(&new), fresh);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn atomic_write_rejects_symlink_cycles() {
        let link = std::env::temp_dir().join(format!("herdr-persist-cycle-{}", std::process::id()));
        symlink(&link, &link).unwrap();
        assert!(write_atomic(&link, "ignored").is_err());
        assert!(std::fs::symlink_metadata(&link).unwrap().is_symlink());
        std::fs::remove_file(link).unwrap();
    }
}

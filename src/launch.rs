//! HERDR 한국어 판: 에이전트 같은 프로그램을 띄울 때 쓰는 공용 부분입니다.
//! 앱(src/spawn.rs · src/mods/line_process.rs)과 대화 중계(src/chat_host.rs, 따로 묶는 herdr-chat-host.exe 포함)가 같이 씁니다.
//!
//! 윈도우만 하는 일이 있고, 다른 OS 는 이름을 그대로 씁니다.
//! - 확장자 없는 이름(claude · codex)은 PATH · PATHEXT 로 찾습니다. 표준 라이브러리의 Command::new 는 .exe 만 붙여 찾아, npm 이 깐 claude.cmd 를 못 찾습니다.
//! - PATH 는 이 프로세스의 것 뒤에 레지스트리의 사용자 · 시스템 PATH 를 붙여 찾습니다. 앱 · 코어가 뜬 뒤 설치한 프로그램도 찾습니다.
//! - npm 껍데기(.cmd)는 그 안의 실제 프로그램(exe, 또는 node + 스크립트)으로 바꿉니다. cmd 를 거치면 줄바꿈이 든 인자를 넘길 수 없습니다.
//! - 작업 개체(Job Object)는 띄운 프로그램과 그 하위 프로세스를 함께 끝냅니다.
#![allow(dead_code)]

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

/// 띄울 파일과 그 앞에 붙일 인자(node 로 돌릴 스크립트)입니다. `path` 는 찾을 때 쓸 PATH 값이고, 없으면 이 프로세스의 것(윈도우는 레지스트리 PATH 를 더함)입니다.
pub fn resolve(program: &str, path: Option<&OsStr>) -> (PathBuf, Vec<PathBuf>) {
    #[cfg(windows)]
    let found = {
        let path = path.map(OsStr::to_owned).unwrap_or_else(search_path);
        unshim(find(program, &path), &path)
    };
    #[cfg(not(windows))]
    let found = {
        let _ = path;
        (program.into(), Vec::new())
    };
    found
}

/// 배치 파일(.cmd · .bat)인지 봅니다. 표준 라이브러리는 cmd 로 감싸 띄우고, 줄바꿈이 든 인자는 거부합니다.
pub fn is_batch(program: &Path) -> bool {
    cfg!(windows) && program.extension().is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"))
}

/// 배치 파일에 넘길 인자입니다. 줄바꿈은 빈칸으로 바꿔서라도 띄웁니다(모르는 껍데기).
pub fn batch_arg(arg: &str) -> String {
    arg.replace("\r\n", " ").replace(['\r', '\n'], " ")
}

/// 윈도우: 띄운 프로그램에 줄 PATH 입니다(이 프로세스의 PATH 뒤에 레지스트리의 사용자 · 시스템 PATH 를 붙인 것).
/// 더할 것이 없거나 다른 OS 면 None 입니다(물려받은 PATH 를 그대로 씀).
pub fn child_path() -> Option<OsString> {
    #[cfg(windows)]
    let merged = Some(search_path()).filter(|merged| Some(merged) != std::env::var_os("PATH").as_ref());
    #[cfg(not(windows))]
    let merged = None;
    merged
}

#[cfg(windows)]
pub fn search_path() -> OsString {
    use std::sync::Mutex;
    use std::time::{Duration, Instant};
    // 레지스트리는 띄울 때마다 읽지 않고 10초 동안 기억합니다.
    static SEEN: Mutex<Option<(Instant, OsString)>> = Mutex::new(None);
    if let Ok(seen) = SEEN.lock()
        && let Some((at, path)) = seen.as_ref()
        && at.elapsed() < Duration::from_secs(10)
    {
        return path.clone();
    }
    let mut dirs: Vec<PathBuf> = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    for value in registry_paths() {
        for dir in std::env::split_paths(&value) {
            let same = |d: &PathBuf| d.as_os_str().to_string_lossy().trim_end_matches('\\').eq_ignore_ascii_case(dir.as_os_str().to_string_lossy().trim_end_matches('\\'));
            if !dir.as_os_str().is_empty() && !dirs.iter().any(same) {
                dirs.push(dir);
            }
        }
    }
    let merged = std::env::join_paths(dirs).unwrap_or_else(|_| std::env::var_os("PATH").unwrap_or_default());
    if let Ok(mut seen) = SEEN.lock() {
        *seen = Some((Instant::now(), merged.clone()));
    }
    merged
}

/// 레지스트리의 사용자 PATH 와 시스템 PATH 입니다(%변수% 는 펼친 값).
#[cfg(windows)]
fn registry_paths() -> Vec<OsString> {
    use windows_sys::Win32::System::Registry::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    [
        (HKEY_CURRENT_USER, "Environment"),
        (HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
    ]
    .into_iter()
    .filter_map(|(root, key)| registry_string(root, key, "Path"))
    .collect()
}

#[cfg(windows)]
fn registry_string(root: windows_sys::Win32::System::Registry::HKEY, key: &str, name: &str) -> Option<OsString> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::System::Registry::{RegGetValueW, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ};
    const ERROR_MORE_DATA: u32 = 234;
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let (key, name) = (wide(key), wide(name));
    let mut buf = vec![0u16; 2048];
    // %변수% 를 펼친 값은 저장된 값보다 길 수 있어, 모자라면 늘려서 다시 읽습니다.
    for _ in 0..4 {
        let mut size = (buf.len() * 2) as u32;
        // SAFETY: 끝이 0 인 UTF-16 키 · 값 이름과, size 바이트짜리 버퍼를 넘깁니다.
        let code = unsafe {
            RegGetValueW(root, key.as_ptr(), name.as_ptr(), RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut size)
        };
        match code {
            0 => {
                let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
                return Some(OsString::from_wide(&buf[..len]));
            }
            ERROR_MORE_DATA => buf.resize((size as usize).div_ceil(2).max(buf.len() * 2) + 1, 0),
            _ => return None,
        }
    }
    None
}

/// 확장자 · 폴더가 없는 이름을 path 의 폴더들에서 PATHEXT 순서로 찾습니다. 못 찾으면 이름 그대로입니다.
#[cfg(windows)]
fn find(program: &str, path: &OsStr) -> PathBuf {
    let given = Path::new(program);
    if given.extension().is_some() || given.components().count() > 1 {
        return given.into();
    }
    let exts = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into());
    for dir in std::env::split_paths(path) {
        for ext in exts.split(';').filter(|e| !e.is_empty()) {
            let file = dir.join(format!("{program}{}", ext.to_ascii_lowercase()));
            if file.is_file() {
                return file;
            }
        }
    }
    given.into()
}

/// npm 이 만든 `.cmd` 껍데기(claude.cmd 등)는 그 안의 실제 프로그램을 바로 띄웁니다.
#[cfg(windows)]
fn unshim(program: PathBuf, path: &OsStr) -> (PathBuf, Vec<PathBuf>) {
    if !program.extension().is_some_and(|e| e.eq_ignore_ascii_case("cmd")) {
        return (program, Vec::new());
    }
    let text = std::fs::read_to_string(&program).unwrap_or_default();
    let (Some(target), Some(dir)) = (shim_target(&text), program.parent()) else { return (program, Vec::new()) };
    let target = dir.join(target);
    if !target.is_file() {
        return (program, Vec::new());
    }
    if target.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe")) {
        return (target, Vec::new());
    }
    // npm 껍데기와 같이, 옆에 node.exe 가 있으면 그것을, 없으면 PATH 의 node 를 씁니다.
    let node = dir.join("node.exe");
    let node = if node.is_file() { node } else { find("node", path) };
    (node, vec![target])
}

/// npm 껍데기의 `"%dp0%\…" %*` 줄에서 실행하는 파일(껍데기 폴더 기준)을 꺼냅니다. exe 와 node 스크립트만 봅니다.
#[cfg(windows)]
pub fn shim_target(text: &str) -> Option<&str> {
    let line = text.lines().rev().find(|line| line.trim_end().ends_with("%*"))?;
    // npm 은 %dp0%, pnpm 은 %~dp0 로 씁니다.
    let target = line.split('"').rev().find_map(|part| part.strip_prefix("%dp0%\\").or_else(|| part.strip_prefix("%~dp0\\")))?;
    let lower = target.to_ascii_lowercase();
    [".exe", ".js", ".mjs", ".cjs"].iter().any(|ext| lower.ends_with(ext)).then_some(target)
}

/// 윈도우의 작업 개체입니다. 핸들을 닫으면(이 값을 버리거나 프로세스가 끝나면) 안에 남은 프로세스가 모두 끝납니다.
#[cfg(windows)]
pub struct Job(windows_sys::Win32::Foundation::HANDLE);

// SAFETY: 작업 개체 핸들은 어느 스레드에서 써도 됩니다.
#[cfg(windows)]
unsafe impl Send for Job {}
#[cfg(windows)]
unsafe impl Sync for Job {}

/// `CREATE_SUSPENDED`: 첫 스레드를 멈춘 채로 띄웁니다. 작업 개체에 넣은 뒤 `Job::adopt` 가 깨웁니다.
#[cfg(windows)]
pub const CREATE_SUSPENDED: u32 = 0x0000_0004;

#[cfg(windows)]
impl Job {
    /// 핸들이 닫히면 남은 프로세스를 끝내는 작업 개체를 만듭니다.
    pub fn new() -> Result<Self, String> {
        use windows_sys::Win32::System::JobObjects::*;
        // SAFETY: 이름 없는 새 작업 개체를 만들고, 그 한도 정보를 씁니다.
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return Err(format!("CreateJobObjectW: {}", std::io::Error::last_os_error()));
            }
            let job = Self(job);
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, (&raw const info).cast(), std::mem::size_of_val(&info) as u32) == 0 {
                return Err(format!("SetInformationJobObject: {}", std::io::Error::last_os_error()));
            }
            Ok(job)
        }
    }

    /// `CREATE_SUSPENDED` 로 띄운 프로그램을 작업 개체에 넣고 깨웁니다. 하위 프로세스는 만들어질 때부터 작업 개체 안입니다.
    /// 넣기에 실패해도 깨우고(멈춘 채 두지 않음) 그 까닭을 Ok(Some) 으로 돌려줍니다. 깨우지 못하면 프로그램을 끝내고 오류입니다.
    pub fn adopt(&self, child: &mut std::process::Child) -> Result<Option<String>, String> {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::JobObjects::AssignProcessToJobObject;
        // SAFETY: 이 프로세스가 띄운 자식의 핸들입니다.
        let assigned = unsafe { AssignProcessToJobObject(self.0, child.as_raw_handle() as _) } != 0;
        let why = (!assigned).then(|| format!("AssignProcessToJobObject: {}", std::io::Error::last_os_error()));
        if !resume(child.id()) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("could not resume process {}", child.id()));
        }
        Ok(why)
    }

    /// 안의 프로세스를 모두 끝냅니다.
    pub fn terminate(&self) {
        // SAFETY: 이 값이 가진 작업 개체 핸들입니다.
        unsafe { windows_sys::Win32::System::JobObjects::TerminateJobObject(self.0, 1) };
    }
}

#[cfg(windows)]
impl Drop for Job {
    fn drop(&mut self) {
        // SAFETY: 이 값이 가진 핸들을 한 번만 닫습니다.
        unsafe { windows_sys::Win32::Foundation::CloseHandle(self.0) };
    }
}

/// 멈춘 채 띄운 프로세스의 첫 스레드를 깨웁니다(막 만든 프로세스의 스레드는 하나뿐입니다).
#[cfg(windows)]
fn resume(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32};
    use windows_sys::Win32::System::Threading::{OpenThread, ResumeThread, THREAD_SUSPEND_RESUME};
    // SAFETY: 스레드 목록을 찍어 pid 의 스레드를 찾아 깨우고, 연 핸들을 닫습니다.
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
        if snap == INVALID_HANDLE_VALUE {
            return false;
        }
        let mut entry: THREADENTRY32 = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<THREADENTRY32>() as u32;
        let mut woke = false;
        let mut more = Thread32First(snap, &mut entry) != 0;
        while more {
            if entry.th32OwnerProcessID == pid {
                let thread = OpenThread(THREAD_SUSPEND_RESUME, 0, entry.th32ThreadID);
                if !thread.is_null() {
                    woke |= ResumeThread(thread) != u32::MAX;
                    CloseHandle(thread);
                }
            }
            more = Thread32Next(snap, &mut entry) != 0;
        }
        CloseHandle(snap);
        woke
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn npm_shims_name_their_real_program() {
        let exe = "@ECHO off\r\nCALL :find_dp0\r\n\"%dp0%\\node_modules\\a\\bin\\claude.exe\"   %*\r\n";
        assert_eq!(shim_target(exe), Some("node_modules\\a\\bin\\claude.exe"));
        let js = "endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\"  \"%dp0%\\node_modules\\c\\codex.js\" %*\r\n";
        assert_eq!(shim_target(js), Some("node_modules\\c\\codex.js"));
        assert_eq!(shim_target("  node  \"%~dp0\\..\\c\\cli.js\" %*\r\n"), Some("..\\c\\cli.js"));
        assert_eq!(shim_target("@echo off\r\nfoo %*\r\n"), None);
    }

    /// 확장자 없는 이름이 주어진 PATH 의 npm 껍데기(.cmd)를 찾아, 그 안의 exe 로 바뀝니다. node 스크립트면 옆의 node.exe 앞에 붙습니다.
    #[test]
    fn a_bare_name_finds_an_npm_shim_and_its_program() {
        let dir = std::env::temp_dir().join(format!("herdr-resolve-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        std::fs::write(dir.join("fakeagent.cmd"), "@echo off\r\n\"%dp0%\\node_modules\\real.exe\"   %*\r\n").unwrap();
        std::fs::write(dir.join("node_modules\\real.exe"), "").unwrap();
        std::fs::write(dir.join("fakejs.cmd"), "@echo off\r\n\"%_prog%\"  \"%dp0%\\node_modules\\cli.js\" %*\r\n").unwrap();
        std::fs::write(dir.join("node_modules\\cli.js"), "").unwrap();
        std::fs::write(dir.join("node.exe"), "").unwrap();
        let path = dir.clone().into_os_string();
        let (exe, before) = resolve("fakeagent", Some(&path));
        let (node, script) = resolve("fakejs", Some(&path));
        let missing = resolve("herdr-no-such-program", Some(&path)).0;
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!((exe, before), (dir.join("node_modules\\real.exe"), vec![]));
        assert_eq!((node, script), (dir.join("node.exe"), vec![dir.join("node_modules\\cli.js")]));
        assert_eq!(missing, PathBuf::from("herdr-no-such-program"));
    }

    /// 레지스트리의 시스템 PATH(System32 가 들어 있음)를 읽어 찾는 PATH 에 붙입니다.
    #[test]
    fn the_search_path_includes_the_registry_path() {
        let system = registry_paths().into_iter().flat_map(|v| std::env::split_paths(&v).collect::<Vec<_>>()).collect::<Vec<_>>();
        assert!(system.iter().any(|d| d.to_string_lossy().to_ascii_lowercase().ends_with("system32")), "{system:?}");
        let merged: Vec<_> = std::env::split_paths(&search_path()).collect();
        assert!(system.iter().all(|d| d.as_os_str().is_empty() || merged.iter().any(|m| m.to_string_lossy().trim_end_matches('\\').eq_ignore_ascii_case(d.to_string_lossy().trim_end_matches('\\')))));
    }

    /// 멈춘 채 띄운 프로그램을 작업 개체에 넣고 깨우면 돌고, 작업 개체를 끝내면 그 하위 프로세스까지 끝납니다.
    #[test]
    fn a_job_ends_the_program_and_its_children() {
        use std::os::windows::process::CommandExt;
        let job = Job::new().unwrap();
        // cmd 가 하위 프로세스(ping)를 띄우고 기다립니다.
        let mut child = std::process::Command::new("cmd")
            .args(["/c", "ping -n 30 127.0.0.1 > nul"])
            .creation_flags(CREATE_SUSPENDED)
            .spawn()
            .unwrap();
        assert_eq!(job.adopt(&mut child), Ok(None));
        std::thread::sleep(std::time::Duration::from_millis(500));
        assert!(child.try_wait().unwrap().is_none(), "the program should be running");
        job.terminate();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while child.try_wait().unwrap().is_none() && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        assert!(child.try_wait().unwrap().is_some(), "the program should have ended");
    }
}

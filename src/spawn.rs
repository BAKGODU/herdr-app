//! Starting programs. The app has no console on Windows, so each console
//! program it starts (git, hc, curl) would open a window of its own.

use std::ffi::OsStr;
use std::process::Command;

pub fn command(program: impl AsRef<OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
        // HERDR 한국어 판: 탐색기로 연 앱에는 윈도우가 호환성 변수(DetectorsAppHealth 등)를 붙입니다. 이 변수를 물려받은 Edge 는
        // 자기를 다시 띄우고 먼저 끝나, 창 없이 문서를 그리는 미리보기(file-editor)가 빈 출력을 받습니다.
        cmd.env_remove("__COMPAT_LAYER");
    }
    cmd
}

/// HERDR 한국어 판: 프로그램 이름을 띄울 파일과 그 앞에 붙일 인자로 바꿉니다. 다른 OS 는 이름 그대로입니다.
/// 윈도우에서 `sh` 가 PATH 에 없으면 Git for Windows 의 것을 씁니다(Git 은 기본 설치에서 git.exe 가 있는 cmd 폴더만 PATH 에 넣습니다).
/// 그 밖의 이름은 PATH · PATHEXT · 레지스트리 PATH 로 찾고, npm 껍데기(claude.cmd 등)는 그 안의 프로그램으로 바꿉니다(src/launch.rs).
/// 부르는 쪽이 env 로 PATH 를 주면 그 PATH 로 찾습니다(npm 스크립트의 node 도 같은 PATH 에서).
pub fn resolve_env(name: &str, env: &[(String, String)]) -> (std::path::PathBuf, Vec<std::path::PathBuf>) {
    let path = given_path(env);
    #[cfg(windows)]
    if name == "sh"
        && let Some(sh) = windows_sh(&path.clone().unwrap_or_else(crate::chat_host::launch::search_path))
    {
        return (sh, Vec::new());
    }
    crate::chat_host::launch::resolve(name, path.as_deref())
}

/// env 에 든 PATH 입니다(윈도우는 이름의 대소문자를 가리지 않음).
fn given_path(env: &[(String, String)]) -> Option<std::ffi::OsString> {
    env.iter()
        .find(|(name, _)| if cfg!(windows) { name.eq_ignore_ascii_case("PATH") } else { name == "PATH" })
        .map(|(_, value)| value.into())
}

/// 윈도우: 부르는 쪽이 PATH 를 주지 않았으면, 찾을 때 쓴 PATH(레지스트리 PATH 를 더한 것)를 프로그램에게도 줍니다.
pub fn child_path(env: &[(String, String)]) -> Option<std::ffi::OsString> {
    if given_path(env).is_some() { None } else { crate::chat_host::launch::child_path() }
}

/// HERDR 한국어 판: 계속 떠 있으며 한 줄씩 주고받는 프로그램(startProcess · 대화 탭의 바로 띄우기)의 명령입니다.
/// resolve 로 찾고, 배치 파일(모르는 껍데기)이면 줄바꿈이 든 인자를 빈칸으로 바꿔서라도 띄웁니다.
/// 윈도우는 찾을 때 쓴 PATH(레지스트리 PATH 를 더한 것)를 프로그램에게도 줍니다.
pub fn line_command(name: &str, args: &[String], env: &[(String, String)]) -> Command {
    let (program, before) = resolve_env(name, env);
    let batch = crate::chat_host::launch::is_batch(&program);
    let mut cmd = detached_command(&program);
    cmd.args(before);
    for arg in args {
        if batch { cmd.arg(crate::chat_host::launch::batch_arg(arg)) } else { cmd.arg(arg) };
    }
    if let Some(path) = child_path(env) {
        cmd.env("PATH", path);
    }
    cmd.envs(env.iter().map(|(k, v)| (k.as_str(), v.as_str())));
    cmd
}

#[cfg(windows)]
fn windows_sh(path: &OsStr) -> Option<std::path::PathBuf> {
    use std::path::PathBuf;
    let dirs: Vec<_> = std::env::split_paths(path).collect();
    // git.exe 는 <Git>\\cmd 나 <Git>\\mingw64\\bin 에 있고, scoop 은 shims 에 껍데기만 둡니다.
    let beside_git = dirs.iter().filter(|dir| dir.join("git.exe").is_file()).flat_map(|dir| {
        let up = dir.ancestors().skip(1).take(2).map(|root| root.join("bin").join("sh.exe"));
        up.chain(dir.parent().map(|scoop| scoop.join(r"apps\git\current\bin\sh.exe")))
    });
    // PATH 에 git 이 없어도 기본 설치 위치(모두 · 나만)는 봅니다.
    let installed = [("ProgramFiles", r"Git\bin\sh.exe"), ("LOCALAPPDATA", r"Programs\Git\bin\sh.exe")]
        .into_iter()
        .filter_map(|(var, rest)| Some(PathBuf::from(std::env::var_os(var)?).join(rest)));
    let on_path = dirs.iter().map(|dir| dir.join("sh.exe"));
    beside_git.chain(installed).chain(on_path).find(|file| file.is_file())
}

/// HERDR 한국어 판: 윈도우의 `sh`(msys)는 따옴표 없는 인자를 줄바꿈에서 끊고 `*` · `{}` · `~` 를 펼칩니다.
/// 표준 라이브러리는 빈칸이 있을 때만 따옴표를 붙이므로, sh 에게는 모든 인자를 따옴표로 감싸 넘깁니다.
pub fn args(cmd: &mut Command, name: &str, args: &[String]) {
    #[cfg(windows)]
    if name == "sh" {
        use std::os::windows::process::CommandExt;
        for arg in args {
            cmd.raw_arg(quoted(arg));
        }
        return;
    }
    let _ = name;
    cmd.args(args);
}

/// msys 가 읽는 따옴표 인자입니다. 따옴표 안에서 `\\` 는 `\` 하나, `\"` 는 `"` 입니다.
/// (MSVC 규칙처럼 따옴표 앞만 두 배로 하면 `\\` 가 하나로 줄어 JSON 이 깨집니다.)
#[cfg(windows)]
fn quoted(arg: &str) -> String {
    format!("\"{}\"", arg.replace('\\', r"\\").replace('"', "\\\""))
}

/// Shells can open /dev/tty even with stdin redirected. Keep captured
/// commands from stopping the app's process group when it is a background job.
/// Without a terminal there is nothing to keep them from, and a `setsid` hook
/// would only make std fork the whole app instead of using posix_spawn; a group
/// of its own still lets a caller stop the command and its children together.
pub fn detached_command(program: impl AsRef<OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut cmd = command(program);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        if !has_terminal() {
            cmd.process_group(0);
            return cmd;
        }
        // SAFETY: setsid is async-signal-safe and runs only in the new child.
        unsafe {
            cmd.pre_exec(|| {
                if libc::setsid() == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    cmd
}

#[cfg(all(test, windows))]
mod sh_tests {
    // mods 의 exec("sh", …) 가 받는 길 그대로: 따옴표 · 역슬래시 · 줄바꿈 · 글롭 · 한글 인자가 바뀌지 않아야 합니다.
    #[test]
    fn git_sh_gets_arguments_unchanged() {
        // Git for Windows 가 없는 PC(빌드 VM 등)에서는 볼 것이 없어 건너뜁니다.
        if super::resolve_env("sh", &[]).0 == std::path::Path::new("sh") {
            eprintln!("skip: Git for Windows sh is not installed");
            return;
        }
        for arg in [r#"{"a":"b \"c\""}"#, r"C:\Users\x y\", "a\nb", "*.md", "{a,b}", "~", "$HOME", "한글 '따옴표'", "@file", "", "a\r\nb", r#"{"p":"C:\\x","n":"\\n"}"#] {
            let args = ["-c", r#"printf %s "$1""#, "sh", arg].map(String::from);
            let (code, out, err) = crate::mods::run_blocking("sh", &args, None, std::time::Duration::from_secs(20)).unwrap();
            assert_eq!((code, out.as_str()), (0, arg), "{err}");
        }
    }
}

/// Whether the app has a controlling terminal. Opening it never stops a
/// background job; only reading or writing it can.
#[cfg(unix)]
fn has_terminal() -> bool {
    use std::os::unix::fs::OpenOptionsExt;
    std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOCTTY | libc::O_NONBLOCK)
        .open("/dev/tty")
        .is_ok()
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use std::process::Stdio;
    use std::sync::atomic::{AtomicU32, Ordering};

    static FORKS: AtomicU32 = AtomicU32::new(0);

    extern "C" fn count_fork() {
        FORKS.fetch_add(1, Ordering::SeqCst);
    }

    /// With no terminal for a command to open, it starts without forking the
    /// app (fork runs pthread_atfork handlers, posix_spawn doesn't), stays in the
    /// app's session, and leads a process group of its own.
    #[test]
    fn without_a_terminal_commands_start_without_forking_the_app() {
        const CHILD: &str = "HERDR_TEST_NO_TERMINAL";
        if std::env::var_os(CHILD).is_some() {
            // SAFETY: registers a handler that only bumps an atomic.
            unsafe { libc::pthread_atfork(Some(count_fork), None, None) };
            let mut child = super::detached_command("sleep").arg("10").stdin(Stdio::null()).spawn().unwrap();
            let forks = FORKS.load(Ordering::SeqCst);
            let pid = child.id() as libc::pid_t;
            // SAFETY: getsid and getpgid only read ids of this process and its child.
            let (app, session, group) = unsafe { (libc::getsid(0), libc::getsid(pid), libc::getpgid(pid)) };
            let _ = child.kill();
            let _ = child.wait();
            assert_eq!(forks, 0, "the command forked the app");
            assert_eq!(session, app, "the command left the app's session");
            assert_eq!(group, pid, "the command shares a process group");
            return;
        }

        // util-linux `setsid` runs the test in a new session with no controlling terminal.
        if std::process::Command::new("setsid").arg("--version").output().is_err() {
            eprintln!("skipped: util-linux setsid is not installed");
            return;
        }
        let output = std::process::Command::new("setsid")
            .args(["-w", "--"])
            .arg(std::env::current_exe().unwrap())
            .args(["--exact", "spawn::tests::without_a_terminal_commands_start_without_forking_the_app"])
            .env(CHILD, "1")
            .stdin(Stdio::null())
            .output()
            .unwrap();
        assert!(output.status.success(), "{}\n{}{}", output.status, String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
    }
}

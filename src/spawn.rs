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
    }
    cmd
}

/// HERDR 한국어 판: 윈도우에서 `sh` 가 PATH 에 없으면 Git for Windows 의 것을 씁니다
/// (Git 은 기본 설치에서 git.exe 가 있는 cmd 폴더만 PATH 에 넣습니다). 다른 이름과 다른 OS 는 그대로입니다.
pub fn program(name: &str) -> std::path::PathBuf {
    #[cfg(windows)]
    if name == "sh"
        && let Some(sh) = std::env::var_os("PATH").and_then(|path| windows_sh(&path))
    {
        return sh;
    }
    name.into()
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
pub fn detached_command(program: impl AsRef<OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut cmd = command(program);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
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
        for arg in [r#"{"a":"b \"c\""}"#, r"C:\Users\x y\", "a\nb", "*.md", "{a,b}", "~", "$HOME", "한글 '따옴표'", "@file", "", "a\r\nb", r#"{"p":"C:\\x","n":"\\n"}"#] {
            let args = ["-c", r#"printf %s "$1""#, "sh", arg].map(String::from);
            let (code, out, err) = crate::mods::run_blocking("sh", &args, None, std::time::Duration::from_secs(20)).unwrap();
            assert_eq!((code, out.as_str()), (0, arg), "{err}");
        }
    }
}

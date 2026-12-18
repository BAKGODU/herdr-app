//! HERDR 한국어 판: mod 가 계속 떠 있는 프로그램과 한 줄씩 주고받는 API(`startProcess` 등).
//!
//! 대화 탭(defaults/mods/chat)이 `claude -p --input-format stream-json` · `codex app-server` 와
//! 한 줄에 JSON 하나씩 주고받는 데 씁니다. 프로토콜은 mod 가 다루고, 여기서는 줄만 나릅니다.
//! 이 컴퓨터에서만 띄웁니다(원격 머신 · WSL 은 없음).
//!
//! 프로그램은 새 세션 그룹으로 띄웁니다. `stopProcess` 를 부르거나 mod 가 사라지면(모듈이 버려지면)
//! 입력을 닫고, 2초 안에 끝나지 않으면 그룹째(프로그램이 띄운 하위 프로세스까지) 끝냅니다.
//! 앱이 끝날 때는 기다리지 않고 `end_all` 이 남은 그룹에 SIGTERM 을 보냅니다.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, Stdio};
use std::rc::Rc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use herdr_shell::{HostError, HostModule, HostValue};

/// stderr 는 끝의 이만큼만 둡니다(오류 표시용).
const STDERR_KEEP: usize = 16 * 1024;
/// 입력을 닫은 뒤 스스로 끝나기를 기다리는 시간.
const GRACE: Duration = Duration::from_secs(2);

/// 아직 거두지 않은 프로그램의 pid(= 그룹 번호). 거두기 전에는 pid 가 다시 쓰이지 않습니다.
static LIVE: Mutex<Vec<u32>> = Mutex::new(Vec::new());

/// 앱이 끝날 때 부릅니다. 정리 스레드는 앱과 함께 사라지므로, 남은 그룹에 바로 SIGTERM 을 보냅니다.
pub(crate) fn end_all() {
    #[cfg(unix)]
    for pid in LIVE.lock().map(|live| live.clone()).unwrap_or_default() {
        // SAFETY: 아직 거두지 않은 자식이 이끄는 그룹에만 보냅니다.
        unsafe { libc::kill(-(pid as libc::pid_t), libc::SIGTERM) };
    }
}

// HERDR 한국어 판: 대화 중계 소켓입니다. 윈도우는 uds_windows(src/control.rs 와 같음)를 씁니다.
#[cfg(unix)]
type Socket = std::os::unix::net::UnixStream;
#[cfg(windows)]
type Socket = uds_windows::UnixStream;

/// 띄운 프로그램 하나: 쓰기 · 읽기 · stderr 를 각각 스레드가 맡습니다.
pub(crate) struct LineProcess {
    child: Option<Child>,
    /// 버리면 쓰기 스레드가 끝나며 stdin 을 닫습니다(프로그램에 입력 끝을 알림).
    input: Option<std::sync::mpsc::Sender<String>>,
    lines: async_channel::Receiver<String>,
    stderr: Arc<Mutex<String>>,
    /// `connectProcess` 로 붙은 소켓. 버리면 양쪽을 닫습니다.
    socket: Option<Socket>,
}

impl LineProcess {
    pub(crate) fn start(command: &str, args: &[String], cwd: Option<String>) -> Result<Self, String> {
        Self::start_env(command, args, cwd, &[])
    }

    /// HERDR 한국어 판: start 에 환경 변수를 더합니다(startProcess 의 env 옵션).
    pub(crate) fn start_env(command: &str, args: &[String], cwd: Option<String>, env: &[(String, String)]) -> Result<Self, String> {
        let mut cmd = crate::spawn::detached_command(command);
        cmd.envs(env.iter().map(|(k, v)| (k.as_str(), v.as_str())));
        cmd.args(args)
            .current_dir(cwd.map(PathBuf::from).unwrap_or_else(super::home))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = cmd.spawn().map_err(|e| format!("cannot run {command}: {e}"))?;
        if let Ok(mut live) = LIVE.lock() {
            live.push(child.id());
        }
        let (Some(stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
            let _ = child.kill();
            return Err(format!("{command}: no pipes"));
        };

        let input = writer(stdin);
        let lines = reader(stdout);

        let kept = Arc::new(Mutex::new(String::new()));
        let keep = kept.clone();
        std::thread::spawn(move || {
            let mut stderr = stderr;
            let mut chunk = [0u8; 4096];
            while let Ok(n) = stderr.read(&mut chunk) {
                if n == 0 {
                    break;
                }
                let Ok(mut text) = keep.lock() else { break };
                text.push_str(&String::from_utf8_lossy(&chunk[..n]));
                if text.len() > STDERR_KEEP {
                    let mut cut = text.len() - STDERR_KEEP;
                    while !text.is_char_boundary(cut) {
                        cut += 1;
                    }
                    text.drain(..cut);
                }
            }
        });

        Ok(Self { child: Some(child), input: Some(input), lines, stderr: kept, socket: None })
    }

    /// 유닉스 소켓(윈도우는 uds_windows 의 유닉스 소켓)에 붙어 같은 방식(한 줄씩)으로 주고받습니다. 대화 중계(src/chat_host.rs)에 붙을 때 씁니다.
    pub(crate) fn connect(path: &str) -> Result<Self, String> {
        let stream = Socket::connect(path).map_err(|e| format!("cannot connect to {path}: {e}"))?;
        let (Ok(reading), Ok(writing)) = (stream.try_clone(), stream.try_clone()) else {
            return Err(format!("{path}: cannot share the socket"));
        };
        Ok(Self { child: None, input: Some(writer(writing)), lines: reader(reading), stderr: Arc::default(), socket: Some(stream) })
    }

    /// 한 줄을 씁니다(줄 끝이 없으면 붙임). 이미 끝났으면 false 입니다.
    pub(crate) fn send(&self, line: &str) -> bool {
        let mut line = line.to_owned();
        if !line.ends_with('\n') {
            line.push('\n');
        }
        self.input.as_ref().is_some_and(|input| input.send(line).is_ok())
    }

    pub(crate) fn lines(&self) -> async_channel::Receiver<String> {
        self.lines.clone()
    }

    pub(crate) fn errors(&self) -> String {
        self.stderr.lock().map(|text| text.clone()).unwrap_or_default()
    }
}

/// 받은 줄을 쓰는 스레드. 보내는 쪽을 버리면 끝나며 입력을 닫습니다.
fn writer(mut sink: impl Write + Send + 'static) -> std::sync::mpsc::Sender<String> {
    let (input, to_write) = std::sync::mpsc::channel::<String>();
    std::thread::spawn(move || {
        for line in to_write {
            if sink.write_all(line.as_bytes()).and_then(|()| sink.flush()).is_err() {
                break;
            }
        }
    });
    input
}

/// 한 줄씩 넘깁니다. 줄 끝(\n, \r\n)은 떼고, UTF-8 이 아닌 바이트는 바꿔 넣습니다.
fn reader(source: impl Read + Send + 'static) -> async_channel::Receiver<String> {
    let (sender, lines) = async_channel::unbounded::<String>();
    std::thread::spawn(move || {
        let mut reader = BufReader::new(source);
        let mut buf = Vec::new();
        loop {
            buf.clear();
            match reader.read_until(b'\n', &mut buf) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    while buf.last().is_some_and(|b| *b == b'\n' || *b == b'\r') {
                        buf.pop();
                    }
                    if sender.send_blocking(String::from_utf8_lossy(&buf).into_owned()).is_err() {
                        break;
                    }
                }
            }
        }
    });
    lines
}

impl Drop for LineProcess {
    fn drop(&mut self) {
        self.input = None;
        if let Some(socket) = self.socket.take() {
            let _ = socket.shutdown(std::net::Shutdown::Both);
        }
        if let Some(child) = self.child.take() {
            std::thread::spawn(move || stop(child));
        }
    }
}

/// 입력을 닫은 프로그램이 스스로 끝나기를 기다렸다가, 남아 있으면 세션 그룹째 끝냅니다.
fn stop(child: Child) {
    let pid = child.id();
    end(child);
    if let Ok(mut live) = LIVE.lock() {
        live.retain(|p| *p != pid);
    }
}

fn end(mut child: Child) {
    let deadline = Instant::now() + GRACE;
    while Instant::now() < deadline {
        if let Ok(Some(_)) = child.try_wait() {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    #[cfg(unix)]
    {
        // detached_command 가 setsid 로 띄웠으므로 그룹 번호가 곧 프로그램의 pid 입니다.
        let group = -(child.id() as libc::pid_t);
        // SAFETY: 아직 거두지 않은 자식의 그룹에 신호를 보냅니다.
        unsafe { libc::kill(group, libc::SIGTERM) };
        let deadline = Instant::now() + Duration::from_secs(1);
        while Instant::now() < deadline {
            if let Ok(Some(_)) = child.try_wait() {
                unsafe { libc::kill(group, libc::SIGKILL) };
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        unsafe { libc::kill(group, libc::SIGKILL) };
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// mod 하나가 띄운 프로그램들. 모듈과 함께 버려지며, 버려질 때 모두 끝냅니다.
#[derive(Default)]
struct Running {
    next: Cell<u32>,
    by_id: RefCell<HashMap<u32, LineProcess>>,
}

fn id(a: &herdr_shell::HostArguments) -> Result<u32, HostError> {
    u32::try_from(a.integer(0)?).map_err(|_| HostError::new("not a process id"))
}

/// `herdr` 모듈에 `startProcess` · `connectProcess` · `appExecutable` · `writeProcess` · `readProcess` · `processErrors` · `stopProcess` 를 붙입니다.
pub(crate) fn functions(module: HostModule) -> HostModule {
    let running = Rc::new(Running::default());
    let (start, connect, write, read, errors, stop) = (running.clone(), running.clone(), running.clone(), running.clone(), running.clone(), running);
    module
        .function("startProcess", move |a| {
            let command = a.string(0)?.to_owned();
            if super::checking() {
                return Err(HostError::new(format!("check: startProcess `{command}` does not run during a check")));
            }
            let process = LineProcess::start_env(&command, &super::strings(a.get(1)), super::opt_str(a.get(2), "cwd"), &super::opt_env(a.get(2))?)
                .map_err(HostError::new)?;
            let id = start.next.get() + 1;
            start.next.set(id);
            start.by_id.borrow_mut().insert(id, process);
            Ok(HostValue::Number(f64::from(id)))
        })
        .function("connectProcess", move |a| {
            let path = a.string(0)?.to_owned();
            if super::checking() {
                return Err(HostError::new(format!("check: connectProcess `{path}` does not connect during a check")));
            }
            let process = LineProcess::connect(&path).map_err(HostError::new)?;
            let id = connect.next.get() + 1;
            connect.next.set(id);
            connect.by_id.borrow_mut().insert(id, process);
            Ok(HostValue::Number(f64::from(id)))
        })
        .function("appExecutable", |_| {
            Ok(HostValue::Str(std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()))
        })
        .function("writeProcess", move |a| {
            let id = id(a)?;
            let line = a.string(1)?;
            Ok(HostValue::Bool(write.by_id.borrow().get(&id).is_some_and(|p| p.send(line))))
        })
        .async_function("readProcess", move |a| {
            let lines = read.by_id.borrow().get(&id(a)?).map(LineProcess::lines);
            Ok(async move {
                Ok(match lines {
                    Some(lines) => lines.recv().await.map(HostValue::Str).unwrap_or(HostValue::Null),
                    None => HostValue::Null,
                })
            })
        })
        .function("processErrors", move |a| {
            Ok(HostValue::Str(errors.by_id.borrow().get(&id(a)?).map(LineProcess::errors).unwrap_or_default()))
        })
        .function("stopProcess", move |a| {
            stop.by_id.borrow_mut().remove(&id(a)?);
            Ok(HostValue::Null)
        })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn python(script: &str) -> LineProcess {
        LineProcess::start("python3", &["-u".into(), "-c".into(), script.into()], None).unwrap()
    }

    #[test]
    fn lines_go_both_ways_and_stderr_is_kept() {
        let process = python(
            "import sys\nfor line in sys.stdin:\n    print('got ' + line.strip())\n    print('warn', file=sys.stderr, flush=True)\nprint('bye')\n",
        );
        assert!(process.send("{\"a\": 1}"));
        assert!(process.send("두 번째\n"));
        let lines = process.lines();
        assert_eq!(lines.recv_blocking().unwrap(), "got {\"a\": 1}");
        assert_eq!(lines.recv_blocking().unwrap(), "got 두 번째");
        drop(process);
        // 입력이 닫히면 프로그램이 스스로 끝나며 마지막 줄을 냅니다.
        assert_eq!(lines.recv_blocking().unwrap(), "bye");
        assert!(lines.recv_blocking().is_err());
    }

    #[test]
    fn a_socket_carries_lines_both_ways() {
        let dir = std::env::temp_dir().join(format!("hlp-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("s.sock");
        let listener = std::os::unix::net::UnixListener::bind(&path).unwrap();
        let server = std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            let mut out = stream.try_clone().unwrap();
            let line = BufReader::new(stream).lines().next().unwrap().unwrap();
            out.write_all(format!("got {line}\n").as_bytes()).unwrap();
        });
        let process = LineProcess::connect(path.to_str().unwrap()).unwrap();
        assert!(process.send("안녕"));
        assert_eq!(process.lines().recv_blocking().unwrap(), "got 안녕");
        server.join().unwrap();
        drop(process);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn errors_keep_the_end_of_stderr() {
        let process = python("import sys\nsys.stderr.write('x' * 40000 + 'END')\nsys.stderr.flush()\nprint('done')\n");
        assert_eq!(process.lines().recv_blocking().unwrap(), "done");
        let deadline = Instant::now() + Duration::from_secs(5);
        while !process.errors().ends_with("END") && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
        }
        let errors = process.errors();
        assert!(errors.ends_with("END"), "{}", &errors[errors.len().saturating_sub(20)..]);
        assert!(errors.len() <= STDERR_KEEP);
    }

    #[test]
    fn a_process_that_ignores_its_input_is_ended_with_its_children() {
        // 입력이 닫혀도 끝나지 않고, 자식(sleep)까지 띄운 프로그램.
        let process = python("import subprocess, time\nchild = subprocess.Popen(['sleep', '60'])\nprint(child.pid)\ntime.sleep(60)\n");
        let lines = process.lines();
        let grandchild: i32 = lines.recv_blocking().unwrap().parse().unwrap();
        drop(process);
        let deadline = Instant::now() + GRACE + Duration::from_secs(5);
        // 거둔 뒤에는 그 pid 에 신호를 보낼 수 없습니다(ESRCH). sleep 은 init 이 거둡니다.
        while unsafe { libc::kill(grandchild, 0) } == 0 && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(100));
        }
        assert_ne!(unsafe { libc::kill(grandchild, 0) }, 0, "the child process {grandchild} is still running");
        assert!(lines.recv_blocking().is_err());
    }

    #[test]
    fn a_missing_program_is_an_error() {
        let error = LineProcess::start("herdr-no-such-program", &[], None).err().unwrap();
        assert!(error.contains("cannot run herdr-no-such-program"), "{error}");
    }
}

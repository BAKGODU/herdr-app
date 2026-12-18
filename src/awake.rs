//! HERDR 한국어 판: 윈도우의 잠자기 막기(mod 의 keepAwake)입니다.
//!
//! SetThreadExecutionState 는 부른 스레드에 붙는 값이라, 전용 스레드 하나가 켜고 끄기를 받아 그 스레드에서 부릅니다.
//! ES_CONTINUOUS | ES_SYSTEM_REQUIRED 는 시스템 잠자기만 막고 화면 끄기는 막지 않습니다(맥의 caffeinate -i 와 같음).
//! 앱이 끝나면 스레드도 끝나 막기가 풀립니다. 맥은 사이드바(mods/sheet-side)가 caffeinate 를 띄웁니다.

/// 켜거나 끕니다. 이 운영체제에서 지원하면 true 입니다.
#[cfg(windows)]
pub fn set(on: bool) -> bool {
    use std::sync::Mutex;
    use std::sync::mpsc::{Sender, channel};
    use windows_sys::Win32::System::Power::{ES_CONTINUOUS, ES_SYSTEM_REQUIRED, SetThreadExecutionState};
    static TX: Mutex<Option<Sender<bool>>> = Mutex::new(None);
    let mut slot = TX.lock().unwrap_or_else(|e| e.into_inner());
    let tx = slot.get_or_insert_with(|| {
        let (tx, rx) = channel::<bool>();
        std::thread::spawn(move || {
            for on in rx {
                // SAFETY: 인자는 플래그 값뿐이고, 이 스레드의 실행 상태만 바꿉니다.
                unsafe { SetThreadExecutionState(if on { ES_CONTINUOUS | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS }) };
            }
        });
        tx
    });
    tx.send(on).is_ok()
}

#[cfg(not(windows))]
pub fn set(_on: bool) -> bool {
    false
}

/// 윈도우에서 켜면 `powercfg /requests` 의 SYSTEM 요청에 이 프로그램이 나오고, 끄면 빠지는지 봅니다(관리자 권한이 없으면 건너뜀).
#[cfg(all(test, windows))]
mod tests {
    fn requests() -> Option<String> {
        let out = std::process::Command::new("powercfg").arg("/requests").output().ok()?;
        out.status.success().then(|| String::from_utf8_lossy(&out.stdout).to_lowercase())
    }

    #[test]
    fn keep_awake_shows_in_power_requests() {
        let exe = std::env::current_exe().unwrap().file_name().unwrap().to_string_lossy().to_lowercase();
        let Some(before) = requests() else { return };
        assert!(!before.contains(&exe), "{before}");
        assert!(super::set(true));
        std::thread::sleep(std::time::Duration::from_millis(300));
        let on = requests().unwrap();
        assert!(on.contains(&exe), "{on}");
        assert!(super::set(false));
        std::thread::sleep(std::time::Duration::from_millis(300));
        let off = requests().unwrap();
        assert!(!off.contains(&exe), "{off}");
    }
}

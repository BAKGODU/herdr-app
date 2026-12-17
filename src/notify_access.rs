//! HERDR 한국어 판: macOS 가 Herdr 의 알림을 막았는지 봅니다.
//!
//! 시스템 알림으로 보내도록 고른 사람이 macOS 설정에서 알림을 꺼 두면, 알림이 아무 표시 없이 사라집니다.
//! 알림 센터의 권한 상태를 백그라운드에서 읽어 두고, 막혀 있으면 앱 안 토스트로 대신 보입니다.
//! 알림 센터 호출은 macOS 서비스를 기다릴 수 있어 UI 스레드에서 부르지 않습니다.

use std::sync::atomic::{AtomicU8, Ordering};

const UNKNOWN: u8 = 0;
const ALLOWED: u8 = 1;
const DENIED: u8 = 2;

static STATE: AtomicU8 = AtomicU8::new(UNKNOWN);

/// 마지막으로 읽은 상태가 "막힘" 이면 true 입니다. 아직 못 읽었거나 묻기 전(NotDetermined)이면 false 입니다.
pub fn denied() -> bool {
    STATE.load(Ordering::Relaxed) == DENIED
}

/// 읽은 결과를 남깁니다. 앞과 달라졌으면 true 를 돌려줍니다.
pub fn set(denied: bool) -> bool {
    let next = if denied { DENIED } else { ALLOWED };
    STATE.swap(next, Ordering::Relaxed) != next
}

/// 알림 센터에 권한 상태를 묻습니다. 막혔으면 Some(true), 아니면 Some(false), 물을 수 없으면 None 입니다.
/// 오래 걸릴 수 있으니 백그라운드 스레드에서 부릅니다.
#[cfg(target_os = "macos")]
pub fn query() -> Option<bool> {
    use std::ptr::NonNull;
    use std::time::Duration;

    use block2::RcBlock;
    use objc2_foundation::NSBundle;
    use objc2_user_notifications::{UNAuthorizationStatus, UNNotificationSettings, UNUserNotificationCenter};

    // 앱 번들 밖(cargo 로 바로 띄운 실행 파일)에서는 UserNotifications 가 프로그램을 멈춥니다.
    if NSBundle::mainBundle().bundleIdentifier().is_none() {
        return None;
    }
    objc2::rc::autoreleasepool(|_| {
        let (sender, receiver) = std::sync::mpsc::channel();
        let completion = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            // SAFETY: 알림 센터가 넘기는 설정 객체는 이 블록이 도는 동안 살아 있습니다.
            let status = unsafe { settings.as_ref() }.authorizationStatus();
            let _ = sender.send(status == UNAuthorizationStatus::Denied);
        });
        UNUserNotificationCenter::currentNotificationCenter().getNotificationSettingsWithCompletionHandler(&completion);
        receiver.recv_timeout(Duration::from_secs(5)).ok()
    })
}

#[cfg(not(target_os = "macos"))]
pub fn query() -> Option<bool> {
    None
}

#[cfg(test)]
mod tests {
    #[test]
    fn set_reports_only_changes() {
        assert!(!super::denied());
        assert!(super::set(true));
        assert!(super::denied());
        assert!(!super::set(true));
        assert!(super::set(false));
        assert!(!super::denied());
    }
}

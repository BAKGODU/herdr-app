//! HERDR 한국어 판: 글과 HTML 을 같이 클립보드에 넣습니다(모드의 `writeClipboardHtml`).
//! 표를 복사하면 엑셀 · Numbers 는 글(TSV)을 칸으로, Notion · 문서 · 메일은 HTML 표를 표로 붙입니다.
//! 맥은 NSPasteboard 에 public.html · public.utf8-plain-text 를, 윈도우는 "HTML Format"(CF_HTML) · CF_UNICODETEXT 를 넣습니다.
//! 그 밖의 운영체제와 실패는 Err 이고, 부르는 쪽이 글만 넣습니다(gpui 의 write_to_clipboard).

/// 윈도우 "HTML Format" 의 본문입니다. 머리에 HTML · 조각의 시작과 끝을 UTF-8 바이트 자리로 적습니다(자리는 열 자리 수).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn cf_html(fragment: &str) -> String {
    const PRE: &str = "<html><body>\r\n<!--StartFragment-->";
    const POST: &str = "<!--EndFragment-->\r\n</body></html>";
    let head = "Version:0.9\r\nStartHTML:0000000000\r\nEndHTML:0000000000\r\nStartFragment:0000000000\r\nEndFragment:0000000000\r\n".len();
    let (start_fragment, end_fragment) = (head + PRE.len(), head + PRE.len() + fragment.len());
    let end_html = end_fragment + POST.len();
    format!("Version:0.9\r\nStartHTML:{head:010}\r\nEndHTML:{end_html:010}\r\nStartFragment:{start_fragment:010}\r\nEndFragment:{end_fragment:010}\r\n{PRE}{fragment}{POST}")
}

#[cfg(target_os = "macos")]
pub fn write(text: &str, html: &str) -> Result<(), String> {
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeHTML, NSPasteboardTypeString};
    use objc2_foundation::NSString;
    let board = NSPasteboard::generalPasteboard();
    board.clearContents();
    // 두 형식을 한 번에 둡니다. 받는 앱이 고릅니다(HTML 을 아는 앱은 표, 모르는 앱은 글).
    let ok = unsafe { board.setString_forType(&NSString::from_str(html), NSPasteboardTypeHTML) && board.setString_forType(&NSString::from_str(text), NSPasteboardTypeString) };
    if ok { Ok(()) } else { Err("the pasteboard refused the copy".into()) }
}

#[cfg(windows)]
pub fn write(text: &str, html: &str) -> Result<(), String> {
    use windows_sys::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW, SetClipboardData};
    use windows_sys::Win32::Foundation::GlobalFree;
    use windows_sys::Win32::System::Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock};
    const CF_UNICODETEXT: u32 = 13;
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    // 바이트를 옮길 수 있는 전역 메모리에 담아 넘깁니다. 넘긴 뒤에는 시스템이 가지므로 실패할 때만 풉니다.
    unsafe fn put(format: u32, bytes: &[u8]) -> bool {
        unsafe {
            let handle = GlobalAlloc(GMEM_MOVEABLE, bytes.len());
            if handle.is_null() {
                return false;
            }
            let at = GlobalLock(handle).cast::<u8>();
            if at.is_null() {
                GlobalFree(handle);
                return false;
            }
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), at, bytes.len());
            GlobalUnlock(handle);
            if SetClipboardData(format, handle).is_null() {
                GlobalFree(handle);
                return false;
            }
            true
        }
    }
    unsafe {
        let format = RegisterClipboardFormatW(wide("HTML Format").as_ptr());
        if format == 0 {
            return Err("could not register the HTML clipboard format".into());
        }
        // 다른 앱이 잠깐 잡고 있으면 열리지 않아, 몇 번 더 해 봅니다.
        let mut opened = false;
        for _ in 0..5 {
            if OpenClipboard(std::ptr::null_mut()) != 0 {
                opened = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        if !opened {
            return Err("the clipboard is busy".into());
        }
        EmptyClipboard();
        let text: Vec<u8> = wide(text).iter().flat_map(|u| u.to_le_bytes()).collect();
        let mut html = cf_html(html).into_bytes();
        html.push(0);
        let ok = put(CF_UNICODETEXT, &text) && put(format, &html);
        CloseClipboard();
        if ok { Ok(()) } else { Err("the clipboard refused the copy".into()) }
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
pub fn write(_text: &str, _html: &str) -> Result<(), String> {
    Err("HTML copies are not supported here".into())
}

#[cfg(test)]
mod tests {
    // 윈도우 "HTML Format" 의 자리 값이 실제 HTML · 조각의 시작과 끝을 가리킵니다(한글은 3바이트).
    #[test]
    fn cf_html_offsets_point_at_the_fragment() {
        let fragment = "<table><tr><td>한글 칸</td></tr></table>";
        let doc = super::cf_html(fragment);
        let num = |key: &str| doc.split(&format!("{key}:")).nth(1).unwrap()[..10].parse::<usize>().unwrap();
        let bytes = doc.as_bytes();
        assert_eq!(&bytes[num("StartFragment")..num("EndFragment")], fragment.as_bytes());
        assert!(doc[num("StartHTML")..].starts_with("<html>"));
        assert_eq!(num("EndHTML"), bytes.len());
    }
}

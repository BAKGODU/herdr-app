//! HERDR 한국어 판: 탭 · 창을 OS 창 밖으로 끄는 동안, 놓으면 새 창이 열릴 자리에 반투명 창을 보입니다.
//!
//! 창 밖은 그 창이 그릴 수 없어, 포인터가 지나가는 작은 OS 창(PopUp)을 따로 띄우고 포인터를 따라 옮깁니다.
//! macOS 의 옮기기는 vendor 패치 G14 · M12 의 `Window::set_origin`, 윈도우의 옮기기는 titlebar.rs 의 `win::move_to_pointer` 를 씁니다.
//! 리눅스는 창을 옮길 수 없어(Wayland) 띄우지 않고, 끄는 창의 테두리만 보입니다.

use super::*;

pub(super) struct DragGhost {
    /// 열린 창입니다. 여는 중이면 None 입니다.
    handle: Option<WindowHandle<GhostView>>,
    /// 새 창이 열릴 자리(화면 좌표, 왼쪽 위)입니다.
    at: Point<Pixels>,
}

pub(crate) struct GhostView {
    title: SharedString,
}

impl Render for GhostView {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        let accent = c("accent");
        div().size_full().rounded(px(10.)).overflow_hidden().border_2().border_color(accent).bg(accent.opacity(0.12))
            .child(div().h(px(28.)).px(px(12.)).flex().items_center().bg(accent.opacity(0.3))
                .text_size(px(12.)).text_color(c("foreground")).child(div().truncate().child(self.title.clone())))
    }
}

impl AppWindow {
    /// 새 창이 열릴 자리(`at`)와 크기(`size`)로 미리보기 창을 보이거나, 떠 있으면 그 자리로 옮깁니다.
    pub(super) fn show_drag_ghost(&mut self, at: Point<Pixels>, size: Size<Pixels>, title: String, cx: &mut Context<Self>) {
        if !cfg!(any(target_os = "macos", windows)) {
            return;
        }
        if let Some(g) = self.drag_ghost.as_mut() {
            if g.at != at {
                g.at = at;
                if let Some(handle) = g.handle {
                    cx.defer(move |cx| {
                        let _ = handle.update(cx, |_, window, cx| move_window(window, at, cx));
                    });
                }
            }
            return;
        }
        self.drag_ghost = Some(DragGhost { handle: None, at });
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds { origin: at, size })),
            titlebar: None,
            focus: false,
            show: true,
            kind: WindowKind::PopUp,
            is_movable: false,
            is_resizable: false,
            is_minimizable: false,
            window_background: WindowBackgroundAppearance::Transparent,
            app_id: Some(std::env::var("HERDR_APP_ID").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "herdr-app".into())),
            ..Default::default()
        };
        let app = cx.entity().downgrade();
        // 창은 지금 일(끌기 처리)이 끝난 뒤 엽니다. 다 열기 전에 끌기가 끝났으면 바로 닫고, 그사이 옮겼으면 마지막 자리로 옮깁니다.
        cx.defer(move |cx| {
            let Ok(handle) = cx.open_window(options, |window, cx| {
                pass_through(window);
                cx.new(|_| GhostView { title: title.into() })
            }) else { return };
            let latest = app.update(cx, |this, _| match this.drag_ghost.as_mut() {
                Some(g) if g.handle.is_none() => {
                    g.handle = Some(handle);
                    Some(g.at)
                }
                _ => None,
            }).ok().flatten();
            let _ = handle.update(cx, |_, window, cx| match latest {
                // 윈도우는 열 때 주 모니터의 배율로 자리를 잡으므로, 자리가 그대로여도 한 번 맞춥니다.
                Some(latest) if cfg!(windows) || latest != at => move_window(window, latest, cx),
                Some(_) => {}
                None => window.remove_window(),
            });
        });
    }

    /// 미리보기 창을 닫습니다(끌기가 끝났거나 창 밖이 아님).
    pub(super) fn hide_drag_ghost(&mut self, cx: &mut Context<Self>) {
        let Some(handle) = self.drag_ghost.take().and_then(|g| g.handle) else { return };
        cx.defer(move |cx| {
            let _ = handle.update(cx, |_, window, _| window.remove_window());
        });
    }
}

/// 제목 줄 단추를 숨기고, 포인터가 이 창을 지나 아래 창에 닿게 합니다.
#[cfg(target_os = "macos")]
fn pass_through(window: &mut Window) {
    window.set_native_titlebar_visibility(false);
    window.set_ignores_mouse_events(true);
}

#[cfg(windows)]
fn pass_through(window: &mut Window) {
    titlebar::win::pass_through(window);
}

#[cfg(not(any(target_os = "macos", windows)))]
fn pass_through(_window: &mut Window) {}

/// 창 내용의 왼쪽 위를 `at` 으로 옮깁니다. `at` 은 끄는 포인터의 자리라, 윈도우는 포인터의 물리 좌표를 바로 씁니다(모니터마다 배율이 달라도 맞음).
#[cfg(target_os = "macos")]
pub(super) fn move_window(window: &mut Window, at: Point<Pixels>, _cx: &App) {
    window.set_origin(at);
}

#[cfg(windows)]
pub(super) fn move_window(window: &mut Window, _at: Point<Pixels>, cx: &App) {
    titlebar::win::move_to_pointer(window, cx);
}

#[cfg(not(any(target_os = "macos", windows)))]
fn move_window(_window: &mut Window, _at: Point<Pixels>, _cx: &App) {}

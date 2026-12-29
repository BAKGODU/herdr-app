//! HERDR 한국어 판: 탭을 다른 OS 창으로 떼어 냅니다(VS Code · Orca 의 창 밖으로 끌기).
//!
//! 떼어 낸 탭은 스페이스의 탭 목록에 그대로 있고(`Tab::detached`), 그 OS 창은 메인 `AppWindow` 가
//! 그 탭을 그려 줍니다. 터미널은 코어에서 그대로 돌고 화면만 옮겨 그립니다.
//! 한 줄 탭 레이아웃(창 머리의 `lift_to`)이면 그 창에도 메인 창과 같은 탭 줄 · 내용 칸을 그립니다(`detached_chrome`).
//! 그 탭을 끌어 메인 창에 놓으면 돌아옵니다(pane_drag.rs).
//! 창을 닫으면 그 탭을 닫습니다. 앱을 다시 켜면 `detached.json`(앱 폴더)에 적어 둔 탭을 그 자리 · 크기의 창으로 다시 엽니다.
//!
//! 메인 창은 떼어 낸 탭을 그리지 않습니다. 그 탭이 골라지면(목록에서 고름 · 그 창에서 초점) 메인 창은
//! 보이던 탭을 그대로 두고 그 OS 창을 앞으로 가져옵니다(`keep_detached_out_of_main`).
//! 그 창에서 누른 단축키는 그 탭을 잠시 고른 탭으로 두고 메인 창의 명령으로 돌립니다(`in_detached`).

use super::*;
use crate::layout::Titlebar;

/// 떼어 낸 창의 자리 · 크기(그 모니터 안의 좌표)와 그 모니터(uuid)입니다. 메인 창의 window.json 과 같은 방식입니다.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct Place {
    pub(super) bounds: Bounds<Pixels>,
    display: Option<String>,
}

impl Place {
    fn of(window: &Window, cx: &App) -> Self {
        Self { bounds: window.bounds(), display: window.display(cx).and_then(|d| display_name(d.as_ref())) }
    }
}

fn display_name(display: &dyn PlatformDisplay) -> Option<String> {
    display.uuid().ok().map(|uuid| uuid.to_string())
}

/// 창 틀의 왼쪽 위입니다. 새 창을 열 때 쓰는 좌표(모니터를 정하지 않은 `WindowOptions::window_bounds`)와 같습니다.
/// macOS 의 `Window::bounds` 는 그 창이 있는 모니터 안의 좌표라, 다른 모니터에 있는 창과 견줄 수 없습니다.
#[cfg(target_os = "macos")]
pub(super) fn frame_origin(window: &Window) -> Point<Pixels> {
    window.global_origin()
}

#[cfg(not(target_os = "macos"))]
pub(super) fn frame_origin(window: &Window) -> Point<Pixels> {
    window.bounds().origin
}

/// 창 내용(제목 줄 아래)의 왼쪽 위가 화면 어디에 있는지입니다. 한 창에서 끄는 포인터가 다른 창의 어디인지 셀 때 씁니다.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(super) struct Spot {
    /// 새 창을 여는 좌표입니다.
    open: Point<Pixels>,
    /// 모든 모니터가 함께 쓰는 좌표입니다. 윈도우는 모니터마다 배율이 달라 물리 픽셀이고, 그 밖은 `open` 과 같습니다.
    shared: Point<Pixels>,
    /// 창 안 좌표 1 이 `shared` 에서 차지하는 길이입니다(윈도우의 배율, 그 밖은 1).
    scale: f32,
}

impl From<Point<Pixels>> for Spot {
    fn from(open: Point<Pixels>) -> Self {
        Self { open, shared: open, scale: 1. }
    }
}

impl Spot {
    pub(super) fn of(window: &Window) -> Self {
        // 창 틀 위치에 제목 줄 높이(틀 높이 - 내용 높이)를 더합니다.
        let open = frame_origin(window) + point(px(0.), (window.bounds().size.height - window.viewport_size().height).max(px(0.)));
        #[cfg(windows)]
        if let Some(shared) = titlebar::win::content_corner(window) {
            return Self { open, shared, scale: window.scale_factor() };
        }
        open.into()
    }

    /// 창 안 좌표를 새 창을 여는 화면 좌표로 바꿉니다.
    pub(super) fn at(&self, p: Point<Pixels>) -> Point<Pixels> {
        self.open + p
    }

    /// 이 창 안의 좌표를 `other` 창 안의 좌표로 바꿉니다.
    pub(super) fn to(&self, other: &Spot, p: Point<Pixels>) -> Point<Pixels> {
        let shared = self.shared + p * self.scale - other.shared;
        if other.scale > 0. { shared / other.scale } else { shared }
    }
}

/// 떼어 낸 창에 그리는 레이아웃 칸의 id 입니다. 메인 창의 같은 칸과 자리(`bounds`) · mod 화면이 섞이지 않게 탭 id 를 붙입니다.
fn slot(id: &str, tab: &str) -> String {
    format!("{id}@{tab}")
}

/// 레이아웃에서 탭 줄(`bar`)과 탭 자리, 그 둘레의 여백만 남긴 배치입니다. 탭 자리는 `tab` 을 보입니다.
/// 둘 중 하나라도 담은 칸이면 true 를 같이 줍니다.
fn only_tab_rows(n: &Node, bar: &str, tab: &str) -> Option<(Node, bool)> {
    let mut out = Node { id: slot(&n.id, tab), hidden: false, floating: Vec::new(), divider: None, options: None, ..n.clone() };
    match &mut out.kind {
        Kind::Block { content: Content::Context { tab: shown, .. } } => *shown = tab.to_owned(),
        Kind::Block { content: Content::Mod { props, .. } } if n.id == bar => {
            if !props.is_object() {
                *props = json!({});
            }
            props["detached"] = json!(tab);
        }
        Kind::Block { .. } => return None,
        // 겹친 칸은 탭 줄이나 탭 자리를 담은 갈래만 씁니다.
        Kind::Stack { children, .. } => return children.iter().filter_map(|c| only_tab_rows(c, bar, tab)).find(|(_, holds)| *holds),
        Kind::Row { children } | Kind::Column { children } => {
            if children.is_empty() {
                return matches!(out.size, Some(Span::Px { .. })).then_some((out, false));
            }
            let kept: Vec<_> = children.iter().filter_map(|c| only_tab_rows(c, bar, tab)).collect();
            if !kept.iter().any(|(_, holds)| *holds) {
                return None;
            }
            *children = kept.into_iter().map(|(n, _)| n).collect();
        }
    }
    Some((out, true))
}

/// 창 밖으로 이만큼 더 나가서 놓아야 떼어 냅니다. 가장자리 바로 밖에서 놓은 것은 실수로 봅니다(Orca 와 같은 36px).
pub(super) const DETACH_MARGIN: f32 = 36.0;

/// 떼어 낸 창의 키보드입니다. `frame` 은 초점 창이 터미널이 아닐 때 키보드를 맡는 그 창의 틀이고, `pane` 은 키보드를 넘겨 둔 초점 창입니다.
pub(super) struct Keys {
    frame: FocusHandle,
    pane: Option<String>,
}

pub(crate) struct DetachedView {
    app: WeakEntity<AppWindow>,
    tab: String,
}

impl DetachedView {
    fn new(app: WeakEntity<AppWindow>, tab: String, window: &mut Window, cx: &mut Context<Self>) -> Self {
        // 메인 창이 바뀌면(모델 · 터미널 목록) 이 창도 다시 그립니다.
        if let Some(entity) = app.upgrade() {
            cx.observe(&entity, |_, _, cx| cx.notify()).detach();
        }
        // 앞에 오거나 뒤로 가면 다시 그려, 메뉴 · 확인 창을 띄울 창(active_detached)을 맞춥니다.
        cx.observe_window_activation(window, |_, _, cx| cx.notify()).detach();
        // 키보드를 가진 것이 화면에서 사라지면(닫은 대화의 입력 칸 등) 그 탭의 초점 창에 돌려줍니다(메인 창의 restore_focus 와 같음).
        cx.on_focus_lost(window, |this: &mut Self, window, cx| {
            let tab = this.tab.clone();
            let _ = this.app.update(cx, |app, cx| app.restore_detached_focus(&tab, true, window, cx));
        }).detach();
        // 옮기거나 크기를 바꾸면 그 자리를 적어 두어, 다시 켤 때 같은 자리에 엽니다.
        cx.observe_window_bounds(window, |this: &mut Self, window, cx| {
            let (tab, place) = (this.tab.clone(), Place::of(window, cx));
            let _ = this.app.update(cx, |app, _| app.remember_detached_bounds(&tab, place));
        }).detach();
        // 다른 모니터로 옮기면 자리(좌표)가 먼저 바뀌고 모니터는 그다음에 바뀌므로, 모니터가 바뀐 뒤 한 번 더 적습니다.
        cx.observe_window_display(window, |this: &mut Self, window, cx| {
            let (tab, place) = (this.tab.clone(), Place::of(window, cx));
            let _ = this.app.update(cx, |app, _| app.remember_detached_bounds(&tab, place));
        }).detach();
        // 창을 닫으면 그 탭을 닫습니다(탭의 × 와 같음). 끝나는 일이 있으면 이 창에서 먼저 묻고, 닫지 않으면 창도 남습니다.
        let (back, id) = (app.clone(), tab.clone());
        window.on_window_should_close(cx, move |window, cx| {
            back.update(cx, |this, cx| this.close_detached(&id, window, cx)).unwrap_or(true)
        });
        Self { app, tab }
    }
}

impl Render for DetachedView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(app) = self.app.upgrade() else { return div().size_full().into_any_element() };
        let tab = self.tab.clone();
        app.update(cx, |this, cx| this.render_detached(&tab, window, cx))
    }
}

impl AppWindow {
    /// 이 창이 메인 OS 창인지입니다(떼어 낸 창이 아니면 true).
    pub(super) fn on_main(&self, window: &Window) -> bool {
        window.window_handle() == self.main_window
    }

    /// 이 창이 떼어 낸 탭의 창이면 그 탭입니다.
    pub(super) fn detached_tab_of(&self, window: &Window) -> Option<String> {
        let handle = window.window_handle();
        self.detached.iter().find(|(_, h)| **h == handle).map(|(tab, _)| tab.clone())
    }

    /// 지금 일이 끝난 뒤 메인 창에서 `f` 를 돌립니다(떼어 낸 창의 이벤트에서 메인 창의 일을 할 때).
    pub(super) fn on_main_later(&self, cx: &mut Context<Self>, f: impl FnOnce(&mut Self, &mut Window, &mut Context<Self>) + 'static) {
        let (main, app) = (self.main_window, cx.entity().downgrade());
        cx.defer(move |cx| {
            let _ = main.update(cx, |_, window, cx| {
                let _ = app.update(cx, |this, cx| f(this, window, cx));
            });
        });
    }

    /// 지금 일이 끝난 뒤 이 창(메인 창이나 떼어 낸 창)의 키보드를 제자리에 돌려줍니다. `defer_in` 은 늘 메인 창에서 돕니다.
    pub(super) fn restore_focus_later(&self, window: &Window, cx: &mut Context<Self>) {
        let (handle, app) = (window.window_handle(), cx.entity().downgrade());
        cx.defer(move |cx| {
            let _ = handle.update(cx, |_, window, cx| {
                let _ = app.update(cx, |this, cx| this.restore_focus(window, cx));
            });
        });
    }

    /// 떼어 낸 창에도 그릴 탭 줄입니다: 창 머리의 `lift_to` 가 가리키는 칸의 mod 가 `mod.json` 에 `"detached": true` 를 적었을 때입니다.
    fn detached_bar(&self) -> Option<&Node> {
        let bar = self.pane_style()?.header.as_ref()?.lift_to.as_deref()?;
        let n = self.shown_chrome().find(bar)?;
        let Some(Content::Mod { name, .. }) = n.content() else { return None };
        self.view_mod(name).filter(|f| f.hint.detached).map(|_| n)
    }

    /// 맨 위에 닿은 칸의 머리를 탭 줄이 대신 그리는 탭인지입니다: 메인 창의 하나뿐인 탭이거나, 탭 줄이 있는 떼어 낸 창의 탭입니다.
    pub(super) fn lone_tab(&self, tab: &Tab) -> bool {
        if tab.detached { self.detached_bar().is_some() } else { self.model.only_tab(tab) }
    }

    /// 탭 줄이 칸 자리를 그대로 따라 그리는 탭(나눈 탭)과 그 탭 줄의 칸 id 입니다. 메인 창의 탭과 떼어 낸 탭들입니다.
    pub(super) fn lifted_tabs(&self) -> Vec<(&Tab, String)> {
        let Some(bar) = self.pane_style().and_then(|s| s.header.as_ref()).and_then(|h| h.lift_to.as_deref()) else { return Vec::new() };
        let main = self.model.active_tab().filter(|t| self.shows_tab() && !t.detached).map(|t| (t, bar.to_owned()));
        let away = self.model.tabs().filter(|t| t.detached).map(|t| (t, slot(bar, &t.id)));
        main.into_iter().chain(away).filter(|(t, _)| t.zoomed.is_none() && !t.root.single_unit() && self.lone_tab(t)).collect()
    }

    /// 떼어 낸 창의 탭 줄 mod 와 그 자리입니다.
    pub(super) fn detached_bar_mod(&self, tab: &str) -> Option<(String, Instance)> {
        let (n, _) = only_tab_rows(self.detached_bar()?, &self.detached_bar()?.id, tab)?;
        match n.content()? {
            Content::Mod { name, props } => Some((n.id.clone(), Instance { name: name.clone(), props: props.clone() })),
            _ => None,
        }
    }

    /// 떼어 낸 창에 그릴 배치입니다. 메인 창 레이아웃에서 탭 줄과 탭 자리를 함께 담은 가장 안쪽 칸을 가져와 그 둘과 여백만 남깁니다.
    /// 사이드바 · 패널은 메인 창에만 있습니다. 레이아웃에 그런 탭 줄이 없으면 None 입니다(창 머리를 그대로 그림).
    fn detached_chrome(&self, tab: &str, window: &Window) -> Option<Node> {
        let bar = self.detached_bar()?.id.clone();
        let chrome = self.shown_chrome();
        let context = chrome.visible_blocks().into_iter().find(|n| matches!(n.content(), Some(Content::Context { .. })))?;
        let (to_bar, to_context) = (chrome.path_to(&bar)?, chrome.path_to(&context.id)?);
        let shared: Vec<&Node> = to_bar.iter().zip(&to_context).take_while(|(a, b)| a == b).filter_map(|(id, _)| chrome.find(id)).collect();
        let (mut out, _) = only_tab_rows(shared.last()?, &bar, tab)?;
        out.size = None;
        out.background = shared.iter().rev().find_map(|n| n.background.clone());
        // 내용 칸의 왼쪽 위 모서리: 첫 탭이 내용 칸의 왼쪽 선에서 시작하면 각지게, 창 단추 뒤에서 시작하면(macOS) 오른쪽과 같게 둡니다.
        let after_lights = cfg!(target_os = "macos") && self.titlebar() == Titlebar::Layout && self.chrome.traffic_lights.is_some() && !window.is_fullscreen();
        fn corner(n: &mut Node, after_lights: bool) {
            if let Some(c) = &mut n.corners {
                c.radii[0] = if after_lights { c.radii[1] } else { 0. };
            }
            for child in n.children_mut().into_iter().flatten() {
                corner(child, after_lights);
            }
        }
        corner(&mut out, after_lights);
        Some(out)
    }

    /// 떼어 낸 창의 제목 줄입니다. 메인 창과 같은 탭 줄을 그리면 레이아웃을 따르고, 아니면 앱이 이름만 적은 줄을 그립니다.
    fn detached_titlebar(&self) -> (Titlebar, Option<[f32; 2]>) {
        if self.detached_bar().is_some() { (self.titlebar(), self.chrome.traffic_lights) } else { (Titlebar::System, None) }
    }

    /// 떼어 낸 창의 상태를 spaces() 의 그 탭(`window`)에 알립니다. 그 창의 탭 줄이 창 단추 자리 · 초점을 여기서 봅니다.
    fn note_detached_state(&mut self, tab: &str, window: &Window, cx: &mut Context<Self>) {
        let buttons = cfg!(windows) || (!cfg!(target_os = "macos") && matches!(window.window_decorations(), Decorations::Client { .. }));
        let state = json!({
            "maximized": window.is_maximized(),
            "fullscreen": window.is_fullscreen(),
            "active": window.is_window_active(),
            "buttons": buttons && self.titlebar() == Titlebar::Layout,
            "focused": self.model.tab(tab).and_then(Tab::focused_pane),
        });
        if self.detached_state.get(tab) != Some(&state) {
            self.detached_state.insert(tab.to_owned(), state);
            self.publish(cx);
        }
    }

    /// 떼어 낸 탭에서 키보드를 받을 터미널(그 탭의 초점 창)입니다. 초점 창이 mod 면 None 입니다.
    fn detached_focus(&self, tab: &str, cx: &App) -> Option<FocusHandle> {
        self.pane_focus(&self.model.tab(tab)?.focused_pane()?, cx)
    }

    /// 떼어 낸 창에서 키보드를 가진 터미널의 창입니다.
    fn detached_held(&self, tab: &str, window: &Window) -> Option<String> {
        let panes = self.model.tab(tab)?.root.panes();
        panes.iter().map(|n| n.id.clone()).find(|id| self.pane_term(id).is_some_and(|t| t.focus.is_focused(window)))
    }

    fn detached_frame(&mut self, tab: &str, cx: &mut Context<Self>) -> FocusHandle {
        self.detached_keys.entry(tab.to_owned()).or_insert_with(|| Keys { frame: cx.focus_handle(), pane: None }).frame.clone()
    }

    /// 떼어 낸 창의 확인 창 → 초점 창(터미널) → 틀 순서로 키보드를 돌려줍니다.
    /// 초점 창이 mod 면 그 입력 칸이 키보드를 가졌을 수 있어, 터미널이 가졌거나(`held`) 가진 것이 사라졌을 때(`lost`)만 틀에 줍니다.
    pub(super) fn restore_detached_focus(&mut self, tab: &str, lost: bool, window: &mut Window, cx: &mut Context<Self>) {
        let frame = self.detached_frame(tab, cx);
        // 다른 프로젝트의 것이라 숨은 겹창(shown_overlays 에서 빠짐)은 초점을 받지 않습니다.
        let dialog = self.shown_overlays().rev().find(|o| o.kind.modal_keys() && o.host.as_deref() == Some(tab)).map(|o| o.focus.clone());
        if dialog.as_ref().is_some_and(|d| d.contains_focused(window, cx)) {
            return;
        }
        if let Some(to) = dialog.or_else(|| self.detached_focus(tab, cx)) {
            to.focus(window, cx);
        } else if lost || window.focused(cx).is_none() || self.detached_held(tab, window).is_some() {
            frame.focus(window, cx);
        }
    }

    /// 떼어 낸 창의 키보드와 그 탭의 초점 창을 맞춥니다. 탭 줄 · 명령으로 다른 창을 고르거나 새 탭이 열리면 키보드를 그 창에 넘기고,
    /// 초점 창은 그대로인데 다른 터미널이 키보드를 가졌으면(사람이 누름) 그 터미널을 초점 창으로 둡니다.
    fn follow_detached_keys(&mut self, tab: &str, window: &mut Window, cx: &mut Context<Self>) {
        let frame = self.detached_frame(tab, cx);
        let Some(t) = self.model.tab(tab) else { return };
        let (pane, held) = (t.focused_pane(), self.detached_held(tab, window));
        if self.detached_keys.get(tab).is_some_and(|k| k.pane != pane) {
            if self.shown_overlays().any(|o| o.kind.modal_keys() && o.host.as_deref() == Some(tab)) {
                return;
            }
            self.restore_detached_focus(tab, false, window, cx);
            // 막 연 터미널이라 화면이 아직 없으면 생긴 뒤 다시 맞춥니다.
            let starting = pane.as_deref().is_some_and(|p| self.model.address_of(p).is_some() && self.pane_term(p).is_none());
            if let Some(keys) = self.detached_keys.get_mut(tab).filter(|_| !starting) {
                keys.pane = pane;
            }
        } else if held.is_some() && held != pane {
            if let (Some(t), Some(id)) = (self.model.tab_mut(tab), held.as_deref()) {
                t.focus(id);
            }
            if let Some(keys) = self.detached_keys.get_mut(tab) {
                keys.pane = held;
            }
            self.publish(cx);
        } else if frame.is_focused(window) {
            // 탭 줄 · 여백을 누르면 틀이 키보드를 받습니다. 터미널을 보고 있으면 터미널에 돌려줍니다.
            self.restore_detached_focus(tab, false, window, cx);
        }
        // 앞에 있는 창의 초점 창이 명령이 쓰는 초점 창입니다.
        let pane = self.model.tab(tab).and_then(Tab::focused_pane);
        if window.is_window_active() && pane.is_some() && self.focused_pane != pane {
            self.focused_pane = pane;
            self.publish(cx);
        }
    }

    /// 탭을 새 OS 창으로 떼어 냅니다. `at` 은 새 창의 화면 위치(없으면 메인 창 옆)입니다.
    /// 이미 떼어 낸 탭이면 그 창을 앞으로 가져옵니다.
    pub(super) fn detach_tab(&mut self, tab: &str, at: Option<Point<Pixels>>, window: &mut Window, cx: &mut Context<Self>) -> Result<(), String> {
        self.detach_tab_sized(tab, at, None, None, window, cx)
    }

    /// `sized` 를 주면 그 크기로 엽니다(다시 켤 때 적어 둔 크기). `display` 를 주면 `at` 은 그 모니터 안의 자리입니다.
    fn detach_tab_sized(&mut self, tab: &str, at: Option<Point<Pixels>>, sized: Option<Size<Pixels>>, display: Option<DisplayId>, window: &mut Window, cx: &mut Context<Self>) -> Result<(), String> {
        let Some(t) = self.model.tab(tab) else { return Err(format!("no tab {tab:?}")) };
        if t.detached {
            self.wake_detached(tab, cx);
            return Ok(());
        }
        let title = self.model.space_of(tab).map(|s| Model::tab_name(s, t)).unwrap_or_default();
        let size = sized.unwrap_or_else(|| Self::new_window_size(window.bounds().size));
        let origin = at.unwrap_or_else(|| Self::screen_point(point(px(48.0), px(48.0)), window));
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds { origin, size })),
            display_id: display,
            // 메인 창과 같습니다(src/main.rs 의 open_main): 제목 줄은 앱이 그립니다.
            titlebar: Some(TitlebarOptions {
                title: Some(title.into()),
                appears_transparent: cfg!(any(target_os = "macos", windows)),
                #[cfg(target_os = "macos")]
                traffic_light_position: Some(Self::lights_at(self.detached_titlebar())),
                #[cfg(not(target_os = "macos"))]
                traffic_light_position: None,
            }),
            app_owns_titlebar_drag: cfg!(target_os = "macos"),
            window_decorations: Some(if self.detached_titlebar().0 == Titlebar::Layout { WindowDecorations::Client } else { WindowDecorations::Server }),
            app_id: Some(std::env::var("HERDR_APP_ID").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "herdr-app".into())),
            ..Default::default()
        };
        let named_in_row = self.detached_bar().is_some();
        if let Some(t) = self.model.tab_mut(tab) {
            t.detached = true;
            // 창 하나짜리 탭은 탭 이름이 곧 그 창의 이름입니다. 그 창의 탭 줄은 창 이름을 쓰므로 넘깁니다(Model::join_tab 과 같음).
            let only = match t.root.panes().as_slice() {
                [only] if named_in_row && only.title.is_none() && !t.name.trim().is_empty() => Some(only.id.clone()),
                _ => None,
            };
            if let Some(pane) = only.and_then(|id| t.root.find_mut(&id)) {
                pane.title = Some(t.name.trim().to_owned());
            }
        }
        // 새 창은 지금 일(메인 창 갱신)이 끝난 뒤 엽니다. 새 창이 그릴 때 메인 창을 빌리기 때문입니다.
        // 그 탭의 초점 창(터미널)이 새 창에서 키보드를 받습니다.
        let app = cx.entity().downgrade();
        let focus = self.detached_focus(tab, cx);
        let id = tab.to_owned();
        cx.defer(move |cx| {
            let opened = cx.open_window(options, |window, cx| {
                let view = cx.new(|cx| DetachedView::new(app.clone(), id.clone(), window, cx));
                if let Some(focus) = &focus {
                    window.focus(focus, cx);
                }
                view
            });
            let place = opened.as_ref().ok().and_then(|handle| handle.update(cx, |_, window, cx| Place::of(window, cx)).ok());
            let _ = app.update(cx, |this, cx| {
                match opened {
                    Ok(handle) => {
                        this.detached_bounds.insert(id.clone(), place.unwrap_or(Place { bounds: Bounds { origin, size }, display: None }));
                        this.detached.insert(id, handle.into());
                        this.save_detached();
                    }
                    Err(e) => {
                        if let Some(t) = this.model.tab_mut(&id) {
                            t.detached = false;
                        }
                        tracing::warn!("cannot open a window for tab {id}: {e:#}");
                    }
                }
                this.publish(cx);
                cx.notify();
            });
        });
        self.keep_detached_out_of_main(false, cx);
        self.sync(window, cx);
        self.publish(cx);
        cx.notify();
        Ok(())
    }

    /// 새로 떼어 낸 창의 크기입니다. 메인 창(`main`)의 가로 60% · 세로 70% 이고, 560×380 보다 작게는 열지 않습니다.
    pub(super) fn new_window_size(main: Size<Pixels>) -> Size<Pixels> {
        size(main.width * 0.6, main.height * 0.7).max(&size(px(560.0), px(380.0)))
    }

    /// 떼어 낸 탭을 메인 창으로 되돌리고 그 탭을 보입니다. 그 OS 창은 닫힙니다(닫는 중이 아니면 닫음).
    /// HERDR 한국어 판: 한 줄 탭 레이아웃이면 따로 탭으로 두지 않고 메인 창이 보이던 탭의 초점 창 그룹에 넣습니다(탭 줄이 두 줄이 되지 않게).
    pub(super) fn attach_tab(&mut self, tab: &str, cx: &mut Context<Self>) {
        self.reattach(tab, true, cx);
    }

    /// `join` 이면 한 줄 탭 레이아웃에서 보이던 탭의 그룹에 넣고, 아니면 스페이스의 그 자리에 따로 탭으로 둡니다(탭 줄의 탭 사이에 놓았을 때).
    pub(super) fn reattach(&mut self, tab: &str, join: bool, cx: &mut Context<Self>) {
        let handle = self.detached.remove(tab);
        // 그 창에 떠 있던 메뉴 · 확인 창은 메인 창으로 옮깁니다.
        for o in self.overlays.iter_mut().filter(|o| o.host.as_deref() == Some(tab)) {
            o.host = None;
        }
        if self.active_detached.as_deref() == Some(tab) {
            self.active_detached = None;
        }
        self.detached_bounds.remove(tab);
        self.detached_state.remove(tab);
        self.detached_titlebars.remove(tab);
        self.detached_keys.remove(tab);
        self.save_detached();
        if let Some(t) = self.model.tab_mut(tab) {
            t.detached = false;
            let _ = match self.one_row_target(tab).filter(|_| join) {
                Some((main, pane)) if self.model.join_tab(tab, &pane, true) => self.model.select_tab(&main),
                _ => self.model.select_tab(tab),
            };
        }
        // 메인 창의 키보드는 아직 전에 보이던 터미널에 있습니다. 그대로 두면 다음에 그릴 때 그 터미널이 다시 보이는 창이 되므로 돌아온 창에 넘깁니다.
        self.on_main_later(cx, |this, window, cx| {
            this.sync(window, cx);
            this.restore_focus(window, cx);
        });
        if let Some(handle) = handle {
            // 그 창이 닫히는 중이거나 지금 그리는 중일 수 있어, 이번 일이 끝난 뒤 닫습니다.
            cx.defer(move |cx| {
                let _ = handle.update(cx, |_, window, _| window.remove_window());
            });
        }
        self.publish(cx);
        cx.notify();
    }

    /// 떼어 낸 창을 닫으려 할 때입니다. 그 탭을 닫고, 닫혔으면 true 를 돌려줍니다(창도 닫힘).
    pub(super) fn close_detached(&mut self, tab: &str, window: &mut Window, cx: &mut Context<Self>) -> bool {
        // 뒤에 있던 창의 닫기 단추를 눌러도 확인 창이 메인 창이 아니라 그 창에 뜨게 합니다.
        self.active_detached = Some(tab.to_owned());
        // 닫기 단추를 거듭 눌러도 확인 창이 쌓이지 않게, 그 창에 떠 있던 대화 상자는 먼저 닫습니다.
        let open: Vec<_> = self.overlays.iter().filter(|o| o.host.as_deref() == Some(tab) && o.kind.modal_keys()).map(|o| o.id.clone()).collect();
        for id in open {
            self.close_overlay(&id, window, cx);
        }
        self.in_detached(tab, window, cx, |this, window, cx| {
            this.dispatch("tab.close", &json!({ "id": tab }), true, window, cx);
        });
        let closed = self.model.tab(tab).is_none();
        if !closed {
            window.activate_window();
        }
        closed
    }

    fn wake_detached(&self, tab: &str, cx: &mut Context<Self>) {
        if let Some(handle) = self.detached.get(tab).copied() {
            cx.defer(move |cx| {
                let _ = handle.update(cx, |_, window, _| window.activate_window());
            });
        }
    }

    /// 메인 창이 떼어 낸 탭을 보이지 않게 합니다. 어느 스페이스의 고른 탭이 떼어 낸 탭이면, 메인 창은 그 전에
    /// 보이던 탭(없으면 떼어 내지 않은 첫 탭)으로 돌아갑니다. `activate` 면 그 탭이 보이는 스페이스의 것일 때 그 OS 창을 앞으로 가져옵니다.
    /// 모델에서 사라졌거나 메인으로 돌아온 탭의 창은 닫습니다.
    pub(super) fn keep_detached_out_of_main(&mut self, activate: bool, cx: &mut Context<Self>) {
        let shown_space = self.model.active.clone();
        let mut wake = None;
        for s in &mut self.model.spaces {
            let picked = s.active.clone();
            let detached = picked.as_deref().and_then(|id| s.tab(id)).is_some_and(|t| t.detached);
            if !detached {
                if let Some(id) = picked {
                    self.main_tabs.insert(s.id.clone(), id);
                }
                continue;
            }
            if activate && shown_space.as_deref() == Some(s.id.as_str()) {
                wake = picked;
            }
            s.active = self.main_tabs.get(&s.id).filter(|id| s.tab(id).is_some_and(|t| !t.detached)).cloned()
                .or_else(|| s.tabs.iter().find(|t| !t.detached).map(|t| t.id.clone()));
        }
        if let Some(tab) = wake {
            self.wake_detached(&tab, cx);
        }
        let gone: Vec<String> = self.detached.keys().filter(|id| !self.model.tab(id).is_some_and(|t| t.detached)).cloned().collect();
        for id in gone {
            for o in self.overlays.iter_mut().filter(|o| o.host.as_deref() == Some(id.as_str())) {
                o.host = None;
            }
            if self.active_detached.as_deref() == Some(id.as_str()) {
                self.active_detached = None;
            }
            self.detached_bounds.remove(&id);
            self.detached_state.remove(&id);
            self.detached_titlebars.remove(&id);
            self.detached_keys.remove(&id);
            self.save_detached();
            if let Some(handle) = self.detached.remove(&id) {
                cx.defer(move |cx| {
                    let _ = handle.update(cx, |_, window, _| window.remove_window());
                });
            }
        }
    }

    /// 떼어 낸 탭의 창에서 누른 단축키 · 동작을 메인 창의 명령으로 돌립니다. 그동안 그 탭을 고른 탭 · 초점 창으로 두어,
    /// 창을 정하지 않는 명령(⌘W · ⌘T · 나누기)이 그 탭에 작용합니다. 명령이 고른 탭을 바꾸지 않았으면 메인 창이 보이던 것으로 되돌립니다.
    pub(super) fn in_detached(&mut self, tab: &str, window: &mut Window, cx: &mut Context<Self>, f: impl FnOnce(&mut Self, &mut Window, &mut Context<Self>)) {
        let Some(space) = self.model.space_of(tab).map(|s| s.id.clone()) else { return f(self, window, cx) };
        let before_space = self.model.active.clone();
        let before_tab = self.model.space(&space).and_then(|s| s.active.clone());
        self.model.active = Some(space.clone());
        if let Some(s) = self.model.space_mut(&space) {
            s.active = Some(tab.to_owned());
        }
        if let Some(pane) = self.model.tab(tab).and_then(|t| t.focused_pane()) {
            self.focused_pane = Some(pane);
        }
        f(self, window, cx);
        let unchanged = self.model.active.as_deref() == Some(space.as_str())
            && self.model.space(&space).and_then(|s| s.active.as_deref()) == Some(tab);
        if unchanged {
            // 고른 탭을 잠시 바꿨다가 되돌리는 것은 사람이 옮겨 간 것이 아니므로, 뜨는 중인 터미널(track_launch_view)이 세지 않게 합니다.
            if !self.pending_launches.is_empty() {
                self.track_launch_view();
            }
            self.model.active = before_space;
            if let Some(s) = self.model.space_mut(&space) {
                s.active = before_tab;
            }
            self.launch_view = self.launch_view_now();
        }
        self.keep_detached_out_of_main(false, cx);
        cx.notify();
    }

    /// 떼어 낸 탭의 OS 창에 그리는 것입니다. 메인 창과 같은 탭 줄 · 내용 칸이고, 레이아웃에 그 탭 줄이 없으면 이름 줄 아래에 창 머리(그룹 탭)를 늘 보입니다.
    pub(super) fn render_detached(&mut self, tab: &str, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let background = c("background");
        if !self.model.tab(tab).is_some_and(|t| t.detached) {
            return div().size_full().bg(background).into_any_element();
        }
        // 이 창이 앞에 있으면 그동안 여는 메뉴 · 확인 창은 이 창에 뜹니다.
        if window.is_window_active() {
            self.active_detached = Some(tab.to_owned());
        } else if self.active_detached.as_deref() == Some(tab) {
            self.active_detached = None;
        }
        self.follow_detached_keys(tab, window, cx);
        self.note_detached_state(tab, window, cx);
        self.follow_lifts(cx);
        let titlebar = self.detached_titlebar();
        if self.detached_titlebars.get(tab) != Some(&titlebar) {
            self.detached_titlebars.insert(tab.to_owned(), titlebar);
            Self::set_titlebar(titlebar, window);
        }
        let Some(t) = self.model.tab(tab) else { return div().size_full().bg(background).into_any_element() };
        let mut focused = HashSet::new();
        if let Some(p) = t.focused_pane() {
            focused.extend(t.root.path_to(&p).into_iter().flatten());
            focused.insert(p);
        }
        let scope = corners::Scope::root(false, background);
        let mut rendered_dividers = HashSet::new();
        let (tree, title) = match self.detached_chrome(tab, window) {
            Some(chrome) => (self.render_node(&chrome, &focused, None, scope, &mut rendered_dividers, cx), None),
            None => {
                let frame = self.pane_style().and_then(|style| pane_size::TabFrame::for_tab(style, t, false));
                let name = self.model.space_of(tab).map(|s| Model::tab_name(s, t)).unwrap_or_default();
                (self.render_node(t.shown(), &focused, frame, scope, &mut rendered_dividers, cx), Some(name))
            }
        };
        let tree = self.window_frame_as(titlebar.0, title, tree, window, cx);
        let overlays = self.render_overlays(Some(tab), window.viewport_size(), &mut rendered_dividers, cx);
        let (on_shell, on_command, on_press, release_tab) = (tab.to_owned(), tab.to_owned(), tab.to_owned(), tab.to_owned());
        let app = cx.entity().downgrade();
        let hint = self.drag_outside_hint(true);
        let win_tracker = self.window_tracker(Some(tab), cx);
        let frame = self.detached_frame(tab, cx);
        div()
            .id("herdr-detached")
            .track_focus(&frame)
            .key_context(key_context("Herdr", "layout", &self.layout_name))
            .size_full()
            .relative()
            .bg(background)
            .text_color(c("foreground"))
            .font_family(settings::get().ui_font_family.clone())
            .on_action(cx.listener(move |this, a: &ShellAction, w, cx| {
                if a.id() == "terminal.copy" {
                    if !this.copy_key(w, cx) {
                        cx.propagate();
                    }
                    return;
                }
                let id = a.id().to_owned();
                // 이 창의 초점 창에 찾기가 없으면 키를 받은 mod 가 직접 처리하게 넘깁니다(메인 창의 render 와 같음).
                let mut pass = false;
                this.in_detached(&on_shell, w, cx, |this, w, cx| {
                    pass = id == "terminal.search" && !this.can_find(w, cx);
                    if !pass {
                        this.run_action(&id, w, cx);
                    }
                });
                if pass {
                    cx.propagate();
                }
            }))
            .on_action(cx.listener(move |this, a: &crate::keys::CommandBinding, w, cx| match a.command() {
                Ok((name, args)) => this.in_detached(&on_command, w, cx, |this, w, cx| this.run_key(&name, args, w, cx)),
                Err(error) => this.command_error("Key binding", &error, w, cx),
            }))
            // 누른 자리와 창을 기억해, 이 창에서 연 메뉴(오른쪽 클릭 · 창 머리의 +)가 이 창의 그 자리에 뜹니다.
            .capture_any_mouse_down(cx.listener(move |this, ev: &MouseDownEvent, _, _| {
                this.detached_pointer = ev.position;
                this.active_detached = Some(on_press.clone());
            }))
            // 탭 줄의 빈자리를 끌면 창을 옮기고, 나눈 줄을 끌면 칸 크기를 바꿉니다(메인 창의 render 와 같음).
            .on_mouse_move(cx.listener(|this, ev: &MouseMoveEvent, window, cx| {
                this.drag_window(ev, window);
                if this.drag.is_none() {
                    return;
                }
                if ev.pressed_button != Some(MouseButton::Left) {
                    this.finish_divider_drag(window, cx);
                    return;
                }
                this.drag_to(ev.position);
                cx.notify();
            }))
            .on_mouse_up(MouseButton::Left, cx.listener(|this, _, window, cx| {
                this.drag_from = None;
                this.finish_divider_drag(window, cx);
            }))
            .on_mouse_up_out(MouseButton::Left, cx.listener(|this, _, window, cx| {
                this.finish_divider_drag(window, cx);
            }))
            .child(tree)
            .children(overlays)
            // 이 창에 뜬 겹창(설정 등)을 끌면 따라가고 놓은 자리를 기억합니다(메인 창과 같음).
            .children(win_tracker)
            // 끄는 포인터가 이 창 밖으로 나가면 놓았을 때 메인 창으로 되돌린다고 보입니다.
            .children(hint)
            // 이 창에서 시작한 끌기를 따라가고, 놓으면 받습니다(창 밖에 놓으면 메인 창으로 돌려보냄).
            .child(canvas(|_, _, _| {}, move |_, _, window, _| {
                let (moving, tab) = (app.clone(), release_tab.clone());
                window.on_mouse_event(move |ev: &MouseMoveEvent, phase, window, cx| {
                    if phase != DispatchPhase::Capture {
                        return;
                    }
                    // 끄는 동안에는 메인 창의 자리를 그때마다 다시 봅니다. 메인 창을 옮긴 뒤 아직 그리지 않았으면 적어 둔 자리가 낡았습니다.
                    let main = moving.read_with(cx, |this, _| this.pane_drag.is_some().then_some(this.main_window)).ok().flatten()
                        .and_then(|main| main.update(cx, |_, window, _| (Spot::of(window), window.viewport_size())).ok());
                    let (spot, size) = (Spot::of(window), window.viewport_size());
                    let _ = moving.update(cx, |this, cx| {
                        if let Some((spot, size)) = main {
                            (this.main_spot, this.main_size) = (spot, size);
                        }
                        this.drag_in_detached(&tab, ev.position, spot, size, ev.pressed_button == Some(MouseButton::Left), cx);
                    });
                });
                let (app, tab) = (app.clone(), release_tab.clone());
                window.on_mouse_event(move |ev: &MouseUpEvent, phase, window, cx| {
                    if phase == DispatchPhase::Capture && ev.button == MouseButton::Left {
                        let _ = app.update(cx, |this, cx| this.release_in_detached(&tab, ev.position, window, cx));
                    }
                });
            }).absolute().size_full())
            .into_any_element()
    }

    fn remember_detached_bounds(&mut self, tab: &str, place: Place) {
        if self.detached.contains_key(tab) {
            self.detached_bounds.insert(tab.to_owned(), place);
            self.save_detached();
        }
    }

    /// 떼어 낸 탭과 그 창의 자리 · 크기를 앱 폴더의 detached.json 에 적습니다.
    fn save_detached(&self) {
        let list: Vec<Value> = self.detached_bounds.iter().map(|(tab, Place { bounds: b, display })| json!({
            "tab": tab, "x": f32::from(b.origin.x), "y": f32::from(b.origin.y), "width": f32::from(b.size.width), "height": f32::from(b.size.height), "display": display,
        })).collect();
        let text = serde_json::to_string_pretty(&list).unwrap_or_default() + "\n";
        if std::fs::read_to_string(file("detached.json")).ok().as_deref() != Some(text.as_str()) {
            write_atomic(&file("detached.json"), &text);
        }
    }

    /// HERDR 한국어 판: 한 줄 탭 레이아웃에서 `tab` 을 넣을 자리입니다: 그 스페이스에서 메인 창이 보이던(떼어 내지 않은) 탭과
    /// 그 탭의 초점 창입니다. 레이아웃이 한 줄 탭이 아니거나 넣을 탭이 없으면 None 입니다.
    pub(super) fn one_row_target(&self, tab: &str) -> Option<(String, String)> {
        if !self.one_row_tabs() {
            return None;
        }
        let space = self.model.space_of(tab)?;
        let main = self.main_tabs.get(&space.id).filter(|id| *id != tab).and_then(|id| space.tab(id))
            .or_else(|| space.active.as_deref().filter(|id| *id != tab).and_then(|id| space.tab(id)))
            .or_else(|| space.tabs.iter().find(|t| t.id != tab))
            .filter(|t| !t.detached)?;
        let pane = main.focused.clone().filter(|p| main.root.find(p).is_some_and(Node::is_pane))
            .or_else(|| main.root.panes().first().map(|p| p.id.clone()))?;
        Some((main.id.clone(), pane))
    }

    /// HERDR 한국어 판: 한 줄 탭 레이아웃인데 스페이스에 탭이 여럿이면(예전에 떼어 낸 창을 되돌린 탭 등) 나누지 않은 탭들을
    /// 첫 탭의 그룹 뒤에 차례로 넣어 탭 줄을 한 줄로 만듭니다. `keep` 의 탭(다시 떼어 낼 탭)과 나눈 탭은 그대로 둡니다.
    /// 보이던 창은 그대로 보입니다. 바꾼 것이 있으면 true 입니다.
    pub(super) fn merge_into_one_row(&mut self, keep: &HashSet<String>) -> bool {
        if !self.one_row_tabs() {
            return false;
        }
        let shown = self.model.focused_pane();
        let mut merged = false;
        let spaces: Vec<Vec<String>> = self.model.spaces.iter()
            .map(|s| s.tabs.iter().filter(|t| !t.detached && !keep.contains(&t.id)).map(|t| t.id.clone()).collect())
            .collect();
        for tabs in spaces {
            let Some((first, rest)) = tabs.split_first() else { continue };
            let Some(mut anchor) = self.model.tab(first).and_then(|t| {
                let pane = t.focused.clone().filter(|p| t.root.find(p).is_some_and(Node::is_pane)).or_else(|| t.root.panes().first().map(|p| p.id.clone()))?;
                let group = t.root.group_of(&pane).map(|g| g.children().iter().map(|c| c.id.clone()).collect::<Vec<_>>());
                Some(group.and_then(|g| g.last().cloned()).unwrap_or(pane))
            }) else { continue };
            for tab in rest {
                let Some(last) = self.model.tab(tab).filter(|t| t.root.single_unit()).and_then(|t| t.root.panes().last().map(|p| p.id.clone())) else { continue };
                if self.model.join_tab(tab, &anchor, true) {
                    anchor = last;
                    merged = true;
                }
            }
        }
        if merged && let Some(pane) = shown {
            self.model.focus_pane(&pane);
        }
        merged
    }

    /// 앱을 켠 뒤 첫 배치를 읽었으면, 지난번에 떼어 내 두었던 탭을 그 자리 · 크기의 창으로 다시 엽니다(한 번만).
    pub(super) fn restore_detached(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.detached_restored || !self.documents.values().any(|s| s.document.is_some()) {
            return;
        }
        self.detached_restored = true;
        let list: Vec<Value> = std::fs::read_to_string(file("detached.json")).ok()
            .and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
        let keep: HashSet<String> = list.iter().filter_map(|e| e["tab"].as_str().map(str::to_owned)).collect();
        if self.merge_into_one_row(&keep) {
            self.publish(cx);
        }
        for e in list {
            let Some(tab) = e["tab"].as_str().filter(|t| self.model.tab(t).is_some_and(|t| !t.detached)) else { continue };
            let n = |k: &str| e[k].as_f64().map(|v| px(v as f32));
            let sized = n("width").zip(n("height")).map(|(w, h)| size(w, h));
            // 자리는 그 모니터 안의 좌표입니다. 그 모니터가 없거나 자리가 그 밖이면 메인 창 옆에 엽니다(화면 밖에 열리지 않게).
            let display = match e["display"].as_str() {
                Some(want) => cx.displays().into_iter().find(|d| display_name(d.as_ref()).as_deref() == Some(want)),
                None => cx.primary_display(),
            };
            let at = n("x").zip(n("y")).map(|(x, y)| point(x, y)).filter(|at| display.as_ref().is_some_and(|d| d.bounds().contains(at)));
            let display = at.and(display).map(|d| d.id());
            if let Err(error) = self.detach_tab_sized(&tab.to_owned(), at, sized, display, window, cx) {
                tracing::warn!("cannot reopen the window of tab {tab}: {error}");
            }
        }
    }

    /// 놓은 자리가 메인 창 밖으로 DETACH_MARGIN 넘게 나갔는지입니다(창 안 좌표).
    pub(super) fn dropped_outside(at: Point<Pixels>, window: &Window) -> bool {
        let size = window.viewport_size();
        let m = px(DETACH_MARGIN);
        at.x < -m || at.y < -m || at.x > size.width + m || at.y > size.height + m
    }

    /// 창 안 좌표를 새 창을 여는 화면 좌표로 바꿉니다(새 창을 놓은 자리에 열 때).
    pub(super) fn screen_point(at: Point<Pixels>, window: &Window) -> Point<Pixels> {
        frame_origin(window) + at
    }
}

#[cfg(test)]
mod tests {
    // gpui 의 test 매크로가 #[test] 를 가리지 않게 쓰는 것만 가져옵니다.
    use super::{Point, Spot, point, px};

    #[test]
    fn a_point_in_one_window_is_found_in_a_window_on_another_monitor() {
        // 맥은 모든 모니터가 좌표 하나를 씁니다. 꺼낸 창은 왼쪽 모니터에, 메인 창은 주 모니터에 있습니다.
        let away: Spot = point(px(-1000.), px(400.)).into();
        let main: Spot = point(px(300.), px(100.)).into();
        assert_eq!(away.to(&main, point(px(1350.), px(-280.))), point(px(50.), px(20.)));
        assert_eq!(main.to(&away, point(px(50.), px(20.))), point(px(1350.), px(-280.)));
        assert_eq!(away.at(point(px(10.), px(20.))), point(px(-990.), px(420.)));
        // 윈도우는 모니터마다 배율이 다릅니다. shared 는 물리 픽셀입니다.
        let away = Spot { open: Point::default(), shared: point(px(1920.), px(0.)), scale: 1.5 };
        let main = Spot { open: Point::default(), shared: point(px(100.), px(60.)), scale: 1. };
        assert_eq!(away.to(&main, point(px(-1000.), px(40.))), point(px(320.), px(0.)));
        assert_eq!(main.to(&away, point(px(320.), px(0.))), point(px(-1000.), px(40.)));
    }
}

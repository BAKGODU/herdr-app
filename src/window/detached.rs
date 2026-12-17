//! HERDR 한국어 판: 탭을 다른 OS 창으로 떼어 냅니다(VS Code · Orca 의 창 밖으로 끌기).
//!
//! 떼어 낸 탭은 스페이스의 탭 목록에 그대로 있고(`Tab::detached`), 그 OS 창은 메인 `AppWindow` 가
//! 그 탭을 그려 줍니다. 터미널은 코어에서 그대로 돌고 화면만 옮겨 그립니다.
//! 창을 닫으면 탭이 메인 창으로 돌아옵니다. 앱을 다시 켜면 `detached.json`(앱 폴더)에 적어 둔 탭을 그 자리 · 크기의 창으로 다시 엽니다.
//!
//! 메인 창은 떼어 낸 탭을 그리지 않습니다. 그 탭이 골라지면(목록에서 고름 · 그 창에서 초점) 메인 창은
//! 보이던 탭을 그대로 두고 그 OS 창을 앞으로 가져옵니다(`keep_detached_out_of_main`).
//! 그 창에서 누른 단축키는 그 탭을 잠시 고른 탭으로 두고 메인 창의 명령으로 돌립니다(`in_detached`).

use super::*;

/// 창 밖으로 이만큼 더 나가서 놓아야 떼어 냅니다. 가장자리 바로 밖에서 놓은 것은 실수로 봅니다(Orca 와 같은 36px).
pub(super) const DETACH_MARGIN: f32 = 36.0;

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
        // 옮기거나 크기를 바꾸면 그 자리를 적어 두어, 다시 켤 때 같은 자리에 엽니다.
        cx.observe_window_bounds(window, |this: &mut Self, window, cx| {
            let (tab, bounds) = (this.tab.clone(), window.bounds());
            let _ = this.app.update(cx, |app, _| app.remember_detached_bounds(&tab, bounds));
        }).detach();
        // 창을 닫으면 탭을 메인 창으로 되돌립니다(터미널 · 대화는 끝내지 않음).
        let (back, id) = (app.clone(), tab.clone());
        window.on_window_should_close(cx, move |_, cx| {
            let _ = back.update(cx, |this, cx| this.attach_tab(&id, cx));
            true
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

    /// 떼어 낸 탭에서 키보드를 받을 터미널(그 탭의 초점 창)입니다.
    pub(super) fn detached_focus(&self, tab: &str) -> Option<FocusHandle> {
        let t = self.model.tab(tab)?;
        let pane = t.focused_pane().or_else(|| t.root.panes().first().map(|n| n.id.clone()))?;
        self.terms.get(&pane).map(|t| t.focus.clone())
    }

    /// 탭을 새 OS 창으로 떼어 냅니다. `at` 은 새 창의 화면 위치(없으면 메인 창 옆)입니다.
    /// 이미 떼어 낸 탭이면 그 창을 앞으로 가져옵니다.
    pub(super) fn detach_tab(&mut self, tab: &str, at: Option<Point<Pixels>>, window: &mut Window, cx: &mut Context<Self>) -> Result<(), String> {
        self.detach_tab_sized(tab, at, None, window, cx)
    }

    /// `size` 를 주면 그 크기로 엽니다(다시 켤 때 적어 둔 크기).
    pub(super) fn detach_tab_sized(&mut self, tab: &str, at: Option<Point<Pixels>>, sized: Option<Size<Pixels>>, window: &mut Window, cx: &mut Context<Self>) -> Result<(), String> {
        let Some(t) = self.model.tab(tab) else { return Err(format!("no tab {tab:?}")) };
        if t.detached {
            self.wake_detached(tab, cx);
            return Ok(());
        }
        let title = self.model.space_of(tab).map(|s| Model::tab_name(s, t)).unwrap_or_default();
        let main = window.bounds();
        let size = sized.unwrap_or_else(|| Self::new_window_size(main.size));
        let origin = at.unwrap_or(main.origin + point(px(48.0), px(48.0)));
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds { origin, size })),
            titlebar: Some(TitlebarOptions { title: Some(title.into()), appears_transparent: false, traffic_light_position: None }),
            window_decorations: Some(WindowDecorations::Server),
            app_id: Some(std::env::var("HERDR_APP_ID").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "herdr-app".into())),
            ..Default::default()
        };
        if let Some(t) = self.model.tab_mut(tab) {
            t.detached = true;
        }
        // 새 창은 지금 일(메인 창 갱신)이 끝난 뒤 엽니다. 새 창이 그릴 때 메인 창을 빌리기 때문입니다.
        // 그 탭의 초점 창(터미널)이 새 창에서 키보드를 받습니다.
        let app = cx.entity().downgrade();
        let focus = self.detached_focus(tab);
        let id = tab.to_owned();
        cx.defer(move |cx| {
            let opened = cx.open_window(options, |window, cx| {
                let view = cx.new(|cx| DetachedView::new(app.clone(), id.clone(), window, cx));
                if let Some(focus) = &focus {
                    window.focus(focus, cx);
                }
                view
            });
            let _ = app.update(cx, |this, cx| {
                match opened {
                    Ok(handle) => {
                        this.detached_bounds.insert(id.clone(), Bounds { origin, size });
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
        let handle = self.detached.remove(tab);
        // 그 창에 떠 있던 메뉴 · 확인 창은 메인 창으로 옮깁니다.
        for o in self.overlays.iter_mut().filter(|o| o.host.as_deref() == Some(tab)) {
            o.host = None;
        }
        if self.active_detached.as_deref() == Some(tab) {
            self.active_detached = None;
        }
        self.detached_bounds.remove(tab);
        self.save_detached();
        if let Some(t) = self.model.tab_mut(tab) {
            t.detached = false;
            let _ = match self.one_row_target(tab) {
                Some((main, pane)) if self.model.join_tab(tab, &pane, true) => self.model.select_tab(&main),
                _ => self.model.select_tab(tab),
            };
        }
        if let Some(handle) = handle {
            // 그 창이 닫히는 중이거나 지금 그리는 중일 수 있어, 이번 일이 끝난 뒤 닫습니다.
            cx.defer(move |cx| {
                let _ = handle.update(cx, |_, window, _| window.remove_window());
            });
        }
        self.publish(cx);
        cx.notify();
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
            self.model.active = before_space;
            if let Some(s) = self.model.space_mut(&space) {
                s.active = before_tab;
            }
        }
        self.keep_detached_out_of_main(false, cx);
        cx.notify();
    }

    /// 떼어 낸 탭의 OS 창에 그리는 것입니다. 창 머리(그룹 탭)는 늘 보이고, 맨 위 탭 줄로 올리지 않습니다.
    pub(super) fn render_detached(&mut self, tab: &str, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let background = c("background");
        let Some(t) = self.model.tab(tab).filter(|t| t.detached) else {
            return div().size_full().bg(background).into_any_element();
        };
        // 이 창이 앞에 있으면 그동안 여는 메뉴 · 확인 창은 이 창에 뜹니다.
        if window.is_window_active() {
            self.active_detached = Some(tab.to_owned());
        } else if self.active_detached.as_deref() == Some(tab) {
            self.active_detached = None;
        }
        // 이 창에서 키보드를 가진 터미널의 창을 초점 창으로 둡니다(메인 창의 render 와 같은 일).
        let clicked = t.root.panes().iter().map(|n| n.id.clone()).find(|id| self.terms.get(id).is_some_and(|t| t.focus.is_focused(window)));
        if let Some(id) = clicked
            && self.focused_pane.as_deref() != Some(id.as_str())
        {
            if let Some(t) = self.model.tab_mut(tab) {
                t.focus(&id);
            }
            self.focused_pane = Some(id);
            self.publish(cx);
        }
        let Some(t) = self.model.tab(tab) else { return div().size_full().bg(background).into_any_element() };
        let mut focused = HashSet::new();
        if let Some(p) = self.focused_pane.as_ref().filter(|p| t.root.find(p).is_some()) {
            if let Some(path) = t.root.path_to(p) {
                focused.extend(path);
            }
            focused.insert(p.clone());
        }
        let frame = self.pane_style().and_then(|style| pane_size::TabFrame::for_tab(style, t, false));
        let scope = corners::Scope::root(false, background);
        let mut rendered_dividers = HashSet::new();
        let tree = self.render_node(t.shown(), &focused, frame, scope, &mut rendered_dividers, cx);
        let overlays = self.render_overlays(Some(tab), window.viewport_size(), &mut rendered_dividers, cx);
        let (on_shell, on_command, on_press, release_tab) = (tab.to_owned(), tab.to_owned(), tab.to_owned(), tab.to_owned());
        let app = cx.entity().downgrade();
        let hint = self.drag_outside_hint(true);
        div()
            .id("herdr-detached")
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
                this.in_detached(&on_shell, w, cx, |this, w, cx| this.run_action(&id, w, cx));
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
            .child(tree)
            .children(overlays)
            // 끄는 포인터가 이 창 밖으로 나가면 놓았을 때 메인 창으로 되돌린다고 보입니다.
            .children(hint)
            // 이 창에서 시작한 끌기를 따라가고, 놓으면 받습니다(창 밖에 놓으면 메인 창으로 돌려보냄).
            .child(canvas(|_, _, _| {}, move |_, _, window, _| {
                let (size, origin) = (window.viewport_size(), Self::content_origin(window));
                let (moving, tab) = (app.clone(), release_tab.clone());
                window.on_mouse_event(move |ev: &MouseMoveEvent, phase, _, cx| {
                    if phase == DispatchPhase::Capture {
                        let _ = moving.update(cx, |this, cx| this.drag_in_detached(&tab, ev.position, origin, size, ev.pressed_button == Some(MouseButton::Left), cx));
                    }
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

    fn remember_detached_bounds(&mut self, tab: &str, bounds: Bounds<Pixels>) {
        if self.detached.contains_key(tab) {
            self.detached_bounds.insert(tab.to_owned(), bounds);
            self.save_detached();
        }
    }

    /// 떼어 낸 탭과 그 창의 자리 · 크기를 앱 폴더의 detached.json 에 적습니다.
    fn save_detached(&self) {
        let list: Vec<Value> = self.detached_bounds.iter().map(|(tab, b)| json!({
            "tab": tab, "x": f32::from(b.origin.x), "y": f32::from(b.origin.y), "width": f32::from(b.size.width), "height": f32::from(b.size.height),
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
            let at = n("x").zip(n("y")).map(|(x, y)| point(x, y));
            let sized = n("width").zip(n("height")).map(|(w, h)| size(w, h));
            if let Err(error) = self.detach_tab_sized(&tab.to_owned(), at, sized, window, cx) {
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

    /// 창 내용(제목 줄 아래)의 화면 위치입니다. 창 틀 위치에 제목 줄 높이(틀 높이 - 내용 높이)를 더합니다.
    pub(super) fn content_origin(window: &Window) -> Point<Pixels> {
        let b = window.bounds();
        b.origin + point(px(0.), (b.size.height - window.viewport_size().height).max(px(0.)))
    }

    /// 창 안 좌표를 화면 좌표로 바꿉니다(새 창을 놓은 자리에 열 때).
    pub(super) fn screen_point(at: Point<Pixels>, window: &Window) -> Point<Pixels> {
        window.bounds().origin + at
    }
}

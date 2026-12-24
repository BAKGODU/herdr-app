//! App-owned pane grips and drag gestures, independent of header mods.
use super::*;
use crate::layout::Edge;

pub(super) struct PaneDrag {
    pane: String,
    tab: String,
    /// HERDR 한국어 판: 탭 줄에서 끄는 탭(`tab.drag`)이면 그 탭 id 입니다. 이때 `pane` 은 비어 있습니다.
    from_tab: Option<String>,
    down: Point<Pixels>,
    moving: bool,
    pub(super) target: Option<(String, Option<Edge>)>,
    /// HERDR 한국어 판: 포인터가 창 머리(그룹 탭 줄) 위인지. 그때는 끌기 층이 가리지 않아, 머리가 놓을 자리(pane.drop_at)를 알립니다.
    over_header: bool,
    /// HERDR 한국어 판: 포인터가 탭의 창 위인지. 창 밖(맨 위 탭 줄 등)에서는 가리지 않아, 탭 줄의 그룹 탭이 놓을 자리를 알립니다.
    in_panes: bool,
    /// HERDR 한국어 판: 포인터가 끄는 창(OS 창) 밖으로 나갔으면 어느 쪽으로, 놓으면 떼어 낼 만큼(DETACH_MARGIN) 나갔는지입니다.
    outside: Option<Outside>,
    /// HERDR 한국어 판: 떼어 낸 창에서 끄는 탭이 메인 창 위에 있으면 그 자리(메인 창 좌표)입니다. 그동안 메인 창이 들어갈 자리를 보입니다.
    pub(super) over_main: Option<Point<Pixels>>,
    /// HERDR 한국어 판: 그때 포인터가 메인 창의 탭 줄 위에 머문 움직임 수입니다(0 이면 위가 아님).
    /// 탭 줄이 들어갈 자리를 세로줄로 보이므로, 그동안 메인 창은 큰 상자를 그리지 않습니다.
    on_bar: u32,
}

/// HERDR 한국어 판: 끄는 포인터가 OS 창 밖으로 나간 쪽과, 놓으면 떼어 내거나(메인 창) 되돌릴(떼어 낸 창) 만큼 나갔는지입니다.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Outside {
    edge: Edge,
    beyond: bool,
}

/// 창 안 좌표 `at` 이 크기 `size` 인 창 밖이면 가장 많이 나간 쪽입니다.
pub(super) fn outside_of(at: Point<Pixels>, size: Size<Pixels>) -> Option<Outside> {
    let over = [
        (Edge::Left, -at.x),
        (Edge::Right, at.x - size.width),
        (Edge::Top, -at.y),
        (Edge::Bottom, at.y - size.height),
    ];
    let (edge, by) = over.into_iter().max_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal))?;
    (by > px(0.)).then_some(Outside { edge, beyond: by > px(super::detached::DETACH_MARGIN) })
}

/// The outer quarter of a pane chooses its nearest edge; the middle swaps.
fn drop_zone(bounds: Bounds<Pixels>, at: Point<Pixels>) -> Option<Option<Edge>> {
    if !bounds.contains(&at) || bounds.size.width <= px(0.) || bounds.size.height <= px(0.) {
        return None;
    }
    let x = f32::from(at.x - bounds.origin.x) / f32::from(bounds.size.width);
    let y = f32::from(at.y - bounds.origin.y) / f32::from(bounds.size.height);
    let (distance, edge) = [(x, Edge::Left), (1. - x, Edge::Right), (y, Edge::Top), (1. - y, Edge::Bottom)]
        .into_iter().min_by(|a, b| a.0.total_cmp(&b.0)).unwrap();
    Some((distance < 0.25).then_some(edge))
}

/// HERDR 한국어 판: 탭을 끌 때는 창 어디에 놓아도 가장 가까운 가장자리에 붙입니다(가운데 바꾸기는 없음).
fn nearest_edge(bounds: Bounds<Pixels>, at: Point<Pixels>) -> Option<Edge> {
    if !bounds.contains(&at) || bounds.size.width <= px(0.) || bounds.size.height <= px(0.) {
        return None;
    }
    let x = f32::from(at.x - bounds.origin.x) / f32::from(bounds.size.width);
    let y = f32::from(at.y - bounds.origin.y) / f32::from(bounds.size.height);
    [(x, Edge::Left), (1. - x, Edge::Right), (y, Edge::Top), (1. - y, Edge::Bottom)]
        .into_iter().min_by(|a, b| a.0.total_cmp(&b.0)).map(|(_, edge)| edge)
}

/// The top row of a pane without a top header.
const STRIP: f32 = 18.;

fn top_strip(mut bounds: Bounds<Pixels>, row: f32, at: Point<Pixels>) -> bool {
    bounds.size.height = bounds.size.height.min(settings::z(row));
    bounds.contains(&at)
}

fn inherited_movable(root: &Node, id: &str) -> Option<bool> {
    root.path_to(id)?.iter().rev().find_map(|id| root.find(id)?.movable)
}

impl AppWindow {
    /// HERDR 한국어 판: 이 창을 지금 끄는 중인지(panes() 의 dragging).
    /// 맨 위 줄에서 탭을 끄는 중이면 그 탭의 창들이 끄는 창입니다.
    pub(super) fn pane_dragging(&self, pane: &str) -> bool {
        self.pane_drag.as_ref().is_some_and(|d| d.moving && (d.pane == pane
            || d.from_tab.as_ref().and_then(|t| self.model.tab(t)).is_some_and(|t| t.root.find(pane).is_some())))
    }

    /// HERDR 한국어 판: 포인터가 보이는 탭의 창 위인지입니다.
    fn in_panes(&self, at: Point<Pixels>) -> bool {
        let Some(tab) = self.model.active_tab() else { return false };
        let bounds = self.bounds.borrow();
        tab.shown().visible_blocks().into_iter().filter(|n| n.is_pane()).any(|n| bounds.get(&n.id).is_some_and(|b| b.contains(&at)))
    }

    /// HERDR 한국어 판: 포인터 아래의 창 머리(그룹 탭 줄)입니다. 머리가 있는 창만 셉니다(손잡이 줄보다 높은 머리).
    fn header_at(&self, at: Point<Pixels>) -> Option<String> {
        let tab = self.model.active_tab().filter(|t| t.zoomed.is_none())?;
        let bounds = self.bounds.borrow();
        let rows = self.pane_grip_rows.borrow();
        tab.shown().visible_blocks().into_iter().filter(|n| n.is_pane()).find_map(|n| {
            let row = rows.get(&n.id).copied().filter(|r| *r > STRIP)?;
            top_strip(*bounds.get(&n.id)?, row, at).then(|| n.id.clone())
        })
    }

    pub(super) fn pane_movable(&self, pane: &str) -> bool {
        let Some(tab) = self.model.active_tab() else { return false };
        if tab.zoomed.is_some() || tab.root.panes().len() < 2 || !tab.root.find(pane).is_some_and(Node::is_pane) {
            return false;
        }
        let owner = self.shown_chrome().visible_blocks().into_iter().find(|n| matches!(n.content(), Some(Content::Context { .. })));
        inherited_movable(&tab.root, pane)
            .or_else(|| owner.and_then(|n| inherited_movable(self.shown_chrome(), &n.id)))
            .unwrap_or(true)
    }

    pub(super) fn pane_grip(&self, pane: &str, header: Option<f32>, cx: &mut Context<Self>) -> Option<AnyElement> {
        let row = header.unwrap_or(STRIP).max(STRIP);
        self.pane_grip_rows.borrow_mut().insert(pane.to_owned(), row);
        // HERDR 한국어 판: 머리가 있는 창은 머리의 그룹 탭으로 끕니다(pane.drag). 손잡이는 머리가 없는 레이아웃에만 둡니다.
        if header.is_some() || !self.pane_movable(pane) { return None; }
        let dragging = self.pane_drag.as_ref().is_some_and(|d| d.pane == pane);
        if self.pane_grip_hover.as_deref() != Some(pane) && !dragging { return None; }
        let pane = pane.to_owned();
        Some(div().id(SharedString::from(format!("grip-{pane}")))
            .absolute().top(settings::z((row - 18.) / 2.)).left(relative(0.5)).ml(-settings::z(14.))
            .w(settings::z(28.)).h(settings::z(18.)).rounded(settings::z(4.))
            .bg(c("background").opacity(0.85))
            .hover(|s| s.bg(c("hover")))
            .flex().flex_col().items_center().justify_center().gap(settings::z(3.)).occlude()
            .group("pane-grip")
            .cursor(if dragging { CursorStyle::ClosedHand } else { CursorStyle::OpenHand })
            .on_mouse_down(MouseButton::Left, cx.listener(move |this, ev: &MouseDownEvent, _, cx| {
                this.pane_press(&pane, ev.position, cx);
                cx.stop_propagation();
            }))
            .children((0..2).map(|_| div().flex().gap(settings::z(3.)).children((0..3).map(|_| div().size(settings::z(2.)).rounded_full()
                .bg(if dragging { c("foreground") } else { c("dim") })
                .group_hover("pane-grip", |s| s.bg(c("foreground")))))))
            .into_any_element())
    }

    fn pane_hover(&mut self, at: Point<Pixels>, cx: &mut Context<Self>) {
        let hovered = self.model.active_tab().and_then(|tab| {
            let bounds = self.bounds.borrow();
            let rows = self.pane_grip_rows.borrow();
            tab.shown().visible_blocks().into_iter().find_map(|n| {
                let b = bounds.get(&n.id)?;
                let row = rows.get(&n.id).copied().unwrap_or(STRIP);
                (self.pane_movable(&n.id) && top_strip(*b, row, at)).then(|| n.id.clone())
            })
        });
        if hovered != self.pane_grip_hover {
            self.pane_grip_hover = hovered;
            cx.notify();
        }
    }

    pub(super) fn pane_press(&mut self, pane: &str, at: Point<Pixels>, cx: &mut Context<Self>) {
        // HERDR 한국어 판: 떼어 낸 탭의 창은 창이 하나여도 끕니다(끌어서 메인 창에 다시 넣거나 되돌리려고).
        let detached = self.model.tab_of(pane).is_some_and(|t| t.detached);
        if detached || self.pane_movable(pane) {
            let shown = self.model.active_tab().map(|t| t.id.clone()).unwrap_or_default();
            self.pane_drag = Some(PaneDrag {
                pane: pane.to_owned(), tab: shown, from_tab: None,
                down: at, moving: false, target: None, over_header: false, in_panes: false, outside: None, over_main: None, on_bar: 0,
            });
            cx.notify();
        }
    }

    /// HERDR 한국어 판: 탭 줄이 탭을 누를 때 부릅니다(`tab.drag`). 보이는 탭의 창에 놓으면 그 탭의 창을 그 가장자리에 붙입니다.
    /// 보이는 탭 자신은 창 밖으로 끌어 새 창으로 떼어 낼 때만 씁니다(자기 창에는 붙지 않음).
    /// 스페이스의 하나뿐인 탭은 떼면 메인 창에 보일 탭이 없어 끌지 않고, 다른 스페이스의 탭도 끌지 않습니다.
    /// 놓기 전까지는 아무것도 바꾸지 않습니다.
    pub(super) fn tab_press(&mut self, tab: &str, at: Point<Pixels>, cx: &mut Context<Self>) {
        let Some(shown) = self.model.active_tab() else { return };
        let same_space = self.model.space_of(tab).zip(self.model.space_of(&shown.id)).is_some_and(|(a, b)| a.id == b.id);
        if !same_space || (shown.id == tab && self.model.only_tab(shown)) {
            return;
        }
        self.pane_drag = Some(PaneDrag {
            pane: String::new(), tab: shown.id.clone(), from_tab: Some(tab.to_owned()),
            down: at, moving: false, target: None, over_header: false, in_panes: false, outside: None, over_main: None, on_bar: 0,
        });
        cx.notify();
    }

    pub(super) fn pane_target(&self, at: Point<Pixels>) -> Option<(String, Option<Edge>)> {
        let d = self.pane_drag.as_ref()?;
        // HERDR 한국어 판: 보이는 탭 자신을 끌 때는 자기 창에 붙을 자리가 없습니다(창 밖으로 떼어 내기만).
        if d.from_tab.as_deref() == Some(d.tab.as_str()) {
            return None;
        }
        let tab = self.model.active_tab().filter(|t| t.id == d.tab && t.zoomed.is_none())?;
        let bounds = self.bounds.borrow();
        let rows = self.pane_grip_rows.borrow();
        // HERDR 한국어 판: 떼어 낸 창에서 메인 창으로 끌어 온 것도 탭 하나로 다룹니다(창 가장자리에 나눠 붙거나 머리의 그룹에 들어감).
        let whole_tab = d.from_tab.is_some() || d.over_main.is_some();
        // HERDR 한국어 판: 그룹에 다른 창이 있으면 끄는 창 자신의 가장자리도 받습니다(그룹에서 빠져 옆 칸이 됨).
        let leaves = tab.root.group_of(&d.pane).is_some_and(|g| g.children().len() > 1);
        tab.shown().visible_blocks().into_iter().filter(|n| n.is_pane() && (n.id != d.pane || (leaves && !whole_tab)))
            .find_map(|n| {
                let b = *bounds.get(&n.id)?;
                let header = rows.get(&n.id).copied().unwrap_or(STRIP);
                // HERDR 한국어 판: 창 머리(그룹 탭 줄) 위면 그 그룹에 들어갑니다. 자리는 머리가 알린 pane.drop_at 입니다.
                let on_header = header > STRIP && top_strip(b, header, at);
                // HERDR 한국어 판: 떼어 낸 창에서 끌어 온 것은 그룹 탭처럼, 창 가운데면 그 그룹에 탭으로 들어가고
                // 바깥 4분의 1 이면 그쪽에 나눠 붙습니다(VS Code 와 같음). 한 줄 탭 레이아웃은 맨 위 창의 머리가 없어 가운데가 그 자리입니다.
                if d.over_main.is_some() {
                    return Some((n.id.clone(), if on_header { None } else { drop_zone(b, at)? }));
                }
                if whole_tab {
                    return Some((n.id.clone(), if on_header { None } else { Some(nearest_edge(b, at)?) }));
                }
                if n.id == d.pane {
                    // 자기 창은 머리(같은 그룹 안 순서 바꾸기)와 가장자리(그룹에서 빠짐)만 받습니다.
                    if on_header {
                        return Some((n.id.clone(), None));
                    }
                    return match drop_zone(b, at)? {
                        Some(edge) => Some((n.id.clone(), Some(edge))),
                        None => None,
                    };
                }
                // HERDR 한국어 판: 다른 창의 머리(그룹 탭 줄)에 놓으면 그 그룹에 들어갑니다.
                if top_strip(b, header, at) {
                    return Some((n.id.clone(), None));
                }
                Some((n.id.clone(), drop_zone(b, at)?))
            })
    }

    /// `origin` 은 그 창의 화면 위치입니다(창 밖으로 나가면 새 창이 열릴 자리를 화면 좌표로 보일 때 씀).
    fn pane_move(&mut self, at: Point<Pixels>, size: Size<Pixels>, origin: Point<Pixels>, pressed: bool, cx: &mut Context<Self>) {
        // HERDR 한국어 판: 떼어 낸 창에서 끄는 것은 그 창이 따라갑니다(drag_in_detached). 메인 창에는 탭 줄에 보이려고 넘긴 움직임만 옵니다.
        if pressed && self.pane_drag.as_ref().is_some_and(|d| self.drags_detached(d)) {
            return;
        }
        let Some(d) = self.pane_drag.as_mut() else { return };
        if !pressed {
            self.cancel_pane_drag(cx);
            return;
        }
        if !d.moving && (at.x - d.down.x).abs().max((at.y - d.down.y).abs()) < settings::z(4.) {
            return;
        }
        let started = !d.moving;
        d.moving = true;
        let target = self.pane_target(at);
        let over_header = self.header_at(at).is_some();
        let in_panes = self.in_panes(at);
        let d = self.pane_drag.as_mut().unwrap();
        d.target = target;
        d.over_header = over_header;
        d.in_panes = in_panes;
        d.outside = outside_of(at, size);
        // HERDR 한국어 판: 창 밖으로 충분히 나갔으면 놓았을 때 새 창이 열릴 자리에 반투명 창을 보입니다.
        if d.outside.is_some_and(|o| o.beyond) {
            let title = self.dragged_title();
            self.show_drag_ghost(origin + at, Self::new_window_size(size), title, cx);
        } else {
            self.hide_drag_ghost(cx);
        }
        // 창 밖에서는 맨 위 탭 줄이 알린 자리를 둡니다(탭 줄이 포인터가 나갈 때 지움).
        if !over_header && in_panes {
            self.pane_drop_at = None;
            self.pane_drop_tab = None;
            self.pane_drop_new = false;
        }
        // 끌기가 시작되면 mod 들이 panes() 의 dragging 을 보게 다시 알립니다.
        if started {
            self.publish(cx);
        }
        cx.notify();
    }

    pub(super) fn cancel_pane_drag(&mut self, cx: &mut Context<Self>) {
        self.hide_drag_ghost(cx);
        self.pane_drop_at = None;
        self.pane_drop_tab = None;
        self.pane_drop_new = false;
        if self.pane_drag.take().is_some_and(|d| d.moving) {
            self.publish(cx);
        }
        cx.notify();
    }

    fn pane_release(&mut self, at: Point<Pixels>, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let target = self.pane_target(at);
        let drop_at = self.pane_drop_at.take();
        self.pane_drop_tab = None;
        let drop_new = std::mem::take(&mut self.pane_drop_new);
        let Some(d) = self.pane_drag.take() else { return false };
        self.hide_drag_ghost(cx);
        if d.moving {
            self.publish(cx);
        }
        // HERDR 한국어 판: 메인 창 밖으로 DETACH_MARGIN 넘게 나가서 놓으면 그 자리에 새 OS 창으로 떼어 냅니다.
        // 탭 줄의 탭이면 탭째, 창 머리의 그룹 탭이면 그 창만(탭에 다른 창이 있으면 먼저 새 탭으로) 떼어 냅니다.
        if d.moving && Self::dropped_outside(at, window) {
            let screen = Self::screen_point(at, window);
            let result = match &d.from_tab {
                Some(tab) => self.detach_tab(tab, Some(screen), window, cx),
                None => match self.model.tab_of(&d.pane).map(|t| (t.id.clone(), t.root.panes().len())) {
                    Some((tab, 1)) => self.detach_tab(&tab, Some(screen), window, cx),
                    Some(_) => match self.model.pane_to_tab(&d.pane) {
                        Some(tab) => self.detach_tab(&tab, Some(screen), window, cx),
                        None => Err(format!("cannot move pane {:?} out of its tab", d.pane)),
                    },
                    None => Err(format!("no pane {:?}", d.pane)),
                },
            };
            if let Err(error) = result {
                self.command_error("pane.detach", &error, window, cx);
            }
            cx.notify();
            return true;
        }
        // HERDR 한국어 판: 창 밖(맨 위 탭 줄의 그룹 탭)에 놓았으면 탭 줄이 알린 자리로 그룹 안 순서를 바꿉니다.
        let in_bar = d.moving && d.from_tab.is_none() && !d.over_header && !self.in_panes(at);
        // HERDR 한국어 판: 탭 줄의 `새 탭으로` 칸에 놓았으면 그 창을 떼어 새 탭으로 열고 그 탭을 보입니다(pane.to_tab 과 같음).
        if in_bar && drop_new {
            if self.pane_movable(&d.pane) && self.model.pane_to_tab(&d.pane).is_some() {
                self.model.focus_pane(&d.pane);
                self.sync(window, cx);
            }
            self.restore_focus_later(window, cx);
            cx.notify();
            return true;
        }
        if let Some((member, after)) = drop_at.clone().filter(|(p, _)| in_bar && self.model.tab_of(p).is_some_and(|tab| tab.id == d.tab)) {
            if member != d.pane && self.pane_movable(&d.pane) && self.model.join_group(&d.pane, &member, after) {
                self.sync(window, cx);
            }
            self.restore_focus_later(window, cx);
            cx.notify();
            return true;
        }
        // HERDR 한국어 판: 창 머리(그룹 탭 줄)에 놓았으면 머리가 알린 자리(그 탭의 앞 · 뒤)에, 알린 자리가 없으면 그 그룹의 보이는 탭 뒤에 넣습니다.
        let header_place = match (&target, d.moving && d.over_header) {
            (Some((t, None)), true) => Some(drop_at.filter(|(p, _)| self.model.tab_of(p).is_some_and(|tab| tab.id == d.tab)).unwrap_or_else(|| (t.clone(), true))),
            _ => None,
        };
        if let (Some(from), Some((member, after))) = (d.from_tab.as_ref(), header_place.as_ref()) {
            if self.model.join_tab(from, member, *after) {
                self.sync(window, cx);
            }
            self.restore_focus_later(window, cx);
            cx.notify();
            return true;
        }
        if let (None, Some((member, after))) = (d.from_tab.as_ref(), header_place.as_ref()) {
            if *member != d.pane && self.pane_movable(&d.pane) && self.model.join_group(&d.pane, member, *after) {
                self.sync(window, cx);
            }
            self.restore_focus_later(window, cx);
            cx.notify();
            return true;
        }
        // HERDR 한국어 판: 탭을 창 밖(탭 줄 등)에서 놓거나 움직이지 않았으면, 탭 줄이 고르기 · 순서 바꾸기를 하도록 넘깁니다.
        if let Some(from) = d.from_tab {
            let Some((target, Some(edge))) = target.filter(|_| d.moving) else {
                cx.notify();
                return false;
            };
            if self.model.merge_tab(&from, &target, edge) {
                self.sync(window, cx);
            }
            self.restore_focus_later(window, cx);
            cx.notify();
            return true;
        }
        if !d.moving {
            cx.notify();
            return true;
        }
        // HERDR 한국어 판: 자기 창의 가장자리에 놓으면 그룹의 다른 창을 기준으로 옮겨, 그룹에서 빠져 옆 칸이 됩니다.
        let target = target.and_then(|(target, edge)| {
            if target != d.pane {
                return Some((target, edge));
            }
            let group = self.model.tab_of(&d.pane)?.root.group_of(&d.pane)?;
            let sibling = group.children().iter().find(|c| c.id != d.pane)?.id.clone();
            Some((sibling, edge))
        });
        if self.pane_movable(&d.pane)
            && let Some((target, edge)) = target
            && self.model.move_pane(&d.pane, &target, edge)
        {
            self.sync(window, cx);
        }
        self.restore_focus_later(window, cx);
        cx.notify();
        true
    }

    /// HERDR 한국어 판: 떼어 낸 창(`tab`)에서 끌던 창 · 탭을 놓았습니다. 메인 창 위면 보인 자리에 넣습니다.
    /// 어느 창에도 안 놓고 그 창 밖으로 DETACH_MARGIN 넘게 나갔으면 미리보기 창이 보인 자리에 둡니다
    /// (탭째면 그 창을 옮기고, 탭의 창 하나면 그 창만 새 창으로 엽니다). 그 창 안에서 놓으면 끌기만 끝냅니다.
    /// 그 창의 탭 줄에 놓으면 그 자리로 순서를 바꿉니다(창 가장자리로 나누기는 하지 않음). 무언가 했으면 true 입니다.
    pub(super) fn release_in_detached(&mut self, tab: &str, at: Point<Pixels>, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let Some(d) = self.pane_drag.as_ref() else { return false };
        let mine = d.from_tab.as_deref() == Some(tab) || self.model.tab_of(&d.pane).is_some_and(|t| t.id == tab);
        if !mine {
            return false;
        }
        let d = self.pane_drag.take().expect("checked above");
        self.hide_drag_ghost(cx);
        let drop_at = self.pane_drop_at.take();
        let beside = self.pane_drop_tab.take();
        self.pane_drop_new = false;
        self.publish(cx);
        if d.moving && d.over_main.is_some() {
            self.drop_into_main(tab, d, drop_at, beside, cx);
            return true;
        }
        // 그 창의 탭 줄에 놓았으면 탭 줄이 알린 자리로 옮깁니다(그 창 안의 순서 바꾸기).
        if d.moving && d.outside.is_none()
            && let Some((member, after)) = drop_at
            && self.model.tab_of(&member).is_some_and(|t| t.id == tab)
            && self.model.join_group(&d.pane, &member, after)
        {
            self.on_main_later(cx, |this, window, cx| this.sync(window, cx));
            self.publish(cx);
            cx.notify();
            return true;
        }
        if !d.moving || !Self::dropped_outside(at, window) {
            cx.notify();
            return false;
        }
        let screen = detached::Spot::of(window).at(at);
        let panes = self.model.tab(tab).map_or(0, |t| t.root.panes().len());
        if d.from_tab.is_some() || panes <= 1 {
            Self::move_detached(tab, screen, window, self, cx);
        } else if let Some(new) = self.model.pane_to_tab(&d.pane) {
            self.on_main_later(cx, move |this, window, cx| {
                if let Err(error) = this.detach_tab(&new, Some(screen), window, cx) {
                    this.command_error("pane.detach", &error, window, cx);
                }
            });
        }
        cx.notify();
        true
    }

    /// 떼어 낸 창을 놓은 자리(`screen`, 왼쪽 위)로 옮깁니다. 창을 옮길 수 없는 플랫폼(리눅스)은 메인 창으로 되돌립니다.
    #[cfg(any(target_os = "macos", windows))]
    fn move_detached(_tab: &str, screen: Point<Pixels>, window: &mut Window, _this: &mut Self, cx: &mut Context<Self>) {
        drag_ghost::move_window(window, screen, cx);
    }

    #[cfg(not(any(target_os = "macos", windows)))]
    fn move_detached(tab: &str, _screen: Point<Pixels>, _window: &mut Window, this: &mut Self, cx: &mut Context<Self>) {
        this.attach_tab(tab, cx);
    }

    /// HERDR 한국어 판: 끄는 포인터가 OS 창 밖으로 충분히 나가면 끄는 창의 테두리를 강조합니다(글은 두지 않음).
    /// 새 창이 열릴 자리는 반투명 창(src/window/drag_ghost.rs)이, 메인 창으로 끌어 온 것은 메인 창의 들어갈 자리가 보입니다.
    pub(super) fn drag_outside_hint(&self, detached: bool) -> Option<AnyElement> {
        let d = self.pane_drag.as_ref().filter(|d| d.moving && d.outside.is_some_and(|o| o.beyond))?;
        if d.over_main.is_some() || detached != self.drags_detached(d) {
            return None;
        }
        Some(div().absolute().inset_0().border_2().border_color(c("accent")).into_any_element())
    }

    /// HERDR 한국어 판: 떼어 낸 창에서 끄는 탭이 메인 창 위인데 붙을 자리가 없으면(한 줄 탭 레이아웃이 아님) 메인 창 전체를 강조합니다.
    /// 놓으면 메인 창의 탭으로 돌아갑니다.
    fn main_drop_hint(&self) -> Option<AnyElement> {
        self.pane_drag.as_ref().filter(|d| d.moving && d.over_main.is_some() && d.target.is_none())?;
        let accent = c("accent");
        Some(div().absolute().inset_0().border_2().border_color(accent).bg(accent.opacity(0.06)).into_any_element())
    }

    /// HERDR 한국어 판: 한 줄 탭 레이아웃이면, 메인 창에서 붙을 자리가 없는 곳(탭 줄 · 사이드바)에 놓은 것은
    /// 보이는 탭의 초점 창 그룹에 넣습니다(따로 탭이 되어 탭 줄이 두 줄이 되지 않게).
    pub(super) fn main_join_target(&self) -> Option<(String, Option<Edge>)> {
        if !self.one_row_tabs() {
            return None;
        }
        let tab = self.model.active_tab().filter(|t| !t.detached && t.zoomed.is_none())?;
        let shown = tab.shown();
        let visible: Vec<&str> = shown.visible_blocks().into_iter().filter(|n| n.is_pane()).map(|n| n.id.as_str()).collect();
        let pane = tab.focused.as_deref().filter(|p| visible.contains(p)).or_else(|| visible.first().copied())?;
        Some((pane.to_owned(), None))
    }

    /// HERDR 한국어 판: 떼어 낸 창에서 시작한 끌기인지입니다.
    fn drags_detached(&self, d: &PaneDrag) -> bool {
        d.from_tab.as_deref().and_then(|t| self.model.tab(t)).or_else(|| self.model.tab_of(&d.pane)).is_some_and(|t| t.detached)
    }

    /// HERDR 한국어 판: 떼어 낸 창에서 끄는 포인터를 메인 창의 탭 줄에도 알립니다. 누른 창 밖에서는 다른 창이 포인터를 받지 못하기 때문입니다.
    /// 탭 줄은 창을 끌 때처럼 포인터 아래의 탭 앞 · 뒤를 들어갈 자리로 보이고 앱에 알립니다(pane.drop_at).
    /// 탭 줄을 벗어나면 한 번 더 창 밖 자리를 보내 그 표시를 지웁니다.
    fn tell_main_bar(&mut self, over_main: Option<Point<Pixels>>, cx: &mut Context<Self>) {
        let bar = self.pane_style().and_then(|s| s.header.as_ref()).and_then(|h| h.lift_to.as_deref())
            .and_then(|id| self.bounds.borrow().get(id).copied());
        let on = over_main.filter(|p| bar.is_some_and(|b| b.contains(p)));
        let Some(d) = self.pane_drag.as_mut() else { return };
        let was = d.on_bar;
        d.on_bar = if on.is_some() { was + 1 } else { 0 };
        if on.is_none() && was == 0 {
            return;
        }
        let event = MouseMoveEvent { position: on.unwrap_or(point(px(-1.), px(-1.))), pressed_button: Some(MouseButton::Left), modifiers: Modifiers::default() };
        // 메인 창의 이벤트 처리가 이 AppWindow 를 빌리므로 이번 일이 끝난 뒤 보냅니다.
        let main = self.main_window;
        cx.defer(move |cx| {
            let _ = main.update(cx, |_, window, cx| window.dispatch_event(PlatformInput::MouseMove(event), cx));
        });
    }

    /// HERDR 한국어 판: 끄는 탭 · 창의 이름입니다(미리보기 창의 머리에 씀). 창이면 창 이름, 없으면 그 탭 이름입니다.
    pub(super) fn dragged_title(&self) -> String {
        let Some(d) = self.pane_drag.as_ref() else { return String::new() };
        let tab = d.from_tab.as_deref().and_then(|t| self.model.tab(t)).or_else(|| self.model.tab_of(&d.pane));
        let pane = (d.from_tab.is_none()).then(|| tab.and_then(|t| t.root.find(&d.pane)).and_then(|n| n.title.clone())).flatten();
        pane.filter(|s| !s.trim().is_empty())
            .or_else(|| tab.and_then(|t| self.model.space_of(&t.id).map(|s| Model::tab_name(s, t))))
            .unwrap_or_default()
    }

    /// HERDR 한국어 판: 떼어 낸 창(`tab`)에서 그 탭의 창 · 탭을 끄는 동안의 움직임입니다. 그 창 밖으로 나갔는지와,
    /// 메인 창 위에 있으면 메인 창의 어느 자리에 들어갈지(창 가장자리 · 창 머리 · 한 줄 탭이면 초점 창 그룹)를 봅니다.
    /// 어느 창 위도 아니면 놓았을 때 창이 놓일 자리에 미리보기 창을 보입니다. `spot` 은 그 창 내용의 화면 위치입니다.
    pub(super) fn drag_in_detached(&mut self, tab: &str, at: Point<Pixels>, spot: impl Into<detached::Spot>, size: Size<Pixels>, pressed: bool, cx: &mut Context<Self>) {
        let spot = spot.into();
        let mine = self.pane_drag.as_ref().is_some_and(|d| d.from_tab.as_deref() == Some(tab) || self.model.tab_of(&d.pane).is_some_and(|t| t.id == tab));
        if !mine {
            return;
        }
        if !pressed {
            return self.cancel_pane_drag(cx);
        }
        let d = self.pane_drag.as_mut().expect("checked above");
        if !d.moving && (at.x - d.down.x).abs().max((at.y - d.down.y).abs()) < settings::z(4.) {
            return;
        }
        let started = !d.moving;
        d.moving = true;
        let outside = outside_of(at, size);
        // 화면 위치를 메인 창 좌표로 바꿔, 메인 창 안이면 그 자리를 둡니다.
        let main_at = spot.to(&self.main_spot, at);
        let over_main = (outside.is_some() && main_at.x >= px(0.) && main_at.y >= px(0.) && main_at.x <= self.main_size.width && main_at.y <= self.main_size.height).then_some(main_at);
        let d = self.pane_drag.as_mut().expect("checked above");
        d.outside = outside;
        d.over_main = over_main;
        let (target, over_header) = match over_main {
            Some(p) => (self.pane_target(p).or_else(|| self.main_join_target()), self.header_at(p).is_some()),
            None => (None, false),
        };
        let d = self.pane_drag.as_mut().expect("checked above");
        let changed = started || d.target != target || d.over_header != over_header;
        d.target = target;
        d.over_header = over_header;
        self.tell_main_bar(over_main, cx);
        let d = self.pane_drag.as_ref().expect("checked above");
        let whole = d.from_tab.is_some() || self.model.tab(tab).is_none_or(|t| t.root.panes().len() <= 1);
        if over_main.is_none() && outside.is_some_and(|o| o.beyond) {
            let size = if whole { self.detached_bounds.get(tab).map(|p| p.bounds.size) } else { None }
                .unwrap_or_else(|| Self::new_window_size(self.main_size));
            let title = self.dragged_title();
            self.show_drag_ghost(spot.at(at), size, title, cx);
        } else {
            self.hide_drag_ghost(cx);
        }
        if started {
            self.publish(cx);
        }
        if changed || over_main.is_some() || outside.is_some() {
            cx.notify();
        }
    }

    /// HERDR 한국어 판: 떼어 낸 창(`tab`)에서 끈 탭 · 창을 메인 창에 넣습니다. 탭에 창이 여럿인데 그중 하나를 끌었으면 그 창만 새 탭으로 떼어 넣습니다.
    /// `drop_at` 은 메인 창의 탭 줄이 알린 자리(그 탭과 앞 · 뒤)이고, 있으면 거기에 넣습니다.
    /// 창 가장자리면 그쪽에 나눠 붙고(merge_tab), 창 머리면 그 그룹에 들어가며(join_tab), 자리가 없거나 합칠 수 없으면(다른 스페이스) 탭으로 되돌립니다.
    /// 탭이 여럿인 탭 줄이 알린 자리(`beside`: 그 탭과 앞 · 뒤)면 다른 탭의 그룹에 넣지 않고 그 자리에 따로 탭으로 둡니다.
    fn drop_into_main(&mut self, tab: &str, d: PaneDrag, drop_at: Option<(String, bool)>, beside: Option<(String, bool)>, cx: &mut Context<Self>) {
        let panes = self.model.tab(tab).map_or(0, |t| t.root.panes().len());
        let from = if d.from_tab.is_some() || panes <= 1 { Some(tab.to_owned()) } else { self.model.pane_to_tab(&d.pane) };
        let Some(from) = from else { return self.attach_tab(tab, cx) };
        if let Some((next, after)) = beside.filter(|(next, _)| d.on_bar > 0 && self.model.tab(next).is_some_and(|t| !t.detached))
            && self.model.place_tab(&from, &next, after)
        {
            if from == tab {
                self.reattach(tab, false, cx);
            } else {
                self.model.select_tab(&from);
                self.on_main_later(cx, |this, window, cx| {
                    this.sync(window, cx);
                    this.restore_focus(window, cx);
                });
            }
            self.publish(cx);
            cx.notify();
            return;
        }
        let on_bar = drop_at.filter(|(member, _)| d.on_bar > 0 && self.model.tab_of(member).is_some_and(|t| !t.detached));
        let merged = match (&on_bar, &d.target, d.over_header) {
            (Some((member, after)), ..) => self.model.join_tab(&from, member, *after),
            (None, Some((target, None)), _) | (None, Some((target, _)), true) => self.model.join_tab(&from, target, true),
            (None, Some((target, Some(edge))), false) => self.model.merge_tab(&from, target, *edge),
            _ => false,
        };
        if merged {
            // 합친 탭은 사라지므로 그 창은 메인 창이 다음에 맞출 때 닫힙니다(keep_detached_out_of_main).
            self.on_main_later(cx, |this, window, cx| {
                this.sync(window, cx);
                this.restore_focus(window, cx);
            });
        } else if from == tab {
            self.attach_tab(tab, cx);
        } else {
            self.model.select_tab(&from);
            self.on_main_later(cx, |this, window, cx| this.sync(window, cx));
        }
        self.publish(cx);
        cx.notify();
    }

    pub(super) fn pane_drag_layer(&self, cx: &mut Context<Self>) -> AnyElement {
        // HERDR 한국어 판: 창 머리 위에서는 머리가 들어갈 자리를 세로줄로 보여, 큰 상자를 그리지 않습니다.
        // 떼어 낸 창에서 끌어 온 것이 탭 줄 위면 탭 줄이 세로줄로 보입니다. 탭 줄이 답하기 전의 첫 움직임에도 그리지 않습니다(깜박임).
        let preview = self.pane_drag.as_ref().filter(|d| !d.over_header || d.over_main.is_some())
            .filter(|d| d.on_bar == 0 || (d.on_bar > 2 && self.pane_drop_at.is_none() && self.pane_drop_tab.is_none())).and_then(|d| d.target.as_ref()).and_then(|(id, edge)| {
            let mut b = *self.bounds.borrow().get(id)?;
            match edge {
                Some(Edge::Left) => b.size.width /= 2.,
                Some(Edge::Right) => { b.size.width /= 2.; b.origin.x += b.size.width; }
                Some(Edge::Top) => b.size.height /= 2.,
                Some(Edge::Bottom) => { b.size.height /= 2.; b.origin.y += b.size.height; }
                None => {}
            }
            Some(div().absolute().left(b.origin.x).top(b.origin.y).w(b.size.width).h(b.size.height)
                .bg(c("accent").opacity(0.18)).border_2().border_color(c("accent")).into_any_element())
        });
        let this = cx.entity().downgrade();
        // HERDR 한국어 판: 탭을 끄는 중에는 창 위에 있을 때만 가립니다. 탭 줄 위에서는 탭 줄이 놓기를 받습니다.
        // 창 머리 위에서도 가리지 않아, 머리의 그룹 탭이 포인터를 받아 놓을 자리(pane.drop_at)를 알립니다.
        // 창을 끌 때도 창 밖(맨 위 탭 줄 등)에서는 가리지 않아, 탭 줄의 그룹 탭이 놓을 자리를 알립니다.
        let covering = self.pane_drag.as_ref().is_some_and(|d| !d.over_header && (if d.from_tab.is_none() { d.in_panes } else { d.target.is_some() }));
        div().id("pane-drag-layer").absolute().inset_0()
            .when(covering, |d| d.occlude().cursor(CursorStyle::ClosedHand))
            .children(preview).children(self.drag_outside_hint(false)).children(self.main_drop_hint()).child(canvas(
            |_, _, _| {},
            move |_, _, window, _| {
                let t = this.clone();
                let size = window.viewport_size();
                window.on_mouse_event(move |ev: &MouseMoveEvent, phase, window, cx| {
                    if phase == DispatchPhase::Capture {
                        let origin = detached::frame_origin(window);
                        let _ = t.update(cx, |this, cx| {
                            this.pane_hover(ev.position, cx);
                            this.pane_move(ev.position, size, origin, ev.pressed_button == Some(MouseButton::Left), cx);
                        });
                    }
                });
                let t = this.clone();
                window.on_mouse_event(move |ev: &MouseUpEvent, phase, window, cx| {
                    if phase == DispatchPhase::Capture && ev.button == MouseButton::Left
                        && t.update(cx, |this, cx| this.pane_release(ev.position, window, cx)).unwrap_or(false)
                    { cx.stop_propagation(); }
                });
            },
        ).absolute().size_full()).into_any_element()
    }
}

#[cfg(test)]
mod tests {
    use super::{Outside, STRIP, drop_zone, inherited_movable, nearest_edge, outside_of, top_strip};

    /// HERDR 한국어 판: 끄는 포인터가 창 밖으로 나간 쪽과, 떼어 낼 만큼(36px 넘게) 나갔는지입니다.
    #[test]
    fn the_pointer_outside_the_window_says_which_side_and_how_far() {
        use gpui::{point, px, size};
        let s = size(px(400.), px(300.));
        assert_eq!(outside_of(point(px(200.), px(150.)), s), None);
        assert_eq!(outside_of(point(px(420.), px(150.)), s), Some(Outside { edge: Edge::Right, beyond: false }));
        assert_eq!(outside_of(point(px(470.), px(150.)), s), Some(Outside { edge: Edge::Right, beyond: true }));
        assert_eq!(outside_of(point(px(100.), px(-50.)), s), Some(Outside { edge: Edge::Top, beyond: true }));
        assert_eq!(outside_of(point(px(-10.), px(310.)), s), Some(Outside { edge: Edge::Bottom, beyond: false }));
    }
    use crate::layout::{Axis, Content, Edge, Node};
    use gpui::{Bounds, point, px, size};
    #[test]
    fn zones_are_relative_to_the_pane_and_outside_cancels() {
        let b = Bounds::new(point(px(100.), px(200.)), size(px(800.), px(400.)));
        for (x, y, expected) in [(500., 400., Some(None)), (110., 400., Some(Some(Edge::Left))),
            (890., 400., Some(Some(Edge::Right))), (500., 210., Some(Some(Edge::Top))),
            (500., 590., Some(Some(Edge::Bottom))), (99., 400., None)] {
            assert_eq!(drop_zone(b, point(px(x), px(y))), expected);
        }
    }
    #[test]
    fn a_dragged_tab_takes_the_nearest_edge_anywhere_in_the_pane() {
        let b = Bounds::new(point(px(100.), px(200.)), size(px(800.), px(400.)));
        // HERDR 한국어 판: 가운데도 가장 가까운 가장자리이고, 창 밖은 없습니다.
        for (x, y, expected) in [(480., 400., Some(Edge::Left)), (520., 400., Some(Edge::Right)),
            (500., 250., Some(Edge::Top)), (500., 560., Some(Edge::Bottom)), (99., 400., None)] {
            assert_eq!(nearest_edge(b, point(px(x), px(y))), expected);
        }
    }

    #[test]
    fn hover_strip_is_only_the_panes_top_edge() {
        let b = Bounds::new(point(px(100.), px(200.)), size(px(800.), px(400.)));
        assert!(top_strip(b, STRIP, point(px(110.), px(201.))));
        assert!(!top_strip(b, STRIP, point(px(110.), px(250.))));
        assert!(!top_strip(b, STRIP, point(px(99.), px(201.))));
        assert!(!top_strip(b, STRIP, point(px(500.), px(199.))));
        // A 40px top header is the whole row.
        assert!(top_strip(b, 40., point(px(110.), px(235.))));
        assert!(!top_strip(b, 40., point(px(110.), px(245.))));
    }
    #[test]
    fn movable_uses_the_nearest_explicit_ancestor() {
        let mut root = Node::container("root", Axis::Row, vec![Node::container("inner", Axis::Column,
            vec![Node::block("pane", Content::Terminal { terminal: "t1".into() })])]);
        assert_eq!(inherited_movable(&root, "pane"), None);
        root.movable = Some(false);
        assert_eq!(inherited_movable(&root, "pane"), Some(false));
        root.find_mut("inner").unwrap().movable = Some(true);
        assert_eq!(inherited_movable(&root, "pane"), Some(true));
    }
}

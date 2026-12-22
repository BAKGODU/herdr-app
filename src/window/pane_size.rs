//! Geometry for panes that aren't drawn: programs starting, and tabs that are hidden.
//! Layout metrics are shared with the renderer; normal resize still handles pixel rounding.

use super::*;
use crate::layout::Header;

pub(super) fn node_border(n: &Node, focused: bool) -> Option<&Line> {
    n.focus.as_ref().filter(|_| focused).and_then(|f| f.border.as_ref()).or(n.border.as_ref())
}

pub(super) fn padding(n: &Node) -> (f32, f32) {
    n.padding.map_or((0.0, 0.0), |p| p.axes())
}

#[derive(Clone, Copy)]
pub(super) struct TabFrame<'a> {
    pub(super) style: &'a PaneFrame,
    show_focus: bool,
    /// HERDR 한국어 판: 스페이스의 하나뿐인 탭(확대하지 않음)이면 그 탭의 배치입니다. 머리를 뺄지(`hide_alone` · `lift_to`) 여기서 봅니다.
    lone_root: Option<&'a Node>,
}

impl<'a> TabFrame<'a> {
    /// `only_tab`: 스페이스에 탭이 이것 하나뿐인지(`Model::only_tab`).
    pub(super) fn for_tab(style: &'a PaneFrame, tab: &'a Tab, only_tab: bool) -> Option<Self> {
        Self::new(style, tab.root.panes().len(), tab.shown(), (only_tab && tab.zoomed.is_none()).then_some(&tab.root))
    }

    pub(super) fn new(style: &'a PaneFrame, panes: usize, shown: &Node, lone_root: Option<&'a Node>) -> Option<Self> {
        let split = panes > 1;
        (style.lone || split).then_some(Self {
            style,
            show_focus: style.focus_lone.unwrap_or(true) || (split && !shown.is_pane()),
            lone_root,
        })
    }

    /// HERDR 한국어 판: `pane` 에 그리는 머리입니다. 하나뿐인 탭에서 `lift_to` 머리는 맨 위에 닿은 칸에 없고(맨 위 탭 줄이 그림),
    /// `hide_alone` 머리는 탭을 나누지 않았을 때 없습니다.
    pub(super) fn header_for(self, pane: &str) -> Option<&'a Header> {
        let h = self.style.header.as_ref()?;
        let gone = self.lone_root.is_some_and(|root| if h.lift_to.is_some() { root.touches_top(pane) } else { h.hide_alone && root.single_unit() });
        (!gone).then_some(h)
    }

    pub(super) fn border(self, focused: bool) -> Option<&'a Line> {
        if focused && self.show_focus {
            self.style.focus.as_ref().or(self.style.border.as_ref())
        } else {
            self.style.border.as_ref()
        }
    }
}

pub(super) fn header_height(header: &Header) -> f32 {
    header.height.unwrap_or(HEADER_HEIGHT)
}

pub(super) fn gap(n: &Node, frame: Option<&PaneFrame>) -> f32 {
    n.gap.or(frame.and_then(|f| f.gap)).unwrap_or(0.0)
}

pub(super) fn separator_width(n: &Node, gap: f32) -> f32 {
    gap + n.divider.as_ref().map_or(0.0, |line| line.width)
}

pub(super) fn weight(n: &Node) -> f32 {
    match n.size {
        Some(Span::Px { .. }) => 0.0,
        Some(Span::Weight { weight }) => weight,
        None => 1.0,
    }
}

fn inset(size: Size<Pixels>, x: f32, y: f32) -> Size<Pixels> {
    gpui::size((size.width - px(x)).max(px(0.0)), (size.height - px(y)).max(px(0.0)))
}

fn content_size(n: &Node, size: Size<Pixels>, focused: bool, zoom: f32) -> Size<Pixels> {
    let border = node_border(n, focused).map_or(0.0, |line| line.width);
    let (y, x) = padding(n);
    inset(size, 2.0 * (x + border) * zoom, 2.0 * (y + border) * zoom)
}

/// Flex shares after fixed siblings, gaps and min/max constraints.
fn shares(children: &[&Node], available: f32, zoom: f32) -> Vec<f32> {
    let mut sizes = vec![0.0; children.len()];
    let mut pending = Vec::new();
    let mut left = available;
    for (i, n) in children.iter().enumerate() {
        match n.size {
            Some(Span::Px { px }) => {
                sizes[i] = (px * zoom).max(n.min.unwrap_or(0.0) * zoom).min(n.max.unwrap_or(f32::INFINITY) * zoom);
                left -= sizes[i];
            }
            _ => pending.push(i),
        }
    }
    let total_weight = pending.iter().map(|&i| weight(children[i])).sum::<f32>().max(f32::EPSILON);
    let initial_free = left.max(0.0);
    while !pending.is_empty() {
        let total = pending.iter().map(|&i| weight(children[i])).sum::<f32>().max(f32::EPSILON);
        // Grow factors stay normalized to the original siblings after an item freezes.
        let free = left.max(0.0).min(initial_free * (total / total_weight));
        let mut violations = Vec::new();
        for &i in &pending {
            let n = children[i];
            let share = free * weight(n) / total;
            sizes[i] = share.min(n.max.unwrap_or(f32::INFINITY) * zoom).max(n.min.unwrap_or(0.0) * zoom);
            violations.push((i, sizes[i] - share));
        }
        let total_violation = violations.iter().map(|(_, violation)| violation).sum::<f32>();
        if total_violation == 0.0 { break; }
        for (i, violation) in violations {
            if (total_violation > 0.0 && violation <= 0.0) || (total_violation < 0.0 && violation >= 0.0) { continue; }
            left -= sizes[i];
            pending.retain(|&j| j != i);
        }
    }
    sizes
}

fn block_bounds(n: &Node, bounds: Bounds<Pixels>, target: &str, frame: Option<&PaneFrame>, focused: &HashSet<String>, zoom: f32) -> Option<Bounds<Pixels>> {
    if n.hidden { return None; }
    let border = node_border(n, focused.contains(&n.id)).map_or(0.0, |line| line.width) * zoom;
    let mut origin = bounds.origin + point(px(border), px(border));
    let size = inset(bounds.size, 2.0 * border, 2.0 * border);
    if n.content().is_some() {
        return (n.id == target).then_some(Bounds::new(origin, size));
    }
    let (y, x) = padding(n);
    origin += point(px(x * zoom), px(y * zoom));
    let size = content_size(n, bounds.size, focused.contains(&n.id), zoom);
    match &n.kind {
        Kind::Row { children } | Kind::Column { children } => {
            let row = n.axis() == Some(Axis::Row);
            let children: Vec<_> = children.iter().filter(|n| !n.hidden).collect();
            let separator = separator_width(n, gap(n, frame)) * zoom;
            let available = f32::from(if row { size.width } else { size.height }) - separator * children.len().saturating_sub(1) as f32;
            for (child, span) in children.iter().zip(shares(&children, available, zoom)) {
                let size = if row { gpui::size(px(span), size.height) } else { gpui::size(size.width, px(span)) };
                if let Some(bounds) = block_bounds(child, Bounds::new(origin, size), target, frame, focused, zoom) { return Some(bounds); }
                if row { origin.x += px(span + separator); } else { origin.y += px(span + separator); }
            }
            None
        }
        Kind::Stack { header, .. } => {
            let height = header.as_ref().map_or(0.0, header_height) * zoom;
            if header.as_ref().is_some_and(|h| !h.bottom()) { origin.y += px(height); }
            block_bounds(n.active_child()?, Bounds::new(origin, inset(size, 0.0, height)), target, frame, focused, zoom)
        }
        _ => None,
    }
}

fn pane_size(n: &Node, size: Size<Pixels>, target: &str, frame: Option<TabFrame<'_>>, focused: &HashSet<String>, zoom: f32) -> Option<Size<Pixels>> {
    let bounds = block_bounds(n, Bounds::new(Point::default(), size), target, frame.map(|f| f.style), focused, zoom)?;
    let n = n.find(target)?;
    let (y, x) = padding(n);
    let mut size = inset(bounds.size, 2.0 * x * zoom, 2.0 * y * zoom);
    if let Some(frame) = frame.filter(|_| n.is_pane()) {
        let border = frame.border(focused.contains(&n.id)).map_or(0.0, |line| line.width) * zoom;
        let header = frame.header_for(target).filter(|h| !h.hover()).map_or(0.0, header_height) * zoom;
        size = inset(size, 2.0 * border, 2.0 * border + header);
    }
    Some(size)
}

#[cfg(test)]
mod tests {
    use super::{TabFrame, pane_size};
    use crate::layout::{Axis, Content, Line, Node, PaneFrame};
    use crate::model::Tab;
    use gpui::px;
    use serde_json::json;
    use std::collections::HashSet;

    #[test]
    fn a_single_pane_uses_the_resting_border_and_keeps_its_header() {
        let mut style: PaneFrame = serde_json::from_value(json!({
            "lone": true,
            "focus_lone": false,
            "focus": { "width": 3, "color": "accent" },
            "header": { "height": 10, "content": { "mod": "pane" } }
        })).unwrap();
        let tab = Tab::new("tab", "", "a", "t1");
        let size = gpui::size(px(100.), px(80.));
        let focused = HashSet::from(["a".into()]);
        let inner = |frame: TabFrame<'_>| pane_size(&tab.root, size, "a", Some(frame), &focused, 1.).unwrap();

        let frame = TabFrame::new(&style, 1, tab.shown(), None).unwrap();
        assert!(frame.border(true).is_none());
        assert_eq!(inner(frame), gpui::size(px(100.), px(70.)));

        style.border = Some(Line { width: 3., color: "border".into() });
        let frame = TabFrame::new(&style, 1, tab.shown(), None).unwrap();
        assert_eq!(frame.border(true).unwrap().color, "border");
        assert_eq!(inner(frame), gpui::size(px(94.), px(64.)));

        style.focus_lone = None;
        let frame = TabFrame::new(&style, 1, tab.shown(), None).unwrap();
        assert_eq!(frame.border(true).unwrap().color, "accent");
        assert_eq!(inner(frame), gpui::size(px(94.), px(64.)));
    }

    #[test]
    fn the_focus_line_can_show_only_in_an_unzoomed_split() {
        let mut style: PaneFrame = serde_json::from_value(json!({
            "focus_lone": false,
            "focus": { "width": 3, "color": "accent" }
        })).unwrap();
        let mut tab = Tab::new("tab", "", "a", "t1");
        let other = Node::block("b", Content::Terminal { terminal: "t2".into() });
        assert!(tab.root.split("a", Axis::Row, other, "row".into()));
        let size = gpui::size(px(100.), px(80.));
        let focused = HashSet::from(["a".into()]);
        let inner = |shown: &Node, frame: TabFrame<'_>| pane_size(shown, size, "a", Some(frame), &focused, 1.).unwrap();

        let frame = TabFrame::new(&style, 2, tab.shown(), None).unwrap();
        assert_eq!(frame.border(true).unwrap().color, "accent");
        assert!(frame.border(false).is_none());
        assert_eq!(inner(tab.shown(), frame), gpui::size(px(44.), px(74.)));

        tab.zoomed = Some("a".into());
        let frame = TabFrame::new(&style, 2, tab.shown(), None).unwrap();
        assert!(frame.border(true).is_none());
        assert_eq!(inner(tab.shown(), frame), size);

        style.focus_lone = None;
        let frame = TabFrame::new(&style, 2, tab.shown(), None).unwrap();
        assert_eq!(frame.border(true).unwrap().color, "accent");
        assert_eq!(inner(tab.shown(), frame), gpui::size(px(94.), px(74.)));
    }

    // HERDR 한국어 판: hide_alone 머리는 하나뿐이고 나누지 않은 탭에서만 빠지고, 그 높이만큼 터미널이 커집니다.
    #[test]
    fn a_hide_alone_header_goes_only_while_the_tab_is_alone() {
        let style: PaneFrame = serde_json::from_value(json!({
            "lone": true,
            "header": { "height": 10, "content": { "mod": "pane" }, "hide_alone": true }
        })).unwrap();
        let tab = Tab::new("tab", "", "a", "t1");
        let size = gpui::size(px(100.), px(80.));
        let focused = HashSet::from(["a".into()]);
        let inner = |frame: TabFrame<'_>| pane_size(&tab.root, size, "a", Some(frame), &focused, 1.).unwrap();

        let alone = TabFrame::new(&style, 1, tab.shown(), Some(&tab.root)).unwrap();
        assert!(alone.header_for("a").is_none());
        assert_eq!(inner(alone), size);

        let shared = TabFrame::new(&style, 1, tab.shown(), None).unwrap();
        assert!(shared.header_for("a").is_some());
        assert_eq!(inner(shared), gpui::size(px(100.), px(70.)));
    }

    // HERDR 한국어 판: lift_to 머리는 하나뿐인 탭에서 맨 위에 닿은 칸만 빠집니다(위아래로 나눈 아래 칸은 남음).
    #[test]
    fn a_lift_to_header_goes_only_from_panes_on_the_top_edge() {
        let style: PaneFrame = serde_json::from_value(json!({
            "lone": true,
            "header": { "height": 10, "content": { "mod": "pane" }, "lift_to": "tabs" }
        })).unwrap();
        let mut tab = Tab::new("tab", "", "a", "t1");
        assert!(tab.root.split("a", Axis::Row, Node::block("b", Content::Terminal { terminal: "t2".into() }), "row".into()));
        assert!(tab.root.split("b", Axis::Column, Node::block("c", Content::Terminal { terminal: "t3".into() }), "col".into()));
        assert!(tab.root.touches_top("a") && tab.root.touches_top("b") && !tab.root.touches_top("c"));
        let lone = TabFrame::new(&style, 3, tab.shown(), Some(&tab.root)).unwrap();
        assert!(lone.header_for("a").is_none() && lone.header_for("b").is_none());
        assert!(lone.header_for("c").is_some());
        let shared = TabFrame::new(&style, 3, tab.shown(), None).unwrap();
        assert!(["a", "b", "c"].iter().all(|p| shared.header_for(p).is_some()));
    }
}

/// The tab area and the cell size.
type Geometry = (Size<Pixels>, Size<Pixels>);

/// Whether hidden tabs fit the window: the geometry seen at the last tick, and
/// whether they were sized for it.
#[derive(Default)]
pub(super) enum HiddenFit {
    #[default]
    Unknown,
    Seen(Geometry),
    Done(Geometry),
}

impl AppWindow {
    /// HERDR 한국어 판: `tabs` 는 이 탭이 들어간 뒤 그 스페이스의 메인 창 탭 수입니다(`Space::main_tabs`, 하나뿐이고 나누지 않았으면 머리가 없을 수 있음).
    pub(super) fn initial_size(&self, root: &Node, pane: &str, tabs: usize, window: &Window) -> Option<(u16, u16)> {
        let focused = root.path_to(pane)?.into_iter().collect();
        self.displayed_size(root, root.panes().len(), pane, &focused, (tabs == 1).then_some(root), window)
    }

    /// The grid `pane` gets when `tab` is the one shown.
    pub(super) fn shown_size(&self, tab: &Tab, pane: &str, window: &Window) -> Option<(u16, u16)> {
        let focused = tab.focused_pane().and_then(|f| tab.root.path_to(&f)).unwrap_or_default().into_iter().collect();
        let lone = (self.model.only_tab(tab) && tab.zoomed.is_none()).then_some(&tab.root);
        self.displayed_size(tab.shown(), tab.root.panes().len(), pane, &focused, lone, window)
    }

    /// `shown`: the tree on screen; `panes`: how many the tab has (its frame needs more than one, or `lone`).
    /// `lone`: 스페이스의 하나뿐인 탭(확대 안 함)이면 그 배치입니다(`TabFrame::header_for`).
    fn displayed_size(&self, shown: &Node, panes: usize, pane: &str, focused: &HashSet<String>, lone: Option<&Node>, window: &Window) -> Option<(u16, u16)> {
        let (context, area) = self.context_area()?;
        let frame = match context.content() {
            Some(Content::Context { pane: Some(frame), .. }) => TabFrame::new(frame, panes, shown, lone),
            _ => None,
        };
        let zoom = settings::zoom();
        // The absolute bounds canvas already excludes the context border (padding box).
        let (y, x) = padding(context);
        let size = inset(area, 2.0 * x * zoom, 2.0 * y * zoom);
        let size = pane_size(shown, size, pane, frame, focused, zoom)?;
        Some(crate::terminal::grid_size(size, crate::terminal::cell_size(window)))
    }

    /// Use the full split layout even if it has never been drawn unzoomed.
    pub(super) fn unzoomed_neighbor(&self, tab: &Tab, from: &str, dir: &str) -> Option<String> {
        let (context, area) = self.context_area()?;
        let frame = match context.content() {
            Some(Content::Context { pane: Some(frame), .. }) if frame.lone || tab.root.panes().len() > 1 => Some(frame),
            _ => None,
        };
        let zoom = settings::zoom();
        let (y, x) = padding(context);
        let origin = self.bounds.borrow().get(&context.id)?.origin + point(px(x * zoom), px(y * zoom));
        let bounds = Bounds::new(origin, inset(area, 2.0 * x * zoom, 2.0 * y * zoom));
        let focused = tab.root.path_to(from)?.into_iter().collect();
        let geometry = |id: &str| block_bounds(&tab.root, bounds, id, frame, &focused, zoom);
        let candidates = tab.root.visible_blocks().into_iter().filter(|n| n.is_pane() && n.id != from)
            .filter_map(|n| Some((n.id.clone(), geometry(&n.id)?)));
        nearest(geometry(from)?, dir, candidates, &self.pane_history)
    }

    /// The block tabs show in, and the area it was last drawn with.
    fn context_area(&self) -> Option<(&Node, Size<Pixels>)> {
        let context = self.shown_chrome().visible_blocks().into_iter().find(|n| matches!(n.content(), Some(Content::Context { .. })))?;
        let size = self.bounds.borrow().get(&context.id)?.size;
        (size.width > px(0.0) && size.height > px(0.0)).then_some((context, size))
    }

    /// Terminals in hidden tabs keep the size they last had on screen, so a tab shown
    /// after the window changed size draws its old screens, then jumps once the programs
    /// redraw. Once the window settles (the same at two ticks), they are sized as their
    /// panes would be, so the programs redraw out of sight.
    pub(super) fn fit_hidden_tabs(&mut self, window: &Window, cx: &App) {
        let Some((_, area)) = self.context_area() else { return };
        let cell = crate::terminal::cell_size(window);
        let now = (area, cell);
        match self.hidden_fit {
            HiddenFit::Done(g) if g == now => return,
            HiddenFit::Seen(g) if g == now => self.hidden_fit = HiddenFit::Done(now),
            _ => {
                self.hidden_fit = HiddenFit::Seen(now);
                return;
            }
        }
        let scale = window.scale_factor();
        let active = self.model.active_tab().map(|t| t.id.clone());
        // HERDR 한국어 판: 떼어 낸 탭은 그 창에 그려지며 크기가 맞춰지므로 메인 창 크기로 맞추지 않습니다.
        for tab in self.model.tabs().filter(|t| Some(&t.id) != active.as_ref() && !t.detached) {
            for pane in tab.shown().panes() {
                if let Some(t) = self.terms.get(&pane.id)
                    && let Some((cols, rows)) = self.shown_size(tab, &pane.id, window)
                {
                    t.view.read(cx).fit(cols, rows, cell, scale);
                }
            }
        }
    }
}

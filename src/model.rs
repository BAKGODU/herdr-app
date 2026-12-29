//! The app's shared world, the same for every layout: spaces, each with
//! tabs (named pieces of work), each tab holding its terminals and
//! how they're split. Plus which pane has focus and agent attention (done vs
//! seen) with Herdr's rollup. Pure data; the window drives it.

use crate::layout::{Axis, Content, Node};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};

/// A named piece of work in a space: its terminals and how they're split.
#[derive(Clone, Debug)]
pub struct Tab {
    pub id: String,
    pub name: String,
    /// The arrangement: a row/column tree of terminal blocks. Its id is the tab's.
    pub root: Node,
    pub focused: Option<String>,
    /// Panes focused before, most recent last: closing the focused pane goes back.
    pub before: Vec<String>,
    pub zoomed: Option<String>,
    /// Put away (ms since the epoch): out of the lists, still running. Comes
    /// back when it's shown or one of its agents needs the person.
    pub settled: Option<u64>,
    /// HERDR 한국어 판: 다른 OS 창에 떼어 낸 탭인지입니다(src/window/detached.rs). 저장하지 않아 다시 켜면 메인 창으로 돌아옵니다.
    /// 메인 창은 그리지 않고, 탭 줄 · 탭 순환 · 하나뿐인 탭 판정에서 빠집니다.
    pub detached: bool,
    /// Fields of its document entry this build doesn't read (a newer build's),
    /// written back as they were.
    pub rest: serde_json::Map<String, serde_json::Value>,
}

/// A place to work, plus the folder its new terminals start in.
#[derive(Clone, Debug)]
pub struct Space {
    pub id: String,
    /// The name someone gave it; empty: named after where its first
    /// terminal is (Herdr's way, `Model::space_name`).
    pub name: String,
    pub folder: String,
    /// The machine its terminals run on (`hc machine ls`); None: this one.
    pub machine: Option<String>,
    pub tabs: Vec<Tab>,
    /// The selected tab.
    pub active: Option<String>,
    /// Fields of its document entry this build doesn't read (a newer build's),
    /// written back as they were.
    pub rest: serde_json::Map<String, serde_json::Value>,
}

/// A closed space, so opening it again doesn't ask for its name.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Recent {
    pub name: String,
    pub folder: String,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Alert {
    /// Needs the person (blocked or error).
    Blocked,
    /// Finished while the person wasn't looking.
    Done,
}

/// What core and the user's attention say about one terminal.
#[derive(Clone, Debug, Default)]
pub struct Agent {
    /// The program's 7501 word (working, idle, done, blocked, error), if it reports.
    pub word: Option<String>,
    /// The agent's name from its 7501 report (`app`), e.g. "claude-code".
    pub app: Option<String>,
    /// Whether the person has seen it since it last stopped working.
    pub seen: bool,
    /// Core's turn counter: goes up each time it stops working.
    pub turn: u64,
    /// The last turn a person looked at on any client (`herdr.seen`, docs/labels.md).
    /// None: no client shares it yet, so `seen` decides.
    pub seen_turn: Option<u64>,
    /// Bumped on every state change (for "most recent" ordering).
    pub seq: u64,
    /// When the state last changed, ms since the epoch (0: not since the app started).
    pub since: u64,
}

#[derive(Default)]
pub struct Model {
    pub spaces: Vec<Space>,
    /// The selected space.
    pub active: Option<String>,
    pub recent: Vec<Recent>,
    /// Each pane's live folder, for its display name.
    pub pane_folders: BTreeMap<String, String>,
    pub agents: HashMap<String, Agent>,
    seq: u64,
    /// Where each terminal works now: its repo (worktrees included) and branch.
    pub folder_info: HashMap<String, FolderInfo>,
    /// HERDR 한국어 판: 대화 탭(chat mod 창 id) → 그 대화를 돌리는 중계 터미널 주소입니다. 창이 틱마다 채웁니다.
    pub relays: BTreeMap<String, String>,
}

/// Herdr's attention priority: blocked > done > working > idle > nothing.
pub fn priority(status: Option<&str>) -> u8 {
    match status {
        Some("blocked") => 4,
        Some("done") => 3,
        Some("working") => 2,
        Some("idle") => 1,
        _ => 0,
    }
}

impl Tab {
    /// A tab with one terminal pane.
    pub fn new(id: &str, name: &str, pane_id: &str, address: &str) -> Tab {
        Tab::with_pane(id, name, pane(pane_id, address))
    }

    /// A tab with one pane (a terminal or a mod).
    pub fn with_pane(id: &str, name: &str, pane: Node) -> Tab {
        Tab {
            id: id.to_owned(),
            name: name.to_owned(),
            focused: Some(pane.id.clone()),
            before: Vec::new(),
            root: Node::container(id, Axis::Row, vec![pane]),
            zoomed: None,
            settled: None,
            detached: false,
            rest: Default::default(),
        }
    }

    /// Focuses a pane and remembers the one it leaves. A zoomed tab shows the
    /// pane it focuses, never a hidden one.
    pub fn focus(&mut self, pane: &str) {
        // HERDR 한국어 판: 그룹(겹친 칸) 안에 가려진 창이면 그 창이 보이게 합니다.
        self.root.reveal(pane);
        if self.zoomed.is_some() {
            self.zoomed = Some(pane.to_owned());
        }
        if let Some(old) = self.focused.take().filter(|o| o != pane) {
            self.before.retain(|p| *p != old && p != pane);
            self.before.push(old);
            if self.before.len() > 32 {
                self.before.remove(0);
            }
        }
        self.focused = Some(pane.to_owned());
    }

    /// The focused pane, else the first one.
    pub fn focused_pane(&self) -> Option<String> {
        self.focused.clone().filter(|p| self.root.find(p).is_some()).or_else(|| self.root.panes().first().map(|n| n.id.clone()))
    }

    /// What's drawn: only the zoomed pane when one is zoomed.
    pub fn shown(&self) -> &Node {
        self.zoomed.as_deref().and_then(|z| self.root.find(z)).unwrap_or(&self.root)
    }
}

impl Space {
    pub fn tab(&self, id: &str) -> Option<&Tab> {
        self.tabs.iter().find(|c| c.id == id)
    }

    /// The selected tab, else the first.
    /// HERDR 한국어 판: 떼어 낸 탭은 메인 창이 보이지 않으므로, 고른 탭이 아니면 첫 탭 대신 떼어 내지 않은 첫 탭입니다.
    pub fn active_tab(&self) -> Option<&Tab> {
        self.active.as_deref().and_then(|a| self.tab(a)).or_else(|| self.tabs.iter().find(|t| !t.detached))
    }

    /// HERDR 한국어 판: 메인 창의 탭 수입니다. 다른 OS 창에 떼어 낸 탭은 메인 창 탭 줄에 없으므로 세지 않습니다.
    pub fn main_tabs(&self) -> usize {
        self.tabs.iter().filter(|t| !t.detached).count()
    }

    fn select(&mut self, ctx: &str) {
        if self.tab(ctx).is_some() {
            self.active = Some(ctx.to_owned());
        }
    }
}

impl Model {
    pub fn fresh_id(&mut self, prefix: &str) -> String {
        use std::hash::{BuildHasher, Hasher};
        let random = || std::collections::hash_map::RandomState::new().build_hasher().finish();
        format!("{prefix}{:016x}{:016x}", random(), random())
    }

    pub fn fresh_id_on(&mut self, prefix: &str, machine: Option<&str>) -> String {
        crate::mirror::qualify(&self.fresh_id(prefix), machine)
    }

    /// Machine blocks have one order on every screen; order inside each stays shared.
    pub fn order_spaces(&mut self) {
        self.spaces.sort_by(|a, b| a.machine.cmp(&b.machine));
    }

    pub fn move_space(&mut self, id: &str, index: usize) -> bool {
        self.order_spaces();
        let Some(from) = self.spaces.iter().position(|s| s.id == id) else { return false };
        let machine = self.spaces[from].machine.clone();
        let first = self.spaces.iter().position(|s| s.machine == machine).unwrap();
        let last = self.spaces.iter().rposition(|s| s.machine == machine).unwrap();
        let to = index.saturating_sub(1).clamp(first, last);
        let space = self.spaces.remove(from);
        self.spaces.insert(to, space);
        true
    }

    /// Moves a tab within its space (1 = first). Only a tab id: not `space_of`, which also
    /// finds the space of a pane or container, and those have no place in `tabs`.
    pub fn move_tab(&mut self, id: &str, index: usize) -> bool {
        let Some((p, from)) = self.spaces.iter_mut().find_map(|p| p.tabs.iter().position(|c| c.id == id).map(|from| (p, from))) else { return false };
        let tab = p.tabs.remove(from);
        let to = index.saturating_sub(1).min(p.tabs.len());
        p.tabs.insert(to, tab);
        true
    }

    /// HERDR 한국어 판: 탭 `id` 를 같은 스페이스의 탭 `next` 바로 앞 · 뒤로 옮깁니다. 스페이스가 다르면 그대로 두고 false 입니다.
    pub fn place_tab(&mut self, id: &str, next: &str, after: bool) -> bool {
        let Some(p) = self.spaces.iter_mut().find(|p| p.tabs.iter().any(|c| c.id == id)) else { return false };
        if id == next || !p.tabs.iter().any(|c| c.id == next) { return false; }
        let from = p.tabs.iter().position(|c| c.id == id).unwrap();
        let tab = p.tabs.remove(from);
        let to = p.tabs.iter().position(|c| c.id == next).unwrap() + usize::from(after);
        p.tabs.insert(to, tab);
        true
    }

    /// Moves a tab `by` places, skipping settled tabs as `tab.next` does, wrapping at
    /// either end.
    pub fn shift_tab(&mut self, id: &str, by: i64) -> bool {
        let Some(p) = self.spaces.iter().find(|p| p.tabs.iter().any(|c| c.id == id)) else { return false };
        let shown: Vec<_> = p.tabs.iter().enumerate().filter(|(_, c)| (c.settled.is_none() && !c.detached) || c.id == id).map(|(i, _)| i).collect();
        let from = shown.iter().position(|&i| p.tabs[i].id == id).unwrap();
        let n = shown.len() as i64;
        let to = shown[(from as i64 + by.rem_euclid(n)).rem_euclid(n) as usize];
        self.move_tab(id, to + 1)
    }

    pub fn active_index(&self) -> Option<usize> {
        let id = self.active.as_deref()?;
        self.spaces.iter().position(|p| p.id == id).or((!self.spaces.is_empty()).then_some(0))
    }

    pub fn active_space(&self) -> Option<&Space> {
        self.active_index().map(|i| &self.spaces[i])
    }

    pub fn active_tab(&self) -> Option<&Tab> {
        self.active_space()?.active_tab()
    }

    pub fn space(&self, id: &str) -> Option<&Space> {
        self.spaces.iter().find(|p| p.id == id)
    }

    pub fn space_mut(&mut self, id: &str) -> Option<&mut Space> {
        self.spaces.iter_mut().find(|p| p.id == id)
    }

    pub fn tabs(&self) -> impl Iterator<Item = &Tab> {
        self.spaces.iter().flat_map(|p| p.tabs.iter())
    }

    pub fn tab(&self, id: &str) -> Option<&Tab> {
        self.tabs().find(|c| c.id == id)
    }

    pub fn tab_mut(&mut self, id: &str) -> Option<&mut Tab> {
        self.spaces.iter_mut().flat_map(|p| p.tabs.iter_mut()).find(|c| c.id == id)
    }

    /// The space holding a tab or a node inside one.
    pub fn space_of(&self, node: &str) -> Option<&Space> {
        self.spaces.iter().find(|p| p.tabs.iter().any(|c| c.id == node || c.root.find(node).is_some()))
    }

    /// HERDR 한국어 판: 스페이스에 탭이 이것 하나뿐인지입니다. 그때 `lift_to` 머리는 맨 위에 닿은 칸에서,
    /// `hide_alone` 머리는 나누지 않은 탭에서 빠지고, 맨 위 탭 줄이 그룹 탭을 그립니다.
    pub fn only_tab(&self, tab: &Tab) -> bool {
        !tab.detached && self.space_of(&tab.id).is_some_and(|s| s.main_tabs() == 1)
    }

    /// The tab holding a node (pane, container).
    pub fn tab_of(&self, node: &str) -> Option<&Tab> {
        self.tabs().find(|c| c.root.find(node).is_some())
    }

    fn tab_of_mut(&mut self, node: &str) -> Option<&mut Tab> {
        self.spaces.iter_mut().flat_map(|p| p.tabs.iter_mut()).find(|c| c.root.find(node).is_some())
    }

    /// Adds a space at the end and selects it.
    /// What a space is called: its name, else its first terminal's checkout
    /// (a worktree's own folder; outside git its folder), as Herdr names workspaces.
    pub fn space_name(&self, p: &Space, home: &str) -> String {
        if !p.name.is_empty() {
            return p.name.clone();
        }
        let first = p.tabs.iter().flat_map(|c| c.root.terminals()).next();
        let folder = first
            .and_then(|n| n.terminal().and_then(|a| self.folder_info.get(a)).map(|f| f.top.clone()).or_else(|| self.pane_folders.get(&n.id).cloned()))
            .unwrap_or_else(|| p.folder.clone());
        folder_name(&folder, home)
    }

    /// What a tab is called: its name, else its place in its space (1, 2, ...).
    pub fn tab_name(p: &Space, c: &Tab) -> String {
        if !c.name.is_empty() {
            return c.name.clone();
        }
        (p.tabs.iter().position(|x| x.id == c.id).unwrap_or(0) + 1).to_string()
    }

    pub fn add_space(&mut self, id: &str, name: &str, folder: &str, ctx: Tab) {
        self.insert_space(id, name, folder, ctx, true);
    }

    /// Adds a space without showing it; with no space shown yet, it is shown.
    pub fn add_space_unshown(&mut self, id: &str, name: &str, folder: &str, ctx: Tab) {
        self.insert_space(id, name, folder, ctx, false);
    }

    /// HERDR 한국어 판: 탭 없이 빈 스페이스를 추가합니다. 사람이 연 새 스페이스 · 폴더는 셸을 띄우지 않습니다.
    pub fn add_empty_space(&mut self, id: &str, name: &str, folder: &str, machine: Option<String>, show: bool) {
        let show = show || self.active_index().is_none();
        self.spaces.push(Space { id: id.to_owned(), name: name.to_owned(), folder: folder.to_owned(), machine, tabs: vec![], active: None, rest: Default::default() });
        self.recent.retain(|r| r.name != name);
        if show {
            self.active = Some(id.to_owned());
        }
    }

    fn insert_space(&mut self, id: &str, name: &str, folder: &str, ctx: Tab, show: bool) {
        let show = show || self.active_index().is_none();
        let active = Some(ctx.id.clone());
        self.spaces.push(Space { id: id.to_owned(), name: name.to_owned(), folder: folder.to_owned(), machine: None, tabs: vec![ctx], active, rest: Default::default() });
        self.recent.retain(|r| r.name != name);
        if show {
            self.active = Some(id.to_owned());
        }
    }

    /// Adds a tab after the space's selected one and selects it (not the space).
    pub fn add_tab(&mut self, space: &str, ctx: Tab) -> bool {
        self.insert_tab(space, ctx, true)
    }

    /// Adds a tab at the end of the space, so several keep their order; its selected tab stays.
    pub fn add_tab_unselected(&mut self, space: &str, ctx: Tab) -> bool {
        self.insert_tab(space, ctx, false)
    }

    fn insert_tab(&mut self, space: &str, ctx: Tab, select: bool) -> bool {
        let Some(p) = self.space_mut(space) else { return false };
        if !select {
            p.tabs.push(ctx);
            return true;
        }
        let at = p.active.as_deref().and_then(|a| p.tabs.iter().position(|c| c.id == a)).map_or(p.tabs.len(), |i| i + 1);
        p.active = Some(ctx.id.clone());
        p.tabs.insert(at, ctx);
        true
    }

    /// Splits `target` (a pane) with a new terminal pane and focuses it.
    pub fn split(&mut self, target: &str, axis: Axis, new_pane: &str, address: &str) -> bool {
        self.split_with(target, axis, pane(new_pane, address))
    }

    pub fn split_terminal_unfocused(&mut self, target: &str, axis: Axis, new_pane: &str, address: &str) -> bool {
        self.insert_split(target, axis, pane(new_pane, address), false)
    }

    /// Splits a pane with any block: a terminal, or a mod (a viewer beside the shell).
    pub fn split_with(&mut self, target: &str, axis: Axis, block: Node) -> bool {
        self.insert_split(target, axis, block, true)
    }

    /// HERDR 한국어 판: `pane` 이 든 행 · 열의 칸 너비를 같게 맞춥니다(VS Code 의 옆에 열기처럼).
    pub fn even_beside(&mut self, pane: &str) -> bool {
        self.tab_of_mut(pane).is_some_and(|c| c.root.even_around(pane))
    }

    fn insert_split(&mut self, target: &str, axis: Axis, block: Node, focus: bool) -> bool {
        let machine = self.space_of(target).and_then(|s| s.machine.clone());
        let container = self.fresh_id_on("s", machine.as_deref());
        let new_pane = block.id.clone();
        let Some(c) = self.tab_of_mut(target) else { return false };
        // HERDR 한국어 판: 그룹 안의 창을 나누면 그룹 옆에 새 칸이 생깁니다(VS Code 의 편집기 그룹 나누기).
        let anchor = c.root.group_of(target).map(|g| g.id.clone()).unwrap_or_else(|| target.to_owned());
        if !c.root.split(&anchor, axis, block, container) {
            return false;
        }
        if focus {
            c.zoomed = None;
            c.focus(&new_pane);
        }
        true
    }

    /// Rearranges existing panes in one tab without changing their terminal addresses.
    /// No edge swaps their places; an edge places the source beside the target.
    pub fn move_pane(&mut self, source: &str, target: &str, edge: Option<crate::layout::Edge>) -> bool {
        if source == target {
            return false;
        }
        let Some(tab) = self.tab_of(source) else { return false };
        if !tab.root.find(source).is_some_and(Node::is_pane) || !tab.root.find(target).is_some_and(Node::is_pane) {
            return false;
        }
        let mut root = tab.root.clone();
        if let Some(edge) = edge {
            use crate::layout::Edge;
            // HERDR 한국어 판: 대상이 그룹 안이면 그 그룹 옆에 붙입니다. 옮기는 창이 빠져 빈 그룹은 지웁니다.
            let anchor = root.group_of(target).map(|g| g.id.clone()).unwrap_or_else(|| target.to_owned());
            let mut pane = root.remove(source).unwrap();
            root.tidy();
            pane.size = None;
            let axis = if matches!(edge, Edge::Left | Edge::Right) { Axis::Row } else { Axis::Column };
            let machine = self.space_of(source).and_then(|s| s.machine.clone());
            let container = self.fresh_id_on("s", machine.as_deref());
            if !root.split(&anchor, axis, pane, container) {
                return false;
            }
            if matches!(edge, Edge::Left | Edge::Top) {
                root.swap(source, &anchor);
            }
        } else {
            // HERDR 한국어 판: 가운데에 놓으면 그 창의 그룹에 탭으로 넣습니다(자리 바꾸기는 pane.swap).
            return self.join_group(source, target, true);
        }
        let tab = self.tab_of_mut(source).unwrap();
        tab.root = root;
        tab.focus(source);
        true
    }

    /// HERDR 한국어 판: 같은 스페이스의 다른 탭(`source`)에 있는 창을 모두 `target` 창의 `edge` 쪽에 붙이고, 그 탭은 목록에서 뺍니다.
    /// 창 id · 터미널 주소가 그대로라 터미널과 모드 창(대화 탭)은 다시 띄우지 않고 이어집니다. 붙인 줄의 칸 너비는 같게 맞춥니다.
    pub fn merge_tab(&mut self, source: &str, target: &str, edge: crate::layout::Edge) -> bool {
        use crate::layout::Edge;
        let Some(into) = self.tab_of(target).filter(|t| t.root.find(target).is_some_and(Node::is_pane)).map(|t| t.id.clone()) else { return false };
        let Some(space) = self.space_of(&into) else { return false };
        let Some(from) = space.tab(source).filter(|_| source != into).cloned() else { return false };
        let machine = space.machine.clone();
        // 탭 루트는 탭 id 를 쓰므로, 창이 하나면 그 창을, 여럿이면 새 id 를 준 루트를 붙입니다.
        let mut node = from.root;
        let mut node = match node.children_mut() {
            Some(c) if c.len() == 1 => c.remove(0),
            _ => {
                node.id = self.fresh_id_on("s", machine.as_deref());
                node
            }
        };
        let Some(first) = node.panes().first().map(|p| p.id.clone()) else { return false };
        let focus = from.focused.filter(|p| node.find(p).is_some()).unwrap_or(first);
        node.size = None;
        let moved = node.id.clone();
        let axis = if matches!(edge, Edge::Left | Edge::Right) { Axis::Row } else { Axis::Column };
        let container = self.fresh_id_on("s", machine.as_deref());
        let tab = self.tab_mut(&into).unwrap();
        let mut root = tab.root.clone();
        let anchor = root.group_of(target).map(|g| g.id.clone()).unwrap_or_else(|| target.to_owned());
        if !root.split(&anchor, axis, node, container) {
            return false;
        }
        if matches!(edge, Edge::Left | Edge::Top) {
            root.swap(&moved, &anchor);
        }
        root.even_around(&moved);
        tab.root = root;
        tab.zoomed = None;
        tab.focus(&focus);
        // 옮긴 창의 터미널은 끝내지 않습니다(remove_tab 이 돌려주는 주소를 닫지 않음).
        self.remove_tab(source);
        true
    }

    /// HERDR 한국어 판: 새 창(`block`)을 `target` 창의 그룹에 탭으로 넣습니다. 그룹이 없으면 `target` 을 그룹으로 감쌉니다.
    /// 자리는 `target` 바로 뒤입니다. focus 면 새 창을 보이고 초점을 옮기고, 아니면 `target` 이 그대로 보입니다.
    pub fn add_to_group(&mut self, target: &str, block: Node, focus: bool) -> bool {
        let machine = self.space_of(target).and_then(|s| s.machine.clone());
        let fresh = self.fresh_id_on("g", machine.as_deref());
        let new = block.id.clone();
        let Some(c) = self.tab_of_mut(target) else { return false };
        if !c.root.find(target).is_some_and(Node::is_pane) {
            return false;
        }
        let group = match c.root.group_of(target).map(|g| g.id.clone()) {
            Some(g) => g,
            None if c.root.wrap_in_stack(target, fresh.clone()) => fresh,
            None => return false,
        };
        let index = c.root.find(&group).and_then(|g| g.children().iter().position(|x| x.id == target)).map(|i| i + 1);
        if !c.root.insert_in_stack(&group, block, index) {
            return false;
        }
        if focus {
            c.zoomed = None;
            c.focus(&new);
        } else {
            c.root.select(&group, target);
        }
        true
    }

    /// HERDR 한국어 판: 같은 탭의 `source` 창을 `target` 창의 그룹에 탭으로 옮깁니다. 그룹이 없으면 `target` 을 그룹으로 감쌉니다.
    /// 자리는 `target` 의 바로 뒤(after) 또는 바로 앞입니다. 같은 그룹 안이면 순서 바꾸기입니다. 창 id · 터미널 주소는 그대로라 다시 띄우지 않습니다.
    pub fn join_group(&mut self, source: &str, target: &str, after: bool) -> bool {
        if source == target {
            return false;
        }
        let Some(tab) = self.tab_of(source) else { return false };
        if !tab.root.find(source).is_some_and(Node::is_pane) || !tab.root.find(target).is_some_and(Node::is_pane) {
            return false;
        }
        let machine = self.space_of(source).and_then(|s| s.machine.clone());
        let fresh = self.fresh_id_on("g", machine.as_deref());
        let tab = self.tab_of_mut(source).unwrap();
        let mut root = tab.root.clone();
        let Some(mut pane) = root.remove(source) else { return false };
        root.tidy();
        pane.size = None;
        let group = match root.group_of(target).map(|g| g.id.clone()) {
            Some(g) => g,
            None if root.wrap_in_stack(target, fresh.clone()) => fresh,
            None => return false,
        };
        let index = root.find(&group).and_then(|g| g.children().iter().position(|x| x.id == target)).map(|i| i + usize::from(after));
        if !root.insert_in_stack(&group, pane, index) {
            return false;
        }
        tab.root = root;
        tab.zoomed = None;
        tab.focus(source);
        true
    }

    /// HERDR 한국어 판: 창 하나를 떼어 같은 스페이스의 새 탭으로 옮기고 그 탭을 보입니다(지금 탭 바로 뒤).
    /// 창 id · 터미널 주소 · mod 속성은 그대로라 다시 띄우지 않습니다. 창이 하나뿐인 탭이면 옮길 것이 없어 None 입니다.
    /// 새 탭 이름은 창 이름, 없으면 원래 탭 이름입니다. 돌려주는 값은 새 탭 id 입니다.
    pub fn pane_to_tab(&mut self, pane: &str) -> Option<String> {
        let tab = self.tab_of(pane)?;
        if !tab.root.find(pane).is_some_and(Node::is_pane) || tab.root.panes().len() < 2 {
            return None;
        }
        let (tab_id, tab_name) = (tab.id.clone(), tab.name.clone());
        let mut node = tab.root.find(pane)?.clone();
        node.size = None;
        let space = self.space_of(&tab_id)?;
        let (space_id, machine) = (space.id.clone(), space.machine.clone());
        let fresh = self.fresh_id_on("tb", machine.as_deref());
        // 원래 탭에서 빼는 것은 창 닫기와 같게 합니다(초점은 그 전 창으로, 확대는 풀림). 창이 남으므로 탭은 닫히지 않습니다.
        self.remove_pane(pane);
        let name = node.title.clone().filter(|t| !t.trim().is_empty()).unwrap_or(tab_name);
        if !self.add_tab(&space_id, Tab::with_pane(&fresh, &name, node)) {
            return None;
        }
        self.active = Some(space_id);
        Some(fresh)
    }

    /// HERDR 한국어 판: 같은 스페이스의 다른 탭(`source`)의 창을 모두 `target` 창의 그룹에 탭으로 옮기고, 그 탭은 목록에서 뺍니다.
    /// 나눠 둔 창도 한 줄로 늘어서 그룹 탭이 됩니다. 자리는 `target` 의 뒤(after) 또는 앞이고, 옮긴 창 중 초점이던 창을 보입니다.
    pub fn join_tab(&mut self, source: &str, target: &str, after: bool) -> bool {
        let Some(into) = self.tab_of(target).filter(|t| t.root.find(target).is_some_and(Node::is_pane)).map(|t| t.id.clone()) else { return false };
        let Some(space) = self.space_of(&into) else { return false };
        let Some(from) = space.tab(source).filter(|_| source != into).cloned() else { return false };
        let machine = space.machine.clone();
        let fresh = self.fresh_id_on("g", machine.as_deref());
        let mut moved: Vec<Node> = from.root.panes().into_iter().map(|p| Node { size: None, ..p.clone() }).collect();
        // 창 하나짜리 탭은 탭 이름이 곧 그 창의 이름이라, 창에 이름이 없으면 탭 이름을 넘깁니다(그룹 탭에 같은 이름으로 보임).
        if let [only] = moved.as_mut_slice()
            && only.title.is_none()
            && !from.name.trim().is_empty()
        {
            only.title = Some(from.name.trim().to_owned());
        }
        let Some(first) = moved.first().map(|p| p.id.clone()) else { return false };
        let focus = from.focused.filter(|p| moved.iter().any(|m| &m.id == p)).unwrap_or(first);
        let tab = self.tab_mut(&into).unwrap();
        let mut root = tab.root.clone();
        let group = match root.group_of(target).map(|g| g.id.clone()) {
            Some(g) => g,
            None if root.wrap_in_stack(target, fresh.clone()) => fresh,
            None => return false,
        };
        let Some(start) = root.find(&group).and_then(|g| g.children().iter().position(|x| x.id == target)).map(|i| i + usize::from(after)) else { return false };
        for (i, pane) in moved.into_iter().enumerate() {
            if !root.insert_in_stack(&group, pane, Some(start + i)) {
                return false;
            }
        }
        tab.root = root;
        tab.zoomed = None;
        tab.focus(&focus);
        // 옮긴 창의 터미널은 끝내지 않습니다(remove_tab 이 돌려주는 주소를 닫지 않음).
        self.remove_tab(source);
        true
    }

    pub fn swap_panes(&mut self, pane: &str, target: &str) -> Result<(), String> {
        let is_pane = |m: &Model, id: &str| m.tab_of(id).and_then(|c| c.root.find(id)).is_some_and(Node::is_pane);
        if !is_pane(self, pane) {
            return Err(format!("no pane {pane:?}"));
        }
        if !is_pane(self, target) {
            return Err(format!("no target pane {target:?}"));
        }
        if pane == target {
            return Err("pane.swap target is the pane itself".into());
        }
        let Some(c) = self.tab_of_mut(pane) else { return Err(format!("no pane {pane:?}")) };
        if c.root.find(target).is_none() {
            return Err(format!("pane.swap target {target:?} is in another tab"));
        }
        c.root.swap(pane, target);
        Ok(())
    }

    /// Removes a pane. Returns what else closed: the tab, and the space if it was its last.
    /// HERDR 한국어 판: 스페이스는 마지막 탭이 닫혀도 남으므로 둘째 값은 늘 false 입니다.
    pub fn remove_pane(&mut self, pane_id: &str) -> (bool, bool) {
        let Some(c) = self.tab_of_mut(pane_id) else { return (false, false) };
        c.root.remove(pane_id);
        c.root.tidy();
        // One pane left is all there is to show: the zoom ends with the split.
        if c.zoomed.as_deref() == Some(pane_id) || c.root.panes().len() < 2 {
            c.zoomed = None;
        }
        if !c.root.panes().is_empty() {
            c.before.retain(|p| p != pane_id);
            if c.focused.as_deref() == Some(pane_id) {
                // Back to the pane focused before it that's still here, else the first.
                let here: Vec<String> = c.root.panes().iter().map(|n| n.id.clone()).collect();
                c.before.retain(|p| here.contains(p));
                c.focused = c.before.pop().or_else(|| here.first().cloned());
                if let Some(f) = c.focused.clone() {
                    c.root.reveal(&f);
                }
            }
            return (false, false);
        }
        let id = c.id.clone();
        let (_, space_closed) = self.remove_tab(&id);
        (true, space_closed)
    }

    /// Removes a tab. Returns its terminal addresses and whether its space closed.
    /// HERDR 한국어 판: 마지막 탭이 닫혀도 스페이스는 빈 채로 남깁니다. 스페이스는 스페이스 닫기로만 닫습니다.
    pub fn remove_tab(&mut self, ctx: &str) -> (Vec<String>, bool) {
        let Some(pi) = self.spaces.iter().position(|p| p.tab(ctx).is_some()) else { return (vec![], false) };
        let p = &mut self.spaces[pi];
        let ci = p.tabs.iter().position(|c| c.id == ctx).unwrap();
        let removed = p.tabs.remove(ci);
        if p.active.as_deref() == Some(ctx) {
            // The tab that slides into the slot, or the last one.
            p.active = p.tabs.get(ci).or(p.tabs.last()).map(|c| c.id.clone());
        }
        (addresses(&removed.root), false)
    }

    /// Removes a space (remembered in `recent`). Returns its terminal addresses.
    pub fn remove_space(&mut self, id: &str) -> Vec<String> {
        let Some(pi) = self.spaces.iter().position(|p| p.id == id) else { return vec![] };
        let was_active = self.active_index() == Some(pi);
        let p = self.spaces.remove(pi);
        self.recent.retain(|r| r.name != p.name);
        self.recent.insert(0, Recent { name: p.name.clone(), folder: p.folder.clone() });
        self.recent.truncate(20);
        if was_active {
            self.active = self.spaces.get(pi).or(self.spaces.last()).map(|p| p.id.clone());
        }
        p.tabs.iter().flat_map(|c| addresses(&c.root)).collect()
    }

    /// The focused pane of the selected space's selected tab.
    pub fn focused_pane(&self) -> Option<String> {
        self.active_tab()?.focused_pane()
    }

    /// Selects a tab and its space. Shown again, a settled tab is back.
    pub fn select_tab(&mut self, ctx: &str) -> bool {
        let Some(p) = self.spaces.iter_mut().find(|p| p.tab(ctx).is_some()) else { return false };
        p.select(ctx);
        self.active = Some(p.id.clone());
        self.unsettle(ctx);
        true
    }

    /// Puts a tab away. The shown one hands over to the next unsettled
    /// tab of its space, if there is one.
    pub fn settle(&mut self, ctx: &str, now: u64) -> bool {
        let Some(c) = self.tab_mut(ctx) else { return false };
        c.settled = Some(now);
        let Some(p) = self.spaces.iter_mut().find(|p| p.tab(ctx).is_some()) else { return true };
        if p.active_tab().is_some_and(|c| c.id == ctx) {
            let i = p.tabs.iter().position(|c| c.id == ctx).unwrap_or(0);
            let n = p.tabs.len();
            if let Some(next) = (1..n).map(|k| &p.tabs[(i + k) % n]).find(|c| c.settled.is_none()) {
                p.active = Some(next.id.clone());
            }
        }
        true
    }

    pub fn unsettle(&mut self, ctx: &str) -> bool {
        self.tab_mut(ctx).is_some_and(|c| c.settled.take().is_some())
    }

    /// Zooms a pane, or unzooms it when it's the zoomed one. A tab with one
    /// pane doesn't zoom. Zooming focuses the pane: a zoomed tab never hides
    /// the pane that has the keyboard. Returns whether the pane is now zoomed.
    pub fn toggle_zoom(&mut self, pane_id: &str) -> bool {
        let Some(c) = self.tab_of_mut(pane_id) else { return false };
        if c.root.panes().len() < 2 {
            return false;
        }
        if c.zoomed.as_deref() == Some(pane_id) {
            c.zoomed = None;
            return false;
        }
        c.zoomed = Some(pane_id.to_owned());
        c.focus(pane_id);
        true
    }

    /// Focuses a pane anywhere: selects its space and tab.
    pub fn focus_pane(&mut self, pane_id: &str) -> bool {
        let Some(c) = self.tab_of_mut(pane_id) else { return false };
        c.focus(pane_id);
        let ctx = c.id.clone();
        self.select_tab(&ctx)
    }

    /// The address shown in a pane block.
    pub fn address_of(&self, pane_id: &str) -> Option<String> {
        self.tabs().find_map(|c| c.root.find(pane_id)).and_then(|n| n.terminal()).map(str::to_owned)
    }

    pub fn pane_of(&self, address: &str) -> Option<String> {
        self.tabs().flat_map(|c| c.root.terminals()).find(|n| n.terminal() == Some(address)).map(|n| n.id.clone())
    }

    /// HERDR 한국어 판: 이 중계 터미널로 도는 대화 탭 창입니다.
    pub fn relay_pane(&self, address: &str) -> Option<String> {
        self.relays.iter().find(|(_, a)| a.as_str() == address).map(|(pane, _)| pane.clone())
    }

    /// HERDR 한국어 판: 탭의 터미널에 그 탭의 대화 탭이 돌리는 중계를 더한 주소들입니다(탭 · 스페이스 상태).
    pub fn tab_addresses(&self, c: &Tab) -> Vec<String> {
        let mut out = addresses(&c.root);
        out.extend(c.root.panes().into_iter().filter_map(|n| self.relays.get(&n.id).cloned()));
        out
    }

    /// Every terminal in every tab, in space → tab → pane order.
    pub fn all_addresses(&self) -> Vec<String> {
        self.tabs().flat_map(|c| addresses(&c.root)).collect()
    }

    /// Applies a status word from core (Herdr's seen rules).
    pub fn set_word(&mut self, address: &str, word: Option<String>, app: Option<String>, looking: bool) -> bool {
        let a = self.agents.entry(address.to_owned()).or_insert_with(|| Agent { seen: true, ..Default::default() });
        a.app = app.or(a.app.take());
        if a.word == word {
            return false;
        }
        let was_busy = matches!(a.word.as_deref(), Some("working" | "blocked"));
        match word.as_deref() {
            Some("working" | "blocked") => a.seen = true,
            // A finish you didn't watch is "done" until you look at it.
            Some(_) if was_busy => a.seen = looking,
            _ => {}
        }
        a.word = word;
        self.seq += 1;
        a.seq = self.seq;
        a.since = now_ms();
        true
    }

    /// Herdr's attention rule for a change of 7501 word: needing you always
    /// alerts; finishing alerts only if the person wasn't looking.
    pub fn alert(prev: Option<&str>, new: Option<&str>, looking: bool) -> Option<Alert> {
        let blocked = |w: Option<&str>| matches!(w, Some("blocked" | "error"));
        let busy = |w: Option<&str>| matches!(w, Some("working" | "blocked" | "error"));
        if blocked(new) && !blocked(prev) {
            Some(Alert::Blocked)
        } else if busy(prev) && new.is_some() && !busy(new) && !looking {
            Some(Alert::Done)
        } else {
            None
        }
    }

    /// `alert` for one terminal: only ours ring. A sub-agent reports to its
    /// parent; a terminal in none of the spaces (another machine's, another
    /// app's) isn't the person's business here.
    pub fn alert_for(&self, addr: &str, sub_agent: bool, prev: Option<&str>, new: Option<&str>, looking: bool) -> Option<Alert> {
        // HERDR 한국어 판: 대화 탭의 중계도 창에 놓인 에이전트로 봅니다.
        if sub_agent || (self.pane_of(addr).is_none() && self.relay_pane(addr).is_none()) {
            return None;
        }
        Self::alert(prev, new, looking)
    }

    /// Marks what the person is looking at as seen.
    pub fn mark_seen(&mut self, addresses: &[String]) -> bool {
        let mut changed = false;
        for addr in addresses {
            if let Some(a) = self.agents.get_mut(addr)
                && !a.seen
            {
                a.seen = true;
                changed = true;
            }
        }
        changed
    }

    /// Core's turn and the shared seen turn for an agent; true when either changed.
    pub fn set_turn(&mut self, address: &str, turn: u64, seen_turn: Option<u64>) -> bool {
        let Some(a) = self.agents.get_mut(address) else { return false };
        let changed = (a.turn, a.seen_turn) != (turn, seen_turn);
        (a.turn, a.seen_turn) = (turn, seen_turn);
        changed
    }

    /// What the UI shows: working, blocked, done (finished, unseen), idle, or None (not an agent).
    pub fn status(&self, address: &str) -> Option<&'static str> {
        let a = self.agents.get(address)?;
        Some(match a.word.as_deref()? {
            "working" => "working",
            "blocked" | "error" => "blocked",
            _ if a.seen_turn.map_or(!a.seen, |s| a.turn > s) => "done",
            _ => "idle",
        })
    }

    /// When something in a tab last changed state, ms (None: nothing since the app started).
    pub fn changed_at(&self, c: &Tab) -> Option<u64> {
        self.tab_addresses(c).iter().filter_map(|a| self.agents.get(a)).map(|a| a.since).filter(|t| *t > 0).max()
    }

    /// Since when an agent in a tab has been working, ms (the earliest, if several).
    pub fn working_since(&self, c: &Tab) -> Option<u64> {
        self.tab_addresses(c)
            .iter()
            .filter_map(|a| self.agents.get(a))
            .filter(|a| a.word.as_deref() == Some("working") && a.since > 0)
            .map(|a| a.since)
            .min()
    }

    /// The most urgent status among some terminals.
    pub fn rollup<'a>(&self, addresses: impl IntoIterator<Item = &'a String>) -> Option<&'static str> {
        addresses.into_iter().filter_map(|a| self.status(a)).max_by_key(|s| priority(Some(s)))
    }


}

pub fn pane(id: &str, address: &str) -> Node {
    Node::block(id, Content::Terminal { terminal: address.to_owned() })
}

/// A folder as a name: its last part, `~` for the home folder (`/` and `\` both).
pub fn folder_name(path: &str, home: &str) -> String {
    let full = path;
    let path = path.trim_end_matches(['/', '\\']);
    let home = home.trim_end_matches(['/', '\\']);
    let same = if cfg!(windows) { path.eq_ignore_ascii_case(home) } else { path == home };
    if full.is_empty() || same {
        return "~".into();
    }
    if path.is_empty() {
        return full[..1].to_owned();
    }
    path.rsplit(['/', '\\']).find(|s| !s.is_empty()).unwrap_or(path).to_owned()
}

/// Terminal addresses in a subtree, in tree order.
pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

pub fn addresses(node: &Node) -> Vec<String> {
    node.terminals().iter().filter_map(|n| n.terminal().map(str::to_owned)).collect()
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct FolderInfo {
    /// The checkout's top folder (a worktree's own), else the folder itself.
    pub top: String,
    pub branch: Option<String>,
}

/// A space as mods see it. `name` is what to call it; `named`: someone gave it
/// (else it's Herdr's automatic name, which a mod may show its own way).
/// HERDR 한국어 판: 대화 창 이름(`⋯ Claude: herdr`, defaults/mods/chat/main.js 의 retitle)을 탭 줄이 그릴 아이콘 · 이름으로 나눕니다.
/// `mark` 는 앞의 상태 표시(승인 대기 `● `, 작업 중 `⋯ `, 없으면 빈 글)입니다. 아직 질문이 없는 대화(`Claude`)는 에이전트 이름을 그대로 씁니다.
/// `colors` 는 탭 테두리에 쓰는 대표색입니다(`programs::brand`).
/// 창 이름 자체는 그대로 두어, 아이콘을 못 다는 알림 · 이름 바꾸기에서 어느 에이전트인지 보입니다.
pub fn chat_face(title: &str) -> Option<Value> {
    let (mark, rest) = ["● ", "⋯ "].iter().find_map(|m| title.strip_prefix(m).map(|rest| (*m, rest))).unwrap_or(("", title));
    [("Claude", "claude"), ("Codex", "codex"), ("Antigravity", "antigravity")].iter().find_map(|(agent, icon)| {
        let tail = rest.strip_prefix(agent)?;
        let name = if tail.is_empty() { agent } else { tail.strip_prefix(": ").filter(|name| !name.trim().is_empty())? };
        Some(json!({ "icon": format!("icons/{icon}.svg"), "name": name, "mark": mark, "colors": crate::programs::brand(icon) }))
    })
}

/// HERDR 한국어 판: 탭에 든 대화 창들의 아이콘 · 이름입니다. 대화 창이 없거나, 사람이 그 탭에 다른 이름을 붙였으면 None 입니다(그 이름을 그대로 씁니다).
fn chat_faces(c: &Tab) -> Option<Vec<Value>> {
    // 나란히 연 대화들의 탭 이름은 창 이름을 " | " 로 이은 것입니다(`Claude | Codex: 둘째`).
    chat_face(c.name.split(" | ").next()?)?;
    let faces: Vec<Value> = c.root.panes().iter()
        .filter(|p| matches!(p.content(), Some(Content::Mod { name, .. }) if name == "chat"))
        .filter_map(|p| chat_face(p.title.as_deref()?))
        .collect();
    (!faces.is_empty()).then_some(faces)
}

pub fn space_json(m: &Model, p: &Space, index: usize, branch: Option<&str>, home: &str) -> Value {
    let active = p.active_tab().map(|c| c.id.clone());
    let tabs: Vec<Value> = p
        .tabs
        .iter()
        .enumerate()
        .map(|(i, c)| {
            json!({
                "id": c.id,
                "index": i + 1,
                "name": Model::tab_name(p, c),
                "named": !c.name.is_empty(),
                "active": Some(&c.id) == active.as_ref(),
                "status": m.rollup(&m.tab_addresses(c)),
                "panes": c.root.panes().len(),
                "zoomed": c.zoomed.is_some(),
                "settled": c.settled.is_some(),
                "settled_at": c.settled,
                "detached": c.detached,
                "chats": chat_faces(c),
                "changed_at": m.changed_at(c),
                "working_since": m.working_since(c),
            })
        })
        .collect();
    let all: Vec<String> = p.tabs.iter().flat_map(|c| m.tab_addresses(c)).collect();
    json!({
        "id": p.id,
        "index": index + 1,
        "name": m.space_name(p, home),
        "named": !p.name.is_empty(),
        "folder": p.folder,
        "machine": p.machine,
        "branch": branch,
        "active": m.active.as_deref() == Some(&p.id),
        "status": m.rollup(&all),
        "tabs": tabs,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folders_name_as_in_herdr_on_every_system() {
        assert_eq!(folder_name("/home/can", "/home/can"), "~");
        assert_eq!(folder_name("/home/can/", "/home/can"), "~");
        assert_eq!(folder_name("/Users/can/Projects/herdr", "/Users/can"), "herdr");
        assert_eq!(folder_name("/", "/home/can"), "/");
        assert_eq!(folder_name("", "/home/can"), "~");
        assert_eq!(folder_name(r"C:\Users\can\src\api", r"C:\Users\can"), "api");
        assert_eq!(folder_name(r"\\?\C:\Users\can\src\api\", r"C:\Users\can"), "api");
        assert_eq!(folder_name("C:/Users/can/src/web", r"C:\Users\can"), "web");
    }

    #[test]
    fn unnamed_spaces_follow_their_first_terminal_and_tabs_count() {
        let mut m = Model::default();
        m.add_space("p1", "", "/home/me", Tab::new("c1", "", "x1", "t1"));
        m.add_tab("p1", Tab::new("c2", "review", "x2", "t2"));
        m.add_tab("p1", Tab::new("c3", "", "x3", "t3"));
        let p = m.space("p1").unwrap().clone();
        assert_eq!(m.space_name(&p, "/home/me"), "~");
        m.pane_folders.insert("x1".into(), "/src/notes".into());
        assert_eq!(m.space_name(&p, "/home/me"), "notes");
        m.folder_info.insert("t1".into(), FolderInfo { top: "/src/herdr".into(), branch: Some("main".into()) });
        assert_eq!(m.space_name(&p, "/home/me"), "herdr");
        let names: Vec<String> = p.tabs.iter().map(|c| Model::tab_name(&p, c)).collect();
        assert_eq!(names.iter().map(String::as_str).collect::<Vec<_>>(), ["1", "review", "3"]);
        m.space_mut("p1").unwrap().name = "api".into();
        assert_eq!(m.space_name(m.space("p1").unwrap(), "/home/me"), "api");
    }

    #[test]
    fn alerts_follow_herdr() {
        let alert = Model::alert;
        assert_eq!(alert(Some("working"), Some("blocked"), true), Some(Alert::Blocked));
        assert_eq!(alert(Some("blocked"), Some("error"), false), None);
        assert_eq!(alert(Some("working"), Some("idle"), false), Some(Alert::Done));
        assert_eq!(alert(Some("blocked"), Some("done"), false), Some(Alert::Done));
        assert_eq!(alert(Some("working"), Some("idle"), true), None);
        assert_eq!(alert(None, Some("idle"), false), None);
        assert_eq!(alert(Some("working"), None, false), None);
    }

    #[test]
    fn only_our_own_agents_alert() {
        let m = model_with_one();
        // In a space: it rings.
        assert_eq!(m.alert_for("t1", false, Some("working"), Some("done"), false), Some(Alert::Done));
        // Another machine's, or another app's, in none of the spaces: quiet.
        assert_eq!(m.alert_for("vps/t7", false, Some("working"), Some("done"), false), None);
        assert_eq!(m.alert_for("t9", false, Some("working"), Some("blocked"), false), None);
        // A sub-agent reports to its parent, not to the person.
        assert_eq!(m.alert_for("t1", true, Some("working"), Some("blocked"), false), None);
    }

    #[test]
    fn tab_move_refuses_panes_and_containers_and_leaves_the_tabs_alone() {
        let mut m = Model::default();
        m.add_space("s1", "api", "/src", Tab::new("c1", "", "x1", "t1"));
        m.split("x1", crate::layout::Axis::Column, "x2", "t2");
        m.add_tab("s1", Tab::new("c2", "", "x3", "t3"));
        // The column split wraps x1 and x2 in a container of their own, inside the tab's root.
        let inner = &m.tab("c1").unwrap().root.children()[0];
        assert!(!inner.is_pane() && inner.id != "c1");
        let container = inner.id.clone();
        let tabs = |m: &Model| m.space("s1").unwrap().tabs.iter().map(|c| c.id.clone()).collect::<Vec<_>>();
        for id in ["x1", "x3", container.as_str(), "s1", "nope"] {
            assert!(!m.move_tab(id, 2), "{id}");
            assert_eq!(tabs(&m), ["c1", "c2"], "{id}");
        }
        // HERDR 한국어 판: 탭 바로 앞 · 뒤로 옮깁니다. 자기 옆이나 없는 탭 옆으로는 옮기지 않습니다.
        let ids = |m: &Model| m.space_of("c2").unwrap().tabs.iter().map(|t| t.id.clone()).collect::<Vec<_>>();
        let was = ids(&m);
        let other = was.iter().find(|id| *id != "c2").unwrap().clone();
        assert!(!m.place_tab("c2", "c2", true) && !m.place_tab("c2", "nope", true) && !m.place_tab("nope", "c2", true));
        assert_eq!(ids(&m), was);
        for after in [true, false] {
            assert!(m.place_tab("c2", &other, after));
            let now = ids(&m);
            let at = |id: &str| now.iter().position(|x| x == id).unwrap();
            assert_eq!(at("c2") as i32 - at(&other) as i32, if after { 1 } else { -1 }, "{now:?}");
        }
        assert!(m.move_tab("c2", 1));
        assert_eq!(tabs(&m), ["c2", "c1"]);
        assert!(m.move_tab("c2", 9));
        assert_eq!(tabs(&m), ["c1", "c2"]);
    }

    #[test]
    fn shift_tab_steps_over_the_shown_tabs_and_wraps() {
        let mut m = Model::default();
        m.add_space("s1", "api", "/src", Tab::new("c1", "", "x1", "t1"));
        for (c, x) in [("c2", "x2"), ("c3", "x3"), ("c4", "x4")] {
            m.add_tab("s1", Tab::new(c, "", x, "t"));
        }
        let tabs = |m: &Model| m.space("s1").unwrap().tabs.iter().map(|c| c.id.clone()).collect::<Vec<_>>();
        assert!(m.shift_tab("c2", 1));
        assert_eq!(tabs(&m), ["c1", "c3", "c2", "c4"]);
        assert!(m.shift_tab("c2", -1));
        assert_eq!(tabs(&m), ["c1", "c2", "c3", "c4"]);
        // Past either end: to the other end.
        assert!(m.shift_tab("c4", 1));
        assert_eq!(tabs(&m), ["c4", "c1", "c2", "c3"]);
        assert!(m.shift_tab("c4", -1));
        assert_eq!(tabs(&m), ["c1", "c2", "c3", "c4"]);
        // A settled tab isn't shown, so a step goes past it.
        m.space_mut("s1").unwrap().tabs[2].settled = Some(1);
        assert!(m.shift_tab("c2", 1));
        assert_eq!(tabs(&m), ["c1", "c3", "c4", "c2"]);
        assert!(m.shift_tab("c2", 0));
        assert_eq!(tabs(&m), ["c1", "c3", "c4", "c2"]);
        // Past the end with the settled one before it: to the front.
        assert!(m.shift_tab("c2", 1));
        assert_eq!(tabs(&m), ["c2", "c1", "c3", "c4"]);
        // The settled tab itself moves among the shown ones.
        assert!(m.shift_tab("c3", -1));
        assert_eq!(tabs(&m), ["c2", "c3", "c1", "c4"]);
        // More places than tabs wraps round; i64's ends don't overflow.
        assert!(m.shift_tab("c4", 7));
        assert_eq!(tabs(&m), ["c4", "c2", "c3", "c1"]);
        assert!(m.shift_tab("c4", i64::MAX));
        assert!(m.shift_tab("c4", i64::MIN));
        assert!(!m.shift_tab("x1", 1));
        assert!(!m.shift_tab("nope", 1));
    }

    fn model_with_one() -> Model {
        let mut m = Model::default();
        m.add_space("p1", "api", "/src/api", Tab::new("c1", "fix login", "x1", "t1"));
        m
    }

    #[test]
    fn unshown_spaces_and_unselected_tabs_keep_what_is_shown() {
        let mut m = Model::default();
        m.add_space_unshown("p1", "", "/a", Tab::new("c1", "", "x1", "t1"));
        assert_eq!(m.active.as_deref(), Some("p1"), "with nothing shown, the new space is");
        m.add_space_unshown("p2", "", "/b", Tab::new("c2", "", "x2", "t2"));
        assert_eq!(m.active.as_deref(), Some("p1"));
        assert_eq!(m.space("p2").unwrap().active.as_deref(), Some("c2"), "shown later, it opens on its tab");
        assert!(m.add_tab_unselected("p1", Tab::new("c3", "", "x3", "t3")));
        assert!(m.add_tab_unselected("p2", Tab::new("c4", "", "x4", "t4")));
        assert_eq!(m.active_tab().map(|c| c.id.as_str()), Some("c1"));
        assert_eq!(m.space("p2").unwrap().active.as_deref(), Some("c2"));
        assert!(m.add_tab_unselected("p1", Tab::new("c5", "", "x5", "t5")));
        let order: Vec<&str> = m.space("p1").unwrap().tabs.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(order, ["c1", "c3", "c5"], "at the end, in the order they came");
        assert_eq!(m.active_tab().map(|c| c.id.as_str()), Some("c1"));

        let mut stale = Model { active: Some("gone".into()), ..Model::default() };
        stale.add_space_unshown("p9", "", "/c", Tab::new("c9", "", "x9", "t9"));
        assert_eq!(stale.active.as_deref(), Some("p9"), "a stale id shows nothing, so the new space is shown");
    }

    #[test]
    fn settling_the_shown_tab_hands_over_and_showing_it_brings_it_back() {
        let mut m = model_with_one();
        m.add_tab("p1", Tab::new("c2", "docs", "x2", "t2"));
        m.select_tab("c1");
        assert!(m.settle("c1", 5));
        assert_eq!(m.active_tab().map(|c| c.id.as_str()), Some("c2"));
        assert_eq!(m.tab("c1").unwrap().settled, Some(5));
        // The last unsettled one stays shown, settled.
        assert!(m.settle("c2", 6));
        assert_eq!(m.active_tab().map(|c| c.id.as_str()), Some("c2"));
        m.select_tab("c1");
        assert_eq!(m.tab("c1").unwrap().settled, None);
    }

    #[test]
    fn closing_the_last_pane_closes_its_tab_and_leaves_the_space_empty() {
        let mut m = model_with_one();
        m.add_tab("p1", Tab::new("c2", "docs", "x2", "t2"));
        m.add_space("p2", "web", "/src/web", Tab::new("c3", "deploy", "x3", "t3"));
        assert_eq!(m.active.as_deref(), Some("p2"));
        // HERDR 한국어 판: 마지막 탭이 닫혀도 스페이스는 빈 채로 남습니다.
        assert_eq!(m.remove_pane("x3"), (true, false));
        assert_eq!(m.active.as_deref(), Some("p2"));
        assert!(m.space("p2").is_some_and(|p| p.tabs.is_empty() && p.active.is_none()));
        assert!(m.active_tab().is_none());
        assert!(m.recent.is_empty());
        // 스페이스 닫기로 닫으면 최근 목록에 남습니다.
        m.remove_space("p2");
        assert_eq!(m.active.as_deref(), Some("p1"));
        assert_eq!(m.recent, [Recent { name: "web".into(), folder: "/src/web".into() }]);
        // A tab closes with its last pane; the space stays while it has another.
        assert_eq!(m.remove_pane("x2"), (true, false));
        assert_eq!(m.active_tab().map(|c| c.id.as_str()), Some("c1"));
        // Opening it again takes it off the recent list.
        m.add_space("p4", "web", "/src/web", Tab::new("c4", "x", "x4", "t4"));
        assert!(m.recent.is_empty());
    }

    #[test]
    fn a_mod_is_a_pane_beside_terminals() {
        let mut m = model_with_one();
        let viewer = Node::block("x2", Content::Mod { name: "markdown".into(), props: json!({ "file": "README.md" }) });
        assert!(m.split_with("x1", Axis::Row, viewer));
        let c = m.tab("c1").unwrap();
        assert_eq!(c.root.panes().len(), 2);
        assert_eq!(c.focused.as_deref(), Some("x2"));
        // It has no terminal: nothing to restart or kill, and the tab survives
        // its terminal pane closing.
        assert_eq!(m.address_of("x2"), None);
        assert_eq!(m.remove_pane("x1"), (false, false));
        assert_eq!(m.tab("c1").unwrap().root.panes().len(), 1);
    }

    #[test]
    fn pane_moves_preserve_terminals_and_focus_for_swap_and_every_edge() {
        use crate::layout::Edge;
        for edge in [None, Some(Edge::Left), Some(Edge::Right), Some(Edge::Top), Some(Edge::Bottom)] {
            let mut m = model_with_one();
            m.split("x1", Axis::Row, "x2", "t2");
            m.split("x2", Axis::Column, "x3", "t3");
            assert!(m.move_pane("x1", "x3", edge));
            assert_eq!(m.focused_pane().as_deref(), Some("x1"));
            for (pane, address) in [("x1", "t1"), ("x2", "t2"), ("x3", "t3")] {
                assert_eq!(m.address_of(pane).as_deref(), Some(address));
            }
            let root = &m.active_tab().unwrap().root;
            assert_eq!(root.panes().len(), 3);
            if let Some(edge) = edge {
                let parent = root.parent_of("x1").unwrap();
                let expected_axis = if matches!(edge, Edge::Left | Edge::Right) { Axis::Row } else { Axis::Column };
                assert_eq!(parent.axis(), Some(expected_axis));
                let ids: Vec<_> = parent.children().iter().map(|n| n.id.as_str()).collect();
                let source = ids.iter().position(|id| *id == "x1").unwrap();
                let target = ids.iter().position(|id| *id == "x3").unwrap();
                assert_eq!(source < target, matches!(edge, Edge::Left | Edge::Top));
                assert_eq!(source.abs_diff(target), 1);
            }
        }
    }

    #[test]
    fn cross_axis_pane_moves_split_equally_not_with_the_old_slot_size() {
        use crate::layout::{Edge, Size};
        for old_size in [Some(Size::Weight { weight: 0.5 }), Some(Size::Px { px: 200. })] {
            let mut m = model_with_one();
            m.split("x1", Axis::Row, "x2", "t2");
            m.tab_of_mut("x2").unwrap().root.find_mut("x2").unwrap().size = old_size;
            assert!(m.move_pane("x2", "x1", Some(Edge::Bottom)));
            let parent = m.active_tab().unwrap().root.parent_of("x2").unwrap();
            assert_eq!(parent.children()[0].size, None);
            assert_eq!(parent.children()[1].size, None);
        }
    }

    // HERDR 한국어 판: 그룹(겹친 칸)은 VS Code 의 편집기 그룹처럼 창 여럿을 탭으로 겹쳐 두고 하나만 보입니다.
    fn group_ids(m: &Model, pane: &str) -> Vec<String> {
        let root = &m.tab_of(pane).unwrap().root;
        root.group_of(pane).map(|g| g.children().iter().map(|c| c.id.clone()).collect()).unwrap_or_default()
    }

    fn shown_ids(m: &Model) -> Vec<String> {
        m.active_tab().unwrap().shown().visible_blocks().iter().map(|n| n.id.clone()).collect()
    }

    #[test]
    fn a_new_pane_joins_the_focused_panes_group_and_is_the_one_shown() {
        let mut m = model_with_one();
        assert!(m.add_to_group("x1", pane("x2", "t2"), true));
        assert_eq!(group_ids(&m, "x2"), ["x1", "x2"]);
        assert_eq!(shown_ids(&m), ["x2"]);
        assert_eq!(m.focused_pane().as_deref(), Some("x2"));
        // 초점을 옮기면 가려진 창이 보입니다.
        assert!(m.focus_pane("x1"));
        assert_eq!(shown_ids(&m), ["x1"]);
        // focus 없이 넣으면 보이던 창이 그대로 보입니다.
        assert!(m.add_to_group("x1", pane("x3", "t3"), false));
        assert_eq!(group_ids(&m, "x3"), ["x1", "x3", "x2"]);
        assert_eq!(shown_ids(&m), ["x1"]);
    }

    #[test]
    fn panes_move_into_another_group_and_empty_groups_go() {
        let mut m = model_with_one();
        m.split("x1", Axis::Row, "x2", "t2");
        assert!(m.add_to_group("x2", pane("x3", "t3"), true));
        // 가운데에 놓기(None)는 그 창의 그룹에 넣기입니다.
        assert!(m.move_pane("x1", "x3", None));
        assert_eq!(group_ids(&m, "x1"), ["x2", "x3", "x1"]);
        assert_eq!(shown_ids(&m), ["x1"]);
        for (pane, address) in [("x1", "t1"), ("x2", "t2"), ("x3", "t3")] {
            assert_eq!(m.address_of(pane).as_deref(), Some(address));
        }
        // 그룹에서 마지막 창이 빠지면 그룹이 사라집니다.
        let root = &m.active_tab().unwrap().root;
        assert_eq!(root.children().len(), 1, "the emptied side is gone: {root:?}");
    }

    #[test]
    fn closing_a_group_tab_shows_its_neighbor_and_the_last_one_takes_the_group_away() {
        let mut m = model_with_one();
        m.split("x1", Axis::Row, "x9", "t9");
        assert!(m.add_to_group("x1", pane("x2", "t2"), true));
        assert!(m.add_to_group("x2", pane("x3", "t3"), true));
        assert_eq!(m.remove_pane("x3"), (false, false));
        assert_eq!(group_ids(&m, "x2"), ["x1", "x2"]);
        assert!(shown_ids(&m).contains(&"x2".to_owned()));
        m.remove_pane("x2");
        m.remove_pane("x1");
        let root = &m.active_tab().unwrap().root;
        assert_eq!(root.panes().iter().map(|n| n.id.as_str()).collect::<Vec<_>>(), ["x9"]);
        assert!(root.walk().iter().all(|n| !matches!(n.kind, crate::layout::Kind::Stack { .. })));
    }

    #[test]
    fn splitting_or_dropping_on_an_edge_puts_a_new_group_beside_the_group() {
        use crate::layout::Edge;
        let mut m = model_with_one();
        assert!(m.add_to_group("x1", pane("x2", "t2"), true));
        let group = m.active_tab().unwrap().root.group_of("x2").unwrap().id.clone();
        // 그룹 안의 창을 나누면 그룹 옆에 새 칸이 생깁니다.
        assert!(m.split("x2", Axis::Row, "x3", "t3"));
        let root = &m.active_tab().unwrap().root;
        assert_eq!(root.parent_of(&group).unwrap().children().iter().map(|n| n.id.as_str()).collect::<Vec<_>>(), [group.as_str(), "x3"]);
        // 그룹의 창을 자기 그룹의 다른 창 가장자리에 놓으면 그룹에서 빠져 그 옆 칸이 됩니다.
        assert!(m.move_pane("x1", "x2", Some(Edge::Left)));
        assert_eq!(group_ids(&m, "x2"), ["x2"]);
        let root = &m.active_tab().unwrap().root;
        let row: Vec<_> = root.parent_of(&group).unwrap().children().iter().map(|n| n.id.clone()).collect();
        assert_eq!(row, ["x1".to_owned(), group.clone(), "x3".to_owned()]);
        assert_eq!(m.focused_pane().as_deref(), Some("x1"));
    }

    #[test]
    fn a_group_tab_moves_before_or_after_another_one_and_a_tab_joins_as_group_tabs() {
        let mut m = model_with_one();
        assert!(m.add_to_group("x1", pane("x2", "t2"), true));
        assert!(m.add_to_group("x2", pane("x3", "t3"), true));
        assert_eq!(group_ids(&m, "x1"), ["x1", "x2", "x3"]);
        // 같은 그룹 안에서 순서를 바꿉니다.
        assert!(m.join_group("x3", "x1", false));
        assert_eq!(group_ids(&m, "x1"), ["x3", "x1", "x2"]);
        assert!(m.join_group("x3", "x2", true));
        assert_eq!(group_ids(&m, "x1"), ["x1", "x2", "x3"]);
        // 다른 Herdr 탭(나눠 둔 창 둘)이 그룹 탭으로 들어오고, 그 탭은 사라집니다.
        m.add_tab("p1", Tab::new("c2", "docs", "x4", "t4"));
        m.split("x4", Axis::Row, "x5", "t5");
        assert!(m.join_tab("c2", "x1", true));
        assert!(m.tab("c2").is_none());
        assert_eq!(group_ids(&m, "x1"), ["x1", "x4", "x5", "x2", "x3"]);
        assert_eq!(m.focused_pane().as_deref(), Some("x5"));
        for (pane, address) in [("x4", "t4"), ("x5", "t5")] {
            assert_eq!(m.address_of(pane).as_deref(), Some(address));
        }
        // 창 하나짜리 탭은 탭 이름이 그 창(그룹 탭)의 이름이 됩니다.
        m.add_tab("p1", Tab::new("c3", "notes", "x6", "t6"));
        assert!(m.join_tab("c3", "x1", false));
        let root = &m.active_tab().unwrap().root;
        assert_eq!(root.find("x6").unwrap().title.as_deref(), Some("notes"));
        assert_eq!(group_ids(&m, "x1"), ["x6", "x1", "x4", "x5", "x2", "x3"]);
    }

    // HERDR 한국어 판: 창 하나를 떼어 새 탭으로 옮깁니다(넓게 보기). 창 id · 터미널은 그대로이고, 창 하나뿐인 탭은 옮기지 않습니다.
    #[test]
    fn a_pane_moves_out_into_a_new_tab_right_after_its_own() {
        let mut m = model_with_one();
        assert_eq!(m.pane_to_tab("x1"), None, "a tab's only pane stays");
        m.split("x1", Axis::Row, "x2", "t2");
        let first = m.active_tab().unwrap().id.clone();
        let new = m.pane_to_tab("x2").expect("moved");
        let space = m.active_space().unwrap();
        let ids: Vec<&str> = space.tabs.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(ids, [first.as_str(), new.as_str()]);
        assert_eq!(space.active.as_deref(), Some(new.as_str()));
        assert_eq!(m.tab(&new).unwrap().root.panes().iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["x2"]);
        assert_eq!(m.address_of("x2").as_deref(), Some("t2"));
        assert_eq!(m.tab(&first).unwrap().root.panes().iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["x1"]);
    }

    // HERDR 한국어 판: 스페이스에 탭이 하나이고 창 하나나 그룹 하나만 보이면 panes() 의 alone 이 참입니다(맨 위 탭 줄이 그룹 탭을 그림).
    #[test]
    fn a_lone_unsplit_tab_is_alone_until_split_or_joined_by_another_tab() {
        let mut m = model_with_one();
        let alone = |m: &Model| { let tab = m.active_tab().unwrap(); m.only_tab(tab) && tab.root.single_unit() };
        assert!(alone(&m));
        assert!(m.add_to_group("x1", pane("x2", "t2"), true));
        assert!(alone(&m), "a group is still one place");
        m.split("x2", Axis::Row, "x3", "t3");
        assert!(!alone(&m), "a split tab has a header per place");
        assert!(m.join_group("x3", "x1", true));
        assert!(alone(&m), "the split is gone once its pane joins the group");
        m.add_tab("p1", Tab::new("c2", "docs", "x4", "t4"));
        assert!(!alone(&m), "two tabs in the space");
    }

    #[test]
    fn invalid_pane_moves_leave_the_model_alone() {
        let mut m = model_with_one();
        m.add_tab("p1", Tab::new("c2", "docs", "x2", "t2"));
        let before = format!("{:?}", m.spaces);
        for (source, target) in [("x1", "x1"), ("x1", "missing"), ("missing", "x1"), ("x1", "x2"), ("c1", "x1")] {
            assert!(!m.move_pane(source, target, None));
            assert_eq!(format!("{:?}", m.spaces), before);
        }
    }

    #[test]
    fn new_tabs_go_after_the_selected_one() {
        let mut m = model_with_one();
        m.add_tab("p1", Tab::new("c2", "b", "x2", "t2"));
        m.select_tab("c1");
        m.add_tab("p1", Tab::new("c3", "c", "x3", "t3"));
        let order: Vec<&str> = m.spaces[0].tabs.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(order, ["c1", "c3", "c2"]);
        assert_eq!(m.active_tab().map(|c| c.id.as_str()), Some("c3"));
    }

    fn three_panes_and_another_tab() -> Model {
        let mut m = model_with_one();
        m.split("x1", Axis::Row, "x2", "t2");
        m.split("x2", Axis::Row, "x3", "t3");
        m.add_tab("p1", Tab::new("c2", "docs", "x4", "t4"));
        m.select_tab("c1");
        m.focus_pane("x1");
        m
    }

    fn pane_order(m: &Model, tab: &str) -> Vec<String> {
        m.tab(tab).unwrap().root.panes().iter().map(|n| n.id.clone()).collect()
    }

    #[test]
    fn swapping_panes_by_id_trades_places_and_keeps_focus_on_the_same_id() {
        let mut m = three_panes_and_another_tab();
        assert_eq!(m.swap_panes("x1", "x3"), Ok(()));
        assert_eq!(pane_order(&m, "c1"), ["x3", "x2", "x1"]);
        assert_eq!(m.focused_pane().as_deref(), Some("x1"));
        assert_eq!(m.address_of("x1").as_deref(), Some("t1"));
        assert_eq!(m.swap_panes("x2", "x3"), Ok(()));
        assert_eq!(pane_order(&m, "c1"), ["x2", "x3", "x1"]);
        assert_eq!(m.focused_pane().as_deref(), Some("x1"));
    }

    #[test]
    fn swapping_panes_by_id_refuses_each_bad_pair_without_changes() {
        let mut m = three_panes_and_another_tab();
        let cases = [
            ("nope", "x2", "no pane \"nope\""),
            ("x1", "nope", "no target pane \"nope\""),
            ("x1", "x1", "pane.swap target is the pane itself"),
            ("x1", "x4", "pane.swap target \"x4\" is in another tab"),
        ];
        for (pane, target, error) in cases {
            assert_eq!(m.swap_panes(pane, target), Err(error.to_owned()), "{pane} {target}");
            assert_eq!(pane_order(&m, "c1"), ["x1", "x2", "x3"], "{pane} {target}");
            assert_eq!(pane_order(&m, "c2"), ["x4"], "{pane} {target}");
            assert_eq!(m.focused_pane().as_deref(), Some("x1"), "{pane} {target}");
        }
    }

    #[test]
    fn swapping_refuses_a_container_as_pane_or_target() {
        let mut m = three_panes_and_another_tab();
        let container = m.tab("c1").unwrap().root.id.clone();
        assert_eq!(m.swap_panes(&container, "x1"), Err(format!("no pane {container:?}")));
        assert_eq!(m.swap_panes("x1", &container), Err(format!("no target pane {container:?}")));
        assert_eq!(pane_order(&m, "c1"), ["x1", "x2", "x3"]);
    }

    #[test]
    fn splits_focus_the_new_pane_and_closing_it_moves_focus() {
        let mut m = model_with_one();
        assert!(m.split("x1", Axis::Row, "x9", "t9"));
        assert_eq!(m.focused_pane().as_deref(), Some("x9"));
        assert_eq!(m.remove_pane("x9"), (false, false));
        assert_eq!(m.focused_pane().as_deref(), Some("x1"));
        // The arrangement keeps the tab's id with one pane left.
        assert_eq!(m.active_tab().unwrap().root.id, "c1");
    }

    #[test]
    fn merging_a_tab_puts_its_panes_on_the_edge_and_drops_the_tab() {
        use crate::layout::{Edge, Size};
        let mut m = model_with_one();
        m.split("x1", Axis::Row, "x2", "t2");
        assert!(m.add_tab_unselected("p1", Tab::new("c2", "chat", "y1", "u1")));
        assert!(m.add_tab_unselected("p1", Tab::new("c3", "", "z1", "v1")));
        m.split("z1", Axis::Column, "z2", "v2");
        let ids = |m: &Model| m.active_tab().unwrap().root.panes().iter().map(|p| p.id.clone()).collect::<Vec<_>>();
        // HERDR 한국어 판: 창 하나짜리 탭은 그 창이 x1 왼쪽에 붙고, 그 줄의 칸이 같은 비율이 됩니다.
        assert!(m.merge_tab("c2", "x1", Edge::Left));
        assert_eq!(m.active_tab().unwrap().id, "c1");
        assert_eq!(ids(&m), ["y1", "x1", "x2"]);
        assert_eq!(m.focused_pane().as_deref(), Some("y1"));
        assert!(m.tab("c2").is_none());
        let root = &m.active_tab().unwrap().root;
        for id in ["y1", "x1", "x2"] {
            assert_eq!(root.find(id).unwrap().size, Some(Size::Weight { weight: 1.0 }), "{id}");
        }
        // 창 여럿인 탭은 새 id 의 컨테이너째 붙고, 그 탭에서 보던 창에 초점이 갑니다.
        assert!(m.merge_tab("c3", "x2", Edge::Right));
        assert_eq!(ids(&m), ["y1", "x1", "x2", "z1", "z2"]);
        assert_eq!(m.focused_pane().as_deref(), Some("z2"));
        assert!(m.tab("c3").is_none());
        assert!(m.active_tab().unwrap().root.find("c3").is_none(), "탭 id 를 창 컨테이너에 남기지 않습니다");
        let mut kept = addresses(&m.active_tab().unwrap().root);
        kept.sort();
        assert_eq!(kept, ["t1", "t2", "u1", "v1", "v2"]);
        // 자기 탭 · 없는 탭 · 창이 아닌 대상은 붙이지 않습니다.
        assert!(!m.merge_tab("c1", "x1", Edge::Right));
        assert!(!m.merge_tab("nope", "x1", Edge::Right));
        assert!(!m.merge_tab("c1", "nope", Edge::Right));
    }

    #[test]
    fn closing_the_focused_pane_goes_back_to_the_one_before() {
        let mut m = model_with_one();
        m.split("x1", Axis::Row, "x2", "t2");
        m.split("x2", Axis::Row, "x3", "t3");
        // From x2 to x3; closing x3 lands on x2, not on the first pane.
        m.remove_pane("x3");
        assert_eq!(m.focused_pane().as_deref(), Some("x2"));
        // Clicked around: x1, then x2; close x2 and it's x1.
        m.split("x2", Axis::Row, "x4", "t4");
        m.focus_pane("x1");
        m.focus_pane("x4");
        m.remove_pane("x4");
        assert_eq!(m.focused_pane().as_deref(), Some("x1"));
        // The one before is gone too: the next one back that's still there.
        m.split("x2", Axis::Row, "x5", "t5");
        m.focus_pane("x2");
        m.remove_pane("x5");
        m.remove_pane("x2");
        assert_eq!(m.focused_pane().as_deref(), Some("x1"));
    }

    #[test]
    fn finishes_you_did_not_watch_are_done_until_seen() {
        let mut m = model_with_one();
        m.set_word("t1", Some("working".into()), Some("claude".into()), false);
        assert_eq!(m.status("t1"), Some("working"));
        m.set_word("t1", Some("idle".into()), None, false);
        assert_eq!(m.status("t1"), Some("done"));
        assert_eq!(m.rollup(&m.all_addresses()), Some("done"));
        m.mark_seen(&["t1".into()]);
        assert_eq!(m.status("t1"), Some("idle"));
        // Watching it finish: straight to idle.
        m.set_word("t1", Some("working".into()), None, true);
        m.set_word("t1", Some("done".into()), None, true);
        assert_eq!(m.status("t1"), Some("idle"));
        m.set_word("t1", Some("blocked".into()), None, true);
        assert_eq!(m.rollup(&m.all_addresses()), Some("blocked"));
    }

    #[test]
    fn a_chat_tab_counts_its_relay_for_the_tab_and_space() {
        let mut m = model_with_one();
        let chat = Node::block("x2", Content::Mod { name: "chat".into(), props: json!({}) });
        assert!(m.split_with("x1", Axis::Row, chat));
        m.set_word("t9", Some("working".into()), Some("claude-code".into()), false);
        // 짝이 없으면 탭은 중계를 모릅니다.
        assert_eq!(m.tab_addresses(m.tab("c1").unwrap()), vec!["t1".to_owned()]);
        assert!(m.alert_for("t9", false, Some("working"), Some("done"), false).is_none());
        m.relays.insert("x2".into(), "t9".into());
        assert!(m.alert_for("t9", false, Some("working"), Some("done"), false).is_some());
        assert_eq!(m.tab_addresses(m.tab("c1").unwrap()), vec!["t1".to_owned(), "t9".to_owned()]);
        assert_eq!(m.relay_pane("t9").as_deref(), Some("x2"));
        assert_eq!(m.relay_pane("t1"), None);
        let space = space_json(&m, &m.spaces[0], 0, None, "/home");
        assert_eq!(space["status"], "working");
        assert_eq!(space["tabs"][0]["status"], "working");
    }

    #[test]
    fn a_chat_pane_shows_its_agent_as_an_icon() {
        let face = |icon: &str, name: &str, mark: &str| Some(json!({ "icon": format!("icons/{icon}.svg"), "name": name, "mark": mark, "colors": crate::programs::brand(icon) }));
        assert_eq!(crate::programs::brand("antigravity").len(), 4);
        assert_eq!(chat_face("Claude: herdr"), face("claude", "herdr", ""));
        assert_eq!(chat_face("⋯ Antigravity: REA"), face("antigravity", "REA", "⋯ "));
        assert_eq!(chat_face("● Codex: 이름: 둘"), face("codex", "이름: 둘", "● "));
        // 아직 질문이 없는 대화는 에이전트 이름을 그대로 씁니다.
        assert_eq!(chat_face("Claude"), face("claude", "Claude", ""));
        // 사람이 붙인 다른 이름은 나누지 않습니다.
        for other in ["", "Claude Code", "Claudes: x", "Claude: ", "내 Claude: x", "Terminal"] {
            assert_eq!(chat_face(other), None, "{other:?}");
        }
        // 탭은 그 이름을 대화 창들이 붙였을 때만 창마다 하나씩 줍니다.
        let mut m = model_with_one();
        let chats = |m: &Model| space_json(m, &m.spaces[0], 0, None, "/home")["tabs"][0]["chats"].clone();
        assert_eq!(chats(&m), Value::Null);
        for (after, id, title) in [("x1", "x2", "⋯ Claude: herdr"), ("x2", "x3", "Codex: 둘째")] {
            let mut chat = Node::block(id, Content::Mod { name: "chat".into(), props: json!({}) });
            chat.title = Some(title.into());
            assert!(m.split_with(after, Axis::Row, chat));
        }
        m.tab_mut("c1").unwrap().name = "⋯ Claude: herdr | Codex: 둘째".into();
        assert_eq!(chats(&m), json!([face("claude", "herdr", "⋯ "), face("codex", "둘째", "")]));
        // 첫 대화에 아직 질문이 없어도 같습니다.
        m.tab_mut("c1").unwrap().name = "Claude | Codex: 둘째".into();
        assert_eq!(chats(&m).as_array().map(Vec::len), Some(2));
        m.tab_mut("c1").unwrap().name = "내 탭".into();
        assert_eq!(chats(&m), Value::Null);
    }

    #[test]
    fn a_shared_seen_turn_decides_over_this_screen() {
        let mut m = model_with_one();
        m.set_word("t1", Some("working".into()), None, true);
        m.set_word("t1", Some("idle".into()), None, true);
        assert_eq!(m.status("t1"), Some("idle"));
        // Another client hasn't seen turn 3 (marked unread): done, though we watched.
        assert!(m.set_turn("t1", 3, Some(2)));
        assert_eq!(m.status("t1"), Some("done"));
        assert!(!m.set_turn("t1", 3, Some(2)));
        // Seen elsewhere: idle, though we didn't watch.
        m.set_word("t1", Some("working".into()), None, false);
        m.set_word("t1", Some("idle".into()), None, false);
        m.set_turn("t1", 4, Some(4));
        assert_eq!(m.status("t1"), Some("idle"));
        // Needing you or working beats seen.
        m.set_word("t1", Some("blocked".into()), None, false);
        assert_eq!(m.status("t1"), Some("blocked"));
        // No label: this screen's own rule.
        m.set_word("t1", Some("idle".into()), None, false);
        m.set_turn("t1", 5, None);
        assert_eq!(m.status("t1"), Some("done"));
    }

    #[test]
    fn focusing_another_pane_in_a_zoomed_tab_moves_the_zoom() {
        let mut m = model_with_one();
        assert!(m.split("x1", Axis::Row, "x2", "t2"));
        m.tab_mut("c1").unwrap().zoomed = Some("x2".into());
        assert!(m.focus_pane("x1"));
        assert_eq!(m.tab("c1").unwrap().zoomed.as_deref(), Some("x1"));
        // A tab nobody zoomed stays unzoomed when focus moves.
        m.tab_mut("c1").unwrap().zoomed = None;
        assert!(m.focus_pane("x2"));
        assert_eq!(m.tab("c1").unwrap().zoomed, None);
    }

    #[test]
    fn zooming_a_pane_focuses_it() {
        let mut m = model_with_one();
        // A tab with one pane doesn't zoom.
        assert!(!m.toggle_zoom("x1"));
        assert!(m.split("x1", Axis::Row, "x2", "t2"));
        assert!(m.focus_pane("x2"));
        // Zooming the other pane (its header's button) shows it and gives it the keyboard.
        assert!(m.toggle_zoom("x1"));
        assert_eq!(m.tab("c1").unwrap().zoomed.as_deref(), Some("x1"));
        assert_eq!(m.focused_pane().as_deref(), Some("x1"));
        assert_eq!(m.tab("c1").unwrap().before, ["x2"]);
        // Unzooming leaves focus where it is.
        assert!(!m.toggle_zoom("x1"));
        assert_eq!(m.tab("c1").unwrap().zoomed, None);
        assert_eq!(m.focused_pane().as_deref(), Some("x1"));
    }

    #[test]
    fn a_tab_left_with_one_pane_is_not_zoomed() {
        let mut m = model_with_one();
        m.split("x1", Axis::Row, "x2", "t2");
        m.split("x2", Axis::Row, "x3", "t3");
        // A hidden pane closes (its program exits): two are left, x1 stays zoomed.
        assert!(m.toggle_zoom("x1"));
        m.remove_pane("x3");
        assert_eq!(m.tab("c1").unwrap().zoomed.as_deref(), Some("x1"));
        // The last hidden pane closes: x1 is the tab's only pane, with nothing to unzoom to.
        m.remove_pane("x2");
        assert_eq!(m.tab("c1").unwrap().zoomed, None);
    }

    #[test]
    fn focus_follows_panes_across_tabs_and_spaces() {
        let mut m = model_with_one();
        m.add_tab("p1", Tab::new("c2", "b", "x2", "t2"));
        assert_eq!(m.focused_pane().as_deref(), Some("x2"));
        m.add_space("p2", "web", "/w", Tab::new("c3", "c", "x3", "t3"));
        assert!(m.focus_pane("x1"));
        assert_eq!(m.active.as_deref(), Some("p1"));
        assert_eq!(m.focused_pane().as_deref(), Some("x1"));
        assert_eq!(m.active_tab().map(|c| addresses(c.shown())).unwrap_or_default(), ["t1"]);
    }
}

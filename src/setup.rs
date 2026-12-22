//! The frame's core screens, shown instead of the main window until a core
//! that can serve this app runs:
//! - none found (core_bin.rs): install it for me (the core's own installer),
//!   or point at one;
//! - too old (or missing a method the app calls): update it (`hc update`,
//!   terminals kept);
//! - a newer generation than this app speaks: update the app.
//! Then the main window opens.

use crate::hc::{Core, Mismatch};
use crate::mods::Request;
use crate::settings::{self, color as c};
// HERDR 한국어 판: 이 창은 Rust 가 직접 그려, 글을 tr · trf · both 로 사전에 통과시킵니다.
use crate::i18n::{tr, trf};
use gpui::prelude::FluentBuilder as _;
use gpui::*;
use std::path::PathBuf;
use std::sync::Arc;

// HERDR 한국어 판: 앱 안의 다른 화면과 같은, 색을 반전한 아이콘입니다.
const ICON: &[u8] = include_bytes!("../defaults/frame/welcome/herdr.png");

/// HERDR 한국어 판: 언어를 고르기 전에 뜨는 창이라 두 언어를 같이 보입니다. 앞은 화면 언어, 뒤는 영어(화면 언어가 영어면 한국어)입니다.
type Both = [String; 2];

fn languages() -> [String; 2] {
    let now = crate::i18n::language();
    let other = if now == "en" { "ko" } else { "en" };
    [now, other.into()]
}

fn both(text: &str) -> Both {
    languages().map(|lang| crate::i18n::tr_in(&lang, text))
}

/// 두 언어를 위아래로 둡니다. 둘이 같으면(herdr-core 가 준 오류 원문 등) 한 번만 보입니다.
fn lines([first, second]: Both, size: f32, second_size: f32) -> Div {
    let same = first == second;
    div().flex().flex_col().gap(px(3.0))
        .child(div().text_size(px(size)).line_height(px(size * 1.5)).child(first))
        .when(!same, |d| d.child(div().text_size(px(second_size)).line_height(px(second_size * 1.5)).text_color(c("dim")).font_weight(FontWeight::NORMAL).child(second)))
}
#[cfg(not(windows))]
const APP_INSTALL: &str = "curl -fsSL https://releases.herdr.dev/app/install.sh | sh";
#[cfg(windows)]
const APP_INSTALL: &str = "powershell -c \"irm https://releases.herdr.dev/app/install.ps1 | iex\"";
const LINUX_CORE_INSTALL: &str = "curl -fsSL https://releases.herdr.dev/core/install.sh | sh";
#[cfg(not(windows))]
const CORE_INSTALL: &str = LINUX_CORE_INSTALL;
#[cfg(windows)]
const CORE_INSTALL: &str = "powershell -c \"irm https://releases.herdr.dev/core/install.ps1 | iex\"";
const CORE_PLACE: &str = if cfg!(windows) { r"%LOCALAPPDATA%\Programs\herdr-core" } else { "~/.local/bin" };

/// What's missing before the main window can open.
pub enum Need {
    Install,
    Connect(String),
    Fix(Mismatch),
}

impl Need {
    pub fn connection(error: anyhow::Error) -> Self {
        match error.downcast_ref::<crate::hc::ConnectError>() {
            Some(error) => Self::Connect(error.to_string()),
            None => Self::Install,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Need;

    #[test]
    fn unreadable_core_connections_offer_installation_instead_of_retry() {
        let error = anyhow::anyhow!("bad hello reply from core: EOF");
        assert!(matches!(Need::connection(error), Need::Install));
    }

    #[test]
    fn structured_core_errors_keep_the_recovery_hint_and_retry() {
        let message = "the core pipe cannot be accessed\n\ntry again without elevation";
        let error = anyhow::Error::new(crate::hc::ConnectError(message.into())).context("connecting");
        assert!(matches!(Need::connection(error), Need::Connect(text) if text == message));
    }
}

enum State {
    Ready,
    Busy(Both),
    Failed(String),
}

pub struct Setup {
    need: Need,
    state: State,
    requests: Option<async_channel::Receiver<Request>>,
    icon: Arc<Image>,
}

pub fn open(need: Need, requests: async_channel::Receiver<Request>, cx: &mut App) {
    let options = WindowOptions {
        window_bounds: Some(WindowBounds::Windowed(Bounds::centered(None, size(px(620.0), px(560.0)), cx))),
        titlebar: Some(TitlebarOptions { title: Some("Herdr".into()), ..Default::default() }),
        app_id: Some("herdr-app".into()),
        ..Default::default()
    };
    let icon = Arc::new(Image::from_bytes(ImageFormat::Png, ICON.to_vec()));
    cx.open_window(options, |_, cx| cx.new(|_| Setup { need, state: State::Ready, requests: Some(requests), icon }))
        .expect("cannot open the Herdr window");
    cx.activate(true);
}

impl Setup {
    /// All discovery, version probes and connection handshakes run off the UI thread.
    fn start(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.run(both("Connecting to herdr-core…"), || Ok((None, None)), window, cx);
    }

    /// Runs `work` and reconnects off the UI thread, then applies the result once.
    fn run(&mut self, label: Both, work: impl FnOnce() -> Result<(Option<PathBuf>, Option<String>), String> + Send + 'static, window: &mut Window, cx: &mut Context<Self>) {
        if matches!(self.state, State::Busy(_)) { return; }
        self.state = State::Busy(label);
        cx.notify();
        cx.spawn_in(window, async move |this, cx| {
            let result = cx.background_executor().spawn(async move {
                work().map(|(bin, warning)| (connect(bin), warning))
            }).await;
            let _ = this.update_in(cx, |this, window, cx| {
                match result {
                    Ok((Ok(core), warning)) => {
                        let Some(requests) = this.requests.take() else { return; };
                        window.remove_window();
                        crate::open_main(core, requests, cx);
                        if let Some(error) = warning {
                            crate::mods::request(Request::OpenOverlay {
                                id: crate::mods::new_overlay_id(),
                                spec: serde_json::json!({
                                    "kind": "toast",
                                    "notification": {
                                        "title": tr("Core choice could not be saved"),
                                        "body": trf("Herdr is using the selected core for this launch. {}", &[&error]),
                                        "level": "warning",
                                    }
                                }),
                            });
                        }
                        return;
                    }
                    Ok((Err(need), warning)) => {
                        this.need = need;
                        this.state = warning.map_or(State::Ready, State::Failed);
                    }
                    Err(error) => this.state = State::Failed(error),
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn install(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.run(both("Installing herdr-core…"), || crate::core_bin::install().map(|bin| (Some(bin), None)), window, cx);
    }

    fn update(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.run(both("Updating herdr-core… your terminals keep running."), || crate::core_bin::update().map(|_| (None, None)), window, cx);
    }

    fn choose(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if matches!(self.state, State::Busy(_)) { return; }
        self.state = State::Busy(both("Choosing herdr-core…"));
        cx.notify();
        let paths = cx.prompt_for_paths(PathPromptOptions { files: true, directories: false, multiple: false, prompt: Some(tr("Use this herdr-core").into()) });
        cx.spawn_in(window, async move |this, cx| {
            let paths = paths.await;
            let _ = this.update_in(cx, |this, window, cx| {
                this.state = State::Ready;
                cx.notify();
                let Ok(Ok(Some(paths))) = paths else { return; };
                let Some(bin) = paths.into_iter().next() else { return; };
                this.run(both("Checking herdr-core…"), move || choose_core(bin).map(|(bin, warning)| (Some(bin), warning)), window, cx);
            });
        })
        .detach();
    }

    fn use_windows(&mut self, cx: &mut Context<Self>) {
        if let Err(e) = settings::clear_wsl() {
            self.state = State::Failed(trf("Cannot save settings: {}", &[&e]));
            cx.notify();
            return;
        }
        if !crate::update::relaunch() {
            self.state = State::Failed(tr("Cannot restart Herdr. Close and reopen it to continue without WSL."));
            cx.notify();
            return;
        }
        cx.quit();
    }

    /// Title, what's going on, and the line under the buttons.
    fn words(&self, lang: &str) -> (String, String, String) {
        let tr = |text: &str| crate::i18n::tr_in(lang, text);
        let trf = |text: &str, args: &[&dyn std::fmt::Display]| crate::i18n::trf_in(lang, text, args);
        let wsl = crate::wsl::active();
        let (place, installer) = if wsl.is_some() { ("~/.local/bin", LINUX_CORE_INSTALL) } else { (CORE_PLACE, CORE_INSTALL) };
        match &self.need {
            Need::Install => (
                match wsl {
                    Some(d) => trf("Herdr needs herdr-core in {}", &[&d]),
                    None => tr("Herdr needs herdr-core"),
                },
                match wsl {
                    Some(d) => trf("herdr-core runs your terminals and agents, and keeps them alive when this window closes. Herdr couldn't find it in WSL ({}).", &[&d]),
                    None => tr("herdr-core runs your terminals and agents, and keeps them alive when this window closes. Herdr couldn't find it on this computer."),
                },
                trf("Install it for me puts it in {} (with hc), like its own installer: {}", &[&place, &installer]),
            ),
            Need::Connect(error) => (
                wsl.map_or_else(|| tr("Herdr can't connect to herdr-core"), |d| trf("Herdr can't reach WSL ({}) or its herdr-core", &[&d])),
                error.clone(),
                tr("Once you've resolved this, try again."),
            ),
            Need::Fix(Mismatch::TooOld { have, need }) => (
                tr("Herdr needs a newer herdr-core"),
                trf("Yours is {}; this Herdr needs {} or newer. Updating keeps your terminals running.", &[have, need]),
                tr("Or update it yourself: hc update"),
            ),
            Need::Fix(Mismatch::Missing(methods)) => (
                tr("Herdr needs a newer herdr-core"),
                trf("Your herdr-core can't do everything this Herdr needs ({}). Updating keeps your terminals running.", &[&methods.join(", ")]),
                tr("Or update it yourself: hc update"),
            ),
            Need::Fix(Mismatch::Newer { generation }) => (
                tr("This Herdr is older than your herdr-core"),
                trf("Your herdr-core speaks a newer protocol (generation {}) than this Herdr understands. Update Herdr; your terminals keep running.", &[generation]),
                trf("Update Herdr: {}", &[&APP_INSTALL]),
            ),
        }
    }
}

/// Blocking setup work, shared by retry, install, update and file selection.
fn connect(bin: Option<PathBuf>) -> Result<Arc<Core>, Need> {
    if let Some(bin) = bin {
        crate::core_bin::use_core(bin);
    } else if crate::wsl::active().is_some() {
        let configured = settings::load_connection_choices().ok().and_then(|p| p.core);
        let bin = crate::core_bin::find(configured.as_deref())
            .map_err(Need::Connect)?.ok_or(Need::Install)?;
        crate::core_bin::use_core(bin);
    }
    let core = Core::connect().map_err(Need::connection)?;
    crate::hc::check(&core.hello).map_err(Need::Fix)?;
    Ok(core)
}

fn choose_core(bin: PathBuf) -> Result<(PathBuf, Option<String>), String> {
    let bin = PathBuf::from(crate::wsl::linux_path_if_active(&bin)?);
    let version = if crate::wsl::active().is_some() {
        crate::wsl::version(&bin)?
    } else {
        crate::core_bin::version(&bin)
    };
    if version.is_none() {
        return Err(trf("{} isn't herdr-core (it should answer `--version` with `hc …`)", &[&bin.display()]));
    }
    let warning = settings::remember_core(&bin.to_string_lossy()).err().map(|e| trf("Cannot save settings: {}", &[&e]));
    Ok((bin, warning))
}

fn button(id: &'static str, label: Both, primary: bool) -> Stateful<Div> {
    div()
        .id(id)
        .py(px(7.0))
        .px(px(18.0))
        .flex()
        .items_center()
        .rounded(px(9.0))
        .cursor_pointer()
        .font_weight(FontWeight::SEMIBOLD)
        .when(primary, |d| d.bg(c("accent")).text_color(c("accent_foreground")).hover(|s| s.opacity(0.9)))
        .when(!primary, |d| d.border_1().border_color(c("border")).text_color(c("foreground")).hover(|s| s.bg(c("raised"))))
        .child({
            let [first, second] = label;
            div().flex().flex_col().items_center()
                .child(div().text_size(px(14.0)).line_height(px(19.0)).child(first))
                .child(div().text_size(px(11.0)).line_height(px(15.0)).opacity(0.7).font_weight(FontWeight::NORMAL).child(second))
        })
}

impl Render for Setup {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let busy = matches!(self.state, State::Busy(_));
        let [(title, body, foot), (title2, body2, foot2)] = languages().map(|lang| self.words(&lang));
        let wsl = crate::wsl::active().is_some();
        let actions = match &self.need {
            Need::Install => div()
                .flex()
                .gap(px(10.0))
                .child(button("install", both("Install it for me"), true).when(!busy, |d| d.on_click(cx.listener(|this, _, w, cx| this.install(w, cx)))))
                .child(button("choose", both("I have it somewhere…"), false).when(!busy, |d| d.on_click(cx.listener(|this, _, w, cx| this.choose(w, cx)))))
                .when(wsl, |d| d.child(button("use-windows", both("Continue without WSL"), false).when(!busy, |d| d.on_click(cx.listener(|this, _, _, cx| this.use_windows(cx)))))),
            Need::Connect(_) => div()
                .flex()
                .gap(px(10.0))
                .child(button("retry", both("Retry"), true).when(!busy, |d| d.on_click(cx.listener(|this, _, w, cx| this.start(w, cx)))))
                .when(wsl, |d| d.child(button("use-windows", both("Continue without WSL"), false).when(!busy, |d| d.on_click(cx.listener(|this, _, _, cx| this.use_windows(cx)))))),
            Need::Fix(Mismatch::Newer { .. }) => div()
                .flex()
                .gap(px(10.0))
                .child(button("quit", both("Quit"), false).on_click(cx.listener(|_, _, _, cx| cx.quit())))
                .when(wsl, |d| d.child(button("use-windows", both("Continue without WSL"), false).on_click(cx.listener(|this, _, _, cx| this.use_windows(cx))))),
            Need::Fix(_) => div()
                .flex()
                .gap(px(10.0))
                .child(button("update", both("Update herdr-core"), true).when(!busy, |d| d.on_click(cx.listener(|this, _, w, cx| this.update(w, cx)))))
                .when(wsl, |d| d.child(button("use-windows", both("Continue without WSL"), false).when(!busy, |d| d.on_click(cx.listener(|this, _, _, cx| this.use_windows(cx)))))),
        };
        div()
            .size_full()
            .flex()
            .items_center()
            .justify_center()
            .bg(c("background"))
            .text_color(c("foreground"))
            .font_family(settings::get().ui_font_family.clone())
            .child(
                div()
                    .w(px(520.0))
                    .flex()
                    .flex_col()
                    .gap(px(18.0))
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(14.0))
                            .child(img(self.icon.clone()).w(px(48.0)).h(px(48.0)).flex_shrink_0())
                            // Constrain the title to the space beside the icon so long
                            // WSL distro names wrap instead of widening the whole row.
                            .child(lines([title, title2], 22.0, 14.0).flex_1().min_w_0().font_weight(FontWeight::SEMIBOLD)),
                    )
                    .child(lines([body, body2], 14.0, 12.5).text_color(c("muted")))
                    .child(actions)
                    .child(lines([foot, foot2], 12.5, 11.5).text_color(c("dim")))
                    .child(match &self.state {
                        State::Ready => div(),
                        State::Busy(what) => lines(what.clone(), 13.0, 11.5).text_color(c("accent")),
                        State::Failed(e) => div().text_size(px(13.0)).text_color(c("blocked")).child(e.clone()),
                    }),
            )
    }
}

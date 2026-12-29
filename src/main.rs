// Windows: a window app, but tests inherit Cargo's console for their child processes.
#![cfg_attr(all(windows, not(test)), windows_subsystem = "windows")]

mod alert;
mod awake;
mod badge;
mod clipboard_html;
mod diag;
mod bench;
// HERDR 한국어 판: 대화 탭의 에이전트를 코어 터미널에서 돌리는 중계(macOS · 윈도우).
mod chat_host;
mod commands;
mod control;
mod core_bin;
mod files;
mod hc;
mod i18n;
mod keys;
mod layout;
mod layout_sync;
mod links;
// HERDR: 편집기 파일에 붙일 언어 서버.
mod lsp_servers;
mod model;
mod mirror;
mod mirror_sync;
mod place;
mod persist;
mod phone;
#[cfg(any(target_os = "macos", test))]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
mod macos;
#[cfg(target_os = "macos")]
mod macos_check;
mod mods;
mod mod_files;
mod notify_access;
mod process_cwd;
mod programs;
mod project_mods;
mod remote_shell;
mod settings;
mod setup;
mod sound;
mod spawn;
mod sprites;
mod telemetry;
mod feedback;
mod terminal;
mod text_rows;
mod update;
mod update_notes;
mod vt;
mod win32_keys;
mod window;
mod wsl;

use gpui::*;

const HELP: &str = "\
herdr-app: the Herdr desktop app. With no arguments it opens the window.

Usage:
  herdr-app                        open the window
  herdr-app ls                     spaces, their tabs and terminals, in the open window
  herdr-app do <command> [args]    run a command: --name api --argv '[\"pi\"]', or one JSON object
  herdr-app feedback <text>        draft feedback for the person to review and send
  herdr-app commands               every command, its arguments, what it does
  herdr-app status                 what the window shows, and any errors
  herdr-app shot [file.png [tab]]  save the current window frame (default: herdr-shot.png); tab: that tab's own window
  herdr-app check <mod folder>     load a mod once and report what's wrong
  herdr-app chat-host --kind claude|codex|antigravity --sock <path> -- <agent...>
                                   the chat tab relay; chat tabs start it in an hc terminal
  herdr-app --skill                Agent Skill: driving the window, and where hc fits
  herdr-app --version

The terminals run in herdr-core (`hc`), which keeps them alive when the
window closes. `hc --help`: start, read, wait on and talk to terminals and
agents. The app shows them and arranges them in spaces and tabs.

Home: ~/.config/herdr-app (HERDR_APP_HOME picks another).
";

/// The folder tests put their scratch data in: `HERDR_TEST_TMPDIR` if set, else /var/tmp.
#[cfg(test)]
fn test_tmp() -> std::path::PathBuf {
    std::env::var_os("HERDR_TEST_TMPDIR").map_or_else(|| "/var/tmp".into(), Into::into)
}

/// A Windows window app has no console: answers to `herdr-app ls` and the
/// like go to the terminal it was started from. Output already piped (agents,
/// scripts) keeps its pipes.
#[cfg(windows)]
fn attach_console() {
    use windows_sys::Win32::System::Console::{ATTACH_PARENT_PROCESS, AttachConsole, GetStdHandle, STD_OUTPUT_HANDLE};
    // Attaching would point the output at the console instead of the pipe or file.
    let out = unsafe { GetStdHandle(STD_OUTPUT_HANDLE) };
    if out.is_null() || out == windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE {
        unsafe { AttachConsole(ATTACH_PARENT_PROCESS) };
    }
}

fn link_check_path(args: &[String]) -> Option<&std::path::Path> {
    let mut paths = args.iter().filter(|arg| !matches!(arg.as_str(), "--print-spec" | "--watch" | "--dev"));
    let path = paths.next()?;
    (!path.starts_with('-') && paths.next().is_none()).then(|| std::path::Path::new(path))
}

fn prepare_wsl_check() -> Result<(), String> {
    if !cfg!(windows) || !settings::path().try_exists().map_err(|e| e.to_string())? { return Ok(()); }
    let Ok(choices) = settings::load_connection_choices() else { return Ok(()) };
    wsl::init(choices.wsl);
    if let Some(distro) = wsl::active() {
        // A check runs real mod operations. Never fall back to an unvalidated `hc`.
        let bin = core_bin::find(choices.core.as_deref())?.ok_or_else(|| format!("No guest herdr-core found in WSL ({distro}); install it in Setup before checking mods."))?;
        core_bin::use_core(bin);
    }
    Ok(())
}

/// HERDR 한국어 판: Herdr 터미널 · 대화 탭 안에서 Herdr 를 켜면(`open -a Herdr`, scripts/restart-macos) 그 터미널의 변수가 앱에 넘어옵니다.
/// 남으면 앱이 띄우는 hc 가 그 터미널의 범위(HC_SCOPE)로 돌고, claude · codex 가 그 탭의 계정 폴더를 써 기본 계정이 추가한 계정으로 보입니다.
/// 지울 것: 터미널 변수 셋, Herdr 계정 폴더(<앱 폴더>/accounts) 안을 가리키는 CLAUDE_CONFIG_DIR · CODEX_HOME. 사용자가 정한 다른 폴더는 둡니다.
fn inherited_vars(vars: impl IntoIterator<Item = (String, std::ffi::OsString)>, accounts: &std::path::Path) -> Vec<String> {
    vars.into_iter()
        .filter(|(k, v)| match k.as_str() {
            "HC_TERMINAL_ID" | "HC_SCOPE" | "HC_TERMINAL_SOCKET" => true,
            "CLAUDE_CONFIG_DIR" | "CODEX_HOME" => std::path::Path::new(v).starts_with(accounts),
            _ => false,
        })
        .map(|(k, _)| k)
        .collect()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    // HERDR 한국어 판: `herdr-app chat-host …` 는 창 없이 대화 중계만 돌립니다(src/chat_host.rs).
    if args.get(1).map(String::as_str) == Some("chat-host") {
        std::process::exit(chat_host::main(&args[2..]));
    }
    // HERDR 한국어 판: 화면 앱으로 켤 때(인자 없음)만, 다른 스레드가 뜨기 전에 터미널에서 넘어온 변수를 지웁니다(inherited_vars).
    if args.len() == 1 {
        let accounts = mods::app_dir().join("accounts");
        for key in inherited_vars(std::env::vars_os().filter_map(|(k, v)| Some((k.into_string().ok()?, v))), &accounts) {
            // SAFETY: main 의 첫머리라 다른 스레드가 아직 없습니다.
            unsafe { std::env::remove_var(&key) };
        }
    }
    i18n::install();
    herdr_shell::set_server_resolver(lsp_servers::resolve);
    #[cfg(target_os = "macos")]
    macos_check::startup(&args);
    #[cfg(windows)]
    if args.len() > 1 {
        attach_console();
    }
    // `herdr-app check <mod>` / `herdr-app types <mod>`: gpui-shell's own checker, with Herdr's module installed.
    if matches!(args.get(1).map(String::as_str), Some("check" | "types")) {
        if args[1] == "check" && let Err(error) = prepare_wsl_check() {
            eprintln!("herdr-app check: {error}");
            std::process::exit(1);
        }
        mods::install_check_policy();
        if args[1] == "check" && let Some(path) = link_check_path(&args[2..]) {
            let dir = if path.is_file() { path.parent().unwrap_or(path) } else { path };
            match mods::check_link_mod(dir) {
                Ok(true) if dir.join("link.js").is_file() && !dir.join("main.js").is_file() => {
                    println!("check passed: {}", dir.display());
                    return;
                }
                Ok(_) => {}
                Err(error) => {
                    eprintln!("herdr-app check: {error:#}");
                    std::process::exit(1);
                }
            }
        }
        herdr_shell::host::main_with_components(herdr_shell::FrozenComponentRegistry::default());
        return;
    }
    if matches!(args.get(1).map(String::as_str), Some("do" | "status" | "ls" | "commands" | "feedback" | "shot")) {
        std::process::exit(control::client(&args[1..]));
    }
    // Anything else from a shell answers in the shell; only a bare launch opens the window.
    match args.get(1).map(String::as_str) {
        // Already open on this home: that window comes to the front.
        None if control::raise_running() => return,
        None => {}
        Some("-h" | "--help" | "help") => return print!("{HELP}"),
        Some("--skill") => return print!("{}", include_str!("SKILL.md")),
        Some("-V" | "--version" | "version") => return println!("herdr-app {}", env!("CARGO_PKG_VERSION")),
        Some(other) => {
            eprint!("herdr-app: unknown argument {other:?}\n\n{HELP}");
            std::process::exit(2);
        }
    }

    #[cfg(target_os = "macos")]
    core_bin::fill_path();
    {
        use tracing_subscriber::layer::SubscriberExt as _;
        use tracing_subscriber::util::SubscriberInitExt as _;
        let filter = tracing_subscriber::EnvFilter::try_from_env("HERDR_APP_LOG")
            // Keep gpui_shell=info for JS console logs (SCRIPT_TARGET = "gpui_shell::script").
            .unwrap_or_else(|_| "warn,herdr_app=info,herdr_shell=info,gpui_shell=info".into());
        // HERDR 한국어 판: 같은 줄을 앱 홈의 logs/herdr-app.log 에도 남깁니다(5MB 에서 밀고 3개까지, diag.rs).
        tracing_subscriber::registry()
            .with(filter)
            .with(tracing_subscriber::fmt::layer())
            .with(tracing_subscriber::fmt::layer().with_ansi(false).with_writer(diag::RotatingLog::new(diag::log_dir())))
            .init();
    }
    // HERDR 한국어 판: panic 은 logs/crash.txt 에 남기고, UI 가 5초 넘게 멈추면 로그에 적습니다.
    diag::install_panic_hook();
    diag::watch_ui();

    update::leave_install_folder();
    // A first start sizes the app to the screen and the system's text size.
    let fresh = !settings::path().exists();
    // HERDR 한국어 판: 처음 켤 때만 운영체제 언어로 시작합니다. 그 뒤는 설정 › 화면에서 고른 언어를 따릅니다.
    if fresh && let Err(e) = settings::start_language(sys_locale::get_locale().as_deref()) {
        tracing::warn!("cannot save the first language: {e}");
    }
    let person = settings::load_person();
    update::set_mode(settings::updates_setting(&person).unwrap_or_default());
    if update::apply_on_startup() {
        return;
    }

    telemetry::clock();
    // The core people installed; without one, the setup screen installs it.
    let choices = settings::load_connection_choices().unwrap_or_default();
    wsl::init(choices.wsl);
    let core: Result<std::sync::Arc<hc::Core>, setup::Need> = match core_bin::find(choices.core.as_deref()) {
        Err(error) => Err(setup::Need::Connect(error)),
        Ok(None) => Err(setup::Need::Install),
        Ok(Some(bin)) => {
            core_bin::use_core(bin);
            match hc::Core::connect() {
                // One that can't serve this app gets the screen that fixes it.
                Ok(core) => hc::check(&core.hello).map(|()| core).map_err(setup::Need::Fix),
                Err(e) => {
                    eprintln!("herdr-app: {e:#}");
                    Err(setup::Need::connection(e))
                }
            }
        }
    };
    #[cfg(target_os = "macos")]
    core_bin::install_cli_link();
    if let Ok(core) = &core {
        update::after_update(core.clone());
    }
    update::start();
    telemetry::start(settings::telemetry_setting(&person));
    bench::start();
    // HERDR 한국어 판: 폰에서 보기를 켜 두었으면 다시 엽니다(src/phone.rs).
    // 화면 언어는 창을 만들 때(settings::set) 정해지므로, 그 전에 붙은 기기가 영어 화면을 받지 않게 저장된 언어를 먼저 정합니다.
    if let Ok(p) = &person {
        crate::i18n::set_language(crate::i18n::normalize(p.language.as_deref().unwrap_or("en")));
    }
    if core.is_ok() {
        phone::start_if_enabled();
    }
    if let Err(e) = mods::write_workspace() {
        eprintln!("herdr-app: cannot write {}: {e}", mods::app_dir().display());
    }

    gpui_platform::application()
        // Mods run programs already; the user's own links (dotfiles, Nix) may point out.
        .with_assets(herdr_shell::AppAssets::new(mods::app_dir()).following_links())
        .run(move |cx| {
            cx.set_app_identity("dev.herdr.app", "Herdr");
            let fonts = settings::BUNDLED_FONTS.iter().map(|f| std::borrow::Cow::Borrowed(*f)).collect();
            if let Err(e) = cx.text_system().add_fonts(fonts) {
                tracing::warn!("bundled fonts not loaded: {e:#}");
            }
            settings::note_fonts(cx.text_system().all_font_names());
            settings::load_home_fonts(cx);
            mods::init(cx);
            // Not restarted for it: the update goes in when the app quits.
            cx.on_app_quit(|cx| {
                if let Some(active) = wsl::active()
                    && settings::load_connection_choices().is_ok_and(|choices| choices.wsl.as_deref() != Some(active))
                {
                    wsl::keep_awake(false);
                }
                let deadline = std::time::Instant::now() + std::time::Duration::from_millis(250);
                // Where the window was, for the next start (a quit never asks the window).
                for w in cx.windows() {
                    if let Some(w) = w.downcast::<window::AppWindow>() {
                        let _ = w.update(cx, |this, window, cx| {
                            this.drain_documents(window, cx);
                            this.close_mods_now(deadline, window, cx);
                            place::save(window, cx);
                        });
                    }
                }
                mods::finish_shared();
                // HERDR 한국어 판: mod 가 띄운 프로그램(대화 탭의 claude · codex)을 앱과 함께 끝냅니다.
                mods::line_process::end_all();
                telemetry::quit();
                let _ = update::apply(update::Apply::Automatic);
                async {}
            })
            .detach();
            #[cfg(target_os = "macos")]
            macos::init(cx);
            window::follow_notification_clicks(cx);
            if fresh {
                let width = cx.primary_display().map(|d| f32::from(d.bounds().size.width));
                let zoom = settings::first_zoom(width);
                if zoom != 1.0 {
                    // HERDR 한국어 판: 위에서 정한 언어를 지우지 않게 배율만 바꿉니다.
                    let _ = settings::write_person(&settings::Person { zoom, ..settings::load_person().unwrap_or_default() });
                }
            }
            let requests = mods::install_policy();
            if let Some(tx) = mods::request_sender() {
                control::listen(tx);
            }
            match core {
                Ok(core) => open_main(core, requests, cx),
                Err(need) => setup::open(need, requests, cx),
            }
        });
}

/// The main window, on a connected core.
pub fn open_main(core: std::sync::Arc<hc::Core>, requests: async_channel::Receiver<mods::Request>, cx: &mut App) {
            let (window_bounds, display_id) = place::initial(cx);
            let options = WindowOptions {
                window_bounds: Some(window_bounds),
                display_id,
                // macOS: always see-through, so a layout can draw its own title bar
                // live; the app drags the window (window/titlebar.rs).
                titlebar: Some(TitlebarOptions {
                    title: Some("Herdr".into()),
                    // Windows: hidden for good (it can't change live); the app draws it.
                    appears_transparent: cfg!(any(target_os = "macos", windows)),
                    traffic_light_position: cfg!(target_os = "macos").then(|| point(px(12.0), px(7.0))),
                }),
                app_owns_titlebar_drag: cfg!(target_os = "macos"),
                // Linux: open with the title bar the shipped layouts draw. Turning the
                // system's off on the first render, while KWin maps the window, shrinks
                // it to 20x20; turning it on later (a "system" layout) is fine.
                window_decorations: Some(WindowDecorations::Client),
                // Herdr Dev and other side-by-side builds get their own dock icon.
                app_id: Some(std::env::var("HERDR_APP_ID").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "herdr-app".into())),
                ..Default::default()
            };
            cx.open_window(options, |window, cx| cx.new(|cx| window::AppWindow::new(core, requests, window, cx)))
                .expect("cannot open the Herdr window");
            cx.activate(true);
}

#[cfg(test)]
mod inherited_env_tests {
    use super::inherited_vars;

    // HERDR 한국어 판: Herdr 터미널 안에서 켠 앱은 그 터미널 변수와 Herdr 계정 폴더 변수만 지우고, 사용자가 정한 값은 둡니다.
    #[test]
    fn a_launch_from_a_herdr_terminal_drops_only_its_variables() {
        let accounts = std::path::Path::new("/h/.config/herdr-app/accounts");
        let vars = [
            ("HC_TERMINAL_ID", "t3n"),
            ("HC_SCOPE", "x"),
            ("HC_TERMINAL_SOCKET", "/s.sock"),
            ("CLAUDE_CONFIG_DIR", "/h/.config/herdr-app/accounts/claude/abc"),
            ("CODEX_HOME", "/h/.config/herdr-app/accounts-old/codex"),
            ("PATH", "/usr/bin"),
            ("HC_SESSION", "shots"),
        ]
        .map(|(k, v)| (k.to_owned(), std::ffi::OsString::from(v)));
        assert_eq!(inherited_vars(vars, accounts), ["HC_TERMINAL_ID", "HC_SCOPE", "HC_TERMINAL_SOCKET", "CLAUDE_CONFIG_DIR"]);
    }
}

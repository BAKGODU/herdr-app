//! Shipped JS descriptions and native rendering regressions.
use super::*;
use gpui::TestAppContext;
use herdr_shell::{ShellRuntime, plugin::DescriptionSession, policy::Policy};
use std::{
    cell::Cell,
    collections::{BTreeMap, BTreeSet},
    rc::Rc,
    sync::atomic::{AtomicU64, Ordering},
    time::Instant,
};


#[gpui::test]
fn mod_text_selection_stays_in_its_shell_root(cx: &mut TestAppContext) {
    use gpui::*;
    use gpui_base::{SelectableText, TextSelection, TextView, TextViewState};
    use herdr_shell::ShellRoot;

    struct Column {
        texts: Vec<Entity<TextViewState>>,
        label: &'static str,
    }
    impl Render for Column {
        fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
            div().flex().flex_col().size_full().gap(px(20.))
                .children(self.texts.iter().map(|text| TextView::new(text).scrollable(false).selectable(true)))
                .child(SelectableText::new("plain", format!("{} plain text", self.label)).document_order(u64::MAX))
        }
    }
    struct Columns {
        roots: Vec<Entity<ShellRoot>>,
    }
    impl Render for Columns {
        fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
            div().flex().size_full().children(self.roots.iter().map(|root| {
                div().w(px(240.)).h_full().child(root.clone())
            }))
        }
    }
    cx.update(herdr_shell::init);
    let mut texts = Vec::new();
    let (_, cx) = cx.add_window_view(|window, cx| {
        let roots = ["LEFT", "CENTER", "RIGHT"].into_iter().map(|label| {
            let blocks = ["first", "middle", "second"].into_iter().map(|block| {
                cx.new(|cx| TextViewState::markdown(&format!("{label} {block} block"), cx))
            }).collect::<Vec<_>>();
            texts.push(blocks.clone());
            let content = cx.new(|_| Column { texts: blocks, label }).into();
            cx.new(|cx| ShellRoot::new(content, window, cx))
        }).collect();
        Columns { roots }
    });
    cx.run_until_parked();
    let bounds = |column: usize, block: usize, cx: &mut VisualTestContext| {
        texts[column][block].read_with(cx, |text, _| text.bounds())
    };
    let start = bounds(1, 0, cx).origin + point(px(1.), px(10.));
    let inside = bounds(1, 2, cx);
    let neighbor = bounds(2, 2, cx);
    for end in [
        point(inside.right() - px(1.), inside.top() + px(10.)),
        point(neighbor.right() - px(1.), neighbor.top() + px(10.)),
        point(px(900.), px(400.)),
        point(px(-20.), px(400.)),
    ] {
        cx.simulate_mouse_down(start, MouseButton::Left, Modifiers::default());
        cx.simulate_mouse_move(end, Some(MouseButton::Left), Modifiers::default());
        cx.simulate_mouse_up(end, MouseButton::Left, Modifiers::default());
        cx.run_until_parked();
        let copied = cx.update(|window, cx| TextSelection::selected_text(window, cx));
        assert!(copied.contains("CENTER first block"), "{copied:?}");
        assert!(copied.contains("CENTER middle block"), "end {end:?}: {copied:?}");
        assert!(copied.contains("CENTER second block"), "end {end:?}: {copied:?}");
        assert!(!copied.contains("LEFT") && !copied.contains("RIGHT"), "{copied:?}");
        if end.y == px(400.) {
            assert!(copied.contains("CENTER plain text"), "{copied:?}");
        }
        cx.simulate_mouse_move(neighbor.center(), None, Modifiers::default());
        assert_eq!(cx.update(|window, cx| TextSelection::selected_text(window, cx)), copied);
    }
}

#[gpui::test]
fn mod_clipboard_shortcuts_follow_focus_and_reload(cx: &mut TestAppContext) {
    use gpui::*;
    use gpui_base::{TextView, TextViewState, input::{Input, InputState}};
    use herdr_shell::ShellRoot;

    struct Content {
        input: Entity<InputState>,
        text: Entity<TextViewState>,
        plain: FocusHandle,
    }
    impl Render for Content {
        fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
            div().flex().flex_col().size_full()
                .child(Input::new(&self.input))
                .child(TextView::new(&self.text).scrollable(false).selectable(true))
                .child(div().track_focus(&self.plain).child("plain"))
        }
    }
    struct Root(Entity<ShellRoot>);
    impl Render for Root {
        fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
            div().key_context("Herdr layout=main").size_full()
                .on_action(|action: &herdr_shell::action::ShellAction, _, app| {
                    assert_eq!(action.id(), "app.help");
                    app.write_to_clipboard(ClipboardItem::new_string("override".into()));
                })
                .child(div().key_context("Mod mod=test").size_full().child(self.0.clone()))
        }
    }
    let install = |keys: &str, app: &mut App| crate::keys::install(crate::keys::parse(keys, app).unwrap(), app);
    cx.update(herdr_shell::init);
    cx.update(|app| install(crate::keys::DEFAULTS, app));
    let text = cx.new(|cx| TextViewState::markdown("selected", cx));
    let plain = cx.update(|app| app.focus_handle());
    let mut field = None;
    let (_, cx) = cx.add_window_view(|window, cx| {
        let input = cx.new(|cx| InputState::new(window, cx));
        field = Some(input.clone());
        let content = cx.new(|_| Content { input, text: text.clone(), plain: plain.clone() });
        Root(cx.new(|cx| ShellRoot::new(content.into(), window, cx)))
    });
    cx.run_until_parked();
    let input = field.unwrap();
    let (copy, paste, select) = if cfg!(target_os = "macos") { ("cmd-c", "cmd-v", "cmd-a") } else { ("ctrl-c", "ctrl-v", "ctrl-a") };
    let check_copy = |key: &str, expected: &str, cx: &mut VisualTestContext| {
        cx.update(|_, app| app.write_to_clipboard(ClipboardItem::new_string("unchanged".into())));
        cx.simulate_keystrokes(key);
        cx.run_until_parked();
        let actual = cx.update(|_, app| app.read_from_clipboard().unwrap().text().unwrap());
        assert_eq!(actual, expected, "{key}");
    };
    let shipped = if cfg!(target_os = "macos") {
        vec![(copy, paste)]
    } else {
        vec![(copy, paste), ("ctrl-shift-c", "ctrl-shift-v"), ("ctrl-insert", "shift-insert")]
    };
    let custom = r#"{
        "terminal":{"alt-c":"terminal.copy","alt-v":"terminal.paste","f8":"terminal.copy","f9":"terminal.copy"},
        "global":{"f6":"terminal.copy","f7":{"command":"terminal.paste"}},
        "layout:main":{"f2":"terminal.copy","f3":"terminal.paste"},
        "mod:test":{"f4":{"command":"terminal.copy"},"f5":"terminal.paste","f8":"terminal","f9":"app.help"}
    }"#;
    for (reload, aliases) in [(None, shipped), (Some(custom), vec![("alt-c", "alt-v"), ("f2", "f3"), ("f4", "f5"), ("f6", "f7")])] {
        if let Some(keys) = reload {
            cx.update(|_, app| install(keys, app));
        }
        for (c, v) in aliases {
            cx.update(|window, app| input.update(app, |input, cx| {
                input.set_value("field", window, cx);
                input.focus(window, cx);
                input.select_all(window, cx);
            }));
            cx.run_until_parked();
            check_copy(c, "field", cx);
            cx.update(|_, app| app.write_to_clipboard(ClipboardItem::new_string("pasted".into())));
            cx.simulate_keystrokes(v);
            cx.run_until_parked();
            input.read_with(cx, |input, _| assert_eq!(input.value().as_str(), "pasted", "{v}"));
            check_copy(c, "unchanged", cx);

            cx.update(|window, app| text.read(app).focus_handle().clone().focus(window, app));
            cx.run_until_parked();
            cx.simulate_keystrokes(select);
            check_copy(c, "selected", cx);
            cx.update(|window, app| plain.focus(window, app));
            cx.run_until_parked();
            check_copy(c, "selected", cx);
            check_copy(copy, "selected", cx);
        }
    }
    check_copy("f8", "unchanged", cx);
    check_copy("f9", "override", cx);
}

struct Staged(PathBuf);
impl Staged {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let path = crate::test_tmp().join(format!(
            "herdr-render-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&path).unwrap();
        let staged = Self(path);
        for (folder, files) in [("mods", DEFAULT_MODS), ("frame", FRAME_MODS)] {
            for (name, bytes) in files {
                let path = staged.0.join(folder).join(name);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(path, bytes).unwrap();
            }
        }
        staged
    }
    fn entries(&self) -> Vec<String> {
        let mut entries = Vec::new();
        for folder in ["mods", "frame"] {
            for entry in std::fs::read_dir(self.0.join(folder)).unwrap() {
                let entry = entry.unwrap();
                assert!(entry.path().join("main.js").is_file(), "missing main.js: {:?}", entry.path());
                entries.push(format!("{folder}/{}", entry.file_name().to_str().unwrap()));
            }
        }
        entries.sort();
        entries
    }
    fn wrapper(&self, entry: &str, setup: &str) -> PathBuf {
        let dir = self.0.clone();
        std::fs::write(dir.join("main.js"), format!(
            "import * as herdr from 'herdr'; import Real from './{entry}/main.js'; export default class Scenario extends Real {{ init(props, cx) {{ super.init(props, cx); {setup} }} }}"
        )).unwrap();
        dir
    }
}
impl Drop for Staged {
    fn drop(&mut self) {
        std::fs::remove_dir_all(&self.0).unwrap();
    }
}

#[derive(Default)]
struct Calls {
    unexpected: Vec<String>,
    effects: Vec<(String, Vec<Value>)>,
    shared: BTreeMap<String, Value>,
}

fn updates(app: &str, core: &str) -> Value {
    json!({
        "app": {
            "version": "0.1.0",
            "updates": app != "source",
            "ready": (app == "ready").then_some("0.1.1"),
            "available": matches!(app, "available" | "downloading" | "failed").then_some("0.1.1"),
            "downloading": app == "downloading",
            "error": (app == "failed").then_some("offline"),
        },
        "core": {"version":"0.1.5", "ready":(core == "ready").then_some("0.1.6"), "managed":(core == "managed").then_some("homebrew"), "error":(core == "error").then_some("offline"), "updating":core == "updating"},
        "mode": "auto", "off_because": null, "check_failed": false,
        "checked":1700000000, "checks":app != "source", "checking":false
    })
}

fn fixture(populated: bool, props: Value, update: Value) -> BTreeMap<String, Value> {
    let program =
        json!({"key":"pi", "name":"Pi", "icon":null, "tint":true, "tile":"#334455", "color":"#aabbcc", "shell":false, "agent":true});
    let mut values = BTreeMap::from([
        ("props".into(), props),
        ("paneId".into(), Value::Null),
        ("quitting".into(), json!(false)),
        ("clipboardImages".into(), json!([])),
        ("clipboardFiles".into(), json!([])),
        ("writeClipboardHtml".into(), json!(false)),
        ("textRows".into(), Value::Null),
        ("clipboardText".into(), json!("")),
        ("droppedFiles".into(), json!({"images": [], "files": []})),
        ("checking".into(), json!(false)),
        ("machines".into(), json!([{ "name": null, "layout": "ready" }])),
        ("spaces".into(), json!([])), ("agents".into(), json!([])), ("terminals".into(), json!([])), ("terminalRows".into(), Value::Null), ("panes".into(), json!([])), ("focused".into(), Value::Null),
        ("layout".into(), serde_json::from_str(include_str!("../../defaults/layouts/main.json")).unwrap()),
        ("layoutOptions".into(), json!({})),
        ("layouts".into(), json!(crate::window::shipped_layouts())),
        ("theme".into(), serde_json::to_value(&*crate::settings::theme()).unwrap()),
        ("settings".into(), serde_json::to_value(crate::settings::Settings::default()).unwrap()),
        ("themes".into(), json!([{"name":"graphite", "colors": &*crate::settings::theme()}])),  ("fonts".into(), json!(["Monospace", "Sans"])),
        ("updates".into(), update),
        ("telemetry".into(), json!({"enabled":true,"setting":true,"sends":true,"off_because":null,"endpoint":"https://invalid.example", "draft":{},"queued":[],"last_sent":null})),
        ("window".into(), json!({"platform":"linux","titlebar":"none","buttons":true,"maximized":false,"fullscreen":false,"active":true,"visible":true})),
        ("placement".into(), Value::Null),
        ("home".into(), json!("/fixture")), ("appHome".into(), json!("/fixture/app")),
        ("keys".into(), Value::Array(serde_json::from_str::<BTreeMap<String, BTreeMap<String, String>>>(include_str!("../../defaults/keys.json")).unwrap().into_iter().flat_map(|(section, bindings)| bindings.into_iter().map(move |(keys, action)| json!({"section":section,"keys":keys,"action":action}))).collect())),
        ("defaultKeys".into(), Value::Array(serde_json::from_str::<BTreeMap<String, BTreeMap<String, String>>>(include_str!("../../defaults/keys.json")).unwrap().into_iter().flat_map(|(section, bindings)| bindings.into_iter().map(move |(keys, action)| json!({"section":section,"keys":keys,"action":action}))).collect())),
        ("commands".into(), Value::Array(crate::commands::COMMANDS.iter().map(|c| json!({"name":c.name,"about":c.about,"args":c.args.iter().map(|a| json!({"name":a.name,"required":a.required})).collect::<Vec<_>>()})).collect())),
    ]);
    if populated {
        values.insert("spaces".into(), json!([
            {"id":"s1","index":1,"name":"Local","folder":"/fixture/project","machine":null,"branch":"main","active":true,"status":"working","tabs":[{"id":"tab1","index":1,"name":"Build","active":true,"status":"working","panes":1,"zoomed":false,"settled":false,"settled_at":null,"changed_at":1700000000000i64,"working_since":1700000000000i64}]},
            {"id":"s2","index":2,"name":"Remote","folder":"/remote/project","machine":"remote","branch":null,"active":false,"status":"done","tabs":[{"id":"tab2","index":1,"name":"Done","active":true,"status":"done","panes":1,"zoomed":false,"settled":false,"settled_at":null,"changed_at":null,"working_since":null}]}
        ]));
        values.insert("panes".into(), json!([{"pane":"p1","terminal":"t1","tab":"tab1","title":"Build","cwd":"/fixture/project","branch":"main","status":"working","app":"pi","program":program,"focused":true,"zoomed":false}, {"pane":"p2","terminal":"t2","tab":"tab2","title":"Remote task","cwd":"/remote/project","branch":null,"status":"done","app":"pi","program":program,"focused":false,"zoomed":false}]));
        values.insert("terminals".into(), json!([{"address":"t1","name":"Build","title":"Build","argv":["pi"],"parent":null,"labels":{},"state":"running","status":"working","report":{"app":"pi"},"program":program,"cwd":"/fixture/project"}, {"address":"t2","name":"Remote task","title":"Remote task","argv":["pi"],"parent":null,"labels":{},"state":"running","status":"done","report":{"app":"pi"},"program":program,"cwd":"/remote/project"}]));
        values.insert("agents".into(), json!([{"address":"t1","pane":"p1","space":"s1","space_name":"Local","tab":"tab1","tab_index":1,"tab_name":"Build","status":"working","app":"pi","program":program,"title":"Build","seq":1,"focused":true}, {"address":"t2","pane":"p2","space":"s2","space_name":"Remote","tab":"tab2","tab_index":1,"tab_name":"Done","status":"done","app":"pi","program":program,"title":"Remote task","seq":2,"focused":false}]));
        values.insert(
            "focused".into(),
            json!({"space":"s1","tab":"tab1","pane":"p1","terminal":"t1","agent":"t1","shown":null,"cwd":"/fixture/project"}),
        );
    }
    values
}

fn module(mut values: BTreeMap<String, Value>, calls: Rc<RefCell<Calls>>, phone_mod: bool) -> HostModule {
    let public_open = values.remove("phone.public").and_then(|v| v.as_str().map(str::to_owned)).unwrap_or_else(|| "off".into());
    let settings_frame = values.contains_key("unavailableLayoutOptions");
    let mut module = HostModule::new("herdr");
    for (name, value) in values {
        module = module.function(name, move |_| Ok(to_host(&value)));
    }
    // HERDR 한국어 판: 시험에서는 번역하지 않은 글을 그대로 돌려줍니다.
    module = module.function("translate", |a| Ok(a.string(0)?.to_owned().into()));
    module = module.function("feedbackPreview", |a| {
        Ok(to_host(
            &json!({"available":true,"body":{"message":a.string(0)?,"email":a.string(1)?}}),
        ))
    });
    let shared = calls.clone();
    module = module.function("shared", move |a| {
        Ok(shared.borrow().shared.get(a.string(0)?).map(to_host).unwrap_or(HostValue::Null))
    });
    let shared = calls.clone();
    module = module.function("setShared", move |a| {
        shared.borrow_mut().shared.insert(a.string(0)?.into(), from_host(a.value(1)?));
        Ok(HostValue::Null)
    });
    for name in ["run", "playSound", "setAgentOrder", "setWindowTitle", "setBadge", "systemNotify", "withdrawSystemNotification", "openOverlay", "closeOverlay", "notify", "presentUpdateNotes"] {
        let calls = calls.clone();
        module = module.function(name, move |a| {
            if name == "run" {
                let command = a.string(0)?;
                let command = crate::commands::find(command).unwrap_or_else(|| panic!("unknown shipped mod command {command}"));
                let args = a.get(1).map(from_host).unwrap_or(Value::Null);
                crate::commands::validate_args(command, &args).unwrap();
            }
            calls
                .borrow_mut()
                .effects
                .push((name.into(), (0..2).filter_map(|i| a.get(i).map(from_host)).collect()));
            Ok(if name == "openOverlay" || name == "notify" {
                "fixture-overlay".into()
            } else {
                HostValue::Null
            })
        });
    }
    for name in ["feedbackPasteImage", "feedbackClearImages", "feedbackAttachImages"] {
        module = module.function(name, |_| Ok(HostValue::Null));
    }
    module = module.async_function("feedbackPickImages", |_| Ok(async { Ok(HostValue::Array(vec![])) }));
    module = module.async_function("knownAgents", |_| Ok(async { Ok(HostValue::Array(vec![])) }));
    module = module.async_function("pickFolder", |_| Ok(async { Ok(HostValue::Null) }));
    module = module.async_function("pickFiles", |_| Ok(async { Ok(HostValue::Null) }));
    module = module.async_function("nextCommand", |_| Ok(std::future::pending::<herdr_shell::HostResult>()));
    // HERDR 한국어 판: 대화 탭의 프로세스 API. 렌더 시험에서는 아무것도 띄우지 않습니다.
    module = module.function("startProcess", |_| Err(herdr_shell::HostError::new("no processes in render tests")));
    module = module.function("connectProcess", |_| Err(herdr_shell::HostError::new("no sockets in render tests")));
    // HERDR 한국어 판: 살아 있는 프로세스는 없는 것으로 답합니다.
    module = module.function("aliveProcesses", |_| Ok(HostValue::Array(vec![])));
    module = module.function("coreConfigDir", |_| Ok(HostValue::Str("/fixture/.config/herdr-core".into())));
    module = module.function("programPath", |_| Ok(HostValue::Str("/usr/bin:/bin".into())));
    module = module.function("keepAwake", |_| Ok(HostValue::Bool(false)));
    module = module.function("appExecutable", |_| Ok(HostValue::Str("/Applications/Herdr.app/Contents/MacOS/herdr-app".into())));
    module = module.function("writeProcess", |_| Ok(HostValue::Bool(false)));
    module = module.async_function("readProcess", |_| Ok(async { Ok(HostValue::Null) }));
    module = module.function("processErrors", |_| Ok(HostValue::Str(String::new())));
    module = module.function("stopProcess", |_| Ok(HostValue::Null));
    module = module.async_function("nextSystemNotificationClick", |_| Ok(std::future::pending::<herdr_shell::HostResult>()));
    module = module.cancellable_async_function("watchFolder", HostValue::Array(vec![]), |_| Ok(std::future::pending::<herdr_shell::HostResult>()));
    for name in ["exec", "hc", "readTextFile", "writeTextFile", "sendFeedback", "listDir", "readLines", "readSqlite", "appendTextFile", "removeFile", "copyFile", "linkPath"] {
        let calls = calls.clone();
        module = module.async_function(name, move |a| {
            let first = a.get(0).map(from_host).unwrap_or(Value::Null);
            let reply = match name {
                // HERDR 한국어 판: 대화 탭은 이 컴퓨터의 실측 기록(~/.config/herdr-core/measured.json)을 읽고, 없으면 빈 목록으로 둡니다.
                // 개인 정보 설정 페이지는 대화 보관 기간을 ~/.claude/settings.json 에서 읽고, 없으면 기본값으로 둡니다.
                // 대화 목록은 브라우저로 보기의 요청(<앱 폴더>/data/phone/remote.json)을 1.5초마다 읽고, 없으면 할 일이 없습니다.
                "readTextFile"
                    if first == "/fixture/app/settings.json"
                        || first == "/fixture/.ssh/config"
                        || first == "/fixture/.config/herdr-core/measured.json"
                        || first == "/fixture/.claude/settings.json"
                        || first == "/fixture/app/data/phone/remote.json"
                        // HERDR 한국어 판: 기본 편집기는 따로 설치한 diff 모드(git-diff)가 있는지 봅니다.
                        || first == "/fixture/app/mods/git-diff/mod.json" =>
                {
                    Some(Value::Null)
                }
                "writeTextFile" if first == "/fixture/app/settings.json" => Some(Value::Null),
                "readTextFile" => first
                    .as_str()
                    .and_then(|p| p.strip_prefix("/fixture/app/layouts/"))
                    .and_then(|p| p.strip_suffix(".json"))
                    .filter(|n| crate::window::shipped_layouts().contains(n))
                    .map(|_| json!("{}")),
                "hc" if first == json!(["machine", "ls", "--json"]) => {
                    Some(json!({"code":0,"stdout":"{\"machines\":[{\"name\":\"remote\",\"state\":\"online\"}]}","stderr":""}))
                }
                "hc" if first == json!(["machine", "add", "host", "--json"]) => {
                    Some(json!({"code":1,"stdout":"{\"error\":{\"kind\":\"host_key\",\"message\":\"unknown host key\"}}","stderr":""}))
                }
                "hc" if first == json!(["--json", "network", "status"]) => {
                    Some(json!({"code":0,"stdout":"{\"joined\":false,\"admin\":false}","stderr":""}))
                }
                "exec" if first == "hc" && a.get(1).map(from_host) == Some(json!(["--json", "network", "status"])) => {
                    Some(json!({"code":0,"stdout":"{\"joined\":false,\"admin\":false}","stderr":""}))
                }
                "exec" if first == "hc" && a.get(1).map(from_host) == Some(json!(["--json", "server", "status"])) => {
                    Some(json!({"code":0,"stdout":"{\"core\":{\"name\":\"desktop\"}}","stderr":""}))
                }
                // HERDR 한국어 판: 대화 탭은 중계 소켓 폴더를 만들고 앱의 PATH 를 읽은 뒤 hc run 으로 중계를 띄웁니다.
                // 여기서는 코어가 없어 hc run 이 실패하고, 탭은 그 사실을 대화에 적습니다.
                // HERDR 한국어 판: 기본 편집기는 이틀 지난 미리보기 폴더를 지웁니다.
                "exec" if first == "find" && a.get(1).map(from_host).and_then(|v| v.get(0).cloned()) == Some(json!("/fixture/app/data/file-editor-preview")) => {
                    Some(json!({"code":0,"stdout":"","stderr":""}))
                }
                "exec" if first == "mkdir" => Some(json!({"code":0,"stdout":"","stderr":""})),
                "exec" if first == "sh" && a.get(1).map(from_host) == Some(json!(["-c", "printf %s \"$PATH\""])) => {
                    Some(json!({"code":0,"stdout":"/usr/bin:/bin","stderr":""}))
                }
                "hc" if first.get(0) == Some(&json!("run")) => Some(json!({"code":1,"stdout":"","stderr":"no core in render tests"})),
                // HERDR 한국어 판: 대화 탭은 열 때 로그인 상태를 묻습니다(로그인 안내). 여기서는 로그인한 것으로 답합니다.
                "exec" if first == "claude" && a.get(1).map(from_host) == Some(json!(["auth", "status", "--json"])) => {
                    Some(json!({"code":0,"stdout":"{\"loggedIn\":true,\"email\":\"test@example.com\",\"subscriptionType\":\"max\"}","stderr":""}))
                }
                // The files panel lists a folder with sh: kind and name pairs.
                "exec" if first == "sh" && a.get(1).map(from_host).and_then(|v| v.get(2).cloned()) == Some(json!("files")) => {
                    Some(json!({"code":0,"stdout":"d\u{0}src\u{0}f\u{0}README.md\u{0}","stderr":""}))
                }
                "exec" if first == "wsl.exe" && a.get(1).map(from_host) == Some(json!(["--list", "--quiet"])) => {
                    Some(json!({"code":0,"stdout":"Ubuntu\nDebian\ndocker-desktop\n","stderr":""}))
                }
                "exec"
                    if first == "git"
                        && [
                            json!(["rev-parse", "--show-toplevel"]),
                            json!(["rev-parse", "--path-format=absolute", "--show-toplevel"]),
                            json!(["rev-parse", "--path-format=absolute", "--git-common-dir"]),
                            json!(["status", "--porcelain=v2", "--branch"]),
                            json!(["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"]),
                            json!(["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain"]),
                            json!(["rev-parse", "--abbrev-ref", "HEAD"]),
                        ]
                        .contains(&a.get(1).map(from_host).unwrap_or(Value::Null)) =>
                {
                    Some(json!({"code":128,"stdout":"","stderr":"fixture: not a git repository"}))
                }
                // HERDR 한국어 판: sh 대신 쓰는 파일 기능은 빈 기계처럼 답합니다(폴더 · 파일 없음).
                "listDir" | "readLines" | "readSqlite" | "appendTextFile" | "copyFile" | "linkPath" => Some(Value::Null),
                "removeFile" => Some(json!(false)),
                _ => None,
            };
            let result = if let Some(reply) = reply {
                Ok(to_host(&reply))
            } else {
                let message = format!("unexpected {name}: {first}, {:?}", a.get(1));
                calls.borrow_mut().unexpected.push(message.clone());
                Err(HostError::new(message))
            };
            Ok(std::future::ready(result))
        });
    }
    // HERDR 한국어 판: 폰에서 보기는 켜진 서버 · 주소 둘(하나는 가상 어댑터) · 짝 맺은 폰 하나(연결됨)로 답합니다(설정 화면 · 사이드바 팝업).
    // https 를 켜 인증서 지문이 보이고, 그 폰은 알림을 켰습니다.
    let status = json!({"enabled":true,"running":true,"port":6790,"error":null,"https":true,"ca":{"name":"Herdr local CA test 0a1b2c","fingerprint":"AB:CD"},
        "addresses":[{"ip":"192.168.0.5","name":"en0","virtual":false},{"ip":"10.211.55.2","name":"bridge100","virtual":true}],
        "devices":[{"key":"k1","name":"iPhone","paired":1700000000000i64,"seen":1700000000000i64,"online":true,"push":true}]});
    // HERDR 한국어 판: 설정의 언어 목록은 앱의 언어 표(src/i18n.rs 의 languages)를 그대로 씁니다.
    if settings_frame {
        module = module.function("languages", |_| {
            let list: Vec<Value> = crate::i18n::languages().iter().map(|(code, name)| json!({ "code": code, "name": name })).collect();
            Ok(to_host(&Value::Array(list)))
        });
    }
    if settings_frame || phone_mod {
        // 퍼블릭 접근의 상태입니다: 값 phone.public 의 off · timed(시간을 정함) · kept(끌 때까지) · retry(다시 열기를 기다림). phonePublic({ on: true }) 을 부르면 timed 입니다.
        let open = Rc::new(RefCell::new(public_open));
        let answer = move |now: &str| {
            let open = now == "timed" || now == "kept";
            let mut status = status.clone();
            let host = "calm-sample-name.trycloudflare.com";
            status["public"] = json!({"installed":true,"state":if open { "on" } else if now == "retry" { "starting" } else { "off" },"host":open.then_some(host),
                "until":(now == "timed").then_some(4102444800000i64),"minutes":0,"choices":[0,60,240,720,1440],"error":(now == "retry").then_some("no route to host")});
            if open {
                status["addresses"].as_array_mut().unwrap().insert(0, json!({"ip":host,"name":"public","virtual":false}));
            }
            to_host(&status)
        };
        for name in ["phoneStatus", "phoneSet", "phoneForget", "phoneHttps", "phonePublic"] {
            let (open, answer) = (open.clone(), answer.clone());
            module = module.function(name, move |a| {
                if name == "phonePublic" && let Some(on) = from_host(a.value(0)?)["on"].as_bool() {
                    *open.borrow_mut() = if on { "timed" } else { "off" }.into();
                }
                Ok(answer(&open.borrow()))
            });
        }
        module = module.function("phonePair", |_| {
            Ok(to_host(&json!({"url":"http://192.168.0.5:6790/#p=x","expires":4102444800000i64,"qr":{"size":3,"rows":["101","010","101"]}})))
        });
    }
    if phone_mod {
        module.declarations(format!("{DECLARATIONS}\n{}", super::PHONE_DECLARATIONS))
    } else if settings_frame {
        module.declarations(super::settings_frame_declarations())
    } else {
        module.declarations(DECLARATIONS)
    }
}

#[gpui::test]
fn mod_copies_share_code_without_sharing_props_state_or_lifetime(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let root = staged.0.join("cache");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("main.js"), r#"
import { View, div } from 'gpui-kit';
import { props, mark, next } from 'copy';
const evaluation = mark();
const row = globalThis.__template(value => div().child(value));
export default class Panel extends View {
  init(_, cx) {
    if (props() === 'bad') throw Error('bad props');
    this.count = 0;
    this.count++;
    this.async = 'waiting';
    cx.spawn(async cx => { await next(); this.async = props(); cx.notify(); });
  }
  render() { return row(props() + ':' + this.count + ':' + evaluation + ':' + this.async); }
}
"#).unwrap();
    let marks = Rc::new(Cell::new(0));
    let policy = |name: &'static str| {
        let marks = marks.clone();
        Policy::new().with_host_module(HostModule::new("copy")
            .function("props", move |_| Ok(name.into()))
            .function("mark", move |_| { marks.set(marks.get() + 1); Ok((marks.get() as f64).into()) })
            .async_function("next", |_| Ok(std::future::ready(Ok(HostValue::Null))))
        ).unwrap()
    };
    let runtime = ShellRuntime::new_isolated().unwrap();
    let window = cx.add_window(|_, _| Empty);
    let (first, mut second) = window.update(cx, |_, window, cx| {
        let mut first = DescriptionSession::load(runtime.clone(), &root, policy("A"), window, cx).unwrap();
        let mut second = DescriptionSession::load(runtime.clone(), &root, policy("B"), window, cx).unwrap();
        assert!(first.describe(window, cx).unwrap().contains("A:1:1"));
        assert!(second.describe(window, cx).unwrap().contains("B:1:1"));
        assert!(DescriptionSession::load(runtime.clone(), &root, policy("bad"), window, cx).is_err());
        (first, second)
    }).unwrap();
    cx.run_until_parked();
    drop(first);
    cx.run_until_parked();
    window.update(cx, |_, window, cx| {
        let tree = second.describe(window, cx).unwrap();
        assert!(tree.contains("B:1:1:B"), "{tree}");
    }).unwrap();
    drop(second);
    cx.run_until_parked();
    window.update(cx, |_, window, cx| {
        let mut reopened = DescriptionSession::load(runtime.clone(), &root, policy("C"), window, cx).unwrap();
        assert!(reopened.describe(window, cx).unwrap().contains("C:1:1"));
    }).unwrap();
    assert_eq!(marks.get(), 1, "reopening and failed init must reuse evaluated code");
    window.update(cx, |_, window, _| window.remove_window()).unwrap();
    cx.run_until_parked();
}

#[gpui::test]
fn changes_retries_when_the_files_copy_owning_its_git_scan_closes_or_reloads(cx: &mut TestAppContext) {
    use std::time::Duration;

    cx.update(herdr_shell::init);
    for started in [false, true] {
        for reload in [false, true] {
            let staged = Staged::new();
            let runtime = ShellRuntime::new_isolated().unwrap();
            let files_entry = staged.0.join("mods/files/main.js");
            let files_source = std::fs::read_to_string(&files_entry).unwrap();
            // GPUI advances the timers, so use the same clock for scan timestamps.
            // Files loads first and sets Date.now() for both mods in this VM.
            std::fs::write(
                &files_entry,
                format!("import {{ now }} from 'test-clock'; Date.now = now;\n{files_source}"),
            ).unwrap();
            let revision = Rc::new(Cell::new(0));
            let source_revision = revision.clone();
            runtime.set_source_revision_provider(move |_| Some(source_revision.get()));
            let git_calls = Rc::new(Cell::new(0));
            let calls = git_calls.clone();
            let preview_reads = Rc::new(Cell::new(0));
            let reads = preview_reads.clone();
            let mut values = fixture(true, Value::Null, updates("current", "current"));
            values.insert("focused".into(), Value::Null);
            let herdr = module(values, Rc::new(RefCell::new(Calls::default())), false)
                .async_function("exec", move |a| {
                    let args = strings(a.get(1));
                    let (output, blocked) = if a.string(0)? == "sh" {
                        ("f\0recovered.txt\0", false)
                    } else if args.iter().any(|arg| arg == "--show-toplevel") {
                        ("/fixture/project\n", false)
                    } else {
                        assert!(args.iter().any(|arg| arg == "status"), "{args:?}");
                        calls.set(calls.get() + 1);
                        ("?? recovered.txt\0", started && calls.get() == 1)
                    };
                    Ok(async move {
                        if blocked {
                            std::future::pending().await
                        } else {
                            Ok(to_host(&json!({"code":0,"stdout":output,"stderr":""})))
                        }
                    })
                })
                .async_function("readTextFile", move |a| {
                    assert_eq!(a.string(0)?, "/fixture/project/recovered.txt");
                    reads.set(reads.get() + 1);
                    Ok(std::future::ready(Ok("recovered diff".into())))
                });
            let executor = cx.executor();
            let epoch = executor.now();
            let clock = HostModule::new("test-clock").function("now", move |_| {
                Ok((executor.now().duration_since(epoch).as_millis() as f64).into())
            });
            let policy = Policy::new()
                .with_host_module(herdr).unwrap()
                .with_host_module(clock).unwrap();
            herdr_shell::policy::set_default(policy);

            let window = cx.add_window(|_, _| Empty);
            let mut visual = gpui::VisualTestContext::from_window(window.into(), cx);
            let files = visual.update(|window, cx| {
                runtime.try_load(staged.0.join("mods/files"), window, cx).unwrap()
            });
            visual.run_until_parked();
            let changes = visual.update(|window, cx| {
                let root = runtime.try_load(staged.0.join("mods/changes"), window, cx).unwrap();
                let view: gpui::Entity<herdr_shell::ScriptView> = root.read(cx).content().clone().downcast().unwrap();
                window.replace_root(cx, |_, _| RootedView(root));
                view
            });
            visual.run_until_parked();
            if started {
                visual.executor().advance_clock(Duration::from_millis(25));
                visual.run_until_parked();
            }
            assert_eq!(git_calls.get(), usize::from(started));

            visual.update(|window, cx| {
                if reload {
                    std::fs::write(&files_entry, r#"
                        import { View, div } from "gpui-kit";
                        export default class extends View { render() { return div(); } }
                    "#).unwrap();
                    revision.set(1);
                    runtime.reload_now(&files, window, cx).unwrap();
                } else {
                    runtime.close_now(&files, Instant::now() + Duration::from_millis(250), window, cx);
                }
            });
            drop(files);
            visual.run_until_parked();
            for _ in 0..4 {
                visual.executor().advance_clock(Duration::from_millis(50));
                visual.run_until_parked();
            }
            assert_eq!(git_calls.get(), 1 + usize::from(started), "started={started}, reload={reload}");
            let tree = visual.update(|window, cx| {
                window.draw(cx).clear(cx);
                changes.read(cx).snapshot().unwrap().debug_tree()
            });
            assert!(tree.contains("recovered.txt"), "{tree}");
            assert_eq!(preview_reads.get(), 1, "started={started}, reload={reload}");
            visual.update(|window, _| window.remove_window());
        }
    }
}

#[gpui::test]
fn mod_code_revisions_share_successes_and_failures_without_poisoning_old_copies(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let root = staged.0.join("cache");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("main.js"), r#"
import { View, div } from 'gpui-kit';
import { version } from './part.js';
export default class Panel extends View { render() { return div().child('version:' + version); } }
"#).unwrap();
    std::fs::write(root.join("part.js"), "import { mark } from 'copy'; mark(); export const version = 1;").unwrap();
    let marks = Rc::new(Cell::new(0));
    let policy = || {
        let marks = marks.clone();
        Policy::new().with_host_module(HostModule::new("copy").function("mark", move |_| {
            marks.set(marks.get() + 1); Ok(HostValue::Null)
        })).unwrap()
    };
    let runtime = ShellRuntime::new_isolated().unwrap();
    let window = cx.add_window(|_, _| Empty);
    window.update(cx, |_, window, cx| {
        let mut old = DescriptionSession::load(runtime.clone(), &root, policy(), window, cx).unwrap();
        for version in [2, 3] {
            std::fs::write(root.join("part.js"), format!("import {{ mark }} from 'copy'; mark(); export const version = {version};{}", " ".repeat(version))).unwrap();
            for _ in 0..20 {
                let mut new = DescriptionSession::load(runtime.clone(), &root, policy(), window, cx).unwrap();
                assert!(new.describe(window, cx).unwrap().contains(&format!("version:{version}")));
            }
        }
        assert_eq!(marks.get(), 3);
        std::fs::write(root.join("part.js"), "import { mark } from 'copy'; mark(); throw Error('broken save'); export const version = 4;").unwrap();
        for _ in 0..20 {
            assert!(DescriptionSession::load(runtime.clone(), &root, policy(), window, cx).is_err());
        }
        assert_eq!(marks.get(), 4, "a failed revision evaluates once, not on every open");
        assert!(old.describe(window, cx).unwrap().contains("version:1"));
        std::fs::write(root.join("part.js"), "import { mark } from 'copy'; mark(); export const version = 5;").unwrap();
        let mut fixed = DescriptionSession::load(runtime.clone(), &root, policy(), window, cx).unwrap();
        assert!(fixed.describe(window, cx).unwrap().contains("version:5"));
        assert_eq!(marks.get(), 5);
        assert!(DescriptionSession::load(runtime.clone(), &root, Policy::new(), window, cx).is_err(),
            "an ungranted host module must not reuse another policy's linked class");
    }).unwrap();
    window.update(cx, |_, window, _| window.remove_window()).unwrap();
    cx.run_until_parked();
}

#[gpui::test]
fn mod_host_imports_keep_sync_async_and_missing_export_surfaces_distinct(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let root = staged.0.join("cache");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("main.js"), r#"
import { View, div } from 'gpui-kit';
import { value } from 'copy';
export default class Panel extends View {
  init() { this.kind = typeof value(); }
  render() { return div().child('kind:' + this.kind); }
}
"#).unwrap();
    let runtime = ShellRuntime::new_isolated().unwrap();
    let window = cx.add_window(|_, _| Empty);
    window.update(cx, |_, window, cx| {
        let sync = HostModule::new("copy").function("value", |_| Ok(HostValue::Number(1.0)));
        let mut a = DescriptionSession::load(runtime.clone(), &root, Policy::new().with_host_module(sync).unwrap(), window, cx).unwrap();
        assert!(a.describe(window, cx).unwrap().contains("kind:number"));
        let asynchronous = HostModule::new("copy").async_function("value", |_| Ok(std::future::ready(Ok(HostValue::Null))));
        let mut b = DescriptionSession::load(runtime.clone(), &root, Policy::new().with_host_module(asynchronous).unwrap(), window, cx).unwrap();
        assert!(b.describe(window, cx).unwrap().contains("kind:object"));
        let missing = HostModule::new("copy").function("other", |_| Ok(HostValue::Null));
        assert!(DescriptionSession::load(runtime.clone(), &root, Policy::new().with_host_module(missing).unwrap(), window, cx).is_err());
        assert!(a.describe(window, cx).unwrap().contains("kind:number"));
    }).unwrap();
    window.update(cx, |_, window, _| window.remove_window()).unwrap();
    cx.run_until_parked();
}

struct Empty;
impl gpui::Render for Empty {
    fn render(&mut self, _: &mut gpui::Window, _: &mut gpui::Context<Self>) -> impl gpui::IntoElement {
        gpui::div()
    }
}

fn describe(
    cx: &mut TestAppContext,
    staged: &Staged,
    entry: &str,
    populated: bool,
    props: Value,
    update: Value,
    setup: Option<&str>,
) -> anyhow::Result<String> {
    describe_with_values(cx, staged, entry, fixture(populated, props, update), setup)
}

fn describe_with_values(
    cx: &mut TestAppContext,
    staged: &Staged,
    entry: &str,
    mut values: BTreeMap<String, Value>,
    setup: Option<&str>,
) -> anyhow::Result<String> {
    if entry == "frame/settings" {
        values.insert("unavailableLayoutOptions".into(), json!({}));
    }
    let calls = Rc::new(RefCell::new(Calls::default()));
    static NEXT_STORE: AtomicU64 = AtomicU64::new(0);
    let policy = Policy::new()
        .with_storage_path(staged.0.join(format!("store-{}.json", NEXT_STORE.fetch_add(1, Ordering::Relaxed))))
        .with_capabilities(Capabilities::new().storage(true).read_roots([staged.0.clone()]))
        .with_host_module(module(values, calls.clone(), entry == "mods/sheet-side"))?;
    let runtime = ShellRuntime::new_isolated()?;
    let root = setup.map(|s| staged.wrapper(entry, s)).unwrap_or_else(|| staged.0.join(entry));
    let window = cx.add_window(|_, _| Empty);
    let result = window.update(cx, |_, window, cx| {
        let mut session = DescriptionSession::load(runtime, root, policy, window, cx)?;
        let first = session.describe(window, cx)?;
        let second = session.describe(window, cx)?;
        assert!(!first.is_empty() && !second.is_empty(), "empty description: {entry}");
        Ok(second)
    })?;
    window.update(cx, |_, window, _| window.remove_window())?;
    // localStorage writes land on the executor: let them finish while the
    // staged folder is still there, or they recreate it after its drop.
    cx.run_until_parked();
    assert!(calls.borrow().unexpected.is_empty(), "{entry}: {:?}", calls.borrow().unexpected);
    result
}

fn props() -> Value {
    json!({"overlay":"o1","pane":"p1","terminal":"t1","space":"s1","tab":"pane","target":{"pane":"p1","terminal":"t1","id":"s1","space":"s1"},"title":"Fixture","value":"Name","message":"A prefilled message","command":{"name":"space.rename","args":{"id":"s1"}},"notification":{"title":"Finished","body":"Build done","action":{"name":"app.help"}},"action":"new"})
}

#[gpui::test]
fn shipped_initial_descriptions(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let start = Instant::now();
    let staged = Staged::new();
    let entries = staged.entries();
    let mut count = 0;
    for entry in &entries {
        for populated in [false, true] {
            let mut values = fixture(populated, props(), updates("current", "current"));
            if matches!(entry.as_str(), "mods/sheet-side" | "mods/sheet-tabs") {
                values.insert("checking".into(), json!(true));
            }
            describe_with_values(cx, &staged, entry, values, None)
                .unwrap_or_else(|e| panic!("{entry}/{}: {e:#}", if populated { "populated" } else { "empty" }));
            count += 1;
        }
    }
    eprintln!(
        "{count} initial-description cases ({} entries, each twice): {:?}",
        entries.len(),
        start.elapsed()
    );
}

#[gpui::test]
fn herdr_sidebar_renders_its_lists_and_menus(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    for (props, expected) in [
        (json!({"part":"spaces"}), "Spaces"),
        (json!({"part":"agents"}), "Agents"),
        (json!({"part":"top"}), "Search"),
        (json!({"part":"foot"}), "This computer"),
        (json!({"menu":"machines"}), "Manage machines"),
        (json!({"menu":"space","space":"s1"}), "Color"),
        // HERDR 한국어 판: 아래 바의 폰 단추 · 폰 팝업(켜기 · 연결된 기기 · 네트워크 · QR · 새 코드 · 폰 설정).
        (json!({"part":"foot"}), "sheet-phone"),
        (json!({"menu":"phone"}), "Connected: iPhone"),
        (json!({"menu":"phone"}), "Virtual adapters (1)"),
        (json!({"menu":"phone"}), "phone-new-code"),
        (json!({"menu":"phone"}), "phone-copy-link"),
        (json!({"menu":"phone"}), "Browser settings"),
        (json!({"menu":"phone"}), "phone-public"),
    ] {
        let mut values = fixture(true, props, updates("current", "current"));
        values.insert("checking".into(), json!(true));
        let tree = describe_with_values(cx, &staged, "mods/sheet-side", values, None).unwrap();
        assert!(tree.contains(expected), "{tree}");
    }
    // 퍼블릭 접근이 열려 있으면 그 주소와 끄는 시각 · 연장을 보이고, 네트워크 주소는 접습니다.
    let mut popup = |public: &str| {
        let mut values = fixture(true, json!({"menu":"phone"}), updates("current", "current"));
        values.insert("checking".into(), json!(true));
        values.insert("phone.public".into(), json!(public));
        describe_with_values(cx, &staged, "mods/sheet-side", values, None).unwrap()
    };
    let tree = popup("timed");
    assert!(tree.contains("calm-sample-name.trycloudflare.com") && tree.contains("Turns off at") && tree.contains("phone-public-extend"), "{tree}");
    assert!(tree.contains("Other addresses (2)") && !tree.contains("192.168.0.5"), "{tree}");
    // 끌 때까지 열어 두면 끄는 시각 · 연장이 없고, 다시 열기를 기다리는 동안은 까닭을 보입니다.
    let tree = popup("kept");
    assert!(tree.contains("On until you turn it off") && !tree.contains("Turns off at") && !tree.contains("phone-public-extend"), "{tree}");
    let tree = popup("retry");
    assert!(tree.contains("no route to host") && tree.contains("Trying again by itself") && !tree.contains("Opening a temporary address"), "{tree}");
}

/// HERDR 한국어 판: 그리는 중에는 InputState 를 만들 수 없습니다(새로 만들면 그리기가 실패해 화면이 굳습니다).
/// 승인 카드의 거부 사유 칸과 스페이스 거르기 칸은 그리기 전에 만들어 둬야 합니다.
#[gpui::test]
fn inputs_that_appear_later_are_made_before_render(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let ask = r#"const t = this.add({ kind: "tool", name: "Bash", verb: "Run", target: "launchctl list", detail: "", output: "", status: "running" }); this.ask(t, ["allow", "deny"], "", "Don't ask again", () => false);"#;
    let tree = describe(cx, &staged, "mods/chat", true, props(), updates("current", "current"), Some(ask)).unwrap();
    assert!(tree.contains("ask-allow-") && tree.contains("why-"), "{tree}");

    let mut values = fixture(true, json!({"part":"spaces"}), updates("current", "current"));
    values.insert("checking".into(), json!(true));
    let filter = r#"herdr.setShared("sheet-side.space-filter", true);"#;
    let tree = describe_with_values(cx, &staged, "mods/sheet-side", values, Some(filter)).unwrap();
    assert!(tree.contains("sheet-space-filter-close"), "{tree}");
}

/// HERDR 한국어 판: 입력 칸에 / 를 치면 갈래(컨텍스트 · 모델 · 사용자 설정 · 명령)로 나눈 메뉴가 뜨고, 에이전트 명령은 8개 넘게 모두 보입니다.
/// 검색어는 동작 이름과 검색 낱말로 거르고, Codex 의 $ 는 스킬만 보입니다.
#[gpui::test]
fn the_slash_menu_lists_herdr_actions_and_every_command_by_section(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let slash = r#"this.started = true; this.chat.session = "11111111-2222";
      this.chat.commands = Array.from({ length: 12 }, (_, i) => ({ name: `cmd${i}`, description: `명령 ${i}`, hint: "", prefix: "/" })).concat([{ name: "skill-a", description: "스킬", hint: "", prefix: "$" }]);
      const items = this.slashItems("/", "");
      const sections = [...new Set(items.map(it => it.section))].join(",");
      if (sections !== "Context,Model,Customize,Commands") throw new Error(`sections ${sections}`);
      if (items.filter(it => it.section === "Commands").length !== 13) throw new Error("every command is listed");
      const found = this.slashItems("/", "mcp").map(it => it.label).join(",");
      if (found !== "Open in terminal") throw new Error(`mcp finds ${found}`);
      if (this.slashItems("$", "").some(it => it.action || it.label !== "$skill-a")) throw new Error("$ lists skills only");
      this.suggest = { mode: "/", start: 0, end: 1, items, at: 0 };"#;
    let tree = describe(cx, &staged, "mods/chat", true, props(), updates("current", "current"), Some(slash)).unwrap();
    for expected in ["chat-suggest", "suggest-head-0", "Mention file", "Switch model", "Instructions", "Commands", "/cmd11"] {
        assert!(tree.contains(expected), "{expected}: {tree}");
    }
}

/// HERDR 한국어 판: 활동 탭에서 누른 답은 찾기처럼 그 답과 앞뒤만 보이고, "전체 대화 보기" 줄이 뜹니다.
/// 대화에서 그 답을 못 찾으면(기다린 시간이 지남) 안내 줄을 띄웁니다.
#[gpui::test]
fn an_answer_opened_from_activity_is_shown_with_a_way_back(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let found = r#"const a = this.add({ kind: "assistant", text: "첫 줄 답입니다\n둘째 줄" }); this.add({ kind: "assistant", text: "다른 답" });
      this.revealing = { entry: a.key, check: "첫 줄 답입니다", scrolled: null, until: Date.now() + 20000 };"#;
    let tree = describe(cx, &staged, "mods/chat", true, props(), updates("current", "current"), Some(found)).unwrap();
    assert!(tree.contains("chat-reveal") && tree.contains("Answer opened from Activity") && tree.contains("Show whole chat"), "{tree}");
    let missed = r#"this.add({ kind: "assistant", text: "다른 답" });
      this.revealing = { entry: null, check: "없는 답", scrolled: null, until: Date.now() - 1 };"#;
    let tree = describe(cx, &staged, "mods/chat", true, props(), updates("current", "current"), Some(missed)).unwrap();
    assert!(tree.contains("Couldn't find that answer in this chat"), "{tree}");
    // HERDR 한국어 판: 첫 줄이 같은 답이 여럿이면 끝에서 nth 번째를, 다시 불러와도 남는 id 가 있으면 그것을 고릅니다. 찾는 동안은 그 안내를 띄웁니다.
    let same = r#"this.add({ kind: "user", text: "요약해 줘" });
      const a1 = this.add({ kind: "assistant", text: "요약:\n하나" }), a2 = this.add({ kind: "assistant", text: "요약:\n둘" }), a3 = this.add({ kind: "assistant", text: "요약:\n셋" });
      this.revealing = { entry: null, check: "요약:", nth: 1, scrolled: null, until: Date.now() + 20000 };
      if (this.revealIndex() !== this.entries.indexOf(a2)) throw new Error("nth picks the wrong answer");
      a1.message = "msg_1";
      this.revealing.stable = "msg_1";
      if (this.revealIndex() !== this.entries.indexOf(a1)) throw new Error("stable id picks the wrong answer");
      this.revealing = { entry: null, check: "아직 없는 답", scrolled: null, until: Date.now() + 20000 };"#;
    let tree = describe(cx, &staged, "mods/chat", true, props(), updates("current", "current"), Some(same)).unwrap();
    assert!(tree.contains("Looking for that answer"), "{tree}");
    // 앱을 다시 켠 뒤 남아 있던 예전 요청(10초 넘음)은 다시 걸리지 않습니다.
    let stale = r#"this.add({ kind: "assistant", text: "다른 답" });
      herdr.setShared("chat.reveal", { pane: this.pane, check: "다른 답", nonce: Date.now() - 60000 });"#;
    let tree = describe(cx, &staged, "mods/chat", true, props(), updates("current", "current"), Some(stale)).unwrap();
    assert!(!tree.contains("chat-reveal"), "{tree}");
    // 오류로 끝난 턴의 활동 항목은 앞 턴의 답이 아니라 그 턴의 알림을 가리킵니다.
    let error = r#"this.add({ kind: "user", text: "첫 질문" }); this.add({ kind: "assistant", text: "앞 턴 답" });
      this.add({ kind: "user", text: "둘째 질문" }); this.add({ kind: "notice", text: "API Error: overloaded", tone: "error" });
      this.logActivity("done", true);
      const item = herdr.shared("chat.activity")[0];
      if (item.kind !== "error" || item.check !== "API Error: overloaded") throw new Error(`activity points at ${item.kind} ${item.check}`);"#;
    describe(cx, &staged, "mods/chat", true, props(), updates("current", "current"), Some(error)).unwrap();
}

/// HERDR 한국어 판: 대화 입력 칸은 복사한 표를 글이 아니라 표 칩으로 받고, 보낼 때 그 자리를 마크다운 표로 바꿉니다.
#[gpui::test]
fn a_table_pasted_in_the_composer_becomes_a_chip(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let mut values = fixture(true, props(), updates("current", "current"));
    values.insert("clipboardText".into(), json!("이름\t메모\nA\t\"두 줄\n글\"\nB\t\n"));
    let setup = r#"this.input.set_value("앞 ");
      this.input.set_selected_range({ start: 2, end: 2 });
      this.paste(cx);
      if (this.tables.size !== 1) throw new Error("no table chip");
      const sent = this.composed();
      if (sent !== "앞 \n\n| 이름 | 메모 |\n| --- | --- |\n| A | 두 줄 글 |\n| B |   |") throw new Error(JSON.stringify(sent));"#;
    let tree = describe_with_values(cx, &staged, "mods/chat", values, Some(setup)).unwrap();
    assert!(tree.contains("Pasted table · sent as a markdown table"), "{tree}");
}

/// HERDR 한국어 판: 실제 붙여 넣기(⌘V · Ctrl+V)입니다. `paste_tables(true)` 를 켠 칸은 표를 paste_other 로 넘기고 글은 그대로 넣습니다. 끈 칸은 표도 글로 넣습니다.
#[gpui::test]
fn pasted_tables_reach_paste_other_only_when_asked(cx: &mut TestAppContext) {
    use gpui::{ClipboardItem, VisualTestContext};

    cx.update(herdr_shell::init);
    let table = "이름\t메모\nA\t\"두 줄\n글\"\nB\t";
    for (on, text, expected) in [
        (true, table, "other=1 value=\\\"\\\""),
        (true, "그냥 글", "other=0 value=\\\"그냥 글\\\""),
        (false, table, "other=0 value=\\\"이름"),
    ] {
        let staged = Staged::new();
        std::fs::write(staged.0.join("main.js"), format!(r#"
import {{ View, div }} from "gpui-kit";
import {{ v_flex, TextareaState, Textarea }} from "gpui-base";
export default class Demo extends View {{
  init() {{
    this.other = 0;
    this.input = TextareaState.new({{}});
    this.input.on("paste_other", (_e, cx) => {{ this.other++; cx.notify(); }});
    this.input.on("change", (_e, cx) => cx.notify());
    this.input.paste_tables({on});
    this.input.focus();
  }}
  render() {{
    return v_flex().w(300).h(200).child(Textarea.new(this.input).w_full())
      .child(div().child(`other=${{this.other}} value=${{JSON.stringify(this.input.value())}}`));
  }}
}}
"#)).unwrap();
        let runtime = ShellRuntime::new_isolated().unwrap();
        let window = cx.add_window(|window, cx| RootedView(runtime.try_load(&staged.0, window, cx).unwrap()));
        let mut context = VisualTestContext::from_window(window.into(), cx);
        context.update(|window, cx| window.draw(cx).clear(cx));
        let view: gpui::Entity<herdr_shell::ScriptView> = window
            .root(&mut context)
            .unwrap()
            .read_with(&context, |root, cx| root.0.read(cx).content().clone().downcast().unwrap());
        context.update(|_, cx| cx.write_to_clipboard(ClipboardItem::new_string(text.into())));
        context.simulate_keystrokes(if cfg!(target_os = "macos") { "cmd-v" } else { "ctrl-v" });
        context.run_until_parked();
        context.update(|window, cx| window.draw(cx).clear(cx));
        let tree = context.update(|_, cx| {
            view.read(cx).snapshot().map(herdr_shell::RenderSnapshot::debug_tree).unwrap_or_default()
        });
        assert!(tree.contains(expected), "{on} {text:?}: {tree}");
        context.update(|window, _| window.remove_window());
        context.run_until_parked();
    }
}

/// HERDR 한국어 판: 대화 입력 칸에서 실제로 누른 ↑↓ 입니다. / 목록이 열려 있으면 고른 줄을 옮기고, 빈 칸에서는 보낸 질문을 되부르고,
/// 글을 쓰는 중에는 입력 칸이 커서를 옮깁니다(`arrows_out`, vendor B37). 여러 줄 입력 칸이 ↑↓ 를 먼저 써 버리면 목록까지 오지 않습니다.
#[gpui::test]
fn arrows_move_the_slash_menu_and_recall_what_was_sent(cx: &mut TestAppContext) {
    use gpui::VisualTestContext;

    cx.update(herdr_shell::init);
    let staged = Staged::new();
    std::fs::write(staged.0.join("main.js"), r#"
import Real from "./mods/chat/main.js";
import { v_flex } from "gpui-base";
import { div } from "gpui-kit";
export default class Scenario extends Real {
  init(props, cx) {
    super.init(props, cx);
    this.started = true;
    this.add({ kind: "user", text: "첫 질문" });
    this.add({ kind: "user", text: "/advisor 둘째" });
    // 커서 이동과 줄바꿈은 모드에 알리지 않으므로, 아래 probe 를 읽으려고 계속 다시 그립니다.
    cx.timer.every(1, cx => cx.notify());
  }
  render(cx) {
    const probe = `at=${this.suggest?.items?.length ? this.suggest.at : "-"} caret=${this.input.selected_range()?.end} value=${JSON.stringify(this.input.value())}`;
    return v_flex().size_full().child(super.render(cx)).child(div().child(probe));
  }
}
"#).unwrap();
    let calls = Rc::new(RefCell::new(Calls::default()));
    let values = fixture(true, props(), updates("current", "current"));
    herdr_shell::policy::set_default(Policy::new()
        .with_storage_path(staged.0.join("store.json"))
        .with_capabilities(Capabilities::new().storage(true).read_roots([staged.0.clone()]))
        .with_host_module(module(values, calls, false)).unwrap());
    let runtime = ShellRuntime::new_isolated().unwrap();
    let window = cx.add_window(|window, cx| RootedView(runtime.try_load(&staged.0, window, cx).unwrap()));
    let mut context = VisualTestContext::from_window(window.into(), cx);
    let view: gpui::Entity<herdr_shell::ScriptView> = window
        .root(&mut context)
        .unwrap()
        .read_with(&context, |root, cx| root.0.read(cx).content().clone().downcast().unwrap());
    context.update(|window, cx| window.draw(cx).clear(cx));
    context.executor().advance_clock(Duration::from_millis(1));
    context.run_until_parked();
    let mut press = |keys: &str, typed: &str, expected: &str| {
        if !keys.is_empty() { context.simulate_keystrokes(keys); }
        if !typed.is_empty() { context.simulate_input(typed); }
        context.run_until_parked();
        // 한 번은 미룬 passArrows 와 다시 그리기, 한 번은 그 뒤의 화면입니다.
        for _ in 0..2 {
            context.executor().advance_clock(Duration::from_millis(1));
            context.run_until_parked();
            context.update(|window, cx| window.draw(cx).clear(cx));
        }
        let tree = context.update(|_, cx| view.read(cx).snapshot().map(herdr_shell::RenderSnapshot::debug_tree).unwrap_or_default());
        let probe = tree.lines().find(|line| line.contains("caret=")).unwrap_or(&tree).to_owned();
        assert!(probe.contains(expected), "{keys:?} {typed:?} -> {expected}: {probe}");
    };
    // 빈 칸의 ↑ 는 마지막 질문부터 되부르고, 되부른 글이 / 로 시작해도 목록 대신 그 앞 질문으로 갑니다.
    press("up", "", "at=- caret=11 value=\\\"/advisor 둘째\\\"");
    press("up", "", "value=\\\"첫 질문\\\"");
    press("down", "", "value=\\\"/advisor 둘째\\\"");
    press("down", "", "value=\\\"\\\"");
    // 빈 칸에서 줄을 바꾼 뒤의 ↑ 는 바로 커서를 옮깁니다.
    press("shift-enter", "", "at=- caret=1");
    press("up", "", "at=- caret=0");
    press("delete", "", "value=\\\"\\\"");
    // / 를 치면 목록이 열리고 ↑↓ 가 고른 줄을 옮깁니다.
    press("", "/", "at=0");
    press("down", "", "at=1");
    press("down", "", "at=2");
    press("up", "", "at=1");
    // Esc 로 닫고 두 줄을 쓰면 ↑↓ 는 다시 입력 칸의 커서를 옮깁니다(글은 그대로).
    press("escape", "", "at=- caret=1 value=\\\"/\\\"");
    press("shift-enter", "", "at=- caret=2");
    press("", "b", "at=- caret=3 value=\\\"/\\\\nb\\\"");
    press("up", "", "at=- caret=1");
    press("down", "", "at=- caret=3");
    context.update(|window, _| window.remove_window());
    context.run_until_parked();
}

/// HERDR 한국어 판: 대화 목록 줄의 오른쪽 클릭 메뉴에 보관 · 보관 풀기 · 지우기가 있고, 지우기는 한 번 더 눌러야 지웁니다.
/// Claude 의 보관은 VS Code 쪽 보관 목록에 Herdr 쪽 보관 · 보관 풀기를 덮어 봅니다.
#[gpui::test]
fn the_chat_list_menu_archives_and_deletes_on_a_second_click(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let mut panel = props();
    panel["panel"] = json!("sessions");
    let list = r#"const p = this.panel; p.folder = "/w"; p.collapsed.set("claude-archived", false);
      p.claude = { vs: { groups: [], hidden: ["bbbbbbbb-2222"], unread: [] }, list: [
        { kind: "claude", id: "aaaaaaaa-1111", at: 1, title: "열린 대화" }, { kind: "claude", id: "bbbbbbbb-2222", at: 1, title: "보관한 대화" }] };
      p.codex = { threads: [], sections: [] };"#;
    let menu = |extra: &str| format!("{list} {extra}");
    let tree = describe(cx, &staged, "mods/chat", true, panel.clone(), updates("current", "current"), Some(&menu(r#"this.panel.menu = "claude:aaaaaaaa-1111";"#))).unwrap();
    assert!(tree.contains("menu-archive-claude:aaaaaaaa-1111") && tree.contains("\"Archive\"") && tree.contains("\"Delete\""), "{tree}");
    let tree = describe(cx, &staged, "mods/chat", true, panel.clone(), updates("current", "current"),
        Some(&menu(r#"this.panel.menu = "claude:aaaaaaaa-1111"; this.panel.confirmDelete = "claude:aaaaaaaa-1111";"#))).unwrap();
    assert!(tree.contains("Click again to delete"), "{tree}");
    let tree = describe(cx, &staged, "mods/chat", true, panel.clone(), updates("current", "current"), Some(&menu(r#"this.panel.menu = "claude:bbbbbbbb-2222";"#))).unwrap();
    assert!(tree.contains("Unarchive"), "{tree}");
    // Herdr 에서 보관을 풀면 VS Code 가 보관한 대화도 목록에 돌아오고, Herdr 에서 보관하면 보관됨으로 갑니다. 지우는 중인 줄은 숨깁니다.
    let over = r#"herdr.setShared("chat.groups", { archived: { "claude:bbbbbbbb-2222": false, "claude:aaaaaaaa-1111": true } });
      const h = this.panel.chatsOf("claude").filter(x => x.archived).map(x => x.id);
      if (h.includes("bbbbbbbb-2222") || !h.includes("aaaaaaaa-1111")) throw new Error(`archived: ${h}`);
      this.panel.gone.add("claude:aaaaaaaa-1111");"#;
    let tree = describe(cx, &staged, "mods/chat", true, panel, updates("current", "current"), Some(&menu(over))).unwrap();
    assert!(tree.contains("보관한 대화") && !tree.contains("열린 대화"), "{tree}");
}

/// HERDR 한국어 판: 대화 탭은 이름 앞의 에이전트 이름 대신 아이콘을 답니다. 탭 줄 · 나눈 칸의 머리 · 최근 탭 목록 · 에이전트 목록이 같습니다.
/// 에이전트 이름은 마우스를 올리면 나오고(tooltip), 대화 이름이 메뉴 글과 같아도 번역하지 않습니다.
#[gpui::test]
fn chat_tabs_show_the_agent_as_an_icon(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let mut values = fixture(true, props(), updates("current", "current"));
    values.insert("checking".into(), json!(true));
    let brand = crate::programs::brand;
    let claude = json!({"icon":"icons/claude.svg","name":"Settings","mark":"⋯ ","colors":brand("claude")});
    let google = json!({"icon":"icons/antigravity.svg","name":"REA","mark":"","colors":brand("antigravity")});
    let pane = |id: &str, name: &str, chat: &Value, order: usize| json!({"pane":id,"terminal":null,"mod":"chat","tab":"tab1","title":"chat","name":name,"chat":chat,"status":null,"program":null,
        "focused":order == 0,"zoomed":false,"alone":true,"shown":order == 0,"order":order,"group":"g1"});
    values.insert("panes".into(), json!([pane("p1", "⋯ Claude: Settings", &claude, 0), pane("p2", "Antigravity: REA", &google, 1)]));
    // 그려진 글만 봅니다(tooltip 은 뺌).
    let shown = |tree: &str| { let mut out = tree.to_owned(); while let Some(a) = out.find(":tooltip[") { let b = out[a..].find(']').map_or(out.len(), |n| a + n + 1); out.replace_range(a..b, ""); } out };
    let check = |tree: String, at: &str| {
        let text = shown(&tree);
        for want in ["icons/claude.svg", "icons/antigravity.svg", "REA"] { assert!(text.contains(want), "{at}, {want}: {tree}"); }
        assert!(text.contains("⋯ Settings") && !text.contains("Claude: ") && !text.contains("Antigravity: "), "{at}: {tree}");
        tree
    };
    let tree = check(describe_with_values(cx, &staged, "mods/sheet-tabs", values.clone(), Some("this.rowWidth = 1132;")).unwrap(), "group tabs");
    assert!(tree.contains("⋯ Claude: Settings"), "the tooltip keeps the agent: {tree}");
    // 테두리의 양 끝 색입니다(가운데 그라데이션은 그림이라 이 글에 안 나옴).
    for color in ["#D97757", "#4285F4", "#EA4335"] { assert!(tree.contains(color), "{color}: {tree}"); }
    // 에이전트 CLI 의 탭도 같은 색 테두리이고, 프로그램 이름 대신 일하는 폴더의 이름을 씁니다. 폴더를 모르면 프로그램 이름입니다.
    let mut cli = values.clone();
    let panes = cli.get_mut("panes").unwrap().as_array_mut().unwrap();
    panes.push(panes[1].clone());
    for (n, (pane, cwd)) in panes.iter_mut().zip([json!("/w/app"), json!("/Volumes/data/projects/woong/herdr-app"), Value::Null]).enumerate() {
        for (key, value) in [("pane", json!(format!("p{}", n + 1))), ("order", json!(n)), ("name", Value::Null), ("chat", Value::Null), ("terminal", json!(format!("t{}", n + 7))),
            ("title", json!("✳ 로그인 고치기")), ("cwd", cwd), ("program", crate::programs::of(None, &["claude".into()]))] { pane[key] = value; }
    }
    cli.insert("props".into(), json!({"pane":"p1"}));
    for (name, setup) in [("mods/sheet-tabs", Some("this.rowWidth = 1132;")), ("mods/sheet-pane", None)] {
        let mut values = cli.clone();
        if name == "mods/sheet-tabs" { values.insert("props".into(), props()); }
        let tree = describe_with_values(cx, &staged, name, values, setup).unwrap();
        let text = shown(&tree);
        for want in ["\\u{2060}app\"", "\\u{2060}herdr-app\"", "\"Claude Code\"", "#D97757"] { assert!(text.contains(want), "{name}, {want}: {tree}"); }
        assert!(!text.contains("로그인 고치기"), "{name}: {tree}");
        if setup.is_some() { assert!(tree.contains("Claude Code · 로그인 고치기 · /w/app"), "the tooltip has the title and the whole path: {tree}"); }
    }
    // 탭 줄의 탭 하나에 대화가 둘이면 아이콘과 이름을 하나씩 잇습니다.
    let mut several = values.clone();
    let tabs = several.get_mut("spaces").unwrap()[0]["tabs"].as_array_mut().unwrap();
    tabs[0]["name"] = json!("⋯ Claude: Settings | Antigravity: REA");
    tabs[0]["named"] = json!(true);
    tabs[0]["chats"] = json!([claude, google]);
    let mut second = tabs[0].clone();
    for (key, value) in [("id", json!("tab2")), ("name", json!("Second")), ("active", json!(false)), ("chats", Value::Null)] { second[key] = value; }
    tabs.push(second);
    for pane in several.get_mut("panes").unwrap().as_array_mut().unwrap() { pane["alone"] = json!(false); }
    for (name, setup) in [("mods/sheet-tabs", Some("this.rowWidth = 1132;")), ("mods/tabs", None)] {
        let tree = check(describe_with_values(cx, &staged, name, several.clone(), setup).unwrap(), name);
        assert!(tree.contains("Second"), "{tree}");
    }
    let mut head = several.clone();
    head.insert("props".into(), json!({"pane":"p1"}));
    check(describe_with_values(cx, &staged, "mods/sheet-pane", head, None).unwrap(), "sheet-pane");
    several.insert("checking".into(), json!(false));
    check(describe_with_values(cx, &staged, "mods/tab-switcher", several, None).unwrap(), "tab-switcher");
}

/// HERDR 한국어 판: 대화를 다른 대화로 전달합니다. 목록 메뉴 · 대화의 이어 하기 메뉴에 열린 대화와 탭이 닫힌 대화가 (자기는 빼고) 나오고,
/// 받는 탭은 쓰던 글 · 표 칩을 두고 그 뒤에 붙입니다. 보내지는 않습니다.
#[gpui::test]
fn a_chat_is_passed_on_to_another_open_tab(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let mut values = fixture(true, props(), updates("current", "current"));
    let pane = |id: &str| json!({"pane":id,"terminal":null,"mod":"chat","tab":"tab1","title":"Claude","cwd":"/w","branch":null,"status":"idle","app":null,"program":null,"focused":false,"zoomed":false});
    values.insert("paneId".into(), json!("p1"));
    values.insert("panes".into(), json!([pane("p1"), pane("p2"), pane("p3"), {"pane":"p9","terminal":"t1","tab":"tab1","title":"zsh"}]));
    values.insert("clipboardText".into(), json!("이름\t메모\nA\tB\n"));
    let relays = r#"herdr.setShared("chat.relays", { p1: { kind: "claude", session: "aaaaaaaa-1111", title: "Claude: 보내는 대화" }, p2: { kind: "codex", session: "cccccccc-1111", title: "Codex: 받는 대화" }, p3: { kind: "claude", title: "Claude" }, gone: { kind: "claude", session: "x", title: "닫힌 대화" } });"#;
    let mut show = |setup: &str, panel: bool| {
        let mut values = values.clone();
        if panel {
            let mut p = props();
            p["panel"] = json!("sessions");
            values.insert("props".into(), p);
        }
        describe_with_values(cx, &staged, "mods/chat", values, Some(&format!("{relays} {setup}"))).unwrap()
    };
    let tree = show(r#"this.started = true; this.menu = "handoff";"#, false);
    assert!(tree.contains("handoff-send") && !tree.contains("handoff-send-pick"), "{tree}");
    let tree = show(r#"this.started = true; this.menu = "handoff"; this.sendPick = true;"#, false);
    assert!(tree.contains("handoff-send-p2") && tree.contains("받는 대화") && tree.contains("handoff-send-p3") && !tree.contains("handoff-send-p1") && !tree.contains("닫힌 대화"), "{tree}");
    let list = r#"const p = this.panel; p.folder = "/w"; p.codex = { threads: [], sections: [] };
      p.claude = { vs: { groups: [], hidden: [], unread: [] }, list: [{ kind: "claude", id: "aaaaaaaa-1111", at: 1, title: "보내는 대화" }] };
      p.menu = p.sendPick = "claude:aaaaaaaa-1111";"#;
    let tree = show(list, true);
    assert!(tree.contains("send-to-claude:aaaaaaaa-1111-p2") && tree.contains("send-to-claude:aaaaaaaa-1111-p3") && !tree.contains("send-to-claude:aaaaaaaa-1111-p1"), "{tree}");
    assert!(!tree.contains("Closed chats"), "{tree}");
    let tree = show(&format!(r#"{list} herdr.setShared("chat.relays", {{}});"#), true);
    assert!(tree.contains("There is no other chat"), "{tree}");
    let closed = r#"herdr.setShared("chat.index", { folder: "/w", sections: [{ kind: "claude", groups: [{ name: null, archived: false, items: [{ id: "aaaaaaaa-1111", title: "보내는 대화", at: 9 }, { id: "bbbbbbbb-2222", title: "REA", at: 8 }] }] }] });"#;
    let tree = show(&format!("{list} {closed}"), true);
    assert!(tree.contains("send-to-claude:aaaaaaaa-1111-p2") && tree.contains("Closed chats") && tree.contains("send-to-claude:aaaaaaaa-1111-claude:bbbbbbbb-2222") && !tree.contains("send-to-claude:aaaaaaaa-1111-claude:aaaaaaaa-1111"), "{tree}");
    let tree = show(&format!(r#"this.started = true; this.chat.session = "aaaaaaaa-1111"; this.menu = "handoff"; this.sendPick = true; {closed}"#), false);
    assert!(tree.contains("handoff-send-p2") && tree.contains("handoff-send-claude:bbbbbbbb-2222") && !tree.contains("handoff-send-claude:aaaaaaaa-1111"), "{tree}");

    let take = r#"const send = (text, at = Date.now()) => { herdr.setShared("chat.deliveries", { p1: { text, at }, p2: { text: "남의 것", at } }); this.takeDelivery(cx); };
      const same = (got, want) => { if (got !== want) throw new Error(JSON.stringify(got)); };
      send("전달 1\n\n");
      same(this.input.value(), "전달 1\n\n");
      if (this.entries.some(e => e.kind === "user")) throw new Error("it must not be sent");
      if (JSON.stringify(Object.keys(herdr.shared("chat.deliveries"))) !== '["p2"]') throw new Error("only its own is taken");
      this.input.set_value("쓰던 글 ");
      send("전달 2\n\n");
      same(this.input.value(), "쓰던 글\n\n전달 2\n\n");
      this.input.set_value("");
      this.paste(cx);
      send("전달 3");
      same(this.composed(), "| 이름 | 메모 |\n| --- | --- |\n| A | B |\n\n전달 3");
      this.input.set_value("그대로");
      send("늦은 것", Date.now() - 120000);
      same(this.input.value(), "그대로");
      this.input.set_value("");
      this.delivery = "open-1";
      herdr.setShared("chat.deliveries", { "open-1": { text: "열며 받은 것", at: Date.now() - 120000 }, "open-2": { text: "남의 것", at: Date.now() } });
      this.takeDelivery(cx);
      same(this.input.value(), "열며 받은 것");
      this.takeDelivery(cx);
      same(this.input.value(), "열며 받은 것");
      if (JSON.stringify(Object.keys(herdr.shared("chat.deliveries"))) !== '["open-2"]') throw new Error("only its own is taken");"#;
    show(take, false);
}

/// HERDR 한국어 판: 대화 목록은 세 에이전트(Claude · Codex · Antigravity)를 같은 모양으로 보입니다. 머리줄에 새 묶음 단추가 있고,
/// VS Code 에서 만든 묶음에도 이름 바꾸기 · 지우기 메뉴가 뜨며, 지우기는 한 번 더 눌러야 합니다. Antigravity 는 설치하지 않았으면 머리줄에 설치 안내만 둡니다.
#[gpui::test]
fn the_chat_list_groups_every_agents_chats(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let mut panel = props();
    panel["panel"] = json!("sessions");
    let list = r#"const p = this.panel; p.folder = "/w";
      p.claude = { vs: { groups: [{ id: "g1", name: "업무", sessionIds: ["aaaaaaaa-1111"], collapsed: false }], hidden: [], unread: [] }, list: [{ kind: "claude", id: "aaaaaaaa-1111", at: 1, title: "클로드 대화" }] };
      p.codex = { threads: [{ kind: "codex", id: "cccccccc-1111", at: 1, title: "코덱스 대화", archived: false, pinned: false, section: "" }], sections: [] };
      p.antigravity = [{ kind: "antigravity", id: "gggggggg-1111", at: 1, title: "구글 대화" }, { kind: "antigravity", id: "gggggggg-2222", at: 1, title: "이름 전" }];
      p.usage.antigravity = [{ label: "Weekly", percent: 18, resets: null }]; p.accounts.antigravity = { email: "me@example.com", plan: "Free" };
      herdr.setShared("new-menu.agents", { "": [{ key: "antigravity", installed: true }] });
      herdr.setShared("chat.groups", { folders: { "/w": { antigravity: ["할 일"], codex: ["빈 묶음"] } }, assign: { "antigravity:gggggggg-1111": "할 일" }, names: { "antigravity:gggggggg-2222": "바꾼 이름" } });"#;
    let show = |cx: &mut TestAppContext, extra: &str| describe(cx, &staged, "mods/chat", true, panel.clone(), updates("current", "current"), Some(&format!("{list} {extra}"))).unwrap();
    let tree = show(cx, "");
    for text in ["업무", "클로드 대화", "코덱스 대화", "빈 묶음", "구글 대화", "할 일", "바꾼 이름", "18%", "me@example.com", "Free",
        "group-add-claude", "group-add-codex", "group-add-antigravity", "login-claude", "login-codex", "login-antigravity"] {
        assert!(tree.contains(text), "{text}: {tree}");
    }
    assert!(!tree.contains("이름 전"), "{tree}");
    // 맥이 아니면 Antigravity 의 계정 메뉴는 다른 계정으로 로그인만 있습니다. 브라우저를 기다리는 동안은 취소입니다.
    let tree = show(cx, r#"p.menu = "acct:antigravity";"#);
    assert!(tree.contains("acct-relogin-antigravity") && !tree.contains("acct-add-antigravity") && !tree.contains("acct-auto-antigravity"), "{tree}");
    // 맥에서는 Claude 처럼 계정을 여러 개 두고 고릅니다. 한도에 닿으면 바꾸는 스위치는 그렇게 정한 에이전트에만 나옵니다.
    let mac = |cx: &mut TestAppContext, extra: &str| {
        let mut values = fixture(true, panel.clone(), updates("current", "current"));
        values.insert("checking".into(), json!(true));
        values.insert("window".into(), json!({"platform":"macos","titlebar":"none","fullscreen":false,"buttons":false}));
        let script = format!(r#"{list} p.menu = "acct:antigravity"; herdr.setShared("chat.accounts.saved", {{ antigravity: [{{ id: "a1" }}] }});
          p.acctInfo = {{ antigravity: {{ default: {{ email: "me@example.com", plan: "Pro" }}, a1: {{ email: "you@example.com", plan: "Free" }} }} }}; {extra}"#);
        describe_with_values(cx, &staged, "mods/chat", values, Some(&script)).unwrap()
    };
    let tree = mac(cx, "");
    for text in ["acct-antigravity-default", "acct-antigravity-a1", "you@example.com", "acct-x-antigravity-a1", "acct-add-antigravity", "acct-relogin-antigravity"] {
        assert!(tree.contains(text), "{text}: {tree}");
    }
    assert!(!tree.contains("acct-auto-antigravity") && !tree.contains("agy keeps one login"), "{tree}");
    assert!(mac(cx, r#"herdr.setShared("chat.accounts.auto-kinds", ["claude", "codex", "antigravity"]);"#).contains("acct-auto-antigravity"));
    let tree = show(cx, r#"p.login.antigravity = { cancel() {} };"#);
    assert!(tree.contains("login-cancel-antigravity") && tree.contains("Waiting for browser sign-in…"), "{tree}");
    // Google 이 계정 확인을 요구해 실패하면 쓰던 계정은 머리줄에 그대로 있고, 그 아래에 받은 글 전체 · 할 일 · 확인 주소를 여는 단추가 나옵니다.
    let tree = show(cx, r#"p.login.antigravity = { error: "Account verification is required for your personal Antigravity plan. Verify your account to continue.", link: "https://accounts.google.com/v3/signin/continue" };"#);
    for text in ["me@example.com", "login-error-antigravity", "Verify your account to continue.", "Google asks you to verify this account first", "login-verify-antigravity", "login-dismiss-antigravity", "login-antigravity"] {
        assert!(tree.contains(text), "{text}: {tree}");
    }
    let tree = show(cx, r#"p.login.claude = { error: "network down" };"#);
    assert!(tree.contains("Couldn't log in") && tree.contains("network down") && !tree.contains("login-verify-claude"), "{tree}");
    let tree = show(cx, r#"p.menu = "group:claude-g1";"#);
    assert!(tree.contains("\"Rename group\"") && tree.contains("\"Delete group\""), "{tree}");
    let tree = show(cx, r#"p.menu = "group:claude-g1"; p.confirmDelete = "group:claude-g1";"#);
    assert!(tree.contains("Click again to delete (chats stay)"), "{tree}");
    // 줄 · 묶음에 마우스를 올리면 메뉴 단추가 나옵니다.
    let tree = show(cx, r#"p.hovered = "antigravity:gggggggg-1111";"#);
    assert!(tree.contains("dots-antigravity:gggggggg-1111") && tree.contains("beside-antigravity:gggggggg-1111"), "{tree}");
    let tree = show(cx, r#"p.hovered = "group:codex-h-빈 묶음";"#);
    assert!(tree.contains("gdots-codex-h-빈 묶음"), "{tree}");
    // 이름을 바꾸고 지운 결과가 폰이 읽는 목록(chat.index)에도 같습니다.
    let tree = show(cx, r#"p.renameGroup("claude", "업무", "회사", cx); p.renameGroup("antigravity", "할 일", null, cx);
      const groups = kind => herdr.shared("chat.index").sections.find(s => s.kind === kind).groups.map(g => [g.name, g.items.length]);
      if (JSON.stringify([groups("claude"), groups("antigravity")]) !== '[[["회사",1]],[[null,2]]]') throw new Error(JSON.stringify(herdr.shared("chat.index")));"#);
    assert!(tree.contains("회사") && !tree.contains("업무") && !tree.contains("할 일"), "{tree}");
    // 기본 묶음은 대화가 없는 에이전트에도 하나씩 있고, 이름을 바꾸거나 지우는 메뉴는 없습니다.
    let tree = show(cx, r#"p.codex.threads = []; p.antigravity = []; p.hovered = "group:codex-ungrouped";"#);
    assert!(["claude", "codex", "antigravity"].iter().all(|k| tree.contains(&format!("group-{k}-ungrouped"))) && !tree.contains("gdots-codex-ungrouped"), "{tree}");
    // 로그인하지 않았으면 로그인 단추를, 설치하지 않았으면 설치 안내 단추만 둡니다. 설치 여부를 확인하기 전에는 설치 안 됨으로 적지 않습니다.
    let tree = show(cx, r#"p.antigravity = []; p.usage.antigravity = []; p.accounts.antigravity = { none: true };"#);
    assert!(tree.contains("login-antigravity") && tree.contains("\"Log in\""), "{tree}");
    let tree = show(cx, r#"herdr.setShared("new-menu.agents", { "": [{ key: "antigravity", installed: false }] });"#);
    for text in ["\"Antigravity\"", "\"Not installed\"", "install-antigravity", "코덱스 대화"] {
        assert!(tree.contains(text), "{text}: {tree}");
    }
    assert!(!["group-add-antigravity", "login-antigravity", "구글 대화", "18%"].iter().any(|text| tree.contains(text)), "{tree}");
    let tree = show(cx, r#"herdr.setShared("new-menu.agents", null); p.antigravity = null; p.usage.antigravity = []; p.accounts.antigravity = null;"#);
    assert!(tree.contains("Loading…") && !tree.contains("Not installed"), "{tree}");
}

/// HERDR 한국어 판: 새 메뉴의 높이는 그 안의 줄 수에 맞습니다. 모자라면 마지막 에이전트가 스크롤 아래로 가려집니다.
#[gpui::test]
fn the_new_menu_is_as_tall_as_its_rows(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let menu = r#"this.agents = ["claude", "codex", "antigravity"].map(key => ({ key, name: key, icon: `icons/${key}.svg`, run: [key], installed: true }));"#;
    let tree = describe(cx, &staged, "mods/new-menu", true, props(), updates("current", "current"), Some(menu)).unwrap();
    let rows = tree.matches(".h[Number(31.0)]").count();
    assert_eq!(rows, 12, "{tree}");
    // 줄 말고는 위아래 여백 10 · 목록 머리 30 · 구분선 둘 22 입니다.
    assert!(tree.contains(&format!(".h[Number({}.0)]", 62 + rows * 31)), "{tree}");
}

/// HERDR 한국어 판: 계정 메뉴의 "한도에 닿으면 다음 계정으로" 는 켜짐 · 꺼짐이 보이는 스위치입니다(켜지면 동그라미가 오른쪽, 강조색).
#[gpui::test]
fn the_account_menu_shows_auto_switch_as_a_switch(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let mut panel = props();
    panel["panel"] = json!("sessions");
    let menu = |on: bool| format!(r#"const p = this.panel; p.folder = "/w"; p.claude = {{ vs: {{ groups: [], hidden: [], unread: [] }}, list: [] }}; p.codex = {{ threads: [], sections: [] }};
      p.accounts.claude = {{ email: "me@example.com", plan: "Max" }}; p.menu = "acct:claude"; herdr.setShared("chat.accounts.auto", {{ claude: {on}, codex: {} }});"#, !on);
    let tree = describe(cx, &staged, "mods/chat", true, panel.clone(), updates("current", "current"), Some(&menu(true))).unwrap();
    let at = tree.find("acct-auto-switch-claude").unwrap_or_else(|| panic!("{tree}"));
    let near = &tree[at..tree.len().min(at + 600)];
    assert!(near.contains("justify_end") && !tree.contains('☑') && !tree.contains('☐'), "{near}");
    let tree = describe(cx, &staged, "mods/chat", true, panel, updates("current", "current"), Some(&menu(false))).unwrap();
    let at = tree.find("acct-auto-switch-claude").unwrap_or_else(|| panic!("{tree}"));
    assert!(!tree[at..tree.len().min(at + 600)].contains("justify_end"), "{tree}");
}

/// HERDR 한국어 판: 턴 기록의 세부입니다. 겹쳐 뜬 승인 카드의 기다린 시간은 한 번만 세고, 끝나며 붙은 알림 뒤에도 늦게 보탠 글을 다음 턴으로 넘기고,
/// 보내지 못한 보탠 글은 그 턴에서 뺍니다.
#[gpui::test]
fn turn_records_count_waits_once_and_keep_late_messages_apart(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let script = r#"this.beginTurn([this.add({ kind: "user", text: "질문" })], true);
      const t0 = this.turn.start;
      this.turn.waits = [[t0, t0 + 1000], [t0 + 500, t0 + 1500], [t0 + 3000, t0 + 3500]];
      if (this.turnWait(this.turn) !== 2000) throw new Error(`wait ${this.turnWait(this.turn)}`);
      this.turn.items.push(this.add({ kind: "assistant", text: "답" }));
      const late = this.add({ kind: "user", text: "보탬" });
      this.turn.users.push(late);
      this.add({ kind: "notice", text: "Stopped", tone: "dim" });
      this.done({ end: "stopped", ms: 10 });
      if (!(this.deferredUsers ?? []).includes(late)) throw new Error("a late message after a stop notice was not moved to the next turn");
      this.beginTurn([this.add({ kind: "user", text: "첫 글" })], true);
      const unsent = this.add({ kind: "user", text: "그림만" });
      this.turn.users.push(unsent);
      this.unsent();
      if (this.turn.users.includes(unsent)) throw new Error("an unsent message stayed in the turn");"#;
    describe(cx, &staged, "mods/chat", true, props(), updates("current", "current"), Some(script)).unwrap();
}

/// HERDR 한국어 판: 긴 대화를 요약하는 몇 분 동안 작업 중 대신 요약 중이라고 보이고(폰이 읽는 chat.live 도 같음), 끝나거나 멈추면 되돌아갑니다.
#[gpui::test]
fn compacting_a_chat_shows_that_it_is_not_stuck(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let start = r#"this.started = true; this.busy = true; this.chat.turning = true; this.pane = "p1";
      const status = x => this.chat.handle({ type: "system", subtype: "status", ...x });
      status({ status: "requesting" });
      if (this.compactSince) throw new Error("a request is not a compaction");
      status({ status: "compacting" });
      this.publishLive();
      if (!herdr.shared("chat.live").p1.compactSince) throw new Error("the phone does not see the compaction");
      // 요약하는 동안 같은 신호가 30초마다 다시 옵니다. 지난 시간이 0 으로 돌아가면 안 됩니다.
      this.compactSince -= 90000;
      const since = this.compactSince;
      status({ status: "compacting" });
      if (this.compactSince !== since) throw new Error("a repeated signal restarted the clock");"#;
    let mut show = |rest: &str| describe(cx, &staged, "mods/chat", true, props(), updates("current", "current"), Some(&format!("{start} {rest}"))).unwrap();
    let hint = "It then continues where it left off.";
    let tree = show("");
    assert!(tree.contains("Compacting the conversation…") && tree.contains(hint) && !tree.contains("Working…\""), "{tree}");
    let tree = show(r#"status({ status: null, compact_result: "success" });
      this.chat.handle({ type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "auto", duration_ms: 394000 } });"#);
    assert!(tree.contains("Compacted the conversation in 6:34") && tree.contains("Working…") && !tree.contains(hint), "{tree}");
    let tree = show(r#"this.chat.interrupting = true; status({ status: null, compact_result: "failed", compact_error: "API Error: Request was aborted." });"#);
    assert!(tree.contains("Stopped before the compaction finished") && !tree.contains("aborted") && !tree.contains(hint), "{tree}");
    let tree = show(r#"status({ status: null, compact_result: "failed", compact_error: "API Error: 529 overloaded" });"#);
    assert!(tree.contains("Could not compact the conversation: API Error: 529 overloaded") && !tree.contains(hint), "{tree}");
}

/// HERDR 한국어 판: 에이전트의 소식을 읽던 반복이 시간 한도에 걸려 끊기면 다시 읽습니다. 그대로 두면 그 탭은 앱을 다시 켤 때까지 멈춰 보입니다.
#[gpui::test]
fn a_chat_reads_again_after_its_reader_was_cut_off(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    for kind in ["claude", "codex", "antigravity"] {
        let script = r#"this.pane = "p1"; this.started = true; this.busy = true;
          const jobs = [], fake = { spawn: f => jobs.push(f), notify: () => {} }, read = [];
          this.chat.pid = 7; this.chat.pump = async pid => { read.push(pid); };
          if (this.reread(fake) || jobs.length) throw new Error("a healthy reader was restarted");
          this.chat.handling = true;
          if (!this.reread(fake)) throw new Error("the reader stayed dead");
          for (const f of jobs) f(fake);
          if (read.join() !== "7") throw new Error(`read ${read}`);
          if (this.reread(fake)) throw new Error("the reader was restarted twice");
          if ("KIND" === "codex" && this.busy) throw new Error("the finished turn still looks busy");"#
            .replace("KIND", kind);
        describe(cx, &staged, "mods/chat", true, json!({"agent": kind, "folder": "/fixture/project"}), updates("current", "current"), Some(&script)).unwrap();
    }
}

/// HERDR 한국어 판: 마우스를 올렸을 때만 그리는 단추(창 머리의 나누기 · 확대, 에이전트 줄의 고정)도 그리기 오류 없이 그려집니다.
/// 이 단추들은 줄 위에 겹쳐 떠서 줄 안의 다른 글을 밀지 않습니다.
#[gpui::test]
fn hover_only_controls_render(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let tree = describe(cx, &staged, "mods/sheet-pane", true, json!({"pane":"p1"}), updates("current", "current"), Some("this.hovered = true;")).unwrap();
    assert!(tree.contains("ph-r-p1") && tree.contains("ph-z-p1"), "{tree}");
    let mut values = fixture(true, json!({"part":"agents"}), updates("current", "current"));
    values.insert("checking".into(), json!(true));
    let tree = describe_with_values(cx, &staged, "mods/sheet-side", values, Some(r#"this.agents.hovered = "t1";"#)).unwrap();
    assert!(tree.contains("pin-t1"), "{tree}");
}

/// HERDR 한국어 판: 왼쪽 메뉴 모델 탭과 설정 › 모델이 축별 순위(chat.model-priority-auto)와 사람이 고른 모델(chat.model-priority)을 그립니다.
#[gpui::test]
fn model_priority_screens_render(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let auto = r#"const terra = { kind: "codex", launch: "gpt-6.1-terra", id: "gpt-6.1-terra", name: "GPT-6.1 Terra", family: "terra", delegations: 2, explored: 2, need: 15, kinds: { agent: 2, image: 0, reason: 0 }, rank: 2, left: 3, accepted: 1, judged: 12, reliable: 0.95, cost: 0.12, values: [["Terminal-Bench 4.1", 56.6, "Artificial Analysis"], ["Terminal-Bench 4.1", 51, "Vals AI"]], shifted: true, reset: new Date(2026, 11, 18).getTime() };
      const sonnet = { kind: "claude", launch: "sonnet", id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", family: "sonnet", delegations: 5, explored: 5, need: 15, kinds: { agent: 5, image: 0, reason: 0 }, rank: 1, left: 0, accepted: 0.8, judged: 0, values: [["Terminal-Bench 4.1", 65.2, "Artificial Analysis"], ["Terminal-Bench 4.1", 63.6, "Vals AI"]] };
      const astra = { kind: "codex", launch: "gpt-6.3-astra", id: "gpt-6.3-astra", name: "GPT-6.3 Astra", delegations: 6, accepted: 0.83, judged: 0 };
      const fable = { kind: "claude", launch: "fable", id: "claude-fable-5-2", name: "Claude Fable 5.2", delegations: 5, accepted: 0.6, judged: 0 };
      herdr.setShared("chat.model-priority-auto", { at: 1, turns: 40, delegations: 7, since: "2026-12-01", stale: true, saving: ["antigravity"], off: [{ kind: "claude", launch: "haiku", id: "claude-haiku-5-5", name: "Claude Haiku 5.5" }], delegatedTurns: 10, unlogged: 3, inherited: 6, unparsed: 2,
      unknown: [{ kind: "codex", launch: "gpt-7-nova", id: "gpt-7-nova", name: "GPT-7 Nova" }],
      changes: [{ kind: "claude", from: "claude-opus-5-5", to: "claude-opus-5-6", at: 5, fromName: "Opus 5.5", toName: "Opus 5.6", numbersFrom: "Opus 5.5" },
        { kind: "codex", from: "gpt-6.2-astra", to: "gpt-6.3-astra", at: 6, fromName: "GPT-6.2 Astra", toName: "GPT-6.3 Astra", numbersFrom: null }],
      explore: { need: 20, got: 7, settled: 0, total: 1, per: 5 },
      tiers: [{ id: "light", exploring: true, needed: true, next: "gpt-6.1-terra", order: [terra, sonnet],
        saved: [{ kind: "antigravity", launch: "gemini-helium", id: "gemini-helium", name: "Gemini Helium", delegations: 8, explored: 8, need: 15, kinds: { agent: 0, image: 6, reason: 2 }, accepted: 0.75, judged: 0 },
          { kind: "antigravity", launch: "gemini-4-neon", id: "gemini-4-neon", name: "Gemini 4 Neon", delegations: 12, explored: 12, need: 15, kinds: { agent: 10, image: 1, reason: 1 }, accepted: 0.92, judged: 0 },
          { kind: "claude", launch: "haiku", id: "claude-haiku-5-5", name: "Claude Haiku 5.5", family: "haiku", off: true, delegations: 3, explored: 3, need: 15, kinds: { agent: 0, image: 0, reason: 3 }, accepted: 1, judged: 0 }] }],
      axes: [
      { id: "agent", name: "Coding", share: 0.6, turns: 24, pinned: "claude", tiers: [
        { id: "heavy", state: "mine", basis: "axis", order: [astra, fable] },
        { id: "medium", state: "mine", basis: "mixed", order: [{ kind: "codex", launch: "gpt-6.2-sol", id: "gpt-6.2-sol", name: "GPT-6.2 Sol", delegations: 0, explored: 0, short: 5, accepted: null, judged: 0 }] },
        { id: "light", state: "explore", basis: "mixed", order: [terra, sonnet], announced: [{ by: "antigravity", at: "2026-12", url: "https://example.com/card", test: "SWE-sweep", scores: { "gpt-6.1-terra": 6.2, "claude-sonnet-5-5": 6.1 } }] } ] },
      { id: "image", name: "Image understanding", share: 0, turns: 0, pinned: null, tiers: [{ id: "light", state: "none", order: [] }] } ] });
      herdr.setShared("chat.model-priority", { agent: "claude" });
      herdr.setShared("chat.model-saving", ["antigravity"]);
      herdr.setShared("chat.models-off", ["claude:haiku"]);
      herdr.setShared("chat.roster", { at: 1, agents: [{ kind: "claude", models: [], usage: [] }, { kind: "codex", models: [], usage: [] }] });
      herdr.setShared("chat.model-reset", { "codex:gpt-6.1-terra": { at: new Date(2026, 11, 18).getTime() } });
      herdr.setShared("chat.turnlog-error", { at: 1, message: "disk full" });"#;
    let mut values = fixture(true, json!({"part":"models"}), updates("current", "current"));
    values.insert("checking".into(), json!(true));
    let tree = describe_with_values(cx, &staged, "mods/sheet-side", values, Some(auto)).unwrap();
    // 기록을 모은 정도(백분율) · 결과가 빠진 맡김 · 등급별 채운 건수(n/15) · 칸 지도(지금 1위) · 많이 쓴 축(코딩)의 등급별 순위와 남은 건수가 보입니다.
    for text in ["Records collected", "35%", "Filled cells 0/1", "3 delegations have no result logged", "Not ranked (no tier yet): GPT-7 Nova", "By tier", "Light tier", "Repetitive work",
        "2/15", "5/15", "models-row-agent", "models-cell-agent-light", "Sonnet", "Top tier", "By your records", "83%", "Astra 6.3", "Collecting records", "No. 1", "No. 2", "2/5", "models-bare-agent-medium-codex", "By public figures",
        "Changed lately", "Chosen by you: Claude", "Public benchmarks are over 60 days old", "Could not save a turn record: disk full",
        // HERDR 한국어 판: 다시 쌓기(↻ · 누른 날), 못 읽은 결과 줄, 점 · 칸 · 막대의 뜻을 적은 줄입니다.
        "↻", "Since 12-18", "2 lines of the results log could not be read", "gets the next job", "Each cell shows the model in 1st place now", "Only results of delegated work fill it. Work a chat does itself counts only as turns.",
        // HERDR 한국어 판: model 없이 띄워 대화 모델로 돈 하위 에이전트 수입니다.
        "6 subagents ran on the chat's own model (no model given)",
        // HERDR 한국어 판: 결과가 안 적힌 맡김을 넘기는 단추입니다.
        "models-unlogged-ack", "Skip these",
        // HERDR 한국어 판: 같은 계열의 새 판(공개 수치가 이전 판 것이면 그 판)과 확인 단추, 등급 모름 줄(마우스를 올리면 strengths.json 안내)입니다.
        "New version: Opus 5.5 → Opus 5.6 (public numbers from Opus 5.5)", "New version: GPT-6.2 Astra → GPT-6.3 Astra", "models-changes-ack", "Got it", "models-unknown",
        // HERDR 한국어 판: 아껴 쓰기를 켠 회사입니다.
        "models-saving", "Used sparingly: Antigravity",
        // HERDR 한국어 판: 하나씩 뺀 모델은 이름으로 알리고, 아끼는 회사의 모델과 나눠 보입니다.
        "models-off", "Left out: Claude Haiku 5.5", "models-left-out-light", "Left out by you · not picked automatically",
        // HERDR 한국어 판: 아끼는 회사의 모델은 등급 아래에 따로 남고 기록만 보입니다.
        "models-saved-light", "Used sparingly · not picked automatically", "Gemini Helium", "8/15", "Gemini 4 Neon", "12/15"] {
        assert!(tree.contains(text), "{text}: {tree}");
    }
    // HERDR 한국어 판: 확인을 누른 뒤(chat.model-changes-ack)에 바뀐 판만 보입니다.
    let acked = format!("{auto} herdr.setShared(\"chat.model-changes-ack\", {{ at: 5 }});");
    let mut values = fixture(true, json!({"part":"models"}), updates("current", "current"));
    values.insert("checking".into(), json!(true));
    let tree = describe_with_values(cx, &staged, "mods/sheet-side", values, Some(&acked)).unwrap();
    assert!(tree.contains("New version: GPT-6.2 Astra → GPT-6.3 Astra") && !tree.contains("Opus 5.6"), "{tree}");
    // HERDR 한국어 판: 아래 순위 확인 차례면 순위와 이번 차례를 나눠 보입니다. 다음 모델(GPT-6.2 Sol)이 1위가 아니라는 것과 까닭을 같이 적습니다.
    let recheck = r#"const opus = { kind: "claude", launch: "opus", id: "claude-opus-5-6", name: "Claude Opus 5.6", delegations: 30, accepted: 0.82, judged: 0, rank: 1 };
      const sol = { kind: "codex", launch: "gpt-6.2-sol", id: "gpt-6.2-sol", name: "GPT-6.2 Sol", delegations: 19, accepted: 0.7, judged: 0, rank: 2 };
      herdr.setShared("chat.model-priority-auto", { at: 1, turns: 40, delegations: 49, explore: { need: 20, got: 20, settled: 1, total: 1, per: 5 }, every: 10,
        tiers: [{ id: "medium", exploring: false, needed: true, state: "check", next: "gpt-6.2-sol", order: [opus, sol] }],
        axes: [{ id: "reason", name: "Reasoning", share: 1, turns: 40, pinned: null, tiers: [{ id: "medium", state: "check", basis: "mixed", order: [sol, opus] }] }] });"#;
    let note = "Claude Opus 5.6 ranks 1st. One in 10 goes to a lower rank to see whether the order still holds, and this time it is GPT-6.2 Sol.";
    let mut values = fixture(true, json!({"part":"models"}), updates("current", "current"));
    values.insert("checking".into(), json!(true));
    let left = describe_with_values(cx, &staged, "mods/sheet-side", values, Some(recheck)).unwrap();
    let page = describe(cx, &staged, "frame/settings", true, json!({"section":"models"}), updates("current", "current"), Some(&format!("{recheck} this.selectSection(\"models\", cx);"))).unwrap();
    // 왼쪽 메뉴는 폭이 좁아 판까지 적은 짧은 이름입니다.
    for (tree, first, second) in [(left, "Opus 5.6", "Sol 6.2"), (page, "Claude Opus 5.6", "GPT-6.2 Sol")] {
        for text in [note, "No. 1", "No. 2", "Rechecking a lower rank"] {
            assert!(tree.contains(text), "{text}: {tree}");
        }
        // 다음 차례가 앞에 오지 않고 순위대로 놓입니다.
        let cell = &tree[tree.rfind("No. 1").unwrap()..];
        assert!(cell.find(first).unwrap() < cell.find("No. 2").unwrap() && cell[cell.find("No. 2").unwrap()..].contains(second), "{cell}");
    }
    let settings = format!("{auto} this.selectSection(\"models\", cx);");
    let tree = describe(cx, &staged, "frame/settings", true, json!({"section":"models"}), updates("current", "current"), Some(&settings)).unwrap();
    assert!(tree.contains("st-turnlog") && tree.contains("Keep turn records"), "{tree}");
    // 네 등급 모두 상태 · 순위 · 다음 모델 · 남은 건수가 보이고, 다 채운 칸 수가 보입니다.
    for text in ["st-tier-light", "st-tier-head", "st-model-agent-heavy", "st-model-agent-light", "Records collected", "35%", "Filled cells", "Results not logged", "Not ranked", "GPT-7 Nova", "Collecting records", "Next", "0/1",
        "Unreadable result lines", "Since 12-18", "↻", "Squares and numbers are delegated results per kind of work",
        "Use first", "6 delegated", "No. 1", "No. 2", "3 to go", "By your records", "No records yet, by public figures", "Jobs that edit files, including running commands and tests.", "3 kinds of work × 4 tiers", "Work a chat does itself counts only as turns.",
        // HERDR 한국어 판: 같은 시험을 잰 두 독립 기관의 값과, 회사 발표를 펼치는 단추입니다.
        "Public figures", "Terminal-Bench 4.1", "Artificial Analysis", "56.6", "Vals AI", "63.6", "st-model-agent-light-said", "1 company figure",
        // HERDR 한국어 판: 최근 새 판은 모델 탭에서 확인했어도 여기 남습니다.
        "New versions", "Opus 5.5 → Opus 5.6 (public numbers from Opus 5.5)", "GPT-6.2 Astra → GPT-6.3 Astra", "~/.config/herdr-core/strengths.json",
        // HERDR 한국어 판: 아껴 쓰기 스위치는 쓸 수 있는 회사와, 목록에서 빠졌어도 이미 켠 회사(Antigravity)에 있습니다.
        "Use sparingly", "st-saving-claude", "st-saving-codex", "st-saving-antigravity",
        // HERDR 한국어 판: 아끼는 회사의 모델과 그 기록입니다.
        "st-tier-light-saved", "Used sparingly · not picked automatically", "Gemini Helium", "Gemini 4 Neon",
        // HERDR 한국어 판: 등급별 탐색의 후보마다 빼기가 있고, 뺀 모델은 따로 남아 다시 넣을 수 있습니다.
        "st-tier-light-out-codex-gpt-6-1-terra", "st-tier-light-out-claude-claude-sonnet-5-5", "Leave out",
        "st-tier-light-left-out", "Left out by you · not picked automatically", "Claude Haiku 5.5", "st-tier-light-out-claude-claude-haiku-5-5", "Put back"] {
        assert!(tree.contains(text), "{text}: {tree}");
    }
    // 회사 발표는 눌러야 펼쳐집니다.
    assert!(!tree.contains("SWE-sweep") && !tree.contains("Hide company figures"), "{tree}");
    let open = format!("{auto} this.selectSection(\"models\", cx); this.saidOpen = new Set([\"st-model-agent-light\"]);");
    let said = describe(cx, &staged, "frame/settings", true, json!({"section":"models"}), updates("current", "current"), Some(&open)).unwrap();
    for text in ["Hide company figures", "SWE-sweep", "6.2", "Google", "st-model-agent-light-said-0-open"] {
        assert!(said.contains(text), "{text}: {said}");
    }
    assert!(!tree.contains("st-model-agent-heavy-out-") && !tree.contains("st-tier-light-out-antigravity"), "{tree}");
    // 빼기 · 다시 넣기를 누르면 순위를 다시 매기기 전에도 줄과 단추가 바로 옮겨 갑니다. 이미 뺀 Haiku 는 다시 넣고, Sonnet 은 뺀 채입니다.
    // 단추가 후보 쪽(뺀 모델 머리 글자 앞)에 있으면 빼기, 그 아래에 있으면 다시 넣기입니다.
    let mut page = |off: &str| {
        let set = format!("{auto} herdr.setShared(\"chat.models-off\", {off}); this.selectSection(\"models\", cx);");
        describe(cx, &staged, "frame/settings", true, json!({"section":"models"}), updates("current", "current"), Some(&set)).unwrap()
    };
    let tree = page("[\"claude:sonnet\"]");
    let at = |text: &str| tree.find(text).unwrap_or_else(|| panic!("{text}: {tree}"));
    let head = at("st-tier-light-left-out");
    for id in ["st-tier-light-out-codex-gpt-6-1-terra", "st-tier-light-out-claude-claude-haiku-5-5"] {
        assert!(at(id) < head, "{id} is back among the candidates: {tree}");
    }
    assert!(at("st-tier-light-out-claude-claude-sonnet-5-5") > head && tree.contains("Leave out") && tree.contains("Put back"), "{tree}");
    // 한 등급을 모두 뺄 수 있습니다. 그 등급은 맡기지 않는다고 적고, 모델마다 다시 넣기를 둡니다.
    let tree = page("[\"claude:sonnet\", \"claude:haiku\", \"codex:terra\"]");
    let head = tree.find("st-tier-light-left-out").unwrap();
    for id in ["st-tier-light-out-codex-gpt-6-1-terra", "st-tier-light-out-claude-claude-sonnet-5-5", "st-tier-light-out-claude-claude-haiku-5-5"] {
        assert!(tree.find(id).unwrap() > head, "{id}: {tree}");
    }
    assert!(tree.contains("st-tier-light-none") && tree.contains("Not delegated") && !tree.contains("Leave out\""), "{tree}");
    assert!(tree.contains("st-model-agent") && tree.contains("Model priority"), "{tree}");
}

/// A mod's localStorage write lands on the executor; one that lands after the
/// staged folder's drop recreates it, and the folder outlives the test.
#[gpui::test]
fn a_described_mod_leaves_no_folder_behind(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let path = staged.0.clone();
    describe(cx, &staged, "mods/agents", true, props(), updates("current", "current"), None).unwrap();
    drop(staged);
    cx.run_until_parked();
    assert!(!path.exists(), "left behind: {:?}", std::fs::read_dir(&path).map(|d| d.flatten().map(|e| e.file_name()).collect::<Vec<_>>()));
}

#[gpui::test]
fn brand_leaves_room_for_macos_traffic_lights_only_outside_full_screen(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    for (fullscreen, inset) in [(false, true), (true, false)] {
        let mut values = fixture(true, props(), updates("current", "current"));
        values.insert("window".into(), json!({"platform":"macos","titlebar":"none","fullscreen":fullscreen,"buttons":false}));
        let tree = describe_with_values(cx, &staged, "mods/workspace-chrome", values, None).unwrap();
        let root = tree.lines().next().unwrap();
        assert_eq!(root.contains(".pl[Number(76.0)]"), inset, "fullscreen={fullscreen}: {tree}");
    }
}

#[gpui::test]
fn tabs_leave_room_for_macos_traffic_lights(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    for (platform, titlebar, fullscreen, width, lights, zoom, expected) in [
        ("macos", "none", false, 44, true, 1.0, 32),
        ("macos", "none", false, 44, true, 0.5, 108),
        ("macos", "none", false, 44, true, 2.0, 10),
        ("macos", "none", false, 60, true, 1.0, 16),
        ("macos", "none", false, 76, true, 1.0, 10),
        ("macos", "none", false, 268, true, 1.0, 10),
        ("macos", "none", true, 44, true, 1.0, 10),
        ("macos", "system", false, 44, true, 1.0, 10),
        ("macos", "none", false, 44, false, 1.0, 10),
        ("linux", "none", false, 44, true, 1.0, 10),
        ("windows", "none", false, 44, true, 1.0, 10),
    ] {
        let mut values = fixture(true, props(), updates("current", "current"));
        values.insert("window".into(), json!({"platform":platform,"titlebar":titlebar,"fullscreen":fullscreen,"buttons":false}));
        values.get_mut("settings").unwrap()["zoom"] = json!(zoom);
        let layout = values.get_mut("layout").unwrap();
        layout["children"][0]["size"]["px"] = json!(width);
        if !lights {
            layout.as_object_mut().unwrap().remove("traffic_lights");
        }
        let tree = describe_with_values(cx, &staged, "mods/tabs", values, None).unwrap();
        let root = tree.lines().next().unwrap();
        assert!(root.contains(&format!(".pl[Number({expected}.0)]")), "{platform}/{titlebar}/{fullscreen}/{width}/{lights}: {tree}");
        assert!(tree.contains("tab-tab1"), "first tab must remain visible: {tree}");
    }
}

// HERDR 한국어 판: 기본 레이아웃은 패널(panel · panel-body)을 왼쪽 메뉴의 탭 칸에 둡니다.
// 오른쪽 패널을 쓰는 레이아웃의 탭 줄 단추를 보려고, 왼쪽 메뉴의 패널을 빼고 오른쪽(맨 끝)에 숨은 패널을 둡니다.
fn with_right_panel(layout: &mut Value) {
    fn drop_panel(node: &mut Value) {
        if let Some(children) = node.get_mut("children").and_then(Value::as_array_mut) {
            children.retain(|c| c["id"] != "panel");
            children.iter_mut().for_each(drop_panel);
        }
    }
    drop_panel(layout);
    let block = |id: &str| json!({"id": id, "type": "block"});
    layout["children"].as_array_mut().unwrap().push(json!({"id": "panel", "type": "column", "hidden": true, "children": [
        {"id": "panel-body", "type": "stack", "active": "files", "children": [block("files"), block("changes"), block("sessions")]}
    ]}));
}

// HERDR 한국어 판: 패널이 왼쪽 메뉴에 있으면(기본 레이아웃) 탭 줄에 파일 · 변경 사항 · 대화 단추를 두지 않습니다.
#[gpui::test]
fn herdr_tabs_leave_panel_buttons_to_the_sidebar_tabs(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let mut values = fixture(true, props(), updates("current", "current"));
    values.insert("checking".into(), json!(true));
    values.insert("window".into(), json!({"platform":"windows","buttons":true,"maximized":true}));
    let setup = format!("this.rowWidth = {};", 1400 - 268);
    let tree = describe_with_values(cx, &staged, "mods/sheet-tabs", values, Some(&setup)).unwrap();
    for icon in ["mods/files/file.svg", "mods/changes/changes.svg", "mods/chat/chats.svg"] {
        assert!(!tree.contains(icon), "{icon}: {tree}");
    }
}

#[gpui::test]
fn herdr_tabs_keep_window_controls_and_the_active_tab_in_narrow_windows(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    for platform in ["linux", "windows"] {
        for (width, sidebar, panels) in [(640, 268, true), (530, 268, false), (420, 268, false), (420, 44, true)] {
            let mut values = fixture(true, props(), updates("current", "current"));
            values.insert("checking".into(), json!(true));
            values.insert("window".into(), json!({"platform":platform,"buttons":true,"maximized":true}));
            values.get_mut("settings").unwrap()["zoom"] = json!(1.6);
            values.get_mut("layout").unwrap()["children"][0]["size"]["px"] = json!(sidebar);
            with_right_panel(values.get_mut("layout").unwrap());
            let setup = format!("this.rowWidth = {} * 1.6;", width - sidebar);
            let tree = describe_with_values(cx, &staged, "mods/sheet-tabs", values, Some(&setup)).unwrap();
            for visible in ["win-min.svg", "win-restore.svg", "win-close.svg"] {
                assert!(tree.contains(visible), "{platform}, {width}, {sidebar}: {tree}");
            }
            // HERDR 한국어 판: 탭은 창 머리의 그룹 탭 줄로 고르고 새 탭(+)도 그 줄 끝에 있어, Herdr 탭이 하나뿐인 스페이스는 맨 위 줄에 탭 칸 · + 를 두지 않습니다.
            assert!(!tree.contains("tab-tab1") && !tree.contains("tab-new"), "{platform}, {width}, {sidebar}: {tree}");
            assert_eq!(tree.contains("mods/files/file.svg"), panels, "{tree}");
            assert_eq!(tree.contains("mods/changes/changes.svg"), panels, "{tree}");
        }
    }
}

// HERDR 한국어 판: 오른쪽 패널의 panel-body 에 대화 목록(sessions)이 있으면 대화 단추가 붙습니다.
// 자리가 모자라면 대화 단추부터 빼고, 파일 · 변경 사항 단추는 원본과 같은 폭에서 남습니다.
#[gpui::test]
fn herdr_tabs_show_the_chats_panel_button_when_there_is_room(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    // 탭 줄이 내용 칸 왼쪽 선(여백 8)에서 시작해 예전(11)보다 자리가 조금 넓어, 대화 단추가 빠지는 폭도 640 에서 620 으로 내렸습니다.
    for (width, chats) in [(1400, true), (620, false)] {
        let mut values = fixture(true, props(), updates("current", "current"));
        values.insert("checking".into(), json!(true));
        values.insert("window".into(), json!({"platform":"windows","buttons":true,"maximized":true}));
        values.get_mut("settings").unwrap()["zoom"] = json!(1.6);
        values.get_mut("layout").unwrap()["children"][0]["size"]["px"] = json!(268);
        with_right_panel(values.get_mut("layout").unwrap());
        let setup = format!("this.rowWidth = {} * 1.6;", width - 268);
        let tree = describe_with_values(cx, &staged, "mods/sheet-tabs", values, Some(&setup)).unwrap();
        assert!(tree.contains("mods/files/file.svg"), "{width}: {tree}");
        assert_eq!(tree.contains("mods/chat/chats.svg"), chats, "{width}: {tree}");
    }
}

// HERDR 한국어 판: 다른 OS 창으로 떼어 낸 탭은 메인 창 탭 줄에 없고, 그 창의 탭 줄(props 의 detached)이 그 탭만 같은 모양으로 그립니다.
// 그 창에는 사이드바 · 패널 단추가 없고, 창 단추와 켜진 탭 표시는 spaces() 가 준 그 창의 상태(window)를 따릅니다.
#[gpui::test]
fn herdr_tabs_draw_a_detached_tab_only_in_its_own_window(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let mut values = fixture(true, props(), updates("current", "current"));
    values.insert("checking".into(), json!(true));
    let tabs = values.get_mut("spaces").unwrap()[0]["tabs"].as_array_mut().unwrap();
    let mut away = tabs[0].clone();
    for (key, value) in [("id", json!("tab9")), ("name", json!("Away")), ("active", json!(false)), ("detached", json!(true)),
        ("window", json!({"maximized": true, "fullscreen": false, "active": true, "buttons": true, "focused": "p9"}))] {
        away[key] = value;
    }
    tabs.push(away);
    let panes = values.get_mut("panes").unwrap().as_array_mut().unwrap();
    let mut pane = panes[0].clone();
    for (key, value) in [("pane", json!("p9")), ("tab", json!("tab9")), ("focused", json!(false))] {
        pane[key] = value;
    }
    panes.push(pane);
    for pane in panes.iter_mut() {
        pane.as_object_mut().unwrap().extend(json!({"alone": true, "shown": true, "order": 0}).as_object().unwrap().clone());
    }
    values.get_mut("layout").unwrap()["children"][0]["hidden"] = json!(true);
    let has = |tree: &str, id: &str| tree.contains(&format!("{id:?}"));
    let main = describe_with_values(cx, &staged, "mods/sheet-tabs", values.clone(), Some("this.rowWidth = 1132;")).unwrap();
    assert!(has(&main, "gtab-p1") && has(&main, "tab-new") && !has(&main, "gtab-p9") && !main.contains("Away"), "{main}");
    // 떼어 낸 탭을 메인 창 탭 줄로 끌고 있으면(incoming) 들어갈 자리에 그 이름을 단 칸을 끼웁니다. 끄는 동안에는 이름 풍선을 띄우지 않습니다.
    let mut dragged = values.clone();
    dragged.get_mut("panes").unwrap().as_array_mut().unwrap().last_mut().unwrap()["dragging"] = json!(true);
    let drop = |after| format!("this.rowWidth = 1132; this.paneDrop = {{ pane: 'p1', after: {after} }};");
    let at = |tree: &str, id: &str| tree.find(&format!("{id:?}")).unwrap_or_else(|| panic!("{id}: {tree}"));
    let after = describe_with_values(cx, &staged, "mods/sheet-tabs", dragged.clone(), Some(&drop(true))).unwrap();
    assert!(at(&after, "gtab-p1") < at(&after, "tab-incoming") && at(&after, "tab-incoming") < at(&after, "tab-new"), "{after}");
    let before = describe_with_values(cx, &staged, "mods/sheet-tabs", dragged, Some(&drop(false))).unwrap();
    assert!(at(&before, "tab-incoming") < at(&before, "gtab-p1"), "{before}");
    // 탭이 여럿인 스페이스면 탭 줄이 그 탭들을 그리고, 끌어 온 탭의 칸은 탭과 탭 사이에 끼웁니다(놓으면 따로 탭으로 돌아옴).
    let mut several = values.clone();
    let tabs = several.get_mut("spaces").unwrap()[0]["tabs"].as_array_mut().unwrap();
    let mut second = tabs[0].clone();
    for (key, value) in [("id", json!("tab2")), ("name", json!("Second")), ("active", json!(false))] {
        second[key] = value;
    }
    tabs.insert(1, second);
    let first = tabs[0]["id"].as_str().unwrap().to_owned();
    several.get_mut("panes").unwrap().as_array_mut().unwrap().last_mut().unwrap()["dragging"] = json!(true);
    for pane in several.get_mut("panes").unwrap().as_array_mut().unwrap() {
        pane["alone"] = json!(false);
    }
    let place = |tab: &str, after| format!("this.rowWidth = 1132; this.paneDrop = {{ tab: '{tab}', after: {after} }};");
    let between = describe_with_values(cx, &staged, "mods/sheet-tabs", several.clone(), Some(&place("tab2", false))).unwrap();
    let slot = |id: &str| format!("tab-slot-{id}");
    assert!(at(&between, &slot(&first)) < at(&between, "tab-incoming") && at(&between, "tab-incoming") < at(&between, "tab-tab2"), "{between}");
    let end = describe_with_values(cx, &staged, "mods/sheet-tabs", several.clone(), Some(&place("tab2", true))).unwrap();
    assert!(at(&end, "tab-tab2") < at(&end, "tab-incoming") && at(&end, "tab-incoming") < at(&end, "tab-new"), "{end}");
    let tip = r#":tooltip[Str("New tab")]"#;
    assert!(main.contains(tip) && !after.contains(tip), "{after}");
    values.insert("props".into(), json!({"detached": "tab9"}));
    let own = describe_with_values(cx, &staged, "mods/sheet-tabs", values, Some("this.rowWidth = 700;")).unwrap();
    assert!(has(&own, "gtab-p9") && has(&own, "tab-new") && !has(&own, "gtab-p1"), "{own}");
    assert!(own.contains("Restore") && has(&own, "close-window"), "the window's own buttons: {own}");
    assert!(main.contains("Show sidebar") && !own.contains("Show sidebar"), "{own}");
}

#[gpui::test]
fn herdr_tabs_clear_the_native_traffic_lights_on_a_rail(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    // HERDR 한국어 판: 신호등을 피할 일이 없으면 탭은 내용 칸 왼쪽 선(왼쪽 여백 8)에서 시작합니다.
    for (fullscreen, sidebar, inset) in [(false, 44, 32), (false, 268, 8), (true, 44, 8)] {
        let mut values = fixture(true, props(), updates("current", "current"));
        values.insert("checking".into(), json!(true));
        values.insert("window".into(), json!({"platform":"macos","titlebar":"none","fullscreen":fullscreen,"buttons":false}));
        values.get_mut("layout").unwrap()["children"][0]["size"]["px"] = json!(sidebar);
        let tree = describe_with_values(cx, &staged, "mods/sheet-tabs", values, None).unwrap();
        assert!(tree.lines().next().unwrap().contains(&format!(".pl[Number({inset}.0)]")), "{tree}");
        assert!(!tree.contains("mods/tabs/win-"), "{tree}");
    }
}

#[gpui::test]
fn windows_tab_buttons_use_matching_vector_icons(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    for platform in ["windows", "linux"] {
        for maximized in [false, true] {
            let mut values = fixture(true, props(), updates("current", "current"));
            values.insert("window".into(), json!({"platform":platform,"buttons":true,"maximized":maximized}));
            let tree = describe_with_values(cx, &staged, "mods/tabs", values, None).unwrap();
            if platform == "windows" {
                for icon in ["win-min.svg", if maximized { "win-restore.svg" } else { "win-max.svg" }, "win-close.svg"] {
                    assert!(tree.contains(icon), "missing {icon}: {tree}");
                }
            } else {
                assert!(!tree.contains("mods/tabs/win-"), "{tree}");
                assert!(tree.contains("mods/pane/close.svg"), "{tree}");
            }
        }
    }
}

#[gpui::test]
fn font_pickers_contain_scroll_on_the_wrapper(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    for which in ["font", "ui_font"] {
        let mut p = props();
        p["section"] = json!("look");
        let tree = describe(
            cx, &staged, "frame/settings", true, p, updates("current", "current"),
            Some(&format!("this.picking = '{which}';")),
        ).unwrap();
        let scroll = tree.lines().find(|line| line.contains(&format!("st-fl-{which}"))).unwrap();
        assert!(scroll.contains("overflow_y_scrollbar"), "{tree}");
        assert!(!scroll.contains("on_scroll_wheel"), "the native scroller must receive the event: {tree}");
        assert_eq!(tree.matches("on_scroll_wheel").count(), 1, "the wrapper must stop scroll chaining: {tree}");
    }
}

struct RootedView(gpui::Entity<herdr_shell::ShellRoot>);
impl gpui::Render for RootedView {
    fn render(&mut self, _: &mut gpui::Window, _: &mut gpui::Context<Self>) -> impl gpui::IntoElement {
        self.0.clone()
    }
}

#[gpui::test]
fn a_mod_hears_a_pinch_only_over_its_element(cx: &mut TestAppContext) {
    use gpui::{Modifiers, PinchEvent, TouchPhase, VisualTestContext, point, px};

    cx.update(herdr_shell::init);
    let staged = Staged::new();
    std::fs::write(staged.0.join("main.js"), r#"
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
export default class Demo extends View {
  init() { this.log = []; }
  render() {
    return v_flex().w(300).h(200)
      .child(div().w(100).h(50).on_pinch((event, cx) => {
        this.log.push(`${event.delta}:${event.touch_phase}:${event.local_position.x}:${event.modifiers.platform}`);
        cx.notify();
      }))
      .child(div().child(`log=${this.log.join(" ")}`));
  }
}
"#).unwrap();
    let runtime = ShellRuntime::new_isolated().unwrap();
    let window = cx.add_window(|window, cx| {
        RootedView(runtime.try_load(&staged.0, window, cx).unwrap())
    });
    let mut context = VisualTestContext::from_window(window.into(), cx);
    context.update(|window, cx| window.draw(cx).clear(cx));
    let view: gpui::Entity<herdr_shell::ScriptView> = window
        .root(&mut context)
        .unwrap()
        .read_with(&context, |root, cx| root.0.read(cx).content().clone().downcast().unwrap());

    let pinch = |x: f32, delta: f32, phase: TouchPhase, platform: bool| PinchEvent {
        position: point(px(x), px(20.)),
        delta,
        modifiers: Modifiers { platform, ..Modifiers::default() },
        phase,
    };
    // A hitbox counts as hovered only once the last input is the pointer.
    context.simulate_mouse_move(point(px(20.), px(20.)), None, Modifiers::default());
    context.simulate_event(pinch(20., 0.5, TouchPhase::Moved, true));
    // Outside the element: GPUI only calls the listener on its hitbox.
    context.simulate_event(pinch(250., 0.25, TouchPhase::Moved, false));
    context.simulate_event(pinch(30., -0.25, TouchPhase::Ended, false));
    context.run_until_parked();
    context.update(|window, cx| window.draw(cx).clear(cx));

    let tree = context.update(|_, cx| {
        view.read(cx).snapshot().map(herdr_shell::RenderSnapshot::debug_tree).unwrap_or_default()
    });
    assert!(tree.contains("log=0.5:moved:20:true -0.25:ended:30:false"), "{tree}");
}

#[gpui::test]
fn a_mod_hears_mouse_back_and_forward_buttons(cx: &mut TestAppContext) {
    use gpui::{Modifiers, MouseButton, NavigationDirection, VisualTestContext, point, px};

    cx.update(herdr_shell::init);
    let staged = Staged::new();
    std::fs::write(staged.0.join("main.js"), r#"
import { View, div } from "gpui-kit";
import { v_flex, h_flex, Popover } from "gpui-base";
export default class Demo extends View {
  init() { this.log = []; }
  render() {
    return v_flex().w(300).h(200)
      .child(
        h_flex()
          .child(
            div().id("target").w(100).h(50)
              .on_mouse_down("back", (event, cx) => {
                this.log.push(`down:${event.button}`);
                cx.notify();
              })
              .on_mouse_up("back", (event, cx) => {
                this.log.push(`up:${event.button}`);
                cx.notify();
              })
              .on_mouse_down("forward", (event, cx) => {
                this.log.push(`down:${event.button}`);
                cx.notify();
              })
              .on_mouse_up("forward", (event, cx) => {
                this.log.push(`up:${event.button}`);
                cx.notify();
              })
              .on_mouse_down_out((event, cx) => {
                this.log.push(`out:${event.button}`);
                cx.notify();
              }),
          )
          .child(
            Popover.new("nav-pop")
              .mouse_button("back")
              .on_open_change((open, cx) => {
                this.log.push(`pop:${open}`);
                cx.notify();
              })
              .trigger(div().id("pop-trigger").w(100).h(50).child("trigger"))
              .content(div().child("pop-opened")),
          ),
      )
      .child(div().child(`log=${this.log.join(" ")}`));
  }
}
"#).unwrap();
    let runtime = ShellRuntime::new_isolated().unwrap();
    let window = cx.add_window(|window, cx| {
        RootedView(runtime.try_load(&staged.0, window, cx).unwrap())
    });
    let mut context = VisualTestContext::from_window(window.into(), cx);
    context.update(|window, cx| window.draw(cx).clear(cx));
    let view: gpui::Entity<herdr_shell::ScriptView> = window
        .root(&mut context)
        .unwrap()
        .read_with(&context, |root, cx| root.0.read(cx).content().clone().downcast().unwrap());

    let inside = point(px(20.), px(20.));
    let pop_trigger = point(px(140.), px(20.));
    let outside = point(px(260.), px(20.));
    let back = MouseButton::Navigate(NavigationDirection::Back);
    let forward = MouseButton::Navigate(NavigationDirection::Forward);

    context.simulate_mouse_move(inside, None, Modifiers::default());
    context.simulate_mouse_down(inside, MouseButton::Left, Modifiers::default());
    context.simulate_mouse_up(inside, MouseButton::Left, Modifiers::default());
    context.simulate_mouse_down(inside, back, Modifiers::default());
    context.simulate_mouse_up(inside, back, Modifiers::default());
    context.simulate_mouse_down(inside, forward, Modifiers::default());
    context.simulate_mouse_up(inside, forward, Modifiers::default());
    context.simulate_mouse_down(outside, back, Modifiers::default());
    context.simulate_mouse_up(outside, back, Modifiers::default());
    context.simulate_mouse_down(outside, forward, Modifiers::default());
    context.simulate_mouse_up(outside, forward, Modifiers::default());
    // Left press on a back-button popover trigger must not open it; back press opens it.
    context.simulate_mouse_down(pop_trigger, MouseButton::Left, Modifiers::default());
    context.simulate_mouse_up(pop_trigger, MouseButton::Left, Modifiers::default());
    context.simulate_mouse_down(pop_trigger, back, Modifiers::default());
    context.simulate_mouse_up(pop_trigger, back, Modifiers::default());
    context.run_until_parked();
    context.update(|window, cx| window.draw(cx).clear(cx));

    let tree = context.update(|_, cx| {
        view.read(cx).snapshot().map(herdr_shell::RenderSnapshot::debug_tree).unwrap_or_default()
    });
    assert!(
        tree.contains(
            "log=down:back up:back down:forward up:forward out:back out:forward out:left out:back pop:true"
        ),
        "expected back/forward handlers, on_mouse_down_out buttons, and back-button popover: {tree}"
    );
}

#[gpui::test]
fn a_mod_reads_a_text_view_selection_once_it_settles(cx: &mut TestAppContext) {
    use gpui::{
        Modifiers, MouseButton, MouseDownEvent, MouseUpEvent, VisualTestContext, point, px,
    };

    cx.update(herdr_shell::init);
    let staged = Staged::new();
    std::fs::write(staged.0.join("main.js"), r#"
import { View, div } from "gpui-kit";
import { TextView, v_flex } from "gpui-base";
export default class Demo extends View {
  init() { this.log = []; this.word = "**wörld**"; }
  render() {
    const view = (id, text) => div().h(40).child(TextView.markdown(id, text).selectable(true)
      .on_selection_change((s, cx) => {
        this.log.push(s ? `${s.text}:${text.slice(s.range.start, s.range.end)}:${s.position ? "at" : "-"}` : "null");
        if (s && id === "word") this.word = "replacement";
        cx.notify();
      }));
    return v_flex().w(300).h(200)
      .child(view("drag", "😀 héllo **wörld**"))
      .child(view("word", this.word))
      .child(div().child(`log=${this.log.join(" ")}`));
  }
}
"#).unwrap();
    let runtime = ShellRuntime::new_isolated().unwrap();
    let window = cx.add_window(|window, cx| {
        RootedView(runtime.try_load(&staged.0, window, cx).unwrap())
    });
    let mut context = VisualTestContext::from_window(window.into(), cx);
    context.update(|window, cx| window.draw(cx).clear(cx));
    let view: gpui::Entity<herdr_shell::ScriptView> = window
        .root(&mut context)
        .unwrap()
        .read_with(&context, |root, cx| root.0.read(cx).content().clone().downcast().unwrap());
    let settle = |context: &mut VisualTestContext| {
        context.run_until_parked();
        context.update(|window, cx| window.draw(cx).clear(cx));
        context.run_until_parked();
    };
    let press = |context: &mut VisualTestContext, x: f32, y: f32, click_count: usize| {
        let position = point(px(x), px(y));
        let modifiers = Modifiers::default();
        context.simulate_event(MouseDownEvent { button: MouseButton::Left, position, modifiers, click_count, first_mouse: false });
        context.simulate_event(MouseUpEvent { button: MouseButton::Left, position, modifiers, click_count });
        settle(context);
    };

    let snapshot = |context: &VisualTestContext| {
        view.read_with(context, |view, _| {
            view.snapshot().map(herdr_shell::RenderSnapshot::debug_tree).unwrap_or_default()
        })
    };

    // A drag reports on release, with offsets into the Markdown it came from.
    context.simulate_mouse_down(point(px(1.), px(8.)), MouseButton::Left, Modifiers::default());
    context.simulate_mouse_move(point(px(290.), px(8.)), MouseButton::Left, Modifiers::default());
    settle(&mut context);
    let tree = snapshot(&context);
    assert!(tree.contains("log=\""), "{tree}");
    context.simulate_mouse_up(point(px(290.), px(8.)), MouseButton::Left, Modifiers::default());
    settle(&mut context);
    let (copy, select_all) = if cfg!(target_os = "macos") {
        ("cmd-c", "cmd-a")
    } else {
        ("ctrl-c", "ctrl-a")
    };
    let copied_text = |context: &mut VisualTestContext| {
        context.simulate_keystrokes(copy);
        context.update(|_, cx| cx.read_from_clipboard().unwrap().text().unwrap())
    };
    assert_eq!(copied_text(&mut context), "😀 héllo wörld");
    context.simulate_keystrokes(select_all);
    settle(&mut context);
    assert_eq!(copied_text(&mut context), "😀 héllo wörld");
    // Clicking away clears the selection once.
    press(&mut context, 250., 150., 1);
    press(&mut context, 250., 150., 1);
    // The double-click reports a word. The handler replaces that TextView's
    // source, which also clears its selection without a pointer event.
    press(&mut context, 5., 48., 2);
    settle(&mut context);
    let tree = snapshot(&context);
    // The source range ends at the last selected character, before the `**`.
    assert!(
        tree.contains("log=😀 héllo wörld:😀 héllo **wörld:at 😀 héllo wörld:😀 héllo **wörld**:- null wörld:wörld:at null\""),
        "{tree}"
    );
}

#[gpui::test]
fn a_mod_can_show_literal_html_in_a_markdown_text_view(cx: &mut TestAppContext) {
    use gpui::{Modifiers, MouseButton, VisualTestContext, point, px};
    use gpui_base::TextSelection;

    cx.update(herdr_shell::init);
    let staged = Staged::new();
    std::fs::write(staged.0.join("main.js"), r#"
import { View, div } from "gpui-kit";
import { TextView, v_flex } from "gpui-base";
export default class Demo extends View {
  init() { this.mode = 0; }
  render() {
    const source = 'hello <b>bold</b> <span title="*a* &amp;">text</span>\n\n<div>\n*b* &amp;\n</div>\n\n<br>\n\none<br>two';
    const text = TextView.markdown("text", source).selectable(true);
    if (this.mode !== 2) text.raw_html(this.mode === 1);
    return v_flex().w(600)
      .child(div().h(40).child("Next").on_click((_, cx) => {
        this.mode = (this.mode + 1) % 3;
        cx.notify();
      }))
      .child(text);
  }
}
"#).unwrap();
    let runtime = ShellRuntime::new_isolated().unwrap();
    let window = cx.add_window(|window, cx| {
        RootedView(runtime.try_load(&staged.0, window, cx).unwrap())
    });
    let mut context = VisualTestContext::from_window(window.into(), cx);
    let click = |context: &mut VisualTestContext, y| {
        let position = point(px(8.), px(y));
        context.simulate_mouse_down(position, MouseButton::Left, Modifiers::default());
        context.simulate_mouse_up(position, MouseButton::Left, Modifiers::default());
    };
    let select_all = if cfg!(target_os = "macos") { "cmd-a" } else { "ctrl-a" };

    for literal in [true, false, false, true] {
        context.run_until_parked();
        context.update(|window, cx| window.draw(cx).clear(cx));
        click(&mut context, 48.);
        context.simulate_keystrokes(select_all);
        let text = context.update(|window, cx| TextSelection::selected_text(window, cx));
        if literal {
            assert!(text.contains(r#"hello <b>bold</b> <span title="*a* &amp;">text</span>"#), "{text:?}");
            assert!(text.contains("<div>\n*b* &amp;\n</div>"), "{text:?}");
            // HERDR ko: `<br>` is no content to show, so it breaks the line in both modes.
            assert!(text.contains("one\ntwo") && !text.contains("<br>"), "{text:?}");
        } else {
            assert!(text.contains("hello bold text"), "{text:?}");
            assert!(!text.contains("<div>"), "{text:?}");
        }
        click(&mut context, 20.);
    }
}

#[gpui::test]
fn a_mod_highlights_a_markdown_source_range(cx: &mut TestAppContext) {
    use gpui::{Modifiers, MouseButton, VisualTestContext, point, px};

    cx.update(herdr_shell::init);
    let staged = Staged::new();
    std::fs::write(staged.0.join("main.js"), r##"
import { View, div } from "gpui-kit";
import { TextView, v_flex } from "gpui-base";
export default class Demo extends View {
  init() { this.step = 0; }
  render() {
    const match = "**café**";
    const source = `${this.step ? "😀 prefix" : "😀"} ${match} tail`;
    const start = source.indexOf(match);
    const text = TextView.markdown("text", source);
    if (this.step < 2) text.highlight_range(start, start + match.length, "#be3784");
    return v_flex().w(400)
      .child(div().h(40).child(text))
      .child(div().h(40).child("Next").on_click((_, cx) => {
        this.step++;
        cx.notify();
      }));
  }
}
"##).unwrap();
    let runtime = ShellRuntime::new_isolated().unwrap();
    let window = cx.add_window(|window, cx| {
        RootedView(runtime.try_load(&staged.0, window, cx).unwrap())
    });
    let mut context = VisualTestContext::from_window(window.into(), cx);
    let painted = |context: &mut VisualTestContext| {
        context.run_until_parked();
        context.update(|window, cx| {
            window.draw(cx).clear(cx);
            let color: gpui::Background = gpui::rgb(0xbe3784).into();
            window.painted_quads().into_iter()
                .filter_map(|quad| (quad.background == color).then_some(quad.bounds))
                .collect::<Vec<_>>()
        })
    };
    let next = |context: &mut VisualTestContext| {
        let pos = point(px(8.), px(55.));
        context.simulate_mouse_down(pos, MouseButton::Left, Modifiers::default());
        context.simulate_mouse_up(pos, MouseButton::Left, Modifiers::default());
    };

    let initial = painted(&mut context);
    let [initial] = initial.as_slice() else {
        panic!("expected a highlight for café: {initial:?}");
    };
    next(&mut context);
    let moved = painted(&mut context);
    let [moved] = moved.as_slice() else {
        panic!("expected the highlight to move with café: {moved:?}");
    };
    assert!(moved.left() > initial.left());
    let width_delta = (moved.size.width - initial.size.width).as_f32().abs();
    assert!(width_delta <= 1.0, "highlight width changed: {initial:?} → {moved:?}");
    next(&mut context);
    assert!(painted(&mut context).is_empty());
}

/// HERDR 한국어 판: 요소 안 글자의 일부만 칠합니다(엑셀 칸 · 글 미리보기의 찾은 글자). 글자 자리는 그대로이고, 칠한 글은 번역하지 않습니다.
#[gpui::test]
fn a_mod_marks_part_of_its_own_text(cx: &mut TestAppContext) {
    use gpui::VisualTestContext;

    cx.update(herdr_shell::init);
    let staged = Staged::new();
    std::fs::write(staged.0.join("main.js"), r##"
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
const text = "가나 café 가나", start = text.indexOf("café");
export default class Demo extends View {
  render() {
    return v_flex().w(400)
      .child(div().h(40).highlight_range(start, start + 4, "#be3784").child(text))
      .child(div().h(40).highlight_range(start + 1, start + 5, "#be3784").child("\u2060" + text))
      // 겹치면 앞의 것이 남고, 글보다 긴 범위와 빈 범위는 칠하지 않습니다.
      .child(div().h(40).highlight_range(0, 2, "#be3784").highlight_range(1, 3, "#37be84").highlight_range(5, 5, "#be3784").highlight_range(5, 900, "#be3784").child(text))
      .child(div().w(60).truncate().highlight_range(start, start + 4, "#8437be").child(text))
      // 굵은 글자는 칠한 자리와 겹쳐도 되고, 번역하지 않는다는 표시(\u2060) 뒤의 글에서 셉니다.
      .child(div().h(40).bold_range(0, 2).bold_range(start + 1, start + 5).highlight_range(start + 1, start + 5, "#84be37").child("\u2060" + text));
  }
}
"##).unwrap();
    let runtime = ShellRuntime::new_isolated().unwrap();
    let window = cx.add_window(|window, cx| RootedView(runtime.try_load(&staged.0, window, cx).unwrap()));
    let mut context = VisualTestContext::from_window(window.into(), cx);
    context.run_until_parked();
    let quads = |context: &mut VisualTestContext, color: u32| context.update(|window, cx| {
        window.draw(cx).clear(cx);
        let color: gpui::Background = gpui::rgb(color).into();
        window.painted_quads().into_iter().filter_map(|quad| (quad.background == color).then_some(quad.bounds)).collect::<Vec<_>>()
    });
    let red = quads(&mut context, 0xbe3784);
    let [first, second, third] = red.as_slice() else { panic!("one mark per row: {red:?}") };
    assert!(first.left().as_f32() > 0. && first.size.width.as_f32() > 0.);
    assert_eq!((first.left(), first.size.width), (second.left(), second.size.width), "the mark before the text takes no room");
    assert_eq!(third.left().as_f32(), 0.);
    let [rest] = quads(&mut context, 0x37be84)[..] else { panic!("the part the first mark left") };
    assert_eq!(rest.left(), third.right());
    let [bold] = quads(&mut context, 0x84be37)[..] else { panic!("one mark over the bold part") };
    assert!(bold.left().as_f32() > 0. && bold.size.width.as_f32() > 0.);
}

/// HERDR 한국어 판: md 미리보기를 찾은 자리로 스크롤합니다. 열쇠(key)가 같으면 다시 옮기지 않습니다.
#[gpui::test]
fn a_mod_scrolls_to_a_markdown_source_range(cx: &mut TestAppContext) {
    use gpui::VisualTestContext;

    cx.update(herdr_shell::init);
    let staged = Staged::new();
    std::fs::write(staged.0.join("main.js"), r##"
import { View, div } from "gpui-kit";
import { TextView, ScrollHandle } from "gpui-base";
const source = Array.from({ length: 200 }, (_, i) => `문단 **w${i}** 끝`).join("\n\n");
export default class Demo extends View {
  init(_, cx) { this.at = 150; this.go = 0; this.scroll = ScrollHandle.new(); this.focus = cx.focus_handle(); this.focus.focus(); }
  render() {
    const word = `**w${this.at}**`, start = source.indexOf(word), end = start + word.length;
    return div().size_full().track_focus(this.focus)
      .on_key_down((e, cx) => {
        if (e.key === "a") { this.at = 3; this.go++; }
        if (e.key === "b") this.at = 180;
        if (e.key === "c") this.scroll.set_offset({ y: 0 });
        cx.notify();
      })
      .child(div().w(300).h(200).overflow_y_scrollbar().track_scroll(this.scroll)
        .child(TextView.markdown("text", source).scrollable(false).highlight_range(start, end, "#be3784")
          .reveal_range(start, end, String(this.go)).track_scroll(this.scroll)));
  }
}
"##).unwrap();
    let runtime = ShellRuntime::new_isolated().unwrap();
    let window = cx.add_window(|window, cx| RootedView(runtime.try_load(&staged.0, window, cx).unwrap()));
    let mut context = VisualTestContext::from_window(window.into(), cx);
    let shown = |context: &mut VisualTestContext| {
        for _ in 0..6 {
            context.run_until_parked();
            context.update(|window, cx| { window.simulate_next_frame(cx); window.draw(cx).clear(cx); });
        }
        context.update(|window, _| {
            // 칠한 자리는 화면 배율이 곱해진 값입니다.
            let (color, end): (gpui::Background, _) = (gpui::rgb(0xbe3784).into(), 200. * window.scale_factor());
            window.painted_quads().into_iter().any(|quad| quad.background == color && quad.bounds.top().as_f32() >= 0. && quad.bounds.bottom().as_f32() <= end)
        })
    };
    assert!(shown(&mut context), "the first draw scrolls to the match");
    context.simulate_keystrokes("a");
    assert!(shown(&mut context), "a new key scrolls back up");
    context.simulate_keystrokes("b");
    assert!(!shown(&mut context), "the same key leaves the page where it is");
    context.simulate_keystrokes("c");
    context.simulate_keystrokes("a");
    assert!(shown(&mut context), "and set_offset puts it at the start");
}

#[gpui::test]
fn theme_tiles_show_the_full_name_on_hover(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let long = "catppuccin-macchiato";
    let mut p = props();
    p["section"] = json!("look");
    let mut values = fixture(true, p, updates("current", "current"));
    let theme = values["theme"].clone();
    values.insert("themes".into(), json!([{ "name": long, "light": false, "colors": theme }]));
    let mut settings = values["settings"].clone();
    settings["theme_dark"] = json!(long);
    values.insert("settings".into(), settings);
    let tree = describe_with_values(cx, &staged, "frame/settings", values, None).unwrap();
    let tile = tree.lines().find(|l| l.contains(&format!("st-t-{long}"))).unwrap();
    assert!(tile.contains(":tooltip[Str(\"Catppuccin Macchiato\")]"), "the tooltip should show the full title-cased theme name: {tile}");
}

#[gpui::test]
fn confirm_dialog_background_follows_the_frame_corners(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let mut p = props();
    p["title"] = json!("Close space?");
    p["command"] = json!({"name": "space.close", "args": {"id": "s1"}});
    let tree = describe(cx, &staged, "mods/confirm", true, p, updates("current", "current"), None).unwrap();
    let root = tree.lines().find(|l| l.contains(":id[Str(\"confirm\")]")).unwrap();
    assert!(root.contains(".rounded[Number(8.0)]"), "the dialog background must follow the frame's corners: {root}");
}

#[gpui::test]
fn pane_header_divider_faces_the_terminal(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    for (position, reveal) in [("bottom", "always"), ("top", "always"), ("", "always"), ("bottom", "hover"), ("top", "hover")] {
        let mut values = fixture(true, props(), updates("current", "current"));
        values.insert("layout".into(), json!({
            "id": "root", "type": "column", "children": [
                {"id": "hidden", "type": "block", "hidden": true,
                 "content": {"tab": "active", "pane": {"header": {"position": "bottom"}}}},
                {"id": "stack", "type": "stack", "active": "shown", "children": [
                    {"id": "inactive", "type": "block",
                     "content": {"tab": "active", "pane": {"header": {"position": "bottom"}}}},
                    {"id": "shown", "type": "block",
                     "content": {"tab": "active", "pane": {"header": {"position": position, "reveal": reveal}}}}
                ]}
            ]
        }));
        if position.is_empty() {
            values.get_mut("layout").unwrap()["children"][1]["children"][1]["content"]["pane"]["header"].as_object_mut().unwrap().remove("position");
        }
        let tree = describe_with_values(cx, &staged, "mods/pane", values, None).unwrap();
        let head = tree.lines().find(|l| l.contains("pane-head-")).unwrap();
        let (edge, outside) = if position == "bottom" { ("t", "b") } else { ("b", "t") };
        assert!(head.contains(&format!(".border_{edge}[Number(1.0)]")), "{position}: {head}");
        assert!(!head.contains(&format!(".border_{outside}[")), "{position}: {head}");
    }
}

#[gpui::test]
fn check_materializes_retained_elements_in_a_rendered_view(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    for body in [
        "v_flex().h(400).child(v_virtual_list('rows', 0, 28, (i) => 'a', () => { throw new Error('deferred rows ran'); }))",
        "v_flex().h(400).child(v_virtual_list('rows', 1, 28, (i) => 'a', () => { throw new Error('deferred rows ran'); }))",
        "div().w(100).h(50).left(10).transition('left', 200)",
        "div().w(100).h(50).transition('width', 200)",
        "div().w(100).h(50).left(10).spring('left')",
        "div().opacity(0.5).transition('opacity', 200)",
    ] {
        std::fs::write(staged.0.join("main.js"), format!(
            "import {{ View, div }} from 'gpui-kit'; import {{ v_flex, v_virtual_list }} from 'gpui-base'; export default class Demo extends View {{ render() {{ return {body}; }} }}"
        )).unwrap();
        let runtime = ShellRuntime::new_isolated().unwrap();
        let window = cx.add_window(|_, _| Empty);
        let description = window.update(cx, |_, window, cx| runtime.check(&staged.0, window, cx)).unwrap().unwrap();
        assert!(!description.is_empty(), "{body}");
        gpui::AnyWindowHandle::from(window).update(cx, |_, window, _| window.remove_window()).unwrap();
    }
}

#[gpui::test]
fn long_space_names_use_the_sidebar_width(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let name = "quarterly infrastructure cost review";
    let mut values = fixture(true, props(), updates("current", "current"));
    let spaces = values.get_mut("spaces").unwrap().as_array_mut().unwrap();
    spaces[0]["name"] = json!(name);
    // A worktree of the first space's repo, drawn nested under it.
    spaces.insert(1, json!({"id":"s3","index":2,"name":"portal rewrite","folder":"/fixture/portal","machine":null,"branch":null,"active":false,"status":"idle","tabs":[]}));
    // The remote space is on main in a repo named after it: its tail has nothing to show.
    let git = "this.git[JSON.stringify([null, '/fixture/project'])] = { name: 'herdr', branch: 'feature/rate-limiting', ahead: 0, behind: 0, repo: JSON.stringify([null, '/fixture/project/.git']), linked: false };
        this.git[JSON.stringify([null, '/fixture/portal'])] = { name: 'herdr', branch: 'portal-rewrite', ahead: 0, behind: 0, repo: JSON.stringify([null, '/fixture/project/.git']), linked: true };
        this.git[JSON.stringify(['remote', '/remote/project'])] = { name: 'remote', branch: 'main', ahead: 0, behind: 0, repo: JSON.stringify(['remote', '/remote/project/.git']), linked: false };";
    let tree = describe_with_values(cx, &staged, "mods/spaces", values, Some(git)).unwrap();
    let lines: Vec<&str> = tree.lines().collect();
    let text = lines.iter().position(|l| l.contains(&format!("text {name:?}"))).unwrap();
    let label = lines[text - 1];
    assert!(!label.contains(".max_w"), "a wider sidebar must show more of the name: {label}");
    assert!(!label.contains(".flex_shrink[Number(0.0)]"), "the name must give way when the row is full: {label}");
    assert!(label.contains(".min_w[Number(48.0)]"), "the name shrinks, but a short one stays readable: {label}");
    let tail = lines[text + 1..].iter().find(|l| l.contains(".justify_end")).unwrap();
    assert!(tail.contains(".flex_auto") && !tail.contains(".flex_1"), "the git tail must start from its text's width, so both sides give way in proportion: {tail}");
    assert!(tail.contains(".min_w[Number(48.0)]"), "the git tail shrinks, but a short one stays readable: {tail}");
    let remote = lines.iter().position(|l| l.contains("text \"Remote\"")).unwrap();
    let empty = lines[remote + 1..].iter().find(|l| l.contains(".justify_end")).unwrap();
    assert!(empty.contains(".min_w[Number(0.0)]"), "an empty git tail must not take room from the name: {empty}");
    let icon = lines.iter().find(|l| l.contains("branch.svg")).expect("the worktree space is nested");
    assert!(icon.contains(".flex_none"), "a worktree's icon keeps its size while the name gives way: {icon}");
}

#[gpui::test]
fn rebuilt_machine_offers_connect_only_for_identity_mismatch(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    for (state, why, offered) in [
        ("unreachable", "a different core answers there (\"new-id\")", true),
        ("unreachable", "connection refused", false),
        ("unreachable", "a different core answers there", false),
        ("connected", "a different core answers there (\"new-id\")", false),
    ] {
        let setup = format!(
            "this.machines = [{{name:'cloud', state:{}, why:{}, target:'host'}}]; this.folded.add('cloud');",
            json!(state), json!(why)
        );
        let tree = describe(cx, &staged, "mods/spaces", false, props(), updates("current", "current"), Some(&setup)).unwrap();
        assert_eq!(tree.contains("machine-connect-cloud"), offered, "{state}/{why}: {tree}");
        assert_eq!(tree.contains("rebuilt ·"), offered, "{tree}");
        assert_eq!(tree.contains("This machine was rebuilt or replaced. Click to connect to the new one."), offered, "{tree}");
        assert!(!tree.contains("machine-reconnect-"), "reconnect belongs in the machine row: {tree}");
    }
}

#[gpui::test]
fn machine_logout_warning_tracks_current_remote_state(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    for state in ["false", "true", "null", "undefined"] {
        let setup = format!("this.tab = 'ssh'; this.hosts = []; this.added = [{{name:'cloud', target:'host', keeps_running_after_logout:{state}, logout_linger_user:'-alice'}}];");
        let tree = describe(cx, &staged, "mods/machine-add", false, props(), updates("current", "current"), Some(&setup)).unwrap();
        assert_eq!(tree.contains("Agents on cloud stop when you disconnect"), state == "false", "{tree}");
        assert_eq!(tree.contains("ma-logout-copy-cloud"), state == "false", "{tree}");
        if state == "false" { assert!(tree.contains("sudo loginctl enable-linger -- -alice"), "{tree}"); }
        let setup = format!("this.machines = [{{name:'cloud', target:'host', state:'connected', keeps_running_after_logout:{state}}}];");
        let tree = describe(cx, &staged, "mods/spaces", false, props(), updates("current", "current"), Some(&setup)).unwrap();
        assert_eq!(tree.contains("machine-logout-cloud"), state == "false", "{tree}");
    }
}

#[gpui::test]
fn machine_picker_keeps_long_lists_scrollable(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let tree = describe(
        cx, &staged, "mods/machine-add", false, props(), updates("current", "current"),
        Some("this.tab = 'ssh'; this.hosts = Array.from({length: 30}, (_, i) => ({alias: `host-${i}`, aliases: []}));"),
    ).unwrap();
    let scroll = tree.lines().find(|line| line.contains("ma-hosts")).unwrap();
    assert!(scroll.contains("overflow_y_scroll") && !scroll.contains("overflow_y_scrollbar"), "{tree}");
    assert!(scroll.contains(".min_h[Number(0.0)]"), "{tree}");
    assert!(tree.contains("ma-row-host-29"), "{tree}");
    assert_eq!(tree.matches(".flex_none").count(), 60, "rows must not shrink into the viewport: {tree}");
}

#[gpui::test]
fn machine_add_needing_input_keeps_the_picker_and_shows_instructions(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let calls = Rc::new(RefCell::new(Calls::default()));
    let policy = Policy::new().with_host_module(module(fixture(false, props(), updates("current", "current")), calls.clone(), false)).unwrap();
    let root = staged.wrapper("mods/machine-add", "this.typed = 'host'; this.add('host', cx);");
    let window = cx.add_window(|_, _| Empty);
    let mut session = window.update(cx, |_, window, cx| {
        DescriptionSession::load(ShellRuntime::new_isolated().unwrap(), root, policy, window, cx).unwrap()
    }).unwrap();
    cx.run_until_parked();
    window.update(cx, |_, window, cx| {
        let tree = session.describe(window, cx).unwrap();
        assert!(tree.contains("machine-add"), "{tree}");
        assert!(tree.contains("ma-message-host"), "{tree}");
        assert!(tree.contains("hc machine add host"), "{tree}");
        window.remove_window();
    }).unwrap();
    let calls = calls.borrow();
    assert!(calls.unexpected.is_empty(), "{:?}", calls.unexpected);
    assert!(!calls.effects.iter().any(|(name, _)| name == "openOverlay" || name == "closeOverlay"), "the picker stays open without a setup dialog");
}

#[gpui::test]
fn palette_lists_the_entries_mods_declare_in_their_mod_json(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let probe = staged.0.join("mods/probe");
    std::fs::create_dir_all(&probe).unwrap();
    std::fs::write(probe.join("main.js"), "export default () => null;").unwrap();
    std::fs::write(probe.join("mod.json"), r#"{"place":"none","palette":[{"title":"Probe entry","command":"mod.open","args":{"name":"probe"},"words":"zebra"}]}"#).unwrap();
    let mut values = fixture(true, props(), updates("current", "current"));
    values.insert("appHome".into(), json!(staged.0.to_string_lossy()));
    let calls = Rc::new(RefCell::new(Calls::default()));
    let home = staged.0.join("login-home");
    std::fs::create_dir(&home).unwrap();
    let policy = Policy::new()
        .with_storage_path(staged.0.join("store-palette.json"))
        .with_capabilities(capabilities_at(home, staged.0.clone(), true))
        .with_host_module(module(values, calls.clone(), false)).unwrap();
    let root = staged.wrapper("frame/palette", "this.query = 'zebra';");
    let window = cx.add_window(|_, _| Empty);
    let mut session = window.update(cx, |_, window, cx| {
        DescriptionSession::load(ShellRuntime::new_isolated().unwrap(), root, policy, window, cx).unwrap()
    }).unwrap();
    cx.run_until_parked();
    window.update(cx, |_, window, cx| {
        let tree = session.describe(window, cx).unwrap();
        assert!(tree.contains("Probe entry"), "{tree}");
        window.remove_window();
    }).unwrap();
    cx.run_until_parked();
    assert!(calls.borrow().unexpected.is_empty(), "{:?}", calls.borrow().unexpected);
}

#[gpui::test]
fn option_key_settings_are_only_shown_on_macos(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    for platform in ["linux", "windows", "macos"] {
        let mut p = props();
        p["section"] = json!("keyboard");
        let mut values = fixture(true, p, updates("current", "current"));
        values.insert("window".into(), json!({"platform":platform}));
        let tree = describe_with_values(cx, &staged, "frame/settings", values, None).unwrap();
        for value in ["auto", "on", "off", "left", "right"] {
            assert_eq!(tree.contains(&format!("st-option-{value}")), platform == "macos", "{platform}: {tree}");
        }
        assert_eq!(tree.contains("st-s-keyboard"), platform == "macos", "{platform}: {tree}");
    }
}

#[gpui::test]
fn settings_sections_and_updates(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let start = Instant::now();
    let staged = Staged::new();
    for section in ["look", "alerts", "privacy", "updates", "phone"] {
        let mut p = props();
        p["section"] = json!(section);
        describe(cx, &staged, "frame/settings", true, p, updates("current", "current"), None).unwrap();
    }
    // HERDR 한국어 판: 언어 고르기는 앱의 언어 표(defaults/i18n 의 파일)마다 하나씩, 그 언어로 쓴 이름을 보입니다.
    let mut p = props();
    p["section"] = json!("look");
    let tree = describe(cx, &staged, "frame/settings", true, p, updates("current", "current"), None).unwrap();
    assert!(tree.contains("st-lang") && tree.contains("English") && tree.contains("한국어"), "{tree}");
    // HERDR 한국어 판: 폰 화면은 짝 맺은 폰을 보이고, 코드를 누르면 QR 과 주소를 그립니다.
    let mut p = props();
    p["section"] = json!("phone");
    let tree = describe(cx, &staged, "frame/settings", true, p, updates("current", "current"),
        Some("this.selectSection(\"phone\", cx); this.showPhoneCode(\"192.168.0.5\", cx);")).unwrap();
    assert!(tree.contains("st-phone-forget-0") && tree.contains("st-phone-code") && tree.contains("http://192.168.0.5:6790/"), "{tree}");
    assert!(!tree.contains("#p=x"), "the one-time part of the link stays out of the page: {tree}");
    // HERDR 한국어 판: https 는 늘 켜져 있어 스위치가 없고, 인증서 지문과 알림을 켠 기기를 보입니다.
    assert!(!tree.contains("st-phone-https") && tree.contains("SHA-256: AB:CD") && tree.contains("Notifications on"), "{tree}");
    // 다른 컴퓨터용 링크 복사 단추입니다(링크 글 자체는 화면에 그리지 않음).
    assert!(tree.contains("st-phone-copy") && tree.contains("Copy link"), "{tree}");
    // 퍼블릭 접근을 켜면 주소 · 끄는 시각 · 연장이 나오고, 켜기 전에는 시간 고르기만 있습니다.
    assert!(tree.contains("st-phone-public-for") && tree.contains("Until turned off") && !tree.contains("st-phone-public-extend"), "{tree}");
    let mut p = props();
    p["section"] = json!("phone");
    let tree = describe(cx, &staged, "frame/settings", true, p, updates("current", "current"),
        Some("this.selectSection(\"phone\", cx); this.changePublic({ on: true }, cx);")).unwrap();
    assert!(tree.contains("st-phone-public-extend") && tree.contains("calm-sample-name.trycloudflare.com") && tree.contains("Turns off at"), "{tree}");
    for app in ["source", "current", "ready"] {
        for core in ["current", "ready", "error", "managed", "updating"] {
            let mut p = props();
            p["section"] = json!("updates");
            let tree = describe(cx, &staged, "frame/settings", true, p, updates(app, core), None)
                .unwrap_or_else(|e| panic!("updates/{app}/{core}: {e:#}"));
            assert_eq!(tree.matches("st-check-updates").count(), usize::from(app != "source"), "{tree}");
        }
    }
    // HERDR 한국어 판: 내려받은 릴리스 판은 빌드한 컴퓨터의 소스 폴더 대신 릴리스 페이지 단추를, 소스 판은 새 커밋 확인을 보입니다.
    for (source, has, lacks) in [
        (json!({"releases": "https://example.com/me/herdr-app/releases"}), "st-releases", "Built from source"),
        // HERDR 한국어 판: GitHub 릴리스 판이 새 판을 찾았으면(source.latest) 그 판과 새 릴리스 열기를 보입니다.
        (json!({"releases": "https://github.com/me/herdr-app/releases", "latest": {"version": "0.1.21-ko.0.1.10", "url": "https://github.com/me/herdr-app/releases/tag/v0.1.21-ko.0.1.10"}}), "New version 0.1.21-ko.0.1.10 is out.", "st-releases"),
        (json!({"releases": "https://github.com/me/herdr-app/releases", "latest": null}), "checks GitHub for a new release", "st-release-new"),
        (json!({"dir": "/src/herdr-app", "commit": null}), "st-source-check", "st-releases"),
    ] {
        let mut p = props();
        p["section"] = json!("updates");
        let mut u = updates("source", "current");
        u["source"] = source;
        let tree = describe(cx, &staged, "frame/settings", true, p, u, None).unwrap();
        assert!(tree.contains(has) && !tree.contains(lacks), "{tree}");
    }
    for (checking, checked, asked) in [
        (false, None, false), (false, None, true),
        (true, None, false), (true, None, true),
        (true, Some(1700000000u64), false), (true, Some(1700000000), true),
        (false, Some(1700000000), false), (false, Some(1700000000), true),
    ] {
        let mut p = props();
        p["section"] = json!("updates");
        let mut u = updates("current", "current");
        u["checked"] = json!(checked);
        u["checking"] = json!(checking);
        u["check_failed"] = json!(!checking && checked.is_none());
        let setup = asked.then_some("this.asked = Date.now();");
        let tree = describe(cx, &staged, "frame/settings", true, p, u, setup).unwrap();
        let succeeded = !checking && checked.is_some();
        assert_eq!(tree.contains("Up to date"), succeeded, "success requires a completed, successful check: {tree}");
        assert_eq!(tree.contains("st-check-updates"), !checking, "checks must be available whenever idle: {tree}");
        assert!(tree.contains(if checking { "Checking" } else if succeeded { "Up to date" } else { "Check your connection" }), "check status missing: {tree}");
    }
    for (mode, app, disabled, expected) in [
        ("off", "current", false, "Automatic checks are off."),
        ("notify", "available", false, "0.1.1 is available."),
        ("notify", "downloading", false, "Downloading 0.1.1…"),
        ("notify", "failed", false, "Try again"),
        ("notify", "ready", false, "Restart to update"),
        ("off", "source", true, "Updates are turned off by HERDR_APP_NO_UPDATE."),
    ] {
        let mut p = props();
        p["section"] = json!("updates");
        let mut u = updates(app, "current");
        u["mode"] = json!(mode);
        u["checked"] = Value::Null;
        u["off_because"] = json!(disabled.then_some("HERDR_APP_NO_UPDATE"));
        let tree = describe(cx, &staged, "frame/settings", true, p, u, None).unwrap();
        assert!(tree.contains(expected), "updates/{mode}/{app}: {tree}");
        assert_eq!(tree.contains("st-check-updates"), !disabled, "{tree}");
        assert!(!tree.contains("Check your connection"), "no metadata check failed: {tree}");
    }
    eprintln!("settings cases: {:?}", start.elapsed());
}

#[gpui::test]
fn settings_can_check_again_when_both_updates_are_available(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let mut update = updates("available", "ready");
    update["mode"] = json!("off");
    let tree = describe(cx, &staged, "frame/settings", true, json!({"section":"updates"}), update, None).unwrap();
    for label in ["Download", "Update herdr-core", "Check now"] {
        assert!(tree.contains(label), "{label}: {tree}");
    }
    assert_eq!(tree.matches("st-check-updates").count(), 1, "{tree}");
}

#[gpui::test]
fn settings_keeps_restart_available_while_a_newer_update_is_offered(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    for (app, status, download) in [
        ("available", "0.1.2 is available.", Some("Download")),
        ("failed", "Download failed. offline", Some("Try again")),
        ("downloading", "Downloading 0.1.2…", None),
    ] {
        let mut u = updates(app, "current");
        u["mode"] = json!("notify");
        u["app"]["ready"] = json!("0.1.1");
        u["app"]["available"] = json!("0.1.2");
        let tree = describe(cx, &staged, "frame/settings", true, json!({"section":"updates"}), u, None).unwrap();
        assert!(tree.contains(status), "{app}: {tree}");
        assert!(tree.contains("0.1.1 is ready. Restart to install it."), "{app}: {tree}");
        assert!(tree.contains("Restart to update"), "{app}: {tree}");
        assert_eq!(tree.contains("st-app-download"), download.is_some(), "{app}: {tree}");
        if let Some(label) = download {
            assert!(tree.contains(label), "{app}: {tree}");
        }
    }
}

#[gpui::test]
fn update_dots_stay_quiet_during_an_automatic_download(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    for (mode, app, ready, dot) in [
        ("auto", "downloading", false, false),
        ("notify", "downloading", false, true),
        ("auto", "downloading", true, true),
        ("auto", "ready", false, true),
        ("auto", "failed", false, true),
    ] {
        let mut u = updates(app, "current");
        u["mode"] = json!(mode);
        if ready {
            u["app"]["ready"] = json!("0.1.1");
            u["app"]["available"] = json!("0.1.2");
        }
        for (entry, props, marker) in [
            ("frame/settings", json!({"section":"updates"}), ".w[Number(7.0)] .h[Number(7.0)]"),
            ("mods/sheet-side", json!({"part":"foot"}), ".size[Number(5.0)] .rounded_full"),
            ("mods/workspace-chrome", json!({"footer":true}), ".size[Number(6.0)] .rounded_full"),
        ] {
            let tree = describe(cx, &staged, entry, true, props, u.clone(), None).unwrap();
            assert_eq!(tree.contains(marker), dot, "{entry}/{mode}/{app}/{ready}: {tree}");
            if entry == "frame/settings" && app == "downloading" {
                let version = u["app"]["available"].as_str().unwrap();
                assert!(tree.contains(&format!("Downloading {version}…")), "{tree}");
            }
        }
    }
}

#[gpui::test]
fn animated_images_advance_with_explicit_and_implicit_ids(cx: &mut TestAppContext) {
    use gpui::{Styled as _, http_client::{AsyncBody, FakeHttpClient, Response}};
    use image::{Delay, Frame, Rgba, RgbaImage, codecs::gif::GifEncoder};
    use std::{sync::Arc, time::Duration};

    cx.update(herdr_shell::init);
    let mut bytes = Vec::new();
    {
        let mut encoder = GifEncoder::new(&mut bytes);
        for color in [[255, 0, 0, 255], [0, 255, 0, 255]] {
            encoder.encode_frame(Frame::from_parts(RgbaImage::from_pixel(2, 2, Rgba(color)), 0, 0, Delay::from_numer_denom_ms(20, 1))).unwrap();
        }
    }
    let (ready, waiting) = async_channel::unbounded::<()>();
    let client = FakeHttpClient::create(move |_| {
        let bytes = bytes.clone();
        let waiting = waiting.clone();
        async move {
            waiting.recv().await.unwrap();
            Ok(Response::builder().status(200).body(AsyncBody::from(bytes)).unwrap())
        }
    });
    cx.update(|cx| cx.set_http_client(client));
    let staged = Staged::new();
    for explicit in [false, true] {
        let runtime = ShellRuntime::new_isolated().unwrap();
        let url = format!("https://images.example/animation-{explicit}.gif");
        let source = format!("import {{ View, image }} from 'gpui-kit'; export default class Demo extends View {{ render() {{ return image('{url}'){}.size(20); }} }}", if explicit { ".id('clip')" } else { "" });
        std::fs::write(staged.0.join("main.js"), source).unwrap();
        let context = cx.add_empty_window();
        let view = context.update(|window, cx| {
            let root = runtime.try_load(&staged.0, window, cx).unwrap();
            root.read(cx).content().clone()
        });
        struct AnimationRoot(gpui::AnyView);
        impl gpui::Render for AnimationRoot {
            fn render(&mut self, _: &mut gpui::Window, _: &mut gpui::Context<Self>) -> impl gpui::IntoElement {
                self.0.clone().cached(gpui::StyleRefinement::default().size_full())
            }
        }
        // Load while inactive, then tick frames explicitly so the executor can park.
        context.deactivate_window();
        let root = context.update(|window, cx| window.replace_root(cx, |_, _| AnimationRoot(view.clone())));
        context.run_until_parked();
        // A cached subtree must keep its pending load across an unrelated parent draw.
        context.update(|_, cx| root.update(cx, |_, cx| cx.notify()));
        context.run_until_parked();
        ready.try_send(()).unwrap();
        context.run_until_parked();
        let resource = gpui::Resource::Uri(url.into());
        let still: Arc<gpui::RenderImage> = context.update(|_, cx| cx.fetch_asset::<gpui::ImgResourceLoader>(&resource).unwrap().unwrap());
        assert_eq!(still.frame_count(), 1);
        let data = context.update(|window, _| window.displayed_images().into_iter().find(|image| image.frame_count() == 2)).unwrap();
        assert_eq!(data.as_bytes(0).unwrap().as_ptr(), still.as_bytes(0).unwrap().as_ptr());
        context.update(|window, cx| {
            window.replace_root(cx, |_, _| Empty);
            window.activate_window();
        });
        context.run_until_parked();
        context.update(|window, cx| { window.replace_root(cx, |_, _| AnimationRoot(view.clone())); });
        let draw = |context: &mut gpui::VisualTestContext| {
            context.update(|window, cx| {
                window.simulate_next_frame(cx);
                window.draw(cx).clear(cx);
            });
        };
        draw(context);
        assert!(context.update(|window, _| window.is_window_active()));
        assert_eq!(data.frame_count(), 2);
        assert!(context.update(|window, _| window.has_image_frame_atlas_entry(&data, 0)));
        assert!(!context.update(|window, _| window.has_image_frame_atlas_entry(&data, 1)));
        // GPUI's image clock is wall time, not the test executor's clock.
        std::thread::sleep(Duration::from_millis(25));
        draw(context);
        assert!(context.update(|window, _| window.has_image_frame_atlas_entry(&data, 1)), "the next animation frame must paint (explicit id: {explicit})");
        assert!(context.update(|window, _| window.has_image_frame_atlas_entry(&data, 0)));
        std::thread::sleep(Duration::from_millis(25));
        draw(context);
        assert!(context.update(|window, _| window.has_image_frame_atlas_entry(&data, 0)));
        assert!(context.update(|window, _| window.has_image_frame_atlas_entry(&data, 1)));
        context.update(|window, cx| { window.replace_root(cx, |_, _| Empty); });
        context.deactivate_window();
    }
}

#[gpui::test]
fn settings_keep_notes_in_the_whats_new_window(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let notes = json!([
        {"version":"1.8.0","date":"2026-10-26","items":[{"headline":"Newest headline","detail":"Newest details","fixed":false,"media":[]},{"headline":"","detail":"Newest fix","fixed":true,"media":[]}],"spotlight":true},
        {"version":"1.7.0","date":"2026-10-25","items":[{"headline":"Older headline","detail":"Older details","fixed":false,"media":[]},{"headline":"Another older headline","detail":"Hidden detail","fixed":false,"media":[]}],"spotlight":true}
    ]);
    let mut update = updates("ready", "current");
    update["notes"] = notes.clone();
    let mut p = props();
    p["section"] = json!("updates");
    let tree = describe(cx, &staged, "frame/settings", true, p, update.clone(), None).unwrap();
    assert!(tree.contains("st-whats-new") && tree.contains("st-app-update") && tree.contains("st-check-updates"));
    assert!(!tree.contains("Newest details") && !tree.contains("Older headline"));
    let mut p = props();
    p["notes"] = notes;
    let tree = describe(cx, &staged, "frame/whatsnew", true, p, update, None).unwrap();
    assert!(tree.contains("Newest details") && tree.contains("Older details"));
    assert!(tree.contains("Also fixed") && tree.contains("Newest fix"));
    assert!(tree.contains("Oct 26") && !tree.contains("2026-10-26"));
}

#[gpui::test]
fn local_state_and_overlay_initial_descriptions(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let start = Instant::now();
    let staged = Staged::new();
    for page in 1..=4 {
        let tree = describe(
            cx,
            &staged,
            "frame/welcome",
            true,
            props(),
            updates("current", "current"),
            Some(&format!("this.page = {page};")),
        )
        .unwrap();
        let expected = ["Herdr runs your terminals in the background", "Add your other machines", "Choose your panels", "Make it yours"][page - 1];
        assert!(tree.contains(expected), "welcome page {page}: {tree}");
    }
    for setup in ["", "this.sent = true;", "this.error = 'Fixture error';"] {
        let tree = describe(
            cx,
            &staged,
            "frame/feedback",
            true,
            props(),
            updates("current", "current"),
            Some(setup),
        )
        .unwrap();
        assert!(tree.contains("feedback"), "{tree}");
        if setup.is_empty() {
            assert!(
                tree.contains("Input #") && tree.contains("Textarea #") && tree.contains("A prefilled message"),
                "{tree}"
            );
        } else {
            assert!(
                tree.contains(if setup.contains("sent") { "Sent. Thanks" } else { "Fixture error" }),
                "{tree}"
            );
        }
    }
    for query in ["settings", "no-such-command"] {
        let tree = describe(
            cx,
            &staged,
            "frame/palette",
            true,
            props(),
            updates("current", "current"),
            Some(&format!("this.query = {query:?};")),
        )
        .unwrap();
        // The query sits in a native text field; what the list shows tells it apart.
        let expected = if query == "settings" { "Settings" } else { "Nothing matches" };
        assert!(tree.contains(expected), "palette query {query}: {tree}");
    }
    // Reviewed overlay contract table, not extracted from arbitrary JS call sites.
    let scenarios = [
        ("mods/menu", json!({"tab":"pane","target":{"pane":"p1","terminal":"t1"}})),
        ("mods/menu", json!({"tab":"tab","target":{"id":"tab1","space":"s1"}})),
        ("mods/menu", json!({"tab":"space","target":{"id":"s1"}})),
        ("mods/prompt", json!({"machines":true})),
        (
            "mods/confirm",
            json!({"title":"Close space?","command":{"name":"space.close","args":{"id":"s1"}}}),
        ),
        (
            "mods/toast",
            json!({"title":"Done","body":"Build complete","level":"success","action":{"name":"app.help"}}),
        ),
        ("mods/peek", json!({"terminal":"t1"})),
        ("mods/peek", json!({"terminal":"missing"})),
        ("mods/worktree", json!({"space":"s1","action":"new"})),
        ("mods/worktree", json!({"space":"s1","action":"remove"})),
    ];
    let entries = staged.entries();
    for (entry, patch) in scenarios {
        assert!(entries.iter().any(|e| e == entry), "orphan scenario: {entry}");
        let mut p = props();
        p.as_object_mut().unwrap().extend(patch.as_object().unwrap().clone());
        let tree = describe(cx, &staged, entry, true, p, updates("current", "current"), None).unwrap();
        if patch["tab"] == "pane" {
            let at = |label: &str| tree.find(label).unwrap_or_else(|| panic!("{label} missing: {tree}"));
            assert!(at("Rename") < at("Split right"), "Rename leads the pane menu: {tree}");
        }
    }
    eprintln!("18 local-state/overlay cases, each twice: {:?}", start.elapsed());
}

#[gpui::test]
fn duplicate_element_negative_control(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let dir = staged.0.join("negative");
    std::fs::create_dir(&dir).unwrap();
    std::fs::write(dir.join("main.js"), "import { View, div } from 'gpui-kit'; export default class Bad extends View { render() { const child = div().child('reused'); return div().child(div().child(child)).child(div().child(child)); } }").unwrap();
    let error = describe(cx, &staged, "negative", false, props(), updates("current", "current"), None).unwrap_err();
    assert!(format!("{error:#}").contains("already added to a parent"), "{error:#}");
}

#[gpui::test]
fn shipped_layouts_and_keys(cx: &mut gpui::TestAppContext) {
    let staged = Staged::new();
    let mods: BTreeSet<_> = staged
        .entries()
        .into_iter()
        .filter_map(|p| p.strip_prefix("mods/").map(str::to_owned))
        .collect();
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("defaults/layouts");
    let mut layouts = BTreeSet::new();
    fn references(v: &Value, mods: &BTreeSet<String>) {
        match v {
            Value::Object(o) => {
                if let Some(Value::String(name)) = o.get("mod") {
                    assert!(mods.contains(name), "unknown layout mod {name}");
                }
                for v in o.values() {
                    references(v, mods);
                }
            }
            Value::Array(a) => {
                for v in a {
                    references(v, mods);
                }
            }
            _ => {}
        }
    }
    for entry in std::fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        let text = std::fs::read_to_string(&path).unwrap();
        serde_json::from_str::<Node>(&text).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        references(&serde_json::from_str::<Value>(&text).unwrap(), &mods);
        layouts.insert(path.file_stem().unwrap().to_str().unwrap().to_owned());
    }
    assert_eq!(layouts, crate::window::shipped_layouts().into_iter().map(str::to_owned).collect());
    // HERDR 한국어 판: 최근 탭 목록(tab-switcher)이 Ctrl+Tab 을 받는 next · prev 입니다.
    let mod_commands = ["ribbon.next", "tab-switcher.next", "tab-switcher.prev"];
    for text in [
        include_str!("../../defaults/keys.json"),
        include_str!("../../defaults/keys.macos.json"),
    ] {
        cx.read(|cx| crate::keys::parse(text, cx)).unwrap();
        let sections: BTreeMap<String, BTreeMap<String, String>> = serde_json::from_str(text).unwrap();
        for bindings in sections.values() {
            for action in bindings.values() {
                let name = action.split(':').next().unwrap();
                if let Some(command) = crate::commands::find(name) {
                    let args = match action.split_once(':') {
                        Some((_, value)) => {
                            assert!(!command.args.is_empty(), "unexpected shipped key argument {action}");
                            crate::commands::shorthand(command, value)
                        }
                        None => Value::Null,
                    };
                    crate::commands::validate_args(command, &args).unwrap();
                    assert!(crate::commands::missing(command, &args).is_none(), "missing shipped key argument {action}");
                }
                assert!(
                    action == "terminal"
                        || action.starts_with("send:")
                        || crate::commands::COMMANDS.iter().any(|c| c.name == name)
                        // HERDR 한국어 판: 기본 편집기(file-editor)의 키입니다. 명령 이름은 그 모드가 받습니다.
                        || ((mod_commands.contains(&name) || name.starts_with("file-editor.")) && mods.contains(name.split('.').next().unwrap())),
                    "unknown shipped key action {action}"
                );
            }
        }
    }
}

#[gpui::test]
fn picker_scrolls_the_selection_into_view(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let mut values = fixture(true, props(), updates("current", "current"));
    let tabs: Vec<Value> = (1..=12)
        .map(|i| json!({"id":format!("tab{i}"),"index":i,"name":format!("Task {i}"),"active":i==1,"status":"done","panes":1,"zoomed":false,"settled":false,"settled_at":null,"changed_at":null,"working_since":null}))
        .collect();
    values.insert("spaces".into(), json!([
        {"id":"s1","index":1,"name":"Local","folder":"/fixture/project","machine":null,"branch":"main","active":true,"status":"working","tabs":tabs}
    ]));
    // Selecting the last row (with the arrows) must scroll it into the visible 320px.
    let tree = describe_with_values(cx, &staged, "mods/picker", values, Some("this.at = 999; cx.notify();")).unwrap();
    let top = tree.lines()
        .find(|l| l.contains("pk-space-here"))
        .unwrap_or_else(|| panic!("selected row missing: {tree}"));
    let px: f64 = top.split(".top[Number(").nth(1).unwrap_or_else(|| panic!("selected row must be placed inside the scrolled list: {tree}")).split(")").next().unwrap().parse().unwrap();
    assert!(px <= 320.0 - 32.0, "selected row at {px}px is below the visible list: {tree}");
}

#[gpui::test]
fn status_bar_shows_the_real_palette_key(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let mut bound = fixture(true, props(), updates("current", "current"));
    bound.insert("keys".into(), json!([{"section":"global","keys":"ctrl-p","action":"app.palette"}]));
    let tree = describe_with_values(cx, &staged, "mods/workspace-status", bound, None).unwrap();
    assert!(tree.contains("Ctrl P  commands"), "hint must show the real binding: {tree}");
    assert!(!tree.contains("⇧ P"), "stale hardcoded hint: {tree}");

    let mut unbound = fixture(true, props(), updates("current", "current"));
    unbound.insert("keys".into(), json!([{"section":"global","keys":"ctrl-k","action":"app.help"}]));
    let tree = describe_with_values(cx, &staged, "mods/workspace-status", unbound, None).unwrap();
    assert!(tree.contains("text \"commands\""), "unbound hint still offers commands without inventing a key: {tree}");
}

#[gpui::test]
fn settings_machines_shows_wsl_distros_on_windows(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let mut p = props();
    p["section"] = json!("machines");
    let mut values = fixture(true, p, updates("current", "current"));
    values.insert("unavailableLayoutOptions".into(), json!({}));
    values.get_mut("window").unwrap()["platform"] = json!("windows");
    let calls = Rc::new(RefCell::new(Calls::default()));
    let policy = Policy::new().with_host_module(module(values, calls.clone(), false)).unwrap();
    let root = staged.wrapper(
        "frame/settings",
        "this.picking = 'wsl'; cx.spawn(async (cx) => { await this.loadMachines(); this.selectWsl('Debian', cx); });",
    );
    let window = cx.add_window(|_, _| Empty);
    let mut session = window
        .update(cx, |_, window, cx| {
            DescriptionSession::load(ShellRuntime::new_isolated().unwrap(), root, policy, window, cx).unwrap()
        })
        .unwrap();
    cx.run_until_parked();
    let tree = window
        .update(cx, |_, window, cx| {
            let tree = session.describe(window, cx).unwrap();
            window.remove_window();
            tree
        })
        .unwrap();
    assert!(calls.borrow().unexpected.is_empty(), "{:?}", calls.borrow().unexpected);
    assert!(tree.contains("st-wsl-button"), "WSL dropdown button must render on This computer: {tree}");
    // The hint only appears once settings.json accepted the choice (save sets person.wsl).
    assert!(tree.contains("Restart to switch to Debian"), "the chosen distro must be saved and offered a restart: {tree}");

    assert!(tree.contains("st-wsl-restart"), "the pending choice must offer Restart: {tree}");

    // Opening the dropdown lists Windows, Ubuntu, and Debian (excluding docker-desktop).
    let mut p3 = props();
    p3["section"] = json!("machines");
    let mut values3 = fixture(true, p3, updates("current", "current"));
    values3.insert("unavailableLayoutOptions".into(), json!({}));
    values3.get_mut("window").unwrap()["platform"] = json!("windows");
    let calls3 = Rc::new(RefCell::new(Calls::default()));
    let policy3 = Policy::new().with_host_module(module(values3, calls3.clone(), false)).unwrap();
    let root3 = staged.wrapper("frame/settings", "this.picking = 'wsl';");
    let window3 = cx.add_window(|_, _| Empty);
    let mut session3 = window3
        .update(cx, |_, window, cx| {
            DescriptionSession::load(ShellRuntime::new_isolated().unwrap(), root3, policy3, window, cx).unwrap()
        })
        .unwrap();
    cx.run_until_parked();
    let tree3 = window3
        .update(cx, |_, window, cx| {
            let tree = session3.describe(window, cx).unwrap();
            window.remove_window();
            tree
        })
        .unwrap();
    assert!(calls3.borrow().unexpected.is_empty(), "{:?}", calls3.borrow().unexpected);
    assert!(
        tree3.contains("Popup \"st-wsl-popover\"") && tree3.contains("@trigger") && tree3.contains("@content"),
        "dropdown must open in an anchored Popup attached to its trigger button: {tree3}"
    );
    assert!(tree3.contains("st-wsl-list"), "dropdown list must render when picking='wsl': {tree3}");
    let list_line = tree3.lines().find(|l| l.contains("st-wsl-list")).unwrap();
    assert!(!list_line.contains(".w_full"), "dropdown popover must not stretch w_full: {list_line}");
    assert!(tree3.contains("st-wsl-windows"), "Windows option must render: {tree3}");
    assert!(tree3.contains("st-wsl-Ubuntu") && tree3.contains("Ubuntu (WSL)"), "Ubuntu (WSL) option must render: {tree3}");
    assert!(tree3.contains("st-wsl-Debian") && tree3.contains("Debian (WSL)"), "Debian (WSL) option must render: {tree3}");
    assert!(!tree3.contains("docker-desktop"), "docker-desktop must be filtered out: {tree3}");

    // A saved but not yet applied choice keeps the picker and the active connection visible.
    let mut p4 = props();
    p4["section"] = json!("machines");
    let mut values4 = fixture(true, p4, updates("current", "current"));
    values4.get_mut("window").unwrap()["platform"] = json!("windows");
    let tree4 = describe_with_values(
        cx,
        &staged,
        "frame/settings",
        values4,
        Some("this.wslDistros = ['Ubuntu']; this.person.wsl = 'Ubuntu';"),
    )
    .unwrap();
    assert!(tree4.contains("Restart to switch to Ubuntu"), "pending distro must be explicit: {tree4}");
    assert!(tree4.contains("st-wsl-button") && tree4.contains("Ubuntu (WSL)"), "selector must show the saved choice: {tree4}");
    assert!(tree4.contains("Connected · hc"), "active connection must remain visible: {tree4}");
    let mut local_lines = tree4.lines().skip_while(|line| !line.contains("st-local-machine"));
    let local_row = local_lines.next().expect("This computer row");
    let indent = local_row.len() - local_row.trim_start().len();
    let local = local_lines.take_while(|line| line.len() - line.trim_start().len() > indent).collect::<Vec<_>>().join("\n");
    assert!(local.contains(".w[Number(7.0)] .h[Number(7.0)]"), "This computer's status dot must remain visible: {local}");
}

#[gpui::test]
fn settings_wsl_list_error_keeps_selected_or_active_picker(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    for active in [false, true] {
        let mut p = props();
        p["section"] = json!("machines");
        let mut values = fixture(true, p, updates("current", "current"));
        values.get_mut("window").unwrap()["platform"] = json!("windows");
        values.get_mut("settings").unwrap()["wsl"] = if active { json!("Ubuntu") } else { Value::Null };
        let setup = format!("this.wslDistros = []; this.person.wsl = {}; this.wslListError = \"Couldn't list WSL distros: unavailable\";", if active { "null" } else { "'Ubuntu'" });
        let tree = describe_with_values(cx, &staged, "frame/settings", values, Some(&setup)).unwrap();
        assert!(tree.contains("Couldn't list WSL distros: unavailable"), "list failure must be visible: {tree}");
        assert!(tree.contains("st-wsl-button"), "selected or active WSL must keep the picker: {tree}");
    }
}

#[gpui::test]
fn settings_wsl_distinguishes_active_and_pending_distros(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let mut p = props();
    p["section"] = json!("machines");
    let mut values = fixture(true, p, updates("current", "current"));
    values.get_mut("window").unwrap()["platform"] = json!("windows");
    values.get_mut("settings").unwrap()["wsl"] = json!("Ubuntu");
    values.get_mut("updates").unwrap()["core"]["version"] = Value::Null;
    let tree = describe_with_values(
        cx,
        &staged,
        "frame/settings",
        values,
        Some("this.wslDistros = ['Ubuntu', 'Debian']; this.person.wsl = 'Debian';"),
    ).unwrap();
    assert!(tree.contains("WSL (Ubuntu)"), "active distro remains Ubuntu until restart: {tree}");
    assert!(tree.contains("Restart to switch to Debian"), "pending distro must be explicit even before core version arrives: {tree}");
    assert!(tree.contains("st-wsl-restart"), "restart must not depend on the core version check: {tree}");
}

#[gpui::test]
fn status_bar_counts_agents_in_the_singular_and_the_plural(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let agent = |n: u32| json!({"address":format!("t{n}"),"pane":format!("p{n}"),"space":"s1","space_name":"Local","tab":"tab1","tab_index":1,"tab_name":"Build","status":"blocked","app":"pi","program":null,"title":"Build","seq":n,"focused":n==1});

    let mut one = fixture(true, props(), updates("current", "current"));
    one.insert("agents".into(), json!([agent(1)]));
    let tree = describe_with_values(cx, &staged, "mods/workspace-status", one, None).unwrap();
    assert!(tree.contains("1 agent") && !tree.contains("1 agents"), "one agent is singular: {tree}");
    assert!(tree.contains("1 needs you"), "one blocked agent needs you: {tree}");

    let mut two = fixture(true, props(), updates("current", "current"));
    two.insert("agents".into(), json!([agent(1), agent(2)]));
    let tree = describe_with_values(cx, &staged, "mods/workspace-status", two, None).unwrap();
    assert!(tree.contains("2 agents"), "two agents are plural: {tree}");
    assert!(tree.contains("2 need you") && !tree.contains("2 needs you"), "two blocked agents need you: {tree}");
}

/// HERDR 한국어 판: 접힌 도구 칸은 출력을 읽지 않습니다. 긴 대화에서 그릴 때마다 모든 출력을 훑으면 그리기 제한 시간(50ms)을 넘겨 "interrupted" 가 뜹니다.
#[gpui::test]
fn closed_tool_cards_leave_their_output_alone(cx: &mut TestAppContext) {
    cx.update(herdr_shell::init);
    let staged = Staged::new();
    let card = |open: bool| {
        format!(
            r#"this.started = true; this.entries = [{{ kind: "tool", key: 1, name: "Bash", verb: "Run", target: "build", detail: "", status: "done", open: {open},
              output: {{ toString() {{ throw new Error("read the output"); }} }} }}];"#
        )
    };
    let closed = describe(cx, &staged, "mods/chat", true, props(), updates("current", "current"), Some(&card(false))).unwrap();
    assert!(closed.contains("build"), "{closed}");
    let open = describe(cx, &staged, "mods/chat", true, props(), updates("current", "current"), Some(&card(true)));
    assert!(format!("{:#}", open.unwrap_err()).contains("read the output"));
}

//! HERDR 한국어 판: 편집기 파일에 붙일 언어 서버를 정합니다.
//!
//! 기능: 파일 확장자 · 이름 · 위치로 언어를 고르고, 그 언어의 서버 명령을 돌려줍니다.
//! 서버를 띄우고 주고받는 일은 `crates/herdr-shell/src/lsp.rs` 가 합니다.
//! 서버가 설치되어 있지 않으면 편집기는 언어 서버 없이 그대로 열립니다(설치는 docs/lsp-ko.md).
//!
//! settings.json 의 `lsp` 로 언어마다 바꿉니다.
//! - 기본 언어의 `command` · `settings` · `init` 을 바꾸거나, `null` 로 끕니다.
//! - 새 언어는 `extensions`(또는 파일 이름 `names`)와 `command` 를 같이 적습니다(`language_id` 는 안 적으면 키 이름).
//! - 편집기를 열 때마다 다시 읽습니다. 이미 떠 있는 서버는 명령이 바뀔 때만 새로 띄웁니다.

use std::path::{Path, PathBuf};

use herdr_shell::ServerCommand;
use serde_json::Value;

/// 기본 언어 하나.
struct Language {
    /// settings.json 의 `lsp` 아래 키.
    key: &'static str,
    extensions: &'static [&'static str],
    /// 확장자 대신 파일 이름(소문자)으로 고릅니다. `*` 하나가 앞이나 뒤를 대신합니다(`dockerfile.*`).
    names: &'static [&'static str],
    /// Helm 차트의 templates 폴더 안 파일만 고릅니다(`{{ }}` 틀 때문에 yaml 서버로는 오류가 납니다).
    chart: bool,
    command: &'static [&'static str],
    /// 서버 설정(JSON). 서버가 `workspace/configuration` 으로 묻거나, 시작할 때 받습니다.
    settings: Option<&'static str>,
}

const fn language(key: &'static str, extensions: &'static [&'static str], command: &'static [&'static str]) -> Language {
    Language { key, extensions, names: &[], chart: false, command, settings: None }
}

/// yaml-language-server 설정.
/// - schemaStore: compose · GitHub Actions 처럼 이름이 정해진 파일은 schemastore.org 목록에서 스키마를 받습니다.
/// - schemas: GitLab CI 는 include 로 쓰는 `*.gitlab-ci.yml` 까지 GitLab 의 스키마로 봅니다.
/// - customTags: GitLab CI 의 `!reference [잡, 키]` 를 오류로 보지 않습니다.
const YAML_SETTINGS: &str = r#"{"yaml":{
  "validate": true, "hover": true, "completion": true,
  "schemaStore": {"enable": true, "url": "https://www.schemastore.org/api/json/catalog.json"},
  "schemas": {"https://gitlab.com/gitlab-org/gitlab/-/raw/master/app/assets/javascripts/editor/schema/ci.json":
    [".gitlab-ci.yml", "*.gitlab-ci.yml", "**/.gitlab-ci.yml", "**/*.gitlab-ci.yml", ".gitlab/ci/**/*.yml"]},
  "customTags": ["!reference sequence"]
}}"#;

/// 위에서부터 먼저 맞는 것을 씁니다. 이름 · 위치로 고르는 것을 확장자로 고르는 것보다 앞에 둡니다.
const BUILT_IN: &[Language] = &[
    // Helm 차트 템플릿. helm-ls 가 안에서 yaml-language-server 를 씁니다.
    Language { chart: true, ..language("helm", &["yaml", "yml", "tpl"], &["helm_ls", "serve"]) },
    // rcjsuen 의 dockerfile-language-server. 자동 완성 · 호버 · 오류 · 정의가 되고 바깥으로 보내는 것이 없습니다.
    Language {
        names: &["dockerfile", "dockerfile.*", "*.dockerfile", "containerfile", "containerfile.*"],
        ..language("dockerfile", &[], &["docker-langserver", "--stdio"])
    },
    // basedpyright: Pylance 와 같은 검사기(pyright)의 공개판. "standard" 는 Pylance 의 기본 검사 수준입니다.
    Language {
        settings: Some(r#"{"basedpyright":{"analysis":{"typeCheckingMode":"standard"}}}"#),
        ..language("python", &["py", "pyi"], &["basedpyright-langserver", "--stdio"])
    },
    // Eclipse JDT 언어 서버. 프로젝트마다 작업 폴더(-data)를 resolve_with 가 붙입니다.
    language("java", &["java"], &["jdtls"]),
    language("terraform", &["tf", "tfvars"], &["terraform-ls", "serve"]),
    Language { settings: Some(YAML_SETTINGS), ..language("yaml", &["yaml", "yml"], &["yaml-language-server", "--stdio"]) },
    // TypeScript 7 의 tsc 에 든 언어 서버. JavaScript 도 봅니다.
    language("typescript", &["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"], &["tsc", "--lsp", "--stdio"]),
    // 오류 검사는 shellcheck 가 있어야 나옵니다.
    language("bash", &["sh", "bash"], &["bash-language-server", "start"]),
    language("json", &["json", "jsonc"], &["vscode-json-language-server", "--stdio"]),
    // vscode-langservers-extracted 에 같이 든 서버들입니다.
    language("html", &["html", "htm"], &["vscode-html-language-server", "--stdio"]),
    language("css", &["css", "scss", "less"], &["vscode-css-language-server", "--stdio"]),
    // 아래는 널리 쓰는 언어들입니다. 서버를 설치하면 붙습니다.
    language("go", &["go"], &["gopls"]),
    language("rust", &["rs"], &["rust-analyzer"]),
    // clangd · sourcekit-lsp 는 Xcode 명령줄 도구에 들어 있습니다.
    language("c", &["c", "h", "cc", "cpp", "cxx", "hpp", "hh", "hxx", "m", "mm"], &["clangd"]),
    language("swift", &["swift"], &["sourcekit-lsp"]),
    language("kotlin", &["kt", "kts"], &["kotlin-language-server"]),
    Language { names: &["gemfile", "rakefile"], ..language("ruby", &["rb", "rake", "gemspec"], &["ruby-lsp"]) },
    language("lua", &["lua"], &["lua-language-server"]),
    language("toml", &["toml"], &["taplo", "lsp", "stdio"]),
    language("markdown", &["md", "markdown"], &["marksman", "server"]),
    language("php", &["php"], &["intelephense", "--stdio"]),
    language("zig", &["zig"], &["zls"]),
];

/// LSP 의 languageId. 같은 서버라도 확장자에 따라 다르게 알려야 합니다.
fn language_id(language: &str, extension: &str) -> String {
    match (language, extension) {
        ("terraform", "tfvars") => "terraform-vars",
        ("typescript", "tsx") => "typescriptreact",
        ("typescript", "jsx") => "javascriptreact",
        ("typescript", "js" | "mjs" | "cjs") => "javascript",
        ("bash", _) => "shellscript",
        ("json", "jsonc") => "jsonc",
        ("css", "scss") => "scss",
        ("css", "less") => "less",
        ("c", "cc" | "cpp" | "cxx" | "hpp" | "hh" | "hxx") => "cpp",
        ("c", "m") => "objective-c",
        ("c", "mm") => "objective-cpp",
        (language, _) => language,
    }
    .to_owned()
}

/// 파일 이름이 틀과 맞는지. `*` 는 하나만, 앞이나 뒤 또는 가운데에 둡니다.
fn name_matches(pattern: &str, name: &str) -> bool {
    match pattern.split_once('*') {
        Some((head, tail)) => name.len() >= head.len() + tail.len() && name.starts_with(head) && name.ends_with(tail),
        None => pattern == name,
    }
}

/// Helm 차트의 templates 폴더(하위 폴더 포함) 안에 있는지.
fn in_chart(path: &Path) -> bool {
    path.ancestors()
        .skip(1)
        .take(8)
        .any(|dir| dir.file_name().is_some_and(|n| n == "templates") && dir.parent().is_some_and(|p| p.join("Chart.yaml").exists()))
}

impl Language {
    fn claims(&self, path: &Path, name: &str, extension: &str) -> bool {
        let named = (!extension.is_empty() && self.extensions.contains(&extension)) || self.names.iter().any(|p| name_matches(p, name));
        named && (!self.chart || in_chart(path))
    }
}

/// jdtls 가 프로젝트마다 쓰는 작업 폴더. 프로젝트(가장 가까운 git 저장소) 경로로 이름을 짓습니다.
fn jdtls_data(path: &Path) -> Option<PathBuf> {
    let folder = path.parent()?;
    let root = folder.ancestors().find(|dir| dir.join(".git").exists()).unwrap_or(folder);
    // FNV-1a: 경로가 같으면 늘 같은 폴더입니다.
    let hash = root.to_string_lossy().bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100000001b3));
    let name = root.file_name().map_or_else(|| "root".into(), |n| n.to_string_lossy().into_owned());
    let home = std::env::home_dir()?;
    let cache = if cfg!(target_os = "macos") { home.join("Library/Caches") } else { home.join(".cache") };
    Some(cache.join("herdr-app/jdtls").join(format!("{name}-{hash:016x}")))
}

/// `herdr_shell::set_server_resolver` 에 넘기는 함수.
pub fn resolve(path: &Path) -> Option<ServerCommand> {
    let text = std::fs::read_to_string(crate::settings::path()).ok();
    let lsp = text
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|mut settings| settings.get_mut("lsp").map(Value::take));
    resolve_with(path, lsp.as_ref())
}

fn resolve_with(path: &Path, lsp: Option<&Value>) -> Option<ServerCommand> {
    let name = path.file_name()?.to_str()?.to_ascii_lowercase();
    let extension = path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).unwrap_or_default();
    let chosen = lsp.and_then(Value::as_object);

    // 사람이 더한 언어가 기본 언어보다 먼저입니다(같은 확장자를 다른 서버로 넘길 수 있게).
    if let Some(chosen) = chosen {
        for (language, entry) in chosen {
            let listed = |key: &str, matches: &dyn Fn(&str) -> bool| {
                entry[key].as_array().is_some_and(|list| list.iter().any(|e| e.as_str().is_some_and(matches)))
            };
            let claims = listed("extensions", &|e| !extension.is_empty() && e.eq_ignore_ascii_case(&extension))
                || listed("names", &|p| name_matches(&p.to_ascii_lowercase(), &name));
            if claims {
                let id = entry["language_id"].as_str().map_or_else(|| language.clone(), str::to_owned);
                return command(entry, None, id);
            }
        }
    }

    let built_in = BUILT_IN.iter().find(|l| l.claims(path, &name, &extension))?;
    let mut args: Vec<String> = built_in.command[1..].iter().map(|a| (*a).to_owned()).collect();
    if built_in.key == "java"
        && let Some(data) = jdtls_data(path)
    {
        args.extend(["-data".to_owned(), data.to_string_lossy().into_owned()]);
    }
    let default = ServerCommand {
        program: built_in.command[0].to_owned(),
        args,
        language_id: language_id(built_in.key, &extension),
        init_options: None,
        settings: built_in.settings.and_then(|s| serde_json::from_str(s).ok()),
    };
    match chosen.and_then(|chosen| chosen.get(built_in.key)) {
        None => Some(default),
        // `null` 은 그 언어의 서버를 끕니다.
        Some(Value::Null) => None,
        Some(entry) => {
            let id = default.language_id.clone();
            command(entry, Some(default), id)
        }
    }
}

/// settings.json 의 항목 하나를 명령으로. 적지 않은 것은 `base` 를 따릅니다.
fn command(entry: &Value, base: Option<ServerCommand>, language_id: String) -> Option<ServerCommand> {
    let words: Option<Vec<String>> = entry["command"]
        .as_array()
        .map(|list| list.iter().filter_map(|w| w.as_str().map(str::to_owned)).collect());
    let (program, args) = match words.as_deref() {
        Some([program, args @ ..]) if !program.is_empty() => (program.clone(), args.to_vec()),
        _ => {
            let base = base.clone()?;
            (base.program, base.args)
        }
    };
    let pick = |key: &str, fallback: Option<Value>| match entry.get(key) {
        Some(value) => Some(value.clone()).filter(|v| !v.is_null()),
        None => fallback,
    };
    Some(ServerCommand {
        program,
        args,
        language_id,
        init_options: pick("init", base.as_ref().and_then(|b| b.init_options.clone())),
        settings: pick("settings", base.and_then(|b| b.settings)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn resolved(path: &str, lsp: Option<Value>) -> Option<(String, Vec<String>, String)> {
        resolve_with(Path::new(path), lsp.as_ref()).map(|c| (c.program, c.args, c.language_id))
    }

    #[test]
    fn built_in_languages_follow_the_extension() {
        assert_eq!(
            resolved("/a/main.tf", None),
            Some(("terraform-ls".into(), vec!["serve".into()], "terraform".into()))
        );
        assert_eq!(resolved("/a/prod.TFVARS", None).unwrap().2, "terraform-vars");
        assert_eq!(resolved("/a/x.tsx", None).unwrap().2, "typescriptreact");
        assert_eq!(resolved("/a/x.mjs", None).unwrap().2, "javascript");
        assert_eq!(resolved("/a/run.sh", None).unwrap().2, "shellscript");
        assert_eq!(resolved("/a/x.yml", None).unwrap().0, "yaml-language-server");
        assert_eq!(resolved("/a/README.md", None).unwrap().0, "marksman");
        assert_eq!(resolved("/a/Makefile", None), None);
        assert_eq!(resolved("/a/x.scss", None).unwrap().2, "scss");
        assert_eq!(resolved("/a/x.hpp", None).unwrap(), ("clangd".into(), vec![], "cpp".into()));
        assert_eq!(resolved("/a/Gemfile", None).unwrap().0, "ruby-lsp");
        let python = resolve_with(Path::new("/a/x.py"), None).unwrap();
        assert_eq!(python.settings.unwrap()["basedpyright"]["analysis"]["typeCheckingMode"], "standard");
    }

    #[test]
    fn dockerfiles_are_chosen_by_name() {
        for name in ["Dockerfile", "dockerfile", "Dockerfile.lambda", "Dockerfile.lambda.alpine", "web.dockerfile", "Containerfile"] {
            let (program, _, id) = resolved(&format!("/a/{name}"), None).unwrap_or_else(|| panic!("{name}"));
            assert_eq!((program.as_str(), id.as_str()), ("docker-langserver", "dockerfile"), "{name}");
        }
        assert_eq!(resolved("/a/Dockerfiles.md", None).unwrap().0, "marksman");
        assert!(name_matches("dockerfile.*", "dockerfile.dev") && !name_matches("dockerfile.*", "dockerfile"));
    }

    #[test]
    fn helm_templates_go_to_helm_ls_and_other_yaml_does_not() {
        let dir = std::env::temp_dir().join(format!("herdr-lsp-chart-{}", std::process::id()));
        let templates = dir.join("chart/templates/sub");
        std::fs::create_dir_all(&templates).unwrap();
        std::fs::write(dir.join("chart/Chart.yaml"), "name: x\n").unwrap();
        let at = |p: &Path| resolve_with(p, None).map(|c| (c.program, c.language_id));
        assert_eq!(at(&dir.join("chart/templates/deploy.yaml")), Some(("helm_ls".into(), "helm".into())));
        assert_eq!(at(&dir.join("chart/templates/_helpers.tpl")), Some(("helm_ls".into(), "helm".into())));
        assert_eq!(at(&templates.join("svc.yml")).unwrap().0, "helm_ls");
        assert_eq!(at(&dir.join("chart/values.yaml")).unwrap().0, "yaml-language-server");
        assert_eq!(at(&dir.join("templates/x.yaml")).unwrap().0, "yaml-language-server", "no Chart.yaml above");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn java_gets_a_work_folder_per_project_and_yaml_knows_gitlab_ci() {
        let java = resolve_with(Path::new("/nowhere/svc/src/Main.java"), None).unwrap();
        assert_eq!(java.program, "jdtls");
        assert_eq!(java.args[0], "-data");
        assert!(java.args[1].contains("herdr-app/jdtls/src-"), "{:?}", java.args);
        assert_eq!(resolve_with(Path::new("/nowhere/svc/src/Other.java"), None).unwrap().args, java.args);
        assert_ne!(resolve_with(Path::new("/nowhere/web/A.java"), None).unwrap().args, java.args);
        let yaml = resolve_with(Path::new("/a/.gitlab-ci.yml"), None).unwrap();
        let settings = yaml.settings.unwrap();
        assert_eq!(settings["yaml"]["customTags"][0], "!reference sequence");
        assert!(settings["yaml"]["schemas"].as_object().unwrap().keys().any(|k| k.contains("gitlab")));
    }

    #[test]
    fn settings_change_disable_or_add_servers() {
        let lsp = json!({
            "python": { "command": ["pyright-langserver", "--stdio"] },
            "yaml": null,
            "json": { "settings": null },
            "go": { "extensions": ["go"], "command": ["gopls"] },
            "markdown": { "extensions": ["md"], "language_id": "markdown", "command": [] },
            "just": { "names": ["justfile", "*.just"], "command": ["just-lsp"] }
        });
        let python = resolve_with(Path::new("/a/x.py"), Some(&lsp)).unwrap();
        assert_eq!((python.program.as_str(), python.args.len()), ("pyright-langserver", 1));
        // 명령만 바꾸면 기본 설정은 그대로 갑니다.
        assert!(python.settings.is_some());
        assert_eq!(resolved("/a/x.yaml", Some(lsp.clone())), None);
        assert_eq!(resolve_with(Path::new("/a/x.json"), Some(&lsp)).unwrap().settings, None);
        assert_eq!(resolved("/a/main.go", Some(lsp.clone())), Some(("gopls".into(), vec![], "go".into())));
        assert_eq!(resolved("/a/Justfile", Some(lsp.clone())), Some(("just-lsp".into(), vec![], "just".into())));
        assert_eq!(resolved("/a/build.just", Some(lsp.clone())).unwrap().0, "just-lsp");
        // 새 언어인데 명령이 비었으면 붙이지 않습니다.
        assert_eq!(resolved("/a/x.md", Some(lsp)), None);
    }
}

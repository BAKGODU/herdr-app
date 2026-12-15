//! HERDR 한국어 판: 편집기 파일에 붙일 언어 서버를 정합니다.
//!
//! 기능: 파일 확장자로 언어를 고르고, 그 언어의 서버 명령을 돌려줍니다.
//! 서버를 띄우고 주고받는 일은 `crates/herdr-shell/src/lsp.rs` 가 합니다.
//!
//! settings.json 의 `lsp` 로 언어마다 바꿉니다.
//! - 기본 언어의 `command` · `settings` · `init` 을 바꾸거나, `null` 로 끕니다.
//! - 새 언어는 `extensions` 와 `command` 를 같이 적습니다(`language_id` 는 안 적으면 키 이름).
//! - 편집기를 열 때마다 다시 읽습니다. 이미 떠 있는 서버는 명령이 바뀔 때만 새로 띄웁니다.

use std::path::Path;

use herdr_shell::ServerCommand;
use serde_json::Value;

/// 기본 언어 하나.
struct Language {
    /// settings.json 의 `lsp` 아래 키.
    key: &'static str,
    extensions: &'static [&'static str],
    command: &'static [&'static str],
    /// 서버 설정(JSON). 서버가 `workspace/configuration` 으로 묻습니다.
    settings: Option<&'static str>,
}

const fn language(key: &'static str, extensions: &'static [&'static str], command: &'static [&'static str]) -> Language {
    Language { key, extensions, command, settings: None }
}

const BUILT_IN: &[Language] = &[
    // basedpyright: Pylance 와 같은 검사기(pyright)의 공개판. "standard" 는 Pylance 의 기본 검사 수준입니다.
    Language {
        settings: Some(r#"{"basedpyright":{"analysis":{"typeCheckingMode":"standard"}}}"#),
        ..language("python", &["py", "pyi"], &["basedpyright-langserver", "--stdio"])
    },
    language("terraform", &["tf", "tfvars"], &["terraform-ls", "serve"]),
    language("yaml", &["yaml", "yml"], &["yaml-language-server", "--stdio"]),
    // TypeScript 7 의 tsc 에 든 언어 서버. JavaScript 도 봅니다.
    language("typescript", &["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"], &["tsc", "--lsp", "--stdio"]),
    // 오류 검사는 shellcheck 가 있어야 나옵니다.
    language("bash", &["sh", "bash"], &["bash-language-server", "start"]),
    language("json", &["json", "jsonc"], &["vscode-json-language-server", "--stdio"]),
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
        (language, _) => language,
    }
    .to_owned()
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
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    let chosen = lsp.and_then(Value::as_object);

    // 사람이 더한 언어가 기본 언어보다 먼저입니다(같은 확장자를 다른 서버로 넘길 수 있게).
    if let Some(chosen) = chosen {
        for (language, entry) in chosen {
            let claims = entry["extensions"]
                .as_array()
                .is_some_and(|list| list.iter().any(|e| e.as_str().is_some_and(|e| e.eq_ignore_ascii_case(&extension))));
            if claims {
                let id = entry["language_id"].as_str().map_or_else(|| language.clone(), str::to_owned);
                return command(entry, None, id);
            }
        }
    }

    let built_in = BUILT_IN.iter().find(|l| l.extensions.contains(&extension.as_str()))?;
    let default = ServerCommand {
        program: built_in.command[0].to_owned(),
        args: built_in.command[1..].iter().map(|a| (*a).to_owned()).collect(),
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
        assert_eq!(resolved("/a/README.md", None), None);
        assert_eq!(resolved("/a/Makefile", None), None);
        let python = resolve_with(Path::new("/a/x.py"), None).unwrap();
        assert_eq!(python.settings.unwrap()["basedpyright"]["analysis"]["typeCheckingMode"], "standard");
    }

    #[test]
    fn settings_change_disable_or_add_servers() {
        let lsp = json!({
            "python": { "command": ["pyright-langserver", "--stdio"] },
            "yaml": null,
            "json": { "settings": null },
            "go": { "extensions": ["go"], "command": ["gopls"] },
            "markdown": { "extensions": ["md"], "language_id": "markdown", "command": [] }
        });
        let python = resolve_with(Path::new("/a/x.py"), Some(&lsp)).unwrap();
        assert_eq!((python.program.as_str(), python.args.len()), ("pyright-langserver", 1));
        // 명령만 바꾸면 기본 설정은 그대로 갑니다.
        assert!(python.settings.is_some());
        assert_eq!(resolved("/a/x.yaml", Some(lsp.clone())), None);
        assert_eq!(resolve_with(Path::new("/a/x.json"), Some(&lsp)).unwrap().settings, None);
        assert_eq!(resolved("/a/main.go", Some(lsp.clone())), Some(("gopls".into(), vec![], "go".into())));
        // 새 언어인데 명령이 비었으면 붙이지 않습니다.
        assert_eq!(resolved("/a/x.md", Some(lsp)), None);
    }
}

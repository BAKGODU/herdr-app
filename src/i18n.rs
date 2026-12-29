//! The interface language. Every text run a mod draws goes through
//! `translate` (the hook in gpui-shell, installed by `install`), so the shipped
//! mods stay written in English and a language is just a table:
//! `defaults/i18n/<code>.json` with `exact` strings and `patterns` where `{}`
//! stands for a piece that varies (a name) and `{#}` for a number only (a count),
//! so `{#} more` matches "3 more" but not "Show more".
//!
//! English is the default and the fallback: a string with no entry is drawn as
//! written. Set `HERDR_I18N_DUMP=<file>` to append every string that has no
//! entry in the chosen language to that file (one JSON string per line).
//!
//! HERDR 한국어 판: 언어는 defaults/i18n 의 파일마다 하나입니다(build.rs 가 앱에 넣음). 파일 이름이 settings.json 의 코드이고,
//! 파일 안 "name" 이 그 언어로 쓴 이름입니다. 파일을 더하면 설정의 언어 목록에 나오고, 점검은 scripts/i18n/check.py --lang <코드> 입니다.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock, RwLock};

// 앱에 넣은 언어 표입니다: (파일 이름 `<코드>.json`, 내용).
include!(concat!(env!("OUT_DIR"), "/language_tables.rs"));

/// 설정이 보이는 언어입니다: (settings.json 의 코드, 그 언어로 쓴 이름). 영어(기본)가 먼저이고, 나머지는 언어 표 파일마다 하나입니다.
pub fn languages() -> &'static [(String, String)] {
    static LIST: OnceLock<Vec<(String, String)>> = OnceLock::new();
    LIST.get_or_init(|| {
        let mut list = vec![("en".to_owned(), "English".to_owned())];
        for (code, bytes) in table_files() {
            if code == "en" {
                continue;
            }
            // 깨진 표는 목록에 넣지 않습니다(table_for 도 그 언어를 빼서 영어로 보임).
            let Ok(v) = serde_json::from_slice::<serde_json::Value>(bytes) else { continue };
            let name = v["name"].as_str().map(str::to_owned).unwrap_or_else(|| code.to_owned());
            list.push((code.to_owned(), name));
        }
        list
    })
}

static CURRENT: RwLock<String> = RwLock::new(String::new());

struct Pattern {
    /// 자리 앞뒤의 고정 글자, 순서대로(자리 수보다 하나 많습니다).
    parts: Vec<String>,
    /// 자리마다: `{#}` 라서 숫자여야 하면 true 입니다.
    numbers: Vec<bool>,
    /// 번역문. 자리는 모두 `{}` 로 씁니다.
    to: String,
}

/// `from` 을 자리에서 잘라, 고정 글자들과 어느 자리가 `{#}` 인지 돌려줍니다.
fn split_holes(from: &str) -> (Vec<String>, Vec<bool>) {
    let (mut parts, mut numbers, mut rest) = (Vec::new(), Vec::new(), from);
    loop {
        let hole = [("{}", false), ("{#}", true)]
            .into_iter()
            .filter_map(|(h, n)| rest.find(h).map(|at| (at, h.len(), n)))
            .min_by_key(|(at, _, _)| *at);
        match hole {
            Some((at, len, number)) => {
                parts.push(rest[..at].to_owned());
                numbers.push(number);
                rest = &rest[at + len..];
            }
            None => {
                parts.push(rest.to_owned());
                return (parts, numbers);
            }
        }
    }
}

/// 기본 모드가 쓰는 수: 숫자이고, 자릿수 쉼표나 소수점이 있을 수 있습니다.
fn is_number(s: &str) -> bool {
    let s = s.trim();
    !s.is_empty() && s.chars().all(|c| c.is_ascii_digit() || c == ',' || c == '.') && s.chars().any(|c| c.is_ascii_digit())
}

struct Table {
    exact: HashMap<String, String>,
    /// Keys in lowercase, for text a mod upper-cased (section headings).
    folded: HashMap<String, String>,
    /// Words that may stand where a pattern has a {} (directions), never alone.
    pieces: HashMap<String, String>,
    patterns: Vec<Pattern>,
    /// HERDR 한국어 판: 에이전트가 알려 준 명령 · 스킬 설명의 (앞부분, 번역)입니다. 앞부분이 긴 것부터 봅니다.
    commands: Vec<(String, String)>,
}

/// HERDR 한국어 판: 대화 탭이 명령 · 스킬 설명 앞에 붙여 넘기는 표시입니다(defaults/mods/chat/main.js 의 commandHelp).
/// 설명은 에이전트마다 · 판마다 뒤쪽이 달라 `commands` 표의 앞부분으로만 찾습니다. 틀(`Open {}`)이 긴 영어 설명에 잘못 맞는 일도 막습니다.
const COMMAND_HELP: &str = "command-help: ";

fn load(json: &str) -> Table {
    parse(json).expect("defaults/i18n table is valid JSON")
}

/// HERDR 한국어 판: 언어 표 하나를 읽습니다. 깨진 JSON 이면 None 이라, 그 언어만 빠지고 앱은 영어로 계속 돕니다.
fn parse(json: &str) -> Option<Table> {
    let v: serde_json::Value = serde_json::from_str(json).ok()?;
    let strings = |key: &str| -> Vec<(String, String)> {
        v.get(key)
            .and_then(|m| m.as_object())
            .map(|m| m.iter().filter_map(|(k, v)| v.as_str().map(|v| (k.clone(), v.to_owned()))).collect())
            .unwrap_or_default()
    };
    let exact: HashMap<String, String> = strings("exact").into_iter().collect();
    let folded = exact.iter().map(|(k, v)| (k.to_lowercase(), v.clone())).collect();
    let mut patterns: Vec<Pattern> = strings("patterns")
        .into_iter()
        .map(|(from, to)| {
            let (parts, numbers) = split_holes(&from);
            Pattern { parts, numbers, to: to.replace("{#}", "{}") }
        })
        .collect();
    // The most specific first: more literal text wins.
    patterns.sort_by_key(|p| std::cmp::Reverse(p.parts.iter().map(String::len).sum::<usize>()));
    let pieces = strings("pieces").into_iter().collect();
    let mut commands = strings("commands");
    commands.sort_by_key(|(start, _)| std::cmp::Reverse(start.len()));
    Some(Table { exact, folded, pieces, patterns, commands })
}

/// HERDR 한국어 판: 앱에 넣은 언어 표 가운데 `<코드>.json` 인 것입니다(하위 폴더 · .DS_Store 같은 다른 파일은 뺌).
fn table_files() -> impl Iterator<Item = (&'static str, &'static [u8])> {
    LANGUAGE_TABLES.iter().filter_map(|(file, bytes)| Some((file.strip_suffix(".json").filter(|c| !c.contains('/') && !c.is_empty())?, *bytes)))
}

fn table_for(code: &str) -> Option<&'static Table> {
    static TABLES: OnceLock<HashMap<String, Table>> = OnceLock::new();
    TABLES
        .get_or_init(|| {
            table_files()
                .filter_map(|(code, bytes)| {
                    let table = std::str::from_utf8(bytes).ok().and_then(parse);
                    if table.is_none() {
                        tracing::warn!("defaults/i18n/{code}.json is not a valid language table; that language falls back to English");
                    }
                    Some((code.to_owned(), table?))
                })
                .collect()
        })
        .get(code)
}

/// A language code the app knows, else English.
pub fn normalize(code: &str) -> &'static str {
    languages().iter().map(|(c, _)| c.as_str()).find(|c| c.eq_ignore_ascii_case(code)).unwrap_or("en")
}

pub fn set_language(code: &str) {
    *CURRENT.write().unwrap() = normalize(code).to_owned();
}

pub fn language() -> String {
    let c = CURRENT.read().unwrap();
    if c.is_empty() { "en".into() } else { c.clone() }
}

/// HERDR 한국어 판: Rust 가 만드는 글(브라우저로 보기 · 대화 중계의 안내 · 오류)을 지금 화면 언어로 옮깁니다. 사전에 없으면 원문(영어)입니다.
/// 점검 스크립트(scripts/i18n/extract.py)가 `tr("…")` · `trf("…", …)` 의 글을 뽑아 사전과 대조합니다.
pub fn tr(text: &str) -> String {
    tr_in(&language(), text)
}

/// HERDR 한국어 판: 고른 언어로 옮깁니다(설치 안내 창은 두 언어를 같이 보임). 사전에 없으면 원문(영어)입니다.
pub fn tr_in(code: &str, text: &str) -> String {
    translate_in(code, text).unwrap_or_else(|| text.to_owned())
}

/// HERDR 한국어 판: 틀(`"… {} …"`)을 옮긴 뒤 `{}` 자리를 앞에서부터 args 로 채웁니다. 번역문에서도 `{}` 순서는 원문과 같습니다.
pub fn trf(template: &str, args: &[&dyn std::fmt::Display]) -> String {
    trf_in(&language(), template, args)
}

pub fn trf_in(code: &str, template: &str, args: &[&dyn std::fmt::Display]) -> String {
    let mut out = tr_in(code, template);
    for a in args {
        if let Some(at) = out.find("{}") {
            out.replace_range(at..at + 2, &a.to_string());
        }
    }
    out
}

/// Puts the translator where mods' text goes through it.
pub fn install() {
    herdr_shell::set_text_translator(translate);
}

/// `pattern` against `text`: what each `{}` stood for, in order.
fn capture<'a>(parts: &[String], text: &'a str) -> Option<Vec<&'a str>> {
    let (first, rest) = parts.split_first()?;
    let mut at = text.strip_prefix(first.as_str())?;
    let mut out = Vec::new();
    for (i, part) in rest.iter().enumerate() {
        if i == rest.len() - 1 {
            // The last literal piece ends the text.
            out.push(at.strip_suffix(part.as_str())?);
        } else {
            let end = at.find(part.as_str())?;
            out.push(&at[..end]);
            at = &at[end + part.len()..];
        }
    }
    Some(out)
}

/// HERDR 한국어 판: 명령 · 스킬 설명의 번역입니다. 플러그인 스킬은 설명 앞에 `(figma) ` 처럼 묶음 이름이 붙기도 해, 떼고도 찾습니다.
fn command_help(t: &Table, text: &str) -> Option<String> {
    let find = |s: &str| t.commands.iter().find(|(start, _)| s.starts_with(start.as_str())).map(|(_, to)| to.clone());
    let bare = text.strip_prefix('(').and_then(|s| s.split_once(") ")).map(|(_, rest)| rest);
    find(text).or_else(|| find(bare?))
}

fn lookup(t: &Table, text: &str) -> Option<String> {
    if let Some(help) = text.strip_prefix(COMMAND_HELP) {
        return command_help(t, help.trim_start());
    }
    if let Some(s) = t.exact.get(text) {
        return Some(s.clone());
    }
    if text.chars().any(|c| c.is_alphabetic()) && text == text.to_uppercase() {
        if let Some(s) = t.folded.get(&text.to_lowercase()) {
            return Some(s.clone());
        }
    }
    for p in &t.patterns {
        if p.parts.len() < 2 {
            continue;
        }
        if let Some(found) = capture(&p.parts, text) {
            if found.iter().zip(&p.numbers).any(|(piece, number)| *number && !is_number(piece)) {
                continue;
            }
            let mut out = String::new();
            let mut it = found.into_iter();
            for (i, piece) in p.to.split("{}").enumerate() {
                if i > 0 {
                    // A piece that is itself text (a state word) is translated too.
                    let v = it.next().unwrap_or("");
                    out.push_str(&t.pieces.get(v).cloned().or_else(|| lookup(t, v)).unwrap_or_else(|| v.to_owned()));
                }
                out.push_str(piece);
            }
            return Some(out);
        }
    }
    None
}

fn dump(text: &str) {
    static SEEN: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    let Ok(path) = std::env::var("HERDR_I18N_DUMP") else { return };
    if !text.chars().any(|c| c.is_alphabetic()) {
        return;
    }
    let mut seen = SEEN.get_or_init(Default::default).lock().unwrap();
    if seen.insert(text.to_owned()) {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
            let _ = writeln!(f, "{}", serde_json::to_string(text).unwrap_or_default());
        }
    }
}

/// What to draw for `text` in the chosen language: `None` keeps it as written.
pub fn translate(text: &str) -> Option<String> {
    translate_in(&language(), text)
}

fn translate_in(code: &str, text: &str) -> Option<String> {
    let Some(table) = table_for(code) else {
        return None;
    };
    // Keep the padding a mod put around a phrase.
    let core = text.trim();
    if core.is_empty() {
        return None;
    }
    // 나누기만 하는 틀(`{} · {}`)은 원문을 그대로 돌려줄 수 있어, 그때는 번역이 없는 것으로 칩니다.
    match lookup(table, core).filter(|s| s != core) {
        Some(s) => {
            let lead = &text[..text.len() - text.trim_start().len()];
            let trail = &text[text.trim_end().len()..];
            Some(format!("{lead}{s}{trail}"))
        }
        None => {
            dump(core);
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ko(s: &str) -> Option<String> {
        lookup(table_for("ko").unwrap(), s)
    }

    #[test]
    fn exact_and_upper_cased_text_translate() {
        assert_eq!(ko("Look").as_deref(), Some("화면"));
        assert_eq!(ko("LOOK").as_deref(), Some("화면"));
        assert_eq!(ko("no such text anywhere"), None);
    }

    #[test]
    fn patterns_fill_their_holes() {
        let t = load(r#"{"patterns": {"Remove {}? Its terminals keep running there.": "{} 제거?", "{} agents": "에이전트 {}개", "{}/{} checkouts": "{}/{}"}}"#);
        assert_eq!(lookup(&t, "Remove vps? Its terminals keep running there.").as_deref(), Some("vps 제거?"));
        assert_eq!(lookup(&t, "3 agents").as_deref(), Some("에이전트 3개"));
        assert_eq!(lookup(&t, "1/5 checkouts").as_deref(), Some("1/5"));
        assert_eq!(lookup(&t, "agents"), None);
    }

    // HERDR 한국어 판: 명령 설명은 앞부분으로 찾고, 표에 없으면 틀을 대지 않고 원문을 둡니다.
    #[test]
    fn command_help_matches_by_its_beginning() {
        let t = load(r#"{"patterns": {"Open {}": "{} 열기"}, "commands": {"Manage MCP": "MCP 관리", "Manage MCP servers": "MCP 서버를 관리합니다", "(removed) Old": "(없어짐)"}}"#);
        assert_eq!(lookup(&t, "command-help: Manage MCP servers and tools").as_deref(), Some("MCP 서버를 관리합니다"));
        assert_eq!(lookup(&t, "command-help: (figma) Manage MCP things").as_deref(), Some("MCP 관리"));
        assert_eq!(lookup(&t, "command-help: (removed) Old one").as_deref(), Some("(없어짐)"));
        assert_eq!(lookup(&t, "command-help: Open the door"), None);
        assert_eq!(lookup(&t, "Manage MCP servers"), None);
        assert_eq!(ko("command-help: Show current context usage").as_deref(), Some("지금 컨텍스트를 얼마나 썼는지 보여 줍니다"));
    }

    #[test]
    fn number_holes_take_numbers_only() {
        let t = load(r#"{"patterns": {"{#} more": "{}개 더", "Access ends in {#} days": "{}일 뒤 만료", "{} · {}": "{} · {}"}, "exact": {"Connected": "연결됨"}}"#);
        assert_eq!(lookup(&t, "3 more").as_deref(), Some("3개 더"));
        assert_eq!(lookup(&t, "1,200 more").as_deref(), Some("1,200개 더"));
        assert_eq!(lookup(&t, "Show more"), None);
        assert_eq!(lookup(&t, "Access ends in 7 days").as_deref(), Some("7일 뒤 만료"));
        assert_eq!(lookup(&t, "vps · Connected · 3 more").as_deref(), Some("vps · 연결됨 · 3개 더"));
    }

    #[test]
    fn other_languages_fall_back_to_english() {
        assert_eq!(normalize("fr"), "en");
    }

    /// HERDR 한국어 판: 언어 목록은 영어와 defaults/i18n 의 파일들이고, 이름은 파일 안 "name" 입니다.
    #[test]
    fn languages_come_from_the_table_files() {
        let list = languages();
        assert_eq!(list[0], ("en".to_owned(), "English".to_owned()));
        assert!(list.iter().any(|(c, n)| c == "ko" && n == "한국어"), "{list:?}");
        assert_eq!(list.len(), 1 + table_files().filter(|(c, _)| *c != "en").count());
        // 깨진 표는 None 이라 그 언어만 빠집니다(앱이 멈추지 않음).
        assert!(parse("{ not json").is_none());
    }

    #[test]
    fn the_shipped_table_loads() {
        let t = table_for("ko").unwrap();
        assert!(!t.exact.is_empty());
    }

    /// HERDR 한국어 판: 단위 규칙(`{}s` · `{}m`)이 아무 글자에나 맞아, 파일 패널의 `docs` · `aem` 이 `doc초` · `ae분` 으로, 모델 목록의 `Opus` 가 `Opu초` 로 보이던 것을 막습니다.
    /// 단위 앞 자리는 `{#}`(숫자)이고, 대화 탭 · 폰 화면이 규칙 이름(`{}m` · `{} sec`)으로 찾는 번역은 exact 에 둡니다.
    #[test]
    fn unit_patterns_take_numbers_only() {
        let t = table_for("ko").unwrap();
        for name in ["docs", "aem", "tools", "Moum", "stats.ts", "assets", "Opus", "Claude Opus"] {
            assert_eq!(lookup(t, name), None, "{name}");
        }
        assert_eq!(lookup(t, "21.2s").as_deref(), Some("21.2초"));
        assert_eq!(lookup(t, "5m").as_deref(), Some("5분"));
        assert_eq!(lookup(t, "12.3 sec").as_deref(), Some("12.3초"));
        assert_eq!(lookup(t, "{}m").as_deref(), Some("{}분"));
        assert_eq!(lookup(t, "{}h {}m").as_deref(), Some("{}시간 {}분"));
        assert_eq!(lookup(t, "{} sec").as_deref(), Some("{}초"));
        // 고정 글자가 3자 이하인데 `{}` 가 글자에 바로 붙은 규칙은 낱말 끝 · 앞을 바꿉니다.
        let (_, bytes) = table_files().find(|(c, _)| *c == "ko").unwrap();
        let json: serde_json::Value = serde_json::from_slice(bytes).unwrap();
        for key in json["patterns"].as_object().unwrap().keys() {
            let fixed = key.replace("{#}", "").replace("{}", "");
            let glued = key.match_indices("{}").any(|(i, _)| {
                key[..i].chars().next_back().is_some_and(|c| c.is_ascii_alphabetic())
                    || key[i + 2..].chars().next().is_some_and(|c| c.is_ascii_alphabetic())
            });
            assert!(!(glued && fixed.trim().chars().count() <= 3), "{key} 는 아무 낱말에나 맞습니다. 숫자 자리면 {{#}} 로 씁니다");
        }
    }

    #[test]
    fn korean_table_loads_and_translates() {
        let t = table_for("ko").unwrap();
        assert!(!t.exact.is_empty());
        assert_eq!(normalize("KO"), "ko");
        assert_eq!(lookup(t, "Try again").as_deref(), Some("다시 시도"));
        assert_eq!(lookup(t, "3 agents").as_deref(), Some("에이전트 3개"));
    }

    #[test]
    fn korean_keeps_spacing_and_reads_naturally() {
        let t = table_for("ko").unwrap();
        // A captured piece keeps its leading space, so the sentences stay apart.
        assert_eq!(lookup(t, "Up to date. Checked at 03:00.").as_deref(), Some("최신 버전입니다. 03:00에 확인됨."));
        // The `{}` in the status bar is a key, not a count.
        assert_eq!(lookup(t, "Ctrl+Shift+P  commands").as_deref(), Some("Ctrl+Shift+P  명령"));
        // The plural `s` piece disappears in Korean.
        assert_eq!(lookup(t, "earlier: 3 quiet spaces ▾").as_deref(), Some("이전: 조용한 스페이스 3개 ▾"));
        assert_eq!(lookup(t, "Idle").as_deref(), Some("대기 중"));
        assert_eq!(lookup(t, "pane go left").as_deref(), Some("왼쪽 창으로 이동"));
    }
}

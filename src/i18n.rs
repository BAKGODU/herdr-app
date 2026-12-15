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

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock, RwLock};

/// The languages the settings offer: (code in settings.json, name in its own language).
pub const LANGUAGES: &[(&str, &str)] = &[("en", "English"), ("ko", "한국어")];

const KO: &str = include_str!("../defaults/i18n/ko.json");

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
}

fn load(json: &str) -> Table {
    let v: serde_json::Value = serde_json::from_str(json).expect("defaults/i18n table is valid JSON");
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
    Table { exact, folded, pieces, patterns }
}

fn table_for(code: &str) -> Option<&'static Table> {
    static KO_TABLE: OnceLock<Table> = OnceLock::new();
    match code {
        "ko" => Some(KO_TABLE.get_or_init(|| load(KO))),
        _ => None,
    }
}

/// A language code the app knows, else English.
pub fn normalize(code: &str) -> &'static str {
    LANGUAGES.iter().map(|(c, _)| *c).find(|c| c.eq_ignore_ascii_case(code)).unwrap_or("en")
}

pub fn set_language(code: &str) {
    *CURRENT.write().unwrap() = normalize(code).to_owned();
}

pub fn language() -> String {
    let c = CURRENT.read().unwrap();
    if c.is_empty() { "en".into() } else { c.clone() }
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

fn lookup(t: &Table, text: &str) -> Option<String> {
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
    let code = language();
    let Some(table) = table_for(&code) else {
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

    #[test]
    fn the_shipped_table_loads() {
        let t = table_for("ko").unwrap();
        assert!(!t.exact.is_empty());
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
        assert_eq!(lookup(t, "pane go left").as_deref(), Some("왼쪽 패널(pane)로 이동"));
    }
}

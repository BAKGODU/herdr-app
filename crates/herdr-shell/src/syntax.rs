// HERDR: built-in pure-Rust syntax highlighting for script editors, adapted from Base's showcase.
use std::{collections::HashMap, num::NonZeroUsize, ops::Range, sync::LazyLock};

use gpui::{Context, HighlightStyle, SharedString, Window};
use gpui_base::input::{
    EditorState, FoldRange, HighlightStyleResolver, InputEdit, InputHighlighter, Rope,
};
use syntect::{
    parsing::{ParseState, Scope, ScopeStack, SyntaxReference, SyntaxSet},
    util::LinesWithEndings,
};

/// Loading the default syntax definitions deserializes a few megabytes, so share
/// one set across every highlighter instance.
/// HERDR 한국어 판: syntect 기본 묶음 대신 bat 의 묶음(two-face)을 씁니다.
/// Dockerfile · Terraform · TypeScript · TOML 처럼 기본 묶음에 없는 언어도 색이 칠해집니다.
/// syntect 판마다 저장 형식이 달라, `Cargo.toml` 의 rev 를 바꾸면 `scripts/syntaxes` 로 이 파일을 다시 만듭니다.
/// 읽지 못하면 기본 묶음을 씁니다. 여기서 멈추면 편집기가 파일을 열지 못합니다.
static SYNTAX_SET: LazyLock<SyntaxSet> =
    LazyLock::new(|| bundled_syntaxes().unwrap_or_else(|_| SyntaxSet::load_defaults_newlines()));

fn bundled_syntaxes() -> Result<SyntaxSet, syntect::dumps::DumpError> {
    syntect::dumps::from_uncompressed_data(include_bytes!("../assets/syntaxes.bin"))
}

/// A small, WASM-compatible example adapter for Base's parser-independent
/// highlighting API. Syntect identifies scopes; the application-owned resolver
/// supplies all colors and font styles.
pub(crate) struct SyntectHighlighter {
    language: SharedString,
    syntax: &'static SyntaxReference,
    /// Non-overlapping highlights, ordered by start offset.
    highlights: Vec<(Range<usize>, &'static str)>,
    fold_ranges: Vec<FoldRange>,
    /// Scope ids are cheap to compare but expensive to stringify, so remember
    /// the semantic name each one maps to.
    semantic_names: HashMap<Scope, Option<&'static str>>,
}

const MAX_TOKENS_PER_LINE: usize = 8192;

impl SyntectHighlighter {
    pub(crate) fn new(language: &str) -> Option<Self> {
        let syntax = find_syntax(language)?;

        Some(Self {
            language: language.to_owned().into(),
            syntax,
            highlights: Vec::new(),
            fold_ranges: Vec::new(),
            semantic_names: HashMap::new(),
        })
    }

    fn push_highlight(&mut self, range: Range<usize>, scopes: &ScopeStack) {
        if range.is_empty() {
            return;
        }

        let markdown = self.syntax.name == "Markdown";
        let mut names = scopes.scopes.iter().rev().filter_map(|scope| {
            *self
                .semantic_names
                .entry(*scope)
                .or_insert_with(|| semantic_name(*scope, markdown))
        });
        let mut name = names.next();
        // URL escapes and separators have their own nested scopes.
        if markdown && name != Some("link") && names.any(|outer| outer == "link") {
            name = Some("link");
        }
        if let Some(name) = name {
            // Syntect splits a Markdown URL at each path separator.
            if name == "link"
                && let Some((previous, "link")) = self.highlights.last_mut()
                && previous.end == range.start
            {
                previous.end = range.end;
            } else {
                self.highlights.push((range, name));
            }
        }
    }

    fn reparse(&mut self, text: &str) {
        let mut parser = ParseState::new(self.syntax);
        let mut lines = Vec::new();
        let mut base = 0;
        self.highlights.clear();

        let limit = NonZeroUsize::new(MAX_TOKENS_PER_LINE);
        for line in LinesWithEndings::from(text) {
            if let Ok(parsed) = parser.parse_line_with_limit(line, &SYNTAX_SET, limit) {
                // Corrections are one-based since the last reset. Later replays win.
                for (number, ops) in parsed.replayed {
                    if let Some(index) = number.checked_sub(1)
                        && let Some((_, previous)) = lines.get_mut(base + index)
                    {
                        *previous = Some(ops);
                    }
                }
                lines.push((line.len(), Some(parsed.ops)));
            } else {
                lines.push((line.len(), None));
                parser = ParseState::new(self.syntax);
                base = lines.len();
            }
        }

        let mut scopes = ScopeStack::new();
        let mut offset = 0;
        for (len, ops) in lines {
            if let Some(ops) = ops {
                let mut cursor = 0;
                for (index, operation) in ops {
                    self.push_highlight(offset + cursor..offset + index, &scopes);
                    let _ = scopes.apply(&operation);
                    cursor = index;
                }
                self.push_highlight(offset + cursor..offset + len, &scopes);
            } else {
                scopes = ScopeStack::new();
            }
            offset += len;
        }
    }
}

/// HERDR 한국어 판: 편집기는 확장자 대신 파일 이름을 넘기기도 합니다(`Dockerfile.lambda`, `main.tf`).
/// 이름 전체 → 마지막 점 뒤(확장자) → 첫 점 앞(`Dockerfile`) 순서로 찾습니다.
fn find_syntax(language: &str) -> Option<&'static SyntaxReference> {
    let by = |token: &str| {
        SYNTAX_SET
            .find_syntax_by_token(token)
            .or_else(|| SYNTAX_SET.find_syntax_by_extension(token))
    };
    // 문법 파일에 없는 흔한 별칭입니다.
    let alias = |token: &str| match token.to_ascii_lowercase().as_str() {
        "mjs" | "cjs" => Some("js"),
        "mts" | "cts" => Some("ts"),
        "containerfile" => Some("Dockerfile"),
        _ => None,
    };
    let by = |token: &str| by(token).or_else(|| alias(token).and_then(by));
    by(language)
        .or_else(|| language.rsplit_once('.').and_then(|(_, extension)| by(extension)))
        .or_else(|| language.split_once('.').filter(|(stem, _)| !stem.is_empty()).and_then(|(stem, _)| by(stem)))
}

impl InputHighlighter for SyntectHighlighter {
    fn language(&self) -> SharedString {
        self.language.clone()
    }

    fn update(
        &mut self,
        _edit: Option<InputEdit>,
        text: &Rope,
        folding: bool,
        _window: &mut Window,
        _cx: &mut Context<EditorState>,
    ) {
        // `syntect` has no incremental mode, so the whole document is reparsed.
        // Read the rope once and reuse that string for folding too.
        let text = text.to_string();
        self.reparse(&text);
        self.fold_ranges = if folding {
            brace_fold_ranges(&text)
        } else {
            Vec::new()
        };
    }

    fn styles(
        &self,
        range: &Range<usize>,
        resolver: &dyn HighlightStyleResolver,
    ) -> Vec<(Range<usize>, HighlightStyle)> {
        resolve_styles(&self.highlights, range, resolver)
    }

    fn fold_ranges(&self, _: &Rope) -> Vec<FoldRange> {
        self.fold_ranges.clone()
    }

    fn fold_ranges_for_edit(&self, _: Range<usize>, _: &Rope) -> Vec<FoldRange> {
        self.fold_ranges.clone()
    }
}

/// Turn the highlights overlapping `range` into gap-free style runs.
///
/// `highlights` is ordered and non-overlapping, so the first candidate is found
/// by binary search instead of scanning the whole document on every frame.
fn resolve_styles(
    highlights: &[(Range<usize>, &'static str)],
    range: &Range<usize>,
    resolver: &dyn HighlightStyleResolver,
) -> Vec<(Range<usize>, HighlightStyle)> {
    let first = highlights.partition_point(|(highlight, _)| highlight.end <= range.start);
    let mut runs = Vec::new();
    let mut cursor = range.start;

    for (highlight_range, name) in &highlights[first..] {
        if highlight_range.start >= range.end {
            break;
        }

        let start = highlight_range.start.max(range.start);
        let end = highlight_range.end.min(range.end);
        if start >= end || end <= cursor {
            continue;
        }
        if cursor < start {
            runs.push((cursor..start, HighlightStyle::default()));
        }
        runs.push((start..end, resolver.style(name).unwrap_or_default()));
        cursor = end;
    }

    if cursor < range.end {
        runs.push((cursor..range.end, HighlightStyle::default()));
    }
    runs
}

fn semantic_name(scope: Scope, markdown: bool) -> Option<&'static str> {
    let scope = scope.build_string();
    // Other grammars, including reStructuredText, use the same markup prefixes.
    if markdown && let Some(name) = markup_name(&scope) {
        return Some(name);
    }
    let name = if scope.starts_with("comment") {
        "comment"
    } else if scope.starts_with("constant.character.escape") {
        "string.escape"
    } else if scope.starts_with("string") {
        "string"
    } else if scope.starts_with("constant.numeric") {
        "number"
    } else if scope.starts_with("constant.language.boolean") {
        "boolean"
    } else if scope.starts_with("keyword.operator") {
        "operator"
    } else if scope.starts_with("keyword") || scope.starts_with("storage") {
        "keyword"
    } else if scope.starts_with("entity.name.function") || scope.starts_with("support.function") {
        "function"
    } else if scope.starts_with("entity.name.type")
        || scope.starts_with("entity.name.class")
        || scope.starts_with("support.type")
    {
        "type"
    } else if scope.starts_with("variable") {
        "variable"
    } else if scope.starts_with("constant") {
        "constant"
    } else if scope.starts_with("punctuation") {
        "punctuation"
    } else {
        return None;
    };
    Some(name)
}

/// HERDR: Markdown's scopes, so a Markdown editor shows its structure. A marker
/// (`#`, `**`, a list bullet) takes its construct's name rather than
/// `punctuation`, the way VS Code colors it. Lists and links name only their
/// marker and URL: the list item's own text stays plain.
fn markup_name(scope: &str) -> Option<&'static str> {
    const NAMES: &[(&[&str], &str)] = &[
        (
            &["markup.heading", "punctuation.definition.heading"],
            "heading",
        ),
        (&["markup.bold", "punctuation.definition.bold"], "strong"),
        (
            &["markup.italic", "punctuation.definition.italic"],
            "emphasis",
        ),
        (&["markup.raw", "punctuation.definition.raw"], "code"),
        (
            &["markup.quote", "punctuation.definition.blockquote"],
            "quote",
        ),
        (
            &[
                "markup.list.numbered.bullet",
                "markup.list.unnumbered.bullet",
                "punctuation.definition.list_item",
            ],
            "list",
        ),
        (
            &[
                "markup.underline.link",
                "punctuation.separator.path.markdown",
            ],
            "link",
        ),
    ];
    NAMES
        .iter()
        .find(|(prefixes, _)| prefixes.iter().any(|prefix| scope.starts_with(prefix)))
        .map(|(_, name)| *name)
}

/// HERDR: a Markdown name a mod gave no color takes the color of a code name,
/// so a mod that themes `keyword`, `string` and `comment` themes Markdown too.
fn markup_fallback(root: &str) -> Option<&'static str> {
    Some(match root {
        "heading" | "strong" | "list" => "keyword",
        "code" => "string",
        "quote" => "comment",
        "link" => "function",
        _ => return None,
    })
}

fn brace_fold_ranges(text: &str) -> Vec<FoldRange> {
    let mut starts = Vec::new();
    let mut ranges = Vec::new();

    for (line_number, line) in text.lines().enumerate() {
        let mut chars = line.chars().peekable();
        let mut quoted = false;
        let mut escaped = false;
        while let Some(character) = chars.next() {
            if !quoted && character == '/' && chars.peek() == Some(&'/') {
                break;
            }
            if character == '"' && !escaped {
                quoted = !quoted;
            } else if !quoted && character == '{' {
                starts.push(line_number);
            } else if !quoted && character == '}' {
                if let Some(start_line) = starts.pop() {
                    if start_line < line_number {
                        ranges.push(FoldRange::new(start_line, line_number));
                    }
                }
            }
            escaped = quoted && character == '\\' && !escaped;
            if character != '\\' {
                escaped = false;
            }
        }
    }
    ranges
}

/// HERDR: semantic overrides fall back to readable, dark-editor defaults.
#[derive(Default)]
pub(crate) struct SyntaxStyles(pub std::collections::HashMap<String, gpui::Hsla>);

impl HighlightStyleResolver for SyntaxStyles {
    fn style(&self, name: &str) -> Option<HighlightStyle> {
        let root = name.split('.').next()?;
        let fallback = markup_fallback(root);
        let color = self
            .0
            .get(name)
            .or_else(|| self.0.get(root))
            .or_else(|| fallback.and_then(|fallback| self.0.get(fallback)))
            .copied()
            .or_else(|| {
                let rgb = match fallback.unwrap_or(root) {
                    "comment" => 0x7f848e,
                    "string" => 0x98c379,
                    "number" => 0xd19a66,
                    "keyword" => 0xc678dd,
                    "boolean" | "constant" => 0xe5c07b,
                    "function" => 0x61afef,
                    "type" => 0xe5c07b,
                    "operator" => 0x56b6c2,
                    // Unclassified identifiers and punctuation follow the theme foreground.
                    _ => return None,
                };
                Some(gpui::rgb(rgb).into())
            });
        let font_weight = matches!(root, "heading" | "strong").then_some(gpui::FontWeight::BOLD);
        let font_style = (root == "emphasis").then_some(gpui::FontStyle::Italic);
        (color.is_some() || font_weight.is_some() || font_style.is_some()).then(|| HighlightStyle {
            color,
            font_weight,
            font_style,
            ..Default::default()
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolved_styles_cover_the_requested_range_without_gaps() {
        let runs = resolve_styles(
            &[(2..4, "keyword"), (6..8, "string")],
            &(0..10),
            &SyntaxStyles::default(),
        );
        let ranges: Vec<_> = runs.into_iter().map(|(range, _)| range).collect();
        assert_eq!(ranges, vec![0..2, 2..4, 4..6, 6..8, 8..10]);
    }

    #[test]
    fn semantic_overrides_and_nested_names_resolve() {
        let color = gpui::rgb(0xc678dd).into();
        let styles = SyntaxStyles(HashMap::from([("string".into(), color)]));
        assert_eq!(styles.style("string.escape").unwrap().color, Some(color));
        assert!(styles.style("keyword").is_some());
        assert!(find_syntax("rust").is_some());
        assert!(find_syntax("rs").is_some());
        assert!(find_syntax("unknown-language").is_none());
    }

    /// HERDR 한국어 판: syntect 를 바꾸고 묶음을 다시 만들지 않으면 여기서 걸립니다.
    #[test]
    fn the_bundled_syntaxes_match_this_syntect() {
        assert!(bundled_syntaxes().unwrap().syntaxes().len() > 200);
    }

    fn highlight_names<'a>(language: &str, text: &'a str) -> Vec<(&'a str, &'static str)> {
        let mut highlighter = SyntectHighlighter::new(language).unwrap();
        highlighter.reparse(text);
        highlighter
            .highlights
            .into_iter()
            .map(|(range, name)| (text[range].trim(), name))
            .filter(|(text, _)| !text.is_empty())
            .collect()
    }

    // HERDR 한국어 판: 많이 쓰는 언어마다 주석 · 문자열 · 키워드 중 하나 이상이 칠해지는지 봅니다.
    // 편집기는 파일 이름을 그대로 넘기기도 하므로 이름(`Dockerfile.lambda`)으로도 찾습니다.
    #[test]
    fn common_languages_and_file_names_are_colored() {
        let cases: &[(&str, &str, &str)] = &[
            ("Dockerfile", "# base\nFROM node:26 AS web\nRUN npm ci\n", "keyword"),
            ("Dockerfile.lambda", "FROM python:3.14\nCOPY app/ /srv\n", "keyword"),
            ("tf", "resource \"aws_s3_bucket\" \"b\" {\n  bucket = \"x\" # note\n}\n", "string"),
            ("tfvars", "region = \"ap-northeast-2\"\n", "string"),
            ("hcl", "locals {\n  a = \"b\"\n}\n", "string"),
            ("ts", "const n: number = 1; // c\n", "keyword"),
            ("tsx", "export function A() { return <div className=\"a\" />; }\n", "keyword"),
            ("js", "const a = 'x';\n", "keyword"),
            ("mjs", "import x from 'y';\n", "keyword"),
            ("py", "def f():\n    return 'x'  # c\n", "keyword"),
            ("java", "public class A { String s = \"x\"; }\n", "keyword"),
            ("yaml", "a: 'x' # c\n", "comment"),
            (".gitlab-ci.yml", "build:\n  script: [\"make\"] # c\n", "comment"),
            ("json", "{\"a\": 1}\n", "number"),
            ("sh", "if [ -f x ]; then echo 'y'; fi\n", "keyword"),
            ("go", "package main\nfunc main() {}\n", "keyword"),
            ("rs", "fn main() { let s = \"x\"; }\n", "keyword"),
            ("kt", "fun main() { val s = \"x\" }\n", "keyword"),
            ("swift", "let s = \"x\"\n", "keyword"),
            ("rb", "def f; 'x'; end\n", "keyword"),
            ("php", "<?php function f() { return 'x'; }\n", "keyword"),
            ("lua", "local s = 'x' -- c\n", "keyword"),
            ("toml", "[a]\nb = \"x\" # c\n", "string"),
            ("sql", "SELECT 'x' FROM t;\n", "keyword"),
            ("properties", "# c\na=b\n", "comment"),
            ("groovy", "def s = 'x'\n", "keyword"),
            ("Jenkinsfile", "def s = 'x'\n", "keyword"),
            ("Containerfile", "FROM alpine\n", "keyword"),
            ("mts", "const n: number = 1;\n", "keyword"),
            ("Makefile", "all:\n\techo 'x' # c\n", "comment"),
            ("xml", "<a b=\"c\"/>\n", "string"),
            ("css", "a { color: red; } /* c */\n", "comment"),
            ("c", "int main() { return 0; }\n", "keyword"),
            ("cpp", "int main() { return 0; }\n", "keyword"),
            ("env", "A=\"b\" # c\n", "comment"),
        ];
        let mut missing = Vec::new();
        for (language, text, expected) in cases {
            if find_syntax(language).is_none() {
                missing.push(format!("{language}: no syntax"));
                continue;
            }
            let names = highlight_names(language, text);
            if !names.iter().any(|(_, name)| name == expected) {
                missing.push(format!("{language}: no {expected} in {names:?}"));
            }
        }
        assert!(missing.is_empty(), "{missing:#?}");
    }

    #[test]
    fn js_highlighter_does_not_hang_on_arrow_function_near_stack_limit() {
        let text = format!("{}\n() => 1;\n{}", "{".repeat(94), "}".repeat(94));
        let mut highlighter = SyntectHighlighter::new("js").unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            highlighter.reparse(&text);
            highlighter.reparse("const answer = 42;");
            tx.send(highlighter.highlights).unwrap();
        });
        let highlights = rx.recv_timeout(std::time::Duration::from_secs(30)).unwrap();
        assert!(highlights.contains(&(15..17, "number")));
    }

    #[test]
    fn over_budget_line_is_plain_and_next_line_starts_fresh() {
        let text = format!(
            "/*\n*/{}\nconst answer = 42;",
            ";".repeat(MAX_TOKENS_PER_LINE)
        );
        let mut expected = highlight_names("js", "/*\n");
        expected.extend(highlight_names("js", "const answer = 42;"));
        assert_eq!(highlight_names("js", &text), expected);
    }

    #[test]
    fn normal_code_keeps_its_highlights() {
        for (language, text, keyword) in [
            ("js", "const answer = 42;", "const"),
            ("rs", "let answer = 42;", "let"),
        ] {
            let names = highlight_names(language, text);
            assert!(names.contains(&(keyword, "keyword")), "{names:?}");
            assert!(names.contains(&("42", "number")), "{names:?}");
        }
    }

    /// HERDR 한국어 판: bat 의 Markdown 은 짝 없는 백틱 뒤의 문단 하나까지 인용으로 보고, 그다음 빈 줄에서 끝냅니다.
    #[test]
    fn markdown_quote_ends_after_unmatched_backtick() {
        let text = "> a stray ` backtick\n\nnext\n\nplain text\n";
        let mut highlighter = SyntectHighlighter::new("md").unwrap();
        highlighter.reparse(text);
        let plain = text.find("plain text").unwrap();
        assert!(
            highlighter
                .highlights
                .iter()
                .all(|(range, _)| range.end <= plain),
            "{:?}",
            highlighter.highlights
        );
    }

    #[test]
    fn markdown_links_include_url_escapes() {
        for url in [
            "https://example.org/a%20b",
            "https://example.org/a/b?q=a%20b",
        ] {
            let text = format!("[x]({url})");
            let names = highlight_names("md", &text);
            assert!(names.contains(&(url, "link")), "{names:?}");
        }
    }

    #[test]
    fn markdown_shows_its_structure() {
        let text =
            "# Title\n\n- item with `code` and **bold** and *it*\n\n> quote\n\n[x](http://x)\n";
        let names = highlight_names("markdown", text);
        assert_eq!(highlight_names("md", text), names);
        for expected in [
            ("#", "heading"),
            ("Title", "heading"),
            ("-", "list"),
            ("`", "code"),
            ("code", "code"),
            ("**", "strong"),
            ("bold", "strong"),
            ("it", "emphasis"),
            ("quote", "quote"),
            ("http://x", "link"),
        ] {
            assert!(names.contains(&expected), "{expected:?} not in {names:?}");
        }
        assert!(!names.iter().any(|(text, _)| text.contains("item with")));
    }

    #[test]
    fn restructuredtext_keeps_its_existing_syntax() {
        let names = highlight_names("rst", "**strong** and *emphasis* and ``literal``.\n");
        assert!(names.contains(&("**", "punctuation")), "{names:?}");
        assert!(
            !names
                .iter()
                .any(|(text, _)| matches!(*text, "strong" | "emphasis" | "literal")),
            "{names:?}"
        );
    }

    #[test]
    fn markdown_names_follow_code_colors_and_set_weight() {
        let keyword = gpui::rgb(0x112233).into();
        let heading = gpui::rgb(0x445566).into();
        let styles = SyntaxStyles(HashMap::from([("keyword".into(), keyword)]));
        let style = styles.style("heading").unwrap();
        assert_eq!(style.color, Some(keyword));
        assert_eq!(style.font_weight, Some(gpui::FontWeight::BOLD));
        assert_eq!(
            styles.style("emphasis").unwrap().font_style,
            Some(gpui::FontStyle::Italic)
        );
        assert!(styles.style("code").unwrap().color.is_some());

        let styles = SyntaxStyles(HashMap::from([
            ("keyword".into(), keyword),
            ("heading".into(), heading),
        ]));
        assert_eq!(styles.style("heading").unwrap().color, Some(heading));
    }
}

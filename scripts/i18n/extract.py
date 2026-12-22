"""화면 글자 후보 추출(한국어 사전 점검용).

defaults/mods · defaults/frame 의 JS 문자열과 src · crates/herdr-shell 의 Rust 문자열에서
화면에 나올 만한 글자를 뽑습니다. 주석은 건너뛰고, JS 템플릿 문자열의 ${...} 는 {} 로 바꿉니다.

  python3 -I scripts/i18n/extract.py [저장소 경로] > 후보.json

출력: {"글자": ["파일:줄", ...]}
check.py 가 이 함수를 가져다 씁니다.
"""
import re, sys, json, os
def scan(src):
    """(문자열, 시작 위치, 종류) 를 냅니다. 종류: q(따옴표) t(템플릿)"""
    i, n = 0, len(src)
    out = []
    def template(i):
        # src[i] == '`' 다음부터 읽어 (본문, 끝 위치) 를 냄. ${ } 안은 재귀로 문자열을 뽑음
        buf = []; i += 1
        while i < n:
            c = src[i]
            if c == "\\": buf.append(src[i:i+2]); i += 2; continue
            if c == "`": return "".join(buf), i + 1
            if c == "$" and i + 1 < n and src[i+1] == "{":
                j = expr(i + 2); buf.append("{}"); i = j; continue
            buf.append(c); i += 1
        return "".join(buf), n
    def expr(i):
        depth = 1
        while i < n and depth:
            c = src[i]
            if c in "\"'":
                s, j = quoted(i); out.append((s, i, "q")); i = j; continue
            if c == "`":
                s, j = template(i); out.append((s, i, "t")); i = j; continue
            if c == "{": depth += 1
            elif c == "}": depth -= 1
            i += 1
        return i
    def quoted(i):
        q = src[i]; j = i + 1; buf = []
        while j < n and src[j] != q and src[j] != "\n":
            if src[j] == "\\": buf.append(src[j:j+2]); j += 2; continue
            buf.append(src[j]); j += 1
        return "".join(buf), j + 1
    while i < n:
        c = src[i]
        if src.startswith("//", i):
            i = src.find("\n", i); i = n if i < 0 else i; continue
        if src.startswith("/*", i):
            j = src.find("*/", i + 2); i = n if j < 0 else j + 2; continue
        if c in "\"'":
            s, j = quoted(i); out.append((s, i, "q")); i = j; continue
        if c == "`":
            s, j = template(i); out.append((s, i, "t")); i = j; continue
        if c == "/" :
            # 정규식 리터럴 대략 건너뛰기: 앞이 ( , = : [ ! & | ? { } ; 이면
            k = i - 1
            while k >= 0 and src[k] in " \t": k -= 1
            if k < 0 or src[k] in "(,=:[!&|?{};\n":
                j = i + 1
                while j < n and src[j] != "/" and src[j] != "\n":
                    if src[j] == "\\": j += 1
                    elif src[j] == "[":
                        while j < n and src[j] != "]": j += 1
                    j += 1
                i = j + 1; continue
        i += 1
    return out
JS_ESC = re.compile(r"\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)", re.S)

def unescape(s):
    """JS 문자열 이스케이프(\\u201c, \\n, \\` 등)를 실제 글자로 바꿉니다."""
    def one(m):
        e = m.group(1)
        if e.startswith("u{"): return chr(int(e[2:-1], 16))
        if e[0] == "u" and len(e) == 5: return chr(int(e[1:], 16))
        if e[0] == "x" and len(e) == 3: return chr(int(e[1:], 16))
        return {"n": "\n", "t": "\t", "r": "\r", "0": "\0"}.get(e, e)
    return JS_ESC.sub(one, s)

def plausible(s):
    t = s.replace("{}", "")
    if not re.search(r"[A-Za-z]{2,}", t): return False
    if re.fullmatch(r"[a-z0-9_.\-/:#@*{}]+", s): return False
    # 색상 코드. "Added" 처럼 16진수 글자로만 된 낱말은 남깁니다
    if re.fullmatch(r"#[0-9a-fA-F]{3,8}", s) or (re.fullmatch(r"[0-9a-fA-F]{6,8}", s) and re.search(r"\d", s)): return False
    if s.startswith(("http", "mods/", "frame/", "./", "../", "~/", "{}/")): return False
    if " " not in s and re.search(r"\.(svg|png|json|js|md|toml)$", s): return False
    if re.fullmatch(r"[a-z]+(\.[a-z_]+)+( \{\})*", s): return False
    if re.fullmatch(r"(ctrl|cmd|alt|shift|super|secondary)[-+].*", s, re.I): return False
    if re.fullmatch(r"[A-Z0-9_]+", s) and "_" in s: return False
    return True
# 모듈의 끝은 줄 맨 앞의 } 가운데 뒤에 다른 Rust 항목이나 파일 끝이 오는 것입니다(시험 안 예시 코드에도 줄 맨 앞의 } 가 있음).
TESTS = re.compile(r"^#\[cfg\((?:all\()?test\b[^\n]*\]\s*\nmod \w+ \{.*?^\}(?=\s*(?:\Z|^(?:#\[|//|(?:pub(?:\(\w+\))? )?(?:fn|impl|struct|enum|mod|use|trait|type|unsafe) )))", re.M | re.S)

def without_tests(src):
    """시험 모듈(#[cfg(test)] mod …)만 줄 번호를 지키며 비웁니다. 시험 모듈이 파일 가운데 있으면(src/setup.rs) 그 뒤의 글도 봅니다."""
    return TESTS.sub(lambda m: "\n" * m.group(0).count("\n"), src)

RUST_STR = re.compile(r'"((?:[^"\\\n]|\\.)*)"')

def rust_strings(src):
    """Rust 소스의 문자열(주석 · 시험 모듈 제외). format! 의 {..} 는 {} 로."""
    src = without_tests(src)
    out = []
    for m in RUST_STR.finditer(src):
        line = src[src.rfind("\n", 0, m.start()) + 1: m.start()]
        if "//" in line: continue
        s = re.sub(r"\{[a-zA-Z0-9_:.?#]*\}", "{}", m.group(1).replace("{{", "\x00").replace("}}", "\x01"))
        out.append((s.replace("\x00", "{").replace("\x01", "}"), m.start()))
    return out

def page_strings(src):
    """브라우저로 보기 화면의 번역할 글 [(글, 위치)]: T("…") 글과, <script> · <style> · 주석 밖 HTML 의 글 · placeholder · title · aria-label 입니다."""
    unescape = lambda t: t.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", '"').replace("&#39;", "'").replace("&amp;", "&")
    out = []
    for m in re.finditer(r'\bT\("((?:[^"\\]|\\.)*)"', src):
        try: out.append((json.loads('"' + m.group(1) + '"'), m.start()))
        except ValueError: pass
    # 빼는 구간은 같은 길이의 빈칸으로 바꿔 위치(줄 번호)를 지킵니다.
    markup = re.sub(r"(?s)<script\b.*?</script>|<style\b.*?</style>|<!--.*?-->", lambda m: re.sub(r"[^\n]", " ", m.group(0)), src)
    for m in re.finditer(r">([^<>]+)<", markup):
        t = m.group(1).strip()
        if any(c.isalpha() for c in t): out.append((unescape(t), m.start(1)))
    for m in re.finditer(r'\b(?:placeholder|title|aria-label)="([^"]*)"', markup):
        if any(c.isalpha() for c in m.group(1)): out.append((unescape(m.group(1)), m.start(1)))
    return out


def extract(root, win98=False, raw=None):
    """화면 글자 후보 {글자: [위치]}. raw 에 set 을 넘기면 거르기 전 문자열도 모두 담습니다."""
    out = {}
    def add(s, f, src, pos):
        s = s.strip()
        if raw is not None and s: raw.add(s)
        if not s or not plausible(s): return
        out.setdefault(s, []).append(f"{os.path.relpath(f, root)}:{src.count(chr(10), 0, pos) + 1}")
    for base in ("defaults/mods", "defaults/frame"):
        for dp, dn, fn in os.walk(os.path.join(root, base)):
            if not win98 and "/win98" in dp: continue
            # vendor: 같이 넣은 공개 라이브러리, file-editor/pages: 윈도우의 Edge 안에서 문서를 그리는 스크립트(앱 화면의 글자가 아님)
            dn[:] = [d for d in dn if d != "vendor" and not (d == "pages" and os.path.basename(dp) == "file-editor")]
            for f in sorted(fn):
                if not f.endswith((".js", ".mjs")): continue
                path = os.path.join(dp, f)
                # chat/reasons.js 는 Claude Code 의 영어 원문 꼴과 그 한국어 문장을 담은 파일이라 사전을 지나지 않습니다
                if os.path.relpath(path, root) == os.path.join("defaults", "mods", "chat", "reasons.js"): continue
                src = open(path, encoding="utf-8").read()
                for s, pos, kind in scan(src):
                    line = src[src.rfind("\n", 0, pos) + 1: src.find("\n", pos)]
                    if line.lstrip().startswith("import "): continue
                    add(unescape(s), path, src, pos)
    # HERDR 한국어 판: 브라우저로 보기 화면(src/phone/page.html). 앱이 화면을 줄 때 이 글들을 사전으로 옮깁니다(src/phone.rs 의 page_strings 와 같은 규칙).
    page = os.path.join(root, "src/phone/page.html")
    if os.path.exists(page):
        src = open(page, encoding="utf-8").read()
        for s, pos in page_strings(src):
            out.setdefault(s, []).append(f"src/phone/page.html:{src.count(chr(10), 0, pos) + 1}")
    # 레이아웃 옵션(defaults/layouts/*.json 의 options). 설정 › 화면에 이름 · 설명 · 고르는 값이 나옵니다
    lay = os.path.join(root, "defaults/layouts")
    for f in sorted(os.listdir(lay)) if os.path.isdir(lay) else []:
        if not f.endswith(".json") or (not win98 and f.startswith("win98")): continue
        opts = json.load(open(os.path.join(lay, f), encoding="utf-8")).get("options", {})
        for key, o in opts.items():
            here = f"defaults/layouts/{f} ({key})"
            for s in [o.get("label"), o.get("description")] + [c.get("label") for c in o.get("choices", [])]:
                if isinstance(s, str) and plausible(s.strip()): out.setdefault(s.strip(), []).append(here)
    # Rust 의 화면 글자.
    # 알림 · 확인 창(title · body · confirm · layout_notice)은 토스트 모드를 거쳐 사전을 지납니다(src/window.rs 등 세 파일).
    # Rust 가 직접 그리는 글자는 translate_text 로 감싸야 사전을 지나고(src 전체), 감싸지 않은 것은 rust_bypass 가 잡습니다.
    ui = re.compile(r'(?:"(?:title|body)"\s*:\s*(?:format!\(\s*)?|\.confirm\(\s*|Err\(|then_some\(|format!\(|'
                    r'layout_notice\(\s*(?:"(?:[^"\\]|\\.)*"\s*,\s*&?(?:format!\(\s*)?)?|'
                    r'\|\|\s*|\{\s*(?="(?:[^"\\]|\\.)*"\s*\}))"((?:[^"\\]|\\.)*)"')
    drawn = re.compile(r'translate_text\(\s*&?(?:format!\(\s*)?"((?:[^"\\]|\\.)*)"')
    for f in rust_files(root):
        rel = os.path.relpath(f, root)
        src = open(f, encoding="utf-8").read()
        src = without_tests(src)
        toasts = ui.finditer(src) if rel in ("src/window.rs", "src/terminal.rs", "src/terminal/drag_paths.rs") else ()
        for m in [*toasts, *drawn.finditer(src)]:
            s = re.sub(r"\{[a-zA-Z0-9_:.?#]*\}", "{}", m.group(1)).replace("\\u{2014}", "—").replace("\\n", "\n").strip()
            # 감싼 글자는 모두, 알림 쪽은 로그 · 내부 오류(소문자 시작)를 빼고 사람에게 보이는 문장만
            if m.re is drawn and re.search(r"[A-Za-z]{2,}", s) and s != "[{}]" or \
               s and (s[0].isupper() or s.startswith(("{} ", "herdr-core "))) and re.search(r"[a-z]{3,} [a-z]|^\{\} [a-z]+$", s) or s in ("Close space?", "An agent"):
                out.setdefault(s, []).append(f"{rel}:{src.count(chr(10), 0, m.start()) + 1}")
    # HERDR 한국어 판: Rust 가 crate::i18n::tr · trf 와 설치 안내 창의 both(두 언어 같이)로 옮기는 글(브라우저로 보기 서버 · 대화 중계의 안내 · 오류)입니다.
    called = re.compile(r'\b(?:trf?|both)\(\s*"((?:[^"\\]|\\.)*)"')
    for f in rust_files(root):
        rel = os.path.relpath(f, root)
        if rel == "src/macos.rs": continue
        src = open(f, encoding="utf-8").read()
        src = without_tests(src)
        src = re.sub(r"(?m)^\s*//.*$", "", src)  # 주석 줄의 예시는 빼되 줄 번호는 지킵니다
        for m in called.finditer(src):
            s = m.group(1).replace('\\"', '"').replace("\\n", "\n").replace("\\\\", "\\")
            out.setdefault(s, []).append(f"{rel}:{src.count(chr(10), 0, m.start()) + 1}")
    for s in ("Restart", "What changed", "Open Updates"):
        out.setdefault(s, []).append("src/window.rs (render_update_pill)")
    # macOS 메뉴 막대(src/macos.rs). 사전을 거치는 것은 command(...) · tr(...) 의 글자입니다
    path = os.path.join(root, "src/macos.rs")
    if os.path.exists(path):
        src = open(path, encoding="utf-8").read()
        src = without_tests(src)
        for m in re.finditer(r'\b(?:command|tr)\(\s*"([^"]+)"', src):
            out.setdefault(m.group(1), []).append(f"src/macos.rs:{src.count(chr(10), 0, m.start()) + 1}")
    # 단축키 도움말(defaults/mods/help 의 label)은 keys.json 의 동작 이름으로 글자를 만듭니다.
    for f in ("defaults/keys.json", "defaults/keys.macos.json"):
        path = os.path.join(root, f)
        if not os.path.exists(path): continue
        for section in json.load(open(path, encoding="utf-8")).values():
            for action in section.values():
                if not isinstance(action, str): continue
                if action.startswith("send:"): label = "type " + json.dumps(action[5:])
                else:
                    name, _, arg = action.partition(":")
                    label = re.sub(r"[._]", " ", name) + (" " + arg if arg else "")
                out.setdefault(label, []).append(f"{f} ({action})")
    return out

def extract_mods(mods_dir, shipped, raw=None):
    """따로 설치한 모드(Power Tools 등)의 화면 글자 후보 {글자: [위치]}입니다.
    mods_dir 아래에서 기본 모드(shipped)에 없는 이름의 폴더만 봅니다. .js 와 .mjs 를 보고, 시험 파일(*.test.mjs)은 뺍니다."""
    out = {}
    for name in sorted(os.listdir(mods_dir)) if os.path.isdir(mods_dir) else []:
        top = os.path.join(mods_dir, name)
        if name in shipped or not os.path.isdir(top): continue
        for dp, dn, fn in os.walk(top):
            dn[:] = [d for d in dn if d not in ("node_modules", "vendor")]  # vendor: 같이 넣은 공개 라이브러리
            for f in sorted(fn):
                if not f.endswith((".js", ".mjs")) or f.endswith(".test.mjs"): continue
                path = os.path.join(dp, f); src = open(path, encoding="utf-8").read()
                for s, pos, kind in scan(src):
                    line = src[src.rfind("\n", 0, pos) + 1: src.find("\n", pos)]
                    if line.lstrip().startswith("import "): continue
                    s = unescape(s).strip()
                    if raw is not None and s: raw.add(s)
                    if not s or not plausible(s): continue
                    out.setdefault(s, []).append(f"{os.path.relpath(path, mods_dir)}:{src.count(chr(10), 0, pos) + 1}")
    return out


def extract_rust(root):
    """Rust 쪽 화면 글자 후보. 대부분 로그 · 오류라 사전에 남은 항목이 아직 쓰이는지 볼 때만 씁니다."""
    out = {}
    for base in ("src", "crates/herdr-shell/src"):
        for dp, dn, fn in os.walk(os.path.join(root, base)):
            for f in sorted(fn):
                if not f.endswith(".rs"): continue
                path = os.path.join(dp, f); src = open(path, encoding="utf-8").read()
                for s, pos in rust_strings(src):
                    s = s.strip()
                    if s and re.search(r"[A-Za-z]{2,}", s):
                        out.setdefault(s, []).append(f"{os.path.relpath(path, root)}:{src.count(chr(10), 0, pos) + 1}")
    return out

def rust_files(root):
    """src 아래 Rust 파일(시험 파일 · tests 폴더 제외)."""
    for dp, dn, fn in sorted(os.walk(os.path.join(root, "src"))):
        if os.path.basename(dp) == "tests": continue
        for f in sorted(fn):
            if f.endswith(".rs") and "test" not in f: yield os.path.join(dp, f)

def rust_bypass(root):
    """Rust 가 사전을 거치지 않고 바로 그리는 글자: .child("…") · .child(format!("…")). translate_text 로 감싸야 합니다."""
    out = []
    rx = re.compile(r'\.child\(\s*(?:format!\(\s*)?"((?:[^"\\]|\\.)*)"')
    for path in rust_files(root):
        src = open(path, encoding="utf-8").read()
        src = without_tests(src)
        for m in rx.finditer(src):
            line = src[src.rfind("\n", 0, m.start()) + 1: m.start()]
            if "//" in line: continue
            if re.search(r"[A-Za-z]{2,}", m.group(1)):
                out.append((m.group(1), f"{os.path.relpath(path, root)}:{src.count(chr(10), 0, m.start()) + 1}"))
    return out

if __name__ == "__main__":
    root = sys.argv[1] if len(sys.argv) > 1 else "."
    json.dump(extract(root), sys.stdout, ensure_ascii=False, indent=1)

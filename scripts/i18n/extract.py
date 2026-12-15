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
RUST_STR = re.compile(r'"((?:[^"\\\n]|\\.)*)"')

def rust_strings(src):
    """Rust 소스의 문자열(주석 · 시험 모듈 제외). format! 의 {..} 는 {} 로."""
    cut = re.search(r"^#\[cfg\(test\)\]\s*\nmod tests", src, re.M)
    if cut: src = src[:cut.start()]
    out = []
    for m in RUST_STR.finditer(src):
        line = src[src.rfind("\n", 0, m.start()) + 1: m.start()]
        if "//" in line: continue
        s = re.sub(r"\{[a-zA-Z0-9_:.?#]*\}", "{}", m.group(1).replace("{{", "\x00").replace("}}", "\x01"))
        out.append((s.replace("\x00", "{").replace("\x01", "}"), m.start()))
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
            for f in sorted(fn):
                if not f.endswith(".js"): continue
                path = os.path.join(dp, f); src = open(path, encoding="utf-8").read()
                for s, pos, kind in scan(src):
                    line = src[src.rfind("\n", 0, pos) + 1: src.find("\n", pos)]
                    if line.lstrip().startswith("import "): continue
                    add(unescape(s), path, src, pos)
    # 레이아웃 옵션(defaults/layouts/*.json 의 options). 설정 › 화면에 이름 · 설명 · 고르는 값이 나옵니다
    lay = os.path.join(root, "defaults/layouts")
    for f in sorted(os.listdir(lay)) if os.path.isdir(lay) else []:
        if not f.endswith(".json") or (not win98 and f.startswith("win98")): continue
        opts = json.load(open(os.path.join(lay, f), encoding="utf-8")).get("options", {})
        for key, o in opts.items():
            here = f"defaults/layouts/{f} ({key})"
            for s in [o.get("label"), o.get("description")] + [c.get("label") for c in o.get("choices", [])]:
                if isinstance(s, str) and plausible(s.strip()): out.setdefault(s.strip(), []).append(here)
    # Rust 가 띄우는 알림 · 확인 창(src/window.rs, src/terminal/drag_paths.rs). 토스트 모드를 거쳐 그려집니다
    ui = re.compile(r'(?:"(?:title|body)"\s*:\s*(?:format!\(\s*)?|\.confirm\(\s*|Err\(|then_some\(|format!\()"((?:[^"\\]|\\.)*)"')
    for f in ("src/window.rs", "src/terminal/drag_paths.rs"):
        path = os.path.join(root, f)
        if not os.path.exists(path): continue
        src = open(path, encoding="utf-8").read()
        cut = re.search(r"^#\[cfg\(test\)\]\s*\nmod tests", src, re.M)
        if cut: src = src[:cut.start()]
        for m in ui.finditer(src):
            s = re.sub(r"\{[a-zA-Z0-9_:.?#]*\}", "{}", m.group(1)).replace("\\u{2014}", "\u2014").replace("\\n", "\n").strip()
            # 로그 · 내부 오류(소문자 시작)는 빼고, 사람에게 보이는 문장만
            if s and (s[0].isupper() or s.startswith(("{} ", "herdr-core "))) and re.search(r"[a-z]{3,} [a-z]|^\{\} [a-z]+$", s) or s == "Close space?":
                out.setdefault(s, []).append(f"{f}:{src.count(chr(10), 0, m.start()) + 1}")
    for s in ("Restart", "What changed", "Open Updates"):
        out.setdefault(s, []).append("src/window.rs (render_update_pill)")
    # macOS 메뉴 막대(src/macos.rs). 사전을 거치는 것은 command(...) · tr(...) 의 글자입니다
    path = os.path.join(root, "src/macos.rs")
    if os.path.exists(path):
        src = open(path, encoding="utf-8").read()
        cut = re.search(r"^#\[cfg\(test\)\]\s*\nmod tests", src, re.M)
        if cut: src = src[:cut.start()]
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

if __name__ == "__main__":
    root = sys.argv[1] if len(sys.argv) > 1 else "."
    json.dump(extract(root), sys.stdout, ensure_ascii=False, indent=1)

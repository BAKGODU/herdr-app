"""화면 언어 사전(defaults/i18n/<코드>.json, 기본 ko) 점검.

원본을 병합한 뒤 돌려 무엇을 번역해야 하는지 봅니다.

  python3 -I scripts/i18n/check.py                 # 저장소 루트에서(한국어)
  python3 -I scripts/i18n/check.py --lang ja       # 다른 언어(defaults/i18n/ja.json)
  python3 -I scripts/i18n/check.py --seen 수집.txt   # 실행 중 모은 글자도 함께 봄
  python3 -I scripts/i18n/check.py --mods ~/.config/herdr-app/mods          # 따로 설치한 모드도 봄
  python3 -I scripts/i18n/check.py --mods ~/.config/herdr-app/mods --save   # 그 글자 목록(ko.mods.txt)을 새로 씀

보는 것
  빠진 글자  mod · frame 코드의 화면 글자 중 사전 · 제외 목록에 없는 것
  안 쓰는 항목  사전에 있지만 코드에서 사라진 것(원본이 글자를 바꿨을 때)
  번역 점검  틀 자리 수가 다른 것, 번역문이 영어 그대로인 것, 금지 표기
  실행 중 빠진 글자  HERDR_I18N_DUMP 로 모은 파일(--seen)에서 아직 없는 것
  조립 글자  ko.samples.txt 의 화면 예시(코드가 조각을 이어 만드는 글자)가 한글로 바뀌는지

같이 쓰는 파일(scripts/i18n/, <코드> 는 언어 코드. 그 언어 파일이 없으면 ko 것을 씀)
  <코드>.ignore.txt   번역하지 않는 글자(명령 · 식별자 · 고유 이름 · 조립 글자의 조각)
  <코드>.samples.txt  코드가 조각을 이어 만드는 글자의 화면 예시. 그 틀이 쓰이는 것으로 칩니다
  <코드>.mods.txt     따로 설치하는 모드(Power Tools)의 화면 글자 목록. --mods 없이 돌릴 때 이 목록을 봅니다

조회 규칙은 src/i18n.rs 와 같습니다. 정확 일치 → 대문자 제목 → 틀(글자가 긴 것부터).
틀의 {} 는 아무 글자, {#} 는 숫자에만 맞습니다.
빠진 글자가 있거나 번역 점검에 걸리면 종료 코드 1 을 냅니다.
"""
import json, os, re, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from extract import extract, extract_mods, extract_rust, rust_bypass  # noqa: E402

ROOT = "."
LANG = sys.argv[sys.argv.index("--lang") + 1] if "--lang" in sys.argv else "ko"
TABLE = f"defaults/i18n/{LANG}.json"


def shared_file(kind):
    """언어별 목록 파일입니다. 그 언어 것이 없으면 한국어 것(명령 · 식별자 등은 언어와 상관없음)을 씁니다."""
    own = f"scripts/i18n/{LANG}.{kind}.txt"
    return own if LANG == "ko" or os.path.exists(os.path.join(ROOT, own)) else f"scripts/i18n/ko.{kind}.txt"


IGNORE = shared_file("ignore")
SAMPLES = shared_file("samples")
MODS = f"scripts/i18n/{LANG}.mods.txt"
# 번역문에 그 언어 글자가 있는지 보는 글자 범위입니다. 없는 언어(라틴 문자 등)는 원문과 다른지로만 봅니다.
SCRIPTS = {"ko": r"[가-힣]", "ja": r"[ぁ-んァ-ン一-龯]", "zh": r"[一-龯]", "ru": r"[А-Яа-я]", "uk": r"[А-Яа-яІіЇїЄє]"}
SCRIPT = SCRIPTS.get(LANG.split("-")[0])
# 번역문에 남으면 안 되는 표기: (찾을 글자, 이유). 한국어 판 표기 규칙입니다.
BANNED = [("패널(pane)", "pane 은 창으로 씁니다"), ("—", "em dash 대신 마침표 · 쌍점 · 괄호")] if LANG == "ko" else [("—", "em dash 대신 마침표 · 쌍점 · 괄호")]


def split_holes(key):
    parts, numbers, rest = [], [], key
    while True:
        hits = [(rest.find(h), h, h == "{#}") for h in ("{}", "{#}") if rest.find(h) >= 0]
        if not hits:
            parts.append(rest)
            return parts, numbers
        at, h, number = min(hits)
        parts.append(rest[:at]); numbers.append(number); rest = rest[at + len(h):]


def is_number(s):
    s = s.strip()
    return bool(s) and all(c.isdigit() or c in ",." for c in s) and any(c.isdigit() for c in s)


class Table:
    def __init__(self, d):
        self.exact = d.get("exact", {})
        self.folded = {k.lower(): v for k, v in self.exact.items()}
        self.pieces = d.get("pieces", {})
        # 명령 · 스킬 설명(앞부분 → 번역). 긴 앞부분부터 봅니다
        self.commands = sorted(d.get("commands", {}).items(), key=lambda kv: -len(kv[0].encode()))
        self.patterns = []
        for k, v in d.get("patterns", {}).items():
            parts, numbers = split_holes(k)
            self.patterns.append((parts, numbers, v.replace("{#}", "{}"), k))
        # src/i18n.rs 와 같이 고정 글자의 UTF-8 바이트 길이로, 같으면 사전 순서대로(안정 정렬)
        self.patterns.sort(key=lambda p: -sum(len(x.encode()) for x in p[0]))

    @staticmethod
    def capture(parts, text):
        first, rest = parts[0], parts[1:]
        if not text.startswith(first): return None
        at, out = text[len(first):], []
        for i, part in enumerate(rest):
            if i == len(rest) - 1:
                if not at.endswith(part): return None
                out.append(at[: len(at) - len(part)] if part else at)
            else:
                j = at.find(part)
                if j < 0: return None
                out.append(at[:j]); at = at[j + len(part):]
        return out

    def command_help(self, text):
        """에이전트가 알려 준 명령 · 스킬 설명의 번역입니다. 앞에 붙은 묶음 이름(`(figma) `)은 떼고도 찾습니다."""
        for s in (text, text.split(") ", 1)[1] if text.startswith("(") and ") " in text else None):
            for start, to in self.commands:
                if s and s.startswith(start): return to
        return None

    def lookup(self, text, used=None):
        if text.startswith("command-help: "): return self.command_help(text[len("command-help: "):].lstrip())
        if text in self.exact:
            if used is not None: used.add(("e", text))
            return self.exact[text]
        if re.search(r"[^\W\d_]", text) and text == text.upper() and text.lower() in self.folded:
            return self.folded[text.lower()]
        for parts, numbers, to, key in self.patterns:
            if len(parts) < 2: continue
            found = self.capture(parts, text)
            if found is None: continue
            if any(n and not is_number(p) for p, n in zip(found, numbers)): continue
            if used is not None: used.add(("p", key))
            pieces = iter(found); out = []
            for i, piece in enumerate(to.split("{}")):
                if i:
                    v = next(pieces, "")
                    # 조각 표의 값은 빈 글자일 수도 있습니다(복수형 s → "")
                    out.append(self.pieces[v] if v in self.pieces else (self.lookup(v, used) or v))
                out.append(piece)
            return "".join(out)
        return None

    def translates(self, text, used=None):
        core = text.strip()
        r = self.lookup(core, used)
        return r is not None and r != core


def load_ignore(path):
    exact, regex = set(), []
    if os.path.exists(path):
        for line in open(path, encoding="utf-8"):
            line = line.rstrip("\n")
            if not line.strip() or line.startswith("#"): continue
            if line.startswith("re:"): regex.append(re.compile(line[3:]))
            else: exact.add(line)
    return lambda s: s in exact or any(r.fullmatch(s) for r in regex)


def load_samples(path):
    if not os.path.exists(path): return []
    return [l.rstrip("\n") for l in open(path, encoding="utf-8") if l.strip() and not l.startswith("#")]


def covered(table, s, used=None):
    """틀 자리가 있는 후보는 자리에 여러 값을 넣어 봅니다."""
    if "{}" not in s:
        return table.translates(s, used)
    for fill in ("7", "", "name", "1.2.3"):
        if table.translates(s.replace("{}", fill), used):
            return True
    return False


def main(argv):
    seen = None
    if "--seen" in argv:
        seen = argv[argv.index("--seen") + 1]
    mods_dir = os.path.expanduser(argv[argv.index("--mods") + 1]) if "--mods" in argv else None
    if not os.path.exists(os.path.join(ROOT, TABLE)):
        print(f"{TABLE} 가 없습니다. 언어 파일을 먼저 만듭니다(docs/i18n-ko.md 「다른 언어 더하기」).")
        return 1
    d = json.load(open(os.path.join(ROOT, TABLE), encoding="utf-8"))
    table = Table(d)
    ignored = load_ignore(os.path.join(ROOT, IGNORE))
    raw = set()
    cands = extract(ROOT, raw=raw)
    rust = extract_rust(ROOT)
    used = set()
    problems = 0

    missing = []
    for s, locs in sorted(cands.items(), key=lambda kv: kv[1][0]):
        if ignored(s): continue
        if not covered(table, s, used): missing.append((s, locs[0]))
    print(f"## 빠진 글자 {len(missing)}")
    for s, loc in missing: print(f"- {loc}\t{json.dumps(s, ensure_ascii=False)}")
    problems += len(missing)

    # 따로 설치하는 모드(Power Tools): --mods 면 그 폴더를 읽고, 아니면 ko.mods.txt 목록을 봅니다(한 줄에 JSON 글자 하나)
    shipped = set(os.listdir(os.path.join(ROOT, "defaults/mods")))
    if mods_dir:
        ext = extract_mods(mods_dir, shipped, raw=raw)
        if "--save" in argv:
            keep = sorted(s for s in ext if not ignored(s))
            with open(os.path.join(ROOT, MODS), "w", encoding="utf-8") as f:
                f.write("# 따로 설치하는 모드(Power Tools)의 화면 글자입니다. check.py --mods <모드 폴더> --save 가 다시 씁니다\n")
                f.writelines(json.dumps(s, ensure_ascii=False) + "\n" for s in keep)
    else:
        ext = {}
        if os.path.exists(os.path.join(ROOT, MODS)):
            for line in open(os.path.join(ROOT, MODS), encoding="utf-8"):
                if line.startswith("#") or not line.strip(): continue
                s = json.loads(line); raw.add(s); ext.setdefault(s, []).append(MODS)
    ext_missing = [(s, locs[0]) for s, locs in sorted(ext.items(), key=lambda kv: kv[1][0]) if not ignored(s) and not covered(table, s, used)]
    print(f"\n## 따로 설치한 모드의 빠진 글자 {len(ext_missing)} ({'폴더 ' + mods_dir if mods_dir else MODS})")
    for s, loc in ext_missing: print(f"- {loc}\t{json.dumps(s, ensure_ascii=False)}")
    problems += len(ext_missing)

    seen_lines = []
    if seen and os.path.exists(seen):
        # 새로운 기능의 릴리스 노트 본문(CHANGELOG.md)은 번역하지 않습니다
        notes = open(os.path.join(ROOT, "CHANGELOG.md"), encoding="utf-8").read() if os.path.exists(os.path.join(ROOT, "CHANGELOG.md")) else ""
        notes = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", notes).replace("**", "").replace("`", "")
        for line in open(seen, encoding="utf-8"):
            try: s = json.loads(line)
            except Exception: continue
            seen_lines.append(s)
            if not re.search(r"[A-Za-z]", s) or s.lstrip("• ").strip() in notes: continue
            if ignored(s) or table.translates(s, used): continue
            missing.append((s, "실행 중"))
        rest = [s for s, loc in missing if loc == "실행 중"]
        print(f"\n## 실행 중 빠진 글자 {len(rest)}")
        for s in rest: print(f"- {json.dumps(s, ensure_ascii=False)}")
        problems += len(rest)

    # Rust 가 사전을 거치지 않고 바로 그리는 글자: 사전에 있어도 화면에는 영어로 나옵니다
    bypass = [(s, loc) for s, loc in rust_bypass(ROOT) if not ignored(s)]
    print(f"\n## 사전을 거치지 않는 Rust 글자 {len(bypass)} (herdr_shell::translate_text 로 감쌀 것)")
    for s, loc in bypass: print(f"- {loc}\t{json.dumps(s, ensure_ascii=False)}")
    problems += len(bypass)

    samples = load_samples(os.path.join(ROOT, SAMPLES))
    bad = []
    for s in samples:
        r = table.lookup(s.strip(), used)
        if r is None or (re.search(SCRIPT, r) is None if SCRIPT else r == s.strip()): bad.append((s, r))
    print(f"\n## 조립 글자 {len(bad)} ({SAMPLES} 예시 중 {LANG} 로 안 바뀌는 것)")
    for s, r in bad: print(f"- {json.dumps(s, ensure_ascii=False)} → {json.dumps(r, ensure_ascii=False)}")
    problems += len(bad)

    # 안 쓰는 항목: 코드(JS · Rust) · 조립 예시 · 실행 중 수집 어디에도 걸리지 않은 것
    for s in list(rust) + seen_lines: covered(table, s, used)
    stale_e = [k for k in table.exact if ("e", k) not in used and k not in rust and k not in raw]
    stale_p = [k for *_, k in table.patterns if ("p", k) not in used]
    print(f"\n## 안 쓰는 항목 {len(stale_e) + len(stale_p)} (원본에서 사라졌거나, 화면에서만 조립되는 글자)")
    for k in stale_e: print(f"- exact\t{json.dumps(k, ensure_ascii=False)}")
    for k in stale_p: print(f"- pattern\t{json.dumps(k, ensure_ascii=False)}")

    lint = []
    for sec in ("exact", "patterns", "commands"):
        for k, v in d.get(sec, {}).items():
            holes = len(re.findall(r"\{#?\}", k))
            if sec == "patterns" and holes != v.count("{}") + v.count("{#}"):
                lint.append((k, v, f"틀 자리 수 다름({holes} → {v.count('{}')})"))
            for word, why in BANNED:
                if word in v: lint.append((k, v, why))
            if SCRIPT and re.search(r"[A-Za-z]{3,}", v) and not re.search(SCRIPT, v):
                lint.append((k, v, f"번역문에 {LANG} 글자가 없음(영어 그대로면 제외 목록으로)"))
    print(f"\n## 번역 점검 {len(lint)}")
    for k, v, why in lint: print(f"- {why}\t{json.dumps(k, ensure_ascii=False)} → {json.dumps(v, ensure_ascii=False)}")
    problems += len(lint)

    total = sum(1 for s in cands if not ignored(s))
    ext_total = sum(1 for s in ext if not ignored(s))
    print(f"\n요약: 코드의 화면 글자 {total}개 중 번역 {total - len([m for m in missing if m[1] != '실행 중'])}개, "
          f"따로 설치한 모드 {ext_total}개 중 번역 {ext_total - len(ext_missing)}개, "
          f"사전 정확 일치 {len(table.exact)}개 · 틀 {len(table.patterns)}개 · 명령 설명 {len(table.commands)}개")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

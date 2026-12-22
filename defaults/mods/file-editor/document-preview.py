"""Read-only local fallbacks. Read named XML parts in memory, never extract the archive."""
import json
import posixpath
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import ZipFile

ROWS, COLS, SHEETS = 5000, 256, 64
LIMIT = 16 * 1024 * 1024
TEXT_LIMIT = 200000
# HERDR ko: 칸 하나는 엑셀 칸의 최대 글자 수까지 읽습니다. 통합 문서 전체는 SHEET_CHARS 의 앞 값부터 쓰고,
# 결과가 OUTPUT_LIMIT 를 넘으면 다음 값으로 다시 읽습니다(앱은 명령 출력을 8MB 까지만 받아, 넘으면 미리보기 전체가 실패함).
CELL_LIMIT = 32767
SHEET_CHARS = (3000000, 2000000, 1000000, 500000)
OUTPUT_LIMIT = 7500000
ODF_TEXT = "{urn:oasis:names:tc:opendocument:xmlns:text:1.0}"


class Styled(str):
    """HERDR ko: 서식이 붙은 칸 글입니다(bold: 칸 전체 굵게, runs: 서식 있는 글의 [글, 굵게] 조각, style: 칸 서식 번호)."""
    def __new__(cls, text, bold, runs, style=0):
        value = super().__new__(cls, text)
        value.bold, value.runs, value.style = bold, runs, style
        return value


class Workbook:
    def __init__(self):
        self.sheets = []
        self.remaining = 100000
        self.chars = SHEET_CHARS[0]
        self.clipped = False
        self.used = set()

    def add(self, name, records, extra=None):
        if len(self.sheets) >= SHEETS or not self.remaining or not self.chars:
            self.clipped = True
            return False
        rows = []
        self.sheets.append(dict(name=name[:100], rows=rows, **(extra or {})))
        for record in records:
            if len(rows) == ROWS or not self.remaining or not self.chars:
                self.clipped = True
                break
            cells = []
            for value in record:
                if len(cells) == COLS or not self.remaining or not self.chars:
                    self.clipped = True
                    break
                # HERDR ko: 굵은 칸은 sheet.bold 에 [행, 열], 일부만 굵은 글은 sheet.rich 에 [행, 열, 조각] 으로 넘깁니다.
                bold, runs, style = getattr(value, "bold", False), getattr(value, "runs", None), getattr(value, "style", 0)
                value = "" if value is None else str(value)
                shown = value[:min(CELL_LIMIT, self.chars)]
                self.clipped |= len(value) != len(shown)
                self.remaining -= 1
                self.chars -= len(shown)
                sheet = self.sheets[-1]
                if style and len(sheet.setdefault("styles", [])) < 100000:
                    sheet["styles"].append([len(rows), len(cells), style])
                    self.used.add(style)
                if bold and len(sheet.setdefault("bold", [])) < 50000:
                    sheet["bold"].append([len(rows), len(cells)])
                if runs and shown == value and len(sheet.setdefault("rich", [])) < 10000:
                    sheet["rich"].append([len(rows), len(cells), runs])
                cells.append(shown)
            rows.append(cells)
        return True

    def result(self):
        if not self.sheets:
            raise ValueError("No readable sheets")
        out = dict(sheets=self.sheets, clipped=self.clipped)
        if getattr(self, "xfs", None):
            # HERDR ko: 서식 목록은 보이는 칸이 쓰는 것만 내용을 둡니다(수만 개가 쌓인 통합 문서가 있음). 번호는 그대로입니다.
            out["xfs"] = [xf if i in self.used else {} for i, xf in enumerate(self.xfs)]
        return out


def calamine(path):
    from python_calamine import CalamineWorkbook
    book = CalamineWorkbook.from_path(str(path))
    out = Workbook()
    for name in book.sheet_names:
        sheet = book.get_sheet_by_name(name)
        if sheet.end and (sheet.end[0] + 1) * (sheet.end[1] + 1) > 2000000:
            raise ValueError("Sheet too large")
        if not out.add(name, sheet.to_python(skip_empty_area=False)):
            break
    return out.result()


def local(name):
    return name.rsplit("}", 1)[-1]


def attr(node, name, default=""):
    return next((v for k, v in node.attrib.items() if local(k) == name), default)


def inline_text(node):
    # Expand only the separators the reader reaches. Never store runs on the XML tree.
    root = node
    stack = [(None, iter((root,)))]
    while stack:
        parent, children = stack[-1]
        node = next(children, None)
        if node is None:
            stack.pop()
            # A tail belongs after the whole subtree, outside its element.
            if parent is not None and parent is not root and parent.tail:
                yield parent.tail
            continue

        tag = local(node.tag)
        if node.tag == ODF_TEXT + "s":
            count = attr(node, "c", "1").lstrip("0") or "1"
            spaces = int(count[:4]) if count.isdecimal() else 1
            yield " " * min(CELL_LIMIT, spaces)
        elif tag == "tab" and not attr(node, "val"):  # Exclude Word tab-stop settings.
            yield "\t"
        elif tag in ("line-break", "br", "cr"):
            yield "\n"
        elif node.text:
            yield node.text
        stack.append((node, iter(node)))


def paragraphs(root):
    first = True
    for p in root.iter():
        if local(p.tag) in ("p", "h"):
            if not first:
                yield "\n"
            first = False
            yield from inline_text(p)


def bounded_text(chunks, remaining):
    pieces = []
    for chunk in chunks:
        if len(chunk) > remaining:
            pieces.append(chunk[:remaining])
            return "".join(pieces), True
        pieces.append(chunk)
        remaining -= len(chunk)
    return "".join(pieces), False


def slide_parts(xml, names):
    manifest = "ppt/presentation.xml"
    rels = "ppt/_rels/presentation.xml.rels"
    if manifest not in names or rels not in names:
        # Best effort for incomplete archives without a presentation index.
        return sorted((n for n in names if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)),
                      key=lambda n: int(re.search(r"\d+", n).group()))
    links = {r.get("Id"): r.get("Target") for r in xml(rels)
             if r.get("TargetMode") != "External" and r.get("Type", "").endswith("/slide")}
    parts = []
    for slide in xml(manifest).findall("{*}sldIdLst/{*}sldId"):
        # The plain id is numeric. The namespaced r:id points into the relationships.
        rid = next((v for k, v in slide.attrib.items() if k.endswith("}id")), None)
        target = links.get(rid)
        if target:
            part = posixpath.normpath(posixpath.join("ppt", target)).lstrip("/")
            if part.startswith("ppt/slides/") and part in names:
                parts.append(part)
    return parts


def bold_of(node):
    """HERDR ko: 글꼴(<font> · <rPr>)에 굵게(<b/>, val 이 0 · false 가 아님)가 있는지입니다."""
    b = None if node is None else node.find("{*}b")
    return b is not None and b.get("val", "1") not in ("0", "false")


def runs_of(node):
    """HERDR ko: 서식 있는 글(<r>)을 [글, 굵게] 조각으로 나눕니다. 굵은 조각이 없으면 None 입니다."""
    runs = [["".join(t.text or "" for t in r.iterfind("{*}t")), bold_of(r.find("{*}rPr"))] for r in node.findall("{*}r")]
    return runs if any(b for _, b in runs) else None


def styled(value, bold, runs, style=0):
    """HERDR ko: 칸 전체가 굵거나 모든 조각이 굵으면 칸 굵게, 일부만 굵으면 조각을 붙이고, 칸 서식 번호도 붙입니다."""
    if runs and all(b for _, b in runs):
        bold, runs = True, None
    return Styled(value, bold, runs, style) if bold or runs or style else value


# HERDR ko: 엑셀 테마 색 번호의 순서입니다(0 은 lt1, 1 은 dk1 로 앞 두 쌍이 clrScheme 과 엇갈림).
THEME_ORDER = ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"]


def hex_color(value):
    """HERDR ko: 끝 여섯 자리가 16진수인 색만 #RRGGBB 로 바꿉니다. 아니면 None 입니다(그대로 넘기면 편집기 창이 그려지지 않음)."""
    return "#" + value[-6:].upper() if value and re.search(r"[0-9a-fA-F]{6}\Z", value) else None


def theme_colors(xml, names):
    """HERDR ko: xl/theme/theme1.xml 의 색표(이름 → #RRGGBB)입니다."""
    if "xl/theme/theme1.xml" not in names:
        return {}
    scheme = xml("xl/theme/theme1.xml").find(".//{*}clrScheme")
    out = {}
    for entry in [] if scheme is None else list(scheme):
        rgb = entry.find("{*}srgbClr")
        sys_ = entry.find("{*}sysClr")
        value = hex_color(rgb.get("val") if rgb is not None else sys_.get("lastClr") if sys_ is not None else None)
        if value:
            out[local(entry.tag)] = value
    return out


def color_of(node, theme):
    """HERDR ko: <color> · <fgColor> 를 #RRGGBB 로 바꿉니다(rgb, 테마 색 + 밝기 tint). 자동 색 · 모르는 색은 None 입니다."""
    if node is None:
        return None
    rgb = hex_color(node.get("rgb"))
    if rgb:
        return rgb
    index = node.get("theme")
    if index is None or not index.isdigit() or int(index) >= len(THEME_ORDER):
        return None
    base = theme.get(THEME_ORDER[int(index)])
    try:
        tint = float(node.get("tint", "0") or 0)
    except ValueError:
        tint = 0.0
    if not base or not tint:
        return base
    import colorsys
    r, g, b = (int(base[i:i + 2], 16) / 255 for i in (1, 3, 5))
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    l = l * (1 + tint) if tint < 0 else l * (1 - tint) + tint
    return "#" + "".join(f"{round(v * 255):02X}" for v in colorsys.hls_to_rgb(h, l, s))


def flag_of(font, name):
    """HERDR ko: 글꼴의 켜고 끄는 서식(<i/> · <u/> · <strike/>)이 켜져 있는지입니다. 밑줄은 val="none" 이면 꺼진 것입니다."""
    node = font.find("{*}" + name)
    return node is not None and node.get("val", "1") not in ("0", "false", "none")


def font_of(font, theme):
    """HERDR ko: 글꼴 하나의 색 · 굵게 · 기울임 · 밑줄 · 취소선 · 이름 · 크기(pt)입니다. 없는 것은 넣지 않습니다."""
    out = {}
    for key, on in (("bold", bold_of(font)), ("italic", flag_of(font, "i")), ("underline", flag_of(font, "u")), ("strike", flag_of(font, "strike"))):
        if on:
            out[key] = True
    color = color_of(font.find("{*}color"), theme)
    if color:
        out["color"] = color
    name = font.find("{*}name")
    if name is not None and name.get("val"):
        out["font"] = name.get("val")[:100]
    size = number_of(font.find("{*}sz"), "val")
    if size and 1 <= size <= 409:
        out["size"] = size
    return out


def number_of(node, key):
    """HERDR ko: 속성을 수로 읽습니다. 없거나 수가 아니면 None 입니다."""
    try:
        value = float(node.get(key))
    except (AttributeError, TypeError, ValueError):
        return None
    return value if value == value and abs(value) < 1e9 else None


def border_of(border, theme):
    """HERDR ko: 칸 테두리의 네 변 가운데 선이 있는 변의 색입니다. 자동 색은 검은색입니다."""
    out = {}
    for key, name in (("l", "left"), ("r", "right"), ("t", "top"), ("b", "bottom")):
        side = border.find("{*}" + name)
        if side is not None and side.get("style", "none") != "none":
            out[key] = color_of(side.find("{*}color"), theme) or "#000000"
    return out


def xlsx_styles(xml, names):
    """HERDR ko: 칸 서식(cellXfs 순서)마다 배경 · 글꼴 · 테두리 · 정렬 · 줄바꿈을 뽑고, 굵은 서식 번호를 함께 돌려줍니다."""
    if "xl/styles.xml" not in names:
        return [], set()
    theme = theme_colors(xml, names)
    styles = xml("xl/styles.xml")
    fonts = [font_of(font, theme) for font in styles.findall("{*}fonts/{*}font")]
    borders = [border_of(border, theme) for border in styles.findall("{*}borders/{*}border")]
    fills = []
    for fill in styles.findall("{*}fills/{*}fill"):
        pattern = fill.find("{*}patternFill")
        solid = pattern is not None and pattern.get("patternType") == "solid"
        fills.append(color_of(pattern.find("{*}fgColor"), theme) if solid else None)
    xfs, bold = [], set()
    for i, xf in enumerate(styles.findall("{*}cellXfs/{*}xf")):
        number = lambda key: int(xf.get(key, "0") or 0) if (xf.get(key, "0") or "0").isdigit() else 0
        style = dict(fonts[number("fontId")]) if number("fontId") < len(fonts) else {}
        fill = fills[number("fillId")] if number("fillId") < len(fills) else None
        border = borders[number("borderId")] if number("borderId") < len(borders) else None
        if style.get("bold"):
            bold.add(i)
        if fill:
            style["bg"] = fill
        if border:
            style["border"] = border
        align = xf.find("{*}alignment")
        if align is not None:
            if align.get("horizontal") in ("center", "right", "left"):
                style["align"] = align.get("horizontal")
            if align.get("vertical") in ("top", "center", "bottom"):
                style["valign"] = align.get("vertical")
            if align.get("wrapText") in ("1", "true"):
                style["wrap"] = True
        xfs.append(style)
    return xfs, bold


def xlsx_cols(root):
    """HERDR ko: 시트에 적힌 열 폭입니다([처음 열, 마지막 열, 폭(글자 수)], 열 번호는 1부터)."""
    out = []
    for col in root.findall("{*}cols/{*}col"):
        try:
            out.append([int(col.get("min")), int(col.get("max")), float(col.get("width"))])
        except (TypeError, ValueError):
            continue
    return out[:1000]


def xlsx_heights(root):
    """HERDR ko: 손으로 정해 둔 행 높이입니다([행, 높이(pt)], 행 번호는 0부터). 엑셀이 글에 맞춘 높이(customHeight 없음)는 빼고, 그릴 때 잽니다."""
    out = []
    index = -1
    for row in root.iterfind(".//{*}sheetData/{*}row"):
        index = int(row.get("r", index + 2)) - 1
        height = number_of(row, "ht") if row.get("customHeight") in ("1", "true") else None
        if height and height > 0 and index < ROWS:
            out.append([index, height])
    return out


def xlsx_merges(root):
    """HERDR ko: 합친 칸의 범위입니다([첫 행, 첫 열, 마지막 행, 마지막 열], 0부터)."""
    out = []
    for node in root.findall("{*}mergeCells/{*}mergeCell"):
        found = re.fullmatch(r"([A-Z]{1,3})(\d{1,7}):([A-Z]{1,3})(\d{1,7})", node.get("ref", ""))
        if not found:
            continue
        column = lambda letters: sum((ord(ch) - 64) * 26 ** i for i, ch in enumerate(reversed(letters))) - 1
        r0, c0, r1, c1 = int(found[2]) - 1, column(found[1]), int(found[4]) - 1, column(found[3])
        if 0 <= r0 <= r1 and c0 <= c1 and r0 < ROWS and c0 < COLS:
            out.append([r0, c0, r1, c1])
    return out[:20000]


def xlsx_rows(root, strings, rich=(), bold_styles=frozenset()):
    index = 0
    for row in root.findall(".//{*}sheetData/{*}row"):
        target = int(row.get("r", index + 1))
        while index < target - 1:
            yield []
            index += 1
        cells = []
        for cell in row.findall("{*}c"):
            col = 0
            for letter in re.match("[A-Z]*", cell.get("r", "")).group()[:4]:
                col = col * 26 + ord(letter) - 64
            if col > COLS:
                cells.extend([""] * (COLS + 1 - len(cells)))
                break
            cells.extend([""] * (col - 1 - len(cells)))
            fmt = cell.get("t")
            value = cell.findtext("{*}v", "")
            runs = None
            if fmt == "s" and value:
                runs = rich[int(value)] if int(value) < len(rich) else None
                value = strings[int(value)]
            elif fmt == "inlineStr":
                value = "".join(t.text or "" for t in cell.iterfind(".//{*}t"))
                runs = runs_of(cell.find("{*}is")) if cell.find("{*}is") is not None else None
            elif fmt == "b":
                value = "TRUE" if value == "1" else "FALSE"
            style = int(cell.get("s", "0")) if cell.get("s", "0").isdigit() else 0
            cells.append(styled(value, style in bold_styles, runs, style))
            if len(cells) > COLS:
                break
        yield cells
        index += 1


def xlsx(xml, names):
    strings, rich = [], []
    if "xl/sharedStrings.xml" in names:
        for item in xml("xl/sharedStrings.xml").findall("{*}si"):
            strings.append("".join(t.text or "" for t in item.iterfind(".//{*}t")))
            rich.append(runs_of(item))
    # HERDR ko: 칸 서식(배경 · 글꼴 · 테두리 · 정렬 · 줄바꿈)과 굵은 서식 번호입니다.
    xfs, bold_styles = xlsx_styles(xml, names)
    links = {r.get("Id"): r.get("Target") for r in xml("xl/_rels/workbook.xml.rels")
             if r.get("TargetMode") != "External"}
    out = Workbook()
    out.xfs = xfs
    for sheet in xml("xl/workbook.xml").findall(".//{*}sheet"):
        target = links.get(attr(sheet, "id"), "")
        part = posixpath.normpath(posixpath.join("xl", target)).lstrip("/")
        if part.startswith("xl/worksheets/"):
            root = xml(part)
            extra = {"cols": xlsx_cols(root), "heights": xlsx_heights(root), "merges": xlsx_merges(root)}
            if not out.add(sheet.get("name", "Sheet"), xlsx_rows(root, strings, rich, bold_styles), {k: v for k, v in extra.items() if v}):
                break
    return out.result()


def ods_rows(table, book):
    blanks = 0
    for row in table.iterfind(".//{*}table-row"):
        if not book.chars:
            book.clipped = True
            return
        repeat = max(1, int(attr(row, "number-rows-repeated", 1)))
        cells = []
        # Workbook.add charges the finished row, including repeated rows. While
        # building this one, reserve its repeated cells against the same budget.
        remaining = book.chars
        for cell in row:
            if local(cell.tag) not in ("table-cell", "covered-table-cell"):
                continue
            if remaining <= 0:
                book.clipped = True
                break
            count = max(1, int(attr(cell, "number-columns-repeated", 1)))
            limit = min(CELL_LIMIT, remaining)
            value, clipped = bounded_text(paragraphs(cell), limit)
            if not value:
                value, clipped = bounded_text([attr(cell, "value")], limit)
            book.clipped |= clipped
            copies = min(count, COLS + 1 - len(cells))
            cells.extend([value] * copies)
            remaining -= len(value) * copies
            if len(cells) > COLS:
                break
        while cells and not cells[-1]:
            cells.pop()
        if not cells:
            blanks += repeat
            continue
        for _ in range(blanks):
            yield []
        blanks = 0
        for _ in range(repeat):
            yield cells


def portable(path):
    with ZipFile(path) as archive:
        remaining = LIMIT

        def xml(name):
            nonlocal remaining
            if archive.getinfo(name).file_size > remaining:
                raise ValueError("XML too large")
            data = archive.read(name)
            remaining -= len(data)
            if b"<!DOCTYPE" in data or b"\0" in data:
                raise ValueError("Unsupported XML")
            return ET.fromstring(data)

        if path.suffix == ".xlsx":
            return xlsx(xml, archive.namelist())
        if path.suffix == ".ods":
            out = Workbook()
            for table in xml("content.xml").findall(".//{*}spreadsheet/{*}table"):
                if not out.add(attr(table, "name", "Sheet"), ods_rows(table, out)):
                    break
            return out.result()
        if path.suffix == ".pptx":
            parts = slide_parts(xml, set(archive.namelist()))
        else:
            parts = ["word/document.xml" if path.suffix == ".docx" else "content.xml"]

        def chunks():
            for index, name in enumerate(parts):
                if index:
                    yield "\n\n"
                yield from paragraphs(xml(name))

        text, clipped = bounded_text(chunks(), TEXT_LIMIT)
        if not clipped:
            text = text.strip()
        if not text:
            raise ValueError("No readable text")
        return dict(plain=text, clipped=clipped)


def encoded(result):
    # HERDR ko: 한글은 \uXXXX(6바이트) 대신 UTF-8(3바이트)로 내보냅니다. 윈도우의 표준출력 인코딩을 타지 않게 바이트로 씁니다.
    return json.dumps(result, ensure_ascii=False).encode("utf-8", "replace")


def lighter(result):
    """HERDR ko: 글을 줄여도 넘치면 일부만 굵은 글 · 뒤쪽 시트 · 서식의 순서로 덜어 냅니다."""
    data = encoded(result)
    if len(data) <= OUTPUT_LIMIT or "sheets" not in result:
        return data
    result["clipped"] = True
    sheets = result["sheets"]
    for sheet in sheets:
        sheet.pop("rich", None)
    while len(data := encoded(result)) > OUTPUT_LIMIT and len(sheets) > 1:
        sheets.pop()
    if len(data) > OUTPUT_LIMIT:
        result.pop("xfs", None)
        for key in ("styles", "bold", "merges", "heights", "cols"):
            sheets[0].pop(key, None)
        data = encoded(result)
    return data


if __name__ == "__main__":
    reader = calamine if sys.argv[1] == "calamine" else portable
    while True:
        result = reader(Path(sys.argv[2]))
        data = encoded(result)
        if len(data) <= OUTPUT_LIMIT:
            break
        if len(SHEET_CHARS) == 1:
            data = lighter(result)
            break
        SHEET_CHARS = SHEET_CHARS[1:]
    sys.stdout.buffer.write(data)

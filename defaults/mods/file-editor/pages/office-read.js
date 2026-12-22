// HERDR ko: Python 이 없는 윈도우에서 엑셀(xlsx) · ODS 표와 docx · pptx · odt · odp 의 글을 읽습니다.
// documents.js 가 창 없는 Edge 의 빈 페이지에서 JSZip 과 같이 띄웁니다. 결과의 모양과 한도는 document-preview.py 와 같습니다.
// 한쪽을 고치면 다른 쪽도 같이 고치고, scripts/office-read.test.ts 로 둘의 결과를 대조합니다.
(() => {
  const ROWS = 5000, COLS = 256, SHEETS = 64, LIMIT = 16 * 1024 * 1024, TEXT_LIMIT = 200000, CELL_LIMIT = 32767;
  // 통합 문서 전체의 글자 수입니다. 결과가 outputLimit 을 넘으면 다음 값으로 다시 읽습니다.
  const SHEET_CHARS = [3000000, 2000000, 1000000, 500000];
  const ODF_TEXT = "urn:oasis:names:tc:opendocument:xmlns:text:1.0";
  const THEME_ORDER = ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink", "folHlink"];

  const kids = (node, name) => node ? [...node.children].filter(child => child.localName === name) : [];
  const kid = (node, name) => kids(node, name)[0] ?? null;
  const all = (node, name) => [...node.getElementsByTagNameNS("*", name)];
  const at = (node, ...names) => names.reduce((nodes, name) => nodes.flatMap(one => kids(one, name)), [node]);
  // 네임스페이스와 상관없이 이름이 같은 첫 속성입니다(r:id 처럼 앞에 붙은 이름이 있는 속성).
  const attr = (node, name, fallback = "") => [...node.attributes].find(a => a.localName === name)?.value ?? fallback;
  const get = (node, name, fallback = null) => node.getAttribute(name) ?? fallback;
  const digits = value => /^\d+$/.test(value ?? "");
  // 서로게이트 짝을 가르지 않고 앞의 글자 수만큼 자릅니다.
  const cut = (text, n) => text.length <= n ? text : text.slice(0, n).replace(/[\uD800-\uDBFF]$/, "");

  function normalize(path) {
    const parts = [];
    for (const part of path.split("/")) {
      if (part === "..") parts.pop();
      else if (part && part !== ".") parts.push(part);
    }
    return parts.join("/");
  }
  const joined = (folder, target) => normalize(target.startsWith("/") ? target : `${folder}/${target}`);

  class Workbook {
    constructor(chars) {
      this.sheets = [];
      this.remaining = 100000;
      this.chars = chars;
      this.clipped = false;
      this.used = new Set();
    }

    add(name, records, extra = {}) {
      if (this.sheets.length >= SHEETS || !this.remaining || !this.chars) { this.clipped = true; return false; }
      const rows = [], sheet = { name: name.slice(0, 100), rows, ...extra };
      this.sheets.push(sheet);
      for (const record of records) {
        if (rows.length === ROWS || !this.remaining || !this.chars) { this.clipped = true; break; }
        const cells = [];
        for (const cell of record) {
          if (cells.length === COLS || !this.remaining || !this.chars) { this.clipped = true; break; }
          const { text, bold, runs, style } = typeof cell === "string" ? { text: cell } : cell;
          const shown = cut(text, Math.min(CELL_LIMIT, this.chars));
          if (shown.length !== text.length) this.clipped = true;
          this.remaining--;
          this.chars -= shown.length;
          if (style && (sheet.styles ??= []).length < 100000) { sheet.styles.push([rows.length, cells.length, style]); this.used.add(style); }
          if (bold && (sheet.bold ??= []).length < 50000) sheet.bold.push([rows.length, cells.length]);
          if (runs && shown === text && (sheet.rich ??= []).length < 10000) sheet.rich.push([rows.length, cells.length, runs]);
          cells.push(shown);
        }
        rows.push(cells);
      }
      return true;
    }

    result() {
      if (!this.sheets.length) throw new Error("No readable sheets");
      // 서식 목록은 보이는 칸이 쓰는 것만 내용을 둡니다(수만 개가 쌓인 통합 문서가 있음). 번호는 그대로입니다.
      return { sheets: this.sheets, clipped: this.clipped, ...(this.xfs?.length ? { xfs: this.xfs.map((xf, i) => this.used.has(i) ? xf : {}) } : {}) };
    }
  }

  // 글을 모으다 한도에 닿으면 멈춥니다.
  class Bounded {
    constructor(limit) { this.pieces = []; this.left = limit; this.clipped = false; }
    push(text) {
      if (this.clipped || !text) return;
      if (text.length > this.left) { this.pieces.push(cut(text, this.left)); this.left = 0; this.clipped = true; return; }
      this.pieces.push(text);
      this.left -= text.length;
    }
    toString() { return this.pieces.join(""); }
  }

  function inlineText(node, out) {
    const name = node.localName;
    let own = true;
    if (name === "s" && node.namespaceURI === ODF_TEXT) {
      const count = attr(node, "c", "1").replace(/^0+/, "") || "1";
      out.push(" ".repeat(Math.min(CELL_LIMIT, digits(count) ? Number(count.slice(0, 4)) : 1)));
      own = false;
    } else if (name === "tab" && !attr(node, "val")) { out.push("\t"); own = false; }
    else if (["line-break", "br", "cr"].includes(name)) { out.push("\n"); own = false; }
    let first = true;
    for (const child of node.childNodes) {
      if (out.clipped) return;
      if (child.nodeType === 1) { inlineText(child, out); first = false; }
      // 첫 자식 앞의 글은 이 요소의 글이고, 그 뒤의 글은 앞 자식에 딸린 글입니다.
      else if ((child.nodeType === 3 || child.nodeType === 4) && (own || !first)) out.push(child.data);
    }
  }

  function paragraphs(root, out) {
    let first = true;
    for (const node of [root, ...root.getElementsByTagName("*")]) {
      if (node.localName !== "p" && node.localName !== "h") continue;
      if (out.clipped) return;
      if (!first) out.push("\n");
      first = false;
      inlineText(node, out);
    }
  }

  async function slideParts(xml, names) {
    const manifest = "ppt/presentation.xml", rels = "ppt/_rels/presentation.xml.rels";
    if (!names.has(manifest) || !names.has(rels)) {
      return [...names].filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(/\d+/.exec(a)) - Number(/\d+/.exec(b)));
    }
    const links = new Map([...(await xml(rels)).children].filter(r => get(r, "TargetMode") !== "External" && get(r, "Type", "").endsWith("/slide"))
      .map(r => [get(r, "Id"), get(r, "Target")]));
    const parts = [];
    for (const slide of at(await xml(manifest), "sldIdLst", "sldId")) {
      const target = links.get([...slide.attributes].find(a => a.namespaceURI && a.localName === "id")?.value);
      if (!target) continue;
      const part = joined("ppt", target);
      if (part.startsWith("ppt/slides/") && names.has(part)) parts.push(part);
    }
    return parts;
  }

  const flag = (font, name) => {
    const node = font && kid(font, name);
    return Boolean(node) && !["0", "false", "none"].includes(get(node, "val", "1"));
  };
  const number = (node, key) => {
    const text = node && get(node, key);
    if (text == null || !text.trim()) return null;
    const value = Number(text);
    return Number.isFinite(value) && Math.abs(value) < 1e9 ? value : null;
  };

  function runsOf(node) {
    const runs = kids(node, "r").map(r => [kids(r, "t").map(t => t.textContent).join(""), flag(kid(r, "rPr"), "b")]);
    return runs.some(([, bold]) => bold) ? runs : null;
  }

  function styled(text, bold, runs, style) {
    if (runs && runs.every(([, b]) => b)) { bold = true; runs = null; }
    return bold || runs || style ? { text, bold, runs, style } : text;
  }

  async function themeColors(xml, names) {
    const out = {};
    if (!names.has("xl/theme/theme1.xml")) return out;
    const scheme = all(await xml("xl/theme/theme1.xml"), "clrScheme")[0];
    for (const entry of scheme?.children ?? []) {
      const rgb = kid(entry, "srgbClr"), sys = kid(entry, "sysClr");
      const value = hex(rgb ? get(rgb, "val") : sys ? get(sys, "lastClr") : null);
      if (value) out[entry.localName] = value;
    }
    return out;
  }

  // 밝기(tint)를 파이썬 colorsys 와 같은 식으로 옮깁니다.
  function tinted(base, tint) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(base.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let l = (max + min) / 2, h = 0, s = 0;
    if (max !== min) {
      s = l <= 0.5 ? (max - min) / (max + min) : (max - min) / (2 - max - min);
      const [rc, gc, bc] = [r, g, b].map(v => (max - v) / (max - min));
      h = (((r === max ? bc - gc : g === max ? 2 + rc - bc : 4 + gc - rc) / 6) % 1 + 1) % 1;
    }
    l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
    const m2 = l <= 0.5 ? l * (1 + s) : l + s - l * s, m1 = 2 * l - m2;
    const channel = hue => {
      hue = (hue % 1 + 1) % 1;
      return hue < 1 / 6 ? m1 + (m2 - m1) * hue * 6 : hue < 0.5 ? m2 : hue < 2 / 3 ? m1 + (m2 - m1) * (2 / 3 - hue) * 6 : m1;
    };
    // 파이썬 round 는 .5 를 짝수로 반올림합니다.
    const even = v => { const n = Math.floor(v); return v - n === 0.5 ? n + (n % 2) : Math.round(v); };
    const values = s === 0 ? [l, l, l] : [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)];
    return "#" + values.map(v => Math.max(0, Math.min(255, even(v * 255))).toString(16).toUpperCase().padStart(2, "0")).join("");
  }

  // 여섯 자리 16진수가 아닌 색은 없는 것으로 봅니다(그대로 넘기면 편집기 창이 그려지지 않음).
  const hex = value => /[0-9a-f]{6}$/i.test(value ?? "") ? "#" + value.slice(-6).toUpperCase() : null;

  function colorOf(node, theme) {
    if (!node) return null;
    const rgb = hex(get(node, "rgb"));
    if (rgb) return rgb;
    const index = get(node, "theme");
    if (!digits(index) || Number(index) >= THEME_ORDER.length) return null;
    const base = theme[THEME_ORDER[Number(index)]];
    const tint = number(node, "tint") ?? 0;
    return !base ? null : tint ? tinted(base, tint) : base;
  }

  function fontOf(font, theme) {
    const out = {};
    for (const [key, name] of [["bold", "b"], ["italic", "i"], ["underline", "u"], ["strike", "strike"]]) if (flag(font, name)) out[key] = true;
    const color = colorOf(kid(font, "color"), theme);
    if (color) out.color = color;
    const name = kid(font, "name");
    if (name && get(name, "val")) out.font = get(name, "val").slice(0, 100);
    const size = number(kid(font, "sz"), "val");
    if (size && size >= 1 && size <= 409) out.size = size;
    return out;
  }

  function borderOf(border, theme) {
    const out = {};
    for (const [key, name] of [["l", "left"], ["r", "right"], ["t", "top"], ["b", "bottom"]]) {
      const side = kid(border, name);
      if (side && get(side, "style", "none") !== "none") out[key] = colorOf(kid(side, "color"), theme) ?? "#000000";
    }
    return out;
  }

  async function xlsxStyles(xml, names) {
    if (!names.has("xl/styles.xml")) return [[], new Set()];
    const theme = await themeColors(xml, names), styles = await xml("xl/styles.xml");
    const fonts = at(styles, "fonts", "font").map(font => fontOf(font, theme));
    const borders = at(styles, "borders", "border").map(border => borderOf(border, theme));
    const fills = at(styles, "fills", "fill").map(fill => {
      const pattern = kid(fill, "patternFill");
      return pattern && get(pattern, "patternType") === "solid" ? colorOf(kid(pattern, "fgColor"), theme) : null;
    });
    const xfs = [], bold = new Set();
    at(styles, "cellXfs", "xf").forEach((xf, i) => {
      const id = key => digits(get(xf, key)) ? Number(get(xf, key)) : 0;
      const style = { ...fonts[id("fontId")] }, fill = fills[id("fillId")], border = borders[id("borderId")];
      if (style.bold) bold.add(i);
      if (fill) style.bg = fill;
      if (border && Object.keys(border).length) style.border = border;
      const align = kid(xf, "alignment");
      if (align) {
        if (["center", "right", "left"].includes(get(align, "horizontal"))) style.align = get(align, "horizontal");
        if (["top", "center", "bottom"].includes(get(align, "vertical"))) style.valign = get(align, "vertical");
        if (["1", "true"].includes(get(align, "wrapText"))) style.wrap = true;
      }
      xfs.push(style);
    });
    return [xfs, bold];
  }

  const column = letters => [...letters].reduce((col, ch) => col * 26 + ch.charCodeAt(0) - 64, 0);

  function xlsxExtra(root) {
    const cols = at(root, "cols", "col").map(col => [Number(get(col, "min")), Number(get(col, "max")), number(col, "width")])
      .filter(([min, max, width]) => Number.isInteger(min) && Number.isInteger(max) && min > 0 && width !== null).slice(0, 1000);
    const heights = [];
    let index = -1;
    for (const row of sheetRows(root)) {
      index = digits(get(row, "r")) ? Number(get(row, "r")) - 1 : index + 1;
      const height = ["1", "true"].includes(get(row, "customHeight")) ? number(row, "ht") : null;
      if (height > 0 && index < ROWS) heights.push([index, height]);
    }
    const merges = [];
    for (const node of at(root, "mergeCells", "mergeCell")) {
      const found = /^([A-Z]{1,3})(\d{1,7}):([A-Z]{1,3})(\d{1,7})$/.exec(get(node, "ref", ""));
      if (!found) continue;
      const [r0, c0, r1, c1] = [Number(found[2]) - 1, column(found[1]) - 1, Number(found[4]) - 1, column(found[3]) - 1];
      if (r0 >= 0 && r0 <= r1 && c0 <= c1 && r0 < ROWS && c0 < COLS) merges.push([r0, c0, r1, c1]);
    }
    return { ...(cols.length ? { cols } : {}), ...(heights.length ? { heights } : {}), ...(merges.length ? { merges: merges.slice(0, 20000) } : {}) };
  }

  const sheetRows = root => all(root, "sheetData").flatMap(data => kids(data, "row"));

  function* xlsxRows(root, strings, rich, boldStyles) {
    let index = 0;
    for (const row of sheetRows(root)) {
      const target = digits(get(row, "r")) ? Number(get(row, "r")) : index + 1;
      while (index < target - 1) { yield []; index++; }
      const cells = [];
      for (const cell of kids(row, "c")) {
        const col = column(/^[A-Z]*/.exec(get(cell, "r", ""))[0].slice(0, 4));
        if (col > COLS) { while (cells.length < COLS + 1) cells.push(""); break; }
        while (cells.length < col - 1) cells.push("");
        const type = get(cell, "t");
        let value = kid(cell, "v")?.textContent ?? "", runs = null;
        if (type === "s" && value) { const i = Number(value); value = strings[i] ?? ""; runs = rich[i] ?? null; }
        else if (type === "inlineStr") { value = all(cell, "t").map(t => t.textContent).join(""); runs = kid(cell, "is") ? runsOf(kid(cell, "is")) : null; }
        else if (type === "b") value = value === "1" ? "TRUE" : "FALSE";
        const style = digits(get(cell, "s")) ? Number(get(cell, "s")) : 0;
        cells.push(styled(value, boldStyles.has(style), runs, style));
        if (cells.length > COLS) break;
      }
      yield cells;
      index++;
    }
  }

  async function xlsx(xml, names, chars) {
    const items = names.has("xl/sharedStrings.xml") ? kids(await xml("xl/sharedStrings.xml"), "si") : [];
    const strings = items.map(item => all(item, "t").map(t => t.textContent).join("")), rich = items.map(runsOf);
    const [xfs, boldStyles] = await xlsxStyles(xml, names);
    const links = new Map([...(await xml("xl/_rels/workbook.xml.rels")).children].filter(r => get(r, "TargetMode") !== "External")
      .map(r => [get(r, "Id"), get(r, "Target", "")]));
    const out = new Workbook(chars);
    out.xfs = xfs;
    for (const sheet of all(await xml("xl/workbook.xml"), "sheet")) {
      const part = joined("xl", links.get(attr(sheet, "id")) ?? "");
      if (!part.startsWith("xl/worksheets/")) continue;
      const root = await xml(part);
      if (!out.add(get(sheet, "name", "Sheet"), xlsxRows(root, strings, rich, boldStyles), xlsxExtra(root))) break;
    }
    return out.result();
  }

  function* odsRows(table, book) {
    let blanks = 0;
    for (const row of all(table, "table-row")) {
      if (!book.chars) { book.clipped = true; return; }
      const repeat = Math.max(1, Number(attr(row, "number-rows-repeated", "1")) || 1), cells = [];
      let remaining = book.chars;
      for (const cell of row.children) {
        if (cell.localName !== "table-cell" && cell.localName !== "covered-table-cell") continue;
        if (remaining <= 0) { book.clipped = true; break; }
        const count = Math.max(1, Number(attr(cell, "number-columns-repeated", "1")) || 1), limit = Math.min(CELL_LIMIT, remaining);
        let out = new Bounded(limit);
        paragraphs(cell, out);
        if (!String(out)) { out = new Bounded(limit); out.push(attr(cell, "value")); }
        if (out.clipped) book.clipped = true;
        const copies = Math.min(count, COLS + 1 - cells.length), value = String(out);
        for (let i = 0; i < copies; i++) cells.push(value);
        remaining -= value.length * copies;
        if (cells.length > COLS) break;
      }
      while (cells.length && !cells.at(-1)) cells.pop();
      if (!cells.length) { blanks += repeat; continue; }
      for (; blanks; blanks--) yield [];
      for (let i = 0; i < repeat; i++) yield cells;
    }
  }

  // bytes 는 문서 파일의 바이트, extension 은 점 없는 확장자(소문자)입니다.
  globalThis.readOffice = async (bytes, extension, outputLimit = 7000000) => {
    const zip = await JSZip.loadAsync(bytes), names = new Set(Object.keys(zip.files)), parsed = new Map();
    let remaining = LIMIT;
    const xml = async name => {
      if (parsed.has(name)) return parsed.get(name);
      const file = zip.file(name);
      if (!file) throw new Error("Missing part");
      if ((file._data?.uncompressedSize ?? 0) > remaining) throw new Error("XML too large");
      // 풀면서 실제로 나온 크기를 세어 한도를 넘으면 멈춥니다(머리말에 적힌 크기는 믿지 않음).
      const decoder = new TextDecoder("utf-8"), pieces = [];
      await new Promise((done, fail) => {
        const stream = file.internalStream("uint8array");
        stream.on("data", chunk => {
          remaining -= chunk.length;
          if (remaining >= 0) pieces.push(decoder.decode(chunk, { stream: true }));
          else { stream.pause(); pieces.length = 0; fail(new Error("XML too large")); }
        }).on("error", fail).on("end", done).resume();
      });
      const text = pieces.join("") + decoder.decode();
      if (text.includes("<!DOCTYPE") || text.includes("\0")) throw new Error("Unsupported XML");
      const root = new DOMParser().parseFromString(text, "application/xml").documentElement;
      if (root.localName === "parsererror" || root.getElementsByTagName("parsererror").length) throw new Error("Broken XML");
      parsed.set(name, root);
      return root;
    };
    if (extension === "xlsx" || extension === "ods") {
      for (const chars of SHEET_CHARS) {
        let result;
        if (extension === "xlsx") result = await xlsx(xml, names, chars);
        else {
          const out = new Workbook(chars);
          for (const table of all(await xml("content.xml"), "spreadsheet").flatMap(sheet => kids(sheet, "table"))) {
            if (!out.add(attr(table, "name", "Sheet"), odsRows(table, out))) break;
          }
          result = out.result();
        }
        // 페이지의 글로 내보낼 때 & · < · > 가 늘어나는 것까지 셉니다.
        const fits = () => {
          const json = JSON.stringify(result);
          return new TextEncoder().encode(json).length + (json.match(/[&<>]/g)?.length ?? 0) * 4 <= outputLimit;
        };
        if (fits()) return result;
        if (chars !== SHEET_CHARS.at(-1)) continue;
        // 글을 줄여도 넘치면 일부만 굵은 글 · 뒤쪽 시트 · 서식의 순서로 덜어 냅니다. 한도를 넘긴 출력은 잘려서 미리보기 전체가 실패합니다.
        result.clipped = true;
        for (const sheet of result.sheets) delete sheet.rich;
        while (!fits() && result.sheets.length > 1) result.sheets.pop();
        if (!fits()) { delete result.xfs; for (const key of ["styles", "bold", "merges", "heights", "cols"]) delete result.sheets[0][key]; }
        return result;
      }
    }
    const parts = extension === "pptx" ? await slideParts(xml, names) : [extension === "docx" ? "word/document.xml" : "content.xml"];
    const out = new Bounded(TEXT_LIMIT);
    for (const [index, name] of parts.entries()) {
      if (index) out.push("\n\n");
      paragraphs(await xml(name), out);
    }
    const plain = out.clipped ? String(out) : String(out).trim();
    if (!plain) throw new Error("No readable text");
    return { plain, clipped: out.clipped };
  };
})();

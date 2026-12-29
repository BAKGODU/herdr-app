// HERDR 한국어 판: 오피스 · Python 이 없는 윈도우의 미리보기(defaults/mods/file-editor/pages/)를 봅니다.
// 앱이 윈도우에서 부르는 그대로 documents.js · preview.js 를 돌리고, Edge 자리에 이 컴퓨터의 Chrome(Edge)을 띄웁니다.
// 브라우저가 없는 컴퓨터에서는 건너뜁니다. PREVIEW_FILES 에 파일 경로를 쉼표로 넣으면 그 파일도 Python 판과 대조합니다.
import { test, expect, mock, afterAll } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const browser = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome", "/usr/bin/chromium"].find(path => existsSync(path));
const editor = resolve(import.meta.dir, "../defaults/mods/file-editor");
const home = mkdtempSync(join(tmpdir(), "herdr-preview-"));
mkdirSync(join(home, "mods"));
symlinkSync(editor, join(home, "mods/file-editor"));
mkdirSync(join(home, "data"));
afterAll(() => rmSync(home, { recursive: true, force: true }));

// Python · 오피스 · LibreOffice 가 없는 윈도우입니다. 있는 것은 Edge 와 findstr 뿐입니다.
const calls: string[] = [];
let projectRoot = "";
async function exec(command: string, args: string[]) {
  calls.push(command);
  const run = (program: string, list: string[]) => {
    const r = spawnSync(program, list, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 60000 });
    return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
  };
  if (/msedge\.exe$/.test(command)) return run(browser!, args.map(arg => arg.startsWith("--") ? arg.replaceAll("\\", "/") : arg));
  if (command === "findstr") return run("grep", ["-lF", args[1].slice(3), args[2].replaceAll("\\", "/")]);
  if (command === "powershell.exe" && /Project-Root '[^']*'$/.test(args.at(-1)!)) return { code: 0, stdout: projectRoot, stderr: "" };
  if (command === "powershell.exe" && args.at(-1)!.includes("OpenRead")) {
    const file = /OpenRead\('([^']+)'\)/.exec(args.at(-1)!)![1];
    return { code: 0, stdout: [...readFileSync(file).subarray(0, 24)].join(" "), stderr: "" };
  }
  // PDF 의 쪽 수를 묻는 PowerShell(Windows.Data.Pdf) 자리입니다.
  if (command === "powershell" && args.at(-1)!.includes("Windows.Data.Pdf")) return { code: 0, stdout: "1\n", stderr: "" };
  return { code: 9009, stdout: "", stderr: "not found" };
}
mock.module("herdr", () => ({ appHome: () => home, home: () => home, exec, window: () => ({ platform: "windows" }), settings: () => ({}) }));
const { documentPreview, pageWords, pageTexts } = await import("../defaults/mods/file-editor/documents.js");
const previews = await import("../defaults/mods/file-editor/preview.js");
const JSZip = (await import("../defaults/mods/file-editor/vendor/jszip.min.js")).default as any;

let serial = 0;
function folder() {
  const dir = join(home, "data", `p${++serial}`);
  mkdirSync(dir);
  return dir;
}
async function zip(name: string, parts: Record<string, string>) {
  const file = new JSZip(), path = join(folder(), name);
  for (const [part, text] of Object.entries(parts)) file.file(part, text);
  writeFileSync(path, await file.generateAsync({ type: "uint8array" }));
  return path;
}
const read = (path: string, kind: string) => {
  const dir = folder(), source = join(dir, "file." + path.split(".").pop());
  copyFileSync(path, source);
  return documentPreview(kind, dir, source, () => { throw new Error("no page renderer in this test"); }, async (file: string) => ({ size: readFileSync(file).length }));
};
const python = (path: string) => JSON.parse(spawnSync("python3", ["-E", "-B", join(editor, "document-preview.py"), "portable", path], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout);

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const RELS = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
const book = () => zip("견적서.xlsx", {
  "xl/workbook.xml": `<workbook ${NS}><sheets><sheet name="견적 &amp; 비고" sheetId="1" r:id="rId1"/><sheet name="둘째" sheetId="2" r:id="rId2"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships ${RELS}><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>`,
  "xl/sharedStrings.xml": `<sst ${NS}><si><t>제목 &lt;가&gt; &amp; 나</t></si><si><r><t xml:space="preserve">일부 </t></r><r><rPr><b/></rPr><t>굵게</t></r></si><si><r><rPr><b/></rPr><t>모두 </t></r><r><rPr><b val="1"/></rPr><t>굵게</t></r></si></sst>`,
  "xl/theme/theme1.xml": `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2></a:clrScheme></a:themeElements></a:theme>`,
  "xl/styles.xml": `<styleSheet ${NS}><fonts><font><sz val="11"/><name val="맑은 고딕"/></font><font><b/><i/><u/><strike/><sz val="20"/><color rgb="FF1F4E79"/><name val="Arial"/></font><font><u val="none"/><color theme="4" tint="-0.249977111117893"/></font></fonts>`
    + `<fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="solid"><fgColor theme="4" tint="0.59999389629810485"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor theme="5" tint="-0.5"/></patternFill></fill></fills>`
    + `<borders><border/><border><left style="thin"><color auto="1"/></left><right style="thin"><color rgb="FFFF0000"/></right><top/><bottom style="none"/></border></borders>`
    + `<cellXfs><xf/><xf fontId="1" fillId="1" borderId="1"><alignment horizontal="center" vertical="top" wrapText="1"/></xf><xf fontId="2" fillId="2"/></cellXfs></styleSheet>`,
  "xl/worksheets/sheet1.xml": `<worksheet ${NS}><cols><col min="1" max="2" width="24.5" customWidth="1"/></cols><sheetData><row r="1" ht="42" customHeight="1"><c r="A1" s="1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c></row>`
    + `<row r="4" ht="15"><c r="B4" s="2"><v>1234.5</v></c><c r="C4" t="b"><v>1</v></c><c r="D4" t="inlineStr"><is><t>줄 하나
둘</t></is></c></row></sheetData><mergeCells><mergeCell ref="A1:B2"/></mergeCells></worksheet>`,
  "xl/worksheets/sheet2.xml": `<worksheet ${NS}><sheetData/></worksheet>`,
});

test.skipIf(!browser)("Windows reads a workbook with its formatting, without Office or Python", async () => {
  const path = await book(), result = await read(path, "sheet");
  expect(result).toEqual(python(path));
  const [sheet] = result.sheets, title = result.xfs[1];
  expect(sheet.name).toBe("견적 & 비고");
  expect(sheet.rows[0]).toEqual(["제목 <가> & 나", "", "일부 굵게", "모두 굵게"]);
  expect(sheet.rows[3]).toEqual(["", "1234.5", "TRUE", "줄 하나\n둘"]);
  expect(title).toEqual({ bold: true, italic: true, underline: true, strike: true, color: "#1F4E79", font: "Arial", size: 20, bg: "#B4C7E7", border: { l: "#000000", r: "#FF0000" }, align: "center", valign: "top", wrap: true });
  expect(sheet).toMatchObject({ cols: [[1, 2, 24.5]], heights: [[0, 42]], merges: [[0, 0, 1, 1]], rich: [[0, 2, [["일부 ", false], ["굵게", true]]]] });
  const page = previews.sheetPage(sheet, 0, 0, result.xfs);
  expect(page.rows[0]).toMatchObject({ height: 42, cells: [{ merge: { span: 2, joined: true } }, { merge: { span: 0, covered: true } }, {}, {}] });
}, 60000);

test.skipIf(!browser)("Windows reads the text of documents and spreadsheets of other suites", async () => {
  const office = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"';
  const ods = await zip("표.ods", { "content.xml": `<office:document-content ${office}><office:body><office:spreadsheet><table:table table:name="시트"><table:table-row><table:table-cell table:number-columns-repeated="2"><text:p>가<text:s text:c="3"/>나</text:p><text:p>다</text:p></table:table-cell><table:table-cell office:value="3.5"/></table:table-row><table:table-row table:number-rows-repeated="2"><table:table-cell/></table:table-row><table:table-row><table:table-cell><text:p>끝</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>` });
  expect(await read(ods, "sheet")).toEqual(python(ods));
  const odt = await zip("글.odt", { "content.xml": `<office:document-content ${office}><office:body><office:text><text:h>제목</text:h><text:p>본문 <text:span>안쪽</text:span> 뒤<text:tab/>탭<text:line-break/>줄</text:p></office:text></office:body></office:document-content>` });
  expect(await read(odt, "document")).toEqual(python(odt));
}, 60000);

test.skipIf(!browser)("A broken presentation says so instead of showing an empty page", async () => {
  const path = join(folder(), "깨짐.pptx");
  writeFileSync(path, "not a zip");
  await expect(read(path, "document")).rejects.toThrow("can't be previewed here");
}, 60000);

// 워드 문서에 끼운 HTML(altChunk)의 스크립트가 돌면 페이지 제목을 실패 표시로 바꿔, 미리보기가 오류가 됩니다.
test.skipIf(!browser)("Scripts in HTML embedded in a Word document do not run", async () => {
  const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const docx = await zip("끼운 글.docx", {
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="html" ContentType="text/html"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    "_rels/.rels": `<Relationships ${RELS}><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/_rels/document.xml.rels": `<Relationships ${RELS}><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/aFChunk" Target="chunk.html"/></Relationships>`,
    "word/chunk.html": `<p>끼운 글</p><script>top.document.title = "herdr-preview-failed"; new MutationObserver(() => { if (top.document.title !== "herdr-preview-failed") top.document.title = "herdr-preview-failed"; }).observe(top.document, { subtree: true, childList: true });</script>`,
    "word/document.xml": `<w:document ${w}><w:body><w:p><w:r><w:t>본문</w:t></w:r></w:p><w:altChunk r:id="rId1"/><w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>`,
  });
  const dir = folder(), source = join(dir, "file.docx");
  copyFileSync(docx, source);
  const shown: string[] = [];
  await documentPreview("document", dir, source, async (pdf: any) => { shown.push(JSON.stringify(pdf)); return { pages: 1 }; }, async (file: string) => ({ size: readFileSync(file).length }));
  expect(shown.join()).toContain("docx-preview.pdf");
}, 60000);

// 풀면 커지는 압축 파일은 다 풀기 전에 멈춥니다. 머리말에 적힌 크기는 믿지 않습니다.
test.skipIf(!browser)("A small file that unpacks to a huge one is refused", async () => {
  const file = new JSZip();
  file.file("content.xml", new Uint8Array(400 * 1024 * 1024));
  const bytes = await file.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  // 두 머리말의 풀린 크기를 100 으로 바꿉니다.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < bytes.length - 4; i++) {
    const mark = view.getUint32(i, true);
    if (mark === 0x04034b50) view.setUint32(i + 22, 100, true);
    else if (mark === 0x02014b50) view.setUint32(i + 24, 100, true);
  }
  for (const name of ["폭탄.ods", "폭탄.docx"]) {
    const path = join(folder(), name);
    writeFileSync(path, bytes);
    await expect(read(path, name.endsWith("ods") ? "sheet" : "document")).rejects.toThrow("can't be previewed here");
  }
}, 60000);

// 워드 문서의 뼈대입니다. body 는 <w:body> 안의 글입니다.
const word = (name: string, body: string) => zip(name, {
  "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  "_rels/.rels": `<Relationships ${RELS}><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  "word/document.xml": `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
});

// 태그가 많은 문서는 파일이 작아도 그리는 데 메모리를 몇 GB 씁니다. 그리기 전에 멈춰야 합니다.
test.skipIf(!browser)("A Word file with far too many paragraphs is not drawn", async () => {
  const path = await word("문단폭탄.docx", "<w:p/>".repeat(700000)), started = Date.now(), drawn: string[] = [];
  const dir = folder(), source = join(dir, "file.docx");
  copyFileSync(path, source);
  await documentPreview("document", dir, source, async (pdf: any) => { drawn.push(String(pdf)); return { pages: 1 }; }, async (file: string) => ({ size: readFileSync(file).length })).catch(() => {});
  expect(drawn).toEqual([]);
  expect(Date.now() - started).toBeLessThan(20000);
}, 60000);

// 쪽 나눔 표시가 없는 문서에서 가로 쪽이 앞의 세로 쪽에 붙으면 오른쪽이 잘립니다.
test.skipIf(!browser)("Portrait and landscape sections print on pages of their own size", async () => {
  const size = (w: number, h: number) => `<w:sectPr><w:pgSz w:w="${w}" w:h="${h}"/></w:sectPr>`;
  const text = (t: string, end = "") => `<w:p>${end ? `<w:pPr>${end}</w:pPr>` : ""}<w:r><w:t>${t}</w:t></w:r></w:p>`;
  const path = await word("세로가로.docx", text("세로") + text("세로 끝", size(11906, 16838)) + text("가로") + text("가로 끝", size(16838, 11906)) + text("다시 세로") + size(11906, 16838));
  const dir = folder(), source = join(dir, "file.docx");
  copyFileSync(path, source);
  await documentPreview("document", dir, source, async () => ({ pages: 3 }), async (file: string) => ({ size: readFileSync(file).length }));
  const boxes = [...readFileSync(join(dir, "docx-preview.pdf"), "latin1").matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)].map(m => m[1].trim().split(/\s+/).map(Number));
  expect(boxes.map(([, , w, h]) => w < h ? "세로" : "가로")).toEqual(["세로", "가로", "세로"]);
}, 60000);

// 색이 아닌 값을 그대로 넘기면 편집기 창이 그려지지 않습니다.
test.skipIf(!browser)("A workbook with a color that isn't one still opens", async () => {
  const path = await zip("이상한색.xlsx", {
    "xl/workbook.xml": `<workbook ${NS}><sheets><sheet name="가" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships ${RELS}><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/styles.xml": `<styleSheet ${NS}><fonts><font><color rgb="FFZZZZZZ"/></font></fonts><fills><fill><patternFill patternType="solid"><fgColor rgb="red000z"/></patternFill></fill></fills><borders><border/></borders><cellXfs><xf/><xf fontId="0" fillId="0"/></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": `<worksheet ${NS}><sheetData><row r="1"><c r="A1" s="1" t="inlineStr"><is><t>글</t></is></c></row></sheetData></worksheet>`,
  });
  const result = await read(path, "sheet");
  expect(result).toEqual(python(path));
  expect(JSON.stringify(result)).not.toMatch(/#ZZZZZZ|#RED|#ED000Z/i);
}, 60000);

test("A workbook with thousands of overlapping merges still draws quickly", () => {
  const sheet = { rows: Array.from({ length: 60 }, () => Array(24).fill("x")), merges: Array.from({ length: 200000 }, () => [0, 0, 4999, 255]) };
  const started = Date.now();
  expect(previews.sheetPage(sheet, 0, 0).rows[1].cells[0].merge).toMatchObject({ span: 24 });
  expect(Date.now() - started).toBeLessThan(200);
});

test("Merged cells keep the first cell's look on every row, also where the file has no cell", () => {
  const sheet = { rows: [["제목", "", "값"], [], ["아래", "", "끝"]], merges: [[0, 0, 1, 1]], styles: [[0, 0, 1]] };
  const page = previews.sheetPage(sheet, 0, 0, [{}, { bg: "#FFFF00" }]);
  expect(page.rows[1].cells).toMatchObject([{ display: "", style: { bg: "#FFFF00" }, merge: { span: 2, joined: false } }, { merge: { span: 0, covered: true } }]);
  expect(page.rows[0].cells[0]).toMatchObject({ display: "제목", merge: { span: 2, joined: true } });
});

// 그려진 그림(page.png)을 다시 읽어, 왼쪽에서 50px 자리의 색을 높이마다 적습니다.
function colors(dir: string, heights: number[]) {
  const png = readFileSync(join(dir, "page.png")).toString("base64"), probe = join(dir, "probe.html");
  writeFileSync(probe, `<pre id="out"></pre><script>const i=new Image();i.onload=()=>{const c=document.createElement("canvas");c.width=i.width;c.height=i.height;const x=c.getContext("2d");x.drawImage(i,0,0);document.getElementById("out").textContent=${JSON.stringify(heights)}.map(y=>[...x.getImageData(50,y,1,1).data].slice(0,3).join()).join(" ")};i.src="data:image/png;base64,${png}"</script>`);
  const dom = spawnSync(browser!, ["--headless=new", "--user-data-dir=" + join(dir, "probe"), "--no-first-run", "--virtual-time-budget=5000", "--dump-dom", "file://" + probe], { encoding: "utf8", timeout: 60000 }).stdout;
  return /<pre id="out">([^<]*)/.exec(dom)?.[1];
}

test.skipIf(!browser)("Windows draws an HTML file with the project's own pictures and styles only", async () => {
  const project = folder();
  mkdirSync(join(project, "site")); mkdirSync(join(project, "css"));
  projectRoot = project;
  // 1×1 빨간 그림
  const red = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC", "base64");
  writeFileSync(join(project, "site/red.png"), red); writeFileSync(join(project, "css/red.png"), red); writeFileSync(join(home, "outside.png"), red);
  writeFileSync(join(project, "css/a.css"), '#css { background: url("red.png"); width: 100px; height: 100px }');
  const text = `<!doctype html><html><head><link rel="stylesheet" href="/css/a.css"><style>body{margin:0} img,div{display:block;width:100px;height:100px}</style></head><body>`
    + `<img src="red.png"><div id="css"></div><img src="${"../".repeat(9)}outside.png"><script>document.body.style.background = "blue"</script><div onclick="1"></div></body></html>`;
  const media = await previews.readTextPreview("html", join(project, "site/page.html"), null, text);
  expect(media).toMatchObject({ width: 1080, height: 1440 });
  const source = readFileSync(join(media.dir, "render.html"), "utf8");
  expect(source).toContain("default-src 'none'");
  // 앞의 두 칸은 빨강, 폴더 밖 그림 · 스크립트 자리는 흰색입니다.
  expect(colors(media.dir, [50, 150, 250, 1000])).toBe("255,0,0 255,0,0 255,255,255 255,255,255");
}, 90000);

// 큰 그림을 여러 번 쓰는 스타일시트를 그대로 넣으면 글자가 한도를 넘어 빈 화면이 됩니다.
test.skipIf(!browser)("A style sheet that repeats a large picture still draws the page", async () => {
  const project = folder();
  projectRoot = project;
  writeFileSync(join(project, "big.png"), Buffer.alloc(7 * 1024 * 1024, 1));
  const text = `<!doctype html><html><head><style>body{margin:0} div{height:100px;background:#f00}${Array.from({ length: 90 }, (_, i) => `.a${i}{background:url(big.png)}`).join("")}</style></head><body><div></div></body></html>`;
  const media = await previews.readTextPreview("html", join(project, "page.html"), null, text);
  expect(colors(media.dir, [50, 150])).toBe("255,0,0 255,255,255");
}, 120000);

for (const path of (process.env.PREVIEW_FILES ?? "").split(",").filter(Boolean)) {
  test.skipIf(!browser)(`Same result as the Python reader: ${path}`, async () => {
    expect(await read(path, /\.(xlsx|ods)$/.test(path) ? "sheet" : "document")).toEqual(python(path));
  }, 120000);
}

test.skipIf(!browser)("Windows reads where the words of a page are, for finding in it", async () => {
  const dir = folder(), html = join(dir, "page.html"), source = join(dir, "file.pdf");
  writeFileSync(html, `<meta charset="utf-8"><style>@page{size:600px 800px;margin:0}body{margin:0;font:20px/30px sans-serif}p{position:absolute;left:60px;margin:0;white-space:nowrap}</style><p style="top:100px">침투 테스트는 High 로</p><p style="top:400px">둘째 줄</p>`);
  spawnSync(browser!, ["--headless=new", "--disable-gpu", "--no-pdf-header-footer", `--print-to-pdf=${source}`, "file://" + html], { timeout: 60000 });
  const media = { dir, source, pages: 1, renderer: "windows" }, got: any[] = [];
  await pageWords(media, (list: any[]) => { got.push(...list); });
  expect(got).toHaveLength(1);
  expect(got[0].text.replace(/\s+/g, " ").trim()).toBe("침투 테스트는 High 로 둘째 줄");
  const { boxes, findPages, scan } = await import("../defaults/mods/file-editor/find.js");
  const s = scan((add: any) => findPages(got, () => true, "둘째", {}, add));
  s.run(Infinity);
  const [box] = boxes(got[0], s.matches[0]);
  expect(box.x0).toBeCloseTo(0.1, 2);
  expect(box.y0 * 800).toBeGreaterThan(395); expect(box.y1 * 800).toBeLessThan(435);
  expect((await pageTexts(media))[0]).toContain("침투");
}, 60000);

// All conversions run on a private staged copy. Only a deliberate Open externally
// hands the source file to the desktop. No package installation or cloud services.
import { appHome, exec, window as app } from "herdr";
import { mkdir, writeFile, readdir, readFile } from "fs/promises";
import { pageOf, trimLine } from "./find.js";

const found = new Map();
async function find(name, candidates, args) {
  const cached = found.get(name);
  if (cached?.until > Date.now()) return cached.command;
  for (const command of candidates) {
    try {
      const result = await exec(command, args, { timeout: 4000 });
      if (result.code !== 0) continue;
      found.set(name, { command, until: Date.now() + 60000 });
      return command;
    } catch { /* try another location */ }
  }
  found.set(name, { command: null, until: Date.now() + 15000 });
  return null;
}

export function forgetTools() { found.clear(); }

async function run(command, args, timeout = 15000) {
  const r = await exec(command, args, { timeout });
  if (r.code !== 0) throw new Error("Conversion failed");
  return r.stdout;
}

// HERDR ko: 윈도우는 Poppler · MuPDF 가 없어도 Windows.Data.Pdf(PowerShell)로 쪽 수를 세고 한 쪽씩 그립니다(파일 패널과 같은 방식).
// 쪽 번호가 0 이면 쪽 수만 돌려줍니다. 큰따옴표는 쓰지 않습니다(PowerShell 5.1 이 다른 프로그램에 넘기는 인자에서 큰따옴표를 지움).
const WIN_PDF = [
  "param($pdf, $page, $png, $edge)",
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Runtime.WindowsRuntime",
  "$m = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }",
  "$op = $m | Where-Object { $_.GetParameters()[0].ParameterType.Name -match '^IAsyncOperation.1$' } | Select-Object -First 1",
  "$act = $m | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1",
  "function Wait-Op($o, [type]$t) { $task = $op.MakeGenericMethod($t).Invoke($null, @($o)); $task.Wait(); $task.Result }",
  "function Wait-Act($a) { $act.Invoke($null, @($a)).Wait() }",
  "[void][Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]",
  "[void][Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]",
  "$file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($pdf)) ([Windows.Storage.StorageFile])",
  "$doc = Wait-Op ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])",
  "if ([int]$page -le 0) { return [string]$doc.PageCount }",
  "$p = $doc.GetPage([int]$page - 1); $w = $p.Size.Width; $h = $p.Size.Height; $scale = [double]$edge / [Math]::Max($w, $h)",
  "$o = New-Object Windows.Data.Pdf.PdfPageRenderOptions",
  "$o.DestinationWidth = [uint32][Math]::Round($w * $scale); $o.DestinationHeight = [uint32][Math]::Round($h * $scale)",
  "$folder = Wait-Op ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync((Split-Path $png))) ([Windows.Storage.StorageFolder])",
  "$out = Wait-Op ($folder.CreateFileAsync((Split-Path $png -Leaf), [Windows.Storage.CreationCollisionOption]::ReplaceExisting)) ([Windows.Storage.StorageFile])",
  "$s = Wait-Op ($out.OpenAsync([Windows.Storage.FileAccessMode]::ReadWrite)) ([Windows.Storage.Streams.IRandomAccessStream])",
  "Wait-Act ($p.RenderToStreamAsync($s, $o)); $s.Dispose(); $p.Dispose()",
  "'ok'",
].join("\n");

// HERDR ko: 윈도우는 오피스가 있다는 전제로 PowerShell 에서 Word · PowerPoint · Excel 에 PDF 내보내기를 시켜 쪽 그림으로 보입니다.
// 매크로는 강제로 끄고(AutomationSecurity 3) 읽기 전용으로, 창을 띄우지 않고 엽니다. 오피스가 없으면 New-Object 가 실패해 다음 방법으로 넘어갑니다.
// PowerPoint 는 프로세스가 하나뿐이라 New-Object 가 켜 둔 창에 붙습니다. 이미 켜져 있었으면 연 문서만 닫고 끄지 않습니다.
// Word · Excel 에는 틀린 암호('-')를 넘깁니다. 암호 걸린 문서가 보이지 않는 암호 창에서 기다리지 않고 바로 실패합니다(암호 없는 문서는 무시함).
const WIN_OFFICE = [
  "param($src, $pdf, $kind)",
  "$ErrorActionPreference = 'Stop'",
  "if ($kind -eq 'powerpoint') {",
  "  $open = [bool](Get-Process POWERPNT -ErrorAction SilentlyContinue)",
  "  $app = New-Object -ComObject PowerPoint.Application; $safe = $app.AutomationSecurity; $doc = $null",
  "  try { $app.AutomationSecurity = 3; $doc = $app.Presentations.Open($src, -1, 0, 0); $doc.SaveAs($pdf, 32) }",
  "  finally { if ($doc) { $doc.Close() }; $app.AutomationSecurity = $safe; if (!$open) { $app.Quit() } }",
  "} elseif ($kind -eq 'excel') {",
  "  $app = New-Object -ComObject Excel.Application",
  "  try { $app.Visible = $false; $app.DisplayAlerts = $false; $app.AutomationSecurity = 3; $doc = $app.Workbooks.Open($src, 0, $true, 5, '-'); $doc.ExportAsFixedFormat(0, $pdf); $doc.Close($false) } finally { $app.Quit() }",
  "} else {",
  "  $app = New-Object -ComObject Word.Application",
  "  try { $app.Visible = $false; $app.DisplayAlerts = 0; $app.AutomationSecurity = 3; $doc = $app.Documents.Open($src, $false, $true, $false, '-'); $doc.ExportAsFixedFormat($pdf, 17); $doc.Close(0) } finally { $app.Quit() }",
  "}",
  "[void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app)",
  "'ok'",
].join("\n");

// PowerShell 의 홑따옴표 글자입니다. 둥근 홑따옴표도 따옴표로 읽으므로 같이 겹칩니다.
const psQuote = text => "'" + String(text).replace(/['‘’‚‛]/g, "$&$&") + "'";
const winPath = path => String(path).replace(/\//g, "\\");

// HERDR ko: PowerShell 5.1 은 WinRT 개체를 남긴 채 끝나면 그림을 다 쓰고도 접근 위반(0xC0000005)으로 끝날 때가 있습니다.
// 그래서 종료 코드 대신 마지막 줄(쪽 수, 또는 다 그린 뒤의 ok)로 성공을 봅니다(파일 패널 defaults/mods/files/main.js 와 같음).
async function windowsPdf(pdf, page, png = "", edge = 0) {
  const script = `& {\n${WIN_PDF}\n} ${psQuote(winPath(pdf))} ${page} ${psQuote(png ? winPath(png) : "")} ${edge}`;
  const r = await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], { timeout: 120000 });
  const last = String(r.stdout ?? "").trim().split(/\r?\n/).pop() ?? "";
  if (page > 0 ? last !== "ok" : !/^\d+$/.test(last)) throw new Error("Conversion failed");
  return last;
}

async function officeApp(dir, source) {
  const kind = /\.(pptx?|odp)$/i.test(source) ? "powerpoint" : /\.(xlsx?|xlsm|ods)$/i.test(source) ? "excel" : "word";
  const pdf = dir + "/office.pdf";
  await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", `& {\n${WIN_OFFICE}\n} ${psQuote(winPath(source))} ${psQuote(winPath(pdf))} ${kind}`], 180000);
  return pdf;
}

// HERDR ko: 모드에 같이 넣은 렌더러(vendor/)와 읽기 · 그리기 스크립트(pages/)를 윈도우에 기본으로 있는 Edge 로 창 없이 돌립니다.
// 렌더러 · 문서는 Edge 가 파일 주소로 직접 읽습니다(모드의 파일 읽기는 허락된 폴더 밖인 모드 폴더를 못 읽음).
// 프로필은 미리보기 폴더 안에 따로 두어 켜 둔 Edge 와 섞이지 않고, csp 가 file: 밖의 요청(네트워크)을 막습니다.
export function fileUrl(path) {
  path = String(path).replace(/\\/g, "/");
  // //서버/공유 로 시작하는 네트워크 경로는 서버가 주소의 호스트 자리에 옵니다.
  return (path.startsWith("//") ? "file:" : "file:///") + encodeURI(path.replace(/^\/(?!\/)/, "")).replace(/#/g, "%23").replace(/\?/g, "%3F");
}
const vendorUrl = () => fileUrl(appHome() + "/mods/file-editor/vendor");
export const pagesUrl = () => fileUrl(appHome() + "/mods/file-editor/pages");
// Edge 를 지운 컴퓨터는 Chrome 으로 돌립니다.
const EDGE = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe"];
// 페이지마다 새로 만든 표(nonce)가 붙은 스크립트만 돕니다. 남이 만든 문서에 든 HTML · 스크립트는 돌지 않습니다.
const token = () => Array.from({ length: 4 }, () => Math.random().toString(36).slice(2)).join("");
const csp = nonce => `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; connect-src file:; style-src 'unsafe-inline'; `
  + `img-src data: blob:; font-src data: blob:; base-uri 'none'; form-action 'none'">`;

// 그림이 든 문서는 창 없는 브라우저가 드물게 끝나지 않습니다(맥 Chrome 실측 300번에 9번, 평소 1초 안). 그래서 45초에 끊고 새 프로필로 한 번 더 돌립니다.
const TRIES = [45000, 120000];
export async function headless(dir, html, output) {
  const page = dir + "/render.html";
  await writeFile(page, html);
  for (const command of EDGE) {
    for (const [i, limit] of TRIES.entries()) {
      const started = Date.now();
      try {
        return await run(command, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--allow-file-access-from-files",
          "--user-data-dir=" + winPath(`${dir}/edge-profile${i || ""}`), "--virtual-time-budget=30000", ...output, fileUrl(page)], limit);
      } catch {
        // 시간이 넘은 것이 아니면(그 자리에 없음 등) 다음 자리의 브라우저로 넘어갑니다.
        if (Date.now() - started < limit) break;
        if (i === TRIES.length - 1) throw new Error("Conversion failed");
      }
    }
  }
  throw new Error("Edge unavailable");
}

// 페이지를 PDF 로 인쇄합니다. 그리다 실패한 페이지는 제목이 FAILED 라, PDF 의 제목 칸에서 찾아 실패로 봅니다(빈 쪽을 보이지 않고 다음 방법으로 넘어감).
const FAILED = "herdr-preview-failed";
async function printed(dir, html, name) {
  const pdf = dir + "/" + name;
  await headless(dir, html, ["--no-pdf-header-footer", "--print-to-pdf=" + winPath(pdf)]);
  const found = await exec("findstr", ["/m", "/c:" + FAILED, winPath(pdf)], { timeout: 10000 });
  if (found.code === 0) throw new Error("Conversion failed");
  return pdf;
}

// HERDR ko: 오피스가 없는 윈도우의 워드(docx)는 docx-preview 로 쪽을 그려 Edge 로 PDF 인쇄합니다.
// 워드가 저장할 때 남긴 쪽 나눔 표시를 따르고, 쪽 크기는 구역마다 문서에 적힌 크기입니다.
async function docxPreview(dir, source) {
  const nonce = token();
  const html = `<!doctype html><html><head><meta charset="utf-8">${csp(nonce)}
<style>html,body{margin:0;padding:0;background:#fff}.docx-wrapper{background:#fff!important;padding:0!important;display:block!important}
.docx-wrapper>section.docx{box-shadow:none!important;margin:0!important;break-after:page}</style>
<script nonce="${nonce}" src="${vendorUrl()}/jszip.min.js"></script><script nonce="${nonce}" src="${vendorUrl()}/docx-preview.min.js"></script></head><body><div id="c"></div><script nonce="${nonce}">
// docx-preview 는 압축을 크기 제한 없이 풉니다. 먼저 풀리는 크기와 XML 태그 수만 세어, 256 MiB 나 60만 개를 넘는 문서는 그리지 않습니다(머리말에 적힌 크기는 믿지 않음).
// 태그가 많은 문서는 파일이 작아도 그리는 데 메모리를 몇 GB 씁니다(16 KB 문서에서 4 GB 실측). 60만 개는 글만 있는 문서로 몇백 쪽입니다.
async function checkSize(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  let left = 256 * 1024 * 1024, tags = 600000;
  for (const file of Object.values(zip.files)) {
    if (!file.dir) await new Promise((done, fail) => {
      const stream = file.internalStream("uint8array");
      const xml = /\\.(xml|rels)$/i.test(file.name);
      stream.on("data", chunk => {
        left -= chunk.length;
        if (xml) for (let i = 0; i < chunk.length; i++) if (chunk[i] === 60) tags--;
        if (left < 0 || tags < 0) { stream.pause(); fail(new Error("too large")); }
      }).on("error", fail).on("end", done).resume();
    });
  }
}
// 쪽 번호 필드(PAGE)는 워드가 저장해 둔 값으로 그려져 모든 쪽이 같은 번호가 됩니다.
// 머리말 · 꼬리말 XML 에서 그 저장값을 찾아, 그린 쪽마다 그 쪽의 번호로 바꿉니다.
async function pageFieldValues(bytes) {
  const zip = await JSZip.loadAsync(bytes), found = new Set();
  const texts = xml => [...xml.matchAll(/<w:t(?:\\s[^>]*)?>([^<]*)<\\/w:t>/g)].map(m => m[1].trim());
  for (const name of Object.keys(zip.files).filter(n => /^word\\/(header|footer)\\d*\\.xml$/.test(n))) {
    const xml = await zip.file(name).async("string");
    for (const m of xml.matchAll(/<w:fldSimple[^>]*w:instr="\\s*PAGE\\b[^"]*"[^>]*>([\\s\\S]*?)<\\/w:fldSimple>/g)) texts(m[1]).forEach(t => found.add(t));
    for (const m of xml.matchAll(/<w:instrText[^>]*>\\s*PAGE\\b[^<]*<\\/w:instrText>([\\s\\S]*?)w:fldCharType="end"/g)) texts(m[1].split('w:fldCharType="separate"')[1] ?? "").forEach(t => found.add(t));
  }
  found.delete("");
  return found;
}
// 쪽 크기가 바뀌는 구역(세로 → 가로) 사이에 쪽 나눔을 넣습니다. docx-preview 는 바뀐 구역을 앞 구역의 쪽에 이어 그려, 넓은 쪽의 오른쪽이 잘립니다.
function splitSizes(body) {
  const ends = body.children.filter(p => p.type === "paragraph" && p.sectionProps);
  const size = props => (props?.pageSize?.width ?? "") + " " + (props?.pageSize?.height ?? "");
  ends.forEach((p, i) => {
    if (size(p.sectionProps) !== size(ends[i + 1]?.sectionProps ?? body.props)) p.children = [...(p.children ?? []), { type: "run", children: [{ type: "break", break: "page" }] }];
  });
}
(async () => {
  const bytes = new Uint8Array(await (await fetch("${fileUrl(source)}")).arrayBuffer());
  await checkSize(bytes);
  const options = { breakPages: true, ignoreLastRenderedPageBreak: false, inWrapper: true, experimental: true, useBase64URL: true, renderAltChunks: false };
  const word = await docx.parseAsync(bytes, options), box = document.getElementById("c");
  splitSizes(word.documentPart.body);
  for (const node of await docx.renderDocument(word, options)) box.appendChild(node);
  const values = await pageFieldValues(bytes).catch(() => new Set());
  document.querySelectorAll("section.docx").forEach((section, i) => section.querySelectorAll("header *, footer *").forEach(el => {
    const text = el.textContent.trim();
    if (el.children.length === 0 && values.has(text)) el.textContent = el.textContent.replace(text, String(i + 1));
  }));
  // 쪽마다 문서에 적힌 크기로 인쇄합니다. 크기가 같은 쪽은 이름(@page 이름)을 같이 씁니다.
  const css = document.createElement("style"), names = new Map();
  for (const section of document.querySelectorAll("section.docx")) {
    const size = section.style.width + " " + section.style.minHeight;
    if (!names.has(size)) names.set(size, "size" + names.size);
    section.style.page = names.get(size);
  }
  css.textContent = [...names].map(([size, name], i) => (i ? "" : "@page { size: " + size + "; margin: 0 } ") + "@page " + name + " { size: " + size + "; margin: 0 }").join(" ");
  document.head.appendChild(css);
})().catch(() => { document.title = "${FAILED}"; });
</script></body></html>`;
  return printed(dir, html, "docx-preview.pdf");
}

// HERDR ko: 오피스가 없는 윈도우의 파워포인트(pptx)는 같이 넣은 pages/pptx-page.js 로 슬라이드를 그려 Edge 로 PDF 인쇄합니다.
async function pptxPreview(dir, source) {
  const nonce = token();
  const html = `<!doctype html><html><head><meta charset="utf-8">${csp(nonce)}<style>html,body{margin:0;padding:0;background:#fff}</style>
<script nonce="${nonce}" src="${vendorUrl()}/jszip.min.js"></script><script nonce="${nonce}" src="${pagesUrl()}/pptx-page.js"></script></head><body><div id="c"></div><script nonce="${nonce}">
(async () => {
  const bytes = new Uint8Array(await (await fetch("${fileUrl(source)}")).arrayBuffer());
  const { width, height } = await renderPptx(bytes, document.getElementById("c"));
  const css = document.createElement("style");
  css.textContent = "@page { size: " + width + "px " + height + "px; margin: 0 }";
  document.head.appendChild(css);
})().catch(() => { document.title = "${FAILED}"; });
</script></body></html>`;
  return printed(dir, html, "pptx-preview.pdf");
}

// HERDR ko: 페이지가 <pre id="out"> 에 적은 JSON 을 --dump-dom 으로 받습니다.
async function pageJson(dir, html) {
  const found = /<pre id="out">([\s\S]*?)<\/pre>/.exec(await headless(dir, html, ["--dump-dom"]));
  if (!found || !found[1]) throw new Error("No result");
  const entities = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&amp;": "&", "&nbsp;": "\u00a0" };
  return JSON.parse(found[1].replace(/&(lt|gt|quot|#39|amp|nbsp);/g, m => entities[m]));
}

// HERDR ko: Python 없이 표(xlsx · ods)와 글(docx · pptx · odt · odp)을 읽습니다. 결과는 document-preview.py 의 portable 과 같습니다.
async function edgeRead(dir, source) {
  const nonce = token();
  return pageJson(dir, `<!doctype html><html><head><meta charset="utf-8">${csp(nonce)}
<script nonce="${nonce}" src="${vendorUrl()}/jszip.min.js"></script><script nonce="${nonce}" src="${pagesUrl()}/office-read.js"></script></head><body><pre id="out"></pre><script nonce="${nonce}">
(async () => {
  const bytes = new Uint8Array(await (await fetch("${fileUrl(source)}")).arrayBuffer());
  const result = await readOffice(bytes, "${source.split(".").pop().toLowerCase().replace(/[^a-z]/g, "")}");
  document.querySelectorAll("script").forEach(el => el.remove());
  document.getElementById("out").textContent = JSON.stringify(result);
})().catch(() => {});
</script></body></html>`);
}

// 읽기 전용 글 뽑기입니다. 윈도우에 Python 이 없으면 Edge 로 읽습니다.
async function portable(dir, source) {
  try { return await python("portable", source); }
  catch (error) {
    if (app()?.platform !== "windows") throw error;
    return edgeRead(dir, source);
  }
}

// HERDR ko: 윈도우의 rtf 는 기본으로 있는 글 상자(RichTextBox)로 글만 뽑습니다(맥의 textutil 자리).
async function windowsRtf(source) {
  const text = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command",
    `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); Add-Type -AssemblyName System.Windows.Forms; `
    + `$b=New-Object Windows.Forms.RichTextBox; $b.LoadFile(${psQuote(winPath(source))}); $b.Text`], 30000);
  if (!text.trim()) throw new Error("No readable text");
  return { plain: text.slice(0, 200000), clipped: text.length > 200000 };
}

// HERDR ko: 쪽 글 복사가 쓰는 쪽마다의 글입니다(쪽 그림으로 보이는 PDF · 워드 · 파워포인트).
// Poppler(pdftotext) → 맥은 PDFKit(맥 기본), 윈도우는 같이 넣은 pdf.js 를 Edge 로 돌립니다. 그림만 있는 쪽은 빈 글입니다.
const PDFKIT_TEXT = [
  'ObjC.import("PDFKit");',
  "function run(argv) {",
  "  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));",
  '  if (!doc || doc.isNil()) throw new Error("unreadable");',
  "  const out = [];",
  "  for (let i = 0; i < doc.pageCount; i++) { const text = doc.pageAtIndex(i).string; out.push(text && !text.isNil() ? text.js : String()); }",
  "  return JSON.stringify(out);",
  "}",
];

// HERDR ko: 쪽마다 줄의 낱말과 자리([글, x0, y0, x1, y1, 앞 낱말에 붙음], 보이는 쪽 크기의 비율, 위가 0)입니다. 돌린 쪽은 돌린 뒤의 자리로 바꿉니다.
// PDFKit 의 글은 한 줄이나 낱말 가운데서도 줄바꿈이 들어 있어(글꼴이 바뀌는 자리 등), 줄과 띄어쓰기는 자리로 가립니다. 글자 높이의 0.12 보다 가까우면 붙은 글자입니다.
const PDFKIT_WORDS = `ObjC.import("PDFKit");
function run(argv) {
  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
  if (!doc || doc.isNil()) throw new Error("unreadable");
  const out = [];
  for (let i = 0; i < doc.pageCount; i++) {
    const page = doc.pageAtIndex(i), box = page.boundsForBox(1), turn = ((page.rotation % 360) + 360) % 360, text = page.string, lines = [];
    let last = null;
    for (const m of text && !text.isNil() ? text.js.matchAll(/[^\\s\\u0000-\\u001f]+/g) : []) {
      const r = page.selectionForRange($.NSMakeRange(m.index, m[0].length)).boundsForPage(page);
      const now = { x0: r.origin.x, x1: r.origin.x + r.size.width, y0: r.origin.y, y1: r.origin.y + r.size.height }, middle = (now.y0 + now.y1) / 2;
      const beside = last && middle > last.y0 && middle < last.y1 && now.x0 > last.x0;
      if (!beside) lines.push([]);
      const x0 = (now.x0 - box.origin.x) / box.size.width, x1 = (now.x1 - box.origin.x) / box.size.width;
      const y0 = 1 - (now.y1 - box.origin.y) / box.size.height, y1 = 1 - (now.y0 - box.origin.y) / box.size.height;
      const at = turn === 90 ? [1 - y1, x0, 1 - y0, x1] : turn === 180 ? [1 - x1, 1 - y1, 1 - x0, 1 - y0] : turn === 270 ? [y0, 1 - x1, y1, 1 - x0] : [x0, y0, x1, y1];
      lines[lines.length - 1].push([m[0], ...at.map(v => Math.round(v * 1e5) / 1e5), Boolean(beside && now.x0 - last.x1 < r.size.height * 0.12)]);
      last = now;
    }
    out.push(lines);
  }
  return JSON.stringify(out);
}`;

// 유니코드 표(ToUnicode)가 없는 한중일 CID 글꼴은 vendor/cmaps 의 문자 표(CMap)로 글을 풉니다(맥 Pages 가 내보낸 PDF 의 한글이 그렇습니다).
async function pdfjsRead(dir, source, body) {
  const nonce = token();
  // 작업자 모듈이 globalThis.pdfjsWorker 를 두면 pdf.js 는 따로 작업자를 띄우지 않고 이 페이지에서 읽습니다(모듈은 적힌 순서로 돎).
  // 다 읽으면 스크립트를 지워, --dump-dom 이 결과(<pre id="out">)만 내보내게 합니다.
  const html = `<!doctype html><html><head><meta charset="utf-8">${csp(nonce)}</head><body><pre id="out"></pre>
<script nonce="${nonce}" type="module" src="${vendorUrl()}/pdf.worker.min.mjs"></script>
<script nonce="${nonce}" type="module" src="${vendorUrl()}/pdf.min.mjs"></script>
<script nonce="${nonce}" type="module">
const doc = await globalThis.pdfjsLib.getDocument({ url: "${fileUrl(source)}", isEvalSupported: false, useSystemFonts: false, disableFontFace: true, useWasm: false,
  cMapUrl: "${vendorUrl()}/cmaps/", cMapPacked: true, useWorkerFetch: false }).promise;
const pages = [];
for (let i = 1; i <= doc.numPages; i++) {
  const page = await doc.getPage(i), content = await page.getTextContent();
${body}
}
document.querySelectorAll("script").forEach(el => el.remove());
document.getElementById("out").textContent = JSON.stringify(pages);
</script></body></html>`;
  return pageJson(dir, html);
}
const pdfjsTexts = (dir, source) => pdfjsRead(dir, source, `  pages.push(content.items.map(item => (item.str ?? "") + (item.hasEOL ? "\\n" : "")).join(""));`);
// HERDR ko: 쪽마다 줄의 글 조각과 자리입니다. 조각의 자리는 글 기준선의 왼쪽 끝이라, 글꼴의 오름 · 내림(ascent · descent)으로 위 · 아래를 셉니다.
const pdfjsPages = (dir, source) => pdfjsRead(dir, source, `  const view = page.getViewport({ scale: 1 }), lines = [[]], at = n => Math.round(n * 1e5) / 1e5;
  for (const item of content.items) {
    if (item.str) {
      const m = globalThis.pdfjsLib.Util.transform(view.transform, item.transform), high = Math.hypot(m[2], m[3]), font = content.styles[item.fontName] ?? {};
      const up = high * Math.min(font.ascent > 0 ? font.ascent : 0.85, 0.92), down = high * Math.min(font.descent < 0 ? -font.descent : 0.2, 0.25);
      lines.at(-1).push([item.str, at(m[4] / view.width), at((m[5] - up) / view.height), at((m[4] + item.width) / view.width), at((m[5] + down) / view.height)]);
    }
    if (item.hasEOL) lines.push([]);
  }
  pages.push(lines);`);

// 읽은 글의 제어 문자(줄바꿈 · 탭 빼고)는 띄어쓰기로 바꿉니다. Chromium 이 인쇄한 PDF 는 띄어쓰기를 \u0001 로 읽힙니다.
const cleanText = text => String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ");

export async function pageTexts(media) {
  return (await readPageTexts(media)).map(cleanText);
}

async function readPageTexts(media) {
  const pages = media.pages;
  try {
    const parts = (await run("pdftotext", ["-enc", "UTF-8", media.source, "-"], 60000)).split("\f");
    if (parts.length >= pages) return parts.slice(0, pages);
  } catch { /* no Poppler */ }
  if (app()?.platform === "macos") {
    return JSON.parse(await run("/usr/bin/osascript", ["-l", "JavaScript", ...PDFKIT_TEXT.flatMap(line => ["-e", line]), media.source], 60000));
  }
  if (app()?.platform === "windows") return pdfjsTexts(media.dir, media.source);
  throw new Error("No reader for page text");
}

// HERDR ko: 쪽 그림 문서에서 찾기가 쓰는 쪽마다의 글과 그 자리입니다(find.js 의 pageOf 모양). 읽는 대로 got(쪽들) 을 부르고, got 이 false 를 돌려주면 멈춥니다.
// 자리가 쪽 그림과 맞게, 쪽 그림을 그린 도구와 같은 쪽 크기를 보는 도구로 읽습니다: Poppler 로 그렸으면 pdftotext(MediaBox), 아니면 맥은 PDFKit, 윈도우는 pdf.js(둘 다 CropBox).
const WORDS_AT_ONCE = 20;
export async function pageWords(media, got) {
  if (media.renderer === "poppler") {
    let given = false;
    try {
      let ok = true;
      for (let from = 1; from <= media.pages && ok; from += WORDS_AT_ONCE) {
        const to = Math.min(media.pages, from + WORDS_AT_ONCE - 1);
        const pages = bboxPages(await run("pdftotext", ["-enc", "UTF-8", "-bbox-layout", "-f", String(from), "-l", String(to), media.source, "-"], 60000));
        if (pages.length !== to - from + 1) throw new Error("Conversion failed");
        given = true;
        ok = got(pages) !== false;
      }
      return;
    } catch (error) { if (given) throw error; /* no Poppler */ }
  }
  if (app()?.platform === "macos") {
    const pages = JSON.parse(await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", PDFKIT_WORDS, media.source], 120000));
    return void got(pages.map(lines => pageOf(lines)));
  }
  if (app()?.platform === "windows") return void got((await pdfjsPages(media.dir, media.source)).map(lines => pageOf(lines.map(line => line.map(([text, ...box]) => [cleanText(text), ...box])), "")));
  throw new Error("No reader for page text");
}

// pdftotext -bbox-layout 의 쪽 · 줄 · 낱말입니다. 돌린 쪽(Rotate)은 자리는 돌린 뒤의 것이고 쪽 크기는 돌리기 전의 것이라, 자리가 쪽을 넘으면 크기를 바꿔 봅니다.
export function bboxPages(html) {
  const unescape = text => text.replace(/&(?:lt|gt|quot|apos|amp|#(\d+));/g, (all, code) => code ? String.fromCodePoint(Number(code)) : { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&amp;": "&" }[all]);
  return html.split(/<page /).slice(1).map(part => {
    let [, width, height] = /^width="([\d.]+)" height="([\d.]+)"/.exec(part).map(Number);
    const lines = part.split(/<line /).slice(1).map(line => [...line.matchAll(/<word xMin="(-?[\d.]+)" yMin="(-?[\d.]+)" xMax="(-?[\d.]+)" yMax="(-?[\d.]+)">([^<]*)<\/word>/g)]
      .map(([, x0, y0, x1, y1, text]) => [cleanText(unescape(text)), Number(x0), Number(y0), Number(x1), Number(y1)]));
    const reach = at => lines.reduce((most, line) => line.reduce((most, word) => Math.max(most, word[at]), most), 0);
    if ((reach(3) > width + 1 && width < height) || (reach(4) > height + 1 && height < width)) [width, height] = [height, width];
    return pageOf(lines.map(line => trimLine(line).map(([text, x0, y0, x1, y1]) => [text, x0 / width, y0 / height, x1 / width, y1 / height])));
  });
}

export async function renderPage(media, page, prefix, edge) {
  const n = String(page), size = String(edge);
  if (media.renderer === "windows") {
    await windowsPdf(media.source, page, prefix + ".png", edge);
  } else if (media.renderer === "mutool") {
    await run("mutool", ["draw", "-q", "-w", size, "-h", size, "-o", prefix + ".png", media.source, n]);
  } else {
    await run("pdftoppm", ["-f", n, "-l", n, "-scale-to", size, "-singlefile", "-png", media.source, prefix]);
  }
}

async function paged(source, start) {
  const renderers = app()?.platform === "windows" ? ["windows", "poppler", "mutool"] : ["poppler", "mutool"];
  for (const renderer of renderers) {
    try {
      if (renderer === "windows") {
        const pages = Number(await windowsPdf(source, 0));
        if (Number.isSafeInteger(pages) && pages > 0) return await start({ source, renderer, pages });
        continue;
      }
      const poppler = renderer === "poppler";
      const output = poppler ? await run("pdfinfo", [source]) : await run("mutool", ["show", source, "trailer/Root/Pages/Count"]);
      const pages = Number(poppler ? /^Pages:\s*(\d+)/m.exec(output)?.[1] : output.trim());
      if (Number.isSafeInteger(pages) && pages > 0) return await start({ source, renderer, pages });
    } catch { /* missing renderer or unreadable first page */ }
  }
  // HERDR ko: 그릴 방법이 없으면 설치를 권하지 않고 앱에서 열도록 안내합니다(화면에 앱에서 열기 단추가 있음).
  throw new Error("This PDF can't be previewed here. Open it externally to see it in its own app.");
}

async function python(mode, source) {
  const windows = app()?.platform === "windows";
  const command = await find(mode, windows ? ["py", "python", "python3"] : ["python3", "python"],
    ["-E", "-B", "-c", "import sys; sys.path.pop(0); " + (mode === "calamine" ? "import python_calamine; " : "")
      + "sys.exit(sys.version_info < (3, 9))"]);
  if (!command) throw new Error("Python unavailable");
  const helper = appHome() + "/mods/file-editor/document-preview.py";
  return JSON.parse(await run(command, ["-E", "-B", helper, mode, source]));
}

// HERDR ko: 맥은 Pages · Keynote 가 있으면 그 앱에 PDF 내보내기를 시켜 쪽 그림으로 보입니다(원본의 쪽 나눔 · 글꼴을 따름).
// 꺼져 있던 앱은 사본을 넘기며 숨긴 채(open -g -j) 띄우고 끝나면 끕니다. 빈 채로 띄우면 문서 고르기 창이 화면에 뜹니다.
// 켜 둔 앱이면 이 스크립트가 연 문서만 닫습니다. 새로 생긴 문서 중 이름이 사본(file)인 것을 id 로 찾아 씁니다.
// open 이 돌려준 문서 참조로 export 하면 Pages 가 죽습니다. 앱이 없으면 osascript 가 바로 실패합니다.
const IWORK_PDF = [
  "on run argv",
  "set src to item 1 of argv",
  "set out to POSIX file (item 2 of argv)",
  "set stem to item 3 of argv",
  'set wasRunning to application id "APP" is running',
  "if wasRunning then",
  '  tell application id "APP" to set oldIds to id of every document',
  "else",
  "  set oldIds to {}",
  '  do shell script "/usr/bin/open -g -j -b APP " & quoted form of src',
  "  repeat 80 times",
  '    if application id "APP" is running then exit repeat',
  "    delay 0.25",
  "  end repeat",
  "end if",
  'tell application id "APP"',
  "  set d to missing value",
  "  try",
  "    with timeout of 60 seconds",
  "      if wasRunning then open (POSIX file src)",
  "      repeat 240 times",
  "        repeat with x in (every document)",
  "          if oldIds does not contain (id of x) and (name of x) starts with stem then set d to contents of x",
  "        end repeat",
  "        if d is not missing value then exit repeat",
  "        delay 0.25",
  "      end repeat",
  '      if d is missing value then error "document did not open"',
  "      export d to out as PDF",
  "      close d saving no",
  "    end timeout",
  "  on error e",
  "    if d is not missing value then",
  "      try",
  "        close d saving no",
  "      end try",
  "    end if",
  "    if not wasRunning then quit saving no",
  "    error e",
  "  end try",
  "  if not wasRunning then quit saving no",
  "end tell",
  "end run",
];

// 깨진 파일을 넘기면 앱이 "열 수 없습니다" 알림을 화면에 띄우고 누를 때까지 멈춥니다. 그래서 앱이 읽을 모양인지 먼저 봅니다.
// docx · pptx 는 zip 목차와 본문 xml 을, doc · ppt 는 OLE 머리를, rtf 는 {\rtf 머리를 봅니다.
async function iworkReadable(source) {
  const office = /\.docx$/i.test(source) ? "word/document.xml" : /\.pptx$/i.test(source) ? "ppt/presentation.xml" : null;
  if (office) {
    await run("/bin/sh", ["-c", '/usr/bin/unzip -p "$1" "$2" | /usr/bin/xmllint --noout --nonet -', "sh", source, office], 30000);
    return;
  }
  const head = (await run("/usr/bin/xxd", ["-l", "8", "-p", source])).trim();
  if (!(/\.rtf$/i.test(source) ? head.startsWith("7b5c727466") : head === "d0cf11e0a1b11ae1")) throw new Error("Not a readable document");
}

// 미리보기 둘이 겹치면 먼저 끝난 쪽이 앱을 꺼 버리므로 한 번에 하나씩 돌립니다.
let iworkTurn = Promise.resolve();
async function iwork(dir, source) {
  const keynote = /\.pptx?$/i.test(source);
  if (!keynote && !/\.(docx?|rtf)$/i.test(source)) throw new Error("No Pages or Keynote import for this file");
  await iworkReadable(source);
  const [id, name] = keynote ? ["com.apple.Keynote", "Keynote"] : ["com.apple.Pages", "Pages"];
  const pdf = dir + "/iwork.pdf";
  const stem = source.split("/").pop().replace(/\.[^.]*$/, "");
  const script = IWORK_PDF.flatMap(line => ["-e", line.replaceAll("APP", id)]);
  const pids = async () => (await exec("/usr/bin/pgrep", ["-x", name], { timeout: 4000 })).stdout.split(/\s+/).filter(Boolean);
  const turn = iworkTurn.then(async () => {
    const before = await pids();
    try {
      await run("/usr/bin/osascript", [...script, source, pdf, stem], 90000);
    } catch (error) {
      // 이 미리보기가 띄운 앱이 알림에 막혀 남으면 그 프로세스만 끕니다(사용자가 켜 둔 앱은 건드리지 않음).
      if (!before.length) for (const pid of await pids()) await exec("/bin/kill", [pid], { timeout: 4000 }).catch(() => {});
      throw error;
    }
  });
  iworkTurn = turn.catch(() => {});
  await turn;
  return pdf;
}

// HERDR ko: Pages · Keynote 도 LibreOffice 도 없는 맥은 Quick Look 미리보기(qlmanage)를 맥 WebKit 으로 PDF 로 인쇄해 쪽 그림으로 보입니다. 따로 설치할 것은 없습니다.
// 슬라이드는 Quick Look 이 적은 슬라이드 크기(+ 여백 8px)를 한 쪽으로, 나머지는 A4(595 × 842pt)로 인쇄합니다.
async function quicklook(dir, source) {
  const out = dir + "/quicklook";
  await mkdir(out, { recursive: true });
  await run("/usr/bin/qlmanage", ["-p", "-o", out, source], 60000);
  const html = `${out}/${source.split("/").pop()}.qlpreview/Preview.html`;
  // qlmanage 가 파일을 다 쓰기 전에 끝날 때가 있어, Preview.html 이 생기고 크기가 멈출 때까지(최대 20초) 기다립니다.
  // 미리보기 폴더조차 없으면(Quick Look 이 못 읽는 파일) 기다리지 않고 바로 넘어갑니다.
  await run("/bin/sh", ["-c", '[ -d "${1%/*}" ] || exit 1; i=0; last=-1; while [ $i -lt 80 ]; do n=$(wc -c < "$1" 2>/dev/null || echo 0); [ "$n" -gt 0 ] && [ "$n" = "$last" ] && exit 0; last=$n; sleep 0.25; i=$((i+1)); done; exit 1', "sh", html], 30000);
  // 슬라이드 크기 한 줄만 grep 으로 뽑습니다(Quick Look 이 만든 하위 폴더는 이 모드의 파일 읽기 권한 밖입니다).
  const size = await run("/usr/bin/grep", ["-o", "-m", "1", "div.slide, div.loading-slide { width: [0-9]*; height: [0-9]*;", html]).catch(() => "");
  const slide = /width: (\d+); height: (\d+);/.exec(size);
  const [width, height] = slide ? [Number(slide[1]) + 16, Number(slide[2]) + 16] : [595, 842];
  const pdf = dir + "/quicklook.pdf";
  await run("/usr/bin/osascript", ["-l", "JavaScript", appHome() + "/mods/file-editor/quicklook-pdf.jxa", html, pdf, String(width), String(height)], 120000);
  return pdf;
}

async function office(dir, source, grid) {
  const choices = ["soffice", "libreoffice"];
  if (app()?.platform === "macos") choices.push("/Applications/LibreOffice.app/Contents/MacOS/soffice");
  if (app()?.platform === "windows") choices.push("C:/Program Files/LibreOffice/program/soffice.com",
    "C:/Program Files (x86)/LibreOffice/program/soffice.com");
  const command = await find("office", choices, ["--version"]);
  if (!command) throw new Error("LibreOffice unavailable");

  // A new profile prevents a running desktop session from taking the job.
  // Very High macro security, with no user-trusted document locations.
  const profile = dir + "/profile";
  await mkdir(profile + "/user", { recursive: true });
  await writeFile(profile + "/user/registrymodifications.xcu",
    '<oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting">'
    + '<prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item></oor:items>');
  const path = profile.replaceAll("\\", "/");
  const uri = (path.startsWith("/") ? "file://" : "file:///") + path.split("/").map((part, i) =>
    !i && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part)).join("/");
  const format = grid ? "csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,true,false,false,-1" : "pdf";
  return run(command, ["-env:UserInstallation=" + uri, "--headless", "--norestore", "--convert-to", format, "--outdir", dir, source], 30000);
}

async function workbook(dir, source, stamp, start) {
  // HERDR ko: xlsx 는 칸 서식(배경 · 글자색 · 굵게 · 정렬 · 열 폭)까지 읽는 이 모드의 읽기를 먼저 씁니다. 다른 읽기는 값만 돌려줍니다.
  // Python 이 없는 윈도우는 같은 읽기를 Edge 로 돌립니다(오피스가 없어도 됨).
  if (/\.xlsx$/i.test(source)) {
    try { return await portable(dir, source); } catch { /* try the other readers */ }
  }
  try { return await python("calamine", source); } catch { /* optional module */ }
  if (app()?.platform === "windows" && /\.ods$/i.test(source)) {
    try { return await edgeRead(dir, source); } catch { /* try the other readers */ }
  }
  // HERDR ko: 위의 읽기가 못 읽는 xls 등은 Excel 이 있으면 PDF 내보내기를 시켜 쪽 그림으로 보입니다.
  if (app()?.platform === "windows") {
    try { return await paged(await officeApp(dir, source), start); } catch { /* no Office: try LibreOffice */ }
  }
  try {
    const log = await office(dir, source, true);
    const files = (await readdir(dir)).filter(f => /^file(?:-.*)?\.csv$/i.test(f));
    // The converter lists the generated files in workbook order. Only use
    // names enumerated in our directory, never paths taken from its log.
    const order = new Map(log.split(/\r?\n/).map((line, i) => [line.split(/[\\/]/).pop(), i]));
    files.sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
    const sheets = [];
    let left = 1024 * 1024;
    for (const file of files.slice(0, 64)) {
      const path = dir + "/" + file;
      left -= (await stamp(path, null)).size;
      if (left < 0) break;
      sheets.push({ name: file.slice(5, -4) || "Sheet", csv: await readFile(path, "utf8") });
    }
    if (sheets.length) return { sheets, clipped: sheets.length < files.length };
  } catch { /* use the portable reader */ }
  if (!source.endsWith(".xls")) {
    try { return await python("portable", source); } catch { /* report options below */ }
  }
  throw new Error("This workbook can't be previewed here. Open it externally to see it in its own app.");
}

export async function documentPreview(kind, dir, source, start, stamp) {
  if (kind === "pdf") return paged(source, start);
  if (kind === "sheet") return workbook(dir, source, stamp, start);
  if (app()?.platform === "windows") {
    try { return await paged(await officeApp(dir, source), start); } catch { /* no Office: LibreOffice, then text */ }
  }
  if (app()?.platform === "macos") {
    try { return await paged(await iwork(dir, source), start); } catch { /* no Pages or Keynote: LibreOffice, then Quick Look */ }
  }
  try {
    await office(dir, source, false);
    return await paged(dir + "/file.pdf", start);
  } catch { /* text is still useful when conversion or page rendering is unavailable */ }
  if (app()?.platform === "macos") {
    try { return await paged(await quicklook(dir, source), start); } catch { /* fall back to the text below */ }
  }
  // HERDR ko: 오피스 · LibreOffice 가 없는 윈도우의 docx 는 같이 넣은 docx-preview 로 그립니다(Edge 로 PDF 인쇄).
  if (app()?.platform === "windows" && /\.docx$/i.test(source)) {
    try { return await paged(await docxPreview(dir, source), start); } catch { /* fall back to the text below */ }
  }
  // HERDR ko: pptx 는 pages/pptx-page.js 로 그립니다.
  if (app()?.platform === "windows" && /\.pptx$/i.test(source)) {
    try { return await paged(await pptxPreview(dir, source), start); } catch { /* fall back to the text below */ }
  }
  if (app()?.platform === "windows" && /\.rtf$/i.test(source)) {
    try { return await windowsRtf(source); } catch { /* report options below */ }
  }
  if (app()?.platform === "macos" && /\.(docx?|rtf|odt)$/.test(source)) {
    try {
      const text = await run("/usr/bin/textutil", ["-convert", "txt", "-stdout", source]);
      if (text.trim()) return { plain: text.slice(0, 200000), clipped: text.length > 200000 };
    } catch { /* try the portable reader */ }
  }
  if (/\.(docx|odt|pptx|odp)$/.test(source)) {
    try { return await portable(dir, source); } catch { /* report options below */ }
  }
  throw new Error("This document can't be previewed here. Open it externally to see it in its own app.");
}

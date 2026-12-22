// A lazy file browser for the focused pane's folder, with bounded read-only previews.
// HERDR ko: 파일을 누르면 그 탭의 편집기 창(file-editor)에서 엽니다. 패널 안 미리보기는 편집기가 못 여는 원격 Windows 의 파일에만 씁니다.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, props, run, appHome, shared, setShared, checking } from "herdr";

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
const key = () => JSON.stringify(location());
// HERDR ko: 드라이브(Z:\)나 공유 폴더(\\서버\폴더\)가 스페이스면 끝에 이미 \ 가 있어 / 를 더 붙이지 않습니다. 겹치면 Windows PDF 엔진이 경로를 거부합니다.
const under = (root, path) => `${/\/$|^[A-Za-z]:\\$|^\\\\.*\\$/.test(root) ? root : root + "/"}${path}`;
// HERDR ko: 편집기는 경로를 / 로 나눠 읽으므로, 이 컴퓨터가 Windows 면 \ 를 / 로 바꿔 넘깁니다.
const slashes = (path, on) => !on && window()?.platform === "windows" && !settings()?.wsl ? path.replace(/\\/g, "/") : path;
const EDITOR = "file-editor";
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const PER_FOLDER = 500, TOTAL = 5000;

// HERDR ko: PDF 는 운영체제에 들어 있는 PDF 엔진으로 쪽마다 그림(PNG)을 그려 보입니다. 따로 설치할 것이 없습니다.
// macOS 는 PDFKit(osascript 의 JavaScript), Windows 는 Windows.Data.Pdf(PowerShell)를 씁니다.
// 한 번에 앞 PDF_PAGES 쪽을 긴 변 PDF_EDGE px 로 그리고, 그림과 쪽 크기(pages.json)는 앱 폴더의 data/pdf-preview/<파일 · 수정 시각 해시>/ 에 둡니다.
const PDF_PAGES = 30, PDF_EDGE = 1600;
// 인자: PDF 경로, 그림 폴더, 긴 변 px, 그릴 쪽 수. 답: {"count":전체 쪽 수,"pages":[{"w","h"}]} 또는 {"error"}.
const MAC_PDF = [
  'ObjC.import("PDFKit"); ObjC.import("AppKit");',
  "function run(argv) {",
  "  const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));",
  '  if (doc.isNil() || doc.isLocked) return JSON.stringify({ error: doc.isNil() ? "unreadable" : "locked" });',
  "  const count = Number(doc.pageCount), pages = [];",
  "  for (let i = 0; i < Math.min(count, Number(argv[3])); i++) {",
  "    const page = doc.pageAtIndex(i), box = page.boundsForBox($.kPDFDisplayBoxCropBox);",
  "    let w = box.size.width, h = box.size.height;",
  "    if (Number(page.rotation) % 180 !== 0) [w, h] = [h, w];",
  "    const scale = Number(argv[2]) / Math.max(w, h);",
  "    const rep = $.NSBitmapImageRep.imageRepWithData(page.thumbnailOfSizeForBox($.NSMakeSize(w * scale, h * scale), $.kPDFDisplayBoxCropBox).TIFFRepresentation);",
  '    rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).writeToFileAtomically(argv[1] + "/p" + (i + 1) + ".png", true);',
  "    pages.push({ w: Number(rep.pixelsWide), h: Number(rep.pixelsHigh) });",
  "  }",
  "  const json = JSON.stringify({ count, pages });",
  '  $(json).writeToFileAtomicallyEncodingError(argv[1] + "/pages.json", true, $.NSUTF8StringEncoding, null);',
  "  return json;",
  "}",
].join("\n");
// Windows PowerShell 5.1 은 WinRT 의 비동기 호출을 기다리려면 AsTask 로 바꿔야 합니다.
// 큰따옴표는 쓰지 않습니다. PowerShell 5.1 이 다른 프로그램에 넘기는 인자에서 큰따옴표를 지워, 넘겨받은 스크립트가 깨질 수 있습니다.
const WIN_PDF = [
  "param($pdf, $dir, $edge, $upto)",
  "$ErrorActionPreference = 'Stop'",
  "Get-ChildItem -LiteralPath (Split-Path $dir) -Directory -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-7) } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue",
  "New-Item -ItemType Directory -Force -Path $dir | Out-Null",
  "Add-Type -AssemblyName System.Runtime.WindowsRuntime",
  "$m = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }",
  "$op = $m | Where-Object { $_.GetParameters()[0].ParameterType.Name -match '^IAsyncOperation.1$' } | Select-Object -First 1",
  "$act = $m | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1",
  "function Wait-Op($o, [type]$t) { $task = $op.MakeGenericMethod($t).Invoke($null, @($o)); $task.Wait(); $task.Result }",
  "function Wait-Act($a) { $act.Invoke($null, @($a)).Wait() }",
  "[void][Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]",
  "[void][Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]",
  "$file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($pdf)) ([Windows.Storage.StorageFile])",
  "try { $doc = Wait-Op ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument]) } catch { return (ConvertTo-Json -Compress @{ error = 'locked' }) }",
  "$folder = Wait-Op ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync($dir)) ([Windows.Storage.StorageFolder])",
  "$pages = @()",
  "for ($i = 0; $i -lt [Math]::Min([int]$doc.PageCount, [int]$upto); $i++) {",
  "  $page = $doc.GetPage($i); $w = $page.Size.Width; $h = $page.Size.Height; $scale = [double]$edge / [Math]::Max($w, $h)",
  "  $o = New-Object Windows.Data.Pdf.PdfPageRenderOptions",
  "  $o.DestinationWidth = [uint32][Math]::Round($w * $scale); $o.DestinationHeight = [uint32][Math]::Round($h * $scale)",
  "  $out = Wait-Op ($folder.CreateFileAsync('p' + ($i + 1) + '.png', [Windows.Storage.CreationCollisionOption]::ReplaceExisting)) ([Windows.Storage.StorageFile])",
  "  $s = Wait-Op ($out.OpenAsync([Windows.Storage.FileAccessMode]::ReadWrite)) ([Windows.Storage.Streams.IRandomAccessStream])",
  "  Wait-Act ($page.RenderToStreamAsync($s, $o)); $s.Dispose(); $page.Dispose()",
  "  $pages += @{ w = [int]$o.DestinationWidth; h = [int]$o.DestinationHeight }",
  "}",
  "$json = ConvertTo-Json -Compress @{ count = [int]$doc.PageCount; pages = $pages }",
  "[IO.File]::WriteAllText((Join-Path $dir 'pages.json'), $json)",
  "$json",
].join("\n");

// PowerShell 의 홑따옴표 글자입니다. 둥근 홑따옴표도 따옴표로 읽으므로 같이 겹칩니다.
const psQuote = text => "'" + text.replace(/['‘’‚‛]/g, "$&$&") + "'";

// 그림 폴더 이름에 쓰는 짧은 해시(FNV-1a)입니다.
function hash(text) {
  let h = 0x811c9dc5;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // Links keep directory attributes even when dangling; check their target.
    // Other reparse points (OneDrive's folders) have no LinkType and are folders.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

export default class Files extends View {
  init(_props, cx) {
    this.saved = new Map();
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    this.scroll = ScrollHandle.new();
    this.revealed = shared("file-explorer.reveal")?.at ?? 0;
    this.refresh(cx);
    cx.timer.every(500, cx => {
      this.refreshIfDue(cx);
      if (props()?.overlay) return;
      this.publishFolder();
      this.takeReveal(cx);
    });
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? under(root, path) : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.file });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.show(null); this.error = null; this.limited = false;
      this.loading = false;
      if (saved?.file) this.show(saved.file, cx);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const marks = {};
        let covered = dirtyAtListing;
        if (top?.code === 0) {
          const root = top.stdout.trim();
          const scan = await repoStatus(root, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[under(root, entry.slice(3))] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        } else {
          context.watchAt = Date.now();
        }
        if (!this.current(context)) return;
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        this.marks = marks; this.error = null;
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  // HERDR ko: 파일을 이 탭의 편집기 창에서 엽니다. 창이 없으면 지금 창의 오른쪽에 만듭니다(대화 탭의 링크 열기와 같은 방식).
  // 탭이 하나도 없는 스페이스면 편집기만 있는 새 탭으로 엽니다.
  // 한 번 누르면 임시 탭(다음 파일이 그 자리를 씀), 두 번 누르면 계속 두는 탭입니다.
  open(path, temporary, cx) {
    const f = focused(), here = f?.tab ? panes().filter(p => p.tab === f.tab) : [];
    const editor = here.find(p => p.mod === EDITOR), beside = here.find(p => p.pane === f.pane) ?? here[0];
    // 편집기는 다른 컴퓨터의 파일을 sh 로 읽어, 원격 Windows 의 파일은 열지 못합니다.
    if (this.on && /^([A-Za-z]:|\\\\)/.test(this.root)) return this.show(path, cx);
    this.show(null);
    const now = Date.now(), file = { path: slashes(under(this.root, path), this.on), on: this.on ?? null, temporary, at: now };
    if (!beside) {
      // 두 번 누른 둘째 누름이 새 탭보다 먼저 오면 탭을 하나 더 만들지 않습니다.
      if (this.made?.path === path && now - this.made.at < 1000) return;
      this.made = { path, at: now };
      // 편집기는 props 로 정한 저장 파일에 열린 파일을 남깁니다. 숫자는 앱을 다시 켜면 다른 모양(1.0 → 1)으로 읽혀 저장 파일이 바뀌므로, 시각은 글자로 넘깁니다.
      return void run("tab.new", { mod: EDITOR, group: false, props: { first: { ...file, temporary: false, at: String(now) } } });
    }
    setShared(`${EDITOR}.open`, { ...file, tab: f.tab });
    if (editor) run("pane.focus", { pane: editor.pane });
    else run("pane.split", { pane: beside.pane, direction: "right", mod: EDITOR, props: { tab: f.tab } });
  }

  // 이 탭의 편집기가 보이는 파일의, 지금 폴더 기준 경로입니다. 없거나 폴더 밖이면 null 입니다.
  activeFile(s = shared(`${EDITOR}.shown`)?.[focused()?.tab]) {
    if (!this.root || typeof s?.path !== "string" || (s.on ?? null) !== (this.on ?? null)) return null;
    if (!panes().some(p => p.tab === focused()?.tab && p.mod === EDITOR)) return null;
    const prefix = slashes(under(this.root, ""), this.on);
    return s.path.startsWith(prefix) ? s.path.slice(prefix.length) : null;
  }

  // 편집기 탭 메뉴의 "상대 경로 복사" 가 묻는 지금 폴더를 답합니다.
  publishFolder() {
    const folder = shared("file-explorer.folder");
    if (!folder?.request || folder.tab !== focused()?.tab) return;
    const root = this.root ?? null, on = this.on ?? null;
    if (folder.root !== root || folder.on !== on) setShared("file-explorer.folder", { ...folder, root, on });
  }

  // 편집기의 "파일 패널에서 위치 보기" 요청입니다. 담긴 폴더를 펼치고 그 줄까지 스크롤합니다.
  takeReveal(cx) {
    const ask = shared("file-explorer.reveal");
    if (!ask?.at || ask.at <= this.revealed) return;
    this.revealed = ask.at;
    const path = ask.tab === focused()?.tab ? this.activeFile(ask) : null;
    if (!path) return;
    this.show(null);
    for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) this.folders.add(path.slice(0, i));
    this.scrollTo = path;
    if (this.context) this.context.catchUp = true;
    this.refresh(cx);
    cx.notify();
  }

  show(path, cx) {
    this.code?.release(); this.code = null; this.file = path; this.fileError = null; this.pdf = null;
    if (!path || !cx) return;
    if (/\.pdf$/i.test(path)) return this.showPdf(path, cx);
    const context = this.context, root = this.root, on = this.on;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(under(root, path), { on });
        if (this.file !== path || !this.current(context)) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        const t = theme(), ext = path.includes(".") ? path.split(".").pop() : "txt";
        this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: true,
          value: text.length > 400000 ? text.slice(0, 400000) + "\n… (file truncated)" : text,
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
      } catch { if (this.file === path && this.current(context)) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { cx.notify(); }
    });
  }

  // HERDR ko: PDF 의 앞 쪽들을 그림으로 그려 둡니다. 같은 파일 · 수정 시각이면 전에 그린 그림을 씁니다.
  showPdf(path, cx) {
    const context = this.context, root = this.root, on = this.on, platform = window()?.platform, win = platform === "windows";
    if (on || (platform !== "macos" && !win)) { this.fileError = "PDF previews work for files on this computer"; return; }
    this.pdf = { loading: true };
    cx.spawn(async cx => {
      const failed = () => { if (this.file === path && this.current(context)) { this.pdf = null; this.fileError = "Cannot preview this PDF (locked or unreadable)"; } };
      try {
        const native = p => win ? p.replace(/\//g, "\\") : p;
        const file = native(under(root, path)), base = native(`${appHome()}/data/pdf-preview`);
        const stamp = win
          ? await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", `& { param($p) $i = Get-Item -LiteralPath $p; '' + $i.LastWriteTimeUtc.Ticks + ' ' + $i.Length } ${psQuote(file)}`])
          : await exec("stat", ["-f", "%m %z", file]);
        const dir = native(`${base}/${hash(`${file}|${stamp.stdout.trim()}`)}`);
        let info = JSON.parse(await readTextFile(native(`${dir}/pages.json`)) ?? "null");
        if (!info && win) {
          const r = await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", `& {\n${WIN_PDF}\n} ${psQuote(file)} ${psQuote(dir)} ${PDF_EDGE} ${PDF_PAGES}`], { timeout: 120000 });
          info = JSON.parse(r.stdout.trim() || "null");
        } else if (!info) {
          // 만든 지 일주일 넘은 그림 폴더는 지웁니다(다시 열면 새로 그립니다).
          await exec("find", [base, "-mindepth", "1", "-maxdepth", "1", "-mtime", "+7", "-exec", "rm", "-rf", "{}", "+"]).catch(() => {});
          await exec("mkdir", ["-p", dir]);
          const r = await exec("osascript", ["-l", "JavaScript", "-e", MAC_PDF, file, dir, String(PDF_EDGE), String(PDF_PAGES)], { timeout: 120000 });
          info = JSON.parse(r.stdout.trim() || "null");
        }
        if (this.file !== path || !this.current(context)) return;
        if (!info?.pages?.length) return failed();
        this.pdf = { file, win, count: info.count, pages: info.pages.map((page, i) => ({ ...page, image: native(`${dir}/p${i + 1}.png`) })) };
      } catch { failed(); }
      finally { cx.notify(); }
    });
  }

  // HERDR ko: 그린 쪽을 패널 폭에 맞춰 위에서 아래로 보입니다. 앞 PDF_PAGES 쪽만 그리고, 전체는 바깥 앱으로 엽니다.
  pdfView(t) {
    const pdf = this.pdf;
    if (pdf.loading) return div().p(12).text_color(t.dim).child("Rendering PDF…");
    const width = Math.max(120, (this.pdfWidth ?? 320) - 20);
    return v_flex().id("files-pdf").flex_1().min_h(0).overflow_y_scrollbar().p(10).gap(10)
      .on_size_change((size, cx) => { if (Math.abs((this.pdfWidth ?? 0) - size.width) >= 1) { this.pdfWidth = size.width; cx.notify(); } })
      .child(h_flex().flex_none().gap(8).items_center().text_size(11.5).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().child(pdf.pages.length < pdf.count ? `Showing the first ${pdf.pages.length} of ${pdf.count} pages` : `${pdf.count} pages`))
        .child(h_flex().id("files-pdf-open").flex_none().h(22).px(8).items_center().rounded(5).border_1().border_color(t.border).cursor_pointer()
          .hover(st => st.bg(t.hover)).on_click(() => { exec(pdf.win ? "explorer.exe" : "open", [pdf.file]).catch(() => {}); }).child("Open externally")))
      .children(pdf.pages.map(page => image(page.image).flex_none().w(width).h(Math.round(width * page.h / page.w)).rounded(4)));
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[under(this.root, path)];
      this.tree.push(path);
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .when(path === this.active, el => el.bg(t.selected))
        .on_click((e, cx) => entry.dir ? this.toggle(path, cx) : this.open(path, e?.click_count !== 2, cx))
        .child(entry.dir ? svg(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/files/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme();
    const font = this.code ? settings() : null;
    const bare = props()?.bare === true;
    if (!props()?.overlay && !checking()) this.publishFolder();
    this.active = this.activeFile();
    this.tree = [];
    const rows = this.file ? [] : this.rows("", 0, [], t);
    if (this.scrollTo && this.tree.includes(this.scrollTo)) {
      this.scroll.scroll_to_item(this.tree.indexOf(this.scrollTo));
      this.scrollTo = null;
    }
    return v_flex().id("files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => { this.show(null); cx.notify(); }).child("←")))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Files"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(bare ? 12.5 : 12).text_color(t.dim).child(this.file ?? this.root?.split(/[\\/]/).pop() ?? ""))
        // HERDR ko: 다른 폴더를 새 스페이스로 엽니다(space.open).
        .child(h_flex().id("files-open-folder").size(24).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
          .hover(st => st.bg(t.hover)).tooltip("Open folder…").on_click(() => run("space.open"))
          .child(svg("mods/workspace-chrome/folder-plus.svg").size(15).flex_none().text_color(t.muted))))
      .when(!this.file, el => el.child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).p(6).children(rows)
        .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        // HERDR ko: 폴더가 없으면 폴더 선택 창에서 고른 폴더로 새 스페이스를 엽니다(space.open).
        .when(!this.root && !this.loading && !this.error, el => el.child(h_flex().px(8).pt(2)
          .child(h_flex().id("files-open-folder-empty").h(28).px(10).gap(7).items_center().rounded(7).cursor_pointer()
            .border_1().border_color(t.border).hover(st => st.bg(t.hover)).on_click(() => run("space.open"))
            .child(svg("mods/workspace-chrome/folder-plus.svg").size(14).flex_none().text_color(t.muted))
            .child(div().text_size(12.5).child("Open folder…")))))
        .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))))
      .when(Boolean(this.file), el => el.child(this.code
        ? Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0)
        : this.pdf ? this.pdfView(t)
        : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…")));
  }
}

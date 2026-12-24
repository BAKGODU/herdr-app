// Preview files are staged under data/, where GPUI's image loader can read them.
// Each version gets a new path so GPUI cannot reuse a texture from an earlier render.
import { appHome, exec, home, window as app } from "herdr";
import { sh } from "./sh.js";
import { documentPreview, renderPage, forgetTools, fileUrl, headless, pagesUrl } from "./documents.js";
import { mkdir, unlink, writeFile } from "fs/promises";

const MAX_BYTES = 50 * 1024 * 1024;
const RASTER = /\.(png|jpe?g|gif|webp|bmp|ico|icns|tiff?|hei[cf]|avif)$/i;
// Keep an automatically loaded Markdown asset below Core's 8 MiB stdout limit.
const MAX_INLINE_BYTES = 8 * 1024 * 1024 - 1;
const INLINE_IMAGE = { pixels: 40_000_000, memory: "256MiB", disk: "0" };
const FULL_IMAGE = { pixels: 64_000_000, memory: "1GiB", disk: "2GiB" };
const RASTER_FORMAT = {
  png: "png", jpg: "jpeg", jpeg: "jpeg", gif: "gif", webp: "webp", bmp: "bmp", ico: "ico",
  icns: "icns", tif: "tiff", tiff: "tiff", heic: "heic", heif: "heic", avif: "avif",
};
const PROJECT_ROOT = `
base=$(realpath -- "$1") && [ -d "$base" ] || exit 1
root=$base
if worktree=$(git -C "$base" rev-parse --show-toplevel 2>/dev/null); then
  worktree=$(realpath -- "$worktree") || exit 1
  case "$base/" in "\${worktree%/}/"*) root=$worktree ;; esac
fi
[ "$root" != / ] || exit 1
project_file() {
  file=$(realpath -- "$1") || return 1
  case "$file" in "\${root%/}/"*) [ -f "$file" ] ;; *) return 1 ;; esac
}`;
const PROJECT_IMAGE = `${PROJECT_ROOT}
project_file "$2" || exit 1
exec 3<"$file" || exit 1
if [ "$(uname)" = Darwin ]; then
  [ -f /dev/fd/3 ] && [ "$(realpath -- "$file")" = "$file" ] || exit 1
  descriptor=$(stat -L -f '%i %z %m %c' -- /dev/fd/3) && named=$(stat -L -f '%i %z %m %c' -- "$file") || exit 1
  [ "$descriptor" = "$named" ] || exit 1
else
  fd="/proc/$$/fd/3"
  opened=$(realpath -- "$fd") && [ -f "$fd" ] || exit 1
  case "$opened" in "\${root%/}/"*) ;; *) exit 1 ;; esac
fi
exec head -c "$3" <&3`;
const FILE_STAMP = `system=$(uname)
file_stamp() {
  if [ "$system" = Darwin ]; then
    stat -L -f '%z %d %i %.9Fm %.9Fc' "$1"
  else
    stat -Lc '%s %d %i %y %z' -- "$1"
  fi
}`;
// HERDR ko: 위의 셸 스크립트와 같은 일을 윈도우에서 PowerShell 로 합니다(Git 의 sh 가 없어도 됨).
// 문서 폴더에서 위로 올라가며 .git 이 있는 폴더를 프로젝트로 보고, 없으면 문서 폴더만 봅니다. 링크(심볼릭 링크 · 정션)를 거치는 파일은 읽지 않습니다.
const WIN_PROJECT = [
  "function Project-Root($folder) {",
  "  $base = (Get-Item -LiteralPath $folder -Force).FullName.TrimEnd([char]92)",
  "  $top = [IO.Path]::GetPathRoot($base + '\\').TrimEnd([char]92); $d = $base; $root = $base",
  "  while ($d.Length -ge $top.Length) {",
  "    if (Test-Path -LiteralPath ($d + '\\.git')) { $root = $d; break }",
  "    if ($d.Length -eq $top.Length) { break }; $d = $d.Substring(0, $d.LastIndexOf([char]92))",
  "  }",
  "  if ($root -eq $env:SystemDrive) { throw 'No project folder' }",
  "  $root",
  "}",
  "function Project-File($root, $path) {",
  // 경로 글자만으로 프로젝트 안인지 먼저 보고, 프로젝트에서 한 단계씩 내려가며 링크를 만나면 그 너머를 건드리기 전에 멈춥니다.
  "  try { $full = [IO.Path]::GetFullPath($path) } catch { return }",
  "  if (-not $full.StartsWith($root + '\\', [StringComparison]::OrdinalIgnoreCase)) { return }",
  "  $at = $root",
  "  foreach ($part in $full.Substring($root.Length + 1).Split([char]92)) {",
  "    $at = $at + '\\' + $part; $f = Get-Item -LiteralPath $at -Force -ErrorAction SilentlyContinue",
  "    if (-not $f -or 'SymbolicLink', 'Junction' -contains $f.LinkType) { return }",
  "  }",
  "  if ($f -is [IO.FileInfo]) { $f }",
  "}",
].join("\n") + "\n";
const STAT = `${FILE_STAMP}
[ -f "$1" ] || exit 2
file_stamp "$1"`;

export function format(path) {
  if (RASTER.test(path)) return "image";
  if (/\.(docx?|rtf|odt|pptx?|odp)$/i.test(path)) return "document";
  if (/\.(xlsx?|ods)$/i.test(path)) return "sheet";
  if (/\.pdf$/i.test(path)) return "pdf";
  if (/\.svg$/i.test(path)) return "svg";
  if (/\.html?$/i.test(path)) return "html";
  if (/\.csv$/i.test(path)) return "csv";
  if (/\.(md|markdown|mdx)$/i.test(path)) return "markdown";
  return null;
}

export const binary = kind => ["image", "pdf", "document", "sheet"].includes(kind);

async function checked(command, args, options, run = exec) {
  const result = await run(command, args, options);
  if (result.code !== 0) throw new Error(result.stderr.trim().split("\n")[0] || `${command} failed`);
  return result.stdout.trim();
}

export async function stamp(path, on, run = exec) {
  const r = !on && app()?.platform === "windows"
    ? await run("powershell.exe", ["-NoProfile", "-Command",
      `$f = Get-Item -LiteralPath ${literal(path)} -ErrorAction Stop; if (!$f.PSIsContainer) { Write-Output "$($f.Length) $($f.LastWriteTimeUtc.Ticks)" }`], { timeout: 15000 })
    : await run("sh", ["-c", STAT, "preview-stat", path], { on, timeout: 5000 });
  if (r.code === 2) return null;
  const key = r.stdout.trim(), size = Number(key.split(" ")[0]);
  if (r.code !== 0 || !key || !Number.isSafeInteger(size) || size < 0) throw new Error("Could not read file information");
  return { key, size };
}

// One Core request for all the pictures, in argument order. Missing files keep their slot.
export async function markdownImageStamps(folder, paths, on) {
  const script = `${PROJECT_ROOT}
${FILE_STAMP}
shift
for path do
  if project_file "$path" 2>/dev/null && key=$(file_stamp "$file"); then
    printf '%s\\n' "$key"
  else
    printf '%s\\n' missing
  fi
done`;
  const output = !on && windows()
    ? await powershell(`${WIN_PROJECT}$root = Project-Root ${literal(folder)}\nforeach ($p in @(${paths.map(literal).join(", ")})) { `
      + "$f = Project-File $root $p; if ($f) { [string]$f.Length + ' ' + $f.LastWriteTimeUtc.Ticks } else { 'missing' } }")
    : await checked("sh", ["-c", script, "markdown-image-stamps", folder, ...paths], { on, timeout: 5000 });
  const keys = output.split(/\r?\n/);
  if (keys.length !== paths.length) throw new Error("Could not check Markdown images");
  return keys;
}

const windows = () => app()?.platform === "windows";
const literal = path => "'" + path.replace(/['‘’‚‛]/g, "$&$&") + "'";
function powershell(script, timeout = 15000, run = exec) {
  // 한국어 윈도우의 PowerShell 5.1 은 cp949 로 내보내, 앱이 받은 폴더 이름의 한글이 깨집니다. 그래서 UTF-8 로 맞춥니다.
  return checked("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); " + script], { timeout }, run);
}

export async function openExternal(path, on) {
  if (!["sheet", "document", "pdf"].includes(format(path))) throw new Error("Unsupported document");
  if (on) {
    // Keep an explicitly opened SSH copy until normal cache pruning.
    const dir = await directory();
    const copy = dir + "/copy." + path.split(".").pop().toLowerCase();
    try {
      await stage(path, on, await stamp(path, on), copy);
      return await openExternal(copy, null);
    } catch (e) { await discard(dir); throw e; }
  }
  if (windows()) return powershell("Invoke-Item -LiteralPath " + literal(path));
  return checked(app()?.platform === "macos" ? "open" : "xdg-open", [path]);
}

function cacheRoot() { return `${appHome()}/data/file-editor-preview`; }

export async function directory(run = exec) {
  const root = cacheRoot();
  await mkdir(root, { recursive: true });
  if (windows()) {
    const dir = root + "/preview." + Date.now() + "-" + Math.random().toString(36).slice(2);
    await mkdir(dir);
    return dir;
  }
  return checked("mktemp", ["-d", `${root}/preview.XXXXXXXX`], { timeout: 3000 }, run);
}

export async function discard(dir) {
  if (dir && windows()) return powershell("Remove-Item -LiteralPath " + literal(dir) + " -Recurse -Force").catch(() => {});
  if (dir) await exec("rm", ["-rf", "--", dir], { timeout: 3000 }).catch(() => {});
}

export async function removePage(file) {
  if (file) await unlink(file).catch(() => {});
}

let pruned = false;
export function prune() {
  if (pruned) return;
  pruned = true;
  if (windows()) {
    powershell("Get-ChildItem -LiteralPath " + literal(cacheRoot()) + " -Directory -Filter 'preview.*' | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-2) } | Remove-Item -Recurse -Force").catch(() => {});
    return;
  }
  exec("find", [cacheRoot(), "-mindepth", "1", "-maxdepth", "1", "-type", "d",
    "-name", "preview.*", "-mtime", "+1", "-exec", "rm", "-rf", "--", "{}", "+"], { timeout: 3000 }).catch(() => {});
}

// The core caps stdout at 8 MiB. Redirect bounded chunks straight into the local file,
// keeping binary bytes out of Herdr's text API.
async function stage(path, on, info, destination) {
  if (info.size > MAX_BYTES) throw new Error("This file exceeds the 50 MiB preview limit");
  const script = `set -e
if [ -z "$1" ]; then
  exec head -c "$4" "$2" > "$3"
fi
: > "$3"
blocks=$((($4 + 1048575) / 1048576))
offset=0
while [ "$offset" -lt "$blocks" ]; do
  hc exec --on "$1" --timeout 25 -- dd "if=$2" bs=1048576 "skip=$offset" count=4 >> "$3"
  offset=$((offset + 4))
done`;
  if (windows() && !on) await powershell("Copy-Item -LiteralPath " + literal(path) + " -Destination " + literal(destination), 10000);
  else await checked("sh", ["-c", script, "preview-copy", on ?? "", path, destination, String(info.size + 1)], { timeout: on ? 30000 : 10000 }, (_, args, options) => sh(args, options));
  if ((await stamp(destination, null))?.size !== info.size || (await stamp(path, on))?.key !== info.key) {
    throw new Error("The file changed while copying. Try again.");
  }
}

function asset(path) { return path.slice(appHome().length + 1); }

export async function readMedia(path, on, kind, info, previous, page) {
  if (!info) throw new Error("This file is no longer there");
  if (format(path) !== kind) throw new Error("The file type changed. Close and reopen it.");
  if (previous?.key === info.key && previous.kind === kind && previous.path === path) {
    if (previous.pages && previous.page !== page) return pdfPage(previous, page);
    return previous;
  }
  const dir = await directory();
  try {
    const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
    const source = `${dir}/file.${extension}`;
    await stage(path, on, info, source);
    if (kind !== "image") {
      const base = { dir, key: info.key, kind, path };
      const result = await documentPreview(kind, dir, source, pdf =>
        pdfPage({ ...base, ...pdf, cache: new Map() }, page), stamp);
      return { ...base, ...result };
    }
    const image = await raster(source, dir, extension, FULL_IMAGE);
    return { ...image, dir, key: info.key, kind, path };
  } catch (error) {
    await discard(dir);
    throw error;
  }
}

export async function readMarkdownImage(folder, path, on, current, deadline) {
  if (format(path) !== "image") throw new Error("Only raster files can be previewed inline");
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  const run = (command, args, options) => {
    const remaining = Math.ceil(deadline - performance.now());
    if (!current() || remaining < 1) throw new Error("Image preview ended");
    return exec(command, args, { ...options, timeout: Math.min(remaining, options.timeout) });
  };
  const dir = await directory(run);
  let retained = false;
  try {
    if (!current()) return null;
    const source = `${dir}/file.${extension}`;
    const copy = `if [ -n "$1" ]; then
  exec hc exec --on "$1" --timeout 12 -- sh -c "$2" markdown-image "$3" "$4" "$6" > "$5"
else
  exec sh -c "$2" markdown-image "$3" "$4" "$6" > "$5"
fi`;
    // HERDR ko: 윈도우의 이 컴퓨터 파일은 PowerShell 로, 원격 파일은 Git 의 sh 로 복사합니다.
    const args = ["-c", copy, "markdown-image-copy", on ?? "", PROJECT_IMAGE, folder, path, source, String(MAX_INLINE_BYTES + 1)];
    const r = windows() && !on
      ? await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
        `$ErrorActionPreference='Stop'; ${WIN_PROJECT}$f = Project-File (Project-Root ${literal(folder)}) ${literal(path)}; if (-not $f) { exit 1 }; `
        + `if ($f.Length -gt ${MAX_INLINE_BYTES}) { exit 3 }; Copy-Item -LiteralPath $f.FullName -Destination ${literal(source)}`], { timeout: 15000 })
      : await (windows() ? (_, args, options) => sh(args, options) : run)("sh", args, { timeout: on ? 15000 : 5000 });
    if (r.code === 3) throw new Error("This image exceeds the 8 MiB inline preview limit");
    if (r.code !== 0) throw new Error("Image is missing, unreadable, or outside the document's project");
    if (!current()) return null;
    if ((await stamp(source, null, run))?.size > MAX_INLINE_BYTES) {
      throw new Error("This image exceeds the 8 MiB inline preview limit");
    }
    if (!current()) return null;
    const media = await raster(source, dir, extension, INLINE_IMAGE, run);
    if (!current()) return null;
    await unlink(source);
    if (!current()) return null;
    retained = true;
    return { ...media, dir };
  } finally {
    if (!retained) await discard(dir);
  }
}

export function retryTools() { forgetTools(); }

async function pdfPage(media, requested) {
  const page = Math.max(1, Math.min(media.pages, requested));
  if (media.cache.get(page)?.failed) media.cache.delete(page);
  const rendered = await pageImage(media, page);
  return { ...media, ...rendered, page, loading: false, wanted: [] };
}

// A revision owns one cache. The scrolling frame and page buttons share renders.
let serial = 0;
export async function pageImage(media, page, thumb = false) {
  const key = thumb ? -page : page;
  const cache = media.cache;
  if (cache.has(key)) return cache.get(key);
  const prefix = media.dir + "/page-" + key + "-" + (++serial);
  const file = prefix + ".png";
  const job = (async () => {
    try {
      await renderPage(media, page, prefix, thumb ? 160 : 1800);
      const result = { file, asset: asset(file), ...await pngSize(file) };
      cache.set(key, result);
      return result;
    } catch (e) {
      cache.delete(key);
      await removePage(file);
      throw e;
    }
  })();
  cache.set(key, job);
  return job;
}

async function pngSize(file, run = exec) {
  const header = windows()
    ? await powershell("$s=[IO.File]::OpenRead(" + literal(file) + "); try { $b=New-Object byte[] 24; [void]$s.Read($b,0,24); $b -join ' ' } finally { $s.Dispose() }")
    : await checked("od", ["-An", "-tu1", "-N24", file], { timeout: 3000 }, run);
  const bytes = header.split(/\s+/).map(Number);
  const size = at => bytes.slice(at, at + 4).reduce((value, byte) => 256 * value + byte, 0);
  const width = size(16), height = size(20);
  if (bytes.length !== 24 || bytes.slice(0, 8).join(",") !== "137,80,78,71,13,10,26,10" ||
      bytes.slice(12, 16).join(",") !== "73,72,68,82" || !width || !height) {
    throw new Error("The preview renderer did not produce a usable PNG");
  }
  return { width, height };
}

// HERDR ko: 윈도우는 ImageMagick 이 없어도 기본 그림 해독기(WIC)로 PNG 를 만듭니다. 답은 원본의 "너비 높이" 이고, 픽셀이 한도를 넘으면 앞에 large 를 붙입니다.
// ico · icns 는 든 그림 가운데 가장 큰 것만 꺼내 씁니다(작은 그림이 PNG 인 ico 는 해독기가 통째로는 못 읽음). 큰따옴표는 쓰지 않습니다(PowerShell 5.1 이 다른 프로그램에 넘기는 인자에서 큰따옴표를 지움).
const WIN_IMAGE = [
  "param($src, $out, $limit, $edge)",
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName PresentationCore, WindowsBase",
  "if ($src -like '*.icns') {",
  "  $b = [IO.File]::ReadAllBytes($src); $at = 8; $best = $null",
  "  while ($at + 16 -le $b.Length) {",
  "    $n = ($b[$at + 4] * 16777216) + ($b[$at + 5] * 65536) + ($b[$at + 6] * 256) + $b[$at + 7]; if ($n -lt 8 -or $at + $n -gt $b.Length) { break }",
  "    if ($b[$at + 8] -eq 137 -and $b[$at + 9] -eq 80 -and (-not $best -or $n -gt $best[1])) { $best = @($at, $n) }; $at += $n",
  "  }",
  "  if (-not $best) { throw 'No PNG in this icon' }",
  "  $c = New-Object byte[] ($best[1] - 8); [Array]::Copy($b, $best[0] + 8, $c, 0, $c.Length); $in = New-Object IO.MemoryStream(, $c)",
  "} elseif ($src -like '*.ico') {",
  "  $b = [IO.File]::ReadAllBytes($src); $best = $null",
  "  for ($i = 0; $i -lt [BitConverter]::ToUInt16($b, 4); $i++) {",
  "    $e = 6 + 16 * $i; $w = [int]$b[$e]; if ($w -eq 0) { $w = 256 }; $n = [BitConverter]::ToInt32($b, $e + 8); $at = [BitConverter]::ToInt32($b, $e + 12)",
  "    if ($n -gt 8 -and $at -gt 0 -and $at + $n -le $b.Length -and (-not $best -or $w -gt $best[0] -or ($w -eq $best[0] -and $n -gt $best[2]))) { $best = @($w, $at, $n, $e) }",
  "  }",
  "  if (-not $best) { throw 'No picture in this icon' }",
  "  if ($b[$best[1]] -eq 137) { $c = New-Object byte[] $best[2]; [Array]::Copy($b, $best[1], $c, 0, $best[2]) }",
  "  else {",
  "    $c = New-Object byte[] (22 + $best[2]); $c[2] = 1; $c[4] = 1; [Array]::Copy($b, $best[3], $c, 6, 12); $c[18] = 22; [Array]::Copy($b, $best[1], $c, 22, $best[2])",
  "  }",
  "  $in = New-Object IO.MemoryStream(, $c)",
  "} else { $in = [IO.File]::OpenRead($src) }",
  "try {",
  "  $frames = [Windows.Media.Imaging.BitmapDecoder]::Create($in, 'IgnoreColorProfile', 'None').Frames",
  "  $f = $frames[0]",
  "  $size = [string]$f.PixelWidth + ' ' + [string]$f.PixelHeight",
  "  if ([double]$f.PixelWidth * $f.PixelHeight -gt [double]$limit) { return 'large ' + $size }",
  "  $scale = [double]$edge / [Math]::Max($f.PixelWidth, $f.PixelHeight); $img = $f",
  "  if ($scale -lt 1) { $img = New-Object Windows.Media.Imaging.TransformedBitmap($f, (New-Object Windows.Media.ScaleTransform($scale, $scale))) }",
  "  $png = New-Object Windows.Media.Imaging.PngBitmapEncoder; $png.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($img))",
  "  $o = [IO.File]::Create($out); try { $png.Save($o) } finally { $o.Dispose() }",
  "  $size",
  "} finally { $in.Dispose() }",
].join("\n");

async function raster(source, dir, extension, budget, run = exec) {
  // Header-only probes can succeed for broken images. Decode to a bounded PNG before
  // giving anything to GPUI, whose image element has no load/error callback.
  const decoder = RASTER_FORMAT[extension];
  if (typeof decoder !== "string") throw new Error("Unsupported image format");
  const file = `${dir}/image.png`, first = `${decoder}:${source}[0]`;
  const sizeLimit = (width, height) => {
    if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error("Missing image dimensions");
    if (width * height > budget.pixels) throw new RangeError(`This image exceeds the ${budget.pixels / 1e6} megapixel preview limit`);
  };
  if (app()?.platform === "macos") {
    try {
      const output = await checked("sips", ["-g", "pixelWidth", "-g", "pixelHeight", "-g", "format", source], { timeout: 4000 }, run);
      const width = Number(/pixelWidth:\s*(\d+)/.exec(output)?.[1]);
      const height = Number(/pixelHeight:\s*(\d+)/.exec(output)?.[1]);
      const detected = /format:\s*(\w+)/.exec(output)?.[1];
      if (width && height && RASTER_FORMAT[detected] === decoder) {
        sizeLimit(width, height);
        const resize = Math.max(width, height) > 2400 ? ["-Z", "2400"] : [];
        await checked("sips", ["-s", "format", "png", ...resize, source, "--out", file], { timeout: 8000 }, run);
        const { width: displayWidth, height: displayHeight } = await pngSize(file, run);
        return { file, asset: asset(file), width, height, displayWidth, displayHeight };
      }
    } catch (error) {
      if (error instanceof RangeError) throw error;
      // Use ImageMagick for formats this macOS version cannot decode.
    }
  }
  if (windows()) {
    try {
      const native = path => literal(path.replace(/\//g, "\\"));
      const output = await checked("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
        `& {\n${WIN_IMAGE}\n} ${native(source)} ${native(file)} ${budget.pixels} 2400`], { timeout: 20000 }, run);
      const [width, height] = output.replace(/^large /, "").split(" ").map(Number);
      sizeLimit(width, height);
      const { width: displayWidth, height: displayHeight } = await pngSize(file, run);
      return { file, asset: asset(file), width, height, displayWidth, displayHeight };
    } catch (error) {
      if (error instanceof RangeError) throw error;
      // 윈도우에 해독기가 없는 형식(heic · avif 등)은 ImageMagick 이 있으면 그것으로 봅니다.
    }
  }
  const limits = ["-limit", "memory", budget.memory, "-limit", "map", budget.memory, "-limit", "disk", budget.disk];
  try {
    const output = await checked("magick", ["identify", ...limits, "-ping", "-format", "%w %h", first], { timeout: 4000 }, run);
    const [width, height] = output.split(/\s+/).map(Number);
    sizeLimit(width, height);
    await checked("magick", [...limits, first, "-resize", "2400x2400>", file], { timeout: 8000 }, run);
    const { width: displayWidth, height: displayHeight } = await pngSize(file, run);
    return { file, asset: asset(file), width, height, displayWidth, displayHeight };
  } catch (error) {
    if (error instanceof RangeError) throw error;
    throw new Error("This image could not be decoded. Check its format and file extension.");
  }
}

export function svgDimensions(text) {
  const root = /<svg\b([^>]*?)>/i.exec(text)?.[1];
  if (!root) return null;
  const length = name => {
    const value = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])([^"']+)\\1`, "i").exec(root)?.[2];
    return /^\d*\.?\d+(?:px)?$/i.test(value ?? "") ? Number.parseFloat(value) : null;
  };
  const width = length("width"), height = length("height");
  if (width && height) return { width, height };
  const box = /(?:^|\s)viewBox\s*=\s*(["'])([^"']+)\1/i.exec(root)?.[2].trim().split(/[\s,]+/).map(Number);
  return box?.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0
    ? { width: box[2], height: box[3], viewBox: true } : null;
}

function htmlHelper() { return `${appHome()}/mods/file-editor/html-preview.py`; }

function python(args, timeout) {
  return checked("python3", [htmlHelper(), ...args], { timeout });
}

export async function readTextPreview(kind, path, on, text) {
  const dir = await directory();
  try {
    if (kind === "svg") {
      const file = `${dir}/image.svg`;
      await writeFile(file, text);
      return { dir, asset: asset(file), ...svgDimensions(text) };
    }
    if (windows()) return await windowsHtml(dir, path, on, text);
    const input = `${dir}/source.html`, output = `${dir}/page.png`;
    await writeFile(input, text);
    const dimensions = await python(["snapshot", path, on ?? "", input, dir, home()], 35000);
    return { dir, asset: asset(output), ...JSON.parse(dimensions) };
  } catch (error) {
    await discard(dir);
    throw error;
  }
}

// HERDR ko: 윈도우의 HTML 미리보기입니다. Python 의 로컬 서버 대신 pages/html-page.js 가 프로젝트 안의 그림 · 스타일시트 · 글꼴을 넣어 그립니다.
// 받은 HTML 의 스크립트는 돌지 않고, 네트워크 주소는 CSP 가 막습니다(맥과 같음). 원격 컴퓨터의 파일은 글과 안에 적힌 스타일만 그립니다.
const HTML_WIDTH = 1080, HTML_HEIGHT = 1440;
async function windowsHtml(dir, path, on, text) {
  const root = on ? null : await powershell(`${WIN_PROJECT}Project-Root ${literal(path.slice(0, path.lastIndexOf("/") + 1))}`);
  const nonce = Array.from({ length: 4 }, () => Math.random().toString(36).slice(2)).join("");
  const options = JSON.stringify({ text, page: on ? "file:///remote/page.html" : fileUrl(path), root: on ? "file:///none/" : fileUrl(root) + "/" }).replace(/</g, "\\u003c");
  // 문서 종류(doctype)가 없는 HTML 은 브라우저가 옛 방식으로 배치하므로 그대로 따릅니다.
  const doctype = /^\uFEFF?\s*(?:<!--[\s\S]*?-->\s*)*<!doctype/i.test(text) ? "<!doctype html>" : "";
  const page = `${doctype}<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; connect-src file:; `
    + `img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`
    + `<script nonce="${nonce}" src="${pagesUrl()}/html-page.js"></script></head><body><script nonce="${nonce}">showHtml(${options});</script></body></html>`;
  const output = `${dir}/page.png`;
  await headless(dir, page, ["--hide-scrollbars", `--window-size=${HTML_WIDTH},${HTML_HEIGHT}`, "--screenshot=" + output.replace(/\//g, "\\")]);
  return { dir, asset: asset(output), ...await pngSize(output) };
}

// 윈도우는 파일을 기본 브라우저로 바로 엽니다(돌려주는 주소가 없음). 맥 · 리눅스는 로컬 서버의 주소를 돌려줍니다.
export async function openBrowser(path, on) {
  if (windows()) {
    // 원격 파일의 사본은 브라우저가 읽도록 남겨 두고(이틀 뒤 prune 이 지움), 열지 못했을 때만 바로 지웁니다.
    const dir = on ? await directory() : null, file = dir ? dir + "/page.html" : path;
    try {
      if (dir) await stage(path, on, await stamp(path, on), file);
      await powershell("Invoke-Item -LiteralPath " + literal(file));
    } catch (error) { await discard(dir); throw error; }
    return null;
  }
  return python(["browser", path, on ?? ""], 12000);
}

export function textInfo(text) {
  const endings = text.match(/\r\n|\n|\r/g) ?? [];
  const kinds = new Set(endings);
  const eol = kinds.size > 1 ? "Mixed line endings" : ({ "\r\n": "CRLF", "\n": "LF", "\r": "CR" })[endings[0]];
  const pairs = text.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g)?.length ?? 0;
  return { lines: endings.length + 1, chars: text.length - pairs, eol };
}

export function fileSize(size) {
  if (size < 1024) return `${size} B`;
  const units = ["KiB", "MiB", "GiB", "TiB", "PiB"];
  let value = size / 1024, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${Number(value.toFixed(value < 10 ? 1 : 0))} ${units[unit]}`;
}

// Keep rendering bounded. Count the whole input and retain one page's worth of cells.
// Quoted newlines, escaped quotes, BOM, and empty trailing fields are all CSV data.
// HERDR ko: CSV_CELL 은 칸 하나에서 읽는 글자 수입니다(엑셀 칸의 최대 글자 수, document-preview.py 의 CELL_LIMIT 와 같음).
export const CSV_ROWS = 50, CSV_COLS = 24, CSV_CELL = 32767;

// 따옴표 밖에서 본 첫 줄에 가장 많이 나오는 구분자입니다.
function delimiter(text) {
  let head = "";
  for (let at = 0; ;) {
    const quote = text.indexOf('"', at), part = text.slice(at, quote < 0 ? undefined : quote), end = part.search(/[\r\n]/);
    head += end < 0 ? part : part.slice(0, end);
    if (end >= 0 || quote < 0) break;
    at = text.indexOf('"', quote + 1) + 1;
    if (!at) break;
  }
  return [",", ";", "\t"].map(ch => [ch, head.split(ch).length]).sort((a, b) => b[1] - a[1])[0][0];
}

// from 부터 뒤로 ch 가 처음 나오는 자리를 찾는 함수입니다(없으면 글 끝). 앞으로만 가며 부릅니다.
const seeker = (text, ch) => {
  let at = -1;
  return from => {
    if (at < from) { at = text.indexOf(ch, from); if (at < 0) at = text.length; }
    return at;
  };
};

// HERDR ko: CSV 글을 한 번 훑어 행마다의 시작 · 끝 자리만 적습니다. 셀은 그 행을 볼 때 csvCells 가 만듭니다.
// 글자를 하나씩 보지 않고 다음 구분자 · 줄바꿈 · 따옴표로 건너뜁니다. 셀까지 한 번에 만들면 느린 컴퓨터에서 앱의 한 번 실행 제한(0.5초)을 넘어 파일이 열리지 않습니다.
// tall 은 셀 안에 줄바꿈이 있는 행들입니다.
export function csvIndex(text, fixedSeparator) {
  const size = text.length, bom = text.charCodeAt(0) === 0xFEFF ? 1 : 0, separator = fixedSeparator ?? delimiter(bom ? text.slice(1) : text);
  const [cell, lf, cr, quote] = [separator, "\n", "\r", '"'].map(ch => seeker(text, ch));
  const line = from => Math.min(lf(from), cr(from));
  const starts = [], ends = [], counts = [], tall = new Set();
  let columns = 0, unclosed = false;
  for (let at = bom; at < size;) {
    let end = line(at), count = 0;
    if (quote(at) >= end) count = text.slice(at, end).split(separator).length;
    else {
      const first = end;
      for (let from = at; ; from = cell(from) + 1) {
        // 따옴표로 시작한 셀은 닫는 따옴표 뒤에서 끝을 찾습니다. 두 개 이어진 따옴표는 글자입니다.
        if (text[from] === '"') {
          let close = quote(from + 1);
          while (close < size && text[close + 1] === '"') close = quote(close + 2);
          unclosed = close >= size;
          from = Math.min(size, close + 1);
        }
        count++;
        end = line(from);
        if (cell(from) >= end) break;
      }
      if (end !== first) tall.add(starts.length);
    }
    starts.push(at); ends.push(end); counts.push(count);
    columns = Math.max(columns, count);
    at = end + (text[end] === "\r" && text[end + 1] === "\n" ? 2 : 1);
  }
  return { text, separator, starts, ends, counts, tall, columns, unclosed };
}

// 한 행의 셀 가운데 firstColumn 부터 most 개입니다. start · end 는 글 전체에서의 자리입니다.
function csvCells({ text, separator, starts, ends }, i, firstColumn, most = CSV_COLS) {
  const row = text.slice(starts[i], ends[i]), cells = [], last = firstColumn + most;
  for (let from = 0, col = 0; col < last; col++) {
    let past = from;
    if (row[from] === '"') {
      past = row.indexOf('"', from + 1);
      while (past >= 0 && row[past + 1] === '"') past = row.indexOf('"', past + 2);
      past = past < 0 ? row.length : past + 1;
    }
    let end = row.indexOf(separator, past);
    if (end < 0) end = row.length;
    if (col >= firstColumn) {
      // At most twice the display length is needed even if every quote was escaped.
      const value = csvValue(row.slice(from, Math.min(end, from + CSV_CELL * 2 + 4))), cut = value.length > CSV_CELL;
      cells.push({ start: starts[i] + from, end: starts[i] + end, display: cut ? value.slice(0, CSV_CELL).replace(/[\uD800-\uDBFF]$/, "") : value, long: cut });
    }
    if (end >= row.length) break;
    from = end + 1;
  }
  return cells;
}

export function csvValue(raw) {
  if (!raw.startsWith('"')) return raw;
  // Strip only the opening quote and the first unescaped closing quote.
  // This also shows an unclosed or nonstandard field without hiding its content.
  let closed = false;
  return raw.slice(1).replace(/""|"/g, match => {
    if (closed) return match;
    if (match === '""') return '"';
    closed = true;
    return "";
  });
}

// A preview edit is a single source replacement. Do not reserialize other fields, line endings
// or the BOM. Missing cells in a short row are added only as far as the edited column.
export function csvEdit(text, row, cell, column, separator, value) {
  const raw = cell ? text.slice(cell.start, cell.end) : "";
  if (value === csvValue(raw)) return null;
  const quoted = !value || raw.startsWith('"') || /[,;\t"\r\n]/.test(value);
  const insert = (cell ? "" : separator.repeat(column + 1 - row.columns))
    + (quoted ? '"' + value.replace(/"/g, '""') + '"' : value);
  return { range: { start: cell?.start ?? row.end, end: cell?.end ?? row.end }, insert };
}

// 한 행에서 합친 칸이 닿는 끝까지의 칸 수입니다(없으면 0).
function reach(merged, r, col, shown) {
  for (let c = shown - 1; c >= 0; c--) if (merged.has(`${r}:${col + c}`)) return c + 1;
  return 0;
}

// Reuse the CSV grid without ever creating an editable document. LibreOffice
// exports comma-delimited CSV (grid reads it). The two Python readers return positional cells.
export function sheetPage(sheet, page, columnPage, xfs = null) {
  const first = page * CSV_ROWS, col = columnPage * CSV_COLS;
  // HERDR ko: 읽기가 넘긴 굵은 칸(sheet.bold)과 일부만 굵은 글(sheet.rich)을 칸에 붙입니다. 행 · 열은 시트 전체 기준입니다.
  sheet.boldCells ??= new Set((sheet.bold ?? []).map(([r, c]) => `${r}:${c}`));
  sheet.richCells ??= new Map((sheet.rich ?? []).map(([r, c, runs]) => [`${r}:${c}`, runs]));
  // HERDR ko: 칸 서식(배경 · 글자색 · 정렬 · 줄바꿈, xfs 의 번호)과 시트에 적힌 열 폭(글자 수 → 픽셀, 엑셀처럼 7px · 5px)입니다.
  sheet.styleCells ??= new Map((sheet.styles ?? []).map(([r, c, s]) => [`${r}:${c}`, s]));
  // 합친 칸은 이 쪽에 걸친 것만 봅니다. 행마다 첫 칸에 이어진 칸 수(span)를, 나머지 칸에 covered 를 붙이고, 아래 행으로 이어지면 joined 를 붙입니다.
  // 병합은 서로 겹치지 않으므로 채우는 칸은 이 쪽의 칸 수를 넘지 않습니다. 겹쳐 적은 파일은 그 수에서 멈춥니다(그리는 시간이 길어져 창이 멈춤).
  const merged = new Map();
  let filled = 0;
  for (const [r0, c0, r1, c1] of sheet.merges ?? []) {
    if (filled >= CSV_ROWS * CSV_COLS) break;
    if (r1 < first || r0 >= first + CSV_ROWS || c1 < col || c0 >= col + CSV_COLS) continue;
    const left = Math.max(c0, col), right = Math.min(c1, col + CSV_COLS - 1);
    for (let r = Math.max(r0, first); r <= Math.min(r1, first + CSV_ROWS - 1); r++) {
      filled += right - left + 1;
      for (let c = left; c <= right; c++) merged.set(`${r}:${c}`, { span: c === left ? right - left + 1 : 0, covered: c !== left, joined: r < r1, from: `${r0}:${c0}` });
    }
  }
  const columns = sheet.columnCount ??= sheet.rows.reduce((max, row) => Math.max(max, row.length), 0), shown = Math.min(CSV_COLS, columns - col);
  sheet.rowHeights ??= new Map(sheet.heights ?? []);
  const rows = sheet.rows.slice(first, first + CSV_ROWS).map((row, r) => ({
    height: sheet.rowHeights.get(first + r) ?? null,
    // 파일은 빈 칸을 적지 않아 줄이 짧을 수 있습니다. 합친 칸이 걸친 자리까지는 빈 칸을 채웁니다.
    cells: Array.from({ length: Math.max(row.slice(col, col + CSV_COLS).length, reach(merged, first + r, col, shown)) }, (_, c) => {
      const key = `${first + r}:${col + c}`, merge = merged.get(key) ?? null;
      const own = xfs?.[sheet.styleCells.get(key)] ?? null;
      // 합친 칸은 엑셀처럼 첫 칸의 서식을 쓰고, 테두리만 칸마다 제 것을 씁니다.
      const lead = merge && merge.from !== key ? xfs?.[sheet.styleCells.get(merge.from)] ?? null : null;
      const style = merge && merge.from !== key ? (lead || own?.border ? { ...lead, border: own?.border } : null) : own;
      return { display: row[col + c] ?? "", bold: sheet.boldCells.has(key) || Boolean(style?.bold), runs: sheet.richCells.get(key) ?? null, style, merge };
    }),
  }));
  const colWidths = Array.from({ length: CSV_COLS }, (_, i) => {
    const span = (sheet.cols ?? []).find(([min, max]) => col + i + 1 >= min && col + i + 1 <= max);
    return span ? Math.round(span[2] * 7 + 5) : null;
  });
  return { rows, rowCount: sheet.rows.length, columns, colWidths: (sheet.cols ?? []).length ? colWidths : null, styled: Boolean(xfs?.length) };
}

// HERDR ko: 표 전체를 한 번에 스크롤할 때 쓰는 표입니다. 행은 처음 보일 때 한 번만 읽습니다(엑셀 시트는 CSV_ROWS 행씩 묶어서).
// source 는 엑셀 시트({ sheet, xfs })나 CSV 글({ text })이고, prepare(행, 번호) 는 그 행을 처음 쓸 때(row) 한 번 부르는 함수입니다.
// 앱은 그리기가 길어지면 어디서든 끊습니다. 준비를 행마다 하고 다 한 뒤에 ready 로 적어, 끊긴 행은 다음에 다시 준비합니다.
// CSV 글은 행의 자리(csvIndex)를 먼저 셉니다. 같은 글을 이미 셌으면 그때의 index 를 받아 다시 세지 않습니다.
export function grid({ sheet = null, xfs = null, text = "", index = null }, columnPage = 0, prepare = null) {
  const own = sheet && sheet.csv == null, firstColumn = columnPage * CSV_COLS;
  const flat = own ? null : sheet ? sheet.index ??= csvIndex(sheet.csv, ",") : index?.text === text ? index : csvIndex(text);
  const head = own ? sheetPage(sheet, 0, columnPage, xfs) : { rowCount: flat.starts.length, columns: flat.columns, separator: flat.separator, unclosed: flat.unclosed, clipped: false, index: flat };
  const read = i => ({ cells: csvCells(flat, i, firstColumn), end: flat.ends[i], columns: flat.counts[i] });
  // 엑셀 시트는 묶음마다, CSV 는 행마다 읽어 둡니다.
  const chunks = new Map(), rows = new Map();
  const sheetRow = i => {
    const n = Math.floor(i / CSV_ROWS);
    if (!chunks.has(n)) chunks.set(n, n ? sheetPage(sheet, n, columnPage, xfs).rows : head.rows);
    return chunks.get(n)[i % CSV_ROWS];
  };
  const row = i => {
    if (i < 0 || i >= head.rowCount) return undefined;
    let one = own ? sheetRow(i) : rows.get(i);
    if (!one) {
      one = read(i);
      if (one.cells.some(cell => cell.long)) table.clipped = true;
      rows.set(i, one);
    }
    if (prepare && !one.ready) { prepare(one, i); one.ready = true; }
    return one;
  };
  const { rows: _rows, ...rest } = head;
  const table = {
    ...rest, row,
    // 행의 칸 글들입니다(읽지 않은 행은 읽어 두지 않고 봄). all 은 열 묶음과 관계없이 모든 열입니다.
    texts: i => flat ? (rows.get(i) ?? read(i)).cells.map(cell => cell.display) : sheet.rows[i].slice(firstColumn, firstColumn + CSV_COLS),
    all: i => own ? sheet.rows[i] : csvCells(flat, i, 0, Infinity).map(cell => cell.display),
    raw: i => own ? row(i) : rows.get(i) ?? (i < 0 || i >= head.rowCount ? undefined : read(i)),
    // 여러 줄인 칸이 있을 수 있는 행인지입니다.
    tall: i => !flat || flat.tall.has(i),
    // n 번째 묶음에 여러 줄인 칸이 없고 글자가 모두 chars 이하인지입니다(칸을 보지 않고 압니다). 모르면 false 입니다.
    small(n, chars) {
      const first = n * CSV_ROWS, last = Math.min(head.rowCount, first + CSV_ROWS) - 1;
      if (!flat || flat.ends[last] - flat.starts[first] > chars) return false;
      for (let i = first; i <= last; i++) if (flat.tall.has(i)) return false;
      return true;
    },
    height: i => sheet?.rowHeights?.get(i) ?? null,
  };
  return table;
}

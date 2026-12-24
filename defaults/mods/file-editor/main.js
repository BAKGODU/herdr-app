// A text editor that opens as a pane beside the terminals: the files of a tab as a strip of
// tabs, long lines wrapped (or not, a file at a time), find and replace, Markdown shortcuts and a
// rendered preview, the find bar's matches lit in it too.
//
// One editor a tab. The Files panel (`file-explorer`) and the Search panel (`project-search`)
// split it in with props { tab } and ask for a file through shared state; the editor that
// belongs to that tab takes the request:
//   file-editor.open   { tab, path, on, at, select?, temporary?, aside?, keep? }   path is absolute; on:
//                      the machine, null for here; select: { line (from 1), start, end (in that line) },
//                      what a search found there, to show selected; aside: on the other side;
//                      keep: shown without taking the keyboard (a single click in Files)
//
// The pane has one side or two, left and right or one above the other (`sides`, `split`): each
// has its own strip of tabs, file shown and find bar, and a file is on one side at a time. The
// side that last took the keyboard (`cur`) is the one key commands and requests go to. A side
// left with no file goes. A Markdown file's rendered page can be a tab of the other side while
// its text is edited on this one (a doc with `of`: no file of its own).
//   file-editor.moved  { from, to, on, at, moves? }  a file or a folder was renamed or moved
//                      (moves: [{ from, to }], every item of a move of several)
// And it says which file it shows, for the panel to mark it in the tree:
//   file-editor.shown  { [tab]: { path, on } }  no entry: the tab's editor shows no file
//
// Only whole files are edited: one cut short for its size is shown read-only. A file on another
// machine is saved through a shell script there (remote.js). Nothing is saved until asked
// (`save`), and a save is refused when the file changed since it was read: the editor then asks.
// What is open, and every unsaved text, is kept in this copy's localStorage as it is typed, so
// closing the pane, a reload of the mod or a restart loses nothing.
//
// A file git has is held against the last commit: a strip beside the text marks where its
// lines were added, changed or deleted (diff.js), and next-change and prev-change go there.
//
// The editing itself is Herdr's `Editor`: undo, several cursors (Alt-click, Cmd-Alt-Up/Down),
// indenting, bracket pairs, folding. What this mod adds is in edit.js, and reaches it as key
// commands (keys.json, section `mod:file-editor`): save, find, replace, find-next, find-prev,
// escape, preview, wrap, close, close-all, close-others, close-right, toggle-pin,
// split-right, split-down, rotate, other-side, preview-aside,
// bold, italic, code, strike, link, bullets, numbers, tasks, comment,
// line-up, line-down, duplicate, next-same, next-change, prev-change, search-project.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, InputState, Input, TextareaState, Textarea, TextView, v_virtual_list, VirtualListScrollHandle, ScrollHandle, Scrollbar } from "gpui-base";
import { props, shared, setShared, readTextFile, writeTextFile, exec, theme, settings, nextCommand, notify, keys, checking, panes, focused, layout, run, openOverlay, closeOverlay, appHome, window as app } from "herdr";
// HERDR ko: 새 판 앱에만 있는 함수(writeClipboardHtml)는 이름 공간으로 받아, 옛 판 앱에서도 모드가 열립니다.
import * as herdrHost from "herdr";
import { needsGit as nativeWindows } from "./sh.js";
import * as edit from "./edit.js";
import * as diff from "./diff.js";
import * as remote from "./remote.js";
import * as fieldKeys from "./fieldkeys.js";
import * as previews from "./preview.js";
import * as finding from "./find.js";
import { pageTexts, pageWords } from "./documents.js";
import * as mediaZoom from "./media-zoom.mjs";
import { formatShortcut } from "./shortcut.js";
import { scanMarkdownImages } from "./markdown-images.mjs";
import { closeMedia, mediaFor, prepareMedia, retryMedia } from "./markdown-media.js";

const MOD = "file-editor";
// The pane's name while it shows no file.
const TITLE = "File Editor";
const OPEN = "file-editor.open", MOVED = "file-editor.moved", SHOWN = "file-editor.shown";
const TAB_ACTION = "file-editor.tab-action";
const TAB_ACTIONS = {
  "close": "Close",
  "close-others": "Close Others",
  "close-right": "Close to the Right",
  "close-all": "Close All",
};
// The diff pane (`git-diff`), which shows a file's history, and what it reads in shared state.
const DIFF = "git-diff", DIFF_OPEN = "git-diff.open";
// The Search panel (`project-search`), and what it reads in shared state (its header).
const SEARCH = "project-search", ASK = "project-search.toggle-ask";
// A request older than this was left by a window that closed before it was taken.
const FRESH = 10000;
// More text than this is shown cut short, and read-only.
const MOST = 400000;
// How often the file shown is read again, to notice a change made elsewhere (an agent, git),
// and how often the timer asks whether that is due: coming back to Herdr reads at the next tick.
const LOOK_EVERY = 5000, LOOK_TICK = 1000;
// How long after the last key the unsaved text is put in localStorage.
const STASH_AFTER = 800;
// How long after a key the marks of what changed are worked out again, and the least time
// between two looks at what the last commit has.
const MARK_AFTER = 200, HEAD_EVERY = 2000;
// The strip of marks: its width, and the least height of a mark.
const RULER = 8, MARK = 4;
// The text's size: the terminals' (as Herdr's own Files preview has it since 0.1.17), else SIZE.
// And how tall a row of it is for that size (GPUI's line height, the golden ratio, on whole
// pixels of the zoomed window).
const SIZE = 13;
const textSize = () => Number(settings()?.font_size) || SIZE;
const rowHeight = (zoom, size) => Math.round(size * 1.618034 * zoom) / zoom;
const NO_MARKS = { marks: [], lines: 1 };
// Going to a change: how many lines around it are brought into sight with it, and how long
// the editor is given to scroll between two moves of the cursor.
const AROUND = 3, MOVE_AFTER = 40;
// How long a place asked for is gone to again, when the file turns out to have changed on disk.
const GOAL_FOR = 3000;
const STORE = "state";
const REFOCUS = 300, REFOCUS_SOON = 60, KEEP_FOR = 1000;
// HERDR ko: 파일을 연 뒤 얼마 동안은 파일 패널(Power Tools 의 file-explorer 는 250ms 까지)과 칸 초점이 키보드를 되가져갑니다. 그동안 연 찾기 칸은 이만큼 지킵니다(holdFind).
const HOLD_FIND = 400;
// HERDR ko: 연 찾기 칸에 초점이 갔다는 알림은 화면을 다시 그린 뒤에 옵니다. 큰 파일을 여느라 늦어도 이만큼은 간 것으로 봅니다(finding).
const FIND_FOCUS_IN = 1500;
const CSV_WIDTH = 150, CSV_MIN_WIDTH = 64, CSV_MAX_WIDTH = 800, CSV_GUTTER = 52;
const CSV_ROW = 27, CSV_EDIT_ROW = 76;
const csvWidth = width => Math.max(CSV_MIN_WIDTH, Math.min(CSV_MAX_WIDTH, width));
// HERDR ko: 처음 열 폭은 그 쪽 칸 글의 폭에 맞추되 CSV_AUTO_MAX 까지입니다. 열 경계를 두 번 누르면 글 전체 폭(CSV_MAX_WIDTH 까지)으로 맞춥니다.
// 글 폭은 13px 글자 기준 대략으로 셉니다(한글 · 한자 · 가나 12.5px, 띄어쓰기 · 좁은 글자 3.6px, 대문자 · 숫자 7.8px, 그 밖 6.6px, 좌우 여백 CSV_PAD).
const CSV_AUTO_MAX = 320, CSV_PAD = 20;
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
const SLIM_CHAR = /[\s.,:;'|!iIljft()\[\]·]/, BROAD_CHAR = /[A-Z0-9@#%&mwMW]/;
// 가장 넓은 열(CSV_MAX_WIDTH)을 넘으면 더 세지 않습니다(긴 칸이 많은 표에서도 빨리 끝나게).
const textWidth = text => { let w = 0; for (const ch of text) { w += WIDE.test(ch) ? 12.5 : SLIM_CHAR.test(ch) ? 3.6 : BROAD_CHAR.test(ch) ? 7.8 : 6.6; if (w > CSV_MAX_WIDTH) break; } return Math.ceil(w); };
const csvFit = fit => fit ? csvWidth(fit + CSV_PAD) : CSV_MIN_WIDTH;
// HERDR ko: 표 확대 단계와, 확대 · 축소 키(+ · - · 0)가 표를 키우는 문서(엑셀 표 · 미리보기로 연 CSV)입니다.
const CSV_ZOOMS = [0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2], CSV_TEXT = 13;
const csvGrid = d => Boolean(d?.csv) && (d.kind === "sheet" || (d.kind === "csv" && d.preview));
const copyKey = () => app()?.platform === "macos" ? "⌘C" : "Ctrl+C";
// HERDR ko: 칸 안 줄바꿈은 실제 줄로 그립니다. 줄 하나는 CSV_LINE 픽셀입니다.
// 칸마다 CELL_CAPS 의 [글자, 줄] 까지 보이고 넘으면 끝에 … 를 붙입니다. 한 묶음(50행 × 24열)의 합이 PAGE_CHARS · PAGE_LINES 안에 드는 첫 단계를 써서,
// 보통 표는 칸이 잘리지 않고 긴 칸이 아주 많은 묶음만 줄여 그립니다(화면이 멈추지 않게). 복사는 줄이지 않은 글을 씁니다.
const CSV_LINE = 18, PAGE_CHARS = 200000, PAGE_LINES = 6000;
const CELL_CAPS = [[32767, 300], [5000, 100], [2000, 40], [500, 12]];
const lineCount = text => /[\r\n]/.test(text) ? text.split(/\r\n|\r|\n/).length : 1;
const cellCap = texts => {
  const sizes = texts.flatMap(row => row.map(text => [text.length, lineCount(text)]));
  return CELL_CAPS.find(cap => [PAGE_CHARS, PAGE_LINES].every((max, i) => sizes.reduce((sum, size) => sum + Math.min(size[i], cap[i]), 0) <= max)) ?? CELL_CAPS.at(-1);
};
// HERDR ko: 표는 쪽을 나누지 않고 끝까지 이어서 스크롤합니다. 처음 열 폭은 앞쪽 FIT_ROWS 행의 글에 맞춥니다(길어도 FIRST_FIT_FOR 밀리초까지 봄).
// 원본 모양의 행 높이는 HEIGHT_ROWS 행씩, 그리기 한 번에 HEIGHTS_SLICE 밀리초까지 재고 나머지는 틈틈이 잽니다(sheetHeights).
// 앱은 그리기 한 번이 50ms 를 넘으면 멈추고 오류 화면을 보입니다.
const FIT_ROWS = 200, FIRST_FIT_FOR = 80, FIT_FOR = 200, HEIGHT_ROWS = 10, HEIGHTS_SLICE = 12;
// 위에서 y 픽셀 아래에 있는 행입니다(표보다 아래면 마지막 행).
const rowIn = (sizes, y) => { let i = 0; while (i < sizes.length - 1 && y >= sizes[i]) y -= sizes[i++]; return i; };
// HERDR ko: 앱 글꼴(Geist 가변 글꼴)은 굵기를 바꿔도 두께가 같아, 표 글자는 굵은 판이 있는 시스템 글꼴로 그립니다.
// 굵은 조각과 보통 조각이 같은 글꼴이라 높이가 맞습니다. 한글은 원래 이 글꼴로 대신 그려집니다.
const GRID_FONTS = { macos: "Apple SD Gothic Neo", windows: "Malgun Gothic" };
// HERDR ko: 엑셀 칸에 적힌 글꼴이 이 컴퓨터에 있으면 그 글꼴로 그립니다. 한글 이름과 영어 이름은 같은 글꼴로 보고, 없으면 표 글꼴(GRID_FONTS)입니다.
const FONT_NAMES = { "맑은 고딕": "Malgun Gothic", "굴림": "Gulim", "굴림체": "GulimChe", "돋움": "Dotum", "돋움체": "DotumChe", "바탕": "Batang", "바탕체": "BatangChe", "궁서": "Gungsuh", "궁서체": "GungsuhChe", "나눔고딕": "NanumGothic", "나눔명조": "NanumMyeongjo" };
let fontNames = null;
function cellFont(name) {
  if (!name) return null;
  if (!fontNames) {
    fontNames = new Map((herdrHost.fonts?.() ?? []).map(one => [one.toLowerCase(), one]));
    for (const [ko, en] of Object.entries(FONT_NAMES)) {
      const here = fontNames.get(en.toLowerCase()) ?? fontNames.get(ko);
      if (here) { fontNames.set(ko, here); fontNames.set(en.toLowerCase(), here); }
    }
  }
  return fontNames.get(name.toLowerCase()) ?? null;
}
// 엑셀 글자 크기(pt)를 표 글자 크기(px)로 바꿉니다. 엑셀 기본 크기 11pt 가 표의 보통 글자 CSV_TEXT 입니다.
const cellScale = style => (style?.size ?? 11) / 11;
// HERDR ko: 원본 모양(엑셀 서식)일 때의 칸 경계선 · 행 번호와 열 번호 줄 색입니다(엑셀 기본 화면과 비슷하게).
const SHEET_LINE = "#D4D4D4", SHEET_HEAD = "#F3F3F3", SHEET_HEAD_TEXT = "#666666";
// HERDR ko: 고른 칸은 원래 배경에 강조색을 섞어 칠합니다(엑셀처럼 서식 색이 비침). #RRGGBB 가 아니면 강조색을 그대로 씁니다.
const mixHex = (base, over, a) => {
  const parts = h => [1, 3, 5].map(i => parseInt(String(h).slice(i, i + 2), 16));
  const [x, y] = [parts(base), parts(over)];
  if ([...x, ...y].some(Number.isNaN)) return over;
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * a).toString(16).padStart(2, "0")).join("");
};
// 여러 칸은 탭 · 줄바꿈으로 잇습니다(엑셀 · Numbers 에 붙이면 칸으로 들어감). 탭 · 줄바꿈 · 큰따옴표가 든 칸은 큰따옴표로 감쌉니다.
const tsvCell = v => /[\t\n\r\x22]/.test(v) ? '\x22' + v.replace(/\x22/g, '\x22\x22') + '\x22' : v;
// HERDR ko: 여러 칸 복사에 같이 넣는 HTML 표입니다. 칸 안 줄바꿈은 <br>, 테두리를 그어 문서 · 메일에서도 표로 보입니다.
const htmlCell = v => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r?\n/g, "<br>");
const htmlTable = rows => `<meta charset="utf-8"><table border="1" style="border-collapse:collapse"><tbody>${rows.map(row => `<tr>${row.map(v => `<td>${htmlCell(v)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
// HERDR ko: 칸 글을 줄마다 [글, 굵게] 조각으로 나눕니다(엑셀의 칸 전체 굵게 · 일부만 굵은 글). cap 은 보일 [글자, 줄] 입니다.
const cellLines = (cell, [maxChars, maxLines]) => {
  // 거의 모든 칸이 여기서 끝납니다: 한 줄이고 자르지 않는 보통 글.
  if (!cell.runs && cell.display.length <= maxChars && !/[\r\n]/.test(cell.display)) {
    cell.cut = false;
    return [cell.display ? [[cell.display, Boolean(cell.bold)]] : []];
  }
  const lines = [[]];
  let left = maxChars;
  for (const [text, bold] of cell.runs ?? [[cell.display, false]]) {
    const part = String(text).slice(0, left);
    left -= part.length;
    part.split(/\r\n|\r|\n/).forEach((part, i) => {
      if (i) lines.push([]);
      if (part) lines.at(-1).push([part, Boolean(bold || cell.bold)]);
    });
  }
  cell.cut = lines.length > maxLines || cell.display.length > maxChars;
  if (!cell.cut) return lines;
  const shown = lines.slice(0, maxLines);
  shown.at(-1).push(["…", false]);
  return shown;
};
// HERDR ko: 줄바꿈 서식이 있는 칸의 글입니다. 열 폭에서 이어 접히게 칸 전체를 글 하나로 그립니다.
// bold 는 모두 굵으면 true, 일부면 굵은 [시작, 끝] 들입니다. 줄이 바뀌어도 이어지는 굵은 글은 하나로 잇습니다.
// lines 는 줄마다의 [시작, 글자 수] 입니다(찾은 글자를 칠할 때 씀).
const cellFlow = cellLines => {
  const bold = [], lines = [];
  let text = "";
  for (const [n, line] of cellLines.entries()) {
    if (n) text += "\n";
    const from = text.length;
    for (const [part, strong] of line) {
      const at = text.length, last = bold.at(-1);
      text += part;
      if (!strong) continue;
      if (last && !/[^\n]/.test(text.slice(last[1], at))) last[1] = text.length;
      else bold.push([at, text.length]);
    }
    lines.push([from, text.length - from]);
  }
  const all = bold.length === 1 && !/[^\n]/.test(text.slice(0, bold[0][0]) + text.slice(bold[0][1]));
  return { text, bold: all || (bold.length ? bold : false), lines };
};
const linesWidth = lines => Math.ceil(Math.max(0, ...lines.map(line => line.reduce((w, [text, bold]) => w + textWidth(text) * (bold ? 1.06 : 1), 0))));
const zoomable = d => d?.media && !d.mediaError && (d.kind === "image" || d.media.pages || (d.kind === "svg" && d.preview));
const mediaViewport = d => d.side.mediaSize ?? { width: 360, height: 360 };
const mediaLayout = d => d.media.cache
  ? mediaZoom.pageLayout(d.media, d.media.page, mediaViewport(d), d.mediaView, d.flowY)
  : mediaZoom.layout(mediaZoom.dimensions(d.media.pages ? "pdf" : d.kind, d.media), mediaViewport(d), d.mediaView);
const sameMediaView = (a, b) => a.mode === b.mode && (a.mode === "fit"
  || (a.scale === b.scale && a.panX === b.panX && a.panY === b.panY));
function constrainMedia(d) {
  if (d.mediaView?.mode !== "custom" || !zoomable(d)) return;
  const { scale, panX, panY } = mediaLayout(d);
  d.mediaView = { mode: "custom", scale, panX, panY };
}
const linkModifier = e => (app()?.platform === "macos" ? e.modifiers?.platform : e.modifiers?.control)
  && !e.modifiers?.alt && !e.modifiers?.shift;
function openWeb(url, cx) {
  try { cx.open_url(url); }
  catch { notify({ title: "This is not a valid web link", level: "info" }); }
}
// At most this many of the find bar's matches are lit in the preview: each is a call in render().
const LIT_MOST = 300;
// HERDR ko: 표 · 쪽 그림 · 글만 보이는 문서에서 찾은 것의 색입니다. 흰 바탕(엑셀 원본 모양 · 쪽 그림)에는 노랑과 주황, 테마 색의 표 · 글에는 테마의 노랑(ansi3)을 씁니다.
// 찾기는 한 번에 FIND_SLICE 밀리초씩 나눠 합니다(큰 표 · 긴 문서에서도 화면이 멈추지 않게).
const FOUND = { cell: "#FFF6CC", mark: "#FFDD33", now: "#FF9A2E" }, FOUND_PAGE = { mark: "#FFD60066", now: "#FF8A0078" }, FIND_SLICE = 15, LIT_TEXT = 1000;
// HERDR ko: 앱의 언어 묶음(two-face)이 TypeScript · TOML · Vue · Svelte 를 알아 그 별칭은 뺐습니다.
const LANG = { jsx: "js", mjs: "js", cjs: "js", jsonc: "json", markdown: "md", mdx: "md" };
// HERDR ko: 줄을 접어 보여 주는 글 파일. 그 밖의 코드 파일은 VS Code 처럼 긴 줄을 옆으로 밀어 봅니다.
const PROSE = /\.(md|markdown|mdx|txt|text|rst|adoc|asciidoc|org|tex)$/i;
// HERDR ko: 확장자 없이 이름으로 정해지는 코드 파일(Dockerfile 등). 확장자 없는 그 밖의 파일(LICENSE)은 글로 봅니다.
const CODE_NAME = /^(dockerfile|containerfile|jenkinsfile|makefile|gnumakefile|gemfile|rakefile|vagrantfile|brewfile|podfile|caddyfile|justfile)(\..*)?$/i;
const wraps = path => { const name = base(path); return PROSE.test(name) || (!name.includes(".") && !CODE_NAME.test(name)); };
// The step a task begun in render() waits before it does anything: out of the draw, and
// still this pane's. Not `await null`: that continuation waits in the one job queue every mod
// shares, and runs in whichever view's drain comes first, under that mod's scope. What it then
// makes (a file's EditorState, a task) belongs to that mod and is released when that mod
// reloads, and localStorage goes to that mod's store. A sleep is resumed in this task's own.
// A task begun by a click (sourceLink()) waits the same step, to keep one rule.
const step = cx => cx.sleep(0);

// The two sides. The share of the pane the first one may have, and the width under which a
// side puts its buttons in a row of their own, under its tabs.
const SHARE_MIN = 0.15, SHARE_MAX = 0.85, NARROW = 520;
const share = n => Math.max(SHARE_MIN, Math.min(SHARE_MAX, Number(n) || 0.5));
// A tab is dragged once the pointer is this far from its press. With one side, a drop within
// EDGE of the pane from an edge makes a side there, never from the strip (STRIP tall). Over a
// strip it lands between two tabs: they start STRIP_PAD from the side's edge, TAB_SPACE apart,
// and are TAB_HEIGHT tall.
const DRAG_FROM = 6, EDGE = 0.3, STRIP = 36, STRIP_PAD = 6, TAB_SPACE = 2, TAB_HEIGHT = 26;
const SPLIT_SAYS = { left: "Split left", right: "Split right", up: "Split up", down: "Split down" };

// Resolve dot segments without walking above a filesystem root, drive or network share.
// Only Windows paths treat a backslash as a separator.
function normalizedPath(path, windows) {
  if (windows) path = path.replaceAll("\\", "/");
  const anchor = windows ? path.match(/^(?:[a-z]:\/|\/\/[^/]+\/[^/]+(?:\/|$))/i)?.[0]
    : path.startsWith("/") ? "/" : null;
  if (!anchor) return null;
  const parts = [];
  for (const part of path.slice(anchor.length).split("/")) {
    if (part === "..") {
      // Unix resolves links before .., so removing a segment can change the file.
      if (!windows) return null;
      parts.pop();
    }
    else if (part && part !== ".") parts.push(part);
  }
  return (/^[a-z]:/i.test(anchor) ? anchor.toUpperCase() : anchor) + parts.join("/");
}

const base = path => path.slice(path.lastIndexOf("/") + 1);
const same = (a, b) => Boolean(a && b) && a.start === b.start && a.end === b.end;
const idOf = (path, on) => `${on ?? ""}\n${path}`;
// The tab that shows a file's rendered page on the other side.
const pageOf = id => `page\n${id}`;
// How much the tab block's panes fade when they are not the one in use (the layout's `veil`).
const veilOf = node => (node?.content?.tab ? Number(node.content.pane?.veil) || 0
  : (node?.children ?? []).reduce((found, child) => found || veilOf(child), 0));
// A theme color at `alpha` (two hex digits), when it is a plain #rrggbb.
const tint = (color, alpha) => (/^#[0-9a-f]{6}$/i.test(color ?? "") ? color + alpha : color);
// The editor's indent for a text (edit.indent()).
const indentOf = d => edit.indent(d.text, d.name);

// A key as Herdr's own labels write it ("cmd-shift-z": "⇧⌘Z" on a Mac, "Super ⇧ Z" elsewhere).
const keyLabel = chord => formatShortcut(chord, app()?.platform === "macos");
// What a control says when pointed at: what it does, and the key bound to it.
function hint(text, command) {
  const bound = keys().find(k => k.action === `${MOD}.${command}` && !k.keys.includes(" "));
  return bound ? `${text} (${keyLabel(bound.keys)})` : text;
}

export default class FileEditor extends View {
  init(_props, cx) {
    const menu = props()?.tabMenu;
    if (menu) {
      this.menu = menu;
      if (menu.file?.tab) {
        this.request = `${menu.editor}-${Math.random()}`;
        setShared("file-explorer.folder", { request: this.request, tab: menu.file.tab });
      }
      this.menuAt = menu.items.findIndex(([, , enabled]) => enabled);
      this.handle = cx.focus_handle();
      this.handle.focus();
      return;
    }
    this.tab = props()?.tab ?? null;
    this.editor = `${Date.now()}-${Math.random()}`;
    this.docs = []; // the open files: each side's are its strip, in this order (see load())
    this.sides = [this.newSide()]; // one, or two: left and right, or one above the other
    this.cur = this.sides[0]; // the side that last took the keyboard
    this.split = null; // with two sides: { dir: "right" | "down", ratio: the first side's share }
    this.drag = null; // a tab pressed, or being dragged (pointer())
    this.mediaDrag = null; // the enlarged picture or PDF page being panned
    this.sizing = false; // the line between the sides is being dragged
    this.closing = null;
    this.serial = 0;
    this.seen = { open: 0, moved: Date.now() };
    // The pane's own place for the keyboard, for when no text can take it (the preview, no
    // file): the keys in `mod:file-editor` count only while the keyboard is in this pane.
    this.handle = cx.focus_handle();
    // Keys that need to win inside native text fields: see fieldkeys.js.
    fieldKeys.bind(MOD, cx);
    this.restore(cx);
    // HERDR ko: 탭이 없던 스페이스에서 새 탭으로 열 때의 파일입니다(defaults/mods/files/main.js 의 open). 앱을 다시 켜면 남은 props 는 오래된 것이라 쓰지 않습니다.
    const first = props()?.first;
    if (typeof first?.path === "string" && Date.now() - Number(first.at) < FRESH) this.load({ path: first.path, on: first.on ?? null, temporary: first.temporary === true }, cx);
    // Background work: not in a check, which would leave the loop and the timer stranded.
    if (checking()) return;
    cx.spawn(async cx => {
      for (;;) { const command = await nextCommand(); this.command(command, cx); cx.notify(); }
    });
    // Whether the diff pane is installed: a tab's menu offers a file's history only then.
    cx.spawn(async () => { this.diffThere = await readTextFile(`${appHome()}/mods/${DIFF}/mod.json`).then(text => text != null, () => false); });
    // A file on another machine is read again when its tab is shown, not on a timer.
    previews.prune();
    cx.timer.every(LOOK_TICK, cx => this.poll(cx));
  }

  // The timed look at the file shown. Not while Herdr is not the active app; the first tick
  // with Herdr active again looks at once, since the file may have been changed in another
  // app. Only the timer waits: a save, a request and a tab shown look by themselves.
  // `app` is Herdr's `window()`, null in a check.
  poll(cx) {
    if (app()?.active === false) { this.away = true; return; }
    const now = Date.now();
    if (!this.away && now - (this.lookedAt ?? 0) < LOOK_EVERY) return;
    this.away = false; this.lookedAt = now;
    for (const side of this.sides) {
      const d = this.doc(side);
      if (d && !d.on) { this.look(d, cx); this.head(d, cx); }
    }
  }

  // The pane is going (or the app): what was typed is kept for the next time.
  async close() {
    if (this.menu) {
      if (this.request && shared("file-explorer.folder")?.request === this.request) setShared("file-explorer.folder", null);
      return;
    }
    this.store();
    if (this.tab) this.say(null);
    await Promise.all(this.docs.map(d => this.clearMarkdown(d)));
    await Promise.all(this.docs.map(d => previews.discard(d.media?.dir)));
  }

  // A side of the pane: the file it shows (`active`, an id), its find bar and the two fields
  // of it. Its tabs are the docs whose `side` it is.
  newSide() {
    const side = {
      k: this.sideSerial = (this.sideSerial ?? 0) + 1, active: null, mediaSize: null,
      find: { open: false, replacing: false, cs: false, regex: false, matches: [], at: -1, error: null, focused: null },
      query: InputState.new({ placeholder: "Find" }), to: InputState.new({ placeholder: "Replace" }),
      scroll: ScrollHandle.new(), // how far its strip of tabs is scrolled (overStrip())
    };
    side.query.on("change", (_e, cx) => { this.search(true, side, cx); cx.notify(); });
    side.query.on("submit", (e, cx) => { if (e.secondary) this.goTo(cx, side); else this.step(e.shift ? -1 : 1, side, cx); cx.notify(); });
    side.to.on("submit", (_e, cx) => { this.replaceOne(side); cx.notify(); });
    for (const [name, input] of [["query", side.query], ["to", side.to]]) {
      input.on("focus", (_e, cx) => { side.find.focused = name; this.enter(side); cx.notify(); });
      input.on("blur", (_e, cx) => { if (side.find.focused === name) side.find.focused = null; cx.notify(); });
    }
    return side;
  }

  // The keyboard is on `side` now: key commands and requests go there.
  enter(side) {
    if (this.sides.includes(side)) this.cur = side;
  }

  // The file `side` shows.
  doc(side = this.cur) {
    return this.docs.find(d => d.id === side.active) ?? null;
  }

  // Whether `d` is the file its side shows.
  shown(d) {
    return d.side.active === d.id;
  }

  // The tabs of `side`, in its strip's order.
  of(side) {
    return this.docs.filter(d => d.side === side);
  }

  other(side = this.cur) {
    return this.sides.find(s => s !== side) ?? null;
  }

  // The tab that shows `d`'s rendered page on the other side (a doc with `of`), if there is one.
  pageBeside(d) {
    return this.docs.find(o => o.of === d) ?? null;
  }

  // The file `side` shows, when it can be changed now.
  editable(side = this.cur) {
    const d = this.doc(side);
    return d && d.state && !d.readonly && !d.preview ? d : null;
  }

  // What is open and what is unsaved, in localStorage.
  store() {
    try {
      localStorage.setItem(STORE, JSON.stringify({
        active: this.sides[0].active,
        ...(this.split ? { split: this.split, shown: this.sides.map(s => s.active), at: this.sides.indexOf(this.cur) } : {}),
        open: this.docs.map(d => {
          const side = this.sides.indexOf(d.side) === 1 ? { side: 1 } : {};
          if (d.of) return { path: d.path, on: d.on, page: true, ...side };
          const cell = this.csvReplacement(d);
          const draft = cell ? d.text.slice(0, cell.range.start) + cell.insert + d.text.slice(cell.range.end) : d.text;
          return { path: d.path, on: d.on, preview: d.preview, wrap: d.wrap, pinned: d.pinned, temporary: d.temporary, ...side,
            ...(d.csvWidths ? { csvWidths: d.csvWidths } : {}), ...(d.csvZoom ? { csvZoom: d.csvZoom } : {}), ...(d.csvThemeLook ? { csvThemeLook: true } : {}),
            ...(d.dirty || Boolean(cell) ? { draft, base: d.base } : {}) };
        }),
      }));
    } catch (e) { console.log(`${MOD}: could not keep the open files: ${e}`); }
  }

  // Soon: once for a burst of typing.
  stash(cx) {
    if (this.stashing) return;
    this.stashing = true;
    cx.timer.after(STASH_AFTER, () => { this.stashing = false; this.store(); });
  }

  restore(cx) {
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(STORE) ?? "null"); } catch { kept = null; }
    const two = kept?.split?.dir === "right" || kept?.split?.dir === "down";
    if (two) {
      this.sides.push(this.newSide());
      this.split = { dir: kept.split.dir, ratio: share(kept.split.ratio) };
    }
    const pages = [];
    for (const o of kept?.open ?? []) {
      if (typeof o?.path !== "string") continue;
      const side = this.sides[two && o.side === 1 ? 1 : 0];
      if (o.page) pages.push({ id: idOf(o.path, o.on), side });
      else this.load({ ...o, side }, cx, false);
    }
    for (const p of pages) {
      const d = this.docs.find(d => d.id === p.id && d.markdown);
      if (d && d.side !== p.side && !this.pageBeside(d)) this.docs.push(this.pageDoc(d, p.side));
    }
    this.sides.forEach((side, i) => {
      const id = two ? kept.shown?.[i] : kept?.active, mine = this.of(side);
      if (mine.some(d => d.id === id)) side.active = id;
      else if (!mine.some(d => d.id === side.active)) side.active = mine[0]?.id ?? null;
    });
    this.cur = this.sides[two && kept.at === 1 ? 1 : 0];
    this.settle();
    for (const side of this.sides) if (previews.binary(this.doc(side)?.kind)) this.refreshPreview(this.doc(side), cx);
  }

  // Opens `path` on the side the keyboard is on: on the other one for `aside` (made for it when
  // there is none), on `side` when it is given (restore()). One open already is shown where it is.
  // `kept`: what was unsaved the last time ({ draft, base: the file's text the draft began from }).
  load(o, cx, show = true) {
    const id = idOf(o.path, o.on);
    let d = this.docs.find(d => d.id === id);
    // `keep`: the keyboard stays where it is (a single click in Files, which keeps it), and the
    // pane, made the focused one for it, doesn't take it either (arrived()) for KEEP_FOR.
    const grab = show && o.keep !== true;
    // What the last request wants (`want`): the delayed focus below and the one when the text is
    // read follow it, not the request that began them, which may have been overtaken.
    if (show) { this.openedAt = Date.now(); this.keptAt = grab ? 0 : this.openedAt; this.want = { id, grab }; }
    const want = this.want;
    // Herdr focuses the pane after the click that asked for the file, which can take the
    // keyboard from the text again: so it is taken once more, a moment later.
    if (grab) cx.timer.after(REFOCUS, () => {
      if (this.want !== want) return;
      const d = this.docs.find(d => d.id === id);
      if (d && this.shown(d) && d.side === this.cur && !this.finding(d.side)) this.focus();
    });
    // What a search found is gone to a moment later: once the text is drawn, and after
    // Herdr has focused the pane, which takes the keyboard (and so the selection) from it.
    const reveal = d => { if (show && o.select) cx.timer.after(REFOCUS_SOON, cx => { if (this.docs.includes(d) && this.shown(d)) this.reveal(d, o.select, cx); }); };
    // Beside what is here: with nothing here there is nothing to be beside.
    const aside = show && o.aside === true && this.of(this.cur).length > 0;
    if (d) {
      if (show) {
        if (this.doc(d.side) !== d || o.select) this.finishCsv(this.doc(d.side), cx);
        if (!o.temporary) d.temporary = false;
        // Where it is, also when asked for aside: a double click asks twice.
        this.show(d, cx, grab);
        reveal(d);
      }
      return;
    }
    const side = o.side ?? (aside ? this.other() ?? this.addSide("right") : this.cur);
    if (show) this.finishCsv(this.doc(side), cx);
    const draft = typeof o.draft === "string" ? o.draft : null;
    d = {
      id, side, n: ++this.serial, path: o.path, on: o.on ?? null, name: base(o.path), kind: previews.format(o.path),
      state: null, // Herdr's editor for it, once read
      base: o.base ?? null, // the file's text as last read or saved: what a save must still find there. null: no file
      text: draft ?? "", prev: draft ?? "", // preserve a restored draft even before the file is read
      dirty: draft !== null && draft !== (o.base ?? null), readonly: null, // or why, as the pane says it
      // HERDR ko: md 는 미리보기로 엽니다. 특정 줄로 가는 열기(검색 결과 · 정의 이동)는 글 그대로 엽니다.
      preview: typeof o.preview === "boolean" ? o.preview : previews.format(o.path) === "markdown" && !o.select, error: null,
      info: null, stats: null, media: null, mediaError: null, page: 1, csvColumnPage: 0,
      csvWidths: o.csvWidths && typeof o.csvWidths === "object" ? o.csvWidths : null,
      csvZoom: CSV_ZOOMS.includes(o.csvZoom) ? o.csvZoom : undefined,
      csvThemeLook: o.csvThemeLook === true,
      wrap: typeof o.wrap === "boolean" ? o.wrap : wraps(o.path), // HERDR ko: 글 파일만 줄바꿈이 기본입니다
      pinned: Boolean(o.pinned),
      temporary: o.temporary === true && !o.pinned && draft === null,
      place: null, picked: "", // the preview's last selection: its range in the text, and what it says
      scroll: ScrollHandle.new(), // HERDR ko: md · 글만 보이는 문서의 스크롤 자리(찾은 곳으로 옮김)
      spot: null, // HERDR ko: 표 · 쪽 그림 · 글만 보이는 문서에서 마지막으로 간 찾은 자리(find.js)
      notice: null, // "changed": on disk under unsaved text (`disk` has it); "gone": deleted on disk
      disk: null, saving: false, looking: false,
      head: null, oid: null, // the file as the last commit has it, and git's name for that. null: git has none
      diff: NO_MARKS, drawn: "", // the lines that differ from `head` (diff.js), and the same as drawn
      stale: false, marking: false, cost: 0, heading: false, headAt: 0,
    };
    // Older versions could edit RTF source. Preserve existing unsaved drafts.
    if (draft !== null && previews.binary(d.kind)) d.kind = null;
    d.markdown = d.kind === "markdown";
    d.preview = Boolean(d.kind && !previews.binary(d.kind) && d.preview);
    // Each side has one temporary tab, used again in place.
    const previous = d.temporary && this.docs.find(file => file.temporary && file.side === side);
    // A native text change can already be visible before its change callback runs.
    if (previous?.state && !previous.readonly) this.changed(previous, cx);
    if (previous?.temporary && !previous.dirty && !previous.saving) {
      this.docs.splice(this.docs.indexOf(previous), 1, d);
      if (this.closing?.back === previous) this.closing.back = d;
      this.releaseDoc(previous);
    } else {
      this.docs.push(d);
    }
    this.labels = null;
    if (show || !side.active) { side.active = id; this.found(side); }
    if (show) { this.enter(side); this.store(); }
    if (previews.binary(d.kind)) {
      if (show || side.active === id) this.refreshPreview(d, cx);
      return;
    }
    this.measure(d, cx);
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(d.path, { on: d.on });
        if (!this.docs.includes(d)) return;
        if (text === null && draft === null) { d.error = "This file is no longer there"; return; }
        if (text?.includes("\0")) { d.error = "A binary file: there is no text to show"; return; }
        const long = (text?.length ?? 0) > MOST;
        // From another machine the text comes decoded leniently: bytes that are not UTF-8 would
        // be saved back as something else.
        d.readonly = long ? "Read-only: the file is too large to edit here"
          : d.on && text?.includes("\ufffd") ? "Read-only: the file is not plain UTF-8 text" : null;
        const shown = draft ?? (long ? text.slice(0, MOST) + "\n… (cut short)" : text);
        d.base = draft !== null ? o.base ?? null : text;
        d.text = d.prev = shown;
        if (!long || draft !== null) this.textStats(d, draft ?? text);
        d.dirty = draft !== null && draft !== d.base;
        // The file moved on while the unsaved text waited.
        if (draft !== null && text !== d.base) { if (text === null) { d.base = null; d.notice = "gone"; } else { d.notice = "changed"; d.disk = text; } }
        const t = theme(), ext = d.name.includes(".") ? d.name.split(".").pop().toLowerCase() : "txt";
        const indent = indentOf(d);
        const options = {
          // HERDR ko: 파일 이름을 넘기면 앱이 이름 · 확장자 · 첫 점 앞(Dockerfile.lambda) 순서로 언어를 찾습니다.
          language: LANG[ext] ?? d.name, value: shown, readonly: Boolean(d.readonly), soft_wrap: d.wrap,
          font_family: settings().font_family, font_size: textSize(), tab_size: indent.size, hard_tabs: indent.hard,
          // Markdown's own as code's: headings and list marks as keywords, code as strings,
          // quotes as comments, links as functions; bold and italic as types and constants.
          syntax: {
            keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6,
            heading: t.ansi5, list: t.ansi5, code: t.ansi2, quote: t.dim, link: t.ansi4, strong: t.ansi3, emphasis: t.ansi6,
          },
        };
        // HERDR ko: 이 맥의 파일을 통째로 열면 언어 서버(오류 밑줄 · Cmd-클릭 정의 이동 · 호버 · 자동 완성)를 붙입니다.
        // `path` 를 모르는 앱은 이 옵션을 거부하므로, 그때는 빼고 만듭니다.
        const lsp = !d.on && !long;
        try { d.state = EditorState.new(lsp ? { ...options, path: d.path } : options); }
        catch (e) { if (!lsp) throw e; d.state = EditorState.new(options); }
        d.state.on("change", (_e, cx) => this.changed(d, cx));
        d.state.on("submit", (e, cx) => this.entered(d, e, cx));
        d.state.on("focus", (_e, cx) => {
          if (this.cur !== d.side) { this.enter(d.side); cx.notify(); }
          this.look(d, cx); this.head(d, cx);
        });
        // HERDR ko: 다른 파일의 정의는 이 탭의 편집기에서 열고 그 이름을 선택합니다.
        if (lsp) try {
          d.state.on("show_document", (e, cx) => {
            const end = e.end_line === e.line ? e.end_character : e.character;
            setShared(OPEN, { tab: this.tab, path: e.path, on: null, at: Date.now(), select: { line: e.line + 1, start: e.character, end } });
            cx.notify();
          });
        } catch {}
        if (this.shown(d)) this.found(d.side);
        if (show && this.want?.id === id && this.want.grab && this.shown(d) && d.side === this.cur && !this.finding(d.side)) this.focus();
        reveal(d);
        this.head(d, cx);
        if (d.preview && this.shown(d)) this.refreshPreview(d, cx);
        if (this.pageBeside(d)) this.refreshMarkdown(d, cx);
      } catch (e) {
        d.error = "This file can't be shown (too large, or unreadable)";
        console.log(`${MOD}: ${d.path}: ${e}`);
      } finally {
        cx.notify();
      }
    });
  }

  // The keyboard comes here: to the text, or to the pane itself when there is none to type in.
  focus() {
    const d = this.doc();
    if (d?.csvEdit) d.csvEdit.state.focus();
    else if (d?.state && !d.preview) d.state.focus();
    else this.handle.focus();
  }

  // The text changed, by typing or by a command.
  changed(d, cx) {
    if (!this.docs.includes(d)) return;
    const text = d.state.value();
    if (text === d.text) return;
    d.prev = d.text;
    d.text = text;
    const dirty = !d.readonly && text !== d.base;
    if (dirty) d.temporary = false;
    const searching = d.side.find.open && this.shown(d);
    if (searching) this.search(false, d.side);
    if (dirty !== d.dirty || searching) { d.dirty = dirty; cx.notify(); }
    if (!d.counting) {
      d.counting = true;
      cx.timer.after(140, cx => {
        d.counting = false;
        if (!this.docs.includes(d)) return;
        this.textStats(d);
        // The page beside follows the typing, a burst at a time.
        if (this.pageBeside(d)) this.refreshMarkdown(d, cx);
        cx.notify();
      });
    }
    if (!d.readonly) this.stash(cx);
    this.remark(d, cx);
  }

  // Enter was pressed: its line break is in already. In Markdown, a list goes on.
  entered(d, e, cx) {
    if (!d.markdown || d.readonly || e?.shift || e?.secondary) return;
    const sel = d.state.selected_range();
    if (sel.start !== sel.end) return;
    this.apply(d, edit.continued(d.prev, d.text, sel.start));
    cx.notify();
  }

  // One change to the text, and where the selection goes after it (edit.js).
  apply(d, r) {
    if (!r || !d?.state) return false;
    if (r.range) { d.state.set_selected_range(r.range); d.state.replace(r.insert); }
    if (r.select) d.state.set_selected_range(r.select);
    return true;
  }

  // Reads the file again: a change made elsewhere is shown at once when nothing is unsaved
  // here, and asked about when something is.
  look(d, cx) {
    if (!d) return;
    // A page beside has no file of its own: its text's is the one to read.
    if (d.of) return this.look(d.of, cx);
    if (previews.binary(d.kind)) return this.refreshPreview(d, cx);
    this.measure(d, cx);
    const page = d.markdown && this.pageBeside(d);
    if ((d.preview && this.shown(d)) || (page && this.shown(page))) this.refreshPreview(d, cx);
    if (!d.state || d.looking || d.saving || d.csvEdit || d.notice === "changed") return;
    const path = d.path;
    d.looking = true;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(path, { on: d.on });
        if (!this.docs.includes(d) || d.path !== path || d.saving || d.csvEdit) return;
        if (text === null) {
          if (d.base !== null && !d.readonly) { d.base = null; d.dirty = true; d.temporary = false; d.notice = "gone"; this.store(); cx.notify(); }
          return;
        }
        if (text === d.base || text.includes("\0") || text.length > MOST) return;
        if (d.dirty && d.text !== text) { d.notice = "changed"; d.disk = text; }
        else {
          this.take(d, text, cx);
          // The place just asked for is another one in the new text.
          if (d.goal && Date.now() - d.goal.at < GOAL_FOR && this.shown(d)) this.reveal(d, d.goal.select, cx);
        }
        cx.notify();
      } catch { /* unreadable for now: the next look tries again */ }
      finally { d.looking = false; }
    });
  }

  measure(d, cx) {
    const { path, on } = d;
    if (d.measuring === path) return;
    d.measuring = path;
    cx.spawn(async cx => {
      try {
        const info = await previews.stamp(path, on);
        if (!this.docs.includes(d) || d.path !== path || (d.info?.key === info?.key && !d.infoError)) return;
        d.info = info; d.infoError = false;
        cx.notify();
      } catch {
        if (this.docs.includes(d) && d.path === path && !d.info && !d.infoError) {
          d.infoError = true;
          cx.notify();
        }
      } finally {
        if (d.measuring === path) d.measuring = null;
      }
    });
  }

  refreshMarkdown(d, cx, mode) {
    if (!d.markdown) return;
    let preview = d.markdownPreview;
    if (preview?.source !== d.text) {
      const links = edit.markdownLinks(d.text);
      // HERDR ko: 첫머리의 머리말(front matter)은 따로 떼어 코드 블록으로 그립니다.
      const blocks = edit.markdownBlocks(links?.text ?? d.text, scanMarkdownImages);
      const paths = blocks?.filter(block => block.type === "image").map(block => block.path) ?? [];
      if (!paths.length && preview?.paths.length) closeMedia(d);
      preview = d.markdownPreview = { source: d.text, links, blocks, paths };
      this.indexPreviewMatches(d);
    }
    if (preview.paths.length) prepareMedia(d, preview.paths, cx, mode);
  }

  clearMarkdown(d, cx) {
    const preview = d.markdownPreview;
    d.markdownPreview = null;
    if (preview?.paths.length) return closeMedia(d, cx);
  }

  // Text previews use the draft. Raster and PDF data is refreshed when the file changes.
  refreshPreview(d, cx, force = false) {
    d = d.of ?? d;
    if (!this.docs.includes(d)) return;
    if (d.markdown && d.state && (d.preview || this.pageBeside(d))) {
      return this.refreshMarkdown(d, cx, force ? "reload" : "check");
    }
    const { kind, path, on, text } = d, binary = previews.binary(kind);
    if (!binary && (!d.preview || !d.state)) return;
    if (kind === "csv") { this.loadCsv(d); return; }
    if (!binary && kind !== "svg" && kind !== "html") return;
    if (d.previewJob) {
      if ((force && kind !== "image") || path !== d.previewJob.path || kind !== d.previewJob.kind || (!binary && text !== d.previewJob.text)) d.previewAgain = true;
      return;
    }
    if (!binary && !force && d.media?.text === text && d.media.path === path) return;
    const job = d.previewJob = { text, path, kind }, old = d.media;
    const current = () => d.previewJob === job && this.docs.includes(d) && d.path === path && d.kind === kind && (binary || d.text === text);
    if (force) {
      d.mediaError = null;
      if (binary && kind !== "image") previews.retryTools?.();
    }
    if (kind === "image") cx.timer.after(on ? 45000 : 20000, cx => {
      if (d.previewJob !== job) return;
      const wasCurrent = current();
      d.previewJob = null;
      if (wasCurrent) {
        d.mediaError = "Image preview timed out";
        d.previewFailed = { path, key: job.key };
      }
      if (d.previewAgain) { d.previewAgain = false; this.refreshPreview(d, cx, true); }
      cx.notify();
    });
    cx.spawn(async cx => {
      let result;
      try {
        if (binary) {
          const info = await previews.stamp(path, on);
          if (!current()) return;
          d.info = info;
          job.key = info?.key ?? null;
          if (!force && d.previewFailed?.path === path && d.previewFailed.key === job.key) return;
          result = await previews.readMedia(path, on, kind, info, force ? null : old, d.page);
        } else {
          if (d.readonly) throw new Error(d.readonly);
          result = await previews.readTextPreview(kind, path, on, text);
        }
        if (!current()) {
          if (result.dir !== old?.dir) await previews.discard(result.dir);
          else if (!result.cache && result.file !== old?.file) await previews.removePage(result.file);
          return;
        }
        d.media = binary ? result : { ...result, text, path };
        d.mediaError = null;
        d.previewFailed = null;
        if (result !== old) {
          d.pendingScroll = d.flowY = d.thumbY = null;
          if (result.sheets) this.selectSheet(d, Math.min(d.sheet ?? 0, result.sheets.length - 1));
          if (result.page) d.page = result.page;
        }
        if (result.pages && old && result.page !== old.page && d.mediaView?.mode === "custom") {
          d.mediaView.alignTop = true;
          if (this.mediaDrag?.doc === d) this.mediaDrag = null;
          if (this.shown(d) && d.side.measuredPdf === d) constrainMedia(d);
        }
        if (old?.dir && old.dir !== result.dir) await previews.discard(old.dir);
        else if (!old?.cache && old?.file && old.file !== result.file) await previews.removePage(old.file);
      } catch (e) {
        if (current()) {
          d.mediaError = String(e.message ?? e);
          if (binary) d.previewFailed = { path, key: job.key };
        }
      } finally {
        if (d.previewJob === job) {
          d.previewJob = null;
          if (d.previewAgain) { d.previewAgain = false; this.refreshPreview(d, cx, true); }
          cx.notify();
        }
      }
    });
  }

  textStats(d, text = d.text) {
    d.stats = previews.textInfo(text);
    if (d.kind === "svg") d.stats.dimensions = previews.svgDimensions(text);
    if (d.kind === "csv") this.loadCsv(d);
    if (d.kind === "html" || d.kind === "svg") d.sourceLinks = edit.sourceUrls(text);
  }

  // HERDR ko: 문서를 기본 앱에서 엽니다(미리보기를 못 그렸거나 글자만 보일 때의 단추).
  openOriginal(d, cx) {
    const { path, on } = d;
    cx.spawn(async () => {
      try { await previews.openExternal(path, on); }
      catch { notify({ title: "Could not open this file externally", level: "info" }); }
    });
  }

  selectSheet(d, index) {
    d.sheet = index;
    d.csv = null;
    d.csvColumnPage = 0;
    this.loadCsv(d);
    d.csvScroll.scroll_to_item(0);
  }

  loadCsv(d) {
    if (d.readonly || (d.csv && d.csv.text === d.text && d.csv.columnPage === d.csvColumnPage)) return;
    d.csvScroll ??= VirtualListScrollHandle.new();
    d.csvXScroll ??= ScrollHandle.new(); // HERDR ko: 표 본문과 아래 가로 막대 줄이 함께 쓰는 가로 스크롤 위치
    const source = d.kind === "sheet" ? { sheet: d.media.sheets[d.sheet], xfs: d.media.xfs } : { text: d.text, index: d.csv?.index };
    const read = () => {
      const table = previews.grid(source, d.csvColumnPage, (row, i) => this.prepareCsv(d, table, row, i));
      const caps = [];
      // 묶음마다 칸에 보일 글자 · 줄의 한도입니다(cellCap).
      table.cap = n => caps[n] ??= table.small(n, PAGE_CHARS) ? CELL_CAPS[0] : cellCap(Array.from({ length: Math.min(previews.CSV_ROWS, table.rowCount - n * previews.CSV_ROWS) }, (_, i) => table.texts(n * previews.CSV_ROWS + i)));
      return table;
    };
    let result = read();
    const lastColumnPage = Math.max(0, Math.ceil(result.columns / previews.CSV_COLS) - 1);
    if (d.csvColumnPage > lastColumnPage) {
      d.csvColumnPage = lastColumnPage;
      result = read();
    }
    // HERDR ko: 열마다 앞쪽 칸 글 가운데 가장 넓은 폭입니다(csvTable 의 처음 폭).
    d.csv = Object.assign(result, { fit: this.csvFits(result, FIT_ROWS, FIRST_FIT_FOR), text: d.text, columnPage: d.csvColumnPage });
    if (!result.styled || d.csvThemeLook) this.csvRowLines(result);
  }

  // HERDR ko: 열마다 칸 글 가운데 가장 넓은 폭입니다. 앞에서 rows 행까지, 길어도 most 밀리초까지 봅니다.
  csvFits(result, rows = Infinity, most = FIT_FOR) {
    const fit = [], until = Date.now() + most;
    for (let r = 0; r < rows && r < result.rowCount && Date.now() < until; r++) {
      result.row(r).cells.forEach((cell, i) => {
        if (cell.merge?.span > 1) return; // 여러 열에 걸친 글은 한 열의 폭에 넣지 않습니다.
        fit[i] = Math.max(fit[i] ?? 0, Math.ceil(linesWidth(cell.lines) * Math.max(1, cellScale(cell.style))));
      });
    }
    return fit;
  }

  // HERDR ko: i 번째 행(row)의 칸마다 그릴 줄을 만듭니다.
  prepareCsv(d, table, row, i) {
    const cap = table.cap(Math.floor(i / previews.CSV_ROWS));
    for (const cell of row.cells) {
      cell.link = d.kind === "csv" && cell.display.includes("://") && Boolean(edit.firstUrl(cell.display));
      cell.lines = cellLines(cell, cap);
      if (cell.style?.wrap) cell.flow = cellFlow(cell.lines);
      if (cell.cut) table.clipped = true;
    }
  }

  // HERDR ko: 테마 색 · CSV 모양(가상 목록)이 쓰는 행마다의 줄 수입니다. 모든 행이 한 줄이면 null 입니다(높이를 하나로 씀).
  csvRowLines(result) {
    if (result.rowLines !== undefined) return result.rowLines;
    let lines = null;
    for (let i = 0; i < result.rowCount; i++) {
      if (!result.tall(i)) continue;
      let most = 1;
      for (const text of result.texts(i)) most = Math.max(most, lineCount(text));
      if (most > 1) (lines ??= Array(result.rowCount).fill(1))[i] = Math.min(most, result.cap(Math.floor(i / previews.CSV_ROWS))[1]);
    }
    return result.rowLines = lines;
  }

  startCsv(d, rowIndex, column, cx) {
    if (!this.shown(d) || !d.preview || d.readonly || d.csv?.unclosed || this.closing) return;
    if (d.csvEdit?.rowIndex === rowIndex && d.csvEdit.column === column) return;
    this.finishCsv(d, cx);
    const result = d.csv, row = result.row(rowIndex), cell = row?.cells[column - result.columnPage * previews.CSV_COLS];
    if (!row || column >= result.columns) return;
    const value = cell ? previews.csvValue(d.text.slice(cell.start, cell.end)) : "";
    const state = TextareaState.new({ value, rows: 2 });
    const editing = d.csvEdit = { state, row, cell, rowIndex, column, separator: result.separator, text: d.text, initial: state.value(), changed: false };
    state.on("change", (_e, cx) => {
      if (d.csvEdit !== editing) return;
      const changed = state.value() !== editing.initial;
      if (changed) d.temporary = false;
      if (changed !== editing.changed) { editing.changed = changed; cx.notify(); }
      this.stash(cx);
    });
    cx.timer.after(REFOCUS_SOON, () => { if (d.csvEdit === editing && this.shown(d)) state.focus(); });
  }

  csvReplacement(d) {
    const e = d?.csvEdit;
    if (!e || e.text !== d.text) return null;
    const value = e.state.value();
    return value === e.initial ? null : previews.csvEdit(d.text, e.row, e.cell, e.column, e.separator, value);
  }

  finishCsv(d, cx, cancel = false) {
    if (!d?.csvEdit) return;
    const replacement = cancel ? null : this.csvReplacement(d);
    const { state } = d.csvEdit;
    d.csvEdit = null;
    if (this.doc() === d) this.handle.focus();
    state.release();
    if (this.apply(d, replacement)) {
      this.changed(d, cx);
      if (d.kind === "csv") this.loadCsv(d);
    }
    this.store();
    if (cancel) this.look(d, cx);
  }

  previewPage(d, step, cx) {
    if (!d || d.previewJob) return;
    if (d.media?.pages) {
      d.pendingScroll = null;
      if (!step) {
        d.flowY = null;
        if (d.mediaView?.mode === "custom") {
          d.mediaView.alignTop = true;
          constrainMedia(d);
        }
        return;
      }
      d.page = Math.max(1, Math.min(d.media.pages, d.media.page + step));
      if (d.page !== d.media.page) this.refreshPreview(d, cx);
    }
    if (((d.kind === "csv" && d.preview) || d.kind === "sheet") && d.csv) {
      this.finishCsv(d, cx);
      this.csvScreen(d, step);
      cx.notify();
    }
  }

  csvColumns(d, step, cx) {
    this.finishCsv(d, cx);
    const last = Math.max(0, Math.ceil(d.csv.columns / previews.CSV_COLS) - 1);
    d.csvColumnPage = Math.max(0, Math.min(last, d.csvColumnPage + step));
    this.loadCsv(d);
  }

  // The file's text, as it is on disk, becomes the editor's.
  take(d, text, cx) {
    const sel = d.state.selected_range();
    d.base = d.text = d.prev = text;
    this.textStats(d);
    d.dirty = false; d.notice = null; d.disk = null;
    d.state.set_value(text);
    const indent = indentOf(d);
    d.state.set_tab_size(indent.size, indent.hard);
    d.place = null;
    const at = Math.min(sel.start, text.length);
    d.state.set_selected_range({ start: at, end: at });
    if (d.side.find.open && this.shown(d)) this.search(false, d.side);
    this.mark(d);
    this.store();
    if (d.preview && this.shown(d)) this.refreshPreview(d, cx);
    if (this.pageBeside(d)) this.refreshMarkdown(d, cx);
  }

  // Reads the file as the last commit has it, when that is not what was read before: the
  // lines that differ from it are marked. A file git doesn't have, in a repository or outside
  // one, has no marks. Only whole files: one cut short would differ in its end.
  head(d, cx) {
    if (!d?.state || d.readonly || d.heading || Date.now() - d.headAt < HEAD_EVERY) return;
    d.heading = true; d.headAt = Date.now();
    const path = d.path, here = () => this.docs.includes(d) && d.path === path;
    const git = (...args) => exec("git", args, { cwd: path.slice(0, path.lastIndexOf("/")) || "/", on: d.on, timeout: 10000 });
    cx.spawn(async cx => {
      try {
        const at = await git("rev-parse", "--verify", "--quiet", `HEAD:./${d.name}`);
        const oid = at.code === 0 ? at.stdout.trim() : null;
        if (!here() || oid === d.oid) return;
        let text = null;
        if (oid) {
          const blob = await git("cat-file", "blob", oid);
          if (!here() || blob.code !== 0) return;
          if (!blob.stdout.includes("\0") && blob.stdout.length <= MOST) text = blob.stdout;
        }
        d.oid = oid; d.head = text;
        if (this.mark(d)) cx.notify();
      } catch { /* no git, or the machine is away: the next look tries again */ }
      finally { d.heading = false; }
    });
  }

  // Works the marks out again. True when they are no longer the ones drawn.
  mark(d) {
    const began = Date.now();
    d.stale = false;
    d.diff = d.head === null ? NO_MARKS : diff.compare(d.head, d.text);
    d.cost = Date.now() - began;
    const now = JSON.stringify(d.diff), differs = now !== d.drawn;
    d.drawn = now;
    return differs;
  }

  // Soon, and once for a burst of typing: the longer the last time took, the later.
  remark(d, cx) {
    d.stale = true;
    if (d.marking || d.head === null) return;
    d.marking = true;
    cx.timer.after(Math.max(MARK_AFTER, d.cost * 10), cx => {
      d.marking = false;
      if (d.stale && this.docs.includes(d) && this.mark(d)) cx.notify();
    });
  }

  // To the next change (`by` 1) or the one before (-1), from the cursor and going round, or
  // to `mark`. Its lines are selected, which is what shows them: the keyboard goes to the text.
  //
  // The editor scrolls only as far as the first line selected needs, which coming from above
  // is the pane's last row: the change itself would stay out of sight. And of two moves made
  // at once it follows the last only. So the cursor goes there in three moves, a frame or
  // two apart: under the change, above it, then the change. Whichever side it comes from,
  // the change's first lines end up in sight, with a few of the lines around them.
  change(by, mark, cx, d = this.doc()) {
    if (!d?.state || d.preview) return;
    if (d.stale) this.mark(d);
    const m = mark ?? diff.next(d.diff.marks, edit.position(d.text, d.state.selected_range().start).line - 1, by);
    if (!m) return;
    const text = d.text, lines = d.diff.lines;
    const at = line => { const o = diff.range(text, { line: Math.max(0, Math.min(lines - 1, line)), count: 0 }).start; return { start: o, end: o }; };
    this.travel(d, [at(m.line + m.count + AROUND), at(m.line - AROUND), diff.range(text, m)], cx);
  }

  // The cursor goes through `moves` (selections of the text as it is now), a frame or two
  // apart, and the keyboard goes to the text: see change().
  travel(d, moves, cx) {
    const text = d.text;
    const turn = this.turn = (this.turn ?? 0) + 1;
    const move = (i, cx) => {
      // Not when another jump began meanwhile, or the text is no longer what was measured.
      if (turn !== this.turn || !this.docs.includes(d) || !this.shown(d) || d.text !== text) return;
      d.state.set_selected_range(moves[i]);
      if (i + 1 < moves.length) cx.timer.after(MOVE_AFTER, cx => move(i + 1, cx));
    };
    move(0, cx);
    d.state.focus();
  }

  // Shows what a search found: `select` is { line (from 1), start, end (in that line) }. Its
  // text is selected, which is what shows it, and brought into sight as a change is. The line
  // is counted in the editor's text: with unsaved typing above it, it is the wrong one.
  //
  // A file in preview goes back to its text: the rendered page can light the match, but can't
  // be scrolled to it, and the match may be anywhere in the file.
  reveal(d, select, cx) {
    const line = Math.floor(Number(select?.line)) - 1;
    if (!d?.state || !(line >= 0)) return;
    d.goal = { select, at: d.goal?.select === select ? d.goal.at : Date.now() };
    const text = d.text, whole = diff.range(text, { line, count: 1 });
    const within = n => Math.max(whole.start, Math.min(whole.end, whole.start + (Number(n) || 0)));
    const range = { start: within(select.start), end: within(select.end) };
    if (d.preview) { this.unpreview(d, range, cx); cx.notify(); return; }
    this.bring(d, range, cx);
  }

  // `range` of the text is selected and brought into sight, a few lines around it, and the
  // keyboard goes to the text: as a change is gone to (change()).
  bring(d, range, cx) {
    const text = d.text, end = text.length;
    const sel = { start: Math.min(range.start, end), end: Math.min(range.end, end) };
    const line = edit.position(text, sel.start).line - 1;
    const at = n => { const o = diff.range(text, { line: Math.max(0, n), count: 0 }).start; return { start: o, end: o }; };
    this.travel(d, [at(line + AROUND), at(line - AROUND), sel], cx);
  }

  save(d, cx) {
    this.finishCsv(d, cx);
    if (!d?.state || d.readonly || d.saving || !d.dirty) return;
    const text = d.state.value();
    d.saving = true;
    cx.spawn(async cx => {
      try {
        if (d.on) await remote.write(d.path, d.on, text, d.base); else await writeTextFile(d.path, text, d.base);
        d.base = text;
        d.dirty = d.state.value() !== text;
        d.notice = null; d.disk = null;
        this.measure(d, cx);
        this.store();
      } catch (e) {
        // Refused: the file is not what was read. See what it is now, and ask.
        const disk = await readTextFile(d.path, { on: d.on }).catch(() => undefined);
        if (disk === null) { d.base = null; d.notice = "gone"; }
        else if (typeof disk === "string" && disk !== d.base) { d.notice = "changed"; d.disk = disk; }
        else notify({ title: `Couldn't save “${d.name}”`, body: String(e?.message ?? e), level: "error" });
      } finally {
        d.saving = false;
        if (!d.dirty && this.closing?.files.includes(d)) this.advanceClose();
        cx.notify();
      }
    });
  }

  // Clean tabs close together. Ask about each remaining file before closing it. The files
  // are of one side.
  closeFiles(files, preferred) {
    if (!files.length) return;
    const side = files[0].side, active = this.doc(side);
    this.closing = { side, files, back: files.includes(active) ? preferred : active };
    this.advanceClose();
  }

  advanceClose(discard = null) {
    const closing = this.closing;
    const gone = new Set(closing.files.filter(d => !d.saving && (!d.dirty || d === discard)));
    const was = this.fronts();
    this.drop(gone, closing.back);
    closing.files = closing.files.filter(d => !gone.has(d));
    if (closing.files.length) closing.side.active = closing.files[0].id;
    else this.closing = null;
    this.resettle(was);
    this.store();
    if (gone.size && !this.docs.length && !this.closing) this.leave();
  }

  // What each side shows, to tell afterwards which of them shows another file (resettle()).
  fronts() {
    return new Map(this.sides.map(side => [side, this.doc(side)]));
  }

  // Takes the files in `gone` out of their strips, each with its page beside. A side whose
  // shown file went shows `back`, else the tab after it, else the one before.
  drop(gone, back = null) {
    for (const d of [...gone]) { const page = this.pageBeside(d); if (page) gone.add(page); }
    for (const side of this.sides) {
      const active = this.doc(side);
      if (!active || !gone.has(active)) continue;
      const mine = this.of(side), at = mine.indexOf(active);
      const next = (back?.side === side && !gone.has(back) ? back : null)
        ?? mine.slice(at + 1).find(d => !gone.has(d)) ?? mine.slice(0, at).reverse().find(d => !gone.has(d));
      side.active = next?.id ?? null;
    }
    this.docs = this.docs.filter(d => !gone.has(d));
    this.labels = null;
    if (this.closing && gone.has(this.closing.back)) this.closing.back = null;
    for (const d of gone) this.releaseDoc(d);
  }

  // A side left with no tab goes, and the other is the whole pane again.
  settle() {
    if (this.sides.length < 2) return;
    const empty = this.sides.find(side => !this.docs.some(d => d.side === side));
    if (!empty) return;
    this.sides = this.sides.filter(side => side !== empty);
    this.split = null;
    if (this.cur === empty) this.cur = this.sides[0];
    if (this.closing?.side === empty) this.closing = null;
    empty.query?.release();
    empty.to?.release();
    empty.scroll?.release();
  }

  // After tabs went or changed sides: an empty side goes, and a side that shows another file
  // than in `was` (fronts()) finds again and looks at it. The keyboard follows when any did.
  resettle(was) {
    this.settle();
    let moved = this.sides.length !== was.size;
    for (const side of this.sides) {
      const now = this.doc(side);
      if (now === was.get(side)) continue;
      moved = true;
      this.found(side);
      if (now) now.needsLook = true;
    }
    if (moved) this.focus();
  }

  // A second side: to the right of the first or below it (`dir`), or before it (`first`).
  // Whoever makes it puts a tab on it at once: a side with none goes (settle()).
  addSide(dir, first = false) {
    const side = this.newSide();
    if (first) this.sides.unshift(side); else this.sides.push(side);
    this.split = { dir: dir === "down" ? "down" : "right", ratio: 0.5 };
    return side;
  }

  // The tab `d` goes to the other side, which is made for it when there is none (`dir`, `first`:
  // addSide()), and is shown there, with the keyboard. A file is on one side at a time, so the
  // last tab of the only side stays where it is. Its page beside comes over to the side it left.
  // `gap`: the place in the other side's strip, as it was drawn (moveTab()); else after its tabs.
  send(d, dir, cx, first = false, gap = null) {
    // A page beside stays beside its text: it has no other side to go to.
    if (d.of) return;
    const from = d.side;
    if (!this.other(from) && this.of(from).length < 2) {
      return void notify({ title: "Open another file first", body: "A file gets a side to itself next to another one.", level: "info" });
    }
    this.finishCsv(this.doc(from), cx);
    if (this.mediaDrag?.doc === d) this.mediaDrag = null;
    const to = this.other(from) ?? this.addSide(dir, first);
    this.finishCsv(this.doc(to), cx);
    if (this.closing?.files.includes(d) || this.closing?.back === d) this.closing = null;
    const was = this.fronts(), mine = this.of(from), at = mine.indexOf(d);
    const drawn = gap === null ? null : this.of(to);
    if (from.active === d.id) from.active = (mine[at + 1] ?? mine[at - 1])?.id ?? null;
    d.side = to;
    d.temporary = false;
    this.docs.splice(this.docs.indexOf(d), 1);
    this.docs.push(d);
    if (d.pinned) this.place(d);
    to.active = d.id;
    // Its page beside was on that side: the two change places.
    const page = this.pageBeside(d);
    if (page) {
      page.side = from;
      this.docs.splice(this.docs.indexOf(page), 1);
      this.docs.push(page);
      from.active = page.id;
    }
    // At the place it was dropped: the gap counts the tabs as drawn, the page among them, which
    // has left.
    if (drawn) {
      const rest = drawn.filter(o => o.side === to);
      const slot = edit.tabSlot(rest, d, gap - drawn.slice(0, gap).filter(o => o.side !== to).length);
      if (slot) this.docs = edit.moveTab(this.docs, d, rest, slot.at);
    }
    this.cur = to;
    this.resettle(was);
    this.focus();
    this.store();
  }

  // `d` goes where its strip keeps it: a pinned tab after the other pinned ones of its side,
  // one not pinned before the others.
  place(d) {
    this.docs.splice(this.docs.indexOf(d), 1);
    const at = this.docs.findIndex(o => o.side === d.side && !o.pinned);
    this.docs.splice(at < 0 ? this.docs.length : at, 0, d);
  }

  // The two sides side by side, or one above the other.
  rotate() {
    if (!this.split) return;
    this.split.dir = this.split.dir === "right" ? "down" : "right";
    this.store();
  }

  // The tab of the other side that shows `d`'s rendered page while its text is edited here: it
  // has no file of its own (`of`), and goes with `d`. Markdown only.
  pageDoc(d, side) {
    return {
      id: pageOf(d.id), side, n: ++this.serial, of: d, path: d.path, on: d.on, name: d.name, kind: null, markdown: false,
      state: null, base: null, text: "", prev: "", dirty: false, readonly: null, preview: false, error: null,
      info: null, stats: null, media: null, mediaError: null, wrap: true, pinned: false, temporary: false,
      notice: null, disk: null, saving: false, looking: false, head: null, oid: null, diff: NO_MARKS, scroll: ScrollHandle.new(),
    };
  }

  // Shows `d`'s rendered page on the other side, made for it when there is none, or closes
  // that page when it is open. The keyboard stays in the text.
  previewAside(d, cx) {
    if (d?.of) d = d.of;
    if (!d) return;
    const was = this.fronts(), page = this.pageBeside(d);
    if (page) this.drop(new Set([page]));
    else if (!d.markdown || !d.state) return;
    else {
      const to = this.other(d.side) ?? this.addSide("right");
      this.finishCsv(this.doc(to), cx);
      d.temporary = false;
      this.docs.push(this.pageDoc(d, to));
      this.labels = null;
      to.active = pageOf(d.id);
      this.refreshMarkdown(d, cx);
    }
    this.resettle(was);
    this.store();
  }

  // The last file tab closed: the pane goes with it, as an editor group does in VS Code. Not
  // when it is its Herdr tab's only pane, since closing that pane would close the tab.
  leave() {
    const here = panes().filter(p => p.tab === this.tab);
    const me = here.find(p => p.mod === MOD);
    if (me && here.length > 1) run("pane.close", { pane: me.pane });
  }

  releaseDoc(d) {
    if (this.mediaDrag?.doc === d) this.mediaDrag = null;
    const source = d.of ?? d;
    if (!d.of || !source.preview) this.clearMarkdown(source);
    d.state?.release();
    d.csvScroll?.release();
    d.csvXScroll?.release();
    d.scroll?.release();
    previews.discard(d.media?.dir);
  }

  cancelClose() {
    this.closing = null;
    this.focus();
  }

  // The tabs an action closes: `d`, or those of its side.
  closeTargets(action, d) {
    if (!d) return [];
    if (action === "close") return d.pinned ? [] : [d];
    const mine = this.of(d.side);
    if (action === "close-all") return mine.filter(o => !o.pinned);
    if (action === "close-others") return mine.filter(o => !o.pinned && o !== d);
    if (action === "close-right") return mine.slice(mine.indexOf(d) + 1).filter(o => !o.pinned);
    return [];
  }

  tabAction(action, d, cx) {
    if (!d) return;
    // What it asks, it asks on the tab's side: the keyboard goes there.
    this.enter(d.side);
    if (action === "split-right" || action === "split-down") return this.send(d, action === "split-down" ? "down" : "right", cx);
    if (action === "preview-aside") return this.previewAside(d, cx);
    if (action === "history") return this.history(d.of ?? d, cx);
    if (action === "toggle-pin") {
      if (d.of) return;
      d.temporary = false;
      d.pinned = !d.pinned;
      this.place(d);
      if (d.pinned && this.closing?.files.includes(d)) {
        this.closing.files = this.closing.files.filter(o => o !== d);
        this.advanceClose();
        return;
      }
      this.store();
      return;
    }
    const files = this.closeTargets(action, d);
    if (action === "close" && !files.length) {
      notify({ title: "Unpin the tab before closing it", level: "info" });
      return;
    }
    this.finishCsv(this.doc(d.side), cx);
    this.closeFiles(files, action === "close-others" || action === "close-right" ? d : null);
  }

  // Back from the preview to the text, at `range` when there is one: selected and in sight. The
  // editor is not drawn yet, so that waits a moment (it also has to be drawn to scroll).
  unpreview(d, range, cx) {
    if (!d?.preview) return;
    if (!this.pageBeside(d)) this.clearMarkdown(d);
    this.finishCsv(d, cx);
    d.preview = false; d.place = null;
    this.store();
    this.enter(d.side);
    this.focus();
    if (range) cx.timer.after(REFOCUS_SOON, cx => { if (this.docs.includes(d) && this.shown(d) && !d.preview && d.state) this.bring(d, range, cx); });
  }

  // HERDR ko: 이 탭에서 찾기가 보는 것입니다. 글(text) · 표(table) · 쪽 그림(pages) · 글만 보이는 문서(plain).
  // 불러오는 중이면 loading, 찾을 글이 없으면(그림 · HTML 과 SVG 의 미리보기) null 입니다.
  findIn(d) {
    if (!d || d.of) return null;
    if (csvGrid(d)) return "table";
    if (previews.binary(d.kind)) {
      if (d.kind === "image" || d.mediaError) return null;
      return !d.media ? "loading" : d.media.pages ? "pages" : d.media.plain != null ? "plain" : null;
    }
    if (!d.state) return d.error ? null : "loading"; // 글을 아직 읽는 중입니다
    return !d.preview || d.markdown ? "text" : null;
  }

  // Where finding goes on from: the text's selection, or in the preview the place there (the
  // reader's last selection, or the match the find bar is at). The preview doesn't move the
  // text's selection: going back to the text goes to that place (command("preview")).
  cursor(d) {
    return d.preview && d.place ? d.place : d.state.selected_range();
  }

  // The current match `m` becomes where the reader is.
  at(d, m) {
    if (d.preview) { d.place = { start: m.start, end: m.end }; d.side.find.go = (d.side.find.go ?? 0) + 1; }
    else d.state.set_selected_range(m);
  }

  // Finds the query again in the file `side` shows. `reveal`: go to the first match from the cursor on.
  search(reveal, side = this.cur, cx = null) {
    const f = side.find, d = this.doc(side), kind = this.findIn(d);
    f.of = this.findKey(d);
    f.scan = null;
    if (f.wait !== d) f.wait = null;
    if (kind && kind !== "text") return this.searchPreview(reveal, side, d, kind, cx);
    const r = d?.state ? edit.find(d.text, side.query.value(), f) : { matches: [] };
    f.matches = r.matches; f.error = r.error ?? null;
    const sel = d?.state ? this.cursor(d) : { start: 0, end: 0 };
    f.at = f.matches.findIndex(m => same(m, sel));
    if (reveal && f.matches.length && d) {
      const from = f.at >= 0 ? f.at : f.matches.findIndex(m => m.start >= sel.start);
      f.at = from < 0 ? 0 : from;
      this.at(d, f.matches[f.at]);
    }
    this.indexPreviewMatches(d);
  }

  // HERDR ko: 찾은 것이 어느 화면의 것인지입니다. 다른 파일을 보이거나 미리보기를 켜고 끄거나 다 불러오면 바뀌어, 그릴 때 다시 찾습니다.
  findKey(d) { return d ? `${d.n}|${this.findIn(d)}|${d.media?.key ?? ""}` : null; }

  // HERDR ko: 표 · 쪽 그림 · 글만 보이는 문서에서 찾습니다. 바로 끝나지 않으면 나머지는 그린 뒤에 이어서 찾습니다(keepFinding).
  searchPreview(reveal, side, d, kind, cx) {
    const f = side.find, query = side.query.value(), o = { cs: f.cs, regex: f.regex };
    Object.assign(f, { matches: [], at: -1, error: query ? edit.matcher(query, o).error ?? null : null, highlights: null });
    // 불러오는 동안 찾는 말을 쳤으면 적어 두었다가(wait), 다 불러온 뒤에 첫 자리로 갑니다(keepFinding).
    if (!query || f.error) f.wait = null;
    else if (kind === "loading" && reveal) f.wait = d;
    if (!query || f.error || kind === "loading") return;
    f.scan = finding.scan(kind === "table" ? add => finding.findCells(this.findTables(d), query, o, add)
      : kind === "pages" ? add => finding.findPages(this.pageWords(d).pages, () => this.pageWords(d).done, query, o, add)
      : add => finding.findParts(this.plainParts(d), query, o, add));
    f.scan.reveal = reveal;
    this.scanOn(side, d, Date.now() + FIND_SLICE, cx);
  }

  // 이어서 찾고, 처음 갈 곳이 정해지면 그리로 갑니다. 갈 곳은 지금 자리에서 뒤로 첫 번째, 없으면 맨 처음입니다.
  scanOn(side, d, until, cx) {
    const f = side.find, s = f.scan;
    s.run(until);
    f.matches = s.matches;
    if (f.at >= 0) return;
    const from = this.origin(d), at = finding.firstFrom(s.matches, from);
    if (s.reveal) {
      if (at < s.matches.length || (s.done && s.matches.length)) this.arrive(side, d, at < s.matches.length ? at : 0, cx);
    } else if (d.spot && s.matches[at] && !finding.order(s.matches[at], from) && s.matches[at].end === d.spot.end) f.at = at;
  }

  // 다음 찾기가 시작하는 자리입니다: 마지막으로 간 찾은 자리, 없으면 고른 칸이나 지금 보이는 맨 위 행 · 쪽입니다.
  origin(d) {
    const kind = this.findIn(d), spot = d.spot;
    if (kind === "table") {
      const sheet = d.sheet ?? 0, sel = d.csvSel?.key === (d.sheet ?? null) ? d.csvSel : null;
      if (spot?.sheet === sheet) return spot;
      return { sheet, row: sel ? Math.min(sel.r0, sel.r1) : this.csvRowAt(d, d.csvScroll.offset().y) ?? 0, col: sel ? Math.min(sel.c0, sel.c1) : 0, start: 0 };
    }
    if (kind === "pages") return spot?.page === d.media.page || d.pageGo ? spot : { page: d.media.page, start: 0 };
    return spot ?? { part: 0, start: 0 };
  }

  // 찾은 것 가운데 at 번째로 가서 보이게 합니다. 표는 그 칸을 고르고, 다른 시트 · 다른 열 묶음이면 그리로 옮깁니다.
  arrive(side, d, at, cx) {
    const f = side.find, m = f.matches[at], kind = this.findIn(d);
    f.at = at;
    d.spot = m;
    if (kind === "table") {
      if (cx) this.finishCsv(d, cx);
      if (d.kind === "sheet" && d.sheet !== m.sheet) this.selectSheet(d, m.sheet);
      const page = Math.floor(m.col / previews.CSV_COLS);
      if (d.csvColumnPage !== page) { d.csvColumnPage = page; this.loadCsv(d); }
      d.csvSel = { key: d.sheet ?? null, r0: m.row, c0: m.col, r1: m.row, c1: m.col };
      d.csvCopied = false;
      d.csvGo = m;
    } else if (kind === "pages") d.pageGo = m;
    else d.scroll.scroll_to_item(m.part);
  }

  // 찾을 표들입니다(엑셀은 시트마다). CSV 글로 받은 표는 행의 자리를 먼저 세고, 행은 볼 차례에 읽습니다.
  findTables(d) {
    const table = source => {
      const { sheet } = source;
      if (sheet && sheet.csv == null) return { count: () => sheet.rows.length, texts: row => sheet.rows[row] };
      let grid;
      return { *prepare() { grid = previews.grid(source); yield; }, count: () => grid.rowCount, texts: row => grid.all(row) };
    };
    return d.kind === "sheet" ? d.media.sheets.map(sheet => table({ sheet })) : [table({ text: d.text, index: d.csv?.index })];
  }

  // 쪽마다의 글과 자리입니다. 파일마다 한 번, 처음 찾을 때 읽습니다(readWords 가 채움).
  pageWords(d) {
    const key = `${d.media.key}|${d.media.source}`;
    if (d.words?.key !== key) d.words = { key, pages: [], done: false, error: false, reading: false };
    return d.words;
  }

  readWords(d, cx) {
    const words = this.pageWords(d), media = d.media;
    if (words.reading || words.done) return;
    words.reading = true;
    cx.spawn(async cx => {
      await step(cx);
      try { await pageWords(media, pages => { words.pages.push(...pages); return this.docs.includes(d) && d.words === words; }); }
      catch { words.error = true; }
      words.done = true;
      cx.notify();
    });
  }

  plainParts(d) { return d.media.parts ??= finding.parts(d.media.plain); }

  // 그릴 때마다 봅니다: 보이는 것이 바뀌었으면 다시 찾고, 남은 찾기를 이어서 하고, 찾은 자리로 옮깁니다.
  keepFinding(side, cx) {
    const f = side.find, d = this.doc(side);
    if (!d || d.of) return;
    if (f.open && f.of !== this.findKey(d)) this.search(false, side);
    if (f.open && f.wait === d && this.findIn(d) !== "loading") {
      f.wait = null;
      cx.spawn(async cx => {
        await step(cx); // 그리는 동안에는 옮길 수 없습니다
        if (!f.open || this.doc(side) !== d) return;
        this.search(true, side, cx);
        cx.notify();
      });
    }
    if (f.open && this.findIn(d) === "pages" && f.scan) this.readWords(d, cx);
    const s = f.open ? f.scan : null;
    if (s && !s.done && !s.going) {
      s.going = true;
      cx.spawn(async cx => {
        await step(cx);
        while (f.open && f.scan === s && !s.done && this.doc(side) === d) {
          const before = s.matches.length, was = f.at;
          this.scanOn(side, d, Date.now() + FIND_SLICE, cx);
          if (s.done || f.at !== was || s.matches.length !== before) cx.notify();
          await cx.sleep(s.waiting ? 50 : 1);
        }
        s.going = false;
      });
    }
    this.lightText(d, cx);
    if (d.pageGo) this.showPageMatch(d, cx);
    if (d.csvGo && d.csvGo !== d.csvGoing) this.showCellMatch(d, cx);
  }

  // 글 편집기에서 찾은 글자를 모두 칠합니다(지금 서 있는 것은 진하게). 찾기를 닫으면 지웁니다.
  // 아주 많으면 지금 자리 앞뒤 LIT_TEXT 개씩만 칠합니다.
  lightText(d, cx) {
    const f = d.side.find, on = f.open && Boolean(d.state) && !d.preview && f.matches.length > 0;
    if (!d.state || (on ? d.lit?.matches === f.matches && d.lit.at === f.at : !d.lit)) return;
    const t = theme(), lit = d.lit = on ? { matches: f.matches, at: f.at } : null;
    const from = Math.max(0, f.at - LIT_TEXT), color = tint(t.ansi3, "3D"), now = tint(t.ansi3, "8C");
    const list = !on ? [] : f.matches.slice(from, Math.max(0, f.at) + LIT_TEXT).map((m, i) => ({ start: m.start, end: m.end, color: from + i === f.at ? now : color }));
    cx.spawn(async cx => {
      await step(cx); // 그리는 동안에는 칠할 수 없습니다
      if (d.lit === lit && this.docs.includes(d)) d.state.set_highlights(list);
    });
  }

  // 찾은 글이 있는 쪽으로 가서, 그 줄이 보이지 않으면 화면 가운데에 둡니다.
  showPageMatch(d, cx) {
    const m = d.pageGo;
    if (!d.media?.pages || d.previewJob) return;
    if (d.media.page !== m.page) {
      if (d.pageGone === m) { d.pageGo = null; return; } // 불러오지 못한 쪽
      d.pageGone = m;
      d.page = m.page;
      return void this.refreshPreview(d, cx);
    }
    d.pageGo = null;
    const [box] = finding.boxes(this.pageWords(d).pages[m.page - 1], m), at = mediaLayout(d);
    if (!box) return;
    const top = at.top + box.y0 * at.height, bottom = at.top + box.y1 * at.height;
    const left = at.left + box.x0 * at.width, right = at.left + box.x1 * at.width;
    let { panX, panY } = at;
    if (top < 8 || bottom > at.vh - 8) panY += at.vh / 2 - (top + bottom) / 2;
    if (left < 8 || right > at.vw - 8) panX += at.vw / 2 - (left + right) / 2;
    panY = d.media.cache ? mediaZoom.clampPanY(at, panY) : mediaZoom.clamp(panY, -at.maxPanY, at.maxPanY);
    d.pendingScroll = null;
    d.thumbY = null;
    if (d.media.cache) d.flowY = panY;
    if (at.mode === "custom") d.mediaView = { mode: "custom", scale: at.scale, panX: mediaZoom.clamp(panX, -at.maxPanX, at.maxPanX), panY };
  }

  // 찾은 칸이 보이게 스크롤합니다. 원본 모양의 행 높이는 보인 뒤에 재서 바뀌므로(sheetHeights), 자리가 잡힐 때까지 다시 맞춥니다.
  showCellMatch(d, cx) {
    const m = d.csvGoing = d.csvGo;
    cx.spawn(async cx => {
      await step(cx);
      for (let turn = 0, still = 0; turn < 60 && still < 4 && d.csvGo === m && this.docs.includes(d) && csvGrid(d); turn++) {
        still = this.cellInView(d, m) ? still + 1 : 0;
        if (!still) cx.notify();
        await cx.sleep(16);
      }
      if (d.csvGo === m) d.csvGo = null;
      if (d.csvGoing === m) d.csvGoing = null;
    });
  }

  // 찾은 글이 있는 줄이 화면 안이면 true 이고, 아니면 가운데로 스크롤합니다.
  cellInView(d, m) {
    const { width, height } = d.csvXScroll.viewport_size(), view = d.csvScroll.viewport_size().height, look = d.csvLook, sizes = d.csvSizes;
    if (!view || !width || !look || sizes == null || look.table !== d.csv) return false;
    const size = row => typeof sizes === "number" ? sizes : sizes[row];
    let top = 0;
    for (let row = 0; row < m.row; row++) top += size(row);
    // 화면보다 높은 행은 칸 안에서 찾은 줄을, 아니면 행 전체를 봅니다.
    const row = size(m.row), line = row > view * 0.6 ? this.matchLine(d, m, look, row) : { top: 0, high: row };
    const from = top + line.top, to = from + line.high, y = d.csvScroll.offset().y;
    const col = m.col - d.csv.columnPage * previews.CSV_COLS, left = look.gut + look.widths.slice(0, col).reduce((sum, one) => sum + one, 0), right = left + (look.widths[col] ?? 0);
    const x = d.csvXScroll.offset().x, all = look.gut + look.widths.reduce((sum, one) => sum + one, 0);
    let seen = true;
    if (from < y - 1 || to > y + view + 1) {
      const went = this.csvScrollTo(d, (from + to - view) / 2);
      if (Math.abs(went - y) > 1) seen = false;
    }
    if (left < x || (right > x + width && left - x > width * 0.4)) {
      const want = Math.max(0, Math.min(all - width, right - left > width * 0.8 ? left - 24 : (left + right - width) / 2));
      if (Math.abs(want - x) > 1) { d.csvXScroll.set_offset({ x: want }); seen = false; }
    }
    return seen;
  }

  // 칸 안에서 찾은 글이 놓인 줄입니다(행 위에서의 자리와 높이). 줄바꿈 서식이 있는 칸은 그 앞의 글을 열 폭에서 접은 줄 수로 셉니다.
  matchLine(d, m, { widths, z, original, font, lineH, rowH }, row) {
    const value = d.csv.row(m.row)?.cells[m.col - d.csv.columnPage * previews.CSV_COLS], text = String(value?.display ?? "");
    const plain = part => part.split(/\r\n|\r|\n/).length, before = text.slice(0, m.start + 1);
    if (!original) return { top: Math.max(0, (row - plain(text) * lineH) / 2) + (plain(before) - 1) * lineH, high: lineH };
    const style = value?.style, scale = cellScale(style), each = Math.max(8, Math.round(lineH * scale)), pad = Math.round(4 * z), zoom = settings().zoom || 1;
    let at = plain(before), all = plain(text);
    if (style?.wrap) {
      const col = m.col - d.csv.columnPage * previews.CSV_COLS, room = widths.slice(col, col + (value.merge?.span || 1)).reduce((sum, one) => sum + one, 0) - 17;
      const ask = part => [part.replace(/\r\n?/g, "\n"), (room - 0.5) * zoom, Math.round(CSV_TEXT * z * scale) * zoom, cellFont(style.font) ?? font ?? "", value.flow?.bold ?? Boolean(value.bold)];
      [at, all] = herdrHost.textRows?.([ask(before), ask(text)]) ?? [at, all];
    }
    const top = style?.valign === "top" ? pad : style?.valign === "center" ? (row - all * each) / 2 : row - pad - all * each;
    return { top: Math.max(0, top + (at - 1) * each), high: each };
  }

  indexPreviewMatches(d) {
    if (!d || !this.shown(d)) return;
    const f = d.side.find;
    f.highlights = null;
    if (!f.open || !f.matches.length || (!d.preview && !this.pageBeside(d))) return;
    const preview = d.markdownPreview?.source === d.text ? d.markdownPreview : null;
    const length = (preview?.links?.text ?? d.text).length;
    const blocks = preview?.blocks ?? [{ type: "text", start: 0, end: length }];
    f.highlights = edit.previewHighlights(blocks, f.matches, f.at, LIT_MOST, preview?.links);
  }

  // Another file is shown on `side`: its find bar's matches are of it.
  found(side = this.cur) {
    if (side.find.open) this.search(false, side);
  }

  // To the next match (`by` 1) or the one before (-1), from the cursor, going round. In the
  // preview the match is lit, and the page scrolls to it (markdownText()).
  step(by, side = this.cur, cx = null) {
    const f = side.find, d = this.doc(side), n = f.matches.length, kind = this.findIn(d);
    // HERDR ko: 표 · 쪽 그림 · 글만 보이는 문서입니다. 칸을 새로 골랐거나 다른 쪽을 보고 있으면 거기서부터 갑니다.
    if (!n && kind && kind !== "text") {
      // 아직 찾지 못했으면 찾는 대로 그리로 갑니다.
      if (kind === "loading") { if (side.query.value()) f.wait = d; }
      else if (f.scan) f.scan.reveal = true;
      return;
    }
    if (n && kind && kind !== "text") {
      const from = this.origin(d), next = finding.firstFrom(f.matches, from), on = f.matches[next] && !finding.order(f.matches[next], from) && d.spot === from;
      return this.arrive(side, d, (by > 0 ? next + (on ? 1 : 0) : next - 1 + n) % n, cx);
    }
    if (!d?.state || !n) return;
    const sel = this.cursor(d);
    let at = f.matches.findIndex(m => same(m, sel));
    if (at >= 0) at = (at + by + n) % n;
    else if (by > 0) { at = f.matches.findIndex(m => m.start >= sel.start); if (at < 0) at = 0; }
    else { at = n - 1; while (at > 0 && f.matches[at].end > sel.start) at--; if (f.matches[at].end > sel.start) at = n - 1; }
    f.at = at;
    this.at(d, f.matches[at]);
    this.indexPreviewMatches(d);
  }

  // The keyboard goes to the text, with the current match selected: there it shows. From the
  // preview too, which can't be scrolled to it.
  goTo(cx, side = this.cur) {
    const f = side.find, d = this.doc(side), kind = this.findIn(d);
    // HERDR ko: 글 편집기가 아닌 미리보기에서는 미리보기로 키보드를 옮기고 찾은 자리를 다시 보입니다.
    if (kind && kind !== "text") {
      if (f.at >= 0) this.arrive(side, d, f.at, cx);
      this.enter(side);
      return this.handle.focus();
    }
    if (!d?.state) return;
    const m = f.at >= 0 ? f.matches[f.at] : null;
    if (d.preview) return this.unpreview(d, m, cx);
    if (m) d.state.set_selected_range(m);
    d.state.focus();
  }

  // Replaces the match selected and goes to the next; with none selected, only goes to one.
  replaceOne(side = this.cur) {
    const f = side.find, d = this.editable(side);
    if (!d || !f.matches.length) return;
    const sel = d.state.selected_range(), m = f.matches.find(m => same(m, sel));
    if (!m) return this.step(1, side);
    const insert = edit.replacement(d.text.slice(m.start, m.end), side.query.value(), f, side.to.value());
    const at = m.start + insert.length;
    this.apply(d, { range: m, insert, select: { start: at, end: at } });
    this.search(false, side);
    this.step(1, side);
  }

  replaceAll(side = this.cur) {
    const d = this.editable(side);
    if (!d) return;
    const r = edit.replaceAll(d.text, side.query.value(), side.find, side.to.value());
    if (!r.count) return;
    const at = Math.min(d.state.selected_range().start, r.text.length);
    this.apply(d, { range: { start: 0, end: d.text.length }, insert: r.text, select: { start: at, end: at } });
    this.search(false, side);
    notify({ title: `Replaced ${r.count} ${r.count === 1 ? "match" : "matches"}`, body: `in ${d.name}` });
  }

  openFind(replacing, side = this.cur) {
    const f = side.find, d = this.doc(side);
    f.open = true;
    f.openedAt = Date.now();
    if (!d?.state || d.preview) f.replacing = false; else if (replacing) f.replacing = true;
    // What is selected, on one line, is what is looked for: in the preview, what its selection says.
    const sel = d?.state && !d.preview ? d.state.selected_range() : null;
    const picked = d?.preview ? d.picked ?? "" : sel && sel.end > sel.start ? d.text.slice(sel.start, sel.end) : "";
    if (picked && !picked.includes("\n")) side.query.set_value(picked);
    side.query.set_selected_range({ start: 0, end: side.query.value().length });
    side.query.focus();
    this.search(false, side);
  }

  // HERDR ko: 찾기 칸에 키보드가 있거나, 방금 열어 곧 갑니다. 그동안은 파일을 다 읽어도 본문이 키보드를 가져가지 않습니다.
  // 초점이 갔다는 알림(focused)은 화면을 다시 그린 뒤에 오므로, 그것만 보면 그사이 친 글이 파일에 들어갑니다.
  finding(side) {
    return Boolean(side.find.focused) || side.find.open && Date.now() - (side.find.openedAt ?? 0) < FIND_FOCUS_IN;
  }

  // HERDR ko: 파일을 한 번 눌러 열자마자 찾기를 열면, 파일 패널이 키보드를 되가져가 친 글이 찾기 칸에 들어가지 않습니다. 그동안 다시 잡습니다.
  // 그사이 다른 파일을 열거나(want) 찾기를 닫으면 멈춥니다.
  holdFind(side, cx) {
    const until = (this.openedAt ?? 0) + HOLD_FIND, want = this.want;
    if (Date.now() >= until) return;
    cx.spawn(async cx => {
      while (Date.now() < until) {
        await cx.sleep(15);
        if (!side.find.open || this.want !== want) return;
        if (!side.find.focused) side.query.focus();
      }
    });
  }

  closeFind(side = this.cur) {
    side.find.open = false;
    side.find.replacing = false;
    side.find.scan = side.find.highlights = null;
    this.enter(side);
    this.focus();
  }

  revealInFiles(d) {
    if (!d || focused()?.tab !== this.tab) return;
    const find = (node) => {
      if (["file-explorer", "files"].includes(node?.content?.mod)) return [node]; // HERDR ko: 기본 파일 패널(files)도 이 요청을 받습니다.
      for (const child of node?.children ?? []) {
        const path = find(child);
        if (path) return [node, ...path];
      }
    };
    const path = find(layout());
    if (!path) return notify({ title: "This layout has no File Explorer panel" });
    setShared("file-explorer.reveal", { tab: this.tab, path: d.path, on: d.on, at: Date.now() });
    for (let i = 0; i < path.length; i++) {
      const node = path[i];
      if (node.type === "stack") run("layout.select", { stack: node.id, child: path[i + 1].id });
      if (node.hidden) run("layout.show", { id: node.id });
    }
  }

  // HERDR ko: 찾기 단축키입니다. 앱이 누른 그 자리에서 부릅니다(src/window.rs 의 terminal.search). nextCommand 로 받으면 그사이 친 글자가 본문에 들어갑니다.
  onFind(cx) {
    this.command("find", cx);
    cx.notify();
  }

  // A key command (keys.json), or a button here. `late`: HERDR ko: 파일을 열기 전에 누른 찾기를, 연 다음에 잇습니다.
  command(name, cx, late = false) {
    const side = this.cur, d = this.doc(), f = side.find;
    if (name === "focus") return this.focus();
    if (name === "split-right" || name === "split-down") return d ? this.tabAction(name, d, cx) : undefined;
    if (name === "preview-aside") return this.previewAside(d, cx);
    if (name === "rotate") return this.rotate();
    if (name === "other-side") {
      if (this.other()) { this.cur = this.other(); this.focus(); this.store(); }
      return;
    }
    if (name === "reveal") return this.revealInFiles(d);
    if (name === "save") return this.save(d, cx);
    if (name === "find" || name === "replace") {
      // HERDR ko: 열라고 한 파일을 아직 열지 않았으면 찾기 칸만 먼저 엽니다. 친 글자는 그 칸에 모이고, 파일을 연 다음에 그 파일에서 찾습니다.
      const o = shared(OPEN);
      if (o?.tab === this.tab && typeof o.path === "string" && Date.now() - o.at < FRESH) {
        this.findNext = name;
        if (d) { this.openFind(false); f.asked = side.query.value(); }
        return;
      }
      // HERDR ko: 표 · 쪽 그림 · 글만 보이는 문서는 미리보기에서 찾습니다. 바꾸기와, 그림으로 그리는 HTML · SVG 는 글로 바꿔서 합니다.
      // 옆에 띄운 미리보기(d.of)에서는 그 글의 찾기를 엽니다.
      if (d?.of) { this.enter(d.of.side); this.cur.active = d.of.id; return this.openFind(false); }
      if (d?.state && d.preview && !d.markdown && (name === "replace" || !csvGrid(d))) this.unpreview(d, null, cx);
      // 아직 읽는 중인 HTML · SVG 는 그릴 미리보기가 없으므로, 다 읽으면 글로 보이게만 바꿉니다.
      else if (d && !d.state && d.preview && !d.markdown && d.kind !== "csv") d.preview = false;
      if (!this.findIn(d)) { if (late && f.open) this.closeFind(side); return; }
      // 이어서 여는 찾기는 그사이 친 글자를 남깁니다. openFind 는 칸의 글을 모두 골라 다음 글자가 덮습니다.
      if (late && f.open && name === "find") { f.openedAt = Date.now(); this.search(side.query.value() !== f.asked, side, cx); if (!f.focused) side.query.focus(); }
      else this.openFind(name === "replace");
      this.holdFind(side, cx);
      return;
    }
    if (name === "open-browser" && d?.kind === "html") {
      const { path, on } = d;
      return cx.spawn(async cx => {
        try {
          const url = await previews.openBrowser(path, on);
          if (url) cx.open_url(url);
        }
        catch (e) { notify({ title: "Couldn't open the HTML file", body: String(e.message ?? e), level: "error" }); }
      });
    }
    if (name === "open-link" && d?.state && !d.preview) {
      const url = edit.urlAt(d.text, d.state.selected_range());
      if (url) openWeb(url, cx);
      else notify({ title: "No web link at the cursor", level: "info" });
      return;
    }
    if (name === "refresh-preview" && d) return this.refreshPreview(d, cx, true);
    if (["zoom-in", "zoom-out", "zoom-fit", "zoom-actual"].includes(name)) {
      if (csvGrid(d)) return this.csvZoom(d, name === "zoom-in" ? 1 : name === "zoom-out" ? -1 : 0, cx);
      return this.zoomCommand(d, name);
    }
    if (name === "page-next" || name === "page-prev") return this.previewPage(d, name === "page-next" ? 1 : -1, cx);
    if (name === "find-next") return this.step(1, side, cx);
    if (name === "find-prev") return this.step(-1, side, cx);
    if (name === "escape") {
      if (this.mediaDrag) {
        const { doc, panX, panY } = this.mediaDrag;
        this.mediaDrag = null;
        if (zoomable(doc)) this.panMedia(doc, mediaLayout(doc), panX, panY);
      } else if (this.drag?.moving) this.drag = null;
      else if (d?.csvEdit) this.finishCsv(d, cx, true);
      else if (this.closing) this.cancelClose();
      else if (f.open) this.closeFind();
      return;
    }
    if (name === "toggle-pin" || name === "history" || Object.hasOwn(TAB_ACTIONS, name)) return this.tabAction(name, d, cx);
    if (name === "next-change") return this.change(1, null, cx);
    if (name === "prev-change") return this.change(-1, null, cx);
    if (name === "search-project") {
      // What is selected, on one line, is what is looked for: as in the find bar.
      const sel = d?.state && !d.preview ? d.state.selected_range() : null;
      const picked = sel && sel.end > sel.start ? d.text.slice(sel.start, sel.end) : "";
      setShared(ASK, { ...(picked && !picked.includes("\n") ? { query: picked } : {}), at: Date.now() });
      return void run(`${SEARCH}.toggle`);
    }
    if (name === "preview") {
      if (!d?.kind || !d.state) return;
      // Back to the text where the reader was in the page: what they selected last there.
      if (d.preview) return this.unpreview(d, d.place, cx);
      d.preview = true; d.place = null; d.picked = "";
      f.replacing = false;
      if (!d.markdown && d.kind !== "csv") f.open = false; // HERDR ko: CSV 는 표에서 이어서 찾습니다
      this.refreshPreview(d, cx, d.kind === "html");
      this.store();
      return this.focus();
    }
    if (name === "wrap") {
      if (!d?.state) return;
      d.wrap = !d.wrap;
      d.state.set_soft_wrap(d.wrap);
      this.store();
      return this.focus();
    }
    // The rest changes the text: not while a find field has the keyboard.
    const e = this.editable();
    if (!e || f.focused) return;
    const text = e.text, sel = e.state.selected_range();
    const r = name === "bold" ? edit.wrap(text, sel, "**") : name === "italic" ? edit.wrap(text, sel, "_")
      : name === "code" ? edit.wrap(text, sel, "`") : name === "strike" ? edit.wrap(text, sel, "~~")
      : name === "link" ? edit.link(text, sel)
      : name === "bullets" ? edit.list(text, sel, "bullet") : name === "numbers" ? edit.list(text, sel, "number") : name === "tasks" ? edit.list(text, sel, "task")
      : name === "comment" ? edit.comment(text, sel, edit.commentOf(e.name))
      : name === "line-up" ? edit.move(text, sel, -1) : name === "line-down" ? edit.move(text, sel, 1)
      : name === "duplicate" ? edit.duplicate(text, sel)
      : name === "next-same" ? edit.nextSame(text, sel) : null;
    this.apply(e, r);
  }

  // What the Files panel left in shared state, for this tab's editor.
  requests(cx) {
    if (shared(TAB_ACTION)?.editor === this.editor) {
      cx.spawn(async cx => {
        await step(cx);
        const action = shared(TAB_ACTION);
        if (action?.editor !== this.editor) return;
        setShared(TAB_ACTION, null);
        this.tabAction(action.name, this.docs.find(d => d.n === action.tab), cx);
        cx.notify();
      });
    }
    const o = shared(OPEN);
    if (o && o.tab === this.tab && o.at !== this.seen.open && typeof o.path === "string") {
      this.seen.open = o.at;
      // Begun in the draw: it waits one step, or what it starts (a timer, a draw) is refused.
      cx.spawn(async cx => {
        await step(cx);
        if (shared(OPEN)?.at === o.at) setShared(OPEN, null);
        if (Date.now() - o.at < FRESH) this.load({ path: o.path, on: o.on ?? null, select: o.select ?? null, temporary: o.temporary === true, aside: o.aside === true, keep: o.keep === true }, cx);
        // HERDR ko: 이 파일을 열기 전에 누른 찾기입니다(command).
        const find = this.findNext;
        this.findNext = null;
        if (find) this.command(find, cx, true);
        cx.notify();
      });
    }
    const m = shared(MOVED);
    if (m && m.at > this.seen.moved && typeof m.from === "string" && typeof m.to === "string") {
      this.seen.moved = m.at;
      let any = false;
      // Several moved at once (Files' selection) come as `moves`, each `{ from, to }` on `on`. A
      // file is moved once: the next move of the batch doesn't look at its new name.
      const moves = Array.isArray(m.moves) ? m.moves.filter(o => typeof o?.from === "string" && typeof o?.to === "string") : [m];
      const went = new Set();
      for (const { from, to } of moves) for (const d of this.docs) {
        if (d.of || went.has(d) || (d.on ?? null) !== (m.on ?? null) || !(d.path === from || d.path.startsWith(from + "/"))) continue;
        went.add(d);
        const was = d.id;
        this.labels = null;
        d.path = to + d.path.slice(from.length); d.name = base(d.path); d.id = idOf(d.path, d.on);
        const kind = previews.format(d.path);
        if (previews.binary(kind) === previews.binary(d.kind)) {
          if (d.csvEdit && kind !== d.kind) {
            const editing = d.csvEdit;
            cx.spawn(async cx => {
              await step(cx);
              if (this.docs.includes(d) && d.csvEdit === editing) this.finishCsv(d, cx);
              cx.notify();
            });
          }
          if (d.markdownPreview && kind !== "markdown") this.clearMarkdown(d, cx);
          d.kind = kind; d.markdown = kind === "markdown";
          if (!kind) d.preview = false;
        }
        d.needsLook = true;
        if (d.side.active === was) d.side.active = d.id;
        if (d.notice === "gone") d.notice = null;
        // Under its new name git may have another file, or none.
        d.head = d.oid = null; d.headAt = 0; this.mark(d);
        // Its page beside is named after it.
        const page = this.pageBeside(d);
        if (page) {
          if (page.side.active === page.id) page.side.active = pageOf(d.id);
          page.id = pageOf(d.id); page.path = d.path; page.name = d.name;
        }
        any = true;
      }
      if (any) cx.spawn(async () => this.store());
    }
  }

  // Leaves the file shown in shared state, where the Files panel reads it. Only when it is
  // another one than the last told: setting shared state draws every mod again, this one too.
  tell(cx) {
    const now = this.doc()?.id ?? "";
    if (!this.tab || now === this.told) return;
    this.told = now;
    cx.spawn(async cx => { const d = this.doc(); this.told = d?.id ?? ""; this.say(d); await step(cx); this.name(d); });
  }

  // The pane is named after the file it shows (its header says so), and TITLE with none: a mod
  // pane's own title is its folder's name. A name someone gave it is left alone: one that is
  // none of TITLE, the last this copy gave and an open file's. Herdr keeps the name with the tab,
  // so after a restart it is one of those.
  name(d) {
    const me = panes().find(p => p.mod === MOD && p.tab === this.tab);
    if (!me) return;
    const want = d?.name ?? TITLE, has = me.name ?? "";
    const ours = !has || has === TITLE || has === this.named || this.docs.some(o => o.name === has);
    if (!ours) return;
    this.named = want;
    if (has !== want) run("pane.rename", { pane: me.pane, name: want });
  }

  say(d) {
    const all = { ...shared(SHOWN) };
    if (this.left) { delete all[this.left]; this.left = null; }
    if (d) all[this.tab] = { path: d.path, on: d.on }; else delete all[this.tab];
    setShared(SHOWN, all);
  }

  // Shows the open file `o`: a tab of the strip clicked, or a mouse's back or forward button.
  // `focus`: false leaves the keyboard where it is (a file asked for with `keep`).
  show(o, cx, focus = true) {
    const side = o.side;
    if (this.doc(side) !== o) this.finishCsv(this.doc(side), cx);
    side.active = o.id;
    this.enter(side);
    this.found(side);
    if (focus) this.focus();
    this.look(o, cx); this.head(o, cx); this.store();
  }

  // The tab of `side` before (`by` -1) or after (1) the one shown, not going round.
  cycle(by, cx, side = this.cur) {
    const mine = this.of(side), at = mine.findIndex(d => d.id === side.active), o = mine[at + by];
    if (at >= 0 && o) this.show(o, cx);
  }

  // The commits that changed the file, in the tab's diff pane (`git-diff`), which is split in
  // under this one when the tab has none. The file is named as git has it: by its checkout's
  // top folder and its path under that, read on the file's own machine.
  history(d, cx) {
    if (!d?.path || !this.tab) return;
    const path = d.path, tab = this.tab;
    cx.spawn(async cx => {
      let top = null, prefix = "";
      try {
        const r = await exec("git", ["rev-parse", "--show-toplevel", "--show-prefix"], { cwd: path.slice(0, path.lastIndexOf("/")) || "/", on: d.on, timeout: 10000 });
        const lines = r.code === 0 ? r.stdout.split(/\r?\n/) : [];
        if (lines[0]) { top = lines[0]; prefix = lines[1] ?? ""; }
      } catch { /* no git, or the machine is away */ }
      if (!top) return void notify({ title: "This file is not in a Git repository", body: d.name, level: "info" });
      const here = panes().filter(p => p.tab === tab), there = here.find(p => p.mod === DIFF), me = here.find(p => p.mod === MOD) ?? here[0];
      if (!there && !me) return;
      setShared(DIFF_OPEN, { tab, root: top, on: d.on ?? null, source: { kind: "history", path: prefix + d.name }, at: Date.now() });
      if (there) run("pane.focus", { pane: there.pane });
      else run("pane.split", { pane: me.pane, direction: "down", mod: DIFF, props: { tab } });
      cx.notify();
    });
  }

  // The popup asks Files for its displayed folder. Never borrow another
  // menu's answer or guess a terminal when Files is absent or out of date.
  copyText(relative) {
    const file = this.menu.file;
    if (!file || focused()?.tab !== file.tab || (shared(MOVED)?.at ?? null) !== file.moved) return null;
    if (!relative) return file.path;
    const folder = shared("file-explorer.folder");
    if (!folder?.root || folder.request !== this.request || folder.tab !== file.tab || folder.on !== file.on) return null;
    const windows = nativeWindows(file.on);
    const root = normalizedPath(folder.root, windows), path = normalizedPath(file.path, windows);
    if (!root || !path) return null;
    const prefix = root.endsWith("/") ? root : root + "/";
    return path.startsWith(prefix) ? path.slice(prefix.length) : null;
  }

  copyPath(relative, cx) {
    const text = this.copyText(relative);
    if (!text) return;
    cx.write_to_clipboard(text);
    notify({ title: `Copied the ${relative ? "relative path" : "path"} of “${this.menu.file.name}”`, body: text });
  }

  // The tab's menu: what closes, the pin, and the other side. With one side a tab can make a
  // second one (not the only tab: send()); with two it goes across.
  openTabMenu(d) {
    const items = Object.entries(TAB_ACTIONS).map(([name, label]) => [name, label, this.closeTargets(name, d).length > 0]);
    items.splice(1, 0, ["toggle-pin", d.pinned ? "Unpin" : "Pin", !d.of]);
    if (this.split) items.push(["split-right", "Move to Other Side", !d.of]);
    else {
      const can = this.of(d.side).length > 1;
      items.push(["split-right", "Split Right", can], ["split-down", "Split Down", can]);
    }
    const src = d.of ?? d;
    if (this.pageBeside(src)) items.push(["preview-aside", "Close Preview to the Side", true]);
    else if (src.markdown && src.state) items.push(["preview-aside", "Preview to the Side", true]);
    const file = { tab: this.tab, path: src.path, name: src.name, on: src.on, moved: shared(MOVED)?.at ?? null };
    items.push(["copy-path", "Copy Path", true], ["copy-relative-path", "Copy Relative Path", false]);
    if (this.diffThere && src.path) items.push(["history", "Open History", true]);
    openOverlay({ mod: MOD, kind: "popup", width: 208, height: items.length * 28 + 14,
      props: { tabMenu: { editor: this.editor, tab: d.n, items, file } } });
  }

  renderTabMenu() {
    const t = theme();
    const { editor, tab } = this.menu;
    const items = this.menu.items;
    const available = name => {
      if (name === "copy-path" || name === "copy-relative-path") return !!this.copyText(name === "copy-relative-path");
      return items.some(item => item[0] === name && item[2]);
    };
    const choose = (name, cx) => {
      if (!available(name)) return;
      if (name === "copy-path" || name === "copy-relative-path") this.copyPath(name === "copy-relative-path", cx);
      else setShared(TAB_ACTION, { editor, tab, name });
      closeOverlay(props().overlay);
    };
    return v_flex().id("fe-tab-menu").w_full().p(5).bg(t.popover).text_size(12.5).track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "enter") choose(items[this.menuAt][0], cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else if (e.key === "up" || e.key === "down") {
          const by = e.key === "up" ? -1 : 1;
          do { this.menuAt = (this.menuAt + by + items.length) % items.length; }
          while (!available(items[this.menuAt][0]));
          cx.notify();
        } else return;
        cx.stop_propagation();
      })
      .children(items.map(([name, label], i) => h_flex().id(`fe-menu-${name}`).h(28).px(9).items_center().rounded(5)
        .text_color(available(name) ? t.foreground : t.dim)
        .when(i === this.menuAt, el => el.bg(t.selected))
        .when(available(name), el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => choose(name, cx)))
        .child(label)));
  }

  button(t, id, label, tip, action, o = {}) {
    return h_flex().id(id).h(24).min_w(24).px(7).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
      .text_size(12).text_color(o.on ? t.foreground : t.muted)
      .when(Boolean(o.on), el => el.bg(t.selected))
      .when(Boolean(o.bold), el => el.font_semibold())
      .when(Boolean(o.italic), el => el.italic())
      .when(Boolean(o.off), el => el.opacity(0.4))
      .hover(s => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip)
      .on_click((_e, cx) => { if (!o.off) action(cx); cx.notify(); })
      .child(label);
  }

  // A side's row of tabs, with its buttons (acts()) beside them: `acts` is empty when they
  // have a row of their own. With two sides, the tab shown on the side the keyboard is not on
  // is drawn fainter.
  strip(t, side, acts) {
    const labels = this.labels ??= edit.tabLabels(this.docs.filter(o => !o.of));
    const k = side.k, here = side === this.cur;
    return h_flex().id(`fe-strip-${k}`).h(STRIP).flex_none().pl(STRIP_PAD).pr(8).gap(2).items_center().border_b(1).border_color(t.border).bg(t.background)
      // On the click, not the press: the press gives the keyboard to the pane itself.
      .on_click(() => { this.enter(side); this.focus(); })
      // Where its tabs are, for a tab dropped between them (overStrip()): the row's scroll and
      // each tab's width.
      .child(h_flex().id(`fe-tabs-${k}`).flex_1().min_w(0).h_full().gap(TAB_SPACE).items_center().overflow_x_scroll()
        .track_scroll(side.scroll)
        .children(this.of(side).map(o => {
          const on = o.id === side.active;
          const dirty = o.dirty || o.csvEdit?.changed;
          // A page beside is named after its text.
          const src = o.of ?? o, label = labels.get(src.id) ?? src.name, where = o.on ? `${o.on}: ${o.path}` : o.path;
          return h_flex().id(`fe-tab-${o.n}`).h(TAB_HEIGHT).flex_none().max_w(220).pl(9).pr(4).gap(6).items_center().rounded(7).cursor_pointer()
            .text_size(12.5).text_color(on && here ? t.foreground : t.muted)
            .when(on, el => el.bg(here ? t.selected : t.hover))
            .when(!on, el => el.hover(s => s.bg(t.hover)))
            .when(Boolean(this.drag?.moving && this.drag.doc === o), el => el.opacity(0.45))
            .on_size_change(size => { o.tabWidth = size.width / (settings().zoom || 1); })
            .tooltip(o.of ? `The rendered page of ${where}` : `${o.pinned ? "Pinned · " : ""}${where}`)
            // A press that then moves is a drag (pointer()): the tab goes to another place in
            // its strip, or to the other side.
            .on_mouse_down("left", e => {
              this.mediaDrag = null;
              this.drag = { doc: o, x: e.position.x, y: e.position.y, moving: false, zone: null, at: null };
            })
            .on_click((e, cx) => { if (e.click_count === 2) o.temporary = false; this.show(o, cx); cx.notify(); })
            .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.openTabMenu(o); })
            .when(o.pinned, el => el.child(svg("mods/workspace-chrome/pin.svg").size(12).flex_none().text_color(t.accent)))
            .when(Boolean(o.of), el => el.child(div().flex_none().text_color(t.dim).child("Preview")))
            // Herdr bundles Geist Mono's italic face. Its default UI font only has an upright face.
            .child(div().min_w(0).truncate().when(o.temporary, el => el.font_family("Geist Mono").italic()).child(label))
            .when(!o.pinned || dirty, el => el.child(h_flex().id(`fe-shut-${o.n}`).size(18).flex_none().items_center().justify_center().rounded(5)
              .text_size(dirty ? 9 : 13).text_color(dirty ? t.foreground : t.dim)
              .when(o.pinned, mark => mark.tooltip("Unsaved"))
              .when(!o.pinned, button => button.hover(s => s.bg(t.raised).text_color(t.foreground))
                .tooltip(hint(dirty ? "Unsaved · close" : "Close", "close"))
                .on_click((_e, cx) => { cx.stop_propagation(); this.tabAction("close", o, cx); cx.notify(); }))
              .child(dirty ? "●" : "×")));
        })))
      .children(acts);
  }

  // The buttons of the file `side` shows: beside its tabs, or under them when the side is narrow.
  acts(t, side, d) {
    const k = side.k, out = [];
    // A button's command is for its own side, which the keyboard may not be on yet.
    const does = name => cx => { this.enter(side); this.command(name, cx); };
    if (d?.state) {
      if (!d.preview) out.push(this.button(t, `fe-wrap-${k}`, "Wrap", hint(d.wrap ? "Long lines wrap: scroll them sideways instead" : "Long lines scroll sideways: wrap them instead", "wrap"), does("wrap"), { on: d.wrap }));
      if (d.kind) out.push(this.button(t, `fe-preview-${k}`, d.preview ? "Edit" : "Preview", hint(d.preview ? "Back to the text" : "Show it rendered", "preview"), does("preview"), { on: d.preview }));
      if (d.diff.marks.length > 0 && !d.preview) out.push(this.button(t, `fe-changes-${k}`, `±${d.diff.marks.length}`,
        hint(`${d.diff.marks.length === 1 ? "1 change" : `${d.diff.marks.length} changes`} since the last commit: go to the next`, "next-change"), does("next-change")));
      out.push(this.button(t, `fe-find-${k}`, "Find", hint("Find in this file", "find"), does("find"), { on: side.find.open }));
      if (!d.readonly) {
        const dirty = d.dirty || d.csvEdit?.changed;
        out.push(this.button(t, `fe-save-${k}`, d.saving ? "Saving…" : "Save", hint(dirty ? "Save" : "Nothing to save", "save"), does("save"), { off: !dirty }));
      }
    }
    if (["document", "sheet", "pdf"].includes(d?.kind)) {
      out.push(this.button(t, `fe-external-${k}`, d.on ? "Open local copy" : "Open externally",
        d.on ? "Open a temporary copy. Changes will not be sent back" : "Open in the default application", cx => {
          const { path, on } = d;
          cx.spawn(async () => {
            try { await previews.openExternal(path, on); }
            catch { notify({ title: "Could not open this file externally", level: "info" }); }
          });
        }));
    }
    if (d?.kind === "html") out.push(this.button(t, `fe-browser-${k}`, "Open in Browser",
      "Open trusted pages only. Scripts can read and share project web files, including JSON.", does("open-browser")));
    if (d?.kind === "image" && d.media && !d.mediaError) out.push(this.button(t, `fe-reload-image-${k}`, "Reload",
      "Reload this image", cx => this.refreshPreview(d, cx, true), { off: Boolean(d.previewJob) }));
    return out;
  }

  // Markdown's own row: what the shortcuts do, as buttons.
  tools(t, side) {
    const b = (name, label, tip, o) => this.button(t, `fe-md-${name}-${side.k}`, label, hint(tip, name), cx => { this.enter(side); this.command(name, cx); this.focus(); }, o);
    return h_flex().id(`fe-tools-${side.k}`).h(32).flex_none().px(6).gap(1).items_center().border_b(1).border_color(t.border).overflow_hidden()
      .child(b("bold", "B", "Bold", { bold: true }))
      .child(b("italic", "I", "Italic", { italic: true }))
      .child(b("strike", "S", "Strikethrough"))
      .child(b("code", "</>", "Code"))
      .child(b("link", "Link", "Link"))
      .child(div().w(1).h(14).mx(5).flex_none().bg(t.border))
      .child(b("bullets", "• List", "Bulleted list"))
      .child(b("numbers", "1. List", "Numbered list"))
      .child(b("tasks", "☐ Tasks", "Task list: again ticks them"));
  }

  finder(t, side, d) {
    const f = side.find, k = side.k, n = f.matches.length, has = Boolean(side.query.value());
    // HERDR ko: 표 · 쪽 그림 · 글만 보이는 문서에서 찾는 중이면 찾은 수 뒤에 + 를 붙입니다. 그때는 찾은 글과 행 · 열이나 쪽을 보입니다.
    const kind = this.findIn(d), text = kind === "text", busy = kind === "loading" || Boolean(f.scan && !f.scan.done), some = `${n}${busy ? "+" : ""}`;
    const unread = kind === "pages" && d.words?.error && !d.words.pages.length;
    const count = f.error ? "Not a pattern" : !has ? "" : unread ? "Can't read" : !n ? (busy ? "Searching…" : "No results") : f.at >= 0 ? `${f.at + 1} of ${some}` : `${some} found`;
    const field = (state, name) => Input.new(state).h(26).flex_1().min_w(60).px(8).rounded(6).border_1()
      .border_color(name === "query" && (f.error || (has && !n && !busy)) ? t.blocked : f.focused === name ? t.accent : t.input).bg(t.background).text_size(12.5).text_color(t.foreground);
    const can = Boolean(d.state) && !d.readonly && !d.preview;
    // Where the match is: the bar says the line, and shows the match in it.
    const m = f.at >= 0 ? f.matches[f.at] : null;
    const at = m && text ? edit.position(d.text, m.start) : null;
    const lineEnd = at ? (d.text.indexOf("\n", m.end) < 0 ? d.text.length : d.text.indexOf("\n", m.end)) : 0;
    const part = m && !text ? finding.around(this.matchText(d, m), m) : m ? {
      before: d.text.slice(Math.max(m.start - at.column + 1, m.start - 32), m.start).trimStart(),
      hit: d.text.slice(m.start, Math.min(m.end, m.start + 80)).split("\n")[0],
      after: d.text.slice(m.end, Math.max(m.end, Math.min(lineEnd, m.end + 80))),
    } : null;
    return v_flex().id(`fe-find-bar-${k}`).flex_none().px(8).py(6).gap(6).border_b(1).border_color(t.border).bg(t.surface)
      .child(h_flex().gap(4).items_center()
        .child(this.button(t, `fe-find-more-${k}`, f.replacing ? "▾" : "▸", hint("Replace", "replace"), () => { f.replacing = !f.replacing; }, { off: !can }))
        .child(field(side.query, "query"))
        .child(div().w(74).flex_none().text_right().text_size(11.5).text_color(f.error || (has && !n && !busy) ? t.blocked : t.dim).child(count))
        .child(this.button(t, `fe-find-cs-${k}`, "Aa", "Match case", cx => { f.cs = !f.cs; this.search(true, side, cx); }, { on: f.cs }))
        .child(this.button(t, `fe-find-re-${k}`, ".*", "Regular expression", cx => { f.regex = !f.regex; this.search(true, side, cx); }, { on: f.regex }))
        .child(this.button(t, `fe-find-prev-${k}`, "↑", hint("Previous match", "find-prev"), cx => this.step(-1, side, cx), { off: !n }))
        .child(this.button(t, `fe-find-next-${k}`, "↓", hint("Next match", "find-next"), cx => this.step(1, side, cx), { off: !n }))
        .child(this.button(t, `fe-find-shut-${k}`, "×", hint("Close", "escape"), () => this.closeFind(side))))
      .when(Boolean(part), el => el.child(h_flex().id(`fe-find-line-${k}`).ml(26).pl(4).pr(4).h(22).gap(10).items_center().rounded(5).cursor_pointer().text_size(11.5)
        .hover(s => s.bg(t.hover))
        .tooltip(`${!text ? "Go back to this match, with the keyboard in the preview" : d.preview ? "Go to this line in the text, with the keyboard there" : "Go to this line, with the keyboard in the text"} (${keyLabel("secondary-enter")})`)
        .on_click((_e, cx) => { this.goTo(cx, side); cx.notify(); })
        .when(!text && m.sheet != null && d.media?.sheets?.length > 1, el => el.child(div().flex_none().max_w(160).truncate().text_color(t.accent).child("\u2060" + d.media.sheets[m.sheet].name)))
        .child(div().flex_none().text_color(t.accent).child(text ? `Go to line ${at.line}` : m.page != null ? `Page ${m.page}` : m.row != null ? `Row ${m.row + 1}, column ${m.col + 1}` : "Match"))
        .child(h_flex().flex_1().min_w(0).overflow_hidden().whitespace_nowrap().text_color(t.muted)
          // 앞의 \u2060 은 파일 글이라 번역하지 않는다는 표시입니다.
          .child(div().flex_none().child("\u2060" + part.before))
          .child(div().flex_none().px(1).rounded(3).bg(t.selection).text_color(t.foreground).child("\u2060" + part.hit))
          .child(div().flex_1().min_w(0).truncate().child("\u2060" + part.after)))))
      .when(f.replacing && can, el => el.child(h_flex().gap(4).items_center().pl(28)
        .child(field(side.to, "to"))
        .child(this.button(t, `fe-find-one-${k}`, "Replace", `Replace this match, and go to the next (${keyLabel("enter")})`, () => this.replaceOne(side), { off: !n }))
        .child(this.button(t, `fe-find-all-${k}`, "Replace all", "Replace every match", () => this.replaceAll(side), { off: !n }))));
  }

  // HERDR ko: 찾은 것이 든 글 전체입니다(칸 · 쪽 · 덩어리).
  matchText(d, m) {
    if (m.page != null) return this.pageWords(d).pages[m.page - 1]?.text ?? "";
    if (m.part != null) return this.plainParts(d)[m.part] ?? "";
    if (d.kind === "sheet" && this.sheetRows(d)) return String(d.media.sheets[m.sheet]?.rows?.[m.row]?.[m.col] ?? "");
    return String(d.csv?.row(m.row)?.cells[m.col - d.csv.columnPage * previews.CSV_COLS]?.display ?? "");
  }

  // The strip beside the text: the file from top to bottom, with a mark where its lines differ
  // from the last commit. It is a map and not a margin: Herdr's editor gives a mod nothing to
  // draw beside a line, and doesn't say how far it is scrolled. So the strip is as tall as the
  // file's lines would be, and no taller than the pane: a short file's marks are level with
  // their lines (until a long line wraps above them), a long file's show where to scroll to.
  // A click goes to the lines.
  ruler(t, d) {
    const lines = Math.max(1, d.diff.lines), color = { added: t.ansi2, changed: t.ansi4, deleted: t.ansi1 };
    return div().w(RULER).flex_none().border_l(1).border_color(t.border)
      .child(div().id(`fe-ruler-${d.n}`).relative().w_full().h(lines * rowHeight(settings().zoom || 1, textSize())).max_h("100%").overflow_hidden()
        .children(d.diff.marks.map((m, i) => {
          // What reaches the last line hangs from the bottom, so its least height stays inside.
          const last = m.line + Math.max(1, m.count) >= lines;
          return div().id(`fe-mark-${d.n}-${i}`).absolute().left(0).w_full().min_h(MARK).cursor_pointer()
            .when(last, el => el.bottom(0))
            .when(!last, el => el.top(`${(m.line / lines) * 100}%`))
            .h(`${(m.count / lines) * 100}%`)
            .tooltip(diff.say(m))
            .on_click((_e, cx) => { this.change(0, m, cx, d); cx.notify(); })
            .child(div().ml(2).w(4).h_full().min_h(MARK).rounded(1).bg(color[m.kind]));
        })));
  }

  // The rendered Markdown. HTML in it is shown as text, but `<br>` breaks the line. What the reader selects is kept (`place`,
  // in the text), for going back to the text there. While the find bar has a query its matches
  // are lit, the one it is at in the theme's yellow: no more than LIT_MOST of them, and found
  // by search(), never here.
  //
  // `tab`: the tab that shows the page. Another one than `d` is its page beside, on the other
  // side: what is selected there is not a place in a preview to go back from, and the matches
  // lit are those of the find bar over the text, while the text is what its side shows.
  page(t, d, tab = d) {
    const preview = d.markdownPreview?.source === d.text ? d.markdownPreview : null;
    const links = preview?.links;
    const source = links?.text ?? d.text;
    const blocks = preview?.blocks;
    if (!blocks) return this.markdownText(t, d, tab, links, { text: source, start: 0, end: source.length });
    return v_flex().id(`fe-md-page-${tab.n}`).w_full().min_w(0).gap(8)
      .on_size_change((size, cx) => {
        const width = Math.floor(size.width / (settings().zoom || 1));
        if (width > 0 && width !== tab.markdownWidth) { tab.markdownWidth = width; cx.notify(); }
      })
      .children(blocks.map(block => {
        if (block.type === "text") return this.markdownText(t, d, tab, links, block).scrollable(false);
        const media = mediaFor(d, block.path);
        const label = block.alt || block.path;
        const figure = div().id(`fe-md-figure-${tab.n}-${block.start}`).min_w(0).flex_none();
        if (!media) return figure.text_color(t.muted).child(label);
        if (media.error) return figure.child(h_flex().gap(8).items_center()
          .child(div().text_color(t.muted).child(label + " — " + media.error))
          .when(media.retryable, el => el.child(this.button(t, `fe-md-retry-${tab.n}-${block.start}`, "Retry",
            "Reload this image", cx => retryMedia(d, block.path, cx)))));
        const natural = Math.min(media.width, media.displayWidth);
        const width = Math.min(tab.markdownWidth || 600, natural);
        const height = width * media.displayHeight / media.displayWidth;
        return figure.child(image(media.asset).w(width).h(height)).tooltip(label);
      }));
  }

  markdownText(t, d, tab, links, block) {
    const { text, start, end, prefixLength = 0 } = block;
    const original = pos => {
      const offset = Math.max(start, Math.min(end, start + pos - prefixLength));
      return links?.source(offset) ?? offset;
    };
    let view = TextView.markdown(`fe-md-${tab.n}-${start}`, text).raw_html(false).selectable(true);
    if (tab === d) view = view.on_selection_change(s => {
      if (!this.docs.includes(d) || !d.preview) return;
      d.place = s?.range ? { start: original(s.range.start), end: original(s.range.end) } : null;
      d.picked = s?.text ?? "";
    });
    const f = d.side.find;
    if (f.open && this.shown(d)) for (const mark of f.highlights?.get(start) ?? []) {
      const color = mark.active ? tint(t.ansi3, "66") : t.selection;
      // HERDR ko: 찾기로 옮겨 갈 때마다(go) 그 자리로 한 번 스크롤합니다.
      if (mark.active && f.go) view = view.reveal_range(prefixLength + mark.start - start, prefixLength + mark.end - start, String(f.go)).track_scroll(tab.scroll);
      view = view.highlight_range(prefixLength + mark.start - start, prefixLength + mark.end - start, color);
    }
    return view;
  }

  pageButtons(t, d, label, before, after) {
    return [this.button(t, `fe-prev-page-${d.n}`, "‹", "Previous page", cx => this.previewPage(d, -1, cx), { off: !before }),
      div().px(4).flex_none().whitespace_nowrap().child(label),
      this.button(t, `fe-next-page-${d.n}`, "›", "Next page", cx => this.previewPage(d, 1, cx), { off: !after })];
  }

  csvTable(t, d, empty, cx) {
    if (d.readonly) return empty(d.readonly);
    const result = d.csv;
    const sheet = d.kind === "sheet";
    if (!result?.rowCount) return empty(sheet ? "This sheet is empty" : "This CSV file is empty");
    const firstCol = result.columnPage * previews.CSV_COLS;
    const cols = Math.min(result.columns - firstCol, previews.CSV_COLS);
    const id = `fe-csv-${d.n}-${d.sheet ?? "csv"}-${result.columnPage}`, count = result.rowCount;
    // HERDR ko: 표 확대(d.csvZoom)는 칸 폭 · 줄 높이 · 글자 크기를 같이 곱합니다. 저장하는 열 폭(csvWidths)은 100% 기준입니다.
    const z = d.csvZoom ?? 1, rowH = Math.round(CSV_ROW * z), editH = Math.round(CSV_EDIT_ROW * z);
    // 행 번호 칸은 가장 긴 번호가 들어가는 폭입니다(글자는 확대에 맞춰 반올림한 크기라, 줄이면 칸보다 덜 줄어듭니다).
    const gut = Math.max(Math.round(CSV_GUTTER * z), Math.ceil(String(count).length * Math.round(CSV_TEXT * z) * 0.64) + 18);
    // HERDR ko: 엑셀 표는 원본 서식(흰 바탕 · 칸 배경 · 글자색 · 정렬 · 줄바꿈 · 열 폭)으로 그리고, 아래 줄 단추로 테마 색으로 바꿉니다.
    const original = sheet && Boolean(result.styled) && !d.csvThemeLook;
    const bases = Array.from({ length: cols }, (_, i) => {
      const width = d.csvWidths?.[firstCol + i];
      if (Number.isFinite(width)) return csvWidth(width);
      return original && result.colWidths?.[i] ? csvWidth(result.colWidths[i]) : Math.min(CSV_AUTO_MAX, csvFit(result.fit?.[i]));
    });
    const widths = bases.map(width => Math.round(width * z));
    // HERDR ko: 보이는 열의 폭을 손으로 바꾼 적이 없으면, 창이 표보다 넓을 때 남는 폭을 열마다 지금 폭에 비례해 나눠 창 폭에 맞춥니다(오른쪽에 빈 곳이 남지 않게).
    // 창이 좁으면 그대로 두고 가로로 스크롤합니다. 끌기 · 두 번 누르기를 시작하면 그때 보이던 폭을 저장하고(bake) 그 폭에서 이어 바꿉니다.
    // 창 폭은 표 칸의 on_size_change 가 d.csvViewW 에 둡니다(세로 막대 자리 12px 은 뺌).
    const manual = widths.some((_, i) => Number.isFinite(d.csvWidths?.[firstCol + i]));
    const room = (d.csvViewW ?? 0) - gut - 12, used = widths.reduce((sum, width) => sum + width, 0);
    const filled = !manual && used > 0 && room > used;
    if (filled) {
      let left = room;
      for (let i = 0; i < widths.length; i++) { widths[i] = i === widths.length - 1 ? left : Math.floor(widths[i] * room / used); left -= widths[i]; }
    }
    const bake = () => { if (filled) widths.forEach((width, i) => { (d.csvWidths ??= {})[firstCol + i] = csvWidth(Math.round(width / z)); }); };
    const editing = d.csvEdit;
    // HERDR ko: 고른 칸(d.csvSel)은 시트 전체 기준 행 · 열입니다. 행 번호 · 열 번호 · # 을 누르면 행 · 열 · 전체를 고릅니다.
    const sel = !editing && d.csvSel?.key === (d.sheet ?? null) ? d.csvSel : null;
    const [selR0, selR1] = sel ? [Math.min(sel.r0, sel.r1), Math.max(sel.r0, sel.r1)] : [-1, -2];
    const [selC0, selC1] = sel ? [Math.min(sel.c0, sel.c1), Math.max(sel.c0, sel.c1)] : [-1, -2];
    const span = this.csvSpan(d);
    const rowOn = r => r >= selR0 && r <= selR1, colOn = c => c >= selC0 && c <= selC1;
    const headOn = original ? mixHex(SHEET_HEAD, t.accent, 0.3) : t.selection;
    // 가상 목록의 행 안에서는 처리기를 달 수 없어(그리기마다 다시 만들어짐), 칸마다 다는 것은 머리줄뿐입니다.
    // 본문은 누른 위치로 칸을 찾습니다(locate).
    const pickAt = (r0, c0, r1, c1) => el => el.on_mouse_down("left", (e, cx) => this.csvPick(d, r0, c0, r1, c1, false, e, cx));
    // HERDR ko: 여러 줄인 칸이 있는 행은 줄 수만큼 높습니다.
    const lineH = Math.round(CSV_LINE * z);
    const rowLines = original ? null : this.csvRowLines(result);
    const heightOf = i => editing?.rowIndex === i ? editH : rowH + ((rowLines?.[i] ?? 1) - 1) * lineH;
    const gridFont = GRID_FONTS[app()?.platform];
    const sizes = original ? this.sheetHeights(d, { z, rowH, lineH, widths, font: gridFont }, cx)
      : editing || rowLines ? this.csvLineHeights(result, `${rowH}|${lineH}|${editing?.rowIndex}`, heightOf) : null;
    d.csvSizes = sizes ?? rowH;
    d.csvLook = { table: result, gut, widths, z, original, font: gridFont, lineH, rowH };
    // HERDR ko: 찾은 칸은 옅게, 찾은 글자는 진하게 칠합니다. 지금 서 있는 것은 다른 색입니다. 줄(칸 글의 줄 번호)마다의 자리를 셉니다.
    const f = d.side.find, places = f.open && this.shown(d) ? f.scan?.byPlace : null, current = f.at >= 0 ? f.matches[f.at] : null;
    const found = original ? FOUND : { cell: tint(t.ansi3, "26"), mark: tint(t.ansi3, "66"), now: tint(t.ansi3, "CC") };
    const hitsAt = (index, i) => {
      const hits = places?.get(`${d.sheet ?? 0}:${index}:${firstCol + i}`);
      if (!hits) return null;
      const text = result.row(index).cells[i]?.display ?? "", spans = finding.lineSpans(text);
      return line => spans[line] ? finding.within(hits, ...spans[line], current).slice(0, LIT_MOST) : [];
    };
    // 글 조각(줄 안의 from 부터 length 글자)에 칠합니다. 조각 앞의 \u2060(번역하지 않는다는 표시) 하나만큼 밉니다.
    const lit = (marks, from, length, shift = 1) => el => {
      for (const m of marks) if (m.start < from + length && m.end > from) el = el.highlight_range(Math.max(0, m.start - from) + shift, Math.min(length, m.end - from) + shift, m.now ? found.now : found.mark);
      return el;
    };
    const line = original ? SHEET_LINE : t.border;
    // 원본 모양의 칸은 서식의 배경(없으면 흰색) · 가로 정렬 · 세로 정렬(없으면 엑셀처럼 아래)을 씁니다.
    // edge 는 오른쪽 · 아래 선의 색입니다. 요소 하나의 선은 한 색이라, 두 색이 다르면 오른쪽 선만 칸 안쪽에 따로 긋습니다.
    const cell = (width, style = null, edge = null) => {
      if (!original) return div().w(width).h_full().flex_none().flex().items_center().px(8).border_r(1).border_color(line);
      const v = style?.valign ?? "bottom";
      return div().w(width).flex_none().flex().px(8).border_r(1).border_color(edge?.b ?? line)
        .when(Boolean(edge), el => el.border_b(1))
        .when(Boolean(edge) && edge.r !== edge.b, el => el.relative().child(div().absolute().right(0).top(0).bottom(0).w(1).bg(edge.r)))
        .when(v === "center", el => el.items_center()).when(v === "top", el => el.items_start().pt(Math.round(4 * z)))
        .when(v === "bottom", el => el.items_end().pb(Math.round(4 * z)))
        .bg(style?.bg ?? "#FFFFFF")
        .when(style?.align === "center", el => el.justify_center())
        .when(style?.align === "right", el => el.justify_end());
    };
    const label = (value, color) => div().min_w(0).truncate().text_color(color).child(value);
    // HERDR ko: 칸 글을 줄마다 그리고 굵은 조각은 굵은 글꼴로 그립니다. 조각이 하나인 줄은 넘치면 … 로 줄입니다.
    const strong = el => el.font_weight(700);
    // 줄바꿈 서식이 있는 칸은 줄을 열 폭에서 접어 그립니다. 일부만 굵은 글은 그 글자만 굵게 합니다(bold_range).
    // 앞의 \u2060 은 칸 글이라 번역하지 않는다는 표시입니다(칸에 Name · Open 만 있어도 그대로 보임).
    const wrapped = (value, color, align, high = lineH, hits = null) => {
      const flow = value?.flow;
      let el = div().w_full().min_w(0).min_h(high).line_height(`${high}px`).whitespace_normal().text_color(color)
        .when(align === "center", el => el.text_center()).when(align === "right", el => el.text_right());
      if (!flow) return el;
      if (flow.bold === true) el = strong(el);
      else for (const [from, to] of flow.bold || []) el = el.bold_range(from + 1, to + 1);
      if (hits) flow.lines.forEach(([at, length], line) => { el = lit(hits(line), 0, length, at + 1)(el); });
      return el.child("\u2060" + flow.text);
    };
    const lines = (value, color, high = lineH, hits = null) => v_flex().min_w(0).text_color(color).children((value?.lines ?? [[]]).map((line, n) => {
      const marks = hits?.(n) ?? [];
      if (line.length === 1) return div().h(high).line_height(`${high}px`).min_w(0).truncate().when(line[0][1], strong).map(lit(marks, 0, line[0][0].length)).child("\u2060" + line[0][0]);
      let from = 0;
      return h_flex().h(high).items_baseline().min_w(0).overflow_hidden().whitespace_nowrap()
        .children(line.map(([text, bold]) => {
          const at = from;
          from += text.length;
          return div().flex_none().line_height(`${high}px`).when(bold, strong).map(lit(marks, at, text.length)).child("\u2060" + text);
        }));
    }));
    // 원본 모양의 글꼴 · 크기 · 기울임 · 밑줄 · 취소선입니다. 표의 보통 글자와 같은 것은 넣지 않습니다.
    const lettering = style => el => {
      const font = cellFont(style?.font), scale = cellScale(style);
      return el.when(Boolean(font) && font !== gridFont, x => x.font_family(font)).when(scale !== 1, x => x.text_size(Math.round(CSV_TEXT * z * scale)))
        .when(Boolean(style?.italic), x => x.italic()).when(Boolean(style?.underline), x => x.underline()).when(Boolean(style?.strike), x => x.line_through());
    };
    // 칸의 오른쪽 · 아래 선입니다. 자기 테두리가 없으면 옆 칸의 왼쪽 · 아래 칸의 위 테두리를 쓰고, 아래로 합친 칸 사이는 배경색으로 이어 칠합니다.
    const edges = (index, i, value, span) => {
      const cells = result.row(index).cells, next = cells[i + span]?.style?.border, below = result.row(index + 1)?.cells[i]?.style?.border;
      const last = cells[i + span - 1]?.style?.border, own = value?.style?.border;
      return { r: last?.r ?? next?.l ?? line, b: value?.merge?.joined ? value.style?.bg ?? "#FFFFFF" : own?.b ?? below?.t ?? line };
    };
    const gutter = (value, on = false, edge = null) => cell(gut, null, edge).when(original, el => el.bg(SHEET_HEAD).items_center().pb(0)).when(on, el => el.bg(headOn))
      .child(label(value, original ? SHEET_HEAD_TEXT : t.dim));
    // 원본 모양의 칸은 행 높이까지 늘어나 배경이 끝까지 칠해집니다.
    const row = (record, index, skip = 0) => (original
      ? h_flex().h(sizes[index]).overflow_hidden().items_stretch()
      : h_flex().h(heightOf(index)).items_center().border_b(1).border_color(line))
      .bg(original ? "#FFFFFF" : index % 2 ? t.surface : t.background)
      .child(gutter(String(index + 1), rowOn(index), original ? { r: line, b: line } : null).cursor_pointer())
      .children(widths.flatMap((width, i) => {
        const value = record.cells[i];
        if (skip > 0) { skip--; return []; } // 왼쪽 칸에 합쳐진 칸
        const span = original ? value?.merge?.span || 1 : 1;
        skip = span - 1;
        if (span > 1) width = widths.slice(i, i + span).reduce((sum, one) => sum + one, 0);
        const at = [index, firstCol + i], on = rowOn(at[0]) && colOn(at[1]);
        if (editing?.rowIndex === index && editing.column === firstCol + i) {
          return cell(width).px(3).child(Textarea.new(editing.state).w_full().h(editH - 8).p(4).rounded(4)
            .bg(t.background).border(1).border_color(t.accent).text_size(12));
        }
        const hits = hitsAt(index, i);
        if (original) {
          const style = value?.style, color = style?.color ?? "#000000";
          const high = Math.max(8, Math.round(lineH * cellScale(style)));
          return cell(width, style, edges(index, i, value, span)).map(lettering(style))
            .when(Boolean(hits), el => el.bg(mixHex(style?.bg ?? "#FFFFFF", found.cell, 0.6)))
            .when(on, el => el.bg(mixHex(style?.bg ?? "#FFFFFF", t.accent, 0.22)))
            .child(style?.wrap ? wrapped(value, color, style?.align, high, hits) : lines(value, color, high, hits));
        }
        return cell(width).when(Boolean(hits), el => el.bg(found.cell)).when(on, el => el.bg(t.selection))
          .child(lines(value, value?.link ? t.accent : t.foreground, lineH, hits));
      }));
    const header = h_flex().h(rowH).flex_none().items_center().border_b(1).border_color(line).bg(original ? SHEET_HEAD : t.raised)
      .child(gutter("#").cursor_pointer().map(pickAt(span.r0, span.c0, span.r1, span.c1))).children(widths.map((width, i) => {
        const col = firstCol + i;
        return cell(width).when(original, el => el.bg(SHEET_HEAD).items_center().pb(0)).when(sel && colOn(col) && selR0 <= span.r0 && selR1 >= span.r1, el => el.bg(headOn))
          .cursor_pointer().map(pickAt(span.r0, col, span.r1, col)).relative().child(label(String(col + 1), original ? SHEET_HEAD_TEXT : t.dim))
          .child(div().id(`fe-csv-grip-${d.n}-${col}`).absolute().right(0).top(0).bottom(0).w(8).cursor_col_resize()
            .when(this.csvDrag?.doc === d && this.csvDrag.col === col, el => el.bg(t.accent))
            .hover(s => s.bg(t.accent)).tooltip("Drag to resize, double-click to fit")
            .on_mouse_down("left", (e, cx) => {
              cx.stop_propagation();
              bake();
              if (e.click_count === 2) {
                // HERDR ko: 글 전체 폭으로 맞추고, 이미 맞춰져 있으면 처음 폭으로 돌립니다.
                const full = csvFit((result.full ??= this.csvFits(result))[i]);
                if (d.csvWidths?.[col] === full) delete d.csvWidths[col];
                else (d.csvWidths ??= {})[col] = full;
                this.csvDrag = null;
                this.store();
              } else this.csvDrag = { doc: d, col, x: e.position.x, width: filled ? csvWidth(Math.round(widths[i] / z)) : bases[i] };
              cx.notify();
            }));
      }));
    // HERDR ko: 누른(끈) 자리의 행 · 열입니다. 행 번호 칸이면 col 이 null 입니다. 원본 모양에서 합친 칸이면 그 첫 열(col)과 마지막 열(end)입니다.
    const locate = e => {
      if (!e.local_position) return null;
      const zoom = settings().zoom || 1;
      let x = e.local_position.x / zoom - gut;
      const index = this.csvRowAt(d, e.local_position.y / zoom + d.csvScroll.offset().y);
      if (index === null) return null;
      if (x < 0) return { row: index, col: null };
      let col = 0;
      while (col < cols && x >= widths[col]) x -= widths[col++];
      if (col >= cols) return null;
      const cells = original ? result.row(index).cells : [];
      while (col > 0 && cells[col]?.merge?.covered) col--;
      return { row: index, col: firstCol + col, end: firstCol + col + (cells[col]?.merge?.span || 1) - 1 };
    };
    const pickHere = (e, cx) => {
      const at = !editing ? locate(e) : null;
      if (!at) return;
      if (at.col == null) this.csvPick(d, at.row, span.c0, at.row, span.c1, false, e, cx);
      else this.csvPick(d, at.row, at.col, at.row, at.end, true, e, cx);
    };
    const dragHere = (e, cx) => {
      const at = this.csvSelecting === d ? locate(e) : null;
      if (at?.col != null) this.csvDragTo(d, at.row, at.col, e, cx);
    };
    const hitCell = (e, cx) => {
      pickHere(e, cx);
      if (sheet || !e.local_position || (!linkModifier(e) && e.click_count !== 2)) return;
      const zoom = settings().zoom || 1;
      let x = e.local_position.x / zoom - gut;
      if (x < 0) return;
      const index = this.csvRowAt(d, e.local_position.y / zoom + d.csvScroll.offset().y);
      if (index === null) return;
      let col = 0;
      while (col < cols && x >= widths[col]) x -= widths[col++];
      if (col >= cols || (editing?.rowIndex === index && editing.column === firstCol + col)) return;
      if (linkModifier(e)) {
        const field = result.raw(index).cells[col];
        const url = field && edit.firstUrl(previews.csvValue(d.text.slice(field.start, field.end)));
        if (url) { cx.stop_propagation(); openWeb(url, cx); }
      } else {
        cx.stop_propagation();
        this.startCsv(d, index, firstCol + col, cx);
        cx.notify();
      }
    };
    return v_flex().id(`fe-csv-${d.n}`).flex_1().min_h(0)
      .on_window_mouse_move((e, cx) => {
        const drag = this.csvDrag;
        if (drag?.doc !== d) return;
        if (e.pressed_button !== "left") { this.csvDrag = null; this.store(); cx.notify(); return; }
        const width = csvWidth(Math.round(drag.width + (e.position.x - drag.x) / (settings().zoom || 1) / z));
        if (width === (d.csvWidths?.[drag.col] ?? drag.width)) return;
        (d.csvWidths ??= {})[drag.col] = width;
        cx.notify();
      })
      .on_window_mouse_up("left", (_e, cx) => {
        if (this.csvSelecting === d) this.csvSelecting = null;
        if (this.csvDrag?.doc !== d) return;
        this.csvDrag = null;
        this.store();
        cx.notify();
      })
      // HERDR ko: 읽기 한도(document-preview.py 의 행 · 열 · 시트 · 칸 수)를 넘어 덜 읽은 문서는 여기서 알립니다.
      .when(Boolean(sheet && d.media?.clipped), el => el.child(div().px(8).py(4).flex_none().text_size(11).text_color(t.muted)
        .child("This workbook is too large to show in full. Open it externally to see the rest.")))
      .when(result.columns > previews.CSV_COLS, el => el.child(h_flex().h(30).flex_none().gap(6).items_center().justify_center()
        .text_size(11).text_color(t.muted).border_b(1).border_color(t.border)
        .child(this.button(t, `fe-prev-col-${d.n}`, "‹", "Previous columns", cx => this.csvColumns(d, -1, cx), { off: !firstCol }))
        .child(`Columns ${firstCol + 1}–${firstCol + cols} of ${result.columns}`)
        .child(this.button(t, `fe-next-col-${d.n}`, "›", "Next columns", cx => this.csvColumns(d, 1, cx), { off: firstCol + cols >= result.columns }))))
      .when(result.clipped || result.unclosed, el => el.child(div().px(8).py(4).flex_none().text_size(11).text_color(t.muted)
        .child([result.clipped ? "Long cells shortened in the grid" : "", result.unclosed ? "Fix the unclosed quote in source to edit cells" : ""].filter(Boolean).join(" · "))))
      // HERDR ko: 가로 막대는 표 아래 따로 둔 줄(fe-csv-x)에 늘 보여 글을 가리지 않고, 본문과 같은 스크롤 위치(csvXScroll)를 씁니다.
      // 세로 막대는 넓은 표의 오른쪽 끝이 아니라 보이는 칸의 오른쪽(머리줄 아래)에 둡니다.
      .child(div().id(`fe-csv-view-${d.n}`).flex_1().min_h(0).min_w(0).relative()
        .on_size_change((size, cx) => {
          const width = Math.floor(size.width / (settings().zoom || 1));
          if (width > 0 && width !== d.csvViewW) { d.csvViewW = width; cx.notify(); }
        })
        // 가로로만 스크롤하는 칸은 세로 휠을 가로로 바꿔 써, 세로로 굴리면 표가 좌우로도 움직였습니다.
        // 두 방향 칸으로 두면 세로 휠은 바뀌지 않고(이 칸은 세로로 움직일 것이 없음), 세로 이동은 안쪽 목록이 맡습니다.
        .child(div().id(`fe-csv-scroll-${d.n}`).size_full().overflow_scroll().track_scroll(d.csvXScroll)
          .child(v_flex().w(gut + widths.reduce((sum, width) => sum + width, 0)).h_full().min_h(0).text_size(Math.round(CSV_TEXT * z)).when(Boolean(gridFont), el => el.font_family(gridFont))
            .child(header)
            .child(v_flex().id(`${id}-body`).relative().flex_1().min_h(0).on_mouse_down("left", hitCell).on_mouse_move(dragHere)
              // HERDR ko: 모든 행을 한 목록으로 두고, 앱이 보이는 행만 그립니다.
              .child(v_virtual_list(id, count, sizes ?? rowH, i => String(i),
                range => Array.from({ length: range.end - range.start }, (_, i) => row(result.row(range.start + i), range.start + i)))
                .track_scroll(d.csvScroll).flex_1().min_h(0)))))
        .child(Scrollbar.vertical(id).viewport_from_layout().absolute().top(rowH).left(0).right(0).bottom(0)))
      .child(h_flex().id(`fe-csv-x-${d.n}`).w_full().h(12).flex_none().overflow_x_scrollbar().mode("always").track_scroll(d.csvXScroll)
        .child(div().w(gut + widths.reduce((sum, width) => sum + width, 0)).h(1).flex_none()))
      .child(h_flex().h(29).flex_none().items_center().px(8).gap(6).border_t(1).border_color(t.border).text_size(11).text_color(t.muted)
        .when(Boolean(sheet && result.styled), el => el.child(this.button(t, `fe-csv-look-${d.n}`, d.csvThemeLook ? "Original colors" : "Theme colors",
          d.csvThemeLook ? "Show the sheet with its own colors and column widths" : "Show the sheet in the app's colors", cx => {
            d.csvThemeLook = !d.csvThemeLook;
            if (d.csvThemeLook) this.csvRowLines(d.csv);
            this.store();
            cx.notify();
          })))
        .child(this.button(t, `fe-csv-zoom-out-${d.n}`, "−", "Zoom out (-)", cx => this.csvZoom(d, -1, cx), { off: z <= CSV_ZOOMS[0] }))
        .child(this.button(t, `fe-csv-zoom-${d.n}`, `${Math.round(z * 100)}%`, "Actual size (0)", cx => this.csvZoom(d, 0, cx)))
        .child(this.button(t, `fe-csv-zoom-in-${d.n}`, "+", "Zoom in (+)", cx => this.csvZoom(d, 1, cx), { off: z >= CSV_ZOOMS.at(-1) }))
        .when(Boolean(sel), el => el.child(this.button(t, `fe-csv-copy-${d.n}`, "Copy", `Copy the selected cells (${copyKey()})`, cx => this.csvCopy(d, cx))))
        .child(div().flex_1().min_w(0).truncate().child(sel ? this.csvSelLabel(d, sel) : sheet ? "Read-only · click a cell to select, drag a column edge to resize" : editing ? "Editing cell · changes are saved with the file" : "Double-click a cell to edit · drag a column edge to resize, double-click it to fit"))
        .when(Boolean(editing), el => el
          .child(this.button(t, `fe-csv-cancel-${d.n}`, "Cancel", "Discard typing in this cell", cx => this.finishCsv(d, cx, true)))
          .child(this.button(t, `fe-csv-apply-${d.n}`, "Apply cell", "Apply to the unsaved CSV draft", cx => this.finishCsv(d, cx), { on: true }))));
  }
  // HERDR ko: 테마 색 · CSV 모양의 행 높이들입니다. key(확대 · 고치는 행)가 같으면 앞서 만든 것을 씁니다.
  csvLineHeights(result, key, heightOf) {
    if (result.lineHeights?.key !== key) result.lineHeights = { key, sizes: Array.from({ length: result.rowCount }, (_, i) => heightOf(i)) };
    return result.lineHeights.sizes;
  }

  // HERDR ko: 원본 모양의 행 높이들입니다. 줄바꿈 서식이 있는 칸은 열 폭에서 접은 줄 수를 앱에 물어(textRows) 셉니다.
  // 보이는 행을 먼저 재고 나머지는 틈틈이 잽니다. 그때까지는 파일에 적힌 행 높이, 없으면 앞서 잰 높이나 잰 행들의 평균을 씁니다.
  sheetHeights(d, { z, rowH, lineH, widths, font }, cx) {
    const r = d.csv, zoom = settings().zoom || 1, look = `${z}|${zoom}|${widths}`, old = d.csvHeights?.table === r ? d.csvHeights : null;
    const written = i => { const high = r.height(i); return high ? Math.max(12, Math.round(high * 96 / 72 * z)) : null; };
    const fresh = old?.look !== look;
    // 맨 위에 보이는 행입니다. 높이가 바뀌면 이 행이 그대로 맨 위에 오게 옮깁니다(hold).
    // 옮기라고 한 뒤 아직 그리기 전(waiting)이거나 옮긴 자리(to)에서 거의 스크롤하지 않았으면, 다시 세지 않고 지키던 행(keep)을 씁니다.
    // 다시 세면 확대 · 축소를 거듭할 때 옮긴 자리의 오차가 쌓입니다.
    const offset = d.csvScroll.offset().y, view = d.csvScroll.viewport_size().height || 900;
    const waiting = (h, y) => h.keep !== null && h.from === y;
    const topRow = (h, y) => waiting(h, y) || (h.keep !== null && Math.abs(h.to - y) < CSV_ROW / 2) ? h.keep : rowIn(h.sizes, y);
    const above = (sizes, row) => { let sum = 0; for (let i = 0; i < row; i++) sum += sizes[i]; return sum; };
    const hold = (h, row, y) => {
      h.keep = row; h.from = y;
      h.to = this.csvScrollTo(d, above(h.sizes, row), h.sizes);
    };
    const at = fresh && old && offset > 0 ? topRow(old, offset) : 0;
    const h = !fresh ? old : d.csvHeights = { table: r, look, z, known: new Set(), exact: [], next: 0, filling: false, keep: at || null, from: offset, to: 0,
      sizes: Array.from({ length: r.rowCount }, (_, i) => old ? Math.round(old.sizes[i] * z / old.z) : written(i) ?? rowH) };
    const parts = Math.ceil(r.rowCount / HEIGHT_ROWS);
    // 잰 높이는 exact 에 적습니다. 그리는 중(now)이면 바로 쓰고, 틈틈이 잴 때는 모았다가 한꺼번에 바꿉니다.
    const measure = (n, now) => {
      if (h.known.has(n)) return;
      const asks = [], owners = [], cells = [];
      for (let index = n * HEIGHT_ROWS; index < Math.min(r.rowCount, (n + 1) * HEIGHT_ROWS); index++) {
        const record = r.row(index);
        h.exact[index] = written(index) ?? rowH;
        for (let i = 0; i < widths.length; i++) {
          const value = record.cells[i], span = value?.merge?.span || 1, at = i;
          i += span - 1;
          if (!value?.display) continue;
          const style = value.style, scale = cellScale(style);
          const cell = { index, each: Math.max(8, Math.round(lineH * scale)), pad: (style?.valign === "center" ? 0 : Math.round(4 * z)) + 1, lines: 0 };
          cells.push(cell);
          if (!style?.wrap) { cell.lines = value.lines.length; continue; }
          // 좌우 여백 8px 씩과 오른쪽 선 1px 을 뺀 폭입니다(csvTable 의 cell).
          const room = widths.slice(at, at + span).reduce((sum, one) => sum + one, 0) - 17, size = Math.round(CSV_TEXT * z * scale);
          const { text, bold } = value.flow;
          // 넉넉히 들어가는 짧은 글은 묻지 않습니다.
          if (text.length * 13 * scale * z < room && !text.includes("\n")) { cell.lines = 1; continue; }
          asks.push([text, (room - 0.5) * zoom, size * zoom, cellFont(style.font) ?? font ?? "", bold]);
          owners.push(cell);
        }
      }
      const rows = asks.length && font ? herdrHost.textRows?.(asks) : null;
      asks.forEach(([text, room, size], i) => owners[i].lines += rows?.[i]
        ?? text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(textWidth(line) * size / CSV_TEXT / room)), 0));
      for (const cell of cells) h.exact[cell.index] = Math.max(h.exact[cell.index], cell.lines * cell.each + cell.pad);
      if (now) for (let i = n * HEIGHT_ROWS; i < Math.min(r.rowCount, (n + 1) * HEIGHT_ROWS); i++) h.sizes[i] = h.exact[i];
      h.known.add(n); // 다 잰 뒤에 적습니다(중간에 끊기면 다음에 다시 잼).
    };
    // 보이는 행을 잽니다. 재면 높이가 바뀌어 보이는 행도 바뀌므로 두 번 봅니다. 시간 안에 다 쟀으면 true 입니다.
    const seen = (until, now) => {
      const y = d.csvScroll.offset().y, top = waiting(h, y) ? above(h.sizes, h.keep) : y;
      for (let turn = 0; turn < 2; turn++) for (let i = 0, from = 0; i < r.rowCount && from < top + view; from += h.sizes[i++]) {
        const n = Math.floor(i / HEIGHT_ROWS);
        if (from + h.sizes[i] <= top || h.known.has(n)) continue;
        if (Date.now() >= until) return false;
        measure(n, now);
      }
      return true;
    };
    const rest = (until, now) => {
      while (h.next < parts && Date.now() < until) measure(h.next++, now);
      return h.next >= parts;
    };
    const until = Date.now() + HEIGHTS_SLICE;
    const shown = seen(until, true);
    if (waiting(h, offset)) hold(h, h.keep, offset); // 보이는 행의 높이를 잰 뒤에 옮깁니다.
    if (fresh && !old && h.known.size) {
      let sum = 0, many = 0;
      for (const n of h.known) for (let i = n * HEIGHT_ROWS; i < Math.min(r.rowCount, (n + 1) * HEIGHT_ROWS); i++) if (written(i) === null) { sum += h.sizes[i]; many++; }
      if (many) for (let i = 0; i < r.rowCount; i++) if (!h.known.has(Math.floor(i / HEIGHT_ROWS)) && written(i) === null) h.sizes[i] = Math.round(sum / many);
    }
    // 스크롤한 뒤에는 위쪽 행의 높이가 바뀌면 보이던 곳이 밀리므로, 나머지는 아래에서 자리를 지키며 잽니다.
    if ((!shown || h.next < parts && (offset > 0 || !rest(until, true))) && !h.filling && !checking()) {
      h.filling = true;
      cx.spawn(async cx => {
        // 확대 · 열 폭을 바꾸는 중이면 손을 멈춘 뒤에 나머지를 잽니다.
        await cx.sleep(shown && old ? 150 : 0);
        for (let turn = 1; d.csvHeights === h && this.docs.includes(d); turn++) {
          const until = Date.now() + HEIGHTS_SLICE, before = h.known.size;
          const caught = seen(until, false), found = h.known.size !== before, done = caught && rest(until, false);
          if (done || found || !(turn % 10)) {
            const y = d.csvScroll.offset().y, at = topRow(h, y), sizes = h.sizes.map((size, i) => h.exact[i] ?? size);
            const moved = y > 0 && above(sizes, at) !== above(h.sizes, at);
            h.sizes = sizes;
            if (moved || waiting(h, y)) hold(h, at, y);
            cx.notify();
          }
          if (done) return;
          await cx.sleep(16);
        }
      });
    }
    return h.sizes;
  }

  // HERDR ko: 표 위에서 y 픽셀 아래에 있는 행입니다. 표 밖이거나 표를 아직 그리지 않아 행 높이를 모르면 null 입니다.
  csvRowAt(d, y) {
    const sizes = d.csvSizes, count = d.csv.rowCount;
    if (y < 0 || sizes == null) return null;
    let index = 0;
    if (typeof sizes === "number") index = Math.floor(y / sizes);
    else while (index < count && y >= sizes[index]) y -= sizes[index++];
    return index < count ? index : null;
  }

  // HERDR ko: 표의 top 픽셀이 화면 맨 위에 오게 스크롤하고, 실제로 갈 자리를 돌려줍니다.
  csvScrollTo(d, top, sizes = d.csvSizes) {
    const count = d.csv.rowCount, view = d.csvScroll.viewport_size().height || 900;
    let all = typeof sizes === "number" ? sizes * count : 0;
    if (typeof sizes !== "number") for (let i = 0; i < count; i++) all += sizes[i];
    const to = Math.round(Math.min(Math.max(0, top), Math.max(0, all - view)));
    d.csvScroll.set_offset({ y: to });
    return to;
  }

  // HERDR ko: 한 화면 위(step -1)나 아래(1)로 스크롤합니다. 이어 보이게 한 줄은 겹칩니다.
  csvScreen(d, step) {
    this.csvScrollTo(d, d.csvScroll.offset().y + step * Math.max(CSV_ROW, d.csvScroll.viewport_size().height - CSV_ROW));
  }

  // HERDR ko: 행 · 열 전체를 고를 때의 범위입니다. 엑셀은 시트 전체 글이 있어 전체 열을, CSV 는 지금 보이는 열만 씁니다.
  csvSpan(d) {
    const r = d.csv, firstCol = r.columnPage * previews.CSV_COLS;
    if (this.sheetRows(d)) return { r0: 0, r1: r.rowCount - 1, c0: 0, c1: r.columns - 1 };
    return { r0: 0, r1: r.rowCount - 1, c0: firstCol, c1: firstCol + Math.min(r.columns - firstCol, previews.CSV_COLS) - 1 };
  }

  sheetRows(d) {
    const rows = d.kind === "sheet" ? d.media?.sheets?.[d.sheet]?.rows : null;
    return Array.isArray(rows) ? rows : null;
  }

  // HERDR ko: 칸을 누르면 고르고, Shift 를 누른 채 누르면 범위를 늘리고, 누른 채 끌면 끈 칸까지 고릅니다.
  csvPick(d, r0, c0, r1, c1, drag, e, cx) {
    if (d.csvEdit) return;
    this.enter(d.side);
    this.handle.focus();
    const key = d.sheet ?? null, old = d.csvSel?.key === key ? d.csvSel : null;
    d.csvSel = e?.modifiers?.shift && old ? { ...old, r1, c1 } : { key, r0, c0, r1, c1 };
    d.csvCopied = false;
    d.spot = null; // HERDR ko: 다음 찾기는 고른 칸부터입니다
    this.csvSelecting = drag ? d : null;
    cx.notify();
  }

  csvDragTo(d, r, c, e, cx) {
    const s = d.csvSel;
    if (this.csvSelecting !== d || e.pressed_button !== "left" || !s || (s.r1 === r && s.c1 === c)) return;
    d.csvSel = { ...s, r1: r, c1: c };
    d.csvCopied = false;
    cx.notify();
  }

  csvSelLabel(d, s) {
    const n = (Math.abs(s.r1 - s.r0) + 1) * (Math.abs(s.c1 - s.c0) + 1);
    if (d.csvCopied) return n === 1 ? "Copied 1 cell" : `Copied ${n} cells`;
    return n === 1 ? "1 cell selected" : `${n} cells selected`;
  }

  // 엑셀은 시트 전체 글에서, CSV 는 칸 원문에서 읽습니다(그리기용으로 줄인 글이 아님).
  csvCopyText(d) {
    const s = d.csvSel, r = d.csv;
    if (!s || !r || s.key !== (d.sheet ?? null)) return "";
    const rows = this.sheetRows(d), span = this.csvSpan(d);
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const r0 = clamp(Math.min(s.r0, s.r1), span.r0, span.r1), r1 = clamp(Math.max(s.r0, s.r1), span.r0, span.r1);
    const c0 = clamp(Math.min(s.c0, s.c1), span.c0, span.c1), c1 = clamp(Math.max(s.c0, s.c1), span.c0, span.c1);
    const firstCol = r.columnPage * previews.CSV_COLS;
    const value = (row, col) => {
      if (rows) return String(rows[row]?.[col] ?? "");
      const cell = r.raw(row)?.cells[col - firstCol];
      if (!cell) return "";
      return d.kind === "csv" && cell.start != null ? previews.csvValue(r.text.slice(cell.start, cell.end)) : String(cell.display ?? "");
    };
    // 한 칸만 고르면 글 그대로 복사합니다(큰따옴표 감싸기는 여러 칸을 표에 붙일 때 칸이 갈라지지 않게 하려는 것).
    if (r0 === r1 && c0 === c1) return value(r0, c0);
    const cells = this.csvCopyCells(d);
    return cells.map(line => line.map(tsvCell).join("\t")).join(app()?.platform === "windows" ? "\r\n" : "\n");
  }

  // HERDR ko: 고른 칸의 값을 행 · 열 그대로 모읍니다(csvCopyText 의 글과 csvCopy 의 HTML 표가 같이 씀). 고른 칸이 없으면 [].
  csvCopyCells(d) {
    const s = d.csvSel, r = d.csv;
    if (!s || !r || s.key !== (d.sheet ?? null)) return [];
    const rows = this.sheetRows(d), span = this.csvSpan(d);
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const r0 = clamp(Math.min(s.r0, s.r1), span.r0, span.r1), r1 = clamp(Math.max(s.r0, s.r1), span.r0, span.r1);
    const c0 = clamp(Math.min(s.c0, s.c1), span.c0, span.c1), c1 = clamp(Math.max(s.c0, s.c1), span.c0, span.c1);
    const firstCol = r.columnPage * previews.CSV_COLS;
    const value = (row, col) => {
      if (rows) return String(rows[row]?.[col] ?? "");
      const cell = r.raw(row)?.cells[col - firstCol];
      if (!cell) return "";
      return d.kind === "csv" && cell.start != null ? previews.csvValue(r.text.slice(cell.start, cell.end)) : String(cell.display ?? "");
    };
    const out = [];
    for (let row = r0; row <= r1; row++) {
      const line = [];
      for (let col = c0; col <= c1; col++) line.push(value(row, col));
      out.push(line);
    }
    return out;
  }

  csvCopy(d, cx) {
    if (!d.csvSel) return;
    const text = this.csvCopyText(d), cells = this.csvCopyCells(d);
    // HERDR ko: 여러 칸이면 HTML 표도 같이 넣어(앱의 writeClipboardHtml), 엑셀 · Numbers 에는 칸으로, Notion · 문서 · 메일에는 표로 붙습니다.
    // 한 칸이거나 그 기능이 없는 앱(옛 판 · 리눅스)이면 글만 넣습니다.
    const both = cells.length && (cells.length > 1 || cells[0].length > 1) && typeof herdrHost.writeClipboardHtml === "function"
      && herdrHost.writeClipboardHtml(text, htmlTable(cells));
    if (!both) cx.write_to_clipboard(text);
    d.csvCopied = true;
    cx.notify();
  }

  // HERDR ko: 쪽 그림으로 보이는 문서(PDF · 워드 · 파워포인트)의 지금 쪽 글을 복사합니다.
  // 처음 한 번 모든 쪽의 글을 읽어 두고(documents.js 의 pageTexts), 같은 파일이면 다음부터 바로 복사합니다.
  copyPageText(d, cx) {
    const m = d.media;
    if (!m?.pages || d.pageTextJob) return;
    const page = m.page, key = `${m.key}|${m.source}`;
    const write = (texts, cx) => {
      const text = String(texts[page - 1] ?? "").trim();
      if (text) cx.write_to_clipboard(text);
      d.pageTextNote = { page, text: text ? `Copied the text of page ${page}` : "This page has no text to copy" };
      cx.notify();
    };
    if (d.pageTexts?.key === key) return write(d.pageTexts.texts, cx);
    d.pageTextNote = { page, text: "Reading page text…" };
    cx.notify();
    d.pageTextJob = cx.spawn(async cx => {
      try {
        const texts = await pageTexts(m);
        d.pageTexts = { key, texts };
        write(texts, cx);
      } catch {
        d.pageTextNote = { page, text: "Can't read this page's text here" };
        cx.notify();
      }
      d.pageTextJob = null;
    });
  }

  // HERDR ko: 표 확대를 한 단계 옮기거나(dir ±1) 100% 로 돌립니다(dir 0).
  csvZoom(d, dir, cx) {
    const z = d.csvZoom ?? 1;
    const next = dir === 0 ? 1 : dir > 0 ? CSV_ZOOMS.find(step => step > z) : CSV_ZOOMS.findLast(step => step < z);
    if (next == null || next === z) return;
    d.csvZoom = next === 1 ? undefined : next;
    this.store();
    cx?.notify();
  }


  zoomCommand(d, name) {
    if (!zoomable(d)) return;
    const current = mediaLayout(d);
    if (name === "zoom-actual" && !current.size.hasIntrinsicSize) return;
    if (name === "zoom-out" && current.scale <= current.minScale) return;
    if (name === "zoom-in" && current.scale >= current.maxScale) return;
    let next;
    if (name === "zoom-fit") next = { mode: "fit" };
    else if (name === "zoom-actual") {
      next = current.mode === "fit" && !current.panY ? { mode: "custom", scale: 1, panX: 0, panY: 0 } : mediaZoom.zoomAt(current, 1);
    } else next = mediaZoom.zoomAt(current, mediaZoom.stepScale(current, name === "zoom-in" ? 1 : -1));
    if (d.flowY == null && !d.mediaView?.alignTop && sameMediaView(next, current)) return;
    if (this.mediaDrag?.doc === d) this.mediaDrag = null;
    d.pendingScroll = d.flowY = null;
    d.mediaView = next;
  }

  previewKey(e, cx) {
    const d = this.doc(), m = e.modifiers ?? {};
    if ((!zoomable(d) && !csvGrid(d)) || this.closing || d.csvEdit || d.side.find.focused) return;
    const command = (app()?.platform === "macos" ? m.platform : m.control) && !m.alt && !m.shift;
    const pressed = String(e.key || "").toLowerCase();
    // HERDR ko: 쪽 그림으로 보이는 문서에서 ⌘C(윈도우 Ctrl+C)는 지금 쪽의 글을 복사합니다.
    if (zoomable(d) && d.media.pages && command && pressed === "c") { this.copyPageText(d, cx); cx.stop_propagation(); return; }
    // HERDR ko: 표에서 ⌘C(윈도우 Ctrl+C)는 고른 칸을 복사하고, ⌘A(Ctrl+A)는 전체를 고르고, Esc 는 고른 것을 지웁니다.
    if (csvGrid(d)) {
      if (command && pressed === "c" && d.csvSel) { this.csvCopy(d, cx); cx.stop_propagation(); return; }
      if (command && pressed === "a") {
        const span = this.csvSpan(d);
        this.csvPick(d, span.r0, span.c0, span.r1, span.c1, false, null, cx);
        cx.stop_propagation();
        return;
      }
      if (pressed === "escape" && d.csvSel && !d.side.find.open) { d.csvSel = null; cx.stop_propagation(); cx.notify(); return; }
    }
    // HERDR ko: 표에서 Page Up · Page Down 은 한 화면씩, Home · End 는 처음과 끝으로 갑니다(맥 노트북은 fn+화살표라 function 이 같이 옵니다).
    if (csvGrid(d) && !m.control && !m.alt && !m.platform && !m.shift && ["pageup", "pagedown", "home", "end"].includes(pressed)) {
      if (pressed === "home" || pressed === "end") this.csvScrollTo(d, pressed === "home" ? 0 : Infinity);
      else this.csvScreen(d, pressed === "pagedown" ? 1 : -1);
      cx.stop_propagation();
      cx.notify();
      return;
    }
    if (m.control || m.alt || m.platform || m.function) return;
    // A reported character already accounts for the keyboard layout and Shift.
    const key = e.key_char || e.key;
    if (!e.key_char && m.shift && key !== "+" && key !== "=") return;
    const name = key === "+" || key === "=" ? "zoom-in" : key === "-" || key === "−" ? "zoom-out" : key === "0" ? "zoom-fit" : null;
    if (!name) return;
    if (csvGrid(d)) this.csvZoom(d, name === "zoom-in" ? 1 : name === "zoom-out" ? -1 : 0, cx);
    else this.zoomCommand(d, name);
    cx.stop_propagation();
    cx.notify();
  }

  zoomBar(t, d, current) {
    const labels = mediaZoom.labels(current);
    const button = (id, label, tip, name, options) => this.button(t, `fe-zoom-${id}-${d.n}`, label, tip, () => {
      this.enter(d.side); this.handle.focus(); this.zoomCommand(d, name);
    }, options);
    const row = h_flex().min_w("100%").flex_none().gap(2).px(4).items_center().justify_center();
    if (d.media.pages) {
      const { page, pages } = d.media;
      if (d.media.cache && pages > 1) row.child(this.button(t, `fe-thumbs-${d.n}`, "Pages", "Toggle page thumbnails", () => {
        d.hideThumbs = !d.hideThumbs;
        d.thumbY = null;
      }, { on: !d.hideThumbs }));
      const label = current.vw < 420 ? `${page} / ${pages}` : `Page ${page} of ${pages}`;
      row.children(this.pageButtons(t, d, label, !d.previewJob && page > 1, !d.previewJob && page < pages))
        // HERDR ko: 지금 쪽의 글을 복사합니다(⌘C 도 같음).
        .child(this.button(t, `fe-page-text-${d.n}`, "Copy text", `Copy the text of this page (${copyKey()})`, cx => this.copyPageText(d, cx)))
        .child(div().w(1).h(14).mx(3).flex_none().bg(t.border));
    }
    row.child(button("out", "−", "Zoom out (-)", "zoom-out", { off: current.scale <= current.minScale }))
      .child(button("percent", labels.pct, labels.tip, "zoom-fit"))
      .child(button("in", "+", "Zoom in (+)", "zoom-in", { off: current.scale >= current.maxScale }))
      .child(button("fit", "Fit", "Fit to pane (0)", "zoom-fit", { on: current.mode === "fit" }));
    if (labels.actual) row.child(button("actual", labels.actual, labels.actualTip, "zoom-actual", { on: labels.actualOn }));
    if (labels.resolution) row.child(div().ml(4).flex_none().text_size(11).text_color(t.dim).child(labels.resolution));
    const note = d.pageTextNote;
    if (note && note.page === d.media.page) row.child(div().ml(6).flex_none().text_size(11).text_color(t.dim).child(note.text));
    return h_flex().id(`fe-zoom-bar-${d.n}`).h(32).flex_none().min_w(0).overflow_x_scroll().items_center()
      .border_b(1).border_color(t.border).bg(t.surface).text_size(12).text_color(t.muted).child(row);
  }

  panMedia(d, current, x, y) {
    const panX = mediaZoom.clamp(x, -current.maxPanX, current.maxPanX);
    const panY = mediaZoom.clampPanY(current, y);
    if (panX === current.panX && panY === current.panY) return false;
    d.pendingScroll = d.flowY = null;
    d.mediaView = { mode: "custom", scale: current.scale, panX, panY };
    return true;
  }

  mediaFrame(d, frame, shown, current) {
    const point = (e, zoom) => e.local_position && { x: e.local_position.x / zoom, y: e.local_position.y / zoom };
    // Several events can arrive before the next draw. Take the scale and pan at each event.
    const zoomBy = (e, cx, delta, zoom) => {
      const at = mediaLayout(d);
      const next = mediaZoom.zoomAt(at, at.scale * Math.exp(delta), point(e, zoom));
      cx.stop_propagation();
      if (sameMediaView(next, at)) return;
      d.pendingScroll = d.flowY = null;
      d.mediaView = next;
      if (this.mediaDrag?.doc === d) this.mediaDrag = null;
      cx.notify();
    };
    const interactive = frame.relative().overflow_hidden()
      .when(this.mediaDrag?.doc === d, el => el.cursor_grabbing())
      .when(this.mediaDrag?.doc !== d && current.canPan, el => el.cursor_grab())
      .on_pinch((e, cx) => {
        if (e.touch_phase === "ended" || e.touch_phase === "cancelled" || !Number.isFinite(e.delta) || !e.delta) return;
        zoomBy(e, cx, mediaZoom.clamp(e.delta, -0.5, 0.5), settings().zoom || 1);
      })
      .on_scroll_wheel((e, cx) => {
        const zoom = settings().zoom || 1;
        let dx = (e.delta?.x ?? 0) / zoom, dy = (e.delta?.y ?? 0) / zoom;
        if (e.modifiers?.platform || e.modifiers?.control) {
          const delta = e.delta_lines ? mediaZoom.clamp(e.delta_lines.y, -4, 4) * 0.12 : mediaZoom.clamp(dy * 0.004, -0.45, 0.45);
          if (Number.isFinite(delta) && delta !== 0) zoomBy(e, cx, delta, zoom);
          return;
        }
        const at = mediaLayout(d);
        if (d.media.cache && d.media.pages > 1 && dy && !e.modifiers?.shift) {
          cx.stop_propagation();
          if (this.mediaDrag?.doc !== d && d.page === d.media.page) {
            mediaZoom.scrollPages(d, mediaViewport(d), dx, dy);
            cx.notify();
          }
          return;
        }
        if (!at.canPan) return;
        cx.stop_propagation();
        if (this.mediaDrag?.doc === d) return;
        if (e.modifiers?.shift && dx === 0) { dx = dy; dy = 0; }
        if (this.panMedia(d, at, at.panX + dx, at.panY + dy)) cx.notify();
      })
      .on_mouse_down("left", (e, cx) => {
        const changedSide = this.cur !== d.side;
        this.enter(d.side); this.handle.focus();
        const at = mediaLayout(d);
        if (e.click_count === 2) {
          this.mediaDrag = null;
          d.pendingScroll = d.flowY = null;
          d.mediaView = mediaZoom.doubleClick(at, point(e, settings().zoom || 1));
        } else if (e.click_count === 1 && at.canPan) {
          this.mediaDrag = { doc: d, x: e.position.x, y: e.position.y, panX: at.panX, panY: at.panY };
        } else {
          if (changedSide) cx.notify();
          return;
        }
        this.drag = null; this.sizing = false;
        cx.stop_propagation(); cx.notify();
      });
    if (!shown) return interactive;
    return interactive.child(div().absolute().left(current.left).top(current.top).w(current.width).h(current.height).flex_none()
        .child(shown.w(current.width).h(current.height)))
      .when(Boolean(d.media.pages), el => el.children(this.pageMarks(d, d.media.page, current)));
  }

  // HERDR ko: 쪽 그림 위에 찾은 글자를 칠합니다. at 은 쪽이 놓인 자리와 크기입니다.
  pageMarks(d, page, { left, top, width, height }) {
    const f = d.side.find, hits = f.open && this.shown(d) ? f.scan?.byPlace.get(String(page)) : null, words = hits && d.words?.pages[page - 1];
    if (!words) return [];
    const current = f.at >= 0 ? f.matches[f.at] : null, shown = hits.length > LIT_MOST ? hits.slice(0, LIT_MOST) : hits;
    return (shown.includes(current) || !hits.includes(current) ? shown : [...shown, current]).flatMap(m => (m.boxes ??= finding.boxes(words, m)).map(box => div().absolute().rounded(2)
      .left(left + box.x0 * width).top(top + box.y0 * height).w((box.x1 - box.x0) * width).h((box.y1 - box.y0) * height)
      .bg(m === current ? FOUND_PAGE.now : FOUND_PAGE.mark)));
  }

  // Only render the visible strip and its immediate neighbours. Re-evaluate the
  // queue after each render so jumping far ahead never queues the intervening pages.
  requestPages(d, wanted, cx) {
    const m = d.media;
    m.wanted = wanted;
    if (m.loading || !wanted.some(key => !m.cache.has(key))) return;
    m.loading = true;
    cx.spawn(async cx => {
      await step(cx);
      try {
        while (this.docs.includes(d) && d.media === m && this.shown(d)) {
          const key = m.wanted.find(k => !m.cache.has(k));
          if (!key) break;
          try { await previews.pageImage(m, Math.abs(key), key < 0); }
          catch { m.cache.set(key, { failed: true }); }
          // A jump starts a new queue but keeps the revision's in-flight tiles.
          // Wake its view too, without running the old queue's eviction policy.
          const current = d.media;
          if (!this.docs.includes(d) || current?.cache !== m.cache) break;
          if (d.pendingScroll?.page === key && d.page === current.page && this.shown(d)) {
            mediaZoom.scrollPages(d, mediaViewport(d), 0, d.pendingScroll.dy);
          }
          cx.notify();
          if (current !== m) break;
          for (const [k, item] of m.cache) {
            if (k === d.page || m.wanted.includes(k) || (!item.asset && !item.failed)) continue;
            if (Math.abs(Math.abs(k) - m.page) <= (k > 0 ? 2 : 10)) continue;
            m.cache.delete(k);
            if (item.file) previews.removePage(item.file);
          }
        }
      } finally { m.loading = false; }
    });
  }

  pageStrip(t, d, frame, current, cx) {
    const m = d.media, { page, pages } = m;
    const items = mediaZoom.visiblePages(d, mediaViewport(d), current);
    const wanted = items.map(item => item.page);
    const canvas = this.mediaFrame(d, frame, null, current);
    for (const item of items) {
      const tile = m.cache.get(item.page), at = item.at;
      const box = div().absolute().left(at.left).top(item.top).w(at.width).h(at.height).flex_none();
      canvas.child(tile?.asset ? box.child(image(tile.asset).w(at.width).h(at.height))
        : box.bg(t.raised).flex().items_center().justify_center().text_color(t.muted)
          .child(tile?.failed ? "Page unavailable" : String(item.page)));
      canvas.children(this.pageMarks(d, item.page, { left: at.left, top: item.top, width: at.width, height: at.height }));
    }
    const row = h_flex().flex_1().min_h(0).min_w(0).items_stretch();
    if (!d.hideThumbs) {
      const height = 120, max = Math.max(0, pages * height - current.vh);
      const offset = mediaZoom.clamp(d.thumbY ?? (page - 0.5) * height - current.vh / 2, 0, max);
      const rail = div().id(`fe-rail-${d.n}`).w(94).flex_none().relative().overflow_hidden().bg(t.surface)
        .border_r(1).border_color(t.border)
        .on_scroll_wheel((e, cx) => {
          cx.stop_propagation();
          d.thumbY = mediaZoom.clamp((d.thumbY ?? offset) - e.delta.y / (settings().zoom || 1), 0, max);
          cx.notify();
        });
      const end = Math.min(pages, Math.ceil((offset + current.vh) / height));
      for (let i = Math.floor(offset / height); i < end; i++) {
        const n = i + 1, tile = m.cache.get(-n), active = n === page;
        wanted.push(-n);
        const scale = tile?.asset && Math.min(70 / tile.width, 88 / tile.height);
        rail.child(v_flex().id(`fe-thumb-${d.n}-${n}`).absolute().left(5).top(i * height - offset + 4)
          .w(83).h(height - 8).items_center().justify_center().gap(2).rounded(5).cursor_pointer()
          .border(1).border_color(active ? t.accent : t.surface).bg(active ? t.selected : t.surface)
          .hover(s => s.border_color(t.accent)).text_color(active ? t.accent : t.muted).text_size(11)
          .on_click((_e, cx) => {
            this.enter(d.side);
            this.handle.focus();
            this.previewPage(d, n - d.media.page, cx);
            cx.notify();
          })
          .child(tile?.asset ? image(tile.asset).w(tile.width * scale).h(tile.height * scale)
            : div().w(60).h(80).bg(t.raised))
          .child(String(n)));
      }
      row.child(rail);
    }
    this.requestPages(d, wanted, cx);
    return row.child(canvas);
  }

  previewContent(t, d, empty, cx) {
    if (d.kind === "csv") return this.csvTable(t, d, empty, cx);
    const media = d.media;
    const message = d.mediaError ?? "Loading preview…";
    if (!media || d.mediaError) return v_flex().flex_1().min_h(0)
      .child(empty(message))
      // HERDR ko: 그릴 수 없으면 설치를 권하지 않고, 다시 시도와 함께 앱에서 열기를 둡니다.
      .when(!d.previewJob && Boolean(d.mediaError), el => el.child(h_flex().justify_center().gap(8).pb(16)
        .child(this.button(t, `fe-retry-${d.n}`, "Retry", "Try the preview again", cx => this.refreshPreview(d, cx, true)))
        .when(["document", "sheet", "pdf"].includes(d.kind), el => el.child(this.button(t, `fe-original-${d.n}`, "Open externally",
          "Open in the default application", cx => this.openOriginal(d, cx), { on: true })))));
    if (media.plain != null) return v_flex().flex_1().min_h(0)
      // HERDR ko: 글자만 보일 때는 원래 모양을 볼 수 있게 앱에서 열기를 같은 줄에 둡니다.
      .child(h_flex().px(12).py(4).gap(8).items_center().text_color(t.muted).bg(t.surface)
        .child(div().flex_1().min_w(0).truncate().child("Text-only preview · open externally to see the original layout"))
        .child(this.button(t, `fe-original-${d.n}`, "Open externally", "Open in the default application", cx => this.openOriginal(d, cx))))
      // HERDR ko: 덩어리(find.js 의 parts)마다 한 요소로 그려, 찾은 덩어리로 스크롤합니다.
      .child(div().id(`fe-plain-${d.n}`).flex_1().min_h(0).overflow_y_scrollbar().track_scroll(d.scroll).p(18)
        .children(this.plainParts(d).map((text, i) => div().w_full().map(this.plainMarks(t, d, i)).child("\u2060" + (text || " ")))));
    if (media.sheets) return v_flex().flex_1().min_h(0)
      .child(this.csvTable(t, d, empty, cx))
      .child(h_flex().id(`fe-sheets-${d.n}`).h(32).flex_none().items_center().overflow_x_scroll().px(6).gap(4)
        .children(media.sheets.map((sheet, i) => this.button(t, `fe-sheet-${d.n}-${i}`, "\u2060" + sheet.name, "\u2060" + sheet.name, () => {
          this.selectSheet(d, i);
        }, { on: i === d.sheet }))));
    const shown = image(media.asset);
    const isHtml = d.kind === "html";
    const side = d.side;
    const frame = div().id(`fe-media-frame-${d.n}`).flex_1().min_h(0).min_w(0)
      .on_size_change((size, cx) => {
        if (d.side !== side || !this.shown(d)) return;
        if (media.pages) side.measuredPdf = d;
        const zoom = settings().zoom || 1, width = size.width / zoom, height = size.height / zoom;
        const old = side.mediaSize;
        const resized = !old || Math.abs(old.width - width) >= 0.5 || Math.abs(old.height - height) >= 0.5;
        if (!resized && !d.mediaView?.alignTop) return;
        if (resized) {
          side.mediaSize = { width, height };
          if (media.cache && d.flowY != null) mediaZoom.scrollPages(d, side.mediaSize, 0, 0);
        }
        if (d.mediaView?.alignTop) constrainMedia(d);
        cx.notify();
      });
    const current = isHtml ? null : mediaLayout(d);
    let body;
    if (isHtml) {
      const width = Math.min(1080, Math.max(20, mediaViewport(d).width - 26));
      const ratio = (media.displayHeight || media.height || 150) / (media.displayWidth || media.width || 300);
      body = frame.overflow_y_scrollbar().px(10).py(10).child(shown.w(width).h(width * ratio));
    } else if (media.cache && media.pages > 1) body = this.pageStrip(t, d, frame, current, cx);
    else body = this.mediaFrame(d, frame, shown, current);
    return v_flex().flex_1().min_h(0)
      .when(!isHtml, el => el.child(this.zoomBar(t, d, current)))
      .when(d.kind === "html", el => el.child(h_flex().h(32).flex_none().px(8).items_center()
        .border_b(1).border_color(t.border).bg(t.surface)
        .child(this.button(t, `fe-refresh-${d.n}`, d.previewJob ? "Rendering…" : "Refresh", "Refresh this HTML snapshot",
          cx => this.refreshPreview(d, cx, true), { off: Boolean(d.previewJob) }))))
      .when(Boolean(d.sourceLinks?.length), el => el.child(h_flex().id(`fe-source-links-${d.n}`).h(30).flex_none().min_w(0).gap(8).px(8)
        .items_center().overflow_x_scroll().border_b(1).border_color(t.border).text_size(11)
        .child(div().flex_none().text_color(t.muted).child("Source links"))
        .children(d.sourceLinks.map((url, i) => div().id(`fe-source-link-${d.n}-${i}`).max_w(240).flex_none().truncate()
          .text_color(t.accent).cursor_pointer().tooltip(url)
          .on_click((_e, cx) => openWeb(d.kind === "html" ? url.replace(/&amp;/gi, "&") : url, cx)).child(url)))))
      .child(body);
  }

  plainMarks(t, d, part) {
    const f = d.side.find, hits = f.open && this.shown(d) ? f.scan?.byPlace.get(String(part)) : null, current = f.at >= 0 ? f.matches[f.at] : null;
    return el => (hits ?? []).slice(0, LIT_MOST).reduce((el, m) => el.highlight_range(m.start + 1, m.end + 1, tint(t.ansi3, m === current ? "CC" : "55")), el);
  }

  statusBar(t, d, n = d.n) {
    const info = d.info, media = d.media, stats = d.stats;
    const items = [];
    if (info) items.push([previews.fileSize(info.size), `${info.size.toLocaleString()} bytes on disk`]);
    else if (d.infoError || d.error || d.mediaError || d.notice === "gone") items.push(["Size unavailable"]);
    if (stats) {
      items.push([`${stats.lines.toLocaleString()} ${stats.lines === 1 ? "line" : "lines"}`],
        [`${stats.chars.toLocaleString()} ${stats.chars === 1 ? "char" : "chars"}`]);
      if (stats.eol) items.push([stats.eol, "Line endings"]);
    }
    const dimensions = d.kind === "svg" ? stats?.dimensions : media;
    if (media?.pages) items.push([`${media.pages.toLocaleString()} ${media.pages === 1 ? "page" : "pages"}`]);
    if ((d.kind === "image" || d.kind === "svg") && dimensions?.width && dimensions.height) {
      items.push([`${dimensions.width} × ${dimensions.height}${dimensions.viewBox ? " viewBox" : " px"}`]);
    }
    if (d.kind === "image" && media && mediaZoom.dimensions(d.kind, media).downsampled)
      items.push([`Preview ${media.displayWidth} × ${media.displayHeight} px`, "Downsampled to 2400 px max"]);
    if (media?.pages && media.width && media.height)
      items.push([`Preview ${media.width} × ${media.height} px`, "Rendered PDF page (1800 px on its long edge)"]);
    if ((d.kind === "csv" || d.kind === "sheet") && d.csv) items.push([`${d.csv.rowCount.toLocaleString()} rows × ${d.csv.columns.toLocaleString()} cols`]);
    if (d.dirty || d.csvEdit?.changed) items.push(["Unsaved"]);
    else if (d.readonly || ["pdf", "document", "sheet"].includes(d.kind)) items.push(["Read-only"]);
    if (media?.clipped) items.push(["Partial preview", "Some content exceeded the preview limits"]);
    if (d.on) items.push(["SSH", "Remote file"]);
    return h_flex().id(`fe-status-${n}`).h(24).flex_none().min_w(0).px(10).gap(12).items_center().overflow_x_scroll()
      .border_t(1).border_color(t.border).bg(t.surface).text_color(t.muted).text_size(11)
      .children(items.map(([label, description], i) => div().id(`fe-stat-${n}-${i}`).flex_none().whitespace_nowrap()
        .when(Boolean(description), el => el.tooltip(description)).child(label)));
  }

  // A line that asks about a disk change or a pending close.
  notice(t, d, closing = false) {
    const act = (id, label, action, primary) => h_flex().id(id).h(24).px(10).flex_none().items_center().rounded(6).cursor_pointer()
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised).text_color(primary ? t.solid_foreground : t.foreground)
      .text_size(12).hover(s => s.opacity(0.88)).on_click((_e, cx) => { action(cx); cx.notify(); }).child(label);
    const row = (text, ...actions) => h_flex().id(closing ? `fe-close-notice-${d.n}` : `fe-notice-${d.n}`).flex_none().min_h(38).px(12).py(6).gap(8).items_center().border_b(1).border_color(t.border).bg(t.surface)
      .child(div().flex_1().min_w(0).text_size(12.5).text_color(t.foreground).child(text)).children(actions);
    if (closing) {
      const cancel = act(`fe-n-cancel-${d.n}`, "Cancel", () => this.cancelClose());
      if (d.saving) return row(`Saving “${d.name}”…`, cancel);
      if (!d.dirty) return row(`Close “${d.name}”?`, cancel, act(`fe-n-close-${d.n}`, "Close", () => this.advanceClose(), true));
      const discard = act(`fe-n-discard-${d.n}`, "Discard", () => this.advanceClose(d));
      if (!d.state || d.readonly || d.notice === "changed") return row(`“${d.name}” has unsaved changes.`, cancel, discard);
      return row(`“${d.name}” has unsaved changes.`, cancel, discard, act(`fe-n-save-${d.n}`, "Save", cx => this.save(d, cx), true));
    }
    if (d.notice === "changed") return row("This file changed on disk while it was being edited here.",
      act(`fe-n-theirs-${d.n}`, "Load the file", cx => {
        this.take(d, d.disk, cx);
        if (!d.dirty && this.closing?.files.includes(d)) this.advanceClose();
      }),
      // What is on disk now is what a save may replace.
      act(`fe-n-mine-${d.n}`, "Keep my text", () => { d.base = d.disk; d.disk = null; d.notice = null; d.dirty = d.text !== d.base; this.store(); this.focus(); }, true));
    if (d.notice === "gone") return row("This file is no longer on disk: it was moved or deleted. Saving writes it again.",
      act(`fe-n-ok-${d.n}`, "OK", () => { d.notice = null; this.focus(); }));
    return null;
  }

  // The pane became the focused one (its header was clicked, `pane.focus`): Herdr gives a mod
  // pane no keyboard by that, so it is taken here. A moment later, and not from a find field,
  // which a click may just have given it.
  arrived(cx) {
    const me = panes().find(p => p.mod === MOD && p.tab === this.tab);
    const focused = Boolean(me?.focused);
    // Not just after a file asked for with `keep` (load()): Files keeps the keyboard then.
    const kept = () => Date.now() - (this.keptAt ?? 0) < KEEP_FOR;
    if (focused && !this.wasFocused && !kept()) cx.timer.after(REFOCUS_SOON, () => { if (!this.finding(this.cur) && !kept()) this.focus(); });
    this.wasFocused = focused;
  }

  // A key went down in the text of `d` and no binding took it: it is about to be typed. Over a
  // selection, a character that opens a pair wraps the selection instead (edit.js).
  typed(d, e, cx) {
    const m = e.modifiers ?? {}, ch = e.key_char;
    if (!ch || ch.length !== 1 || m.control || m.alt || m.platform || m.function) return;
    if (!d.state || d.readonly || d.preview || d.side.find.focused) return;
    if (!this.apply(d, edit.surround(d.text, d.state.selected_range(), ch, d.markdown))) return;
    cx.stop_propagation();
    cx.notify();
  }

  // Herdr does the native hit test and places the caret, including on wrapped
  // lines. Read it after the mouse dispatch instead of guessing from pixels.
  sourceLink(d, e, cx) {
    const press = this.linkPress;
    this.linkPress = null;
    if (press?.doc !== d || !linkModifier(e) || Math.hypot(e.position.x - press.x, e.position.y - press.y) > 5) return;
    cx.spawn(async cx => {
      await step(cx);
      if (!this.docs.includes(d) || !this.shown(d) || d.preview || !d.state) return;
      const selection = d.state.selected_range();
      if (selection.start !== selection.end) return; // a drag is not a link click
      const url = edit.urlAt(d.text, selection);
      if (url) openWeb(url, cx);
    });
  }

  // The pointer moved, anywhere in the window: the line between the sides follows it while it
  // is dragged, and so does a tab that was pressed. `e`'s positions are against the pane's box.
  // A drag whose release was not seen (outside the window) ends at the first move with no
  // button down.
  pointer(e, cx) {
    const held = e.pressed_button === "left", p = e.local_position, box = e.bounds;
    const drag = this.mediaDrag;
    if (drag) {
      if (!held || this.doc() !== drag.doc || !zoomable(drag.doc)) {
        this.mediaDrag = null; cx.notify(); return;
      }
      const zoom = settings().zoom || 1;
      if (this.panMedia(drag.doc, mediaLayout(drag.doc), drag.panX + (e.position.x - drag.x) / zoom,
        drag.panY + (e.position.y - drag.y) / zoom)) cx.notify();
      return;
    }
    if (this.sizing) {
      if (!held || !this.split) { this.sizing = false; this.store(); cx.notify(); return; }
      if (!p || !box?.width || !box.height) return;
      const ratio = share(this.split.dir === "down" ? p.y / box.height : p.x / box.width);
      if (Math.abs(ratio - this.split.ratio) < 0.002) return;
      this.split.ratio = ratio;
      cx.notify();
      return;
    }
    const g = this.drag;
    if (!g) return;
    if (!held || !this.docs.includes(g.doc)) { this.drag = null; if (g.moving) cx.notify(); return; }
    if (!g.moving && Math.hypot(e.position.x - g.x, e.position.y - g.y) < DRAG_FROM) return;
    if (!p || !box) return;
    const zoom = settings().zoom || 1, zone = this.zone(g.doc, p, box);
    const at = { x: p.x / zoom, y: p.y / zoom };
    // Drawn again when the tab would land somewhere else, or its name has some way to go.
    if (g.moving && zone?.key === g.zone?.key && g.at && Math.hypot(at.x - g.at.x, at.y - g.at.y) < 3) return;
    g.moving = true; g.zone = zone; g.at = at;
    cx.notify();
  }

  // Where the dragged tab `d` would land, with the pointer at `p` in the pane's box. Over a
  // strip, between two of its tabs (`at`, `gap`: edit.tabSlot(); `mark`: where the line that
  // shows it goes, in the pane's px at zoom 1): its own side's or the other's, where a page
  // beside never goes. Elsewhere, with two sides, on the other one; with one, on a new side at
  // the edge the pointer is near (not the only tab: send()). null: nowhere. The rest of its own
  // side, its own place in its strip and outside the pane take none.
  zone(d, p, box) {
    if (p.x < 0 || p.y < 0 || p.x > box.width || p.y > box.height) return null;
    const x = p.x / box.width, y = p.y / box.height;
    const over = this.overStrip(p, box);
    if (over !== undefined) {
      if (!over || (d.of && over.side !== d.side)) return null;
      const slot = edit.tabSlot(this.of(over.side), d, over.gap);
      if (!slot) return null;
      const edge = over.left + edit.tabEdge(slot.gap, over.widths, TAB_SPACE) - over.scrolled - TAB_SPACE;
      const mark = { x: Math.max(over.left - TAB_SPACE, Math.min(over.right, edge)), y: over.top };
      return { key: `tab-${over.side.k}-${slot.at}`, side: over.side, gap: over.gap, at: slot.at, mark };
    }
    if (d.of) return null;
    if (this.split) {
      const side = this.sides[(this.split.dir === "down" ? y : x) < this.split.ratio ? 0 : 1];
      return side === d.side ? null : { key: "across", side };
    }
    if (this.of(d.side).length < 2 || p.y < STRIP * (settings().zoom || 1)) return null;
    const [edge, far] = [["left", x], ["right", 1 - x], ["up", y], ["down", 1 - y]].sort((a, b) => a[1] - b[1])[0];
    return far < EDGE ? { key: edge, edge } : null;
  }

  // The strip the pointer is over, at `p` in the pane's box (`box`): its side, and the gap of its
  // tabs the pointer is at (edit.tabGap()), with what draws the line there: where its row of
  // tabs starts and ends (`left`, `right`) and its top (`top`), in the pane's px at zoom 1, how
  // far the row is scrolled and its tabs' widths. undefined: over no strip. null: over one whose
  // tabs are not all measured yet. A side's place in the pane is worked out as render() lays the
  // sides out, its strip is its first row, and its tabs start STRIP_PAD in. Widths come from each
  // tab's on_size_change, the scroll from the row's handle (side.scroll).
  overStrip(p, box) {
    const zoom = settings().zoom || 1, down = this.split?.dir === "down", r = this.split?.ratio ?? 1;
    for (const [i, side] of this.sides.entries()) {
      const sx = i && !down ? r * box.width : 0, sy = i && down ? r * box.height : 0;
      const width = !this.split || down ? box.width : i ? box.width - sx : r * box.width;
      if (p.x < sx || p.x >= sx + width || p.y < sy || p.y >= sy + STRIP * zoom) continue;
      const widths = this.of(side).map(o => o.tabWidth);
      if (widths.some(w => !(w > 0))) return null;
      const scrolled = side.scroll?.offset?.().x || 0, view = side.scroll?.viewport_size?.().width || Infinity;
      const left = sx / zoom + STRIP_PAD, right = Math.min(left + view, (sx + width) / zoom);
      const x = Math.max(scrolled, Math.min(scrolled + view, p.x / zoom - left + scrolled));
      return { side, gap: edit.tabGap(x, widths, TAB_SPACE), widths, scrolled, left, right, top: sy / zoom };
    }
    return undefined;
  }

  // The tab `d` goes to the gap `gap` of `side`'s strip (edit.tabSlot()): another place in its
  // own, or the other side's, where send() takes it. Which tab its side shows stays the same.
  moveTab(d, side, gap, cx) {
    if (!this.docs.includes(d) || !this.sides.includes(side)) return;
    if (side !== d.side) return this.send(d, null, cx, false, gap);
    const strip = this.of(side), slot = edit.tabSlot(strip, d, gap);
    if (!slot) return;
    this.docs = edit.moveTab(this.docs, d, strip.filter(o => o !== d), slot.at);
    this.labels = null;
    this.store();
  }

  // The button went up, anywhere in the window: a dragged tab lands where it was aimed.
  released(cx) {
    if (this.mediaDrag) { this.mediaDrag = null; cx.notify(); return; }
    if (this.sizing) { this.sizing = false; this.store(); cx.notify(); return; }
    const g = this.drag;
    this.drag = null;
    if (!g?.moving) return;
    const z = g.zone;
    if (z?.mark) this.moveTab(g.doc, z.side, z.gap, cx);
    else if (z && this.docs.includes(g.doc)) {
      this.send(g.doc, z.edge === "up" || z.edge === "down" ? "down" : "right", cx, z.edge === "left" || z.edge === "up");
    }
    cx.notify();
  }

  // What shows a drag is under way, over the pane: the tab's name beside the pointer from its
  // first move on, and where it would land, lit, with what the drop does.
  dragged(t) {
    const g = this.drag;
    if (!g?.moving || !g.at) return [];
    const out = [], z = g.zone, r = this.split?.ratio ?? 0.5, pct = n => `${n * 100}%`;
    // Between two tabs of a strip: a line in the gap, as tall as a tab.
    if (z?.mark) out.push(div().absolute().left(z.mark.x).top(z.mark.y + (STRIP - 1 - TAB_HEIGHT) / 2).w(TAB_SPACE).h(TAB_HEIGHT).rounded(1).bg(t.accent));
    else if (z) {
      const first = z.side === this.sides[0], down = this.split?.dir === "down";
      // left, top, width, height: shares of the pane.
      const box = z.side ? (down ? [0, first ? 0 : r, 1, first ? r : 1 - r] : [first ? 0 : r, 0, first ? r : 1 - r, 1])
        : { left: [0, 0, 0.5, 1], right: [0.5, 0, 0.5, 1], up: [0, 0, 1, 0.5], down: [0, 0.5, 1, 0.5] }[z.edge];
      out.push(div().absolute().left(pct(box[0])).top(pct(box[1])).w(pct(box[2])).h(pct(box[3])).p(4)
        .child(h_flex().size_full().items_center().justify_center().rounded(8).border(2).border_color(t.accent).bg(tint(t.accent, "26"))
          .child(div().px(10).py(5).rounded(6).bg(t.popover).border(1).border_color(t.border).text_size(12).text_color(t.foreground)
            .child(z.side ? "Move here" : SPLIT_SAYS[z.edge]))));
    }
    out.push(h_flex().absolute().left(g.at.x + 12).top(g.at.y + 14).h(24).px(8).gap(6).items_center().rounded(6)
      .bg(t.popover).border(1).border_color(z ? t.accent : t.border).text_size(12).text_color(t.foreground)
      .when(Boolean(g.doc.of), el => el.child(div().text_color(t.dim).child("Preview")))
      .child(g.doc.name));
    return out;
  }

  // One side: its tabs, the rows over the file it shows, the file, and the status bar.
  // `narrow`: its buttons go under its tabs. `veil`: how much it fades while the keyboard is
  // on the other side, as the panes around do.
  sideView(t, side, narrow, veil, cx) {
    const d = this.doc(side), k = side.k;
    // Keep the last size for drawing, but a returning PDF must measure its frame again.
    if (side.measuredPdf !== d || d?.mediaError) side.measuredPdf = null;
    if (d?.needsLook) {
      d.needsLook = false;
      cx.spawn(async cx => { await step(cx); if (this.docs.includes(d)) { this.look(d, cx); this.head(d, cx); } });
    }
    const empty = text => v_flex().id(`fe-empty-${k}`).flex_1().min_h(0).items_center().justify_center().p(24).text_size(13).text_color(t.dim)
      .on_mouse_down("left", () => this.handle.focus()).child(text);
    const acts = this.acts(t, side, d);
    return v_flex().id(`fe-side-${k}`).relative().min_w(0).min_h(0)
      // A press anywhere on a side brings the keyboard's commands to it.
      .on_mouse_down("left", (_e, cx) => { if (this.cur !== side) { this.enter(side); cx.notify(); } })
      // A mouse's side buttons go through the strip's tabs.
      .on_mouse_down("back", (_e, cx) => { this.cycle(-1, cx, side); cx.notify(); })
      .on_mouse_down("forward", (_e, cx) => { this.cycle(1, cx, side); cx.notify(); })
      .child(this.strip(t, side, narrow ? [] : acts))
      .when(narrow && acts.length > 0, el => el.child(h_flex().id(`fe-acts-${k}`).h(30).flex_none().px(6).gap(2).items_center().justify_end()
        .border_b(1).border_color(t.border).overflow_hidden().children(acts)))
      .when(Boolean(d?.state && d.markdown && !d.preview && !d.readonly), el => el.child(this.tools(t, side)))
      .when(Boolean(side.find.open && this.findIn(d)), el => el.child(this.finder(t, side, d)))
      .when(Boolean(d?.state && d.notice), el => el.child(this.notice(t, d)))
      .when(Boolean(d && this.closing?.files[0] === d), el => el.child(this.notice(t, d, true)))
      .when(Boolean(d?.state && d.readonly), el => el.child(div().flex_none().px(12).py(5).border_b(1).border_color(t.border).text_size(11.5).text_color(t.dim).child(d.readonly)))
      .child(!d ? empty("Click a file in the Files panel to open it here")
        : d.of ? div().id(`fe-view-${d.n}`).flex_1().min_h(0).overflow_y_scrollbar().track_scroll(d.scroll).px(28).py(20)
            .on_mouse_down("left", () => this.handle.focus())
            .child(div().w_full().max_w(820).child(this.page(t, d.of, d)))
        : previews.binary(d.kind) || (d.preview && d.state && d.kind !== "markdown") ? this.previewContent(t, d, empty, cx)
        : !d.state ? empty(d.error ?? "Loading…")
        : d.preview ? div().id(`fe-view-${d.n}`).flex_1().min_h(0).overflow_y_scrollbar().track_scroll(d.scroll).px(28).py(20)
            .on_mouse_down("left", () => this.handle.focus())
            .child(div().w_full().max_w(820).child(this.page(t, d)))
        : h_flex().flex_1().min_h(0).items_stretch()
            .child(v_flex().id(`fe-text-${d.n}`).flex_1().min_w(0).min_h(0).on_key_down((e, cx) => this.typed(d, e, cx))
              .on_mouse_down("left", e => {
                this.linkPress = linkModifier(e) && e.click_count === 1 ? { doc: d, x: e.position.x, y: e.position.y } : null;
              })
              .on_mouse_up("left", (e, cx) => this.sourceLink(d, e, cx))
              .child(Editor.new(d.state).font_family(settings().font_family).text_size(textSize()).flex_1().min_h(0)))
            .when(d.head !== null, el => el.child(this.ruler(t, d))))
      .when(Boolean(d), el => el.child(this.statusBar(t, d.of ?? d, d.n)))
      // No id: presses go through it to the side.
      .when(veil > 0, el => el.child(div().absolute().inset_0().bg(tint(t.background, Math.round(veil * 255).toString(16).padStart(2, "0")))));
  }

  // HERDR ko: 이 창이 지금 있는 탭입니다. 새 탭으로 연 창은 props 에 탭이 없고, 창을 다른 탭으로 옮기면 props 의 탭이 낡습니다.
  locate() {
    const pane = herdrHost.paneId?.(), tab = pane ? panes().find(p => p.pane === pane)?.tab : null;
    if (!tab || tab === this.tab) return;
    this.left = this.tab;
    this.tab = tab;
    this.told = null;
  }

  render(cx) {
    if (this.menu) return this.renderTabMenu();
    this.locate();
    fieldKeys.watch(MOD, cx);
    this.requests(cx);
    this.arrived(cx);
    this.tell(cx);
    for (const side of this.sides) this.keepFinding(side, cx);
    const t = theme(), g = this.csvDrag?.doc;
    if (g && !(this.docs.includes(g) && this.shown(g) && (g.kind === "sheet" || (g.kind === "csv" && g.preview)))) this.csvDrag = null;
    const panning = this.mediaDrag?.doc;
    if (panning && (this.doc() !== panning || !zoomable(panning) || !mediaLayout(panning).canPan)) this.mediaDrag = null;
    const two = this.sides.length > 1, down = this.split?.dir === "down", ratio = this.split?.ratio ?? 1;
    // A side fades like a pane that is not in use, while the keyboard is in this pane: Herdr
    // fades the whole pane when it is not.
    const veil = two && this.wasFocused ? Math.min(1, veilOf(layout())) : 0;
    const wide = i => (this.size?.width ?? Infinity) * (down || !two ? 1 : i ? 1 - ratio : ratio);
    const part = (side, i) => {
      const el = this.sideView(t, side, two && wide(i) < NARROW, side === this.cur ? 0 : veil, cx);
      if (!two || i) return el.flex_1();
      const first = down ? el.h(`${ratio * 100}%`).border_b(1) : el.w(`${ratio * 100}%`).border_r(1);
      return first.flex_none().border_color(t.border);
    };
    return div().id("file-editor").relative().size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.previewKey(e, cx))
      .on_size_change((size, cx) => {
        const zoom = settings().zoom || 1;
        this.size = { width: size.width / zoom, height: size.height / zoom };
        cx.notify();
      })
      .on_window_mouse_move((e, cx) => this.pointer(e, cx))
      .on_window_mouse_up("left", (_e, cx) => this.released(cx))
      .child((down ? v_flex() : h_flex()).size_full().min_h(0).items_stretch().children(this.sides.map(part)))
      // The line between the sides, to drag: over them, a few px into the second. Twice
      // pressed, they share the pane evenly.
      .when(two, el => {
        const grip = div().id("fe-split-grip").absolute().hover(s => s.bg(tint(t.accent, "80")))
          .when(this.sizing, grip => grip.bg(tint(t.accent, "80")))
          .tooltip("Drag to resize · double-click to share evenly")
          .on_mouse_down("left", (e, cx) => {
            cx.stop_propagation();
            this.mediaDrag = null;
            if (e.click_count === 2) { this.sizing = false; this.split.ratio = 0.5; this.store(); } else this.sizing = true;
            cx.notify();
          });
        return el.child(down ? grip.left(0).right(0).top(`${ratio * 100}%`).h(5).cursor_row_resize()
          : grip.top(0).bottom(0).left(`${ratio * 100}%`).w(5).cursor_col_resize());
      })
      .children(this.dragged(t));
  }
}

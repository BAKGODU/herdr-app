// HERDR 한국어 판: 엑셀 · CSV 미리보기의 표가 모든 행을 한 목록으로 이어 보이는지 봅니다.
// 대상은 defaults/mods/file-editor/preview.js 의 grid 와 main.js 의 csvRowAt · csvScrollTo · csvScreen 입니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

// preview.js 는 앱의 herdr 모듈을 가져오므로, 가져오는 줄을 빼고 표 함수만 꺼냅니다.
const preview = await readFile(new URL("../defaults/mods/file-editor/preview.js", import.meta.url), "utf8");
const { grid, CSV_ROWS, CSV_COLS } = new Function(`${preview.replace(/^import [\s\S]*?;$/gm, "").replace(/^export /gm, "")}\nreturn { grid, CSV_ROWS, CSV_COLS };`)();
const source = await readFile(new URL("../defaults/mods/file-editor/main.js", import.meta.url), "utf8");
const method = (name: string) => source.match(new RegExp(`^  ${name}\\([^\\n]*\\{\\n[\\s\\S]*?^  \\}$`, "m"))![0];

const sheet = (count: number) => ({
  rows: Array.from({ length: count }, (_, i) => [`${i + 1}번`, i === count - 1 ? "끝" : ""]),
  heights: [[120, 40]],
});

test("a sheet reaches its last row and reads each block of rows once", () => {
  const prepared: number[] = [];
  const table = grid({ sheet: sheet(166), xfs: [] }, 0, (_rows: unknown, n: number) => { prepared.push(n); });
  expect(table.rowCount).toBe(166);
  expect(prepared).toEqual([]);
  expect(table.row(165).cells.map((cell: any) => cell.display)).toEqual(["166번", "끝"]);
  table.row(160);
  expect(prepared).toEqual([Math.floor(165 / CSV_ROWS)]);
  expect(table.row(0).cells[0].display).toBe("1번");
  expect(table.row(166)).toBeUndefined();
  expect(table.row(-1)).toBeUndefined();
  expect(table.texts(CSV_ROWS)).toEqual([`${CSV_ROWS + 1}번`, ""]);
  expect([table.height(120), table.height(0)]).toEqual([40, null]);
});

test("a CSV keeps every row, its place in the text and the column page", () => {
  const wide = Array.from({ length: CSV_COLS + 2 }, (_, i) => `c${i}`).join(",");
  const text = [wide, ...Array.from({ length: 200 }, (_, i) => `${i},"두 줄\n${i}"`)].join("\n");
  const table = grid({ text });
  expect(table.rowCount).toBe(201);
  const cell = table.row(200).cells[1];
  expect(cell.display).toBe("두 줄\n199");
  expect(text.slice(cell.start, cell.end)).toBe('"두 줄\n199"');
  expect(grid({ text }, 1).row(0).cells.map((cell: any) => cell.display)).toEqual([`c${CSV_COLS}`, `c${CSV_COLS + 1}`]);
});

const Table = new Function("CSV_ROW", `return class { ${["csvRowAt", "csvScrollTo", "csvScreen"].map(method).join("\n")} };`)(27);
function scroller(sizes: number | number[], count: number, view = 300) {
  let y = 0;
  const at = (i: number) => Array.isArray(sizes) ? sizes[i] : sizes, all = Array.from({ length: count }, (_, i) => at(i)).reduce((a, b) => a + b, 0);
  const d = { csv: { rowCount: count }, csvSizes: sizes, csvScroll: {
    offset: () => ({ y }), viewport_size: () => ({ height: view }),
    scroll_to_item(row: number, how: string) {
      expect(how).toBe("center");
      let from = 0;
      for (let i = 0; i < row; i++) from += at(i);
      y = Math.max(0, Math.min(all - view, from + at(row) / 2 - view / 2));
    },
  } };
  return { table: new Table(), d, y: () => y, end: all - view };
}

test("scrolling to a place reports where the list will be, half a row off at most", () => {
  const sizes = Array.from({ length: 400 }, (_, i) => i % 7 ? 27 : 180);
  const { table, d, y, end } = scroller(sizes, 400);
  for (const want of [0, 50, 1234, 5000, 9999, end, 1e9, Infinity, -5]) {
    expect(table.csvScrollTo(d, want)).toBe(y());
    expect(Math.abs(y() - Math.min(Math.max(0, want), end))).toBeLessThanOrEqual(90);
  }
});

test("a page down then up comes back, and the ends stop", () => {
  for (const sizes of [27, Array.from({ length: 400 }, () => 27)]) {
    const { table, d, y, end } = scroller(sizes, 400);
    table.csvScreen(d, 1);
    expect(Math.abs(y() - 273)).toBeLessThanOrEqual(14);
    expect(table.csvRowAt(d, y())).toBeGreaterThanOrEqual(9);
    table.csvScreen(d, -1);
    expect(y()).toBe(0);
    table.csvScrollTo(d, Infinity);
    table.csvScreen(d, 1);
    expect(y()).toBe(end);
  }
});

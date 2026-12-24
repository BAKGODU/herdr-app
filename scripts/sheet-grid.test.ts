// HERDR 한국어 판: 엑셀 · CSV 미리보기의 표가 모든 행을 한 목록으로 이어 보이는지 봅니다.
// 대상은 defaults/mods/file-editor/preview.js 의 grid 와 main.js 의 csvRowAt · csvScrollTo · csvScreen 입니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

// preview.js 는 앱의 herdr 모듈을 가져오므로, 가져오는 줄을 빼고 표 함수만 꺼냅니다.
const preview = await readFile(new URL("../defaults/mods/file-editor/preview.js", import.meta.url), "utf8");
const { grid, CSV_ROWS, CSV_COLS, CSV_CELL } = new Function(`${preview.replace(/^import [\s\S]*?;$/gm, "").replace(/^export /gm, "")}\nreturn { grid, CSV_ROWS, CSV_COLS, CSV_CELL };`)();
const source = await readFile(new URL("../defaults/mods/file-editor/main.js", import.meta.url), "utf8");
const method = (name: string) => source.match(new RegExp(`^  ${name}\\([^\\n]*\\{\\n[\\s\\S]*?^  \\}$`, "m"))![0];

const sheet = (count: number) => ({
  rows: Array.from({ length: count }, (_, i) => [`${i + 1}번`, i === count - 1 ? "끝" : ""]),
  heights: [[120, 40]],
});

test("a sheet reaches its last row and prepares each row once", () => {
  const prepared: number[] = [];
  const table = grid({ sheet: sheet(166), xfs: [] }, 0, (_row: unknown, i: number) => { prepared.push(i); });
  expect(table.rowCount).toBe(166);
  expect(prepared).toEqual([]);
  expect(table.row(165).cells.map((cell: any) => cell.display)).toEqual(["166번", "끝"]);
  table.row(165);
  expect(prepared).toEqual([165]);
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

// 글을 CSV 규칙대로 나눈 결과입니다: 행마다 칸의 원문(start~end)과 보이는 글.
const read = (text: string, page = 0) => {
  const table = grid({ text }, page);
  return { ...table, cells: Array.from({ length: table.rowCount }, (_, i) => table.row(i).cells.map((cell: any) => [text.slice(cell.start, cell.end), cell.display])) };
};
const shown = (text: string) => read(text).cells.map(row => row.map(([, display]: string[]) => display));

test("CSV quotes, line endings and separators are read as written", () => {
  expect(shown('a,"b ""q"", c",d\r\n"1\n2",,\r끝')).toEqual([["a", 'b "q", c', "d"], ["1\n2", "", ""], ["끝"]]);
  expect(read('a,"b ""q""",c').cells[0][1]).toEqual(['"b ""q"""', 'b "q"']);
  // 따옴표가 칸 가운데에 있으면 글자이고, 닫은 뒤의 글은 그 칸에 이어집니다.
  expect(shown('5" 판,x\n"가"나,y')).toEqual([['5" 판', "x"], ["가나", "y"]]);
  expect(shown("\uFEFFa;b\n\n1;2;\n")).toEqual([["a", "b"], [""], ["1", "2", ""]]);
  expect(shown('"a,b"\tc\nd')).toEqual([["a,b", "c"], ["d"]]);
  expect(shown("")).toEqual([]);
  const open = read('a,b\n"닫지 않음,\nc');
  expect([open.unclosed, open.rowCount, open.columns, open.cells[1][0][1]]).toEqual([true, 2, 2, "닫지 않음,\nc"]);
  expect(read('"a","b"\n').unclosed).toBe(false);
});

test("a CSV reads a row only when it is seen, and is counted once", () => {
  const long = "가".repeat(CSV_CELL + 1), text = `${Array.from({ length: 300 }, (_, i) => `${i},"${i % 2 ? "한 줄" : "두\n줄"}"`).join("\n")}\n${long},끝`;
  const prepared: number[] = [], table = grid({ text }, 0, (_row: unknown, i: number) => { prepared.push(i); });
  expect([table.rowCount, table.columns, table.clipped]).toEqual([301, 2, false]);
  expect(table.all(299)).toEqual(["299", "한 줄"]);
  expect([table.tall(0), table.tall(1), table.tall(300)]).toEqual([true, false, false]);
  expect(prepared).toEqual([]);
  // 긴 칸은 잘라 보이고, 자른 칸이 있는 묶음을 읽은 뒤에 알립니다.
  expect(table.row(300).cells[0].display.length).toBe(CSV_CELL);
  expect([table.clipped, prepared]).toEqual([true, [300]]);
  // 여러 줄인 칸이 있거나 글자가 많은 묶음은 칸마다 세어 봐야 합니다.
  expect([table.small(0, 1e6), table.small(6, 1e6), table.small(6, 100)]).toEqual([false, true, false]);
  expect(grid({ text, index: table.index }).index).toBe(table.index);
  expect(grid({ text: "다른 글", index: table.index }).rowCount).toBe(1);
  expect(grid({ sheet: { csv: "a;b,c" } }).row(0).cells.map((cell: any) => cell.display)).toEqual(["a;b", "c"]);
});

test("a row whose preparing was cut off is prepared again", () => {
  let cut = true;
  const table = grid({ text: "가\n나" }, 0, (row: any, i: number) => {
    if (i === 1 && cut) throw new Error("interrupted");
    row.cells[0].lines = [row.cells[0].display];
  });
  expect(table.row(0).cells[0].lines).toEqual(["가"]);
  expect(() => table.row(1)).toThrow("interrupted");
  cut = false;
  expect(table.row(1).cells[0].lines).toEqual(["나"]);
});

const Table = new Function("CSV_ROW", `return class { ${["csvRowAt", "csvScrollTo", "csvScreen"].map(method).join("\n")} };`)(27);
function scroller(sizes: number | number[], count: number, view = 300) {
  let y = 0;
  const at = (i: number) => Array.isArray(sizes) ? sizes[i] : sizes, all = Array.from({ length: count }, (_, i) => at(i)).reduce((a, b) => a + b, 0);
  const d = { csv: { rowCount: count }, csvSizes: sizes, csvScroll: {
    offset: () => ({ y }), viewport_size: () => ({ height: view }),
    set_offset(to: { y: number }) { y = Math.max(0, Math.min(all - view, to.y)); },
  } };
  return { table: new Table(), d, y: () => y, end: all - view };
}

test("scrolling to a place reports where the list will be", () => {
  const sizes = Array.from({ length: 400 }, (_, i) => i % 7 ? 27 : 180);
  const { table, d, y, end } = scroller(sizes, 400);
  for (const want of [0, 50, 1234, 5000, 9999, end, 1e9, Infinity, -5]) {
    expect(table.csvScrollTo(d, want)).toBe(y());
    expect(y()).toBe(Math.min(Math.max(0, want), end));
  }
});

test("a page down then up comes back, and the ends stop", () => {
  for (const sizes of [27, Array.from({ length: 400 }, () => 27)]) {
    const { table, d, y, end } = scroller(sizes, 400);
    table.csvScreen(d, 1);
    expect(y()).toBe(273);
    expect(table.csvRowAt(d, y())).toBe(10);
    table.csvScreen(d, -1);
    expect(y()).toBe(0);
    table.csvScrollTo(d, Infinity);
    table.csvScreen(d, 1);
    expect(y()).toBe(end);
  }
});

const constant = (name: string) => source.match(new RegExp(`^const ${name} = [\\s\\S]*?^\\};$`, "m"))![0];
const { cellLines, cellFlow } = new Function(`${constant("cellLines")}\n${constant("cellFlow")}\nreturn { cellLines, cellFlow };`)();
const flow = (runs: [string, boolean][] | null, cell: object = {}, cap = [1000, 100]) =>
  cellFlow(cellLines({ display: (runs ?? [["글", false]]).map(([text]) => text).join(""), runs: runs ?? undefined, ...cell }, cap));

test("a wrapped cell keeps which parts of its text are bold", () => {
  const { text, bold, lines } = flow([["앞 ", false], ["Identity\nStandard", true], [" 뒤\n끝", false]]);
  expect(text).toBe("앞 Identity\nStandard 뒤\n끝");
  expect(bold.map(([from, to]: number[]) => text.slice(from, to))).toEqual(["Identity\nStandard"]);
  expect(lines.map(([from, length]: number[]) => text.slice(from, from + length))).toEqual(["앞 Identity", "Standard 뒤", "끝"]);
  // 떨어져 있는 굵은 글은 따로, 칸 전체가 굵거나 하나도 굵지 않으면 범위 없이 둡니다.
  expect(flow([["가", true], [" 나 ", false], ["다", true]]).bold).toEqual([[0, 1], [4, 5]]);
  expect(flow([["가", true], ["\n\n", false], ["나", true]]).bold).toBe(true);
  expect(flow(null, { bold: true }).bold).toBe(true);
  expect(flow(null).bold).toBe(false);
  // 길어서 자른 칸의 … 는 굵지 않습니다.
  expect(flow([["가나다라", true]], {}, [2, 100])).toEqual({ text: "가나…", bold: [[0, 2]], lines: [[0, 3]] });
});

test("no row is at a place until the table has been drawn once", () => {
  const view = new Function(`return ({ ${method("csvRowAt")} });`)();
  const d: any = { csv: { rowCount: 3 } };
  expect(view.csvRowAt(d, 0)).toBeNull();
  d.csvSizes = 20;
  expect([view.csvRowAt(d, 45), view.csvRowAt(d, 60)]).toEqual([2, null]);
  d.csvSizes = [20, 60, 20];
  expect([view.csvRowAt(d, 45), view.csvRowAt(d, 85), view.csvRowAt(d, -1)]).toEqual([1, 2, null]);
});

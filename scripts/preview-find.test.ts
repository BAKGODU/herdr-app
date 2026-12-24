// HERDR 한국어 판: 글 편집기가 아닌 미리보기(표 · 쪽 그림 · 글만 보이는 문서)에서 찾는 도구를 봅니다.
// 대상은 defaults/mods/file-editor/find.js 와 documents.js 의 bboxPages 입니다. 윈도우에서 쪽의 글 자리를 읽는 것(pdf.js)은 preview-windows.test.ts 가 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";
import * as finding from "../defaults/mods/file-editor/find.js";
import { find, matcher } from "../defaults/mods/file-editor/edit.js";

const all = (start: any) => { const s = finding.scan(start); while (!s.run(Infinity)); return s; };
const table = (rows: any[][]) => ({ count: () => rows.length, texts: (row: number) => rows[row] });
const cells = (tables: any[], query: string, o = {}) => all((add: any) => finding.findCells(tables, query, o, add));
const pages = (list: any[], query: string, o = {}) => all((add: any) => finding.findPages(list, () => true, query, o, add));

test("a table is searched in every sheet, row and cell, in reading order", () => {
  const s = cells([table([["Name", null], ["침투 테스트\n침투 결과", 6.2]]), table([["x"], ["침투"]])], "침투");
  expect(s.matches).toEqual([{ sheet: 0, row: 1, col: 0, start: 0, end: 2 }, { sheet: 0, row: 1, col: 0, start: 7, end: 9 }, { sheet: 1, row: 1, col: 0, start: 0, end: 2 }]);
  expect(s.byPlace.get("0:1:0")).toHaveLength(2);
  expect(cells([table([["Name", null], ["", 6.2]])], "6.2").matches).toEqual([{ sheet: 0, row: 1, col: 1, start: 0, end: 3 }]);
  expect(cells([table([["Name"]])], "name").matches).toHaveLength(1);
  expect(cells([table([["Name"]])], "name", { cs: true }).matches).toHaveLength(0);
  expect(cells([table([["a.b", "aXb"]])], "a.b").matches).toHaveLength(1);
  expect(cells([table([["a.b", "aXb"]])], "a.b", { regex: true }).matches).toHaveLength(2);
});

test("a long search goes on in slices, and stops at the most the text search shows", () => {
  const rows = Array.from({ length: 5000 }, () => ["aaaaaaaaaa"]);
  const s = finding.scan((add: any) => finding.findCells([table(rows)], "a", {}, add));
  expect(s.run(0)).toBe(false);
  expect(s.matches.length).toBe(10);
  while (!s.run(Infinity));
  expect(s.matches.length).toBe(find("a".repeat(50000), "a", {}).matches.length);
});

test("pages that are still being read are waited for", () => {
  const list: any[] = [{ text: "가나" }];
  let ended = false;
  const s = finding.scan((add: any) => finding.findPages(list, () => ended, "가", {}, add));
  expect([s.run(Infinity), s.waiting, s.matches.length]).toEqual([false, true, 1]);
  list.push({ text: "나가" });
  expect([s.run(Infinity), s.matches.length]).toEqual([false, 2]);
  ended = true;
  expect([s.run(Infinity), s.waiting]).toEqual([true, false]);
  expect(s.matches[1]).toEqual({ page: 2, start: 1, end: 2 });
});

test("text that goes on in the next line of a page is one match", () => {
  const page = finding.pageOf([[["침투", 0.1, 0.1, 0.2, 0.12], ["테스", 0.21, 0.1, 0.3, 0.12]], [["트는", 0.1, 0.13, 0.2, 0.15], ["the", 0.3, 0.13, 0.4, 0.15]], [["quick", 0.1, 0.16, 0.2, 0.18]]]);
  expect(page.text).toBe("침투 테스\n트는 the\nquick");
  const [match] = pages([page], "침투 테스트").matches, two = finding.boxes(page, match);
  expect(two).toHaveLength(2);
  expect(two[0]).toEqual({ x0: 0.1, y0: 0.1, x1: 0.3, y1: 0.12 });
  expect(two[1].x1).toBeCloseTo(0.15);
  expect(pages([page], "the quick").matches).toHaveLength(1);
  expect(pages([page], "thequick").matches).toHaveLength(0);
  expect(pages([page], "테스트", { regex: true }).matches).toHaveLength(0);
});

test("words that touch are joined, and words apart get a space", () => {
  expect(finding.pageOf([[["분기", 0, 0, 1, 1], ["마다", 1, 0, 2, 1, true], ["하고", 3, 0, 4, 1, false]]]).text).toBe("분기마다 하고");
});

test("going on from a place finds the match there or after it", () => {
  const { matches } = cells([table([["a", "b", "a"], ["a"]]), table([["a"]])], "a");
  const from = (spot: any) => finding.firstFrom(matches, spot);
  expect([from({ sheet: 0, row: 0, col: 0, start: 0 }), from({ sheet: 0, row: 0, col: 1, start: 0 }), from({ sheet: 0, row: 1, col: 1, start: 0 }), from({ sheet: 1, row: 1, col: 0, start: 0 })]).toEqual([0, 1, 3, 4]);
});

test("matches are cut to the lines they are drawn in", () => {
  const text = "첫 줄\r\n둘째 줄\n셋", spans = finding.lineSpans(text);
  expect(spans.map(([from, to]: number[]) => text.slice(from, to))).toEqual(["첫 줄", "둘째 줄", "셋"]);
  const matches = [{ start: 2, end: 7 }, { start: 8, end: 9 }];
  expect(finding.within(matches, ...(spans[0] as [number, number]), matches[1])).toEqual([{ start: 2, end: 3, now: false }]);
  expect(finding.within(matches, ...(spans[1] as [number, number]), matches[1])).toEqual([{ start: 0, end: 2, now: false }, { start: 3, end: 4, now: true }]);
});

test("a plain text is drawn in parts that together are the text", () => {
  for (const text of ["", "하나", "a\n".repeat(30), Array.from({ length: 100 }, (_, i) => `${i}`).join("\n")]) expect(finding.parts(text).join("\n")).toBe(text);
  expect(finding.parts("a\n".repeat(30))).toHaveLength(3);
});

// documents.js 는 앱의 herdr 모듈을 가져오므로 함수만 꺼냅니다.
const source = await readFile(new URL("../defaults/mods/file-editor/documents.js", import.meta.url), "utf8");
const bboxPages = new Function("cleanText", "pageOf", "trimLine", `${source.match(/^export function bboxPages[\s\S]*?^}/m)![0].replace("export ", "")}\nreturn bboxPages;`)((text: string) => text, finding.pageOf, finding.trimLine);

test("Poppler's words keep their place, with the height of the letters", () => {
  const word = (text: string, x0: number, y0: number, x1: number, y1: number) => `<word xMin="${x0}" yMin="${y0}" xMax="${x1}" yMax="${y1}">${text}</word>`;
  const page = (width: number, height: number, ...lines: string[]) => `<page width="${width}" height="${height}">${lines.map(line => `<flow><block><line xMin="0">${line}</line></block></flow>`).join("")}</page>`;
  const [tall, turned] = bboxPages(`<doc>${page(600, 800, word("침투", 60, 100, 80, 125) + word("R&amp;D", 84, 100, 104, 125))}${page(600, 800, word("wide", 700, 10, 740, 22))}</doc>`);
  expect(tall.text).toBe("침투 R&D");
  const [box] = finding.boxes(tall, { start: 0, end: 2 }), high = (box.y1 - box.y0) * 800;
  expect(box.x0).toBeCloseTo(0.1);
  expect(high).toBeGreaterThan(9); expect(high).toBeLessThan(14);
  expect(box.y0 * 800).toBeGreaterThan(100); expect(box.y1 * 800).toBeLessThan(125);
  expect(turned.words[0].x1).toBeCloseTo(740 / 800); // 돌린 쪽은 폭과 높이가 바뀝니다
});

const main = await readFile(new URL("../defaults/mods/file-editor/main.js", import.meta.url), "utf8");
const method = (name: string) => main.match(new RegExp(`^  ${name}\\([^\\n]*\\{\\n[\\s\\S]*?^  \\}$`, "m"))![0];
const View = new Function("finding", "edit", "FIND_SLICE", "step", `return class { ${["search", "searchPreview", "scanOn", "keepFinding", "step"].map(method).join("\n")} };`)(finding, { matcher }, 1000, async () => {});

test("what was typed while a document was loading goes to its first match once it is there", async () => {
  const doc: any = { n: 1 }, tasks: Promise<unknown>[] = [], went: number[] = [];
  const side: any = { find: { open: true, cs: false, regex: false, matches: [], at: -1 }, query: { value: () => "보안" } };
  const cx: any = { notify() {}, sleep: async () => {}, spawn: (run: any) => { tasks.push(run(cx)); } };
  const view: any = Object.assign(new View(), {
    cur: side, doc: () => doc, findKey: () => `${doc.pages != null}`, findIn: () => doc.pages ? "pages" : "loading",
    pageWords: () => ({ pages: doc.pages, done: true }), readWords() {}, lightText() {}, indexPreviewMatches() {},
    origin: () => doc.spot ?? { page: 1, start: 0 },
    arrive(_side: any, d: any, at: number) { side.find.at = at; d.spot = side.find.matches[at]; went.push(d.spot.page); },
  });
  const draw = async () => { view.keepFinding(side, cx); while (tasks.length) await tasks.shift(); };
  const load = () => { doc.pages = [{ text: "표지" }, { text: "보안 점검" }, { text: "보안 기준" }]; };

  view.search(true, side, cx);
  await draw();
  expect(went).toEqual([]);
  load();
  await draw();
  await draw();
  expect(went).toEqual([2]);

  // 치지 않고 다른 파일로 바꾼 것이면 세기만 하고, 그 뒤 Enter 로 갑니다.
  Object.assign(side.find, { matches: [], at: -1, wait: null }); delete doc.spot; delete doc.pages; went.length = 0;
  view.search(false, side, cx);
  load();
  await draw();
  expect([went, side.find.matches.length]).toEqual([[], 2]);
  view.step(1, side, cx);
  expect(went).toEqual([2]);

  // 불러오는 동안 Enter 를 눌러도 다 불러온 뒤에 갑니다.
  Object.assign(side.find, { matches: [], at: -1, wait: null }); delete doc.spot; delete doc.pages; went.length = 0;
  view.search(false, side, cx);
  view.step(1, side, cx);
  load();
  await draw();
  expect(went).toEqual([2]);
});

// HERDR 한국어 판: 보낼 글 안의 탭 구분 표를 마크다운 표로 바꾸는 규칙(defaults/mods/chat/tsvtable.js)입니다.
import { expect, test } from "bun:test";
import { tsvTables } from "../defaults/mods/chat/tsvtable.js";

test("a copied sheet range becomes a markdown table, quoted cells included", () => {
  const tsv = '이 표준은 모두에게 적용됩니다.\tGenUI\t예시 회사은 따릅니다.\n제3자 자산도 포함합니다.\tGenUI\t대상입니다.\n모든 시스템 | 등급\tGenUI\t"• 방문자는 익명입니다.\n• MFA 를 켭니다."';
  expect(tsvTables(tsv)).toBe([
    "| 이 표준은 모두에게 적용됩니다. | GenUI | 예시 회사은 따릅니다. |",
    "| --- | --- | --- |",
    "| 제3자 자산도 포함합니다. | GenUI | 대상입니다. |",
    "| 모든 시스템 \\| 등급 | GenUI | • 방문자는 익명입니다. • MFA 를 켭니다. |",
  ].join("\n"));
});

test("text around a table stays, and the table is set apart by blank lines", () => {
  expect(tsvTables("이 표 봐 줘\na\tb\nc\td\n어때?")).toBe("이 표 봐 줘\n\n| a | b |\n| --- | --- |\n| c | d |\n\n어때?");
});

test("code, indentation, one-line rows and uneven rows stay as they are", () => {
  const go = "func main() {\n\tfmt.Println(1)\n\tfmt.Println(2)\n}";
  expect(tsvTables(go)).toBe(go);
  const fenced = "```\na\tb\nc\td\n```";
  expect(tsvTables(fenced)).toBe(fenced);
  expect(tsvTables("a\tb")).toBe("a\tb");
  expect(tsvTables("a\tb\nc\td\te")).toBe("a\tb\nc\td\te");
  expect(tsvTables("그냥 글")).toBe("그냥 글");
  expect(tsvTables('"닫히지 않은\ta\nb\tc')).toBe('"닫히지 않은\ta\nb\tc');
});

test("a whole pasted table gives its rows, and anything else gives null", async () => {
  const { tableRows, markdownTable } = await import("../defaults/mods/chat/tsvtable.js");
  expect(tableRows('a\tb\nc\t"d\ne"\n')).toEqual([["a", "b"], ["c", "d\ne"]]);
  expect(markdownTable([["a", "b"], ["c", "d\ne"]])).toBe("| a | b |\n| --- | --- |\n| c | d e |");
  for (const text of ["a\tb", "이 표 봐 줘\na\tb\nc\td", "\tx\n\ty", "a\tb\nc", "그냥 글"]) expect(tableRows(text)).toBeNull();
});

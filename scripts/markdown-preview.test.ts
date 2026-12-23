// HERDR 한국어 판: md 미리보기가 첫머리의 머리말(YAML front matter)을 떼는 법과, 뗀 뒤에도 고른 글 · 찾은 글의 자리가 맞는지 봅니다.
import { expect, test } from "bun:test";
import { scanMarkdownImages } from "../defaults/mods/file-editor/markdown-images.mjs";
const { frontMatter, markdownBlocks, markdownLinks, previewHighlights } = await import("../defaults/mods/file-editor/edit.js");

const HEAD = "---\ntitle: 배포 안내\ntags:\n- eks\n  - cdn\n# 메모\nurl: https://example.com/a\n---\n";

test("front matter is the yaml between the first two rules", () => {
  const { from, to, end } = frontMatter(HEAD + "# 제목\n");
  expect(HEAD.slice(from, to)).toBe("title: 배포 안내\ntags:\n- eks\n  - cdn\n# 메모\nurl: https://example.com/a");
  expect(end).toBe(HEAD.length);
  for (const text of ["\uFEFF---\r\na: 1\r\n---\r\n글", "---\na: 1\n...\n글", '---\n"a b": 1\n---', "---  \na:\n---\n"]) expect(frontMatter(text)).not.toBeNull();
});

test("a document that starts with a horizontal rule keeps it", () => {
  for (const text of ["", "# 제목\n---\na: 1\n---\n", "---\n---\n글", "---\n\n---\n글", "---\n글 한 줄\n---\n", "---\n참고: 글입니다\n\n다음 문단입니다\n\n---\n", "---\n# 제목\n---\n",
    "---\n- a: 1\n---\n", "---\na: 1\n글", "----\na: 1\n----\n", " ---\na: 1\n---\n", "---\nhttps://example.com\n---\n"]) expect(frontMatter(text)).toBeNull();
});

test("the preview draws front matter as a yaml block, and every block points back at the text", () => {
  const text = HEAD + "# 제목\n\n![그림](a.png)\n\n끝 https://example.com/b\n", links = markdownLinks(text), shown = links.text;
  expect(shown).toBe(text.replace("https://example.com/b", "<https://example.com/b>"));
  const blocks = markdownBlocks(shown, scanMarkdownImages);
  expect(blocks.map(block => block.type)).toEqual(["text", "text", "image", "text"]);
  expect(blocks[0].text).toBe("```yaml\n" + HEAD.slice(4, -5) + "\n```");
  for (const { type, text: own, start, end, prefixLength = 0 } of blocks) if (type === "text") expect(own.slice(prefixLength, prefixLength + end - start)).toBe(shown.slice(start, end));
  expect(shown.slice(blocks[2].start, blocks[2].end)).toBe("![그림](a.png)");
  const at = (word: string) => ({ start: text.indexOf(word), end: text.indexOf(word) + word.length });
  const lit = previewHighlights(blocks, [at("배포"), at("제목"), at("끝")], 0, 10, links);
  expect([...lit.keys()]).toEqual([blocks[0].start, blocks[1].start, blocks[3].start]);
});

test("the rest is left as it was", () => {
  expect(markdownBlocks("# 제목\n글", scanMarkdownImages)).toBeNull();
  expect(markdownBlocks("![a](a.png)\n", scanMarkdownImages)).toEqual(scanMarkdownImages("![a](a.png)\n"));
  expect(markdownBlocks("---\na: 1\n---\n", scanMarkdownImages)).toHaveLength(1);
  expect(markdownBlocks("---\na: \"```\"\n---\n", scanMarkdownImages)[0].text).toStartWith("````yaml\n");
});

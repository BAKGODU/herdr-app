// HERDR 한국어 판: 설정 검색이 제목 · 설명(원문과 번역)에 맞는 줄만 남기고, 맞는 줄이 없는 묶음은 그리지 않는지 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const source = (await readFile(new URL("../defaults/frame/settings/ui.js", import.meta.url), "utf8"))
  .replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");

function view(query: string) {
  const el = (): any => new Proxy({}, { get: (_t, m) => m === "kind" ? "el" : (..._a: any[]) => el() });
  const korean: Record<string, string> = { Theme: "테마", Font: "글꼴" };
  const { ui } = new Function("div", "svg", "v_flex", "h_flex", "translate", `${source}; return { ui };`)(el, el, el, el, (s: string) => korean[s] ?? s);
  return Object.assign(Object.create(ui), { query });
}

test("rows and groups follow the search, in English or as shown in Korean", () => {
  const v = view("테마");
  const theme = v.row({}, "Theme", "Colors of the window");
  expect(theme).not.toBeNull();
  expect(v.row({}, "Font", "Text in terminals")).toBeNull();
  v.searchCount = 0;
  v.group({}, "Look", [theme]);
  v.group({}, "Text", [v.row({}, "Font", null)]);
  expect(v.searchCount).toBe(1);
  const english = view("colors");
  expect(english.row({}, "Theme", "Colors of the window")).not.toBeNull();
  const none = view("");
  expect(none.row({}, "Font", null)).not.toBeNull();
  expect(none.matchesQuery("anything")).toBe(true);
});

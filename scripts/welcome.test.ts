import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

// HERDR 한국어 판: 처음 뜬 환영 화면을 닫아도(X · Esc) 첫 스페이스가 생기는지, 창 없이 처리 함수만 불러 봅니다.
const source = await readFile(new URL("../defaults/frame/welcome/main.js", import.meta.url), "utf8");
let commands: string[] = [];
let shared: Record<string, unknown> = {};
let open: unknown[] = [];
const values: Record<string, unknown> = {
  View: class {}, div() {}, svg() {}, image() {}, v_flex() {}, h_flex() {}, Scrollbar: {},
  spaces: () => open, run: (name: string) => commands.push(name), theme: () => ({}), props: () => ({ overlay: "o1" }),
  closeOverlay: () => commands.push("close"), setShared: (key: string, value: unknown) => { shared[key] = value; }, shared: (key: string) => shared[key],
  hc() {}, appHome: () => "", readTextFile() {}, writeTextFile() {}, settings: () => ({}), layout: () => ({}), keys: () => [], window: () => ({}),
};
const Welcome = new Function(...Object.keys(values), source.replace(/^import .*;\n/gm, "").replace("export default class Welcome", "return class Welcome"))(...Object.values(values));

function welcome(before: Record<string, unknown>, spaces: unknown[]) {
  commands = [];
  shared = { ...before };
  open = spaces;
  return new Welcome();
}

test("closing the first welcome opens a first space", () => {
  welcome({}, []).skip();
  expect(commands).toEqual(["close", "space.new"]);
  expect(shared["frame.welcomed"]).toBe("skipped");
});

test("closing it leaves open spaces alone", () => {
  welcome({}, [{ id: "sp1" }]).skip();
  expect(commands).toEqual(["close"]);
});

test("a welcome shown again makes no space when closed", () => {
  welcome({ "frame.welcomed": "finished" }, []).skip();
  expect(commands).toEqual(["close"]);
});

test("finishing it opens one space", () => {
  welcome({}, []).start();
  expect(commands).toEqual(["close", "space.new"]);
});

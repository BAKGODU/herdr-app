// HERDR 한국어 판: 대화 탭이 맨 아래를 따라가다가, 사람이 위로 굴리면 놓아 주는지 봅니다.
// 대상은 defaults/mods/chat/main.js 의 grew · slipped · keepPlace · touch · judgeScroll 이고, 화면(배치 · 자르기)은 여기서 숫자로 흉내 냅니다. 실제 배치는 src/mods/lifecycle_tests.rs 에서 봅니다.
import { test, expect, setSystemTime, afterEach } from "bun:test";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../defaults/mods/chat/main.js", import.meta.url), "utf8");
const method = (head: string) => { const at = source.indexOf(`\n  ${head} {\n`); expect(at).toBeGreaterThan(0); return source.slice(at + 1, source.indexOf("\n  }\n", at) + 5); };
const Rules = new Function(`return class { ${["grew(cx)", "slipped()", "keepPlace()", "touch(cx, up = 0)", "judgeScroll(visible, shown, cx)"].map(method).join("\n")} };`)();

const VIEW = 600, PAD = 12;
afterEach(() => setSystemTime());
function open(height = 5000) {
  const chat: any = new Rules(), cx = { timer: { after() {} }, notify() {} };
  let y = 0, ask: number | "end" | null = null;
  const end = () => Math.max(0, height - VIEW - PAD);
  Object.assign(chat, { follow: true, stick: true, lastY: 0, lastHeight: 0, wentUp: false, keepY: null, scroll: {
    offset: () => ({ y }), viewport_size: () => ({ height: VIEW }), content_size: () => ({ height: Math.max(height, VIEW) }),
    scroll_to_item: () => { ask = "end"; }, set_offset: (to: any) => { ask = to.y; },
  } });
  const layout = () => { if (ask === "end") y = end(); else if (ask !== null) y = ask; ask = null; y = Math.min(Math.max(y, 0), Math.max(0, height - VIEW)); };
  const draw = (visible = true) => { chat.judgeScroll(visible, false, cx); if (visible) layout(); };
  const resize = (to: number) => { height = to; layout(); chat.grew(cx); layout(); };
  draw();
  chat.pinUntil = 0;
  draw();
  return { chat, draw, resize, wheel: (up: number) => { y = Math.min(Math.max(y - up, 0), Math.max(0, height - VIEW)); chat.touch(cx, up); draw(); },
    drag: (to: number) => { y = to; chat.touch(cx); draw(); }, at: () => y, height: () => height, end };
}

test("천천히 위로 굴려도 맨 아래로 끌려가지 않습니다", () => {
  for (const step of [1, 3, 8, 11, 13, 40]) {
    const s = open(), from = s.at();
    for (let i = 0; i < 30; i++) s.wheel(step);
    expect(from - s.at()).toBe(step * 30);
  }
});

test("답이 늘어나는 동안에도 위로 굴리면 놓아 주고, 읽는 자리는 움직이지 않습니다", () => {
  for (const step of [3, 13, 40]) {
    const s = open(), from = s.at();
    for (let i = 0; i < 30; i++) { s.resize(s.height() + 40); s.wheel(step); }
    // 첫 휠 앞에 늘어난 40px 은 따라간 것이고, 그 뒤로는 굴린 만큼만 움직입니다.
    expect(s.at()).toBe(from + 40 - step * 30);
    const kept = s.at();
    s.resize(s.height() + 500);
    s.draw();
    expect(s.at()).toBe(kept);
  }
});

test("가만히 두면 늘어난 답을 따라가고, 다시 맨 아래로 굴리면 이어서 따라갑니다", () => {
  const s = open();
  s.resize(6000);
  expect(s.at()).toBe(s.end());
  s.wheel(300);
  s.resize(6500);
  expect(s.at()).toBeLessThan(s.end() - 300);
  for (let i = 0; i < 10; i++) s.wheel(-200);
  s.resize(7000);
  expect(s.at()).toBe(s.end());
});

test("스크롤 막대를 끌어 올리면 놓아 주고, 맨 아래까지 끌면 다시 따라갑니다", () => {
  const s = open();
  s.drag(4000);
  s.resize(5200);
  expect(s.at()).toBe(4000);
  s.wheel(5);
  s.drag(4300);
  s.drag(s.height() - VIEW);
  s.resize(6000);
  expect(s.at()).toBe(s.end());
});

test("다 보이는 짧은 대화는 위로 굴려도 계속 따라갑니다", () => {
  const s = open(300);
  s.wheel(30);
  s.resize(3000);
  expect(s.at()).toBe(s.end());
});

test("다른 탭에 다녀오면 읽던 자리로, 맨 아래였으면 맨 아래로 돌아옵니다", () => {
  // 앱은 안 보이는 탭을 그리지 않습니다(drawn 이 거짓). 다른 탭을 보는 동안 답이 오면 그릴 때도 있습니다(참).
  for (const drawn of [false, true]) for (const [up, back] of [[2000, 5000], [10, 5000], [0, 5000], [2000, 5400], [0, 5400]]) {
    const s = open();
    if (up) s.wheel(up);
    const read = s.at();
    if (drawn) s.draw(false);
    // 다시 보인 첫 화면에서는 긴 글이 아직 해석되지 않아 대화가 짧습니다.
    s.chat.judgeScroll(true, false, { timer: { after() {} }, notify() {} });
    s.resize(900);
    s.draw();
    s.resize(back);
    s.draw();
    expect(s.at()).toBe(up ? read : s.end());
  }
});

test("돌아온 직후에도 위로 굴릴 수 있습니다", () => {
  for (const [drawn, up] of [[false, 0], [true, 0], [false, 2000], [true, 2000]] as const) {
    const s = open();
    if (up) s.wheel(up);
    if (drawn) s.draw(false);
    s.draw();
    s.resize(900);
    s.draw();
    s.resize(5000);
    s.draw();
    const from = s.at();
    for (let i = 0; i < 5; i++) s.wheel(10);
    expect(from - s.at()).toBe(50);
  }
});

test("긴 글을 다시 재는 데 몇 초가 걸려도 읽던 자리로 돌아옵니다", () => {
  const s = open(), now = Date.now();
  s.wheel(2000);
  const read = s.at();
  s.draw();
  s.resize(700);
  s.draw();
  for (const wait of [1000, 2500, 4000]) { setSystemTime(new Date(now + wait)); s.draw(); }
  s.resize(5000);
  s.draw();
  s.draw();
  expect(s.at()).toBe(read);
  expect(s.chat.keepY).toBe(null);
});

test("대화가 정말로 짧아지면 되돌리기를 그만두고, 그 뒤로 굴리고 따라가는 것은 그대로입니다", () => {
  const s = open(), now = Date.now();
  s.wheel(500);
  s.resize(3000);
  s.draw();
  setSystemTime(new Date(now + 12000));
  s.draw();
  s.draw();
  expect(s.chat.keepY).toBe(null);
  const from = s.at();
  s.wheel(40);
  expect(from - s.at()).toBe(40);
  for (let i = 0; i < 3; i++) s.wheel(-200);
  s.resize(3600);
  expect(s.at()).toBe(s.end());
});

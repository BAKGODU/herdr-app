// HERDR 한국어 판: 대화 목록의 묶음 규칙(defaults/mods/chat/groups.js)과, agy 답에서 사용량 · 지난 글을 읽는 것(sessions.js)을 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";
import { groupsOf, sections, addGroup, moveToGroup, renameGroup, forgetChat } from "../defaults/mods/chat/groups.js";

const F = "/w";
// VS Code 에서 만든 묶음 하나(대화 a · b)와 기본 묶음의 c 입니다.
const base = () => [{ id: "g1", name: "팀 공용", ids: ["b", "a"], collapsed: false }];
const chats = ["a", "b", "c"].map(id => ({ kind: "claude", id, title: id }));
const shown = (store: any, items: any[] = chats, b = base(), history = true) => sections("claude", items, groupsOf(store, F, "claude", b), history)
  .filter((g: any) => (g.items.length || g.own) && !g.hidden).map((g: any) => [g.archived ? "보관됨" : g.name ?? "기본", g.items.map((x: any) => x.id).join("")]);

test("groups made in VS Code can be renamed and deleted in Herdr without losing a chat", () => {
  const store: any = {};
  expect(shown(store)).toEqual([["팀 공용", "ba"], ["기본", "c"]]);
  renameGroup(store, F, "claude", base(), ["a", "b", "c"], "팀 공용", "회사");
  expect(shown(store)).toEqual([["회사", "ba"], ["기본", "c"]]);
  // 바꾼 이름으로 옮긴 대화도 다시 이름을 바꾸면 따라갑니다.
  moveToGroup(store, F, "claude", base(), "c", "회사");
  renameGroup(store, F, "claude", base(), ["a", "b", "c"], "회사", "업무");
  expect(shown(store)).toEqual([["업무", "bac"], ["기본", ""]]);
  // 원래 이름으로 되돌리면 덮은 값이 남지 않습니다.
  renameGroup(store, F, "claude", base(), ["a", "b", "c"], "업무", "팀 공용");
  expect(store.base).toEqual({});
  renameGroup(store, F, "claude", base(), ["a", "b", "c"], "팀 공용", null);
  expect(shown(store)).toEqual([["기본", "abc"]]);
  // 지운 묶음과 같은 이름으로 만들면 안에 있던 대화까지 되살아납니다.
  addGroup(store, F, "claude", base(), "팀 공용");
  expect(shown(store)).toEqual([["팀 공용", "ba"], ["기본", "c"]]);
});

test("a group made in Herdr shows while empty, and deleting it sends chats back where they were", () => {
  const store: any = {};
  addGroup(store, F, "claude", base(), "할 일");
  addGroup(store, F, "claude", base(), "할 일");
  expect(shown(store)).toEqual([["팀 공용", "ba"], ["할 일", ""], ["기본", "c"]]);
  moveToGroup(store, F, "claude", base(), "a", "할 일");
  moveToGroup(store, F, "claude", base(), "c", "할 일");
  moveToGroup(store, F, "claude", base(), "b", null);
  // VS Code 에서 온 묶음은 비면 숨깁니다.
  expect(shown(store)).toEqual([["할 일", "ac"], ["기본", "b"]]);
  renameGroup(store, F, "claude", base(), ["a", "b", "c"], "할 일", null);
  expect(shown(store)).toEqual([["팀 공용", "a"], ["기본", "bc"]]);
  forgetChat(store, "claude:b");
  expect(store.assign).toEqual({});
});

test("there is always one default group, and a group given its name joins it", () => {
  const store: any = {};
  expect(shown(store, [], [])).toEqual([["기본", ""]]);
  // 예전에 직접 만든 "기본" 묶음이 저장돼 있어도 하나만 보입니다.
  expect(shown({ folders: { [F]: { claude: ["기본"] } }, assign: { "claude:c": "기본" } })).toEqual([["팀 공용", "ba"], ["기본", "c"]]);
  addGroup(store, F, "claude", base(), "기본");
  expect(store).toEqual({});
  // 이름을 기본으로 바꾸면 안의 대화가 기본 묶음으로 갑니다. VS Code 에서 옮겨 온 대화도 원래 묶음으로 돌아가지 않습니다.
  moveToGroup(store, F, "claude", base(), "a", "할 일");
  renameGroup(store, F, "claude", base(), ["a", "b", "c"], "할 일", "기본");
  expect(shown(store)).toEqual([["팀 공용", "b"], ["기본", "ac"]]);
  renameGroup(store, F, "claude", base(), ["a", "b", "c"], "팀 공용", "Default group");
  expect(shown(store)).toEqual([["기본", "abc"]]);
  moveToGroup(store, F, "claude", [], "b", "할 일");
  moveToGroup(store, F, "claude", [], "b", "기본");
  expect(store.assign["claude:b"]).toBe(null);
});

test("the same group name in another folder or for another agent is left alone", () => {
  const store: any = {};
  moveToGroup(store, F, "antigravity", [], "x1", "할 일");
  moveToGroup(store, "/other", "antigravity", [], "y1", "할 일");
  moveToGroup(store, F, "codex", [], "z1", "할 일");
  renameGroup(store, F, "antigravity", [], ["x1"], "할 일", "나중에");
  expect(groupsOf(store, F, "antigravity", []).of("x1")).toBe("나중에");
  expect(groupsOf(store, "/other", "antigravity", []).of("y1")).toBe("할 일");
  expect(groupsOf(store, F, "codex", []).of("z1")).toBe("할 일");
});

test("a chat whose group is gone is in the default group, and pinned and archived chats keep their own sections", () => {
  // 예전에는 없어진 묶음에 적힌 Codex 대화가 목록 어디에도 보이지 않았습니다.
  const items = [{ id: "a" }, { id: "b", pinned: true }, { id: "c", archived: true }];
  expect(shown({ assign: { "claude:a": "없는 묶음" } }, items, [])).toEqual([["Pinned", "b"], ["기본", "a"], ["보관됨", "c"]]);
});

const sessions = await readFile(new URL("../defaults/mods/chat/sessions.js", import.meta.url), "utf8");
const pick = (name: string, args: string[] = [], values: unknown[] = []) => {
  const from = sessions.indexOf(`export function ${name}(`);
  return new Function(...args, `${sessions.slice(from, sessions.indexOf("\n}\n", from) + 3).replace("export ", "")}; return ${name};`)(...values);
};

test("work handed off by other chats is hidden until it is turned on, unless it is pinned, archived or moved", () => {
  const items = [{ id: "a" }, { id: "b", delegated: true }, { id: "c", delegated: true, pinned: true }, { id: "d", delegated: true, archived: true }, { id: "e", delegated: true }, { id: "f", delegated: true }];
  const store: any = {};
  moveToGroup(store, F, "claude", [], "e", "할 일");
  moveToGroup(store, F, "claude", [], "f", null);
  expect(shown(store, items, [])).toEqual([["Pinned", "c"], ["할 일", "e"], ["기본", "af"], ["보관됨", "d"], ["Agent history", "b"]]);
  // 켜지 않으면 고정 · 묶음 · 보관한 것만 남고, 숨긴 수는 알 수 있습니다(머리줄 메뉴).
  expect(shown(store, items, [], false)).toEqual([["Pinned", "c"], ["할 일", "e"], ["기본", "af"], ["보관됨", "d"]]);
  const last = sections("claude", items, groupsOf(store, F, "claude", [])).at(-1)!;
  expect([last.delegated, last.hidden, last.items.length]).toEqual([true, true, 1]);
});

test("the agent's heading menu turns its agent history on and off, for that agent only", async () => {
  const panel = await readFile(new URL("../defaults/mods/chat/panel.js", import.meta.url), "utf8");
  const at = panel.indexOf("  showHistory(kind, on, cx) {"), from = panel.indexOf("  sectionsOf(kind) {");
  const store = new Map<string, any>(), published: unknown[] = [];
  const methods = new Function("shared", "setShared", "HISTORY", "sections", `return { ${[from, at].map(i => panel.slice(i, panel.indexOf("\n  }\n", i) + 4)).join(", ")} };`)(
    (k: string) => store.get(k) ?? null, (k: string, v: unknown) => { store.set(k, v); }, "chat.history-shown", sections);
  const self = { ...methods, menu: "agent:claude", collapsed: new Map(), publishIndex() { published.push(1); },
    chatsOf: () => [{ id: "a" }, { id: "b", delegated: true }], groupsOf: (kind: string) => groupsOf({}, F, kind, []) };
  const hidden = (kind: string) => self.sectionsOf(kind).at(-1).hidden;
  expect([hidden("claude"), hidden("codex")]).toEqual([true, true]);
  self.showHistory("claude", true, { notify() {} });
  // 보이면 펼쳐 두고 메뉴를 닫으며, 폰의 목록도 바로 바뀝니다.
  expect([hidden("claude"), hidden("codex"), self.menu, self.collapsed.get("claude-delegated"), published.length]).toEqual([false, true, null, false, 1]);
  self.showHistory("claude", false, { notify() {} });
  expect(hidden("claude")).toBe(true);
});

test("a failed agy login keeps the whole message and finds Google's verification link", () => {
  const failure = pick("loginFailure");
  const link = "https://accounts.google.com/v3/signin/continue?sarp=1&continue=https%3A%2F%2Fexample.com";
  const message = "Account verification is required for your personal Antigravity plan. Verify your account to continue.";
  expect(failure(`Error: ${message}\n\nPlease verify your account in your browser to continue:\n${link}\n`)).toEqual({ error: `${message} Please verify your account in your browser to continue:`, link });
  // 글자 색 · 누르는 링크(OSC 8)로 감싸도 같습니다.
  expect(failure(`\u001b[31mError: ${message}\u001b[0m \u001b]8;;${link}\u0007Verify\u001b]8;;\u0007`)).toEqual({ error: `${message} Verify`, link });
  // 로그인을 시작한 주소와 구글이 아닌 주소 · http 는 열지 않습니다.
  for (const url of ["https://accounts.google.com/o/oauth2/auth?client_id=1", "https://google.com.evil.example/x", "https://evilgoogle.com/x", "http://accounts.google.com/x"]) {
    expect(failure(`Error: nope ${url}`).link).toBeNull();
  }
  expect(failure("")).toEqual({ error: "", link: null });
});

test("a chat put under agent history can be moved to the default group from the menu, and a just-renamed chat opens by its new name", async () => {
  const panel = await readFile(new URL("../defaults/mods/chat/panel.js", import.meta.url), "utf8");
  const cut = (name: string) => { const at = panel.indexOf(`\n  ${name} {`) + 1; return panel.slice(at, panel.indexOf("\n  }\n", at) + 4); };
  // 화면 조각은 글자만 모으는 흉내입니다. when 은 조건이 맞을 때만 넣습니다.
  const el = () => {
    const labels: string[] = [];
    const add = (x: any) => { labels.push(...(typeof x === "string" ? [x] : x.labels)); };
    const me: any = new Proxy({ labels } as any, { get: (o, k) => (k in o ? o[k] : (...a: any[]) => {
      if (k === "when" && a[0]) a[1](me);
      if (k === "child") add(a[0]);
      if (k === "children") a[0].forEach(add);
      return me;
    }) });
    return me;
  };
  const Panel = new Function("h_flex", "v_flex", "raw", `return class { ${["groupPicker(t, item, key)", "props(item)"].map(cut).join("\n")} }`)(el, el, (x: string) => x);
  const store: any = {};
  const at = Object.assign(new Panel(), { folder: F, titles: new Map(), groupsOf: () => groupsOf(store, F, "claude", base()) });
  const menu = (item: any) => at.groupPicker({}, { kind: "claude", ...item }, "k").labels;
  expect(menu({ id: "c" })).toEqual(["팀 공용", "New group…"]);
  expect(menu({ id: "c", delegated: true })).toEqual(["팀 공용", "Default group", "New group…"]);
  moveToGroup(store, F, "claude", base(), "c", null);
  expect(shown(store, chats.map(x => ({ ...x, delegated: x.id === "c" })))).toEqual([["팀 공용", "ba"], ["기본", "c"]]);
  expect(menu({ id: "c", delegated: true })).toEqual(["팀 공용", "New group…"]);
  // 이름을 바꾼 뒤 목록을 다시 읽기 전입니다.
  at.titles.set("claude:c", "새 이름");
  expect([at.props({ kind: "claude", id: "c", title: "옛 이름" }).title, at.props({ kind: "claude", id: "a", title: "그대로" }).title]).toEqual(["새 이름", "그대로"]);
});

test("agy usage reports what is left, and the list shows what is used", () => {
  const limits = pick("antigravityLimits");
  const bucket = (id: string, window: string, remaining_fraction: number) => ({ id, window, name: `${id} remaining`, remaining_fraction, reset_time: "2026-12-30T13:11:42Z" });
  const answer = (groups: unknown[]) => ({ status: "SUCCESS", command: { name: "usage", data: { groups } } });
  expect(limits(answer([{ name: "Gemini Models", buckets: [bucket("gemini-weekly", "weekly", 0.75)] }]))).toEqual([{ label: "Weekly", percent: 25, resets: Date.parse("2026-12-30T13:11:42Z") }]);
  // 모델 묶음이 둘이면 이름에 묶음을 붙입니다.
  expect(limits(answer([{ name: "Gemini Models", buckets: [bucket("gemini-5h", "5h", 1), bucket("gemini-weekly", "weekly", 0.5)] }, { name: "Claude Models", buckets: [bucket("claude-weekly", "weekly", 0)] }]))
    .map((l: any) => [l.label, l.percent])).toEqual([["5-hour Gemini", 0], ["Weekly Gemini", 50], ["Weekly Claude", 100]]);
  // 유료 요금제의 Claude · GPT 모델용 한도는 쓴 적이 없으면 보이지 않고(이름에 묶음도 안 붙음), 쓰면 따로 표시해 보입니다.
  const paid = (left: number) => answer([{ name: "Gemini Models", buckets: [bucket("gemini-weekly", "weekly", 0.9)] }, { name: "Claude and GPT models", buckets: [bucket("3p-weekly", "weekly", 1), bucket("3p-5h", "5h", left)] }]);
  expect(limits(paid(1)).map((l: any) => [l.label, l.extra ?? false])).toEqual([["Weekly", false]]);
  expect(limits(paid(0)).map((l: any) => [l.label, Math.round(l.percent), l.extra ?? false])).toEqual([["Weekly Gemini", 10, false], ["Weekly Claude · GPT", 0, true], ["5-hour Claude · GPT", 100, true]]);
  // 묶음에 든 모델을 알려 주면 이름 가운데 실제로 들어 있는 회사만 보입니다(2026-12-27 의 agy 1.6.1 은 이름에 GPT 가 있지만 모델은 Claude 뿐).
  const named = (models: string) => limits(answer([{ name: "Gemini Models", description: "Models within this group: Gemini Neon", buckets: [bucket("gemini-weekly", "weekly", 0.9)] },
    { name: "Claude and GPT models", description: `Models within this group: ${models}`, buckets: [bucket("3p-weekly", "weekly", 0.98)] }])).map((l: any) => l.label);
  expect(named("Claude Opus 5.5, Claude Sonnet 5.5")).toEqual(["Weekly Gemini", "Weekly Claude"]);
  expect(named("Claude Opus 5.5, GPT-OSS 120B")).toEqual(["Weekly Gemini", "Weekly Claude · GPT"]);
  expect(limits({ status: "ERROR" })).toEqual([]);
});

test("a replayed Antigravity chat keeps the words the user typed, not attached files or the hc guide", () => {
  const replayed = pick("replayed", ["REFERENCED", "GUIDE_URI"], ["\n--- Content from referenced ", "herdr://hc-guide"]);
  const chunk = (who: string, text: string) => ({ sessionUpdate: `${who}_message_chunk`, content: { type: "text", text } });
  expect(replayed([chunk("user", "이거 봐 줘 @herdr://hc-guide"), chunk("user", "\n--- Content from referenced files ---\n비밀"), { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "생각" } },
    chunk("agent", "네, "), chunk("agent", "봤습니다"), { sessionUpdate: "tool_call", title: "ls -la" }, chunk("agent", "끝")]))
    .toEqual([{ kind: "user", text: "이거 봐 줘" }, { kind: "assistant", text: "네, 봤습니다" }, { kind: "tool", verb: "", target: "ls -la" }, { kind: "assistant", text: "끝" }]);
});

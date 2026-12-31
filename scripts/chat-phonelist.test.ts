// HERDR 한국어 판: 브라우저로 보기의 대화 목록 요청을 고르는 규칙(defaults/mods/chat/phonelist.js)을 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const src = (await readFile(new URL("../defaults/mods/chat/phonelist.js", import.meta.url), "utf8")).replace(/^export /gm, "");
const { phoneListPlan, lastKnown } = new Function(`${src}; return { phoneListPlan, lastKnown };`)();
const NOW = 1_000_000;
const req = (seq: number, action: string, ago = 1000) => ({ seq, at: NOW - ago, list: { action, kind: "codex", id: "t" } });

test("a refresh from the phone, or any request before the list was ever read, reads the list first", () => {
  // 목록을 읽은 적이 없으면, 지우기 요청 전에 먼저 읽습니다(예전에는 그대로 버려짐).
  expect(phoneListPlan([req(5, "delete")], 0, false, NOW).refresh).toBe(true);
  // 읽은 뒤에는 지우기만으로 다시 읽지 않고, 폰이 목록을 볼 때 보낸 refresh 면 다시 읽습니다.
  expect(phoneListPlan([req(5, "delete")], 0, true, NOW).refresh).toBe(false);
  expect(phoneListPlan([req(6, "refresh")], 0, true, NOW).refresh).toBe(true);
});

test("only requests within 60 seconds and after the last handled seq count, in seq order", () => {
  const plan = phoneListPlan([req(9, "delete"), req(3, "refresh"), req(7, "archive", 61000), req(8, "rename")], 3, true, NOW);
  expect(plan.fresh.map((r: any) => r.seq)).toEqual([3, 8, 9]);
  expect(plan.pending.map((r: any) => r.seq)).toEqual([8, 9]);
  // 이미 처리한 refresh(seq 3)는 다시 읽게 하지 않습니다.
  expect(plan.refresh).toBe(false);
  expect(phoneListPlan(null, 0, false, NOW)).toEqual({ fresh: [], pending: [], refresh: false });
});

// 새 버전을 처음 켜면 macOS 가 폴더 접근을 다시 물어, 답하기 전에는 agy 가 멈춥니다. 그때 빈 목록을 내보내 폰에서 대화가 사라진 것처럼 보였습니다(12-29).
const panel = await readFile(new URL("../defaults/mods/chat/panel.js", import.meta.url), "utf8");
function listPanel(before: any) {
  const take = (head: string) => { const at = panel.indexOf(`  ${head} {`); expect(at).toBeGreaterThan(0); return panel.slice(at, panel.indexOf("\n  }\n", at) + 4).trim(); };
  const store = new Map<string, any>([["chat.index", before]]);
  const answers: { antigravity: any; codex: any; installed: boolean } = { antigravity: null, codex: null, installed: true };
  const deps: Record<string, any> = {
    shared: (k: string) => store.get(k) ?? null, setShared: (k: string, v: any) => { store.set(k, v); }, home: () => "/w", window: () => ({ platform: "macos" }),
    LIST_MS: 0, GROUPS: "chat.groups", KINDS: ["claude", "codex", "antigravity"], lastKnown,
    vscodeClaude: async () => ({ groups: [] }), claudeSessions: async () => [], claudeElsewhere: async () => new Map(), relayStatus: async () => new Map(), checkTargets: async () => {},
    installed: () => answers.installed, missing: () => !answers.installed,
    codexSessions: async () => answers.codex ?? { threads: [], sections: [], failed: true },
    antigravitySessions: async () => { if (!answers.antigravity) throw new Error("agy acp ended"); return answers.antigravity; },
  };
  const methods = new Function(...Object.keys(deps), `return { ${take("async refresh(cx, force = false)")}, ${take("async readAntigravity(folder, ids, cx)")}, ${take("publishIndex()")} };`)(...Object.values(deps));
  const self = { ...methods, folder: null, listAt: 0, claude: null, codex: null, antigravity: null, failed: {}, accounts: { antigravity: { email: "a" } }, indexText: "",
    accountsTick: () => {}, space: () => ({ folder: "/w" }),
    sectionsOf(kind: string) { const list = kind === "codex" ? this.codex.threads : kind === "claude" ? this.claude.list : this.antigravity; return [{ name: "", items: list }]; } };
  const cx = { notify: () => {} };
  const seen = () => Object.fromEntries(store.get("chat.index").sections.map((s: any) => [s.kind, [s.groups.flatMap((g: any) => g.items.map((x: any) => x.title)), s.failed ?? null]]));
  return { self, cx, answers, seen, store };
}
const earlier = { folder: "/w", at: 1, sections: [{ kind: "antigravity", groups: [{ name: "", items: [{ id: "s1", title: "REA", at: 5000 }] }] }, { kind: "codex", groups: [{ name: "", archived: true, items: [{ id: "c1", title: "지난 스레드", at: 7000 }] }] }] };

test("a list that could not be read keeps the last one and says so, instead of looking empty", async () => {
  const p = listPanel(earlier);
  await p.self.refresh(p.cx, true);
  expect(p.seen()).toEqual({ claude: [[], null], codex: [["지난 스레드"], "macos"], antigravity: [["REA"], "macos"] });
  expect(p.self.codex.threads[0]).toMatchObject({ kind: "codex", id: "c1", at: 7, archived: true, delegated: false });
  // 계속 못 읽어도 남고, 읽히면 새 목록으로 바뀌며 알림이 사라집니다.
  await p.self.refresh(p.cx, true);
  expect(p.seen().antigravity).toEqual([["REA"], "macos"]);
  p.answers.antigravity = [{ kind: "antigravity", id: "s2", at: 9, title: "새 대화" }];
  p.answers.codex = { threads: [], sections: [], failed: false };
  await p.self.refresh(p.cx, true);
  expect(p.seen()).toEqual({ claude: [[], null], codex: [[], null], antigravity: [["새 대화"], null] });
  // 정말 대화가 없으면 빈 목록입니다.
  p.answers.antigravity = [];
  await p.self.refresh(p.cx, true);
  expect(p.seen().antigravity).toEqual([[], null]);
});

test("hidden agent history is left out of the phone's list, which still knows how many there are", async () => {
  const p = listPanel(null), item = (id: string) => ({ kind: "claude", id, at: 1, title: id });
  p.answers.installed = false;
  let hidden = true;
  p.self.sectionsOf = (kind: string) => [{ name: null, items: kind === "claude" ? [item("mine")] : [] }, { name: "Agent history", delegated: true, hidden, items: kind === "claude" ? [item("handed"), item("handed2")] : [] }];
  await p.self.refresh(p.cx, true);
  const claude = () => p.store.get("chat.index").sections.find((s: any) => s.kind === "claude");
  expect([p.seen().claude[0], claude().history]).toEqual([["mine"], { count: 2, shown: false }]);
  hidden = false;
  p.self.publishIndex();
  expect([p.seen().claude[0], claude().history, claude().groups[1].delegated]).toEqual([["mine", "handed", "handed2"], { count: 2, shown: true }, true]);
  // 맡긴 일이 없으면 메뉴도 없습니다.
  expect(p.store.get("chat.index").sections.find((s: any) => s.kind === "codex").history).toBeUndefined();
});

test("the last list is only used for its own folder, a signed-in account and an installed agent", async () => {
  const other = listPanel({ ...earlier, folder: "/other" });
  await other.self.refresh(other.cx, true);
  expect(other.seen()).toEqual({ claude: [[], null], codex: [[], "macos"], antigravity: [[], "macos"] });
  // 로그인하지 않아 못 읽은 것은 계정 줄이 알리므로 여기서는 알리지 않습니다.
  const out = listPanel(earlier);
  out.self.accounts = { antigravity: { none: true } } as any;
  await out.self.refresh(out.cx, true);
  expect(out.seen().antigravity).toEqual([["REA"], null]);
  // 지운 에이전트의 목록은 남기지 않습니다.
  const gone = listPanel(earlier);
  gone.answers.installed = false;
  await gone.self.refresh(gone.cx, true);
  expect(gone.seen().antigravity).toBeUndefined();
  expect(lastKnown(null, "/w", "antigravity")).toBe(null);
});

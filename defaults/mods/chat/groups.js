// HERDR 한국어 판: 대화 목록의 묶음 규칙입니다. Claude · Codex · Antigravity 가 같은 규칙을 씁니다(panel.js 가 쓰고, scripts/chat-groups.test.ts 가 시험).
// VS Code(Claude) · Codex 앱에서 만든 묶음은 그쪽 파일을 고치지 않고, Herdr 에서 바꾼 이름 · 지우기 · 옮긴 소속만 여기 적어 덮어 보입니다.
// 저장 모양(공유 값 chat.groups):
// {
//   folders: { <폴더>: { <에이전트>: [Herdr 에서 만든 묶음 이름] } },
//   base: { "<에이전트>:<묶음 id>": 바꾼 이름 | null(지움) },          VS Code · Codex 앱의 묶음
//   assign: { "<에이전트>:<대화 id>": 묶음 이름 | null(기본 묶음) },     Herdr 에서 옮긴 대화
//   archived: { "<에이전트>:<대화 id>": true | false },               Claude · Antigravity 의 보관(Codex 는 app-server 가 가짐)
//   names: { "antigravity:<대화 id>": 이름 },                        agy 에는 이름 바꾸기가 없어 여기 둡니다
// }
export const GROUPS = "chat.groups";

// 다른 묶음에 넣지 않은 대화가 모이는 기본 묶음입니다. 폴더 · 에이전트마다 늘 하나 있고, 비어도 보이고, 이름을 바꾸거나 지우지 않습니다.
// 이 이름으로 만들거나 바꾼 묶음은 기본 묶음에 합칩니다(같은 이름이 둘 보이지 않게).
const DEFAULT_NAMES = ["기본", "Default", "Default group"];
const isDefault = name => DEFAULT_NAMES.includes(name);

// 이 폴더 · 에이전트의 묶음과 대화마다 소속입니다. base 는 VS Code · Codex 앱의 묶음([{ id, name, ids, collapsed }])입니다.
// 돌려주는 것: groups [{ key, name, ids, collapsed, own(Herdr 에서 만듦) }], of(대화 id) → 묶음 이름(기본 묶음이면 null), placed(대화 id) → 사람이 옮긴 것인지.
export function groupsOf(store, folder, kind, base) {
  const over = store?.base ?? {}, assign = store?.assign ?? {};
  const groups = [], home = new Map();
  const add = (key, name, ids, collapsed, own) => {
    const same = groups.find(g => g.name === name);
    // 이름이 같으면 한 묶음으로 봅니다(이름을 있는 묶음과 같게 바꾸면 합쳐짐).
    if (same) { same.ids.push(...ids); same.own ||= own; }
    else groups.push({ key, name, ids: [...ids], collapsed: Boolean(collapsed), own });
  };
  for (const g of base) {
    const at = `${kind}:${g.id}`;
    const name = at in over ? over[at] : g.name;
    if (name === null || isDefault(name)) continue;
    for (const id of g.ids) home.set(id, name);
    add(`${kind}-${g.id}`, name, g.ids, g.collapsed, false);
  }
  for (const name of (store?.folders?.[folder]?.[kind] ?? []).filter(n => !isDefault(n))) add(`${kind}-h-${name}`, name, [], false, true);
  const names = new Set(groups.map(g => g.name));
  const of = id => {
    const at = `${kind}:${id}`;
    const name = at in assign ? assign[at] : home.get(id) ?? null;
    // 없어진 묶음에 적힌 대화는 기본 묶음에 둡니다(목록에서 사라지지 않게).
    return names.has(name) ? name : null;
  };
  // placed 는 사람이 자리를 정한 대화입니다(기본 묶음으로 옮긴 것 포함).
  return { groups, of, placed: id => `${kind}:${id}` in assign };
}

// HERDR 한국어 판: 에이전트 기록 묶음을 보이는 에이전트들입니다: { claude: true, … }. 없으면 숨깁니다(머리줄 메뉴에서 켜고 끔, panel.js 의 showHistory).
export const HISTORY = "chat.history-shown";

// 화면에 보이는 순서대로 나눈 묶음입니다: 고정됨 → 묶음들 → 기본 묶음(name null) → 보관됨(archived) → 에이전트 기록(delegated).
// items 의 pinned · archived · delegated 를 봅니다. 에이전트 기록(다른 대화가 맡긴 일)은 켰을 때만 보이고(shown, 아니면 hidden), 고정하거나 묶음으로 옮긴 것은 그 자리에 보입니다. named 는 이름을 바꾸고 지울 수 있는 묶음, own 은 비어도 보이는 묶음(Herdr 에서 만든 것과 기본 묶음)입니다.
export function sections(kind, items, { groups, of, placed }, shown = false) {
  const live = items.filter(x => !x.archived), free = live.filter(x => !x.pinned);
  const byId = new Map(free.map(x => [x.id, x]));
  const rest = free.filter(x => !of(x.id)), aside = x => Boolean(x.delegated) && !placed(x.id);
  return [
    { key: `${kind}-pinned`, name: "Pinned", items: live.filter(x => x.pinned) },
    // 묶음 안의 순서는 VS Code 가 둔 순서(ids), 그 뒤에 목록 순서(최근)입니다.
    ...groups.map(g => ({ key: g.key, name: g.name, named: true, own: g.own, collapsed: g.collapsed,
      items: [...new Set([...g.ids, ...byId.keys()])].filter(id => byId.has(id) && of(id) === g.name).map(id => byId.get(id)) })),
    { key: `${kind}-ungrouped`, name: null, own: true, items: rest.filter(x => !aside(x)) },
    { key: `${kind}-archived`, name: null, archived: true, collapsed: true, items: items.filter(x => x.archived) },
    { key: `${kind}-delegated`, name: "Agent history", delegated: true, hidden: !shown, items: rest.filter(aside) },
  ];
}

// 아래는 저장값(store)을 직접 고칩니다. panel.js 의 saveGroups 가 사본을 넘기고 저장합니다.

// 묶음을 만듭니다. 이미 있으면 그대로 두고, 지운 VS Code · Codex 앱 묶음과 이름이 같으면 그 묶음을 되살립니다.
export function addGroup(store, folder, kind, base, name) {
  if (isDefault(name) || groupsOf(store, folder, kind, base).groups.some(g => g.name === name)) return;
  const gone = base.find(g => g.name === name && store.base?.[`${kind}:${g.id}`] === null);
  if (gone) { delete store.base[`${kind}:${gone.id}`]; return; }
  (((store.folders ??= {})[folder] ??= {})[kind] ??= []).push(name);
}

// 대화를 묶음으로 옮깁니다(name null 은 기본 묶음). 없는 묶음이면 만듭니다.
export function moveToGroup(store, folder, kind, base, id, name) {
  if (name) addGroup(store, folder, kind, base, name);
  (store.assign ??= {})[`${kind}:${id}`] = isDefault(name) ? null : name;
}

// 묶음의 이름을 바꾸거나(to) 지웁니다(to null). 지운 묶음의 대화는 원래 소속으로 돌아가고, 없으면 기본 묶음으로 갑니다.
// ids 는 이 폴더의 대화 id 들입니다. 다른 폴더의 같은 이름 묶음은 건드리지 않습니다.
export function renameGroup(store, folder, kind, base, ids, from, to) {
  if (to === from) return;
  const over = store.base ??= {}, assign = store.assign ??= {};
  for (const g of base) {
    const at = `${kind}:${g.id}`;
    if ((at in over ? over[at] : g.name) !== from) continue;
    if (to === g.name) delete over[at];
    else over[at] = to;
  }
  const mine = (store.folders ??= {})[folder] ??= {};
  mine[kind] = [...new Set((mine[kind] ?? []).flatMap(n => (n === from ? (to && !isDefault(to) ? [to] : []) : [n])))];
  for (const id of ids) {
    const at = `${kind}:${id}`;
    if (assign[at] !== from) continue;
    if (to) assign[at] = isDefault(to) ? null : to;
    else delete assign[at];
  }
}

// 지운 대화의 소속 · 보관 · 이름을 지웁니다.
export function forgetChat(store, key) {
  for (const part of ["assign", "archived", "names"]) if (store[part]) delete store[part][key];
}

// HERDR 한국어 판: 왼쪽 메뉴 모델 탭(props {part: "models"})입니다. 등급별 탐색 진행과 축 · 등급마다 다음에 맡길 모델을 그림으로 보입니다.
// - 맨 위: 전체 탐색 진행 막대 · 백분율, 탐색을 마친 등급 수, 내 기록 건수, 결과가 적히지 않은 맡김 수, 새 판으로 바뀐 모델, 등급을 몰라 빠진 모델
// - 등급별 탐색: 등급(최상위 · 표준 · 경량 · 초경량)마다 맡길 일, 후보마다 맡긴 결과 진행(n/10) 또는 받아들임 비율 막대
// - 칸 지도: 축(행) × 등급(열). 칸마다 다음 모델의 짧은 이름과 그 칸의 진행 막대입니다. 행을 누르면 그 축을 아래에 펼칩니다.
// - 축별 판정: 고른 축에서 탐색을 마친 등급의 후보별 받아들임 비율(그 축 기록, 모자라면 공개 수치로 채워 봄). 탐색 중인 등급은 등급별 탐색에만 보입니다.
// 점이 붙은 후보가 다음에 맡길 모델입니다. 색은 강조색 하나만 씁니다(찬 칸은 강조색, 빈 칸은 같은 색의 옅은 단계). 글자는 글자 색만 씁니다.
// 후보 줄 끝의 ↻ 는 그 모델의 기록을 지금부터 다시 쌓습니다(공유 값 chat.model-reset, 다시 누르면 취소). 모델이 같은 이름으로 바뀌었을 때 씁니다.
// 묶음마다 점 · 칸 · 막대 · 글자 모양의 뜻을 한 줄로 적습니다(설정 › 모델과 같은 글자).
// 값은 대화 탭이 턴이 끝날 때마다 턴 기록 · 맡긴 결과(chat/turnlog.js)로 골라 공유 값 chat.model-priority-auto 에 둡니다.
// 설정 › 모델에서 축마다 고른 회사(chat.model-priority)는 그 축의 모든 등급에서 먼저 쓰고 "지정" 으로 보입니다.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run, setShared, shared } from "herdr";

const AUTO = "chat.model-priority-auto";
const ERROR = "chat.turnlog-error";
const OFF = "chat.turnlog-off";
const COMPANY = { claude: "Claude", codex: "Codex", antigravity: "Antigravity" };
// 등급 이름과 그 등급에 맡기는 일입니다(설정 › 모델과 같은 글자).
const TIER = { heavy: "Top tier", medium: "Standard tier", light: "Light tier", lightest: "Mini tier" };
const TIER_JOB = { heavy: "Hard calls", medium: "Everyday work", light: "Repetitive work", lightest: "Quick lookups" };
const TIERS = ["heavy", "medium", "light", "lightest"];
const AXIS = { agent: "Agent coding", code: "Code writing", image: "Image understanding", reason: "Reasoning" };
// 칸 지도의 행 머리(짧은 축 이름)입니다.
const AXIS_SHORT = { agent: "Agent", code: "Code", image: "Image", reason: "Reason" };
// 칸의 판정 상태입니다(chat/turnlog.js 의 rank, 설정 › 모델과 같은 글자). 기록으로 고른 칸은 그 축 기록만으로 골랐는지, 모자라 공개 수치로 채웠는지 나눕니다.
const STATE = { explore: "Exploring", refill: "Refilling records", check: "Rechecking a lower rank", pinned: "Chosen by you", only: "Only candidate" };
const stateOf = tier => (tier.state === "mine" ? (tier.basis === "axis" ? "By this axis" : "By this axis and public figures") : STATE[tier.state] ?? tier.state);
// 아래 순위 확인 차례인 칸의 설명입니다: 1위가 누구이고, 왜 이번에는 다른 모델이 다음인지(설정 › 모델과 같은 글자). 그 밖의 칸은 null 입니다.
export function recheckNote(tier, auto) {
  const first = tier.state === "check" ? tier.order.find(m => m.rank === 1) : null;
  return first ? `${first.name} ranks 1st. One in ${auto?.every ?? 10} goes to a lower rank to see whether the order still holds, and this time it is ${tier.order[0].name}.` : null;
}
// 아껴 쓰기를 켠 회사의 모델을 등급 아래에 따로 보일 때의 머리 글자입니다(설정 › 모델과 같은 글자).
const SAVED = "Used sparingly · not picked automatically";
// 설정 › 모델에서 하나씩 뺀 모델의 머리 글자입니다(설정 › 모델과 같은 글자).
const REMOVED = "Left out by you · not picked automatically";
// 모델을 모두 뺀 등급의 상태와 설명입니다(설정 › 모델과 같은 글자).
const NONE = "Not delegated";
const NONE_NOTE = "Every model is left out. The chat does this tier's jobs itself.";
// 그 축 결과가 없어 공개 수치로만 본 후보의 글자와, 축마다 다음 모델이 갈린 등급의 설명입니다(설정 › 모델과 같은 글자).
const PUBLIC_ONLY = "No records yet, by public figures";
const SPLIT_NOTE = "The next model differs by kind of work.";
const RESET = "chat.model-reset";
// 결과가 안 적힌 맡김을 넘긴 때입니다(mods/chat/roster.js 의 UNLOGGED_ACK). 덜 적힌 수는 그 뒤부터 다시 셉니다.
// counting 은 defaults/mods/chat/roster.js 의 UNLOGGED_COUNTING 과 같게 둡니다(넘기기도 지금 세는 방식의 기준점).
const ACK = "chat.unlogged-ack";
// HERDR 한국어 판: 새 판 알림을 확인한 때입니다(mods/chat/roster.js 의 MODEL_CHANGES_ACK). 그 뒤에 바뀐 판만 보입니다.
const CHANGES_ACK = "chat.model-changes-ack";
// 다시 쌓기를 누른 날(MM-DD)입니다.
const day = ms => { const d = new Date(ms); return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

// 그 모델의 다시 쌓기를 켜고 끕니다(설정 › 모델과 같은 값).
export function toggleReset(m) {
  const key = `${m.kind}:${m.id}`, all = { ...(shared(RESET) ?? {}) };
  if (all[key]) delete all[key];
  else all[key] = { at: Date.now() };
  setShared(RESET, Object.keys(all).length ? all : null);
}

// 등급 탐색을 마치는 모델별 맡긴 결과 수입니다. 순위 값의 explore.per(chat/turnlog.js 의 EXPLORE_DELEGATIONS)를 쓰고, 없으면 10입니다.
const perOf = auto => auto?.explore?.per ?? 10;

const pct = x => `${Math.round((x ?? 0) * 100)}%`;
// 빈 칸 · 막대 바탕은 강조색의 옅은 단계입니다(테마 색은 #rrggbb 글자라 투명도를 붙임).
const pale = t => `${t.accent}33`;

// 칸 지도에 쓰는 짧은 모델 이름입니다(GPT-6.3 Astra → Astra, Claude Sonnet 5.5 → Sonnet).
function short(m) {
  const id = String(m.id ?? "");
  const hit = id.match(/^claude-([a-z]+)-/) ?? id.match(/^gpt-[\d.]+-([a-z]+)/) ?? id.match(/^gemini-(?:[\d.]+-)?(.+)$/);
  const word = hit ? hit[1] : m.name ?? id;
  return word.split("-").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

// 한 칸의 탐색 진행입니다: 후보마다 per 건까지 센 그 등급의 맡긴 결과 / 필요한 수. 탐색을 마친 칸(또는 견줄 필요가 없는 칸)은 다 찬 것으로 봅니다.
function progress(tier, per) {
  const need = tier.order.length > 1 ? tier.order.length * per : 0;
  const got = tier.order.reduce((a, m) => a + Math.min(m.explored ?? m.delegations ?? 0, per), 0);
  return { need, got, ratio: tier.state === "explore" && need ? got / need : 1 };
}

// 비율 막대입니다. 바탕은 옅은 단계, 채운 부분은 강조색(color 를 주면 그 색)입니다.
function bar(t, ratio, w, h = 6, color = t.accent) {
  const fill = Math.max(0, Math.min(1, ratio ?? 0));
  return div().w(w).h(h).flex_none().rounded(h / 2).bg(pale(t))
    .when(fill > 0, el => el.child(div().h(h).w(Math.max(h, Math.round(w * fill))).rounded(h / 2).bg(color)));
}

// 맡긴 결과 n/per 를 per 칸으로 그립니다.
function steps(t, n, per) {
  return h_flex().gap(1).flex_none().children(Array.from({ length: per }, (_, i) =>
    div().w(5).h(6).rounded(1).bg(i < n ? t.accent : pale(t))));
}

// 후보 한 줄입니다: 다음 모델 점 · 순위(탐색을 마친 등급만) · 이름 · 진행(탐색 중이면 누적 n/per 칸, 마쳤으면 받아들임 비율 막대) · 숫자 · 다시 쌓기(↻).
function candidate(t, m, next, exploring, per, where) {
  const judged = !exploring && (m.delegations ?? 0) > 0, bare = !exploring && !judged && Boolean(m.short);
  const done = Math.min(m.explored ?? m.delegations ?? 0, per);
  // 다시 쌓기 표시는 공유 값을 바로 따릅니다(순위는 30초 안에 다시 매겨져, 그사이 다시 눌러 취소되지 않게).
  const reset = shared(RESET)?.[`${m.kind}:${m.id}`]?.at ?? null;
  return h_flex().gap(6).items_center().text_size(12)
    .child(div().size(5).flex_none().rounded_full().when(next, el => el.bg(t.accent)))
    .when(!exploring && Boolean(m.rank), el => el.child(div().w(20).flex_none().text_size(11).text_color(t.dim).child(`No. ${m.rank}`)))
    .child(div().flex_1().min_w(0).truncate().text_color(next ? t.foreground : t.muted).when(next, el => el.font_medium()).child(m.name))
    .when(Boolean(reset), el => el.child(div().flex_none().text_size(10).text_color(t.dim).child(`Since ${day(reset)}`)))
    .when(Boolean(m.shifted), el => el.child(div().flex_none().text_size(10).text_color(t.blocked).child("Changed lately")))
    .when(bare, el => el.child(div().id(`models-bare-${where}-${m.kind}`).flex_none().text_size(10.5).text_color(t.dim).tooltip(PUBLIC_ONLY).child("By public figures")))
    .when(!bare, el => el.child(judged ? bar(t, m.accepted, 59, 6) : steps(t, done, per))
      .child(div().w(34).flex_none().text_size(11).text_color(t.dim).child(judged ? pct(m.accepted) : `${done}/${per}`)))
    .child(div().id(`models-reset-${where}-${`${m.kind}-${m.id}`.replace(/[^\w-]/g, "-")}`).w(14).flex_none().text_size(12)
      .text_color(reset ? t.accent : t.dim).cursor_pointer().hover(s => s.text_color(t.foreground))
      .tooltip(reset ? "Rebuilding from this date. Click to use the earlier records again." : "Rebuild this model's records from now, after it changes. Earlier records stay but are not used.")
      .on_click((_e, cx) => { toggleReset(m); cx.notify(); })
      .child("↻"));
}

// 맨 위 요약입니다: 전체 탐색 진행 막대 · 백분율(탐색은 등급 단위), 탐색을 마친 등급 수, 내 기록, 결과가 적히지 않은 맡김.
// 결과가 안 적힌 맡김 줄의 넘기기를 누르면 그 뒤부터 다시 셉니다. 순위를 다시 매길 때까지(30초 안) 그 줄을 숨깁니다.
// HERDR 한국어 판: 같은 계열이 새 판으로 바뀌었으면(순위 값의 changes, 최근 14일) 한 줄씩 보이고, 확인을 누르면 다음 새 판까지 숨깁니다.
// 공개 수치가 이전 판 것이면 그 판을 덧붙입니다. 등급을 몰라 빠진 모델 줄은 마우스를 올리면 strengths.json 에 적는 안내가 뜹니다.
function overview(t, auto, width) {
  const { need = 0, got = 0, settled = 0, total = 0 } = auto.explore ?? {};
  const acked = (shared(ACK)?.at ?? 0) > (auto.at ?? 0);
  const seen = shared(CHANGES_ACK)?.at ?? 0;
  const changes = (auto.changes ?? []).filter(c => (c.at ?? 0) > seen);
  return v_flex().flex_none().mx(10).mb(8).px(10).py(8).gap(6).rounded(7).bg(t.raised)
    .child(h_flex().items_center().justify_between()
      .child(div().text_size(12).font_medium().text_color(t.foreground).child("Exploration"))
      .child(div().text_size(12).text_color(t.muted).child(pct(need ? got / need : 1))))
    .child(bar(t, need ? got / need : 1, Math.max(40, width - 40), 6))
    .child(h_flex().gap(8).text_size(11).text_color(t.dim)
      .child(div().child(`Explored tiers ${settled}/${total}`))
      .child(div().child(`${auto.turns} turns`))
      .child(div().child(`${auto.delegations} delegated`)))
    .when(Boolean(auto.unlogged) && !acked, el => el.child(h_flex().gap(6).items_center().text_size(11)
      .child(div().flex_1().min_w(0).text_color(t.blocked).child(`${auto.unlogged} delegations have no result logged`))
      .child(div().id("models-unlogged-ack").flex_none().text_color(t.dim).cursor_pointer().hover(s => s.text_color(t.foreground))
        .tooltip("Count again from now. Delegations missed so far are no longer counted.")
        .on_click((_e, cx) => { setShared(ACK, { at: Date.now(), counting: 2 }); cx.notify(); })
        .child("Skip these"))))
    .when(Boolean(auto.inherited), el => el.child(div().text_size(11).text_color(t.blocked).child(`${auto.inherited} subagents ran on the chat's own model (no model given)`)))
    .when(Boolean(auto.unparsed), el => el.child(div().text_size(11).text_color(t.blocked).child(`${auto.unparsed} lines of the results log could not be read`)))
    .when(changes.length > 0, el => el.child(h_flex().gap(6).items_start().text_size(11)
      .child(v_flex().flex_1().min_w(0).gap(2).text_color(t.foreground).children(changes.map(c => div().child(c.numbersFrom
        ? `New version: ${c.fromName} → ${c.toName} (public numbers from ${c.numbersFrom})`
        : `New version: ${c.fromName} → ${c.toName}`))))
      .child(div().id("models-changes-ack").flex_none().text_color(t.dim).cursor_pointer().hover(s => s.text_color(t.foreground))
        .tooltip("Hide these until the next new version.")
        .on_click((_e, cx) => { setShared(CHANGES_ACK, { at: Date.now() }); cx.notify(); })
        .child("Got it"))))
    // HERDR 한국어 판: 설정 › 모델에서 "아껴 쓰기" 를 켠 회사입니다. 다음 모델 · 탐색 · 짝 비교 후보에서 빠져 있습니다.
    .when(Boolean(auto.saving?.length), el => el.child(div().id("models-saving").text_size(11).text_color(t.muted)
      .child(`Used sparingly: ${auto.saving.map(k => COMPANY[k] ?? k).join(", ")}`)))
    // HERDR 한국어 판: 설정 › 모델에서 하나씩 뺀 모델입니다.
    .when(Boolean(auto.off?.length), el => el.child(div().id("models-off").text_size(11).text_color(t.muted)
      .child(`Left out: ${auto.off.map(m => m.name).join(", ")}`)))
    .when(Boolean(auto.unknown?.length), el => el.child(div().id("models-unknown").text_size(11).text_color(t.blocked)
      .tooltip("Write its family and tier in ~/.config/herdr-core/strengths.json to rank it.")
      .child(`Not ranked (no tier yet): ${auto.unknown.map(m => m.name).join(", ")}`)));
}

// 등급별 탐색입니다. 등급마다 이름 · 맡기는 일 · 상태 한 줄, 후보마다 진행 한 줄입니다.
// 아껴 쓰기를 켠 회사의 모델 · 하나씩 뺀 모델(tier.saved)은 그 아래에 흐리게 두고 기록만 보입니다. 다음 모델 · 순위 · 탐색 진행에는 들어가지 않습니다.
function tierCard(t, auto) {
  const per = perOf(auto);
  return v_flex().flex_none().mx(10).mb(8).px(10).py(8).gap(8).rounded(7).bg(t.raised)
    .child(v_flex().gap(2)
      .child(div().text_size(12).font_medium().text_color(t.foreground).child("By tier"))
      .child(div().text_size(10.5).text_color(t.dim).child("● is the model to delegate to next. Squares count results; 10 ends exploring. % is how often its results were accepted. ↻ rebuilds a model after it changes.")))
    .children((auto.tiers ?? []).map(tier => v_flex().gap(3)
      .child(h_flex().gap(6).items_center().text_size(11)
        .child(div().flex_none().text_color(t.foreground).child(TIER[tier.id]))
        .child(div().flex_none().text_color(t.dim).child(TIER_JOB[tier.id]))
        .child(div().flex_1())
        .child(div().flex_none().text_color(t.dim).child(!tier.order.length ? NONE : tier.exploring ? "Exploring" : tier.needed === false && tier.order.length > 1 ? "Chosen by you" : tier.state === "check" ? STATE.check : tier.order.length > 1 ? "Explored" : "Only candidate")))
      .children(tier.order.map(m => candidate(t, m, m.id === tier.next, tier.exploring, per, `tier-${tier.id}`)))
      .when(!tier.order.length, el => el.child(div().id(`models-none-${tier.id}`).pl(11).text_size(11.5).text_color(t.muted).child(NONE_NOTE)))
      .when(!tier.exploring && !tier.next && tier.order.length > 1, el => el.child(div().pl(11).text_size(10.5).text_color(t.dim).child(SPLIT_NOTE)))
      .children([["saved", SAVED, (tier.saved ?? []).filter(m => !m.off)], ["left-out", REMOVED, (tier.saved ?? []).filter(m => m.off)]].filter(([, , list]) => list.length)
        .map(([part, head, list]) => v_flex().id(`models-${part}-${tier.id}`).pt(2).gap(3)
          .child(div().pl(11).text_size(10.5).text_color(t.dim).child(head))
          .children(list.map(m => candidate(t, m, false, (m.explored ?? 0) < per, per, `${part}-${tier.id}`).opacity(0.6)))))));
}

// 칸 지도입니다. 행은 축, 열은 등급이고, 칸마다 다음 모델의 짧은 이름과 진행 막대입니다. 행을 누르면 그 축을 아래에 펼칩니다.
// 탐색 중인 칸은 흐린 이름 · 채우는 중인 막대, 공개 수치로 채워 고른 칸은 진한 이름 · 반투명 막대, 그 축 기록으로 고른 칸은 굵은 이름 · 강조색 막대입니다.
// 칸에 마우스를 올리면 상태 글자가 뜹니다(색만으로 나누지 않게).
function grid(t, auto, selected, view, width) {
  const head = 52, gap = 4;
  const cellW = Math.max(40, Math.floor((width - 20 - 12 - head - gap * 4) / 4));
  const header = h_flex().gap(gap).text_size(10).text_color(t.dim)
    .child(div().w(head).flex_none())
    .children(TIERS.map(id => div().w(cellW).flex_none().truncate().child(TIER[id])));
  const rows = auto.axes.map(a => {
    const on = a.id === selected;
    return h_flex().id(`models-row-${a.id}`).gap(gap).items_center().rounded(5).py(3)
      .when(on, el => el.bg(t.selected)).cursor_pointer().hover(s => s.bg(on ? t.selected : t.hover))
      .on_click((_e, cx) => { view.modelsAxis = a.id; cx.notify(); })
      .child(div().w(head).flex_none().pl(4).truncate().text_size(11).text_color(on ? t.foreground : t.muted).child(AXIS_SHORT[a.id]))
      .children(TIERS.map(id => {
        const tier = a.tiers.find(x => x.id === id);
        const next = tier?.order[0];
        if (!next) return div().w(cellW).flex_none().truncate().text_size(11).text_color(t.dim).child("None");
        const p = progress(tier, perOf(auto));
        const own = tier.state === "mine" && tier.basis === "axis";
        return v_flex().id(`models-cell-${a.id}-${id}`).w(cellW).flex_none().gap(3).tooltip(stateOf(tier))
          .child(div().truncate().text_size(11).text_color(tier.state === "explore" ? t.muted : t.foreground)
            .when(own, el => el.font_semibold()).child(short(next)))
          .child(bar(t, p.ratio, cellW - 6, 3, tier.state === "mine" && !own ? `${t.accent}99` : t.accent));
      }));
  });
  return v_flex().flex_none().mx(10).mb(8).px(6).py(6).gap(2).rounded(7).bg(t.raised).child(header).children(rows)
    .child(div().pt(4).px(4).text_size(10.5).text_color(t.dim)
      .child("Each cell is the model to delegate to next for that kind of work and tier. The bar is that tier's exploration. Dim: exploring, bold: judged by this kind of work."));
}

// 고른 축의 판정입니다. 탐색을 마친 등급만, 등급마다 상태 한 줄과 후보마다 받아들임 비율 한 줄입니다.
function detail(t, a, per, auto) {
  const tiers = a.tiers.filter(x => x.order.length && x.state !== "explore");
  const rows = tiers.map(tier => {
    const [next] = tier.order;
    // 순위대로 놓고, 다음에 맡길 모델은 점으로 보입니다. 확인 차례면 머리에는 순위를 매긴 기록을, 그 아래에 이번 차례의 까닭을 적습니다.
    const ranked = tier.order.every(m => m.rank) ? [...tier.order].sort((x, y) => x.rank - y.rank) : tier.order;
    const note = recheckNote(tier, auto);
    return v_flex().gap(3)
      .child(h_flex().gap(6).items_center().text_size(11)
        .child(div().flex_none().text_color(t.muted).child(TIER[tier.id]))
        .child(div().flex_none().text_color(tier.state === "pinned" ? t.accent : t.dim).child(stateOf(note ? { ...tier, state: "mine" } : tier))))
      .children(ranked.map(m => candidate(t, m, m === next, false, per, `${a.id}-${tier.id}`)))
      .when(Boolean(note), el => el.child(div().pt(2).text_size(10.5).text_color(t.dim).child(note)));
  });
  return v_flex().flex_none().gap(8).px(10).py(8).rounded(7).bg(t.raised)
    .child(h_flex().items_center().justify_between().text_size(12).font_medium()
      .child(div().text_color(t.foreground).child(AXIS[a.id] ?? a.name))
      .child(div().text_size(11).text_color(t.dim).child(`${pct(a.share)} of turns`)))
    .when(Boolean(a.pinned), el => el.child(div().text_size(11).text_color(t.accent).child(`Chosen by you: ${COMPANY[a.pinned] ?? a.pinned}`)))
    .children(rows.length ? rows : [div().text_size(11).text_color(t.dim).child("Axis judgments appear once a tier finishes exploring.")]);
}

// view: 고른 축(modelsAxis)을 두는 왼쪽 메뉴 화면, width: 왼쪽 메뉴 폭.
export function modelsView(t, view = {}, width = 300) {
  const auto = shared(AUTO);
  const error = shared(ERROR);
  const head = h_flex().h(28).flex_none().px(12).items_center().justify_between().text_size(11.5).text_color(t.dim)
    .child(div().child("Models"))
    .child(div().id("models-settings").px(6).rounded(5).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => run("app.settings", { section: "models" })).child("Settings"));
  if (!auto?.axes?.[0]?.tiers) {
    return v_flex().size_full().min_h(0).text_size(12.5).child(head)
      .child(div().px(14).py(4).text_size(12).text_color(t.dim).child("Open a chat tab to rank models. Rankings update as you use them."));
  }
  // 고른 축이 없으면 내 턴이 가장 많은 축을 펼칩니다.
  const busiest = [...auto.axes].sort((a, b) => (b.share ?? 0) - (a.share ?? 0))[0];
  const selected = auto.axes.find(a => a.id === view.modelsAxis) ?? busiest;
  return v_flex().size_full().min_h(0).text_size(12.5)
    .child(head)
    .when(Boolean(shared(OFF)), el => el.child(div().flex_none().px(14).pb(4).text_size(11).text_color(t.blocked).child("Turn records are off")))
    .when(Boolean(error), el => el.child(div().flex_none().px(14).pb(4).text_size(11).text_color(t.blocked).child(`Could not save a turn record: ${error.message}`)))
    .when(Boolean(auto.stale), el => el.child(div().flex_none().px(14).pb(4).text_size(11).text_color(t.blocked)
      .child("Public benchmarks are over 60 days old. Check them again.")))
    .child(v_flex().id("sheet-models").flex_1().min_h(0).overflow_y_scrollbar().mode("hover")
      .child(overview(t, auto, width))
      .when(Boolean(auto.tiers?.length), el => el.child(tierCard(t, auto)))
      .child(grid(t, auto, selected.id, view, width))
      .child(div().flex_none().mx(10).mb(10).child(detail(t, selected, perOf(auto), auto))));
}

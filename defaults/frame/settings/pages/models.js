// HERDR 한국어 판: 설정 › 모델입니다. 성능 축마다 먼저 쓸 회사를 고르고, 축 · 등급마다 판정 상태(탐색 중인지, 누가 다음인지, 그 근거)를 보이며, 턴 기록을 켜고 끕니다.
// 축 · 등급별 다음 모델은 대화 탭이 턴이 끝날 때마다 턴 기록 · 맡긴 결과(mods/chat/turnlog.js)로 골라 공유 값 chat.model-priority-auto 에 둡니다.
// 여기서 고른 회사는 공유 값 chat.model-priority 에 { 축: "claude" | "codex" | "gemini" } 로 두고, 그 축의 모든 등급에서 그 회사 모델을 먼저 씁니다.
// 대화 탭이 30초 안에 순위 파일(~/.config/herdr-core/model-ranking.md)에 반영합니다.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { setShared, shared } from "herdr";

const AUTO = "chat.model-priority-auto";
const MANUAL = "chat.model-priority";
const OFF = "chat.turnlog-off";
const COMPANY = [["claude", "Claude"], ["codex", "Codex"], ["gemini", "Gemini"]];
const AXIS = { agent: "Agent coding", code: "Code writing", image: "Image understanding", reason: "Reasoning" };
// 등급 이름입니다. Light · Medium 은 테마 · 추론 수준 번역과 겹쳐 "work" 를 붙인 글자로 씁니다(왼쪽 메뉴 모델 탭과 같음).
const TIER = { heavy: "Heavy work", medium: "Medium work", light: "Light work", lightest: "Lightest work" };
// 칸의 판정 상태입니다(turnlog.js 의 rank).
const STATE = { explore: "Exploring", mine: "By your records", check: "Checking 2nd", pinned: "Pinned", only: "Only candidate" };
// 탐색을 마치는 맡긴 결과 수입니다(mods/chat/turnlog.js 의 MIN_DELEGATIONS 와 같음).
const MIN_DELEGATIONS = 5;

const pct = x => `${Math.round((x ?? 0) * 100)}%`;
// 빈 칸 · 막대 바탕은 강조색의 옅은 단계입니다(왼쪽 메뉴 모델 탭과 같음).
const pale = t => `${t.accent}33`;
// 한 칸의 탐색 진행(후보마다 5건까지 센 맡긴 결과 / 필요한 수)입니다.
const progress = tier => ({
  need: tier.order.length > 1 ? tier.order.length * MIN_DELEGATIONS : 0,
  got: tier.order.reduce((a, m) => a + Math.min(m.delegations ?? 0, MIN_DELEGATIONS), 0),
});

export const modelsPage = {
  models(t) {
    const auto = shared(AUTO);
    const manual = shared(MANUAL) ?? {};
    const off = Boolean(shared(OFF));
    const records = this.group(t, "Turn records", [
      this.row(t, "Keep turn records",
        "After each turn, save the model, tokens, time, how it ended and the kind of work (no questions or answers). Kept for 180 days.",
        this.toggle(t, "st-turnlog", !off, (_e, cx) => { setShared(OFF, off ? null : true); cx.notify(); })),
    ]);
    if (!auto?.axes?.[0]?.tiers) {
      return v_flex().w_full().gap(26).child(this.group(t, "Model priority", [
        this.row(t, "No ranking yet", "Open a chat tab once. Herdr ranks models from public benchmarks and, as you use them, from your own records.", div()),
      ])).child(records);
    }
    const cells = auto.axes.flatMap(a => a.tiers.filter(x => x.order.length > 1));
    const settled = cells.filter(x => x.state !== "explore").length;
    const need = cells.reduce((a, x) => a + progress(x).need, 0), got = cells.reduce((a, x) => a + progress(x).got, 0);
    const summary = this.group(t, "Model priority", [
      this.row(t, "Exploration", "Each model gets 5 delegated results per axis and tier, then the one whose results were accepted most goes first. Every tenth goes to the runner-up.",
        h_flex().gap(10).items_center().child(this.meter(t, need ? got / need : 1, 140)).child(this.figure(t, `${got}/${need}`))),
      this.row(t, "Explored", null, this.figure(t, `${settled}/${cells.length}`)),
      this.row(t, "Your records", auto.since ? `Since ${auto.since}` : "None yet",
        h_flex().gap(6).text_size(12).text_color(t.muted).child(div().child(`${auto.turns} turns`)).child(div().child(`${auto.delegations} delegated`))),
    ]);
    // 고를 수 있는 회사는 순위에 모델이 하나라도 있는 회사이고, 이미 고른 회사가 빠졌으면 "쓸 수 없음" 으로 둡니다.
    const present = new Set(auto.axes.flatMap(a => a.tiers.flatMap(x => x.order.map(m => m.kind))));
    const axes = auto.axes.map(a => {
      const current = manual[a.id] ?? "auto";
      const options = [["auto", "Automatic"], ...COMPANY.filter(([k]) => present.has(k))];
      if (current !== "auto" && !present.has(current)) options.push([current, "Not available"]);
      const choose = this.row(t, "Use first", `${pct(a.share)} of turns`, this.segmented(t, `st-model-${a.id}`, options, current, (value, cx) => {
        const all = { ...(shared(MANUAL) ?? {}) };
        if (value === "auto") delete all[a.id];
        else all[a.id] = value;
        setShared(MANUAL, Object.keys(all).length ? all : null);
        cx.notify();
      }));
      return this.group(t, AXIS[a.id] ?? a.name, [choose, ...a.tiers.filter(x => x.order.length).map(x => this.tierRow(t, a.id, x))]);
    });
    return v_flex().w_full().gap(26).child(summary).children(axes).child(records);
  },

  // 비율 막대입니다. 바탕은 옅은 단계, 채운 부분은 강조색입니다.
  meter(t, ratio, w, h = 6) {
    const fill = Math.max(0, Math.min(1, ratio ?? 0));
    return div().w(w).h(h).flex_none().rounded(h / 2).bg(pale(t))
      .when(fill > 0, el => el.child(div().h(h).w(Math.max(h, Math.round(w * fill))).rounded(h / 2).bg(t.accent)));
  },

  // 맡긴 결과 n/5 를 다섯 칸으로 그립니다.
  steps(t, n) {
    return h_flex().gap(2).flex_none().children(Array.from({ length: MIN_DELEGATIONS }, (_, i) =>
      div().w(10).h(6).rounded(2).bg(i < n ? t.accent : pale(t))));
  },

  // 큰 숫자 하나(탐색 진행 · 탐색을 마친 칸 수)입니다.
  figure(t, text) {
    return div().text_size(15).font_semibold().text_color(t.foreground).child(text);
  },

  // 한 칸(축 · 등급)의 판정 상태 줄입니다. 왼쪽은 등급 · 상태, 오른쪽은 후보마다 이름 · 진행 · 숫자 한 줄이고, "다음" 표시가 붙은 후보가 다음에 맡길 모델입니다.
  // 진행은 탐색 중이면 맡긴 결과 다섯 칸(n/5), 탐색을 마쳤으면 받아들임 비율 막대(건수)입니다. 턴 기록이 있으면 정상 비율을 덧붙입니다.
  // 조각마다 따로 그려야 번역표가 맞습니다.
  tierRow(t, axis, tier) {
    const [next] = tier.order;
    const color = tier.state === "pinned" ? t.accent : t.muted;
    const model = m => {
      const explored = (m.delegations ?? 0) >= MIN_DELEGATIONS;
      return h_flex().gap(8).items_center()
        .child(div().w(150).flex_none().truncate().text_color(m === next ? t.foreground : t.muted).when(m === next, el => el.font_medium()).child(m.name))
        .child(explored ? this.meter(t, m.accepted, 62) : this.steps(t, m.delegations ?? 0))
        .child(div().w(36).flex_none().text_color(t.dim).child(explored ? pct(m.accepted) : `${m.delegations ?? 0}/${MIN_DELEGATIONS}`))
        .when(explored, el => el.child(div().flex_none().text_color(t.dim).child(`${m.delegations} delegated`)))
        .when(Boolean(m.judged), el => el.child(div().flex_none().text_color(t.dim).child(`ok ${pct(m.reliable)}`)))
        .when(Boolean(m.shifted), el => el.child(div().flex_none().text_color(t.blocked).child("Changed lately")))
        .when(m === next, el => el.child(this.pill(t, "Next", "accent")));
    };
    return h_flex().id(`st-model-${axis}-${tier.id}`).w_full().min_h(40).px(14).py(8).gap(12).items_start()
      .child(v_flex().w(96).flex_none().gap(2)
        .child(div().text_size(12.5).font_medium().text_color(t.foreground).child(TIER[tier.id]))
        .child(div().text_size(11).text_color(color).child(STATE[tier.state] ?? tier.state)))
      .child(v_flex().flex_1().min_w(0).gap(4).text_size(12).children(tier.order.map(model)));
  },
};

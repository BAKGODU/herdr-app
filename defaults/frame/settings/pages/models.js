// HERDR 한국어 판: 설정 › 모델입니다. 위에서부터 기록을 모은 정도, 등급별 표(모델마다 일의 종류별 맡긴 결과 수), 일의 종류(축)마다 네 등급의 순위 · 근거 수치 · 남은 건수, 턴 기록 스위치입니다.
// 기록을 모으는 중인 등급도 지금까지의 순위와 공개 수치를 늘 보입니다(다음에 맡길 모델은 "다음" 표시로 따로).
// 축 · 등급별 다음 모델은 대화 탭이 턴이 끝날 때마다 턴 기록 · 맡긴 결과(mods/chat/turnlog.js)로 골라 공유 값 chat.model-priority-auto 에 둡니다.
// 여기서 고른 회사는 공유 값 chat.model-priority 에 { 축: "claude" | "codex" | "antigravity" } 로 두고, 그 축의 모든 등급에서 그 회사 모델을 먼저 씁니다.
// 대화 탭이 곧바로(1초 안에 알아채) 순위 파일(~/.config/herdr-core/model-ranking.md)에 반영합니다.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run, setShared, shared } from "herdr";

const AUTO = "chat.model-priority-auto";
const MANUAL = "chat.model-priority";
const OFF = "chat.turnlog-off";
// HERDR 한국어 판: 사용량을 아낄 회사들입니다(mods/chat/roster.js 의 SAVING). 다음 모델 · 탐색 · 짝 비교 후보에서 빠집니다.
const SAVING = "chat.model-saving";
const COMPANY = [["claude", "Claude"], ["codex", "Codex"], ["antigravity", "Antigravity"]];
// 축(일의 종류)의 이름 · 표 머리에 쓰는 짧은 이름 · 어떤 일인지입니다. 축은 turnlog.js 의 AXES 와 같습니다.
const AXIS = { agent: "Coding", image: "Image understanding", reason: "Reasoning" };
const AXIS_SHORT = { agent: "Coding", image: "Image", reason: "Reason" };
const AXIS_JOB = {
  agent: "Jobs that edit files, including running commands and tests.",
  image: "Jobs that look at pictures or screens and judge them. Making pictures (Codex, Antigravity) and video or audio (Antigravity) are not ranked, because not every company can do them.",
  reason: "Everything else: reviews, diagnosis, searching and summaries.",
};
const MAKER = { claude: "Anthropic", codex: "OpenAI", antigravity: "Google" };
// 등급 이름과 그 등급에 맡기는 일입니다(왼쪽 메뉴 모델 탭과 같은 글자).
const TIER = { heavy: "Top tier", medium: "Standard tier", light: "Light tier", lightest: "Mini tier" };
const TIER_JOB = { heavy: "Hard calls", medium: "Everyday work", light: "Repetitive work", lightest: "Quick lookups" };
// 칸의 판정 상태입니다(turnlog.js 의 rank, 왼쪽 메뉴 모델 탭과 같은 글자).
const STATE = { explore: "Collecting records", refill: "Refilling records", mine: "By your records", check: "Rechecking a lower rank", pinned: "Chosen by you", only: "Only candidate" };
const stateOf = tier => STATE[tier.state] ?? tier.state;
// 아껴 쓰기를 켠 회사의 모델을 등급 아래에 따로 보일 때의 머리 글자입니다(왼쪽 메뉴 모델 탭과 같은 글자).
const SAVED = "Used sparingly · not picked automatically";
// HERDR 한국어 판: 하나씩 뺀 모델입니다(["codex:astra"], mods/chat/roster.js 의 MODELS_OFF). 등급별 표의 줄 끝 "빼기" 가 씁니다.
const LEFT_OUT = "chat.models-off";
// 하나씩 뺀 모델을 등급 아래에 따로 보일 때의 머리 글자입니다(왼쪽 메뉴 모델 탭과 같은 글자).
const REMOVED = "Left out by you · not picked automatically";
// 모델을 모두 뺀 등급의 상태와 설명입니다(왼쪽 메뉴 모델 탭과 같은 글자).
const NONE = "Not delegated";
const NONE_NOTE = "Every model is left out. The chat does this tier's jobs itself.";
// 그 축 결과가 없어 공개 수치로만 본 후보의 글자와, 축마다 다음 모델이 갈린 등급의 설명입니다(왼쪽 메뉴 모델 탭과 같은 글자).
const PUBLIC_ONLY = "No records yet, by public figures";
const SPLIT_NOTE = "The next model differs by kind of work.";
// HERDR 한국어 판: 다시 쌓기를 누른 모델입니다(왼쪽 메뉴 모델 탭과 같은 값, mods/chat/roster.js 의 MODEL_RESET).
const RESET = "chat.model-reset";
// 아래 순위 확인 차례인 칸의 설명입니다(왼쪽 메뉴 모델 탭의 recheckNote 와 같은 글자).
function recheckNote(tier, auto) {
  const first = tier.state === "check" ? tier.order.find(m => m.rank === 1) : null;
  return first && first !== tier.order[0] ? `${first.name} ranks 1st. One in ${auto?.every ?? 10} goes to a lower rank to see whether the order still holds, and this time it is ${tier.order[0].name}.` : null;
}
const day = ms => { const d = new Date(ms); return `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
// 일의 종류마다 모델 하나가 채울 맡긴 결과 수입니다(순위 값의 explore.per, mods/chat/turnlog.js 의 MIN_DELEGATIONS).
const perOf = auto => auto?.explore?.per ?? 5;
// 근거 수치 줄에 쓰는 짧은 이름입니다(Claude Opus 5.6 → Opus 5.6, GPT-6.2 Sol → Sol 6.2, Gemini 4 Neon → Neon).
const brief = name => String(name ?? "").replace(/^Claude /, "").replace(/^GPT-([\d.]+) (.+)$/, "$2 $1").replace(/^Gemini (?:[\d.]+ )?/, "");

const pct = x => `${Math.round((x ?? 0) * 100)}%`;
// 빈 칸 · 막대 바탕은 강조색의 옅은 단계입니다(왼쪽 메뉴 모델 탭과 같음).
const pale = t => `${t.accent}33`;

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
    // 이 컴퓨터에서 쓸 수 있는 회사가 둘 이상일 때만 보입니다(하나뿐이면 아낄 수 없음). 이미 켠 회사는 목록에서 빠졌어도 끌 수 있게 둡니다.
    const saving = Array.isArray(shared(SAVING)) ? shared(SAVING) : [];
    const usable = new Set((shared("chat.roster")?.agents ?? []).map(a => a.kind));
    const companies = COMPANY.filter(([k]) => usable.has(k) || saving.includes(k));
    const sparing = companies.length < 2 ? null : this.group(t, "Use sparingly", companies.map(([kind, name]) =>
      this.row(t, name, null, this.toggle(t, `st-saving-${kind}`, saving.includes(kind), (_e, cx) => {
        const now = Array.isArray(shared(SAVING)) ? shared(SAVING) : [];
        const next = now.includes(kind) ? now.filter(k => k !== kind) : [...now, kind];
        setShared(SAVING, next.length ? next : null);
        cx.notify();
      }))),
      "Agents don't delegate to a company that is on here, not even to explore or compare. They use it only when you ask, or for a job only its models can do. Chats you open with it yourself are not affected. To stop only one model, use Leave out under By tier.");
    if (!auto?.axes?.[0]?.tiers) {
      return v_flex().w_full().gap(26).child(this.group(t, "Model priority", [
        this.row(t, "No ranking yet", "Open a chat tab once. Herdr ranks models from public benchmarks and, as you use them, from your own records.", div()),
      ])).when(Boolean(sparing), el => el.child(sparing)).child(records);
    }
    const { need = 0, got = 0, settled = 0, total = 0 } = auto.explore ?? {};
    const summary = this.group(t, "Model priority", [
      this.row(t, "Records collected", "For each kind of work and tier, every model first gets 5 delegated results; the one with the fewest goes next. The ranking is shown from the start: until a model has 20 results of that kind, the missing ones are filled in from public figures. The model with the higher accepted rate goes first, then the one with better public figures, and cost decides only when those are close. Every tenth job goes to a lower rank to check the order.",
        h_flex().gap(10).items_center().child(this.meter(t, need ? got / need : 1, 140)).child(this.figure(t, pct(need ? got / need : 1)))),
      this.row(t, "Filled cells", "3 kinds of work × 4 tiers. A cell is filled when every model in it has 5 results of that kind. Only results of delegated work fill it. Work a chat does itself counts only as turns.", this.figure(t, `${settled}/${total}`)),
      this.row(t, "Public figures", "Three independent organisations (Artificial Analysis, Vals AI and Zapier) get one vote each. Company comparison tables are used only for tests none of them has run, and count half as much; half again when the company's own model wins, and half again when only one company made the comparison. Only the latest version of each model is compared.",
        div().text_size(12).text_color(t.muted).child(auto.checked ?? "")),
      this.row(t, "Your records", auto.since ? `Since ${auto.since}` : "None yet",
        h_flex().gap(6).text_size(12).text_color(t.muted).child(div().child(`${auto.turns} turns`)).child(div().child(`${auto.delegations} delegated`))),
      auto.unlogged ? this.row(t, "Results not logged", "Delegations (hc run or the Agent tool) seen in turns without a logged result. Agents are reminded through the ranking file. Unused delegations are logged as unused; Skip these in the Models tab counts again from now.",
        this.figure(t, String(auto.unlogged))) : null,
      auto.inherited ? this.row(t, "Subagents without a model", "Subagents started without a model run on the chat's own model, so the tier was skipped. Chat tabs now send such Claude calls back; agents are reminded through the ranking file.",
        this.figure(t, String(auto.inherited))) : null,
      auto.unparsed ? this.row(t, "Unreadable result lines", "Lines in the delegation results log that don't follow its format. Agents are reminded through the ranking file.",
        this.figure(t, String(auto.unparsed))) : null,
      // HERDR 한국어 판: 최근 14일에 같은 계열이 새 판으로 바뀐 모델입니다(순위 값의 changes). 모델 탭에서 확인을 눌러도 여기에는 남습니다.
      auto.changes?.length ? this.row(t, "New versions", "The CLI now lists a newer version of the same family (last 14 days). It keeps the tier and builds its own records again. Public numbers stay the earlier version's until the built-in table or ~/.config/herdr-core/strengths.json has the new one.",
        v_flex().items_end().gap(2).text_size(12).text_color(t.muted).children(auto.changes.map(c => div().child(c.numbersFrom
          ? `${c.fromName} → ${c.toName} (public numbers from ${c.numbersFrom})`
          : `${c.fromName} → ${c.toName}`)))) : null,
      auto.unknown?.length ? this.row(t, "Not ranked", "Listed by the CLI but its family is in neither the built-in strengths table nor ~/.config/herdr-core/strengths.json, so its tier is unknown. Write its family and tier in that file to rank it.",
        v_flex().items_end().gap(2).text_size(12).text_color(t.muted).children(auto.unknown.map(m => div().child(m.name)))) : null,
    ]);
    // 등급별 표입니다. 등급마다 이름 · 맡기는 일 · 상태와, 후보마다 일의 종류별 맡긴 결과 수입니다.
    const per = perOf(auto);
    const tiers = this.group(t, "By tier", [this.kindHead(t), ...(auto.tiers ?? []).map(x => this.tierRow(t, `st-tier-${x.id}`, x.id,
      x.exploring ? STATE.explore : x.needed === false && x.order.length > 1 ? STATE.pinned : x.order.length > 1 ? "Filled" : STATE.only, t.muted, x.order,
      { isNext: m => m.id === x.next, per, saved: x.saved ?? [], choose: true, note: !x.next && x.order.length > 1 ? SPLIT_NOTE : null }))],
      "Squares and numbers are delegated results per kind of work; 5 fills a cell. ↻ rebuilds a model's records from now after it changes (earlier records stay but are not used). Leave out stops delegating to that one model, and new chats don't start with it.");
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
      // 네 등급을 늘 보입니다. 순위대로 놓고, 다음에 맡길 모델은 "다음" 표시로 보입니다. 확인 차례면 이번 차례의 까닭을 적습니다.
      return this.group(t, AXIS[a.id] ?? a.name, [choose, ...a.tiers.filter(x => x.order.length).map(x => {
        const ranked = x.order.every(m => m.rank) ? [...x.order].sort((p, q) => p.rank - q.rank) : x.order;
        const left = x.state === "explore" || x.state === "refill" ? ranked.reduce((n, m) => n + (m.left ?? 0), 0) : 0;
        return this.tierRow(t, `st-model-${a.id}-${x.id}`, x.id, stateOf(x), x.state === "pinned" ? t.accent : t.muted, ranked,
          { isNext: m => ranked.length > 1 && m === x.order[0], per, left, note: recheckNote(x, auto), figures: x });
      })], AXIS_JOB[a.id]);
    });
    return v_flex().w_full().gap(26).child(summary).when(Boolean(sparing), el => el.child(sparing)).child(tiers).children(axes).child(records);
  },

  // 비율 막대입니다. 바탕은 옅은 단계, 채운 부분은 강조색입니다.
  meter(t, ratio, w, h = 6) {
    const fill = Math.max(0, Math.min(1, ratio ?? 0));
    return div().w(w).h(h).flex_none().rounded(h / 2).bg(pale(t))
      .when(fill > 0, el => el.child(div().h(h).w(Math.max(h, Math.round(w * fill))).rounded(h / 2).bg(t.accent)));
  },

  // 등급별 표의 머리 줄입니다: 왼쪽 칸(등급) · 모델 이름 자리를 비우고 일의 종류를 적습니다. 열 너비는 kindCells 와 같습니다.
  kindHead(t) {
    return h_flex().id("st-tier-head").w_full().px(14).py(6).gap(12).items_center().text_size(11).text_color(t.dim)
      .child(div().w(110).flex_none())
      .child(h_flex().flex_1().min_w(0).gap(8).child(div().w(118).flex_none())
        .children(Object.keys(AXIS_SHORT).map(id => div().w(58).flex_none().truncate().child(AXIS_SHORT[id]))));
  },

  // 모델 하나의 일의 종류별 맡긴 결과입니다: 칸(5건까지)과 모두 센 수.
  kindCells(t, m, per) {
    return Object.keys(AXIS_SHORT).map(id => {
      const n = m.kinds?.[id] ?? 0;
      return h_flex().w(58).flex_none().gap(4).items_center().child(this.steps(t, Math.min(n, per), per))
        .child(div().text_size(11).text_color(n ? t.muted : t.dim).child(String(n)));
    });
  },

  // 순위 아래의 근거 수치입니다: 독립 기관의 시험마다 한 줄(잰 기관을 줄 끝에), 회사 발표는 "회사 발표 n개" 를 누르면 시험마다 한 줄(회사 이름을 누르면 그 발표를 엶). 줄마다 높은 값부터 놓습니다.
  figureLines(t, id, cell, models) {
    const line = (key, label, list, from) => h_flex().id(key).gap(10).items_center().text_size(11).text_color(t.dim)
      .child(div().w(132).flex_none().truncate().child(label))
      .children([...list].sort((a, b) => b[1] - a[1]).map(([name, v]) => h_flex().flex_none().gap(4).child(div().child(name)).child(div().text_color(t.muted).font_medium().child(String(v)))))
      .when(Boolean(from), el => el.child(from));
    // 같은 시험을 두 기관이 쟀으면 두 줄로 나란히 둬 값이 맞는지 보이게 합니다. 줄 끝은 잰 기관입니다.
    const tests = [...new Map(models.flatMap(m => (m.values ?? []).map(([k, , by]) => [`${k}|${by}`, [k, by]]))).values()].sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    // 한 모델만 받은 시험은 순위에 쓰지 않으므로(turnlog.js 의 publicEdge) 보이지 않습니다.
    const own = tests.map(([k, by]) => [k, by, models.map(m => [brief(m.name), m.values?.find(x => x[0] === k && x[2] === by)?.[1]]).filter(([, v]) => typeof v === "number")])
      .filter(([, , list]) => list.length > 1 || models.length < 2)
      .map(([k, by, list]) => line(`${id}-figure-${`${k}-${by}`.replace(/[^\w]/g, "-")}`, k, list, div().flex_none().child(by)));
    const said = models.length > 1 ? cell.announced ?? [] : [];
    this.saidOpen ??= new Set();
    const open = this.saidOpen.has(id);
    const nameOf = x => brief(models.find(m => m.id === x)?.name ?? x);
    return v_flex().pt(2).gap(2).children(own)
      .when(said.length > 0, el => el.child(h_flex().child(div().id(`${id}-said`).flex_none().text_size(11).text_color(t.accent).cursor_pointer().hover(s => s.text_color(t.foreground))
        .tooltip("Comparison tables from the companies' own announcements. No independent organisation has run these tests, so they count half as much or less.")
        .on_click((_e, cx) => { if (open) this.saidOpen.delete(id); else this.saidOpen.add(id); cx.notify(); })
        .child(open ? "Hide company figures" : said.length === 1 ? "1 company figure" : `${said.length} company figures`))))
      .when(open, el => el.children(said.map((r, i) => line(`${id}-said-${i}`, r.test, Object.entries(r.scores).map(([x, v]) => [nameOf(x), v]),
        div().id(`${id}-said-${i}-open`).flex_none().text_color(t.accent).when(Boolean(r.url), x => x.cursor_pointer().hover(s => s.text_color(t.foreground)).on_click(() => run("app.open_link", { link: r.url })))
          .child(MAKER[r.by] ?? r.by)))));
  },

  // 맡긴 결과 n/per 를 per 칸으로 그립니다.
  steps(t, n, per) {
    return h_flex().gap(1).flex_none().children(Array.from({ length: per }, (_, i) =>
      div().w(6).h(6).rounded(1).bg(i < n ? t.accent : pale(t))));
  },

  // 큰 숫자 하나(기록을 모은 정도 · 다 채운 칸 수)입니다.
  figure(t, text) {
    return div().text_size(15).font_semibold().text_color(t.foreground).child(text);
  },

  // 한 등급(또는 축 · 등급 칸)의 줄입니다. 왼쪽은 등급 이름 · 맡기는 일 · 상태, 오른쪽은 후보마다 한 줄이고, "다음" 표시가 붙은 후보가 다음에 맡길 모델입니다.
  // 조각마다 따로 그려야 번역표가 맞습니다.
  // - choose 가 참(등급별 표): 이름 · 일의 종류별 맡긴 결과 수 · 빼기(그 모델 하나만). 모두 빼면 그 등급의 일은 맡기지 않습니다.
  //   자리는 순위가 아니라 고른 값(LEFT_OUT)으로 정해, 누르면 순위를 다시 매기기 전에도 줄과 단추가 바로 옮겨 갑니다.
  // - figures 가 있으면(일의 종류별 칸): 순위 · 이름 · 받아들임 비율 · 맡긴 결과 수 · 남은 건수이고, 그 아래에 순위의 근거 수치를 둡니다. 기록이 없으면 공개 수치로 봤다고 적습니다.
  // 줄 끝의 ↻ 는 그 모델의 기록을 지금부터 다시 쌓습니다(다시 누르면 취소). 누른 날은 이름 옆에 적습니다.
  // left 는 그 칸에 남은 건수, note 는 후보 아래에 적는 설명입니다(아래 순위 확인 차례의 까닭, 일의 종류마다 다음 모델이 갈림).
  // saved 는 아껴 쓰기를 켠 회사의 모델과 하나씩 뺀 모델(off)입니다. 후보 아래에 머리 글자를 따로 붙여 흐리게 두고 기록만 보입니다.
  tierRow(t, id, tierId, state, color, order, { isNext, per, left = 0, note = null, saved = [], choose = false, figures = null }) {
    const out = Array.isArray(shared(LEFT_OUT)) ? shared(LEFT_OUT) : [];
    const isOut = m => out.includes(`${m.kind}:${m.family}`);
    const staying = choose ? [...order, ...saved.filter(m => m.off)].filter(m => !isOut(m)) : order;
    const removed = choose ? [...order, ...saved].filter(isOut) : [], sparing = saved.filter(m => !m.off && !isOut(m));
    const last = staying.length < 2, none = choose && !staying.length;
    const model = (m, kept = false) => {
      const next = !kept && isNext(m), has = (m.delegations ?? 0) > 0;
      const key = `${m.kind}:${m.id}`;
      // 다시 쌓기 표시는 공유 값을 바로 따릅니다(순위는 30초 안에 다시 매겨짐).
      const reset = shared(RESET)?.[key]?.at ?? null;
      const gone = isOut(m), safe = key.replace(/[^\w-]/g, "-");
      return h_flex().gap(8).items_center()
        .when(!choose && Boolean(m.rank), el => el.child(div().w(30).flex_none().whitespace_nowrap().text_color(t.dim).child(`No. ${m.rank}`)))
        .child(div().w(choose ? 118 : 116).flex_none().truncate().text_color(next ? t.foreground : t.muted).when(next, el => el.font_medium()).child(m.name))
        .when(choose, el => el.children(this.kindCells(t, m, per)))
        .when(!choose && has, el => el.child(this.meter(t, m.accepted, 56))
          .child(div().w(34).flex_none().text_color(t.muted).child(pct(m.accepted)))
          .child(div().id(`${id}-count-${safe}`).flex_none().text_color(t.dim)
            .when(Boolean(m.judged), x => x.tooltip(`${m.judged} chat turns with this model, ${pct(m.reliable)} ended normally`))
            .child(`${m.delegations} delegated`)))
        .when(!choose && !has, el => el.child(div().flex_none().text_color(t.dim).child(PUBLIC_ONLY)))
        .when(!choose && Boolean(left) && (m.left ?? 0) > 0, el => el.child(div().flex_none().text_color(t.dim).child(`${m.left} to go`)))
        .when(Boolean(reset), el => el.child(div().flex_none().text_color(t.dim).child(`Since ${day(reset)}`)))
        .when(Boolean(m.shifted), el => el.child(div().flex_none().text_color(t.blocked).child("Changed lately")))
        .when(next && !choose, el => el.child(this.pill(t, "Next", "accent")))
        .child(div().flex_1())
        .when(choose && Boolean(m.family) && (gone || !kept), el => el.child(div().id(`${id}-out-${safe}`).flex_none().px(4).rounded(4).text_size(11.5)
          .text_color(gone ? t.accent : t.dim).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip(gone ? "Let agents delegate to this model again."
            : last ? "This is the last model in this tier. Without it, agents don't delegate this tier's jobs and the chat does them itself. Chats you open with it yourself are not affected."
            : "Agents stop delegating to this model and to other versions of it. Chats you open with it yourself are not affected.")
          .on_click((_e, cx) => {
            const now = Array.isArray(shared(LEFT_OUT)) ? shared(LEFT_OUT) : [], name = `${m.kind}:${m.family}`;
            const next = now.includes(name) ? now.filter(k => k !== name) : [...now, name];
            setShared(LEFT_OUT, next.length ? next : null);
            cx.notify();
          })
          .child(gone ? "Put back" : "Leave out")))
        .when(choose, el => el.child(div().id(`${id}-reset-${safe}`).flex_none().px(4).rounded(4).text_size(13)
          .text_color(reset ? t.accent : t.dim).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip(reset ? "Rebuilding from this date. Click to use the earlier records again." : "Rebuild this model's records from now, after it changes. Earlier records stay but are not used.")
          .on_click((_e, cx) => {
            const all = { ...(shared(RESET) ?? {}) };
            if (all[key]) delete all[key];
            else all[key] = { at: Date.now() };
            setShared(RESET, Object.keys(all).length ? all : null);
            cx.notify();
          })
          .child("↻")));
    };
    return h_flex().id(id).w_full().min_h(40).px(14).py(8).gap(12).items_start()
      .child(v_flex().w(110).flex_none().gap(2)
        .child(div().text_size(12.5).font_medium().text_color(t.foreground).child(TIER[tierId]))
        .child(div().text_size(11).text_color(t.dim).child(TIER_JOB[tierId]))
        .child(div().text_size(11).text_color(color).child(none ? NONE : state))
        .when(left > 0, el => el.child(div().text_size(11).text_color(t.dim).child(`${left} to go`))))
      .child(v_flex().flex_1().min_w(0).gap(4).text_size(12).children(staying.map(m => model(m)))
        .when(none, el => el.child(div().id(`${id}-none`).text_size(12).text_color(t.muted).child(NONE_NOTE)))
        .when(Boolean(note), el => el.child(div().text_size(11).text_color(t.dim).child(note)))
        .when(Boolean(figures), el => el.child(this.figureLines(t, id, figures, order)))
        .children([["saved", SAVED, sparing], ["left-out", REMOVED, removed]].filter(([, , list]) => list.length).map(([part, head, list]) => v_flex().id(`${id}-${part}`).pt(2).gap(4)
          .child(div().text_size(11).text_color(t.dim).child(head))
          .children(list.map(m => model(m, true).opacity(0.6))))));
  },
};

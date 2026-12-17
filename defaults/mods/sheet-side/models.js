// HERDR 한국어 판: 왼쪽 메뉴 모델 탭(props {part: "models"})입니다. 성능 축마다, 등급(무거움 ~ 제일 가벼움)별로 다음에 맡길 모델과 그 근거를 보입니다.
// 값은 대화 탭이 턴이 끝날 때마다 턴 기록 · 맡긴 결과(chat/turnlog.js)와 공개 수치(chat/strengths.js)로 골라 공유 값 chat.model-priority-auto 에 둡니다.
// 설정 › 모델에서 축마다 고른 회사(chat.model-priority)는 그 축의 모든 등급에서 먼저 쓰고 "지정" 으로 보입니다.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run, shared } from "herdr";

const AUTO = "chat.model-priority-auto";
const ERROR = "chat.turnlog-error";
const OFF = "chat.turnlog-off";
const COMPANY = { claude: "Claude", codex: "Codex", gemini: "Gemini" };
// 등급 이름입니다. Light · Medium 은 테마 · 추론 수준 번역과 겹쳐 "work" 를 붙인 글자로 씁니다.
const TIER = { heavy: "Heavy work", medium: "Medium work", light: "Light work", lightest: "Lightest work" };
const AXIS = { agent: "Agent coding", code: "Code writing", image: "Image understanding", reason: "Reasoning" };
// 탐색을 마치는 맡긴 결과 수입니다(chat/turnlog.js 의 MIN_DELEGATIONS 와 같음).
const MIN_DELEGATIONS = 5;

const pct = x => `${Math.round((x ?? 0) * 100)}%`;

// 칸의 상태 표시입니다. 조각마다 따로 그려야 번역표가 조각 단위로 맞습니다.
function badge(t, tier, m) {
  if (tier.state === "explore") return [["Exploring", t.working], [`${m.delegations}/${MIN_DELEGATIONS}`, t.dim]];
  if (tier.state === "pinned") return [["Pinned", t.accent]];
  if (tier.state === "mine") return [["Mine", t.foreground]];
  if (tier.state === "check") return [["Checking 2nd", t.working]];
  return [];
}

// 모델 한 줄의 근거 조각들입니다: 맡긴 결과 · 턴 · 턴당 환산 금액 · 공개 수치.
function why(m) {
  const parts = [];
  if (m.delegations) parts.push(`${m.delegations} delegated`, `accepted ${pct(m.accepted)}`);
  if (m.judged) parts.push(`${m.judged} turns`, `ok ${pct(m.reliable)}`);
  if (m.cost != null) parts.push(`$${m.cost.toFixed(3)}/turn`);
  if (!parts.length) for (const [k, v] of m.values ?? []) parts.push(`${k} ${v}`);
  if (!parts.length) parts.push("No data yet");
  return parts;
}

export function modelsView(t) {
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
  const intro = auto.turns || auto.delegations
    ? `Your records: ${auto.turns} turns, ${auto.delegations} delegated since ${auto.since ?? ""}`
    : "No records yet: exploring each model in turn";
  return v_flex().size_full().min_h(0).text_size(12.5)
    .child(head)
    .child(div().flex_none().px(14).pb(4).text_size(11).text_color(t.dim).child(intro))
    .when(Boolean(shared(OFF)), el => el.child(div().flex_none().px(14).pb(4).text_size(11).text_color(t.blocked).child("Turn records are off")))
    .when(Boolean(error), el => el.child(div().flex_none().px(14).pb(4).text_size(11).text_color(t.blocked).child(`Could not save a turn record: ${error.message}`)))
    .when(Boolean(auto.stale), el => el.child(div().flex_none().px(14).pb(4).text_size(11).text_color(t.blocked)
      .child("Public benchmarks are over 60 days old. Check them again.")))
    .child(v_flex().id("sheet-models").flex_1().min_h(0).px(10).gap(10).overflow_y_scrollbar().mode("hover").children(auto.axes.map(a => {
      const tiers = a.tiers.filter(x => x.order.length);
      const rows = tiers.map(tier => {
        const [next, ...rest] = tier.order;
        return v_flex().gap(1).text_size(12)
          .child(h_flex().gap(6).items_center()
            .child(div().w(72).flex_none().truncate().text_size(11).text_color(t.dim).child(TIER[tier.id]))
            .child(div().min_w(0).truncate().text_color(t.foreground).child(next.name))
            .children(badge(t, tier, next).map(([label, color]) => div().flex_none().text_size(10).text_color(color).child(label)))
            .when(Boolean(next.shifted), el => el.child(div().flex_none().text_size(10).text_color(t.blocked).child("Changed lately"))))
          .child(h_flex().pl(78).gap(4).overflow_hidden().text_size(11).text_color(t.dim).children(why(next).map(p => div().flex_none().child(p))))
          .when(rest.length > 0, el => el.child(h_flex().pl(78).gap(4).overflow_hidden().text_size(11).text_color(t.dim)
            .child(div().flex_none().child("Then"))
            .children(rest.map(m => div().flex_none().child(m.name)))));
      });
      return v_flex().flex_none().gap(6).px(6).py(6).rounded(7).bg(t.raised)
        .child(h_flex().items_center().justify_between().text_size(12).font_medium()
          .child(div().text_color(t.foreground).child(AXIS[a.id] ?? a.name))
          .child(div().text_size(11).text_color(t.dim).child(`${pct(a.share)} of turns`)))
        .when(Boolean(a.pinned), el => el.child(div().text_size(11).text_color(t.accent).child(`Pinned: ${COMPANY[a.pinned] ?? a.pinned}`)))
        .children(rows.length ? rows : [div().text_size(11).text_color(t.dim).child("No usable model")]);
    })));
}

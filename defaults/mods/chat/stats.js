// HERDR 한국어 판: 대화 탭의 사용량 통계입니다.
// 턴이 끝날 때마다(main.js 의 done) 날짜 · 에이전트 · 모델별로 턴 수 · 토큰 · 금액을 공유 값 chat.usage-days 에 더하고, 90일까지 둡니다.
// 화면(props {panel: "stats"})은 오늘 · 7일 · 30일 합계, 14일 토큰 막대, 30일 모델별 표를 보입니다.
// 금액은 claude 가 알린 API 가격 기준 값(total_cost_usd)이라 Codex · Antigravity 는 비어 있고, 요금제 사용량과는 다릅니다.

import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { shared, setShared } from "herdr";
import { raw } from "./common.js";

const DAYS = "chat.usage-days";
const KEEP_DAYS = 90;

const pad = (n) => String(n).padStart(2, "0");
export const dayKey = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// 끝난 턴 하나를 그날 · 그 모델 칸에 더합니다. stats: { input, output, cost } (없는 값은 0 으로 셈).
export function recordTurn(kind, model, stats, now = Date.now()) {
  const all = { ...(shared(DAYS) ?? {}) };
  const day = dayKey(now);
  const key = `${kind}:${model || "default"}`;
  const cell = { turns: 0, input: 0, output: 0, cost: 0, ...(all[day]?.[key] ?? {}) };
  cell.turns += 1;
  cell.input += Number(stats?.input) || 0;
  cell.output += Number(stats?.output) || 0;
  cell.cost += Number(stats?.cost) || 0;
  all[day] = { ...(all[day] ?? {}), [key]: cell };
  const oldest = dayKey(now - KEEP_DAYS * 86400000);
  for (const d of Object.keys(all)) if (d < oldest) delete all[d];
  setShared(DAYS, all);
}

// 오늘부터 거꾸로 n 일의 [{ day, cells: { "claude:opus": {...} } }] 입니다(오래된 날이 앞).
export function lastDays(n, now = Date.now(), all = shared(DAYS) ?? {}) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const day = dayKey(now - i * 86400000);
    out.push({ day, cells: all[day] ?? {} });
  }
  return out;
}

export function sum(days) {
  const total = { turns: 0, input: 0, output: 0, cost: 0 };
  for (const { cells } of days) for (const c of Object.values(cells)) for (const k of Object.keys(total)) total[k] += c[k] ?? 0;
  return total;
}

export function byModel(days) {
  const out = {};
  for (const { cells } of days) {
    for (const [key, c] of Object.entries(cells)) {
      const m = (out[key] ??= { turns: 0, input: 0, output: 0, cost: 0 });
      for (const k of Object.keys(m)) m[k] += c[k] ?? 0;
    }
  }
  return Object.entries(out).sort((a, b) => (b[1].input + b[1].output) - (a[1].input + a[1].output));
}

const tokens = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(Math.round(n)));
const money = (n) => (n > 0 ? `$${n < 10 ? n.toFixed(2) : n.toFixed(0)}` : "-");

export function statsView(t, now = Date.now()) {
  const fortnight = lastDays(14, now);
  const month = lastDays(30, now);
  const tile = (id, label, s) => v_flex().id(id).flex_1().min_w(0).px(12).py(10).gap(2).rounded(8).border_1().border_color(t.border).bg(t.background)
    .child(div().text_size(11).text_color(t.dim).child(label))
    .child(div().text_size(20).font_semibold().text_color(t.foreground).child(raw(tokens(s.input + s.output))))
    .child(div().text_size(11).text_color(t.muted).child(`${s.turns} turns · ${money(s.cost)}`));
  const totals = fortnight.map((d) => sum([d]));
  const peak = Math.max(1, ...totals.map((s) => s.input + s.output));
  // 막대 한 줄(한 계열)이라 범례 없이 제목이 이름을 말합니다. 막대마다 그날 값을 툴팁으로 보입니다.
  const bars = h_flex().id("stats-bars").h(120).gap(2).items_end().px(2)
    .children(fortnight.map((d, i) => {
      const s = totals[i];
      const value = s.input + s.output;
      const h = value ? Math.max(3, Math.round((value / peak) * 112)) : 1;
      return v_flex().id(`stats-bar-${i}`).flex_1().h_full().justify_end().cursor_default()
        .tooltip(`${d.day} · ${tokens(value)} tokens · ${s.turns} turns · ${money(s.cost)}`)
        .child(div().w_full().h(h).rounded_t(4).bg(value ? t.accent : t.border));
    }));
  const axis = h_flex().gap(2).px(2).text_size(10).text_color(t.dim)
    .children(fortnight.map((d, i) => div().flex_1().text_center().child(i % 2 === 0 || i === 13 ? raw(d.day.slice(5)) : "")));
  const models = byModel(month);
  // 값 칸은 번역표를 거치지 않게(raw), 머리 칸은 번역되게 그립니다.
  const cell = (text, w, head = false) => div().w(w).flex_none().text_right().child(head ? text : raw(text));
  const table = v_flex().id("stats-models").gap(0).text_size(12)
    .child(h_flex().px(10).py(6).gap(8).text_size(11).text_color(t.dim).border_b_1().border_color(t.border)
      .child(div().flex_1().child("Agent · model")).child(cell("Turns", 60, true)).child(cell("Input", 80, true)).child(cell("Output", 80, true)).child(cell("Cost", 70, true)))
    .children(models.map(([key, m], i) => h_flex().id(`stats-model-${i}`).px(10).py(6).gap(8).text_color(t.foreground)
      .when(i % 2 === 1, (el) => el.bg(t.raised))
      .child(div().flex_1().min_w(0).truncate().child(raw(key.replace(":", " · "))))
      .child(cell(String(m.turns), 60)).child(cell(tokens(m.input), 80)).child(cell(tokens(m.output), 80)).child(cell(money(m.cost), 70))));
  return v_flex().id("chat-stats").size_full().min_h(0).overflow_y_scrollbar().p(18).gap(16).bg(t.background).text_color(t.foreground)
    .child(v_flex().gap(4)
      .child(div().text_size(16).font_semibold().child("Chat usage"))
      .child(div().text_size(11.5).text_color(t.dim).child("Turns finished in Herdr chat tabs. Cost is Claude's API-price estimate, not your plan's usage.")))
    .child(h_flex().gap(10)
      .child(tile("stats-today", "Today", sum(lastDays(1, now))))
      .child(tile("stats-week", "Last 7 days", sum(lastDays(7, now))))
      .child(tile("stats-month", "Last 30 days", sum(month))))
    .child(v_flex().gap(6)
      .child(div().text_size(12).font_medium().text_color(t.muted).child("Tokens per day (14 days)"))
      .child(bars)
      .child(axis))
    .child(v_flex().gap(6)
      .child(div().text_size(12).font_medium().text_color(t.muted).child("By model (30 days)"))
      .child(models.length ? table : div().text_size(12).text_color(t.dim).child("No turns yet.")));
}

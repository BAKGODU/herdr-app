// HERDR 한국어 판: 예약 자동화의 일정 계산과 실행입니다. 왼쪽 메뉴 맨 아래 줄(main.js 의 part "foot")이 30초마다 tick 을 부릅니다.
// 정의는 공유 값 automations(automations mod 가 고침), 다음 · 마지막 실행은 automations.state, 실행 기록은 automations.runs 에 둡니다.
//
// 일정(schedule): { kind: "daily" | "weekdays" | "weekly" | "hours", time: "HH:MM", day: 0~6(일~토, weekly), every: N(hours) }
// 앱이 꺼져 있어 놓친 때는 CATCH_UP_MS 안이면 한 번만 따라잡고, 더 지났으면 건너뛴 것으로 적습니다.

import { run, shared, setShared } from "herdr";

export const CATCH_UP_MS = 12 * 3600_000;
const RUNS_KEEP = 100;

function at(dayMs, time) {
  const [h, m] = String(time ?? "09:00").split(":").map((n) => Number(n) || 0);
  const d = new Date(dayMs);
  d.setHours(h, m, 0, 0);
  return d.getTime();
}

// now 이하에서 가장 최근의 정해진 때입니다(없으면 null). hours 는 만든 때(created)부터 N 시간마다입니다.
export function lastSlot(schedule, now, created = 0) {
  const s = schedule ?? {};
  if (s.kind === "hours") {
    const every = Math.max(1, Number(s.every) || 1) * 3600_000;
    if (now < created + every) return null;
    return created + Math.floor((now - created) / every) * every;
  }
  for (let back = 0; back < 8; back++) {
    const day = new Date(now);
    day.setDate(day.getDate() - back);
    const slot = at(day.getTime(), s.time);
    if (slot > now) continue;
    const weekday = new Date(slot).getDay();
    if (s.kind === "weekdays" && (weekday === 0 || weekday === 6)) continue;
    if (s.kind === "weekly" && weekday !== Number(s.day ?? 1)) continue;
    return slot;
  }
  return null;
}

// now 다음의 정해진 때입니다.
export function nextSlot(schedule, now, created = 0) {
  const s = schedule ?? {};
  if (s.kind === "hours") {
    const every = Math.max(1, Number(s.every) || 1) * 3600_000;
    const start = Math.max(created, 0);
    return now < start ? start + every : start + (Math.floor((now - start) / every) + 1) * every;
  }
  for (let ahead = 0; ahead < 9; ahead++) {
    const day = new Date(now);
    day.setDate(day.getDate() + ahead);
    const slot = at(day.getTime(), s.time);
    if (slot <= now) continue;
    const weekday = new Date(slot).getDay();
    if (s.kind === "weekdays" && (weekday === 0 || weekday === 6)) continue;
    if (s.kind === "weekly" && weekday !== Number(s.day ?? 1)) continue;
    return slot;
  }
  return null;
}

// 이번에 할 일입니다: "run" · "catch-up"(놓친 것 따라잡기) · "skip"(너무 오래 지남) · null.
export function decide(a, now, last) {
  if (!a?.enabled) return null;
  const slot = lastSlot(a.schedule, now, a.created ?? 0);
  if (slot === null || slot < (a.created ?? 0) || (last ?? 0) >= slot) return null;
  const late = now - slot;
  if (late <= 5 * 60_000) return { action: "run", slot };
  return late <= CATCH_UP_MS ? { action: "catch-up", slot } : { action: "skip", slot };
}

// 대화 탭을 열어 프롬프트를 보냅니다(chat mod 의 props.task 가 첫 질문으로 보냄).
export function start(a) {
  const agent = a.agent === "codex" ? "codex" : "claude";
  run("tab.new", { mod: "chat", name: a.name || "Automation", folder: a.folder || undefined, props: { agent, folder: a.folder || undefined, task: a.prompt } });
}

export function record(a, slot, how, now = Date.now()) {
  const runs = [{ id: a.id, name: a.name, at: now, slot, how }, ...(shared("automations.runs") ?? [])].slice(0, RUNS_KEEP);
  setShared("automations.runs", runs);
}

export function tick(now = Date.now()) {
  const list = shared("automations") ?? [];
  if (!Array.isArray(list)) return;
  const state = { ...(shared("automations.state") ?? {}) };
  let changed = false;
  for (const a of list) {
    const was = state[a.id] ?? {};
    const todo = decide(a, now, was.last);
    let last = was.last ?? null;
    if (todo) {
      if (todo.action !== "skip") start(a);
      record(a, todo.slot, todo.action, now);
      last = todo.slot;
    }
    const next = a.enabled ? nextSlot(a.schedule, now, a.created ?? 0) : null;
    if (last !== was.last || next !== was.next) {
      state[a.id] = { last, next };
      changed = true;
    }
  }
  for (const id of Object.keys(state)) {
    if (!list.some((a) => a.id === id)) { delete state[id]; changed = true; }
  }
  if (changed) setShared("automations.state", state);
}

// HERDR 한국어 판: 설정 › 모델입니다. 성능 축마다 먼저 쓸 회사를 고르고, 턴 기록을 켜고 끕니다.
// 축 · 등급별 다음 모델은 대화 탭이 턴이 끝날 때마다 턴 기록 · 맡긴 결과(mods/chat/turnlog.js)로 골라 공유 값 chat.model-priority-auto 에 둡니다.
// 여기서 고른 회사는 공유 값 chat.model-priority 에 { 축: "claude" | "codex" | "gemini" } 로 두고, 그 축의 모든 등급에서 그 회사 모델을 먼저 씁니다.
// 대화 탭이 30초 안에 순위 파일(~/.config/herdr-core/model-ranking.md)에 반영합니다.
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { setShared, shared } from "herdr";

const AUTO = "chat.model-priority-auto";
const MANUAL = "chat.model-priority";
const OFF = "chat.turnlog-off";
const COMPANY = [["claude", "Claude"], ["codex", "Codex"], ["gemini", "Gemini"]];
const AXIS = { agent: "Agent coding", code: "Code writing", image: "Image understanding", reason: "Reasoning" };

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
    // 고를 수 있는 회사는 순위에 모델이 하나라도 있는 회사이고, 이미 고른 회사가 빠졌으면 "쓸 수 없음" 으로 둡니다.
    const present = new Set(auto.axes.flatMap(a => a.tiers.flatMap(x => x.order.map(m => m.kind))));
    const rows = auto.axes.map(a => {
      const current = manual[a.id] ?? "auto";
      const options = [["auto", "Automatic"], ...COMPANY.filter(([k]) => present.has(k))];
      if (current !== "auto" && !present.has(current)) options.push([current, "Not available"]);
      const next = a.tiers.filter(x => x.order.length).map(x => x.order[0].name).join(" · ");
      return this.row(t, AXIS[a.id] ?? a.name, next || "No usable model", this.segmented(t, `st-model-${a.id}`, options, current, (value, cx) => {
        const all = { ...(shared(MANUAL) ?? {}) };
        if (value === "auto") delete all[a.id];
        else all[a.id] = value;
        setShared(MANUAL, Object.keys(all).length ? all : null);
        cx.notify();
      }));
    });
    return v_flex().w_full().gap(26).child(this.group(t, "Model priority", rows,
      "Automatic first tries each model in turn until it has 5 delegated results on that axis and tier, then picks by how often its results were accepted. Pick a company to use it first on that axis."))
      .child(records);
  },
};

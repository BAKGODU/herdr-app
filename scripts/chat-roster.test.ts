// HERDR 한국어 판: 대화 탭 에이전트 안내(defaults/mods/chat/roster.js 의 hcGuide)가 근거 있는 강점(strengths.js)과
// 맡긴 결과 기록을, 이 컴퓨터의 모델 목록에 있는 모델만 골라 넣는지 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const strip = (s: string) => s.replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const strengths = strip(await readFile(new URL("../defaults/mods/chat/strengths.js", import.meta.url), "utf8"));
const roster = strip(await readFile(new URL("../defaults/mods/chat/roster.js", import.meta.url), "utf8"));

function guide(value: unknown) {
  const stub = () => { throw new Error("not in this test"); };
  return new Function("exec", "knownAgents", "machines", "shared", "setShared", "claudeAccount", "claudeFacts", "codexAccount",
    `${strengths}\n${roster}; return hcGuide;`)(stub, stub, stub, () => value, stub, stub, stub, stub);
}

const model = (value: string) => ({ value, description: value, efforts: [] });

test("evidence covers the models this computer lists, with the delegation log", () => {
  const text = guide({
    at: Date.now(),
    agents: [
      { kind: "claude", plan: "Max", usage: [], models: ["default", "opus", "fable", "sonnet", "haiku"].map(model) },
      { kind: "codex", plan: "Team", usage: [], models: ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"].map(model) },
    ],
    log: ["2026-12-17 | codex/gpt-6-luna/low | 목록 뽑기 | 받아들임 | 빠르고 맞음"],
  })("claude");
  expect(text).toContain("## 근거 있는 강점");
  expect(text).toContain("Codex gpt-6.1-terra · 가벼움 · 차트 · 스크린샷 같은 그림 해석");
  expect(text).toContain("Claude fable · 무거움");
  expect(text).toContain("Codex gpt-6.1-terra: 번역");
  expect(text).toContain("- Claude sonnet: 지능 55(max) · 31(medium), 과제당 $10.02, 초당 146토큰, 코딩 Terminal-Bench 4.1 65.2% · FrontierCode 41.9%, 그림 MMMU-Pro 없음 · VIALS 60% · MKA 52%");
  expect(text).toContain("터미널 에이전트 코딩(Terminal-Bench 4.1)은 Sonnet 5.5(65.2%)가");
  expect(text).toContain("모델 고르는 순서: 사용자가 정한 모델 > 할 일이 근거 있는 강점과 맞는 모델");
  expect(text).toContain("- 2026-12-17 | codex/gpt-6-luna/low | 목록 뽑기 | 받아들임 | 빠르고 맞음");
  expect(text).toContain("~/.config/herdr-core/delegations.log");
});

test("models this computer doesn't list are left out", () => {
  const text = guide({ at: Date.now(), agents: [{ kind: "claude", plan: null, usage: [], models: ["opus"].map(model) }], log: [] })("claude");
  expect(text).toContain("Claude opus · 중간");
  expect(text).not.toContain("gpt-6.1-terra");
  expect(text).not.toContain("최근 맡긴 결과");
  expect(text).not.toContain("Codex gpt-6-luna: 지능");
});

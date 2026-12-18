// HERDR 한국어 판: 대화 탭 에이전트 안내(defaults/mods/chat/roster.js 의 hcGuide)가 근거 있는 강점(strengths.js)을
// 이 컴퓨터의 모델 목록에 있는 모델만 골라 넣고, 맡긴 결과 기록의 글은 넣지 않고 순위 파일을 가리키는지 봅니다.
import { test, expect } from "bun:test";
import { readFile } from "node:fs/promises";

const strip = (s: string) => s.replace(/^import [\s\S]*?;\n/gm, "").replace(/^export /gm, "");
const strengths = strip(await readFile(new URL("../defaults/mods/chat/strengths.js", import.meta.url), "utf8"));
const turnlog = strip(await readFile(new URL("../defaults/mods/chat/turnlog.js", import.meta.url), "utf8"));
const roster = strip(await readFile(new URL("../defaults/mods/chat/roster.js", import.meta.url), "utf8"));

function guide(value: unknown) {
  const stub = () => { throw new Error("not in this test"); };
  return new Function("appHome", "readTextFile", "exec", "knownAgents", "machines", "shared", "setShared", "claudeAccount", "claudeFacts", "codexAccount", "home", "writeTextFile",
    `${strengths}\n${turnlog}\n${roster}; return hcGuide;`)(stub, stub, stub, stub, stub, () => value, stub, stub, stub, stub, stub, stub);
}

const model = (value: string) => ({ value, description: value, efforts: [] });

test("evidence covers the models this computer lists, and the delegation log's text stays out", () => {
  const text = guide({
    at: Date.now(),
    agents: [
      { kind: "claude", plan: "Max", usage: [], models: ["default", "opus", "fable", "sonnet", "haiku"].map(model) },
      { kind: "codex", plan: "Team", usage: [], models: ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"].map(model) },
    ],
    log: ["2026-12-17 | codex/gpt-6-luna/low | 목록 뽑기 | 받아들임 | 빠르고 맞음"],
  })("claude");
  expect(text).toContain("## 근거 있는 강점");
  expect(text).toContain("Codex gpt-6.1-terra · 경량 · 차트 · 스크린샷 같은 그림 해석");
  expect(text).toContain("Claude fable · 최상위");
  expect(text).toContain("Codex gpt-6.1-terra: 번역");
  expect(text).toContain("- Claude sonnet: 지능 55(가장 높은 설정) · 31(medium), 과제당 $10.02, 초당 146토큰, 코딩 Terminal-Bench 4.1 65.2% · FrontierCode 41.9%, 그림 MMMU-Pro 없음 · VIALS 60% · MKA 52%");
  expect(text).toContain("터미널 에이전트 코딩(Terminal-Bench 4.1)은 Gemini 4 Carbon(66.2%), Sonnet 5.5 · Gemini 4 Neon(65.2%)이");
  // Gemini 를 깔지 않은 컴퓨터에는 Gemini 모델 줄이 없습니다.
  expect(text).not.toContain("Gemini gemini-4-neon");
  expect(text).toContain("모델 고르는 순서: 사용자가 정한 모델 > 순위 파일(`~/.config/herdr-core/model-ranking.md`)에서 그 축 · 등급의 \"다음\" 모델 > 할 일이 근거 있는 강점과 맞는 모델");
  expect(text).not.toContain("빠르고 맞음");
  expect(text).toContain("`날짜 | 회사/모델/수준 | 축 | 맡긴 일 | 받아들임 · 고쳐 씀 · 버림 · 안 씀 | 한 줄 이유`");
  expect(text).toContain("~/.config/herdr-core/delegations.log");
  // 받아들임 · 고쳐 씀 · 버림의 기준을 적습니다.
  expect(text).toContain("받아들임은 확인하고 그대로 쓴 것, 고쳐 씀은 일부를 고치거나 보태서 쓴 것, 버림은 틀렸거나 못 써서 내가 다시 한 것입니다.");
});

test("models this computer doesn't list are left out", () => {
  const text = guide({ at: Date.now(), agents: [{ kind: "claude", plan: null, usage: [], models: ["opus"].map(model) }], log: [] })("claude");
  expect(text).toContain("Claude opus · 표준");
  expect(text).not.toContain("gpt-6.1-terra");
  expect(text).not.toContain("최근 맡긴 결과");
  expect(text).not.toContain("Codex gpt-6-luna: 지능");
});

test("Gemini, whose model list can't be read, gets every Gemini model in the table once installed", () => {
  const text = guide({
    at: Date.now(),
    agents: [
      { kind: "claude", plan: null, usage: [], models: ["opus"].map(model) },
      { kind: "gemini", plan: null, usage: [], models: [] },
    ],
    log: [],
  })("claude");
  expect(text).toContain("Gemini 는 모델 목록 · 사용량을 읽지 못해, 아래 표의 모델 이름으로 띄웁니다(-m <모델>).");
  expect(text).toContain("Gemini gemini-4-neon · 표준 · 복잡한 코딩");
  expect(text).toContain("Gemini gemini-3.5-flash-lite · 초경량");
  expect(text).toContain("- Gemini gemini-4-carbon: 지능 60(가장 높은 설정) · 58(medium)");
  expect(text).not.toContain("gpt-6.1-terra");
});

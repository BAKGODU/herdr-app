// HERDR 한국어 판: 접힌 사이드바(rail)의 칸 모양입니다. 스페이스(spaces.js) · 에이전트(agents.js) · 단추(main.js)가 같이 씁니다.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";

// 칸 하나입니다. 단추 · 스페이스 · 에이전트가 모두 이 크기라 가운데 한 줄로 맞습니다.
export const railCell = (id, label) => h_flex().id(id).relative().w(36).h(32).flex_none().items_center().justify_center().rounded(8).tooltip(label);
export const railRow = el => h_flex().w_full().flex_none().justify_center().child(el);
export const railLine = t => railRow(div().w(20).h(1).my(5).bg(t.border));
// 칸 오른쪽 아래에 붙는 상태 표시(blocked · working · done)입니다. 바탕색 테두리를 둘러 아이콘과 겹쳐도 보입니다.
export function railStatus(t, status) {
  // 도는 그림은 작은 크기에서 테두리 밖에 점이 비칠 때가 있어, 제 크기로 자릅니다.
  const mark = status === "working"
    ? div().size(10).overflow_hidden().child(svg("mods/workspace-chrome/spinner.svg").size(10).text_color(t.working).spin(900))
    : div().size(7).rounded_full().bg(t[status]);
  return h_flex().absolute().right(3).bottom(3).size(13).rounded_full().items_center().justify_center().bg(t.chrome).child(mark);
}

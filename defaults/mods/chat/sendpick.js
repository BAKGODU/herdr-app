// HERDR 한국어 판: "다른 탭으로 전달하기" 를 누르면 그 아래에 펴지는 대화 목록입니다. 대화 목록의 메뉴(panel.js)와 대화의 이어 하기 메뉴(main.js)가 같이 씁니다.
import { div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { when, raw } from "./common.js";
import { openChats, closedChats } from "./sessions.js";

// 열린 대화 탭을 먼저, 그 아래에 탭이 닫힌 대화를 최근 것부터 보입니다. 보내는 대화(창 pane, 이름 key "<kind>:<id>")는 뺍니다.
// 고르면 pick(to, cx) 를 부릅니다. to 는 열린 탭이면 창 id, 닫힌 대화면 closedChats 의 값입니다(sessions.js 의 deliver 가 그대로 받음).
export function sendPicker(t, { id, pane, key, hover, pick }) {
  const open = openChats(pane), closed = closedChats(key);
  const row = (name, chat, to) => h_flex().id(`${id}-${name}`).h(26).flex_none().pl(18).pr(8).gap(6).items_center().rounded(6).cursor_pointer().text_size(12)
    .hover(s => s.bg(hover)).on_click((_e, cx) => { cx.stop_propagation(); pick(to, cx); })
    .child(image(`icons/${chat.kind}.svg`).size(13).flex_none()).child(div().flex_1().min_w(0).truncate().child(raw(chat.title)))
    .when(Boolean(chat.at), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(when(chat.at))));
  return v_flex().id(`${id}-pick`).max_h(260).overflow_y_scroll().pt(2).border_t_1().border_color(t.border)
    .children(open.map(c => row(c.pane, c, c.pane)))
    .when(closed.length > 0, el => el.child(div().flex_none().pl(18).pr(8).pt(6).pb(2).text_size(11).text_color(t.dim).child("Closed chats (open in a new tab)"))
      .children(closed.map(c => row(`${c.kind}:${c.id}`, c, c))))
    .when(!open.length && !closed.length, el => el.child(div().pl(18).pr(8).py(4).text_size(11.5).text_color(t.dim).child("There is no other chat")));
}

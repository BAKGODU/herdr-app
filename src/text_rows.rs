//! HERDR 한국어 판: 글을 정한 폭에서 접으면 몇 줄이 되는지 그리지 않고 셉니다(모드의 `textRows`).
//! 화면이 글을 접을 때와 같은 계산(gpui 의 shape_text)이라 줄 수가 같습니다.
//! 편집기의 엑셀 표가 행 높이를 미리 알아, 표 전체를 스크롤 막대 하나로 이어 보이는 데 씁니다.

use std::ops::Range;

use gpui::{App, FontWeight, Pixels, SharedString, TextRun, WindowTextSystem, font, px};
use herdr_shell::HostValue;

/// 셀 글 하나입니다. 크기와 폭은 창 픽셀입니다.
pub struct Ask {
    pub text: String,
    pub width: Pixels,
    pub size: Pixels,
    pub family: String,
    /// 굵은 글자의 범위들입니다(바이트, 앞에서부터 겹치지 않게).
    pub bold: Vec<Range<usize>>,
}

/// `[글, 폭, 글자 크기, 글꼴, 굵게]` 를 읽습니다. 굵게는 글 전체면 true, 일부면 `[시작, 끝]`(UTF-16)의 목록입니다. 모양이 다르면 None 입니다.
pub fn ask(value: &HostValue) -> Option<Ask> {
    let [text, width, size, family, bold] = value.as_array()? else { return None };
    let (width, size) = (width.as_number()? as f32, size.as_number()? as f32);
    (width.is_finite() && size.is_finite() && size > 0.).then_some(())?;
    let text = text.as_str()?.to_owned();
    let bold = match bold {
        HostValue::Bool(true) => vec![0..text.len()],
        HostValue::Array(list) => ranges(&text, list.iter().map(|one| match one.as_array()? {
            [start, end] => Some((start.as_number()? as usize, end.as_number()? as usize)),
            _ => None,
        }).collect::<Option<_>>()?),
        _ => Vec::new(),
    };
    Some(Ask { width: px(width.max(1.)), size: px(size), family: family.as_str()?.to_owned(), bold, text })
}

/// UTF-16 범위들을 바이트 범위로 바꿉니다. 차례대로 놓고, 겹친 곳은 앞의 것이 갖고, 글보다 긴 곳은 글 끝까지입니다.
fn ranges(text: &str, mut list: Vec<(usize, usize)>) -> Vec<Range<usize>> {
    list.sort_unstable();
    let mut chars = text.char_indices().map(|(at, c)| (at, c.len_utf16())).peekable();
    let mut units = 0;
    let mut byte = |offset: usize| {
        while units < offset && let Some((_, wide)) = chars.next() {
            units += wide;
        }
        chars.peek().map_or(text.len(), |(at, _)| *at)
    };
    list.into_iter().map(|(start, end)| byte(start)..byte(end)).filter(|range| !range.is_empty()).collect()
}

/// 글마다의 줄 수입니다(글 안의 줄바꿈도 셈). 셀 수 없으면 글 안의 줄 수입니다.
pub fn count(asks: &[Ask], cx: &App) -> Vec<usize> {
    let system = WindowTextSystem::new(cx.text_system().clone());
    asks.iter().map(|ask| {
        // 화면은 `\n` 에서만 줄을 나눕니다(셀 글은 부르는 쪽이 `\n` 으로 맞춰 줌).
        let plain = ask.text.split('\n').count();
        let run = |len: usize, bold: bool| {
            let mut face = font(ask.family.clone());
            if bold {
                face.weight = FontWeight::BOLD;
            }
            TextRun { len, font: face, color: gpui::black(), background_color: None, underline: None, strikethrough: None }
        };
        let (mut runs, mut at) = (Vec::new(), 0);
        for range in &ask.bold {
            if at < range.start {
                runs.push(run(range.start - at, false));
            }
            runs.push(run(range.len(), true));
            at = range.end;
        }
        if at < ask.text.len() || runs.is_empty() {
            runs.push(run(ask.text.len() - at, false));
        }
        system.shape_text(SharedString::from(ask.text.clone()), ask.size, &runs, Some(ask.width), None)
            .map_or(plain, |lines| lines.iter().map(|line| line.wrap_boundaries().len() + 1).sum::<usize>().max(1))
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[gpui::test]
    fn wrapped_rows_are_counted_without_drawing(cx: &mut gpui::TestAppContext) {
        let rows = |text: &str, width: f32| cx.update(|cx| {
            let ask = ask(&HostValue::Array(vec![text.into(), width.into(), 10f32.into(), ".SystemUIFont".into(), false.into()])).unwrap();
            count(&[ask], cx)[0]
        });
        assert_eq!(rows("", 100.), 1);
        assert_eq!(rows("one", 1000.), 1);
        assert_eq!(rows("one\ntwo\n\nfour", 1000.), 4, "빈 줄도 한 줄입니다");
        let long = "word ".repeat(40);
        assert!(rows(&long, 100.) > 1);
        assert!(rows(&long, 100.) > rows(&long, 300.), "폭이 좁을수록 줄이 많습니다");
        assert!(ask(&HostValue::Array(vec!["x".into()])).is_none());
    }

    #[gpui::test]
    fn bold_parts_are_counted_where_they_are(cx: &mut gpui::TestAppContext) {
        let read = |text: &str, bold: HostValue| ask(&HostValue::Array(vec![text.into(), 100f32.into(), 10f32.into(), ".SystemUIFont".into(), bold])).unwrap();
        let span = |start: f32, end: f32| HostValue::Array(vec![start.into(), end.into()]);
        let text = "가🙂 bold 끝";
        let bold = |list: Vec<HostValue>| read(text, HostValue::Array(list)).bold.into_iter().map(|r| &text[r]).collect::<Vec<_>>();
        assert_eq!(bold(vec![span(4., 8.)]), ["bold"], "UTF-16 자리입니다");
        assert_eq!(bold(vec![span(9., 90.), span(0., 1.), span(2., 2.)]), ["가", "끝"], "차례대로 놓고, 빈 것은 빼고, 넘친 것은 글 끝까지입니다");
        assert_eq!(bold(vec![span(0., 3.), span(1., 8.)]), ["가🙂", " bold"], "겹친 곳은 앞의 것이 갖습니다");
        assert_eq!(read(text, true.into()).bold, [0..text.len()]);
        assert!(read(text, false.into()).bold.is_empty());
        let long = "word ".repeat(40);
        let rows = cx.update(|cx| count(&[read(&long, false.into()), read(&long, HostValue::Array(vec![span(5., 9.), span(20., 40.)])), read("", true.into())], cx));
        assert!(rows[0] > 1 && rows[1] >= rows[0], "{rows:?}");
        assert_eq!(rows[2], 1);
    }
}

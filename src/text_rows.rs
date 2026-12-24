//! HERDR 한국어 판: 글을 정한 폭에서 접으면 몇 줄이 되는지 그리지 않고 셉니다(모드의 `textRows`).
//! 화면이 글을 접을 때와 같은 계산(gpui 의 shape_text)이라 줄 수가 같습니다.
//! 편집기의 엑셀 표가 행 높이를 미리 알아, 표 전체를 스크롤 막대 하나로 이어 보이는 데 씁니다.

use gpui::{App, FontWeight, Pixels, SharedString, TextRun, WindowTextSystem, font, px};
use herdr_shell::HostValue;

/// 셀 글 하나입니다. 크기와 폭은 창 픽셀입니다.
pub struct Ask {
    pub text: String,
    pub width: Pixels,
    pub size: Pixels,
    pub family: String,
    pub bold: bool,
}

/// `[글, 폭, 글자 크기, 글꼴, 굵게]` 를 읽습니다. 모양이 다르면 None 입니다.
pub fn ask(value: &HostValue) -> Option<Ask> {
    let [text, width, size, family, bold] = value.as_array()? else { return None };
    let (width, size) = (width.as_number()? as f32, size.as_number()? as f32);
    (width.is_finite() && size.is_finite() && size > 0.).then_some(())?;
    Some(Ask { text: text.as_str()?.to_owned(), width: px(width.max(1.)), size: px(size), family: family.as_str()?.to_owned(), bold: matches!(bold, HostValue::Bool(true)) })
}

/// 글마다의 줄 수입니다(글 안의 줄바꿈도 셈). 셀 수 없으면 글 안의 줄 수입니다.
pub fn count(asks: &[Ask], cx: &App) -> Vec<usize> {
    let system = WindowTextSystem::new(cx.text_system().clone());
    asks.iter().map(|ask| {
        // 화면은 `\n` 에서만 줄을 나눕니다(셀 글은 부르는 쪽이 `\n` 으로 맞춰 줌).
        let plain = ask.text.split('\n').count();
        let mut face = font(ask.family.clone());
        if ask.bold {
            face.weight = FontWeight::BOLD;
        }
        let run = TextRun { len: ask.text.len(), font: face, color: gpui::black(), background_color: None, underline: None, strikethrough: None };
        system.shape_text(SharedString::from(ask.text.clone()), ask.size, &[run], Some(ask.width), None)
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
}

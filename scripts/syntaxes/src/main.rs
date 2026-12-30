//! HERDR 한국어 판: two-face(bat 의 언어 묶음)를 앱이 쓰는 syntect 판의 형식으로 옮깁니다.
//!
//! two-face 는 syntect 5.3.0 으로 저장한 파일을 담고 있어, 저장 구조가 바뀐 다음 판은 읽지 못합니다.
//! 두 판이 공개한 `SyntaxDefinition` 을 JSON 으로 이어 옮긴 뒤 새 판으로 다시 엮습니다.
//!
//! cd scripts/syntaxes && cargo run --release -- ../../crates/herdr-shell/assets/syntaxes.bin
use serde_json::{Value, json};

fn main() {
    let out = std::env::args().nth(1).expect("쓸 파일 경로를 적습니다");
    let from = two_face::syntax::extra_newlines();
    let names: Vec<_> = from.syntaxes().iter().map(|s| s.name.clone()).collect();

    // 컨텍스트는 (문법 번호, 이름순 번호)로 서로를 가리킵니다. 같은 순서로 넣으면 새 판에서도 번호가 같습니다.
    let mut builder = to::parsing::SyntaxSetBuilder::new();
    for syntax in from.into_builder().syntaxes() {
        let mut value = serde_json::to_value(syntax).unwrap();
        for context in value["contexts"].as_object_mut().unwrap().values_mut() {
            for pattern in context["patterns"].as_array_mut().unwrap() {
                if let Some(rule) = pattern.get_mut("Match") {
                    operation(&mut rule["operation"]);
                }
            }
        }
        builder.add(serde_json::from_value(value).unwrap());
    }
    let to = builder.build();

    assert_eq!(names, to.syntaxes().iter().map(|s| s.name.clone()).collect::<Vec<_>>());
    to::dumps::dump_to_uncompressed_file(&to, &out).unwrap();
    println!("언어 {}개 · {} 바이트", names.len(), std::fs::metadata(&out).unwrap().len());
}

/// 새 판은 몇 겹을 빼고 넣는지(pop_count)를 함께 적습니다. 옛 판의 동작은 넣기 0 · 바꾸기 1 · 빼기 1 입니다.
fn operation(value: &mut Value) {
    if let Some(refs) = value.get("Push") {
        *value = json!({ "Push": { "ctx_refs": refs, "pop_count": 0 } });
    } else if let Some(refs) = value.get("Set") {
        *value = json!({ "Set": { "ctx_refs": refs, "pop_count": 1 } });
    } else if value == "Pop" {
        *value = json!({ "Pop": 1 });
    }
}

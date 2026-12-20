// PNG 의 색을 반전합니다(투명도는 그대로). 한국어 판 아이콘(assets/icons/Herdr-ko.icns)을 만듭니다.
//
// 본가가 assets/icons/Herdr.icns 를 바꾸면 저장소 루트에서 다시 만듭니다.
//   d=$(mktemp -d) && swiftc -O scripts/icons/invert-icon.swift -o "$d/invert"
//   iconutil -c iconset -o "$d/orig.iconset" assets/icons/Herdr.icns && mkdir "$d/ko.iconset"
//   for f in "$d"/orig.iconset/*.png; do "$d/invert" "$f" "$d/ko.iconset/${f##*/}"; done
//   iconutil -c icns -o assets/icons/Herdr-ko.icns "$d/ko.iconset"
//
// 앱 안의 작은 아이콘(검색 칸 · 설정 · 시작 화면 · 폰 화면, defaults/frame/welcome/herdr.png)도 본가 그림을 반전해 둡니다.
//   git show origin/master:defaults/frame/welcome/herdr.png > "$d/herdr.png" && "$d/invert" "$d/herdr.png" defaults/frame/welcome/herdr.png
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
guard args.count == 3,
      let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: args[1]) as CFURL, nil),
      let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { fatalError("입력을 읽지 못했습니다") }
let w = img.width, h = img.height
var px = [UInt8](repeating: 0, count: w * h * 4)
let cs = CGColorSpace(name: CGColorSpace.sRGB)!
let ctx = CGContext(data: &px, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: cs,
                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
for i in stride(from: 0, to: px.count, by: 4) {
    let a = Int(px[i + 3])
    if a == 0 { continue }
    // 미리 곱한 값에서: 반전 = a - c (곱하기 전 값 255-c 에 a 를 다시 곱한 것과 같음)
    for c in 0..<3 { px[i + c] = UInt8(max(0, a - Int(px[i + c]))) }
}
let out = ctx.makeImage()!
let dst = CGImageDestinationCreateWithURL(URL(fileURLWithPath: args[2]) as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(dst, out, nil)
guard CGImageDestinationFinalize(dst) else { fatalError("쓰지 못했습니다") }

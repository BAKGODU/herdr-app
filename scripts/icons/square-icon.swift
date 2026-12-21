// 둥근 모서리 · 투명 여백이 있는 아이콘을, 바탕색으로 꽉 채운 정사각형 PNG 로 만듭니다(브라우저로 보기의 홈 화면 · 알림 아이콘).
// 아이폰 홈 화면 · 애플워치는 아이콘에 자기 모양(둥근 사각형 · 원)을 씌우므로, 투명한 곳이 있으면 검게 채워 다르게 보입니다.
//
// 한국어 판 아이콘(assets/icons/Herdr-ko.icns)이 바뀌면 저장소 루트에서 다시 만듭니다.
//   d=$(mktemp -d) && swiftc -O scripts/icons/square-icon.swift -o "$d/square"
//   sips -s format png assets/icons/Herdr-ko.icns --out "$d/ko.png"
//   for n in 180 192 512; do "$d/square" "$d/ko.png" $n src/phone/icon-$n.png; done
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
guard args.count == 4, let size = Int(args[2]), size > 0,
      let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: args[1]) as CFURL, nil),
      let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { fatalError("사용법: square <입력.png> <크기> <출력.png>") }
let w = img.width, h = img.height
var px = [UInt8](repeating: 0, count: w * h * 4)
let cs = CGColorSpace(name: CGColorSpace.sRGB)!
// 버퍼 주소는 이 블록 안에서만 씁니다.
px.withUnsafeMutableBytes { buf in
    let ctx = CGContext(data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: cs,
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
}
// 그림이 있는 칸(불투명)의 테두리입니다. 행은 위에서부터입니다.
var (minX, minY, maxX, maxY) = (w, h, -1, -1)
for y in 0..<h { for x in 0..<w where px[(y * w + x) * 4 + 3] > 200 {
    minX = min(minX, x); maxX = max(maxX, x); minY = min(minY, y); maxY = max(maxY, y)
} }
guard maxX > minX, maxY > minY else { fatalError("그림이 없습니다") }
// 가장자리의 테두리 선 · 흐린 경계(band)는 잘라 내고, 둥근 모서리 밖은 모서리 원의 안쪽 색을 반지름 방향으로 끌어와 메웁니다.
// 모서리마다 그림이 다르므로(양이 닿은 모서리 · 바탕만 있는 모서리) 한 가지 색으로 칠하지 않습니다.
let side = min(maxX - minX, maxY - minY) + 1
let band = max(2, side / 80)
// 대각선으로 처음 불투명해지는 곳(t)에서 모서리 반지름을 셉니다: t = r(1 - 1/√2).
var t = 0
while t < side / 2, px[((minY + t) * w + minX + t) * 4 + 3] <= 200 { t += 1 }
let r = Double(t) / (1 - 1 / 2.0.squareRoot())
let m = side - 2 * band
var clean = [UInt8](repeating: 255, count: m * m * 4)
for y in 0..<m { for x in 0..<m {
    var u = Double(minX + band + x), v = Double(minY + band + y)
    let cx = u < Double(minX) + r ? Double(minX) + r : u > Double(maxX) - r ? Double(maxX) - r : u
    let cy = v < Double(minY) + r ? Double(minY) + r : v > Double(maxY) - r ? Double(maxY) - r : v
    let dx = u - cx, dy = v - cy, d = (dx * dx + dy * dy).squareRoot(), keep = r - Double(band) * 2
    if d > keep, d > 0 { u = cx + dx * keep / d; v = cy + dy * keep / d }
    let si = (min(h - 1, max(0, Int(v))) * w + min(w - 1, max(0, Int(u)))) * 4, di = (y * m + x) * 4
    for c in 0..<3 { clean[di + c] = px[si + c] }
} }
let flat = clean.withUnsafeMutableBytes { buf in
    CGContext(data: buf.baseAddress, width: m, height: m, bitsPerComponent: 8, bytesPerRow: m * 4, space: cs,
              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!.makeImage()!
}
let out = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0, space: cs,
                    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
out.interpolationQuality = .high
out.draw(flat, in: CGRect(x: 0, y: 0, width: size, height: size))
let dst = CGImageDestinationCreateWithURL(URL(fileURLWithPath: args[3]) as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(dst, out.makeImage()!, nil)
guard CGImageDestinationFinalize(dst) else { fatalError("쓰지 못했습니다") }

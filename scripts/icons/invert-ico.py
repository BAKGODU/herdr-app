# HERDR 한국어 판: 윈도우 아이콘(ico)의 색을 반전합니다(투명도는 그대로). 맥 아이콘(scripts/icons/invert-icon.swift)과 같은 모양이 됩니다.
#
# 원본이 assets/icons/herdr-app.ico 를 바꾸면 저장소 루트에서 다시 만듭니다.
#   python3 -I scripts/icons/invert-ico.py assets/icons/herdr-app.ico assets/icons/herdr-app-ko.ico
#
# ico 안의 그림이 32비트 BMP(BGRA)면 픽셀마다 B · G · R 을 255 에서 빼고, PNG 면 멈춥니다(지금 원본 ico 는 6장 모두 BMP).
# 투명도 가림판(AND 마스크)과 머리 정보는 그대로 둡니다.
import struct
import sys

src, dst = sys.argv[1], sys.argv[2]
data = bytearray(open(src, "rb").read())
_, kind, count = struct.unpack_from("<HHH", data, 0)
if kind != 1:
    sys.exit(f"{src} 는 아이콘(ico)이 아닙니다")
for i in range(count):
    width, height, _, _, _, bpp, size, offset = struct.unpack_from("<BBBBHHII", data, 6 + 16 * i)
    if data[offset:offset + 8] == b"\x89PNG\r\n\x1a\n":
        sys.exit(f"{i} 번째 그림이 PNG 라 이 스크립트로 바꾸지 못합니다")
    header, w, h2, _, bits = struct.unpack_from("<IiiHH", data, offset)
    if bits != 32:
        sys.exit(f"{i} 번째 그림이 {bits}비트라 이 스크립트로 바꾸지 못합니다")
    pixels = offset + header
    # BMP 높이는 그림과 가림판을 합친 값이라 반으로 나눕니다.
    for p in range(pixels, pixels + w * (h2 // 2) * 4, 4):
        data[p] = 255 - data[p]
        data[p + 1] = 255 - data[p + 1]
        data[p + 2] = 255 - data[p + 2]
    print(f"{w or 256}x{h2 // 2} 반전")
open(dst, "wb").write(data)

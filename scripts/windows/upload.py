# HERDR 한국어 판: scripts/windows/build-vm.sh 가 띄우는 받기 서버입니다.
# VM 에서 PUT 으로 올린 파일을 지정한 폴더에 저장합니다(파일 이름만 쓰고 경로는 버립니다).
# 받은 길이가 Content-Length 와 같을 때만 파일을 남기고(임시 파일 → 이름 바꾸기), 아니면 400 으로 답해 curl 이 실패하게 합니다.
import http.server, os, sys
dest = sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def do_PUT(self):
        name = os.path.basename(self.path.split("?")[0]) or "upload.bin"
        n = int(self.headers.get("Content-Length", "0"))
        path = os.path.join(dest, name)
        left = n
        with open(path + ".part", "wb") as f:
            while left > 0:
                chunk = self.rfile.read(min(left, 1 << 20))
                if not chunk: break
                f.write(chunk); left -= len(chunk)
        if left or n == 0:
            os.remove(path + ".part")
            self.send_response(400); self.end_headers(); self.wfile.write(b"short upload\n")
            print(f"{name}: got {n - left} of {n} bytes", flush=True)
            return
        os.replace(path + ".part", path)
        self.send_response(201); self.end_headers(); self.wfile.write(b"ok\n")
http.server.HTTPServer(("10.211.55.2", 8766), H).serve_forever()

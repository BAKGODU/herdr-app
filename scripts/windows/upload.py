# HERDR 한국어 판: scripts/windows/build-vm.sh 가 띄우는 받기 서버입니다.
# VM 에서 PUT 으로 올린 파일을 지정한 폴더에 저장합니다(파일 이름만 쓰고 경로는 버립니다).
import http.server, os, sys
dest = sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def do_PUT(self):
        name = os.path.basename(self.path.split("?")[0]) or "upload.bin"
        n = int(self.headers.get("Content-Length", "0"))
        with open(os.path.join(dest, name), "wb") as f:
            left = n
            while left > 0:
                chunk = self.rfile.read(min(left, 1 << 20))
                if not chunk: break
                f.write(chunk); left -= len(chunk)
        self.send_response(201); self.end_headers(); self.wfile.write(b"ok\n")
http.server.HTTPServer(("10.211.55.2", 8766), H).serve_forever()

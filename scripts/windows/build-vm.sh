#!/bin/bash
# HERDR 한국어 판: Parallels VM "Windows 11"(ARM64)에서 윈도우 x64 판을 교차 빌드해 ~/Downloads/herdr-app-windows-x86_64.zip 으로 묶습니다.
# 절차 · 도구 · 주의는 docs/windows/README.md 에 있습니다.
#
#   scripts/windows/build-vm.sh            작업 트리(커밋 안 한 것 포함)로 빌드
#
# 1. 작업 트리를 묶어(git ls-files --recurse-submodules, vendor/ghostty 하위 모듈 포함) Mac 의 임시 웹 서버(10.211.55.2:8765)로 넘깁니다.
#    prlctl exec 는 SYSTEM 계정이라 공유 폴더가 안 보여 웹 서버로 주고받습니다.
# 2. VM 의 C:\herdr-build 에서 cargo 로 x86_64 판을 빌드합니다(cmd 로 돌림: PowerShell 5.1 은 cargo 의 stderr 를 오류로 봄).
# 3. dist\herdr-app 에 exe · 아이콘 · 설치/지우기 스크립트 · 라이선스를 모아 zip 으로 묶고 Mac(10.211.55.2:8766)으로 올립니다.
# 4. Compress-Archive 가 zip 안 경로를 역슬래시로 써서, Mac 에서 슬래시로 다시 묶습니다.
# 단계마다 한 줄을 $WORK/steps.log 에 씁니다. 멈춰 있던 VM 은 깨우고, 끝나면(실패해도) 다시 재웁니다.
# 소스 묶음과 zip 은 SHA-256 을 양쪽에서 재어 맞는지 봅니다. 받기 서버는 이번에 띄운 PID 로만 끕니다.
set -u
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
WORK=${WORK:-/private/tmp/herdr-winbuild}
OUT=${OUT:-$HOME/Downloads/herdr-app-windows-x86_64.zip}
VM=${VM:-Windows 11}
P="/Applications/Parallels Desktop.app/Contents/MacOS/prlctl"
step() { echo "$(date +%H:%M:%S) $*" >> "$WORK/steps.log"; }
rm -rf "$WORK"; mkdir -p "$WORK/serve" "$WORK/up"
# 하위 모듈은 --cached 로만 되고, 아직 커밋 안 한 새 파일은 --others 로 따로 넣습니다.
cd "$ROOT" && { git ls-files --recurse-submodules -z; git ls-files --others --exclude-standard -z; } | COPYFILE_DISABLE=1 tar --null -T - -czf "$WORK/serve/src.tgz" || exit 1
step "소스 묶음 $(du -h "$WORK/serve/src.tgz" | cut -f1)"

SRC_SHA=$(shasum -a 256 "$WORK/serve/src.tgz" | cut -d' ' -f1)

was=$("$P" list -a | grep -F "$VM" | awk '{print $2}')
SERVE_PID=""; UP_PID=""
# 끝날 때(실패 포함) 이번에 띄운 받기 서버만 끄고, 멈춰 있던 VM 은 다시 재웁니다.
cleanup() {
  [ -n "$SERVE_PID" ] && kill "$SERVE_PID" 2>/dev/null
  [ -n "$UP_PID" ] && kill "$UP_PID" 2>/dev/null
  [ "$was" = "suspended" ] && "$P" suspend "$VM" >> "$WORK/steps.log" 2>&1
}
trap cleanup EXIT
[ "$was" = "suspended" ] && "$P" resume "$VM" >> "$WORK/steps.log" 2>&1
for _ in $(seq 1 24); do
  [ "$("$P" exec "$VM" powershell -NoProfile -Command "'ok'" 2>/dev/null | tr -d '\r' | tail -1)" = "ok" ] && break
  sleep 5
done

timeout 2400 python3 -I -m http.server 8765 --bind 10.211.55.2 --directory "$WORK/serve" > /dev/null 2>&1 &
SERVE_PID=$!
timeout 2400 python3 -I "$ROOT/scripts/windows/upload.py" "$WORK/up" > "$WORK/upload.log" 2>&1 &
UP_PID=$!
sleep 1
# HERDR 한국어 판: prlctl exec 가 가끔 명령을 VM 에 넣지 못하고 255(PrlJob_GetResult: Invalid argument)로 끝납니다.
# 그때는 10초 뒤 세 번까지 다시 넣습니다. 아래 단계는 다시 돌려도 안전합니다(소스는 옛 폴더를 옆으로 치움, 빌드는 이어서 함, 묶기는 덮어씀).
vmexec() {
  local try code
  for try in 1 2 3; do
    "$P" exec "$VM" "$@"
    code=$?
    [ "$code" = 255 ] || return "$code"
    step "VM 명령이 들어가지 않음(255), 다시 넣음 $try"
    sleep 10
  done
  return 255
}
step "소스 넘기기"
vmexec powershell -NoProfile -Command "\$ErrorActionPreference='Stop'; \$B='C:\herdr-build'; if (Test-Path \$B\src) { Rename-Item \$B\src ('src-old-' + (Get-Date -Format HHmmss)) }; New-Item -ItemType Directory \$B\src | Out-Null; & curl.exe -fsSL -o \$B\src.tgz http://10.211.55.2:8765/src.tgz; if (\$LASTEXITCODE) { throw 'download' }; if ((Get-FileHash \$B\src.tgz -Algorithm SHA256).Hash -ne '$SRC_SHA') { throw 'source hash' }; & tar.exe -xzf \$B\src.tgz -C \$B\src; if (\$LASTEXITCODE) { throw 'tar' }; 'src ok'" >> "$WORK/steps.log" 2>&1 || { step "소스 넘기기 실패"; exit 1; }
step "빌드 시작"
# HERDR 한국어 판: scripts/release-ko 가 주는 릴리스 페이지 주소를 빌드에 넣습니다(설정 › 업데이트의 릴리스 페이지 단추). 주소에는 cmd 특수 문자가 없습니다.
releases=${HERDR_KO_RELEASES:+set HERDR_KO_RELEASES=$HERDR_KO_RELEASES&& }
vmexec cmd /c "$releases"'set RUSTUP_HOME=C:\herdr-build\rustup&& set CARGO_HOME=C:\herdr-build\cargo&& set ZIG=C:\herdr-build\zig-x64\zig.exe&& set "LIBCLANG_PATH=C:\Program Files\LLVM\bin"&& set "PATH=C:\herdr-build\cargo\bin;C:\Program Files\LLVM\bin;%PATH%"&& cd /d C:\herdr-build\src && cargo build --release --locked --target x86_64-pc-windows-msvc --target-dir C:\herdr-build\target -p herdr-app > C:\herdr-build\cargo.log 2>&1'
code=$?
step "빌드 끝 $code"
[ "$code" = 0 ] || { vmexec powershell -NoProfile -Command "Get-Content C:\herdr-build\cargo.log | Select-String '^error' -Context 0,12 | Select-Object -First 3" >> "$WORK/steps.log" 2>&1; exit 1; }
vmexec powershell -NoProfile -Command "\$ErrorActionPreference='Stop'; Set-Location C:\herdr-build\src; \$exe='C:\herdr-build\target\x86_64-pc-windows-msvc\release\herdr-app.exe'; foreach (\$f in @(\$exe, (Join-Path (Split-Path \$exe) 'herdr-chat-host.exe'))) { if (-not (Test-Path \$f)) { throw ('missing ' + \$f) } }; \$dist='C:\herdr-build\dist\herdr-app'; if (Test-Path C:\herdr-build\dist) { Remove-Item -Recurse -Force C:\herdr-build\dist }; New-Item -ItemType Directory \$dist | Out-Null; Copy-Item \$exe, (Join-Path (Split-Path \$exe) 'herdr-chat-host.exe'), 'distribution\uninstall.ps1', 'LICENSE', 'THIRD-PARTY-NOTICES' \$dist; Copy-Item 'assets\icons\herdr-ui-icon-clean.svg' (Join-Path \$dist 'herdr-app.svg'); Copy-Item 'distribution\install-local.ps1' (Join-Path \$dist 'install.ps1'); Copy-Item 'distribution\install-local.cmd' (Join-Path \$dist 'install.cmd'); Compress-Archive -Path \$dist -DestinationPath C:\herdr-build\dist\herdr-app-windows-x86_64.zip -Force; & curl.exe -fsS -T C:\herdr-build\dist\herdr-app-windows-x86_64.zip http://10.211.55.2:8766/herdr-app-windows-x86_64.zip; if (\$LASTEXITCODE) { throw 'upload' }; 'packed ' + (Get-FileHash C:\herdr-build\dist\herdr-app-windows-x86_64.zip -Algorithm SHA256).Hash" >> "$WORK/steps.log" 2>&1 || { step "묶기 · 올리기 실패"; exit 1; }
vmexec cmd /c "for /d %d in (C:\herdr-build\src-old-*) do rmdir /s /q \"%d\"" > /dev/null 2>&1
# VM 이 잰 zip 의 SHA-256 과 받은 파일을 맞춰 봅니다(받기 서버는 받은 길이가 Content-Length 와 같을 때만 파일을 남김).
want=$(grep -o 'packed [0-9A-F]*' "$WORK/steps.log" | tail -1 | cut -d' ' -f2 | tr 'A-F' 'a-f')
got=$(shasum -a 256 "$WORK/up/herdr-app-windows-x86_64.zip" 2>/dev/null | cut -d' ' -f1)
[ -n "$want" ] && [ "$want" = "$got" ] || { step "zip 해시가 다름(VM $want, 받은 것 ${got:-없음})"; exit 1; }

python3 -I - "$WORK/up/herdr-app-windows-x86_64.zip" "$OUT" <<'PY' >> "$WORK/steps.log" 2>&1 || { step "다시 묶기 실패"; exit 1; }
import os, sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(src) as zi, zipfile.ZipFile(dst + ".tmp", "w", zipfile.ZIP_DEFLATED) as zo:
    for info in zi.infolist():
        z = zipfile.ZipInfo(info.filename.replace("\\", "/"), date_time=info.date_time)
        z.compress_type = zipfile.ZIP_DEFLATED
        z.external_attr = info.external_attr
        zo.writestr(z, zi.read(info))
os.replace(dst + ".tmp", dst)
print("zip", dst, os.path.getsize(dst))
PY
step "끝"

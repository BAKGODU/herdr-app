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
# 단계마다 한 줄을 $WORK/steps.log 에 씁니다. 멈춰 있던 VM 은 깨우고, 끝나면 다시 재웁니다.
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

was=$("$P" list -a | grep -F "$VM" | awk '{print $2}')
[ "$was" = "suspended" ] && "$P" resume "$VM" >> "$WORK/steps.log" 2>&1
for _ in $(seq 1 24); do
  [ "$("$P" exec "$VM" powershell -NoProfile -Command "'ok'" 2>/dev/null | tr -d '\r' | tail -1)" = "ok" ] && break
  sleep 5
done

timeout 2400 python3 -I -m http.server 8765 --bind 10.211.55.2 --directory "$WORK/serve" > /dev/null 2>&1 &
timeout 2400 python3 -I "$ROOT/scripts/windows/upload.py" "$WORK/up" > /dev/null 2>&1 &
sleep 1
step "소스 넘기기"
"$P" exec "$VM" powershell -NoProfile -Command "\$ErrorActionPreference='Stop'; \$B='C:\herdr-build'; if (Test-Path \$B\src) { Rename-Item \$B\src ('src-old-' + (Get-Date -Format HHmmss)) }; New-Item -ItemType Directory \$B\src | Out-Null; & curl.exe -fsSL -o \$B\src.tgz http://10.211.55.2:8765/src.tgz; if (\$LASTEXITCODE) { throw 'download' }; & tar.exe -xzf \$B\src.tgz -C \$B\src; if (\$LASTEXITCODE) { throw 'tar' }; 'src ok'" >> "$WORK/steps.log" 2>&1 || { step "소스 넘기기 실패"; exit 1; }
step "빌드 시작"
"$P" exec "$VM" cmd /c 'set RUSTUP_HOME=C:\herdr-build\rustup&& set CARGO_HOME=C:\herdr-build\cargo&& set ZIG=C:\herdr-build\zig-x64\zig.exe&& set "LIBCLANG_PATH=C:\Program Files\LLVM\bin"&& set "PATH=C:\herdr-build\cargo\bin;C:\Program Files\LLVM\bin;%PATH%"&& cd /d C:\herdr-build\src && cargo build --release --locked --target x86_64-pc-windows-msvc --target-dir C:\herdr-build\target -p herdr-app > C:\herdr-build\cargo.log 2>&1'
code=$?
step "빌드 끝 $code"
[ "$code" = 0 ] || { "$P" exec "$VM" powershell -NoProfile -Command "Get-Content C:\herdr-build\cargo.log | Select-String '^error' -Context 0,12 | Select-Object -First 3" >> "$WORK/steps.log" 2>&1; exit 1; }
"$P" exec "$VM" powershell -NoProfile -Command "\$ErrorActionPreference='Stop'; Set-Location C:\herdr-build\src; \$exe='C:\herdr-build\target\x86_64-pc-windows-msvc\release\herdr-app.exe'; if ((Get-Item \$exe).LastWriteTime -lt (Get-Date).AddMinutes(-60)) { throw 'old exe' }; \$dist='C:\herdr-build\dist\herdr-app'; if (Test-Path C:\herdr-build\dist) { Remove-Item -Recurse -Force C:\herdr-build\dist }; New-Item -ItemType Directory \$dist | Out-Null; Copy-Item \$exe, (Join-Path (Split-Path \$exe) 'herdr-chat-host.exe'), 'distribution\uninstall.ps1', 'LICENSE', 'THIRD-PARTY-NOTICES' \$dist; Copy-Item 'assets\icons\herdr-ui-icon-clean.svg' (Join-Path \$dist 'herdr-app.svg'); Copy-Item 'distribution\install-local.ps1' (Join-Path \$dist 'install.ps1'); Copy-Item 'distribution\install-local.cmd' (Join-Path \$dist 'install.cmd'); Compress-Archive -Path \$dist -DestinationPath C:\herdr-build\dist\herdr-app-windows-x86_64.zip -Force; & curl.exe -fsS -T C:\herdr-build\dist\herdr-app-windows-x86_64.zip http://10.211.55.2:8766/herdr-app-windows-x86_64.zip; 'packed ' + (Get-Item C:\herdr-build\dist\herdr-app-windows-x86_64.zip).Length" >> "$WORK/steps.log" 2>&1
"$P" exec "$VM" cmd /c "for /d %d in (C:\herdr-build\src-old-*) do rmdir /s /q \"%d\"" > /dev/null 2>&1
pkill -f "http.server 8765"; pkill -f "scripts/windows/upload.py"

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
[ "$was" = "suspended" ] && "$P" suspend "$VM" >> "$WORK/steps.log" 2>&1
step "끝"

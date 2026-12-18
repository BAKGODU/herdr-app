# HERDR 한국어 판: 이 zip 을 푼 폴더에서 Herdr 앱을 설치하고, herdr-core 가 없으면 공식 설치 프로그램으로 함께 설치합니다.
#
#   install.cmd 를 두 번 눌러 실행합니다(또는: powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1).
#
# 앱은 %LOCALAPPDATA%\Programs\herdr-app 에 넣고 PATH 에 추가하며, 시작 메뉴에 Herdr 를 둡니다. 관리자 권한은 필요 없습니다.
# 다시 실행하면 앱을 바꿉니다(열린 앱은 끝날 때까지 그대로 돕니다).
# herdr-core 는 없을 때만 설치하고(https://releases.herdr.dev/core/install.ps1), 있으면 앱이 새 판으로 바꿉니다.
# HERDR_APP_DIR 을 주면 그 폴더에 넣고 시작 메뉴 · PATH · 설치된 앱 목록은 건드리지 않습니다(시험용).
& {
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

function Fail($why) { throw "herdr: $why" }

$src = $PSScriptRoot
$portable = [bool]$env:HERDR_APP_DIR
$dir = if ($portable) { $env:HERDR_APP_DIR } else { Join-Path $env:LOCALAPPDATA "Programs\herdr-app" }
$releases = if ($env:HERDR_RELEASES_URL) { $env:HERDR_RELEASES_URL.TrimEnd("/") } else { "https://releases.herdr.dev" }
if (-not (Test-Path (Join-Path $src "herdr-app.exe"))) { Fail "herdr-app.exe is not in $src" }
if ($src.TrimEnd("\") -ieq $dir.TrimEnd("\")) { Fail "run this from the unzipped folder, not the installed one" }

# 열린 앱의 폴더는 지울 수 없고 이름만 바꿀 수 있어, 옛 폴더는 지금 지울 수 있으면 지우고 아니면 다음 설치 때 지웁니다.
New-Item -ItemType Directory -Force (Split-Path $dir) | Out-Null
Remove-Item -Recurse -Force "$dir.old" -ErrorAction SilentlyContinue
if (Test-Path $dir) { Rename-Item $dir "$dir.old" }
New-Item -ItemType Directory -Force $dir | Out-Null
Get-ChildItem -LiteralPath $src | Where-Object { $_.Name -notin @("install.ps1", "install.cmd") } | Copy-Item -Destination $dir -Recurse
Remove-Item -Recurse -Force "$dir.old" -ErrorAction SilentlyContinue
$exe = Join-Path $dir "herdr-app.exe"
Write-Host "Herdr: $exe"

if (-not $portable) {
    $menu = Join-Path ([Environment]::GetFolderPath("Programs")) "Herdr.lnk"
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($menu)
    $link.TargetPath = $exe
    $link.WorkingDirectory = $env:USERPROFILE
    $link.Description = "Terminals and coding agents that keep running"
    $link.Save()

    $uninstaller = Join-Path $dir "uninstall.ps1"
    if (Test-Path -LiteralPath $uninstaller) {
        $version = (Get-Item $exe).VersionInfo.ProductVersion
        if (-not $version) { $version = "ko" }
        $powershell = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
        & $powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $uninstaller -RegisterVersion $version
        if ($LASTEXITCODE) { Write-Warning "Herdr was installed, but its Installed Apps entry could not be registered (exit $LASTEXITCODE)." }
    }

    # 사용자 PATH 는 %변수% 를 펼치지 않은 날 값으로 읽어, 값의 종류를 그대로 둡니다(본가 install.ps1 과 같음).
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Environment", $true)
    $raw = [string]$key.GetValue("Path", "", [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $listed = $raw -split ";" | Where-Object { $_.Trim().TrimEnd("\") -ieq $dir.TrimEnd("\") }
    if (-not $listed) {
        $kind = if ($key.GetValueNames() -contains "Path") { $key.GetValueKind("Path") } else { [Microsoft.Win32.RegistryValueKind]::ExpandString }
        $key.SetValue("Path", $(if ($raw) { "$($raw.TrimEnd(';'));$dir" } else { $dir }), $kind)
        [Environment]::SetEnvironmentVariable("HERDR_INSTALLING", "1", "User")
        [Environment]::SetEnvironmentVariable("HERDR_INSTALLING", $null, "User")
    }
    $key.Close()
}

# herdr-core: 없을 때만 공식 설치 프로그램으로 설치합니다. 대화 탭 중계 · hc 로 다른 모델에 맡기기에 필요합니다.
$core = Join-Path $env:LOCALAPPDATA "Programs\herdr-core\herdr-core.exe"
if ((Test-Path $core) -or (Get-Command herdr-core -ErrorAction SilentlyContinue)) {
    Write-Host "herdr-core is already installed."
} else {
    try {
        $env:HERDR_RELEASES_URL = $releases
        # ARM64 윈도우는 herdr-core 의 ARM64 판이 없어, 앱처럼 x64 판을 에뮬레이션으로 씁니다(윈도우 11).
        # 공식 설치 프로그램은 PROCESSOR_ARCHITECTURE 로 판을 고르므로, 설치하는 동안만 AMD64 로 둡니다.
        $arch = $env:PROCESSOR_ARCHITECTURE; $wow = $env:PROCESSOR_ARCHITEW6432
        if ($arch -eq "ARM64" -or $wow -eq "ARM64") { $env:PROCESSOR_ARCHITECTURE = "AMD64"; $env:PROCESSOR_ARCHITEW6432 = $null }
        try { Invoke-RestMethod "$releases/core/install.ps1" | Invoke-Expression }
        finally { $env:PROCESSOR_ARCHITECTURE = $arch; $env:PROCESSOR_ARCHITEW6432 = $wow }
    } catch {
        Write-Host "herdr-core didn't install; Herdr will offer it when it opens."
    }
}

Write-Host "Herdr is installed. Open it from the Start menu, or run: herdr-app"
}

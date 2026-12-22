# HERDR 한국어 판: 이 zip 을 푼 폴더에서 Herdr 앱을 설치하고, herdr-core 가 없으면 공식 설치 프로그램으로 함께 설치합니다.
#
#   install.cmd 를 두 번 눌러 실행합니다(또는: powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1).
#
# 앱은 %LOCALAPPDATA%\Programs\herdr-app 에 넣고 PATH 에 추가하며, 시작 메뉴에 Herdr 를 둡니다. 관리자 권한은 필요 없습니다.
# 다시 실행하면 앱을 바꿉니다(열린 앱은 끝날 때까지 그대로 돕니다).
#   새 파일은 옆의 준비 폴더에 먼저 모아 필요한 파일이 다 있는지 본 뒤, 지금 폴더를 고유한 이름의 백업으로 옮기고 준비 폴더를 그 자리로 옮깁니다.
#   옮기기에 실패하면 백업을 되돌려 놓아, 복사 중에 실패해도 지금 설치가 그대로 남습니다.
# herdr-core 는 없을 때만 설치합니다(https://releases.herdr.dev/core/install.ps1). 있으면 그대로 두고, 판 올리기는 앱의 업데이트 설정을 따릅니다.
# 끝에 앱 · 시작 메뉴 · PATH · herdr-core(--version)를 실제로 확인해 결과를 적습니다.
# HERDR_APP_DIR 을 주면 그 폴더에 넣고 시작 메뉴 · PATH · 설치된 앱 목록 · herdr-core 는 건드리지 않습니다(시험용).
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

# 열린 앱의 폴더는 지울 수 없고 이름만 바꿀 수 있습니다. 백업은 설치마다 고유한 이름이라, 지난 백업이 남아 있어도 부딪히지 않습니다.
$dir = [IO.Path]::GetFullPath($dir)
$parent = Split-Path $dir
$leaf = Split-Path $dir -Leaf
New-Item -ItemType Directory -Force $parent | Out-Null
$id = [guid]::NewGuid().ToString("N")
$stage = "$dir.install-$id"
$backup = "$dir.old-$id"
$installed = $false
# HERDR 한국어 판: ARM64 윈도우는 에뮬레이션으로 도는 exe(x64 판 앱 · 대화 중계)가 든 폴더의 이름을 바꾸지 못합니다.
# 그때는 파일마다 바꿔 넣습니다. 도는 exe 도 파일 이름은 바꿀 수 있어, 지금 파일을 <이름>.old-<id> 로 옮기고 새 파일을 넣습니다.
# 하나라도 실패하면 넣은 파일을 빼고 옮긴 파일을 되돌립니다. 옮긴 파일 가운데 도는 것은 다음 설치 때 지웁니다.
# 다른 프로그램이 파일을 잡고 있으면 60초까지 다시 시도합니다. 게임의 보안 프로그램은 도는 앱의 exe 를 잡고 있다가 앱이 닫힌 뒤 약 15초 지나 놓습니다.
function Rename-WhenFree($path, $name) {
    $until = (Get-Date).AddSeconds(60)
    $told = $false
    while ($true) {
        try { Rename-Item -LiteralPath $path -NewName $name; return }
        catch {
            if ((Get-Date) -ge $until) { throw }
            if (-not $told) { Write-Host "Another program is using $(Split-Path $path -Leaf). Close Herdr if it is open; waiting up to 60 seconds..."; $told = $true }
            Start-Sleep -Seconds 2
        }
    }
}
function Swap-Files($from, $to) {
    $done = New-Object System.Collections.ArrayList
    try {
        foreach ($file in @(Get-ChildItem -LiteralPath $from -Recurse -File)) {
            $target = Join-Path $to $file.FullName.Substring($from.Length).TrimStart("\")
            New-Item -ItemType Directory -Force (Split-Path $target) | Out-Null
            $step = @{ Target = $target; Old = $null; Copied = $false }
            if (Test-Path -LiteralPath $target) {
                $step.Old = "$target.old-$id"
                Rename-WhenFree $target (Split-Path $step.Old -Leaf)
            }
            [void]$done.Add($step)
            Copy-Item -LiteralPath $file.FullName -Destination $target
            $step.Copied = $true
        }
    } catch {
        $why = $_
        for ($i = $done.Count - 1; $i -ge 0; $i--) {
            $step = $done[$i]
            if ($step.Copied) { Remove-Item -LiteralPath $step.Target -Force -ErrorAction SilentlyContinue }
            if ($step.Old) { Rename-Item -LiteralPath $step.Old -NewName (Split-Path $step.Target -Leaf) -ErrorAction SilentlyContinue }
        }
        Fail "could not replace the files in ${to}: $why"
    }
}
try {
    New-Item -ItemType Directory -Force $stage | Out-Null
    Get-ChildItem -LiteralPath $src | Where-Object { $_.Name -notin @("install.ps1", "install.cmd") } | Copy-Item -Destination $stage -Recurse
    foreach ($need in @("herdr-app.exe", "herdr-chat-host.exe", "uninstall.ps1")) {
        if (-not (Test-Path -LiteralPath (Join-Path $stage $need))) { Fail "$need did not copy into $stage" }
    }
    $swapped = $false
    if (Test-Path -LiteralPath $dir) {
        try { Rename-Item -LiteralPath $dir -NewName (Split-Path $backup -Leaf) }
        catch {
            Swap-Files $stage $dir
            $swapped = $true
        }
    }
    if (-not $swapped) { try {
        Rename-Item -LiteralPath $stage -NewName $leaf
    } catch {
        $why = $_
        if ((Test-Path -LiteralPath $backup) -and -not (Test-Path -LiteralPath $dir)) {
            try { Rename-Item -LiteralPath $backup -NewName $leaf }
            catch { Fail "could not install ($why) or put the previous install back from ${backup}: $_" }
        }
        Fail "could not install: $why"
    } }
    $installed = $true
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
}
# 지난 설치들의 백업(예전 이름 herdr-app.old 포함)은 그 안의 앱 · 중계가 돌고 있지 않을 때만 지웁니다.
# 도는 중에 지우면 잠기지 않은 파일(herdr-chat-host.exe 등)만 사라져, 열려 있는 옛 앱의 대화 탭이 중계를 못 띄웁니다. 그런 백업은 다음 설치 때 지웁니다.
function Test-Unused($folder) {
    foreach ($name in @("herdr-app.exe", "herdr-chat-host.exe")) {
        $file = Join-Path $folder $name
        if (Test-Path -LiteralPath $file) {
            try { [IO.File]::Open($file, "Open", "ReadWrite", "None").Close() } catch { return $false }
        }
    }
    return $true
}
# 이 설치가 만든 이름(herdr-app.old · herdr-app.old-<32자리 id>)만 봅니다. 사용자가 따로 둔 비슷한 이름의 폴더는 건드리지 않습니다.
$ours = "^" + [regex]::Escape($leaf) + "\.old(-[0-9a-f]{32})?$"
Get-ChildItem -LiteralPath $parent -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match $ours -and (Test-Unused $_.FullName) } | ForEach-Object {
    Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
}
# 파일마다 바꿔 넣을 때 남긴 옛 파일(<이름>.old-<32자리 id>)도, 이제 도는 프로세스가 없으면 지웁니다.
Get-ChildItem -LiteralPath $dir -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -match "\.old-[0-9a-f]{32}$" } | ForEach-Object {
    Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue
}
$exe = Join-Path $dir "herdr-app.exe"
Write-Host "Herdr: $exe"

$notes = @()
if (-not $portable) {
    # 시작 메뉴 폴더를 못 얻으면 바로가기만 빼고 이어 갑니다(앱 파일은 이미 바뀌었음).
    $programs = [Environment]::GetFolderPath("Programs")
    # 시작 메뉴 이름은 원본과 같은 "Herdr" 입니다. 예전 한국어 판이 만든 "Herdr KO" 바로 가기(이 exe 를 가리킴)는 지웁니다.
    $menu = if ($programs) { Join-Path $programs "Herdr.lnk" } else { $null }
    $old = if ($programs) { Join-Path $programs "Herdr KO.lnk" } else { $null }
    if ($old -and (Test-Path -LiteralPath $old)) {
        try { if ((New-Object -ComObject WScript.Shell).CreateShortcut($old).TargetPath -ieq $exe) { Remove-Item -LiteralPath $old -Force } } catch {}
    }
    if ($menu) {
        try {
            $link = (New-Object -ComObject WScript.Shell).CreateShortcut($menu)
            $link.TargetPath = $exe
            $link.WorkingDirectory = $env:USERPROFILE
            $link.Description = "Terminals and coding agents that keep running"
            $link.Save()
        } catch { Write-Warning "The Start menu shortcut could not be made: $_" }
    }
    if ($menu -and (Test-Path -LiteralPath $menu)) { $notes += "Start menu: Herdr" } else { $notes += "Start menu: no shortcut (open $exe directly)" }

    $uninstaller = Join-Path $dir "uninstall.ps1"
    if (Test-Path -LiteralPath $uninstaller) {
        $version = (Get-Item $exe).VersionInfo.ProductVersion
        if (-not $version) { $version = "ko" }
        $powershell = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
        & $powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $uninstaller -RegisterVersion $version
        if ($LASTEXITCODE) { Write-Warning "Herdr was installed, but its Installed Apps entry could not be registered (exit $LASTEXITCODE)." }
        # 설치된 앱 목록의 이름은 Herdr 이고, 게시자는 원본 회사가 아니라 비공식 판으로 적습니다(등록은 원본 uninstall.ps1 이 하고 값만 바꿈).
        $entry = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("Software\Microsoft\Windows\CurrentVersion\Uninstall\Herdr", $true)
        if ($entry) {
            $entry.SetValue("DisplayName", "Herdr")
            $entry.SetValue("Publisher", "Herdr (unofficial edition)")
            $entry.Close()
        }
    }

    # 사용자 PATH 는 %변수% 를 펼치지 않은 날 값으로 읽어, 값의 종류를 그대로 둡니다(원본 install.ps1 과 같음).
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
    # 이미 열린 터미널은 PATH 를 다시 읽지 않습니다. 사용자 · 시스템 PATH 에서 먼저 나오는 herdr-app 이 이 설치인지도 봅니다.
    $paths = @([Environment]::GetEnvironmentVariable("Path", "Machine"), [Environment]::GetEnvironmentVariable("Path", "User")) -join ";"
    # 끊긴 드라이브 · 잘못된 글자가 든 항목은 건너뜁니다(PowerShell 5.1 의 Join-Path 는 없는 드라이브에서 멈춤).
    $first = $paths -split ";" | Where-Object { $_ } | ForEach-Object {
        try { [IO.Path]::Combine([Environment]::ExpandEnvironmentVariables($_), "herdr-app.exe") } catch { }
    } | Where-Object { $_ -and (Test-Path -LiteralPath $_ -ErrorAction SilentlyContinue) } | Select-Object -First 1
    if (-not $first) { $notes += "PATH: herdr-app is not on PATH" }
    elseif ([IO.Path]::GetFullPath($first) -ieq $exe) { $notes += "PATH: new terminals run herdr-app from $dir" }
    else { $notes += "PATH: new terminals run another herdr-app first ($first)" }
}

# herdr-core: 없을 때만 공식 설치 프로그램으로 설치합니다. 대화 탭 중계 · hc 로 다른 모델에 맡기기에 필요합니다.
# 시험 설치(HERDR_APP_DIR)는 공식 설치 프로그램이 사용자 PATH 를 바꾸므로 설치하지 않습니다.
$core = Join-Path $env:LOCALAPPDATA "Programs\herdr-core\herdr-core.exe"
$found = Get-Command herdr-core -ErrorAction SilentlyContinue
if (-not (Test-Path $core) -and $found) { $core = $found.Source }
if ($portable) {
    Write-Host "herdr-core is left as it is (test install)."
} elseif (Test-Path $core) {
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

# herdr-core 는 파일이 있는지가 아니라 실제로 도는지(--version)를 봅니다.
if (Test-Path $core) {
    # PowerShell 5.1 은 Stop 일 때 네이티브 프로그램의 stderr 를 오류로 멈추므로, 이 한 번만 Continue 로 돌립니다.
    $version = $null; $code = -1
    try {
        $ErrorActionPreference = "Continue"
        # 출력을 다 받은 뒤 첫 줄을 고릅니다. Select-Object -First 를 이어 붙이면 첫 줄을 받자마자 프로그램을 멈춰 종료 코드가 -1 로 남습니다.
        $lines = @(& $core --version 2>$null)
        $code = $LASTEXITCODE
        $version = $lines | Select-Object -First 1
    } catch { } finally { $ErrorActionPreference = "Stop" }
    if ($code -eq 0 -and $version) { $notes += "herdr-core: $version" } else { $notes += "herdr-core: $core did not run (exit $code); Herdr will offer to install it" }
} else {
    $notes += "herdr-core: not installed; Herdr will offer it when it opens"
}

Write-Host ""
Write-Host "Herdr is installed at $exe"
$notes | ForEach-Object { Write-Host "  $_" }
if (-not $portable) { Write-Host "Open it from the Start menu, or run herdr-app in a new terminal." }
}

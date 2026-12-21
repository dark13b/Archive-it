# Archive it Master End-to-End Verification Runner (Windows PowerShell 5.1, ASCII-only)
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$TestsDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Split-Path -Parent $TestsDir
$DesktopDir = Join-Path $RepoRoot "desktop"
$TauriDir = Join-Path $DesktopDir "src-tauri"
$AndroidDir = Join-Path $RepoRoot "android"
$DriverDir = Join-Path $TestsDir "station-driver"

Write-Output "[1/7] Validating Protocol Schemas and Sanitizer Fixtures..."
node (Join-Path $TestsDir "validate-protocol.mjs")
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Output "[2/7] Running Desktop UI Typecheck, Unit Tests, and Vite Offline Build..."
Push-Location $DesktopDir
try {
    npm.cmd run typecheck
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    npm.cmd test
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    npm.cmd run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
finally {
    Pop-Location
}

Write-Output "[3/7] Running Desktop Rust Unit/Integration Tests and Clippy (-D warnings)..."
$CargoTargetArgs = @()
foreach ($BinName in @("archive-it.exe", "arshfa.exe")) {
    $DebugExe = Join-Path $TauriDir "target\debug\$BinName"
    if (Test-Path $DebugExe) {
        try {
            $LockStream = [System.IO.File]::Open($DebugExe, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
            $LockStream.Close()
        }
        catch {
            $AltTarget = Join-Path $env:TEMP "archive-it-verify-target"
            Write-Output "[INFO] target\debug\$BinName is in use; running cargo test in isolated target dir: $AltTarget"
            $CargoTargetArgs = @("--target-dir", $AltTarget)
            break
        }
    }
}
Push-Location $TauriDir
try {
    cargo test --no-fail-fast @CargoTargetArgs
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    cargo clippy --all-targets -- -D warnings
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
finally {
    Pop-Location
}

Write-Output "[4/7] Building Optimized Release Desktop Tauri v2 Windows Executable (archive-it.exe)..."
Push-Location $DesktopDir
try {
    npx.cmd tauri build --bundles nsis
    if ($LASTEXITCODE -ne 0) {
        Write-Output "[WARN] NSIS installer bundling returned non-zero; building standalone release binary (--no-bundle)..."
        npx.cmd tauri build --no-bundle
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
}
finally {
    Pop-Location
}
$DesktopExe = Join-Path $TauriDir "target\release\archive-it.exe"
if (-not (Test-Path $DesktopExe)) {
    Write-Warning "Missing Release Desktop Tauri binary: $DesktopExe"
    exit 1
}
$ExeItem = Get-Item $DesktopExe
if ($ExeItem.Length -le 0) {
    Write-Warning "Empty Release Desktop Tauri binary: $DesktopExe"
    exit 1
}
Write-Output "[OK] Verified Release Desktop Windows binary: $DesktopExe ($($ExeItem.Length) bytes)"

Write-Output "[5/7] Building Live Station Driver and Executing 18-Phase Live E2E Suite..."
Push-Location $DriverDir
try {
    cargo build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
finally {
    Pop-Location
}
node (Join-Path $TestsDir "e2e-suite.mjs")
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Output "[6/7] Running Hostile Static Security, Brand, Offline Font, and Resource Audit..."
node (Join-Path $TestsDir "hostile-static-audit.mjs")
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Output "[7/7] Running Android JVM Unit Tests and Building Debug APK..."
$env:JAVA_HOME = "C:\Users\asus\AppData\Local\Java\jdk-17"
$env:ANDROID_HOME = "C:\Users\asus\AppData\Local\Android\Sdk"
Push-Location $AndroidDir
try {
    .\gradlew.bat --no-daemon testDebugUnitTest assembleDebug
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
finally {
    Pop-Location
}
$AndroidApk = Join-Path $AndroidDir "app\build\outputs\apk\debug\app-debug.apk"
if (-not (Test-Path $AndroidApk)) {
    Write-Warning "Missing Android debug APK: $AndroidApk"
    exit 1
}
$ApkItem = Get-Item $AndroidApk
if ($ApkItem.Length -le 0) {
    Write-Warning "Empty Android debug APK: $AndroidApk"
    exit 1
}
Write-Output "[OK] Verified Android debug APK: $AndroidApk ($($ApkItem.Length) bytes)"

Write-Output "[OK] All Archive it verification checks passed 100%."
exit 0

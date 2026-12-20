<#
  Lantern - build the Windows installer (.exe) with your models inside it.

  Run from PowerShell (any folder):   .\scripts\build-windows.ps1

  Options
    -Large     Your models add up to more than ~1.9 GB. Uses Inno Setup, which makes
               Lantern-Setup-x.y.z.exe PLUS a few .bin files that must stay next to it.
    -Sycl      Add Intel Arc GPU support (needs the Intel oneAPI Base Toolkit; run this
               from the "Intel oneAPI command prompt" so ONEAPI_ROOT is set).
    -NoModels  Create one GitHub setup EXE. Chat models download during first launch.

  Result: target\release\bundle\nsis\Lantern_x.y.z_x64-setup.exe   (normal)
          target\release\bundle\inno\Lantern-Setup-x.y.z.exe       (-Large)
#>
param([switch]$Large, [switch]$Sycl, [switch]$NoModels)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

# The AI engine is C++ and needs the Microsoft toolchain. Use it even when another Rust
# toolchain happens to be the default (a GNU toolchain without mingw cannot build this).
if (Get-Command rustup -ErrorAction SilentlyContinue) {
    $msvc = rustup toolchain list 2>$null | Select-String 'windows-msvc' | Select-Object -First 1
    if ($msvc) {
        $env:RUSTUP_TOOLCHAIN = ($msvc.Line -split '\s+')[0]
        Write-Host "  Rust toolchain: $env:RUSTUP_TOOLCHAIN"
    } else {
        Write-Warning "No MSVC Rust toolchain found. Install it with: rustup toolchain install stable-x86_64-pc-windows-msvc"
    }
}

function Step($m)  { Write-Host "`n==> $m" -ForegroundColor Yellow }
function Need($cmd, $hint) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "'$cmd' was not found. $hint" }
}
function Exec {
    $exe = $args[0]; $rest = @(); if ($args.Count -gt 1) { $rest = $args[1..($args.Count - 1)] }
    & $exe @rest
    if ($LASTEXITCODE -ne 0) { throw "Command failed ($LASTEXITCODE): $exe $rest" }
}

# ---------------------------------------------------------------- 1. checks
Step "Checking your computer"
Need cargo "Install Rust from https://rustup.rs and restart PowerShell."
Need cmake "Install CMake from https://cmake.org/download (tick 'Add to PATH') and restart PowerShell."
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (-not (Test-Path $vswhere) -or -not (& $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)) {
    throw "Visual Studio Build Tools with 'Desktop development with C++' are required. Install: winget install Microsoft.VisualStudio.2022.BuildTools --override '--add Microsoft.VisualStudio.Workload.VCTools --passive'"
}
if (-not (Test-Path "$Root\vendor\llama.cpp\CMakeLists.txt")) {
    Step "Downloading llama.cpp (first time only)"
    & "$PSScriptRoot\fetch-llama.ps1"
}

# Package a CPU build without handing the multi-gigabyte local models to Tauri.
if ($NoModels) {
    if ($Large -or $Sycl) { throw 'Use -NoModels alone for the single-file CPU installer.' }
    $previousConfig = $env:TAURI_CONFIG
    try {
        $env:TAURI_CONFIG = '{"bundle":{"resources":[]}}'
        Exec cargo build --release -p lantern --features cpu-variants
    } finally { $env:TAURI_CONFIG = $previousConfig }
    & "$PSScriptRoot\package-github.ps1"
    if ($env:GITHUB_ACTIONS -eq 'true') {
        $ci = Join-Path $Root 'target\release\bundle\nsis'
        New-Item $ci -ItemType Directory -Force | Out-Null
        Copy-Item "$Root\target\release\Lantern-Setup-*-x64.exe" -Destination $ci
    }
    return
}

# ---------------------------------------------------------------- 2. models
Step "Looking at the models folder"
$modelFiles = @(Get-ChildItem "$Root\models" -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -ieq '.gguf' -or $_.Extension -ieq '.safetensors' })
if ($modelFiles.Count -eq 0 -and -not $NoModels) {
    throw "No .gguf or .safetensors files in the models folder ($Root\models). Copy your models there (see models\README.txt), or use -NoModels to build an installer without models."
}
$totalBytes = 0; foreach ($f in $modelFiles) { $totalBytes += $f.Length; Write-Host ("  {0}  ({1:N2} GB)" -f $f.Name, ($f.Length / 1GB)) }
Write-Host ("  Total: {0:N2} GB" -f ($totalBytes / 1GB))

$manifestPath = "$Root\models\manifest.json"
if (Test-Path $manifestPath) {
    $listed = @((Get-Content $manifestPath -Raw | ConvertFrom-Json).models | ForEach-Object { $_.file })
    foreach ($f in $modelFiles) { if ($listed -notcontains $f.Name) { Write-Warning "$($f.Name) is not listed in models\manifest.json (it will still work, with its file name as the model name)." } }
    foreach ($n in $listed) { if (-not ($modelFiles | Where-Object Name -eq $n)) { Write-Warning "manifest.json lists '$n' but that file is not in the models folder." } }
} elseif ($modelFiles.Count -gt 0) {
    Write-Warning "No models\manifest.json. Models will be named after their files. See models\manifest.example.json."
}

$limitGB = 1.9
if (-not $Large -and ($totalBytes / 1GB) -gt $limitGB) {
    throw ("Your models total {0:N1} GB. A single Windows installer .exe (NSIS) can hold about 2 GB, so this would fail. Run again with -Large (uses Inno Setup, produces Setup.exe plus .bin files)." -f ($totalBytes / 1GB))
}

# ---------------------------------------------------------------- 3. app
$features = 'cpu-variants'
if ($Sycl) {
    if (-not $env:ONEAPI_ROOT) { throw "-Sycl needs the Intel oneAPI Base Toolkit. Open the 'Intel oneAPI command prompt' (or run setvars.bat) and run this script from there." }
    $features += ',sycl'
}

Step "Installing the Tauri packaging tool (first time only)"
if (-not ((cargo install --list) -match '^tauri-cli ')) { Exec cargo install tauri-cli --version "^2" --locked }

Step "Compiling Lantern and the AI engine (the first build takes a while)"
Remove-Item "$Root\crates\lantern-app\runtime\*" -Recurse -Force -ErrorAction SilentlyContinue
Exec cargo build --release -p lantern --features $features

if ($Sycl) {
    Step "Adding Intel oneAPI runtime libraries"
    $runtime = "$Root\crates\lantern-app\runtime"
    $dirs = @("compiler", "mkl", "tbb", "umf") | ForEach-Object { "$env:ONEAPI_ROOT\$_\latest\bin" } | Where-Object { Test-Path $_ }
    $patterns = 'sycl*.dll','ur_*.dll','pi_*.dll','libmmd.dll','libiomp5md.dll','svml_dispmd.dll','mkl_core*.dll','mkl_sycl_blas*.dll','mkl_tbb_thread*.dll','tbb12.dll','umf*.dll','libhwloc*.dll'
    foreach ($d in $dirs) { foreach ($p in $patterns) { Get-ChildItem "$d\$p" -ErrorAction SilentlyContinue | ForEach-Object { Copy-Item $_.FullName $runtime -Force; Write-Host "  + $($_.Name)" } } }
    if (-not (Test-Path "$runtime\ggml-sycl.dll")) { throw "ggml-sycl.dll was not produced. Check that the oneAPI compiler (icx) works." }
}

# ---------------------------------------------------------------- 4. installer
$version = ((Get-Content "$Root\Cargo.toml") -match '^version\s*=' | Select-Object -First 1) -replace '.*"(.*)".*', '$1'

if (-not $Large) {
    Step "Building the installer and packing the models into it"
    Push-Location "$Root\crates\lantern-app"
    try { Exec cargo tauri build --features $features } finally { Pop-Location }
    $out = Get-ChildItem "$Root\target\release\bundle\nsis\*.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
} else {
    Step "Building the large-model installer with Inno Setup"
    # Build the final lantern.exe (with the interface embedded) but do not make the NSIS installer.
    Push-Location "$Root\crates\lantern-app"
    try { Exec cargo tauri build --no-bundle --features $features } finally { Pop-Location }
    $iscc = @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe", "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $iscc) { throw "Inno Setup 6 was not found. Install it with: winget install JRSoftware.InnoSetup" }
    Exec $iscc "/DRoot=$Root" "/DAppVersion=$version" "$Root\installer\lantern.iss"
    $out = Get-ChildItem "$Root\target\release\bundle\inno\*.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
}

Write-Host "`nDone." -ForegroundColor Green
Write-Host "Installer: $($out.FullName)"
if ($Large) { Write-Host "Keep the Lantern-Setup-*.bin files in the SAME folder as the .exe when you share it." }


# Package an existing CPU release without redistributing local chat models.
param([string]$MakeNSIS)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$release = Join-Path $root 'target\release'
$work = Join-Path $release 'bundle\github'
New-Item $work -ItemType Directory -Force | Out-Null
if (!$MakeNSIS) {
    $compiler = Get-Command makensis.exe -ErrorAction SilentlyContinue
    $MakeNSIS = @($compiler.Source, "${env:ProgramFiles(x86)}\NSIS\makensis.exe",
        "$env:ProgramFiles\NSIS\makensis.exe",
        "$env:LOCALAPPDATA\electron-builder\Cache\nsis\nsis-3.0.4.1\makensis.exe") |
        Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
}
if (!$MakeNSIS) { throw 'Install NSIS 3 or pass -MakeNSIS with the path to makensis.exe.' }
$vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
$crt = Get-ChildItem "$vs\VC\Redist\MSVC\*\x64\Microsoft.VC*.CRT" -Directory | Sort-Object FullName -Descending | Select-Object -First 1
if (!$crt) { throw 'Visual Studio x64 redistributable libraries are missing.' }
$omp = $crt.FullName -replace '\.CRT$', '.OpenMP'
$version = ((Get-Content "$root\Cargo.toml") -match '^version\s*=' | Select-Object -First 1) -replace '.*"(.*)".*', '$1'
$out = Join-Path $release "Lantern-Setup-$version-x64.exe"
$web = Join-Path $release 'MicrosoftEdgeWebview2Setup.exe'
if (!(Test-Path -LiteralPath $web)) {
    Invoke-WebRequest 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $web -UseBasicParsing
}
$sig = Get-AuthenticodeSignature -LiteralPath $web
if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,') {
    throw 'WebView2 bootstrapper signature validation failed.'
}
# Generate matching install and uninstall instructions for precisely the files shipped.
$payload = Join-Path $work 'install.nsh'
$cleanup = Join-Path $work 'remove.nsh'
$script:install = @()
$script:remove = @()
$script:bytes = 0
function Add-LanternFile([string]$File, [string]$Subdir='', [string]$Name='') {
    $src = Get-Item -LiteralPath $File
    if (!$src.Length) { throw "Missing or empty file $File" }
    if (!$Name) { $Name = $src.Name }
    $script:install += 'SetOutPath "$INSTDIR' + $Subdir + '"'
    $script:install += 'File "/oname=' + $Name + '" "' + $src.FullName.Replace('$','$$') + '"'
    $script:remove += 'Delete "$INSTDIR' + $Subdir + '\' + $Name + '"'
    $script:bytes += $src.Length
}
foreach ($name in 'lantern.exe','mtmd.dll','llama.dll','ggml.dll','ggml-base.dll','ggml-cpu.dll','ggml-cpu-x64.dll') {
    Add-LanternFile "$release\$name"
}
Get-ChildItem "$release\ggml-cpu-*.dll" -File | Where-Object Name -ne 'ggml-cpu-x64.dll' | ForEach-Object { Add-LanternFile $_.FullName }
Add-LanternFile "$omp\vcomp140.dll"
foreach ($folder in '', '\whisper') {
    foreach ($dll in 'msvcp140.dll','vcruntime140.dll','vcruntime140_1.dll') {
        Add-LanternFile (Join-Path $crt.FullName $dll) $folder
    }
}
foreach ($name in 'whisper-avx2.exe','whisper-cli.exe','ggml-base.bin','Whisper-model-LICENSE.txt','whisper.cpp-LICENSE.txt') {
    Add-LanternFile "$root\crates\lantern-app\whisper\$name" '\whisper'
}
Add-LanternFile "$root\vendor\llama.cpp\LICENSE" '' 'llama.cpp-LICENSE.txt'
$utf8 = New-Object System.Text.UTF8Encoding($true)
[IO.File]::WriteAllLines($payload, [string[]]$script:install, $utf8)
[IO.File]::WriteAllLines($cleanup, [string[]]$script:remove, $utf8)
$sizeKB = [Math]::Ceiling($script:bytes/1KB)
& $MakeNSIS /V2 "/DVERSION=$version" "/DOUTFILE=$out" "/DICON=$root\crates\lantern-app\icons\icon.ico" "/DWEBVIEW=$web" "/DPAYLOAD=$payload" "/DCLEANUP=$cleanup" "/DSIZEKB=$sizeKB" "$root\installer\github.nsi"
if ($LASTEXITCODE -ne 0) { throw "NSIS failed ($LASTEXITCODE)" }
Get-Item -LiteralPath $out | Select-Object FullName,Length
Get-FileHash -LiteralPath $out -Algorithm SHA256

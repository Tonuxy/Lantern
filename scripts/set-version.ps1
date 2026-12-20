# Sync a Windows release tag to the workspace before Cargo builds the binaries.
param([Parameter(Mandatory=$true)][string]$Version)
$ErrorActionPreference='Stop'
if ($Version -notmatch '^v?(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})$') {
    throw 'Expected a stable version such as 1.2.1 or v1.2.1.'
}
$number=$Version.TrimStart('v','V')
foreach ($component in $number.Split('.')) {
    if ([int]$component -gt 65535) { throw 'Windows version components must be 65535 or lower.' }
}
$manifest=Join-Path (Split-Path -Parent $PSScriptRoot) 'Cargo.toml'
$text=[IO.File]::ReadAllText($manifest)
$pattern='(?m)(^\[workspace\.package\]\s+version\s*=\s*")[^"]+(")'
if ($text -notmatch $pattern) { throw 'Missing workspace version' }
$next=[regex]::Replace($text,$pattern,{param($m) $m.Groups[1].Value + $number + $m.Groups[2].Value})
if ($next -ne $text) { [IO.File]::WriteAllText($manifest,$next) }
Write-Host "Lantern $number"

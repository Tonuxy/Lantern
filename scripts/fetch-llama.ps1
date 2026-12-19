# Downloads llama.cpp at the exact version Lantern was built and tested with.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw "Git is required. Install it from https://git-scm.com and restart PowerShell." }
$commit = (Get-Content "$Root\vendor\LLAMA_CPP_COMMIT").Trim()
$dest = "$Root\vendor\llama.cpp"
Remove-Item $dest -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory $dest | Out-Null
git -C $dest init -q
if ($LASTEXITCODE -ne 0) { throw "git init failed" }
git -C $dest fetch -q --depth 1 https://github.com/ggml-org/llama.cpp $commit
if ($LASTEXITCODE -ne 0) { throw "Could not download llama.cpp (check your internet connection)." }
git -C $dest checkout -q FETCH_HEAD
Remove-Item "$dest\.git" -Recurse -Force
Write-Host "llama.cpp $commit is ready."

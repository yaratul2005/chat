$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
$backendPath = Join-Path $projectRoot 'backend'
$staticPath = Join-Path $projectRoot 'frontend\dist'
$dataPath = Join-Path $projectRoot 'data'

New-Item -ItemType Directory -Force -Path $dataPath | Out-Null

$env:PORT = '8080'
$env:BIND_ADDR = '127.0.0.1'
$env:STATIC_DIR = $staticPath
$env:PUBLIC_ORIGIN = 'https://strangerchat.help'
$env:TRUST_CLOUDFLARE_HEADERS = 'true'
$env:REPORTS_PATH = Join-Path $dataPath 'moderation-reports.jsonl'

Set-Location $backendPath
& (Join-Path $backendPath 'target\release\strangerchat-backend.exe')
exit $LASTEXITCODE
